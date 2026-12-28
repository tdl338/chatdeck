// install.sh, the installer for a Mac and Linux: it adds what isn't there, never overwrites, and an update keeps the old files. The update button uses it
// with a release served from here instead of GitHub. Everything goes into throwaway home folders.
import './lib-testenv.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, existsSync, readFileSync, writeFileSync, readdirSync, statSync, cpSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
let n = 0; const t = async (name, f) => { try { await f(); n++ } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const root = mkdtempSync(join(tmpdir(), 'install-')), repo = fileURLToPath(new URL('..', import.meta.url)); let made = 0
const home = () => { const h = join(root, 'home ' + ++made); mkdirSync(h); return h } // with a space, as a real one can have
const env = (h, o = {}) => ({ PATH: process.env.PATH, HOME: h, HERDR_APP_HOME: '', CHATDECK_TEST: process.env.CHATDECK_TEST || '', ...o })
const run = (h, args = [], from = repo, o) => spawnSync('sh', [join(from, 'install.sh'), ...args], { encoding: 'utf8', env: env(h, o), input: '' })
const app = (h, ...x) => join(h, '.config', 'herdr-app', ...x)
await t('a first install puts everything in place, and never asks where nobody can answer', () => {
  const h = home(), r = run(h); assert.equal(r.status, 0, r.stderr); for (const f of [app(h, 'layouts', 'chatdeck.json'), app(h, 'layouts', 'chatdeck.svg'), app(h, 'mods', 'chatdeck', 'mod.json'), app(h, 'mods', 'chatdeck-toast', 'mod.json'), join(h, '.local', 'bin', 'team')]) assert.ok(existsSync(f), f)
  assert.deepEqual(readdirSync(join(h, '.claude', 'skills')).sort(), readdirSync(join(repo, 'claude', 'skills')).sort()); assert.ok(statSync(join(h, '.local', 'bin', 'team')).mode & 0o100); assert.match(r.stdout, process.platform === 'darwin' ? /Cmd\+Shift\+L/ : /Ctrl\+Shift\+L/); assert.ok(!/Install them/.test(r.stdout)); assert.match(r.stdout, /isn't on your PATH/)
  writeFileSync(app(h, 'mods', 'chatdeck', 'mine.txt'), 'x'); const again = run(h); assert.equal(again.status, 0); assert.ok(!/added:/.test(again.stdout)); assert.ok(existsSync(app(h, 'mods', 'chatdeck', 'mine.txt')))
})
await t('an update replaces only its own files and keeps the old ones', () => {
  const h = home(); run(h); writeFileSync(app(h, 'layouts', 'chatdeck.json'), 'mine'); writeFileSync(app(h, 'mods', 'chatdeck', 'old.txt'), 'x'); mkdirSync(join(h, '.claude', 'skills', 'my-own')); mkdirSync(app(h, 'chatdeck-data')); writeFileSync(app(h, 'chatdeck-data', 'a.json'), '{}')
  const r = run(h, ['--update']); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Chatdeck \d+\.\d+\.\d+ installed/); assert.equal(readFileSync(app(h, 'layouts', 'chatdeck.json'), 'utf8'), 'mine'); assert.ok(!existsSync(app(h, 'mods', 'chatdeck', 'old.txt'))); assert.ok(existsSync(join(h, '.claude', 'skills', 'my-own')) && existsSync(app(h, 'chatdeck-data', 'a.json')))
  const [b] = readdirSync(app(h, 'chatdeck-data', 'backups')); assert.ok(existsSync(app(h, 'chatdeck-data', 'backups', b, 'chatdeck', 'old.txt'))); assert.ok(existsSync(app(h, 'chatdeck-data', 'backups', b, 'skill-chatdeck-team')))
})
await t('another folder for Herdr is respected, a wrong word changes nothing, and an old Node.js is named', () => {
  const h = home(), other = join(h, 'elsewhere'); run(h, [], repo, { HERDR_APP_HOME: other }); assert.ok(existsSync(join(other, 'mods', 'chatdeck', 'mod.json')) && !existsSync(app(h))); const g = home(); assert.equal(run(g, ['-Update']).status, 2); assert.deepEqual(readdirSync(g), [])
  const b = join(home(), 'bin'); mkdirSync(b); writeFileSync(join(b, 'node'), '#!/bin/sh\n[ "$1" = -p ] && echo 16 || echo v16.2.0\n', { mode: 0o755 }); assert.match(run(home(), [], repo, { PATH: b + ':/usr/bin:/bin' }).stdout, /too old \(v16\.2\.0\)/)
})
await t('the update button unpacks a release and puts its files in', () => {
  const pack = (v) => { const d = join(root, 'chatdeck-' + v); mkdirSync(d); for (const x of ['layouts', 'mods', 'claude', 'bin']) cpSync(join(repo, x), join(d, x), { recursive: true }); writeFileSync(join(d, 'mods', 'chatdeck', 'new-' + v + '.txt'), v); const f = join(root, v + '.tgz'); assert.equal(spawnSync('tar', ['-czf', f, '-C', root, 'chatdeck-' + v]).status, 0); return f }
  pack('9.0.0'); const h = home(); run(h)
  const served = join(root, 'serve.mjs'); writeFileSync(served, 'import { readFileSync } from "node:fs"\nglobalThis.fetch = async (u) => { const m = /\\/tar\\.gz\\/refs\\/tags\\/v([\\d.]+)$/.exec(u); if (!m) return { ok: false, status: 404 }; const b = readFileSync(' + JSON.stringify(root) + ' + "/" + m[1] + ".tgz"); return { ok: true, status: 200, arrayBuffer: async () => b } }\n')
  const apply = (v) => JSON.parse(spawnSync(process.execPath, ['--import', served, app(h, 'mods', 'chatdeck', 'bin', 'update.mjs'), 'apply', v], { encoding: 'utf8', env: env(h) }).stdout)
  const r = apply('9.0.0'); assert.equal(r.ok, true, JSON.stringify(r)); assert.ok(existsSync(app(h, 'mods', 'chatdeck', 'new-9.0.0.txt')))
})
rmSync(root, { recursive: true, force: true }); console.log('test-install: ' + n + ' passed')
