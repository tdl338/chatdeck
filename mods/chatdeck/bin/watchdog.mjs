#!/usr/bin/env node
// A team's watchdog: one per team, started by the team's own commands (team new, start, resume, ...).
// Every 20 seconds it
//   - runs commands held with --after-reset once the 5-hour usage limit has reset,
//   - tells members that stopped on a usage limit to carry on once it resets,
//   - nudges a stalled team: everyone idle for 5 minutes, a member whose turn ended without a report,
//     a member stuck on a permission prompt or question for 3 minutes,
//   - compacts a member whose context grew large, while it is idle between tasks,
//   - hands FYIs to members that are busy anyway (they land between tool calls, starting no turn).
// It writes what it does to the team log (kind "watch") and ends when the team has had no live member for 10 minutes.
//   node watchdog.mjs --team <id> [--once]
import { readFileSync, openSync, readSync, fstatSync, closeSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { HOME, SESSIONS, hc, hcJson, labelsOf, readJson, writeJson, teamFile, appendLog, readLog, usage, holdsOf, updateHold, fyisOf, takeFyis, addFyi, fyiBlock, boardOf, questionsOf, now } from './teamkit.mjs'

const argv = process.argv.slice(2)
const id = argv[argv.indexOf('--team') + 1]
if (!id || argv.indexOf('--team') < 0) { process.stderr.write('watchdog: --team <id> needed\n'); process.exit(1) }
const ONCE = argv.includes('--once')
// --dry: one look, printing what it would do; it sends nothing and changes no file.
const DRY = argv.includes('--dry')
const send = (args) => DRY ? (process.stdout.write('[dry] hc send ' + args.slice(0, -1).join(' ') + ' "' + String(args.at(-1)).slice(0, 140) + '"\n'), { code: 0 }) : hc(['send', ...args])
const MIN = 60000
const T = { idle: 5 * MIN, blocked: 3 * MIN, noReportTurn: 2 * MIN, compactIdle: 3 * MIN, compactEvery: 30 * MIN, gone: 10 * MIN }
const CTX = { member: 200000, lead: 300000 }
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
    out.push({ address: t.address, name: L['chatdeck.name'] || t.name, role: L.role || 'worker', gated: Boolean(L['chatdeck.gate']), state: st.state === 'error' ? 'blocked' : st.state || 'idle', kind: st.kind || null, msg: st.msg || null })
  }
  return out
}

function runHeld(h, lead) {
  if (DRY) { say(h.args[0] || 'team', 'would run held ' + h.id + ' (' + h.cmd + ')'); return }
  const from = h.from && hcJson(['get', h.from]) ? h.from : lead && lead.address
  const r = spawnSync('node', [TEAM, h.cmd, ...h.args, '--team', id], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: from || '' } })
  updateHold(id, h.id, { status: r.status === 0 ? 'sent' : 'failed', doneAt: now(), result: (r.stdout || r.stderr || '').slice(0, 300) })
  say(h.args[0] || 'team', 'usage limit reset: ran held ' + h.id + ' (' + h.cmd + ')' + (r.status === 0 ? '' : ', which failed: ' + (r.stderr || '').trim().slice(0, 200)))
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
    if (reset && !limitNear) {
      if (send(['--if', 'idle', m.address, 'Your usage limit has reset. Carry on where you left off.']).code === 0) say(name, 'usage limit reset: told it to carry on')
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
      const said = readLog(id).some((e) => e.from === m.name && e.t >= since && ['msg', 'task', 'ask', 'fyi', 'hold'].includes(e.kind))
      if (!said && !p.turnNudged) {
        send(['--if', 'idle', m.address, '<team-message from="watchdog">Your last turn ended without a report to the lead. If you finished or are stuck, tell the lead with team report (and mark your board task). If you are still mid-task, carry on.</team-message>'])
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
      if (text) { send(['--if', 'idle', lead.address, '<team-message from="watchdog">' + text + '</team-message>']); say('lead', 'team idle: nudged the lead') }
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

  // 4. Large contexts: compact an idle member between tasks.
  for (const m of ms) {
    const p = S.members[m.name]
    if (m.state === 'working' || m.state === 'blocked' || !p.since || t - p.since < T.compactIdle) continue
    if (p.compactedAt && t - p.compactedAt < T.compactEvery) continue
    const tok = contextTokens(m.address)
    if (tok < (m.role === 'lead' ? CTX.lead : CTX.member)) continue
    const r = send(['--if', 'idle', m.address, '/compact Keep: your role and task, decisions made and why, open items, file paths, who you are waiting on, and what you were about to do next.'])
    if (r.code === 0) { p.compactedAt = t; say(m.name, 'compacted while idle (' + Math.round(tok / 1000) + 'k tokens of context)') }
  }

  // 5. FYIs for members that are busy anyway.
  for (const f of new Set(fyisOf(id).map((x) => x.to))) {
    const m = ms.find((y) => y.name === f)
    if (!m || m.state !== 'working') continue
    if (DRY) { say(f, 'would hand over ' + fyisOf(id).filter((x) => x.to === f).length + ' FYI(s) while it works'); continue }
    const list = takeFyis(id, f)
    if (list.length && send(['--if', 'working', m.address, fyiBlock(list)]).code !== 0) for (const x of list) addFyi(id, x) // it stopped working first: keep them for later
  }
  if (!DRY) writeJson(stateFile, S)
  return true
}

process.stdout.write('Watchdog for team ' + id + ' (every 20s). Ctrl+C stops it.\n')
if (ONCE || DRY) { tick(); process.exit(0) }
const loop = () => { let go = true; try { go = tick() } catch (e) { process.stdout.write('tick failed: ' + (e && e.stack || e) + '\n') } if (go === false) { appendLog(id, { kind: 'watch', from: 'watchdog', to: 'team', text: 'no live members for 10 minutes: watchdog stopped' }); process.exit(0) } setTimeout(loop, 20000) }
loop()
