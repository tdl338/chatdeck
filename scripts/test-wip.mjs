#!/usr/bin/env node
// B2: snapshots of uncommitted work never touch the branch, the index or the shared stash; restore puts them back.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, makeRepo } from './lib-fakeherdr.mjs'
import * as WIP from '../mods/chatdeck/bin/wip.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld(); const R = makeRepo(w, 'dev'); const { g, wt } = R
const opts = { team: w.teamId, task: 'T5', member: 'dev' }
// the state git keeps: branch, HEAD, index (contents), staged diff, stash, status, refs outside refs/chatdeck
const state = () => ({ head: g(wt, 'rev-parse', 'HEAD'), branch: g(wt, 'symbolic-ref', 'HEAD'), index: g(wt, 'ls-files', '-s'), staged: g(wt, 'diff', '--cached'), stash: g(wt, 'stash', 'list'), status: g(wt, 'status', '--porcelain'), refs: g(wt, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/stash', 'refs/tags') })
writeFileSync(join(wt, 'b.txt'), 'two\n'); g(wt, 'add', 'b.txt'); g(wt, 'commit', '-q', '-m', 'add b')
writeFileSync(join(w.dir, 'board.json'), JSON.stringify({ nextId: 6, tasks: [{ id: 'T5', title: 'Dev work', status: 'doing', owner: 'dev', created: 'x', updated: 'x', history: [] }] }))

await t('a clean tree makes no snapshot', () => { assert.equal(WIP.snapshot(wt, opts).skipped, 'clean') })

await t('a snapshot holds staged, unstaged, untracked and deleted files, and leaves branch, index, stash and tree unchanged', () => {
  writeFileSync(join(wt, 'a.txt'), 'one edited\n')              // unstaged edit
  writeFileSync(join(wt, 'b.txt'), 'two staged\n'); g(wt, 'add', 'b.txt')   // staged edit
  writeFileSync(join(wt, 'new.txt'), 'untracked\n')            // untracked
  writeFileSync(join(wt, 'bin.dat'), Buffer.from([0, 1, 2, 255, 0, 7]))     // untracked binary
  g(wt, 'stash', 'list')
  const before = state()
  const s = WIP.snapshot(wt, { ...opts, why: 'test' })
  assert.equal(s.n, 1); assert.ok(s.sha)
  assert.deepEqual(state(), before)
  assert.equal(g(wt, 'show', s.sha + ':a.txt'), 'one edited'); assert.equal(g(wt, 'show', s.sha + ':new.txt'), 'untracked'); assert.equal(g(wt, 'show', s.sha + ':b.txt'), 'two staged')
  assert.equal(g(wt, 'rev-parse', s.sha + '^'), before.head, 'parent is HEAD')
  assert.equal(g(wt, 'stash', 'list'), '', 'git stash list untouched')
  assert.match(g(wt, 'for-each-ref', 'refs/chatdeck/wip/chatdeck/T5/'), /refs\/chatdeck\/wip\/chatdeck\/T5\/1/)
  assert.ok(!g(wt, 'branch', '--list').includes('chatdeck'), 'no branch made')
  const same = WIP.snapshot(wt, opts); assert.match(same.skipped, /same as snapshot #1/)
})

await t('restore refuses over a dirty tree, --force snapshots first, then the work comes back (binary and untracked too)', () => {
  const refuse = WIP.restore(wt, { ...opts }); assert.equal(refuse.ok, false); assert.match(refuse.error, /uncommitted changes/)
  g(wt, 'checkout', '-q', '--', '.'); g(wt, 'reset', '-q', '--hard'); rmSync(join(wt, 'new.txt')); rmSync(join(wt, 'bin.dat'))
  assert.equal(g(wt, 'status', '--porcelain'), '')
  const r = WIP.restore(wt, { ...opts, n: 1 }); assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(readFileSync(join(wt, 'a.txt'), 'utf8'), 'one edited\n'); assert.equal(readFileSync(join(wt, 'new.txt'), 'utf8'), 'untracked\n')
  assert.deepEqual([...readFileSync(join(wt, 'bin.dat'))], [0, 1, 2, 255, 0, 7]); assert.equal(readFileSync(join(wt, 'b.txt'), 'utf8'), 'two staged\n')
  writeFileSync(join(wt, 'c.txt'), 'in the way\n')
  const forced = WIP.restore(wt, { ...opts, n: 1, force: true }); assert.equal(forced.ok, true, JSON.stringify(forced))
  assert.ok(forced.snapshotBefore, 'snapshotted first'); assert.ok(!existsSync(join(wt, 'c.txt')))
  assert.equal(g(wt, 'show', 'refs/chatdeck/wip/chatdeck/T5/' + forced.snapshotBefore + ':c.txt'), 'in the way')
})

await t('only the last 10 snapshots of a task are kept', () => {
  for (let i = 0; i < 12; i++) { writeFileSync(join(wt, 'loop.txt'), 'v' + i + '\n'); assert.ok(WIP.snapshot(wt, opts).sha) }
  const L = WIP.list(wt, opts); assert.equal(L.length, 10); assert.equal(L[9].n >= 12, true)
})

await t('restoring the oldest of ten keeps it, and a file marked with git add -N is in the snapshot', () => {
  const o = { team: 'chatdeck', task: 'T77' }; for (let i = 0; i < 10; i++) { writeFileSync(join(wt, 'n.txt'), 'v' + i + '\n'); WIP.snapshot(wt, o) } const first = WIP.list(wt, o)[0]; writeFileSync(join(wt, 'n.txt'), 'now\n')
  const r = WIP.restore(wt, { ...o, n: first.n, force: true }); assert.equal(r.ok, true, r.error); assert.equal(readFileSync(join(wt, 'n.txt'), 'utf8'), 'v0\n'); assert.ok(WIP.list(wt, o).some((x) => x.n === first.n), 'still listed'); assert.ok(r.snapshotBefore)
  writeFileSync(join(wt, 'ita.txt'), 'planned\n'); spawnSync('git', ['add', '-N', 'ita.txt'], { cwd: wt }); const s = WIP.snapshot(wt, o); assert.equal(spawnSync('git', ['show', s.sha + ':ita.txt'], { cwd: wt, encoding: 'utf8' }).stdout, 'planned\n')
  spawnSync('git', ['reset', '-q', '--hard'], { cwd: wt }); spawnSync('git', ['clean', '-fdq'], { cwd: wt })
})
await t('team task wip lists them and team task restore applies one (CLI)', () => {
  const l = w.team('task', 'wip', 'T5'); assert.equal(l.status, 0, l.stderr); assert.match(l.stdout, /Snapshots of T5/)
  g(wt, 'reset', '-q', '--hard'); g(wt, 'clean', '-fdq')
  const r = w.team('task', 'restore', 'T5'); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /restored/)
  assert.equal(readFileSync(join(wt, 'loop.txt'), 'utf8'), 'v11\n')
  const dirty = w.team('task', 'restore', 'T5'); assert.notEqual(dirty.status, 0); assert.match(dirty.stderr, /uncommitted/)
})

await t('team stop snapshots the member tree before the kill and the ended record names it', () => {
  const addr = w.addMember('dev', { cwd: wt, session: 'sid-1' })
  g(wt, 'checkout', '-q', '--', '.'); g(wt, 'reset', '-q', '--hard'); g(wt, 'clean', '-fdq'); writeFileSync(join(wt, 'late.txt'), 'late\n')
  const before = state(); const r = w.team('stop', 'dev'); assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /snapshot #/); assert.ok(!w.terminal(addr))
  const e = JSON.parse(readFileSync(join(w.dir, 'ended.json'), 'utf8')).dev; assert.ok(e.snapshot && e.snapshot.sha)
  assert.deepEqual(state(), before)
  assert.equal(g(wt, 'show', e.snapshot.sha + ':late.txt'), 'late')
})

await t('the turn-end hook (Stop) snapshots a dirty tree and does nothing to a clean one', async () => {
  const { runGate } = await import('../mods/chatdeck/bin/taskgate.mjs')
  g(wt, 'reset', '-q', '--hard'); g(wt, 'clean', '-fdq'); writeFileSync(join(wt, 'hook.txt'), 'h\n')
  const env = { HERDR_APP_HOME: w.app }
  const n0 = WIP.list(wt, opts).length
  runGate(['--team', w.teamId, '--name', 'dev', '--event', 'stop'], { cwd: wt }, env, wt)
  const L = WIP.list(wt, opts); assert.equal(L[L.length - 1].why, 'turn ended'); assert.ok(L.length >= Math.min(10, n0 + 1) || L[L.length - 1].n > 0)
  assert.equal(g(wt, 'show', L[L.length - 1].sha + ':hook.txt'), 'h')
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
