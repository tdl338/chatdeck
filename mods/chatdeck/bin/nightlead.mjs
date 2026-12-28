#!/usr/bin/env node
// How the agents of a Night Shift tell Chatdeck what they are doing: node nightlead.mjs <word> [file.json]. The file is in the agent's notes folder.
// The Lead's words and a worker's words are different; which agent it is comes from its own shift file, which it can't change. The agents ask; this
// decides. It runs the project's checks, and only it puts work on the night branch.
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { record, events, standing, runChecks, prepare, worse, PARKS_BEFORE_FALLBACK, MAX_SENT_BACK, listId } from './nightstate.mjs'
import { readJson } from './store.mjs'
import { acceptTask, inspectTask, snapshotTask, catchUp, taskOf } from './nightrepo.mjs'
import { nightEnv, isProduct } from './nightguard.mjs'
import { isMain } from './program.mjs'

const text = (v) => typeof v === 'string' && v.trim().length > 0, list = (v) => Array.isArray(v) && v.length > 0 && v.every(text)
const TASK = ['task', text, 'the task\'s number, such as "T1"']
/** What each report must hold: [field, test, what it is]. */
export const FORMS = {
  assign: [['title', text, 'the task in a few plain words'], ['source', text, 'where it comes from: the backlog line, the issue number, or which fallback kind'], ['work', (v) => v === 'backlog' || v === 'fallback', '"backlog" or "fallback"'], ['plan', text, 'everything the worker needs: what to do, why, what counts as done, and what to leave alone. It knows nothing else about the project or your plans'], ['files', list, 'a list of the main files or folders it will change']],
  accept: [TASK, ['done', text, 'what is better now, for someone who doesn\'t read code; no file names'], ['review', text, 'what you checked in the change yourself']],
  sendback: [TASK, ['orders', text, 'exactly what to change and why']],
  park: [['task', text, 'the task\'s number, or "new" (with "title" and "source") for something no worker needs to start on, because only the person can decide or do it'], ['why', text, 'what stopped it, in plain words. The person reads this without "next", so don\'t point to anything there'], ['next', text, 'the exact next steps for whoever picks it up']],
  decision: [['choice', text, 'what you chose'], ['context', text, 'what the choice was about'], ['options', list, 'a list of what you considered'], ['reason', text, 'why this one'], ['reverse', text, 'how to undo it']],
  finish: [['why', text, 'why there is nothing left that may be done']],
  closing: [['bottomLine', text, '1 to 3 plain sentences on how the night went'], ['finished', (v) => Array.isArray(v) && v.every(text), 'a list of what the person can do now or what works better, as it is at the end of the night: combine tasks that belong together, one short plain sentence each'], ['lookAt', (v) => Array.isArray(v) && v.length <= 4 && v.every(text), 'a list of at most 4 things the person should try or know before keeping the work, one short plain sentence each (may be empty)'], ['suggestions', list, '2 to 4 plain suggestions for today'], ['risks', Array.isArray, 'a list of risks, surprises and things that looked wrong but weren\'t touched (may be empty)'], ['nextTasks', Array.isArray, 'a list of recommended next tasks, best first'], ['firstCommands', Array.isArray, 'a list of commands to run first']],
}
export const WORKER_FORMS = {
  report: [['changed', text, 'what you changed'], ['why', text, 'why it was done this way'], ['tested', text, 'how you tested it'], ['unsure', (v) => typeof v === 'string', 'anything you are unsure about, or ""'], ['choices', Array.isArray, 'a list of the choices you made that someone could reasonably have made differently, each {choice, context, options (a list), reason, reverse} (an empty list if there were none)']],
  stuck: [['why', text, 'what stops you, in plain words'], ['tried', text, 'what you tried'], ['needs', text, 'what would get you further: the question to answer, or the action you may not do']],
}
const DECISION = [['question', text, 'a short plain question'], ['options', list, 'a list of the options, each with its trade-off'], ['recommendation', text, 'your recommended answer and why'], ['waiting', text, 'what waits for the answer']]
const lacking = (form, o) => form.filter(([k, ok]) => !ok(o?.[k])).map(([k, , what]) => k + ': ' + what)
const pick = (form, from) => Object.fromEntries(form.map(([k]) => [k, from[k]]))
const mins = (ms) => Math.max(0, Math.round(ms / 60000))
const nice = (p) => String(p).replace(/\\/g, '/').replace(/^\.?\/+|\/+$/g, '').toLowerCase()
const overlap = (a, b) => a.map(nice).find((x) => b.map(nice).some((y) => x === y || x.startsWith(y + '/') || y.startsWith(x + '/')))

export function statusText(s, st, now = Date.now()) {
  if (st.phase !== 'work') return 'Work has stopped. Write the closing report (closing) and end.'
  if (!st.open.length && (st.stuck || st.finished)) return 'The work is over. End your turn; Chatdeck will ask for the closing report.'
  const l = ['Work ends in ' + mins(s.workUntil - now) + ' minutes. ' + (now >= s.lastBegin ? 'No new tasks may be handed out.' : 'Tasks may be handed out for ' + mins(s.lastBegin - now) + ' more minutes.') + ' Workers stop in ' + mins(s.workerUntil - now) + ' minutes.']
  const free = s.workers - st.open.length
  if (st.fallback && !s.list) l.push('Too many tasks were parked in a row: only fallback work now.')
  for (const t of st.open) {
    if (t.state === 'working') { l.push('', t.id + ' is being worked on: ' + t.title); continue }
    l.push('', t.id + (t.state === 'reported' ? ' is READY FOR YOUR REVIEW: ' : ' is STUCK and waits for you: ') + t.title)
    if (t.state === 'reported') l.push(...['changed', 'why', 'tested', 'unsure'].filter((k) => t.report[k]).map((k) => '  ' + k + ': ' + t.report[k]), ...t.report.choices.map((c) => '  chose: ' + c.choice + ' (' + c.reason + ')'), '  See it: git diff ' + s.night.branch + '...' + taskOf(s.night, t.id).branch, '  Then accept, sendback or park.')
    else l.push(...Object.entries(t.trouble).map(([k, v]) => '  ' + k + ': ' + v), '  Then sendback with an answer, or park.')
    if (t.sentBack) l.push('  Sent back ' + t.sentBack + ' of at most ' + MAX_SENT_BACK + ' times.')
  }
  l.push('', free > 0 && !st.stuck && now < s.lastBegin ? free + ' of ' + s.workers + ' workers are free. Hand out the next task' + (st.open.length ? '.' : ', or finish if there is nothing left that may be done.') : st.open.some((t) => t.state !== 'working') ? '' : 'Nothing to do now. End your turn; Chatdeck wakes you when a worker reports.')
  for (const t of st.tasks) if (t.state === 'done' || t.state === 'parked') l.push(t.id + ' ' + t.state + ': ' + t.title)
  return l.join('\n').trim()
}

function readForm(s, word, file, forms) {
  let o; try { o = JSON.parse(readFileSync(resolve(s.scratch, file || ''), 'utf8')) } catch (e) { return { bad: 'It needs a JSON file in ' + s.scratch + ' (' + e.message + '). Fields:\n' + forms[word].map((f) => f[0] + ': ' + f[2]).join('\n') } }
  const lack = lacking(forms[word], o)
  if (word === 'park' && o?.task === 'new') lack.push(...lacking(FORMS.assign.slice(0, 2), o))
  if (word === 'park' && o?.decision != null) lack.push(...lacking(DECISION, o.decision).map((x) => 'decision.' + x))
  if (word === 'report' && Array.isArray(o?.choices)) o.choices.forEach((c, i) => lack.push(...lacking(FORMS.decision, c).map((x) => 'choices[' + i + '].' + x)))
  return lack.length ? { bad: 'Missing or wrong:\n' + lack.join('\n') } : { o }
}
const tails = (checks) => '\n' + checks.filter((c) => !c.ok).map((c) => c.line + ':\n' + c.tail).join('\n')

/** One report from the agent whose shift file this is. { ok, say } */
export async function tell(file, word, form, { now = Date.now(), env = process.env } = {}) {
  const s = readJson(file); if (!s) return { ok: false, say: 'There is no shift here.' }
  const dir = s.dir, st = standing(events(dir)), no = (say) => ({ ok: false, say }), yes = (say) => ({ ok: true, say }), forms = s.role === 'worker' ? WORKER_FORMS : FORMS
  if (st.ended) return no('This shift is over.')
  const checked = async (at, before) => { const c = await runChecks(s.commands, at, nightEnv(env, join(dir, 'empty'), s.keep), s.checkMs); return { c, bad: worse(before, c) } }

  if (s.role === 'worker') {
    const t = st.tasks.find((x) => x.id === s.task.id)
    if (st.phase !== 'work' || t?.state !== 'working') return no('Your part is done. End your turn.')
    if (word === 'status') return yes(t.id + ': ' + t.title + '\nYou have ' + mins(s.workerUntil - now) + ' minutes left. ' + (s.workerUntil - now < 120000 ? 'Commit what you have now, then use report if it is complete, or stuck if it isn\'t.' : 'Commit in small steps, then report.'))
    if (!forms[word]) return no('The words are: status, ' + Object.keys(forms).join(', ') + '.')
    const { o, bad } = readForm(s, word, form, forms); if (bad) return no(bad)
    if (word === 'stuck') { record(dir, 'stuck', { id: t.id, trouble: pick(forms.stuck, o) }); return yes('The Lead knows. End your turn.') }
    const not = (why, more = '') => { record(dir, 'not-ready', { id: t.id, why }); return no('Not ready:\n' + why.map((x) => '- ' + x).join('\n') + more + (t.tries.length >= 1 ? '\nIf this is the same reason as before, use stuck.' : '')) }
    const seen = inspectTask(s.night, s.task, s); if (seen.why.length) return not(seen.why)
    const k = await checked(s.task.worktree, s.before); if (k.bad.length) return not(k.bad, tails(k.c))
    if (standing(events(dir)).phase !== 'work') return no('Work has stopped. End your turn.')
    record(dir, 'report', { id: t.id, report: pick(forms.report, o), head: seen.head }); return yes('Reported. End your turn; the Lead reviews it.')
  }

  if (word === 'status') return yes(statusText(s, st, now))
  if (!forms[word]) return no('The words are: status, ' + Object.keys(forms).join(', ') + '.')
  const { o, bad } = readForm(s, word, form, forms); if (bad) return no(bad)
  if (word === 'closing') { if (st.phase !== 'closing') return no('Not yet: Chatdeck asks for it when the work has stopped.'); record(dir, 'closing', { words: pick(forms.closing, o) }); return yes('Recorded. End your turn.') }
  if (word === 'decision') { record(dir, 'decision', { task: null, ...pick(forms.decision, o) }); return yes('In the decision log.') }
  if (st.phase !== 'work') return no(statusText(s, st, now))
  if (word === 'finish') { if (st.open.length) return no('Not yet: ' + st.open.map((t) => t.id).join(' and ') + ' must be accepted or parked first.'); record(dir, 'finish', { why: o.why }); return yes('Recorded. End your turn.') }
  if (word === 'assign') {
    if (st.stuck || st.finished) return no(statusText(s, st, now))
    if (now >= s.lastBegin) return no('It is too late in the shift to hand out a task.')
    if (st.open.length >= s.workers) return no('All ' + s.workers + ' workers have a task. Review what is reported, or end your turn and wait.')
    if (s.list && (o.work === 'fallback' || !listId(o.source, s.list.tasks))) return no('This shift is only for the person\'s list: ' + s.list.tasks.join(', ') + '. Put the task\'s number first in "source", with "work": "backlog". If all are done or parked, use finish.')
    if (st.fallback && !s.list && o.work !== 'fallback') return no(PARKS_BEFORE_FALLBACK + ' tasks were parked in a row. Choose fallback work.')
    const code = s.hasTests ? null : o.files.find(isProduct); if (code) return no('This project has no tests, so tonight allows only documentation, research and writing tests. ' + code + ' is none of these.')
    for (const w of s.waiting || []) { const f = overlap(o.files, w.files); if (f) return no('The night of ' + w.night + ', which waits for the person\'s review, already changed ' + f + '. Choose a task that leaves its files alone; name exact files, not a whole folder.') }
    for (const t of st.open) { const f = overlap(o.files, t.files); if (f) return no(t.id + ' is already changing ' + f + '. Two workers never change the same files at once: choose another task, or wait for it.') }
    const id = 'T' + (st.tasks.length + 1); record(dir, 'assign', { id, ...pick(forms.assign, o) }); return yes(id + ' goes to a worker.\n' + statusText(s, standing(events(dir)), now))
  }
  const decision = o.decision ? pick(DECISION, o.decision) : null
  if (word === 'park' && o.task === 'new') { const id = 'T' + (st.tasks.length + 1); record(dir, 'park', { id, title: o.title, source: o.source, why: o.why, next: o.next, decision, snapshot: null }); return yes(id + ' is parked.\n' + statusText(s, standing(events(dir)), now)) }
  const t = st.open.find((x) => x.id === o.task); if (!t) return no(o.task + ' isn\'t open. Open: ' + (st.open.map((x) => x.id).join(', ') || 'none') + '.')
  const task = taskOf(s.night, t.id)
  if (word === 'park') {
    if (t.state === 'working') return no(t.id + ' is still being worked on. Wait for its report.')
    const snapshot = existsSync(task.worktree) ? snapshotTask(s.night, task, t.id, t.title) : null // it may never have been begun
    record(dir, 'park', { id: t.id, why: o.why, next: o.next, decision, snapshot })
    return yes(t.id + ' is parked' + (snapshot ? ', with the unfinished work saved' : '') + '.\n' + statusText(s, standing(events(dir)), now))
  }
  if (word === 'sendback') {
    if (t.state === 'working') return no(t.id + ' is still being worked on.')
    if (t.sentBack >= MAX_SENT_BACK) return no('It was sent back ' + MAX_SENT_BACK + ' times already. Park it.')
    if (now >= s.workerUntil) return no('There is no time left for more work on it. Accept it or park it.')
    let orders = o.orders
    if (t.clash) { const old = snapshotTask(s.night, task, t.id + '-before', t.title); orders += '\nOther work was accepted meanwhile and clashes with yours. Your folder now has the newest accepted work, without your changes. Your earlier version is on the branch ' + old + ': look at it with git show, and make your change again on top of what is there now.' }
    record(dir, 'sendback', { id: t.id, orders }); return yes(t.id + ' goes back to its worker.\n' + statusText(s, standing(events(dir)), now))
  }
  // accept
  if (t.state !== 'reported') return no(t.id + ' has no report to accept.')
  let k = null
  const r = await acceptTask(s.night, task, { offLimits: s.offLimits, hasTests: s.hasTests, head: t.head, message: 'Night task ' + t.id + ': ' + t.title, check: async (at) => { const i = await prepare(at, nightEnv(env, join(dir, 'empty'), s.keep)); if (i) return [i]; k = await checked(at, st.latest); return standing(events(dir)).phase === 'work' ? k.bad : ['Work has stopped.'] } })
  if (!r.ok) { record(dir, 'not-accepted', { id: t.id, why: r.why, clash: Boolean(r.clash) }); return no('Not accepted:\n' + r.why.map((x) => '- ' + x).join('\n') + (k ? tails(k.c) : '') + '\nSend it back with what to change, or park it.') }
  for (const c of t.report.choices) record(dir, 'decision', { task: t.id, ...pick(FORMS.decision, c) })
  record(dir, 'accept', { id: t.id, done: o.done, review: o.review, commit: r.commit, checks: k.c }); catchUp(s.night, s.task)
  return yes(t.id + ' is on the night branch, and your folder has it.\n' + statusText(s, standing(events(dir)), now))
}

if (isMain(import.meta.url)) {
  const f = process.env.CHATDECK_NIGHT_SHIFT
  if (!f) { console.error('This works only inside a Night Shift.'); process.exitCode = 1 }
  else tell(f, process.argv[2] || 'status', process.argv[3]).then((r) => { console.log(r.say); process.exitCode = r.ok ? 0 : 1 }, (e) => { console.error('That failed: ' + e.message); process.exitCode = 1 })
}
