#!/usr/bin/env node
// R6: per-team opt-in auto-resume: the setting (team.json, not developer mode), the daily cap, who may be resumed, and the `team autoresume` command.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const A = await import(pathToFileURL(join(bin, 'autoresume.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
await t('off unless the team chose; the team choice beats the global one; cap defaults to 10', () => {
  assert.deepEqual(A.settingOf(null), { on: false, cap: 10, own: false }); assert.equal(A.settingOf({}, true).on, true)
  assert.equal(A.settingOf({ auto_resume: false }, true).on, false); assert.equal(A.settingOf({ auto_resume: true }).on, true)
  assert.equal(A.settingOf({ auto_resume_cap: 3 }).cap, 3); assert.equal(A.settingOf({ auto_resume_cap: 'x' }).cap, 10); assert.equal(A.settingOf({ auto_resume_cap: 0 }).cap, 0)
})
await t('only a Doing task with a checkpoint is resumable', () => {
  assert.equal(A.resumable({ status: 'doing', progress: [{ done: 'x' }] }), true); assert.equal(A.resumable({ status: 'doing', progress: [] }), false)
  assert.equal(A.resumable({ status: 'doing' }), false); assert.equal(A.resumable({ status: 'review', progress: [{}] }), false); assert.equal(A.resumable(undefined), false)
})
await t('the daily cap: spends up to it, then refuses, and starts again the next day', () => {
  const S = {}, d1 = Date.UTC(2026, 11, 14, 10), d2 = Date.UTC(2026, 11, 15, 1)
  assert.equal(A.leftToday(S, d1, 2), 2); assert.equal(A.spend(S, d1, 2), true); assert.equal(A.spend(S, d1, 2), true); assert.equal(A.spend(S, d1, 2), false); assert.equal(A.leftToday(S, d1, 2), 0)
  assert.equal(S.autoResume.n, 2, 'a refused one is not counted'); assert.equal(A.spend(S, d2, 2), true); assert.equal(A.spend({}, d1, 0), false)
})
const app = mkdtempSync(join(tmpdir(), 'ar-')), tdir = join(app, 'chatdeck-data', 'teams', 'x'); mkdirSync(tdir, { recursive: true }); writeFileSync(join(tdir, 'team.json'), JSON.stringify({ id: 'x', name: 'x', cwd: '/w' }))
const env = { ...process.env, HERDR_APP_HOME: app }; for (const k of Object.keys(env)) if (/^(HC_|CHATDECK_)/.test(k)) delete env[k]
const team = (...a) => { const r = spawnSync('node', [join(bin, 'team.mjs'), 'autoresume', ...a, '--team', 'x'], { env, encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr } }
await t('team autoresume on/off/cap writes team.json, keeps its other fields, and reports', () => {
  assert.match(team().out, /auto_resume: off; cap 10/)
  assert.match(team('on').out, /auto_resume: on; cap 10/); assert.match(team('cap', '4').out, /on; cap 4/)
  const j = JSON.parse(readFileSync(join(tdir, 'team.json'), 'utf8')); assert.equal(j.auto_resume, true); assert.equal(j.auto_resume_cap, 4); assert.equal(j.cwd, '/w')
  assert.match(team('off').out, /auto_resume: off; cap 4/); assert.notEqual(team('cap', 'x').code, 0)
  assert.ok(readFileSync(join(tdir, 'log.jsonl'), 'utf8').includes('auto_resume on'))
})
await t('T132 team idleclose on/off writes team.json idle_close next to the other fields', () => {
  const ic = (...a) => { const r = spawnSync('node', [join(bin, 'team.mjs'), 'idleclose', ...a, '--team', 'x'], { env, encoding: 'utf8' }); return r.stdout + r.stderr }
  assert.match(ic(), /idle_close: off \(follows the global heal setting\)/); assert.match(ic('on'), /idle_close: on \(this team's own setting\)/)
  let j = JSON.parse(readFileSync(join(tdir, 'team.json'), 'utf8')); assert.equal(j.idle_close, true); assert.equal(j.cwd, '/w'); assert.equal(j.auto_resume, false)
  assert.match(ic('off'), /idle_close: off \(this team's own setting\)/); assert.match(ic('maybe'), /refused/)
})
console.log('autoresume: ' + passed + ' tests passed')
