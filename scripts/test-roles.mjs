#!/usr/bin/env node
// Item 6 (A34): role presets. team start --role X gives the role's kit from data (roles.mjs, chatdeck-data/roles.json);
// --with beats it; the start log records it; team roles lists the map. Stubbed hc, temp home, no live claude.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
import { loadRoles, presetFor, usablePreset, DEFAULT_ROLES } from '../mods/chatdeck/bin/roles.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
w.addMember('lead', { role: 'lead' })
const json = (r) => { assert.equal(r.status, 0, r.stderr + r.stdout); return JSON.parse(r.stdout) }
const kitsOf = () => JSON.parse(readFileSync(join(w.dir, 'kits.json'), 'utf8'))
const startLog = (name) => readFileSync(join(w.dir, 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.kind === 'start' && e.to === name)
const start = (name, ...rest) => w.team('start', name, 'check the tickets', '--model', 'haiku', '--effort', 'low', ...rest)

await t('defaults: verifier gets skills, designer and visualizer artifacts, an ordinary role nothing', () => {
  assert.equal(presetFor('verifier', w.app).kit, '+skills')
  assert.equal(presetFor('Designer', w.app).kit, '+artifacts')
  assert.equal(presetFor('visualizer', w.app).kit, '+artifacts')
  assert.equal(presetFor('implementer', w.app), null)
  assert.equal(presetFor('sweeper', w.app), null, 'a sweeper starts lean: no +mcp (T196)')
})
await t('roles.json overrides a default, adds a role and turns one off with an empty kit; a broken file is ignored', () => {
  mkdirSync(join(w.app, 'chatdeck-data'), { recursive: true })
  writeFileSync(join(w.app, 'chatdeck-data', 'roles.json'), JSON.stringify({ verifier: { kit: '+skills+agents', note: 'x' }, scribe: '+artifacts', designer: '' }))
  const m = loadRoles(w.app)
  assert.equal(m.verifier.kit, '+skills+agents'); assert.equal(m.scribe.kit, '+artifacts'); assert.ok(!m.designer); assert.ok(m.visualizer)
  writeFileSync(join(w.app, 'chatdeck-data', 'roles.json'), '{nope')
  assert.deepEqual(loadRoles(w.app), DEFAULT_ROLES)
})
await t('usablePreset drops MCP servers the machine lacks and says which', () => {
  const r = usablePreset('+skills+mcp:Gone+mcp:Here', (n) => n === 'Here')
  assert.equal(r.spec, '+skills+mcp:Here'); assert.deepEqual(r.dropped, ['Gone'])
})
await t('team start --role verifier starts lean+skills and the start log records the preset', () => {
  const r = json(start('vera', '--role', 'verifier'))
  assert.equal(r.kit, 'lean+skills'); assert.match(r.rolePreset, /verifier/)
  assert.equal(kitsOf().vera, 'lean+skills')
  assert.match(startLog('vera').preset, /verifier: \+skills/)
})
await t('team start --role designer starts with artifacts; an implementer stays lean, no preset recorded', () => {
  assert.match(json(start('dee', '--role', 'designer')).kit, /artifacts/)
  const r = json(start('imp', '--role', 'implementer')); assert.equal(r.kit, 'lean'); assert.ok(!r.rolePreset)
  assert.ok(!startLog('imp').preset)
})
await t('an explicit --with beats the preset', () => {
  const r = json(start('vee', '--role', 'verifier', '--with', 'agents')); assert.equal(r.kit, 'lean+agents'); assert.ok(!r.rolePreset)
})
await t('team roles lists the map', () => {
  const r = json(w.team('roles')); assert.ok(r.roles.verifier, JSON.stringify(r))
})
if (!process.exitCode) process.stdout.write('roles: ' + passed + ' tests passed\n')
