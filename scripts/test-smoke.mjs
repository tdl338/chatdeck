#!/usr/bin/env node
// Tests for the smoke runner (bin/smoke.mjs, `team smoke`): the pure parts, then real `herdr-app check` runs (skipped when herdr-app is not installed):
// every part of the mod renders with the texts it should have, and a broken view is reported, not hidden.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
const mod = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck')
const S = await import(pathToFileURL(join(mod, 'bin', 'smoke.mjs')).href)
let n = 0
const ok = async (name, f) => { try { await f(); n++; console.log('ok  ' + name) } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
await ok('partsOf reads the PARTS table of main.js', () => {
  const p = S.partsOf(readFileSync(join(mod, 'main.js'), 'utf8')); for (const x of ['rail', 'chat', 'coord', 'hub']) assert.ok(p.includes(x), x)
  assert.deepEqual(S.partsOf('const PARTS = { a: A, b: B };'), ['a', 'b']); assert.deepEqual(S.partsOf('nothing'), [])
})
await ok('withPart makes props() answer a fixed part (from the original each time)', () => {
  const src = 'x = props()\n', a = S.withPart(src, 'rail'), b = S.withPart(src, 'chat')
  assert.match(a, /__props\(\)/); assert.match(a, /part: "rail"/); assert.match(b, /part: "chat"/); assert.equal((b.match(/const __props/g) || []).length, 1)
  assert.equal(S.withPart('no reads here', 'rail'), 'no reads here')
})
await ok('readSpec counts elements, depth and text', () => {
  const r = S.readSpec('v_flex .size_full\n  div .p[1]\n    text "Hello"\n  div\n    text "World"\n\ncheck passed: /x\n')
  assert.equal(r.lines, 5); assert.equal(r.depth, 2); assert.deepEqual(r.texts, ['Hello', 'World'])
})
await ok('a failing run is reported with its error', () => {
  const r = S.smoke({ parts: ['rail'], run: () => ({ status: 1, stdout: '', stderr: 'Error: boom in rail.js:12\n' }) })
  assert.equal(r.ok, false); assert.match(r.parts[0].error, /boom/); assert.match(S.report(r), /FAIL rail/)
  assert.equal(S.smoke({ parts: ['nope'], run: () => ({ status: 0, stdout: 'check passed' }) }).parts[0].error.slice(0, 12), 'no such part')
})
const have = spawnSync('herdr-app', ['--version'], { encoding: 'utf8' }).status === 0
if (!have) console.log('skip real herdr-app runs: herdr-app is not installed')
else {
  const real = S.smoke({})
  await ok('every part of the mod renders in a real check', () => { assert.equal(real.ok, true, S.report(real)); assert.ok(real.parts.length >= 10) })
  await ok('the parts draw what they should in their first frame', () => {
    const t = (p) => real.parts.find((x) => x.part === p).texts.join('|')
    assert.match(t('rail'), /Coordination/); assert.match(t('rail'), /Spaces/); assert.match(t('chat'), /No conversations yet/); assert.match(t('hub'), /Tools/); assert.match(t('header'), /Search all chats/)
  })
  await ok('a broken view is caught: a part that throws makes the smoke fail and names the part', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'smoke-broken-')); cpSync(mod, join(tmp, 'chatdeck'), { recursive: true })
    const f = join(tmp, 'chatdeck', 'lib', 'status.js'); writeFileSync(f, readFileSync(f, 'utf8').replace(/render\(([^)]*)\)\s*\{/, 'render($1) { throw new Error("smoke-test-boom");'))
    const r = S.smoke({ mod: join(tmp, 'chatdeck'), parts: ['status', 'rail'] }); rmSync(tmp, { recursive: true, force: true })
    assert.equal(r.ok, false); assert.equal(r.parts.find((p) => p.part === 'status').ok, false); assert.equal(r.parts.find((p) => p.part === 'rail').ok, true)
    assert.match(r.parts[0].error, /smoke-test-boom|boom|Error/)
  })
}
console.log(n + ' checks run')
