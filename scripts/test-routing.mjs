#!/usr/bin/env node
// T205 (A41): peer messages. Jev unsure/failed/off delivers direct with no copy or wake for the lead; the routing pick is soft;
// a relay the lead does not forward in 10 min is delivered by the watchdog (relay unchanged | changed | timed out); task take/show name
// the owners of linked tasks; the weekly routing line. Jev is stubbed (lib-jevstub.mjs).
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
import { relayOutcomes, relayEnvelope, peerLines, routingOf, routingLine, RELAY_MS } from '../mods/chatdeck/bin/relay.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const iso = (ms) => new Date(ms).toISOString()
const NOW = Date.parse('2026-12-18T12:00:00Z')

await t('relayOutcomes: unchanged, changed, timed out; a fresh relay waits; settled and old ones are skipped', () => {
  const relay = (t, text = 'what is the field name?', to = 'frontend') => ({ t, kind: 'msg', from: 'backend', to, text, route: { choice: 'lead' } })
  const m = (min) => iso(NOW - min * 60000)
  const fwd = (t, text, to = 'frontend') => ({ t, kind: 'msg', from: 'lead', to, forwarded: 'backend', text })
  assert.deepEqual(relayOutcomes([relay(m(5))], NOW), [], 'inside the window, nothing yet')
  assert.equal(relayOutcomes([relay(m(11))], NOW)[0].outcome, 'timed out')
  assert.equal(relayOutcomes([relay(m(11)), fwd(m(10), 'Forwarded from backend, unchanged:\nwhat is the field name?')], NOW)[0].outcome, 'unchanged')
  assert.equal(relayOutcomes([relay(m(11)), fwd(m(10), 'Forwarded from backend, unchanged:\nsomething else')], NOW)[0].outcome, 'changed')
  assert.equal(relayOutcomes([relay(m(3)), { t: m(2), kind: 'msg', from: 'lead', to: 'frontend', text: 'use camelCase' }], NOW)[0].outcome, 'changed', 'the lead answered itself')
  assert.equal(relayOutcomes([relay(m(11)), { ...fwd(m(10), 'x'), forwarded: 'qa' }], NOW)[0].outcome, 'timed out', 'the lead forwarding someone else\'s message does not settle it')
  assert.deepEqual(relayOutcomes([relay(m(11)), { t: m(1), kind: 'relay', from: 'backend', to: 'frontend', of: m(11), relay: 'timed out' }], NOW), [], 'settled once')
  assert.equal(relayOutcomes([relay(iso(NOW - 3 * 3600000))], NOW)[0].outcome, 'expired', 'older than the lookback: not delivered, and the sender is told'); assert.deepEqual(relayOutcomes([relay(iso(NOW - 25 * 3600000))], NOW), [], 'older than a day: history')
  assert.deepEqual(relayOutcomes([{ ...relay(m(30)), route: { choice: 'direct' } }, { ...relay(m(30)), from: 'lead' }, relay(m(30), 'x', 'lead')], NOW), [], 'direct, from the lead or to the lead: not relays')
  assert.match(relayEnvelope({ from: 'backend', text: 'hi', request: 'R4' }), /^<team-message from="backend" request="R4">hi<\/team-message>/)
})
await t('peerLines: the owner it comes after and the owners waiting for it; not oneself, not done ones', () => {
  const tasks = [{ id: 'T1', owner: 'backend', status: 'doing' }, { id: 'T2', owner: 'frontend', status: 'todo', after: 'T1' }, { id: 'T3', owner: 'qa', status: 'todo', after: 'T2' }, { id: 'T4', owner: 'frontend', status: 'done', after: 'T2' }]
  assert.deepEqual(peerLines(tasks, tasks[1], 'frontend'), ['T1 (backend, doing) comes before this one: team send backend "..."', 'T3 (qa, todo) waits for this one: team send qa "..."'])
  assert.equal(peerLines(tasks, tasks[1], 'backend').length, 1, 'backend is its own owner of T1')
  assert.deepEqual(peerLines(tasks, tasks[0], 'backend'), ['T2 (frontend, todo) waits for this one: team send frontend "..."'])
  assert.deepEqual(peerLines(tasks, null, 'x'), [])
})
await t('routingOf: counts member-to-member only, by route and fallback reason, and relay outcomes', () => {
  const a = Date.parse('2026-12-14T00:00:00Z'), b = Date.parse('2026-12-21T00:00:00Z'), at = '2026-12-15T10:00:00Z'
  const msg = (route, from = 'backend', to = 'frontend') => ({ t: at, kind: 'msg', from, to, text: 'x', route })
  const log = [msg({ choice: 'direct' }), msg({ choice: 'direct', fallback: 'unsure' }), msg({ choice: 'direct', fallback: 'off' }), msg({ choice: 'direct', fallback: 'fail' }), msg({ choice: 'lead' }), msg({ choice: 'unsure', why: 'Jev off: through the lead' }),
    msg({ choice: 'direct' }, 'backend', 'lead'), msg({ choice: 'direct' }, 'lead', 'backend'), { ...msg({ choice: 'direct' }), t: '2026-12-01T00:00:00Z' },
    { t: at, kind: 'relay', from: 'backend', to: 'frontend', relay: 'unchanged' }, { t: at, kind: 'relay', from: 'backend', to: 'frontend', relay: 'timed out' }]
  const r = routingOf(log, a, b)
  assert.deepEqual(r, { direct: 1, fallback: 3, via_lead: 2, relay_unchanged: 1, relay_changed: 0, relay_timed_out: 1, jev_unsure: 1, jev_failed: 1, jev_off: 2, total: 6 })
  assert.match(routingLine(r), /6 \| direct 1, direct after Jev unsure\/failed\/off 3 \(unsure 1, failed 1, off 2\), through the lead 2 \| relays: 1 passed on unchanged, 0 changed, 1 timed out/)
  assert.match(routingLine(routingOf([], a, b)), /none/)
})

// ---- the whole commands, with Jev stubbed ----
const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
{ const f = join(w.dir, 'team.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), scopeSkipped: { at: 'x', by: 'test', words: 'test' } })) }
const lead = w.addMember('lead', { role: 'lead' }), be = w.addMember('backend'), fe = w.addMember('frontend')
const stubLog = join(w.home, 'jev-stub.jsonl'), stub = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'lib-jevstub.mjs')).href
const sendAs = (answer, text, { jev = true } = {}) => {
  const env = { ...w.env, HC_TERMINAL_ID: be, ...(jev ? { TYPESAFE_API_KEY: 'test-key', CHATDECK_JEV: 'on' } : {}), NODE_OPTIONS: '--import ' + stub, JEV_STUB_LOG: stubLog, JEV_STUB_ANSWER: JSON.stringify(answer) }
  const r = w.run(env, 'send', 'frontend', text, '--no-task'); assert.equal(r.status, 0, r.stderr + r.stdout); return JSON.parse(r.stdout)
}
const sentTo = (addr) => w.callArgs().filter((c) => c[0] === 'send' && c[1] === addr).length
const lastMsg = () => w.log().filter((e) => e.kind === 'msg').pop()

await t('Jev says lead: through the lead, as before (fix 1 is not part of this task)', () => {
  const o = sendAs({ choice: 'lead', probabilities: { lead: 0.9, direct: 0.1 } }, 'the contract changes: rename id to uid')
  assert.equal(o.sent, 'through lead'); assert.equal(lastMsg().route.choice, 'lead'); assert.equal(sentTo(lead), 1); assert.equal(sentTo(fe), 0)
})
await t('a message to pass on that the lead can not take now is not kept for the lead too: the watchdog delivers it, once', () => {
  const n = w.log().length; w.env.FAKE_HC_FAIL = 'send'; let o; try { o = sendAs({ choice: 'lead', probabilities: { lead: 0.9, direct: 0.1 } }, 'the contract changes again') } finally { delete w.env.FAKE_HC_FAIL }
  assert.equal(o.sent, 'queued'); assert.equal(w.log().slice(n).filter((e) => e.kind === 'msg' && e.route.choice === 'lead').length, 1); const f = join(w.dir, 'held-reports.json'); assert.deepEqual(existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : [], [])
  writeFileSync(join(w.dir, 'log.jsonl'), w.log().slice(0, n).map((e) => JSON.stringify(e) + '\n').join(''))
})
await t('Jev unsure: direct to the peer, no copy and no wake for the lead, reason in the log', () => {
  const before = sentTo(lead), o = sendAs({ choice: 'lead', probabilities: { lead: 0.5, direct: 0.5 } }, 'is the field called uid?')
  assert.equal(o.sent, 'direct'); const e = lastMsg(); assert.equal(e.route.choice, 'direct'); assert.equal(e.route.fallback, 'unsure'); assert.match(e.route.why, /no copy to the lead/)
  assert.equal(sentTo(fe), 1); assert.equal(sentTo(lead), before, 'the lead got nothing')
})
await t('soft: 0.55 vs 0.35 passes as Jev\'s pick, with soft marked and no fallback', () => {
  const o = sendAs({ choice: 'direct', probabilities: { direct: 0.55, lead: 0.35 } }, 'the build is green now')
  assert.equal(o.sent, 'direct'); const e = lastMsg(); assert.equal(e.route.soft, true); assert.equal(e.route.fallback, undefined)
})
await t('Jev off and Jev with no answer: direct, fallback off / fail, still no lead copy', () => {
  const before = sentTo(lead)
  assert.equal(sendAs({}, 'ping while Jev is off', { jev: false }).sent, 'direct'); assert.equal(lastMsg().route.fallback, 'off')
  assert.equal(sendAs({}, 'ping, Jev gives nothing').sent, 'direct'); assert.equal(lastMsg().route.fallback, 'fail')
  assert.equal(sentTo(lead), before)
})
await t('watchdog: a relay the lead did not forward is delivered direct, once, with no copy to the lead; a forwarded one is only logged', () => {
  const rows = [
    { t: iso(Date.now() - 15 * 60000), kind: 'msg', from: 'backend', to: 'frontend', text: 'RELAY-STALE: which date format?', route: { choice: 'lead' }, request: 'R9' },
    { t: iso(Date.now() - 14 * 60000), kind: 'msg', from: 'backend', to: 'frontend', text: 'RELAY-PASSED: which port?', route: { choice: 'lead' } },
    { t: iso(Date.now() - 13 * 60000), kind: 'msg', from: 'lead', to: 'frontend', forwarded: 'backend', text: 'Forwarded from backend, unchanged:\nRELAY-PASSED: which port?' }]
  appendFileSync(join(w.dir, 'log.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  const leadBefore = sentTo(lead), feBefore = sentTo(fe)
  const run = () => spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env })
  run()
  const got = w.callArgs().filter((c) => c[0] === 'send' && c[1] === fe).slice(feBefore)
  assert.equal(got.filter((c) => /RELAY-STALE/.test(c[2])).length, 1, 'the stale relay was delivered: ' + JSON.stringify(got).slice(0, 300))
  assert.match(got.find((c) => /RELAY-STALE/.test(c[2]))[2], /<team-message from="backend" request="R9">/)
  assert.equal(got.filter((c) => /RELAY-PASSED/.test(c[2])).length, 0, 'the forwarded one is not sent again')
  assert.equal(sentTo(lead), leadBefore, 'nothing for the lead')
  const rl = w.log().filter((e) => e.kind === 'relay'); assert.deepEqual(rl.map((e) => e.relay).sort(), ['timed out', 'unchanged'])
  run(); assert.equal(w.callArgs().filter((c) => c[0] === 'send' && c[1] === fe && /RELAY-STALE/.test(c[2])).length, 1, 'not delivered twice'); assert.equal(w.log().filter((e) => e.kind === 'relay').length, 2)
})
await t('team task show / take name the owners of linked tasks', () => {
  const add = (...a) => { const r = w.as(lead, 'task', 'add', ...a); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout).id }
  const t1 = add('API contract', '--for', 'backend'), t2 = add('Use the contract', '--for', 'frontend', '--after', t1)
  const s = w.as(fe, 'task', 'show', t2); assert.equal(s.status, 0, s.stderr); assert.match(s.stdout, new RegExp('Linked tasks:\\n  ' + t1 + ' \\(backend, \\w+\\) comes before this one: team send backend'))
  const s1 = w.as(be, 'task', 'show', t1); assert.match(s1.stdout, new RegExp(t2 + ' \\(frontend, todo\\) waits for this one: team send frontend'))
  assert.equal(w.as(be, 'task', 'done', t1, 'ok', '--now').status, 0)
  const tk = w.as(fe, 'task', 'take', t2); assert.equal(tk.status, 0, tk.stderr + tk.stdout)
})
console.log(process.exitCode ? 'FAILED' : passed + ' tests passed')
