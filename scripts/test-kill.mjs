#!/usr/bin/env node
// The kill test (spec stream B, done_when): a fake member on a task makes a commit and an uncommitted edit, checkpoints, and is stopped.
// Resume (conversation gone) and handoff both get the branch, the uncommitted edit and the next step in the brief; the snapshot brings
// the uncommitted edit back when the tree was lost too. Everything runs in a temp home with a fake Herdr and a temp git repository.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { makeWorld, makeRepo } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld(); const R = makeRepo(w, 'dev'); const { g, wt } = R
const lead = w.addMember('lead', { role: 'lead' })
const sid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const dev = w.addMember('dev', { cwd: wt, session: sid })
const fs = await import('node:fs')
fs.appendFileSync(join(w.dir, 'log.jsonl'), JSON.stringify({ t: '2026-12-11T00:00:00Z', kind: 'start', from: 'lead', to: 'dev', address: dev, role: 'implementer', model: 'sonnet', effort: 'medium', text: 'task' }) + '\n')
writeFileSync(join(w.dir, 'board.json'), JSON.stringify({ nextId: 6, tasks: [{ id: 'T5', title: 'Fix the nudge', brief: 'The nudge fires twice; make it once.', done_when: ['one nudge per idle state', 'test added'], status: 'doing', owner: 'dev', created: '2026-12-11T00:00:00Z', updated: '2026-12-11T00:00:00Z', history: [] }] }))

// the member's work, done as the member (its terminal id), through the real CLI
await t('the fake member plans, commits, edits, checkpoints', () => {
  assert.equal(w.as(dev, 'task', 'plan', 'T5', 'find the bug|fix it|add a test').status, 0)
  writeFileSync(join(wt, 'nudge.js'), 'export const nudge = () => 1\n'); g(wt, 'add', '-A'); g(wt, 'commit', '-q', '-m', 'Find the double nudge')
  writeFileSync(join(wt, 'a.txt'), 'one fixed\n'); writeFileSync(join(wt, 'fix.js'), 'export const fix = true\n')   // uncommitted: an edit and a new file
  const r = w.as(dev, 'task', 'progress', 'T5', 'found the double nudge', '--next', 'write the fix in nudge.js', '--step', '1'); assert.equal(r.status, 0, r.stderr)
})
await t('team stop snapshots the uncommitted work, keeps the record, the worktree and the task', () => {
  const r = w.team('stop', 'dev'); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /snapshot #1/)
  assert.ok(!w.terminal(dev)); assert.ok(existsSync(wt)); assert.equal(w.board().tasks[0].owner, 'dev'); assert.equal(w.board().tasks[0].status, 'doing')
  assert.match(g(wt, 'for-each-ref', 'refs/chatdeck/wip/'), /refs\/chatdeck\/wip\/chatdeck\/T5\/1/)
})
const briefChecks = (text, { restoredFile = false } = {}) => {
  assert.match(text, /Resume brief for T5: Fix the nudge/)
  assert.match(text, /work\/dev/, 'the branch')
  assert.match(text, /Find the double nudge/, 'the commit')
  assert.match(text, /next is "write the fix in nudge\.js"/, 'the next step')
  assert.match(text, /\[x\] 1\. find the bug/); assert.match(text, /\[ \] 2\. fix it/, 'the plan with ticks')
  assert.match(text, /one nudge per idle state/, 'done when')
  assert.match(text, restoredFile ? /snapshot #1 .* was put back/ : /Uncommitted work is in the tree.*fix\.js/s, 'the uncommitted edit')
}
await t('team task handoff --dry prints the brief (tree still dirty: it names the uncommitted files)', () => {
  const r = w.team('task', 'handoff', 'T5', '--dry'); assert.equal(r.status, 0, r.stderr); briefChecks(r.stdout); assert.match(r.stdout, /a\.txt/)
})
await t('resume with the conversation gone: a new conversation in the same worktree, the brief names branch, commit, edit and next step', () => {
  const e = JSON.parse(readFileSync(join(w.dir, 'ended.json'), 'utf8')); e.dev.session = null; writeFileSync(join(w.dir, 'ended.json'), JSON.stringify(e))
  const r = w.team('resume', 'dev'); assert.equal(r.status, 0, r.stderr); const j = JSON.parse(r.stdout); assert.equal(j.resumed.length, 1, r.stdout)
  const term = w.terminal(j.resumed[0].address); assert.equal(term.cwd, wt)
  assert.ok(term.argv.includes('--session-id') && !term.argv.includes('--resume'), 'a new conversation')
  briefChecks(term.argv.at(-1)); assert.match(term.argv.at(-1), /earlier conversation could not be found/)
  assert.equal(readFileSync(join(wt, 'a.txt'), 'utf8'), 'one fixed\n', 'the edit is still in the tree')
})
await t('the worktree lost its uncommitted work: the handoff to a new member restores it from the snapshot', () => {
  w.team('stop', 'dev')   // snapshot again (tree is dirty), then lose the tree
  g(wt, 'checkout', '-q', '--', '.'); g(wt, 'reset', '-q', '--hard'); g(wt, 'clean', '-fdq')
  assert.equal(g(wt, 'status', '--porcelain'), ''); assert.ok(!existsSync(join(wt, 'fix.js')))
  const r = w.team('task', 'handoff', 'T5', '--new', 'dev2'); assert.equal(r.status, 0, r.stderr); const j = JSON.parse(r.stdout)
  assert.equal(j.worktree, wt); assert.ok(j.restored, 'restored from the snapshot')
  const term = w.terminal(j.address); assert.equal(term.cwd, wt, 'the same worktree, not a new one')
  briefChecks(term.argv.at(-1), { restoredFile: true }); assert.match(term.argv.at(-1), /handed over to you/)
  assert.equal(readFileSync(join(wt, 'fix.js'), 'utf8'), 'export const fix = true\n'); assert.equal(readFileSync(join(wt, 'a.txt'), 'utf8'), 'one fixed\n')
  assert.equal(g(wt, 'rev-parse', '--abbrev-ref', 'HEAD'), 'work/dev'); assert.equal(w.board().tasks[0].owner, 'dev2')
  assert.equal(JSON.parse(readFileSync(join(w.dir, 'worktrees.json'), 'utf8')).dev2.path, wt)
})
await t('handoff to a running member sends the brief; a working old owner is refused without --force', () => {
  const other = w.addMember('helper', { cwd: w.home })
  const r = w.team('task', 'handoff', 'T5', 'helper'); assert.equal(r.status, 0, r.stderr)
  const sent = (w.callArgs().filter((c) => c[0] === 'send' && c[1] === other)[0] || [])[2]; assert.ok(sent, 'brief sent'); briefChecks(sent, { restoredFile: false }); assert.equal(w.board().tasks[0].owner, 'helper')
  const s = w.state(); s.terminals.find((x) => x.labels['chatdeck.name'] === 'dev2').status = 'working'; w.writeState(s)
  const b = w.board(); b.tasks[0].owner = 'dev2'; writeFileSync(join(w.dir, 'board.json'), JSON.stringify(b))
  const refused = w.team('task', 'handoff', 'T5', 'helper'); assert.notEqual(refused.status, 0); assert.match(refused.stderr, /still working/)
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
