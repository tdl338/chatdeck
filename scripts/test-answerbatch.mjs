#!/usr/bin/env node
// T105: the person's answers are recorded at once but reach the lead in ONE message, from the watchdog, once no new answer came for 30 s.
// The clock is the file's own: answers are aged by rewriting answeredAt (the watchdog's --once look is the only thing that delivers, so Coordination is not involved).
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
const lead = w.addMember('lead', { role: 'lead' })
process.env.HERDR_APP_HOME = w.app
const { answersDue, answerGroups, answerBatchText } = await import('../mods/chatdeck/bin/teamkit.mjs') // after the env: it reads the app home on import
const J = (f, v) => writeFileSync(join(w.dir, f), JSON.stringify(v))
const qs = () => JSON.parse(readFileSync(join(w.dir, 'questions.json'), 'utf8'))
const ago = (s) => new Date(Date.now() - s * 1000).toISOString()
const q = (id, extra = {}) => ({ id, q: 'Question ' + id + '?', status: 'open', options: ['Yes', 'No'], default: 'Yes', reversible: true, from: 'lead', at: ago(600), ...extra })
J('questions.json', [q('Q1'), q('Q2'), q('Q3', { deadline: ago(5) }), q('Q9', { deadline: undefined, reversible: false })]) // Q9 stays open (no deadline passed...) so the lead's debounce applies until the T190 tests below // Q3's deadline already passed
const watch = () => spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env })
const answerSends = () => w.callArgs().filter((c) => c[0] === 'send' && c[1] === lead && /Answer to|answers from the person/.test(c[2] || ''))
const logText = () => readFileSync(join(w.dir, 'log.jsonl'), 'utf8')

await t('team answer records at once and sends nothing', () => {
  const n = w.callArgs().length
  for (const [id, a] of [['Q1', 'Yes'], ['Q2', 'No']]) { const r = w.team('answer', id, a); assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).queued, true) }
  assert.deepEqual(qs().slice(0, 2).map((x) => [x.status, x.answer, x.delivered]), [['answered', 'Yes', false], ['answered', 'No', false]])
  assert.equal(w.callArgs().slice(n).filter((c) => c[0] === 'send').length, 0, 'no message to the lead yet')
})
await t('within 30 s of the last answer the watchdog delivers nothing', () => { watch(); assert.equal(answerSends().length, 0) })
await t('a queued answer is not defaulted by its passed deadline, and the open one is', () => {
  J('questions.json', qs().map((x) => x.id === 'Q3' ? { ...x, status: 'answered', answer: 'No', answeredAt: ago(5), delivered: false } : x)); watch()
  assert.equal(qs().find((x) => x.id === 'Q3').status, 'answered', 'Q3 stays answered; the sweep only takes open questions')
  J('questions.json', qs().map((x) => x.id === 'Q3' ? { ...x, status: 'answered', answeredAt: ago(1000), delivered: true } : x))
})
await t('after 30 s quiet all queued answers arrive as ONE message, one batch line is logged, and it is not sent again', () => {
  J('questions.json', qs().map((x) => x.status === 'answered' && x.delivered === false ? { ...x, answeredAt: ago(31) } : x)); watch()
  const s = answerSends(); assert.equal(s.length, 1, 'one message: ' + s.length); assert.match(s[0][2], /2 answers from the person/); assert.ok(s[0][2].includes('Q1') && s[0][2].includes('Q2') && /Yes/.test(s[0][2]) && /No/.test(s[0][2]))
  assert.ok(qs().filter((x) => x.id !== 'Q3' && x.status === 'answered').every((x) => x.delivered === true)); assert.equal((logText().match(/answers? from the person delivered in one message/g) || []).length, 1)
  watch(); assert.equal(answerSends().length, 1, 'not repeated')
})
await t('a later single answer is delivered on its own after its own 30 s', () => {
  J('questions.json', [...qs(), q('Q4')]); w.team('answer', 'Q4', 'Yes'); watch(); assert.equal(answerSends().length, 1, 'too early')
  J('questions.json', qs().map((x) => x.id === 'Q4' ? { ...x, answeredAt: ago(40) } : x)); watch(); assert.equal(answerSends().length, 2); assert.match(answerSends()[1][2], /^<team-message from="you">Answer to Q4/)
})
await t('answersDue with a fake clock: nothing before the debounce, all of them after; debounce 0 is at once', () => {
  const at = Date.parse(qs().find((x) => x.id === 'Q4').answeredAt); J('questions.json', qs().map((x) => x.id === 'Q4' ? { ...x, delivered: false } : x))
  assert.equal(answersDue(w.teamId, at + 29999).length, 0); assert.equal(answersDue(w.teamId, at + 30000).length, 1); assert.equal(answersDue(w.teamId, at, 0).length, 1)
  assert.match(answerBatchText(answersDue(w.teamId, at + 30000)), /^Answer to Q4/)
})
await t('T190: with the asker\'s last open question answered, its answers go at once; another asker\'s open question does not hold them', () => {
  const n = answerSends().length
  J('questions.json', [...qs().map((x) => x.id === 'Q4' ? { ...x, delivered: false, answeredAt: ago(1) } : x), q('Q7', { from: 'someone' })]) // Q9 (lead) still open: Q4 waits
  watch(); assert.equal(answerSends().length, n, 'lead still has Q9 open: debounce holds')
  w.team('answer', 'Q9', 'Yes'); watch()
  const s = answerSends().slice(n); assert.equal(s.length, 1, 'one batch at once, no wait: ' + s.length); assert.match(s[0][2], /2 answers from the person/); assert.ok(s[0][2].includes('Q4') && s[0][2].includes('Q9'))
  assert.equal(qs().find((x) => x.id === 'Q7').status, 'open'); assert.ok(qs().filter((x) => x.id === 'Q4' || x.id === 'Q9').every((x) => x.delivered === true))
})
await t('T190: answersDue/answerGroups per asker with a fake clock', () => {
  const at = Date.now()
  J('questions.json', [q('A1', { from: 'bob', status: 'answered', answer: 'x', answeredAt: new Date(at).toISOString(), delivered: false }), q('A2', { from: 'bob' }), q('A3', { from: 'amy', status: 'answered', answer: 'y', answeredAt: new Date(at).toISOString(), delivered: false })])
  assert.deepEqual(Object.keys(answerGroups(w.teamId, at)), ['amy'], 'amy has nothing open: at once; bob has A2 open: waits')
  assert.deepEqual(Object.keys(answerGroups(w.teamId, at + 30000)).sort(), ['amy', 'bob'])
  assert.deepEqual(answersDue(w.teamId, at).map((x) => x.id), ['A3']); assert.equal(answersDue(w.teamId, at + 30000).length, 2)
})
console.log('answerbatch: ' + passed + ' tests passed')
