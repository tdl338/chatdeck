#!/usr/bin/env node
// A team's watchdog: one per team, started by the team's own commands (team new, start, resume, ...).
// Every 20 seconds it
//   - runs commands held with --after-reset once the 5-hour usage limit has reset,
//   - tells members that stopped on a usage limit to carry on once it resets,
//   - nudges a stalled team: everyone idle for 5 minutes, a member whose turn ended without a report,
//     a member stuck on a permission prompt or question for 3 minutes, or one that never got past starting up,
//   - nudges a stalled member, whatever the others are doing: idle for 10 minutes with a task in Doing, or with one
//     assigned to it that it never took; the lead hears of it when a reminder didn't help,
//   - compacts a member whose context grew large, while it is idle between tasks,
//   - hands FYIs to members that are busy anyway (they land between tool calls, starting no turn),
//   - delivers routine reports held for the idle lead, several in one turn,
//   - reminds the lead of a short helper's result waiting in Review, and accepts it when the lead doesn't answer.
// It writes what it does to the team log (kind "watch"), including a message it could not deliver, and ends when the
// team has had no live member for 10 minutes. It runs under a small supervisor: when Chatdeck's code changes on disk
// it exits and the supervisor starts it again on the new code, so an update reaches it without a restart by hand.
//   node watchdog.mjs --team <id> [--once]
import { readFileSync, openSync, readSync, fstatSync, closeSync, existsSync, readdirSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { snapshot as wipSnapshot } from './wip.mjs'
import { loadConfig as healConfig } from './heal.mjs'
import { judge, candidateLine, keepsOf, CLOSE } from './closing.mjs'
import { readInstalled } from './stages.mjs'
import { fileURLToPath } from 'node:url'
import { noteCause, readCauses, causeFor, turnTokens, progressOf, wakeRecord, appendWake } from './wakes.mjs'
import { watchdogCode, idleNudgeLogText, doneIdsOf, byRank, heldReportsOf, takeHeldReports, addHeldReport, REPORT_HOLD_MS, requestsOf, HOME, SESSIONS, hc, hcJson, labelsOf, readJson, writeJson, teamFile, appendLog, readLog, usage, holdsOf, updateHold, fyisOf, takeFyis, addFyi, fyiBlock, boardOf, boardSig, idleNudgeDue, questionsOf, checkpointDue, carryOnText, retryStep, RETRY_MAX, interruptedTasks, markInterrupted, clearInterrupted, lastCheckpoint, workdirOf, sweepQuestions, archiveLog, untoldDefaults, updateQuestion, now } from './teamkit.mjs'

const argv = process.argv.slice(2)
// --all: one watchdog for every team (Chatdeck starts this one); --team <id>: just that team (one look with --once,
// and the self-test). --teams a,b limits --all to those teams.
const ALL = argv.includes('--all')
let id = argv.indexOf('--team') >= 0 ? argv[argv.indexOf('--team') + 1] : null
if (!ALL && !id) { process.stderr.write('watchdog: --team <id> or --all needed\n'); process.exit(1) }
const ONLY = argv.indexOf('--teams') >= 0 ? String(argv[argv.indexOf('--teams') + 1] || '').split(',').filter(Boolean) : null
const ONCE = argv.includes('--once')
// --dry: one look, printing what it would do; it sends nothing and changes no file.
const DRY = argv.includes('--dry')
// Slash commands go out as from no terminal: from inside one (the watchdog runs in an hc terminal) hc may wrap
// the text in an <hc from=…> tag, and Claude Code would take it as a chat message instead of a command.
const sendCommand = (address, text) => { if (DRY) { process.stdout.write('[dry] hc send ' + address + ' "' + text.slice(0, 140) + '"\n'); return { code: 0 } } const env = { ...process.env }; delete env.HC_TERMINAL_ID; const r = spawnSync('hc', ['send', address, text], { encoding: 'utf8', env }); return { code: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' } }
const send = (args) => DRY ? (process.stdout.write('[dry] hc send ' + args.slice(0, -1).join(' ') + ' "' + String(args.at(-1)).slice(0, 140) + '"\n'), { code: 0 }) : hc(['send', ...args])
const MIN = 60000
const T = { idle: 5 * MIN, blocked: 3 * MIN, noReportTurn: 2 * MIN, compactIdle: 3 * MIN, compactEvery: 30 * MIN, gone: 10 * MIN, review: 10 * MIN, autoAccept: 30 * MIN, stall: 10 * MIN, noStatus: 3 * MIN, retry: 2 * MIN }
// The supervised watchdog (--child) exits with RESTART when its code changed; the supervisor starts it again.
const CHILD = argv.includes('--child'), RESTART = 75
const CODE = watchdogCode().stamp, PARENT = process.ppid
// Compaction thresholds. afterTask: a member that has just finished a task and holds none in Doing.
const CTX = { member: 200000, lead: 300000, afterTask: 150000 }
const TEAM = join(HOME, 'mods', 'chatdeck', 'bin', 'team.mjs')

const say = (to, text) => { if (!DRY) appendLog(id, { kind: 'watch', from: 'watchdog', to, text }); process.stdout.write((DRY ? '[dry] ' : '') + new Date().toLocaleTimeString() + '  ' + to + ': ' + text + '\n') }
let stateFile = id ? teamFile(id, 'watch-state.json') : null
const setTeam = (t) => { id = t; stateFile = teamFile(t, 'watch-state.json') }
// The shared watchdog's own state: its code and heartbeat (team.mjs replaces one on older code) and its pid.
const GLOBAL = join(HOME, 'chatdeck-data', 'watch.json')
const ROOT = join(HOME, 'chatdeck-data', 'teams')
// Every team's folder, but not a self-test's throwaway team (it runs without a watchdog on purpose).
function teamsToWatch() {
  let ds = []
  try { ds = readdirSync(ROOT, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) } catch {}
  return ONLY ? ds.filter((d) => ONLY.includes(d)) : ds.filter((d) => !d.startsWith('selftest-'))
}
// One look at the terminals per round, shared by all teams (roster() asks for it).
let lsCache = null
const hasLive = (t) => ((lsCache || hcJson(['ls']) || {}).terminals || []).some((x) => x.state === 'live' && x.name && x.name.startsWith(t.slice(0, 20)))

function tail(path, max = 96 * 1024) {
  try {
    const fd = openSync(path, 'r')
    try { const size = fstatSync(fd).size, len = Math.min(size, max), b = Buffer.alloc(len); readSync(fd, b, 0, len, size - len); const t = b.toString('utf8'); return len < size ? t.slice(t.indexOf('\n') + 1) : t } finally { closeSync(fd) }
  } catch { return '' }
}
// The last lines of a terminal's screen, for saying what a member is stuck on.
function screenEnd(address) {
  const r = hc(['read', address])
  return (r.stdout || '').split('\n').map((l) => l.replace(/[─━▔▁]+/g, '').trim()).filter(Boolean).slice(-6).join(' / ').slice(0, 300)
}
const bridgeOf = (address) => readJson(join(SESSIONS, address + '.json'), null)
// The last thing the agent wrote: was it Claude Code's own error message for a usage limit?
function stoppedOnLimit(address) {
  const b = bridgeOf(address); if (!b || !b.transcript_path) return false
  const lines = tail(b.transcript_path).split('\n').filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    let e; try { e = JSON.parse(lines[i]) } catch { continue }
    if (e.type !== 'assistant') continue
    const text = JSON.stringify(e.message && e.message.content || '')
    return Boolean(e.isApiErrorMessage || (e.message && e.message.model === '<synthetic>')) && /limit|429|rate.?limit|usage/i.test(text)
  }
  return false
}
// The newest assistant record of a member's transcript: { error, limit, at, key, text } or null. An API error that is not a usage limit
// (overloaded, 5xx, a dropped connection) ends the turn the same way, and the member sits idle until told to carry on (B5).
function lastAssistant(address) {
  const b = bridgeOf(address); if (!b || !b.transcript_path) return null
  const lines = tail(b.transcript_path).split('\n').filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    let e; try { e = JSON.parse(lines[i]) } catch { continue }
    if (e.type !== 'assistant') continue
    const text = JSON.stringify((e.message && e.message.content) || '')
    const error = Boolean(e.isApiErrorMessage || (e.message && e.message.model === '<synthetic>'))
    return { error, limit: error && /limit|429|rate.?limit|usage/i.test(text), at: e.timestamp ? Date.parse(e.timestamp) : 0, key: e.uuid || e.timestamp || String(i), text: text.slice(0, 160) }
  }
  return null
}
function contextTokens(address) {
  const b = bridgeOf(address); const u = b && b.context_window && b.context_window.current_usage
  return u ? (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : 0
}

function roster() {
  const ls = lsCache || hcJson(['ls']) || { terminals: [] }
  const out = []
  for (const t of ls.terminals || []) {
    if (t.state !== 'live' || !t.name || !t.name.startsWith(id.slice(0, 20))) continue
    const g = hcJson(['get', t.address]); const x = g && (g.terminal || g); const L = labelsOf(x)
    if (L.team !== id) continue
    const st = x.status && typeof x.status === 'object' ? x.status : { state: x.status || t.status }
    // No status at all from a Claude Code terminal: its session never started (Herdr shows nothing until it does), as
    // when it waits on a prompt before the first turn. tick() treats that as stuck once it lasts.
    const prog = String((x.argv || (x.foreground && x.foreground.argv) || [])[0] || '')
    const claude = /(^|[\\/])claude(\.exe|\.cmd)?$/i.test(prog)
    out.push({ address: t.address, name: L['chatdeck.name'] || t.name, role: L.role || 'worker', life: L.life || null, gated: Boolean(L['chatdeck.gate']), state: st.state === 'error' ? 'blocked' : st.state || 'idle', kind: st.kind || null, msg: st.msg || null, noStatus: claude && !st.state })
  }
  return out
}

function runHeld(h, lead) {
  if (DRY) { say(h.args[0] || 'team', 'would run held ' + h.id + ' (' + h.cmd + ')'); return }
  const from = h.from && hcJson(['get', h.from]) ? h.from : lead && lead.address
  const r = spawnSync('node', [TEAM, h.cmd, ...h.args, '--team', id], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: from || '' } })
  updateHold(id, h.id, { status: r.status === 0 ? 'sent' : 'failed', doneAt: now(), result: (r.stdout || r.stderr || '').slice(0, 300) })
  say(h.args[0] || 'team', 'usage limit reset: ran held ' + h.id + ' (' + h.cmd + ')' + (r.status === 0 ? '' : ', which failed: ' + (r.stderr || '').trim().slice(0, 200)))
  // Refused: the one who held it gets the exact error, so it can fix the command and send it again.
  if (r.status !== 0 && from) hc(['send', from, '<team-message from="watchdog">Your held command ' + h.id + ' ran after the usage limit reset and was refused, so nothing went out:\n' + (r.stderr || r.stdout || '').trim().slice(0, 1200) + '\nThe command was: team ' + h.cmd + ' ' + h.args.map((a) => /\s/.test(a) ? JSON.stringify(a) : a).join(' ') + '</team-message>'])
}

// The member's git head in its own folder (the wake ledger compares it before and after a turn).
const headOf = (name) => { const cwd = workdirOf(id, name); const r = cwd ? spawnSync('git', ['-C', cwd, 'rev-parse', 'HEAD'], { encoding: 'utf8' }) : null; return r && r.status === 0 ? r.stdout.trim() : null }
let startScanned = false   // B7: the look for interrupted tasks is made once when this watchdog starts
function tick() {
  const S = readJson(stateFile, { members: {}, idleSince: null, idleNudged: false, limitStopped: {}, emptySince: null })
  const t = Date.now()
  const ms = roster()
  const lead = ms.find((m) => m.role === 'lead')
  if (!ms.length) { S.emptySince = S.emptySince || t; if (!DRY) writeJson(stateFile, S); return t - S.emptySince < T.gone } else S.emptySince = null
  const u = usage()
  if (DRY) process.stdout.write('[dry] sees ' + ms.map((m) => m.name + ' ' + m.state + (m.kind ? '(' + m.kind + ')' : '') + ' ' + Math.round(contextTokens(m.address) / 1000) + 'k').join(', ') + '; usage 5h ' + (u.fiveHour ? u.fiveHour.pct + '%' : '?') + ', ' + u.advice + '\n')
  const limitNear = u.known && u.fiveHour && u.fiveHour.pct >= 98
  // Which code this watchdog runs: a team command that finds it out of date restarts it (ensureWatchdog).
  S.code = CODE; S.beat = t
  // A team message: logged when it went out, and when it could not be delivered (Herdr refused it, or the terminal is
  // gone), so a nudge that never arrived shows in the log. A failed one is tried again after T.retry, not every tick.
  S.failed = S.failed || {}
  // T92: what is about to wake a member, for the wake ledger (wakes.mjs). Measuring only; never throws.
  const wakeNote = (address, cause, from) => { if (DRY) return; try { const m = ms.find((y) => y.address === address); if (m) noteCause(id, m.name, cause, from || 'watchdog') } catch {} }
  const tell = (key, to, address, text, what) => {
    if (S.failed[key] && t - S.failed[key] < T.retry) return false
    const r = send([address, text])
    if (r.code === 0) { delete S.failed[key]; if (what) say(to, what); wakeNote(address, 'nudge:' + String(key).split(':')[0]); return true } // what: null = deliver without a log line (a repeat of a state already logged)
    if (!S.failed[key]) say(to, 'could not deliver (' + (what || key) + '): ' + String(r.stderr || r.stdout || 'hc send failed').trim().split('\n')[0].slice(0, 160))
    S.failed[key] = t
    return false
  }

  // B2/B5: snapshot a member's uncommitted work (its Doing task, else its own key); never touches its branch, index or stash.
  const snapshotOf = (m, why) => {
    try {
      const cwd = workdirOf(id, m.name); if (!cwd) return null
      const x = boardOf(id).tasks.filter((y) => y.owner === m.name && y.status === 'doing').sort(byRank)[0]
      const r = wipSnapshot(cwd, { team: id, task: x ? x.id : '_' + m.name, why, member: m.name })
      if (r.sha) say(m.name, 'snapshot #' + r.n + ' of its uncommitted work (' + why + ')')
      return r
    } catch { return null }
  }
  // 0a. After a restart (B7): a Doing task whose owner's conversation is gone is marked interrupted, its tree is snapshotted and the lead
  //     is told the command that brings the member back. With `team heal set auto_resume=on` the watchdog resumes it itself.
  S.interrupted = S.interrupted || {}
  const liveNames = new Set(ms.map((m) => m.name))
  for (const tid of Object.keys(S.interrupted)) if (liveNames.has(S.interrupted[tid].owner)) { if (!DRY) { try { clearInterrupted(id, tid) } catch {} } delete S.interrupted[tid] }
  if (!startScanned) {
    startScanned = true
    const found = interruptedTasks(id, liveNames).filter((f) => !S.interrupted[f.task.id])
    let auto = false; try { auto = Boolean(healConfig().auto_resume) } catch {}
    const names = []
    for (const f of found) {
      const x = f.task, cwd = workdirOf(id, f.owner)
      if (DRY) { say(f.owner, 'would mark ' + x.id + ' interrupted (its conversation is gone)' + (auto ? ' and resume it' : '')); continue }
      let snap = null
      try { if (cwd) snap = wipSnapshot(cwd, { team: id, task: x.id, why: 'interrupted by a restart', member: f.owner }) } catch {}
      try { markInterrupted(id, x.id, { owner: f.owner, snapshot: snap && snap.sha ? snap.n : null }) } catch {}
      S.interrupted[x.id] = { owner: f.owner, at: t }
      say(f.owner, x.id + ' interrupted (its conversation is gone)' + (snap && snap.sha ? '; snapshot #' + snap.n + ' of its uncommitted work' : ''))
      names.push(f.owner)
    }
    if (names.length && !DRY) {
      if (auto) {
        const r = spawnSync('node', [TEAM, 'resume', ...names, '--reason', 'interrupted by a restart', '--team', id], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: '' } })
        say('team', r.status === 0 ? 'auto_resume: resumed ' + names.join(', ') : 'auto_resume failed for ' + names.join(', ') + ': ' + String(r.stderr || r.stdout).trim().split('\n')[0].slice(0, 160))
      } else if (lead) tell('interrupted', 'lead', lead.address, '<team-message from="watchdog">After the restart these tasks have no conversation: ' + found.map((f) => f.task.id + ' (' + f.owner + ')').join(', ') + '. Their work is snapshotted. Bring them back: team resume ' + names.join(' ') + ' (or team task handoff <T id> --new <name>). To do this by itself next time: team heal set auto_resume=on.</team-message>', 'told the lead about ' + names.length + ' interrupted task(s)')
    }
  }
  // 0. A limit nearly used up (B5): at 95% or more of the 5-hour use each working member is asked once to checkpoint, and every
  //    member's uncommitted work is snapshotted, so a stop on the limit loses nothing. Once per window.
  const pct5 = u.known && u.fiveHour ? u.fiveHour.pct : 0, winKey = (u.fiveHour && u.fiveHour.resetsAt) || 'window'
  if (pct5 < 90) S.nearAsked = null
  else if (pct5 >= 95 && S.nearAsked !== winKey) {
    if (DRY) say('team', 'would ask working members to checkpoint and snapshot their trees (5-hour use ' + pct5 + '%)')
    else {
      for (const m of ms) {
        if (m.role === 'lead') continue
        const x = boardOf(id).tasks.filter((y) => y.owner === m.name && y.status === 'doing').sort(byRank)[0]
        if (!x && m.state !== 'working') continue
        snapshotOf(m, 'usage limit near (' + pct5 + '%)')
        if (m.state === 'working') tell('near:' + m.name, m.name, m.address, '<team-message from="watchdog">The 5-hour usage limit is ' + pct5 + '% used and you may be stopped soon' + (u.fiveHour && u.fiveHour.resetsIn ? ' (resets in ' + u.fiveHour.resetsIn + ')' : '') + '. Checkpoint now' + (x ? ': team task progress ' + x.id + ' "<what is done>" --next "<what comes next>"' : '') + ', and commit what works. Your uncommitted work has been saved. Then carry on.</team-message>', null)
      }
      say('team', '5-hour use at ' + pct5 + '%: asked working members to checkpoint and snapshotted their trees')
      S.nearAsked = winKey
    }
  }
  // 0b. A turn that ended on an API error that is not a usage limit (B5): told to carry on after 1, 2, 4 and 8 minutes, at most 4 tries,
  //     each quoting the task's last checkpoint; then the lead hears of it. A success after the error clears the record.
  S.errRetry = S.errRetry || {}
  for (const m of ms) {
    if (m.role === 'lead' || S.limitStopped[m.name]) continue
    const la = m.state === 'working' ? null : lastAssistant(m.address), rec = S.errRetry[m.name]
    if (!la || !la.error || la.limit) { if (rec && m.state !== 'working' && la && !la.error && la.at > (rec.lastTry || rec.since)) delete S.errRetry[m.name]; continue }
    const step = retryStep(rec && rec.gaveUp && rec.key !== la.key ? null : rec || null, t)   // a new error after giving up starts over
    const x = boardOf(id).tasks.filter((y) => y.owner === m.name && y.status === 'doing').sort(byRank)[0]
    if (step.action === 'none') continue
    if (DRY) { say(m.name, 'would ' + step.action + ' after an API error'); continue }
    S.errRetry[m.name] = { ...step.entry, key: la.key, lastTry: step.entry.lastTry || rec && rec.lastTry }
    if (step.action === 'wait' && !rec) { snapshotOf(m, 'turn ended on an error'); say(m.name, 'turn ended on an API error (' + la.text.slice(0, 80) + '): will tell it to carry on in 1 minute') }
    if (step.action === 'try') { if (send([m.address, carryOnText('Your last turn ended on an API error. Carry on where you left off.', x)]).code === 0) { wakeNote(m.address, 'nudge:api-error'); S.errRetry[m.name].lastTry = t; say(m.name, 'API error: told it to carry on (try ' + step.entry.tries + ' of ' + RETRY_MAX + ')') } }
    if (step.action === 'giveup' && lead) tell('errgive:' + m.name, 'lead', lead.address, '<team-message from="watchdog">' + m.name + ' stopped on an API error and did not recover after ' + RETRY_MAX + ' tries (1, 2, 4, 8 minutes)' + (x ? '; it has ' + x.id + ' in Doing' : '') + '. Its work is snapshotted' + (x ? ' (team task wip ' + x.id + ')' : '') + '. Look at it, or hand the task over: team task handoff ' + (x ? x.id : '<T id>') + ' --new <name>.</team-message>', m.name + ' did not recover from an API error: told the lead')
  }

  // 1. Held commands: run once the 5-hour window they waited for has reset.
  for (const h of holdsOf(id).filter((x) => x.status === 'held')) {
    const due = h.after ? Date.parse(h.after) <= t : u.advice === 'ok'
    if (due && !limitNear) runHeld(h, lead)
  }
  // 2. Members that stopped on a usage limit: carry on once it resets.
  for (const m of ms) {
    if (m.state === 'working' || S.limitStopped[m.name]) continue
    if (stoppedOnLimit(m.address)) {
      S.limitStopped[m.name] = { at: new Date(t).toISOString(), until: (u.fiveHour && u.fiveHour.resetsAt) || null }
      if (!DRY) snapshotOf(m, 'stopped on a usage limit')   // B2: its uncommitted work is saved at once
    }
  }
  for (const [name, x] of Object.entries(S.limitStopped)) {
    const m = ms.find((y) => y.name === name)
    if (!m) { delete S.limitStopped[name]; continue }
    const reset = x.until ? Date.parse(x.until) <= t : (u.known && u.fiveHour && u.fiveHour.pct < 90)
    // Not --if idle: a finished turn nobody has looked at shows "done", which --if idle refuses.
    if (reset && !limitNear && m.state !== 'working') {
      const doing = boardOf(id).tasks.filter((x) => x.owner === name && x.status === 'doing').sort(byRank)[0]
      if (send([m.address, carryOnText('Your usage limit has reset. Carry on where you left off.', doing)]).code === 0) { wakeNote(m.address, 'limit carry-on'); say(name, 'usage limit reset: told it to carry on' + (doing ? ' (' + doing.id + ')' : '')) }
      delete S.limitStopped[name]
    }
  }

  // 3. Stalls.
  for (const m of ms) {
    const p = S.members[m.name] || (S.members[m.name] = {})
    if (m.state === 'working' && p.state !== 'working') {
      p.turnStart = t; p.turnNudged = false
      // T92: what started this turn, and the member's git head, for the wake ledger.
      if (!DRY) try { p.wake = { cause: causeFor(readCauses(id), m.name, t, p.causeCursor || 0), head: headOf(m.name) }; p.causeCursor = t } catch { p.wake = null }
    }
    // T92: the turn ended: one line in the wake ledger (tokens from the transcript; for a nudge, whether it led to progress).
    if (!DRY && p.state === 'working' && m.state !== 'working' && p.turnStart && p.wake) {
      try {
        const b = bridgeOf(m.address), from = p.turnStart - 20000
        const prog = progressOf({ log: readLog(id), member: m.name, sinceMs: p.turnStart, untilMs: t, headBefore: p.wake.head, headAfter: headOf(m.name) })
        appendWake(id, wakeRecord({ member: m.name, role: m.role, session: b && (b.session_id || b.sessionId) || null, cause: p.wake.cause, startMs: p.turnStart, endMs: t, tokens: turnTokens(b && b.transcript_path, from, t), progress: /^nudge:|^limit/.test(p.wake.cause.cause) ? prog : null }))
      } catch {}
      p.wake = null
    }
    // a turn ended: did it report anything (message, board, question)?
    if (p.state === 'working' && m.state !== 'working' && m.role !== 'lead' && p.turnStart && t - p.turnStart >= T.noReportTurn && !S.limitStopped[m.name]) {
      const since = new Date(p.turnStart).toISOString()
      const said = readLog(id).some((e) => e.from === m.name && e.t >= since && ['msg', 'task', 'ask', 'fyi', 'hold', 'decision'].includes(e.kind))
      if (!said && !p.turnNudged) {
        // Not --if idle: Herdr shows a finished turn nobody has looked at yet as "done", and --if idle refuses it.
        // The member isn't working (checked above), and a message reaching a member that just started is harmless.
        if (tell('turn:' + m.name, m.name, m.address, '<team-message from="watchdog">Your last turn ended without a report to the lead. If you finished, run team task done <id> "<result in 1-3 lines>" (that reports to the lead); if you are stuck, team report. If you are still mid-task, carry on.</team-message>', 'turn ended without a report: reminded it')) p.turnNudged = true
      }
    }
    // Never got past starting up: live, but no status from Claude Code for T.noStatus (it shows none until its session
    // starts, e.g. while a prompt about new MCP servers or a folder waits for an answer). Stuck like a blocked member.
    if (m.noStatus && m.state !== 'working') {
      p.noStatusSince = p.noStatusSince || t
      if (t - p.noStatusSince >= T.noStatus) { m.state = 'blocked'; m.kind = 'startup prompt' }
    } else p.noStatusSince = null
    // stuck on a prompt only the person can answer
    if (m.state === 'blocked') {
      p.blockedSince = p.blockedSince || t
      // A startup prompt has already lasted T.noStatus: no second wait.
      const startup = m.kind === 'startup prompt'
      if ((startup || t - p.blockedSince >= T.blocked) && !p.blockedTold && lead && m.address !== lead.address) {
        const msg = startup ? screenEnd(m.address) : m.msg
        const text = startup
          ? m.name + ' has not got past starting up for ' + Math.round((t - p.noStatusSince) / MIN) + ' minutes: it is waiting on a prompt in its terminal' + (msg ? ', which ends: ' + msg : '') + '. Only the person can answer it there; anything sent to ' + m.name + ' until then lands in that prompt, so hold messages for it. Ask the person to answer it (team ask).'
          : m.name + ' has been stuck on a ' + (m.kind || 'prompt') + ' for ' + Math.round((t - p.blockedSince) / MIN) + ' minutes' + (msg ? ': ' + String(msg).slice(0, 200) : '') + '. Only the person can answer it in its terminal. If the work can go on without it, carry on; if the person needs to decide something, add it with team ask.'
        if (tell('blocked:' + m.name, 'lead', lead.address, '<team-message from="watchdog">' + text + '</team-message>', m.name + ' stuck on a ' + (m.kind || 'prompt') + ': told the lead')) p.blockedTold = true
      }
    } else { p.blockedSince = null; p.blockedTold = false }
    if (m.state !== p.state) p.since = t
    p.state = m.state
    // at rest since: not reset when Herdr turns "done" into "idle" (someone looked at it), only by working again
    p.restSince = m.state === 'working' || m.state === 'blocked' ? null : p.restSince || t
  }
  // a request (team send --expect) still unanswered while its member sits idle
  S.reminded = S.reminded || {}
  for (const r of requestsOf(id).filter((x) => x.status === 'open' && !S.reminded[x.id] && t - Date.parse(x.at) >= T.idle)) {
    const m = ms.find((y) => y.name === r.to)
    // The member asked isn't running any more: tell whoever asked, so it stops waiting.
    if (!m) {
      const asker = ms.find((y) => y.name === r.from)
      if (!asker || tell('req:' + r.id, r.from, asker.address, '<team-message from="watchdog">' + r.to + ' is not running, so ' + r.id + ' ("' + String(r.text || '').slice(0, 120) + '") will not be answered. Ask the lead (team report) or someone else.</team-message>', r.id + ': ' + r.to + ' is not running, told ' + r.from)) S.reminded[r.id] = true
      continue
    }
    if (m.state === 'working' || m.state === 'blocked') continue
    if (tell('req:' + r.id, r.to, m.address, '<team-message from="watchdog">' + r.from + ' is still waiting for your answer to ' + r.id + ': "' + String(r.text || '').slice(0, 200) + '". Answer with: team send ' + r.from + ' "<answer>" --re ' + r.id + '</team-message>', 'reminded it of ' + r.id + ' from ' + r.from)) S.reminded[r.id] = true
  }
  // everyone idle for a while
  // A reversible question whose deadline passed takes its default (team ask --reversible yes --default ... --deadline ...); the lead is told to go ahead and to say so. Irreversible ones keep waiting.
  // (Never let this stop the other nudges. The lead is told until a message went out: a failed send, or no lead running, is tried again next tick.)
  if (!DRY) try { archiveLog(id) } catch {} // old log entries move to log-archive-<yyyymm>.jsonl (once a day, only for a big log)
  if (!DRY) try {
    sweepQuestions(id, t)
    if (lead) for (const q of untoldDefaults(id)) {
      if (tell('qdefault:' + q.id, 'lead', lead.address, '<team-message from="watchdog">Question ' + q.id + ' ("' + String(q.q).slice(0, 160) + '") passed its deadline unanswered. It is reversible, so go ahead with the default: "' + q.default + '". Say so in your next report to the person (team report "...": the choice, that it was the default, how to undo it).</team-message>', q.id + ' defaulted: lead told')) updateQuestion(id, q.id, { told: true })
    }
  } catch (e) { try { appendLog(id, { kind: 'watch', from: 'watchdog', to: 'team', text: 'question defaults failed: ' + String(e.message).slice(0, 120) }) } catch {} }
  const anyBusy = ms.some((m) => m.state === 'working' || m.state === 'blocked')
  if (anyBusy) { S.idleSince = null; S.idleNudged = false }
  else {
    S.idleSince = S.idleSince || t
    // Decided by idleNudgeDue (teamkit.mjs): later nudges back off while the board does not change, and an empty board
    // whose digest is newer than the last nudge is left alone.
    const tasks = boardOf(id).tasks
    const dg = readJson(teamFile(id, 'digest.json'), null)
    const verdict = !S.idleNudged && lead && !limitNear ? idleNudgeDue({ t, idleSince: S.idleSince, idle: T.idle, last: S.idleNudge || null, sig: boardSig(tasks), open: tasks.some((x) => x.status !== 'done'), digestAt: dg && Date.parse(dg.at) || null, changedAt: Math.max(0, ...tasks.map((x) => Date.parse(x.updated) || 0)) }) : { due: false }
    if (verdict.due) {
      const open = tasks.filter((x) => x.status !== 'done')
      const asked = questionsOf(id).filter((q) => q.status === 'open').length
      const held = holdsOf(id).filter((h) => h.status === 'held').length
      let text = null
      if (open.length) text = 'Everyone has been idle for ' + Math.round((t - S.idleSince) / MIN) + ' minutes and the board has ' + open.length + ' open task' + (open.length === 1 ? '' : 's') + ': ' + open.slice(0, 5).map((x) => x.id + ' ' + x.title.slice(0, 60) + (x.owner ? ' [' + x.owner + ']' : '') + ' (' + x.status + ')').join('; ') + '. Hand them out, unblock them, or close the ones no longer needed.' + (asked ? ' ' + asked + ' question(s) still wait on the person: work around them where you can.' : '')
      else if (!asked && !held) text = 'Everyone has been idle for ' + Math.round((t - S.idleSince) / MIN) + ' minutes and the board is empty. If the goal is not met yet, put the next tasks on the board and hand them out. If it is met, write the digest (team digest --write "...") and end your turn.'
      // Not --if idle: a lead whose finished turn nobody has looked at shows "done", which --if idle refuses.
      if (!text) S.idleNudged = true
      else if (tell('idle', 'lead', lead.address, '<team-message from="watchdog">' + text + '</team-message>', idleNudgeLogText(verdict.n))) { S.idleNudged = true; // one log line for the idle state (n 1: the board changed since the last nudge); later nudges of the same state are sent, not logged
        S.idleNudge = { at: t, sig: boardSig(tasks), n: verdict.n } }
    }
  }

  // 3c. A stalled member, whatever the rest of the team is doing: at rest for T.stall with a task in Doing, or with a
  //     ready task assigned to it that it never took (the message about it may never have reached it). It is reminded
  //     once per task, with any FYIs held for it; if it then neither works nor says anything for another T.stall, the
  //     lead hears of it. A member waiting on an answer it asked for (send --expect) is left to the reminder above,
  //     and nobody is woken while the 5-hour limit is nearly used up.
  const board = boardOf(id).tasks
  const doneIds = doneIdsOf(id, board)
  const asking = new Set(requestsOf(id).filter((r) => r.status === 'open').map((r) => r.from))
  for (const m of ms) {
    const p = S.members[m.name]
    if (m.role === 'lead' || !p || !p.restSince || m.state === 'working' || m.state === 'blocked' || S.limitStopped[m.name] || limitNear) continue
    const mine = board.filter((x) => x.owner === m.name).sort(byRank)
    const doing = mine.find((x) => x.status === 'doing' && (!x.after || doneIds.has(x.after)))
    const x = doing || mine.find((y) => y.status === 'todo' && (!y.after || doneIds.has(y.after)))
    if (!x || asking.has(m.name)) { p.stall = null; continue }
    const key = x.id + (doing ? ' doing' : ' todo')
    if (!p.stall || p.stall.key !== key) p.stall = { key }
    const st = p.stall, idleFor = Math.round((t - p.restSince) / MIN), title = '"' + String(x.title).slice(0, 80) + '"'
    if (!st.memberAt) {
      if (t - p.restSince < T.stall) continue
      const fy = DRY ? [] : takeFyis(id, m.name)
      const text = doing
        ? 'You have ' + x.id + ' (' + title + ') in Doing and have been idle for ' + idleFor + ' minutes. Carry on with it now. If it is finished: team task done ' + x.id + ' "<result in 1-3 lines>". If you are waiting on a teammate, ask for what you need with team send <name> "<what you need>" --expect, then end your turn. If something blocks it: team report "<what blocks it>".'
        : x.id + ' (' + title + ') is on the board for you and you have not taken it (idle for ' + idleFor + ' minutes). Take it now with team task take ' + x.id + ' and start it. If you cannot, tell the lead why: team report "<why>".'
      if (tell('stall:' + m.name, m.name, m.address, (fy.length ? fyiBlock(fy) + '\n\n' : '') + '<team-message from="watchdog">' + text + '</team-message>', (doing ? 'idle with ' + x.id + ' in Doing' : x.id + ' assigned but not taken') + ' for ' + idleFor + ' min: reminded it')) st.memberAt = t
      else for (const f of fy) addFyi(id, f)
    } else if (!st.leadAt && lead && t - Math.max(st.memberAt, p.restSince) >= T.stall) {
      // It answered the reminder with a message or a report: its own words explain the wait. (A board change that
      // matters, task done or a move, changes the task or its status, which starts over above.)
      const since = new Date(st.memberAt).toISOString()
      if (readLog(id).some((e) => e.from === m.name && e.t >= since && ['msg', 'ask', 'fyi', 'decision', 'hold'].includes(e.kind))) { st.leadAt = t; continue }
      const text = m.name + (doing ? ' has had ' + x.id + ' (' + title + ') in Doing' : ' has not taken ' + x.id + ' (' + title + '), which is assigned to it,') + ' while idle for ' + idleFor + ' minutes, and a reminder ' + Math.round((t - st.memberAt) / MIN) + ' minutes ago did not help. See what it last did (team context ' + m.name + ' --last 10), then get it moving, give the task to someone else, or put it back in To do.'
      if (tell('stall-lead:' + m.name, 'lead', lead.address, '<team-message from="watchdog">' + text + '</team-message>', m.name + ' still idle on ' + x.id + ': told the lead')) st.leadAt = t
    }
  }

  // 3d. Checkpoints (B1): a member that has worked 15 minutes, or committed, since its last checkpoint on a task in Doing is
  //     reminded to checkpoint (team task progress). The clock starts at the last checkpoint, or when this watchdog first saw the
  //     task in Doing. At most once per interval; nobody is woken while the 5-hour limit is nearly used up.
  for (const m of ms) {
    const p = S.members[m.name]
    if (m.role === 'lead' || !p || m.state === 'blocked' || S.limitStopped[m.name] || limitNear || pct5 >= 95) continue   // at 95% the limit message below has already asked
    const x = board.filter((y) => y.owner === m.name && y.status === 'doing' && (!y.after || doneIds.has(y.after))).sort(byRank)[0]
    if (!x) { p.cp = null; continue }
    const cwd = workdirOf(id, m.name), hd = cwd ? spawnSync('git', ['-C', cwd, 'rev-parse', 'HEAD'], { encoding: 'utf8' }) : null, head = hd && hd.status === 0 ? hd.stdout.trim() : null
    if (!p.cp || p.cp.task !== x.id) p.cp = { task: x.id, seenAt: t, seenHead: head, remindedAt: null }
    const last = lastCheckpoint(x), lastAt = last ? Date.parse(last.at) : p.cp.seenAt, lastHead = last ? last.commit || null : p.cp.seenHead
    const why = checkpointDue({ t, lastAt, lastHead, head, remindedAt: p.cp.remindedAt })
    if (!why) continue
    if (DRY) { say(m.name, 'would remind it to checkpoint ' + x.id + ' (' + why + ')'); continue }
    const text = x.id + ': ' + (why === 'committed' ? 'you committed since your last checkpoint' : 'it has been ' + Math.round((t - lastAt) / MIN) + ' minutes since your last checkpoint') + '. Checkpoint now: team task progress ' + x.id + ' "<what is done>" --next "<what comes next>"' + (x.plan && x.plan.length ? ' --step <n>' : '. (No plan yet: team task plan ' + x.id + ' "step 1|step 2|...")') + '. Then carry on.'
    if (tell('cp:' + m.name, m.name, m.address, '<team-message from="watchdog">' + text + '</team-message>', null)) p.cp.remindedAt = t
  }

  // 3b. Members started before the task-board gate: restart them in their own conversations once idle for a minute.
  for (const m of ms) {
    const p = S.members[m.name]
    if (m.role === 'lead' || m.gated || m.state === 'working' || m.state === 'blocked' || !p.since || t - p.since < MIN) continue
    if (DRY) { say(m.name, 'would reload it to add the task-board gate'); continue }
    const r = spawnSync('node', [TEAM, 'reload', m.name, '--team', id], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: '' } })
    say(m.name, r.status === 0 ? 'reloaded in its own conversation to add the task-board gate' : 'could not reload it: ' + (r.stderr || '').trim().slice(0, 200))
  }

  // 4. Large contexts. A member at rest (Herdr shows "idle", or "done" for a finished turn nobody has looked at yet):
  //    - right after it finishes a task, with nothing in Doing, from CTX.afterTask, so each task starts small;
  //    - otherwise after 3 idle minutes from CTX.member (the lead: CTX.lead), at most every 30 minutes.
  //    Each step re-reads the whole context, so a smaller one makes every later step cheaper.
  const tasksNow = boardOf(id).tasks
  for (const m of ms) {
    const p = S.members[m.name]
    if (m.state === 'working' || m.state === 'blocked' || !p.since) continue
    const tok = contextTokens(m.address)
    const since = p.compactedAt || 0
    const finished = m.role !== 'lead' && t - p.since >= MIN
      && !tasksNow.some((x) => x.owner === m.name && x.status === 'doing')
      && tasksNow.some((x) => x.owner === m.name && x.status === 'done' && Date.parse(x.updated) > since)
    const afterTask = finished && tok >= CTX.afterTask
    const idleLong = t - p.since >= T.compactIdle && tok >= (m.role === 'lead' ? CTX.lead : CTX.member) && !(p.compactedAt && t - p.compactedAt < T.compactEvery)
    if (!afterTask && !idleLong) continue
    const r = sendCommand(m.address, '/compact Keep: your role and task, decisions made and why, open items, file paths, who you are waiting on, and what you were about to do next.')
    if (r.code === 0) { p.compactedAt = t; say(m.name, (afterTask ? 'compacted after its task' : 'compacted while idle') + ' (' + Math.round(tok / 1000) + 'k tokens of context)') }
    else say(m.name, 'could not compact it: ' + (r.stderr || r.stdout).trim().split('\n')[0].slice(0, 160))
  }

  // 5. FYIs for members that are busy anyway.
  for (const f of new Set(fyisOf(id).map((x) => x.to))) {
    const m = ms.find((y) => y.name === f)
    if (!m || m.state !== 'working') continue
    if (DRY) { say(f, 'would hand over ' + fyisOf(id).filter((x) => x.to === f).length + ' FYI(s) while it works'); continue }
    const list = takeFyis(id, f)
    if (list.length && send(['--if', 'working', m.address, fyiBlock(list)]).code !== 0) for (const x of list) addFyi(id, x) // it stopped working first: keep them for later
  }
  // 6. Routine reports held for the idle lead: together, once the oldest has waited REPORT_HOLD_MS, at once when the
  //    lead is working anyway (they land between its steps), or when no other member has work in progress (then the
  //    lead is needed to hand out what comes next).
  const heldR = heldReportsOf(id)
  if (heldR.length && lead) {
    const oldest = Math.min(...heldR.map((h) => Date.parse(h.at)))
    const othersBusy = ms.some((m) => m.role !== 'lead' && (m.state === 'working' || m.state === 'blocked'))
    const why = lead.state === 'working' ? 'the lead is working' : !othersBusy ? 'nobody else has work in progress' : t - oldest >= REPORT_HOLD_MS ? 'held ' + Math.round((t - oldest) / MIN) + ' min' : null
    if (why && lead.state !== 'blocked') {
      if (DRY) say('lead', 'would deliver ' + heldR.length + ' held report(s): ' + why)
      else {
        const list = takeHeldReports(id), fy = takeFyis(id, lead.name)
        const r = send([lead.address, (fy.length ? fyiBlock(fy) + '\n\n' : '') + list.map((h) => h.envelope).join('\n\n')])
        if (r.code === 0) wakeNote(lead.address, 'report', list.map((h) => h.from).join(','))
        if (r.code === 0) say('lead', 'delivered ' + list.length + ' held report' + (list.length === 1 ? '' : 's') + ' (' + list.map((h) => h.from).join(', ') + '): ' + why)
        else { for (const h of list) addHeldReport(id, h); for (const f of fy) addFyi(id, f) }
      }
    }
  }
  // 7. A short helper's result in Review waits for the lead: team accept (ends the helper) or team reject. A lead at
  //    rest that hasn't decided T.review after the result reached it is reminded once; T.autoAccept after that, the
  //    watchdog accepts it, so a helper never lingers because the lead forgot. An idle helper costs no tokens, so
  //    this can be patient.
  S.reviews = S.reviews || {}
  const inReview = boardOf(id).tasks.filter((x) => x.status === 'review')
  for (const k of Object.keys(S.reviews)) if (!inReview.some((x) => x.id === k)) delete S.reviews[k]
  for (const x of inReview) {
    const h = ms.find((m) => m.name === x.owner)
    if (!h || h.life !== 'short' || !lead || lead.state === 'working' || lead.state === 'blocked') continue
    const r = S.reviews[x.id] || (S.reviews[x.id] = {})
    const since = Date.parse(x.reviewAt || x.updated)
    if (!r.nudgedAt && t - since >= T.review) {
      if (tell('review:' + x.id, 'lead', lead.address, '<team-message from="watchdog">' + x.owner + '\'s result for ' + x.id + ' ("' + String(x.title).slice(0, 80) + '") is waiting in Review: team accept ' + x.id + ' takes it and ends ' + x.owner + '; team reject ' + x.id + ' "<what to fix>" sends it back. With no answer in ' + Math.round(T.autoAccept / MIN) + ' minutes it is accepted.</team-message>', x.id + ' from ' + x.owner + ' waits in Review: reminded the lead')) r.nudgedAt = t
    } else if (r.nudgedAt && t - r.nudgedAt >= T.autoAccept) {
      if (DRY) { say(x.owner, 'would accept ' + x.id + ' (no answer from the lead)'); continue }
      const a = spawnSync('node', [TEAM, 'accept', x.id, '--auto', '--team', id], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: '' } })
      say(x.owner, a.status === 0 ? x.id + ': no answer from the lead, accepted it and ended ' + x.owner : 'could not accept ' + x.id + ': ' + (a.stderr || a.stdout || '').trim().split('\n')[0].slice(0, 160))
      delete S.reviews[x.id]
    }
  }
  // 8. Closing idle members by judgement (B10), not by a timer. A member with a reason to stay (a task, uncommitted work, commits in no install or merge,
  //    a request it owes, a question to the person, a lead keep) is never a candidate. Of the rest, a clear close (idle 6 h, nothing pending touches its
  //    work) is settled here; an unclear one goes to the lead in ONE batched line and closes after the countdown unless kept. Closing is team stop
  //    (snapshot + ended record), so team resume brings the member back.
  S.closing = S.closing || { pending: {} }
  if (!process.env.CHATDECK_NO_IDLE_CLOSE) {
    const pend = S.closing.pending, bd = boardOf(id).tasks, reqs = requestsOf(id).filter((x) => x.status === 'open'), qs = questionsOf(id).filter((q) => q.status === 'open')
    const keeps = keepsOf(id), inst = readInstalled(), refs = [inst && inst.commit, 'origin/main', 'main', 'master'].filter(Boolean)
    const cands = []
    for (const m of ms) {
      const p = S.members[m.name]
      if (m.role === 'lead' || m.life === 'short' || m.state === 'working' || m.state === 'blocked' || !p || !p.since) { delete pend[m.name]; continue }
      const res = judge({ name: m.name, tasks: bd, reqs, questions: qs, keeps, cwd: workdirOf(id, m.name), refs, t }, t - p.since)
      if (res.verdict === 'keep' || res.verdict === 'wait') { delete pend[m.name]; continue }
      // The first pass after a start (or install) sends even a clear close through the batched line and the countdown, so the person can still keep it;
      // once the lead has been told (or there was nothing to tell), a later clear close is settled here at once.
      if (res.verdict === 'close' && S.closing.announced) cands.push({ name: m.name, ...res, now: true })
      else cands.push({ name: m.name, ...res })
    }
    for (const k of Object.keys(pend)) if (!cands.some((c) => c.name === k)) delete pend[k]
    const closeIt = (c) => {
      if (DRY) { say(c.name, 'would close (' + c.why + ')'); return }
      const r = spawnSync('node', [TEAM, 'stop', c.name, '--reason', 'idle close', '--team', id], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: '' } })
      if (r.status === 0) {
        say(c.name, 'closed: idle ' + c.idleMin + ' min, ' + c.why + ' (resume: team resume ' + c.name + ')'); delete pend[c.name]
        if (lead) tell('closed:' + c.name, 'lead', lead.address, '<team-message from="watchdog">' + c.name + ' was closed: idle ' + c.idleMin + ' min, ' + c.why + '. Its work is saved; bring it back with team resume ' + c.name + '.</team-message>', null)
      } else say(c.name, 'could not close: ' + String(r.stderr || r.stdout).trim().split('\n')[0].slice(0, 160))
    }
    // Idle closing is opt-in (team heal set idle_close=on) (the Coordination countdown and Keep button exist; the default stays off until the lead turns it on): off, the lead only hears who the
    // candidates are, once each, and the watchdog stops nobody.
    let closeOn = false; try { closeOn = Boolean(healConfig().idle_close) } catch {}
    if (!closeOn) {
      const listed = S.closing.listed = S.closing.listed || {}
      for (const k of Object.keys(listed)) if (!cands.some((c) => c.name === k)) delete listed[k]
      const fresh = cands.filter((c) => !listed[c.name])
      if (DRY) for (const c of cands) say(c.name, 'close candidate (' + c.why + '): idle_close is off, only listed to the lead')
      else if (fresh.length && lead && lead.state !== 'working' && lead.state !== 'blocked' && tell('closing', 'lead', lead.address, '<team-message from="watchdog">' + candidateLine(cands, null) + '</team-message>', 'close candidates: ' + cands.map((c) => c.name).join(', ') + ' (told the lead; idle_close is off, nothing closes by itself)')) for (const c of cands) listed[c.name] = t
      if (!DRY) S.closing.pending = {}
      if (!DRY) writeJson(stateFile, S)
      return true
    }
    for (const c of cands.filter((x) => x.now)) closeIt(c)
    const ask = cands.filter((x) => !x.now)
    if (!DRY && !S.closing.announced && !ask.length) S.closing.announced = true
    if (ask.length && lead && !DRY) {
      const fresh = ask.filter((c) => !pend[c.name])
      if (fresh.length && lead.state !== 'working' && lead.state !== 'blocked') {
        if (tell('closing', 'lead', lead.address, '<team-message from="watchdog">' + candidateLine(ask, Math.round(CLOSE.grace / MIN)) + '</team-message>', 'close candidates: ' + ask.map((c) => c.name).join(', ') + ' (told the lead; they close in ' + Math.round(CLOSE.grace / MIN) + ' min unless kept)')) { for (const c of fresh) pend[c.name] = t; S.closing.announced = true }
      }
      for (const c of ask) if (pend[c.name] && t - pend[c.name] >= CLOSE.grace) closeIt(c)
    } else if (ask.length && DRY) for (const c of ask) say(c.name, 'close candidate (' + c.why + '): would be told to the lead, closes after ' + Math.round(CLOSE.grace / MIN) + ' min')
  }
  if (!DRY) writeJson(stateFile, S)
  return true
}

if (ONCE || DRY) {
  const teams = ALL ? teamsToWatch() : [id]
  process.stdout.write('Watchdog for ' + (ALL ? 'teams ' + teams.join(', ') : 'team ' + id) + ' (one look).\n')
  lsCache = ALL ? hcJson(['ls']) : null
  for (const t of teams) { setTeam(t); try { tick() } catch (e) { process.stdout.write('tick failed for ' + t + ': ' + (e && e.stack || e) + '\n') } }
  process.exit(0)
}
if (!CHILD) {
  // The supervisor: runs the watchdog (--child) and starts it again when it exits because Chatdeck's code changed.
  // A child that fails at once (an update still being written) is tried again a few times. Closing the terminal ends both.
  process.stdout.write('Watchdog for ' + (ALL ? 'every team' : 'team ' + id) + ' (every 20s). Ctrl+C stops it.\n')
  let child = null, startedAt = 0, quickFails = 0
  const run = () => {
    startedAt = Date.now()
    child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...argv, '--child'], { stdio: 'inherit' })
    child.on('exit', (code) => {
      if (code === RESTART) { quickFails = 0; process.stdout.write(new Date().toLocaleTimeString() + '  Chatdeck changed: started again on the new code\n'); return run() }
      if (code !== 0 && Date.now() - startedAt < 30000 && ++quickFails <= 5) return setTimeout(run, 5000)
      process.exit(code ?? 1)
    })
  }
  for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(sig, () => { if (child) child.kill('SIGTERM'); process.exit(0) })
  run()
} else {
  // The shared watchdog runs once: a second one started at the same moment (two team commands) leaves at once.
  if (ALL) {
    const g = readJson(GLOBAL, {})
    let other = false
    try { other = Boolean(g.pid && g.pid !== process.pid && Date.now() - Date.parse(g.beat || 0) < 60000 && process.kill(g.pid, 0)) } catch {}
    if (other) { process.stdout.write('Another watchdog (pid ' + g.pid + ') already watches every team.\n'); process.exit(0) }
    writeJson(GLOBAL, { code: CODE, beat: now(), pid: process.pid, teams: [] })
  }
  // Teams with no live members for 10 minutes: not watched (and nothing written) until a member is back.
  const paused = new Set()
  const loop = () => {
    // The supervisor is gone (its terminal was closed or killed): so is this.
    if (process.ppid !== PARENT) process.exit(0)
    const teams = ALL ? teamsToWatch() : [id]
    // Chatdeck was updated: exit, and the supervisor starts this again on the new code.
    if (watchdogCode().stamp !== CODE) {
      for (const t of teams) if (!paused.has(t) && existsSync(teamFile(t, ''))) { setTeam(t); say('team', 'Chatdeck changed on disk: watchdog restarted on the new code') }
      process.exit(RESTART)
    }
    // A single team's folder was removed (the team deleted, or a self-test cleaning up after itself): stop, and write
    // nothing, since writing its state would bring the folder back as an empty team.
    if (!ALL && !existsSync(teamFile(id, ''))) process.exit(0)
    lsCache = ALL ? hcJson(['ls']) : null
    let active = 0
    for (const t of teams) {
      if (!existsSync(teamFile(t, ''))) { paused.delete(t); continue }
      setTeam(t)
      if (ALL && !hasLive(t)) {
        if (paused.has(t)) continue
        // Empty since before this watchdog started: nothing to watch, and already said so.
        const S0 = readJson(stateFile, {})
        if (S0.emptySince && Date.now() - S0.emptySince >= T.gone) { paused.add(t); continue }
      }
      paused.delete(t)
      let go = true
      try { go = tick() } catch (e) { process.stdout.write('tick failed for ' + t + ': ' + (e && e.stack || e) + '\n') }
      if (go === false) {
        appendLog(t, { kind: 'watch', from: 'watchdog', to: 'team', text: 'no live members for 10 minutes: watchdog stopped' })
        if (!ALL) process.exit(0)
        paused.add(t)
      } else active++
    }
    lsCache = null
    if (ALL) {
      writeJson(GLOBAL, { code: CODE, beat: now(), pid: process.pid, teams: teams.filter((t) => !paused.has(t)) })
      if (!active) { process.stdout.write('No team has live members: watchdog stopped.\n'); process.exit(0) }
    }
    setTimeout(loop, 20000)
  }
  loop()
}
