// Shared by team.mjs and watchdog.mjs: a team's files (task board, questions for the person, held
// commands, FYIs), the usage limits, and the permission rules proposed from what members ran.
import { hcSpawn } from './hcguard.mjs'
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, renameSync, existsSync, realpathSync, rmSync, chmodSync } from 'node:fs'
import { join, dirname, resolve, sep } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { appendLogLine, archiveLog as archiveLogIn, readLogSince } from './logarchive.mjs'
import { asShaped } from './qshape.mjs'
import { writeWhole, withLock } from './safefile.mjs'
import { terminalNow } from './hcguard.mjs'
export { writeWhole, terminalNow }

export const HOME = process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
export const ROOT = join(HOME, 'chatdeck-data', 'teams')
export const SESSIONS = join(HOME, 'chatdeck-data', 'sessions')
export const dirOf = (id) => join(ROOT, id)
export const now = () => new Date().toISOString()
// The watchdog's code as it is on disk (its own file and this one, which it imports). A running watchdog that sees
// it change restarts on the new code; a team command that finds one still on old code restarts it. stamp: what is
// compared; at: when the newest of the files changed.
export function codeStamp(files) {
  let at = 0
  const stamp = files.map((f) => { try { const s = statSync(new URL(f, import.meta.url)); at = Math.max(at, s.mtimeMs); return s.size + '@' + Math.round(s.mtimeMs) } catch { return '-' } }).join(' ')
  return { stamp, at }
}
// Everything the watchdog and the helper load, also by way of another file: one left out of the list changes without them starting again.
const WATCH_ALSO = ['autoresume.mjs', 'handoff.mjs', 'known.mjs', 'jev.mjs', 'policy.mjs', 'approvals.mjs', 'stages.mjs', 'subtasks.mjs', 'devmode.mjs', 'heal.mjs', 'healtier.mjs', 'qshape.mjs', 'tokens.mjs', 'unhandled.mjs', 'release.mjs', 'usagelimit.mjs', '../lib/resumable.js']
export const watchdogCode = () => codeStamp(['watchdog.mjs', 'teamkit.mjs', 'logarchive.mjs', 'wakes.mjs', 'compactrules.mjs', 'prices.mjs', 'relay.mjs', 'safefile.mjs', 'hcguard.mjs', 'closing.mjs', 'wip.mjs', ...WATCH_ALSO])
// Everything the helper (helper.mjs) loads: when any of it changes, the helper starts again on the new code.
export const HELPER_FILES = ['helper.mjs', 'helperjobs.mjs', 'helperworker.mjs', 'helperhooks.mjs', 'tokens.mjs', 'prices.mjs', 'teamkit.mjs', 'safefile.mjs', 'hcguard.mjs', 'logarchive.mjs', 'transcript.mjs', 'unhandled.mjs', 'history.mjs', 'running.mjs', 'taskgate.mjs', 'gaterules.mjs', 'decisions.mjs', 'artifactcheck.mjs', 'statusline.mjs', 'provdb.mjs', 'provcapture.mjs', 'provsym.mjs', 'provworker.mjs', 'provwhy.mjs', 'provlink.mjs', 'approvals.mjs', 'autoapprove.mjs', 'autoapproveio.mjs', 'policy.mjs', 'qshape.mjs', 'questions.mjs', 'release.mjs', 'rules.mjs', 'links.mjs', 'wip.mjs', 'artifacts.mjs', 'known.mjs']
export const helperCode = () => codeStamp(HELPER_FILES)

// A call that does not answer in HC_TIMEOUT_MS is killed and counts as failed: a stuck hc must not freeze the watchdog
// (T148: a watchdog blocked in one hc call stops beating, and nothing replaces a live terminal that only looks idle).
export const HC_TIMEOUT_MS = 30000
export function hc(args) {
  const r = hcSpawn(args, { timeout: HC_TIMEOUT_MS, killSignal: 'SIGKILL' })
  return { code: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' }
}
// Is this terminal (a row of hc ls) one of this Herdr home's own? Chatdeck starts its watchdog, helper and tools with
// --cwd <home>, and hc ls is shared by every home: a self-test or another install with a different HERDR_APP_HOME must
// never find, kill or replace this home's terminal just because the name is the same (T148: that is how a test run killed
// the real watchdog). No cwd in the row: older Herdr, taken as ours.
const realOf = (p) => { try { return realpathSync(p) } catch { return resolve(String(p)) } }
export const ownedHere = (t, home = HOME) => !t || !t.cwd || realOf(t.cwd) === realOf(home)
// The shared watchdog beats every 20 s into watch.json. Older than this, with a live terminal, it is stuck or gone.
export const BEAT_STALE_MS = Number(process.env.CHATDECK_BEAT_STALE_MS) || 120000
export const beatAge = (S, at = Date.now()) => { const b = S && S.beat ? Date.parse(S.beat) : NaN; return Number.isFinite(b) ? at - b : Infinity }
export const hcJson = (args) => { const r = hc([...args, '--json']); try { return JSON.parse(r.stdout) } catch { return null } }
export const labelsOf = (t) => (t && (t.labels || (t.terminal && t.terminal.labels))) || {}

export function readJson(path, fallback) { try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return fallback } }
// Written whole to a side file first, so a reader never sees half a file. Only team new makes a team's folder: a late write (the watchdog in the middle of a
// look, a member that still runs) must not bring a deleted team back as an empty one.
export function writeJson(path, v) {
  const team = path.startsWith(ROOT + sep) ? path.slice(ROOT.length + 1).split(sep)[0] : null
  if (team && !existsSync(dirOf(team))) throw boardError('There is no team ' + team + ' any more, so nothing was saved')
  mkdirSync(dirname(path), { recursive: true }); writeWhole(path, JSON.stringify(v, null, 2))
}
/** What the status line saved about the conversation in a terminal, or null. Terminal addresses are given out again: with a session id, a file that is about another conversation is not taken. */
export function sessionFileOf(address, sessionId = null) {
  const j = address ? readJson(join(SESSIONS, address + '.json'), null) : null
  return !j || typeof j !== 'object' || (sessionId && j.session_id !== sessionId) ? null : j
}
/** A time as the person's clock shows it: "YYYY-MM-DD HH:MM" ('' when there is none). */
export const localStamp = (at) => { const d = new Date(at), p = (n) => String(n).padStart(2, '0'); return at == null || Number.isNaN(d.getTime()) ? '' : d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) }
export const teamFile = (id, name) => join(dirOf(id), name)
export function appendLog(id, entry) { appendLogLine(dirOf(id), { t: now(), ...entry }) }
export const readLog = (id) => readLogSince(dirOf(id)) // a damaged line is skipped, the rest is read
export const teamInfo = (id) => readJson(join(dirOf(id), 'team.json'), null)

// Log archiving lives in logarchive.mjs; these take the team id.
export const archiveLog = (id, opts) => archiveLogIn(dirOf(id), opts)
export const readLogSinceOf = (id, since) => readLogSince(dirOf(id), since)

// ---- Usage limits ----------------------------------------------------------------------------
// Claude Code reports them in the status-line JSON, which Chatdeck's bridge saves per terminal.
const span = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 1440 ? Math.floor(m / 1440) + 'd ' + Math.floor((m % 1440) / 60) + 'h' : m >= 60 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : m + 'm' }
// Each window (5-hour, weekly) is taken from the newest session that reported it: the newest session of all may not have both.
export function latestLimits() {
  const best = {}, seen = {}; let bestAt = 0
  let files = []; try { files = readdirSync(SESSIONS).filter((f) => f.endsWith('.json')) } catch {}
  for (const f of files) {
    const p = join(SESSIONS, f)
    let mt = 0; try { mt = statSync(p).mtimeMs } catch { continue }
    if (mt <= bestAt && mt <= Math.min(seen.five_hour || 0, seen.seven_day || 0)) continue
    const j = readJson(p, null); if (!j || !j.rate_limits) continue
    for (const [k, v] of Object.entries(j.rate_limits)) if (v && !(mt <= seen[k])) { best[k] = v; seen[k] = mt }
    bestAt = Math.max(bestAt, mt)
  }
  return bestAt ? { limits: best, seenAt: new Date(bestAt).toISOString() } : null
}
export function usage() {
  const l = latestLimits()
  if (!l) return { known: false, advice: 'unknown', why: 'No usage figures yet: they appear after a reply in any Claude Code session.' }
  const win = (w) => {
    if (!w) return null
    const resets = w.resets_at ? w.resets_at * 1000 : null
    if (resets && resets <= Date.now()) return { pct: 0, resetsAt: null, resetsIn: null, note: 'reset since last seen' }
    return { pct: Math.round(w.used_percentage ?? 0), resetsAt: resets ? new Date(resets).toISOString() : null, resetsIn: resets ? span(resets - Date.now()) : null }
  }
  const five = win(l.limits.five_hour), week = win(l.limits.seven_day)
  const p5 = five ? five.pct : 0, pw = week ? week.pct : 0
  const advice = p5 >= 90 || pw >= 95 ? 'hold' : p5 >= 75 || pw >= 85 ? 'careful' : 'ok'
  const why = advice === 'hold' ? 'Near the limit: start no new tasks; hold them with --after-reset so they go out when the limit resets' + (five && five.resetsIn ? ' (in ' + five.resetsIn + ')' : '') + '. Let running work finish.'
    : advice === 'careful' ? 'Getting close: start only small or urgent tasks now; hold big ones (--after-reset).'
    : 'Plenty left: carry on.'
  return { known: true, fiveHour: five, week, advice, why, seenAt: l.seenAt }
}

// ---- Held commands: sent once the 5-hour limit resets ---------------------------------------
export const holdsOf = (id) => readJson(teamFile(id, 'holds.json'), [])
export const addHold = (id, h) => addTo(id, 'holds.json', (all) => ({ id: 'H' + nextNo(all), status: 'held', at: now(), ...h }))
export const updateHold = (id, hid, patch) => changeTeamFile(id, 'holds.json', [], (all) => { const x = all.find((h) => h.id === hid); return x ? Object.assign(x, patch) : null })

// ---- FYIs: no reply needed, so they ride along with the recipient's next real message ---------
export const fyisOf = (id) => readJson(teamFile(id, 'fyi.json'), [])
export function addFyi(id, f) { addTo(id, 'fyi.json', () => ({ at: now(), ...f })) }
export const takeFyis = (id, to) => withBoardLock(id, () => { const all = fyisOf(id); const mine = all.filter((f) => f.to === to); if (mine.length) writeJson(teamFile(id, 'fyi.json'), all.filter((f) => f.to !== to)); return mine })
export const fyiBlock = (list) => list.length ? '<team-fyi>For your information, no reply needed:\n' + list.map((f) => '- from ' + f.from + ': ' + f.text).join('\n') + '</team-fyi>' : ''

// ---- Routine reports held for an idle lead -----------------------------------------------------
// A result or "task done" that asks nothing of the lead waits a few minutes and goes out with the next ones: each
// wake of the lead re-reads its whole conversation, so several reports in one turn cost one read instead of several.
export const heldReportsOf = (id) => readJson(teamFile(id, 'held-reports.json'), [])
export function addHeldReport(id, r) { addTo(id, 'held-reports.json', () => ({ at: now(), ...r })) }
export const takeHeldReports = (id) => withBoardLock(id, () => { const all = heldReportsOf(id); if (all.length) writeJson(teamFile(id, 'held-reports.json'), []); return all })
// What makes a report urgent: a question, a blocker, an error, or something the lead must decide or hand out.
export const URGENT_REPORT = /\?|\b(blocked|stuck|can'?t|cannot|unable|needs? (a |an |your |the )?(task|decision|answer|input|help|review|you)|decide|urgent|error|fail(ed|ing|s)?|broken|conflict|wrong)\b/i
export const isRoutineReport = (text) => !URGENT_REPORT.test(String(text || ''))
// A routine report waits this long while other members are still working; blocked, failed, question and person-relayed ones never wait. (T179 kept 5 minutes: item 2 batches more, it must not hold less.)
export const REPORT_HOLD_MS = (Number(process.env.CHATDECK_REPORT_HOLD_MIN) || 5) * 60000

// ---- Questions only the person can answer, collected by the lead ------------------------------
export const questionsOf = (id) => readJson(teamFile(id, 'questions.json'), [])
// T226: every question is stored as a card or checklist; a writer that gives no style gets one here (first sentence = headline, rest under details).
export function addQuestion(id, q) { const { converted, ...shaped } = asShaped(q); return addTo(id, 'questions.json', (all) => ({ id: 'Q' + nextNo(all), status: 'open', at: now(), ...shaped })) }
export const updateQuestion = (id, qid, patch) => changeTeamFile(id, 'questions.json', [], (all) => { const x = all.find((q) => q.id.toLowerCase() === String(qid).toLowerCase()); return x ? Object.assign(x, patch) : null })
/** Reversible questions whose deadline passed unanswered take their default: marked 'defaulted' with the default as the answer. Returns them. Irreversible ones stay open (see overdueQuestions). */
export const sweepQuestions = (id, t = Date.now()) => withBoardLock(id, () => { // under the lock: an answer given at this moment is not replaced by the default
  const done = []
  for (const q of questionsOf(id)) if (q.status === 'open' && q.reversible === true && q.deadline && Date.parse(q.deadline) <= t && q.default) {
    done.push(updateQuestion(id, q.id, { status: 'defaulted', answer: q.default, answeredAt: now(), defaulted: true, told: false }))
    appendLog(id, { kind: 'answer', from: 'default', to: 'lead', text: q.id + ': no answer by the deadline, default "' + q.default + '" (reversible)', question: q.id, defaulted: true })
  }
  return done
})
/** T105: the person's answers are recorded at once but reach the lead in ONE message, after no new answer came for the debounce (heal setting answer_debounce, seconds). A queued answer is 'answered' (not open), so the deadline default never fires for it. */
export const ANSWER_DEBOUNCE_S = 30
export const pendingAnswers = (id) => questionsOf(id).filter((q) => q.status === 'answered' && q.delivered === false)
/** T190: the askers (askerOf names) that still have a question open. Their next answer may follow, so their queued ones keep the debounce; an asker not in this set has nothing left to wait for. */
export const askersWithOpen = (id) => new Set(questionsOf(id).filter((q) => q.status === 'open').map(askerOf))
/** Who a question's answer goes to (T108): the member that asked it, else the lead. */
export const askerOf = (q) => (q.from && q.from !== 'lead' && q.from !== 'you' ? String(q.from) : 'lead')
/** Queued answers that are due, per asker: { asker: [q...] }. Each asker's debounce runs on its own newest answer, so one member's answers do not wait for another's. */
export function answerGroups(id, t = Date.now(), debounceMs = ANSWER_DEBOUNCE_S * 1000) {
  const by = {}
  for (const q of pendingAnswers(id)) (by[askerOf(q)] ||= []).push(q)
  const due = {}, open = askersWithOpen(id)
  for (const [who, list] of Object.entries(by)) if (!open.has(who) || t - Math.max(...list.map((q) => Date.parse(q.answeredAt) || 0)) >= debounceMs) due[who] = list
  return due
}
/** All queued answers that are due (the groups of answerGroups, flattened). */
export const answersDue = (id, t = Date.now(), debounceMs = ANSWER_DEBOUNCE_S * 1000) => Object.values(answerGroups(id, t, debounceMs)).flat()
export const answerBatchText = (list, toAsker = false) => list.length === 1 ? 'Answer to ' + answerLine(list[0], toAsker) : list.length + ' answers from the person:\n' + list.map((q) => '- ' + answerLine(q, toAsker)).join('\n')
const answerLine = (q, toAsker = false) => q.id + ' ("' + String(q.q).slice(0, 160) + '")' + (!toAsker && q.from && q.from !== 'lead' ? ', asked by ' + q.from : '') + ': ' + q.answer
/** Defaulted questions the lead has not been told about yet (told is set once the message went out), so a failed send is tried again. */
export const untoldDefaults = (id) => questionsOf(id).filter((q) => q.status === 'defaulted' && q.told === false)
export const overdueQuestions = (id, t = Date.now()) => questionsOf(id).filter((q) => q.status === 'open' && q.deadline && Date.parse(q.deadline) <= t && q.reversible !== true)

// ---- Requests: a message that expects an answer back, numbered R1, R2... -------------------------
// The sender adds --expect; the answer comes with --re <id> (or is matched when it is the only open one).
export const requestsOf = (id) => readJson(teamFile(id, 'requests.json'), [])
export const addRequest = (id, r) => addTo(id, 'requests.json', (all) => ({ id: 'R' + nextNo(all), status: 'open', at: now(), ...r }))
export const closeRequest = (id, rid, patch) => changeTeamFile(id, 'requests.json', [], (all) => { const r = all.find((x) => x.id.toLowerCase() === String(rid).toLowerCase()); return r ? Object.assign(r, { status: 'answered', answeredAt: now() }, patch) : null })

// ---- Task board ------------------------------------------------------------------------------
export const STATUSES = ['todo', 'doing', 'review', 'blocked', 'done']
export const boardOf = (id) => readJson(teamFile(id, 'board.json'), { tasks: [] })
// The "everyone idle" nudge to the lead. A nudge starts a lead turn, which ends the idleness and so re-arms the next
// nudge: without limits the lead is woken every few minutes for nothing. So:
//   - back-off: after a nudge that led to no board change (same sig), the next one waits twice as long (idle x 2^n,
//     at most NUDGE_CAP); a board change starts over;
//   - an empty board whose digest was written after the last nudge, and after the last board change, is settled.
// `last` is { at, sig, n } of the previous nudge (ms), or null. Returns { due, why }.
export const NUDGE_CAP = 60 * 60000
export const boardSig = (tasks) => { const c = { todo: 0, doing: 0, review: 0, blocked: 0, done: 0 }; for (const x of tasks || []) if (x.status in c) c[x.status]++; return Object.values(c).join('/') }
/** The log line for an idle nudge, or null: one per idle state (n 1, the board changed since the last nudge); a back-off repeat of the same state is sent but not logged. */
export const idleNudgeLogText = (n) => (n > 1 ? null : 'team idle: nudged the lead')
/** R7 roster truth: what is pending while every member shows done or idle. Only work that has a name on it counts: todo/doing/review tasks with an owner, open requests (team send --expect) and answers queued for the lead.
 *  Returns { items: [text], sig } (sig changes when the pending set changes, so the lead is told once per state), or null when nothing is pending. */
export function pendingWork({ tasks = [], requests = [], answers = [] }, at = Date.now()) {
  // a task locked by --not-before (task.not_before in the future) is not pending yet
  const owned = tasks.filter((x) => ['todo', 'doing', 'review'].includes(x.status) && x.owner && !isLocked(x, at))
  const reqs = requests.filter((r) => r.status === 'open')
  const items = [...owned.map((x) => x.id + ' ' + String(x.title || '').slice(0, 50) + ' [' + x.owner + '] (' + x.status + ')'), ...reqs.map((r) => 'request ' + r.id + ' from ' + r.from + ' to ' + r.to + ' unanswered'), ...answers.map((q) => 'answer to ' + q.id + ' not delivered yet')]
  return items.length ? { items, sig: items.join('|'), extras: items.slice(owned.length) } : null
}
/** The part of the pending list the idle nudge does not already list as tasks: open requests and undelivered answers, as one line (or ''). */
export const pendingExtras = (p) => (p && p.extras.length ? p.extras.slice(0, 6).join('; ') + (p.extras.length > 6 ? '; and ' + (p.extras.length - 6) + ' more' : '') : '')
export function idleNudgeDue({ t, idleSince, idle, last, sig, open, digestAt, changedAt }) {
  if (idleSince == null || t - idleSince < idle) return { due: false, why: 'not idle long enough' }
  const same = Boolean(last && last.sig === sig)
  if (same) {
    const wait = Math.min(idle * 2 ** (last.n || 1), NUDGE_CAP)
    if (t - last.at < wait) return { due: false, why: 'backing off (' + Math.round(wait / 60000) + ' min since the last nudge)' }
  }
  if (!open && last && digestAt != null && digestAt >= last.at && digestAt >= (changedAt || 0)) return { due: false, why: 'digest written after the last nudge' }
  return { due: true, n: same ? (last.n || 1) + 1 : 1 }
}
export function saveBoard(id, b) { writeJson(teamFile(id, 'board.json'), b) }
// ---- One change to the board at a time ------------------------------------------------------------
// A change reads the whole board, edits it and writes it all back. Members, the lead, the gate and the watchdog do that at the same moment, and without a
// lock the later write takes back the earlier one. So every change runs in withBoardLock, and reads the board there with boardToChange.
/**
 * Runs fn while no other process changes the team's board. Inside another withBoardLock of the same team it just runs. A lock whose program is gone is taken
 * over at once, one that nobody lets go of after 10 s (a change takes milliseconds). When it can't get its turn it throws: a change is never made without the lock.
 * Waiting is counted in steps, not by the clock, so a computer that slept doesn't take over a lock that is in use.
 */
export function withBoardLock(id, fn) {
  const lock = teamFile(id, 'board.lock')
  if (!existsSync(dirOf(id))) return fn() // no team folder: there is no board to protect, and it must not come back
  return withLock(lock, fn, () => boardError('The task board is busy, so nothing was changed. Try again. If it stays busy, delete ' + lock))
}
const boardError = (m) => Object.assign(new Error(m), { code: 'BOARD' })
/** The board, to change it: like boardOf, but a board that is there and can't be read is an error. Taken for empty, it would be saved as empty. */
export function boardToChange(id) {
  const f = teamFile(id, 'board.json'); let b
  try { b = JSON.parse(readFileSync(f, 'utf8')) } catch (e) {
    if (e.code === 'ENOENT') return { tasks: [] }
    throw boardError('The task board can\'t be read (' + e.message + '), so nothing was changed. Repair or restore ' + f)
  }
  if (!b || typeof b !== 'object' || Array.isArray(b) || (b.tasks !== undefined && !Array.isArray(b.tasks))) throw boardError('The task board isn\'t a list of tasks, so nothing was changed. Repair or restore ' + f)
  b.tasks ??= []; return b
}
/**
 * Changes one of a team's other files (questions.json, fyi.json, decisions.json...) under the same lock: fn gets what is in it now (empty when the file isn't there) and changes it
 * in place; what fn returns is returned, and null means there is nothing to save. A file that is there and can't be read is an error, as for the board.
 */
export const changeTeamFile = (id, name, empty, fn) => withBoardLock(id, () => {
  const f = teamFile(id, name); let v
  try { v = JSON.parse(readFileSync(f, 'utf8')) } catch (e) {
    if (e.code !== 'ENOENT') throw boardError('The team\'s ' + name + ' can\'t be read (' + e.message + '), so nothing was changed. Repair or restore ' + f)
    v = structuredClone(empty)
  }
  if (!v || typeof v !== 'object' || Array.isArray(v) !== Array.isArray(empty)) throw boardError('The team\'s ' + name + ' doesn\'t hold what it should, so nothing was changed. Repair or restore ' + f)
  const r = fn(v); if (r !== null) writeJson(f, v); return r
})
const nextNo = (all) => all.reduce((m, x) => Math.max(m, Number(String(x.id).slice(1)) || 0), 0) + 1
const addTo = (id, name, make) => changeTeamFile(id, name, [], (all) => { const rec = make(all); all.push(rec); return rec })
/** Sets fields of team.json. Returns the whole of it. */
export const setTeam = (id, patch) => changeTeamFile(id, 'team.json', {}, (o) => Object.assign(o, patch))
/** Adds a decision. Returns { d, before, all }: before is the list without it (the kinds it changes are worked out from the two). */
export const addDecision = (id, rec) => changeTeamFile(id, 'decisions.json', [], (all) => { const before = all.slice(), d = { id: 'D' + (all.length + 1), ...rec }; all.push(d); return { d, before, all: all.slice() } })
/** Takes a task off the board; its id is not given out again. The task, or null when it isn't there. */
export const removeTask = (id, tid) => withBoardLock(id, () => {
  const b = boardToChange(id), t = b.tasks.find((x) => x.id === tid); if (!t) return null
  // What came after it now comes after what it came after: a task that is gone can never be done.
  const freed = b.tasks.filter((x) => x.after === tid); for (const x of freed) x.after = t.after || null
  ensureNextId(id, b); b.tasks = b.tasks.filter((x) => x !== t); saveBoard(id, b); return { ...t, freed: freed.map((x) => x.id) }
})
// ---- Task ids and the archive ---------------------------------------------------------------------
// Ids come from a stored counter (board.json nextId), never from max(id)+1 of what is on the board: removing or archiving a task must not let its id be
// given out again. The counter starts from the highest id ever seen: on the board, in the archive, and in the log (the only trace of a removed task).
const idNum = (x) => Number(String(x == null ? '' : x).replace(/^T/i, '')) || 0
export const archiveFile = (id) => teamFile(id, 'board-archive.jsonl')
/** Tasks moved off the board by team board archive, oldest first. */
export function readArchive(id) { try { return readFileSync(archiveFile(id), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) } catch { return [] } }
/** The highest task number ever seen for the team: board, archive, and the task ids named in the log. */
export function highestTaskNumber(id, b = boardOf(id)) {
  let n = 0
  for (const t of b.tasks || []) n = Math.max(n, idNum(t.id))
  for (const t of readArchive(id)) n = Math.max(n, idNum(t.id))
  for (const e of readLog(id)) if (e && typeof e.task === 'string') n = Math.max(n, idNum(e.task))
  return n
}
/** Makes sure the board has its counter (changes b, does not save it). An old board gets it from the highest id ever seen. */
export function ensureNextId(id, b) { if (!(Number(b.nextId) >= 1)) b.nextId = highestTaskNumber(id, b) + 1; else b.nextId = Math.max(b.nextId, ...(b.tasks || []).map((t) => idNum(t.id) + 1)); return b.nextId }
/** The next task id; takes it (b.nextId moves on, so the caller saves b). */
export function takeTaskId(id, b) { const n = ensureNextId(id, b); b.nextId = n + 1; return 'T' + n }
/** A task by id, from the board or else from the archive: { task, archived }, or null. */
export function findTask(id, tid) {
  const want = String(tid).toLowerCase()
  const live = boardOf(id).tasks.find((x) => String(x.id).toLowerCase() === want); if (live) return { task: live, archived: false }
  const old = readArchive(id).reverse().find((x) => String(x.id).toLowerCase() === want); return old ? { task: old, archived: true } : null
}
/** When a done task was finished (ms): its last "done" or "accepted" entry, else its last update. */
export const doneTime = (t) => Date.parse(([...(t.history || [])].reverse().find((x) => /^(done|accepted)/.test(x.what || '')) || {}).t || t.updated || t.created || '') || 0
/**
 * Moves done tasks (finished at least olderMs ago) from the board to board-archive.jsonl. A done task that a task still open comes after stays: the
 * watchdog and team task next look for it on the board. Returns { archived: [ids], kept: [{ id, why }] }.
 */
export const archiveDone = (id, { olderMs = 0, t = Date.now(), dry = false } = {}) => withBoardLock(id, () => {
  const b = boardToChange(id), open = b.tasks.filter((x) => x.status !== 'done')
  const wanted = new Set(open.map((x) => String(x.after || '').toUpperCase()).filter(Boolean))
  const move = [], kept = []
  for (const x of b.tasks) {
    if (x.status !== 'done') continue
    if (t - doneTime(x) < olderMs) { kept.push({ id: x.id, why: 'finished less than ' + Math.round(olderMs / 3600e3) + ' hours ago' }); continue }
    if (wanted.has(String(x.id).toUpperCase())) { kept.push({ id: x.id, why: 'an open task comes after it' }); continue }
    if (x.parent && open.some((o) => o.id === x.parent || o.id === x.root)) { kept.push({ id: x.id, why: 'its parent ' + x.parent + ' is still open' }); continue } // T220: the parent's done record attaches it
    move.push(x)
  }
  if (dry || !move.length) return { archived: move.map((x) => x.id), kept, dry }
  ensureNextId(id, b) // before the ids leave the board: the counter must already be past them
  appendFileSync(archiveFile(id), move.map((x) => JSON.stringify({ ...x, archivedAt: now() })).join('\n') + '\n')
  const gone = new Set(move.map((x) => x.id)); b.tasks = b.tasks.filter((x) => !gone.has(x.id)); saveBoard(id, b)
  return { archived: move.map((x) => x.id), kept, dry }
})
/** Ids of finished tasks: the done ones on the board and every archived one (an `after` that names an archived task is met). */
export const doneIdsOf = (id, tasks = boardOf(id).tasks) => new Set([...tasks.filter((t) => t.status === 'done').map((t) => t.id), ...readArchive(id).map((t) => t.id)])
// Task titles stay short on the board: a longer one (from a message or a start) is cut to TITLE_MAX and the whole text goes to the brief.
export const TITLE_MAX = 80
export function addTask(id, t, by) { return withBoardLock(id, () => {
  const b = boardToChange(id); const tid = takeTaskId(id, b)
  const full = String(t.title || '').trim()
  const cut = full.length > TITLE_MAX ? full.slice(0, TITLE_MAX - 1).replace(/\s+\S*$/, '') + '…' : full
  const brief = t.brief || (cut !== full ? full : undefined)
  // Optional structured fields (A1): only the ones given are stored, so an old reader sees the same record shape.
  const extra = {}
  if (brief) extra.brief = brief
  if (t.done_when && t.done_when.length) extra.done_when = t.done_when
  if (t.context && t.context.length) extra.context = t.context
  if (t.spec) extra.spec = t.spec
  if (t.request) extra.request = t.request
  if (t.not_before) extra.not_before = t.not_before
  if (t.read_only) extra.read_only = t.read_only
  if (t.no_install) extra.no_install = true
  if (t.fixes) extra.fixes = t.fixes
  // T220: a subtask (child) row: its parent, the top task, who split it, and the plan step it came from. A child never installs (core 6).
  if (t.parent) { extra.parent = String(t.parent).toUpperCase(); extra.root = String(t.root || t.parent).toUpperCase(); if (t.split_by) extra.split_by = t.split_by; if (t.step) extra.step = t.step; extra.no_install = true; if (t.base_branch) extra.base_branch = t.base_branch }
  const rec = { id: tid, title: cut, notes: t.notes || '', status: 'todo', owner: t.owner || null, after: t.after || null, ...extra, by, created: now(), updated: now(), history: [{ t: now(), by, what: 'added' + (t.owner ? ' for ' + t.owner : '') }] }
  b.tasks.push(rec); saveBoard(id, b); return rec
}) }
/** patch: the fields to set, or (task) => fields when they build on what the task has now. */
export const changeTask = (id, tid, patch, by, what) => withBoardLock(id, () => {
  const b = boardToChange(id); const t = b.tasks.find((x) => x.id.toLowerCase() === String(tid).toLowerCase())
  if (!t) return null
  const was = t.status
  Object.assign(t, typeof patch === 'function' ? patch(t) : patch, { updated: now() }); if (t.status === 'done' && was !== 'done') t.last_done = now() // stays when the work is reopened
  t.history = [...(t.history || []), { t: now(), by, what }].slice(-30)
  saveBoard(id, b); return t
})
// Open work a member could pick up: its own first, then unassigned, oldest first; a task waits for the one it comes after.
// Board order: the lead's order (team task order) first, then oldest first.
export const byRank = (a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || (Number(String(a.id).slice(1)) || 0) - (Number(String(b.id).slice(1)) || 0)
// team task order T10 T17 T19: these tasks come first, in this order; tasks ordered before keep their order after them.
export const orderTasks = (id, ids, by) => withBoardLock(id, () => {
  const b = boardToChange(id); const want = ids.map((x) => String(x).toUpperCase())
  const missing = want.filter((x) => !b.tasks.some((t) => t.id === x)); if (missing.length) return { missing }
  for (const t of b.tasks) if (t.rank != null && !want.includes(t.id)) t.rank += want.length
  want.forEach((x, i) => { const t = b.tasks.find((y) => y.id === x); t.rank = i + 1; t.history = [...(t.history || []), { t: now(), by, what: 'ordered ' + (i + 1) + ' of ' + want.length }].slice(-30) })
  saveBoard(id, b); return { order: [...b.tasks].sort(byRank).filter((t) => t.status !== 'done').map((t) => t.id) }
})
/** T126: a task with a not_before time (ISO) is locked until then: next/take/start skip it (like an unfinished --after) and nobody is nagged about it. */
export const isLocked = (t, at = Date.now()) => Boolean(t && t.not_before && Date.parse(t.not_before) > at)
/** Todo tasks whose unlock time has come and whose owner (or the lead, when unowned) has not been told yet. One that still waits for another task can't be taken: it is told once that one is done. */
export const unlockedUntold = (id, at = Date.now()) => {
  const b = boardOf(id).tasks, open = b.filter((t) => t.status === 'todo' && t.not_before && Date.parse(t.not_before) <= at && !t.unlock_told)
  const done = open.some((t) => t.after) ? doneIdsOf(id, b) : null
  return open.filter((t) => !t.after || done.has(t.after))
}
export function nextTaskFor(id, name, at = Date.now()) {
  const b = boardOf(id); const done = doneIdsOf(id, b.tasks)
  const ready = b.tasks.filter((t) => t.status === 'todo' && (!t.after || done.has(t.after)) && !isLocked(t, at)).sort(byRank)
  return ready.find((t) => t.owner === name) || ready.find((t) => !t.owner) || null
}
/** Finds that task and gives it to the member in one go, so two members asking at once never get the same one. The task, or null. */
export const claimNext = (id, name, patch, what) => withBoardLock(id, () => { const t = nextTaskFor(id, name); return t && changeTask(id, t.id, { owner: name, status: 'doing', ...patch }, name, what) })

// ---- Permissions: rules proposed from the commands members actually ran -----------------------
// The patterns end at the end of a word: sort-package-json is not sort.
const RISKY = /^(rm|del|rmdir|rd|remove-item|format|mkfs|dd|sudo|chmod|chown|curl|wget|invoke-webrequest|iwr|invoke-restmethod|irm|ssh|scp|kill|taskkill|stop-process|shutdown|reg|set-executionpolicy|powershell|pwsh|cmd|bash|sh)(?![\w-])|^git (push|reset|clean|rebase|checkout|restore|branch (.* )?(-[a-zA-Z]*[dDmMfcC]|--(delete|move|copy|force))\b|tag (.* )?(-[a-zA-Z]*[df]|--(delete|force))\b)|^npm (publish|unpublish)\b|^gh (repo (delete|edit|archive|rename)|release|pr (merge|close)|secret|workflow run)\b|^find\b.*\s-(delete|exec|execdir|ok|okdir|fprint\w*|fls)\b|^date\b.*\s(-s|--set)\b/i
const SAFE = /^(ls|dir|cat|type|head|tail|wc|rg|grep|echo|pwd|cd|which|where|get-childitem|get-content|test-path|sort|uniq|diff|stat)(?![\w-])|^git (status|diff|log|show|blame|ls-files|rev-parse)(?![\w-])|^node --check|^hc (ls|get|read|wait)(?![\w-])|^team(?![\w-])|^node \S*team\.mjs$|^npx (tsc|eslint|prettier --check)/i
const TWO = /^(npm|npx|pnpm|yarn|git|node|hc|team|expo|eas|gh|python|py|pip|cargo|go|dotnet|deno|bun)$/i
// The first command of a line, without a cd and NAME=value words in front of it; git -C <folder> is left out, since what git does comes after it.
const firstCommand = (cmd) => String(cmd || '').trim().replace(/^(?:cd\s+[^&;|]+(?:&&|;)\s*)+/, '').split(/\s*(?:&&|\|\||;|\|)\s*/)[0].trim()
  .replace(/^(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s"']*)\s+)+/, '').replace(/^git((?:\s+-C\s+(?:"[^"]*"|'[^']*'|\S+))+)(?=\s)/, 'git')
export function prefixOf(cmd) {
  const c = firstCommand(cmd)
  if (!c || /^[\$({]/.test(c) || /^[A-Za-z_]\w*=/.test(c)) return null
  const w = c.split(/\s+/).map((x) => x.replace(/^['"]|['"]$/g, ''))
  if (w[0].includes('/') || w[0].includes('\\')) return null
  // git -C <dir> push: a rule is matched from the first word on, so one for "git push" would not cover it, and one for "git" would cover far too much.
  if (!String(cmd).includes(c) || (TWO.test(w[0]) && w[1] && w[1].startsWith('-'))) return null
  return TWO.test(w[0]) && w[1] ? w[0] + ' ' + w[1] : w[0]
}
/** How much a rule for this prefix lets through: also by what was run under it (cmds), since the rule allows those too. */
export const riskOf = (prefix, cmds = []) => [prefix, ...cmds].some((x) => RISKY.test(x)) ? 'high' : SAFE.test(prefix) ? 'low' : 'medium'
export const settingsPathOf = (info) => join(info.cwd, '.claude', 'settings.local.json')
export function appliedRules(info) { const s = readJson(settingsPathOf(info), {}); return (s.permissions && s.permissions.allow) || [] }
/** The settings file, to change it: one that is there and can't be read is an error. Taken for empty, the rules in it (deny rules too) would be lost. */
export function settingsToChange(info) {
  const p = settingsPathOf(info); let s = {}
  try { s = JSON.parse(readFileSync(p, 'utf8')); if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error('not an object') } catch (e) { if (e.code !== 'ENOENT') throw new Error(p + ' can\'t be read (' + e.message + '), so no rule was changed there. Repair it first'); s = {} }
  return s
}
export function setRules(info, add, remove) {
  const p = settingsPathOf(info), s = settingsToChange(info)
  s.permissions = s.permissions || {}
  const allow = new Set(s.permissions.allow || [])
  for (const r of add || []) allow.add(r)
  for (const r of remove || []) allow.delete(r)
  s.permissions.allow = [...allow]
  writeJson(p, s); return s.permissions.allow
}
// Commands from Bash calls and from the shell inside REPL scripts, with how often each prefix ran and was refused.
export function proposeRules(info, transcriptPaths) {
  const seen = new Map()
  const note = (cmd, denied) => {
    const pre = prefixOf(cmd); if (!pre) return
    const r = seen.get(pre) || { prefix: pre, rule: 'Bash(' + pre + ':*)', count: 0, denied: 0, examples: [] }
    r.count++; if (denied) r.denied++
    if (riskOf(pre, [firstCommand(cmd)]) === 'high') r.risky = true // any of them, not only the examples kept
    const ex = String(cmd).replace(/\s+/g, ' ').trim().slice(0, 140)
    if (r.examples.length < 3 && !r.examples.includes(ex)) r.examples.push(ex)
    seen.set(pre, r)
  }
  for (const tp of transcriptPaths) {
    let text; try { text = readFileSync(tp, 'utf8') } catch { continue }
    const calls = new Map()
    for (const line of text.split('\n')) {
      if (!line.includes('tool_')) continue
      let e; try { e = JSON.parse(line) } catch { continue }
      const c = e.message && e.message.content; if (!Array.isArray(c)) continue
      if (e.type === 'assistant') for (const x of c) {
        if (x.type !== 'tool_use') continue
        if (x.name === 'Bash' && x.input && x.input.command) calls.set(x.id, [x.input.command])
        else if (x.name === 'REPL' && x.input && x.input.code) calls.set(x.id, [...String(x.input.code).matchAll(/\$`([^`]{1,300})`/g)].map((m) => m[1].replace(/\$\{[^}]*\}/g, 'X')))
      }
      if (e.type === 'user') for (const x of c) {
        if (x.type !== 'tool_result' || !calls.has(x.tool_use_id)) continue
        const body = typeof x.content === 'string' ? x.content : JSON.stringify(x.content || '')
        const denied = !!x.is_error && /denied|not allowed|permission|refused|rejected/i.test(body.slice(0, 600))
        for (const cmd of calls.get(x.tool_use_id)) note(cmd, denied)
        calls.delete(x.tool_use_id)
      }
    }
  }
  const applied = new Set(appliedRules(info))
  // Worth a rule: run at least 3 times, or refused at least once. The rest is counted, not listed.
  const all = [...seen.values()].map(({ risky, ...r }) => ({ ...r, risk: risky ? 'high' : riskOf(r.prefix), applied: applied.has(r.rule) }))
  const keep = all.filter((r) => r.count >= 3 || r.denied).sort((a, b) => (b.denied - a.denied) || (b.count - a.count)).slice(0, 60)
  keep.rare = all.length - keep.length
  return keep
}

// ---- Structured task fields (A1) ---------------------------------------------------------------
// The CLI's flags as task fields. Only the flags given are returned, so an edit changes just those.
// done_when is "a|b|c" (an item may be a command); context is what contextFiles returns, stored as {path, lines}.
export function taskFieldsFrom({ brief, doneWhen, spec, request, context, notBefore, readOnly, output, noInstall, fixes } = {}) {
  const f = {}
  // T211 items 5 and 6: a read-only task (the gate refuses edits outside its one output file and git changes); a task that must not install.
  if (readOnly) f.read_only = { output: output ? String(output) : null }
  if (noInstall) f.no_install = true
  if (fixes) f.fixes = String(fixes).toUpperCase() // T210: this task redoes or fixes an earlier one; stats counts it as rework of that task
  if (notBefore !== undefined) f.not_before = notBefore
  if (brief !== undefined) f.brief = String(brief)
  if (doneWhen !== undefined) f.done_when = String(doneWhen).split('|').map((x) => x.trim()).filter(Boolean)
  if (spec !== undefined) f.spec = String(spec)
  if (request !== undefined) f.request = String(request).toUpperCase()
  if (context && context.length) f.context = context.map((c) => ({ path: c.path, lines: c.from != null ? c.from + (c.to && c.to !== c.from ? '-' + c.to : '') : null }))
  return f
}
// A task as text for people and agents (team task show): every field that is set, then the last history entries.
export function taskText(t, tasks = null) {
  const L = [t.id + '  ' + t.title + '  [' + t.status + ']' + (t.owner ? '  owner ' + t.owner : '') + (t.after ? '  after ' + t.after : '') + (t.request ? '  request ' + t.request : '') + (t.fixes ? '  fixes ' + t.fixes : '')]
  if (t.parent) L.push('Subtask of ' + t.parent + (t.root && t.root !== t.parent ? ' (top task ' + t.root + ')' : '') + (t.step ? ', plan step ' + t.step : '') + (t.split_by ? ', split by ' + t.split_by : '') + ': its result goes to ' + t.parent + "'s owner, who accepts it and merges its branch")
  if (t.base_branch) L.push('Branch: for code, branch from ' + t.base_branch + ' (' + t.parent + "'s branch): git switch -c <branch> " + t.base_branch + '; never squash or rebase it')
  if (t.brief) L.push('Brief: ' + t.brief)
  if (t.not_before) L.push((isLocked(t) ? 'Locked until ' : 'Unlocked at ') + (localStamp(t.not_before) || t.not_before))
  if (t.done_when && t.done_when.length) L.push('Done when:', ...t.done_when.map((x) => '  [ ] ' + x))
  if (t.spec) L.push('Spec: ' + t.spec)
  if (t.read_only) L.push('Read-only: change nothing' + (t.read_only.output ? ' except ' + t.read_only.output : '') + ' (the team\'s specs and scout folders and temp folders stay writable); the gate refuses other edits and git commit/switch/stash/reset')
  if (t.no_install) L.push('No install: another task installs this work; team install-dev and team ship are refused while this task is in your Doing. Report the branch and commit')
  if (t.context && t.context.length) L.push('Context: ' + t.context.map((c) => c.path + (c.lines ? ':' + c.lines : '')).join(', '))
  L.push(...planLines(t, 3, tasks))
  { const ks = (tasks || []).filter((k) => k.parent === t.id); if (ks.length) L.push('Subtasks (' + ks.filter((k) => k.status === 'done').length + '/' + ks.length + ' accepted; team task tree ' + t.id + '):', ...ks.map((k) => '  ' + k.id + '  [' + k.status + '] ' + (k.owner || 'anyone free') + (k.step ? ' (step ' + k.step + ')' : '') + '  ' + k.title)) }
  if (t.notes) L.push('Notes:', t.notes)
  if (t.result) L.push('Result: ' + t.result)
  if (t.interrupted) L.push('Interrupted: ' + localStamp(t.interrupted.at) + ' (owner ' + (t.interrupted.owner || t.owner) + ' lost its conversation; team resume ' + (t.interrupted.owner || t.owner) + ')')
  if (t.stage) L.push('Stage: ' + t.stage + (t.branch ? ', branch ' + t.branch : '') + (t.base ? ', base ' + String(t.base).slice(0, 9) : '') + (t.commits && t.commits.length ? ', ' + t.commits.length + ' commit' + (t.commits.length === 1 ? '' : 's') : '') + (t.installed ? '; installed ' + localStamp(t.installed.at) + (t.installed.branch ? ' (' + t.installed.branch + ')' : '') : '') + (t.released ? '; released v' + t.released.version + (t.released.pr ? ' (PR #' + t.released.pr + ')' : '') : ''))
  if (t.reverted) L.push('Reverted: its commit is in what was installed (' + t.reverted.commit + ') but its change was taken out again (' + t.reverted.kept + ' of ' + t.reverted.total + ' added lines remain), so it is not marked installed')
  if (t.done) L.push(...Object.entries(t.done).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length)).map(([k, v]) => k + ': ' + (Array.isArray(v) ? v.join(', ') : v)))
  L.push('Created ' + (localStamp(t.created) || '?') + ' by ' + (t.by || '?') + '; updated ' + (localStamp(t.updated) || '?'))
  const h = (t.history || []).slice(-5); if (h.length) L.push('History:', ...h.map((x) => '  ' + localStamp(x.t) + '  ' + (x.by || '') + '  ' + (x.what || '')))
  return L.join('\n')
}

// ---- Structured done (A6) ----------------------------------------------------------------------
// task done stores done: { summary, commit, files, tests, unverified, risks }; only the parts given are kept.
export function doneRecord({ summary, commit, others, files, tests, unverified, risks } = {}) {
  const d = { summary: String(summary || '').trim() }
  if (commit) d.commit = String(commit).trim()
  if (others && others.length) d.others = others // the commits before that one, when it was reported with several
  if (files) d.files = String(files).split(',').map((x) => x.trim()).filter(Boolean)
  if (tests) d.tests = String(tests).trim()
  if (unverified) d.unverified = String(unverified).trim()
  if (risks) d.risks = String(risks).trim()
  return d
}
// The lines the lead's report prints: always the same five, so the lead can scan them ("not given" when a part is missing).
export function doneLines(d = {}) {
  const files = d.files && d.files.length ? d.files.join(', ') : null
  return ['Commit: ' + (d.commit ? d.commit + (d.others && d.others.length ? ' and ' + d.others.length + ' before it' : '') : 'not given'), 'Files: ' + (files || 'not given'), 'Tests: ' + (d.tests || 'not given'), 'Unverified: ' + (d.unverified || 'none given'), 'Risks: ' + (d.risks || 'none given')]
}

// ---- Asks (A4): the person's requests, numbered A1, A2... (not the R<n> requests of team send --expect) -------
export const asksOf = (id) => readJson(teamFile(id, 'asks.json'), [])
export const addAsk = (id, text, by, more = {}) => addTo(id, 'asks.json', (all) => ({ id: 'A' + nextNo(all), text: String(text).trim(), by, at: now(), status: 'open', ...more }))
// T192 (A38): a lead's send that carries a person's correction. The A id it carries: --re A<n>, else an A<n> the text names
// that was recorded within the window (newest first), else, when the lead marked it --correction, any A<n> it names (or
// 'marked'). null: not a correction. A working member is stopped for it (team send --queue opts out).
export const CORRECTION_WINDOW_MS = 15 * 60 * 1000
// T204: a member's first brief is not a correction: it was started (or resumed) less than FIRST_BRIEF_MS ago and has had no
// message since. Only --correction (marked) interrupts it then.
export const FIRST_BRIEF_MS = 5 * 60 * 1000
export function isFirstBrief(log, member, now = Date.now(), windowMs = FIRST_BRIEF_MS) {
  let startAt = null
  for (const e of log || []) if ((e.kind === 'start' || e.kind === 'resume') && e.to === member && e.t) startAt = Date.parse(e.t)
  if (startAt == null || now - startAt > windowMs) return false
  return !(log || []).some((e) => e.kind === 'msg' && e.to === member && e.t && Date.parse(e.t) > startAt)
}
export function correctionOf({ text = '', reAsk = null, marked = false, asks = [], now = Date.now(), windowMs = CORRECTION_WINDOW_MS, firstBrief = false } = {}) {
  if (firstBrief && !marked) return null
  if (reAsk) return String(reAsk).toUpperCase()
  const named = new Set((String(text).match(/\bA\d+\b/g) || []))
  const fresh = asks.filter((a) => named.has(a.id) && now - Date.parse(a.at) >= -60000 && now - Date.parse(a.at) <= windowMs).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  if (fresh.length) return fresh[0].id
  if (!marked) return null
  const known = asks.find((a) => named.has(a.id))
  return known ? known.id : 'marked'
}
// Progress of one ask: its tasks by status, and by stage once a task has one (B6 adds stages).
export function askProgress(id, askId) {
  const tasks = boardOf(id).tasks.filter((t) => t.request === askId)
  const by = {}; for (const t of tasks) by[t.status] = (by[t.status] || 0) + 1
  return { tasks, by }
}

// ---- Specs (A2): chatdeck-data/teams/<id>/specs/<name>.md, written by team.mjs (not through the gate) ---------
export const SPEC_NAME = /^[a-z0-9][a-z0-9._-]*$/i
export const specsDirOf = (id) => join(dirOf(id), 'specs')
// Temp folders are cleared, so a spec there would vanish under the task that names it.
export const TEMP_DIRS = ['/tmp/', '/private/tmp/', '/var/folders/', '/private/var/folders/']
/** A --spec value (a name, or a path) as the absolute path of a spec file: { path } or { error }. */
export function resolveSpec(id, spec) {
  const s = String(spec || '').trim()
  if (!s) return { error: 'the spec is empty' }
  const looksPath = /[\\/]/.test(s) || /\.md$/i.test(s)
  if (!looksPath) {
    const p = join(specsDirOf(id), s + '.md')
    return existsSync(p) ? { path: p } : { error: 'no spec named ' + s + ' in the team folder. Add it: team spec add ' + s + ' --from <file>' }
  }
  const abs = resolve(s).replace(/\\/g, '/')
  if ([...TEMP_DIRS, tmpdir().replace(/\\/g, '/').replace(/\/*$/, '/')].some((d) => abs.startsWith(d))) return { error: abs + ' is in a temp folder, which gets cleared. Put the spec in the team folder: team spec add <name> --from ' + abs }
  if (!existsSync(abs)) return { error: 'no such spec file: ' + abs }
  return { path: abs }
}
/** The line a member is started with when its task has a spec. */
export const specLine = (t) => (t && t.spec ? '\n\nSpec for this task (read it before you start): ' + t.spec : '')

// A3: a message to a member that has a task in Doing goes into that task's notes, with the time and the sender.
export function appendTaskNote(id, tid, { from, text, at = now() }) {
  const line = '[' + localStamp(at).slice(11) + ', from ' + from + '] ' + String(text)
  return changeTask(id, tid, (t) => ({ notes: (t.notes ? t.notes + '\n' : '') + line }), from, 'message from ' + from + ' added to its notes')
}

// The code-history hooks of a team session (provcapture.mjs): they only write what Claude Code hands them into a spool
// folder and return, printing nothing (no agent tokens); the helper does the rest. base: the command that runs
// bin/chatdeck-hook prov or provspool.mjs. Returned per event so gateSettings can add them to its own groups.
export function provHooks(base, id, name) {
  const h = (event) => ({ type: 'command', command: base + ' --event ' + event + ' --team ' + id + ' --name ' + name, timeout: 10 })
  return {
    PostToolUse: [{ matcher: 'Edit|Write|MultiEdit|NotebookEdit|Bash', hooks: [h('post-tool')] }],
    UserPromptSubmit: [{ hooks: [h('prompt')] }],
    SessionStart: [{ matcher: 'startup|resume|clear', hooks: [h('session-start')] }],
    Stop: [{ hooks: [h('stop')] }],
  }
}

// ---- Ended members (B3): a stopped member keeps its record so it can be resumed --------------------------------
// ended.json: { <name>: { name, address, session, role, life, model, effort, picked, task, cwd, worktree, branch, tasks,
// endedAt, why, resumedAt } }. Written by `team stop` (and by closing idle members) BEFORE the terminal is killed,
// because after the kill Herdr no longer answers with the labels, and terminal addresses can be reused.
export const endedFile = (id) => join(dirOf(id), 'ended.json')
export const endedOf = (id) => readJson(endedFile(id), {})
export function recordEnded(id, name, rec) {
  return changeTeamFile(id, 'ended.json', {}, (all) => (all[name] = { ...(all[name] || {}), name, ...rec, endedAt: rec.endedAt || now(), resumedAt: null }))
}
export function markResumed(id, name) {
  return changeTeamFile(id, 'ended.json', {}, (all) => { if (!all[name]) return null; all[name].resumedAt = now(); return all[name] })
}
/** The hint for a name that is not running: how to bring it back, or null when the team never had it. */
export function endedHint(id, name, former) {
  const n = String(name || '').toLowerCase()
  const e = endedOf(id)[n] || (former && former.has(n) ? { name: n } : null)
  return e ? n + ' is stopped (not running). `team resume ' + n + '` brings it back in its own conversation and worktree.' : null
}

/** Where a member works: its recorded worktree, else the folder it ended in, else null (the caller picks a fallback). */
/** The folder a task's work is in: the one it was handed over in, while that member has it, else its owner's own. */
export const workFolderOf = (id, t) => (t.work_in && t.work_in.owner === t.owner && existsSync(t.work_in.path) ? t.work_in.path : t.owner ? workdirOf(id, t.owner) : null)
export function workdirOf(id, name) {
  const wt = (readJson(join(dirOf(id), 'worktrees.json'), {}) || {})[name]
  if (wt && wt.path && existsSync(wt.path)) return wt.path
  const e = endedOf(id)[name]
  return e && e.cwd && existsSync(e.cwd) ? e.cwd : null
}

// ---- Plan and checkpoints (B1) ---------------------------------------------------------------------------------
// plan: ["step 1", "step 2", ...]; progress: [{ at, done, next, step, commit, dirty }] (each checkpoint; commit is HEAD of the member's
// worktree, dirty whether it had uncommitted changes). A step is ticked when a checkpoint names it (--step n). Written quietly: no history
// entry (the 30-entry history would fill with checkpoints), but `updated` moves, since a checkpoint is activity.
export const PROGRESS_KEEP = 100
const patchTask = (id, tid, fn) => withBoardLock(id, () => {
  const b = boardToChange(id); const t = b.tasks.find((x) => String(x.id).toLowerCase() === String(tid).toLowerCase()); if (!t) return null
  fn(t); t.updated = now(); saveBoard(id, b); return t
})
export const parsePlan = (text) => String(text || '').split('|').map((x) => x.trim()).filter(Boolean)
export const setPlan = (id, tid, steps) => patchTask(id, tid, (t) => { t.plan = steps })
export function addCheckpoint(id, tid, cp) {
  return patchTask(id, tid, (t) => { t.progress = [...(t.progress || []), { at: now(), ...Object.fromEntries(Object.entries(cp).filter(([, v]) => v != null && v !== '')) }].slice(-PROGRESS_KEEP) })
}
export const lastCheckpoint = (t) => (t && t.progress && t.progress.length ? t.progress[t.progress.length - 1] : null)
export const stepsDone = (t) => new Set((t.progress || []).map((p) => p.step).filter((n) => Number.isInteger(n)))
/** Plan with ticks, and the last checkpoints (newest last), as lines. */
// T220 (A's step promotion): with the board's tasks, a step promoted with team task split --step n points at its child, and is ticked once the child is accepted.
export const stepLink = (k) => ' -> ' + k.id + ' ' + (k.owner || 'anyone free') + ' (' + (k.status === 'done' ? 'accepted' : k.status) + ')'
export function planLines(t, last = 3, tasks = null) {
  const L = [], ticked = stepsDone(t)
  const kidOf = (n) => (tasks || []).filter((k) => k.parent === t.id && k.step === n).pop()
  if (t.plan && t.plan.length) L.push('Plan:', ...t.plan.map((x, i) => { const k = kidOf(i + 1); return '  [' + (ticked.has(i + 1) || (k && k.status === 'done') ? 'x' : ' ') + '] ' + (i + 1) + '. ' + x + (k ? stepLink(k) : '') }))
  const cps = (t.progress || []).slice(-last)
  if (cps.length) L.push('Checkpoints (newest last):', ...cps.map((p) => '  ' + localStamp(p.at).slice(5) + '  ' + p.done + (p.step ? ' (step ' + p.step + ')' : '') + (p.commit ? '  @' + String(p.commit).slice(0, 9) + (p.dirty ? '+dirty' : '') : '') + (p.next ? '  -> next: ' + p.next : '')))
  return L
}

export const CHECKPOINT_MS = 15 * 60000
/** B1: is a checkpoint reminder due? lastAt (ms) and lastHead: the last checkpoint, or when the watchdog first saw the task in Doing and
 *  HEAD then. Due after CHECKPOINT_MS of work, or when HEAD changed (it committed). At most once per interval: remindedAt is the last reminder. */
export function checkpointDue({ t, lastAt, lastHead, head, remindedAt }) {
  if (lastAt == null) return null
  const committed = Boolean(head && lastHead && head !== lastHead), long = t - lastAt >= CHECKPOINT_MS
  if (!committed && !long) return null
  if (remindedAt != null && remindedAt > lastAt && t - remindedAt < CHECKPOINT_MS) return null
  return committed ? 'committed' : 'time'
}

// ---- Limits and errors (B5) ---------------------------------------------------------------------------------
/** The task's last checkpoint as a sentence for a "carry on" message ('' when it has none). */
export function checkpointQuote(task) {
  const c = lastCheckpoint(task); if (!c) return ''
  const total = task.plan ? task.plan.length : 0
  return 'Your last checkpoint on ' + task.id + ' (' + localStamp(c.at).slice(11) + '): "' + String(c.done).slice(0, 200) + '"' + (c.step && total ? ' (step ' + c.step + ' of ' + total + ')' : '') + (c.next ? '. Next step: "' + String(c.next).slice(0, 200) + '".' : '.')
}
/** The message that tells a member to carry on, with its Doing task's last checkpoint and next step quoted. */
export function carryOnText(lead, task) {
  const q = task ? checkpointQuote(task) : ''
  return lead + (task ? ' You have ' + task.id + ' ("' + String(task.title).slice(0, 80) + '") in Doing.' : '') + (q ? ' ' + q + ' Look at git status and git log in your worktree, then continue from there.' : (task ? ' No checkpoint was recorded: check git status and git log in your worktree, then continue.' : ''))
}
export const RETRY_MIN = [1, 2, 4, 8], RETRY_MAX = 4
/** B5: the retry schedule after a turn ended on an API error. entry: null (first sight) or { since, tries, nextAt, gaveUp }. Waits 1, 2, 4, 8 minutes between tries, at most
 *  RETRY_MAX tries; then one 'giveup' (tell the lead). Returns { action: 'wait'|'try'|'giveup'|'none', entry }. */
export function retryStep(entry, t) {
  if (!entry) return { action: 'wait', entry: { since: t, tries: 0, nextAt: t + RETRY_MIN[0] * 60000, gaveUp: false } }
  if (entry.gaveUp) return { action: 'none', entry }
  if (t < entry.nextAt) return { action: 'wait', entry }
  if (entry.tries >= RETRY_MAX) return { action: 'giveup', entry: { ...entry, gaveUp: true } }
  const tries = entry.tries + 1
  return { action: 'try', entry: { ...entry, tries, nextAt: t + (RETRY_MIN[tries] ?? RETRY_MIN[RETRY_MIN.length - 1]) * 60000 } }
}

// ---- Restarts (B7) ----------------------------------------------------------------------------------------
/** Mark a Doing task interrupted (its owner's conversation is gone). Quiet: no history entry. */
export const markInterrupted = (id, tid, info) => patchTask(id, tid, (t) => { t.interrupted = { at: now(), ...info } })
export const clearInterrupted = (id, tid) => patchTask(id, tid, (t) => { delete t.interrupted })
/** Doing tasks whose owner started in this team and is neither live nor stopped on purpose: [{ task, owner }]. `live` is a Set of names. */
export function interruptedTasks(id, live) {
  const started = new Set(), stopped = new Set()
  for (const e of readLog(id)) {
    if (e.kind === 'start' || e.kind === 'resume') { if (e.address) started.add(e.to); stopped.delete(e.to) }
    if (e.kind === 'stop') stopped.add(e.to)
  }
  const ended = endedOf(id), out = []
  for (const t of boardOf(id).tasks || []) {
    if (t.status !== 'doing' || !t.owner || live.has(t.owner) || !started.has(t.owner) || stopped.has(t.owner)) continue
    const e = ended[t.owner]; if (e && !e.resumedAt) continue   // closed or stopped on purpose, not by a restart
    out.push({ task: t, owner: t.owner })
  }
  return out
}

// ---- A33 item 3: the scope round. A team is "open" once the person answered a question (or one took its default), a spec exists, the board has
// (or had) tasks, the person said to skip it (team kickoff --skip), or it is the system team. Until then the lead's gate refuses edits outside
// its specs, MCP calls, team start and team task add (reads stay allowed).
export function scopeOpen(id) {
  const info = teamInfo(id)
  if (!info || info.system || info.scopeSkipped) return true
  if (questionsOf(id).some((q) => q.status === 'answered' || q.status === 'defaulted')) return true
  try { if (readdirSync(specsDirOf(id)).some((n) => /^scope/i.test(n))) return true } catch {} // a scope spec (specs/scope*.md), not any notes the lead drafts
  return boardOf(id).tasks.length > 0 || readArchive(id).length > 0
}
export const SCOPE_LOCKED_TEXT = 'this team has no answered scope round yet. Ask it first: team kickoff <kind> (investigate, audit, build, design, tickets; team kickoff --list shows the questions) and end your turn; it opens when the person answers (or a reversible question takes its default), or when a scope spec (specs/scope*.md) is written. The person said to skip it? team kickoff --skip "<their words>". Reads stay allowed.'

// A self-test (team selftest) that dies before its cleanup runs (a kill, a crash: its checks run in one synchronous
// stretch, so a signal cannot reach its cleanup) leaves its throwaway team, its live terminals and its temp folder
// behind. This sweeps them: a team folder named selftest-<id> older than maxAgeMs gets its live terminals (named
// selftest-<id>-…) killed, its temp folder (chatdeck-selftest-<id>) removed, and then the team folder itself.
// Only a folder whose team.json marks it as a self-test (selftest: true, or the name 'Self-test' and the goal of
// team selftest) is touched; a real team named 'Selftest …' is never swept. Returns what it swept (or would, with dry).
export const SELFTEST_MAX_AGE_MS = 60 * 60000
export function sweepSelftestLeaks({ root = ROOT, tmp = tmpdir(), t = Date.now(), maxAgeMs = SELFTEST_MAX_AGE_MS, dry = false,
  live = () => (hcJson(['ls']) || {}).terminals || null, kill = (address) => hc(['kill', address]) } = {}) {
  const swept = []
  let names = []
  try { names = readdirSync(root).filter((d) => /^selftest-[a-z0-9]+$/.test(d)) } catch { return swept }
  for (const d of names) {
    const dir = join(root, d)
    // Only a team that says it is a self-test: a real team the person named 'Selftest …' has neither of these.
    // Teams made before the marker (selftest: true) match by name and goal, the way team selftest made them.
    const tj = readJson(join(dir, 'team.json'), null)
    if (!tj || !(tj.selftest === true || (tj.name === 'Self-test' && tj.goal === 'check the team machinery'))) continue
    const started = Date.parse(tj.started || '')
    if (!Number.isFinite(started) || t - started < maxAgeMs) continue
    const all = live(); if (!all) return swept // Herdr gave no answer: its terminals may still run, and without the folder nobody would find them again
    const terminals = all.filter((x) => x.state === 'live' && typeof x.name === 'string' && x.name.startsWith(d + '-')).map((x) => x.address)
    const temp = join(tmp, 'chatdeck-' + d)
    const rec = { team: d, ageMin: Math.round((t - started) / 60000), terminals, temp: existsSync(temp) ? temp : null }
    if (!dry) {
      if (terminals.map((a) => kill(a)).some((k) => k && k.code)) continue // one would not end: next time, while its folder still says what it is
      rmSync(temp, { recursive: true, force: true })
      rmSync(dir, { recursive: true, force: true })
    }
    swept.push(rec)
  }
  return swept
}
