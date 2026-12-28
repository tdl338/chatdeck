// What Night View shows (specs/night-view.md), worked out from a shift's records. Titles and plain words only: no code, no file names.
import { join } from 'node:path'
import { events, standing, limitsNow, runningFile } from './nightstate.mjs'
import { alive } from './program.mjs'
import { readJson, writeJson } from './store.mjs'

const LEAD = { assign: 'Handing out a task', accept: 'Testing finished work', sendback: 'Sending work back', park: 'Parking a task', decision: 'Noting a decision', finish: 'Wrapping up', closing: 'Writing the briefing', status: 'Checking on the workers', report: 'Reporting to the Lead', stuck: 'Asking the Lead for help' }
/** One step of an agent in plain words. */
export function stepWords(tool, input = {}, s = {}) {
  if (tool === 'Bash') {
    const c = String(input.command || ''), word = /nightlead\.mjs["']?\s+(\w+)/.exec(c)?.[1]; if (word) return LEAD[word] || 'Working'
    const own = (s.commands || []).find((x) => c.includes(x)); if (own) return /test/i.test(own) ? 'Running the tests' : 'Running a check'
    if (/\bgit\s+(add|commit)\b/.test(c)) return 'Saving its work'
    return /\bgit\s/.test(c) ? 'Looking at the changes' : 'Looking around the project'
  }
  if (/^(Read|Grep|Glob|LS)$/.test(tool)) return 'Reading the project'
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool)) { const f = (x) => String(x || '').replace(/\\/g, '/').toLowerCase(); return s.scratch && f(input.file_path).startsWith(f(s.scratch) + '/') ? 'Writing notes' : 'Editing a file' }
  return /^Web/.test(tool) ? 'Reading on the internet' : 'Working'
}
/** Keeps <shift>/now.json: what each running agent does this moment. It is only for show, so trouble writing it never matters. */
export function stepKeeper(dir) {
  const now = {}, save = () => { try { writeJson(join(dir, 'now.json'), now) } catch {} }
  const put = (who, text) => { if (now[who] === text) return; if (text) now[who] = text; else delete now[who]; save() }
  // The last step stays up while the agent thinks about what came of it: that says more than "Thinking" would.
  return { begin: (who) => put(who, 'Thinking'), end: (who) => put(who, null), hear: (who, s) => (e) => {
    const c = e.type === 'assistant' && Array.isArray(e.message?.content) ? e.message.content.filter((x) => x.type === 'tool_use').at(-1) : null; if (c) put(who, stepWords(c.name, c.input, s))
  } }
}
const PASSES = new Set(['assign', 'report', 'stuck', 'sendback', 'accept', 'park'])
/** Which place each task has: a new task takes the first free one. A task parked without a worker has none. */
export function seats(evs, workers) {
  const all = Array.from({ length: workers }, () => ({ task: null, passes: 0, last: 0 }))
  for (const e of evs) {
    if (!PASSES.has(e.kind)) continue
    if (e.kind === 'assign') { const free = all.find((x) => !x.task); if (free) free.task = e.id }
    const at = all.find((x) => x.task === e.id); if (!at) continue
    at.passes++; at.last = Date.parse(e.at) || 0; if (e.kind === 'accept' || e.kind === 'park') at.task = null
  }
  return all
}
/** The two meters: how full each limit is, how much it went up since the shift began, and where the shift stops (percent of the whole limit; null: no limit). */
export function meters(s, u, week = null) {
  const cap = s.cap || {}, one = (x, c, whole) => (Number.isFinite(x?.p) ? { p: Math.round(x.p), up: Number.isFinite(x.used) ? Math.round(x.used) : null, stop: c == null || !Number.isFinite(x.used) ? null : Math.min(100, Math.round(whole ? c : x.p - x.used + c)) } : null)
  return { five: one(u?.five, cap.five, s.after === true), week: one(u, cap.week) || one({ p: week }) }
}
export function look(s, evs, steps = {}, week = null, usage = null) {
  const st = standing(evs), by = (x) => st.tasks.filter((t) => t.state === x), over = Boolean(st.ended), models = s.models || {}
  const done = by('done'), parked = by('parked'), open = st.open
  return {
    dir: s.dir, end: s.end, phase: over ? 'over' : st.phase === 'closing' ? 'closing' : st.checks.start ? 'work' : 'starting', done: done.length, working: open.length, parked: parked.length, week: Number.isFinite(week) ? Math.round(week) : null, meters: meters(s, usage, week),
    why: over ? st.ended.why : null, broke: st.ended?.how === 'broke', lead: { model: models.lead || 'opus', busy: !over && Boolean(steps.lead), step: over ? null : steps.lead || null },
    workers: seats(evs, s.workers).map((x, i) => { const t = over ? null : open.find((y) => y.id === x.task); return { name: 'worker ' + (i + 1), model: models.worker || 'sonnet', state: !t ? 'free' : t.state === 'working' ? 'working' : 'review', title: t?.title || null, step: t?.state === 'working' ? steps[t.id] || 'Starting' : t ? 'Waiting for the lead' : null, passes: x.passes, last: x.last } }),
    ticker: [...open.map((t) => ({ kind: 'now', title: t.title })), ...done.slice(-6).reverse().map((t) => ({ kind: 'done', title: t.title })), ...parked.slice(-4).reverse().map((t) => ({ kind: 'parked', title: t.title }))],
  }
}
export function viewOf(dir, env = process.env) {
  const s = dir && readJson(join(dir, 'shift.json')), u = dir && readJson(join(dir, 'usage.json')); return s?.night ? look({ ...s, dir }, events(dir), readJson(join(dir, 'now.json')) || {}, u?.p ?? limitsNow(env).week?.p, u) : null
}
/** The shift that runs now, or null. It only reads: one whose program is gone is 'cut', and finishing its papers is for nightshift.mjs recover. */
export function shiftNow(env = process.env) {
  const r = readJson(runningFile(env)); if (!r) return null
  return !alive(r.pid) ? { phase: 'cut' } : (r.dir && viewOf(r.dir, env)) || { phase: 'starting' }
}
