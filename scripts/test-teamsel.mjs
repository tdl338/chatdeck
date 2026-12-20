#!/usr/bin/env node
// T156: the selected member is remembered per team: selecting in one team does not change another's, switching back shows the same member,
// and a member that ended falls back to nothing selected (and is dropped from the map). Runs lib/coord.js with the stubbed element builder.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stubUi } from './lib-stubui.mjs'
const app = mkdtempSync(join(tmpdir(), 'teamsel-'))
for (const id of ['alpha', 'beta']) { const d = join(app, 'chatdeck-data', 'teams', id); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'team.json'), JSON.stringify({ id, name: id })); writeFileSync(join(d, 'log.jsonl'), ''); writeFileSync(join(d, 'board.json'), JSON.stringify({ tasks: [] })) }
const ui = await stubUi()
const shared = { 'chatdeck.team': 'alpha', 'chatdeck.mode': 'coord' }
let terms = []
const live = (team, name) => ({ name, address: 't-' + team + '-' + name, state: 'live', status: 'idle', labels: { team, 'chatdeck.name': name, role: 'implementer' } })
ui.host.set({ appHome: () => app, home: () => app, shared, setShared: (k, v) => { shared[k] = v }, checking: () => false, readTextFile: (p) => readFile(p, 'utf8'), terminals: () => terms, exec: async () => ({ code: 1, stdout: '', stderr: '' }), helperJob: async () => '{}' })
const { Coord } = await ui.load('coord.js')
const common = await ui.load('common.js')
const pending = []
const cx = { spawn: (fn) => { const p = Promise.resolve().then(() => fn(cx)); pending.push(p); return p }, notify() {}, timer: { every() {}, after() {} } }
const settle = async () => { while (pending.length) await pending.shift() }
const view = () => { const v = Object.create(Coord.prototype); Object.assign(v, { teams: [{ id: 'alpha' }, { id: 'beta' }], log: [], board: { tasks: [] }, dataTeam: null, watched: {}, loading: false, running: {}, ctxOf: {}, kits: {} }); v.members = () => []; v.syncChat = () => {}; return v }
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
terms = [live('alpha', 'a1'), live('beta', 'b1')]

await t('selection is per team: switching away and back shows the same member', async () => {
  const v = view(); shared['chatdeck.team'] = 'alpha'
  v.select('t-alpha-a1', cx); assert.equal(common.selOf('alpha'), 't-alpha-a1')
  shared['chatdeck.team'] = 'beta'; assert.equal(common.selOf('beta'), null, 'another team starts with nothing selected')
  v.select('t-beta-b1', cx); assert.equal(common.selOf('beta'), 't-beta-b1'); assert.equal(common.selOf('alpha'), 't-alpha-a1', 'alpha untouched')
  shared['chatdeck.team'] = 'alpha'; assert.equal(common.selOf(v.teamId()), 't-alpha-a1')
})
await t('clicking the selected member again clears only that team', async () => {
  const v = view(); shared['chatdeck.team'] = 'alpha'; v.select('t-alpha-a1', cx)
  assert.equal(common.selOf('alpha'), null); assert.equal(common.selOf('beta'), 't-beta-b1')
})
await t('opening a team from the rail restores a member chosen earlier', async () => {
  common.setSelOf('alpha', 't-alpha-a1'); shared['chatdeck.team'] = 'beta'
  shared['chatdeck.team'] = 'alpha'; assert.equal(common.selOf(view().teamId()), 't-alpha-a1')
})
await t('a member that ended falls back to nothing selected and is dropped from the map', async () => {
  const v = view(); shared['chatdeck.team'] = 'alpha'; common.setSelOf('alpha', 't-alpha-a1'); terms = [live('beta', 'b1')]
  v.load(cx); await settle()
  assert.equal(common.selOf('alpha'), null); assert.equal(common.selOf('beta'), 't-beta-b1', 'the other team keeps its selection'); assert.ok(!('alpha' in shared['chatdeck.teamSels']))
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
