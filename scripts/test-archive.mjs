#!/usr/bin/env node
// Tests for the task id counter and the board archive (bin/teamkit.mjs, team board archive, team task show): ids are never reused after a remove or an
// archive, an old board without the counter loads and gets it from the highest id ever seen (board, archive, log), done tasks leave the board but
// team task show still finds them, a done task an open one comes after stays, and the stats and the `after` check count archived tasks.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const home = mkdtempSync(join(tmpdir(), 'archive-')); process.env.HERDR_APP_HOME = home
// Never start (or touch) a watchdog, helper or tool in the real Herdr: hc ls is shared by every home (T148).
const NO_LIVE = { CHATDECK_NO_WATCHDOG: '1', CHATDECK_NO_HELPER: '1', CHATDECK_NO_TOOLS: '1' }
const K = await import(pathToFileURL(join(bin, 'teamkit.mjs')).href)
const S = await import(pathToFileURL(join(bin, 'stats.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const DAY = 86400000, iso = (ms) => new Date(ms).toISOString(), NOW = Date.now()
const td = (id) => join(home, 'chatdeck-data', 'teams', id)
const task = (n, status, doneDaysAgo, extra = {}) => ({ id: 'T' + n, title: 'task ' + n, notes: '', status, owner: null, after: null, by: 'lead', created: iso(NOW - 20 * DAY), updated: iso(NOW - (doneDaysAgo ?? 1) * DAY), history: [{ t: iso(NOW - 20 * DAY), by: 'lead', what: 'added' }, ...(status === 'done' ? [{ t: iso(NOW - doneDaysAgo * DAY), by: 'x', what: 'done: result ' + n }] : [])], ...extra })
function fixture(id, tasks, { log = [], extra = {} } = {}) {
  mkdirSync(td(id), { recursive: true }); writeFileSync(join(td(id), 'team.json'), JSON.stringify({ id, name: id, goal: 'g', cwd: home })); rmSync(join(td(id), 'board-archive.jsonl'), { force: true })
  writeFileSync(join(td(id), 'board.json'), JSON.stringify({ tasks, ...extra }, null, 2))
  writeFileSync(join(td(id), 'log.jsonl'), log.map((e) => JSON.stringify(e)).join('\n') + (log.length ? '\n' : ''))
}
const team = (id, ...args) => { const r = spawnSync('node', [join(bin, 'team.mjs'), '--team', id, ...args], { encoding: 'utf8', env: { ...process.env, HERDR_APP_HOME: home, HC_TERMINAL_ID: '', CHATDECK_TEAM: '', ...NO_LIVE } }); return { code: r.status, out: r.stdout, err: r.stderr, json: (() => { try { return JSON.parse(r.stdout) } catch { return null } })() } }
const ids = (id) => K.boardOf(id).tasks.map((x) => x.id)

await t('an old board (no counter, a task removed earlier) gets the counter from the log, and a removed id is not given out again', () => {
  // T3 was removed before the counter existed: only the log remembers it
  fixture('old', [task(1, 'done', 9), task(2, 'todo')], { log: [{ t: iso(NOW), kind: 'task', text: 'T3 added: x', task: 'T3' }] })
  const a = team('old', 'task', 'add', 'first new'); assert.equal(a.code, 0, a.err); assert.equal(a.json.id, 'T4')
  assert.equal(K.boardOf('old').nextId, 5)
  assert.equal(team('old', 'task', 'remove', 'T4').code, 0)
  assert.equal(team('old', 'task', 'add', 'second new').json.id, 'T5', 'add, remove, add: no reuse')
})
await t('removing the highest task before any add on an old board does not let the id come back', () => {
  fixture('old2', [task(1, 'todo'), task(2, 'todo')])
  assert.equal(team('old2', 'task', 'remove', 'T2').code, 0)
  assert.equal(K.boardOf('old2').nextId, 3); assert.equal(team('old2', 'task', 'add', 'x').json.id, 'T3')
})
await t('archive: done tasks leave the board, ids stay unique, task show finds archived ones', () => {
  fixture('a', [task(1, 'done', 10), task(2, 'done', 8), task(3, 'done', 1), task(4, 'doing', null), task(5, 'todo', null)])
  let r = team('a', 'board', 'archive', '--older', '7d', '--dry-run'); assert.deepEqual(r.json.would_archive, ['T1', 'T2']); assert.deepEqual(ids('a'), ['T1', 'T2', 'T3', 'T4', 'T5'], 'a dry run changes nothing')
  r = team('a', 'board', 'archive', '--older', '7d'); assert.equal(r.code, 0, r.err); assert.deepEqual(r.json.archived, ['T1', 'T2'])
  assert.deepEqual(ids('a'), ['T3', 'T4', 'T5']); assert.deepEqual(K.readArchive('a').map((x) => x.id), ['T1', 'T2'])
  assert.equal(K.boardOf('a').nextId, 6)
  // the highest done task archived too: its id must not come back
  r = team('a', 'board', 'archive'); assert.deepEqual(r.json.archived, ['T3']); assert.deepEqual(ids('a'), ['T4', 'T5'])
  assert.equal(team('a', 'task', 'add', 'later').json.id, 'T6'); assert.equal(team('a', 'task', 'add', 'later 2').json.id, 'T7')
  const all = [...ids('a'), ...K.readArchive('a').map((x) => x.id)]; assert.equal(new Set(all).size, all.length, 'ids unique across board and archive')
  const show = team('a', 'task', 'show', 'T1'); assert.equal(show.code, 0, show.err); assert.match(show.out, /T1 {2}task 1/); assert.match(show.out, /Archived 20/); assert.match(show.out, /done: result 1/)
  assert.equal(team('a', 'task', 'show', 'T6').code, 0); assert.match(team('a', 'task', 'show', 'T6').out, /task show|later|T6/); assert.equal(team('a', 'task', 'show', 'T99').code, 1)
  assert.equal(team('a', 'task', 'show', 'T2', '--json').json.archived, true)
})
await t('archive with the counter present but no log: ids still never reused even if the whole board is archived', () => {
  fixture('b', [task(1, 'done', 3), task(2, 'done', 3)])
  team('b', 'board', 'archive'); assert.deepEqual(ids('b'), []); assert.equal(team('b', 'task', 'add', 'x').json.id, 'T3')
})
await t('a done task that an open task comes after stays on the board; once the open one is done both can go', () => {
  fixture('c', [task(1, 'done', 9), task(2, 'todo', null, { after: 'T1' }), task(3, 'done', 9)])
  let r = team('c', 'board', 'archive'); assert.deepEqual(r.json.archived, ['T3']); assert.equal(r.json.kept_on_board[0].id, 'T1'); assert.deepEqual(ids('c'), ['T1', 'T2'])
  assert.equal(K.nextTaskFor('c', 'm').id, 'T2', 'T2 is ready: T1 is done')
})
await t('an after that names an archived task is met (team task next, the done set the watchdog and the gate read)', () => {
  fixture('d', [task(1, 'done', 9), task(2, 'todo', null)]); team('d', 'board', 'archive')
  assert.deepEqual(ids('d'), ['T2']); assert.equal(team('d', 'task', 'add', 'after the archived one', '--after', 'T1').code, 0)
  assert.equal(K.nextTaskFor('d', 'm').id, 'T2'); assert.ok(K.doneIdsOf('d').has('T1'))
  const b = K.boardOf('d'); b.tasks = b.tasks.filter((x) => x.id !== 'T2'); K.saveBoard('d', b); assert.equal(K.nextTaskFor('d', 'm').id, 'T3', 'T3 waits for T1, which is archived, so it is done')
})
await t('stats count archived tasks', () => {
  fixture('e', [task(1, 'done', 3), task(2, 'done', 2)]); const before = S.completedTasks(K.boardOf('e').tasks).length
  team('e', 'board', 'archive'); assert.equal(K.boardOf('e').tasks.length, 0)
  assert.equal(S.completedTasks([...K.boardOf('e').tasks, ...S.archivedTasks('e')]).length, before)
})
await t('an old board (as today: ~44 tasks, no counter) loads, lists and archives unchanged', () => {
  fixture('f', Array.from({ length: 44 }, (_, i) => task(i + 1, i < 30 ? 'done' : i < 40 ? 'todo' : 'doing', 3 + i)))
  assert.equal(team('f', 'board').code, 0); assert.match(team('f', 'board').out, /T44/); assert.equal(team('f', 'task', 'add', 'new').json.id, 'T45')
  const r = team('f', 'board', 'archive', '--older', '12h'); assert.equal(r.json.archived.length, 30); assert.equal(ids('f').length, 15)
  assert.equal(team('f', 'board', 'archive', '--older', 'soon').code, 1)
})
rmSync(home, { recursive: true, force: true })
if (!process.exitCode) process.stdout.write('archive: ' + passed + ' tests passed\n')
