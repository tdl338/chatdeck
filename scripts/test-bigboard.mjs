#!/usr/bin/env node
// A team's board.json over 1 MiB is still shown: Herdr's readTextFile stops at 1 MiB, so the stub here does too. And a board
// that can't be read says so and keeps the tasks last read, rather than looking like a team with no tasks.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stubUi } from './lib-stubui.mjs'
const app = mkdtempSync(join(tmpdir(), 'bigboard-'))
const dir = join(app, 'chatdeck-data', 'teams', 'big'), board = join(dir, 'board.json')
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, 'team.json'), JSON.stringify({ id: 'big', name: 'big' })); writeFileSync(join(dir, 'log.jsonl'), '')
const bigBoard = JSON.stringify({ tasks: Array.from({ length: 150 }, (_, i) => ({ id: 'T' + (i + 1), title: 'task ' + (i + 1), status: i % 5 ? 'done' : 'review', owner: 'x', notes: 'n'.repeat(14000) })) })
assert.ok(bigBoard.length > 2 * 1024 * 1024 - 1000, 'the board is about 2 MB')
const ui = await stubUi()
const live = { address: 't-lead', state: 'live', status: 'idle', labels: { team: 'big', 'chatdeck.name': 'lead', role: 'lead' } }
ui.host.set({
  appHome: () => app, home: () => app, shared: { 'chatdeck.team': 'big', 'chatdeck.mode': 'coord' }, checking: () => false, terminals: () => [live],
  readTextFile: async (p) => (await readFile(p, 'utf8')).slice(0, 1024 * 1024), exec: async () => ({ code: 1, stdout: '', stderr: '' }), window: () => ({ visible: true }),
})
const { Coord } = await ui.load('coord.js')
const { Dash, mapRows } = await ui.load('dash.js')
const { readJsonWhole } = await ui.load('common.js')
const pending = []
const cx = { spawn: (fn) => { const p = Promise.resolve().then(() => fn(cx)); pending.push(p); return p }, notify() {}, timer: { every() {}, after() {} } }
const settle = async () => { while (pending.length) await pending.shift() }
const view = () => { const v = Object.create(Coord.prototype); Object.assign(v, { teams: [], log: [], board: { tasks: [] }, dataTeam: null, watched: { big: Date.now() }, loading: false, running: {}, ctxOf: {}, kits: {} }); v.members = () => []; v.syncChat = () => {}; return v }
const shownText = (v) => ui.texts(v.boardView(new Proxy({}, { get: (_t, k) => (typeof k === 'string' ? '#' + k : undefined) }), [])).out.join('\n')
const dash = async () => { const d = Object.create(Dash.prototype); d.read(cx); await settle(); return d.teams }
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

await t('a 2 MB board loads whole, in Coordination and on the Dashboard', async () => {
  writeFileSync(board, bigBoard)
  const v = view(); v.load(cx); await settle()
  assert.equal(v.board.tasks.length, 150); assert.equal(v.boardReadErr, null); assert.match(shownText(v), /150 tasks/)
  const [tm] = await dash(); assert.equal(tm.needs.review.length, 30); assert.equal(tm.unread, null)
})
await t('a board that stops parsing keeps the last tasks and says so, then recovers', async () => {
  writeFileSync(board, bigBoard)
  const v = view(); v.load(cx); await settle()
  writeFileSync(board, bigBoard.slice(0, 500000)); v.load(cx); await settle()
  assert.equal(v.board.tasks.length, 150); assert.match(shownText(v), /board\.json\) isn't valid JSON/)
  const teams = await dash(); assert.match(teams[0].unread, /board\.json/); assert.equal(mapRows(teams, []).length, 1, 'shown though no one is live')
  writeFileSync(board, bigBoard); v.load(cx); await settle(); assert.equal(v.boardReadErr, null)
})
await t('a team with no board yet has no tasks and no error', async () => {
  rmSync(board)
  const v = view(); v.load(cx); await settle()
  assert.deepEqual(v.board.tasks, []); assert.equal(v.boardReadErr, null); assert.equal((await dash())[0].unread, null)
})
await t('an unchanged file is not parsed again, a changed one is', async () => {
  const f = join(dir, 'x.json').replaceAll('\\', '/')
  writeFileSync(f, '{"a":1}'); const a = await readJsonWhole(f, null); assert.equal((await readJsonWhole(f, null)).value, a.value)
  writeFileSync(f, '{"a":2}'); assert.deepEqual((await readJsonWhole(f, null)).value, { a: 2 })
})
rmSync(app, { recursive: true, force: true })
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
