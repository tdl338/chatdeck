#!/usr/bin/env node
// Reset Lists (specs/reset-shift.md, section 2): one per project, at most 5 small tasks, written by the project's conversations when the person asks for
// it, and run only after the person approved exactly that text. Kept in Chatdeck's folder, never in the project.
//   node resetlist.mjs add <request> [file]    a conversation adds its tasks (JSON in the file, else on stdin). The request comes from the window.
// { id, repo, next, tasks: [{ id: 'R1', title, what, done, from }], questions: [{ id: 'Q1', text, from, answer }], asked: [{ id, addr, name, at, done }], approved }
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, statSync, existsSync } from 'node:fs'
import { join, resolve, basename, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import { nightHome, projectHome, events, standing, listId } from './nightstate.mjs'
import { readJson, writeJson } from './store.mjs'
import { openShift, reviewOf } from './nightmorning.mjs'
import { isMain } from './program.mjs'
import { some } from './looks.mjs'
import { MAX_TASKS } from './profiles.mjs'

export const WAIT_MS = 2 * 3600000
export const FILE = 'reset-list.json'
const  arr = (x) => (Array.isArray(x) ? x : []), str = (x) => (typeof x === 'string' ? x.trim() : ''), same = (x) => str(x).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
export function readList(repo, env = process.env) {
  const l = readJson(join(projectHome(repo, env), FILE)); if (!l?.id) return { id: null, repo, next: 1, tasks: [], questions: [], asked: [], approved: null }
  return { id: l.id, repo, next: Number(l.next) || 1, tasks: arr(l.tasks), questions: arr(l.questions), asked: arr(l.asked), approved: l.approved?.text ? l.approved : null }
}
// Two conversations may write at the same moment: one at a time.
function change(repo, env, f) {
  const home = projectHome(repo, env), lock = join(home, 'reset-list.lock'); mkdirSync(home, { recursive: true })
  for (let i = 0; ; i++) {
    try { writeFileSync(lock, String(process.pid), { flag: 'wx' }); break } catch (e) {
      if (e.code !== 'EEXIST' && e.code !== 'EPERM') throw e
      try { if (Date.now() - statSync(lock).mtimeMs > 10000) rmSync(lock, { force: true }) } catch {}
      if (i > 200) throw new Error('The list is being written by something else. Try again.')
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
    }
  }
  try { const l = readList(repo, env); l.repo = repo; l.id ??= randomUUID().slice(0, 8); const r = f(l); writeJson(join(home, FILE), l); return r } finally { rmSync(lock, { force: true }) }
}
/** Changes when the tasks or questions do, so an approval is for what was on screen. */
export const keyOf = (l) => createHash('sha256').update(JSON.stringify([l.tasks.map((t) => [t.id, t.title, t.what, t.done]), l.questions.map((q) => [q.id, q.text])])).digest('hex').slice(0, 12)

/** What nights did with the list's tasks: those that were kept, and those in a night that waits for a review. */
function nightsOf(repo, id, env) {
  const root = join(projectHome(repo, env), 'shifts'), kept = new Set(), waiting = {}
  let names = []; try { names = readdirSync(root) } catch {}
  for (const n of names) {
    let s; try { s = openShift(join(root, n), env) } catch { continue } if (!id || s.list?.id !== id) continue
    const st = standing(events(s.dir)); let r; try { r = reviewOf(s) } catch { continue }
    const ok = (t) => t.state === 'done' && (r.state !== 'some' || arr(r.kept).includes(t.title))
    for (const x of s.list.tasks) { const mine = st.tasks.filter((t) => listId(t.source, s.list.tasks) === x); if (!mine.length || !mine.every(ok)) continue; if (r.state === 'kept' || r.state === 'some') kept.add(x); else if (r.state === 'waiting') waiting[x] = s.night.name }
  }
  return { kept, waiting }
}
/** The list as the window shows it. What a kept night finished comes off here. */
export function lookList(repo, env = process.env, now = Date.now()) {
  let l = readList(repo, env); const { kept, waiting } = nightsOf(repo, l.id, env)
  if (l.tasks.some((t) => kept.has(t.id))) { change(repo, env, (x) => { x.tasks = x.tasks.filter((t) => !kept.has(t.id)); if (!x.tasks.length) x.questions = []; x.approved = null }); l = readList(repo, env) }
  return { repo, name: basename(repo), key: keyOf(l), tasks: l.tasks.map((t) => ({ ...t, night: waiting[t.id] || null })), questions: l.questions, approved: Boolean(l.approved),
    writing: l.asked.filter((a) => !a.done && now - a.at < WAIT_MS).map((a) => ({ addr: a.addr, name: a.name, at: a.at })) }
}

const TOOL = fileURLToPath(import.meta.url).replace(/\\/g, '/')
function askText(id, repo, room, have) {
  return `This is from Chatdeck. The person pressed a button that asks you for a Reset List: small tasks a team could do in this project (${basename(repo)}) later, while nobody is there. Don't start on any of them, and don't change the project now.

At most ${some(room, 'task')}, the most useful first. Fewer is fine, and so is none. Each task:
- is small: one person could finish and test it in under an hour, without installing packages, pushing, deploying, passwords or anything outside this computer
- can be done by someone who hasn't read this conversation: name the files and what was decided
- only uses work that is committed on the main branch
Put what only the person can answer in "questions", as short plain questions.${have.length ? '\nAlready on the list, so leave these out:\n' + have.map((t) => '- ' + t.title).join('\n') : ''}

Then run this once, with your list in it (the person isn't a developer: write "title" and "done" in plain words):
node "${TOOL}" add ${id} <<'LIST'
{"tasks": [{"title": "what will be better", "what": "everything needed to do it", "done": "how one can see it is done"}], "questions": []}
LIST
Without a shell that knows <<, save the JSON to a temporary file outside the project and put its path after ${id}. Afterwards say in one sentence what you added. The person approves the list before anything runs.`
}
/** Asks conversations to add to a project's list: what to send to whom. who: [{ addr, name }] */
export function askFor(repo, who, env = process.env, now = Date.now()) {
  return change(repo, env, (l) => {
    const room = MAX_TASKS - l.tasks.length; if (room <= 0) return []
    l.asked = l.asked.filter((a) => now - a.at < WAIT_MS && !who.some((w) => w.addr === a.addr))
    return who.map((w) => { const id = projectHome(repo, env).slice(-6) + '-' + randomUUID().slice(0, 8); l.asked.push({ id, addr: String(w.addr), name: str(w.name).slice(0, 60) || 'a conversation', at: now, done: null }); return { addr: w.addr, text: askText(id, repo, room, l.tasks) } })
  })
}
/** A conversation's answer. All of it is taken, or none. */
export function add(id, form, env = process.env, now = Date.now()) {
  const no = (say) => ({ ok: false, say }); let repo = null, names = []; try { names = readdirSync(nightHome(env)) } catch {}
  for (const n of names) { const l = readJson(join(nightHome(env), n, FILE)); if (id && l?.repo && arr(l.asked).some((a) => a.id === id)) repo = l.repo }
  if (!repo) return no('Nobody asked for this list. It is only written when the person asks for it in Chatdeck.')
  const tasks = arr(form?.tasks), questions = arr(form?.questions), bad = []
  if (!Array.isArray(form?.tasks)) bad.push('"tasks" must be a list.')
  tasks.forEach((t, i) => { for (const [k, max] of [['title', 120], ['what', 3000], ['done', 500]]) { const v = str(t?.[k]); if (!v) bad.push('Task ' + (i + 1) + ' needs "' + k + '".'); else if (v.length > max) bad.push('Task ' + (i + 1) + ': "' + k + '" is longer than ' + max + ' letters.') } })
  if (questions.length > MAX_TASKS || questions.some((q) => !str(q) || str(q).length > 500)) bad.push('"questions" is a list of at most ' + MAX_TASKS + ' short questions.')
  if (bad.length) return no('Nothing was added:\n' + bad.map((x) => '- ' + x).join('\n'))
  return change(repo, env, (l) => {
    const a = l.asked.find((x) => x.id === id); if (!a) return no('Nobody asked for this list any more.')
    if (a.done) return no('You already added your tasks. The person can ask again in Chatdeck.')
    if (now - a.at > WAIT_MS) return no('That was too long ago. The person can ask again in Chatdeck.')
    const fresh = tasks.filter((t, i) => !l.tasks.some((x) => same(x.title) === same(t.title)) && tasks.findIndex((x) => same(x.title) === same(t.title)) === i), room = MAX_TASKS - l.tasks.length
    if (fresh.length > room) return no('Nothing was added: there is room for ' + some(room, 'more task') + (l.tasks.length ? '. Already on the list:\n' + l.tasks.map((x) => '- ' + x.title).join('\n') + '\nSend only your most useful ones.' : '.'))
    const asks = questions.filter((q) => !l.questions.some((x) => same(x.text) === same(q)))
    for (const t of fresh) l.tasks.push({ id: 'R' + l.next++, title: str(t.title), what: str(t.what), done: str(t.done), from: a.name })
    for (const q of asks) l.questions.push({ id: 'Q' + l.next++, text: str(q), from: a.name, answer: '' })
    a.done = now; if (fresh.length || asks.length) l.approved = null
    return { ok: true, say: 'Added ' + some(fresh.length, 'task') + '. The person looks at the list and approves it in Chatdeck. Don\'t start on any of them.' }
  })
}
const textOf = (l, tasks) => tasks.map((t) => '## ' + t.id + ': ' + t.title + '\n\n' + t.what + '\n\nDone when: ' + t.done).join('\n\n')
  + (l.questions.length ? '\n\n## What the person answered\n\n' + l.questions.map((q) => '- ' + q.text + '\n  ' + (q.answer ? 'Answer: ' + q.answer : 'Not answered: park what depends on it.')).join('\n') : '')
/** The person's yes to what is on screen. key: what was shown; order: the tasks to keep, in order; answers: { Q1: text }. An empty order empties the list. */
export function approve(repo, { key, order, answers = {} }, env = process.env, now = Date.now()) {
  const { waiting } = nightsOf(repo, readList(repo, env).id, env)
  return change(repo, env, (l) => {
    if (keyOf(l) !== key) return { ok: false, why: 'The list changed while you were looking. Look at it again.' }
    l.tasks = [...new Set(arr(order))].map((id) => l.tasks.find((t) => t.id === id)).filter(Boolean); if (!l.tasks.length) l.questions = []
    for (const q of l.questions) q.answer = str(answers[q.id]).slice(0, 1000)
    const run = l.tasks.filter((t) => !waiting[t.id]); l.approved = run.length ? { at: now, tasks: run.map((t) => t.id), text: textOf(l, run) } : null
    return { ok: true }
  })
}
/** What a shift gets: exactly the approved text, or null. */
export function approvedList(repo, env = process.env) { const l = readList(repo, env); return l.approved ? { id: l.id, tasks: l.approved.tasks, text: l.approved.text } : null }
/** An approval is for one shift. */
export const spend = (repo, env = process.env) => change(repo, env, (l) => { l.approved = null })

if (isMain(import.meta.url)) {
  const [word, id, file] = process.argv.slice(2); let r
  // The conversation's shell may not know where Herdr's folder is. This file is in it: <folder>/mods/chatdeck/bin.
  const home = resolve(dirname(TOOL), '..', '..', '..'); if (!process.env.HERDR_APP_HOME && existsSync(join(home, 'chatdeck-data'))) process.env.HERDR_APP_HOME = home
  if (word !== 'add') r = { ok: false, say: 'node resetlist.mjs add <request> [file]' }
  else { let form = null; try { form = JSON.parse(readFileSync(file || 0, 'utf8').replace(/^\uFEFF/, '')) } catch (e) { r = { ok: false, say: 'Nothing was added: that isn\'t JSON (' + e.message + ').' } } if (form) { try { r = add(id, form) } catch (e) { r = { ok: false, say: e.message } } } }
  console.log(r?.say ?? 'Nothing was added.'); process.exitCode = r?.ok ? 0 : 1
}
