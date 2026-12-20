#!/usr/bin/env node
// T126: tasks with --not-before are locked until then (next/take/start skip them, no nagging), shown with the unlock time, and the owner (or the lead) is told once when it passes.
// Fake clock: the unlock time is moved into the past in board.json; the watchdog's --once look does the telling.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const lead = w.addMember('lead', { role: 'lead' }), dev = w.addMember('dev', { role: 'implementer' })
process.env.HERDR_APP_HOME = w.app
const K = await import('../mods/chatdeck/bin/teamkit.mjs') // after the env: it reads the app home on import
const bf = join(w.dir, 'board.json'), board = () => JSON.parse(readFileSync(bf, 'utf8')), tasks = () => board().tasks
const setNb = (id, iso) => { const b = board(); b.tasks.find((x) => x.id === id).not_before = iso; writeFileSync(bf, JSON.stringify(b)) }
const watch = () => spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env })
const unlockSends = (to) => w.callArgs().filter((c) => c[0] === 'send' && c[1] === to && /is unlocked/.test(c[2] || ''))
const days = (n) => new Date(Date.now() + n * 86400e3).toISOString()
let tid, tfree

await t('task add --not-before stores the unlock time; a bad time is refused', () => {
  const r = w.team('task', 'add', 'Compare the wakes', '--for', 'dev', '--not-before', '7d'); assert.equal(r.status, 0, r.stderr + r.stdout); const j = JSON.parse(r.stdout); tid = j.id
  assert.ok(Date.parse(j.not_before) > Date.now() + 6.9 * 86400e3 && Date.parse(j.not_before) < Date.now() + 7.1 * 86400e3)
  const f = w.team('task', 'add', 'Free task', '--for', 'dev'); tfree = JSON.parse(f.stdout).id
  assert.match(w.team('task', 'add', 'x', '--not-before', 'someday').stderr, /--not-before needs a time/); assert.equal(tasks().length, 2, 'nothing added for the bad time')
})
await t('a locked task is skipped by next and refused by take; the board shows when it unlocks', () => {
  assert.equal(K.nextTaskFor(w.teamId, 'dev').id, tfree, 'the free one comes first although the locked one was added first')
  const r = w.as(dev, 'task', 'take', tid); assert.notEqual(r.status, 0); assert.match(r.stderr, /is locked until/); assert.equal(tasks().find((x) => x.id === tid).status, 'todo')
  assert.match(w.team('board').stdout, new RegExp(tid + '.*\\(locked until '))
  assert.equal(K.isLocked(tasks().find((x) => x.id === tid)), true)
})
await t('the watchdog does not nag about a locked task or tell anyone', () => {
  const b = board(); b.tasks.find((x) => x.id === tfree).status = 'done'; writeFileSync(bf, JSON.stringify(b)); const n = w.callArgs().length; watch()
  assert.equal(unlockSends(dev).length + unlockSends(lead).length, 0); assert.equal(w.callArgs().slice(n).filter((c) => c[0] === 'send' && c[1] === dev && new RegExp(tid).test(c[2] || '')).length, 0, 'no stall nudge for the locked task')
})
await t('at the unlock time the owner is told ONCE, it is logged, and the task is then an ordinary todo', () => {
  setNb(tid, new Date(Date.now() - 1000).toISOString()); watch()
  const s = unlockSends(dev); assert.equal(s.length, 1, 'one message'); assert.match(s[0][2], new RegExp(tid + ' .*is unlocked, start it: team task take ' + tid))
  assert.equal(tasks().find((x) => x.id === tid).unlock_told, true); assert.match(readFileSync(join(w.dir, 'log.jsonl'), 'utf8'), new RegExp(tid + ' unlocked: dev told'))
  watch(); assert.equal(unlockSends(dev).length, 1, 'not repeated'); assert.equal(K.nextTaskFor(w.teamId, 'dev').id, tid)
  const r = w.as(dev, 'task', 'take', tid); assert.equal(r.status, 0, r.stderr)
})
await t('an unowned task unlocks to the lead; edit --not-before sets and clears (and re-arms the notice)', () => {
  const r = w.team('task', 'add', 'Unowned later', '--not-before', '2h'); const id = JSON.parse(r.stdout).id
  assert.equal(w.team('task', 'edit', id, '--not-before', 'none').status, 0); assert.equal(tasks().find((x) => x.id === id).not_before, null)
  assert.equal(w.team('task', 'edit', id, '--not-before', '1d').status, 0); assert.ok(Date.parse(tasks().find((x) => x.id === id).not_before) > Date.now())
  setNb(id, new Date(Date.now() - 1000).toISOString()); watch(); const s = unlockSends(lead); assert.equal(s.length, 1); assert.match(s[0][2], /has no owner/)
})
await t('T140 --after none (also off, clear) clears the dependency like --not-before none, on edit and on add; a task id still sets it', () => {
  const id = JSON.parse(w.team('task', 'add', 'Chained', '--after', 'T1').stdout).id; assert.equal(tasks().find((x) => x.id === id).after, 'T1')
  assert.equal(w.team('task', 'edit', id, '--after', 'none').status, 0); assert.equal(tasks().find((x) => x.id === id).after, null)
  assert.equal(w.team('task', 'edit', id, '--after', 't2').status, 0); assert.equal(tasks().find((x) => x.id === id).after, 'T2')
  assert.equal(w.team('task', 'edit', id, '--after', 'NONE').status, 0); assert.equal(tasks().find((x) => x.id === id).after, null)
  assert.equal(w.team('task', 'edit', id, '--after', 'T3').status, 0); assert.equal(w.team('task', 'edit', id, '--after', 'clear').status, 0); assert.equal(tasks().find((x) => x.id === id).after, null)
  const id2 = JSON.parse(w.team('task', 'add', 'Free', '--after', 'none').stdout).id; assert.equal(tasks().find((x) => x.id === id2).after, null)
})
await t('the idle nudge does not count a locked task as open work (control: the same task unlocked does nudge)', () => {
  const idleNudges = () => w.callArgs().filter((c) => c[0] === 'send' && c[1] === lead && /Everyone has been idle/.test(c[2] || '')).length
  const setBoard = (nb) => { const b = board(); b.tasks = b.tasks.map((x) => ({ ...x, status: 'done' })); b.tasks.push({ id: 'T900', title: 'Wake comparison', status: 'todo', owner: 'lead', not_before: nb, unlock_told: true, history: [], created: new Date().toISOString(), updated: '2020-01-01T00:00:00Z' }); writeFileSync(bf, JSON.stringify(b)) }
  const idleFor10 = () => writeFileSync(join(w.dir, 'watch-state.json'), JSON.stringify({ members: {}, idleSince: Date.now() - 10 * 60000, idleNudged: false, limitStopped: {}, emptySince: null }))
  setBoard(null); idleFor10(); const before = idleNudges(); watch(); assert.equal(idleNudges(), before + 1, 'control: an open task makes the lead be nudged')
  setBoard(days(6)); idleFor10(); const n = idleNudges(); watch(); assert.equal(idleNudges(), n, 'only a locked task: no nudge')
  const st = JSON.parse(readFileSync(join(w.dir, 'watch-state.json'), 'utf8')); assert.equal(st.idleNudged, true, 'the state is settled, so it stays quiet for the whole lock')
  assert.match(w.team('board').stdout, /LOCKED\n\s+T900.*locked until/)
})
console.log('notbefore: ' + passed + ' tests passed')
