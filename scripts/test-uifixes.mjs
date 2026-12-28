#!/usr/bin/env node
// The interface acting on something else than what was shown: a command, a rewind or a message for the chat that was open a moment ago, an answer pressed
// on a prompt that came later, an old search result opened, text lost when something failed, and buttons that said "done" whatever happened.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stubUi } from './lib-stubui.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const ui = await stubUi(), LIB = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'lib')
const mkCx = () => { const cx = { p: [], spawn: (f) => { cx.p.push(Promise.resolve().then(() => f(cx))) }, notify() {}, sleep: async () => {}, timer: { every() {}, after() {} } }; cx.settle = async () => { while (cx.p.length) await cx.p.shift() }; return cx }
const box = (v = '') => ({ v, value() { return this.v }, set_value(x) { this.v = x }, focus() {} })
const tick = () => new Promise((r) => setTimeout(r, 5))
const store = new Map(); globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
const press = (tree, id, cx) => { const n = ui.find(tree, id); assert.ok(n, 'a button ' + id); ui.calls(n, 'on_click')[0][0]({}, Object.assign(cx, { stop_propagation() {} })) }
const T = new Proxy({}, { get: (_t, k) => '#' + String(k) })
const prompt = (q, ...o) => ['────────────', ' Bash command', '   ' + q, ' Do you want to proceed?', ...o.map((x, i) => (i ? '   ' : ' ❯ ') + (i + 1) + '. ' + x), ''].join('\n')

const { Chat } = await ui.load('chat.js'), M = await ui.load('common.js'), Cmds = await ui.load('cmds.js'), D = await import('../mods/chatdeck/bin/dialog.mjs')
await t('every name a view uses from common.js is imported', () => {
  const names = Object.keys(M)
  for (const f of readdirSync(LIB).filter((x) => x.endsWith('.js') && x !== 'common.js')) {
    const src = readFileSync(join(LIB, f), 'utf8').replace(/^\s*\/\/.*$/gm, '')
    for (const n of names) if (new RegExp('(?<![\\w.$"\'`-])' + n.replace('$', '\\$') + '\\(').test(src)) assert.ok(new RegExp('import[^;]*\\b' + n + '\\b[^;]*from|(function|const|let|async) ' + n + '\\b|^\\s+(async )?' + n + '\\([^)]*\\) \\{|[,(] ?' + n + '\\b(,|\\))', 'm').test(src), f + ' uses ' + n)
  }
})
await t('a team command runs for the chat it was picked in, and not after another one is shown', async () => {
  const runs = []; ui.host.set({ shared: {}, appHome: () => '/x', terminals: () => [{ address: 'a', labels: { team: 'one' } }, { address: 'b', labels: { team: 'two' } }], exec: async (_n, a) => { runs.push(a.slice(1)); return { stdout: JSON.stringify({ ok: true, line: 'x' }) } } })
  const v = { addr: 'a', data: { cwd: '/a' }, chips: [], input: box() }, cx = mkCx(), c = { id: 'c', name: 'C', kind: 'team' }
  Cmds.runCmd(v, c, cx); await tick(); assert.equal(v.cmdModal.kind, 'confirm'); v.addr = 'b'; v.data = { cwd: '/b' }; press(Cmds.cmdModalView(T, v), 'cmd-yes', cx); await tick()
  assert.deepEqual(runs[1], ['run', 'c', '--team', 'one', '--cwd', '/a']); v.notice = null; await tick(); assert.equal(v.notice, null, 'nothing about it in the other chat')
  v.addr = 'a'; Cmds.runCmd(v, { ...c, needs_confirm: false }, cx); v.cmdModal = null; await tick(); assert.equal(runs.filter((a) => a[0] === 'run').length, 1, 'closed before the check ended')
})
const term = (screens) => { const keys = []; let i = 0; ui.host.set({ shared: {}, appHome: () => '/x', terminals: () => [], fs: {}, hc: async (a) => { if (a[0] === 'read') return { code: 0, stdout: screens[Math.min(i++, screens.length - 1)] }; keys.push(a); return { code: 0, stdout: '' } } }); return keys }
await t('an answer is pressed only on the prompt that was shown, and once', async () => {
  const one = prompt('ls', 'Yes', 'No'), two = prompt('rm -rf build', 'Yes', 'No'), d = D.parseDialog(one); assert.equal(d.options.length, 2)
  let k = term([one]); assert.deepEqual(await Promise.all([M.answerDialog('t', d.options[0], d), M.answerDialog('t', d.options[0], d)]), [true, null]); assert.deepEqual(k, [['keys', 't', '1']])
  k = term([two]); assert.equal(await M.answerDialog('t', d.options[0], d), false); assert.equal(k.length, 0); k = term(['nothing']); assert.equal(await M.answerDialog('t', d.options[0], d), false); assert.equal(k.length, 0)
  const c = Object.create(Chat.prototype), cx = mkCx(); Object.assign(c, { addr: 't', dialog: d }); term([two]); c.pickOption(d.options[0], d, cx); await cx.settle(); assert.match(c.notice.text, /asks something else now/)
})
await t('a rewind that ends after another chat was picked leaves that one alone; the text waits as a draft', async () => {
  const it = { id: 'm', k: 'user', text: 'fix it' }; let step = 0; ui.host.set({ shared: {}, exec: async (_n, a) => { if (a[0] === 'send') step = 1; return { code: 0, stdout: '{}' } }, terminals: () => [], agents: () => [], hc: async (a) => { if (a[2] === 'enter') { step = 2; c.addr = 'b' } return { code: 0, stdout: step === 1 ? '❯ fix it' : step === 2 ? prompt('x', 'Restore conversation', 'No') : '' } } })
  const c = Object.create(Chat.prototype), cx = mkCx(); let got = null; Object.assign(c, { addr: 'a', data: { items: [it] }, status: () => 'idle', input: box('mine') }); c.rewind(it, 'chat', (here) => { got = here }, cx); c.notice = null; await cx.settle(); assert.equal(got, false); assert.equal(c.notice, null); assert.equal(c.input.v, 'mine')
})
const chatAt = (addr, text) => { const c = Object.create(Chat.prototype); let cur = addr; Object.assign(c, { p: {}, addr, input: box(text), chips: [], verdicts: [], addrNow: () => cur, seenNow: () => false, status: () => 'working' }); c.to = (a) => { cur = a }; return c }
await t('Enter just after picking another chat sends to that one, and an older text stays a draft of its own chat', () => {
  const sh = {}; ui.host.set({ shared: sh, setShared: (k, v) => { sh[k] = v }, terminals: () => ['a', 'b', 'c'].map((address) => ({ address, state: 'live', status: 'working', labels: {} })), agents: () => [], panes: () => [], spaces: () => [], window: () => ({ active: true }) }); store.clear()
  const queued = () => JSON.stringify(sh), c = chatAt('a', 'for a'); c.typedFor = 'a'; c.to('b'); c.submit(mkCx()); assert.equal(c.addr, 'b'); assert.equal(store.get('draft:a'), 'for a'); assert.equal(c.input.v, ''); assert.ok(!queued().includes('"text":"for a"'), 'not sent anywhere')
  c.input.v = 'for c'; c.typedFor = 'c'; c.to('c'); c.submit(mkCx()); assert.equal(c.addr, 'c'); assert.match(queued(), /"c":\[\{[^\]]*"text":"for c"/); assert.ok(!store.get('draft:b'))
})
await t('a running member is not listed as an ended conversation', async () => {
  const src = readFileSync(join(LIB, 'rail.js'), 'utf8'); assert.match(src, /labels\?\.team\) \{ const p = await transcriptPath/)
})

// ---- search
await t('Enter in search opens a result of the text that is there, not of the one before', async () => {
  const { Search } = await ui.load('search.js'), asked = [], opened = []; ui.host.set({ shared: {}, appHome: () => '/x', spaces: () => [], exec: async (_n, a) => { asked.push(a[1]); return { stdout: JSON.stringify({ hits: [{ session: a[1] }] }) } } })
  const v = Object.create(Search.prototype), cx = mkCx(), on = {}; Object.assign(v, { hits: [{ session: 'old' }], shownQ: 'old', q: 'new', sel: 0, space: 'all', go: (h) => opened.push(h.session) })
  const src = readFileSync(join(LIB, 'search.js'), 'utf8'); on.submit = new Function('return function(cx){ return (' + /on\("submit", (\(_e, cx\) => \{[\s\S]*?\n {4}\})\);/.exec(src)[1] + ')(null, cx) }')()
  on.submit.call(v, cx); assert.deepEqual(opened, []); await cx.settle(); assert.deepEqual(opened, ['new']); on.submit.call(v, cx); assert.deepEqual(opened, ['new', 'new']); assert.deepEqual(asked, ['new'])
})

// ---- Coordination
const { Coord } = await ui.load('coord.js')
const coord = (o) => { const v = Object.create(Coord.prototype); let id = 'a'; Object.assign(v, { teamId: () => id, load() {}, qPick: {}, ...o }); v.show = (x) => { id = x; v.followTeam() }; v.uiTeam = 'a'; return v }
await t('a task or an answer that is refused keeps its text', async () => {
  let code = 1, n = 0; ui.host.set({ shared: {}, appHome: () => '/x', terminals: () => [], exec: async () => { n++; return { code, stdout: '', stderr: 'team: no' } } })
  const v = coord({ taskIn: box('a task'), answerIn: box('my words'), answering: 'Q1' }), cx = mkCx(); v.qPick.Q1 = new Set([1]); v.addTask(cx); v.addTask(cx); v.answerQ('Q1', 'my words', cx); v.answerQ('Q1', 'my words', cx); await cx.settle()
  assert.equal(n, 2, 'a double click sends once'); assert.equal(v.taskIn.v, 'a task'); assert.equal(v.boardErr, 'no'); assert.equal(v.answerIn.v, 'my words'); assert.equal(v.answering, 'Q1'); assert.equal(v.qPick.Q1.size, 1); assert.equal(v.panelErr, 'no')
  code = 0; v.addTask(cx); v.answerQ('Q1', 'my words', cx); await cx.settle(); assert.equal(v.taskIn.v, ''); assert.equal(v.answerIn.v, ''); assert.equal(v.answering, null); assert.equal(v.qPick.Q1, undefined)
})
await t('a member being added belongs to its team, also when another team is shown meanwhile', async () => {
  ui.host.set({ shared: {}, appHome: () => '/x', terminals: () => [], exec: async () => ({ code: 1, stdout: '', stderr: 'team: no room' }) }); const sel = []
  const v = coord({ mNameIn: box('dev'), mRoleIn: box(''), mTaskIn: box('do it'), select: (a) => sel.push(a), adding: true }), cx = mkCx(); v.addMember(cx); assert.equal(v.adding, 'starting'); v.show('b'); assert.equal(v.adding, false); assert.equal(v.mNameIn.v, ''); v.mNameIn.v = 'qa'
  await cx.settle(); assert.equal(v.adding, false); assert.equal(v.mNameIn.v, 'qa'); v.show('a'); assert.match(v.adding, /no room/); assert.deepEqual(sel, [])
})

// ---- the toast
const { default: Toast } = await ui.load(join('..', '..', 'chatdeck-toast', 'main.js'))
await t('a quick reply is sent once, keeps its text when it fails, and dismisses only the prompt it shows', async () => {
  const one = prompt('ls', 'Yes', 'No'), two = prompt('rm', 'Yes', 'No'); let scr = one, code = 1; const did = []; ui.host.set({ hc: async (a) => { if (a[0] === 'read') return { code: 0, stdout: scr }; did.push(a[0] + ' ' + a[2]); return { code: a[0] === 'send' ? code : 0 } } })
  const mk = () => { did.length = 0; return Object.assign(Object.create(Toast.prototype), { addr: 't', p: {}, dialog: D.parseDialog(one), done: null, reply: box('use tabs') }) }, cx = mkCx()
  let v = mk(); v.sendReply(cx); v.sendReply(cx); await cx.settle(); assert.deepEqual(did, ['keys esc', 'send use tabs']); assert.equal(v.done, null); assert.match(v.err, /try again/); assert.equal(v.reply.v, 'use tabs'); assert.ok(ui.texts(v.render(cx)).out.includes(v.err)); code = 0; v.sendReply(cx); await cx.settle(); assert.equal(v.done, 'Reply sent.')
  scr = two; v = mk(); v.sendReply(cx); await cx.settle(); assert.deepEqual(did, []); assert.match(v.err, /something else/); v.answer(v.dialog.options[0], cx); await cx.settle(); assert.deepEqual(did, []); assert.match(v.done, /Not answered/)
  scr = one; v = mk(); v.answer(v.dialog.options[0], cx); v.answer(v.dialog.options[0], cx); await cx.settle(); assert.deepEqual(did, ['keys 1']); assert.equal(v.done, 'Yes')
})
// ---- what a button says, long lists, the queue
await t('deleting, pausing or stopping a team that fails is said', async () => {
  const sh = { 'chatdeck.team': 'a' }; let code = 1; ui.host.set({ shared: sh, setShared: (k, v) => { sh[k] = v }, appHome: () => '/x', terminals: () => [{ address: 't1', state: 'live', name: 'lead', labels: { team: 'a', member: 'lead', role: 'lead' } }], exec: async () => ({ code, stdout: '', stderr: 'team: it is in use' }), hc: async () => ({ code: 1, stdout: '', stderr: 'no' }) })
  const cx = mkCx(), v = coord({ members: () => [{ name: 'lead', role: 'lead', address: 't1' }], billIn: box() }), go = async (id) => { v.panel = 'more'; v.confirmDel = true; v.actErr = null; press(v.panelView(T), id, cx); await cx.settle() }
  await go('dt-yes'); assert.match(v.actErr, /not deleted: it is in use/); assert.equal(sh['chatdeck.team'], 'a'); assert.ok(ui.texts(v.panelView(T)).out.includes(v.actErr)); await go('ps'); assert.match(v.actErr, /not asked to pause/); await go('sp'); assert.match(v.actErr, /Still running: lead/)
  code = 0; await go('ps'); assert.equal(v.actErr, null); assert.equal(v.panel, null)
  const { RowMenu } = await ui.load('rowmenu.js'), r = Object.create(RowMenu.prototype), { v_flex } = await import('gpui-base'); let closed = 0; code = 1; Object.assign(r, { p: { team: 'a', kind: 'team' }, ask: 'team', close: () => closed++, currentName: () => 'A' })
  press(r.teamMenu(T, v_flex()), 'tm-yes', cx); await cx.settle(); assert.equal(closed, 0); assert.match(r.delErr, /in use/); assert.ok(ui.texts(r.teamMenu(T, v_flex())).out.includes(r.delErr)); code = 0; press(r.teamMenu(T, v_flex()), 'tm-yes', cx); await cx.settle(); assert.equal(closed, 1)
})
await t('a command sent from a popup is "sent" only once it is', async () => {
  const { Pop } = await ui.load('pop.js'), cx = mkCx(), v = Object.assign(Object.create(Pop.prototype), { p: { addr: 't' } }); ui.host.set({ exec: async () => ({ code: 1, stderr: 'terminal is gone' }) }); v.act('/compact', 'Compacting.', cx); assert.equal(v.done, 'Sending…'); await cx.settle(); assert.match(v.done, /Not sent: terminal is gone/)
  ui.host.set({ exec: async () => ({ code: 0, stdout: '{}' }) }); v.act('/compact', 'Compacting.', cx); await cx.settle(); assert.equal(v.done, 'Compacting.')
})
await t('a long log and a long Done column draw their newest part, and the rest on request', () => {
  ui.host.set({ shared: {}, terminals: () => [], spaces: () => [] }); const at = new Date().toISOString(), v = coord({ log: Array.from({ length: 5000 }, (_, i) => ({ t: at, kind: 'msg', from: 'a', to: 'b', text: 'm' + i })), logW: 300, filter: 'all', board: { tasks: Array.from({ length: 300 }, (_, i) => ({ id: 'T' + (i + 1), title: 'x', status: 'done', created: at, updated: at, history: [] })) }, requests: [], changed: {}, taskIn: box() })
  const rows = () => ui.texts(v.logPane(T, [])).out.filter((x) => /^m\d+$/.test(x)); assert.equal(rows().length, 200); assert.equal(rows()[0], 'm4999'); press(v.logPane(T, []), 'log-more', mkCx()); assert.equal(rows().length, 400)
  const cards = () => ui.texts(v.boardView(T, [])).out.filter((x) => /^T\d+$/.test(x)); assert.equal(cards().length, 40); assert.equal(cards()[0], 'T300'); press(v.boardView(T, []), 'done-all', mkCx()); assert.equal(cards().length, 300)
})
await t('a task whose earlier one is finished and archived is not said to wait for it', () => {
  const v = coord({ board: { tasks: [{ id: 'T2', status: 'doing' }] } }), says = (after) => ui.texts(v.taskDetails({ id: 'T9', title: 'x', after }, T)).out.join('|'); assert.match(says('T1'), /T1 \(done\)/); assert.match(says('T2'), /T2 \(not done yet\)/)
})
await t('editing a queued message keeps the draft; "Send all now" does not type one twice', () => {
  const sh = { 'chatdeck.queue': { a: [{ id: '1', text: 'queued' }] } }, c = Object.create(Chat.prototype); ui.host.set({ shared: sh, setShared: (k, v) => { sh[k] = v } }); Object.assign(c, { addr: 'a', input: box('my draft'), status: () => 'idle' }); c.queueOp('edit', '1', mkCx()); assert.equal(c.input.v, 'queued\nmy draft')
  const all = (q) => { const now = { 'chatdeck.queue': { a: q } }; ui.host.set({ shared: now, setShared: (k, v) => { now[k] = v }, terminals: () => [{ address: 'a', state: 'live', status: 'idle', labels: {} }] }); M.queueOp('a', 'all'); return [now['chatdeck.sending'].a.text, now['chatdeck.queue'].a] }
  assert.deepEqual(all([{ id: '1', text: 'one', typed: true, failed: 'x' }, { id: '2', text: 'two' }, { id: '3', text: 'three' }]), ['one', [{ id: '2', text: 'two\n\nthree' }]]); assert.deepEqual(all([{ id: '1', text: 'one' }, { id: '2', text: 'two' }]), ['one\n\ntwo', undefined])
})
await t('typed or Enter just after picking another chat, as the box reports it: only what is new goes there, after the draft it has', () => {
  const sh = {}; ui.host.set({ shared: sh, setShared: (k, v) => { sh[k] = v }, terminals: () => ['a', 'b', 'c'].map((address) => ({ address, state: 'live', status: 'working', labels: {} })), agents: () => [], panes: () => [], spaces: () => [], window: () => ({ active: true }) }); store.clear()
  const q = () => JSON.stringify(sh), type = (c, v) => { c.input.v = v; c.changed() }, c = chatAt('a', ''); type(c, 'for a')
  c.to('b'); type(c, 'for a\n'); c.submit(mkCx()); assert.equal(c.addr, 'b'); assert.ok(!q().includes('"text"'), 'Enter alone sends nothing'); assert.equal(store.get('draft:a'), 'for a'); assert.equal(c.input.v, '')
  store.set('draft:c', 'had '); type(c, 'for b'); c.to('c'); type(c, 'for bX'); assert.equal(c.input.v, 'had X'); assert.equal(store.get('draft:b'), 'for b'); type(c, 'had XY'); c.submit(mkCx()); assert.match(q(), /"c":\[\{[^\]]*"text":"had XY"/); assert.ok(!q().includes('"text":"for b'))
})
await t('a second click while the answer is under way says nothing; how a command went waits for its chat', async () => {
  const c = Object.create(Chat.prototype), cx = mkCx(), d = D.parseDialog(prompt('ls', 'Yes', 'No')); term([prompt('ls', 'Yes', 'No')]); Object.assign(c, { addr: 't', dialog: d }); c.pickOption(d.options[0], d, cx); c.pickOption(d.options[0], d, cx); await Promise.all(cx.p); assert.ok(!c.notice)
  ui.host.set({ shared: {}, appHome: () => '/x', terminals: () => [], exec: async (_n, a) => (a[1] === 'run' && await new Promise((r) => setTimeout(r, 8)), { stdout: JSON.stringify(a[1] === 'run' ? { ok: false, why: 'tests failed' } : { ok: true, line: 'x' }) }) })
  const v = { addr: 'a', data: { cwd: '/a' }, chips: [], input: box() }; Cmds.runCmd(v, { id: 'c', name: 'C', kind: 'team', needs_confirm: false }, mkCx()); await new Promise((r) => setTimeout(r, 2)); v.addr = 'b'; v.notice = null; await tick(); await tick(); await tick(); assert.equal(v.notice, null); assert.match(Cmds.lateNotice('a').text, /tests failed/); assert.equal(Cmds.lateNotice('a'), null, 'once')
})
await t('a chat command names its team right after team, so team check runs the command as written', async () => { const { withTeam } = await import('../mods/chatdeck/bin/commandsio.mjs'); assert.deepEqual(withTeam(['team', 'check', 'true'], 'x'), ['team', '--team', 'x', 'check', 'true']); assert.deepEqual(withTeam(['team', 'ls', '--team', 'y'], 'x'), ['team', 'ls', '--team', 'y']) })
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
