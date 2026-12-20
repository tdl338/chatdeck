#!/usr/bin/env node
// Tests for the Developer modal's data (bin/devinfo.mjs): refuses with developer mode off, never shows secrets, joins the unhandled log with
// self-heal's state, reads the gate's decisions, and finds when a known thing was added.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const tmp = mkdtempSync(join(tmpdir(), 'devinfo-'))
process.env.HERDR_APP_HOME = join(tmp, 'herdr-app')
process.env.CHATDECK_HEAL_DIR = join(tmp, 'heal')
process.env.TYPESAFE_API_KEY = 'sk-secret-test-key'
const d = join(process.env.HERDR_APP_HOME, 'chatdeck-data')
const w = (f, t) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof t === 'string' ? t : JSON.stringify(t)) }
const D = await import(pathToFileURL(join(root, 'devinfo.mjs')).href)
let n = 0
const ok = (name, f) => Promise.resolve(f()).then(() => { n++; console.log('ok  ' + name) }, (e) => { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 })

delete process.env.CHATDECK_DEVELOPER
await ok('developer mode off: refuses every section', async () => {
  for (const s of D.SECTIONS) { const r = await D.gather(s); assert.match(r.error, /developer mode is off/, s); assert.equal(Object.keys(r).length, 1) }
})
process.env.CHATDECK_DEVELOPER = '1'
await ok('unknown section', async () => assert.match((await D.gather('nope')).error, /unknown section/))

const rec = (kind, key, t) => JSON.stringify({ t, kind, key, v: '0.1.20', detail: {} })
w(join(d, 'logs', 'unhandled.jsonl'), [rec('transcript-record', 'queue-operation', '2026-12-01T00:00:00Z'), rec('transcript-record', 'queue-operation', '2026-12-02T00:00:00Z'), rec('tool-unknown', 'Brand', '2026-12-03T00:00:00Z'), ''].join('\n'))
w(join(tmp, 'heal', 'state.json'), { items: { 'tool-unknown|Brand': { status: 'dismissed' } } })
await ok('unhandled: counts, last seen and self-heal status', async () => {
  const r = (await D.gather('unhandled')).rows
  assert.equal(r.length, 2)
  const b = r.find((x) => x.key === 'Brand'), q = r.find((x) => x.key === 'queue-operation')
  assert.equal(b.status, 'dismissed'); assert.equal(q.status, 'new'); assert.equal(q.count, 2); assert.equal(q.last, '2026-12-02T00:00:00Z'); assert.equal(q.id, 'transcript-record|queue-operation')
  assert.equal(r[0].key, 'Brand') // newest first
  assert.equal(q.status, 'new') // no self-heal state yet: the modal offers Dismiss for it, not Reopen
})
await ok('handled: every known record, block and tool, with counts of the log', () => {
  const rows = D.handledRows([{ t: '2026-12-02T00:00:00Z', kind: 'transcript-record', key: 'queue-operation' }], { mode: '0.1.20' })
  assert.ok(rows.some((r) => r.type === 'record' && r.key === 'queue-operation' && r.seen === 1))
  assert.ok(rows.some((r) => r.type === 'tool' && r.key === 'Bash')); assert.ok(rows.some((r) => r.type === 'block' && r.key === 'thinking'))
  assert.equal(rows.find((r) => r.key === 'mode').added, '0.1.20'); assert.equal(rows.find((r) => r.key === 'Bash').added, null)
})
await ok('origins: first commit adding a key; a heal/ commit is self-heal', () => {
  const log = ['\x02h2\x01Chatdeck 0.1.20: more\x01\x01\ndiff\n+  \'queue-operation\', \'mode\'\n', '\x02h1\x01Chatdeck 0.1.17: first\x01\x01\ndiff\n+  \'tools-used\'\n', '\x02h0\x01initial\x01\x01\ndiff\n+  \'user\'\n'].join('')
  const o = D.originsFromLog(log, ['user', 'tools-used', 'mode', 'gone'])
  assert.equal(o.user.added, 'first release'); assert.equal(o['tools-used'].added, '0.1.17'); assert.equal(o.mode.added, '0.1.20'); assert.equal(o.gone, undefined)
  const h = D.originsFromLog('\x02a\x01heal/transcript-record-1\x01\x01\n+ \'x-new\'\n\x02b\x01Chatdeck 0.1.1: z\x01\x01\n+ \'old\'\n', ['x-new'])
  assert.equal(h['x-new'].added, 'self-heal')
})
await ok('gate: refused by default, allowed after a decision, forbid takes it back', () => {
  w(join(d, 'teams', 't', 'decisions.json'), [{ id: 'D1', text: 'allow push' }, { id: 'D2', text: 'allow install' }, { id: 'D3', text: 'forbid install' }])
  const g = D.gateInfo('t'), st = Object.fromEntries(g.kinds.map((k) => [k.kind, k.state]))
  assert.deepEqual(st, { push: 'allowed', pr: 'refused', release: 'refused', install: 'refused', rm: 'asks you' })
  assert.equal(g.decisions[0].id, 'D3')
  assert.equal(D.gateInfo('nobody').kinds.every((k) => k.state !== 'allowed'), true)
  assert.equal(D.gateInfo('t').approvals.prompts, 0, 'nothing logged yet')
  const e = (cls, outcome) => JSON.stringify({ t: new Date().toISOString(), ev: 'answer', team: 't', tool: 'Bash', cls, outcome, by: 'person', waitMs: 2000 })
  writeFileSync(join(d, 'approvals.jsonl'), [...Array(5).fill(e('npm test', 'allow')), e('git commit', 'deny'), e('git commit', 'allow')].join('\n') + '\n')
  const a = D.gateInfo('t').approvals
  assert.equal(a.prompts, 7); assert.deepEqual(a.candidates.map((c) => c.cls), ['npm test']); assert.deepEqual(a.ever_denied.map((c) => c.cls), ['git commit']); assert.ok(!JSON.stringify(a).includes('/Users'))
})
await ok('jev: key presence only, never the key', async () => {
  w(join(d, 'teams', 't', 'log.jsonl'), JSON.stringify({ t: '2026-12-01T00:00:00Z', kind: 'start', name: 'a', model: 'sonnet', effort: 'high', route: { by: 'jev', p: 0.9, why: 'ok' } }) + '\n' + JSON.stringify({ t: '2026-12-01T00:01:00Z', kind: 'start', name: 'b', model: 'sonnet', effort: 'low', route: { by: 'default', p: null, why: 'fell back' } }) + '\n')
  const j = await D.gather('jev', 't')
  assert.equal(j.key_present, true); assert.equal(j.stats.jev_picks, 2); assert.equal(j.fallback_rate, 50); assert.equal(j.last.length, 2)
  assert.ok(!JSON.stringify(j).includes('sk-secret-test-key'))
})
await ok('system: version, helper pid and uptime, memguard, logs; the helper token is not shown', async () => {
  w(join(d, 'helper.json'), { port: 1, token: 'TOKEN-SECRET', pid: process.pid, code: 1, beat: 'b' })
  w(join(d, 'helper-stats.json'), { started: new Date(Date.now() - 5000).toISOString(), jobs: { x: { n: 2, failed: 0, ms: 4, maxMs: 3 } }, hooks: {} })
  w(join(d, 'memguard', 'status.json'), { level: 62, pid: 1, at: Date.now() / 1000, kills: [1, 2], total_gb: 24 })
  const s = await D.gather('system'), text = JSON.stringify(s)
  assert.match(s.version, /^\d+\.\d+\.\d+/); assert.equal(s.helper.alive, true); assert.ok(s.helper.uptime_s >= 4); assert.equal(s.memguard.kills, 2); assert.equal(s.memguard.level, 62)
  assert.ok(s.logs.some((l) => l.path.endsWith('unhandled.jsonl') && l.exists)); assert.ok(s.teams.some((x) => x.id === 't'))
  assert.ok(!text.includes('TOKEN-SECRET')); assert.ok(!text.includes('sk-secret-test-key'))
})
await ok('heal: config and counts of items (a section failing gives {error}, not a throw)', async () => {
  const h = await D.gather('heal')
  if (!h.error) { assert.equal(typeof h.auto, 'boolean'); assert.equal(h.items.dismissed, 1); assert.ok('max_per_day' in h.config); assert.ok(Array.isArray(h.branches)); assert.ok('status' in h) }
})
rmSync(tmp, { recursive: true, force: true })
console.log(n + ' checks run')
