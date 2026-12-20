#!/usr/bin/env node
// The Dashboard (lib/dash.js, specs/dashboard.md design E) and its sidebar row (placement 0.2):
// the data rules (what a team waits on you for, the map's rows and filters, the health bar's cells) and, with the stubbed
// element builder, the page and the sidebar: Dashboard is the first row, carries the old Next row's count as its badge,
// and the amber Next row is gone.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { stubUi } from './lib-stubui.mjs'
const ui = await stubUi()
const { Dash, teamNeeds, mapRows, healthCells, askPrompt, PLACEHOLDER } = await ui.load('dash.js')
const { Rail } = await ui.load('rail.js')
const sh = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => ['chatdeck.' + k, v]))
const member = (team, name, status = 'idle') => ({ address: 't-' + name, state: 'live', status, labels: { team, 'chatdeck.name': name } })
const idsOf = (n) => n.__rec.children.map((c) => c?.__rec?.calls.find((x) => x[0] === 'id')?.[1]).filter(Boolean)
const LAYOUT = (active) => ({ id: 'root', children: [{ id: 'right', active, children: [{ id: 'work' }, { id: 'hub' }, { id: 'dash' }] }] })
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

await t('the box says it both asks and filters', () => {
  assert.equal(PLACEHOLDER, 'Ask about any team or the system, or type to filter…')
})
await t('teamNeeds counts open questions and tasks waiting for review', () => {
  const n = teamNeeds([{ status: 'open' }, { status: 'answered' }, { status: 'open' }], { tasks: [{ id: 'T1', stage: 'review' }, { id: 'T2', status: 'review' }, { id: 'T3', status: 'doing' }] })
  assert.deepEqual(n, { questions: 2, review: ['T1', 'T2'] })
  assert.deepEqual(teamNeeds(null, null), { questions: 0, review: [] }, 'missing files count as nothing')
})

const teams = [
  { id: 'atlas', name: 'Atlas', needs: { questions: 0, review: [] } },
  { id: 'beacon', name: 'Beacon', needs: { questions: 1, review: ['T9'] } },
  { id: 'cedar', name: 'Cedar', needs: { questions: 0, review: [] } },
  { id: 'selftest-x', name: 'selftest', needs: { questions: 3, review: [] } },
]
const members = [member('atlas', 'atlas-2', 'working'), member('atlas', 'atlas-lead'), member('beacon', 'beacon-dev', 'blocked'), member('selftest-x', 'st')]

await t('mapRows: teams that wait on you first, quiet teams with no one live left out, self-test teams skipped', () => {
  const rows = mapRows(teams, members)
  assert.deepEqual(rows.map((r) => r.id), ['beacon', 'atlas'])
  assert.equal(rows[0].needsYou, 3, '1 question + 1 review + 1 blocked member')
  assert.equal(rows[1].live, 2)
})
await t('mapRows filters: Needs me, Idle members, and typed text', () => {
  assert.deepEqual(mapRows(teams, members, 'needs').map((r) => r.id), ['beacon'])
  const idle = mapRows(teams, members, 'idle')
  assert.deepEqual(idle.map((r) => [r.id, r.members.map((m) => m.name)]), [['atlas', ['atlas-lead']]])
  assert.deepEqual(mapRows(teams, members, null, 'BEA').map((r) => r.id), ['beacon'], 'team name, any case')
  const byMember = mapRows(teams, members, null, 'lead')
  assert.deepEqual(byMember.map((r) => [r.id, r.members.map((m) => m.name)]), [['atlas', ['atlas-lead']]], 'a member name keeps that member only')
})

await t('healthCells: running tools with their meter, then the usage windows; tools that are off are left out', () => {
  const tools = [
    { id: 'memguard', title: 'Memory guard', state: 'ok', chip: { label: 'Memory', value: '6.1 GB' }, sections: [{ type: 'meter', pct: 62 }] },
    { id: 'heal', title: 'Self-heal', state: 'bad', chip: { label: 'Heal', value: '1 open' }, sections: [] },
    { id: 'stats', title: 'Stats', state: 'off', chip: null, sections: [] },
  ]
  const cells = healthCells(tools, { five_hour: { used_percentage: 41.6 }, seven_day: { used_percentage: 92 } })
  assert.deepEqual(cells.map((c) => [c.id, c.value, c.pct, c.state]), [
    ['tool-memguard', '6.1 GB', 62, 'ok'], ['tool-heal', '1 open', null, 'bad'],
    ['usage-five_hour', '42% used', 42, 'ok'], ['usage-seven_day', '92% used', 92, 'bad']])
  assert.deepEqual(healthCells([], null), [])
})
await t('healthCells: the watchdog cell from its beat, bad once the beat is over 2 minutes old, absent with no beat', () => {
  const now = Date.parse('2026-12-15T19:00:00Z')
  assert.deepEqual(healthCells([], null, '2026-12-15T18:59:46Z', now).map((c) => [c.id, c.value, c.state]), [['watchdog', 'beat 14s ago', 'ok']])
  assert.deepEqual(healthCells([], null, '2026-12-15T18:55:00Z', now).map((c) => [c.value, c.state]), [['beat 5 min ago', 'bad']])
  assert.deepEqual(healthCells([], null, null, now), [])
})

const renderDash = (shared = {}, extra = {}) => {
  ui.host.set({ shared: sh({ tools: { list: [{ id: 'memguard', title: 'Memory guard', state: 'warn', chip: { label: 'Memory', value: '1.2 GB' }, sections: [{ type: 'meter', pct: 88 }] }] }, ...shared }), terminals: members, layout: LAYOUT('dash') })
  const d = Object.create(Dash.prototype)
  Object.assign(d, { p: {}, teams, limits: { five_hour: { used_percentage: 30 } }, filter: null, q: '', input: {}, ...extra })
  const tree = d.render()
  assert.equal(ui.texts(tree).bad.length, 0, 'a non-view child was passed to a builder')
  return tree
}
await t('the page: title, health bar, map with you and each team, ask dock at the bottom', () => {
  const tree = renderDash()
  const out = ui.texts(tree).out
  for (const s of ['Dashboard', 'Memory', '1.2 GB', 'Usage · 5 hours', 'Who is waiting on whom', 'You', 'Beacon', 'Atlas', 'beacon-dev', 'Needs me', 'Idle members']) assert.ok(out.includes(s), 'shows ' + s)
  assert.ok(!out.includes('selftest'), 'no self-test team')
  assert.ok(out.some((s) => s.startsWith('asks you · 1 question · 1 blocked')), 'Beacon asks you')
  assert.ok(out.some((s) => s.includes('T9 wait for your review')), 'Beacon has a review waiting')
  const page = ui.find(tree, 'dash-page')
  const ids = idsOf(page)
  assert.deepEqual(ids.slice(-3), ['dash-health', 'dash-map', 'dash-ask'], 'health bar, then map, then the ask dock last')
})
await t('the page with nothing running says so instead of empty boxes', () => {
  ui.host.set({ shared: {}, terminals: [], layout: LAYOUT('dash') })
  const d = Object.create(Dash.prototype); Object.assign(d, { p: {}, teams: [], limits: null, filter: null, q: '', input: {} })
  const out = ui.texts(d.render()).out
  assert.ok(out.some((s) => s.startsWith('No health sources are running yet')))
  assert.ok(out.includes('No team has live members.'))
  assert.ok(out.includes('Nothing waits on you'))
})

const rail = () => { const r = Object.create(Rail.prototype); Object.assign(r, { teams: [{ id: 'atlas', name: 'Atlas' }, { id: 'beacon', name: 'Beacon' }], hist: [], histOpen: {}, watched: {}, last: {}, attI: 0, dev: false }); return r }
const renderRail = (active, ms) => {
  ui.host.set({ shared: sh({ mode: active === 'dash' ? 'dash' : 'convo' }), terminals: ms, layout: LAYOUT(active) })
  const tree = rail().render({})
  assert.equal(ui.texts(tree).bad.length, 0, 'a non-view child was passed to a builder')
  return tree
}
await t('sidebar: Dashboard is the first row, above Coordination, and the Next row is gone', () => {
  const tree = renderRail('work', members)
  const list = ui.find(tree, 'rail-list')
  const ids = idsOf(list)
  assert.equal(ids[0], 'dash'); assert.equal(ids[1], 'coord')
  assert.ok(!ui.texts(tree).out.some((s) => String(s).startsWith('Next: ')), 'no amber Next row')
})
await t('sidebar: the Dashboard badge is the count of things that need you, and goes to the next one', () => {
  const tree = renderRail('work', members)
  const badge = ui.find(ui.find(tree, 'dash'), 'att')
  assert.ok(badge, 'badge shown')
  assert.ok(ui.texts(badge).out.includes('1'), 'one blocked member')
  assert.ok(ui.calls(badge, 'tooltip').some((a) => String(a[0]).startsWith('Next: beacon-dev')))
  assert.ok(!ui.find(renderRail('work', [member('atlas', 'a')]), 'att'), 'no badge when nothing needs you')
})
await t('sidebar: the Dashboard row is lit while the page is open, and Coordination is not', () => {
  const lit = (tree, id) => ui.calls(ui.find(tree, id), 'when').some((a) => a[0] === true) && ui.calls(ui.find(tree, id), 'bg').length > 0
  assert.ok(lit(renderRail('dash', members), 'dash'))
  assert.ok(!lit(renderRail('work', members), 'dash'))
})

await t('askPrompt: the question first, then health, then each team and what it waits on you for', () => {
  const rows = mapRows(teams, members)
  const p = askPrompt('  what is blocking Beacon? ', rows, [{ label: 'Watchdog', value: 'beat 14s ago', state: 'ok' }], '/data', new Date('2026-12-15T19:00:00Z'))
  const lines = p.split('\n')
  assert.equal(lines[0], 'what is blocking Beacon?')
  assert.ok(lines.includes('- Watchdog: beat 14s ago (ok)'))
  assert.ok(lines.includes('- Beacon (beacon): beacon-dev blocked. Waits on you: 1 open questions; 1 blocked members; review: T9'))
  assert.ok(lines.includes('- Atlas (atlas): atlas-2 working, atlas-lead idle'))
  assert.ok(p.includes('/data/teams/<id>/'))
  assert.ok(!p.includes('selftest'))
})
await t('Enter opens a new chat in the active space with that prompt, and leaves the page', () => {
  const ran = []
  ui.host.set({ shared: {}, terminals: members, layout: LAYOUT('dash'), appHome: '/home', spaces: [{ id: 's1', active: false }, { id: 's2', active: true }], run: (...a) => ran.push(a) })
  const d = Object.create(Dash.prototype)
  let cleared = null
  Object.assign(d, { p: {}, teams, limits: null, beat: null, filter: null, q: 'x', input: { value: () => 'why is Atlas idle?', set_value: (v) => { cleared = v } } })
  d.ask({ notify() {} })
  const tab = ran.find((a) => a[0] === 'tab.new')
  assert.ok(tab, 'a tab was opened')
  assert.equal(tab[1].space, 's2'); assert.equal(tab[1].argv[0], 'claude'); assert.ok(tab[1].argv[1].startsWith('why is Atlas idle?\n'))
  assert.equal(cleared, '')
  assert.ok(ran.some((a) => a[0] === 'layout.select' && a[1].stack === 'right' && a[1].child === 'work'), 'left the Dashboard')
  ran.length = 0
  d.input.value = () => '   '; d.ask({ notify() {} })
  assert.equal(ran.length, 0, 'an empty box does nothing')
})
await t('Enter with no space says so instead of failing', () => {
  const ran = []
  ui.host.set({ shared: {}, terminals: [], layout: LAYOUT('dash'), spaces: [], run: (...a) => ran.push(a) })
  const d = Object.create(Dash.prototype)
  Object.assign(d, { p: {}, teams: [], limits: null, beat: null, input: { value: () => 'hi', set_value() {} } })
  d.ask({ notify() {} })
  assert.equal(ran.length, 0); assert.match(d.msg, /Start a space first/)
})

console.log(passed + ' passed')
