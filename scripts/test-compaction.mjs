#!/usr/bin/env node
// T179 item 1: compaction thresholds and rules (bin/compactrules.mjs, watchdog step 4): a member that finished a task is compacted from 100k tokens
// (from 40k when its next task is in a different area), the lead and an idle member from 150k, and a worker turn that passes 120k is told to checkpoint
// between its tool calls (not cut) and compacted when the turn ends, then told to carry on from its checkpoint.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
for (const k of Object.keys(process.env)) if (/^(CHATDECK_|HC_)/.test(k)) delete process.env[k]
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const C = await import(join(BIN, 'compactrules.mjs'))

await t('thresholds: member 100k after a task, lead 150k, idle member 150k, budget 120k', () => {
  assert.deepEqual(C.CTX, { member: 150000, lead: 150000, afterTask: 100000, areaFloor: 40000, budget: 120000 })
})
await t('areaWords/sameArea: titles and touched files decide; no words means the same area', () => {
  const a = { title: 'Wake ledger labels', done: { files: ['mods/chatdeck/bin/wakes.mjs'] } }
  assert.ok(C.sameArea(a, { title: 'Wake ledger: record the model' }))
  assert.ok(!C.sameArea(a, { title: 'Gate classifier false positives' }))
  assert.ok(C.sameArea(a, { title: 'T5' }), 'nothing to compare: not early')
  assert.ok(C.areaWords({ title: 'x', done: { files: ['bin/gaterules.mjs'] } }).has('gaterules'))
})
await t('compactWhy: each rule, and nothing below its floor', () => {
  const base = { role: 'implementer', tok: 0, finished: false, idleMs: 0, recentlyCompacted: false }
  const last = { title: 'Wake ledger labels' }, other = { title: 'Gate classifier rules' }, same = { title: 'Wake ledger cost table' }
  assert.equal(C.compactWhy({ ...base, finished: true, tok: 100000 }), 'after its task')
  assert.equal(C.compactWhy({ ...base, finished: true, tok: 99000 }), null)
  assert.equal(C.compactWhy({ ...base, finished: true, tok: 50000, lastDone: last, next: other }), 'between tasks in different areas')
  assert.equal(C.compactWhy({ ...base, finished: true, tok: 50000, lastDone: last, next: same }), null)
  assert.equal(C.compactWhy({ ...base, finished: true, tok: 30000, lastDone: last, next: other }), null, 'under the floor')
  assert.equal(C.compactWhy({ ...base, tok: 150000, idleMs: 200000 }), 'while idle'); assert.equal(C.compactWhy({ ...base, tok: 149000, idleMs: 200000 }), null)
  assert.equal(C.compactWhy({ ...base, role: 'lead', tok: 150000, idleMs: 200000 }), 'while idle'); assert.equal(C.compactWhy({ ...base, role: 'lead', tok: 149000, idleMs: 200000 }), null)
  assert.equal(C.compactWhy({ ...base, tok: 150000, idleMs: 200000, recentlyCompacted: true }), null)
  assert.equal(C.compactWhy({ ...base, tok: 125000, flagged: true }), 'its turn passed the context budget')
  assert.match(C.budgetNote(130000, { id: 'T9' }), /130k tokens.*team task progress T9.*compacts your conversation/s)
})

const w = makeWorld()
const sess = join(w.app, 'chatdeck-data', 'sessions'); mkdirSync(sess, { recursive: true })
const lead = w.addMember('lead', { role: 'lead' }), dev = w.addMember('dev')
const bridge = (addr, tok) => writeFileSync(join(sess, addr + '.json'), JSON.stringify({ session_id: 's-' + addr, context_window: { current_usage: { input_tokens: 0, cache_read_input_tokens: tok, cache_creation_input_tokens: 0 } } }))
const setState = (addr, status) => { const s = w.state(); s.terminals.find((x) => x.address === addr).status = status; w.writeState(s) }
const watch = () => spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env })
const stateFile = join(w.dir, 'watch-state.json'), S = () => JSON.parse(readFileSync(stateFile, 'utf8'))
const patch = (name, o) => { const s = S(); s.members = s.members || {}; s.members[name] = { ...(s.members[name] || {}), ...o }; writeFileSync(stateFile, JSON.stringify(s)) }
const board = (tasks) => writeFileSync(join(w.dir, 'board.json'), JSON.stringify({ nextId: 20, tasks }))
const sent = (to, re) => w.callArgs().filter((c) => c[0] === 'send' && c[1] === to && re.test(c[2] || '')).length
const task = (o) => ({ id: 'T1', title: 'x', status: 'todo', owner: 'dev', updated: new Date().toISOString(), progress: [], ...o })
const ago = (ms) => Date.now() - ms

await t('a member that finished a task: compacted at 110k, not at 90k', () => {
  setState(dev, 'idle'); board([task({ id: 'T1', title: 'Wake ledger labels', status: 'done', updated: new Date(ago(5 * 60000)).toISOString() })])
  bridge(dev, 90000); watch(); patch('dev', { state: 'idle', since: ago(5 * 60000) }); watch(); assert.equal(sent(dev, /^\/compact/), 0, '90k is below the line')
  bridge(dev, 110000); watch(); assert.equal(sent(dev, /^\/compact/), 1); assert.equal(sent(dev, /^\/compact/) && S().members.dev.postCompact, undefined, 'nothing in Doing: no carry-on owed')
  watch(); assert.equal(sent(dev, /^\/compact/), 1, 'once')
})
await t('a different area next: compacted from 60k; the same area is not', () => {
  const s = S(); delete s.members.dev.compactedAt; writeFileSync(stateFile, JSON.stringify(s))
  board([task({ id: 'T1', title: 'Wake ledger labels', status: 'done', updated: new Date().toISOString() }), task({ id: 'T2', title: 'Wake ledger cost table', status: 'todo' })])
  patch('dev', { state: 'idle', since: ago(5 * 60000) }); bridge(dev, 60000); const n = sent(dev, /^\/compact/); watch(); assert.equal(sent(dev, /^\/compact/), n, 'same area')
  board([task({ id: 'T1', title: 'Wake ledger labels', status: 'done', updated: new Date().toISOString() }), task({ id: 'T2', title: 'Gate classifier rules', status: 'todo' })])
  watch(); assert.equal(sent(dev, /^\/compact/), n + 1, 'different area')
})
await t('the lead is compacted idle from 150k, not at 120k', () => {
  setState(lead, 'idle'); bridge(lead, 120000); watch(); patch('lead', { state: 'idle', since: ago(10 * 60000) }); watch(); assert.equal(sent(lead, /^\/compact/), 0)
  bridge(lead, 155000); watch(); assert.equal(sent(lead, /^\/compact/), 1)
})
await t('a worker turn over 120k: told once between tool calls (--if working), compacted when the turn ends, then told to carry on', () => {
  const s = S(); delete s.members.dev.compactedAt; delete s.members.dev.postCompact; writeFileSync(stateFile, JSON.stringify(s))
  board([task({ id: 'T3', title: 'Compaction rules', status: 'doing', progress: [{ at: new Date().toISOString(), done: 'rules written', next: 'tests' }] })])
  const c0 = sent(dev, /^\/compact/); setState(dev, 'working'); bridge(dev, 130000); watch()
  const nudge = w.callArgs().filter((c) => c[0] === 'send' && c[1] === '--if' && c[2] === 'working' && c[3] === dev && /130k tokens/.test(c[4] || ''))
  assert.equal(nudge.length, 1, w.calls().join('\n')); assert.match(nudge[0][4], /team task progress T3/); assert.equal(sent(dev, /^\/compact/), c0, 'the turn is not cut')
  watch(); assert.equal(w.callArgs().filter((c) => /130k tokens/.test(c[4] || '')).length, 1, 'once per turn'); assert.equal(S().members.dev.compactFlag, true)
  setState(dev, 'idle'); watch(); assert.equal(sent(dev, /^\/compact/), c0 + 1, 'compacted as the turn ended'); assert.equal(S().members.dev.compactFlag, false); assert.equal(S().members.dev.postCompact.task, 'T3')
  watch(); assert.equal(sent(dev, /Your conversation was compacted/), 0, 'not before the compaction had time')
  const s2 = S(); s2.members.dev.postCompact.at = ago(3 * 60000); writeFileSync(stateFile, JSON.stringify(s2)); watch()
  assert.equal(sent(dev, /Your conversation was compacted.*rules written/s), 1); assert.equal(S().members.dev.postCompact, undefined)
})
await t('a plain idle compaction with a Doing task sends no carry-on; a member waiting on an open request gets none after a budget compaction', () => {
  const s = S(); delete s.members.dev.compactedAt; delete s.members.dev.postCompact; delete s.members.dev.compactFlag; writeFileSync(stateFile, JSON.stringify(s))
  board([task({ id: 'T3', title: 'Compaction rules', status: 'doing' })]); setState(dev, 'idle'); patch('dev', { state: 'idle', since: ago(10 * 60000) }); bridge(dev, 160000)
  const c0 = sent(dev, /^\/compact/); watch(); assert.equal(sent(dev, /^\/compact/), c0 + 1, 'compacted while idle'); assert.equal(S().members.dev.postCompact, undefined)
  const s2 = S(); delete s2.members.dev.compactedAt; s2.members.dev.compactFlag = true; writeFileSync(stateFile, JSON.stringify(s2))
  writeFileSync(join(w.dir, 'requests.json'), JSON.stringify([{ id: 'R1', from: 'dev', to: 'lead', text: 'which way?', status: 'open', at: new Date().toISOString() }]))
  watch(); assert.equal(sent(dev, /^\/compact/), c0 + 2); assert.equal(S().members.dev.postCompact, undefined, 'it waits on an answer: not woken')
  writeFileSync(join(w.dir, 'requests.json'), '[]')
})
await t('a lead is never nudged by the turn budget', () => {
  const n = w.callArgs().filter((c) => /tokens, and every step/.test(c[4] || '')).length
  setState(lead, 'working'); bridge(lead, 200000); watch(); assert.equal(w.callArgs().filter((c) => /tokens, and every step/.test(c[4] || '')).length, n)
})
console.log('compaction: ' + passed + ' passed'); if (process.exitCode) console.log('FAILED')
