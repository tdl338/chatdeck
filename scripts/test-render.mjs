#!/usr/bin/env node
// Renders the sidebar (lib/rail.js) with the stubbed element builder from lib-stubui.mjs and asserts on the tree:
// the Coordination header is not highlighted when any team row is lit (normal team T87, System team T64); and renders the Coordination view (lib/coord.js)
// for the Resume members button and modal (T66): the button shows when only stopped members ended, stopped ones are unticked, short helpers are not offered.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stubUi } from './lib-stubui.mjs'
import { countMessages } from '../mods/chatdeck/bin/teammap.mjs'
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
const menuOpen = async (team) => { const v = await coordView(team); v.membersMenu = true; return { tree: v.render(cx) } } // wrapped: a stub tree is thenable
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
  v.members = () => liveNames.map(live); v.syncChat = () => {}; v.slash = { around: (_t, el) => el }
  v.load(cx); await settle(); return v
}
await t('Coordination: Resume members shows when only a stopped member ended', async () => {
  const v = await coordView('stoppedonly'); const tree = v.render(cx)
  assert.equal(ui.texts(tree).bad.length, 0, 'a non-view child was passed to a builder'); assert.ok(ui.texts(tree).out.includes('Members · 1 to resume ▾'), 'the Members button says how many to resume'); assert.equal(ui.find(tree, 'rs'), null, 'the menu is closed')
  v.membersMenu = true; const open = v.render(cx); assert.ok(ui.find(open, 'rs') && ui.find(open, 'am'), 'Resume and Add member in the menu'); assert.ok(ui.texts(open).out.includes('Resume members… (1)'))
})
await t('Coordination: no Resume members button when nothing ended, or only a short helper did', async () => {
  liveNames = ['lead', 'worker']; const both = (await menuOpen('ended')).tree; assert.equal(ui.find(both, 'rs'), null, 'both members are live'); assert.ok(ui.find(both, 'am'), 'Add member stays')
  liveNames = ['lead']; assert.equal(ui.find((await menuOpen('helpers')).tree, 'rs'), null, 'a short helper is not offered')
  assert.ok(ui.find((await menuOpen('ended')).tree, 'rs'), 'a member that ended on its own is offered')
})
await t('T221 header: no Check in; Permissions opens from More', async () => {
  liveNames = ['lead', 'worker']; const v = await coordView('ended'); let tree = v.render(cx)
  assert.equal(ui.find(tree, 'ck'), null); assert.ok(!ui.texts(tree).out.includes('Check in')); assert.equal(ui.find(tree, 'pm'), null, 'not in the header')
  v.panel = 'more'; tree = v.render(cx); const pm = ui.find(tree, 'pm'); assert.ok(pm, 'in the More row')
  let loaded = 0; v.loadPerms = () => { loaded++ }; ui.calls(pm, 'on_click')[0][0](null, { notify() {}, stop_propagation() {} }); assert.equal(v.panel, 'perms'); assert.equal(loaded, 1); liveNames = ['lead']
})
await t('Resume modal: a stopped member is listed unticked, one that ended on its own is ticked', async () => {
  const v = await coordView('stoppedonly'); v.openResume(v.members(), cx); const tree = v.resumeModalView(ui.theme ? ui.theme() : new Proxy({}, { get: (_t, k) => '#' + String(k) }))
  assert.ok(ui.find(tree, 'rm-worker'), 'worker is listed'); assert.deepEqual([...v.resumeModal.sel], []); assert.ok(ui.texts(tree).out.includes('stopped'), 'marked stopped'); assert.ok(ui.texts(tree).out.includes('☐'))
  const e = await coordView('ended'); liveNames = ['lead']; e.openResume(e.members(), cx); assert.deepEqual([...e.resumeModal.sel], ['worker']); assert.ok(ui.texts(e.resumeModalView(new Proxy({}, { get: (_t, k) => '#' + String(k) }))).out.includes('☑'))
  const h = await coordView('helpers'); h.openResume(h.members(), cx); assert.deepEqual(h.resumeModal.names, [], 'short helpers are not in the modal')
})
// --- Question deadlines (T106): time left plus the day, never just a clock time ---
const { deadlineLeft } = await ui.load('deadline.js')
await t('deadlineLeft: minutes, hours, days with the weekday, and past', () => {
  const now = new Date(2026, 11, 14, 12, 0).getTime(), at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime()
  assert.equal(deadlineLeft(at(14, 12, 45), now).text, 'in 45 min (12:45 PM)')
  assert.equal(deadlineLeft(at(14, 19, 30), now).text, 'in 7 h (7:30 PM)')
  assert.equal(deadlineLeft(at(17, 12, 0), now).text, 'in 3 days (Thu 12:00 PM)')
  assert.equal(deadlineLeft(at(16, 12, 0), now).text, 'in 2 days (Wed 12:00 PM)')
  assert.equal(deadlineLeft(at(15, 12, 0), now).text, 'in 1 day (Tue 12:00 PM)')
  assert.deepEqual(deadlineLeft(at(14, 11, 0), now), { past: true, text: 'deadline passed' })
})
mkTeam('qs', [st('lead')])
const inMs = (ms) => new Date(Date.now() + ms).toISOString()
writeFileSync(join(app, 'chatdeck-data', 'teams', 'qs', 'questions.json'), JSON.stringify([
  { id: 'Q1', q: 'Reversible far?', status: 'open', options: ['Yes', 'No'], default: 'Yes', reversible: true, deadline: inMs(73 * 3600e3) },
  { id: 'Q2', q: 'Irreversible soon?', status: 'open', options: ['Yes', 'No'], default: 'No', reversible: false, deadline: inMs(45 * 60e3 + 30e3) },
  { id: 'Q3', q: 'Late?', status: 'open', options: ['Yes', 'No'], default: 'Yes', reversible: true, deadline: inMs(-1000) }]))
await t('Questions panel: shows time left and day, not only a clock time', async () => {
  liveNames = ['lead']; const v = await coordView('qs'); v.panel = 'questions'; const out = ui.texts(v.render(cx)).out.join('\n')
  assert.match(out, /Yes goes ahead in 3 days \([A-Z][a-z]{2} \d+:\d\d [AP]M\)/); assert.match(out, /needed in 4\d min \((?:[A-Z][a-z]{2} )?\d+:\d\d [AP]M\)/); assert.match(out, /Yes goes ahead \(deadline passed\)/)
})
await t('Questions panel: a multi-select question toggles its options and sends the picks as "1,3" (item 8)', async () => {
  liveNames = ['lead']; const v = await coordView('qs'); v.panel = 'questions'
  const sent = []; v.answerQ = (id, txt) => sent.push([id, txt])
  v.questions = [{ id: 'Q7', q: 'Round: speed', options: ['1. A', '2. B', '3. C'], default: '1. A + 3. C', multi: true, reversible: false, from: 'lead', at: new Date().toISOString() }, { id: 'Q8', q: 'Go?', options: ['Yes', 'No'], from: 'lead' }]
  let tree = v.render(cx); assert.ok(ui.find(tree, 'qm-Q7-0') && ui.find(tree, 'qm-Q7-2'), 'a toggle per option'); assert.equal(ui.find(tree, 'qo-Q7-0'), null, 'no one-tap buttons for it'); assert.ok(ui.find(tree, 'qo-Q8-0'), 'a plain question keeps its buttons')
  assert.ok(ui.texts(tree).out.includes('Send: none'))
  v.qPick.Q7 = new Set([3, 1]); tree = v.render(cx); assert.ok(ui.texts(tree).out.includes('Send 2 picked'))
  ui.calls(ui.find(tree, 'qm-send-Q7'), 'on_click')[0][0](null, { notify() {}, stop_propagation() {} }); assert.deepEqual(sent, [['Q7', '1,3']]); assert.equal(v.qPick.Q7.size, 2, 'kept until the answer is taken (test-uifixes)')
})
await t('Questions panel: a Decision card shows the headline, why, each option with what happens, and answers in one tap (T218)', async () => {
  liveNames = ['lead']; const v = await coordView('qs'); v.panel = 'questions'
  const sent = []; v.answerQ = (id, txt) => sent.push([id, txt])
  v.questions = [{ id: 'Q9', style: 'card', q: 'Let linked teams talk to each other?', why: 'Teams cannot reach each other today.', options: ['A and B', 'B only', 'Wait'], notes: ['Leads message each other', 'Read-only peek', 'Nothing changes'], default: 'A and B', reversible: true, deadline: inMs(3600e3), details: 'A: team send --team. B: team peek.', from: 'lead' },
    { id: 'Q10', q: 'Old plain question?', options: ['Yes', 'No'], from: 'lead' }]
  let tree = v.render(cx); const out = ui.texts(tree).out
  for (const s of ['Let linked teams talk to each other?', 'Teams cannot reach each other today.', 'Leads message each other', 'Read-only peek', 'Recommended', '▸ Details', 'Old plain question?']) assert.ok(out.includes(s), 'shows ' + s)
  assert.ok(!out.includes('A: team send --team. B: team peek.'), 'details stay folded')
  ui.calls(ui.find(tree, 'qo-Q9-1'), 'on_click')[0][0](null, { notify() {}, stop_propagation() {} }); assert.deepEqual(sent, [['Q9', 'B only']])
  ui.calls(ui.find(tree, 'qf-Q9'), 'on_click')[0][0](null, { notify() {} }); tree = v.render(cx); assert.ok(ui.texts(tree).out.includes('A: team send --team. B: team peek.'), 'details unfold')
  assert.ok(ui.find(tree, 'qo-Q10-0') && ui.find(tree, 'qw-Q10'), 'the old question is converted to a card (T223)')
})
await t('Questions panel: an old stored question is converted on read: first sentence is the headline, the rest under Details; multi becomes a checklist (T223)', async () => {
  liveNames = ['lead']; const v = await coordView('qs'); v.panel = 'questions'
  const long = 'Shipped dashdesign/t221-header and installed it (f781216; all suites passed, smoke ok). Release it? Release pushes and opens the PR.'
  v.questions = [{ id: 'Q20', q: long, options: ['Release', 'Not yet'], default: 'Not yet', reversible: false, from: 'lead' }, { id: 'Q21', q: 'Round: speed. Which do you want done?', options: ['A', 'B', 'C'], multi: true, default: 'A', from: 'lead' }]
  let tree = v.render(cx); const out = ui.texts(tree).out
  const h = out.find((s) => /^Shipped .*…$/.test(s)); assert.ok(h && h.length <= 80, 'headline cut to 80 at a word: ' + h)
  assert.ok(!out.includes(long), 'the full text is folded'); assert.ok(ui.find(tree, 'qf-Q20'), 'a Details fold'); assert.ok(ui.find(tree, 'qo-Q20-0'), 'card options')
  assert.ok(out.includes('Round: speed.') && ui.find(tree, 'qm-Q21-2') && out.includes('0 of 3 picked'), 'multi is a checklist')
  ui.calls(ui.find(tree, 'qf-Q20'), 'on_click')[0][0](null, { notify() {} }); assert.ok(ui.texts(v.render(cx)).out.includes(long), 'details hold the whole text')
})
await t('Questions panel: Checklist picks have presets, a count, and send the picks as "1,3" (T218)', async () => {
  liveNames = ['lead']; const v = await coordView('qs'); v.panel = 'questions'
  const sent = []; v.answerQ = (id, txt) => sent.push([id, txt])
  v.questions = [{ id: 'Q11', style: 'checklist', multi: true, q: 'Which rules should code enforce?', options: ['Worktrees start from installed', 'team test in a clean env', 'Block AskUserQuestion', 'Set git author'], notes: ['not origin/main', '', '', ''], default: 'Worktrees start from installed + Block AskUserQuestion', reversible: true, deadline: inMs(3600e3), from: 'dev' }]
  let tree = v.render(cx); let out = ui.texts(tree).out
  assert.ok(out.includes('Which rules should code enforce?') && out.includes('Worktrees start from installed · not origin/main') && out.includes('0 of 4 picked') && out.includes('All 4') && out.includes('Recommended (2)'))
  assert.ok(out.some((s) => /the recommended 2 goes ahead/.test(s)), 'silence names the count, not the labels')
  ui.calls(ui.find(tree, 'qm-rec-Q11'), 'on_click')[0][0](null, { notify() {}, stop_propagation() {} }); tree = v.render(cx); assert.ok(ui.texts(tree).out.includes('Send 2 picked'))
  ui.calls(ui.find(tree, 'qm-Q11-3'), 'on_click')[0][0](null, { notify() {} }); tree = v.render(cx); assert.ok(ui.texts(tree).out.includes('3 of 4 picked'))
  ui.calls(ui.find(tree, 'qm-send-Q11'), 'on_click')[0][0](null, { notify() {}, stop_propagation() {} }); assert.deepEqual(sent, [['Q11', '1,3,4']])
})
await t('Coordination counts: a member messaging itself is no line and no count (T110); real messages still count', async () => {
  liveNames = ['lead']; const v = await coordView('qs'); const m = (from, to, extra = {}) => ({ t: new Date().toISOString(), kind: 'msg', from, to, ...extra })
  v.log = [m('lead', 'lead'), m('lead', 'lead'), m('lead', 'dev'), m('dev', 'lead')]
  const c = countMessages(v.log); assert.equal(c.length, 1, 'only the lead-dev pair'); assert.equal(c[0].n, 2); assert.ok(!c.some((x) => x.a === x.b))
})
const { unlockText } = await ui.load('deadline.js')
await t('unlockText: day, date and time with the time left; nothing once it has passed (T126)', () => {
  const now = new Date(2026, 11, 15, 8, 0).getTime()
  assert.equal(unlockText(new Date(2026, 11, 21, 9, 0).getTime(), now), 'unlocks Mon 21 Dec 9:00 AM (in 6 days)')
  assert.equal(unlockText(new Date(2026, 11, 15, 8, 45).getTime(), now), 'unlocks Tue 15 Dec 8:45 AM (in 45 min)')
  assert.equal(unlockText(new Date(2026, 11, 15, 7, 0).getTime(), now), '')
})
await t('Coordination: several idle members closing are one header item that opens a Keep list', async () => {
  const v = await coordView('ended'); const now = Date.now(), at = (min) => now - (30 - min) * 60000
  v.closing = [{ name: 'a', at: at(20) }, { name: 'b', at: at(5) }, { name: 'c', at: at(12) }]
  const tree = v.render(cx)
  assert.equal(ui.find(tree, 'cl-a'), null, 'no per-member line'); assert.ok(ui.find(tree, 'cl-many'), 'one header item')
  assert.ok(ui.texts(tree).out.includes('· 3 closing, next in 5 min'), 'the soonest minutes')
  v.panel = 'closing'; const panel = v.panelView(new Proxy({}, { get: (_t, k) => '#' + String(k) }))
  for (const n of ['a', 'b', 'c']) assert.ok(ui.find(panel, 'keepp-' + n), 'Keep for ' + n)
  assert.ok(ui.texts(panel).out.includes('closes in 5 min'), 'minutes left per member')
})
await t('Coordination: one Waiting chip (replaces the queued-reports chip) opens the list of what waits on what (item 7)', async () => {
  const v = await coordView('ended'); const iso = new Date(Date.now() - 90 * 60000).toISOString()
  v.requests = [{ id: 'R1', from: 'a', to: 'b', text: 'is it green?', status: 'open', at: iso }]; v.heldReports = [{ from: 'b', at: iso }]
  const tree = v.render(cx)
  assert.ok(ui.find(tree, 'waiting-n'), 'the chip'); assert.equal(ui.find(tree, 'held-r'), null, 'the old chip is gone')
  assert.ok(ui.texts(tree).out.includes('· 2 waiting'), 'a request and the queued reports')
  v.panel = 'waiting'; const out = ui.texts(v.panelView(new Proxy({}, { get: (_t, k) => '#' + String(k) }))).out.join('\n')
  assert.match(out, /a → b \(R1\)/); assert.match(out, /is it green\?/); assert.match(out, /1 routine report queued for the lead/)
  v.requests = []; v.heldReports = []; assert.equal(ui.find(v.render(cx), 'waiting-n'), null, 'no chip when nothing waits')
})
await t('Coordination: one member closing keeps its own line and Keep', async () => {
  const v = await coordView('ended'); v.closing = [{ name: 'a', at: Date.now() - 10 * 60000 }]
  const tree = v.render(cx)
  assert.ok(ui.find(tree, 'cl-a') && ui.find(tree, 'keep-a'), 'its line and Keep'); assert.equal(ui.find(tree, 'cl-many'), null)
  assert.ok(ui.texts(tree).out.includes('· a closes in 20 min'))
})
await t('Coordination: auto-approval count for the last 24 h (same window as its list, T203), its list with the exact commands, and the switch (T167)', async () => {
  liveNames = ['lead']; mkTeam('aa', [st('lead')])
  const now = new Date().toISOString(), old = new Date(Date.now() - 3 * 86400000).toISOString(), L = (o) => JSON.stringify({ t: now, member: 'dev', tool: 'Bash', tier: 1, rule: 'allow-list', reason: 'read-only commands', ...o })
  writeFileSync(join(app, 'chatdeck-data', 'teams', 'aa', 'auto-approvals.jsonl'), [L({ input: 'ls -la src', verdict: 'approve' }), L({ input: 'git status', verdict: 'approve' }), L({ input: 'git push', verdict: 'person', rule: 'publish' }), L({ t: new Date(Date.now() - 23 * 3600000).toISOString(), input: 'yesterday one', verdict: 'approve' }), L({ t: old, input: 'old one', verdict: 'approve' })].join('\n') + '\n')
  let v = await coordView('aa'); let tree = v.render(cx)
  assert.equal(ui.texts(tree).bad.length, 0); assert.ok(ui.find(tree, 'aa'), 'the header item'); assert.ok(ui.texts(tree).out.includes('Auto-approved 24 h: 3 · asked you 1'), ui.texts(tree).out.filter((x) => /Auto/.test(x)).join('|'))
  v.panel = 'auto'; const panel = v.panelView(new Proxy({}, { get: (_t, k) => '#' + String(k) })), out = ui.texts(panel).out
  assert.ok(out.includes('ls -la src') && out.includes('git push'), 'exact commands'); assert.ok(!out.includes('old one'), 'last 24 hours only'); assert.ok(out.includes('yesterday one'), 'a 23 h old approval is in the list and in the count, whatever the clock says (T203)'); assert.equal(out.filter((x) => x === 'approved').length, 3, 'the list shows as many approvals as the button counts'); assert.ok(out.includes('Approved on its own (3)') && out.includes('Passed to you (1)'), 'two sections whose counts match the button (T214)'); assert.ok(out.indexOf('Approved on its own (3)') < out.indexOf('Passed to you (1)') && out.indexOf('git push') > out.indexOf('Passed to you (1)') && out.indexOf('ls -la src') < out.indexOf('Passed to you (1)'), 'rows sit under their own section'); assert.ok(ui.find(panel, 'aa-sw'), 'the switch'); assert.ok(out.includes('On for this team.'))
  writeFileSync(join(app, 'chatdeck-data', 'autoapprove.json'), JSON.stringify({ global: 'on', teams: { aa: 'off' } }))
  v = await coordView('aa'); tree = v.render(cx); assert.ok(ui.texts(tree).out.includes('Auto-approval: off'))
  writeFileSync(join(app, 'chatdeck-data', 'autoapprove.json'), '{broken')
  v = await coordView('aa'); assert.ok(ui.texts(v.render(cx)).out.includes('Auto-approval: off'), 'unreadable switch: off')
})
console.log('render: ' + passed + ' tests passed')
