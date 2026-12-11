#!/usr/bin/env node
// Tests for lib/sendguard.js: a message with an attachment that Claude Code's @-menu swallowed the Enter of is submitted by pressing Enter again,
// delivery is checked before "Sending" ends, and a double send is refused. The terminal is a stub that behaves as the person's repro did.
import assert from 'node:assert/strict'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const G = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'lib', 'sendguard.js')).href)
let n = 0
const ok = async (name, f) => { try { await f(); n++; console.log('ok  ' + name) } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
// A fake Claude Code input: a paste types into the box; with an @path at the end a menu is open and eats `menuEats` Enters; then Enter submits.
function term({ menuEats = 0, sendOk = true, neverSubmits = false } = {}) {
  const t = { box: '', submitted: [], pressed: [], pastes: [], eats: menuEats }
  const enter = () => { if (t.eats > 0) { t.eats--; return } if (!neverSubmits && t.box) { t.submitted.push(t.box); t.box = '' } }
  return Object.assign(t, {
    sleep: async () => {},
    send: async (_a, text) => { t.pastes.push(text); if (!sendOk) return { ok: false, why: 'blocked', blocked: true }; t.box = text; enter(); return { ok: true } }, // paste, then Enter
    keys: async (_a, k) => { t.pressed.push(k); if (k === 'enter') enter() },
    boxText: async () => t.box,
  })
}
const run = (t, text) => G.deliver({ send: t.send, box: t.boxText, keys: t.keys, sleep: t.sleep }, 'a', text)
await ok('text alone: sent once, no extra Enter', async () => { const t = term(); const r = await run(t, 'hello'); assert.deepEqual(r, { ok: true, enters: 0 }); assert.deepEqual(t.submitted, ['hello']) })
await ok('text with @path, menu eats the Enter: submitted by one more Enter, exactly once', async () => {
  const t = term({ menuEats: 1 }); const r = await run(t, 'look at this @/tmp/a.png'); assert.equal(r.ok, true); assert.equal(r.enters, 1)
  assert.equal(t.submitted.length, 1); assert.equal(t.box, ''); assert.equal(t.pastes.length, 1)
})
await ok('Enter swallowed twice: still delivered after the second retry', async () => { const t = term({ menuEats: 2 }); const r = await run(t, 'x @/tmp/a.png'); assert.equal(r.ok, true); assert.equal(r.enters, 2); assert.equal(t.submitted.length, 1) })
await ok('never submits: reported as typed, not as sent', async () => { const t = term({ neverSubmits: true }); const r = await run(t, 'x @/tmp/a.png'); assert.equal(r.ok, false); assert.equal(r.typed, true); assert.match(r.why, /typed in the terminal/); assert.equal(t.pastes.length, 1) })
await ok('a send that fails is passed on untouched', async () => { const t = term({ sendOk: false }); const r = await run(t, 'hi'); assert.equal(r.ok, false); assert.equal(r.blocked, true); assert.equal(t.pressed.length, 0) })
await ok('overlaps: the typed text, its start, an attachment chip; not a different suggestion', () => {
  assert.equal(G.overlaps('look at this @/tmp/a.png', 'look at this @/tmp/a.png'), true)
  assert.equal(G.overlaps('look at this', 'look at this @/tmp/a.png'), true)
  assert.equal(G.overlaps('look [Image #1]', 'look @/tmp/a.png'), true)
  assert.equal(G.overlaps('run the tests', 'look at this @/tmp/a.png'), false); assert.equal(G.overlaps('', 'x'), false)
})
await ok('double send: same text within 5 s is a duplicate, other text or later is not', () => {
  const last = { text: 'hello  there', at: 1000 }
  assert.equal(G.isDuplicate(last, 'hello there', 3000), true); assert.equal(G.isDuplicate(last, 'hello there', 7000), false)
  assert.equal(G.isDuplicate(last, 'other', 2000), false); assert.equal(G.isDuplicate(null, 'x'), false)
})
await ok('a message ending in an attachment gets a trailing space (closes the @-menu); others are unchanged', () => {
  assert.equal(G.closeMenu('see @/tmp/a.png'), 'see @/tmp/a.png '); assert.equal(G.closeMenu('see'), 'see'); assert.equal(G.closeMenu('see @/tmp/a.png '), 'see @/tmp/a.png ')
})
await ok('the suggestion click on text that is already typed only needs Enter: a deliver with an Enter-only send does not paste again', async () => {
  const t = term(); t.box = 'x @/tmp/a.png'
  const r = await G.deliver({ send: async () => { await t.keys('a', 'enter'); return { ok: true } }, box: t.boxText, keys: t.keys, sleep: t.sleep }, 'a', 'x @/tmp/a.png')
  assert.equal(r.ok, true); assert.deepEqual(t.pastes, []); assert.equal(t.submitted.length, 1)
})
console.log(n + ' checks run')
