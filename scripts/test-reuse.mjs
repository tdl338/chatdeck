#!/usr/bin/env node
// T202: the reuse check also runs for short-helper starts; role and model are hints for Jev, not filters; every skipped or declined reuse is logged (kind reuse-skip). Jev is stubbed (lib-jevstub.mjs).
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
import { reuseSkip, idleWorkers, askedHint } from '../mods/chatdeck/bin/reuse.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

await t('reuseSkip: why the check does not run, null when it does', () => {
  assert.equal(reuseSkip({ byYou: false, forceNew: false, jev: true, idle: 1 }), null)
  assert.match(reuseSkip({ byYou: true, forceNew: false, jev: true, idle: 1 }), /person/)
  assert.equal(reuseSkip({ byYou: false, forceNew: true, jev: true, idle: 1 }), '--new')
  assert.match(reuseSkip({ byYou: false, forceNew: false, jev: false, idle: 1 }), /Jev is off/)
  assert.match(reuseSkip({ byYou: false, forceNew: false, jev: true, idle: 0 }), /nobody idle/)
})
await t('idleWorkers: role and model do not exclude; lead, short helpers, busy and working members do', () => {
  const m = (name, labels, status = 'idle') => ({ name, status, labels })
  const roster = [m('a', { role: 'implementer', 'chatdeck.model': 'sonnet' }), m('b', { role: 'reviewer', 'chatdeck.model': 'opus' }), m('l', { role: 'lead' }), m('h', { role: 'helper', life: 'short' }), m('busy', { role: 'implementer' }), m('w', { role: 'implementer' }, 'working'), m('d', { role: 'tester' }, 'done')]
  const got = idleWorkers(roster, { nameOf: (x) => x.name, openOn: (n) => n === 'busy' }).map((x) => x.name)
  assert.deepEqual(got, ['a', 'b', 'd'])
  assert.deepEqual(idleWorkers(roster, { nameOf: (x) => x.name, openOn: () => false, wantWorktree: true, worktreeOk: (x) => x.name === 'b' }).map((x) => x.name), ['b'])
})
await t('askedHint: differing role or model is a hint, a match is said too', () => {
  const h = askedHint({ labels: { role: 'implementer', 'chatdeck.model': 'sonnet' } }, { role: 'reviewer', model: 'opus' })
  assert.match(h, /Differs from the start: role implementer, asked reviewer; model sonnet, asked opus \(a hint only/)
  assert.match(askedHint({ labels: { role: 'reviewer', 'chatdeck.model': 'opus' } }, { role: 'reviewer', model: 'opus' }), /Matches the start: role and model/)
  assert.equal(askedHint({ labels: { role: 'reviewer' } }, {}), '')
})

// ---- the whole command, with Jev stubbed ----
const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
{ const f = join(w.dir, 'team.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), scopeSkipped: { at: 'x', by: 'test', words: 'test' } })) }
const lead = w.addMember('lead', { role: 'lead' }), dev = w.addMember('dev', { role: 'implementer', model: 'sonnet' })
const stubLog = join(w.home, 'jev-stub.jsonl'), stub = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'lib-jevstub.mjs')).href
const jevReqs = () => existsSync(stubLog) ? readFileSync(stubLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
const start = (answer, ...a) => {
  const env = { ...w.env, HC_TERMINAL_ID: lead, TYPESAFE_API_KEY: 'test-key', CHATDECK_JEV: 'on', NODE_OPTIONS: '--import ' + stub, JEV_STUB_LOG: stubLog, JEV_STUB_ANSWER: JSON.stringify(answer) }
  return w.run(env, 'start', ...a, '--effort', 'low')
}
const skips = () => w.log().filter((e) => e.kind === 'reuse-skip')
const helperStart = (name, answer, ...more) => start(answer, name, 'review the cache change in cache.mjs', '--helper', 'short', '--role', 'reviewer', '--model', 'opus', '--task', 'Review cache ' + name, ...more)

await t('a helper start asks Jev; the idle implementer is offered although role and model differ; Jev says reuse: no new member, task on the board for dev', () => {
  const r = helperStart('rev1', { choice: 'dev', probabilities: { dev: 0.9, new: 0.1 } })
  assert.equal(r.status, 0, r.stderr + r.stdout); const o = JSON.parse(r.stdout); assert.equal(o.reused, 'dev', r.stdout); assert.equal(o.started, undefined)
  const q = jevReqs().pop(); assert.ok(q.questions.pick.criteria.dev, 'dev is a candidate'); assert.match(q.questions.pick.criteria.dev, /Differs from the start: role implementer, asked reviewer; model sonnet, asked opus/)
  assert.match(q.questions.pick.instructions, /hint, not a requirement/); assert.match(q.questions.pick.instructions, /This start is a short helper/)
  assert.match(w.callArgs().filter((c) => c[0] === 'send' && c[1] === dev).pop()[2], /Next task from lead: review the cache change/)
  assert.ok(w.log().some((e) => e.kind === 'reuse' && e.to === 'dev'), 'the reuse is logged'); assert.equal(skips().length, 0)
  assert.equal(w.board().tasks.find((x) => x.id === o.task).owner, 'dev')
})
await t('Jev says new: the helper starts, and the reason is logged', () => {
  // dev now has the task from the test above: give it back so it is idle again
  assert.equal(w.as(dev, 'task', 'done', 'T1', 'ok', '--now').status, 0)
  const n = jevReqs().length, r = helperStart('rev2', { choice: 'new', probabilities: { new: 0.9, dev: 0.1 } })
  assert.equal(r.status, 0, r.stderr + r.stdout); assert.equal(JSON.parse(r.stdout).started, 'rev2'); assert.equal(jevReqs().length, n + 1, 'Jev was asked')
  assert.match(skips().pop().route.why, /Jev: nobody idle fits \(p 0\.9\)/)
})
await t('Jev unsure or failing: started new, reason logged', () => {
  const r = helperStart('rev3', { choice: 'dev', probabilities: { dev: 0.4, new: 0.35 } })
  assert.equal(JSON.parse(r.stdout).started, 'rev3'); assert.match(skips().pop().route.why, /no answer \(unsure \(0\.40\)\)/)
})
await t('--new forces a fresh start without asking Jev, and says why in the log', () => {
  const n = jevReqs().length, r = helperStart('rev4', { choice: 'dev', probabilities: { dev: 0.99 } }, '--new')
  assert.equal(JSON.parse(r.stdout).started, 'rev4'); assert.equal(jevReqs().length, n); assert.equal(skips().pop().route.why, '--new')
})
await t('Jev off: started new, logged', () => {
  const env = { ...w.env, HC_TERMINAL_ID: lead, CHATDECK_JEV: 'off' }
  const r = w.run(env, 'start', 'rev5', 'review it', '--helper', 'short', '--model', 'haiku', '--effort', 'low', '--task', 'Review five')
  assert.equal(JSON.parse(r.stdout).started, 'rev5'); assert.match(skips().pop().route.why, /Jev is off/)
})
await t('nobody idle: logged as such, Jev not asked', () => {
  const add = w.as(lead, 'task', 'add', 'busy work for dev', '--for', 'dev'); assert.equal(add.status, 0, add.stderr + add.stdout)
  const n = jevReqs().length, r = helperStart('rev6', { choice: 'dev', probabilities: { dev: 0.9 } })
  assert.equal(JSON.parse(r.stdout).started, 'rev6'); assert.equal(jevReqs().length, n); assert.match(skips().pop().route.why, /nobody idle/)
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
