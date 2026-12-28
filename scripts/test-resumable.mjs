#!/usr/bin/env node
// Tests for bin/resumable.mjs (T66): ended members are offered even when "team stop" ended them (marked stopped); short helpers and running members are not.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const { resumableOf } = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin', 'resumable.mjs')).href)
let n = 0
const ok = (name, f) => { try { f(); n++; console.log('ok  ' + name) } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const start = (to, extra = {}) => ({ kind: 'start', to, address: 't-' + to, ...extra })
ok('only stopped members ended: all are offered, marked stopped', () => {
  const log = [start('security'), start('docs'), { kind: 'stop', to: 'security' }, { kind: 'stop', to: 'docs' }]
  assert.deepEqual(resumableOf(log, ['lead']), [{ name: 'security', stopped: true }, { name: 'docs', stopped: true }])
})
ok('a member that ended on its own is not marked stopped; a stopped one is; a later resume clears the mark', () => {
  const log = [start('a'), start('b'), start('c'), { kind: 'stop', to: 'b' }, { kind: 'stop', to: 'c' }, { kind: 'resume', to: 'c', address: 't-c2' }]
  assert.deepEqual(resumableOf(log, []), [{ name: 'a', stopped: false }, { name: 'b', stopped: true }, { name: 'c', stopped: false }])
})
ok('short helpers and running members stay out, stopped or not', () => {
  const log = [start('h', { life: 'short' }), start('h2', { life: 'short' }), { kind: 'stop', to: 'h2' }, start('run'), start('gone')]
  assert.deepEqual(resumableOf(log, ['run']), [{ name: 'gone', stopped: false }])
})
ok('no log, no members', () => { assert.deepEqual(resumableOf(undefined, []), []) })
console.log(n + ' passed')
