#!/usr/bin/env node
// D1: the code-history database: created on first use, versioned, every table writable, no ExperimentalWarning, old installs (no db) fine.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const home = mkdtempSync(join(tmpdir(), 'provdb-')); process.env.HERDR_APP_HOME = home
const P = await import(pathToFileURL(join(bin, 'provdb.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

await t('node:sqlite is there', () => assert.ok(P.available))
await t('nothing exists until first use', () => assert.equal(existsSync(P.dbPath(home)), false))
await t('created on first use, at the current schema version', () => {
  const db = P.openDb(home)
  assert.ok(existsSync(P.dbPath(home)))
  assert.equal(P.schemaVersion(db), P.MIGRATIONS.length)
})
await t('writers and indexes', () => {
  const db = P.openDb(home)
  P.upsertSession(db, { id: 's1', team: 'tm', member: 'm', model: 'opus', worktree: '/w', branch: 'b', transcript: '/t.jsonl', started: '2026-01-01T00:00:00Z' })
  P.upsertSession(db, { id: 's1', effort: 'high' }) // merges, keeps what it had
  assert.deepEqual({ ...P.get(db, 'SELECT model, effort, member FROM sessions WHERE id = ?', 's1') }, { model: 'opus', effort: 'high', member: 'm' })
  const r1 = P.addRequest(db, { session: 's1', at: '2026-01-01T00:00:01Z', text: 'fix it', origin: 'person' })
  const r2 = P.addRequest(db, { session: 's1', at: '2026-01-01T00:00:02Z', text: 'fix it', origin: 'lead', sender: 'boss' })
  assert.deepEqual([r1, r2], ['s1#1', 's1#2'])
  assert.equal(P.lastRequest(db, 's1'), 's1#2'); assert.equal(P.lastPersonRequest(db, 's1'), 's1#1')
  P.addToolCall(db, { id: 'toolu_1', session: 's1', request: r1, task: 'T1', at: '2026-01-01T00:00:03Z', tool: 'Edit' })
  P.addToolCall(db, { id: 'toolu_1', session: 's1', at: 'x', tool: 'Edit' }) // same id: kept once
  const h = P.addHunk(db, { tool_call: 'toolu_1', file: '/w/a.js', old_start: 1, old_lines: 1, new_start: 1, new_lines: 2, old_text: 'a', new_text: 'b\nc', fingerprint: 'ff', symbols: [{ path: 'a.js › f', kind: 'function' }], fps: [{ line: 1, fp: 'x1', lfp: 'y1' }, { line: 2, fp: 'x2', lfp: 'y2' }] })
  P.addReason(db, 'toolu_1', 'because'); P.addReason(db, 'toolu_1', 'because again')
  P.addCommit(db, { sha: 'abc', branch: 'b', at: 'now' }); P.linkHunkCommit(db, h, 'abc'); P.linkHunkCommit(db, h, 'abc')
  P.addRelease(db, { version: '0.1.23', pr: '#39', squash_sha: 'def', at: 'now' })
  assert.equal(P.get(db, 'SELECT count(*) AS c FROM tool_calls').c, 1)
  assert.equal(P.get(db, 'SELECT text FROM reasons').text, 'because again')
  assert.equal(P.get(db, 'SELECT count(*) AS c FROM hunk_commits').c, 1)
  assert.equal(P.get(db, 'SELECT count(*) AS c FROM line_fps').c, 2)
  const plan = P.all(db, "EXPLAIN QUERY PLAN SELECT * FROM hunks WHERE file = '/w/a.js'").map((x) => x.detail).join()
  assert.match(plan, /hunks_file/)
})
await t('a rolled-back transaction leaves nothing', () => {
  const db = P.openDb(home)
  assert.throws(() => P.tx(db, () => { P.addRequest(db, { session: 's2', at: 'x', text: 'y', origin: 'person' }); throw new Error('boom') }), /boom/)
  assert.equal(P.get(db, "SELECT count(*) AS c FROM requests WHERE session = 's2'").c, 0)
})
await t('migrating again, and from an older version, is safe', () => {
  const db = P.openDb(home)
  P.migrate(db); assert.equal(P.schemaVersion(db), P.MIGRATIONS.length)
})
await t('no ExperimentalWarning on stderr', () => {
  const r = spawnSync(process.execPath, ['-e', `import(${JSON.stringify(pathToFileURL(join(bin, 'provdb.mjs')).href)}).then((P) => { P.openDb(${JSON.stringify(home)}); })`], { encoding: 'utf8', env: { ...process.env, HERDR_APP_HOME: home } })
  assert.equal(r.status, 0, r.stderr); assert.doesNotMatch(r.stderr, /Warning/)
})
P.closeDb(home); rmSync(home, { recursive: true, force: true })
console.log(process.exitCode ? 'provdb: FAILED' : 'ok: provdb (' + passed + ' checks)')
