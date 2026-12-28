#!/usr/bin/env node
// The Reports page's figures (specs/reports.md): what Claude Code used on this computer, by week and by project, by day and in Night Shifts, and
// what came of it. Read from Claude Code's own conversation files; nothing is sent anywhere. Claude Code deletes those files after a while, so
// the counts (numbers and ids only, no text) are kept in chatdeck-data/report for the weeks shown.
//   node report.mjs look                       the figures, as JSON
//   node report.mjs collect                    keeps the counts up to date; at most once in 20 hours
//   node report.mjs budget '{"key":…,"pct":20}'  a project's Weekly Budget, in percent of the weekly limit (null: none)
import { createReadStream, mkdirSync, readdirSync, statSync, existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { join, resolve, dirname, basename, relative, isAbsolute, sep } from 'node:path'
import { nightHome, events, standing } from './nightstate.mjs'
import { dataHome, readJson, writeJson } from './store.mjs'
import { writeWhole } from './safefile.mjs'
import { allShifts } from './nightmorning.mjs'
import { realPlace } from './nightguard.mjs'
import { projectOf } from './project.mjs'
import { limitReports, weekEnd, WEEK } from './limits.mjs'
import { usageCost } from './prices.mjs'
import { transcripts, addUse, tokensOf } from './usage.mjs'
import { completedTasks, archivedTasks } from './stats.mjs'
import { isMain, answer } from './program.mjs'

export const WEEKS = 8
const KEEP = (WEEKS + 1) * WEEK
const home = (env) => join(dataHome(env), 'report')
const ls = (d) => { try { return readdirSync(d, { withFileTypes: true }) } catch { return [] } }

// ---- the conversation files ----
/** One file: { cwd, rows: [[message id, time, model, input, output, cache read, cache write 5m, cache write 1h]] }. */
export async function readFile(f) {
  const by = new Map(); let cwd = null
  for await (const l of createInterface({ input: createReadStream(f, 'utf8'), crlfDelay: Infinity })) {
    if (cwd && !l.includes('"usage"')) continue
    let j; try { j = JSON.parse(l) } catch { continue }
    if (!cwd && typeof j.cwd === 'string') cwd = j.cwd
    addUse(by, j)
  }
  return { cwd, rows: [...by.values()] }
}

// ---- whose work it is ----
const keyOf = (p) => { const k = realPlace(p).replace(/\\/g, '/'); return process.platform === 'win32' ? k.toLowerCase() : k }
/** The project a folder belongs to: { key, name, shift?, task? }. A shift's folders count for its project, a second working copy for its main one. */
export function placeOf(cwd, env = process.env) {
  const nights = realPlace(nightHome(env)), rel = relative(nights, realPlace(cwd)), p = rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.split(sep) : []
  if (p[1] === 'shifts' && p[2]) {
    const dir = join(nights, p[0], 'shifts', p[2]), s = readJson(join(dir, 'shift.json')), task = /^task-(.+)$/.exec(p[3] || '')?.[1] || 'lead'
    return { ...(s?.repo ? { key: keyOf(s.repo), name: basename(s.repo) } : { key: p[0], name: p[0].replace(/-[0-9a-f]{6}$/, '') }), shift: keyOf(dir), task }
  }
  let at = resolve(cwd); while (!existsSync(at) && dirname(at) !== at) at = dirname(at) // a working copy that was removed since
  const repo = projectOf(at)?.repo ?? resolve(cwd)
  return { key: keyOf(repo), name: basename(repo) || repo }
}
/** Brings the kept counts up to date: only new and changed files are read. */
export async function collect(env = process.env, now = Date.now()) {
  const f = join(home(env), 'counts.json'), had = readJson(f), all = had?.v === 1 ? had : { v: 1, files: {} }, places = new Map(); let changed = false
  for (const p of transcripts(env)) {
    let st; try { st = statSync(p) } catch { continue }
    const m = Math.round(st.mtimeMs), old = all.files[p]; if (now - m > KEEP || (old && old.size === st.size && old.mtime === m)) continue
    let r; try { r = await readFile(p) } catch { continue }
    const cwd = old?.cwd || r.cwd; if (cwd && !old?.place && !places.has(cwd)) places.set(cwd, placeOf(cwd, env))
    all.files[p] = { size: st.size, mtime: m, cwd, place: old?.place || places.get(cwd) || null, rows: r.rows }; changed = true
  }
  for (const [p, x] of Object.entries(all.files)) { const rows = x.rows.filter((r) => now - r[1] <= KEEP); if (rows.length !== x.rows.length) { x.rows = rows; changed = true } if (!rows.length && now - x.mtime > KEEP) { delete all.files[p]; changed = true } }
  if (changed || !had) { mkdirSync(home(env), { recursive: true }); writeWhole(f, JSON.stringify(all)) }
  limitWeek(env, now); writeJson(join(home(env), 'at.json'), { at: now })
  return all
}

// ---- the weekly limit ----
/** The weeks as the limit counts them, newest last: [{ from, to, used }]. Without a known reset they begin on Monday. used: the highest use seen in that week, in percent, or null. */
export function limitWeek(env = process.env, now = Date.now()) {
  let best = null; const see = (at, p, resets) => { if (Number.isFinite(p) && Number.isFinite(resets) && at && (!best || at > best.at)) best = { at, p, resets: resets * 1000 } }
  const f = join(home(env), 'weeks.json'), kept = readJson(f, []), hour = 3600000
  const readings = []; const add = (at, p, r) => { see(at, p, r); if (Number.isFinite(p) && Number.isFinite(r)) readings.push([r * 1000, p]) }
  for (const j of limitReports(join(dataHome(env), 'sessions'))) { const w = j.rate_limits.seven_day; if (w) add(Date.parse(j.at), w.used_percentage, w.resets_at) }
  for (const p of ls(nightHome(env))) if (p.isDirectory()) for (const s of ls(join(nightHome(env), p.name, 'shifts'))) { const u = readJson(join(nightHome(env), p.name, 'shifts', s.name, 'usage.json')); if (u) add(Date.parse(u.at), u.p, u.resets) }
  let dirty = false
  for (const [r, p] of readings) { const k = kept.find((x) => Math.abs(x.to - r) < 6 * hour); if (!k) { if (now - r < KEEP) { kept.push({ to: r, p }); dirty = true } } else if (p > k.p) { k.p = p; dirty = true } }
  if (dirty) writeJson(f, kept.filter((x) => now - x.to < KEEP))
  const to = weekEnd(best?.resets, now)
  return Array.from({ length: WEEKS }, (_, i) => { const end = to - (WEEKS - 1 - i) * WEEK; return { from: end - WEEK, to: end, used: kept.find((x) => Math.abs(x.to - end) < 6 * hour)?.p ?? null } })
}

// ---- a shift: what it used and what came of it ----
/** use: { <task id or lead>: { cost, tokens } }. The Lead's part is shared out over the tasks by what their workers used. Work is kept, waiting (for the person's choice) or lost (parked, set aside or taken out again). */
export function shiftOf(s, review, evs, use) {
  const st = standing(evs), going = !st.ended, sum = (k) => Object.values(use).reduce((a, x) => a + x[k], 0), all = { cost: sum('cost'), tokens: sum('tokens') }
  const kept = review.state === 'kept' || review.state === 'some', open = going || review.state === 'waiting'
  const fate = (t) => (going ? 'waiting' : t.state !== 'done' ? 'lost' : open ? 'waiting' : kept && (!review.kept || review.kept.includes(t.title)) ? 'kept' : 'lost')
  const tasks = st.tasks.map((t) => ({ id: t.id, fate: fate(t), parked: t.state !== 'done' })), workers = tasks.reduce((a, t) => a + (use[t.id]?.cost || 0), 0), part = { kept: 0, waiting: 0, lost: 0 }
  if (workers) for (const t of tasks) part[t.fate] += (use[t.id]?.cost || 0) / workers; else part[going ? 'waiting' : tasks.find((t) => !t.parked)?.fate || 'lost'] = 1
  const n = (f) => tasks.filter(f).length
  return { dir: s.dir, name: s.night.name, at: s.start0, ended: going ? null : Date.parse(st.ended.at) || null, state: going ? 'running' : review.state, ...all, kept: n((t) => t.fate === 'kept'), waiting: n((t) => t.fate === 'waiting' && !t.parked), lost: n((t) => t.fate === 'lost' && !t.parked), parked: going ? 0 : n((t) => t.parked), part }
}

/** Everything the page shows. Costs are what the same use would cost at Anthropic's list prices. */
export async function look(env = process.env, now = Date.now()) {
  const { files } = await collect(env, now), weeks = limitWeek(env, now), budgets = readJson(join(home(env), 'budgets.json'), {}), at = (t) => weeks.findIndex((w) => t >= w.from && t < w.to)
  const out = weeks.map((w) => ({ ...w, projects: {} })), names = {}, seen = new Set(), use = {}, unpriced = new Set()
  const cell = (i, p) => { names[p.key] = p.name; return (out[i].projects[p.key] ??= { day: { cost: 0, tokens: 0 }, night: { cost: 0, tokens: 0 }, done: 0, back: 0 }) }
  for (const x of Object.values(files)) for (const r of x.rows) {
    if (seen.has(r[0])) continue; seen.add(r[0]) // a conversation that was split off another one repeats its messages
    const c = usageCost(r[2], { input: r[3], output: r[4], cacheRead: r[5], cacheWrite5: r[6], cacheWrite1h: r[7] }), n = tokensOf(r), p = x.place || { key: '?', name: 'Unknown folder' }; if (c == null && n) unpriced.add(r[2])
    if (p.shift) { const u = ((use[p.shift] ??= {})[p.task] ??= { cost: 0, tokens: 0 }); u.cost += c || 0; u.tokens += n }
    const i = at(r[1]); if (i < 0) continue
    const to = cell(i, p)[p.shift ? 'night' : 'day']; to.cost += c || 0; to.tokens += n
  }
  const shifts = []
  for (const { s, review } of allShifts(env)) { const i = at(s.start0); if (i < 0) continue; const p = { key: keyOf(s.repo), name: basename(s.repo) }, u = use[keyOf(s.dir)]; cell(i, p); shifts.push({ week: i, project: p.key, known: Boolean(u), ...shiftOf(s, review, events(s.dir), u || {}) }) }
  for (const d of ls(join(dataHome(env), 'teams'))) {
    if (!d.isDirectory()) continue
    const dir = join(dataHome(env), 'teams', d.name), cwd = readJson(join(dir, 'team.json'))?.cwd, b = readJson(join(dir, 'board.json')); if (!cwd || !b) continue
    let p = null; for (const t of completedTasks([...(b.tasks || []), ...archivedTasks(d.name)])) { const i = t.system ? -1 : at(t.doneAt); if (i < 0) continue; p ??= placeOf(cwd, env); const c = cell(i, p); c.done++; if (t.outcome === 'rejected') c.back++ }
  }
  return { ok: true, now, weeks: out, names, shifts, budgets, unpriced: [...unpriced] }
}
export function setBudget({ key, pct } = {}, env = process.env) {
  if (typeof key !== 'string' || !key || !(pct === null || (Number.isInteger(pct) && pct >= 1 && pct <= 100))) return { ok: false, why: 'A budget is a whole number from 1 to 100.' }
  const f = join(home(env), 'budgets.json'), b = readJson(f, {}); if (pct === null) delete b[key]; else b[key] = pct
  writeJson(f, b); return { ok: true, budgets: b }
}
if (isMain(import.meta.url)) answer(async (w, o) => {
    if (w === 'collect') { if (Date.now() - (readJson(join(home(process.env), 'at.json'))?.at || 0) > 20 * 3600000) await collect(); return { ok: true } }
    return w === 'look' ? look() : w === 'budget' ? setBudget(o) : { ok: false, why: 'Unknown word.' }
  })
