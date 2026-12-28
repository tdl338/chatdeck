// A shift that waits for the 5-hour limit to reset (specs/reset-shift.md, section 3). One at a time, in night-shift/reset-plan.json. The window writes it
// (nightdesk.mjs); bin/resetshift.mjs waits in a terminal of its own and starts it.
// { id, repo, name, profile, commands, offLimits, notes, resets: ms, at: ms, made: ms }   the waiting program: reset-waiter.json { id, pid, boot }
// Several projects, one after another: then: [{ repo, name, commands, offLimits, notes }], in the person's order, all with the one profile. With
// tonight: true it starts at once and ends at `end` at the latest. While they run, queue.json says how far it is: { id, pid, boot, items: [{ repo,
// name, state: 'next' | 'running' | 'done' | 'refused' | 'left', why, dir, done, parked }] }; queue-cut means: no other project after this one.
import { rmSync, renameSync, mkdirSync, existsSync, writeFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { uptime } from 'node:os'
import { randomUUID } from 'node:crypto'
import { nightHome, tellOutcome } from './nightstate.mjs'
import { alive } from './program.mjs'
import { readJson, writeJson } from './store.mjs'
import { startAfter } from './profiles.mjs'

const MIN = 60000, HOUR = 60 * MIN
/** How long after its time it may still start, when the computer slept or another shift was running. */
export const LATE = 2 * HOUR
const file = (env) => join(nightHome(env), 'reset-plan.json'), waiterFile = (env) => join(nightHome(env), 'reset-waiter.json')
const boot = () => Math.round(Date.now() - uptime() * 1000)

export const readPlan = (env = process.env) => { const p = readJson(file(env)); return p?.id && p.repo && Number.isFinite(p.at) && Number.isFinite(p.resets) ? p : null }
/** Whether "Wait an hour" is still possible: later than that, the shift would run into the next 5-hour period. */
export const canWait = (p) => p.at + HOUR <= p.resets + 3 * HOUR
export function makePlan(o, env = process.env, now = Date.now()) {
  const one = (x) => ({ repo: x.repo, name: basename(x.repo), commands: x.commands, offLimits: x.offLimits, notes: x.notes })
  const p = { id: randomUUID().slice(0, 8), ...one(o), profile: o.profile, ...(o.then?.length ? { then: o.then.map(one) } : {}), ...(o.tonight ? { tonight: true, end: o.end, until: o.until, resets: now, at: now } : { resets: o.resets, at: startAfter(o.resets) }), made: now }
  writeJson(file(env), p); return p
}
/** What the person chose: 'now', 'later' (an hour) or 'cancel'. It is for the plan they saw. */
export function changePlan(id, word, env = process.env, now = Date.now()) {
  const p = readPlan(env); if (!p || p.id !== id) return { ok: false, why: 'It isn\'t waiting any more.' }
  if (word === 'cancel') { rmSync(file(env), { force: true }); return { ok: true } }
  if (word === 'now') { if (now < p.resets) return { ok: false, why: 'Your limit hasn\'t reset yet.' }; p.at = Math.min(p.at, now) }
  else if (word === 'later') { if (!canWait(p)) return { ok: false, why: 'Later than this, it would run into the next 5-hour period.' }; p.at += HOUR } else return { ok: false, why: 'Unknown word.' }
  writeJson(file(env), p); return { ok: true, plan: p }
}
/** The waiting program says who it is, so a restart of the computer can be told from a wait. */
export const imWaiting = (id, env = process.env) => writeJson(waiterFile(env), { id, pid: process.pid, boot: boot() })
/** Takes the plan, so it starts once and a Cancel after this finds nothing. null when it was cancelled. */
export function takePlan(id, env = process.env) {
  const p = readPlan(env); if (p?.id !== id) return null
  const to = file(env) + '.' + process.pid + '.taken'; try { renameSync(file(env), to) } catch { return null }
  const got = readJson(to); rmSync(to, { force: true }); return got?.id === id ? got : null
}
/** The projects of a plan, in order. */
export const planned = (p) => [{ repo: p.repo, name: p.name, commands: p.commands, offLimits: p.offLimits, notes: p.notes }, ...(p.then || [])]

// ---- several projects that are being worked through ----
const queueFile = (env) => join(nightHome(env), 'queue.json'), cutFile = (env) => join(nightHome(env), 'queue-cut')
export const writeQueue = (id, items, env = process.env) => writeJson(queueFile(env), { id, pid: process.pid, boot: boot(), items })
export const endQueue = (env = process.env) => { for (const f of [queueFile(env), cutFile(env)]) rmSync(f, { force: true }) }
/** { queue: what is being worked through, or null, lost: one whose program is gone (its terminal was closed, the computer restarted) }. */
export function lookQueue(env = process.env) {
  const q = readJson(queueFile(env)); if (!Array.isArray(q?.items)) return { queue: null, lost: null }
  return alive(q.pid) && Math.abs(boot() - q.boot) < 5 * MIN ? { queue: { ...q, cut: isCut(env) }, lost: null } : { queue: null, lost: q }
}
/** All of them are through: the window shows how each one went. */
export function finish(items, env = process.env) { tellOutcome(env, { state: 'all', items }); endQueue(env) }
/** One didn't start: the window shows why, next to the list, which is kept. p: a plan. */
export const missed = (p, why, env = process.env) => tellOutcome(env, { state: 'refused', project: p.name, list: p.repo, why })
export const isCut = (env = process.env) => existsSync(cutFile(env))
export function cutQueue(id, env = process.env) { if (lookQueue(env).queue?.id !== id) return { ok: false, why: 'It isn\'t running any more.' }; writeFileSync(cutFile(env), ''); return { ok: true } }
/** The plan, unless nothing waits for it any more (the computer restarted, its terminal was closed): then it is taken away and { lost } says so. */
export function lookPlan(env = process.env, now = Date.now()) {
  const p = readPlan(env); if (!p) return { plan: null, lost: null }
  const w = readJson(waiterFile(env)), there = w?.id === p.id ? alive(w.pid) && Math.abs(boot() - w.boot) < 5 * MIN : now - p.made < MIN
  if (there) return { plan: p, lost: null }
  return { plan: null, lost: takePlan(p.id, env) }
}
