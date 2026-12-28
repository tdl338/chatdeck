#!/usr/bin/env node
// What the Night Shift window in Chatdeck asks for: node nightdesk.mjs <word> [json]. Always answers with one line of JSON. The shift itself is started by
// the window in a terminal of its own (nightshift.mjs start --request <file>), so it goes on when the window or Chatdeck closes.
import { readFileSync, existsSync, mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { join, resolve, basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import { git, mainBranch, waitingNights } from './nightrepo.mjs'
import { badApproval } from './nightguard.mjs'
import { nightHome, projectHome, events, standing, tally, limitsNow, weekFull, docOf, runningFile, tellOutcome, outcomeFile, settingsOf, saveSettings } from './nightstate.mjs'
import { readJson, writeJson } from './store.mjs'
import { suggestCommands, recover, WAITING_MAX } from './nightshift.mjs'
import { FIRST_PROFILES, profileTrouble, cleanProfile, freeName, NOTICE } from './profiles.mjs'
import { statusText } from './nightlead.mjs'
import { viewOf, shiftNow } from './nightview.mjs'
import { askFor, lookList, approve, approvedList, readList } from './resetlist.mjs'
import { projectOf } from './project.mjs'
import { look, mayAsk } from './resetcard.mjs'
import { makePlan, changePlan, lookPlan, canWait, planned, lookQueue, cutQueue, missed, finish } from './resetplan.mjs'
import { openShift, allShifts, toShow, SHOWN, reviewOf, finished, keep, discard, bringBack, sweep } from './nightmorning.mjs'
import { isMain, answer } from './program.mjs'

const about = ({ s, review }) => ({ dir: s.dir, project: basename(s.repo), repo: s.repo, name: s.night.name, start: s.start0, ...review, handoff: docOf(s, 'handoff') })

// ---- profiles ----
const profilesFile = (env) => join(nightHome(env), 'profiles.json')
/** The person's profiles. One that can't be used (the file was edited by hand) is left out; there is always at least one. */
export function profiles(env = process.env) {
  const l = readJson(profilesFile(env))?.profiles, ok = []
  for (const x of Array.isArray(l) ? l : []) { const p = x && typeof x === 'object' ? cleanProfile(x) : null; if (p?.id && !ok.some((o) => o.id === p.id) && !profileTrouble(p, ok)) ok.push(p) }
  return ok.length ? ok : FIRST_PROFILES.map((p) => ({ ...p }))
}
function writeProfiles(list, env) {
  const f = profilesFile(env)
  if (existsSync(f) && !Array.isArray(readJson(f)?.profiles)) renameSync(f, f + '.damaged') // what couldn't be read is kept
  writeJson(f, { profiles: list })
}
/** Adds a profile (no id) or changes one. */
export function saveProfile(p, env = process.env) {
  const list = profiles(env), x = cleanProfile(p || {}), why = profileTrouble(x, list); if (why) return { ok: false, why }
  if (x.id && !list.some((o) => o.id === x.id)) return { ok: false, why: 'That profile isn\'t there any more.' }
  if (x.id) list[list.findIndex((o) => o.id === x.id)] = x; else { x.id = randomUUID().slice(0, 8); list.push(x) }
  writeProfiles(list, env); return { ok: true, profile: x, profiles: list }
}
export function deleteProfile(id, env = process.env) {
  const list = profiles(env); if (!list.some((p) => p.id === id)) return { ok: false, why: 'That profile isn\'t there any more.' }
  if (list.length === 1) return { ok: false, why: 'One profile has to stay.' }
  const rest = list.filter((p) => p.id !== id); writeProfiles(rest, env); return { ok: true, profiles: rest }
}
/** The profile a project uses at night: the one it used last. A project from before there were profiles keeps its own choices as a profile with its name. */
function profileFor(repo, set, env) {
  const list = profiles(env), last = list.find((p) => p.id === set.profiles?.night); if (last) return last.id
  const first = list.find((p) => p.id === 'overnight') || list[0]; if (set.profiles || !set.commands) return first.id
  const own = { ...FIRST_PROFILES[0], id: '', workers: set.workers ?? 2, internet: set.internet !== false, notes: String(set.notes || '').trim() }
  if (own.workers === 2 && own.internet && !own.notes) return first.id
  own.name = freeName(basename(repo), list); const r = saveProfile(own, env); if (!r.ok) return first.id
  saveSettings(repo, { ...set, profiles: { night: r.profile.id } }, env); return r.profile.id
}

/** The profile for a shift after a reset: the one chosen for the project, else After reset. */
const resetProfile = (set, env) => { const l = profiles(env); return l.find((p) => p.id === set.profiles?.reset) || l.find((p) => p.id === 'after-reset') || l[0] }
// What was suggested before Chatdeck kept count of it.
const FIRST = ['npm test', 'npm run build', 'npm run lint']
/** What the form needs to know about a project. `fresh`: suggestions the person hasn't had on a form for it yet. */
export function project(folder, env = process.env) {
  const repo = projectOf(folder)?.repo; if (!repo) return { folder, bad: 'This folder isn\'t a git project, so a night\'s work couldn\'t be undone. Ask your agent to set up git first.' }
  try { mainBranch(repo) } catch { return { folder, repo, bad: 'This project has no main branch with work on it yet.' } }
  const set = settingsOf(repo, env), suggested = suggestCommands(repo), waiting = waitingNights(repo).length, { five, week } = limitsNow(env)
  const profile = profileFor(repo, set, env), l = readList(repo, env)
  return { folder, repo, name: basename(repo), settings: set, list: { tasks: (l.approved?.tasks || l.tasks).length, approved: Boolean(l.approved) }, five, profile, resetProfile: resetProfile(set, env).id, profiles: profiles(env), suggested, fresh: set.commands ? suggested.filter((c) => !(set.offered || FIRST).includes(c)) : [], dirty: Boolean(git(repo, ['status', '--porcelain']).out.trim()),
    bad: waiting >= WAITING_MAX ? waiting + ' nights on this project still wait for your review. Look at one of those first.' : weekFull(week) ? 'Your weekly usage limit is nearly used up (' + week.p + '%).' : null }
}
/** Minutes until an end time such as "7:00", "07.30" or "7 am"; null when it can't be read. */
export function minutesTo(text, now = new Date()) {
  const m = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\s*$/i.exec(String(text ?? '')); if (!m) return null
  let h = Number(m[1]); const min = Number(m[2] || 0), half = m[3]?.toLowerCase()
  if (half) { if (h < 1 || h > 12) return null; h = (h % 12) + (half === 'pm' ? 12 : 0) } else if (m[2] == null) return null
  if (h > 23 || min > 59) return null
  const d = new Date(now); d.setHours(h, min, 0, 0); if (d <= now) d.setDate(d.getDate() + 1); return Math.round((d - now) / 60000)
}
// What a shift needs, whenever it starts: { why } or { p, tasks, commands, offLimits, prof }.
function check(o, env) {
  const p = project(o.folder, env); if (p.bad) return { why: p.bad }
  const tasks = o.list ? approvedList(p.repo, env) : null; if (o.list && !tasks) return { why: 'The Reset List isn\'t approved. Look at it first.' }
  const list = (v) => (Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter(Boolean), commands = list(o.commands)
  for (const c of commands) { const b = badApproval(c); if (b) return { why: '"' + c + '" can\'t be used: ' + b + '.' } }
  const prof = p.profiles.find((x) => x.id === o.profile); if (!prof) return { why: 'That profile isn\'t there any more. Choose another one.' }
  return { p, tasks, commands, offLimits: list(o.offLimits), prof }
}
/** Checks the form and writes it down: the project's settings, and the request the shift starts from. o.after: it starts after a reset, for o.minutes. o.several: it is one of several projects, with what is left of the time and the limits they share. */
export function request(o, env = process.env) {
  const { why, p, tasks, commands, offLimits, prof } = check(o, env); if (why) return { ok: false, why }
  const q = lookQueue(env).queue; if (readJson(runningFile(env)) || (q && q.id !== o.several)) return { ok: false, why: 'A Night Shift is already running.' }
  const minutes = o.after || o.several ? o.minutes : minutesTo(o.until); if (minutes == null) return { ok: false, why: 'Write the end time like 7:00.' }
  if (!(minutes >= 10)) return { ok: false, why: o.after ? 'There were less than 10 minutes left in this 5-hour period.' : 'That is less than 10 minutes from now.' }
  const file = join(projectHome(p.repo, env), 'request.json')
  const set = { ...p.settings, commands, offered: [...new Set([...(p.settings.offered || FIRST), ...p.suggested])], workers: prof.workers, offLimits, internet: prof.internet, ...(o.after ? {} : { until: String(o.until).trim() }), profiles: { ...p.settings.profiles, [o.after ? 'reset' : 'night']: prof.id } }
  delete set.notes // standing notes are in the profile; what is typed in the form is for this night
  const notes = [prof.notes, String(o.notes || '').trim()].filter(Boolean).join('\n\n'), runs = Math.min(minutes, prof.minutes)
  saveSettings(p.repo, set, env); writeJson(file, { project: p.repo, minutes: runs, notes, workers: prof.workers, internet: prof.internet, week: o.several ? o.week : prof.week, five: o.several ? o.five : prof.five, profile: prof.name, ...(o.several ? { several: true } : {}), ...(o.after ? { after: true } : {}), ...(tasks ? { list: tasks } : {}) }); tellOutcome(env, { state: 'starting', project: p.name })
  return { ok: true, file, repo: p.repo, minutes: runs }
}
const waits = (env) => { const { plan: p } = nowPlanned(env); return p ? { ok: false, why: 'A shift on ' + p.name + ' already waits to start. Cancel that one first.' } : null }
const noReset = { ok: false, why: 'Your 5-hour usage isn\'t known right now, so there is no reset to wait for. Send a message in a conversation, or start the shift yourself.' }
/** The next form offers the profile that was used now; kind: 'night' or 'reset'. */
const remember = (p, kind, id, env) => saveSettings(p.repo, { ...p.settings, profiles: { night: p.profile, ...p.settings.profiles, [kind]: id } }, env)
/** A shift that starts by itself after the 5-hour limit resets, with the approved list. The window then opens the program that waits (resetshift.mjs). */
export function plan(o, env = process.env) {
  if (o.items) return planAll(o, env)
  const c = check({ ...o, list: true }, env); if (c.why) return { ok: false, why: c.why }
  const old = waits(env); if (old) return old
  const five = c.p.five; if (!five) return noReset
  remember(c.p, 'reset', c.prof.id, env)
  return { ok: true, repo: c.p.repo, plan: makePlan({ repo: c.p.repo, profile: c.prof.id, commands: c.commands, offLimits: c.offLimits, notes: String(o.notes || '').trim(), resets: five.resets }, env) }
}
/** Several projects one after another, after the reset or (o.until) from now: o.items: [{ folder, commands, offLimits, notes }] in the person's order, with one profile. Nothing is planned unless every project could start. */
function planAll(o, env) {
  const cs = [], all = Array.isArray(o.items) ? o.items : []; if (!all.length) return { ok: false, why: 'Choose at least one project.' }
  for (const x of all) { const c = check({ ...x, profile: o.profile, list: true }, env); if (c.why) return { ok: false, why: (c.p?.name || basename(resolve(String(x.folder)))) + ': ' + c.why }; if (cs.some((y) => y.p.repo === c.p.repo)) return { ok: false, why: c.p.name + ' is in there twice.' }; cs.push({ ...c, notes: String(x.notes || '').trim() }) }
  const old = waits(env); if (old) return old
  const prof = cs[0].prof, five = cs[0].p.five, tonight = o.after !== true, now = Date.now(), minutes = tonight ? minutesTo(o.until) : null
  if (tonight) {
    recover(env); if (readJson(runningFile(env)) || nowQueue(env)) return { ok: false, why: 'A Night Shift is already running.' }
    if (minutes == null) return { ok: false, why: 'Write the end time like 7:00.' }
    if (minutes < 10) return { ok: false, why: 'That is less than 10 minutes from now.' }
  } else if (!five) return noReset
  for (const c of cs) remember(c.p, tonight ? 'night' : 'reset', prof.id, env)
  const one = (c) => ({ repo: c.p.repo, commands: c.commands, offLimits: c.offLimits, notes: c.notes }), p = makePlan({ ...one(cs[0]), then: cs.slice(1).map(one), profile: prof.id, ...(tonight ? { tonight: true, until: String(o.until).trim(), end: now + Math.min(minutes, prof.minutes) * 60000 } : { resets: five.resets }) }, env, now)
  if (tonight) tellOutcome(env, { state: 'starting', project: cs[0].p.name, at: now })
  return { ok: true, repo: cs[0].p.repo, plan: p }
}
// Several projects that are being worked through. When their program is gone, what became of them is written down for the window.
function nowQueue(env) {
  const { queue, lost } = lookQueue(env); if (!lost) return queue
  recover(env); if (readJson(runningFile(env))) return { ...lost, cut: true } // the shift itself still goes on, but nothing starts after it
  const gone = 'The computer was restarted, or the terminal was closed.', newest = (q) => allShifts(env).find((x) => x.s.repo === q.repo && x.s.start0 >= q.at)?.s
  const items = lost.items.map((x) => { if (x.state === 'next') return { ...x, state: 'left', why: gone }; if (x.state !== 'running') return x; const s = newest(x), st = s && standing(events(s.dir)); return st?.ended ? { ...x, state: 'done', dir: s.dir, why: st.ended.why, ...tally(st) } : { ...x, state: 'left', why: gone } })
  finish(items, env); return null
}
// The plan as the window shows it. One that nothing waits for any more is taken away, and the person is told.
function nowPlanned(env) {
  const { plan: p, lost } = lookPlan(env)
  if (lost) missed(lost, 'The shift after the reset didn\'t start: the computer was restarted, or the terminal that waited was closed. Your list is kept.', env)
  const items = p ? planned(p).map((x) => ({ repo: x.repo, name: x.name, tasks: approvedList(x.repo, env)?.tasks.length || 0 })) : []
  return { plan: p ? { ...p, notice: p.at - NOTICE, canWait: canWait(p), items, tasks: items.reduce((a, x) => a + x.tasks, 0), profile: profiles(env).find((x) => x.id === p.profile) || null } : null }
}
// A list with what its page needs to offer a start after the reset.
const listOf = (repo, env) => { const { plan: p } = nowPlanned(env); return { ...lookList(repo, env), five: limitsNow(env).five, plan: p && !p.tonight && p.items.some((x) => x.repo === repo) ? p.at : null } }
/** How things stand now. */
export function state(env = process.env) {
  recover(env); const { plan } = nowPlanned(env), queue = nowQueue(env), r = readJson(runningFile(env)), shifts = allShifts(env); sweep(shifts)
  let running = null
  if (r) { const s = r.dir && readJson(join(r.dir, 'shift.json')), st = s && standing(events(r.dir)); running = { project: r.project, dir: r.dir || null, end: s?.end || null, phase: st?.phase || 'starting', warnings: s?.warnings || [], tasks: st ? st.tasks.map((t) => ({ id: t.id, title: t.title, state: t.state })) : [], text: s ? statusText(s, st) : '' } }
  return { running, plan, queue, outcome: readJson(outcomeFile(env)), nights: shifts.filter(toShow).slice(0, SHOWN).map(about) }
}
export function night(dir, env = process.env) {
  const s = openShift(dir, env), st = standing(events(s.dir)), f = docOf(s, 'briefing')
  return { ...about({ s, review: reviewOf(s) }), text: existsSync(f) ? readFileSync(f, 'utf8') : 'There is no briefing for this night.', tasks: finished(st) }
}
export async function desk(word, o = {}, env = process.env) {
  if (word === 'state') return state(env)
  if (word === 'view') { // o.dir: the shift that was shown last, so its end is seen too
    recover(env)
    return shiftNow(env) || (o.dir && viewOf(openShift(o.dir, env).dir, env)) || { phase: 'none', outcome: readJson(outcomeFile(env)) }
  }
  if (word === 'profiles') return { ok: true, profiles: profiles(env) }
  if (word === 'profile-save') return saveProfile(o.profile, env)
  if (word === 'profile-delete') return deleteProfile(o.id, env)
  if (word === 'reset-look') return { ...look(o, profiles(env), env), profiles: profiles(env) }
  if (['reset-now', 'reset-later', 'reset-cancel'].includes(word)) return changePlan(o.id, word.slice(6), env)
  if (word === 'reset-plan') return plan(o, env)
  if (word === 'queue-cut') return cutQueue(o.id, env)
  if (word.startsWith('reset-')) { // the project has to be one: a list is kept per project
    const repo = projectOf(o.repo)?.repo; if (!repo) return { ok: false, why: 'That isn\'t a git project.' }
    if (word === 'reset-list') return { ok: true, list: listOf(repo, env) }
    if (word === 'reset-ask') return { ok: true, send: askFor(repo, o.who || [], env) }
    if (word === 'reset-approve') { const r = approve(repo, o, env); return { ...r, list: listOf(repo, env) } }
    if (word === 'reset-profile') { const set = settingsOf(repo, env); if (!profiles(env).some((p) => p.id === o.profile)) return { ok: false, why: 'That profile isn\'t there any more.' }; saveSettings(repo, { ...set, profiles: { night: profileFor(repo, set, env), ...set.profiles, reset: o.profile } }, env); return { ok: true } }
    if (word === 'reset-may') return mayAsk(repo, o.yes === true, env)
  }
  if (word === 'project') return project(o.folder, env)
  if (word === 'request') return request(o, env)
  if (word === 'night') return night(o.dir, env)
  if (word === 'stop') { const r = readJson(runningFile(env)); if (!r?.dir) return { ok: false, why: 'No shift is running.' }; writeFileSync(join(r.dir, 'stop'), ''); return { ok: true } }
  if (word === 'keep') return keep(openShift(o.dir, env), o.tasks || null, { env })
  if (word === 'discard') return discard(openShift(o.dir, env))
  if (word === 'back') return bringBack(openShift(o.dir, env))
  return { ok: false, why: 'Unknown word.' }
}
if (isMain(import.meta.url)) answer((word, o) => desk(word, o))
