#!/usr/bin/env node
// team convert: a short helper becomes a full member and back (labels, messages, resume records, refusals). Fake Herdr only.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeWorld } from './lib-fakeherdr.mjs'
import { resumableOf } from '../mods/chatdeck/bin/resumable.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld()
const lead = w.addMember('lead', { role: 'lead' })
const dash = w.addMember('dash', { role: 'helper', life: 'short', starter: 'lead' })
const dev = w.addMember('dev')
const kid = w.addMember('kid', { role: 'helper', life: 'short', starter: 'dev' })
const board = (tasks) => writeFileSync(join(w.dir, 'board.json'), JSON.stringify({ nextId: 9, tasks }))
board([{ id: 'T7', title: 'Design', status: 'review', owner: 'dash', created: '2026-12-11T00:00:00Z', updated: '2026-12-11T00:00:00Z', history: [] }])
for (const [n, a, life] of [['dash', dash, 'short'], ['dev', dev, 'worker']]) appendFileSync(join(w.dir, 'log.jsonl'), JSON.stringify({ t: '2026-12-11T00:00:00Z', kind: 'start', from: 'lead', to: n, address: a, role: 'implementer', life, text: 'x' }) + '\n')
const sent = () => w.callArgs().filter((a) => a[0] === 'send').map((a) => a.join(' '))

await t('a member cannot convert', () => { const r = w.as(dev, 'convert', 'dash', '--member'); assert.notEqual(r.status, 0); assert.match(r.stderr, /lead/) })
await t('needs exactly one of --member / --helper', () => { assert.notEqual(w.as(lead, 'convert', 'dash').status, 0); assert.notEqual(w.as(lead, 'convert', 'dash', '--member', '--helper').status, 0) })
await t('the lead cannot be converted', () => { assert.notEqual(w.as(lead, 'convert', 'lead', '--helper').status, 0) })
await t('helper -> member: labels, review kept, message, log, resume list', () => {
  assert.ok(!resumableOf(w.log(), []).some((x) => x.name === 'dash'), 'a short helper is not resumable')
  const r = w.as(lead, 'convert', 'dash', '--member'); assert.equal(r.status, 0, r.stderr)
  const L = w.terminal(dash).labels; assert.equal(L.life, 'worker'); assert.ok(!L['chatdeck.starter'])
  assert.equal(w.board().tasks[0].status, 'review', 'its task stays in Review')
  assert.ok(sent().some((s) => /full member/.test(s) && /stays in Review|stays after/.test(s)))
  assert.ok(w.log().some((e) => e.kind === 'convert' && e.to === 'dash' && e.life === 'worker'))
  assert.ok(resumableOf(w.log(), []).some((x) => x.name === 'dash'), 'now resumable as a member')
  assert.match(w.as(lead, 'convert', 'dash', '--member').stdout, /unchanged/)
})
await t('member -> helper is refused while it has live helpers', () => { const r = w.as(lead, 'convert', 'dev', '--helper'); assert.notEqual(r.status, 0); assert.match(r.stderr, /kid/); assert.equal(w.terminal(dev).labels.life, undefined) })
await t('member -> helper: life=short, starter=lead, message, not resumable', () => {
  const r = w.as(lead, 'convert', 'dash', '--helper'); assert.equal(r.status, 0, r.stderr)
  const L = w.terminal(dash).labels; assert.equal(L.life, 'short'); assert.equal(L['chatdeck.starter'], 'lead')
  assert.ok(sent().some((s) => /short-lived helper/.test(s)))
  assert.ok(!resumableOf(w.log(), []).some((x) => x.name === 'dash'))
})
await t('the person can convert too (no terminal)', () => { const r = w.team('convert', 'dash', '--member'); assert.equal(r.status, 0, r.stderr); assert.equal(w.terminal(dash).labels.life, 'worker') })
await t('unknown member is refused', () => assert.notEqual(w.as(lead, 'convert', 'nobody', '--member').status, 0))
console.log('convert: ' + passed + ' passed')
