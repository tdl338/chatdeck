#!/usr/bin/env node
// Chatdeck teams: a lead session and long-lived workers that coordinate through Herdr.
// Jev picks each session's model and effort, decides whether a new task goes to an idle
// worker or a new one, and routes every message straight to its recipient or through the lead.
// Jev is optional: without TYPESAFE_API_KEY (or with CHATDECK_JEV=off) models and effort come
// from defaults by role or --model/--effort, and member-to-member messages go through the lead.
//
//   team new <id> --name "Auth migration" --goal "..." [--cwd <dir>]   start a team and its lead
//   team start <name> "<task>" [--role implementer] [--helper short|long] [--model haiku|sonnet|opus] [--effort low..max] [--cwd <dir>]
//   team send <to> "<message>"        message a member (Jev routes it; without Jev, through the lead unless --direct)
//   team send <to> "<message>" --now  lead only: stop its current turn and deliver the message at once
//   team report "<message>"           tell your lead (done, stuck, a question)
//   team stop <name>                  end a member (workers otherwise stay for the next task)
//   team resume [<name>...] [--dry]   bring ended members back into their own conversations
//                                     (after Herdr restarts, or "Stop team"); members ended
//                                     with "team stop" and short-lived helpers stay ended
//   team send <to> "<message>" --fyi  no reply needed: goes out with its next real message
//   team send|start ... --after-reset hold it until the 5-hour usage limit resets
//   team usage                        usage limits now, and whether to start new work or hold it
//   team holds [--cancel <id>]        what is held until the reset
//   team board | team task add "<title>" [--for <name>] [--after <id>] [--notes "..."]
//   team task next | take <id> | done <id> "<what>" | move <id> <status> | assign <id> <name> | remove <id>
//   team ask "<question>" [--options "a|b"] lead only: a question for the person, collected in Coordination
//   team questions [--all] | team answer <id> "<answer>"
//   team perms [--apply <rule,...>] [--remove <rule,...>]   permission rules proposed from what members ran
//   team watch                        make sure the team's watchdog runs
//   team delete --team <id> [--force] stop its sessions and watchdog; its files move to chatdeck-data/trash/teams
//   team rename --team <id> "<name>"
//   team reload [<name>...] [--force] restart members in their own conversations (picks up the task-board gate)
//   team ls | team log [--json] | team digest [--since <iso>] [--write]
//
// The team comes from --team, $CHATDECK_TEAM, or the calling terminal's team label.
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { runningOf } from './running.mjs'
import { usage, addHold, holdsOf, updateHold, addFyi, takeFyis, fyiBlock, addQuestion, questionsOf, updateQuestion, boardOf, addTask, changeTask, nextTaskFor, STATUSES, proposeRules, appliedRules, setRules, settingsPathOf } from './teamkit.mjs'
import { ask, jevOn, readChoice, readScore, EFFORT_RUBRIC, MODEL_CRITERIA } from './jev.mjs'

const HOME = process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
const ROOT = join(HOME, 'chatdeck-data', 'teams')
const argv = process.argv.slice(2)
const flag = (k) => { const i = argv.indexOf(k); if (i < 0) return undefined; const v = argv[i + 1]; argv.splice(i, 2); return v }
const has = (k) => { const i = argv.indexOf(k); if (i < 0) return false; argv.splice(i, 1); return true }
const out = (x) => process.stdout.write((typeof x === 'string' ? x : JSON.stringify(x, null, 2)) + '\n')
const fail = (m) => { process.stderr.write('team: ' + m + '\n'); process.exit(1) }

function hc(args) {
  const r = spawnSync('hc', args, { encoding: 'utf8', shell: process.platform === 'win32' ? false : false })
  return { code: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' }
}
const hcJson = (args) => { const r = hc([...args, '--json']); try { return JSON.parse(r.stdout) } catch { return null } }
const me = process.env.HC_TERMINAL_ID || null
const myTerm = me ? hcJson(['get', me]) : null
const labelsOf = (t) => (t && (t.labels || (t.terminal && t.terminal.labels))) || {}

const explicitTeam = flag('--team')
const cmd = argv.shift()
const teamId = explicitTeam || process.env.CHATDECK_TEAM || labelsOf(myTerm).team
const dirOf = (id) => join(ROOT, id)
const now = () => new Date().toISOString()
function log(id, entry) {
  mkdirSync(dirOf(id), { recursive: true })
  appendFileSync(join(dirOf(id), 'log.jsonl'), JSON.stringify({ t: now(), ...entry }) + '\n')
}
function readLog(id) {
  try { return readFileSync(join(dirOf(id), 'log.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch { return [] }
}
function teamInfo(id) { try { return JSON.parse(readFileSync(join(dirOf(id), 'team.json'), 'utf8')) } catch { return null } }
function members(id) {
  const ls = hcJson(['ls']) || { terminals: [] }
  return (ls.terminals || []).filter((t) => labelsOf(t).team === id || (t.labels && t.labels.team === id))
}
// hc ls doesn't always carry labels: fall back to hc get per terminal.
function membersDetailed(id) {
  const ls = hcJson(['ls']) || { terminals: [] }
  const outl = []
  for (const t of ls.terminals || []) {
    const full = hcJson(['get', t.address]) || t
    const L = labelsOf(full)
    if (L.team === id) outl.push({ address: t.address, name: full.name || t.name || t.address, status: t.status, labels: L })
  }
  return outl
}
const nameOf = (m) => m.labels['chatdeck.name'] || m.name

// Jev: model and starting effort for a task. Jev off, unsure or unreachable: a default by role.
// "by" says who picked (jev, default or you); it becomes the member's chatdeck.picked label.
const FALLBACK = { lead: 'opus', implementer: 'sonnet', tester: 'haiku', writer: 'haiku', reviewer: 'sonnet', helper: 'haiku' }
const DEF_EFFORT = { lead: 'high', reviewer: 'high' }
const byRole = (role, why) => ({ model: FALLBACK[role] || 'sonnet', effort: DEF_EFFORT[role] || 'medium', why, p: null, by: 'default' })
async function pickModel(task, role) {
  if (!jevOn()) return byRole(role, 'default for ' + role + ' (Jev off)')
  const r = await ask({ role, task: task.slice(0, 6000) }, {
    model: { type: 'choice', instructions: 'A coding agent will work on this task as one member of a team. Which model should run it? Pick the cheapest that will still do it well.', criteria: MODEL_CRITERIA },
    effort: { type: 'score', instructions: 'How much reasoning effort should the agent spend on this task? Rate the lowest level that will still get it right.', criteria: EFFORT_RUBRIC },
  })
  if ('fail' in r) return byRole(role, 'Jev ' + r.fail + ': default for ' + role)
  const m = readChoice(r.answers.model, MODEL_CRITERIA)
  const e = readScore(r.answers.effort)
  return {
    model: 'fail' in m ? (FALLBACK[role] || 'sonnet') : m.choice,
    effort: 'fail' in e ? (DEF_EFFORT[role] || 'medium') : e.effort,
    by: 'fail' in m && 'fail' in e ? 'default' : 'jev',
    p: 'fail' in m ? null : Number(m.p.toFixed(2)),
    score: 'fail' in e ? null : Number(e.score.toFixed(2)), conf: 'fail' in e ? null : Number(e.confidence.toFixed(2)),
    why: 'fail' in m ? 'Jev ' + m.fail + ': fallback for ' + role : MODEL_CRITERIA[m.choice],
  }
}

const BOARD_NOTE = 'You may only work on a board task you have taken: the team\'s task board enforces it, and without one you can only read and use team commands. Before any work, "team task take <id>" for a task assigned to you, or "team task next" for the next open one. If there is none, ask the lead for one (team report "I need a task for ...") and end your turn until it arrives. When a task is finished, "team task done <id> \"<what you did>\"" and report to the lead. Send questions to the lead with "team report", never to the person directly (no AskUserQuestion): the lead collects the ones only the person can answer. For a message that needs no reply, add --fyi to "team send".'
const LONG_NOTE = 'Run anything that may take more than a minute (builds, test suites, installs, dev servers) in the background and check its output when it finishes: team messages reach you after your current command, so a long command in the foreground keeps them waiting.'
const SKILL_NOTE = 'Use the chatdeck-team skill: report with "node ' + join(HOME, 'mods', 'chatdeck', 'bin', 'team.mjs').replace(/\\/g, '/') + ' report \"...\"" when done or stuck, and message others with "team send <name> \"...\"". Stay available for the next task when you finish.'
function leadPrompt(id, info) {
  return [
    'You are the lead of the team "' + info.name + '" (team id ' + id + '). Goal: ' + info.goal,
    'You are a manager: plan the work, start long-lived workers with "team start <name> \"<task>\" --role <role>", check in, review what they report, and ask the person when a decision is theirs. Do not do the implementation yourself.',
    jevOn()
      ? 'Jev picks each worker\'s model and effort and may hand a new task to an idle worker instead of starting one. Workers stay between tasks until you or the person stop them.'
      : 'Choose each worker\'s model and effort yourself with "--model haiku|sonnet|opus" and "--effort low|medium|high|xhigh|max": the cheapest that will do the job well. Without them a default by role is used. Before starting a worker, check "team ls" for an idle one whose last task fits and give it the task with "team send" instead. Workers stay between tasks until you or the person stop them.',
    'Messages from workers arrive tagged <hc from="..."> , and Herdr also tells you when a member finishes or gets stuck. When you have nothing else to do until members report, end your turn: each report arrives as a new message and starts your next turn. Do not hold your turn open waiting for a report (no loops of "hc wait" or checking "team log"): you look busy, it costs tokens, and the person\'s messages wait behind it. Use "hc wait --children any" only for a short wait in the middle of a step. Run long commands in the background, since a message reaches you only once your current command ends.',
    'A message you send with "team send" reaches a busy member at its next step (after its current tool call), usually within seconds; you never need to wait for its turn to end. "team ls" shows "running" for a member stuck in one long command (a build, a test run); a message to it waits until that command ends.',
    'All work goes through the task board. A member can only work on a board task it has taken (the board enforces it: without one it can only read and use team commands), so give every piece of work as a task: "team task add \"<title>\" --for <member>" assigns it (the member is told), "--after <id>" orders it, and a task without --for waits for whoever is free ("team task next"). When a member asks you for a task, add one for it or tell it to wait. Messages are for questions, answers and context, not new work. Check "team board" for where things stand instead of asking members.',
    'Members send their questions to you. Answer what you can. Collect the ones only the person can answer with "team ask \"<question>\" [--options \"a|b|c\"]" and carry on with other work: the person answers in Coordination and the answer comes back to you as a message. Do not use AskUserQuestion: it stops you until the person is back.',
    'Check "team usage" before starting or handing out a big task. If it says hold, do not start it now: add --after-reset to the "team send" or "team start" and it goes out by itself when the 5-hour limit resets. Let work already running finish.',
    'For a message that needs no reply (a thanks, a heads-up), use "team send <name> \"...\" --fyi": it goes out with that member\'s next real message instead of starting a turn. A watchdog also keeps the team moving: it nudges you if everyone is idle with work open, and tells you when a member is stuck on a prompt.',
    'Use "team send <name> \"...\" --now" only when the member\'s current work would be wasted (a changed requirement, a wrong direction, a stop) or when it is stuck in a long command and the message cannot wait. --now stops its current turn and delivers the message immediately.',
    SKILL_NOTE,
  ].join('\n\n')
}
function workerPrompt(id, info, name, role, task, lead) {
  return [
    'You are "' + name + '", a ' + role + ' on the team "' + info.name + '" (team id ' + id + '), led by ' + lead + '. Team goal: ' + info.goal,
    'Your task: ' + task,
    'Work only on this task. You may start helpers with "team start <name> \"<task>\" --helper short" (ends when its result is accepted) or "--helper long" (stays). ',
    LONG_NOTE,
    BOARD_NOTE,
    SKILL_NOTE,
  ].join('\n\n')
}
// The Claude conversation a member's terminal last ran: the status-line bridge saves it per terminal
// (it follows /clear), and members started since this version also carry it as a label.
function sessionOf(address, labels) {
  try { const j = JSON.parse(readFileSync(join(HOME, 'chatdeck-data', 'sessions', address + '.json'), 'utf8')); if (j.session_id) return j.session_id } catch {}
  return labels['chatdeck.session'] || null
}

// Everyone the team has started, by name, from its log: the latest start wins; "team stop" marks them stopped.
function formerMembers(id) {
  const byName = new Map(), stopped = new Set()
  for (const e of readLog(id)) {
    if (e.kind === 'start' || e.kind === 'resume') { if (e.address) byName.set(e.to, { ...(byName.get(e.to) || {}), ...e }); stopped.delete(e.to) }
    if (e.kind === 'stop') stopped.add(e.to)
  }
  return { byName, stopped }
}

// Every member but the lead runs with the task-board gate (bin/taskgate.mjs, a PreToolUse hook): it can only
// work on a board task it has taken. The hook comes in through --settings, so the project's own settings stay as they are.
function gateSettings(id, name) {
  const p = join(dirOf(id), 'gate', name + '.json')
  const cmd = 'node "' + join(HOME, 'mods', 'chatdeck', 'bin', 'taskgate.mjs').replace(/\\/g, '/') + '" --team ' + id + ' --name ' + name
  mkdirSync(join(dirOf(id), 'gate'), { recursive: true })
  writeFileSync(p, JSON.stringify({ hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: cmd, timeout: 20 }] }] } }, null, 2))
  return p
}
function spawnClaude({ id, name, role, life, model, effort, prompt, cwd, outlive, parent, picked, resume, task }) {
  const session = resume || randomUUID()
  const gate = role !== 'lead' ? gateSettings(id, name) : null
  const args = ['run', '--bg', '--name', (id + '-' + name).toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 32)]
  if (cwd) args.push('--cwd', cwd)
  args.push('--label', 'team=' + id, '--label', 'role=' + role, '--label', 'chatdeck.name=' + name, '--label', 'chatdeck.model=' + model, '--label', 'chatdeck.effort=' + effort)
  if (life) args.push('--label', 'life=' + life)
  if (picked) args.push('--label', 'chatdeck.picked=' + picked)
  args.push('--label', 'chatdeck.session=' + session)
  if (gate) args.push('--label', 'chatdeck.gate=1')
  if (task) args.push('--label', 'chatdeck.task=' + task.slice(0, 200))
  if (outlive) args.push('--outlive-parent')
  if (parent) args.push('--parent', parent)
  // The lead answers to the person, not to whichever terminal ran "team new": no parent, so hc's notes about it aren't typed into that session.
  if (role === 'lead') args.push('--no-parent')
  // hc's own flags go before "--": everything after it is the program's argv.
  // A known session id: "team resume" can always find this member's conversation again.
  args.push('--json', '--', 'claude', resume ? '--resume' : '--session-id', session, '--model', model, '--effort', effort, ...(gate ? ['--settings', gate] : []), prompt)
  const r = hc(args)
  let j = null
  try { j = JSON.parse(r.stdout) } catch {}
  const address = j && (j.address || (j.terminal && j.terminal.address))
  if (r.code !== 0 || !address) return { ok: false, address, raw: r }
  // A program that can't start exits at once: check, and say why instead of leaving a dead session behind.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2500)
  const t = hcJson(['get', address])
  const term = t && (t.terminal || t)
  if (term && term.state === 'finished') {
    const screen = hc(['read', address, '--lines', '0']).stdout.trim().split('\n').filter(Boolean).slice(-3).join(' ')
    return { ok: false, address, raw: { ...r, stderr: 'it exited at once (code ' + term.exit_code + ')' + (screen ? ': ' + screen : '') } }
  }
  return { ok: true, address, raw: r }
}

// One watchdog per team (bin/watchdog.mjs): delivers held work after a usage-limit reset, nudges a stalled
// team, compacts members whose context grew large, and hands over FYIs. Started by the commands that run a team.
function ensureWatchdog(id) {
  if (!id || process.env.CHATDECK_NO_WATCHDOG) return null
  const name = (id + '-watch').toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 32)
  const ls = hcJson(['ls']) || { terminals: [] }
  const cur = (ls.terminals || []).find((t) => t.name === name && t.state === 'live')
  if (cur) return cur.address
  const r = hc(['run', '--bg', '--name', name, '--no-parent', '--outlive-parent', '--no-notify', '--label', 'chatdeck.watch=' + id, '--cwd', HOME, '--json', '--', 'node', join(HOME, 'mods', 'chatdeck', 'bin', 'watchdog.mjs'), '--team', id])
  try { const j = JSON.parse(r.stdout); return j.address || (j.terminal && j.terminal.address) } catch { return null }
}
// The transcripts of everyone the team has run (for proposing permission rules).
function teamTranscripts(id) {
  const paths = new Set()
  for (const e of readLog(id)) if ((e.kind === 'start' || e.kind === 'resume') && e.address) {
    try { const j = JSON.parse(readFileSync(join(HOME, 'chatdeck-data', 'sessions', e.address + '.json'), 'utf8')); if (j.transcript_path) paths.add(j.transcript_path) } catch {}
  }
  return [...paths]
}

async function main() {
  // --after-reset: hold this send or start until the 5-hour usage limit resets; the watchdog runs it then.
  const afterReset = has('--after-reset')
  const rawArgs = argv.slice()
  if (!cmd || cmd === 'help' || cmd === '--help') { out(readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n')); return }
  if (cmd === 'teams') {
    let ids = []
    try { ids = readdirSync(ROOT) } catch {}
    out(ids.map((id) => ({ id, name: id, ...(teamInfo(id) || {}) })))
    return
  }
  // Delete a team: stop its sessions (only with --force when any run) and its watchdog, and move its folder
  // (log, board, questions) to chatdeck-data/trash/teams, so it can still be recovered by hand.
  if (cmd === 'delete') {
    const id = explicitTeam || argv.shift()
    if (!id || !existsSync(dirOf(id))) fail('no team ' + (id || '') + ': give --team <id>')
    const force = has('--force')
    const live = membersDetailed(id)
    if (live.length && !force) fail(id + ' still has ' + live.length + ' running session(s): ' + live.map(nameOf).join(', ') + '. Add --force to stop them and delete the team.')
    for (const m of live) hc(['kill', m.address])
    const wname = (id + '-watch').toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 32)
    hc(['kill', wname])
    const dest = join(HOME, 'chatdeck-data', 'trash', 'teams', id + '-' + now().replace(/[:.]/g, '-'))
    mkdirSync(join(HOME, 'chatdeck-data', 'trash', 'teams'), { recursive: true })
    renameSync(dirOf(id), dest)
    out({ deleted: id, stopped: live.map(nameOf), movedTo: dest })
    return
  }
  if (cmd === 'rename') {
    const id = explicitTeam; const name = argv.join(' ').trim()
    const info = id && teamInfo(id)
    if (!info || !name) fail('rename needs --team <id> and a new name')
    info.name = name; writeFileSync(join(dirOf(id), 'team.json'), JSON.stringify(info, null, 2))
    out({ renamed: id, name })
    return
  }
  if (cmd === 'new') {
    const id = (argv.shift() || '').toLowerCase().replace(/[^a-z0-9-]/g, '-')
    if (!id) fail('new needs a team id')
    const name = flag('--name') || id
    const goal = flag('--goal') || argv.join(' ')
    const cwd = flag('--cwd') || process.cwd()
    if (!goal) fail('new needs --goal')
    if (teamInfo(id)) fail('team ' + id + ' already exists')
    mkdirSync(dirOf(id), { recursive: true })
    const info = { id, name, goal, cwd, started: now() }
    writeFileSync(join(dirOf(id), 'team.json'), JSON.stringify(info, null, 2))
    const pick = await pickModel(goal, 'lead')
    log(id, { kind: 'msg', from: 'you', to: 'lead', text: goal })
    const s = spawnClaude({ id, name: 'lead', role: 'lead', model: pick.model, effort: pick.effort, prompt: leadPrompt(id, info), cwd, outlive: true, picked: pick.by })
    if (!s.ok) fail('could not start the lead: ' + s.raw.stderr.trim())
    info.lead = s.address
    writeFileSync(join(dirOf(id), 'team.json'), JSON.stringify(info, null, 2))
    log(id, { kind: 'start', from: 'you', to: 'lead', address: s.address, role: 'lead', model: pick.model, effort: pick.effort, route: { choice: 'model', p: pick.p, why: pick.why, score: pick.score, conf: pick.conf } })
    ensureWatchdog(id)
    out({ team: id, lead: s.address, model: pick.model, effort: pick.effort })
    return
  }
  // Start the lead again for a team whose lead ended (the team's log and folder stay).
  if (cmd === 'relead') {
    const id = teamId
    const info = id && teamInfo(id)
    if (!info) fail('relead needs --team <id> of an existing team')
    const cur = info.lead && hcJson(['get', info.lead])
    const curT = cur && (cur.terminal || cur)
    if (curT && curT.state === 'live') fail('the lead (' + info.lead + ') is still running')
    const pick = await pickModel(info.goal, 'lead')
    const s = spawnClaude({ id, name: 'lead', role: 'lead', model: pick.model, effort: pick.effort, prompt: leadPrompt(id, info), cwd: info.cwd, outlive: true, picked: pick.by })
    if (!s.ok) fail('could not start the lead: ' + s.raw.stderr.trim())
    info.lead = s.address
    writeFileSync(join(dirOf(id), 'team.json'), JSON.stringify(info, null, 2))
    log(id, { kind: 'start', from: 'you', to: 'lead', address: s.address, role: 'lead', model: pick.model, effort: pick.effort, route: { choice: 'model', p: pick.p, why: pick.why, score: pick.score, conf: pick.conf } })
    out({ team: id, lead: s.address, model: pick.model, effort: pick.effort })
    return
  }
  if (!teamId) fail('no team: pass --team <id>, or run this from a team member')
  const info = teamInfo(teamId)
  if (!info) fail('no such team: ' + teamId)
  const myName = labelsOf(myTerm)['chatdeck.name'] || (me ? me : 'you')
  // Who's on the team (one hc get per terminal): only for the commands that need it.
  let rosterCache = null
  const rosterOf = () => (rosterCache ??= membersDetailed(teamId))
  const findMember = (n) => rosterOf().find((m) => nameOf(m) === n || m.address === n || m.name === n)

  if (cmd === 'start') {
    const roleFlag = flag('--role')
    const helper = flag('--helper')
    const cwd = flag('--cwd') || info.cwd
    const name = (argv.shift() || '').toLowerCase().replace(/[^a-z0-9-]/g, '-')
    const task = argv.shift() || ''
    const role = roleFlag || (helper ? 'helper' : 'implementer')
    if (!name || !task) fail('start needs a name and a task')
    // Started by the person (from Chatdeck, not from a team member): exactly who they asked for, attached to the lead.
    const byYou = !myTerm || !labelsOf(myTerm).team
    const wantModel = flag('--model'), wantEffort = flag('--effort')
    if (wantModel && !['haiku', 'sonnet', 'opus'].includes(wantModel)) fail('--model is haiku, sonnet or opus')
    if (wantEffort && !['low', 'medium', 'high', 'xhigh', 'max'].includes(wantEffort)) fail('--effort is low, medium, high, xhigh or max')
    if (rosterOf().some((m) => nameOf(m) === name)) fail('there is already a member called ' + name)
    // Reuse an idle worker when Jev thinks one fits.
    const idle = rosterOf().filter((m) => m.labels.role !== 'lead' && (m.status === 'idle' || m.status === 'done'))
    if (!helper && !byYou && idle.length && jevOn()) {
      const criteria = { new: 'Nobody idle fits this task well: start a new worker for it.' }
      for (const m of idle) criteria[nameOf(m)] = 'Idle ' + (m.labels.role || 'worker') + '. Last task: ' + (m.labels['chatdeck.task'] || 'unknown')
      const r = await ask({ task: task.slice(0, 4000) }, { pick: { type: 'choice', instructions: 'A team lead has a new task. Give it to an idle worker whose last task makes it a good fit (it keeps that context), or start a new worker.', criteria } })
      const c = 'fail' in r ? r : readChoice(r.answers.pick, criteria)
      if (!('fail' in c) && c.choice !== 'new') {
        const m = findMember(c.choice)
        hc(['send', m.address, 'Next task from ' + myName + ': ' + task])
        hc(['label', m.address, 'chatdeck.task=' + task.slice(0, 200)])
        log(teamId, { kind: 'reuse', from: myName, to: nameOf(m), text: task, route: { choice: 'reuse', p: Number(c.p.toFixed(2)), why: 'Last task: ' + (m.labels['chatdeck.task'] || '?') } })
        out({ reused: nameOf(m), address: m.address })
        return
      }
    }
    const pick = wantModel && wantEffort ? { model: wantModel, effort: wantEffort, why: 'set by you', p: null, by: 'you' } : await pickModel(task, role)
    if (wantModel) pick.model = wantModel
    if (wantEffort) pick.effort = wantEffort
    if (wantModel || wantEffort) { pick.why = 'set by you' + (wantModel && wantEffort ? '' : pick.by === 'jev' ? '; Jev picked the rest' : '; default for the rest'); pick.by = 'you' }
    const lead = info.lead || 'the lead'
    const leadLive = info.lead && (() => { const g = hcJson(['get', info.lead]); const x = g && (g.terminal || g); return x && x.state === 'live' })()
    const s = spawnClaude({ id: teamId, name, role, life: helper || 'worker', model: pick.model, effort: pick.effort, prompt: workerPrompt(teamId, info, name, role, task, lead), cwd, outlive: helper !== 'short', parent: byYou && leadLive ? info.lead : undefined, picked: pick.by })
    if (!s.ok) fail('could not start ' + name + ': ' + s.raw.stderr.trim())
    hc(['label', s.address, 'chatdeck.task=' + task.slice(0, 200)])
    // Tell the lead about a member the person added, so it plans with it instead of starting a duplicate.
    if (byYou && leadLive) hc(['send', info.lead, 'The person added "' + name + '" (' + role + ', ' + pick.model + ' · ' + pick.effort + ') to the team. Its responsibility: ' + task + '\nIt reports to you; give it work with "team send ' + name + ' ..." and include it in your plan.'])
    log(teamId, { kind: 'start', from: myName, to: name, address: s.address, role, life: helper || 'worker', model: pick.model, effort: pick.effort, text: task, route: { choice: 'model', p: pick.p, why: pick.why, score: pick.score, conf: pick.conf } })
    out({ started: name, address: s.address, model: pick.model, effort: pick.effort })
    return
  }
  const isLead = () => labelsOf(myTerm).role === 'lead'
  const byPersonCall = !myTerm || !labelsOf(myTerm).team
  if (cmd === 'watch') { out({ watchdog: ensureWatchdog(teamId) }); return }
  if (afterReset && (cmd === 'send' || cmd === 'start')) {
    const u = usage()
    const h = addHold(teamId, { cmd, args: rawArgs, by: myName, from: me, after: u.fiveHour && u.fiveHour.resetsAt })
    log(teamId, { kind: 'hold', from: myName, to: cmd === 'send' ? rawArgs[0] : rawArgs[0], text: (cmd === 'start' ? 'start ' : '') + rawArgs.filter((a) => !a.startsWith('--')).slice(1).join(' ').slice(0, 300), hold: h.id, after: h.after })
    ensureWatchdog(teamId)
    out({ held: h.id, runs: h.after ? 'when the 5-hour limit resets (' + h.after + ')' : 'at the next limit reset' })
    return
  }
  if (cmd === 'usage') { const u = usage(); out({ ...u, held: holdsOf(teamId).filter((h) => h.status === 'held').length }); return }
  if (cmd === 'holds') {
    const cancel = flag('--cancel')
    if (cancel) { const h = updateHold(teamId, cancel.toUpperCase(), { status: 'cancelled', doneAt: now() }); if (!h) fail('no hold ' + cancel); log(teamId, { kind: 'hold', from: myName, to: h.args[0], text: 'cancelled ' + h.id }); out({ cancelled: h.id }); return }
    out(holdsOf(teamId).filter((h) => has('--all') || h.status === 'held')); return
  }
  // Questions only the person can answer: members send theirs to the lead; the lead collects them here.
  if (cmd === 'ask') {
    if (!isLead() && !byPersonCall) fail('send questions to your lead with team report "..." : the lead collects the ones for the person')
    const options = flag('--options'), from = flag('--from')
    const q = argv.join(' ').trim()
    if (!q) fail('ask needs the question')
    const rec = addQuestion(teamId, { q, options: options ? options.split('|').map((s) => s.trim()).filter(Boolean) : [], from: from || myName, by: myName })
    log(teamId, { kind: 'ask', from: myName, to: 'you', text: q, question: rec.id })
    ensureWatchdog(teamId)
    out({ asked: rec.id, note: 'It shows in Coordination under "Questions for you". The answer comes back to you as a message. Carry on with other work, or end your turn.' })
    return
  }
  if (cmd === 'questions') { out(questionsOf(teamId).filter((q) => has('--all') || q.status === 'open')); return }
  if (cmd === 'answer') {
    const qid = argv.shift(); const text = argv.join(' ').trim()
    if (!qid || !text) fail('answer needs a question id and the answer')
    const q = updateQuestion(teamId, qid, { status: 'answered', answer: text, answeredAt: now() })
    if (!q) fail('no question ' + qid)
    const leadM = membersDetailed(teamId).find((m) => m.labels.role === 'lead')
    if (leadM) hc(['send', leadM.address, '<team-message from="you">Answer to ' + q.id + ' ("' + q.q.slice(0, 200) + '")' + (q.from && q.from !== 'lead' ? ', asked by ' + q.from : '') + ': ' + text + '</team-message>'])
    log(teamId, { kind: 'answer', from: 'you', to: 'lead', text: q.id + ': ' + text, question: q.id })
    out({ answered: q.id, sentTo: leadM ? leadM.address : null })
    return
  }
  if (cmd === 'drop-question') { const q = updateQuestion(teamId, argv.shift() || '', { status: 'dropped', answeredAt: now() }); if (!q) fail('no such question'); out({ dropped: q.id }); return }
  // The task board.
  if (cmd === 'board') {
    const b = boardOf(teamId)
    if (has('--json')) { out(b); return }
    out(STATUSES.map((s) => { const ts = b.tasks.filter((t) => t.status === s); return ts.length ? s.toUpperCase() + '\n' + ts.map((t) => '  ' + t.id + '  ' + t.title + (t.owner ? '  [' + t.owner + ']' : '') + (t.after ? '  (after ' + t.after + ')' : '')).join('\n') : null }).filter(Boolean).join('\n\n') || 'The board is empty.')
    return
  }
  if (cmd === 'task') {
    const sub = argv.shift()
    if (sub === 'add') {
      const forName = flag('--for'), notes = flag('--notes'), after = flag('--after')
      const title = argv.join(' ').trim(); if (!title) fail('task add needs a title')
      if (forName && !findMember(forName)) fail('no member named ' + forName)
      const t = addTask(teamId, { title, notes, owner: forName ? forName.toLowerCase() : null, after: after ? after.toUpperCase() : null }, myName)
      log(teamId, { kind: 'task', from: myName, to: t.owner || 'board', text: t.id + ' added: ' + title, task: t.id })
      // A task for a named member is also a message to it, so an idle member starts on it.
      if (t.owner && !after) { const m = findMember(t.owner); const fy = takeFyis(teamId, t.owner); hc(['send', m.address, (fy.length ? fyiBlock(fy) + '\n\n' : '') + '<team-message from="' + myName + '">New task ' + t.id + ' on the board for you: ' + title + (notes ? '\n' + notes : '') + '\nMark it with "team task take ' + t.id + '" when you start and "team task done ' + t.id + ' \"<what you did>\"" when it is finished.</team-message>']) }
      ensureWatchdog(teamId)
      out(t); return
    }
    const tid = (argv.shift() || '').toUpperCase()
    if (sub === 'next') {
      const t = nextTaskFor(teamId, myName)
      if (!t) { out({ none: true, note: 'Nothing open for you on the board: report to the lead that you are free.' }); return }
      out(changeTask(teamId, t.id, { owner: myName, status: 'doing' }, myName, 'taken')); log(teamId, { kind: 'task', from: myName, to: 'board', text: t.id + ' taken: ' + t.title, task: t.id }); return
    }
    if (!tid) fail('task ' + sub + ' needs a task id')
    if (sub === 'take') { const t = changeTask(teamId, tid, { owner: myName, status: 'doing' }, myName, 'taken'); if (!t) fail('no task ' + tid); log(teamId, { kind: 'task', from: myName, to: 'board', text: t.id + ' taken: ' + t.title, task: t.id }); out(t); return }
    if (sub === 'done') { const note = argv.join(' '); const t = changeTask(teamId, tid, { status: 'done', result: note || undefined }, myName, 'done' + (note ? ': ' + note.slice(0, 200) : '')); if (!t) fail('no task ' + tid); log(teamId, { kind: 'task', from: myName, to: 'board', text: t.id + ' done: ' + t.title + (note ? ' (' + note.slice(0, 200) + ')' : ''), task: t.id }); out(t); return }
    if (sub === 'move') { const st = (argv.shift() || '').toLowerCase(); if (!STATUSES.includes(st)) fail('status is one of ' + STATUSES.join(', ')); const note = argv.join(' '); const t = changeTask(teamId, tid, { status: st }, myName, 'moved to ' + st + (note ? ': ' + note.slice(0, 200) : '')); if (!t) fail('no task ' + tid); log(teamId, { kind: 'task', from: myName, to: 'board', text: t.id + ' → ' + st + (note ? ' (' + note.slice(0, 200) + ')' : ''), task: t.id }); out(t); return }
    if (sub === 'assign') { const who = (argv.shift() || '').toLowerCase(); if (!findMember(who)) fail('no member named ' + who); const t = changeTask(teamId, tid, { owner: who }, myName, 'assigned to ' + who); if (!t) fail('no task ' + tid); log(teamId, { kind: 'task', from: myName, to: who, text: t.id + ' assigned: ' + t.title, task: t.id }); out(t); return }
    if (sub === 'remove') { const b = boardOf(teamId); const t = b.tasks.find((x) => x.id === tid); if (!t) fail('no task ' + tid); b.tasks = b.tasks.filter((x) => x.id !== tid); writeFileSync(join(dirOf(teamId), 'board.json'), JSON.stringify(b, null, 2)); log(teamId, { kind: 'task', from: myName, to: 'board', text: t.id + ' removed: ' + t.title, task: t.id }); out({ removed: tid }); return }
    fail('task commands: add, next, take, done, move, assign, remove')
  }
  // Permission rules for the team's folder, proposed from the commands members ran, applied only when the person says so.
  if (cmd === 'perms') {
    const info = teamInfo(teamId); if (!info) fail('perms needs --team <id>')
    const add = flag('--apply'), remove = flag('--remove')
    if (add || remove) { const allow = setRules(info, add ? add.split(',').map((s) => s.trim()).filter(Boolean) : [], remove ? remove.split(',').map((s) => s.trim()).filter(Boolean) : []); log(teamId, { kind: 'perms', from: 'you', to: 'team', text: (add ? 'allowed ' + add : '') + (add && remove ? '; ' : '') + (remove ? 'removed ' + remove : '') }); out({ file: settingsPathOf(info), allow }); return }
    const proposals = proposeRules(info, teamTranscripts(teamId))
    out({ file: settingsPathOf(info), applied: appliedRules(info), proposals, rarelyRun: proposals.rare })
    return
  }
  // "send --now": the lead (or the person) stops the member's current turn and gives it the message at once.
  if (cmd === 'send' && has('--now')) {
    const to = argv.shift()
    const text = argv.join(' ')
    if (!to || !text) fail('send --now needs a recipient and a message')
    const target = findMember(to)
    if (!target) fail('no member named ' + to)
    const byPerson = !myTerm || !labelsOf(myTerm).team
    if (!byPerson && labelsOf(myTerm).role !== 'lead') fail('only the lead can interrupt a member: send it to the lead instead (team report "...")')
    const g = hcJson(['get', target.address]); const tt = g && (g.terminal || g)
    const st = tt && tt.status && (tt.status.state || tt.status)
    let interrupted = false
    if (st === 'working') {
      hc(['interrupt', target.address])
      hc(['wait', target.address, '--timeout', '10'])
      interrupted = true
    }
    const note = interrupted ? ' (You were stopped mid-turn for this. Take it into account now, then carry on or change course.)' : ''
    const fyNow = takeFyis(teamId, nameOf(target))
    const r = hc(['send', target.address, (fyNow.length ? fyiBlock(fyNow) + '\n\n' : '') + '<team-message from="' + myName + '" urgent="true">' + text + '</team-message>' + note])
    if (r.code !== 0) fail('could not deliver to ' + to + (st === 'blocked' ? ': it is waiting on a question or permission' : '') + ': ' + (r.stderr || r.stdout).trim().split('\n')[0])
    log(teamId, { kind: 'msg', from: myName, to, text, route: { choice: 'direct', why: interrupted ? 'interrupted its turn' : 'it was not working, so sent as is' }, urgent: true })
    out({ sent: 'direct', interrupted })
    return
  }
  if (cmd === 'send' || cmd === 'report') {
    const forceDirect = has('--direct')
    const fyi = has('--fyi')
    const to = cmd === 'report' ? 'lead' : argv.shift()
    const text = argv.join(' ')
    if (!to || !text) fail(cmd + ' needs a recipient and a message')
    const target = findMember(to)
    if (!target) fail('no member named ' + to)
    // An FYI needs no reply: it waits and goes out with the recipient's next real message (or while it is busy anyway).
    if (fyi) {
      addFyi(teamId, { to: nameOf(target), from: myName, text })
      log(teamId, { kind: 'fyi', from: myName, to: nameOf(target), text })
      ensureWatchdog(teamId)
      out({ held: 'fyi', note: 'Delivered with ' + nameOf(target) + "'s next message, or at its next step if it is working. It starts no turn of its own." })
      return
    }
    const withFyis = (m, body) => { const fy = takeFyis(teamId, nameOf(m)); return (fy.length ? fyiBlock(fy) + '\n\n' : '') + body }
    const leadM = rosterOf().find((m) => m.labels.role === 'lead')
    let route = { choice: 'direct' }
    const involvesLead = to === 'lead' || target.labels.role === 'lead' || myName === 'lead' || labelsOf(myTerm).role === 'lead'
    if (!involvesLead && !forceDirect) {
      const criteria = {
        direct: 'A fact, answer or hand-off the recipient needs that does not change the plan, the API or anyone else\'s work.',
        lead: 'Changes the plan, an interface or contract, priorities, or other members\' work; or needs a decision.',
      }
      const r = await ask({ from: myName, to, message: text.slice(0, 4000), goal: info.goal }, { pick: { type: 'choice', instructions: 'Team members of a coding team message each other. Should this message go straight to its recipient, or through the team lead first?', criteria } })
      const c = 'fail' in r ? r : readChoice(r.answers.pick, criteria)
      route = 'fail' in c ? { choice: 'unsure', p: c.p ? Number(c.p.toFixed(2)) : null, why: c.fail === 'off' ? 'Jev off: through the lead (--direct for a plain fact)' : 'Jev ' + c.fail + ', so through the lead' } : { choice: c.choice, p: Number(c.p.toFixed(2)), why: criteria[c.choice] }
    }
    const viaLead = (route.choice === 'lead' || route.choice === 'unsure') && leadM
    if (viaLead) hc(['send', leadM.address, withFyis(leadM, '<team-message from="' + myName + '" to="' + to + '">' + text + '</team-message> Relay it to ' + to + ', change it, or answer it yourself.')])
    else hc(['send', target.address, withFyis(target, '<team-message from="' + myName + '">' + text + '</team-message>')])
    log(teamId, { kind: 'msg', from: myName, to, text, route })
    // Members can only work on a board task they have taken: say so when the recipient has none.
    let warn
    if (!viaLead && target.labels.role !== 'lead' && target.labels['chatdeck.gate']) {
      const open = boardOf(teamId).tasks.filter((t) => t.owner === nameOf(target) && t.status !== 'done')
      if (!open.length) warn = nameOf(target) + ' has no task on the board, so it cannot act on this beyond reading. If this is work, add it: team task add "<title>" --for ' + nameOf(target)
    }
    out({ sent: viaLead ? 'through lead' : 'direct', route, ...(warn ? { warning: warn } : {}) })
    return
  }
  // Bring ended members back, each into its own conversation, attached to the (live or resumed) lead.
  if (cmd === 'resume') {
    const dry = has('--dry')
    const reason = flag('--reason')
    // --old-lead: end a lead that was started fresh and bring back the previous lead's conversation instead.
    const oldLead = has('--old-lead')
    const info = teamInfo(teamId)
    if (!info) fail('resume needs --team <id> of an existing team')
    const only = argv.map((n) => n.toLowerCase())
    const liveMs = membersDetailed(teamId)
    const live = new Set(liveMs.map(nameOf))
    const { byName, stopped } = formerMembers(teamId)
    if (oldLead) {
      const cur = liveMs.find((m) => m.labels.role === 'lead')
      const prev = readLog(teamId).filter((e) => (e.kind === 'start' || e.kind === 'resume') && e.to === 'lead' && e.address && e.address !== (cur && cur.address)).pop()
      if (!prev) fail('there is no earlier lead to bring back')
      if (!dry && cur) { hc(['kill', cur.address]); for (let i = 0; i < 20 && (() => { const g = hcJson(['get', cur.address]); const x = g && (g.terminal || g); return x && x.state === 'live' })(); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250) }
      live.delete('lead')
      byName.set('lead', prev)
    }
    const plan = [], skipped = []
    for (const [name, e] of byName) {
      if (only.length && !only.includes(name)) continue
      if (live.has(name)) continue
      if (stopped.has(name)) { if (only.length) skipped.push({ name, why: 'stopped with team stop' }); continue }
      if (e.life === 'short' && !only.length) continue
      const g = hcJson(['get', e.address]); const term = g && (g.terminal || g); const L = labelsOf(term)
      const sid = sessionOf(e.address, L)
      if (!sid) { skipped.push({ name, why: 'no saved conversation' }); continue }
      plan.push({ name, role: L.role || e.role, life: L.life || e.life, model: L['chatdeck.model'] || e.model, effort: L['chatdeck.effort'] || e.effort, picked: L['chatdeck.picked'], task: L['chatdeck.task'] || e.text, sid, cwd: (term && term.cwd) || info.cwd })
    }
    if (dry) { out({ would: plan.map((p) => ({ name: p.name, role: p.role, model: p.model, effort: p.effort, session: p.sid })), skipped }); return }
    if (!plan.length) { out({ resumed: [], skipped, note: 'nobody to resume' }); return }
    plan.sort((a, b) => (b.role === 'lead') - (a.role === 'lead'))
    const leadNow = oldLead ? null : liveMs.find((m) => m.labels.role === 'lead')
    let lead = leadNow ? leadNow.address : null
    const workers = plan.filter((p) => p.role !== 'lead').map((p) => p.name)
    const resumed = []
    for (const p of plan) {
      const isLead = p.role === 'lead'
      const note = isLead
        ? 'Herdr restarted and the team was resumed. You are the lead again' + (workers.length ? '; these members are back in their own conversations: ' + workers.join(', ') : '') + '. Check where each one stands with "team ls" and carry on with the plan.'
        : reason === 'gate'
          ? 'Chatdeck restarted you in this same conversation so the team\'s task-board rule applies to you. From now on you can only work on a board task you have taken: "team task take <id>" for one assigned to you, or "team task next" for the next open one. Without one you can still read and use team commands; ask the lead for a task with team report. Your lead is ' + (lead || 'not running') + '. If you were in the middle of something, make sure it is your task on the board, then carry on.'
          : 'Herdr restarted and you were resumed in this conversation. Your lead is now ' + (lead || 'not running yet') + '. Carry on where you left off: finish what you were doing, then report with "team report". ' + LONG_NOTE
      const s = spawnClaude({ id: teamId, name: p.name, role: p.role, life: isLead ? undefined : p.life, model: p.model, effort: p.effort, prompt: note, cwd: p.cwd, outlive: true, parent: isLead ? undefined : lead || undefined, picked: p.picked, resume: p.sid, task: isLead ? undefined : p.task })
      if (!s.ok) { skipped.push({ name: p.name, why: s.raw.stderr.trim().slice(0, 200) }); continue }
      if (isLead) { lead = s.address; info.lead = s.address; writeFileSync(join(dirOf(teamId), 'team.json'), JSON.stringify(info, null, 2)) }
      log(teamId, { kind: 'resume', from: myName, to: p.name, address: s.address, role: p.role, life: p.life, model: p.model, effort: p.effort, text: 'resumed its conversation' })
      resumed.push({ name: p.name, address: s.address })
    }
    // A lead that was already running hears who came back.
    ensureWatchdog(teamId)
    if (leadNow && resumed.length) hc(['send', leadNow.address, 'Resumed in their own conversations: ' + resumed.map((r) => r.name).join(', ') + '. They report to you; check where each one stands with "team ls".'])
    out({ resumed, skipped })
    return
  }
  // Restart members in their own conversations (to pick up new settings such as the task-board gate).
  // A working member is left alone unless --force: the watchdog reloads it once it's idle.
  if (cmd === 'reload') {
    const force = has('--force'), reason = flag('--reason') || 'gate'
    const names = argv.length ? argv.map((n) => n.toLowerCase()) : rosterOf().filter((m) => m.labels.role !== 'lead' && !m.labels['chatdeck.gate']).map(nameOf)
    const done = [], skipped = []
    for (const n of names) {
      const m = findMember(n)
      if (!m) { skipped.push({ name: n, why: 'not running' }); continue }
      if (m.labels.role === 'lead') { skipped.push({ name: n, why: 'the lead has no gate' }); continue }
      if (m.status === 'working' && !force) { skipped.push({ name: n, why: 'working: reloads once idle' }); continue }
      if (m.status === 'blocked') { skipped.push({ name: n, why: 'waiting on a prompt' }); continue }
      hc(['kill', m.address])
      for (let i = 0; i < 40 && (() => { const g = hcJson(['get', m.address]); const x = g && (g.terminal || g); return x && x.state === 'live' })(); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250)
      done.push(n)
    }
    let resumed = null
    if (done.length) { const r = spawnSync('node', [join(HOME, 'mods', 'chatdeck', 'bin', 'team.mjs'), 'resume', ...done, '--reason', reason, '--team', teamId], { encoding: 'utf8', env: process.env }); try { resumed = JSON.parse(r.stdout) } catch { resumed = { error: (r.stderr || r.stdout || '').trim().slice(0, 300) } } }
    out({ reloaded: done, skipped, resumed })
    return
  }
  if (cmd === 'stop') {
    const m = findMember(argv.shift() || '')
    if (!m) fail('no such member')
    hc(['kill', m.address])
    log(teamId, { kind: 'stop', from: myName, to: nameOf(m) })
    out({ stopped: nameOf(m) })
    return
  }
  // "running": a working member that has been in one tool call for a minute or more; messages reach it only once that ends.
  if (cmd === 'ls') {
    out(rosterOf().map((m) => {
      const r = m.status === 'working' ? runningOf(m.address) : null
      const long = r && r.secs >= 60 ? r.tool + ': ' + r.what + ' (' + (r.secs >= 3600 ? Math.floor(r.secs / 3600) + 'h ' : '') + Math.floor((r.secs % 3600) / 60) + 'm)' : undefined
      return { name: nameOf(m), address: m.address, status: m.status, running: long, role: m.labels.role, life: m.labels.life, model: m.labels['chatdeck.model'], effort: m.labels['chatdeck.effort'], task: m.labels['chatdeck.task'] }
    }))
    return
  }
  if (cmd === 'log') { const asJson = has('--json'); const L = readLog(teamId); if (asJson) out(L); else out(L.map((e) => e.t.slice(11, 16) + '  ' + e.from + ' → ' + e.to + '  ' + (e.kind !== 'msg' ? '[' + e.kind + '] ' : '') + (e.text || '') + (e.route && e.route.choice !== 'direct' ? '  (Jev: ' + e.route.choice + ')' : '')).join('\n')); return }
  if (cmd === 'digest') {
    const since = flag('--since') || new Date(Date.now() - 3600000).toISOString()
    const writeIt = has('--write')
    const L = readLog(teamId).filter((e) => e.t >= since)
    const needs = rosterOf().filter((m) => m.status === 'blocked').map((m) => ({ who: nameOf(m), text: 'needs you (blocked on a question or permission).' }))
    for (const e of L) if (e.to === 'you') needs.push({ who: e.from, text: e.text })
    const done = rosterOf().filter((m) => m.status === 'done').map((m) => ({ who: nameOf(m), text: 'finished: ' + (m.labels['chatdeck.task'] || 'its task') }))
    const prog = rosterOf().filter((m) => m.status === 'working').map((m) => ({ who: nameOf(m), text: 'is working on ' + (m.labels['chatdeck.task'] || 'its task') }))
    const msgs = L.filter((e) => e.kind === 'msg')
    const d = { team: teamId, name: info.name, since, at: now(), needs, done, prog,
      jev: 'routed ' + msgs.length + ' messages: ' + msgs.filter((e) => !e.route || e.route.choice === 'direct').length + ' direct, ' + msgs.filter((e) => e.route && e.route.choice !== 'direct').length + ' via lead',
      summary: argv.join(' ') || null }
    if (writeIt) writeFileSync(join(dirOf(teamId), 'digest.json'), JSON.stringify(d, null, 2))
    out(d)
    return
  }
  fail('unknown command ' + cmd + ' (see team help)')
}
main().catch((e) => fail(String(e && e.stack || e)))
