#!/usr/bin/env node
// T110: the lead cannot message itself (team report / team send lead from the lead are refused with a hint); a member's report still reaches the lead; the watchdog no longer tells the lead to use team report.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const lead = w.addMember('lead', { role: 'lead' }), dev = w.addMember('dev', { role: 'implementer' })
const sends = () => w.callArgs().filter((c) => c[0] === 'send')

await t('the lead running team report is refused with a hint and nothing is sent', () => {
  const n = sends().length, r = w.as(lead, 'report', 'Q12 went ahead with its default'); assert.notEqual(r.status, 0)
  assert.match(r.stderr, /you are the lead: there is no one to report to/); assert.match(r.stderr, /reply to the person/); assert.equal(sends().length, n, 'no message was sent')
})
await t('the lead running team send lead is refused too', () => {
  const n = sends().length, r = w.as(lead, 'send', 'lead', 'note to self'); assert.notEqual(r.status, 0); assert.match(r.stderr, /that is you \(the lead\)/); assert.equal(sends().length, n)
})
await t('a member still reports to the lead, and the lead can still send to a member', () => {
  const r = w.as(dev, 'report', 'done with the thing', '--now'); assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.ok(sends().some((c) => JSON.stringify(c).includes(lead)), 'the report went to the lead: ' + JSON.stringify(w.callArgs().slice(-3)))
  const s = w.as(lead, 'send', 'dev', 'please start', '--fyi'); assert.equal(s.status, 0, s.stderr + s.stdout)
})
await t('the watchdog deadline-default message does not tell the lead to use team report', () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin', 'watchdog.mjs'), 'utf8')
  const line = src.split('\n').find((l) => l.includes("'qdefault:'")); assert.ok(line, 'found the line')
  assert.doesNotMatch(line, /next report to the person \(team report/); assert.match(line, /reply to the person/)
})
console.log('leadself: ' + passed + ' tests passed')
