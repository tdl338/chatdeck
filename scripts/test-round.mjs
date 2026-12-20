#!/usr/bin/env node
// Item 8 (A34): team round. The data goes into a spec; --items files ONE multi-select ask; the answer's picks become board tasks
// linked to the request (made by team answer, not by the lead's memory). Stubbed hc, temp home.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
import { parsePicks, parseItems, optionsOf, roundSlug } from '../mods/chatdeck/bin/round.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const O = ['1. A', '2. B', '3. C']

await t('parsePicks: numbers, lists, all, none, option text; a token that is no option is an error, nothing is guessed', () => {
  assert.deepEqual(parsePicks('1,3', O).picks, [1, 3]); assert.deepEqual(parsePicks('3 1', O).picks, [1, 3]); assert.deepEqual(parsePicks('all', O).picks, [1, 2, 3])
  assert.deepEqual(parsePicks('none', O).picks, []); assert.deepEqual(parsePicks('2. B', O).picks, [2]); assert.deepEqual(parsePicks('2', O).picks, [2])
  assert.match(parsePicks('1,7', O).error, /not an option: 7/); assert.match(parsePicks('', O).error, /say which/); assert.match(parsePicks('Q', O).error, /not an option/)
})
await t('parseItems and optionsOf', () => {
  const it = parseItems('First :: why it matters|Second'); assert.deepEqual(it.map((x) => x.title), ['First', 'Second']); assert.equal(it[0].brief, 'why it matters')
  assert.deepEqual(optionsOf(it), ['1. First', '2. Second']); assert.equal(roundSlug('What to fix: speed!'), 'what-to-fix-speed')
})

const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const lead = w.addMember('lead', { role: 'lead' }), dev = w.addMember('dev', {})
const json = (r) => { assert.equal(r.status, 0, r.stderr + r.stdout); return JSON.parse(r.stdout) }
const specPath = join(w.dir, 'specs', 'round-speed.md'), questions = () => JSON.parse(readFileSync(join(w.dir, 'questions.json'), 'utf8'))
w.team('task', 'add', 'Existing work', '--for', 'dev')

await t('a member cannot run a round; the person can', () => {
  const r = w.as(dev, 'round', 'speed'); assert.notEqual(r.status, 0); assert.match(r.stderr, /only the lead/)
})
await t('team round "<topic>" writes the data into a spec and files nothing', () => {
  const r = json(w.team('round', 'speed')); assert.equal(r.spec, 'round-speed'); assert.ok(existsSync(specPath))
  const body = readFileSync(specPath, 'utf8'); assert.match(body, /# Round: speed/); assert.match(body, /## Board/); assert.match(body, /## Waiting/)
  assert.ok(!existsSync(join(w.dir, 'questions.json')) || questions().length === 0)
})
await t('--items needs a request: none open is refused and says so', () => {
  const r = w.team('round', 'speed', '--items', 'A|B|C'); assert.notEqual(r.status, 0); assert.match(r.stderr, /which request/)
})
let qid
await t('--items files ONE multi-select question with the recommendation; the spec gets the numbered pick', () => {
  const a = json(w.team('request', 'add', 'make it faster')).id || 'A1'
  const r = json(w.team('round', 'speed', '--items', 'Cache the board :: it is read on every turn|Drop the poll|Trim the log', '--recommend', '1,3', '--request', a))
  qid = r.asked; const q = questions().find((x) => x.id === qid)
  assert.equal(q.style, 'checklist'); assert.match(q.q, /^Round: /); assert.ok(q.q.length <= 80); assert.match(q.why, /become tasks for request/)
  assert.equal(q.multi, true); assert.equal(q.reversible, false); assert.deepEqual(q.options, ['1. Cache the board', '2. Drop the poll', '3. Trim the log']); assert.equal(q.default, '1. Cache the board + 3. Trim the log')
  assert.equal(q.round.request, a); assert.match(readFileSync(specPath, 'utf8'), /## Pick[\s\S]*1\. Cache the board — it is read on every turn/)
  assert.equal(questions().filter((x) => x.round).length, 1)
})
await t('an answer with a number that is no option is refused and nothing is recorded or made', () => {
  const r = w.team('answer', qid, '1,9'); assert.notEqual(r.status, 0); assert.match(r.stderr, /not an option: 9/)
  assert.equal(questions().find((x) => x.id === qid).status, 'open'); assert.ok(!w.board().tasks.some((x) => /Cache the board/.test(x.title)))
})
await t('the answer makes a task per pick, linked to the request and the spec; the answer text names them', () => {
  const r = json(w.team('answer', qid, '1,3')); assert.equal(r.tasks.length, 2)
  const ts = w.board().tasks.filter((x) => r.tasks.includes(x.id)); assert.deepEqual(ts.map((x) => x.title).sort(), ['Cache the board', 'Trim the log'])
  for (const x of ts) { assert.equal(x.request, 'A1'); assert.equal(x.spec, 'round-speed'); assert.equal(x.status, 'todo') }
  const q = questions().find((x) => x.id === qid); assert.equal(q.status, 'answered'); assert.match(q.answer, /1\. Cache the board; 3\. Trim the log → tasks T\d+, T\d+ \(request A1\)/)
  assert.match(ts.find((x) => /Cache/.test(x.title)).brief, /it is read on every turn/)
})
await t('answering again does not make the tasks twice', () => {
  const n = w.board().tasks.length, r = w.team('answer', qid, 'all'); assert.notEqual(r.status, 0); assert.match(r.stderr, /already answered/); assert.equal(w.board().tasks.length, n)
})
await t('"none" is a valid answer and makes nothing', () => {
  const a = json(w.team('round', 'other', '--items', 'X|Y', '--request', 'A1')).asked, n = w.board().tasks.length
  json(w.team('answer', a, 'none')); assert.equal(w.board().tasks.length, n); assert.equal(questions().find((x) => x.id === a).answer, 'none')
})
await t('team ask --multi: any number of options, the default may be a list; a plain ask is unchanged', () => {
  const r = json(w.team('ask', 'Which checks?', '--options', 'lint|types|tests', '--multi', '--default', '1,3', '--reversible', 'yes', '--deadline', '2h'))
  const q = questions().find((x) => x.id === r.asked); assert.equal(q.multi, true); assert.equal(q.default, 'lint + tests')
  json(w.team('answer', r.asked, '2,3')); assert.equal(questions().find((x) => x.id === r.asked).answer, 'types; tests')
  const p = json(w.team('ask', 'Go?', '--options', 'Yes|No', '--default', 'Yes', '--reversible', 'yes', '--deadline', '2h')); assert.ok(!questions().find((x) => x.id === p.asked).multi)
})
await t('the ship card: only the person answers it (an agent terminal is refused, nothing recorded); Release writes the approval team release takes', () => {
  writeFileSync(join(w.dir, 'questions.json'), JSON.stringify([...questions(), { id: 'Q90', status: 'open', q: 'Shipped x. Release it?', options: ['Release', 'Not yet'], default: 'Not yet', reversible: false, ship: { requests: ['A1'], branches: ['feat/x'], commit: 'a'.repeat(40) } }]))
  const no = w.as(lead, 'answer', 'Q90', 'Release'); assert.notEqual(no.status, 0); assert.match(no.stderr, /only the person answers/)
  assert.equal(questions().find((x) => x.id === 'Q90').status, 'open'); assert.ok(!existsSync(join(w.dir, 'decisions.json')) || !/approve release/.test(readFileSync(join(w.dir, 'decisions.json'), 'utf8')))
  json(w.team('answer', 'Q90', 'Not yet')); assert.equal(questions().find((x) => x.id === 'Q90').answer, 'Not yet'); assert.ok(!existsSync(join(w.dir, 'decisions.json')) || !/approve release/.test(readFileSync(join(w.dir, 'decisions.json'), 'utf8')), 'Not yet approves nothing')
})
if (!process.exitCode) process.stdout.write('round: ' + passed + ' tests passed\n')
