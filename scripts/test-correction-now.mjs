#!/usr/bin/env node
// T192 (A38): a lead's team send that carries the person's correction (an A<n> recorded in the last 15 min, --re A<n>, or
// --correction) to a member that is working right now stops its turn and delivers at once; --queue opts out. Plain sends,
// FYIs, sends to an idle member, old asks and members' own sends are unchanged.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
const { correctionOf, isFirstBrief, CORRECTION_WINDOW_MS } = await import(join(BIN, 'teamkit.mjs'))
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

// ---- the rule on its own ----
const now = Date.parse('2026-12-18T18:00:00Z'), ago = (m) => new Date(now - m * 60000).toISOString()
const asks = [{ id: 'A1', at: ago(60) }, { id: 'A2', at: ago(5) }, { id: 'A3', at: ago(2) }]
await t('correctionOf: a fresh A id the text names, the newest first', () => {
  assert.equal(correctionOf({ text: 'Change from the person (A2): stop', asks, now }), 'A2')
  assert.equal(correctionOf({ text: 'A2 and A3 both', asks, now }), 'A3')
  assert.equal(CORRECTION_WINDOW_MS, 15 * 60000)
})
await t('correctionOf: an old A id, an unknown one or none is not a correction', () => {
  assert.equal(correctionOf({ text: 'about A1', asks, now }), null)
  assert.equal(correctionOf({ text: 'about A9', asks, now }), null)
  assert.equal(correctionOf({ text: 'carry on', asks, now }), null)
  assert.equal(correctionOf({ text: 'XA2 isA2', asks, now }), null, 'only a whole word')
})
await t('correctionOf: --re A<n> and --correction', () => {
  assert.equal(correctionOf({ text: 'x', reAsk: 'a1', asks, now }), 'A1')
  assert.equal(correctionOf({ text: 'stop, per A1', marked: true, asks, now }), 'A1')
  assert.equal(correctionOf({ text: 'stop that', marked: true, asks, now }), 'marked')
})

// ---- team send, end to end against a fake Herdr ----
const w = makeWorld()
const lead = w.addMember('lead', { role: 'lead' }), dev = w.addMember('dev'), dev2 = w.addMember('dev2')
const setStatus = (addr, status) => { const s = w.state(); s.terminals.find((x) => x.address === addr).status = status; w.writeState(s) }
const fresh = () => new Date().toISOString()
writeFileSync(join(w.dir, 'asks.json'), JSON.stringify([
  { id: 'A1', text: 'old ask', by: 'lead', at: new Date(Date.now() - 3600000).toISOString(), status: 'open' },
  { id: 'A2', text: 'remove the deletion log', by: 'lead', at: fresh(), status: 'open' },
]))
const mark = () => w.callArgs().length
const since = (n) => w.callArgs().slice(n)
const interruptedAt = (n, addr) => since(n).some((c) => c[0] === 'interrupt' && c[1] === addr)
const sentTo = (n, addr) => since(n).filter((c) => c[0] === 'send' && c[1] === addr).map((c) => c[2])
const lastMsg = () => w.log().filter((e) => e.kind === 'msg').pop()
const ok = (r) => { assert.equal(r.status, 0, r.stderr + r.stdout); return JSON.parse(r.stdout) }

await t('a fresh A id to a working member interrupts it, says so, and logs it urgent', () => {
  setStatus(dev, 'working'); const n = mark()
  const o = ok(w.as(lead, 'send', 'dev', 'Change from the person (A2): remove the deletion log section'))
  assert.ok(interruptedAt(n, dev), 'hc interrupt was called: ' + JSON.stringify(since(n)))
  const i = since(n).findIndex((c) => c[0] === 'interrupt'), j = since(n).findIndex((c) => c[0] === 'send' && c[1] === dev); assert.ok(i >= 0 && j > i, 'interrupt before send')
  assert.equal(o.interrupted, 'interrupted dev: correction A2')
  const m = sentTo(n, dev)[0]; assert.match(m, /urgent="true"/); assert.match(m, /stopped mid-turn/); assert.match(m, /remove the deletion log section/)
  const e = lastMsg(); assert.equal(e.urgent, true); assert.equal(e.correction, 'A2'); assert.equal(e.route.why, 'interrupted dev: correction A2')
})
await t('--re A<n> interrupts, is not looked up as a request, and is not in the text', () => {
  setStatus(dev, 'working'); const n = mark()
  const o = ok(w.as(lead, 'send', 'dev', 'drop the section', '--re', 'A1'))
  assert.ok(interruptedAt(n, dev)); assert.equal(o.interrupted, 'interrupted dev: correction A1')
  assert.doesNotMatch(sentTo(n, dev)[0], /--re|A1/)
})
await t('--re with an unknown A id is refused and nothing is sent', () => {
  const n = mark(), r = w.as(lead, 'send', 'dev', 'x', '--re', 'A99'); assert.notEqual(r.status, 0); assert.match(r.stderr, /no ask A99/); assert.equal(sentTo(n, dev).length, 0)
})
await t('--correction interrupts without an A id, and the flag is not in the text', () => {
  setStatus(dev, 'working'); const n = mark()
  const o = ok(w.as(lead, 'send', 'dev', 'stop: wrong direction', '--correction'))
  assert.ok(interruptedAt(n, dev)); assert.equal(o.interrupted, 'interrupted dev: correction')
  assert.doesNotMatch(sentTo(n, dev)[0], /--correction/)
})
await t('--queue opts out: no interrupt, a plain send, and the flag is not in the text', () => {
  setStatus(dev, 'working'); const n = mark()
  const o = ok(w.as(lead, 'send', 'dev', 'Change from the person (A2): later is fine', '--queue'))
  assert.ok(!interruptedAt(n, dev)); assert.equal(o.interrupted, undefined)
  const m = sentTo(n, dev)[0]; assert.doesNotMatch(m, /--queue|urgent=/); assert.equal(lastMsg().urgent, undefined)
})
await t('an explicit --now still interrupts (and wins over --queue)', () => {
  setStatus(dev, 'working'); const n = mark()
  const o = ok(w.as(lead, 'send', 'dev', 'stop now', '--now', '--queue'))
  assert.ok(interruptedAt(n, dev)); assert.equal(o.interrupted, true); assert.doesNotMatch(sentTo(n, dev)[0], /--queue/)
})
await t('unchanged: a plain send, an old A id, an idle member, an FYI', () => {
  setStatus(dev, 'working'); let n = mark()
  ok(w.as(lead, 'send', 'dev', 'thanks, looks good')); assert.ok(!interruptedAt(n, dev), 'plain send')
  n = mark(); ok(w.as(lead, 'send', 'dev', 'as A1 said, keep going')); assert.ok(!interruptedAt(n, dev), 'old A id')
  setStatus(dev, 'idle'); n = mark()
  const o = ok(w.as(lead, 'send', 'dev', 'Change from the person (A2): x')); assert.ok(!interruptedAt(n, dev), 'idle member'); assert.equal(o.interrupted, undefined); assert.equal(sentTo(n, dev).length, 1)
  setStatus(dev, 'working'); n = mark()
  ok(w.as(lead, 'send', 'dev', 'A2 note', '--fyi')); assert.ok(!interruptedAt(n, dev), 'fyi'); assert.equal(sentTo(n, dev).length, 0, 'an FYI is held')
})
await t('a member naming a fresh A id does not interrupt another member', () => {
  setStatus(dev2, 'working'); const n = mark()
  const r = w.as(dev, 'send', 'dev2', 'per A2, the section goes', '--direct'); assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.ok(!interruptedAt(n, dev2))
})
await t('--re R<n> still closes its request, with no interrupt', () => {
  setStatus(dev, 'idle'); ok(w.as(dev, 'report', 'which file?', '--expect'))
  const req = JSON.parse(readFileSync(join(w.dir, 'requests.json'), 'utf8')).find((x) => x.from === 'dev' && x.status === 'open'); assert.ok(req, 'request opened')
  setStatus(dev, 'working'); const n = mark()
  const o = ok(w.as(lead, 'send', 'dev', 'the brief file', '--re', req.id)); assert.equal(o.answered, req.id); assert.ok(!interruptedAt(n, dev))
})
await t('T204 isFirstBrief: just started and no message since', () => {
  const st = { kind: 'start', to: 'h', t: ago(1) }
  assert.equal(isFirstBrief([st], 'h', now), true)
  assert.equal(isFirstBrief([st, { kind: 'msg', to: 'h', t: ago(0.5) }], 'h', now), false, 'already briefed')
  assert.equal(isFirstBrief([{ kind: 'start', to: 'h', t: ago(30) }], 'h', now), false, 'started long ago')
  assert.equal(isFirstBrief([st], 'other', now), false); assert.equal(isFirstBrief([], 'h', now), false)
  assert.equal(correctionOf({ text: 'A3', asks, now, firstBrief: true }), null)
  assert.equal(correctionOf({ text: 'A3', reAsk: 'A3', asks, now, firstBrief: true }), null)
  assert.equal(correctionOf({ text: 'A3', marked: true, asks, now, firstBrief: true }), 'A3', '--correction still interrupts')
})
await t('T204 a first brief to a just-started member is queued; the next one interrupts', () => {
  writeFileSync(join(w.dir, 'log.jsonl'), readFileSync(join(w.dir, 'log.jsonl'), 'utf8') + JSON.stringify({ t: fresh(), kind: 'start', from: 'lead', to: 'dev2', address: dev2 }) + '\n')
  setStatus(dev2, 'working'); let n = mark()
  const o = ok(w.as(lead, 'send', 'dev2', 'Your task (A2): remove the deletion log section')); assert.ok(!interruptedAt(n, dev2), 'first brief not interrupted'); assert.ok(!o.interrupted)
  n = mark(); const o2 = ok(w.as(lead, 'send', 'dev2', 'Change from the person (A2): also drop the header'))
  assert.ok(interruptedAt(n, dev2), 'a later correction interrupts'); assert.equal(o2.interrupted, 'interrupted dev2: correction A2')
})
console.log('correction-now: ' + passed + ' tests passed')
