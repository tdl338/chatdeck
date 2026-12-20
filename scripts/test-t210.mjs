#!/usr/bin/env node
// T210 (A47, stats-review.md section 4): rework counts only send-backs, reviewed share, open rework, rule-2 drops; task add --fixes;
// reject on a done task; --new and every reuse-skip logged with a reason; reuse over worker starts; offers and resumes counted.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
import { reviewedOf, reworkOf, reuseCounts, reworkLines, skipsText } from '../mods/chatdeck/bin/rework.mjs'
import { skipReasonOf } from '../mods/chatdeck/bin/reuse.mjs'
import { completedTasks, windowMetrics, rowLines } from '../mods/chatdeck/bin/stats.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const win = { from: Date.parse('2026-12-14T00:00:00Z'), to: Date.parse('2026-12-21T00:00:00Z'), label: '2026-12-14' }
const at = (d) => '2026-12-' + d + 'T10:00:00.000Z'
const task = (id, hist, extra = {}) => ({ id, status: 'done', owner: 'a', created: at('14'), history: hist.map(([d, what]) => ({ t: at(d), what })), commits: ['x'], ...extra })

await t('reviewedOf: in Review, accepted or sent back', () => {
  assert.equal(reviewedOf(task('T1', [['15', 'done, in Review: x'], ['16', 'accepted']])), true)
  assert.equal(reviewedOf(task('T2', [['15', 'sent back: fix']])), true)
  assert.equal(reviewedOf(task('T3', [['15', 'done: x']])), false)
})
await t('rework counts only send-backs; blocked apart; reviewed share; open rework; rule-2 drops; fix-up links', () => {
  const tasks = [
    task('T1', [['14', 'given to a'], ['15', 'sent back: fix'], ['16', 'done: ok']]),
    task('T2', [['14', 'given to a'], ['15', 'moved to blocked'], ['16', 'done: ok']]),
    task('T3', [['14', 'given to a'], ['15', 'done, in Review: x'], ['16', 'accepted']]),
    task('T4', [['14', 'given to a'], ['16', 'done: x']]),
    task('T5', [['14', 'given to a'], ['15', 'sent back: fix'], ['16', 'done: ok']], { commits: [] }), // no code: rule 2 drops it when cheap
    { id: 'T6', status: 'doing', owner: 'a', created: at('14'), history: [{ t: at('14'), what: 'given to a' }, { t: at('17'), what: 'sent back: again' }] },
    { id: 'T7', status: 'todo', created: at('17'), fixes: 'T1', history: [] },
  ]
  const all = completedTasks(tasks), inTime = all, done = all.filter((x) => x.id !== 'T5')
  const r = reworkOf({ done, inTime, boardTasks: tasks, win })
  assert.equal(r.n, 4); assert.equal(r.rejected, 1); assert.equal(r.rework_pct, 25); assert.equal(r.blocked, 1, 'blocked is not rework')
  assert.equal(r.reviewed, 2); assert.equal(r.rejected_reviewed, 1); assert.equal(r.rejected_of_reviewed_pct, 50); assert.equal(r.reviewed_pct, 50)
  assert.equal(r.open_rework, 1, 'T6 was sent back and is not done'); assert.equal(r.dropped_rule2, 1); assert.equal(r.dropped_rejected, 1); assert.equal(r.fixup_tasks, 1)
  const lines = reworkLines(r, reuseCounts([], win)).join('\n')
  assert.match(lines, /1 of 4 done sent back \(25%\)/); assert.match(lines, /sent back 1 of 2 reviewed \(50%\)/); assert.match(lines, /1 blocked \(not rework\)/); assert.match(lines, /1 empty left out \(1 of them sent back\)/)
})
await t('windowMetrics carries rework and reuse and the rows print them', () => {
  const tasks = [task('T1', [['14', 'given to a'], ['15', 'sent back: fix'], ['16', 'done: ok']])]
  const m = windowMetrics(win, { tasks: completedTasks(tasks), convs: [], log: [], boardTasks: tasks })
  assert.equal(m.rework.rejected, 1); assert.equal(m.rework_pct, 100); assert.ok(m.reuse)
  assert.match(rowLines(m).join('\n'), /rework: 1 of 1 done sent back/)
})
await t('skipReasonOf: new rows by reason, old rows by text', () => {
  assert.equal(skipReasonOf({ route: { reason: 'jev-off', why: 'x' } }), 'jev-off')
  for (const [why, r] of [['--new', 'new-flag'], ['Jev is off or has no key', 'jev-off'], ['nobody idle with nothing open on the board', 'nobody-idle'], ['started by the person: exactly the member asked for', 'person'], ['Jev gave no answer (fail): started new', 'jev-no-answer'], ['Jev: nobody idle fits (p 0.9)', 'jev-said-new'], ['?', 'other']]) assert.equal(skipReasonOf({ route: { why } }), r)
})
await t('reuseCounts: worker starts without leads, helpers apart, skips by reason, offers taken, resumes by who', () => {
  const L = [
    { t: at('15'), kind: 'start', role: 'lead', life: 'worker' }, { t: at('15'), kind: 'start', role: 'implementer', life: 'worker', flags: { new: true } }, { t: at('15'), kind: 'start', role: 'implementer', life: 'worker' },
    { t: at('15'), kind: 'start', role: 'reviewer', life: 'short' }, { t: at('15'), kind: 'reuse' },
    { t: at('15'), kind: 'reuse-skip', route: { reason: 'new-flag', why: '--new' } }, { t: at('15'), kind: 'reuse-skip', route: { why: 'nobody idle with nothing open on the board' } },
    { t: at('15'), kind: 'offer', to: 'x' }, { t: at('15'), kind: 'resume', from: 'lead', to: 'x', offered: true }, { t: at('15'), kind: 'resume', from: 'you', to: 'y' }, { t: at('15'), kind: 'resume', from: 'dev', to: 'z' },
    { t: '2026-11-01T00:00:00Z', kind: 'reuse' },
  ]
  const u = reuseCounts(L, win)
  assert.equal(u.worker_starts, 2); assert.equal(u.helper_starts, 1); assert.equal(u.reused, 1); assert.equal(u.reuse_pct, 33); assert.equal(u.new_flag_starts, 1)
  assert.deepEqual(u.skips, { 'new-flag': 1, 'nobody-idle': 1 }); assert.equal(u.offers, 1); assert.equal(u.offers_taken, 1); assert.deepEqual(u.resumes, { person: 1, lead: 1, member: 1 })
  assert.match(skipsText(u.skips), /1 --new/)
  assert.match(reworkLines(reworkOf({ done: [], inTime: [], win }), u).join('\n'), /reasons known since 2026-12-18/)
})

// ---- the commands ----
const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
{ const f = join(w.dir, 'team.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), scopeSkipped: { at: 'x', by: 'test', words: 'test' } })) }
const lead = w.addMember('lead', { role: 'lead' }), dev = w.addMember('dev', { role: 'implementer', model: 'sonnet' })
await t('task add --fixes stores the link; a bad id is refused', () => {
  assert.equal(w.as(lead, 'task', 'add', 'Original', '--for', 'dev').status, 0)
  const r = w.as(lead, 'task', 'add', 'Fix the original', '--fixes', 't1'); assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.equal(w.board().tasks.find((x) => x.title === 'Fix the original').fixes, 'T1')
  const bad = w.as(lead, 'task', 'add', 'Other', '--fixes', 'oops'); assert.notEqual(bad.status, 0); assert.match(bad.stderr + bad.stdout, /--fixes needs a task id/)
  assert.match(w.as(lead, 'task', 'show', 'T2').stdout, /fixes T1/)
})
await t('reject works on a done task: back to Doing, history says after done', () => {
  assert.equal(w.as(dev, 'task', 'take', 'T1').status, 0); assert.equal(w.as(dev, 'task', 'done', 'T1', 'ok', '--now').status, 0)
  assert.equal(w.board().tasks.find((x) => x.id === 'T1').status, 'done')
  const r = w.as(lead, 'reject', 'T1', 'still wrong'); assert.equal(r.status, 0, r.stderr + r.stdout)
  const b = w.board().tasks.find((x) => x.id === 'T1'); assert.equal(b.status, 'doing'); assert.match(b.history[b.history.length - 1].what, /^sent back \(after done\): still wrong/)
  assert.equal(completedTasks([{ ...b, status: 'done', history: [...b.history, { t: new Date().toISOString(), what: 'done: again' }] }])[0].outcome, 'rejected')
  assert.match(w.as(lead, 'reject', 'T2', 'x').stderr + '', /not in Review or done/)
})
await t('every reuse-skip is logged with a reason, a start by the person too; --new is on the start entry', () => {
  const env = { ...w.env, HC_TERMINAL_ID: lead }
  { const r0 = w.run(env, 'start', 'fresh', 'build the thing', '--new', '--effort', 'low', '--model', 'sonnet', '--reason', 'test'); assert.equal(r0.status, 0, r0.stderr + r0.stdout) }
  const st = w.log().filter((e) => e.kind === 'start' && e.to === 'fresh').pop(); assert.deepEqual(st.flags, { new: true })
  assert.deepEqual(w.log().filter((e) => e.kind === 'reuse-skip').pop().route.reason, 'new-flag')
  assert.equal(w.run({ ...w.env }, 'start', 'bypers', 'build another', '--effort', 'low', '--model', 'sonnet', '--reason', 'test').status, 0)
  const sk = w.log().filter((e) => e.kind === 'reuse-skip' && e.to === 'bypers'); assert.equal(sk.length, 1, 'a start by the person is logged'); assert.equal(sk[0].route.reason, 'person')
})
console.log(passed + ' tests passed')
