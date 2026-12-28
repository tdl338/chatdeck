#!/usr/bin/env node
// No test runs on Windows (lib-nowindows.mjs). Each file is started as if on Windows, with an `hc` that leaves a mark when it is called.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readdirSync, existsSync, chmodSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const here = dirname(fileURLToPath(import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'nowin-')), mark = join(dir, 'called'), pre = join(dir, 'win.mjs')
writeFileSync(pre, "Object.defineProperty(process, 'platform', { value: 'win32' })\n")
writeFileSync(join(dir, 'hc'), '#!/bin/sh\necho "$@" >> "' + mark + '"\n'); chmodSync(join(dir, 'hc'), 0o755)
const run = (f) => new Promise((done) => {
  const c = spawn(process.execPath, ['--import', pathToFileURL(pre).href, join(here, f)], { env: { ...process.env, PATH: dir + ':' + process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 })
  let out = '', err = ''; c.stdout.on('data', (d) => { out += d }); c.stderr.on('data', (d) => { err += d }); c.on('close', (code) => done({ f, code, out, err }))
})
const files = readdirSync(here).filter((f) => /^test-.*\.mjs$/.test(f)), results = []; assert.ok(files.length > 50)
await Promise.all(Array.from({ length: 6 }, async () => { while (files.length) results.push(await run(files.shift())) }))
const ran = results.filter((r) => r.code !== 1 || r.out || !/^Not run: Chatdeck's tests/.test(r.err))
assert.deepEqual(ran.map((r) => r.f), [], 'these load something else before lib-testenv.mjs or lib-fakeherdr.mjs'); assert.ok(!existsSync(mark), 'hc was called')
rmSync(dir, { recursive: true, force: true }); console.log('test-nowindows: ' + results.length + ' files refused')
