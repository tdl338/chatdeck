#!/usr/bin/env node
// Waits for the 5-hour limit to reset, then starts the shift the person planned (specs/reset-shift.md, section 3).
//   node resetshift.mjs wait <plan>      the window opens this in a terminal of its own, so Herdr's window can be closed. Ctrl+C: it won't start.
// Cancel, Start now and Wait an hour change the plan's file, which is read every few seconds. That also makes a computer that wakes up start it.
import { join, dirname } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { events, standing, tally, limitsNow, runningFile, outcomeFile } from './nightstate.mjs'
import { readJson } from './store.mjs'
import { recover } from './nightshift.mjs'
import { request, profiles } from './nightdesk.mjs'
import { readPlan, imWaiting, takePlan, planned, lookQueue, writeQueue, endQueue, isCut, missed, finish, LATE } from './resetplan.mjs'
import { isMain } from './program.mjs'
import { clock } from './looks.mjs'

const HERE = dirname(fileURLToPath(import.meta.url)), MIN = 60000
/** What to do now: 'gone', 'wait', 'start' or 'late'. */
export function step(id, env = process.env, now = Date.now()) {
  const p = readPlan(env); if (p?.id !== id) return 'gone'
  if (now < p.at) return 'wait'
  if (now > p.at + LATE) return 'late'
  recover(env); return readJson(runningFile(env)) || lookQueue(env).queue ? 'wait' : 'start'
}
const periodEnd = (env, now) => { const five = limitsNow(env, now).five; return five && five.resets > now ? five.resets : now + 5 * 60 * MIN }
/** The request the shift starts from, or null (and the person is told). It ends before the 5-hour period does. */
export function begin(p, env = process.env, now = Date.now()) {
  const prof = profiles(env).find((x) => x.id === p.profile), ends = periodEnd(env, now)
  const r = request({ folder: p.repo, minutes: Math.min(prof?.minutes ?? 0, Math.floor((ends - now) / MIN) - 5), profile: p.profile, commands: p.commands, offLimits: p.offLimits, notes: p.notes, list: true, after: true }, env)
  if (!r.ok) { missed(p, 'The shift after the reset didn\'t start. ' + r.why, env); return null }
  return r
}
/** Several projects, one after another (section 3): one profile, whose time and limits they share. Each is a shift of its own. When the time or a limit is used up, or the person stops one, the rest don't start; a project that can't start doesn't hold up the others. */
export async function runAll(p, { env = process.env, say = console.log, start, stopped = () => false } = {}) {
  const prof = profiles(env).find((x) => x.id === p.profile), t0 = Date.now(), end = p.tonight ? p.end : Math.min(t0 + (prof?.minutes ?? 0) * MIN, periodEnd(env, t0) - 5 * MIN)
  const all = planned(p), items = all.map((x) => ({ repo: x.repo, name: x.name, state: 'next' })), save = () => writeQueue(p.id, items, env), used = { week: 0, five: 0 }, tenth = (x) => Math.round(x * 10) / 10
  let halt = prof ? null : 'That profile isn\'t there any more.'
  endQueue(env); save()
  for (const [i, x] of all.entries()) {
    const it = items[i], now = Date.now(), minutes = Math.floor((end - now) / MIN)
    halt ??= stopped() ? 'You stopped it.' : isCut(env) ? 'You chose to stop after the project before it.' : i && minutes < 10 ? 'The time was used up.' : null
    if (halt) { Object.assign(it, { state: 'left', why: halt }); save(); continue }
    const r = request({ folder: x.repo, minutes, until: p.until, profile: p.profile, commands: x.commands, offLimits: x.offLimits, notes: x.notes, list: true, after: !p.tonight, several: p.id, week: tenth(prof.week - used.week), five: prof.five == null || !p.tonight ? prof.five : tenth(prof.five - used.five) }, env)
    if (!r.ok) { Object.assign(it, { state: 'refused', why: r.why }); say(x.name + ' didn\'t start: ' + r.why); save(); continue }
    say('\nProject ' + (i + 1) + ' of ' + all.length + ': ' + x.name); Object.assign(it, { state: 'running', at: Date.now() }); save()
    await start(r.file)
    const o = readJson(outcomeFile(env)), dir = o?.dir, st = dir && standing(events(dir)), u = dir && readJson(join(dir, 'usage.json'))
    if (o?.state !== 'done') { Object.assign(it, { state: 'refused', why: o?.why || 'It broke off before it began.' }); halt = { limit: 'The limit was used up.', stopped: 'You stopped it.' }[o?.how] ?? null; save(); continue }
    Object.assign(it, { state: 'done', dir, why: st.ended?.why, ...tally(st) }); save()
    used.week += u?.used || 0; used.five += u?.five?.used || 0
    if (st.ended?.how === 'stopped') halt = 'You stopped it.'
    else if (st.ended?.how === 'limit' || prof.week - used.week < 1 || (prof.five != null && (p.tonight ? prof.five - used.five < 1 : u?.five?.p >= prof.five))) halt = 'The limit these projects share was used up.'
  }
  finish(items, env); return items
}
export async function waitFor(id, { env = process.env, say = console.log, every = 2000, start, stopped } = {}) {
  let p = readPlan(env); if (p?.id !== id) { say('It isn\'t waiting any more.'); return 'gone' }
  imWaiting(id, env); let told = null
  for (;;) {
    const x = step(id, env); p = readPlan(env) || p
    if (x === 'gone') { say('Cancelled. The shift won\'t start, and the list is kept.'); return x }
    if (x === 'late' || x === 'start') {
      p = takePlan(id, env); if (!p) continue
      if (x === 'late') { missed(p, 'The shift after the reset didn\'t start: its time was more than 2 hours ago. Your list is kept.', env); say('Too late to start. The list is kept.'); return x }
      if (p.then?.length || p.tonight) { await runAll(p, { env, say, start, stopped }); return x }
      const r = begin(p, env); if (!r) { say('It didn\'t start. Chatdeck says why.'); return 'refused' }
      await start(r.file); return x
    }
    if (told !== p.at) { told = p.at; say('Waiting to start a shift on ' + p.name + ' at ' + clock(p.at) + ', after your 5-hour limit resets. Leave the computer on.') }
    await new Promise((r) => setTimeout(r, every))
  }
}
if (isMain(import.meta.url)) {
  const [word, id] = process.argv.slice(2)
  if (word !== 'wait' || !id) { console.error('node resetshift.mjs wait <plan>'); process.exitCode = 1 }
  else { let child = null, asked = false; waitFor(id, { stopped: () => asked, start: (f) => new Promise((done) => {
    // Ctrl+C reaches both programs: the shift clocks out by itself, and this one waits for it. No other project starts after that.
    if (!child) for (const x of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) { try { process.on(x, () => { asked = true; if (x !== 'SIGINT') child.kill(x) }) } catch {} }
    const c = child = spawn(process.execPath, [join(HERE, 'nightshift.mjs'), 'start', '--request', f], { stdio: 'inherit' }); c.on('error', (e) => { console.error(e.message); done() }); c.on('close', (code) => { process.exitCode = code ?? 1; done() })
  }) }).catch((e) => { console.error(e.message); process.exitCode = 1 }) }
}
