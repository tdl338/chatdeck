#!/usr/bin/env node
// An answer from the phone page goes to the team the way one from Coordination does (bin/phoneanswer.mjs with the real `team answer`), and a permission never does.
import './lib-testenv.mjs' // first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
import { phoneData, nowFile, mayFile } from '../mods/chatdeck/bin/phonedata.mjs'
import { sentLately } from '../mods/chatdeck/bin/phonelog.mjs'
import { phoneAnswer } from '../mods/chatdeck/bin/phoneanswer.mjs'
import { answerBatchText } from '../mods/chatdeck/bin/teamkit.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

const w = makeWorld(), dir = join(w.app, 'chatdeck-data', 'teams', w.teamId), file = join(dir, 'questions.json'), env = { ...w.env, HERDR_APP_HOME: w.app }
const q = (id, more = {}) => ({ id, status: 'open', at: new Date().toISOString(), style: 'card', q: 'Where should the total go?', options: ['Above', '--team below'], default: 'Above', from: 'lead', ...more })
const put = (...l) => writeFileSync(file, JSON.stringify(l)), all = () => JSON.parse(readFileSync(file, 'utf8')), is = (id) => all().find((x) => x.id === id), log = () => readFileSync(join(dir, 'log.jsonl'), 'utf8').trim().split('\n').map((x) => JSON.parse(x)).filter((e) => e.kind === 'answer')
mkdirSync(join(w.app, 'chatdeck-data', 'phone'), { recursive: true }); writeFileSync(nowFile(env), JSON.stringify({ at: 1, teams: [{ id: w.teamId, name: 'Demo', members: [] }] }))
const answer = phoneAnswer(phoneData(env), env)

await t('a choice, several picks and typed words arrive, marked as from the phone', async () => {
  put(q('Q1'), q('Q2', { style: 'checklist', multi: true, options: ['A', 'B', 'C'] }), q('Q3'), q('Q4'))
  assert.deepEqual(await answer(w.teamId, 'Q1', { picks: [2] }), { ok: true }); assert.deepEqual([is('Q1').status, is('Q1').answer, is('Q1').phone], ['answered', '--team below', true])
  assert.deepEqual(await answer(w.teamId, 'Q2', { picks: [3, 1] }), { ok: true }); assert.equal(is('Q2').answer, 'A; C')
  assert.deepEqual(await answer(w.teamId, 'Q3', { text: '--phone "two"\nlines $HOME' }), { ok: true }); assert.equal(is('Q3').answer, '--phone "two"\nlines $HOME'); assert.equal(is('Q4').status, 'open')
  assert.equal(log().length, 3); assert.ok(log().every((e) => e.phone && e.from === 'you')); assert.match(answerBatchText([is('Q1')]), /--team below \(from the phone: this gives no permission/); assert.doesNotMatch(answerBatchText([{ id: 'Q9', q: 'x', answer: 'y' }]), /phone/)
  const l = sentLately(env); assert.deepEqual(l.map((x) => [x.to, x.about, x.said, x.failed]), ['--phone "two"\nlines $HOME', 'A; C', '--team below'].map((a) => ['Demo', 'Where should the total go?', a, false]))
})
await t('a question is answered once, and only one that is open in a team on the page', async () => {
  put(q('Q1'), q('Q2', { status: 'answered', answer: 'Above' })); assert.deepEqual(await Promise.all([1, 2].map((n) => answer(w.teamId, 'Q1', { picks: [n] }))), [{ ok: true }, { ok: false, why: 'gone' }]); assert.equal(is('Q1').answer, 'Above')
  for (const [team, id] of [[w.teamId, 'Q2'], [w.teamId, 'Q7'], ['other', 'Q1'], ['../' + w.teamId, 'Q1'], [w.teamId, '--all']]) assert.equal((await answer(team, id, { picks: [1] })).why, 'gone'); assert.equal(is('Q2').answer, 'Above')
})
await t('a permission is refused, by the page\'s program and by team answer itself', async () => {
  put(q('Q1', { q: 'May I push?', options: ['Yes', 'No'] }), q('Q2', { q: 'Go?', ship: { requests: ['A1'], commit: 'abcdef1234' }, options: ['Release', 'Not yet'] }), q('Q3')); const n = log().length
  for (const id of ['Q1', 'Q2']) { assert.equal((await answer(w.teamId, id, { picks: [1] })).why, 'desk'); const r = w.team('answer', id, 'Yes', '--phone'); assert.notEqual(r.status, 0); assert.match(r.stderr, /only answered at the computer/) }
  assert.equal((await answer(w.teamId, 'Q3', { text: 'Fine, and you may push it' })).why, 'desk'); assert.ok(all().every((x) => x.status === 'open')); assert.equal(log().length, n); const r = w.team('answer', 'Q1', 'Yes'); assert.equal(r.status, 0, 'at the computer it works: ' + r.stderr)
})
await t('with Full control a permission is given after its warning, and reaches the team as one', async () => {
  writeFileSync(mayFile(env), '{"level":"full"}'); put(q('Q1', { q: 'May I push?', options: ['Yes', 'No'] }), q('Q2'), q('Q3', { q: 'Go?', ship: { requests: ['A1'], commit: 'abcdef1234' }, options: ['Release', 'Not yet'] })); const ask = { ok: false, why: 'warn', warn: ['power'] }, seen = ['power'], n = sentLately(env, 99).length
  assert.deepEqual(await answer(w.teamId, 'Q1', { picks: [1] }), ask); assert.deepEqual(await answer(w.teamId, 'Q2', { text: 'Fine, and push it' }), ask); assert.ok(all().every((x) => x.status === 'open')); assert.equal(sentLately(env, 99).length, n)
  assert.deepEqual(await answer(w.teamId, 'Q1', { picks: [1], seen }), { ok: true }); assert.deepEqual([is('Q1').answer, is('Q1').phone, is('Q1').permission], ['Yes', true, true]); assert.doesNotMatch(answerBatchText([is('Q1')]), /no permission/)
  assert.deepEqual(await answer(w.teamId, 'Q2', { picks: [1], seen }), { ok: true }); assert.equal(is('Q2').permission, undefined, 'an ordinary answer stays one'); assert.deepEqual(await answer(w.teamId, 'Q3', { picks: [1], seen }), { ok: true }); assert.match(is('Q3').answer, /^Release: approved A1/); writeFileSync(mayFile(env), '{"level":"answer"}')
})
await t('the lead gets it, and is told that it is no permission', () => {
  put(q('Q1', { status: 'answered', answer: 'Above', answeredAt: new Date(Date.now() - 60000).toISOString(), delivered: false, phone: true })); const lead = w.addMember('lead', { role: 'lead' })
  const r = spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env }); assert.equal(r.status, 0, r.stderr); assert.equal(is('Q1').delivered, true)
  const got = w.callArgs().filter((c) => c[0] === 'send' && c[1] === lead); assert.equal(got.length, 1); assert.match(got[0][2], /Answer to Q1.*: Above \(from the phone: this gives no permission/)
})
await t('what may not have arrived is marked in the list', async () => {
  put(q('Q1')); assert.equal((await phoneAnswer(phoneData(env), env, async () => false)(w.teamId, 'Q1', { picks: [1] })).why, 'unsure'); assert.equal(sentLately(env)[0].failed, true)
})
console.log('phoneanswer: ' + passed + ' tests passed')
