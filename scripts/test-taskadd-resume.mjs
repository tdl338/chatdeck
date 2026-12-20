#!/usr/bin/env node
// T68: team task add --for <ended member> adds the task and resumes the member (team resume); a member never started, or a short helper, is still refused.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld()
// A33: the lead adds tasks once the scope round is done (test-enforce covers the gate); this world's team is an established one
{ const f = join(w.dir, 'team.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), scopeSkipped: { at: 'x', by: 'test', words: 'test' } })) }
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const lead = w.addMember('lead', { role: 'lead' })
const logLine = (o) => appendFileSync(join(w.dir, 'log.jsonl'), JSON.stringify({ t: '2026-12-11T00:00:00Z', from: 'lead', ...o }) + '\n')
logLine({ kind: 'start', to: 'lead', address: lead, role: 'lead', model: 'opus', effort: 'high' })
// security: started, then stopped with team stop; helper: a short helper that ended; ghost: never started
logLine({ kind: 'start', to: 'security', address: 't-old', role: 'implementer', model: 'sonnet', effort: 'medium' }); logLine({ kind: 'stop', to: 'security' })
writeFileSync(join(w.dir, 'ended.json'), JSON.stringify({ security: { name: 'security', address: 't-old', session: '11111111-2222-3333-4444-555555555555', role: 'implementer', model: 'sonnet', effort: 'medium', resumedAt: null } }))
logLine({ kind: 'start', to: 'helper', address: 't-h', role: 'implementer', model: 'sonnet', effort: 'low', life: 'short' })
const tasks = () => JSON.parse(readFileSync(join(w.dir, 'board.json'), 'utf8')).tasks
const as = (...a) => w.as(lead, ...a)

await t('a member ended with team stop: the task is added, the member is resumed, and the output says so', () => {
  const r = as('task', 'add', 'Audit the new gate', '--for', 'security'); assert.equal(r.status, 0, r.stderr + r.stdout)
  const j = JSON.parse(r.stdout); assert.equal(j.owner, 'security'); assert.match(j.note, /security had ended, so it was resumed \(team resume security\)/)
  assert.ok(tasks().some((x) => x.owner === 'security' && x.title === 'Audit the new gate'), 'the task is on the board')
  assert.ok(w.callArgs().some((c) => c[0] === 'run' && /security/.test(JSON.stringify(c))), 'a terminal for security was started: ' + w.calls().join('\n'))
})
await t('a member that was never started is still refused, and no task is added', () => {
  const n = tasks().length, r = as('task', 'add', 'x', '--for', 'ghost'); assert.notEqual(r.status, 0); assert.match(r.stderr, /no member named ghost/); assert.equal(tasks().length, n)
})
await t('a short helper that ended is still refused (it ends for good)', () => {
  const n = tasks().length, r = as('task', 'add', 'x', '--for', 'helper'); assert.notEqual(r.status, 0); assert.equal(tasks().length, n)
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
