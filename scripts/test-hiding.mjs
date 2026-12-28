#!/usr/bin/env node
// Hide and Clean up (specs/hide-and-clean-up.md): the rules (lib/hiding.js) and what the sidebar, the row menu, search and the
// Clean up dialog do with them, rendered with the stubbed element builder from lib-stubui.mjs.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { stubUi } from './lib-stubui.mjs'
const ui = await stubUi()
const H = await ui.load('hiding.js'), C = await ui.load('common.js')
const { Rail } = await ui.load('rail.js'), { RowMenu } = await ui.load('rowmenu.js'), { Cleanup } = await ui.load('cleanup.js'), { Search } = await ui.load('search.js')
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const DAY = 86400000, NOW = Date.now()

// ---- a small Herdr: two spaces, conversations by { addr, space, status }, shared state that really changes ----
let shared, ran, order, overlays, files, live, teamTerms
const past = (session, space, days = 1) => ({ session, space, name: 'past ' + session, mtime: NOW - days * DAY, path: '/p/' + session + '.jsonl', cwd: '/w/' + space })
function world({ convos = [], members = [], hidden, archived, open } = {}) {
  live = convos; teamTerms = members; ran = []; order = null; overlays = []; files = {}
  shared = { 'chatdeck.mode': 'convo', 'chatdeck.hiddenOpen': true, 'chatdeck.hidden': hidden, 'chatdeck.archived': archived, 'chatdeck.open': open }
  const names = ['a', 'b', 'c']
  ui.host.set({
    shared, setShared: (k, v) => { shared[k] = v }, appHome: () => '/app', home: () => '/home/u', checking: () => false,
    spaces: () => names.map((id) => ({ id, name: 'Space ' + id, folder: '/w/' + id, tabs: live.filter((c) => c.space === id).map((c) => ({ id: 'tab-' + c.addr, name: c.addr, named: true, changed_at: c.at ?? 1 })) })),
    panes: () => live.map((c) => ({ terminal: c.addr, tab: 'tab-' + c.addr, program: { agent: true, key: 'claude', name: 'Claude Code' } })),
    agents: () => live.map((c) => ({ address: c.addr, status: c.status ?? 'idle', app: 'claude' })),
    terminals: () => [...live.map((c) => ({ address: c.addr, state: 'live', status: c.status ?? 'idle' })), ...teamTerms.map((m) => ({ address: 'm-' + m.name, state: 'live', status: m.status ?? 'idle', labels: { team: m.team, 'chatdeck.name': m.name } }))],
    run: (...a) => ran.push(a), setAgentOrder: (o) => { order = o }, openOverlay: (o) => overlays.push(o), closeOverlay: () => {},
    readTextFile: async (p) => { if (p in files) return files[p]; throw new Error('no file ' + p) },
  })
}
const rail = (o = {}) => Object.assign(Object.create(Rail.prototype), { teams: [], hist: [], histOpen: {}, hidOpen: {}, watched: {}, last: {}, attI: 0, dev: false, bornAt: 0, seen: new Set(), fresh: new Set(), ...o })
const draw = (r) => { const tree = r.render({}); assert.equal(ui.texts(tree).bad.length, 0, 'a non-view child was passed to a builder'); return tree }
// Is a row in the normal part of the sidebar, in the Hidden list, or nowhere?
const where = (tree, id) => { const hid = ui.find(tree, 'hidden-list'); if (hid && ui.find(hid, id)) return 'hidden'; return ui.find(tree, id) ? 'shown' : null }
const click = (node, ev = {}) => { const f = ui.calls(node, 'on_click')[0][0]; return f(ev, { stop_propagation() {}, notify() {}, spawn() {} }) }
const badge = (tree) => { const a = ui.find(tree, 'att'); return a ? ui.texts(a).out[0] : null }
const hiddenText = (tree) => ui.texts(ui.find(tree, 'hidden-head')).out[0]
const hidden = () => H.norm(shared['chatdeck.hidden'])

await t('nothing hidden: every space and conversation is shown and there is no Hidden row', () => {
  world({ convos: [{ addr: 'x', space: 'a' }] })
  const tree = draw(rail({ hist: [past('s1', 'a')] }))
  assert.equal(where(tree, 'cv-x'), 'shown'); assert.equal(where(tree, 'past-s1'), 'shown'); assert.equal(ui.find(tree, 'hidden-list'), null)
})
await t('hidden conversations, spaces and teams move to one Hidden row, and a space counts as one', () => {
  world({ convos: [{ addr: 'x', space: 'a' }, { addr: 'y', space: 'b' }, { addr: 'z', space: 'b' }], hidden: { convos: { sx: { addr: 'x' }, s1: {} }, spaces: { b: true }, teams: { tt: true } } })
  const tree = draw(rail({ hist: [past('s1', 'a'), past('s2', 'a'), past('s3', 'b')], teams: [{ id: 'tt', name: 'tt' }, { id: 'uu', name: 'uu' }] }))
  for (const id of ['cv-x', 'past-s1', 'team-tt', 'hsp-b']) assert.equal(where(tree, id), 'hidden', id)
  for (const id of ['past-s2', 'team-uu', 'sp-a']) assert.equal(where(tree, id), 'shown', id)
  assert.equal(where(tree, 'sp-b'), null); assert.equal(where(tree, 'cv-y'), null, 'folded away inside its space')
  assert.equal(hiddenText(tree), 'Hidden (4)')
})
await t('the Hidden row folds, and a hidden space unfolds to what is in it', () => {
  world({ convos: [{ addr: 'y', space: 'b' }], hidden: { spaces: { b: true } } })
  const r = rail({ hist: [past('s3', 'b')] })
  click(ui.find(draw(r), 'hsp-b')); let tree = draw(r)
  assert.equal(where(tree, 'cv-y'), 'hidden'); assert.equal(where(tree, 'past-s3'), 'hidden')
  click(ui.find(tree, 'hidden-head')); tree = draw(r); assert.ok(ui.find(tree, 'hidden-head')); assert.equal(where(tree, 'hsp-b'), null)
})

// ---- the "Coming back" table ----
await t('a hidden agent that needs you is shown and counted until it no longer does', () => {
  world({ convos: [{ addr: 'x', space: 'a', status: 'blocked' }, { addr: 'k', space: 'a' }], hidden: { convos: { sx: { addr: 'x' } } } })
  shared['chatdeck.cur'] = 'k'
  let tree = draw(rail()); assert.equal(where(tree, 'cv-x'), 'shown'); assert.equal(badge(tree), '1'); assert.equal(ui.find(tree, 'hidden-list'), null)
  live[0].status = 'working'; tree = draw(rail()); assert.equal(where(tree, 'cv-x'), 'hidden'); assert.equal(badge(tree), null)
})
await t('a hidden agent that finishes stays hidden and is not counted; a shown one is', () => {
  world({ convos: [{ addr: 'k', space: 'a' }, { addr: 'x', space: 'a', status: 'done' }, { addr: 'y', space: 'a', status: 'done' }], hidden: { convos: { sx: { addr: 'x' } } } })
  shared['chatdeck.cur'] = 'k'
  const tree = draw(rail()); assert.equal(where(tree, 'cv-x'), 'hidden'); assert.equal(badge(tree), '1')
})
await t('one agent in a hidden space needs you: only it comes back, under its space', () => {
  world({ convos: [{ addr: 'k', space: 'a' }, { addr: 'x', space: 'b', status: 'blocked' }, { addr: 'y', space: 'b' }], hidden: { spaces: { b: true } }, open: { b: false } })
  const tree = draw(rail({ hist: [past('s3', 'b')] }))
  assert.equal(where(tree, 'sp-b'), 'shown'); assert.equal(where(tree, 'cv-x'), 'shown', 'even in a folded space')
  assert.equal(where(tree, 'cv-y'), null); assert.equal(where(tree, 'past-s3'), null)
})
await t('a hidden team comes back while a member is blocked or a question waits for you', async () => {
  const teams = [{ id: 'tt', name: 'tt' }]
  world({ members: [{ team: 'tt', name: 'w', status: 'blocked' }], hidden: { teams: { tt: true } } })
  assert.equal(where(draw(rail({ teams })), 'team-tt'), 'shown')
  teamTerms[0].status = 'done'; assert.equal(where(draw(rail({ teams })), 'team-tt'), 'hidden')
  assert.equal(where(draw(rail({ teams: [{ id: 'tt', name: 'tt', asks: 1 }] })), 'team-tt'), 'shown')
})
await t('opening something hidden leaves it hidden', () => {
  world({ convos: [{ addr: 'x', space: 'a' }], hidden: { convos: { sx: { addr: 'x' }, s1: {} } } })
  const r = rail({ hist: [past('s1', 'a')] }), before = JSON.stringify(hidden())
  click(ui.find(draw(r), 'cv-x')); click(ui.find(draw(r), 'past-s1'))
  assert.equal(shared['chatdeck.cur'], 'past:s1', 'it was opened'); assert.equal(JSON.stringify(hidden()), before)
})
await t('a conversation started in a hidden space, from anywhere, shows the space again; one Herdr brings back at start does not', () => {
  world({ convos: [{ addr: 'x', space: 'b' }], hidden: { spaces: { b: true } } })
  const r = rail({ bornAt: NOW }); r.noteFresh(); assert.equal(hidden().spaces.b, true, 'was already open')
  r.bornAt = NOW - 60000; r.noteFresh(); assert.equal(hidden().spaces.b, true, 'seen before')
  live.push({ addr: 'new', space: 'b' }); r.noteFresh(); assert.equal(hidden().spaces.b, undefined)
})
await t('resuming a hidden conversation shows it and its space again', () => {
  world({ hidden: { convos: { s1: {}, s2: {} }, spaces: { b: true } } })
  C.resumePast(past('s1', 'b')); assert.deepEqual(hidden(), { convos: { s2: {} }, spaces: {}, teams: {} })
  assert.equal(ran[0][0], 'tab.new')
})

// ---- a conversation keeps its state as its terminal comes and goes ----
await t('hidden while running, it stays hidden once it ends', () => {
  world({ convos: [{ addr: 'x', space: 'a' }] })
  C.hideItem({ kind: 'convo', addr: 'x', session: 's1' }); assert.equal(where(draw(rail()), 'cv-x'), 'hidden')
  live.length = 0; assert.equal(where(draw(rail({ hist: [past('s1', 'a')] })), 'past-s1'), 'hidden')
})
await t('hidden before its session is known, it is tied to the session when that appears', () => {
  const h = H.relink(H.hide({}, { kind: 'convo', addr: 'x' }), [{ addr: 'x', session: 's1' }])
  assert.deepEqual(h.convos, { s1: { addr: 'x' } })
})
await t('/clear in a hidden conversation: the new session is hidden, the old one stays hidden', () => {
  assert.deepEqual(H.relink({ convos: { s1: { addr: 'x' } } }, [{ addr: 'x', session: 's2' }]).convos, { s1: {}, s2: { addr: 'x' } })
})
await t('after a Herdr restart the same session in a new terminal stays hidden; one someone resumed is shown', () => {
  const h = { convos: { s1: { addr: 'old' } } }
  assert.deepEqual(H.relink(h, [{ addr: 'new', session: 's1', fresh: false }]).convos, { s1: { addr: 'new' } })
  assert.deepEqual(H.relink(h, [{ addr: 'new', session: 's1', fresh: true }]).convos, {})
  assert.equal(H.relink(h, [{ addr: 'other', session: 's9' }]), h, 'nothing to change: the same object')
})
await t('the sidebar looks the session up through the status bridge', async () => {
  world({ convos: [{ addr: 'new', space: 'a' }], hidden: { convos: { s1: { addr: 'old' } } } })
  files['/app/chatdeck-data/sessions/new.json'] = JSON.stringify({ session_id: 's1' })
  await rail().relinkHidden(); assert.deepEqual(hidden().convos, { s1: { addr: 'new' } })
})
await t('hidden state read back as plain JSON (a restart) gives the same sidebar', () => {
  world({ convos: [{ addr: 'x', space: 'a' }] }); C.hideItem({ kind: 'convo', addr: 'x', session: 's1' }); C.hideItem({ kind: 'space', id: 'b' })
  shared['chatdeck.hidden'] = JSON.parse(JSON.stringify(shared['chatdeck.hidden']))
  const tree = draw(rail()); assert.equal(where(tree, 'cv-x'), 'hidden'); assert.equal(where(tree, 'hsp-b'), 'hidden')
})
await t('showing a space again keeps what was hidden one by one in it', () => {
  world({ convos: [{ addr: 'x', space: 'b' }, { addr: 'y', space: 'b' }], hidden: { convos: { sx: { addr: 'x' } }, spaces: { b: true } } })
  C.showItem({ kind: 'space', id: 'b' })
  const tree = draw(rail()); assert.equal(where(tree, 'cv-y'), 'shown'); assert.equal(where(tree, 'cv-x'), 'hidden')
})

// ---- around the sidebar ----
await t('the next/previous agent keys reach hidden agents last', () => {
  world({ convos: [{ addr: 'x', space: 'a', at: 9 }, { addr: 'y', space: 'a', at: 5 }, { addr: 'z', space: 'c' }], hidden: { convos: { sx: { addr: 'x' } } } })
  draw(rail()); assert.deepEqual(order, ['y', 'z', 'x'])
})
await t('the folded strip leaves hidden spaces out, except one with an agent that needs you', () => {
  world({ convos: [{ addr: 'y', space: 'b' }], hidden: { spaces: { b: true } } }); shared['chatdeck.railFold'] = true
  let tree = draw(rail()); assert.ok(ui.find(tree, 'strip-a')); assert.equal(ui.find(tree, 'strip-b'), null)
  live[0].status = 'blocked'; tree = draw(rail()); assert.ok(ui.find(tree, 'strip-b'))
})
await t('rearranging with a hidden space above moves the space to the right place', () => {
  world({ hidden: { spaces: { a: true } } })
  const r = rail({ arranging: true }), tree = draw(r); r.drag = { id: 'b', from: 0, over: 1, y0: 0 }
  ui.calls(tree, 'on_window_mouse_up')[0][1]({}, { notify() {} }); assert.deepEqual(ran[0], ['space.move', { id: 'b', index: 3 }])
})
await t('a space whose conversations are all hidden says so', () => {
  world({ convos: [{ addr: 'x', space: 'a' }], hidden: { convos: { sx: { addr: 'x' } } } })
  assert.ok(ui.texts(ui.find(draw(rail()), 'rail-list')).out.includes('Everything here is hidden'))
})
await t('search labels what is hidden, itself or with its space', () => {
  world({ hidden: { convos: { s1: {} }, spaces: { b: true } } })
  const s = Object.create(Search.prototype)
  assert.equal(s.isHidden({ session: 's1', cwd: '/w/a' }), true); assert.equal(s.isHidden({ session: 's2', cwd: '/w/b' }), true); assert.equal(s.isHidden({ session: 's3', cwd: '/w/a' }), false)
})

// ---- the row menu ----
const menu = (p) => { const m = Object.assign(Object.create(RowMenu.prototype), { p, projects: { teams: {}, spaces: {}, convos: {} }, session: p.item?.session ?? p.session ?? null, ask: null, busy: null, renaming: false }); return { m, tree: m.render({}) } }
const label = (tree, id) => { const n = ui.find(tree, id); return n ? ui.texts(n).out.join('') : null }
await t('Hide in the menu says what keeps running, and Show in sidebar takes its place', () => {
  world({ convos: [{ addr: 'x', space: 'a' }] })
  assert.equal(label(menu({ kind: 'space', space: 'a', live: 2 }).tree, 'sp-hide'), 'Hide · 2 agents keep running')
  assert.equal(label(menu({ kind: 'team', team: 'tt', live: 0 }).tree, 'tm-hide'), 'Hide')
  click(ui.find(menu({ kind: 'live', addr: 'x', session: 's1' }).tree, 'rm-hide')); assert.deepEqual(hidden().convos, { s1: { addr: 'x' } })
  assert.equal(ran.length, 0, 'nothing was closed')
  const m = menu({ kind: 'live', addr: 'x', session: 's1' }).tree; assert.equal(label(m, 'rm-hide'), 'Show in sidebar')
  click(ui.find(m, 'rm-hide')); assert.deepEqual(hidden().convos, {})
})
await t('no Hide for an archived conversation, one in a hidden space, or the System team', () => {
  world({ hidden: { spaces: { b: true } }, archived: { s1: true } })
  assert.equal(label(menu({ kind: 'past', item: past('s1', 'a') }).tree, 'rm-hide'), null)
  assert.equal(label(menu({ kind: 'past', item: past('s2', 'b') }).tree, 'rm-hide'), null)
  assert.equal(label(menu({ kind: 'past', item: past('s3', 'a') }).tree, 'rm-hide'), 'Hide')
  assert.equal(label(menu({ kind: 'team', team: 'chatdeck', system: true }).tree, 'tm-hide'), null)
})
await t('archiving something hidden ends its hiding', () => {
  world({ hidden: { convos: { s1: {} } } }); C.archivePast('s1', true)
  assert.deepEqual(hidden().convos, {}); assert.deepEqual(shared['chatdeck.archived'], { s1: true })
})

// ---- Clean up ----
const cleanup = (items, o = {}) => Object.assign(Object.create(Cleanup.prototype), { p: { items }, days: 7, off: new Set(), done: null, ...o })
await t('Clean up is offered the ended ones only: not running, archived, hidden or in a hidden space', () => {
  world({ convos: [{ addr: 'x', space: 'a' }], hidden: { convos: { s2: {} }, spaces: { b: true } }, archived: { s3: true } })
  const r = rail({ hist: ['s1', 's2', 's3'].map((s) => past(s, 'a', 20)).concat(past('s4', 'b', 20)) })
  click(ui.find(draw(r), 'clean')); assert.deepEqual(overlays[0].props.items.map((x) => x.session), ['s1']); assert.equal(overlays[0].props.part, 'cleanup')
  assert.deepEqual(r.cleanList('b').map((x) => x.session), ['s4'], "a hidden space's own Clean up")
})
await t('the age limit: exactly 7 days is in, less is not, and 1 or 30 days change it', () => {
  const items = [past('new', 'a', 0.5), past('six', 'a', 6.9), past('seven', 'a', 7), past('old', 'a', 40)], ids = (d) => H.cleanable(items, { days: d, now: NOW }).map((x) => x.session)
  assert.deepEqual(ids(7), ['seven', 'old']); assert.deepEqual(ids(1), ['six', 'seven', 'old']); assert.deepEqual(ids(30), ['old'])
})
await t('unticked ones are kept, and Undo restores only its own batch', () => {
  world({ archived: { before: true } })
  const v = cleanup([past('p', 'a', 10), past('q', 'a', 10), past('r', 'b', 10)]); let tree = v.render()
  assert.equal(label(tree, 'cl-go'), 'Archive 3'); click(ui.find(tree, 'cl-row-q')); tree = v.render(); assert.equal(label(tree, 'cl-go'), 'Archive 2')
  assert.deepEqual(shared['chatdeck.archived'], { before: true }, 'nothing before the button')
  click(ui.find(tree, 'cl-go')); assert.deepEqual(shared['chatdeck.archived'], { before: true, p: true, r: true })
  shared['chatdeck.archived'] = { ...shared['chatdeck.archived'], later: true }
  click(ui.find(v.render(), 'cl-undo')); assert.deepEqual(shared['chatdeck.archived'], { before: true, later: true })
})
await t('nothing ticked: no Archive button; nothing to list: it says so', () => {
  world(); const v = cleanup([past('p', 'a', 10)], { off: new Set(['p']) }); assert.equal(ui.find(v.render(), 'cl-go'), null); assert.ok(ui.find(v.render(), 'cl-none'))
  assert.match(ui.texts(cleanup([past('p', 'a', 1)]).render()).out.join(' '), /No ended conversations untouched for 7 days or more/)
})
console.log(passed + ' passed')
