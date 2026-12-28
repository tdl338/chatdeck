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
import { hcSpawn, terminalNow } from './hcguard.mjs'
import { readFileSync, openSync, readSync, fstatSync, closeSync, existsSync, readdirSync } from 'node:fs'
import { spawn, spawnSync as spawnSyncRaw } from 'node:child_process'
// Every blocking call has a time limit: a hung hc or team command must not freeze the loop (a frozen watchdog stops beating
// and looks alive; T148). Past the limit the call is killed and counts as failed (status null).
const spawnSync = (cmd, args, o = {}) => spawnSyncRaw(cmd, args, { timeout: cmd === 'node' ? 60000 : 30000, killSignal: 'SIGKILL', ...o })
import { join, dirname } from 'node:path'
import { snapshot as wipSnapshot, lostNote } from './wip.mjs'
import { loadConfig as healConfig } from './heal.mjs'
import { settingOf, resumable, leftToday, spend as spendResume, refund as refundResume, dayOf } from './autoresume.mjs'
import { judge, candidateLine, keepsOf, sweepKeeps, CLOSE, idleCloseOf, closedLine, foldClosed } from './closing.mjs'
import { readInstalled } from './stages.mjs'
import { parentOf } from './subtasks.mjs'
import { CTX, compactWhy, budgetNote, budgetFor } from './compactrules.mjs'
import { fileURLToPath } from 'node:url'
import { blockTracker } from './approvals.mjs'
import { appendFileSync, mkdirSync } from 'node:fs'
import { noteCause, readCauses, readWakes, causeFor, CAUSE_WINDOW_MS, turnTokens, progressOf, wakeRecord, appendWake, trimWakes } from './wakes.mjs'
import { trimOld } from './logarchive.mjs'
import { sweepSelftestLeaks, answerGroups, answerBatchText, askerOf, closeRequest, boardToChange, HC_TIMEOUT_MS, isLocked, unlockedUntold, changeTask, answersDue, teamInfo } from './teamkit.mjs'
import { relayOutcomes, relayedRequests, relayEnvelope, RELAY_MS, RELAY_LOOKBACK_MS } from './relay.mjs'
import { watchdogCode, idleNudgeLogText, doneIdsOf, byRank, heldReportsOf, takeHeldReports, addHeldReport, REPORT_HOLD_MS, requestsOf, HOME, SESSIONS, hc, hcJson, labelsOf, readJson, writeJson, teamFile, changeTeamFile, appendLog, readLog, usage, holdsOf, updateHold, fyisOf, takeFyis, addFyi, fyiBlock, boardOf, boardSig, idleNudgeDue, questionsOf, checkpointDue, carryOnText, retryStep, RETRY_MAX, interruptedTasks, markInterrupted, clearInterrupted, lastCheckpoint, workdirOf, workFolderOf, sweepQuestions, archiveLog, untoldDefaults, updateQuestion, now, BEAT_STALE_MS, beatAge, pendingWork, pendingExtras, pendingAnswers } from './teamkit.mjs'
import { isLimit, RATE, NOT_LIMIT } from './usagelimit.mjs'
import { byTeamStop } from '../lib/resumable.js'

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
const sendCommand = (address, text) => { if (DRY) { process.stdout.write('[dry] hc send ' + address + ' "' + text.slice(0, 140) + '"\n'); return { code: 0 } } const env = { ...process.env }; delete env.HC_TERMINAL_ID; const r = hcSpawn(['send', address, text], { env, timeout: HC_TIMEOUT_MS, killSignal: 'SIGKILL' }); return { code: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' } }
const send = (args) => DRY ? (process.stdout.write('[dry] hc send ' + args.slice(0, -1).join(' ') + ' "' + String(args.at(-1)).slice(0, 140) + '"\n'), { code: 0 }) : hc(['send', ...args])
const MIN = 60000
let blockTeam = ''
const blocks = blockTracker((e) => { try { mkdirSync(join(HOME, 'chatdeck-data'), { recursive: true }); appendFileSync(join(HOME, 'chatdeck-data', 'approvals.jsonl'), JSON.stringify({ t: new Date().toISOString(), team: blockTeam, ...e }) + '\n') } catch {} })
const T = { idle: 5 * MIN, blocked: 3 * MIN, noReportTurn: 2 * MIN, compactIdle: 3 * MIN, compactEvery: 30 * MIN, gone: 10 * MIN, review: 10 * MIN, autoAccept: 30 * MIN, stall: 10 * MIN, noStatus: 3 * MIN, retry: 2 * MIN, resuming: 75000, silent: 60 * MIN, owed: 24 * 60 * MIN }
// The supervised watchdog (--child) exits with RESTART when its code changed; the supervisor starts it again.
const CHILD = argv.includes('--child'), RESTART = 75
const CODE = watchdogCode().stamp, PARENT = process.ppid
// Compaction thresholds and rules: compactrules.mjs (T179 item 1).
const TEAM = join(HOME, 'mods', 'chatdeck', 'bin', 'team.mjs')

const say = (to, text) => { if (!DRY) appendLog(id, { kind: 'watch', from: 'watchdog', to, text }); process.stdout.write((DRY ? '[dry] ' : '') + new Date().toLocaleTimeString() + '  ' + to + ': ' + text + '\n') }
// Nothing is saved for a team that was deleted during the look: that would bring its folder back.
const save = (S) => { if (DRY) return; try { writeJson(stateFile, S) } catch (e) { if (existsSync(teamFile(id, ''))) throw e } }
/** What a team command answered on stdout, or {}. Its exit code alone doesn't say whom it left out. */
const answerOf = (r) => { try { return JSON.parse(r.stdout) || {} } catch { return {} } }
const firstLine = (r) => (String(r.stderr || '').trim() || String(r.stdout || '').trim() || (r.status === null ? 'no answer in time' : 'no reason given')).split('\n')[0].slice(0, 200)
/** Did this team resume or team reload bring the member back? { back, why }: why it was left out. */
function cameBack(r, name) {
  const a = answerOf(r), inner = a.resumed && !Array.isArray(a.resumed) ? a.resumed : {}, list = Array.isArray(a.resumed) ? a.resumed : inner.resumed
  const left = [...(a.skipped || []), ...(inner.skipped || [])].find((x) => x && x.name === name)
  if (left && /^already running/.test(left.why || '')) return { back: true, why: '' } // another command was faster
  const back = !left && (list ? list.some((x) => (x && x.name || x) === name) : a.resumed === undefined && (a.reloaded || []).includes(name))
  return { back, why: back ? '' : String((left && left.why) || inner.error || (r.status === 0 ? 'it was not resumed' : firstLine(r))).slice(0, 200) }
}
/** '' when a snapshot holds all of a member's work, else what isn't saved. */
const unsaved = (s) => lostNote(s) || (s && /^no (commit yet|folder)/.test(s.skipped || '') ? 'no snapshot could be made (' + s.skipped + ')' : '')
let stateFile = id ? teamFile(id, 'watch-state.json') : null
const setTeam = (t) => { id = t; stateFile = teamFile(t, 'watch-state.json') }
// The shared watchdog's own state: its code and heartbeat (team.mjs replaces one on older code) and its pid.
const GLOBAL = join(HOME, 'chatdeck-data', 'watch.json')
// What ended or hurt this process, kept where the next look can find it (the terminal is gone with the process).
const CRASHES = join(HOME, 'chatdeck-data', 'logs', 'watchdog-exits.jsonl')
function crash(what, e, extra = {}) {
  lsCache = null
  const text = String(e && e.stack || e || '').slice(0, 1500)
  try { process.stdout.write(new Date().toLocaleTimeString() + '  ' + what + (text ? ': ' + text : '') + '\n') } catch {}
  try { mkdirSync(dirname(CRASHES), { recursive: true }); appendFileSync(CRASHES, JSON.stringify({ t: now(), pid: process.pid, child: CHILD, what, text, ...extra }) + '\n') } catch {}
}
const ROOT = join(HOME, 'chatdeck-data', 'teams')
// Every team's folder, but not a self-test's throwaway team (it runs without a watchdog on purpose).
function teamsToWatch() {
  let ds = []
  try { ds = readdirSync(ROOT, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) } catch {}
  return ONLY ? ds.filter((d) => ONLY.includes(d)) : ds.filter((d) => !d.startsWith('selftest-'))
}
// One look at the terminals per round, shared by all teams (roster() asks for it).
let lsCache = null
const goneSaid = new Set() // teams whose end is in their log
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
// Claude Code's own messages for a usage limit, and what looks like one: a usage-policy refusal, or a conversation too long for the model.
// The newest assistant record of a member's transcript: { error, limit, at, key, text } or null. An API error that is not a usage limit
// (overloaded, 5xx, a dropped connection) ends the turn the same way, and the member sits idle until told to carry on (B5).
function lastAssistant(address) {
  const b = bridgeOf(address); if (!b || !b.transcript_path) return null
  const lines = tail(b.transcript_path).split('\n').filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    let e; try { e = JSON.parse(lines[i]) } catch { continue }
    if (e.type !== 'assistant') continue
    const text = JSON.stringify((e.message && e.message.content) || '')
    // "No response requested." is written the same way, but nothing went wrong: there was nothing to answer.
    const error = Boolean(e.isApiErrorMessage || (e.message && e.message.model === '<synthetic>' && !/No response requested/i.test(text)))
    return { error, limit: error && isLimit(text), rate: error && RATE.test(text) && !NOT_LIMIT.test(text) && !isLimit(text), at: e.timestamp ? Date.parse(e.timestamp) : 0, key: e.uuid || e.timestamp || String(i), id: e.uuid || e.timestamp || null, text: text.slice(0, 160) }
  }
  return null
}
function contextTokens(address) {
  const b = bridgeOf(address); const u = b && b.context_window && b.context_window.current_usage
  return u ? (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : 0
}

let silentSince = null // since when Herdr has not answered
const mute = new Map() // terminals it doesn't answer about
// The program a terminal runs, from its argv: members are started through env (env -u NAME claude ...).
function programOf(argv) {
  let i = 0; if (/(^|[\\/])env(\.exe)?$/i.test(String(argv[0] || ''))) for (i = 1; i < argv.length && (argv[i].startsWith('-') || /^[A-Za-z_]\w*=/.test(argv[i])); i++) if (/^(-u|--unset|-C|--chdir)$/.test(argv[i])) i++
  return String(argv[i] || '')
}
/** The team's live members, or null when Herdr gave no answer about one: a member left out for that would be taken for gone, and things are decided on it that nothing puts right. */
function roster() {
  const ls = lsCache || hcJson(['ls'])
  if (!ls || !Array.isArray(ls.terminals)) { silentSince ||= Date.now(); return null }
  const out = []
  for (const t of ls.terminals || []) {
    if (t.state !== 'live' || !t.name || !t.name.startsWith(id.slice(0, 20))) continue
    const g = hcJson(['get', t.address]); let x = g && (g.terminal || g)
    if (!x) {
      x = terminalNow(t.address); if (x === null || (x && x.state !== 'live')) continue // it ended since the list was made
      if (!x || !x.labels) {
        silentSince ||= Date.now()
        const k = id + ' ' + t.address, q = mute.get(k) || { since: Date.now(), said: false }; mute.set(k, q)
        if (!q.said && Date.now() - q.since > 5 * MIN) { q.said = true; say('team', 'Herdr has not answered about the terminal ' + (t.name || t.address) + ' for 5 minutes, so the team is not looked after. If that terminal hangs, end it in Herdr.') }
        return null
      }
    }
    mute.delete(id + ' ' + t.address)
    const L = labelsOf(x)
    if (L.team !== id) continue
    const st = x.status && typeof x.status === 'object' ? x.status : { state: x.status || t.status }
    // No status at all from a Claude Code terminal: its session never started (Herdr shows nothing until it does), as
    // when it waits on a prompt before the first turn. tick() treats that as stuck once it lasts.
    const claude = /(^|[\\/])claude(\.exe|\.cmd)?$/i.test(programOf(x.argv || (x.foreground && x.foreground.argv) || []))
    out.push({ address: t.address, name: L['chatdeck.name'] || t.name, role: L.role || 'worker', model: L['chatdeck.model'] || null, life: L.life || null, starter: L['chatdeck.starter'] || null, gated: Boolean(L['chatdeck.gate']), state: st.state === 'error' ? 'blocked' : st.state || 'idle', kind: st.kind || null, msg: st.msg || null, noStatus: claude && !st.state })
  }
  silentSince = null
  return out
}

// Runs as whoever held it, since the team's rules differ: the person (no terminal), or the member at the address it has now. One that is not running any more
// can't be answered or hold a task, so its command is not sent under another name: the lead hears of it.
function runHeld(h, ms, lead, owe) {
  if (DRY) { say(h.args[0] || 'team', 'would run held ' + h.id + ' (' + h.cmd + ')'); return }
  const person = h.by === 'you', who = person ? null : (h.by ? ms.find((m) => m.name === h.by) : ms.find((m) => m.address === h.from) || lead)
  const line = 'team ' + h.cmd + ' ' + h.args.map((a) => /\s/.test(a) ? JSON.stringify(a) : a).join(' ')
  if (!who && h.by === 'lead') return // it goes out once a lead runs again
  if (!who && h.by && !person) {
    updateHold(id, h.id, { status: 'failed', doneAt: now(), result: h.by + ' is not running any more' })
    say(h.args[0] || 'team', 'held ' + h.id + ' (' + h.cmd + ') was not run: ' + h.by + ', who held it, is not running any more')
    owe('held:' + h.id, 'lead', '<team-message from="watchdog">' + h.by + ' held a command until the usage limit reset, and is not running any more, so it was not run. If it is still needed, run it yourself: ' + line + '</team-message>')
    return
  }
  const from = who && who.address, r = spawnSync('node', [TEAM, h.cmd, ...h.args, '--team', id], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: from || '' } })
  updateHold(id, h.id, { status: r.status === 0 ? 'sent' : 'failed', doneAt: now(), result: (r.stdout || r.stderr || '').slice(0, 300) })
  say(h.args[0] || 'team', 'usage limit reset: ran held ' + h.id + ' (' + h.cmd + ')' + (r.status === 0 ? '' : ', which failed: ' + firstLine(r)))
  // Refused: the one who held it gets the exact error, so it can fix the command and send it again.
  // One that was cut off for taking too long may have gone out all the same.
  if (r.status !== 0) owe('held:' + h.id, who ? who.name : 'lead', '<team-message from="watchdog">' + (person ? 'The person\'s' : 'Your') + ' held command ' + h.id + ' ran after the usage limit reset and ' + (r.status === null ? 'gave no answer in time, so it may or may not have gone out. Look first (team log, team ls), then send it again if it did not' : 'was refused, so nothing went out:\n' + (r.stderr || r.stdout || '').trim().slice(0, 1200)) + '\nThe command was: ' + line + '</team-message>')
}

// The member's git head in its own folder (the wake ledger compares it before and after a turn).
const headOf = (name) => { const x = boardOf(id).tasks.filter((y) => y.owner === name && y.status === 'doing').sort(byRank)[0], cwd = x ? workFolderOf(id, x) : workdirOf(id, name); const r = cwd ? spawnSync('git', ['-C', cwd, 'rev-parse', 'HEAD'], { encoding: 'utf8' }) : null; return r && r.status === 0 ? r.stdout.trim() : null }
const startScanned = new Set()   // B7: the look for interrupted tasks is made once per team when this watchdog starts
function tick() {
  const S = readJson(stateFile, { members: {}, idleSince: null, idleNudged: false, limitStopped: {}, emptySince: null })
  S.members ||= {}; S.limitStopped ||= {}
  const t = Date.now()
  const ms = roster()
  if (!ms) { process.stdout.write((DRY ? '[dry] ' : '') + new Date().toLocaleTimeString() + '  ' + id + ': Herdr gave no answer, so this look was skipped\n'); return true }
  const lead = ms.find((m) => m.role === 'lead')
  if (!ms.length) { S.emptySince = S.emptySince || t; save(S); return t - S.emptySince < T.gone } else S.emptySince = null
  const u = usage()
  if (DRY) process.stdout.write('[dry] sees ' + ms.map((m) => m.name + ' ' + m.state + (m.kind ? '(' + m.kind + ')' : '') + ' ' + Math.round(contextTokens(m.address) / 1000) + 'k').join(', ') + '; usage 5h ' + (u.fiveHour ? u.fiveHour.pct + '%' : '?') + ', ' + u.advice + '\n')
  // The weekly limit stops a member like the 5-hour one, but doesn't end with that window: until it resets nobody is told to carry on.
  const weekFull = Boolean(u.known && u.week && u.week.pct >= 98), limitNear = weekFull || Boolean(u.known && u.fiveHour && u.fiveHour.pct >= 98)
  // Which code this watchdog runs: a team command that finds it out of date restarts it (ensureWatchdog).
  S.code = CODE; S.beat = t
  // A team message: logged when it went out, and when it could not be delivered (Herdr refused it, or the terminal is
  // gone), so a nudge that never arrived shows in the log. A failed one is tried again after T.retry, not every tick.
  S.failed = S.failed || {}
  // T92: what is about to wake a member, for the wake ledger (wakes.mjs). Measuring only; never throws.
  const wakeNote = (address, cause, from) => { if (DRY) return; try { const m = ms.find((y) => y.address === address); if (m) noteCause(id, m.name, cause, from || 'watchdog') } catch {} }
  const touched = new Set() // members told something in this look: no second reminder on top of it
  const resting = (key) => Boolean(S.failed[key] && t - S.failed[key] < T.retry)
  // Something that failed and is tried again every T.retry: said the first time only.
  const failedAt = (key, to, text) => { if (!S.failed[key]) say(to, text); S.failed[key] = t }
  const limited = (la) => Boolean(la && (la.limit || (la.rate && limitNear)))
  const tell = (key, to, address, text, what) => {
    if (resting(key)) return false
    const owed = to === 'lead' && S.closing && S.closing.closedNote && S.closing.closedNote.length ? S.closing.closedNote.slice() : null   // T132: closes ride along with a message the lead gets anyway
    const r = send([address, owed ? foldClosed(text, closedLine(owed)) : text])
    if (r.code === 0 && owed) { S.closing.closedNote = S.closing.closedNote.slice(owed.length); say('lead', 'closes folded into this message: ' + owed.map((c) => c.name).join(', ')) }
    if (r.code === 0) { delete S.failed[key]; if (to !== 'lead') { touched.add(to); if (S.members[to]) S.members[to].toldAt = t } if (what) say(to, what); wakeNote(address, 'nudge:' + String(key).split(':')[0]); return true } // what: null = deliver without a log line (a repeat of a state already logged)
    if (!S.failed[key]) say(to, 'could not deliver (' + (what || key) + '): ' + String(r.stderr || r.stdout || 'hc send failed').trim().split('\n')[0].slice(0, 160))
    S.failed[key] = t
    return false
  }
  // A notice made once is kept until it went out (a day at most): the lead may be at a prompt, or not back yet, at the one look it is made in.
  const owe = (key, name, text) => { if (DRY) return; S.owed = [...(S.owed || []).filter((o) => o.key !== key), { key, name, text, at: t }] }
  const payOwed = () => { S.owed = (S.owed || []).filter((o) => { if (t - o.at > T.owed) return false; const m = ms.find((y) => y.name === o.name) || lead; return !(m && tell(o.key, m.role === 'lead' ? 'lead' : m.name, m.address, o.text, null)) }); if (!S.owed.length) delete S.owed }
  if (!DRY) payOwed()

  // B2/B5: snapshot a member's uncommitted work (its Doing task, else its own key); never touches its branch, index or stash.
  const snapshotOf = (m, why) => {
    try {
      const x = boardOf(id).tasks.filter((y) => y.owner === m.name && y.status === 'doing').sort(byRank)[0]
      const cwd = x ? workFolderOf(id, x) : workdirOf(id, m.name); if (!cwd) return null
      const r = wipSnapshot(cwd, { team: id, task: x ? x.id : '_' + m.name, why, member: m.name })
      if (r.sha) say(m.name, 'snapshot #' + r.n + ' of its uncommitted work (' + why + ')')
      if (lostNote(r)) say(m.name, 'its uncommitted work is not all saved: ' + lostNote(r))
      return r
    } catch { return null }
  }
  // 0a. After a restart (B7): a Doing task whose owner's conversation is gone is marked interrupted, its tree is snapshotted and the lead
  //     is told the command that brings the member back. With `team heal set auto_resume=on` the watchdog resumes it itself.
  const arSetting = () => { let g = false; try { g = Boolean(healConfig().auto_resume) } catch {} return settingOf(teamInfo(id), g) }
  S.interrupted = S.interrupted || {}
  const liveNames = new Set(ms.map((m) => m.name))
  // Also when it went to someone else or left Doing: a later restart may interrupt it again.
  const doingNow = new Map(boardOf(id).tasks.filter((x) => x.status === 'doing').map((x) => [x.id, x.owner]))
  for (const tid of Object.keys(S.interrupted)) if (liveNames.has(S.interrupted[tid].owner) || doingNow.get(tid) !== S.interrupted[tid].owner) { if (!DRY) { try { clearInterrupted(id, tid) } catch {} } delete S.interrupted[tid] }
  // A team resume brings members back one at a time, up to a minute apart: until it is through, nobody else brings them back or is told to.
  const resuming = !DRY && Boolean(Object.keys(S.interrupted).length || !startScanned.has(id) || (S.resumeQueue || []).length) && readLog(id).some((e) => e.kind === 'resume' && t - Date.parse(e.t) < T.resuming && !(Date.parse(e.t) <= (S.autoResumedAt || {})[e.to]))
  if (!startScanned.has(id)) {
    startScanned.add(id)
    const found = interruptedTasks(id, liveNames).filter((f) => !S.interrupted[f.task.id])
    const auto = arSetting().on
    const names = []
    for (const f of found) {
      const x = f.task, cwd = workFolderOf(id, x)
      if (DRY) { say(f.owner, 'would mark ' + x.id + ' interrupted (its conversation is gone)' + (auto ? ' and resume it' : '')); continue }
      let snap = null
      try { if (cwd) snap = wipSnapshot(cwd, { team: id, task: x.id, why: 'interrupted by a restart', member: f.owner }) } catch {}
      try { markInterrupted(id, x.id, { owner: f.owner, snapshot: snap && snap.sha ? snap.n : null }) } catch {}
      S.interrupted[x.id] = { owner: f.owner, at: t, told: false, lost: unsaved(snap) }
      say(f.owner, x.id + ' interrupted (its conversation is gone)' + (snap && snap.sha ? '; snapshot #' + snap.n + ' of its uncommitted work' : ''))
      names.push(f.owner)
    }
    if (names.length && !DRY) {
      // R6: with the team's auto_resume on, members whose task is in Doing with a checkpoint are queued and resumed one at a time (resumeQueueStep below); the rest are told to the lead.
      const ar = arSetting(), queued = ar.on ? names.filter((n) => resumable(boardOf(id).tasks.find((x) => x.owner === n && x.status === 'doing'))) : []
      if (queued.length) S.resumeQueue = [...new Set([...(S.resumeQueue || []), ...queued])]
    }
  }
  // R6: one queued member per look, never while the last one resumed is still working; each counts against the day's cap and is logged.
  if (!DRY && !resuming && S.resumeQueue && S.resumeQueue.length) {
    const tries = S.resumeTries = S.resumeTries || {}, unqueue = (n) => { S.resumeQueue = S.resumeQueue.filter((y) => y !== n); delete tries[n] }
    const ar = arSetting(), last = S.lastAutoResumed && ms.find((m) => m.name === S.lastAutoResumed)
    if (!ar.on) S.resumeQueue = []
    else if (!(last && last.state === 'working')) {
      const name = S.resumeQueue.find((n) => !tries[n] || t - tries[n].at >= T.retry), x = boardOf(id).tasks.find((y) => y.owner === name && y.status === 'doing')
      if (!name) {} // the ones left failed a moment ago
      else if (liveNames.has(name) || !resumable(x)) unqueue(name)
      else if (!spendResume(S, t, ar.cap)) { const day = dayOf(t); if (S.capSaid !== day) { S.capSaid = day; say('team', 'auto_resume: the daily cap of ' + ar.cap + ' is used up; ' + S.resumeQueue.join(', ') + ' wait for tomorrow or team resume') } }
      else {
        const r = spawnSync('node', [TEAM, 'resume', name, '--reason', 'interrupted by a restart', '--team', id], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: '' } })
        const c = cameBack(r, name)
        if (c.back) { unqueue(name); S.lastAutoResumed = name; (S.autoResumedAt = S.autoResumedAt || {})[name] = Date.now(); if (S.interrupted[x.id]) S.interrupted[x.id].told = true; say(name, 'resume by watchdog: ' + x.id + ' (interrupted by a restart; ' + leftToday(S, t, ar.cap) + ' of ' + ar.cap + ' left today)') }
        else { // tried again a little later, three times; then the lead is told below
          refundResume(S, t); const n = (tries[name] ? tries[name].n : 0) + 1; tries[name] = { n, at: t }
          say(name, 'resume by watchdog failed (try ' + n + ' of 3): ' + c.why)
          if (n >= 3) { unqueue(name); S.interrupted[x.id] = { owner: name, at: t, lost: '', ...(S.interrupted[x.id] || {}), told: false, why: 'the watchdog tried 3 times: ' + c.why } }
        }
      }
    }
  }
  // The lead hears of the tasks nobody brings back by itself, until a message went out.
  if (!DRY && !resuming && lead) {
    const left = Object.entries(S.interrupted).filter(([, v]) => v.told === false && !(S.resumeQueue || []).includes(v.owner)), lost = left.filter(([, v]) => v.lost), on = arSetting().on, owners = [...new Set(left.map(([, v]) => v.owner))]
    if (left.length && tell('interrupted', 'lead', lead.address, '<team-message from="watchdog">After the restart these tasks have no conversation: ' + left.map(([tid, v]) => tid + ' (' + v.owner + ')').join(', ') + '. '
      + (lost.length < left.length ? (lost.length ? 'The work of the others is' : 'Their work is') + ' snapshotted. ' : '') + (lost.length ? 'Not all saved: ' + lost.map(([tid, v]) => tid + ', ' + v.lost).join('; ') + '. ' : '')
      + 'Bring them back: team resume ' + owners.join(' ') + ' (or team task handoff <T id> --new <name>).' + (on ? ' Not resumed by itself: ' + left.map(([tid, v]) => tid + ', ' + (v.why || 'no checkpoint')).join('; ') + '.' : ' To do this by itself next time: team autoresume on.') + '</team-message>')) for (const [, v] of left) v.told = true
  }
  // 0. A limit nearly used up (B5): at 95% or more of the 5-hour use each working member is asked once to checkpoint, and every
  //    member's uncommitted work is snapshotted, so a stop on the limit loses nothing. Once per window.
  const pct5 = u.known && u.fiveHour ? u.fiveHour.pct : 0, winKey = (u.fiveHour && u.fiveHour.resetsAt) || 'window'
  if (pct5 < 90) { S.nearAsked = null; delete S.nearLeft }
  else if (pct5 >= 95 && (S.nearAsked !== winKey || Object.keys(S.nearLeft || {}).length)) {
    const first = S.nearAsked !== winKey, left = first ? null : S.nearLeft; if (!DRY) S.nearLeft = {} // members the message did not reach, with what isn't saved
    if (DRY) say('team', 'would ask working members to checkpoint and snapshot their trees (5-hour use ' + pct5 + '%)')
    else {
      for (const m of ms) {
        if (m.role === 'lead') continue
        const x = boardOf(id).tasks.filter((y) => y.owner === m.name && y.status === 'doing').sort(byRank)[0]
        if ((!x && m.state !== 'working') || (left && !(m.name in left))) continue
        const lost = first ? unsaved(snapshotOf(m, 'usage limit near (' + pct5 + '%)')) : left[m.name]
        if (m.state === 'working' && !tell('near:' + m.name, m.name, m.address, '<team-message from="watchdog">The 5-hour usage limit is ' + pct5 + '% used and you may be stopped soon' + (u.fiveHour && u.fiveHour.resetsIn ? ' (resets in ' + u.fiveHour.resetsIn + ')' : '') + '. Checkpoint now' + (x ? ': team task progress ' + x.id + ' "<what is done>" --next "<what comes next>"' : '') + ', and commit what works. ' + (lost ? 'Your uncommitted work is not all saved (' + lost + '): commit it.' : 'Your uncommitted work has been saved.') + ' Then carry on.</team-message>', null)) S.nearLeft[m.name] = lost
      }
      if (first) say('team', '5-hour use at ' + pct5 + '%: asked working members to checkpoint and snapshotted their trees')
      S.nearAsked = winKey
    }
  }
  // 0b. A turn that ended on an API error that is not a usage limit (B5): told to carry on after 1, 2, 4 and 8 minutes, at most 4 tries,
  //     each quoting the task's last checkpoint; then the lead hears of it. A success after the error clears the record.
  S.errRetry = S.errRetry || {}
  for (const m of ms) {
    if (m.role === 'lead' || S.limitStopped[m.name]) continue
    const la = m.state === 'working' ? null : lastAssistant(m.address), rec = S.errRetry[m.name]
    if (!la || !la.error || limited(la)) { if (rec && m.state !== 'working' && la && !la.error && la.at > (rec.lastTry || rec.since)) delete S.errRetry[m.name]; continue }
    const had = rec && rec.gaveUp && rec.key !== la.key ? null : rec || null, step = retryStep(had, t)   // a new error after giving up starts over
    const x = boardOf(id).tasks.filter((y) => y.owner === m.name && y.status === 'doing').sort(byRank)[0]
    if (step.action === 'none' && had.told !== false) continue
    if (DRY) { say(m.name, 'would ' + step.action + ' after an API error'); continue }
    if (step.action === 'try') { // only one that arrived counts
      if (tell('api-error:' + m.name, m.name, m.address, '<team-message from="watchdog">' + carryOnText('Your last turn ended on an API error. Carry on where you left off.', x) + '</team-message>', 'API error: told it to carry on (try ' + step.entry.tries + ' of ' + RETRY_MAX + ')')) S.errRetry[m.name] = { ...step.entry, key: la.key, lastTry: t }
      continue
    }
    const now0 = S.errRetry[m.name] = { ...step.entry, key: la.key, lastTry: step.entry.lastTry || rec && rec.lastTry, ...(step.action === 'giveup' ? { told: false } : {}) }
    if (step.action === 'wait' && !had) { now0.lost = unsaved(snapshotOf(m, 'turn ended on an error')); say(m.name, 'turn ended on an API error (' + la.text.slice(0, 80) + '): will tell it to carry on in 1 minute') }
    if (now0.told === false && lead && tell('errgive:' + m.name, 'lead', lead.address, '<team-message from="watchdog">' + m.name + ' stopped on an API error and did not recover after ' + RETRY_MAX + ' tries (1, 2, 4, 8 minutes)' + (x ? '; it has ' + x.id + ' in Doing' : '') + '. ' + (now0.lost ? 'Its work is not all saved: ' + now0.lost : 'Its work is snapshotted' + (x ? ' (team task wip ' + x.id + ')' : '')) + '. Look at it, or hand the task over: team task handoff ' + (x ? x.id : '<T id>') + ' --new <name>.</team-message>', m.name + ' did not recover from an API error: told the lead')) now0.told = true
  }

  // 1. Held commands: run once the 5-hour window they waited for has reset.
  for (const h of holdsOf(id).filter((x) => x.status === 'held')) {
    const due = h.after ? Date.parse(h.after) <= t : u.advice === 'ok'
    if (due && !limitNear) runHeld(h, ms, lead, owe)
  }
  if (!DRY && S.owed) payOwed()
  // 2. Members that stopped on a usage limit: carry on once it resets.
  S.limitDone = S.limitDone || {}
  for (const m of ms) {
    if (m.state === 'working' || S.limitStopped[m.name]) continue
    const la = lastAssistant(m.address)
    if (limited(la) && !(la.id && S.limitDone[m.name] === la.id)) { // a stop already dealt with stays the last thing in its transcript until it works again
      S.limitStopped[m.name] = { key: la.id, at: new Date(t).toISOString(), until: (weekFull ? u.week.resetsAt : u.fiveHour && u.fiveHour.resetsAt) || null }
      if (!DRY) snapshotOf(m, 'stopped on a usage limit')   // B2: its uncommitted work is saved at once
    }
  }
  for (const [name, x] of Object.entries(S.limitStopped)) {
    const m = ms.find((y) => y.name === name)
    if (!m) { delete S.limitStopped[name]; continue }
    // It has worked since (someone wrote to it, or the limit was raised): nothing to carry on with.
    { const la = m.state === 'working' ? null : lastAssistant(m.address); if (la && !la.error && la.at > Date.parse(x.at)) { delete S.limitStopped[name]; continue } }
    const reset = x.until ? Date.parse(x.until) <= t : (u.known && u.fiveHour && u.fiveHour.pct < 90)
    // Not --if idle: a finished turn nobody has looked at shows "done", which --if idle refuses.
    if (reset && !limitNear && m.state !== 'working') {
      const doing = boardOf(id).tasks.filter((x) => x.owner === name && x.status === 'doing').sort(byRank)[0]
      // R6: with the team's auto_resume on, only a member (never the lead, whom the whole team waits for) with a Doing task and a checkpoint carries on by itself, within the day's cap; otherwise (off) everyone is told, as before.
      const ar = arSetting(), allowed = !ar.on || m.role === 'lead' || (resumable(doing) && (DRY || leftToday(S, t, ar.cap) > 0))
      const why = resumable(doing) ? 'the daily cap of ' + ar.cap + ' is used up' : 'no Doing task with a checkpoint'
      let settled = !DRY
      if (!allowed) { if (!x.said) say(name, 'usage limit reset: not resumed by the watchdog (' + why + ')'); x.said = true }
      if (!allowed) settled = Boolean(lead) && tell('limit:' + name, 'lead', lead.address, '<team-message from="watchdog">' + name + ' stopped on a usage limit, which has reset. It was not told to carry on by itself (' + why + '). If it should: team send ' + name + ' "Carry on where you left off."</team-message>', null)
      else if (send([m.address, '<team-message from="watchdog">' + carryOnText('Your usage limit has reset. Carry on where you left off.', doing) + '</team-message>']).code === 0) { touched.add(name); wakeNote(m.address, 'limit carry-on'); say(name, 'usage limit reset: told it to carry on' + (doing ? ' (' + doing.id + ')' : '')); if (ar.on && !DRY && m.role !== 'lead') { spendResume(S, t, ar.cap); say(name, 'resume by watchdog: limit reset (' + doing.id + '; ' + leftToday(S, t, ar.cap) + ' of ' + ar.cap + ' left today)') } } // counted once it is delivered
      else settled = false // not delivered: tried again
      if (settled && !DRY && x.key) S.limitDone[name] = x.key
      if (settled || DRY) delete S.limitStopped[name]
    }
  }

  // 3. Stalls.
  for (const m of ms) {
    const p = S.members[m.name] || (S.members[m.name] = {})
    // T170: a resumed or restarted member is a new terminal (new address, or an entry from before addresses were kept: no address but a clock): it keeps nothing of the old idle clock, or it is closed at once.
    if (p.address !== m.address && (p.address || p.since)) { p.since = t; p.restSince = null; p.state = m.state === 'working' ? null : m.state; for (const k of ['stall', 'cp', 'turnStart', 'turnOwed', 'toldAt']) delete p[k] /* it is reminded afresh */; if (S.closing) { delete (S.closing.pending || {})[m.name]; delete (S.closing.listed || {})[m.name] } }
    p.address = m.address
    if (m.state === 'working' && p.state !== 'working') {
      p.turnStart = t; p.turnNudged = false; p.turnOwed = false
      // T92: what started this turn, and the member's git head, for the wake ledger.
      if (!DRY) try { p.wake = { cause: causeFor(readCauses(id), m.name, t, p.causeCursor || 0, CAUSE_WINDOW_MS, !readWakes(id).some((w) => w.member === m.name)), head: headOf(m.name) }; p.causeCursor = t } catch { p.wake = null }
    }
    // T92: the turn ended: one line in the wake ledger (tokens from the transcript; for a nudge, whether it led to progress).
    if (!DRY && p.state === 'working' && m.state !== 'working' && p.turnStart && p.wake) {
      try {
        const b = bridgeOf(m.address), from = p.turnStart - 20000
        const prog = progressOf({ log: readLog(id), member: m.name, sinceMs: p.turnStart, untilMs: t, headBefore: p.wake.head, headAfter: headOf(m.name) })
        const tk = turnTokens(b && b.transcript_path, from, t)
        appendWake(id, wakeRecord({ member: m.name, role: m.role, session: b && (b.session_id || b.sessionId) || null, cause: p.wake.cause, startMs: p.turnStart, endMs: t, tokens: tk, model: tk.model || (b && b.model && b.model.id) || null, effort: (b && b.effort && (b.effort.level || b.effort)) || null, progress: /^nudge:|^limit/.test(p.wake.cause.cause) ? prog : null }))
      } catch {}
      p.wake = null
    }
    // a turn ended: did it report anything (message, board, question)? One that waits at a prompt has not ended.
    if (p.state === 'working' && m.state !== 'working' && m.state !== 'blocked' && m.role !== 'lead' && p.turnStart && t - p.turnStart >= T.noReportTurn && !S.limitStopped[m.name] && !S.errRetry[m.name]) { // one that ended on an error is told to carry on above
      const since = new Date(p.turnStart).toISOString()
      const said = readLog(id).some((e) => e.from === m.name && e.t >= since && ['msg', 'task', 'ask', 'fyi', 'hold', 'decision'].includes(e.kind))
      if (!said && !p.turnNudged) p.turnOwed = true
    }
    if (p.turnOwed && m.state !== 'working' && m.state !== 'blocked') { // until it went out, or the next turn begins
      if (S.limitStopped[m.name]) p.turnOwed = false
      else {
        // Not --if idle: Herdr shows a finished turn nobody has looked at yet as "done", and --if idle refuses it.
        // The member isn't working (checked above), and a message reaching a member that just started is harmless.
        if (tell('turn:' + m.name, m.name, m.address, '<team-message from="watchdog">Your last turn ended without a report to the lead. If you finished, run team task done <id> "<result in 1-3 lines>" (that reports to the lead); if you are stuck, team report. If you are still mid-task, carry on.</team-message>', 'turn ended without a report: reminded it')) { p.turnNudged = true; p.turnOwed = false }
      }
    }
    // Never got past starting up: live, but no status from Claude Code for T.noStatus (it shows none until its session
    // starts, e.g. while a prompt about new MCP servers or a folder waits for an answer). Stuck like a blocked member.
    if (m.noStatus && m.state !== 'working') {
      p.noStatusSince = p.noStatusSince || t
      if (t - p.noStatusSince >= T.noStatus) { m.state = 'blocked'; m.kind = 'startup prompt' }
    } else p.noStatusSince = null
    // R4: every stop on a prompt is logged (seen now, ended with its wait), for any member, whatever window is open
    blockTeam = id
    if (!DRY) { try { m.state === 'blocked' ? blocks.seen(id + '/' + m.name, m.kind, m.msg) : blocks.clear(id + '/' + m.name) } catch {} }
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
  const askedNow = requestsOf(id).filter((x) => x.status === 'open' && !x.xteam && !S.reminded[x.id] && t - Date.parse(x.at) >= T.idle)
  let relayed = new Map(); if (askedNow.length) try { relayed = relayedRequests(readLog(id), t) } catch {}
  for (const r of askedNow) { // T213: a linked team's request (x.xteam) wakes nobody
    const m = ms.find((y) => y.name === r.to)
    // The member asked isn't running any more: tell whoever asked, so it stops waiting, and close the request: open, it would count as waiting for good.
    if (!m) {
      const asker = ms.find((y) => y.name === r.from)
      if (!asker || resuming || (S.resumeQueue || []).includes(r.to)) continue // told when it is back; the one asked may be on its way back too
      // After Stop team the members come back one by one: only ten minutes after the last one did is somebody missing.
      let rows = []; try { rows = readLog(id) } catch {}
      const at = rows.findLastIndex((e) => e.kind === 'stop' && e.to === r.to)
      if (at >= 0 && byTeamStop(rows[at]) && t - Date.parse(rows.slice(at).filter((e) => e.kind === 'resume' || e.kind === 'stop').pop().t) < 10 * MIN) continue
      if (tell('req:' + r.id, r.from, asker.address, '<team-message from="watchdog">' + r.to + ' is not running, so ' + r.id + ' ("' + String(r.text || '').slice(0, 120) + '") will not be answered. Ask the lead (team report) or someone else.</team-message>', r.id + ': ' + r.to + ' is not running, told ' + r.from)) { S.reminded[r.id] = true; if (!DRY) closeRequest(id, r.id, { status: 'closed', by: 'watchdog', why: r.to + ' is not running' }) }
      continue
    }
    // One that went through the lead has not reached it while the lead has it; after that it gets the same time to answer as for any other.
    if (relayed.has(r.id) && !(t - relayed.get(r.id) >= T.idle && relayed.get(r.id))) continue
    if (m.state === 'working' || m.state === 'blocked') continue
    if (tell('req:' + r.id, r.to, m.address, '<team-message from="watchdog">' + r.from + ' is still waiting for your answer to ' + r.id + ': "' + String(r.text || '').slice(0, 200) + '". Answer with: team send ' + r.from + ' "<answer>" --re ' + r.id + '</team-message>', 'reminded it of ' + r.id + ' from ' + r.from)) S.reminded[r.id] = true
  }
  // everyone idle for a while
  // A reversible question whose deadline passed takes its default (team ask --reversible yes --default ... --deadline ...); the member that asked is told to go ahead (the lead gets an FYI), or the lead, when it asked or the member is not running. Irreversible ones keep waiting.
  // (Never let this stop the other nudges. The lead is told until a message went out: a failed send, or no lead running, is tried again next tick.)
  if (!DRY) try { archiveLog(id) } catch {} // old log entries move to log-archive-<yyyymm>.jsonl (once a day, only for a big log)
  if (!DRY) try {
    sweepQuestions(id, t)
    for (const q of untoldDefaults(id)) {
      const who = askerOf(q), m = who === 'lead' ? null : ms.find((x) => x.name === who)
      if (!m) {
        if (lead && tell('qdefault:' + q.id, 'lead', lead.address, '<team-message from="watchdog">Question ' + q.id + (who === 'lead' ? '' : ', asked by ' + who + ' (not running),') + ' ("' + String(q.q).slice(0, 160) + '") passed its deadline unanswered. It is reversible, so go ahead with the default: "' + q.default + '". Say so in your next reply to the person (the choice, that it was the default, how to undo it). Do not use team report: you are the lead, it would only message yourself.</team-message>', q.id + ' defaulted: lead told')) updateQuestion(id, q.id, { told: true })
      } else if (tell('qdefault:' + q.id, who, m.address, '<team-message from="watchdog">Your question ' + q.id + ' ("' + String(q.q).slice(0, 160) + '") passed its deadline unanswered. It is reversible, so go ahead with the default: "' + q.default + '". Say in your next report that it was the default, and how to undo it.</team-message>', q.id + ' defaulted: ' + who + ' told')) {
        updateQuestion(id, q.id, { told: true })
        addFyi(id, { from: 'watchdog', to: 'lead', text: q.id + ' (asked by ' + who + ': "' + String(q.q).slice(0, 120) + '") passed its deadline and took its default "' + q.default + '"; ' + who + ' was told to go ahead. Say so in your next reply to the person.' })
      }
    }
  } catch (e) { try { appendLog(id, { kind: 'watch', from: 'watchdog', to: 'team', text: 'question defaults failed: ' + String(e.message).slice(0, 120) }) } catch {} }
  // T105: the person's answers (queued by team answer) go to the lead in ONE message once no new answer came for answer_debounce seconds. This runs here, not in Coordination, so it works with that window closed.
  // T108: an answer to a member's own question goes straight to that member (the lead gets an FYI line folded into its next message); the lead's own questions, and a member that is not running, go to the lead as before. Batched per asker.
  if (!DRY) try {
    const groups = answerGroups(id, t, Math.max(0, Number(healConfig().answer_debounce ?? 30)) * 1000)
    for (const [who, due] of Object.entries(groups)) {
      const m = who === 'lead' ? null : ms.find((x) => x.name === who)
      const ids = due.map((q) => q.id).join(',')
      if (m) {
        if (tell('answers:' + who + ':' + ids, who, m.address, '<team-message from="you">' + answerBatchText(due, true) + '</team-message>', due.length + ' answer' + (due.length === 1 ? '' : 's') + ' from the person delivered to ' + who + ' (' + ids + ')')) {
          for (const q of due) updateQuestion(id, q.id, { delivered: true })
          addFyi(id, { from: 'you', to: 'lead', text: due.map((q) => q.id + ' answered "' + String(q.answer).slice(0, 120) + '", sent to ' + who).join('; ') })
        }
      } else if (lead && tell('answers:' + ids, 'lead', lead.address, '<team-message from="you">' + answerBatchText(due) + '</team-message>', due.length + ' answer' + (due.length === 1 ? '' : 's') + ' from the person delivered in one message (' + ids + ')')) for (const q of due) updateQuestion(id, q.id, { delivered: true })
    }
  } catch (e) { try { appendLog(id, { kind: 'watch', from: 'watchdog', to: 'team', text: 'answer delivery failed: ' + String(e.message).slice(0, 120) }) } catch {} }
  // T126: a task with --not-before whose time has come: its owner is told once to start it (the lead, when it has no owner or the owner is not running), and it is logged. Checked on every pass, so it works with Herdr closed in between.
  if (!DRY) try {
    for (const x of unlockedUntold(id, t)) {
      const owner = x.owner ? ms.find((m) => m.name === x.owner) : null, to = owner || lead
      if (!to) continue
      const text = owner ? x.id + ' ("' + String(x.title).slice(0, 100) + '") is unlocked, start it: team task take ' + x.id + '.' : x.id + ' ("' + String(x.title).slice(0, 100) + '") is unlocked' + (x.owner ? ' but its owner ' + x.owner + ' is not running (team resume ' + x.owner + ')' : ' and has no owner: give it to a member') + '.'
      if (tell('unlock:' + x.id, to === lead ? 'lead' : to.name, to.address, '<team-message from="watchdog">' + text + '</team-message>', x.id + ' unlocked: ' + to.name + ' told')) changeTask(id, x.id, { unlock_told: true }, 'watchdog', 'unlocked: ' + to.name + ' told')
    }
  } catch (e) { try { appendLog(id, { kind: 'watch', from: 'watchdog', to: 'team', text: 'unlock notice failed: ' + String(e.message).slice(0, 120) }) } catch {} }
  const anyBusy = ms.some((m) => m.state === 'working' || m.state === 'blocked')
  if (anyBusy) { S.idleSince = null; S.idleNudged = false }
  else {
    S.idleSince = S.idleSince || t
    // Decided by idleNudgeDue (teamkit.mjs): later nudges back off while the board does not change, and an empty board
    // whose digest is newer than the last nudge is left alone.
    const allTasks = boardOf(id).tasks, locked = allTasks.filter((x) => isLocked(x, t)), tasks = allTasks.filter((x) => !isLocked(x, t)) // T126: a locked task is not open work: it neither counts nor changes the board signature
    const dg = readJson(teamFile(id, 'digest.json'), null)
    const verdict = !S.idleNudged && lead && !limitNear ? idleNudgeDue({ t, idleSince: S.idleSince, idle: T.idle, last: S.idleNudge || null, sig: boardSig(tasks), open: tasks.some((x) => x.status !== 'done'), digestAt: dg && Date.parse(dg.at) || null, changedAt: Math.max(0, ...tasks.map((x) => Date.parse(x.updated) || 0)) }) : { due: false }
    if (verdict.due) {
      const open = tasks.filter((x) => x.status !== 'done')
      const asked = questionsOf(id).filter((q) => q.status === 'open').length
      const held = holdsOf(id).filter((h) => h.status === 'held').length
      let text = null
      // R7: the same message names what else is pending (open requests, undelivered answers), so there is one wake, not two
      const extra = pendingExtras(pendingWork({ tasks, requests: requestsOf(id), answers: pendingAnswers(id) }))
      if (open.length) text = 'Everyone has been idle for ' + Math.round((t - S.idleSince) / MIN) + ' minutes and the board has ' + open.length + ' open task' + (open.length === 1 ? '' : 's') + ': ' + open.slice(0, 5).map((x) => x.id + ' ' + x.title.slice(0, 60) + (x.owner ? ' [' + x.owner + ']' : '') + ' (' + x.status + ')').join('; ') + '. Hand them out, unblock them, or close the ones no longer needed.' + (asked ? ' ' + asked + ' question(s) still wait on the person: work around them where you can.' : '') + (extra ? ' Also pending: ' + extra + '.' : '')
      else if (extra) text = 'Everyone has been idle for ' + Math.round((t - S.idleSince) / MIN) + ' minutes and the board has no open task, but work is pending: ' + extra + '. Hand it out, answer it, or close it.'
      else if (!asked && !held) text = 'Everyone has been idle for ' + Math.round((t - S.idleSince) / MIN) + ' minutes and the board is empty. If the goal is not met yet, put the next tasks on the board and hand them out. If it is met, write the digest (team digest --write "...") and end your turn.'
      // Not --if idle: a lead whose finished turn nobody has looked at shows "done", which --if idle refuses.
      if (!open.length && locked.length) text = null // only locked tasks left: nothing to hand out until they unlock (the unlock notice wakes the owner)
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
  const asking = new Set(requestsOf(id).filter((r) => r.status === 'open' && ms.some((m) => m.name === r.to)).map((r) => r.from)) // nobody waits for an answer from a member that is gone
  for (const m of ms) {
    const p = S.members[m.name]
    if (m.role === 'lead' || !p || !p.restSince || m.state === 'working' || m.state === 'blocked' || S.limitStopped[m.name] || limitNear || touched.has(m.name)) continue
    const mine = board.filter((x) => x.owner === m.name).sort(byRank)
    const doing = mine.find((x) => x.status === 'doing' && (!x.after || doneIds.has(x.after)))
    const x = doing || mine.find((y) => y.status === 'todo' && (!y.after || doneIds.has(y.after)) && !isLocked(y, t))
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
  //     task in Doing, and stops while the member is at rest: one that has done nothing since is not woken for it. At most once per interval; nobody is woken while the 5-hour limit is nearly used up.
  for (const m of ms) {
    const p = S.members[m.name]
    if (m.role === 'lead' || !p || m.state === 'blocked' || S.limitStopped[m.name] || limitNear || pct5 >= 95 || touched.has(m.name) || (m.state !== 'working' && asking.has(m.name))) continue   // at 95% the limit message below has already asked
    const x = board.filter((y) => y.owner === m.name && y.status === 'doing' && (!y.after || doneIds.has(y.after))).sort(byRank)[0]
    if (!x) { p.cp = null; continue }
    const cwd = workFolderOf(id, x), hd = cwd ? spawnSync('git', ['-C', cwd, 'rev-parse', 'HEAD'], { encoding: 'utf8' }) : null, head = hd && hd.status === 0 ? hd.stdout.trim() : null
    if (!p.cp || p.cp.task !== x.id) p.cp = { task: x.id, seenAt: t, seenHead: head, remindedAt: null }
    const last = lastCheckpoint(x), lastAt = last ? Date.parse(last.at) : p.cp.seenAt, lastHead = last ? last.commit || null : p.cp.seenHead
    const until = m.state === 'working' ? t : p.restSince || t // what it worked until
    const why = checkpointDue({ t: until, lastAt, lastHead, head, remindedAt: p.cp.remindedAt })
    if (!why) continue
    if (DRY) { say(m.name, 'would remind it to checkpoint ' + x.id + ' (' + why + ')'); continue }
    const text = x.id + ': ' + (why === 'committed' ? 'you committed since your last checkpoint' : 'you have worked ' + Math.round((until - lastAt) / MIN) + ' minutes since your last checkpoint') + '. Checkpoint now: team task progress ' + x.id + ' "<what is done>" --next "<what comes next>"' + (x.plan && x.plan.length ? ' --step <n>' : '. (No plan yet: team task plan ' + x.id + ' "step 1|step 2|...")') + '. Then carry on.'
    if (tell('cp:' + m.name, m.name, m.address, '<team-message from="watchdog">' + text + '</team-message>', null)) p.cp.remindedAt = t
  }

  // A reload ends the member first: when it does not come back, the lead has to know.
  const reload = (m, args, done) => {
    const key = 'reload:' + m.name; if (resting(key)) return false
    const r = spawnSync('node', [TEAM, 'reload', m.name, ...args, '--team', id], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: '' } }), c = cameBack(r, m.name)
    if (c.back) { delete S.failed[key]; say(m.name, done); return true }
    if (/^(working|waiting on a prompt)/.test(c.why)) return false // it started something meanwhile: at its next rest
    failedAt(key, m.name, 'could not reload it: ' + c.why)
    if (terminalNow(m.address) === null) { owe('gone:' + m.name, 'lead', '<team-message from="watchdog">' + m.name + ' was restarted to take up new settings and did not come back (' + c.why + '). Bring it back: team resume ' + m.name + '</team-message>'); return true }
    return false
  }
  // 3b. Members started before the task-board gate: restart them in their own conversations once idle for a minute.
  for (const m of ms) {
    const p = S.members[m.name]
    if (m.role === 'lead' || m.gated || m.state === 'working' || m.state === 'blocked' || !p.since || t - p.since < MIN) continue
    if (DRY) { say(m.name, 'would reload it to add the task-board gate'); continue }
    reload(m, [], 'reloaded in its own conversation to add the task-board gate')
  }

  // 3c. A kit changed while its member was working (team tools queues it in kit-reload.json): reload it once it is idle
  //     for 10 seconds, so the new kit takes effect.
  {
    const q = readJson(teamFile(id, 'kit-reload.json'), {}), unqueue = (n) => changeTeamFile(id, 'kit-reload.json', {}, (all) => { delete all[n]; return true })
    for (const n of Object.keys(q)) {
      const m = ms.find((x) => x.name === n)
      if (!m) { if (!DRY) unqueue(n); continue }   // not running: it takes the kit when resumed
      const p = S.members[n]
      if (m.state === 'working' || m.state === 'blocked' || !p || !p.since || t - p.since < 10000) continue
      if (DRY) { say(n, 'would reload it to apply its new kit'); continue }
      if (reload(m, ['--reason', 'kit'], 'reloaded in its own conversation to apply its new kit')) unqueue(n) // one that is gone takes the kit when it is resumed
    }
  }

  // 4. Large contexts (rules in compactrules.mjs). A member at rest (Herdr shows "idle", or "done" for a finished turn nobody has looked at yet):
  //    - right after it finishes a task, with nothing in Doing, from CTX.afterTask (100k), so each task starts small; from 40k when its next task is in a different area;
  //    - at once when its last turn passed the budget (below), whatever it holds in Doing: it was asked to checkpoint;
  //    - otherwise after 3 idle minutes from CTX.member / CTX.lead (150k), at most every 30 minutes.
  //    A working member over CTX.budget (120k) is told once per turn, between its tool calls, to checkpoint: its turn is not cut, it is compacted when the turn ends.
  //    A member compacted because of the budget, with a task in Doing, is told to carry on from its checkpoint once the compaction is done (the stall nudge would take 10 minutes); other compactions send nothing.
  //    Each step re-reads the whole context, so a smaller one makes every later step cheaper.
  const tasksNow = boardOf(id).tasks
  for (const m of ms) {
    const p = S.members[m.name]
    if (m.role !== 'lead' && p && m.state === 'working') {
      const tok = contextTokens(m.address)
      const bud = budgetFor(m.model)
      if (tok >= bud && p.budgetTurn !== p.turnStart) {
        const x = tasksNow.filter((y) => y.owner === m.name && y.status === 'doing').sort(byRank)[0]
        if (DRY) say(m.name, 'would tell it to checkpoint: its turn is at ' + Math.round(tok / 1000) + 'k tokens')
        else if (send(['--if', 'working', m.address, fyiBlock([{ from: 'watchdog', text: budgetNote(tok, x, m.model) }])]).code === 0) {
          p.budgetTurn = p.turnStart; p.compactFlag = true
          say(m.name, 'its turn is at ' + Math.round(tok / 1000) + 'k tokens (budget ' + Math.round(bud / 1000) + 'k' + (bud < CTX.budget ? ', just under its model\'s price line' : '') + '): told it to checkpoint; it is compacted when the turn ends')
        }
      }
    }
    if (m.state === 'working' || m.state === 'blocked' || !p.since || limitNear || S.limitStopped[m.name] || resting('compact:' + m.name)) continue // out of usage, it can't compact either
    const tok = contextTokens(m.address)
    const since = p.compactedAt || 0
    const mine = tasksNow.filter((x) => x.owner === m.name)
    const finished = m.role !== 'lead' && t - p.since >= MIN
      && !mine.some((x) => x.status === 'doing')
      && mine.some((x) => x.status === 'done' && Date.parse(x.updated) > since)
    const lastDone = finished ? mine.filter((x) => x.status === 'done').sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated))[0] : null
    const next = finished ? mine.filter((x) => x.status === 'todo' && !isLocked(x, t)).sort(byRank)[0] || null : null
    const why = compactWhy({ role: m.role, tok, finished, lastDone, next, idleMs: t - p.since, recentlyCompacted: Boolean(p.compactedAt && t - p.compactedAt < T.compactEvery), compactIdleMs: T.compactIdle, flagged: Boolean(p.compactFlag) })
    if (!why) { if (p.compactFlag && tok < CTX.areaFloor) p.compactFlag = false; continue }
    const flaggedNow = Boolean(p.compactFlag)
    const r = sendCommand(m.address, '/compact Keep: your role and task, decisions made and why, open items, file paths, who you are waiting on, and what you were about to do next.')
    if (r.code === 0) {
      delete S.failed['compact:' + m.name]; p.compactedAt = t; p.compactFlag = false; wakeNote(m.address, 'compact')
      const x = mine.filter((y) => y.status === 'doing').sort(byRank)[0]
      if (x && m.role !== 'lead' && !DRY && flaggedNow && !asking.has(m.name)) p.postCompact = { at: t, task: x.id }   // only after a budget compaction, which cut a turn short; not for a member waiting on an answer
      say(m.name, 'compacted ' + why + ' (' + Math.round(tok / 1000) + 'k tokens of context)')
    }
    else failedAt('compact:' + m.name, m.name, 'could not compact it: ' + (r.stderr || r.stdout).trim().split('\n')[0].slice(0, 160))
  }
  // After a compaction with a task in Doing: once it is done (the member worked on it and is at rest again, or 2 minutes passed), say so and point at the checkpoint.
  for (const m of ms) {
    const p = S.members[m.name], pc = p && p.postCompact
    if (!pc || DRY) continue
    const x = tasksNow.find((y) => y.id === pc.task && y.owner === m.name && y.status === 'doing')
    if (!x || limitNear || S.limitStopped[m.name] || asking.has(m.name)) { delete p.postCompact; continue }
    if (m.state === 'working' || m.state === 'blocked' || t - pc.at < 30000 || !(p.turnStart > pc.at || t - pc.at >= 2 * MIN)) continue
    if (tell('postcompact:' + m.name, m.name, m.address, '<team-message from="watchdog">' + carryOnText('Your conversation was compacted.', x) + '</team-message>', null)) delete p.postCompact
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
        const owedC = S.closing && S.closing.closedNote && S.closing.closedNote.length ? S.closing.closedNote.slice() : [], cl = closedLine(owedC)
        const r = send([lead.address, (fy.length ? fyiBlock(fy) + '\n\n' : '') + list.map((h) => h.envelope).join('\n\n') + (cl ? '\n\n' + cl : '')])
        if (r.code === 0 && owedC.length) { S.closing.closedNote = S.closing.closedNote.slice(owedC.length); say('lead', 'closes folded into the held reports: ' + owedC.map((c) => c.name).join(', ')) }
        if (r.code === 0) wakeNote(lead.address, 'report', list.map((h) => h.from).join(','))
        if (r.code === 0) say('lead', 'delivered ' + list.length + ' held report' + (list.length === 1 ? '' : 's') + ' (' + list.map((h) => h.from).join(', ') + '): ' + why)
        else { for (const h of list) addHeldReport(id, h); for (const f of fy) addFyi(id, f) }
      }
    }
  }
  // 6b. T205 (A41): a message Jev sent through the lead that the lead has not forwarded in RELAY_MS goes to its recipient,
  //     direct, with no copy or wake for the lead. Each relay is settled once in the log: unchanged | changed | timed out.
  try {
    const tryFyi = (...a) => { try { addFyi(...a) } catch (e) { say('team', 'a relay ran out and its sender could not be told: ' + String(e.message).slice(0, 120)) } } // the relay is still settled
    for (const r of relayOutcomes(readLog(id), t)) {
      const e = r.entry, to = ms.find((m) => m.name === e.to)
      if (r.outcome === 'timed out') {
        if (!to || to.state === 'blocked') continue   // not running (or waiting on a prompt): tried again next tick
        if (DRY) { say(e.to, 'would deliver the relay from ' + e.from + ' (lead did not forward it)'); continue }
        if (send([to.address, relayEnvelope(e)]).code !== 0) continue
        wakeNote(to.address, 'message', e.from)
      } else if (DRY) continue
      else if (r.outcome === 'answered') {
        const q = e.request && requestsOf(id).find((x) => x.id === e.request && x.status === 'open'); if (q) closeRequest(id, q.id, { status: 'closed', by: 'lead', why: 'the lead answered it' })
        tryFyi(id, { to: e.from, from: 'watchdog', text: 'Your message to ' + e.to + ' was not passed on, since the lead answered it (' + e.request + '). If ' + e.to + ' still needs it, send it again with --direct: "' + String(e.text || '').slice(0, 300) + '"' })
      } else if (r.outcome === 'expired') tryFyi(id, { to: e.from, from: 'watchdog', text: 'Your message to ' + e.to + ' was NOT delivered: the lead did not pass it on and ' + e.to + ' could not be reached for ' + Math.round(RELAY_LOOKBACK_MS / 3600000) + ' hours. Send it again if it still holds: "' + String(e.text || '').slice(0, 300) + '"' })
      appendLog(id, { kind: 'relay', from: e.from, to: e.to, of: e.t, relay: r.outcome, text: String(e.text || '').slice(0, 200), ...(e.request ? { request: e.request } : {}) })
      if (r.outcome === 'timed out') say(e.to, 'relay from ' + e.from + ' not forwarded in ' + Math.round(RELAY_MS / MIN) + ' min: delivered it direct, no copy to the lead')
    }
  } catch (e) { try { appendLog(id, { kind: 'watch', from: 'watchdog', to: 'team', text: 'relay check failed: ' + String(e.message).slice(0, 120) }) } catch {} }
  // 7. A short helper's result in Review waits for the lead: team accept (ends the helper) or team reject. A lead at
  //    rest that hasn't decided T.review after the result reached it is reminded once; T.autoAccept after that, the
  //    watchdog accepts it, so a helper never lingers because the lead forgot. An idle helper costs no tokens, so
  //    this can be patient.
  S.reviews = S.reviews || {}
  const inReview = boardOf(id).tasks.filter((x) => x.status === 'review')
  for (const k of Object.keys(S.reviews)) if (!inReview.some((x) => x.id === k)) delete S.reviews[k]
  const allTasks = boardOf(id).tasks
  for (const x of inReview) {
    const h = ms.find((m) => m.name === x.owner)
    // T220: a subtask's result is reviewed by its parent's owner (helper or member child); T136: else a helper a member started by that member; the lead when either is gone.
    const pOwner = (() => { const p = parentOf(x) && allTasks.find((y) => y.id === parentOf(x)); return p && p.owner && p.owner !== x.owner ? p.owner : null })()
    const boss = (pOwner && ms.find((m) => m.name === pOwner)) || (h && h.starter ? ms.find((m) => m.name === h.starter) || lead : lead)
    const short = !!h && h.life === 'short'
    if (!h || (!short && !pOwner) || !boss || boss.state === 'working' || boss.state === 'blocked') continue
    if (limitNear || S.limitStopped[boss.name]) { delete S.reviews[x.id]; continue } // it can't answer now: the time to answer begins again when it can
    const r = S.reviews[x.id] || (S.reviews[x.id] = {})
    const since = Date.parse(x.reviewAt || x.updated)
    if (!r.nudgedAt && t - since >= T.review) {
      if (tell('review:' + x.id, boss.name, boss.address, '<team-message from="watchdog">' + x.owner + '\'s result for ' + x.id + ' ("' + String(x.title).slice(0, 80) + '") is waiting in Review: team accept ' + x.id + ' takes it' + (short ? ' and ends ' + x.owner : '') + '; team reject ' + x.id + ' "<what to fix>" sends it back. With no answer in ' + Math.round(T.autoAccept / MIN) + ' minutes it is accepted.</team-message>', x.id + ' from ' + x.owner + ' waits in Review: reminded ' + (boss === lead ? 'the lead' : boss.name))) r.nudgedAt = t
    } else if (r.nudgedAt && t - r.nudgedAt >= T.autoAccept) {
      if (DRY) { say(x.owner, 'would accept ' + x.id + ' (no answer from the lead)'); continue }
      const a = spawnSync('node', [TEAM, 'accept', x.id, '--auto', '--team', id], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: '' } })
      const by = answerOf(a), runs = short && by.notStopped // accepted, but the helper could not be ended
      say(x.owner, a.status === 0 || by.accepted ? x.id + ': no answer from ' + (boss === lead ? 'the lead' : boss.name) + ', accepted it' + (runs ? ', but ' + x.owner + ' could not be ended (' + (by.why || 'no reason given') + ')' : short ? ' and ended ' + x.owner : '') : 'could not accept ' + x.id + ': ' + firstLine(a))
      if (runs) owe('notstopped:' + x.owner, boss === lead ? 'lead' : boss.name, '<team-message from="watchdog">' + x.id + ' was accepted (no answer in time), but ' + x.owner + ' still runs: ' + (by.why || 'it could not be ended') + '. End it: team stop ' + x.owner + '</team-message>')
      delete S.reviews[x.id]
    }
  }
  // 8. Closing idle members by judgement (B10), not by a timer. A member with a reason to stay (a task, uncommitted work, commits in no install or merge,
  //    a request it owes, a question to the person, a lead keep) is never a candidate. Of the rest, a clear close (idle 6 h, nothing pending touches its
  //    work) is settled here; an unclear one goes to the lead in ONE batched line and closes after the countdown unless kept. Closing is team stop
  //    (snapshot + ended record), so team resume brings the member back.
  S.closing = S.closing || { pending: {} }
  // Judged by what these files say: one that can't be read looks like a member without a task or a keep.
  let readable = true
  if (!DRY) try { boardToChange(id); for (const f of ['requests.json', 'questions.json']) changeTeamFile(id, f, [], () => null); changeTeamFile(id, 'keeps.json', {}, () => null); sweepKeeps(id); delete S.failed.closing } catch (e) { readable = false; failedAt('closing', 'team', 'idle members are not judged: ' + String(e.message).slice(0, 200)) }
  if (!process.env.CHATDECK_NO_IDLE_CLOSE && readable) {
    const pend = S.closing.pending, bd = boardOf(id).tasks.filter((x) => !isLocked(x, t)), reqs = requestsOf(id).filter((x) => x.status === 'open'), qs = questionsOf(id).filter((q) => q.status === 'open' || (q.status === 'answered' && q.delivered === false) || (q.status === 'defaulted' && q.told === false)) // also one whose answer is on its way
    const keeps = keepsOf(id), inst = readInstalled(), refs = [inst && inst.commit, 'origin/main', 'main', 'master'].filter(Boolean)
    const cands = []
    for (const m of ms) {
      const p = S.members[m.name]
      if (m.role === 'lead' || m.life === 'short' || m.state === 'working' || m.state === 'blocked' || !p || !p.since || touched.has(m.name) || S.limitStopped[m.name]) { delete pend[m.name]; continue }
      if (ms.some((h) => h.life === 'short' && h.starter === m.name)) { delete pend[m.name]; continue } // T142: a member with a live helper it started is waiting on it, not idle
      const mine = bd.find((x) => x.owner === m.name && x.status !== 'done' && x.work_in && x.work_in.owner === m.name) // handed over: its work is in the folder it came with
      const res = judge({ name: m.name, tasks: bd, reqs, questions: qs, keeps, cwd: mine ? workFolderOf(id, mine) : workdirOf(id, m.name), refs, t }, t - Math.max(p.since, p.toldAt || 0))
      if (res.verdict === 'keep' || res.verdict === 'wait') { delete pend[m.name]; continue }
      // The first pass after a start (or install) sends even a clear close through the batched line and the countdown, so the person can still keep it;
      // once the lead has been told (or there was nothing to tell), a later clear close is settled here at once.
      if (res.verdict === 'close' && S.closing.announced) cands.push({ name: m.name, ...res, now: true })
      else cands.push({ name: m.name, ...res })
    }
    for (const k of Object.keys(pend)) if (!cands.some((c) => c.name === k)) delete pend[k]
    let closeOn = false; try { closeOn = idleCloseOf(teamInfo(id), healConfig().idle_close).on } catch {}
    const closeIt = (c) => {
      if (DRY) { say(c.name, 'would close (' + c.why + ')'); return }
      if (resting('close:' + c.name)) return
      const r = spawnSync('node', [TEAM, 'stop', c.name, '--reason', 'idle close', '--team', id], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: '' } })
      if (r.status === 0) {
        say(c.name, 'closed: idle ' + c.idleMin + ' min, ' + c.why + ' (resume: team resume ' + c.name + ')'); delete pend[c.name]; delete S.failed['close:' + c.name]
        ;(S.closing.closedNote = S.closing.closedNote || []).push({ name: c.name, idleMin: c.idleMin, at: t }) // goes with the lead's next message
      } else failedAt('close:' + c.name, c.name, 'could not close: ' + firstLine(r))
    }
    // Idle closing is opt-in (team heal set idle_close=on) (the Coordination countdown and Keep button exist; the default stays off until the lead turns it on): off, the lead only hears who the
    // candidates are, once each, and the watchdog stops nobody.
    if (!closeOn) {
      const listed = S.closing.listed = S.closing.listed || {}
      for (const k of Object.keys(listed)) if (!cands.some((c) => c.name === k)) delete listed[k]
      const fresh = cands.filter((c) => !listed[c.name])
      if (DRY) for (const c of cands) say(c.name, 'close candidate (' + c.why + '): idle_close is off, only listed to the lead')
      else if (fresh.length && lead && lead.state !== 'working' && lead.state !== 'blocked' && tell('closing', 'lead', lead.address, '<team-message from="watchdog">' + candidateLine(cands, null) + '</team-message>', 'close candidates: ' + cands.map((c) => c.name).join(', ') + ' (told the lead; idle_close is off, nothing closes by itself)')) for (const c of cands) listed[c.name] = t
      if (!DRY) S.closing.pending = {}
      if (!DRY && S.owed) payOwed()
      save(S)
      return true
    }
    for (const c of cands.filter((x) => x.now)) closeIt(c)
    const ask = cands.filter((x) => !x.now)
    if (!DRY && !S.closing.announced && !ask.length) S.closing.announced = true
    if (ask.length && !DRY) {
      // T132: idle_close on: nobody is told. The countdown starts when the candidate is first seen (Coordination shows it, Keep / team keep stop it), one log line each; the close is folded into a later lead message.
      for (const c of ask) if (!pend[c.name]) { pend[c.name] = t; say(c.name, 'close candidate (' + c.why + '): closes in ' + Math.round(CLOSE.grace / MIN) + ' min unless kept (the lead is not told)') }
      S.closing.announced = true
      for (const c of ask) if (pend[c.name] && t - pend[c.name] >= CLOSE.grace) closeIt(c)
    } else if (ask.length && DRY) for (const c of ask) say(c.name, 'close candidate (' + c.why + '): closes after ' + Math.round(CLOSE.grace / MIN) + ' min')
  }
  if (!DRY && S.owed) payOwed()
  save(S)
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
  let child = null, startedAt = 0, fails = 0, stopping = false
  const run = () => {
    startedAt = Date.now()
    child = spawn(process.execPath, [process.env.CHATDECK_WATCHDOG_CHILD || fileURLToPath(import.meta.url), ...argv, '--child'], { stdio: 'inherit' })
    child.on('error', (e) => crash('could not start the watchdog child', e))
    child.on('exit', (code, signal) => {
      if (stopping) return
      if (code === RESTART) { fails = 0; process.stdout.write(new Date().toLocaleTimeString() + '  Chatdeck changed: started again on the new code\n'); return run() }
      // Exit 0 is the watchdog's own decision to end (no team has a live member, or another one already runs).
      if (code === 0) process.exit(0)
      // Anything else (a crash, a kill, a hang cut off below) is not the end of the watchdog: started again with a growing
      // wait, never given up. It used to exit after a crash that came 30 s or more into a run, taking the whole terminal
      // with it, and nothing started it again (T148).
      const ran = Date.now() - startedAt
      fails = ran > 60000 ? 1 : fails + 1
      const base = Number(process.env.CHATDECK_WATCHDOG_BACKOFF_MS) || 5000, wait = Math.min(12 * base, base * 2 ** Math.min(fails - 1, 4))
      crash('watchdog child ended (code ' + code + ', signal ' + signal + ') after ' + Math.round(ran / 1000) + ' s: starting again in ' + Math.round(wait / 1000) + ' s', null, { code, signal, ranMs: ran })
      setTimeout(run, wait)
    })
  }
  for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(sig, () => { stopping = true; if (child) child.kill('SIGTERM'); process.exit(0) })
  // A child that is alive but does not beat (blocked in a call that never returns) is cut off and started again. Only the
  // shared watchdog beats into watch.json; a child younger than the limit has not had time to write its first beat.
  if (ALL) setInterval(() => {
    if (!child || child.exitCode !== null || child.signalCode !== null || Date.now() - startedAt < BEAT_STALE_MS) return
    const g = readJson(GLOBAL, {})
    if (g.pid === child.pid && beatAge(g) <= BEAT_STALE_MS) return
    crash('watchdog child stopped beating (last beat ' + (g.beat || 'never') + '): cut off', null, { pid: child.pid })
    try { child.kill('SIGKILL') } catch {}
  }, Number(process.env.CHATDECK_WATCHDOG_CHECK_MS) || 30000)
  run()
} else {
  // A throw nobody caught ends the child; it is written down first and the supervisor starts it again.
  process.on('uncaughtException', (e) => { crash('uncaught exception', e); process.exit(1) })
  process.on('unhandledRejection', (e) => { crash('unhandled rejection', e); process.exit(1) })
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
  let lastSelftestSweep = 0, lastTrim = 0
  // Herdr has not answered for a long time: it is gone, and so is what there was to watch. The next team command starts a watchdog again.
  const gaveUp = () => { if (silentSince && Date.now() - silentSince >= T.silent) { process.stdout.write('Herdr has not answered for an hour: watchdog stopped.\n'); process.exit(0) } }
  const round = () => {
    // The supervisor is gone (its terminal was closed or killed): so is this.
    if (process.ppid !== PARENT) process.exit(0)
    const teams = ALL ? teamsToWatch() : [id]
    // A self-test that died before its cleanup left its team, terminals and temp folder behind: swept every 10 minutes.
    if (ALL && Date.now() - lastSelftestSweep >= 10 * MIN) {
      lastSelftestSweep = Date.now()
      try { for (const s of sweepSelftestLeaks()) process.stdout.write(new Date().toLocaleTimeString() + '  removed the leftover self-test team ' + s.team + ' (' + s.ageMin + ' min old, ' + s.terminals.length + ' terminal(s) closed' + (s.temp ? ', temp folder removed' : '') + ')\n') } catch (e) { crash('self-test sweep failed', e) }
    }
    // Files that only grow, looked at once a day.
    if (Date.now() - lastTrim >= 24 * 60 * MIN) {
      lastTrim = Date.now()
      try { for (const f of [join(HOME, 'chatdeck-data', 'approvals.jsonl'), CRASHES]) trimOld(f, { days: 180 }) } catch (e) { crash('could not trim a log', e) }
      for (const t of teams) trimWakes(t)
    }
    // Chatdeck was updated: exit, and the supervisor starts this again on the new code.
    if (watchdogCode().stamp !== CODE) {
      for (const t of teams) if (!paused.has(t) && existsSync(teamFile(t, ''))) { setTeam(t); say('team', 'Chatdeck changed on disk: watchdog restarted on the new code') }
      process.exit(RESTART)
    }
    // A single team's folder was removed (the team deleted, or a self-test cleaning up after itself): stop, and write
    // nothing, since writing its state would bring the folder back as an empty team.
    if (!ALL && !existsSync(teamFile(id, ''))) process.exit(0)
    lsCache = ALL ? hcJson(['ls']) : null
    if (ALL && (!lsCache || !Array.isArray(lsCache.terminals))) { // no answer is not "no terminals": nothing is decided on it, and nobody waits for more calls
      lsCache = null; silentSince ||= Date.now(); gaveUp()
      writeJson(GLOBAL, { ...readJson(GLOBAL, {}), code: CODE, beat: now(), pid: process.pid }); return
    }
    if (ALL) silentSince = null // it answers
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
      gaveUp()
      if (go === false) {
        // Once: a live team whose name begins the same way makes this one be looked at again each round.
        if (!goneSaid.has(t)) appendLog(t, { kind: 'watch', from: 'watchdog', to: 'team', text: 'no live members for 10 minutes: watchdog stopped' })
        goneSaid.add(t)
        if (!ALL) process.exit(0)
        paused.add(t)
      } else { active++; goneSaid.delete(t) }
      // A beat after each team, not only at the end of the round: several slow teams must not look like a stuck watchdog.
      if (ALL) writeJson(GLOBAL, { code: CODE, beat: now(), pid: process.pid, teams: teams.filter((x) => !paused.has(x)) })
    }
    lsCache = null
    if (ALL) {
      writeJson(GLOBAL, { code: CODE, beat: now(), pid: process.pid, teams: teams.filter((t) => !paused.has(t)) })
      if (!active) { process.stdout.write('No team has live members: watchdog stopped.\n'); process.exit(0) }
    }
  }
  // A round that throws (a full disk, a file written by another process at the wrong moment) is written down and the next
  // round still runs: one bad round used to end the process, and with it the supervisor (T148).
  const loop = () => {
    try { round() } catch (e) { crash('round failed', e) }
    setTimeout(loop, Number(process.env.CHATDECK_WATCH_EVERY_MS) || 20000) // the variable is for tests
  }
  loop()
}