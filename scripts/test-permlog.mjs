#!/usr/bin/env node
// Tests for permission decisions and the log (C3): allow/forbid go to decisions.json, the log gets one line per actual change of state (none for a repeat,
// and the automatic re-ban after install-dev counts only when it changes something), plain decisions are logged as before, and the permissions line.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const home = mkdtempSync(join(tmpdir(), 'permlog-')); process.env.HERDR_APP_HOME = home
const R = await import(pathToFileURL(join(bin, 'gaterules.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const td = join(home, 'chatdeck-data', 'teams', 'p'); mkdirSync(td, { recursive: true }); writeFileSync(join(td, 'team.json'), JSON.stringify({ id: 'p', name: 'p', goal: 'g', cwd: home }))
const team = (cwd, ...args) => { const r = spawnSync('node', [join(bin, 'team.mjs'), '--team', 'p', ...args], { cwd, encoding: 'utf8', env: { ...process.env, HERDR_APP_HOME: home, HC_TERMINAL_ID: '', CHATDECK_TEAM: '', CHATDECK_NO_WATCHDOG: '1' } }); return { code: r.status, out: r.stdout, err: r.stderr } }
const logLines = () => { try { return readFileSync(join(td, 'log.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.kind === 'decision') } catch { return [] } }
const decisions = () => JSON.parse(readFileSync(join(td, 'decisions.json'), 'utf8'))
const decided = (text) => { const r = team(home, 'decided', text); assert.equal(r.code, 0, r.err); return r }

await t('permissionsText: allowed, standing, closed, asks', () => {
  const T = (allowed, standing) => R.permissionsText(new Set(allowed), standing)
  assert.equal(T([], []), 'push, pr, release, install: closed; rm: asks')
  assert.equal(T([], [{ id: 'P1', kind: 'install' }]), 'install: standing P1; push, pr, release: closed; rm: asks')
  assert.equal(T(['push', 'pr'], [{ id: 'P1', kind: 'install' }, { id: 'P2', kind: 'rm' }]), 'push, pr: allowed; install: standing P1; rm: standing P2; release: closed')
  assert.equal(T(['install'], [{ id: 'P1', kind: 'install' }]), 'install: allowed; push, pr, release: closed; rm: asks', 'what the person said wins over a standing authorization')
  assert.equal(T(R.KINDS, []), 'push, pr, release, install, rm: allowed')
  assert.deepEqual(R.changedKinds(new Set(['push']), new Set(['push', 'install'])), [{ kind: 'install', now: 'allowed' }]); assert.deepEqual(R.changedKinds(new Set(['push']), new Set(['push'])), [])
})
await t('allow and forbid: every decision is in decisions.json, the log has one line per change of state', () => {
  decided('allow install (the person said: go ahead)')
  assert.equal(logLines().length, 1); assert.match(logLines()[0].text, /permissions: install allowed/)
  decided('allow install'); decided('allow install -- again')
  assert.equal(logLines().length, 1, 'a repeat changes nothing, so nothing is logged'); assert.equal(decisions().length, 3, 'but it is recorded')
  decided('forbid install -- after install-dev feat/x'); assert.equal(logLines().length, 2); assert.match(logLines()[1].text, /permissions: install closed/)
  decided('forbid install'); decided('forbid install and rm'); assert.equal(logLines().length, 2, 'forbid of what is already closed: no line')
  decided('allow push, pr (both)'); assert.equal(logLines().length, 3); assert.match(logLines()[2].text, /push allowed, pr allowed/)
  assert.equal(decisions().length, 7)
})
await t('a plain decision is logged as before', () => {
  const n = logLines().length; decided('use the blue theme for the board'); assert.equal(logLines().length, n + 1); assert.match(logLines().pop().text, /use the blue theme/)
})
await t('team permissions and the last line of team board show the state, with a standing authorization', () => {
  assert.equal(team(home, 'permissions').out.trim(), 'Permissions: push, pr: allowed; release, install: closed; rm: asks')
  writeFileSync(join(home, 'chatdeck-data', 'policy.json'), JSON.stringify([{ id: 'P1', kind: 'install', scope: { branch: 'feat/*' }, conditions: [], expires: new Date(Date.now() + 86400e3).toISOString(), by: 'lead', created: new Date().toISOString() }, { id: 'P9', kind: 'rm', scope: { path: '/x/y', team: 'other' }, expires: new Date(Date.now() + 86400e3).toISOString() }, { id: 'P3', kind: 'rm', scope: { path: '/x/y' }, expires: new Date(Date.now() - 1000).toISOString() }]))
  assert.equal(team(home, 'permissions').out.trim(), 'Permissions: push, pr: allowed; install: standing P1; release: closed; rm: asks', 'other team\'s and expired ones do not show')
  const b = team(home, 'board'); assert.equal(b.code, 0, b.err); assert.match(b.out, /Permissions: push, pr: allowed; install: standing P1/)
  assert.equal(JSON.parse(team(home, 'permissions', '--json').out).permissions, 'push, pr: allowed; install: standing P1; release: closed; rm: asks')
})
await t('the automatic re-ban after install-dev is a line only when it closes something', () => {
  rmSync(join(home, 'chatdeck-data', 'policy.json'), { force: true })
  const repo = join(home, 'repo'); mkdirSync(repo); spawnSync('git', ['-C', repo, 'init', '-q', '-b', 'main']); writeFileSync(join(repo, 'a'), 'a'); spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '.']); spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x'])
  decided('allow install'); const n = logLines().length, d = decisions().length
  const r = team(repo, 'install-dev', 'no-such-branch'); assert.notEqual(r.code, 0, 'the install fails: there is no such branch')
  assert.equal(decisions().length, d + 1, 'the re-ban is recorded even though it failed'); assert.match(decisions().pop().text, /^forbid install -- after install-dev/)
  const lines = logLines(); assert.equal(lines.length, n + 1, 'one line: install allowed → closed (decided allow was line n), the re-ban closes it'); assert.match(lines.pop().text, /install closed \(after install-dev no-such-branch\)/)
})
rmSync(home, { recursive: true, force: true })
if (!process.exitCode) process.stdout.write('permlog: ' + passed + ' tests passed\n')
