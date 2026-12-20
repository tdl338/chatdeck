#!/usr/bin/env node
// B1: plan and checkpoints: storage, the CLI, task show, and the watchdog reminder (15 minutes or a commit since the last checkpoint).
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, makeRepo, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld(); const R = makeRepo(w, 'dev'); const { g, wt } = R
const K = await import('../mods/chatdeck/bin/teamkit.mjs')
const board = { nextId: 8, tasks: [
  { id: 'T5', title: 'Dev work', status: 'doing', owner: 'dev', created: '2026-12-11T00:00:00Z', updated: '2026-12-11T00:00:00Z', history: [] },
  { id: 'T6', title: 'Old style', notes: 'n', status: 'todo', created: '2026-12-01T00:00:00Z', updated: '2026-12-01T00:00:00Z', history: [] },
] }
writeFileSync(join(w.dir, 'board.json'), JSON.stringify(board))

await t('team task plan stores the steps; without text it shows them; stray flags are refused', () => {
  const r = w.team('task', 'plan', 'T5', 'read the code|write the fix|test it'); assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(w.board().tasks[0].plan, ['read the code', 'write the fix', 'test it'])
  assert.match(w.team('task', 'plan', 'T5').stdout, /1\. read the code\n2\. write the fix/)
  assert.notEqual(w.team('task', 'plan', 'T5', 'a|b', '--bogus').status, 0)
  assert.equal(w.board().tasks[0].history.length, 0, 'no history entry')
})
await t('team task progress records the checkpoint with HEAD and dirty, and --step ticks the plan in task show', () => {
  writeFileSync(join(wt, 'x.txt'), 'wip\n')
  const r = w.team('task', 'progress', 'T5', 'read the code', '--next', 'write the fix', '--step', '1'); assert.equal(r.status, 0, r.stderr)
  const cp = w.board().tasks[0].progress[0]
  assert.equal(cp.done, 'read the code'); assert.equal(cp.next, 'write the fix'); assert.equal(cp.step, 1); assert.equal(cp.commit, R.base); assert.equal(cp.dirty, true)
  const s = w.team('task', 'show', 'T5').stdout
  assert.match(s, /\[x\] 1\. read the code/); assert.match(s, /\[ \] 2\. write the fix/); assert.match(s, /-> next: write the fix/)
})
await t('progress refuses a step beyond the plan, an unknown flag, empty text and an unknown task', () => {
  assert.match(w.team('task', 'progress', 'T5', 'x', '--step', '9').stderr, /--step is the number of a plan step \(1-3\)/)
  assert.match(w.team('task', 'progress', 'T5', 'x', '--nxt', 'y').stderr, /does not know --nxt/)
  assert.notEqual(w.team('task', 'progress', 'T5').status, 0)
  assert.notEqual(w.team('task', 'progress', 'T99', 'x').status, 0)
  assert.equal(w.board().tasks[0].progress.length, 1)
})
await t('an old task (no plan, no progress) shows and lists unchanged', () => {
  const s = w.team('task', 'show', 'T6'); assert.equal(s.status, 0); assert.doesNotMatch(s.stdout, /Plan:|Checkpoints/)
  assert.equal(w.team('board').status, 0)
})
await t('checkpointDue: 15 minutes or a new commit, once per interval', () => {
  const M = 60000, t0 = 1e12
  assert.equal(K.checkpointDue({ t: t0 + 14 * M, lastAt: t0, lastHead: 'a', head: 'a', remindedAt: null }), null)
  assert.equal(K.checkpointDue({ t: t0 + 15 * M, lastAt: t0, lastHead: 'a', head: 'a', remindedAt: null }), 'time')
  assert.equal(K.checkpointDue({ t: t0 + 2 * M, lastAt: t0, lastHead: 'a', head: 'b', remindedAt: null }), 'committed')
  assert.equal(K.checkpointDue({ t: t0 + 16 * M, lastAt: t0, lastHead: 'a', head: 'a', remindedAt: t0 + 15 * M }), null, 'reminded a minute ago')
  assert.equal(K.checkpointDue({ t: t0 + 31 * M, lastAt: t0, lastHead: 'a', head: 'a', remindedAt: t0 + 15 * M }), 'time', 'again after another interval')
  assert.equal(K.checkpointDue({ t: t0 + 99 * M, lastAt: t0 + 98 * M, lastHead: 'a', head: 'a', remindedAt: t0 }), null, 'a fresh checkpoint starts over')
})
await t('the watchdog reminds a working member that committed since its last checkpoint, once', () => {
  w.addMember('lead', { role: 'lead' }); const addr = w.addMember('dev', { cwd: wt })
  const s = w.state(); s.terminals.find((x) => x.address === addr).status = 'working'; w.writeState(s)
  const wd = () => spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env })
  g(wt, 'add', '-A'); g(wt, 'commit', '-q', '-m', 'step 2 work')
  const r = wd(); assert.equal(r.status, 0, r.stderr + r.stdout)
  const sends = () => w.calls().filter((c) => /^send .*Checkpoint now/.test(c))
  assert.equal(sends().length, 1, w.calls().join('\n') + r.stdout); assert.match(sends()[0], /committed since your last checkpoint.*team task progress T5/)
  wd(); assert.equal(sends().length, 1, 'not again at once')
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
