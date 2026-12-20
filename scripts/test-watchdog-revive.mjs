#!/usr/bin/env node
// T148: the watchdog died at 22:09:42 after a self-test (test-policy) ran team.mjs with the real hc: hc ls is shared by every
// Herdr home, ensureWatchdog found the REAL "chatdeck-watch" by its name alone, saw the temp home's watch.json out of date
// and killed it. Here: a terminal of another home is never touched; a live watchdog that stopped beating is replaced; the
// supervisor starts a crashed or hung child again instead of ending with it; Coordination and the rail ask again, not once.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, existsSync, symlinkSync, mkdtempSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld()
const K = await import(join(BIN, 'teamkit.mjs'))
const env = { ...w.env, HC_TERMINAL_ID: '' }; delete env.CHATDECK_NO_WATCHDOG; delete env.CHATDECK_NO_HELPER
const ago = (ms) => Date.now() - ms
const watchJson = join(w.app, 'chatdeck-data', 'watch.json')
const setBeat = (msAgo, code) => { mkdirSync(join(w.app, 'chatdeck-data'), { recursive: true }); writeFileSync(watchJson, JSON.stringify({ code: code ?? K.watchdogCode().stamp, beat: new Date(ago(msAgo)).toISOString(), pid: 1, teams: [] })) }
const reset = (terminals) => { w.writeState({ n: 20, terminals }); writeFileSync(join(w.home, 'hc-calls.log'), ''); writeFileSync(join(w.home, 'hc-calls.log.jsonl'), '') }
const wd = (cwd, created_ms, address = 't5') => ({ address, name: 'chatdeck-watch', state: 'live', status: 'idle', labels: { 'chatdeck.watch': 'all' }, cwd, created_ms })
const killed = () => w.callArgs().filter((a) => a[0] === 'kill').map((a) => a[1])
const runs = () => w.callArgs().filter((a) => a[0] === 'run' && a.includes('chatdeck-watch'))
const watch = () => { const r = w.run(env, 'watch'); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout).watchdog }

await t('ownedHere: this home only (symlinks resolved; no cwd counts as ours)', () => {
  const link = join(mkdtempSync(join(tmpdir(), 'link-')), 'app'); symlinkSync(w.app, link)
  assert.ok(K.ownedHere({ cwd: w.app }, w.app)); assert.ok(K.ownedHere({ cwd: link }, w.app)); assert.ok(K.ownedHere({}, w.app))
  assert.ok(!K.ownedHere({ cwd: '/Users/someone/.config/herdr-app' }, w.app)); assert.ok(!K.ownedHere({ cwd: join(w.app, 'sub') }, w.app))
})
await t('a chatdeck-watch of another home is not killed, replaced or counted; this home starts its own', () => {
  reset([wd('/Users/someone/.config/herdr-app', ago(3600000))]); setBeat(3600000, 'other')
  const addr = watch()
  assert.deepEqual(killed(), [], 'nothing killed'); assert.ok(w.terminal('t5'), 'the other home\'s terminal is still there')
  assert.equal(runs().length, 1, 'one of this home started'); assert.notEqual(addr, 't5')
})
await t('the same holds for the helper', () => {
  reset([{ address: 't6', name: 'chatdeck-helper', state: 'live', cwd: '/Users/someone/.config/herdr-app', created_ms: ago(3600000) }])
  const r = w.run(env, 'helper'); assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(killed(), []); assert.ok(w.terminal('t6'))
})
await t('a beating watchdog of this home on the current code is left alone', () => {
  reset([wd(w.app, ago(3600000))]); setBeat(5000)
  assert.equal(watch(), 't5'); assert.deepEqual(killed(), []); assert.equal(runs().length, 0)
})
await t('a live watchdog of this home that stopped beating is killed and started again, and the log says so', () => {
  reset([wd(w.app, ago(3600000))]); setBeat(10 * 60000)
  const addr = watch()
  assert.deepEqual(killed(), ['t5']); assert.equal(runs().length, 1); assert.notEqual(addr, 't5')
  assert.ok(w.log().some((e) => /was not beating/.test(e.text)), 'logged')
})
await t('one that is just starting (under a minute old) is given time to beat', () => {
  reset([wd(w.app, ago(10000))]); setBeat(10 * 60000)
  assert.equal(watch(), 't5'); assert.deepEqual(killed(), [])
})
await t('no watch.json at all counts as not beating', () => {
  reset([wd(w.app, ago(3600000))]); writeFileSync(watchJson, '{}')
  watch(); assert.deepEqual(killed(), ['t5'])
})
await t('beatAge: unreadable beat is infinitely old', () => {
  assert.equal(K.beatAge({}), Infinity); assert.equal(K.beatAge({ beat: 'x' }), Infinity)
  assert.ok(Math.abs(K.beatAge({ beat: new Date(ago(5000)).toISOString() }) - 5000) < 500)
})

// The supervisor, with stand-in children (CHATDECK_WATCHDOG_CHILD).
const sup = mkdtempSync(join(tmpdir(), 'wdsup-'))
const childFile = (name, src) => { const f = join(sup, name + '.mjs'); writeFileSync(f, "import fs from 'node:fs'\nconst starts = fs.readFileSync(process.env.STARTS, 'utf8').split('\\n').filter(Boolean).length + 1\nfs.appendFileSync(process.env.STARTS, process.pid + '\\n')\n" + src); return f }
const supervise = (child, extra = {}) => {
  const starts = join(sup, 'starts-' + Math.random().toString(36).slice(2)); writeFileSync(starts, '')
  const p = spawn(process.execPath, [join(BIN, 'watchdog.mjs'), '--all'], { env: { ...w.env, CHATDECK_WATCHDOG_CHILD: child, STARTS: starts, CHATDECK_WATCHDOG_BACKOFF_MS: '40', ...extra }, stdio: 'ignore' })
  const done = new Promise((res) => p.on('exit', (code) => res(code)))
  return { p, done, starts: () => readFileSync(starts, 'utf8').split('\n').filter(Boolean).length }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (f, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (f()) return true; await wait(50) } return false }
const exits = () => existsSync(join(w.app, 'chatdeck-data', 'logs', 'watchdog-exits.jsonl')) ? readFileSync(join(w.app, 'chatdeck-data', 'logs', 'watchdog-exits.jsonl'), 'utf8') : ''

await t('the supervisor starts a child that crashed again, however long it ran, and ends when the child ends on purpose (exit 0)', async () => {
  const c = childFile('crashy', "setTimeout(() => process.exit(starts < 3 ? 1 : 0), 100)\n")
  const s = supervise(c)
  assert.equal(await s.done, 0); assert.equal(s.starts(), 3)
  assert.match(exits(), /watchdog child ended \(code 1/, 'each crash is written down')
})
await t('a child killed by a signal is started again too', async () => {
  const c = childFile('killed', "if (starts < 2) process.kill(process.pid, 'SIGKILL'); else process.exit(0)\n")
  const s = supervise(c); assert.equal(await s.done, 0); assert.equal(s.starts(), 2)
})
await t('a child that is alive but does not beat is cut off and started again', async () => {
  const c = childFile('hung', "if (starts >= 2) process.exit(0)\nsetInterval(() => {}, 1000)\n")
  const s = supervise(c, { CHATDECK_BEAT_STALE_MS: '500', CHATDECK_WATCHDOG_CHECK_MS: '100' })
  assert.equal(await s.done, 0); assert.equal(s.starts(), 2); assert.match(exits(), /stopped beating/)
})
await t('a child that keeps beating is not cut off', async () => {
  const c = childFile('beats', `const beat = () => fs.writeFileSync(${JSON.stringify(watchJson)}, JSON.stringify({ pid: process.pid, beat: new Date().toISOString() }))\nbeat(); setInterval(beat, 100)\n`)
  const s = supervise(c, { CHATDECK_BEAT_STALE_MS: '600', CHATDECK_WATCHDOG_CHECK_MS: '100' })
  await wait(2000); assert.equal(s.starts(), 1); s.p.kill('SIGTERM'); await s.done
})

await t('the rail and Coordination ask again (a stale beat), not once per session', () => {
  for (const f of ['rail.js', 'coord.js']) {
    const src = readFileSync(join(BIN, '..', 'lib', f), 'utf8')
    assert.ok(!/this\.watched\[[^\]]+\] = true/.test(src), f + ' no longer marks a team watched for good')
    assert.ok(/watchStale\(DATA\(\)\)/.test(src), f + ' asks whether the beat is stale')
  }
  const common = readFileSync(join(BIN, '..', 'lib', 'common.js'), 'utf8')
  assert.ok(/export async function watchStale/.test(common) && /watch\.json/.test(common))
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
process.exit(process.exitCode || 0)
