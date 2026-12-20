#!/usr/bin/env node
// B9: the lead's state after a compaction: open asks with their tasks, interrupted and in-review tasks, installed-not-released, questions for the
// person and the active standing authorizations. A member's brief is unchanged.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { makeWorld } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld()
w.addMember('lead', { role: 'lead' }); w.addMember('dev')
const J = (f, o) => writeFileSync(join(w.dir, f), JSON.stringify(o))
const task = (o) => ({ created: 'x', updated: 'x', history: [], ...o })
J('board.json', { nextId: 9, tasks: [
  task({ id: 'T1', title: 'Fix the nudge', status: 'doing', owner: 'dev', interrupted: { at: '2026-12-11T10:00:00Z', owner: 'dev' } }),
  task({ id: 'T2', title: 'Tidy the docs', status: 'review', owner: 'docs' }),
  task({ id: 'T3', title: 'Old fix', status: 'done', owner: 'dev', stage: 'installed' }),
  task({ id: 'T4', title: 'Shipped', status: 'done', owner: 'dev', stage: 'released' }),
] })
J('requests.json', [{ id: 'R3', status: 'open', from: 'lead', to: 'dev', text: 'Is the nudge fix safe to install?' }, { id: 'R4', status: 'answered', from: 'lead', to: 'dev', text: 'old' }])
J('questions.json', [{ id: 'Q1', status: 'open', q: 'Release 0.1.23 now or wait?', default: 'wait' }, { id: 'Q2', status: 'answered', q: 'done' }])
mkdirSync(join(w.app, 'chatdeck-data'), { recursive: true })
const soon = new Date(Date.now() + 5 * 86400e3).toISOString(), past = new Date(Date.now() - 86400e3).toISOString()
writeFileSync(join(w.app, 'chatdeck-data', 'policy.json'), JSON.stringify({ policies: [
  { id: 'P1', kind: 'install', scope: { team: w.teamId, branch: 'heal/*' }, conditions: [], by: 'person', at: past, expires: soon },
  { id: 'P2', kind: 'rm', scope: {}, conditions: [], by: 'person', at: past, expires: past },
  { id: 'P3', kind: 'install', scope: { team: w.teamId }, conditions: [], by: 'person', at: past, expires: soon, revoked: { at: past, by: 'person' } },
] }))

await t('the lead brief lists asks with their tasks, interrupted, review, installed-not-released, questions and active policies', () => {
  const r = w.team('brief', '--name', 'lead'); assert.equal(r.status, 0, r.stderr)
  const o = r.stdout
  assert.match(o, /Open requests: R3 lead→dev \(on T1\) "Is the nudge fix safe to install\?"/); assert.doesNotMatch(o, /R4/)
  assert.match(o, /Interrupted.*T1 \(dev: team resume dev\)/)
  assert.match(o, /In review.*T2 "Tidy the docs" \(docs\)/)
  assert.match(o, /Installed but not released: T3\b/); assert.doesNotMatch(o, /Installed but not released:.*T4/)
  assert.match(o, /Questions waiting for the person: Q1 "Release 0\.1\.23 now or wait\?" \(default: wait\)/); assert.doesNotMatch(o, /Q2/)
  assert.match(o, /Standing authorizations: P1 install heal\/\*/); assert.doesNotMatch(o, /P2 |P3 /)
  assert.match(o, /Board: todo 0, doing 1, review 1/)
})
await t('a member brief does not carry the lead state', () => {
  const o = w.team('brief', '--name', 'dev').stdout
  assert.doesNotMatch(o, /Standing authorizations|Installed but not released/); assert.match(o, /Your state now/)
})
await t('an empty team brief has none of the new lines', () => {
  J('board.json', { nextId: 1, tasks: [] }); J('requests.json', []); J('questions.json', []); writeFileSync(join(w.app, 'chatdeck-data', 'policy.json'), '[]')
  const o = w.team('brief', '--name', 'lead').stdout.split('The team now')[1]; assert.ok(o); assert.doesNotMatch(o, /Open requests|Interrupted|In review|Installed but|Questions waiting|Standing/)
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
