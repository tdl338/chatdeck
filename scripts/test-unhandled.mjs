#!/usr/bin/env node
// Tests for the unhandled-things log (mods/chatdeck/bin/unhandled.mjs), against a throwaway app home.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const home = mkdtempSync(join(tmpdir(), 'chatdeck-unhandled-test-'))
process.env.HERDR_APP_HOME = home
delete process.env.CHATDECK_HEAL // a fix session sets it; this test needs the log on
const u = await import('../mods/chatdeck/bin/unhandled.mjs')
const lines = () => (existsSync(u.logFile()) ? readFileSync(u.logFile(), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const fresh = () => { u._forget(); rmSync(join(home, 'chatdeck-data'), { recursive: true, force: true }) }

let passed = 0
const t = (name, fn) => { try { fresh(); fn(); passed++ } catch (e) { process.stderr.write('FAIL ' + name + '\n' + (e.stack || e) + '\n'); process.exitCode = 1 } }

t('records one line with time, version, kind, key and detail', () => {
  assert.equal(u.unhandled('tool-unknown', 'NewTool', { input: 'x' }), true)
  const [e] = lines(); assert.equal(e.kind, 'tool-unknown'); assert.equal(e.key, 'NewTool'); assert.deepEqual(e.detail, { input: 'x' })
  assert.ok(!Number.isNaN(Date.parse(e.t))); assert.match(e.v, /^\d+\.\d+\.\d+$/) // the mod's version, read from mod.json
})
t('the same thing is written once per 10 minutes, different keys and kinds each time', () => {
  assert.equal(u.unhandled('a', 'k'), true); assert.equal(u.unhandled('a', 'k'), false); assert.equal(u.unhandled('a', 'k2'), true); assert.equal(u.unhandled('b', 'k'), true)
  assert.equal(lines().length, 3)
})
t('another process that just wrote it counts too', () => {
  assert.equal(u.unhandled('a', 'k'), true); u._forget() // a new process: it has seen nothing, but the file has
  assert.equal(u.unhandled('a', 'k'), false); assert.equal(lines().length, 1)
})
t('after the window it is written again', () => {
  u.unhandled('a', 'k')
  writeFileSync(u.logFile(), JSON.stringify({ t: new Date(Date.now() - u.WINDOW_MS - 1000).toISOString(), v: '0', kind: 'a', key: 'k', detail: {} }) + '\n'); u._forget()
  assert.equal(u.unhandled('a', 'k'), true); assert.equal(lines().length, 2)
})
t('a bad kind is refused, and nothing throws', () => {
  for (const k of ['Bad Kind', '', 'x'.repeat(41), null, 7, 'a/b']) assert.equal(u.unhandled(k, 'k'), false, String(k))
  assert.equal(lines().length, 0)
  assert.doesNotThrow(() => u.unhandled('ok', undefined, undefined)); assert.doesNotThrow(() => u.unhandled('ok2', 'k', { circular: (() => { const o = {}; o.o = o; return o })() }))
})
t('detail is small, flat and clipped', () => {
  const d = u.cleanDetail({ long: 'x'.repeat(5000), n: 3, list: Array.from({ length: 30 }, (_, i) => 'item' + i), obj: { a: { b: 'y'.repeat(900) } }, t: true, nothing: null })
  assert.ok(d.long.length <= 200); assert.equal(d.n, 3); assert.equal(d.list.length, 8); assert.ok(typeof d.obj === 'string' && d.obj.length <= 160); assert.equal(d.t, true); assert.equal(d.nothing, null)
  assert.ok(JSON.stringify(u.cleanDetail(Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['key' + i, 'v'.repeat(190)])))).length <= 1500)
  assert.deepEqual(u.cleanDetail(null), {}); assert.deepEqual(u.cleanDetail('text'), { value: 'text' })
})
t('the file is owner-only and the log is capped at 1 MB with one older copy', () => {
  u.unhandled('a', 'first'); assert.equal(statSync(u.logFile()).mode & 0o777, 0o600); assert.equal(statSync(join(home, 'chatdeck-data', 'logs')).mode & 0o777, 0o700)
  writeFileSync(u.logFile(), 'x'.repeat(u.MAX_BYTES + 10) + '\n'); u._forget()
  assert.equal(u.unhandled('a', 'second'), true)
  assert.ok(existsSync(u.logFile() + '.1')); assert.equal(lines().length, 1); assert.equal(lines()[0].key, 'second')
})
t('an unwritable log location is silent', () => {
  mkdirSync(join(home, 'chatdeck-data'), { recursive: true }); writeFileSync(join(home, 'chatdeck-data', 'logs'), 'a file where the folder should be')
  assert.equal(u.unhandled('a', 'k'), false)
})
t('summary: one row per thing, counted, newest first', () => {
  const e = (kind, key, t, v = '1.0.0', detail = {}) => ({ kind, key, t, v, detail })
  const rows = u.summarize([e('a', 'x', '2026-01-01T00:00:00Z'), e('b', 'y', '2026-01-03T00:00:00Z', '1.1.0', { n: 1 }), e('a', 'x', '2026-01-02T00:00:00Z', '1.1.0', { latest: true })])
  assert.deepEqual(rows.map((r) => [r.kind, r.key, r.count]), [['b', 'y', 1], ['a', 'x', 2]])
  const a = rows[1]; assert.equal(a.first, '2026-01-01T00:00:00Z'); assert.equal(a.last, '2026-01-02T00:00:00Z'); assert.deepEqual(a.versions, ['1.0.0', '1.1.0']); assert.deepEqual(a.detail, { latest: true })
})
t('entries reads the older copy too, and skips damaged lines; clear empties both', () => {
  u.unhandled('a', 'one'); writeFileSync(u.logFile() + '.1', JSON.stringify({ t: '2026-01-01T00:00:00Z', v: '1', kind: 'old', key: 'z', detail: {} }) + '\nnot json\n')
  assert.deepEqual(u.entries().map((e) => e.kind).sort(), ['a', 'old']); assert.equal(u.entries(false).length, 1)
  assert.equal(u.clear(), 2); assert.equal(u.entries().length, 0)
})

rmSync(home, { recursive: true, force: true })
process.stdout.write(passed + ' tests passed' + (process.exitCode ? ', some FAILED' : '') + '\n')
