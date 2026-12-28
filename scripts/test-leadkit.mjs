#!/usr/bin/env node
// T177: a lead always has the artifacts tools (whatever kits.json says), `team tools lead` cannot drop them, and a kit
// change queued for a working member is applied by the watchdog once the member is idle, not while it works.
// Stubbed hc, temp home, no live claude: the assertions are on the argv Herdr would be given.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const sid = '11111111-2222-3333-4444-555555555555'
const lead = w.addMember('lead', { role: 'lead', session: sid })
writeFileSync(join(w.dir, 'log.jsonl'), JSON.stringify({ t: '2026-12-11T00:00:00Z', kind: 'start', from: 'person', to: 'lead', address: lead, role: 'lead', model: 'opus', effort: 'high', text: 'lead' }) + '\n')
const kitsFile = join(w.dir, 'kits.json')
const toolsArg = (argv) => (argv.find((x) => x.startsWith('--tools=')) || '')
const lastRun = () => { const c = w.callArgs().filter((a) => a[0] === 'run').pop(); return c.slice(c.indexOf('claude') + 1) }

await t('a lead whose kits.json says lean is resumed with the artifacts tools, and its kit is recorded as lean+artifacts', () => {
  writeFileSync(kitsFile, JSON.stringify({ lead: 'lean' }))
  assert.equal(w.team('stop', 'lead').status, 0)
  const r = w.team('resume', 'lead'); assert.equal(r.status, 0, r.stderr + r.stdout)
  const a = lastRun(), tools = toolsArg(a)
  assert.ok(a.includes('--resume'), 'resumed in its own conversation')
  for (const n of ['Artifact', 'ArtifactComments', 'ArtifactData']) assert.ok(tools.split(/[=,]/).includes(n), n + ' in ' + tools)
  assert.equal(JSON.parse(readFileSync(kitsFile, 'utf8')).lead, 'lean+artifacts')
})
await t('team tools lead refuses a kit without artifacts and allows adding more', () => {
  const a = w.team('tools', 'lead', 'lean+agents'); assert.notEqual(a.status, 0); assert.match(a.stderr, /artifacts tools/)
  const b = w.team('tools', 'lead', '-artifacts'); assert.notEqual(b.status, 0)
  assert.equal(JSON.parse(readFileSync(kitsFile, 'utf8')).lead, 'lean+artifacts', 'unchanged')
})
await t('a kit changed while its member works is queued; the watchdog reloads it once idle, not while working', () => {
  const addr = w.addMember('kq', { session: 'kq-1' }); writeFileSync(join(w.dir, 'log.jsonl'), JSON.stringify({ t: new Date().toISOString(), kind: 'start', from: 'lead', to: 'kq', address: addr, role: 'implementer', model: 'haiku', effort: 'low' }) + '\n', { flag: 'a' })
  const set = (status) => { const s = w.state(); s.terminals.find((x) => x.address === addr).status = status; w.writeState(s) }
  const qf = join(w.dir, 'kit-reload.json')
  set('working')
  const r = w.team('tools', 'kq', '+agents'); assert.equal(r.status, 0, r.stderr)
  assert.match(JSON.parse(r.stdout).reloaded.queued || '', /watchdog/)
  assert.ok(JSON.parse(readFileSync(qf, 'utf8')).kq, 'queued')
  const env = { ...w.env, HC_TERMINAL_ID: '' }; delete env.CHATDECK_NO_WATCHDOG
  const ws = join(w.dir, 'watch-state.json'), old = Date.now() - 5 * 60000
  const watch = () => { writeFileSync(ws, JSON.stringify({ members: { kq: { state: set.last || 'idle', since: old, address: addr } }, idleSince: null, idleNudged: false, limitStopped: {}, emptySince: null })); return spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', env }) }
  const killsOf = () => w.callArgs().filter((x) => x[0] === 'kill' && x[1] === addr).length
  set.last = 'working'; watch()
  assert.equal(killsOf(), 0, 'not reloaded while working'); assert.ok(JSON.parse(readFileSync(qf, 'utf8')).kq, 'still queued')
  set('idle'); set.last = 'idle'; const rr = watch()
  assert.equal(killsOf(), 1, 'reloaded once idle: ' + rr.stdout + rr.stderr)
  assert.ok(!('kq' in JSON.parse(readFileSync(qf, 'utf8'))), 'queue entry cleared')
})
if (!process.exitCode) process.stdout.write('leadkit: ' + passed + ' tests passed\n')
