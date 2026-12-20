#!/usr/bin/env node
// Item 7 (A34): team waiting and team why <member|team>, from the roster, requests, questions, board and held reports.
// Pure parts (whywait.mjs) are tested directly; the commands run against a temp home with a stubbed hc.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
import { waitingRows, whyMember, whyTeam, waitingText } from '../mods/chatdeck/bin/whywait.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const NOW = Date.parse('2026-12-18T12:00:00Z'), ago = (m) => new Date(NOW - m * 60000).toISOString()
const base = () => ({
  now: NOW,
  roster: [{ name: 'lead', status: 'idle', role: 'lead' }, { name: 'dev', status: 'idle', role: 'implementer' }, { name: 'ops', status: 'working', role: 'implementer', running: 'npm 5m' }],
  requests: [{ id: 'R1', from: 'dev', to: 'ops', text: 'is the build green?', status: 'open', at: ago(90) }, { id: 'R2', from: 'ops', to: 'dev', text: 'old', status: 'answered', at: ago(500) }],
  questions: [{ id: 'Q1', status: 'open', q: 'Release v1?', at: ago(30), deadline: '2026-12-18T14:00:00Z', reversible: false, by: 'lead' }, { id: 'Q2', status: 'answered', q: 'done', at: ago(300) }],
  tasks: [{ id: 'T1', title: 'Build it', owner: 'ops', status: 'doing', updated: ago(20) }, { id: 'T2', title: 'Ship it', owner: 'dev', status: 'todo', after: 'T1' }, { id: 'T3', title: 'Stuck thing', owner: 'dev', status: 'blocked', updated: ago(200) }, { id: 'T4', title: 'Old', status: 'done' }],
  held: [{ from: 'ops', at: ago(7), text: 'result' }],
  log: [{ t: ago(5), kind: 'msg', from: 'ops', to: 'lead', text: 'half done' }],
})

await t('waitingRows: open requests, open questions, task order, blocked, queued reports, lead on its member; answered ones are left out', () => {
  const rows = waitingRows(base()), kinds = rows.map((r) => r.kind + ':' + (r.id || ''))
  for (const k of ['request:R1', 'question:Q1', 'task:T2', 'blocked:T3', 'held:', 'report:T1']) assert.ok(kinds.includes(k), k + ' in ' + kinds)
  assert.ok(!kinds.some((k) => /R2|Q2|T4/.test(k)))
  const r1 = rows.find((r) => r.id === 'R1'); assert.deepEqual([r1.who, r1.on, r1.ageMin], ['dev', 'ops', 90])
  assert.equal(rows.find((r) => r.id === 'Q1').on, 'you')
})
await t('a lead that is working is not "waiting for reports"', () => {
  const d = base(); d.roster[0].status = 'working'
  assert.ok(!waitingRows(d).some((r) => r.kind === 'report'))
})
await t('whyMember: idle with a request out; working with a long tool and who owes it; unknown member is null', () => {
  const dev = whyMember(base(), 'dev').because.join('\n')
  assert.match(dev, /idle/); assert.match(dev, /waiting: dev → ops \(R1\)/); assert.match(dev, /queued: T2/)
  const ops = whyMember(base(), 'ops').because.join('\n')
  assert.match(ops, /working on T1 Build it · npm 5m/); assert.match(ops, /owes dev an answer to R1/); assert.match(ops, /last in the log/)
  assert.equal(whyMember(base(), 'nobody'), null)
})
await t('whyTeam: counts, what waits on the person, and what has waited an hour', () => {
  const r = whyTeam(base()), s = r.because.join('\n')
  assert.match(s, /3 members: 2 idle, 1 working/); assert.match(s, /waiting on you: Q1 Release v1\?/); assert.match(s, /an hour or more: dev → ops \(R1\)/)
  assert.equal(whyTeam({ now: NOW, roster: [], requests: [], questions: [], tasks: [], held: [], log: [] }).because.pop(), 'nothing is waiting on anyone')
  assert.equal(waitingText([]), 'Nothing is waiting on anything.')
})

const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
w.addMember('lead', { role: 'lead' }); w.addMember('dev', {})
writeFileSync(join(w.dir, 'requests.json'), JSON.stringify([{ id: 'R1', from: 'lead', to: 'dev', text: 'status?', status: 'open', at: new Date(Date.now() - 600000).toISOString() }]))
writeFileSync(join(w.dir, 'questions.json'), JSON.stringify([{ id: 'Q1', status: 'open', q: 'Install it?', at: new Date().toISOString(), by: 'lead', reversible: true }]))
await t('team waiting prints the rows; --json gives them', () => {
  const r = w.team('waiting'); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /\[request\] lead → dev \(R1\): status\?/); assert.match(r.stdout, /\[question\] lead → you \(Q1\): Install it\?/)
  const j = JSON.parse(w.team('waiting', '--json').stdout); assert.ok(Array.isArray(j) && j.length >= 2)
})
await t('team why <member> and team why team answer from it; a file path still goes to code history', () => {
  const m = JSON.parse(w.team('why', 'dev').stdout); assert.equal(m.name, 'dev'); assert.ok(m.because.some((x) => /owes lead an answer to R1/.test(x)), JSON.stringify(m))
  const tm = JSON.parse(w.team('why', 'team').stdout); assert.ok(tm.because.some((x) => /waiting on you/.test(x))); assert.equal(tm.members.length, 2)
  const f = w.team('why', 'nofile.txt'); // not a member: code history answers (or refuses), never a member answer
  assert.doesNotMatch(f.stdout + f.stderr, /"because"/)
})
if (!process.exitCode) process.stdout.write('whywait: ' + passed + ' tests passed\n')
