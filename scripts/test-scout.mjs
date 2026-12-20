#!/usr/bin/env node
// Tests for `team scout` (the parts that need no live members): the listing, the refusal without a topic, and the help topic.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { useFakeHc } from './lib-fakeherdr.mjs'
useFakeHc(mkdtempSync(join(tmpdir(), 'fakehc-')))
const TEAM = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin', 'team.mjs')
const home = mkdtempSync(join(tmpdir(), 'scout-')), td = join(home, 'chatdeck-data', 'teams', 'x')
mkdirSync(td, { recursive: true }); writeFileSync(join(td, 'team.json'), JSON.stringify({ name: 'x', goal: 'g', cwd: tmpdir(), lead: null }))
const run = (...a) => spawnSync(process.execPath, [TEAM, ...a, '--team', 'x'], { encoding: 'utf8', env: { ...process.env, HERDR_APP_HOME: home } })
let passed = 0
const t = (name, fn) => { try { fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

t('without a topic it refuses and says how', () => { const r = run('scout'); assert.notEqual(r.status, 0); assert.match(r.stderr + r.stdout, /scout needs a topic/) })
t('list says there is nothing, then lists the files', () => {
  assert.match(run('scout', 'list').stdout, /No scout files yet/)
  mkdirSync(join(td, 'scout'), { recursive: true }); writeFileSync(join(td, 'scout', 'gate.md'), 'files\n')
  const r = JSON.parse(run('scout', 'list').stdout); assert.equal(r.length, 1); assert.match(r[0].file, /scout\/gate\.md$/)
})
t('the help topic says when to use it and how to pass the file', () => { const r = spawnSync(process.execPath, [TEAM, 'help', 'scout'], { encoding: 'utf8', env: { ...process.env, HERDR_APP_HOME: home } }); assert.match(r.stdout, /--context/); assert.match(r.stdout, /Use it when two or more members/) })
t('the lead guidance has the efficiency habits (help start and the lead prompt)', () => {
  const h = spawnSync(process.execPath, [TEAM, 'help', 'start'], { encoding: 'utf8', env: { ...process.env, HERDR_APP_HOME: home } }).stdout
  assert.match(h, /no --new by default/); assert.match(h, /--model haiku/)
  const src = readFileSync(TEAM, 'utf8'); const lp = src.slice(src.indexOf('function leadPrompt'), src.indexOf('function leadPrompt') + 9000)
  for (const re of [/No --new by default/, /Batch related tasks onto one member/, /file:line-range/, /Trust a member/, /risk signal/, /haiku member/, /allow push/]) assert.match(lp, re)
})
rmSync(home, { recursive: true, force: true })
if (!process.exitCode) process.stdout.write('scout: ' + passed + ' tests passed\n')
