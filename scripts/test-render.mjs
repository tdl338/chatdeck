#!/usr/bin/env node
// Renders the sidebar (lib/rail.js) with the stubbed element builder from lib-stubui.mjs and asserts on the tree:
// the Coordination header is not highlighted when any team row is lit (normal team T87, System team T64); and renders the Coordination view (lib/coord.js)
// for the Resume members button and modal (T66): the button shows when only stopped members ended, stopped ones are unticked, short helpers are not offered.
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stubUi } from './lib-stubui.mjs'
const ui = await stubUi()
const { Rail } = await ui.load('rail.js')
const sh = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => ['chatdeck.' + k, v]))
const member = (team, name) => ({ address: 't-' + name, state: 'live', status: 'idle', labels: { team, 'chatdeck.name': name } })
const rail = (teams) => { const r = Object.create(Rail.prototype); Object.assign(r, { teams, hist: [], histOpen: {}, watched: {}, last: {}, attI: 0, dev: true }); return r }
const render = (shared, teams) => {
  ui.host.set({ shared: sh({ mode: 'coord', ...shared }), terminals: [member('tt', 'a'), member('chatdeck', 'lead')] })
  const tree = rail(teams).render({})
  assert.equal(ui.texts(tree).bad.length, 0, 'a non-view child was passed to a builder')
  return tree
}
const highlighted = (tree) => ui.calls(ui.find(tree, 'coord'), 'when').some((a) => a[0] === true)
const teams = [{ id: 'tt', name: 'tt' }, { id: 'chatdeck', name: 'Chatdeck', system: true }]
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

await t('the rail renders with the Coordination and System headers', () => {
  const tree = render({ team: 'tt' }, teams)
  assert.ok(ui.find(tree, 'coord') && ui.find(tree, 'system-head'), 'both headers')
  assert.ok(ui.texts(tree).out.includes('Coordination') && ui.texts(tree).out.includes('System'))
})
await t('a selected normal team lights its own row and not the Coordination header (T87)', () => {
  const tree = render({ team: 'tt' }, teams)
  assert.equal(highlighted(tree), false)
  assert.ok(ui.calls(ui.find(tree, 'team-tt'), 'when').some((a) => a[0] === true), 'the team row is lit')
})
await t('Coordination header is highlighted when the chosen team has no row', () => assert.equal(highlighted(render({ team: 'gone' }, teams)), true))
await t('Coordination header is highlighted with no team chosen', () => assert.equal(highlighted(render({ team: null }, teams)), true))
await t('Coordination header is not highlighted while a System team is shown', () => assert.equal(highlighted(render({ team: 'chatdeck' }, teams)), false))
await t('Coordination header is not highlighted outside the Coordination screen', () => assert.equal(highlighted(render({ mode: 'convo', team: 'tt' }, teams)), false))

// --- Coordination view (coord.js), against real team folders in a temp app home ---
const app = mkdtempSync(join(tmpdir(), 'render-')), st = (to, extra = {}) => ({ kind: 'start', from: 'lead', to, address: 't-' + to, role: 'implementer', ...extra })
const mkTeam = (id, log) => { const d = join(app, 'chatdeck-data', 'teams', id); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'team.json'), JSON.stringify({ id, name: id, goal: 'g' })); writeFileSync(join(d, 'log.jsonl'), log.map((e) => JSON.stringify({ t: '2026-12-14T10:00:00Z', ...e })).join('\n') + '\n'); writeFileSync(join(d, 'board.json'), JSON.stringify({ tasks: [] })) }
mkTeam('stoppedonly', [st('lead'), st('worker'), { kind: 'stop', from: 'lead', to: 'worker' }])
mkTeam('helpers', [st('lead'), st('scout', { life: 'short' })])
mkTeam('ended', [st('lead'), st('worker')])
let shown = 'stoppedonly'
const live = (name) => ({ name, address: 't-' + name, state: 'live', status: 'idle', labels: { team: shown, 'chatdeck.name': name, role: name === 'lead' ? 'lead' : 'implementer' } })
const pending = [], cx = { spawn: (fn) => { const p = Promise.resolve().then(() => fn(cx)); pending.push(p); return p }, notify() {}, timer: { every() {}, after() {} } }
const settle = async () => { while (pending.length) await pending.shift() }
let liveNames = ['lead']
ui.host.set({ appHome: () => app, home: () => app, shared: { get 'chatdeck.team'() { return shown }, 'chatdeck.mode': 'coord' }, checking: () => false, terminals: () => liveNames.map(live), readTextFile: async (p) => readFile(p, 'utf8'), exec: async () => ({ code: 1, stdout: '', stderr: '' }), helperJob: async () => '{}' })
const { Coord } = await ui.load('coord.js')
const coordView = async (team) => {
  shown = team; const v = Object.create(Coord.prototype)
  Object.assign(v, { teams: [{ id: team, name: team, goal: 'g' }], log: [], board: { tasks: [] }, dataTeam: null, watched: {}, loading: false, running: {}, ctxOf: {}, kits: {}, newReq: 0, creating: false, holds: [], heldReports: [], closing: [], requests: [], questions: [], size: { width: 1000, height: 700 }, full: 1000, chatW: 360, logW: 300 })
  v.members = () => liveNames.map(live); v.syncChat = () => {}
  v.load(cx); await settle(); return v
}
await t('Coordination: Resume members shows when only a stopped member ended', async () => {
  const v = await coordView('stoppedonly'); const tree = v.render(cx)
  assert.equal(ui.texts(tree).bad.length, 0, 'a non-view child was passed to a builder'); assert.ok(ui.find(tree, 'rs'), 'the Resume members button'); assert.ok(ui.texts(tree).out.includes('Resume members…'))
})
await t('Coordination: no Resume members button when nothing ended, or only a short helper did', async () => {
  liveNames = ['lead', 'worker']; assert.equal(ui.find((await coordView('ended')).render(cx), 'rs'), null, 'both members are live')
  liveNames = ['lead']; assert.equal(ui.find((await coordView('helpers')).render(cx), 'rs'), null, 'a short helper is not offered')
  assert.ok(ui.find((await coordView('ended')).render(cx), 'rs'), 'a member that ended on its own is offered')
})
await t('Resume modal: a stopped member is listed unticked, one that ended on its own is ticked', async () => {
  const v = await coordView('stoppedonly'); v.openResume(v.members(), cx); const tree = v.resumeModalView(ui.theme ? ui.theme() : new Proxy({}, { get: (_t, k) => '#' + String(k) }))
  assert.ok(ui.find(tree, 'rm-worker'), 'worker is listed'); assert.deepEqual([...v.resumeModal.sel], []); assert.ok(ui.texts(tree).out.includes('stopped'), 'marked stopped'); assert.ok(ui.texts(tree).out.includes('☐'))
  const e = await coordView('ended'); liveNames = ['lead']; e.openResume(e.members(), cx); assert.deepEqual([...e.resumeModal.sel], ['worker']); assert.ok(ui.texts(e.resumeModalView(new Proxy({}, { get: (_t, k) => '#' + String(k) }))).out.includes('☑'))
  const h = await coordView('helpers'); h.openResume(h.members(), cx); assert.deepEqual(h.resumeModal.names, [], 'short helpers are not in the modal')
})
console.log('render: ' + passed + ' tests passed')
