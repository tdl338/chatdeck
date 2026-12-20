#!/usr/bin/env node
// T179 item 2: routine "done" reports wait up to 5 minutes while other members are still working and reach the lead in ONE message;
// blocked, failed, question and person-relayed ones go at once. A short helper's routine result is held like any other.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
for (const k of Object.keys(process.env)) if (/^(CHATDECK_|HC_)/.test(k)) delete process.env[k]
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const K = await import(join(BIN, 'teamkit.mjs'))
const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const lead = w.addMember('lead', { role: 'lead' }), a = w.addMember('a'), b = w.addMember('b'), h = w.addMember('h', { life: 'short' })
const sends = (to, re = /./) => w.callArgs().filter((c) => c[0] === 'send' && c[1] === to && re.test(c[2] || ''))
const held = () => JSON.parse(existsSync(join(w.dir, 'held-reports.json')) ? readFileSync(join(w.dir, 'held-reports.json'), 'utf8') : '[]')
const setStatus = (addr, status) => { const s = w.state(); s.terminals.find((x) => x.address === addr).status = status; w.writeState(s) }
const watch = () => spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env })
const add = (title, owner) => { const r = w.team('task', 'add', title, '--for', owner); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout).id || JSON.parse(r.stdout).task && JSON.parse(r.stdout).task.id }
const take = (who, id) => assert.equal(w.as(who, 'task', 'take', id).status, 0)

await t('the hold stays 5 minutes', () => { assert.equal(K.REPORT_HOLD_MS, 300000) })
let tA, tB, tH
await t('two routine done reports while the lead is idle and others still work: both held, none sent', () => {
  tA = add('Parse the files', 'a'); tB = add('Write the parser tests', 'b'); tH = add('Check the cache', 'h')
  for (const [who, id] of [[a, tA], [b, tB], [h, tH]]) take(who, id)
  setStatus(lead, 'idle'); setStatus(a, 'idle'); setStatus(b, 'working'); setStatus(h, 'idle')
  const n = sends(lead).length
  const ra = w.as(a, 'task', 'done', tA, 'Parsed 40 files; docs/parse.md'); assert.equal(ra.status, 0, ra.stderr)
  const rh = w.as(h, 'task', 'done', tH, 'Cache is fine; notes in docs/cache.md'); assert.equal(rh.status, 0, rh.stderr)
  assert.equal(held().length, 2, 'the member\'s and the short helper\'s results are both held'); assert.equal(sends(lead).length, n, 'the lead was not woken')
})
await t('before 5 minutes the watchdog holds them; after 5 minutes it delivers both in ONE message', () => {
  const n = sends(lead).length; watch(); assert.equal(sends(lead).length, n); assert.equal(held().length, 2)
  const f = join(w.dir, 'held-reports.json'), l = held().map((x) => ({ ...x, at: new Date(Date.now() - 6 * 60000).toISOString() })); writeFileSync(f, JSON.stringify(l))
  watch(); assert.equal(sends(lead).length, n + 1, 'one wake'); const msg = sends(lead).pop()[2]; assert.match(msg, /Parsed 40 files/); assert.match(msg, /Cache is fine/); assert.equal(held().length, 0)
})
await t('a report that is blocked, failed or a question goes at once and takes the held ones with it', () => {
  const tA2 = add('More parsing', 'a'); take(a, tA2); setStatus(a, 'idle'); setStatus(lead, 'idle'); setStatus(b, 'working')
  const tH2 = add('Look at logs', 'h'); take(h, tH2)
  assert.equal(w.as(h, 'task', 'done', tH2, 'Logs read; nothing odd').status, 0); assert.equal(held().length, 1)
  const n = sends(lead).length
  const r = w.as(a, 'report', 'Blocked: the build fails on Windows'); assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).sent, 'direct')
  assert.equal(sends(lead).length, n + 1); assert.equal(held().length, 0, 'the held report rode along'); assert.match(sends(lead).pop()[2], /Logs read.*Blocked: the build fails/s)
  assert.equal(JSON.parse(w.as(a, 'report', 'Should the parser keep comments?').stdout).sent, 'direct', 'a question')
  assert.equal(JSON.parse(w.as(a, 'report', 'The tests failed on two files').stdout).sent, 'direct', 'a failure')
})
await t('nobody else working: the watchdog delivers a held report at once (the lead hands out what comes next)', () => {
  setStatus(lead, 'idle'); setStatus(a, 'idle'); setStatus(b, 'idle'); setStatus(h, 'idle')
  assert.equal(JSON.parse(w.as(a, 'report', 'Guide updated; docs/guide.md').stdout).sent, 'held'); const n = sends(lead).length; watch(); assert.equal(sends(lead).length, n + 1)
})
await t('person-relayed and --now reports go at once: the person\'s own message to the lead and report --now are never held', () => {
  setStatus(lead, 'idle'); setStatus(a, 'idle'); setStatus(b, 'working')
  const n = sends(lead).length
  const rp = w.team('send', 'lead', 'Please look at the idle timer first'); assert.equal(rp.status, 0, rp.stderr); assert.equal(sends(lead).length, n + 1, 'the person\'s message went at once'); assert.equal(held().length, 0)
  const rn = JSON.parse(w.as(a, 'report', 'Deployed to staging.', '--now').stdout); assert.equal(rn.sent, 'direct'); assert.equal(sends(lead).length, n + 2)
  assert.equal(held().length, 0)
})
console.log('reportbatch: ' + passed + ' passed'); if (process.exitCode) console.log('FAILED')
