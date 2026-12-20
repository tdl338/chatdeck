#!/usr/bin/env node
// Tests for the sweep of self-test leftovers (sweepSelftestLeaks in bin/teamkit.mjs): a self-test team (team.json marked
// selftest: true, or named 'Self-test' with the goal of team selftest, as before the marker) over an hour old is removed
// with its live terminals and its temp folder. A real team named like one (selftest-api, 'Selftest api'), a young one, a
// folder with no team.json, a finished terminal and a dry run are left alone. Runs against temp folders only.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const { sweepSelftestLeaks, SELFTEST_MAX_AGE_MS } = await import(pathToFileURL(join(bin, 'teamkit.mjs')).href)
const MIN = 60000
let passed = 0
const t = (name, fn) => { try { fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const SELF = { name: 'Self-test', goal: 'check the team machinery', selftest: true }

// A fresh root and temp folder with: an old self-test, an old self-test from before the marker, a young self-test, a real
// team named like a self-test (selftest-api), a real team, and the temp folders of the self-tests.
function world(now) {
  const root = mkdtempSync(join(tmpdir(), 'sweep-root-')), tmp = mkdtempSync(join(tmpdir(), 'sweep-tmp-'))
  const team = (d, startedAgoMin, fields) => { mkdirSync(join(root, d), { recursive: true }); writeFileSync(join(root, d, 'team.json'), JSON.stringify({ id: d, started: new Date(now - startedAgoMin * MIN).toISOString(), ...fields })) }
  team('selftest-old01', 130, SELF)
  team('selftest-oldpre', 130, { name: 'Self-test', goal: 'check the team machinery' })
  team('selftest-young', 5, SELF)
  team('selftest-api', 500, { name: 'Selftest api', goal: 'API work for the person', cwd: '/Users/x/api' })
  team('chatdeck-real', 500, { name: 'Chatdeck', goal: 'ship' })
  for (const d of ['chatdeck-selftest-old01', 'chatdeck-selftest-oldpre', 'chatdeck-selftest-young', 'chatdeck-selftest-api']) mkdirSync(join(tmp, d), { recursive: true })
  mkdirSync(join(root, 'selftest-nojson'))
  const terminals = [
    { address: 't1', name: 'selftest-old01-probe1', state: 'live' },
    { address: 't2', name: 'selftest-old01-engine', state: 'live' },
    { address: 't3', name: 'selftest-old01-done', state: 'finished' },
    { address: 't4', name: 'selftest-young-probe1', state: 'live' },
    { address: 't5', name: 'chatdeck-lead', state: 'live' },
    { address: 't6', name: 'selftest-api-lead', state: 'live' },
    { address: 't7', name: 'selftest-oldpre-probe', state: 'live' },
  ]
  return { root, tmp, terminals }
}

const NOW = Date.parse('2026-12-19T12:00:00Z')
t('an over-an-hour self-test is removed with its live terminals and temp folder; only it', () => {
  const { root, tmp, terminals } = world(NOW)
  const killed = []
  const swept = sweepSelftestLeaks({ root, tmp, t: NOW, live: () => terminals, kill: (a) => killed.push(a) })
  assert.deepEqual(swept.map((s) => s.team), ['selftest-old01', 'selftest-oldpre'])
  assert.equal(swept[0].ageMin, 130)
  assert.deepEqual(killed, ['t1', 't2', 't7'])
  assert.equal(existsSync(join(root, 'selftest-old01')), false)
  assert.equal(existsSync(join(tmp, 'chatdeck-selftest-old01')), false)
  assert.equal(existsSync(join(root, 'selftest-oldpre')), false)
})
t('a real team named selftest-api ("Selftest api") survives, with its terminal and temp folder, however old', () => {
  const { root, tmp, terminals } = world(NOW)
  const killed = []
  sweepSelftestLeaks({ root, tmp, t: NOW, live: () => terminals, kill: (a) => killed.push(a) })
  assert.equal(existsSync(join(root, 'selftest-api', 'team.json')), true)
  assert.equal(existsSync(join(tmp, 'chatdeck-selftest-api')), true)
  assert.equal(killed.includes('t6'), false)
})
t('a young self-test, a real team, and a folder with no team.json are left alone', () => {
  const { root, tmp, terminals } = world(NOW)
  sweepSelftestLeaks({ root, tmp, t: NOW, live: () => terminals, kill: () => {} })
  assert.equal(existsSync(join(root, 'selftest-young')), true)
  assert.equal(existsSync(join(tmp, 'chatdeck-selftest-young')), true)
  assert.equal(existsSync(join(root, 'chatdeck-real')), true)
  assert.equal(existsSync(join(root, 'selftest-nojson')), true)
  const later = sweepSelftestLeaks({ root, tmp, t: NOW + 10 * 60 * MIN, live: () => [], kill: () => {} })
  assert.equal(later.some((s) => s.team === 'selftest-nojson'), false)
  assert.equal(existsSync(join(root, 'selftest-nojson')), true)
})
t('a dry run lists what it would sweep and removes nothing', () => {
  const { root, tmp, terminals } = world(NOW)
  const killed = []
  const swept = sweepSelftestLeaks({ root, tmp, t: NOW, dry: true, live: () => terminals, kill: (a) => killed.push(a) })
  assert.deepEqual(swept.map((s) => s.team), ['selftest-old01', 'selftest-oldpre']); assert.deepEqual(killed, [])
  assert.equal(existsSync(join(root, 'selftest-old01')), true); assert.equal(existsSync(join(tmp, 'chatdeck-selftest-old01')), true)
})
t('a self-test team is swept only once it is over the age limit', () => {
  const root = mkdtempSync(join(tmpdir(), 'sweep-root-')), tmp = mkdtempSync(join(tmpdir(), 'sweep-tmp-'))
  mkdirSync(join(root, 'selftest-fresh1'), { recursive: true })
  writeFileSync(join(root, 'selftest-fresh1', 'team.json'), JSON.stringify({ id: 'selftest-fresh1', ...SELF, started: new Date(Date.now()).toISOString() }))
  assert.deepEqual(sweepSelftestLeaks({ root, tmp, t: Date.now(), live: () => [], kill: () => {} }), [])
  const later = sweepSelftestLeaks({ root, tmp, t: Date.now() + SELFTEST_MAX_AGE_MS + MIN, live: () => [], kill: () => {} })
  assert.equal(later.length, 1); assert.equal(existsSync(join(root, 'selftest-fresh1')), false)
})
t('a missing root is no error', () => {
  assert.deepEqual(sweepSelftestLeaks({ root: join(tmpdir(), 'no-such-root-' + Date.now()), live: () => [], kill: () => {} }), [])
})
console.log(passed + ' passed' + (process.exitCode ? ', failures above' : ''))
