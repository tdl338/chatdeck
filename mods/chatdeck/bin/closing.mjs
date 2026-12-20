// B10: closing idle members by judgement, not a timer. A member with a reason to stay is never a candidate (hard keeps, in code);
// of the rest, clear closes are settled in code and unclear ones go to the lead as one batched line with a countdown.
// Closing is `team stop` (ended record B3 + snapshot B2), so it loses nothing: `team resume <name>` brings the member back.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readJson, writeJson, teamFile } from './teamkit.mjs'
import { isDirty } from './wip.mjs'
import { taskOverlap } from './jev.mjs'

const MIN = 60000
export const CLOSE = { idle: 60 * MIN, clear: 6 * 60 * MIN, grace: 30 * MIN }   // candidate after 1 h idle; a clear close after 6 h; the countdown is 30 min
const git = (cwd, args) => { const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }); return { code: r.status, out: (r.stdout || '').trim() } }

// ---- keeps: `team keep <member> "<why>" [--until T<n>|<time>]` -----------------------------------------------------
export const keepsOf = (id) => readJson(teamFile(id, 'keeps.json'), {})
export function addKeep(id, member, why, until, by) {
  const all = keepsOf(id)
  let u = null
  if (until) {
    const task = /^T\d+$/i.exec(String(until).trim())
    if (task) u = { task: task[0].toUpperCase() }
    else { const m = /^(\d+)\s*(m|min|h|d)$/i.exec(String(until).trim()); const at = m ? Date.now() + Number(m[1]) * ({ m: MIN, min: MIN, h: 60 * MIN, d: 1440 * MIN }[m[2].toLowerCase()]) : Date.parse(String(until)); if (!Number.isFinite(at)) throw new Error('--until must be a task (T12), a duration (2h) or a time'); u = { at: new Date(at).toISOString() } }
  }
  all[member] = { why: String(why || '').trim(), until: u, by: by || 'lead', at: new Date().toISOString() }
  writeJson(teamFile(id, 'keeps.json'), all)
  return all[member]
}
export function dropKeep(id, member) { const all = keepsOf(id); const had = all[member]; delete all[member]; writeJson(teamFile(id, 'keeps.json'), all); return had || null }
/** A keep holds until its condition lapses: the task it names is done, or its time has passed. No condition: until it is dropped. */
export function keepHolds(k, tasks, t = Date.now()) {
  if (!k) return false
  if (k.until && k.until.task) { const x = (tasks || []).find((y) => y.id === k.until.task); return !(x && x.status === 'done') }
  if (k.until && k.until.at) return Date.parse(k.until.at) > t
  return true
}

// ---- hard keeps: any one makes a member never a candidate ------------------------------------------------------------
/** ctx: { name, tasks, reqs (open requests), questions (open), keeps, cwd, refs: [commit ids that count as installed or merged], t }. Returns the reasons (empty: no hard keep). */
export function hardKeeps(ctx) {
  const why = [], { name, tasks = [], reqs = [], questions = [], keeps = {}, cwd, refs = [], t = Date.now() } = ctx
  const mine = tasks.filter((x) => x.owner === name && ['doing', 'review', 'blocked'].includes(x.status))
  if (mine.length) why.push('has ' + mine.map((x) => x.id + ' in ' + x.status).join(', '))
  const k = keeps[name]; if (keepHolds(k, tasks, t)) why.push('kept by the lead' + (k.why ? ': ' + k.why : ''))
  const owes = reqs.filter((x) => x.to === name); if (owes.length) why.push('owes an answer to ' + owes.map((x) => x.id).join(', '))
  const asked = questions.filter((q) => q.from === name || q.by === name); if (asked.length) why.push('has an open question to the person (' + asked.map((q) => q.id).join(', ') + ')')
  if (cwd && existsSync(cwd)) {
    try { if (isDirty(cwd)) why.push('has uncommitted work') } catch {}
    // commits that are in no install and no merge: the branch head is not an ancestor of any ref given
    const head = git(cwd, ['rev-parse', 'HEAD'])
    if (head.code === 0 && head.out && !refs.some((r) => r && git(cwd, ['merge-base', '--is-ancestor', head.out, r]).code === 0)) {
      const mainRef = ['origin/main', 'main', 'master'].find((r) => git(cwd, ['rev-parse', '--verify', '--quiet', r]).code === 0)
      const ahead = mainRef ? Number(git(cwd, ['rev-list', '--count', mainRef + '..HEAD']).out) || 0 : 0
      if (ahead > 0) why.push(ahead + ' commit' + (ahead === 1 ? '' : 's') + ' in no install or merge')
    }
  }
  return why
}

// ---- the judgement ---------------------------------------------------------------------------------------------------
/** How much the member's earlier work overlaps what is pending: the files it finished tasks with against the text of todo/unowned tasks. */
export function relevance(name, tasks) {
  const files = new Set()
  for (const x of tasks) if (x.owner === name && x.status === 'done' && x.done && Array.isArray(x.done.files)) for (const f of x.done.files) files.add(f)
  if (!files.size) return { files: 0, hits: [] }
  const hits = []
  for (const x of tasks) {
    if (x.status !== 'todo' && !(x.status === 'doing' && x.owner !== name)) continue
    const text = [x.title, x.brief, ...(x.context || [])].filter(Boolean).join(' ')
    const ov = taskOverlap([...files], text); if (ov) hits.push({ task: x.id, overlap: ov })
  }
  return { files: files.size, hits }
}
/** Judge one idle member. Returns { verdict: 'keep'|'close'|'ask'|'wait', why, ... }. idleMs: how long it has been idle. */
export function judge(ctx, idleMs) {
  const hard = hardKeeps(ctx); if (hard.length) return { verdict: 'keep', why: hard.join('; ') }
  if (idleMs < CLOSE.idle) return { verdict: 'wait', why: 'idle only ' + Math.round(idleMs / MIN) + ' min' }
  const rel = relevance(ctx.name, ctx.tasks || [])
  const last = (ctx.tasks || []).filter((x) => x.owner === ctx.name && x.status === 'done').sort((a, b) => String(b.updated).localeCompare(String(a.updated)))[0]
  const base = { idleMin: Math.round(idleMs / MIN), last: last ? last.id : null, hits: rel.hits }
  if (rel.hits.length) return { verdict: 'ask', ...base, why: 'pending ' + rel.hits.map((h) => h.task).join(', ') + ' touches ' + rel.hits[0].overlap + ' file' + (rel.hits[0].overlap === 1 ? '' : 's') + ' it worked on' }
  if (idleMs >= CLOSE.clear) return { verdict: 'close', ...base, why: 'idle ' + Math.round(idleMs / 60 / MIN * 10) / 10 + ' h and nothing pending touches its work' }
  return { verdict: 'ask', ...base, why: 'nothing pending touches its work' }
}
/** The one batched line for the lead. cands: [{ name, idleMin, last, why }], leftMin: minutes until the rest close. */
export function candidateLine(cands, leftMin) {
  return 'Close candidates: ' + cands.map((c) => c.name + ' (idle ' + (c.idleMin >= 120 ? Math.round(c.idleMin / 6) / 10 + 'h' : c.idleMin + ' min') + (c.last ? ', last ' + c.last : '') + ', ' + c.why + '; resumable)').join('; ') + (leftMin == null ? '. Idle closing is off: nothing closes by itself. Close one with team stop <member> (team resume brings it back); team heal set idle_close=on turns closing on.' : '. Keep any with team keep <member> "<why>"; the rest close in ' + leftMin + ' min.')
}

// T132: is idle closing on for this team? The team's own team.json idle_close (true/false) wins; a team that never chose follows the global heal setting.
// On: the watchdog closes by itself after the countdown and does NOT message the lead about candidates; the closes are folded into the next message the lead gets anyway.
export const idleCloseOf = (info, globalOn = false) => { const v = info && info.idle_close; return { on: typeof v === 'boolean' ? v : Boolean(globalOn), own: typeof v === 'boolean' } }
/** The one line that carries closes into a lead message ("closed idle: x (idle 70 min), y ..."), or '' when there are none. */
export const closedLine = (list) => (list && list.length) ? 'Closed idle by the watchdog: ' + list.map((c) => c.name + ' (idle ' + c.idleMin + ' min; team resume ' + c.name + ')').join(', ') + '.' : ''
/** Put the line inside a lead message: before the closing </team-message> tag when there is one, else after it. */
export const foldClosed = (text, line) => { if (!line) return text; const i = String(text).lastIndexOf('</team-message>'); return i < 0 ? text + '\n\n' + line : text.slice(0, i) + ' ' + line + text.slice(i) }
