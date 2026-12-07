#!/usr/bin/env node
// A team's watchdog: one per team, started by the team's own commands (team new, start, resume, ...).
// Every 20 seconds it
//   - runs commands held with --after-reset once the 5-hour usage limit has reset,
//   - tells members that stopped on a usage limit to carry on once it resets,
//   - nudges a stalled team: everyone idle for 5 minutes, a member whose turn ended without a report,
//     a member stuck on a permission prompt or question for 3 minutes,
//   - compacts a member whose context grew large, while it is idle between tasks,
//   - hands FYIs to members that are busy anyway (they land between tool calls, starting no turn),
//   - delivers routine reports held for the idle lead, several in one turn,
//   - reminds the lead of a short helper's result waiting in Review, and accepts it when the lead doesn't answer.
// It writes what it does to the team log (kind "watch") and ends when the team has had no live member for 10 minutes.
//   node watchdog.mjs --team <id> [--once]
import { readFileSync, openSync, readSync, fstatSync, closeSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { heldReportsOf, takeHeldReports, addHeldReport, REPORT_HOLD_MS, requestsOf, HOME, SESSIONS, hc, hcJson, labelsOf, readJson, writeJson, teamFile, appendLog, readLog, usage, holdsOf, updateHold, fyisOf, takeFyis, addFyi, fyiBlock, boardOf, questionsOf, now } from './teamkit.mjs'

const argv = process.argv.slice(2)
const id = argv[argv.indexOf('--team') + 1]
if (!id || argv.indexOf('--team') < 0) { process.stderr.write('watchdog: --team <id> needed\n'); process.exit(1) }
const ONCE = argv.includes('--once')
// --dry: one look, printing what it would do; it sends nothing and changes no file.
const DRY = argv.includes('--dry')
// Slash commands go out as from no terminal: from inside one (the watchdog runs in an hc terminal) hc may wrap
// the text in an <hc from=…> tag, and Claude Code would take it as a chat message instead of a command.
const sendCommand = (address, text) => { if (DRY) { process.stdout.write('[dry] hc send ' + address + ' "' + text.slice(0, 140) + '"\n'); return { code: 0 } } const env = { ...process.env }; delete env.HC_TERMINAL_ID; const r = spawnSync('hc', ['send', address, text], { encoding: 'utf8', env }); return { code: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' } }
const send = (args) => DRY ? (process.stdout.write('[dry] hc send ' + args.slice(0, -1).join(' ') + ' "' + String(args.at(-1)).slice(0, 140) + '"\n'), { code: 0 }) : hc(['send', ...args])
const MIN = 60000
const T = { idle: 5 * MIN, blocked: 3 * MIN, noReportTurn: 2 * MIN, compactIdle: 3 * MIN, compactEvery: 30 * MIN, gone: 10 * MIN, review: 10 * MIN, autoAccept: 30 * MIN }
// Compaction thresholds. afterTask: a member that has just finished a task and holds none in Doing.
const CTX = { member: 200000, lead: 300000, afterTask: 150000 }
const TEAM = join(HOME, 'mods', 'chatdeck', 'bin', 'team.mjs')

const say = (to, text) => { if (!DRY) appendLog(id, { kind: 'watch', from: 'watchdog', to, text }); process.stdout.write((DRY ? '[dry] ' : '') + new Date().toLocaleTimeString() + '  ' + to + ': ' + text + '\n') }
const stateFile = teamFile(id, 'watch-state.json')

function tail(path, max = 96 * 1024) {
  try {
    const fd = openSync(path, 'r')
    try { const size = fstatSync(fd).size, len = Math.min(size, max), b = Buffer.alloc(len); readSync(fd, b, 0, len, size - len); const t = b.toString('utf8'); return len < size ? t.slice(t.indexOf('\n') + 1) : t } finally { closeSync(fd) }
  } catch { return '' }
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
function contextTokens(address) {
  const b = bridgeOf(address); const u = b && b.context_window && b.context_window.current_usage
  return u ? (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : 0
}

function roster() {
  const ls = hcJson(['ls']) || { terminals: [] }
  const out = []
  for (const t of ls.terminals || []) {
    if (t.state !== 'live' || !t.name || !t.name.startsWith(id.slice(0, 20))) continue
    const g = hcJson(['get', t.address]); const x = g && (g.terminal || g); const L = labelsOf(x)
    if (L.team !== id) continue
    const st = x.status && typeof x.status === 'object' ? x.status : { state: x.status || t.status }
    out.push({ address: t.address, name: L['chatdeck.name'] || t.name, role: L.role || 'worker', life: L.life || null, gated: Boolean(L['chatdeck.gate']), state: st.state === 'error' ? 'blocked' : st.state || 'idle', kind: st.kind || null, msg: st.msg || null })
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

function tick() {
  const S = readJson(stateFile, { members: {}, idleSince: null, idleNudged: false, limitStopped: {}, emptySince: null })
  const t = Date.now()
  const ms = roster()
  const lead = ms.find((m) => m.role === 'lead')
  if (!ms.length) { S.emptySince = S.emptySince || t; if (!DRY) writeJson(stateFile, S); return t - S.emptySince < T.gone } else S.emptySince = null
  const u = usage()
  if (DRY) process.stdout.write('[dry] sees ' + ms.map((m) => m.name + ' ' + m.state + (m.kind ? '(' + m.kind + ')' : '') + ' ' + Math.round(contextTokens(m.address) / 1000) + 'k').join(', ') + '; usage 5h ' + (u.fiveHour ? u.fiveHour.pct + '%' : '?') + ', ' + u.advice + '\n')
  const limitNear = u.known && u.fiveHour && u.fiveHour.pct >= 98

  // 1. Held commands: run once the 5-hour window they waited for has reset.
  for (const h of holdsOf(id).filter((x) => x.status === 'held')) {
    const due = h.after ? Date.parse(h.after) <= t : u.advice === 'ok'
    if (due && !limitNear) runHeld(h, lead)
  }
  // 2. Members that stopped on a usage limit: carry on once it resets.
  for (const m of ms) {
    if (m.state === 'working' || S.limitStopped[m.name]) continue
    if (stoppedOnLimit(m.address)) S.limitStopped[m.name] = { at: new Date(t).toISOString(), until: (u.fiveHour && u.fiveHour.resetsAt) || null }
  }
  for (const [name, x] of Object.entries(S.limitStopped)) {
    const m = ms.find((y) => y.name === name)
    if (!m) { delete S.limitStopped[name]; continue }
    const reset = x.until ? Date.parse(x.until) <= t : (u.known && u.fiveHour && u.fiveHour.pct < 90)
    // Not --if idle: a finished turn nobody has looked at shows "done", which --if idle refuses.
    if (reset && !limitNear && m.state !== 'working') {
      if (send([m.address, 'Your usage limit has reset. Carry on where you left off.']).code === 0) say(name, 'usage limit reset: told it to carry on')
      delete S.limitStopped[name]
    }
  }

  // 3. Stalls.
  for (const m of ms) {
    const p = S.members[m.name] || (S.members[m.name] = {})
    if (m.state === 'working' && p.state !== 'working') { p.turnStart = t; p.turnNudged = false }
    // a turn ended: did it report anything (message, board, question)?
    if (p.state === 'working' && m.state !== 'working' && m.role !== 'lead' && p.turnStart && t - p.turnStart >= T.noReportTurn && !S.limitStopped[m.name]) {
      const since = new Date(p.turnStart).toISOString()
      const said = readLog(id).some((e) => e.from === m.name && e.t >= since && ['msg', 'task', 'ask', 'fyi', 'hold', 'decision'].includes(e.kind))
      if (!said && !p.turnNudged) {
        // Not --if idle: Herdr shows a finished turn nobody has looked at yet as "done", and --if idle refuses it.
        // The member isn't working (checked above), and a message reaching a member that just started is harmless.
        send([m.address, '<team-message from="watchdog">Your last turn ended without a report to the lead. If you finished, run team task done <id> "<result in 1-3 lines>" (that reports to the lead); if you are stuck, team report. If you are still mid-task, carry on.</team-message>'])
        say(m.name, 'turn ended without a report: reminded it'); p.turnNudged = true
      }
    }
    // stuck on a prompt only the person can answer
    if (m.state === 'blocked') {
      p.blockedSince = p.blockedSince || t
      if (t - p.blockedSince >= T.blocked && !p.blockedTold && lead && m.address !== lead.address) {
        send([lead.address, '<team-message from="watchdog">' + m.name + ' has been stuck on a ' + (m.kind || 'prompt') + ' for ' + Math.round((t - p.blockedSince) / MIN) + ' minutes' + (m.msg ? ': ' + String(m.msg).slice(0, 200) : '') + '. Only the person can answer it in its terminal. If the work can go on without it, carry on; if the person needs to decide something, add it with team ask.</team-message>'])
        say('lead', m.name + ' stuck on a ' + (m.kind || 'prompt') + ': told the lead'); p.blockedTold = true
      }
    } else { p.blockedSince = null; p.blockedTold = false }
    if (m.state !== p.state) p.since = t
    p.state = m.state
  }
  // a request (team send --expect) still unanswered while its member sits idle
  S.reminded = S.reminded || {}
  for (const r of requestsOf(id).filter((x) => x.status === 'open' && !S.reminded[x.id] && t - Date.parse(x.at) >= T.idle)) {
    const m = ms.find((y) => y.name === r.to)
    // The member asked isn't running any more: tell whoever asked, so it stops waiting.
    if (!m) {
      const asker = ms.find((y) => y.name === r.from)
      if (asker) { send([asker.address, '<team-message from="watchdog">' + r.to + ' is not running, so ' + r.id + ' ("' + String(r.text || '').slice(0, 120) + '") will not be answered. Ask the lead (team report) or someone else.</team-message>']); say(r.from, r.id + ': ' + r.to + ' is not running, told ' + r.from) }
      S.reminded[r.id] = true; continue
    }
    if (m.state === 'working' || m.state === 'blocked') continue
    send([m.address, '<team-message from="watchdog">' + r.from + ' is still waiting for your answer to ' + r.id + ': "' + String(r.text || '').slice(0, 200) + '". Answer with: team send ' + r.from + ' "<answer>" --re ' + r.id + '</team-message>'])
    say(r.to, 'reminded it of ' + r.id + ' from ' + r.from); S.reminded[r.id] = true
  }
  // everyone idle for a while
  const anyBusy = ms.some((m) => m.state === 'working' || m.state === 'blocked')
  if (anyBusy) { S.idleSince = null; S.idleNudged = false }
  else {
    S.idleSince = S.idleSince || t
    if (!S.idleNudged && lead && t - S.idleSince >= T.idle && !limitNear) {
      const open = boardOf(id).tasks.filter((x) => x.status !== 'done')
      const asked = questionsOf(id).filter((q) => q.status === 'open').length
      const held = holdsOf(id).filter((h) => h.status === 'held').length
      let text = null
      if (open.length) text = 'Everyone has been idle for ' + Math.round((t - S.idleSince) / MIN) + ' minutes and the board has ' + open.length + ' open task' + (open.length === 1 ? '' : 's') + ': ' + open.slice(0, 5).map((x) => x.id + ' ' + x.title.slice(0, 60) + (x.owner ? ' [' + x.owner + ']' : '') + ' (' + x.status + ')').join('; ') + '. Hand them out, unblock them, or close the ones no longer needed.' + (asked ? ' ' + asked + ' question(s) still wait on the person: work around them where you can.' : '')
      else if (!asked && !held) text = 'Everyone has been idle for ' + Math.round((t - S.idleSince) / MIN) + ' minutes and the board is empty. If the goal is not met yet, put the next tasks on the board and hand them out. If it is met, write the digest (team digest --write "...") and end your turn.'
      // Not --if idle: a lead whose finished turn nobody has looked at shows "done", which --if idle refuses.
      if (text) { send([lead.address, '<team-message from="watchdog">' + text + '</team-message>']); say('lead', 'team idle: nudged the lead') }
      S.idleNudged = true
    }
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
      send([lead.address, '<team-message from="watchdog">' + x.owner + '\'s result for ' + x.id + ' ("' + String(x.title).slice(0, 80) + '") is waiting in Review: team accept ' + x.id + ' takes it and ends ' + x.owner + '; team reject ' + x.id + ' "<what to fix>" sends it back. With no answer in ' + Math.round(T.autoAccept / MIN) + ' minutes it is accepted.</team-message>'])
      say('lead', x.id + ' from ' + x.owner + ' waits in Review: reminded the lead'); r.nudgedAt = t
    } else if (r.nudgedAt && t - r.nudgedAt >= T.autoAccept) {
      if (DRY) { say(x.owner, 'would accept ' + x.id + ' (no answer from the lead)'); continue }
      const a = spawnSync('node', [TEAM, 'accept', x.id, '--auto', '--team', id], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: '' } })
      say(x.owner, a.status === 0 ? x.id + ': no answer from the lead, accepted it and ended ' + x.owner : 'could not accept ' + x.id + ': ' + (a.stderr || a.stdout || '').trim().split('\n')[0].slice(0, 160))
      delete S.reviews[x.id]
    }
  }
  if (!DRY) writeJson(stateFile, S)
  return true
}

process.stdout.write('Watchdog for team ' + id + ' (every 20s). Ctrl+C stops it.\n')
if (ONCE || DRY) { tick(); process.exit(0) }
const loop = () => { let go = true; try { go = tick() } catch (e) { process.stdout.write('tick failed: ' + (e && e.stack || e) + '\n') } if (go === false) { appendLog(id, { kind: 'watch', from: 'watchdog', to: 'team', text: 'no live members for 10 minutes: watchdog stopped' }); process.exit(0) } setTimeout(loop, 20000) }
loop()
