// T153: no test may reach the real hc. (1) the guard (bin/hcguard.mjs) refuses hc under a non-real app home unless a fake is in use;
// (2) every other scripts/test-*.mjs is run with a tripwire `hc` last on PATH: a call that gets through to it, or that the guard
// refuses, is recorded in NOHC_TRIPWIRE, and this test fails naming the test file and the call.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
const HERE = dirname(fileURLToPath(import.meta.url))
const { hcRefusal, hcSpawn } = await import('../mods/chatdeck/bin/hcguard.mjs')
let fails = 0
const t = async (name, fn) => { try { await fn(); console.log('ok   ' + name) } catch (e) { fails++; console.log('FAIL ' + name + '\n' + (e.stack || e)) } }

await t('the guard refuses a temp app home without a fake, and says why; the real home and a fake pass', () => {
  assert.match(hcRefusal({ HERDR_APP_HOME: '/tmp/some-test-home' }), /not the real Chatdeck folder/)
  assert.equal(hcRefusal({ HERDR_APP_HOME: '/tmp/some-test-home', FAKE_HERDR_STATE: '/tmp/x.json' }), '')
  assert.equal(hcRefusal({ HERDR_APP_HOME: '/tmp/some-test-home', CHATDECK_FAKE_HC: '1' }), '')
  assert.equal(hcRefusal({}), '')
  const r = hcSpawn(['ls', '--json'], { env: { ...process.env, HERDR_APP_HOME: '/tmp/some-test-home', FAKE_HERDR_STATE: '', CHATDECK_FAKE_HC: '' } })
  assert.equal(r.status, 1); assert.match(r.stderr, /refused/)
})

await t('team.mjs under a temp home with no fake never reaches hc (refused, nothing started)', async () => {
  const home = mkdtempSync(join(tmpdir(), 'nohc-')), trip = join(home, 'trip.log'), bin = join(home, 'bin'); mkdirSync(bin)
  writeFileSync(join(bin, 'hc'), '#!/bin/sh\necho "real $*" >> "$NOHC_TRIPWIRE"\nexit 1\n'); chmodSync(join(bin, 'hc'), 0o755)
  const env = { ...process.env, HERDR_APP_HOME: join(home, 'app'), PATH: bin + ':' + process.env.PATH, NOHC_TRIPWIRE: trip, HC_TERMINAL_ID: 't1', CHATDECK_NO_WATCHDOG: '1' }
  for (const k of ['FAKE_HERDR_STATE', 'CHATDECK_FAKE_HC', 'CHATDECK_TEAM']) delete env[k]
  const out = await new Promise((res) => { const p = spawn(process.execPath, [join(HERE, '..', 'mods', 'chatdeck', 'bin', 'team.mjs'), 'ls', '--team', 'x'], { env }); p.on('close', res) })
  const log = existsSync(trip) ? readFileSync(trip, 'utf8') : ''
  assert.ok(!/^real /m.test(log), 'reached the real hc: ' + log)
})

await t('no other test reaches the real hc (tripwire hc last on PATH, guard refusals logged)', async () => {
  const home = mkdtempSync(join(tmpdir(), 'nohc-all-')), bin = join(home, 'bin'); mkdirSync(bin)
  writeFileSync(join(bin, 'hc'), '#!/bin/sh\necho "real $*" >> "$NOHC_TRIPWIRE"\nexit 1\n'); chmodSync(join(bin, 'hc'), 0o755)
  const files = readdirSync(HERE).filter((f) => /^test-.*\.mjs$/.test(f) && f !== 'test-nohc.mjs').sort()
  const hits = []; let next = 0
  const worker = async () => {
    while (next < files.length) {
      const f = files[next++], log = join(home, f + '.log')
      // the tripwire goes FIRST on PATH: a test's own fake is put in front of it, so only a call with no fake in use reaches it
      const env = { ...process.env, PATH: bin + ':' + process.env.PATH, NOHC_TRIPWIRE: log }
      await new Promise((res) => { const p = spawn(process.execPath, [join(HERE, f)], { env, stdio: 'ignore' }); p.on('close', res); p.on('error', res) })
      if (existsSync(log) && readFileSync(log, 'utf8').trim()) hits.push(f + ': ' + readFileSync(log, 'utf8').trim().split('\n')[0])
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  assert.deepEqual(hits, [], 'tests that reach the real hc:\n' + hits.join('\n'))
})
console.log(fails ? fails + ' FAILED' : '3 passed'); process.exit(fails ? 1 : 0)
