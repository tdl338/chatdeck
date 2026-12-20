#!/usr/bin/env node
// "An old board loads": a board.json and watch-state.json from before stream B (no plan, progress, stage, interrupted, installed, keeps) go through every
// new read path: board --stage, task show, task plan/progress, brief (lead and member), keep list, and the watchdog (--dry and a real pass).
// OLDBOARD_FROM=<team folder> copies that team's board.json, watch-state.json, requests.json and questions.json (READ only) into the temp world instead of the sample.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, copyFileSync, existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld()
const lead = w.addMember('lead', { role: 'lead' }); w.addMember('dev')
const from = process.env.OLDBOARD_FROM
if (from) { for (const f of ['board.json', 'watch-state.json', 'requests.json', 'questions.json']) if (existsSync(join(from, f))) copyFileSync(join(from, f), join(w.dir, f)) }
else {
  const old = (o) => ({ title: 't', notes: '', status: 'todo', owner: null, created: '2025-01-01T00:00:00Z', updated: '2025-01-02T00:00:00Z', history: [{ at: '2025-01-01T00:00:00Z', by: 'lead', what: 'added' }], ...o })
  writeFileSync(join(w.dir, 'board.json'), JSON.stringify({ tasks: [old({ id: 'T1', title: 'Old doing', status: 'doing', owner: 'dev' }), old({ id: 'T2', status: 'review', owner: 'dev' }), old({ id: 'T3', status: 'done', owner: 'dev', result: 'Did it' }), old({ id: 'T4' })] }))   // no nextId either
  writeFileSync(join(w.dir, 'watch-state.json'), JSON.stringify({ members: { dev: { state: 'idle', since: Date.now() - 4 * 3600e3 } }, idleSince: null, idleNudged: false, limitStopped: {}, emptySince: null, reviews: {} }))
}
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const ids = JSON.parse(readFileSync(join(w.dir, 'board.json'), 'utf8')).tasks.map((x) => x.id), first = ids[0]
const before = readFileSync(join(w.dir, 'board.json'), 'utf8')
const watchdog = (...a) => spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, ...a], { encoding: 'utf8', cwd: w.home, env: w.env })

await t('board, board --stage and task show read an old board', () => {
  assert.equal(w.team('board').status, 0); for (const st of ['done', 'installed', 'released']) { const r = w.team('board', '--stage', st); assert.equal(r.status, 0, r.stderr) }
  const r = w.team('task', 'show', first); assert.equal(r.status, 0, r.stderr); assert.doesNotMatch(r.stdout + r.stderr, /undefined|NaN|\[object/)
})
await t('brief for the lead (leadExtraLines) and for a member read an old board', () => {
  for (const who of ['lead', 'dev']) { const r = w.team('brief', '--name', who); assert.equal(r.status, 0, r.stderr); assert.doesNotMatch(r.stdout, /undefined|NaN|\[object/) }
  assert.equal(w.team('keep', 'list').status, 0)
})
await t('the watchdog (--dry, then a real pass, then again) reads an old watch-state: no tick failure, new keys added, the old ones kept', () => {
  const d = watchdog('--dry'); assert.equal(d.status, 0, d.stderr); assert.doesNotMatch(d.stdout + d.stderr, /tick failed/, d.stdout)
  for (let i = 0; i < 2; i++) { const r = watchdog('--once'); assert.equal(r.status, 0, r.stderr); assert.doesNotMatch(r.stdout + r.stderr, /tick failed/, r.stdout) }
  const S = JSON.parse(readFileSync(join(w.dir, 'watch-state.json'), 'utf8')); assert.ok(S.members && S.limitStopped, 'old keys kept'); assert.ok(S.closing && S.interrupted && S.errRetry, 'new keys added')
})
await t('new fields added to an old task leave the rest alone: plan, progress and a done task keep their old fields', () => {
  const b = JSON.parse(before); const tk = b.tasks.find((x) => x.status === 'doing' && x.owner) || b.tasks.find((x) => x.status === 'doing')
  if (tk) { w.team('task', 'plan', tk.id, 'a|b'); const r = w.team('task', 'progress', tk.id, 'did a', '--next', 'do b'); assert.equal(r.status, 0, r.stderr + r.stdout)
    const now = JSON.parse(readFileSync(join(w.dir, 'board.json'), 'utf8')).tasks.find((x) => x.id === tk.id); for (const k of Object.keys(tk)) if (!['updated', 'plan', 'progress'].includes(k)) assert.deepEqual(now[k], tk[k], k) }
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : '') + (from ? ' (old files copied from ' + from + ', read only)' : ''))
