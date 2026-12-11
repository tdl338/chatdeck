// Shared by team.mjs and watchdog.mjs: a team's files (task board, questions for the person, held
// commands, FYIs), the usage limits, and the permission rules proposed from what members ran.
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, renameSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'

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
export const watchdogCode = () => codeStamp(['watchdog.mjs', 'teamkit.mjs'])
// Everything the helper (helper.mjs) loads: when any of it changes, the helper starts again on the new code.
export const HELPER_FILES = ['helper.mjs', 'helperjobs.mjs', 'helperworker.mjs', 'helperhooks.mjs', 'teamkit.mjs', 'transcript.mjs', 'unhandled.mjs', 'history.mjs', 'running.mjs', 'taskgate.mjs', 'gaterules.mjs', 'statusline.mjs']
export const helperCode = () => codeStamp(HELPER_FILES)

export function hc(args) {
  const r = spawnSync('hc', args, { encoding: 'utf8' })
  return { code: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' }
}
export const hcJson = (args) => { const r = hc([...args, '--json']); try { return JSON.parse(r.stdout) } catch { return null } }
export const labelsOf = (t) => (t && (t.labels || (t.terminal && t.terminal.labels))) || {}

export function readJson(path, fallback) { try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return fallback } }
// Written whole to a side file first, so a reader never sees half a file.
export function writeJson(path, v) { mkdirSync(dirname(path), { recursive: true }); const tmp = path + '.tmp'; writeFileSync(tmp, JSON.stringify(v, null, 2)); renameSync(tmp, path) }
export const teamFile = (id, name) => join(dirOf(id), name)
export function appendLog(id, entry) { mkdirSync(dirOf(id), { recursive: true }); appendFileSync(join(dirOf(id), 'log.jsonl'), JSON.stringify({ t: now(), ...entry }) + '\n') }
export function readLog(id) { try { return readFileSync(join(dirOf(id), 'log.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch { return [] } }
export const teamInfo = (id) => readJson(join(dirOf(id), 'team.json'), null)

// ---- Usage limits ----------------------------------------------------------------------------
// Claude Code reports them in the status-line JSON, which Chatdeck's bridge saves per terminal.
const span = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 1440 ? Math.floor(m / 1440) + 'd ' + Math.floor((m % 1440) / 60) + 'h' : m >= 60 ? Math.floor(m / 60) + 'h ' + (m % 60) + 'm' : m + 'm' }
export function latestLimits() {
  let best = null, bestAt = 0
  let files = []; try { files = readdirSync(SESSIONS).filter((f) => f.endsWith('.json')) } catch {}
  for (const f of files) {
    const p = join(SESSIONS, f)
    let mt = 0; try { mt = statSync(p).mtimeMs } catch { continue }
    if (mt <= bestAt) continue
    const j = readJson(p, null)
    if (j && j.rate_limits) { best = j.rate_limits; bestAt = mt }
  }
  return best ? { limits: best, seenAt: new Date(bestAt).toISOString() } : null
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
export function addHold(id, h) { const all = holdsOf(id); const n = all.reduce((m, x) => Math.max(m, Number(String(x.id).slice(1)) || 0), 0) + 1; const rec = { id: 'H' + n, status: 'held', at: now(), ...h }; all.push(rec); writeJson(teamFile(id, 'holds.json'), all); return rec }
export function updateHold(id, hid, patch) { const all = holdsOf(id); const i = all.findIndex((x) => x.id === hid); if (i < 0) return null; all[i] = { ...all[i], ...patch }; writeJson(teamFile(id, 'holds.json'), all); return all[i] }

// ---- FYIs: no reply needed, so they ride along with the recipient's next real message ---------
export const fyisOf = (id) => readJson(teamFile(id, 'fyi.json'), [])
export function addFyi(id, f) { const all = fyisOf(id); all.push({ at: now(), ...f }); writeJson(teamFile(id, 'fyi.json'), all) }
export function takeFyis(id, to) { const all = fyisOf(id); const mine = all.filter((f) => f.to === to); if (mine.length) writeJson(teamFile(id, 'fyi.json'), all.filter((f) => f.to !== to)); return mine }
export const fyiBlock = (list) => list.length ? '<team-fyi>For your information, no reply needed:\n' + list.map((f) => '- from ' + f.from + ': ' + f.text).join('\n') + '</team-fyi>' : ''

// ---- Routine reports held for an idle lead -----------------------------------------------------
// A result or "task done" that asks nothing of the lead waits a few minutes and goes out with the next ones: each
// wake of the lead re-reads its whole conversation, so several reports in one turn cost one read instead of several.
export const heldReportsOf = (id) => readJson(teamFile(id, 'held-reports.json'), [])
export function addHeldReport(id, r) { const all = heldReportsOf(id); all.push({ at: now(), ...r }); writeJson(teamFile(id, 'held-reports.json'), all) }
export function takeHeldReports(id) { const all = heldReportsOf(id); if (all.length) writeJson(teamFile(id, 'held-reports.json'), []); return all }
// What makes a report urgent: a question, a blocker, an error, or something the lead must decide or hand out.
export const URGENT_REPORT = /\?|\b(blocked|stuck|can'?t|cannot|unable|needs? (a |an |your |the )?(task|decision|answer|input|help|review|you)|decide|urgent|error|fail(ed|ing|s)?|broken|conflict|wrong)\b/i
export const isRoutineReport = (text) => !URGENT_REPORT.test(String(text || ''))
export const REPORT_HOLD_MS = (Number(process.env.CHATDECK_REPORT_HOLD_MIN) || 5) * 60000

// ---- Questions only the person can answer, collected by the lead ------------------------------
export const questionsOf = (id) => readJson(teamFile(id, 'questions.json'), [])
export function addQuestion(id, q) { const all = questionsOf(id); const n = all.reduce((m, x) => Math.max(m, Number(String(x.id).slice(1)) || 0), 0) + 1; const rec = { id: 'Q' + n, status: 'open', at: now(), ...q }; all.push(rec); writeJson(teamFile(id, 'questions.json'), all); return rec }
export function updateQuestion(id, qid, patch) { const all = questionsOf(id); const i = all.findIndex((x) => x.id.toLowerCase() === String(qid).toLowerCase()); if (i < 0) return null; all[i] = { ...all[i], ...patch }; writeJson(teamFile(id, 'questions.json'), all); return all[i] }
/** Reversible questions whose deadline passed unanswered take their default: marked 'defaulted' with the default as the answer. Returns them. Irreversible ones stay open (see overdueQuestions). */
export function sweepQuestions(id, t = Date.now()) {
  const done = []
  for (const q of questionsOf(id)) if (q.status === 'open' && q.reversible === true && q.deadline && Date.parse(q.deadline) <= t && q.default) {
    done.push(updateQuestion(id, q.id, { status: 'defaulted', answer: q.default, answeredAt: now(), defaulted: true, told: false }))
    appendLog(id, { kind: 'answer', from: 'default', to: 'lead', text: q.id + ': no answer by the deadline, default "' + q.default + '" (reversible)', question: q.id, defaulted: true })
  }
  return done
}
/** Defaulted questions the lead has not been told about yet (told is set once the message went out), so a failed send is tried again. */
export const untoldDefaults = (id) => questionsOf(id).filter((q) => q.status === 'defaulted' && q.told === false)
export const overdueQuestions = (id, t = Date.now()) => questionsOf(id).filter((q) => q.status === 'open' && q.deadline && Date.parse(q.deadline) <= t && q.reversible !== true)

// ---- Requests: a message that expects an answer back, numbered R1, R2... -------------------------
// The sender adds --expect; the answer comes with --re <id> (or is matched when it is the only open one).
export const requestsOf = (id) => readJson(teamFile(id, 'requests.json'), [])
export function addRequest(id, r) { const all = requestsOf(id); const n = all.reduce((m, x) => Math.max(m, Number(String(x.id).slice(1)) || 0), 0) + 1; const rec = { id: 'R' + n, status: 'open', at: now(), ...r }; all.push(rec); writeJson(teamFile(id, 'requests.json'), all); return rec }
export function closeRequest(id, rid, patch) { const all = requestsOf(id); const r = all.find((x) => x.id.toLowerCase() === String(rid).toLowerCase()); if (!r) return null; Object.assign(r, { status: 'answered', answeredAt: now() }, patch); writeJson(teamFile(id, 'requests.json'), all); return r }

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
export function addTask(id, t, by) {
  const b = boardOf(id); const n = b.tasks.reduce((m, x) => Math.max(m, Number(String(x.id).slice(1)) || 0), 0) + 1
  const rec = { id: 'T' + n, title: t.title, notes: t.notes || '', status: t.owner ? 'todo' : 'todo', owner: t.owner || null, after: t.after || null, by, created: now(), updated: now(), history: [{ t: now(), by, what: 'added' + (t.owner ? ' for ' + t.owner : '') }] }
  b.tasks.push(rec); saveBoard(id, b); return rec
}
export function changeTask(id, tid, patch, by, what) {
  const b = boardOf(id); const t = b.tasks.find((x) => x.id.toLowerCase() === String(tid).toLowerCase())
  if (!t) return null
  Object.assign(t, patch, { updated: now() }); t.history = [...(t.history || []), { t: now(), by, what }].slice(-30)
  saveBoard(id, b); return t
}
// Open work a member could pick up: its own first, then unassigned, oldest first; a task waits for the one it comes after.
// Board order: the lead's order (team task order) first, then oldest first.
export const byRank = (a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || (Number(String(a.id).slice(1)) || 0) - (Number(String(b.id).slice(1)) || 0)
// team task order T10 T17 T19: these tasks come first, in this order; tasks ordered before keep their order after them.
export function orderTasks(id, ids, by) {
  const b = boardOf(id); const want = ids.map((x) => String(x).toUpperCase())
  const missing = want.filter((x) => !b.tasks.some((t) => t.id === x)); if (missing.length) return { missing }
  for (const t of b.tasks) if (t.rank != null && !want.includes(t.id)) t.rank += want.length
  want.forEach((x, i) => { const t = b.tasks.find((y) => y.id === x); t.rank = i + 1; t.history = [...(t.history || []), { t: now(), by, what: 'ordered ' + (i + 1) + ' of ' + want.length }].slice(-30) })
  saveBoard(id, b); return { order: [...b.tasks].sort(byRank).filter((t) => t.status !== 'done').map((t) => t.id) }
}
export function nextTaskFor(id, name) {
  const b = boardOf(id); const done = new Set(b.tasks.filter((t) => t.status === 'done').map((t) => t.id))
  const ready = b.tasks.filter((t) => t.status === 'todo' && (!t.after || done.has(t.after))).sort(byRank)
  return ready.find((t) => t.owner === name) || ready.find((t) => !t.owner) || null
}

// ---- Permissions: rules proposed from the commands members actually ran -----------------------
const RISKY = /^(rm|del|rmdir|rd|remove-item|format|mkfs|dd|sudo|chmod|chown|curl|wget|invoke-webrequest|iwr|invoke-restmethod|irm|ssh|scp|kill|taskkill|stop-process|shutdown|reg|set-executionpolicy|powershell|pwsh|cmd|bash|sh)\b|^git (push|reset|clean|rebase|checkout|restore|branch -D|tag -d)|^npm (publish|unpublish)|^gh (repo delete|release|pr merge)/i
const SAFE = /^(ls|dir|cat|type|head|tail|wc|rg|grep|find|echo|pwd|cd|which|where|get-childitem|get-content|test-path|sort|uniq|diff|stat|date)\b|^git (status|diff|log|show|blame|ls-files|rev-parse|branch$)|^node --check|^hc (ls|get|read|wait)|^team\b|^node \S*team\.mjs$|^npx (tsc|eslint|prettier --check)/i
const TWO = /^(npm|npx|pnpm|yarn|git|node|hc|team|expo|eas|gh|python|py|pip|cargo|go|dotnet|deno|bun)$/i
export function prefixOf(cmd) {
  const c = String(cmd || '').trim().replace(/^(?:cd\s+[^&;|]+(?:&&|;)\s*)+/, '').split(/\s*(?:&&|\|\||;|\|)\s*/)[0].trim()
  if (!c || /^[\$({]/.test(c)) return null
  const w = c.split(/\s+/).map((x) => x.replace(/^['"]|['"]$/g, ''))
  if (w[0].includes('/') || w[0].includes('\\')) return null
  return TWO.test(w[0]) && w[1] && !w[1].startsWith('-') ? w[0] + ' ' + w[1] : w[0]
}
export const riskOf = (prefix) => RISKY.test(prefix) ? 'high' : SAFE.test(prefix) ? 'low' : 'medium'
export const settingsPathOf = (info) => join(info.cwd, '.claude', 'settings.local.json')
export function appliedRules(info) { const s = readJson(settingsPathOf(info), {}); return (s.permissions && s.permissions.allow) || [] }
export function setRules(info, add, remove) {
  const p = settingsPathOf(info); const s = readJson(p, {})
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
  const all = [...seen.values()].map((r) => ({ ...r, risk: riskOf(r.prefix), applied: applied.has(r.rule) }))
  const keep = all.filter((r) => r.count >= 3 || r.denied).sort((a, b) => (b.denied - a.denied) || (b.count - a.count)).slice(0, 60)
  keep.rare = all.length - keep.length
  return keep
}
