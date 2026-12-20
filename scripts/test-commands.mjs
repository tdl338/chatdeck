#!/usr/bin/env node
// Tests for chat commands (bin/commands.mjs, bin/commandsio.mjs): built-ins, the person's own files, validation, /cd- names, and the gate on team commands.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const tmp = mkdtempSync(join(tmpdir(), 'cmds-')); process.env.HERDR_APP_HOME = join(tmp, 'h')
const C = await import(pathToFileURL(join(root, 'commands.mjs')).href), IO = await import(pathToFileURL(join(root, 'commandsio.mjs')).href)
let n = 0
const ok = async (name, f) => { try { await f(); n++; console.log('ok  ' + name) } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
await ok('built-ins are valid and cover the five asked for', () => {
  for (const b of C.BUILTINS) assert.equal(C.validate(b), null, b.id)
  assert.deepEqual(C.BUILTINS.map((b) => b.id), ['verify', 'catchup', 'digest', 'install', 'release'])
  assert.equal(C.BUILTINS.find((b) => b.id === 'install').gate, 'install'); assert.deepEqual(C.BUILTINS.find((b) => b.id === 'release').gate, ['push', 'pr', 'release'])
})
await ok('validate refuses bad commands', () => {
  assert.match(C.validate({ id: 'Bad Id', name: 'x', kind: 'prompt', text: 'x' }), /id/); assert.match(C.validate({ id: 'a', name: '', kind: 'prompt', text: 'x' }), /name/)
  assert.match(C.validate({ id: 'a', name: 'a', kind: 'prompt' }), /text/); assert.match(C.validate({ id: 'a', name: 'a', kind: 'team', argv: [] }), /argv/)
  assert.match(C.validate({ id: 'a', name: 'a', kind: 'team', argv: ['x'], gate: 'nope' }), /gate/)
})
await ok('save, list, replace a built-in, delete', () => {
  IO.save({ id: 'mine', name: 'Mine', description: 'd', kind: 'prompt', text: 'do {task}' })
  IO.save({ id: 'verify', name: 'Verify (mine)', kind: 'prompt', text: 'my own' })
  let all = IO.listAll(); assert.equal(all.find((c) => c.id === 'mine').text, 'do {task}'); assert.equal(all.find((c) => c.id === 'verify').name, 'Verify (mine)'); assert.equal(all.filter((c) => c.id === 'verify').length, 1)
  assert.throws(() => IO.save({ id: 'x', name: '', kind: 'prompt', text: 'x' }))
  assert.equal(IO.remove('verify'), true); all = IO.listAll(); assert.equal(all.find((c) => c.id === 'verify').builtin, true); assert.equal(IO.remove('nothing'), false)
  writeFileSync(join(IO.dir(), 'broken.json'), '{nope'); assert.ok(IO.listAll().length >= 6) // a broken file is skipped
})
await ok('names: /cd- prefix, filter, placeholders', () => {
  const l = C.merge([]); assert.equal(C.slashName(l[0]), '/cd-verify'); assert.deepEqual(C.filterCmds(l, '/cd-rel').map((c) => c.id), ['release']); assert.equal(C.filterCmds(l, '/cd').length, l.length)
  assert.equal(C.fill('a {cwd} {task}', { cwd: '/x' }), 'a /x {task}'); assert.deepEqual(C.placeholders('{a} {b} {a}'), ['a', 'b'])
})
await ok('team commands go through the gate: refused unless allowed, the confirm line is the exact command', () => {
  const inst = C.merge([]).find((c) => c.id === 'install'), rel = C.merge([]).find((c) => c.id === 'release'), vars = { cwd: '/w/tree', home: '/h', branch: 'feat/x', version: '1.2.4' }
  const no = IO.plan(inst, vars, []); assert.equal(no.ok, false); assert.equal(no.refused, true); assert.match(no.why, /allow install/); assert.equal(no.line, 'team install-dev feat/x')
  const yes = IO.plan(inst, vars, [{ text: 'allow install' }]); assert.equal(yes.ok, true); assert.deepEqual(yes.argv, ['team', 'install-dev', 'feat/x'])
  assert.equal(IO.plan(inst, vars, [{ text: 'allow install' }, { text: 'forbid install' }]).ok, false)
  assert.equal(IO.plan(rel, vars, [{ text: 'allow push' }]).refused, true) // one of three kinds does not open it
  assert.match(IO.plan(rel, vars, [{ text: 'allow push' }]).why, /allow pr.*allow release/)
  const go = IO.plan(rel, vars, [{ text: 'allow push' }, { text: 'allow pr' }, { text: 'allow release' }]); assert.equal(go.ok, true); assert.equal(go.line, 'team release 1.2.4')
  assert.equal(IO.spawnArgv(['team', 'release', '1'])[0], 'node'); assert.deepEqual(IO.spawnArgv(['git', 'x']), ['git', 'x'])
  assert.equal(IO.defaults('/nonexistent').version, '')
  const miss = IO.plan(inst, {}, [{ text: 'allow all' }]); assert.equal(miss.ok, false); assert.match(miss.why, /\{branch\}/)
  assert.equal(IO.plan(C.BUILTINS[0], vars, []).ok, false) // not a team command
})
await ok('a quoted word in the line', () => assert.equal(C.commandLine(['echo', 'a b']), 'echo "a b"'))
rmSync(tmp, { recursive: true, force: true }); console.log(n + ' checks run')
