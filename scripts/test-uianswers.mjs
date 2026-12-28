#!/usr/bin/env node
// Buttons that say what came of them, and text that stays with its own chat, team or question: keys pressed into another prompt, a rewind while the agent
// waits, attached files lost on a switch, commands that failed without a word, Stop team counted as a crash, and names that could not be used.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { makeWorld, makeRepo, BIN } from './lib-fakeherdr.mjs'
import { stubUi } from './lib-stubui.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const ui = await stubUi()
const mkCx = () => { const cx = { p: [], spawn: (f) => { cx.p.push(Promise.resolve().then(() => f(cx))) }, notify() {}, stop_propagation() { cx.stopped = true }, sleep: async () => {}, timer: { every() {}, after() {} }, write_to_clipboard(x) { cx.clip = x } }; cx.settle = async () => { while (cx.p.length) await cx.p.shift() }; return cx }
const box = (v = '') => ({ v, value() { return this.v }, set_value(x) { this.v = x }, focus() {} })
const store = new Map(); globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) }
const click = (tree, id, cx) => { const n = ui.find(tree, id); assert.ok(n, 'a button ' + id); return ui.calls(n, 'on_click')[0][0]({}, cx) }
const says = (tree) => ui.texts(tree).out.join('|')
const T = new Proxy({}, { get: (_t, k) => '#' + String(k) }), wait = (ms = 5) => new Promise((r) => setTimeout(r, ms))
const G = await import('gpui-base'); G.InputState.new = G.TextareaState.new = (o) => Object.assign(box(), { on() {}, ...o }); G.TextView.markdown = (_id, text) => G.v_flex().child(text)
;(await import('gpui-kit')).PathBuilder.stroke = () => G.v_flex(); globalThis.window = { paint_path() {} }
const { Chat } = await ui.load('chat.js'), M = await ui.load('common.js'), { Coord, recommendedOf, newTeamId } = await ui.load('coord.js')
const host = (o = {}) => { const sh = o.shared || {}; ui.host.set({ setShared: (k, v) => { sh[k] = v }, appHome: () => '/x', home: () => '/x', terminals: () => [], agents: () => [], panes: () => [], spaces: () => [], window: () => ({ active: true }), settings: () => ({}), checking: () => false, ...o, shared: sh }); return sh }

// ---- the chat
const chat = (o) => Object.assign(Object.create(Chat.prototype), { p: {}, slash: { around: (_t, el) => el, changed() {} }, addr: 'a', input: box(), chips: [], verdicts: [], openTools: new Set(), openTurns: new Set(), status: () => 'idle', ...o })
const item = { id: 'm', k: 'user', text: 'fix it' }
const list = (msgs, keys, o = {}) => { let at = msgs.length, picked = null; const L = [...msgs, '(current)']
  host({ shared: o.shared, run: o.run, layout: () => null, exec: async (_n, a) => { keys.push('send ' + a.at(-1)); return o.refuse ? { code: 1, stderr: 'the terminal is blocked on a prompt' } : { code: 0, stdout: '{}' } }, hc: async (a) => {
    if (a[0] === 'read') return { code: 0, stdout: picked === null ? L.map((l, k) => (k === at ? '❯ ' : '  ') + l).join('\n') : 'Picked' }
    keys.push(a[2]); if (a[2] === 'up') at = Math.max(0, at - 1); if (a[2] === 'enter' && picked === null) picked = at; return { code: 0, stdout: '' } } }); return () => picked }
await t('a rewind while the agent waits on a prompt, or whose /rewind was not taken, presses no key and says why', async () => {
  let keys = []; list(['fix it'], keys); let c = chat({ data: { items: [item] }, status: () => 'blocked' }); const cx = mkCx(); c.rewind(item, 'both', null, cx); await cx.settle(); assert.deepEqual(keys, []); assert.match(c.notice.text, /Answer it first/)
  keys = []; list(['fix it'], keys, { refuse: true }); c = chat({ data: { items: [item] } }); c.rewind(item, 'both', null, cx); await cx.settle(); assert.deepEqual(keys, ['send /rewind']); assert.match(c.notice.text, /Not rewound: the agent is waiting/)
  keys = []; const got = list(['fix it'], keys); c.rewind(item, 'both', null, cx); await cx.settle(); assert.equal(got(), 0, 'and it works again after')
})
await t('a double click rewinds once, and another chat can be rewound meanwhile', async () => {
  const keys = [], cx = mkCx(); list(['fix it'], keys); const c = chat({ data: { items: [item] } }), b = chat({ addr: 'b', data: { items: [item] } }); c.rewind(item, 'chat', null, cx); c.rewind(item, 'chat', null, cx); b.rewind(item, 'chat', null, cx); await cx.settle(); assert.equal(keys.filter((k) => k === 'send /rewind').length, 2)
  c.rewind(item, 'chat', null, cx); await cx.settle(); assert.equal(keys.filter((k) => k === 'send /rewind').length, 3, 'a later one runs')
})
await t('a rewind picks its own message when a later one only begins the same way', async () => {
  const msgs = ['yes', 'other', 'yes, and also change the footer', 'last'], items = msgs.map((text, i) => ({ k: 'user', id: 'm' + i, text })), at = async (i) => { const cx = mkCx(), got = list(msgs, []); chat({ data: { items } }).rewind(items[i], 'both', null, cx); await cx.settle(); return got() }
  for (const i of [0, 1, 2, 3]) assert.equal(await at(i), i, msgs[i])
})
await t('a rewind that fails after another chat was picked leaves the panels of that one alone', async () => {
  const ran = [], sh = {}, cx = mkCx(); list(['something else'], [], { shared: sh, run: (...a) => ran.push(a) }); const c = chat({ data: { items: [item] } }); c.rewind(item, 'both', null, cx); c.addr = 'b'; await cx.settle(); assert.deepEqual(ran, []); assert.equal(sh['chatdeck.views'].a, 'split', 'its own chat shows the terminal when it is opened')
})
await t('an ended conversation offers Copy and Fork, not Rewind, Edit or Restore', () => {
  host(); const ids = (addr) => { const c = chat({ addr, hover: 'm' }), tree = c.userBubble(T, item, false); return ['rw-m', 'ed-m', 'fk-m', 'cp-m'].filter((i) => ui.find(tree, i)) }
  assert.deepEqual(ids('past:x'), ['fk-m', 'cp-m']); assert.deepEqual(ids('a'), ['rw-m', 'ed-m', 'fk-m', 'cp-m'])
})
const RAW = 'Trust this server?\nServer: files\nPress Enter to confirm', raw = (s) => M.rawDialog(s)
await t('Enter on a prompt shown as text is pressed once, and only while the terminal shows that text', async () => {
  let scr = RAW, code = 0; const keys = [], h = () => host({ hc: async (a) => (a[0] === 'read' ? { code: 0, stdout: scr } : (keys.push(a[2]), { code })) }); h()
  const c = chat(), cx = mkCx(), d = raw(RAW), go = async (id) => { c.dialog = d; c.notice = null; click(c.dialogCard(T), id, cx); await cx.settle() }
  await go('dlg-enter'); assert.deepEqual(keys, ['enter']); assert.equal(c.notice, null); assert.equal(c.dialog, null); await go('dlg-esc'); assert.deepEqual(keys, ['enter', 'esc'])
  scr = RAW + '\n✽ Wandering… (4m 10s · ↓ 25.4k tokens)'; c.dialog = raw(RAW + '\n✽ Wandering… (4m 9s · ↓ 25.1k tokens)'); click(c.dialogCard(T), 'dlg-enter', cx); await cx.settle(); assert.equal(keys.length, 3, 'a running clock is no other prompt')
  scr = 'Delete everything?\n❯ 1. Yes\n  2. No'; await go('dlg-enter'); assert.equal(keys.length, 3); assert.match(c.notice.text, /asks something else now/)
  scr = RAW; const card = (c.dialog = d, c.dialogCard(T)); click(card, 'dlg-enter', cx); click(card, 'dlg-enter', cx); await cx.settle(); assert.equal(keys.length, 4, 'a double click'); code = 1; await go('dlg-enter'); assert.match(c.notice.text, /didn't take the key/)
})
await t('an answer whose key is not taken is not called answered', async () => {
  const scr = '────────────\n Bash command\n   ls\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n', d = M.parseDialog(scr); let code = 1; host({ hc: async (a) => (a[0] === 'read' ? { code: 0, stdout: scr } : { code }) })
  const c = chat({ dialog: d }), cx = mkCx(); c.pickOption(d.options[0], d, cx); await cx.settle(); assert.match(c.notice.text, /Not answered: the terminal/); code = 0; assert.equal(await M.answerDialog('a', d.options[0], d), true)
})
await t('attached files wait with their chat, and go with its message', async () => {
  let cur = 'a', give; const sh = host({ terminals: () => [{ address: 'a', state: 'live', status: 'working', labels: {} }], pickFiles: () => new Promise((r) => { give = r }) }), c = chat({ addrNow: () => cur, seenNow: () => false, status: () => 'working' }), cx = mkCx(), to = (x) => { cur = x; c.tick(cx, false) }; store.clear()
  c.attach('a', ['/one.txt', '/one.txt']); assert.deepEqual(c.chips, ['/one.txt']); to('b'); assert.deepEqual(c.chips, []); to('a'); assert.deepEqual(c.chips, ['/one.txt'])
  click(c.composer(T), 'attach', cx); await wait(); to('b'); give(['/two.txt']); await cx.settle(); assert.deepEqual(c.chips, [], 'the picker was opened for the other chat'); to('a'); assert.deepEqual(c.chips, ['/one.txt', '/two.txt'])
  click(c.composer(T), 'chipx-/one.txt', cx); assert.deepEqual(c.chips, ['/two.txt']); c.input.v = 'look'; c.submit(cx); assert.equal(sh['chatdeck.queue'].a[0].text, 'look @/two.txt'); to('b'); to('a'); assert.deepEqual(c.chips, [], 'sent')
})

// ---- Coordination
const coord = (o) => { const v = Object.create(Coord.prototype); let id = 'a'; Object.assign(v, { slash: { around: (_t, el) => el, changed() {} }, teamId: () => id, load() {}, newReq: 0, creating: false, qPick: {}, questions: [], teams: [{ id: 'a' }, { id: 'b' }], uiTeam: 'a', msgIn: box(), taskIn: box(), answerIn: box(), mNameIn: box(), mRoleIn: box(), mTaskIn: box(), nameIn: box(), goalIn: box(), billIn: box(), log: [], board: { tasks: [] }, holds: [], size: { width: 900, height: 600 }, tab: 'graph', filter: 'all', logW: 300, chatW: 380, members: () => [], ...o }); v.show = (x) => { id = x; v.followTeam() }; return v }
const fails = (why, rec = []) => host({ exec: async (_n, a) => { rec.push(a.slice(1)); return { code: 1, stdout: '', stderr: 'team: ' + why + '\n' } } })
await t('a refused permission rule keeps the ticks and says why; a taken one clears them; each rule goes by itself', async () => {
  const ran = [], perms = { file: 'f', applied: ['Bash(git log --format=%h,%s:*)'], proposals: [{ rule: 'Bash(ls:*)', count: 3, examples: [] }] }, v = coord({ panel: 'perms', perms, permSel: new Set(['Bash(ls:*)', 'Bash(a,b)']) }), cx = mkCx(); let res = { code: 1, stderr: 'team: settings.local.json is not valid JSON' }
  host({ exec: async (_n, a) => { ran.push(a.slice(1)); return a.length > 4 ? res : { code: 0, stdout: JSON.stringify(perms) } } })
  click(v.panelView(T), 'pm-apply', cx); await cx.settle(); assert.deepEqual(ran, [['perms', '--apply', 'Bash(ls:*)', '--apply', 'Bash(a,b)', '--team', 'a']]); assert.equal(v.permSel.size, 2); assert.match(says(v.panelView(T)), /Nothing was changed: settings.local.json is not valid/)
  res = { code: 0, stdout: '{}', stderr: '(node:1) Warning: x\nteam: the folder of dev was not changed' }; click(v.panelView(T), 'pm-apply', cx); await cx.settle(); assert.equal(v.permSel.size, 0); assert.match(says(v.panelView(T)), /Changed, but: the folder of dev/)
  res = { code: 0, stdout: '{}', stderr: '(node:1) Warning: x' }; click(v.panelView(T), 'pm-rm-' + perms.applied[0], cx); await cx.settle(); assert.deepEqual(ran.at(-2), ['perms', '--remove', perms.applied[0], '--team', 'a']); assert.equal(v.permErr, null)
})
await t('why Resume or Start lead failed is under the header of its own team, also when members run', async () => {
  fails('no room'); const ms = [{ name: 'dev', role: 'worker', address: 't1', status: 'idle' }], v = coord({ members: () => ms, dataTeam: 'a', loadedOnce: true }), cx = mkCx(), seen = () => { const e = ui.find(v.render(cx), 'team-err'); return e ? says(e) : '' }
  v.resume(cx, ['x']); await cx.settle(); assert.match(seen(), /Couldn't resume: no room/); v.show('b'); assert.equal(seen(), ''); v.show('a'); v.relead(cx); await cx.settle(); assert.match(seen(), /Couldn't start the lead: no room/); click(v.render(cx), 'team-err-x', cx); assert.equal(seen(), '')
  host({ exec: async () => ({ code: 0, stdout: JSON.stringify({ resumed: [], skipped: [{ name: 'x', why: 'no saved conversation' }] }) }) }); v.resume(cx, ['x']); await cx.settle(); assert.match(seen(), /Not resumed: x \(no saved/)
  host({ exec: async () => ({ code: 0, stdout: '{"resumed":[],"skipped":[]}' }) }); v.resume(cx, ['x']); await cx.settle(); assert.equal(seen(), '', 'one that worked clears it')
})
await t('the switches, Dismiss, Keep, the billing project and Make helper say when they fail', async () => {
  const ran = []; fails('it is locked', ran); const cx = mkCx(), v = coord({ closing: [{ name: 'dev', at: Date.now() }], questions: [{ id: 'Q1', q: 'x?', style: 'card', options: ['A'] }], requests: [] })
  const go = async (f, re) => { v.errs = {}; f(); await cx.settle(); assert.match(v.errs.a, re); assert.match(v.errs.a, /it is locked/) }
  v.panel = 'more'; await go(() => click(v.panelView(T), 'ar', cx), /Auto-resume was not changed/); v.panel = 'auto'; await go(() => click(v.panelView(T), 'aa-sw', cx), /Auto-approval was not changed/); v.panel = 'questions'; await go(() => click(v.panelView(T), 'qd-Q1', cx), /Q1 was not dismissed/)
  await go(() => v.keep(cx, 'dev'), /dev is not kept/); v.billIn.v = 'x'; await go(() => v.saveBilling(cx), /billing project/); await go(() => click(v.convertMenu(T, { name: 'dev', life: 'worker', address: 't1' }, 0), 'cm-go-t1', cx), /dev was not made a helper/)
  host({ exec: async () => ({ code: 0, stdout: '' }) }); v.keep(cx, 'dev'); await cx.settle(); assert.equal(v.errs.a, undefined)
})
await t('text for the lead, a new task and a half-written answer wait for their own team and question', async () => {
  let done; host({ exec: () => new Promise((r) => { done = r }) }); const v = coord({}), cx = mkCx(); v.msgIn.v = 'for a'; v.taskIn.v = 'task a'; v.show('b'); assert.equal(v.msgIn.v + v.taskIn.v, ''); v.msgIn.v = 'for b'; v.show('a'); assert.equal(v.msgIn.v, 'for a'); assert.equal(v.taskIn.v, 'task a')
  v.sendMsg(cx); await wait(); v.show('b'); assert.equal(v.msgIn.v, 'for b'); done({ code: 0 }); await cx.settle(); assert.equal(v.msgIn.v, 'for b'); v.show('a'); assert.equal(v.msgIn.v, '', 'sent'); assert.equal(v.taskIn.v, 'task a')
  v.addTask(cx); await wait(); v.show('b'); done({ code: 1, stderr: 'team: the board is locked' }); await cx.settle(); assert.ok(!v.boardErr); assert.ok(!v.errs?.b); assert.match(v.errs.a, /not added: the board is locked/); v.show('a'); assert.equal(v.taskIn.v, 'task a')
  const q = (id) => ({ id, q: 'x?', options: [] }), write = (id) => click(v.qFoot(T, q(id)), 'qw-' + id, cx); write('Q1'); v.answerIn.v = 'long text'; write('Q2'); assert.equal(v.answerIn.v, ''); v.answerIn.v = 'two'; write('Q1'); assert.equal(v.answerIn.v, 'long text'); click(v.qFoot(T, q('Q1')), 'qc-Q1', cx); write('Q1'); assert.equal(v.answerIn.v, '', 'Cancel lets go of it')
  v.show('b'); v.show('a'); write('Q2'); assert.equal(v.answerIn.v, 'two')
})
await t('"details" on a card opens the details, not the chat of its owner', () => {
  const v = coord({ board: { tasks: [{ id: 'T1', title: 'x', status: 'doing', owner: 'dev', history: [] }] }, requests: [], changed: {} }), cx = mkCx(); host(); click(v.boardView(T, [{ name: 'dev', address: 't1', role: 'worker' }]), 'tkd-T1', cx); assert.equal(v.taskOpen, 'T1'); assert.equal(cx.stopped, true)
})
await t('only questions that are still open need you, and a long list is cut', () => {
  const at = new Date().toISOString(), ask = (n, o) => ({ t: at, kind: 'ask', from: 'lead', to: 'you', text: 'ask ' + n, question: 'Q' + n, ...o }), v = coord({ log: [ask(1), ask(2), ask(2, { text: 'taken back', withdrawn: true }), { t: at, kind: 'msg', from: 'dev', to: 'you', text: 'a word for you' }], questions: [{ id: 'Q2' }] })
  const sh = host({ shared: { 'chatdeck.digest': { team: 'a', mode: 'big' } } }), card = () => says(v.digestCard(T, [])); assert.match(card(), /2 need you/); assert.match(card(), /ask 2/); assert.match(card(), /a word for you/); assert.doesNotMatch(card(), /ask 1|taken back/)
  v.filter = 'you'; assert.doesNotMatch(says(v.logPane(T, [])), /ask 1/); assert.match(says(v.logPane(T, [])), /ask 2/)
  v.questions = Array.from({ length: 90 }, (_, i) => ({ id: 'Q' + i })); v.log = v.questions.map((_, i) => ask(i)); assert.match(card(), /90 need you/); assert.equal(card().match(/ask \d+/g).length, 20); assert.match(card(), /and 70 more/); assert.ok(sh)
})
await t('the status bar keeps to the member that is selected', async () => {
  const wait4 = {}, sh = { 'chatdeck.teamSels': {} }; host({ shared: sh, readTextFile: (p) => (/sessions\/(t\d)\.json/.test(p) ? new Promise((r) => { wait4[/(t\d)\.json/.exec(p)[1]] = () => r(JSON.stringify({ model: RegExp.$1 })) }) : Promise.resolve(null)), exec: async () => ({ code: 0, stdout: 'null' }) })
  const v = coord({ syncChat() {} }), cx = mkCx(); v.select('t1', cx); v.select('t2', cx); await wait(); wait4.t2(); await wait(); wait4.t1(); await cx.settle(); assert.ok(v.status.b); const two = v.status; assert.equal(M.selOf('a'), 't2'); v.status = null; v.select('t1', cx); v.select('t2', cx); await wait(); wait4.t1(); await wait(); assert.equal(v.status, null, 'the first one\'s is dropped'); wait4.t2(); await cx.settle(); assert.ok(v.status && two)
})
await t('Start the lead runs once, and a name without Latin letters or like another one gets an id', async () => {
  const ran = []; host({ exec: async (_n, a) => { ran.push(a); return { code: 0, stdout: '{}' } } }); const v = coord({ creating: true, pickedFolder: '/w', nameIn: box('Проверка'), goalIn: box('g'), teams: [{ id: 'team', name: '検査' }] }), cx = mkCx(); v.createTeam(cx); v.createTeam(cx); await cx.settle(); assert.equal(ran.length, 1); assert.equal(ran[0][2], 'team-2'); assert.equal(v.creating, false)
  assert.equal(newTeamId('Auth migration', []), 'auth-migration'); assert.equal(newTeamId('Auth', [{ id: 'auth', name: 'Auth' }]), 'auth', 'the same name again is refused by team new'); assert.equal(newTeamId('The new shop for clients, part two', [{ id: 'the-new-shop-for-clients', name: 'The new shop for clients, part one' }]), 'the-new-shop-for-clien-2')
})
await t('recommended options are found when their text holds a " + "', () => {
  assert.deepEqual(recommendedOf('Postgres + Redis + Docs', ['Postgres + Redis', 'Docs', 'Postgres']), [1, 2]); assert.deepEqual(recommendedOf('A + C', ['A', 'B', 'C']), [1, 3]); assert.deepEqual(recommendedOf('none', ['A']), []); assert.deepEqual(recommendedOf(null, ['A']), []); assert.deepEqual(recommendedOf('A + gone', ['A']), [1])
})
await t('a member kept until a task is free to close once that task is done and archived; the approvals of today show from a long log', async () => {
  const app = mkdtempSync(join(tmpdir(), 'uiload-')), d = join(app, 'chatdeck-data', 'teams', 'a'), put = (n, x) => writeFileSync(join(d, n), typeof x === 'string' ? x : JSON.stringify(x)); mkdirSync(d, { recursive: true }); const now = Date.now(), iso = new Date().toISOString()
  put('team.json', { id: 'a', name: 'a' }); put('board.json', { tasks: [{ id: 'T7', status: 'doing', notes: 'x'.repeat(1100000) }] }); put('watch-state.json', { closing: { pending: { old: now, busy: now, gone: now } } }); put('keeps.json', { old: { until: { task: 'T5' } }, busy: { until: { task: 'T7' } }, gone: { until: { task: 'T9' } } }); put('board-archive.jsonl', '{"id":"T5","status":"done"}\nbroken\n')
  put('auto-approvals.jsonl', (JSON.stringify({ t: '2020-01-01T00:00:00Z', input: 'x'.repeat(2000) }) + '\n').repeat(600) + JSON.stringify({ t: iso, verdict: 'approve', input: 'ls' }) + '\n')
  host({ appHome: () => app, home: () => app, exec: async () => ({ code: 0, stdout: 'null' }), readTextFile: async (p) => (await readFile(p, 'utf8')).slice(0, 1 << 20) }) // as Herdr's: no more than 1 MiB
  const v = coord({ size: {}, watched: {} }), cx = mkCx(); delete v.load; v.settleView = () => {}; v.syncChat = () => {}; v.load(cx); await cx.settle(); assert.deepEqual(v.closing.map((x) => x.name), ['old']); assert.equal(v.autoLog.length, 1); assert.equal(v.board.tasks[0]?.id, 'T7'); assert.equal(v.boardBad, false)
})

// ---- Stop team, with the real commands
await t('Stop team saves the work, puts the end on record, ends the lead last, and Resume team brings everyone back', async () => {
  const w = makeWorld({ team: 'a' }), { wt } = makeRepo(w, 'worker'), at = new Date().toISOString(), lead = w.addMember('lead', { role: 'lead', session: 's-lead' }), dev = w.addMember('worker', { cwd: wt, session: 's-dev' }), old = w.addMember('older', { session: 's-old' })
  writeFileSync(join(w.dir, 'log.jsonl'), [['lead', lead], ['worker', dev], ['older', old]].map(([to, address]) => JSON.stringify({ t: at, kind: 'start', from: 'you', to, address, role: to === 'lead' ? 'lead' : 'implementer', model: 'sonnet', effort: 'medium', text: 'x' })).join('\n') + '\n')
  writeFileSync(join(w.dir, 'board.json'), JSON.stringify({ tasks: [{ id: 'T1', title: 'x', status: 'doing', owner: 'worker', created: at, updated: at, history: [] }] })); writeFileSync(join(wt, 'new.txt'), 'not committed\n'); assert.equal(w.team('stop', 'older').status, 0)
  host({ appHome: () => w.app, terminals: () => w.state().terminals, exec: async (_n, a) => { const r = spawnSync('node', [join(BIN, 'team.mjs'), ...a.slice(1)], { encoding: 'utf8', env: w.env, cwd: w.home }); return { code: r.status, stdout: r.stdout, stderr: r.stderr } } })
  const v = coord({ panel: 'more', dataTeam: 'a' }), cx = mkCx(); delete v.members; const ms = v.members(); assert.equal(ms.length, 2); click(v.panelView(T), 'sp', cx); click(Object.assign(v, { panel: 'more' }).panelView(T), 'sp', cx); assert.match(says(v.render(cx)), /Stopping the team/); v.panel = null; await cx.settle()
  assert.deepEqual(w.log().filter((e) => e.kind === 'stop').map((e) => e.to), ['older', 'worker', 'lead'], 'each once, the lead last'); assert.equal(w.state().terminals.length, 0); assert.equal(v.panel, null); assert.ok(!v.stopping)
  assert.match(spawnSync('git', ['-C', wt, 'for-each-ref', '--format=%(refname)'], { encoding: 'utf8' }).stdout, /wip/i); const inter = spawnSync('node', ['--input-type=module', '-e', 'const k = await import(' + JSON.stringify(join(BIN, 'teamkit.mjs')) + '); console.log(k.interruptedTasks("a", new Set()).length)'], { encoding: 'utf8', env: w.env }); assert.equal(inter.stdout.trim(), '0', 'not taken for a crash ' + inter.stderr)
  v.log = w.log(); assert.match(says(v.graph(T, [])), /Resume team/); v.openResume([], cx); assert.deepEqual([...v.resumeModal.sel].sort(), ['lead', 'worker'], 'ticked'); assert.deepEqual(v.resumeModal.names.sort(), ['lead', 'older', 'worker']); click(v.resumeModalView(T), 'rm-go', cx); await cx.settle()
  assert.deepEqual(v.members().map((m) => m.name).sort(), ['lead', 'worker'], JSON.stringify(v.errs)); assert.ok(w.state().terminals.every((x) => x.argv.includes('--resume')))
})

// ---- the other parts
await t('a search that failed says so, a space without a folder is no filter, and a running member is opened, not started twice', async () => {
  const { Search } = await ui.load('search.js'), cx = mkCx(), ran = [], args = [], sh = {}; let res = { code: 1, stdout: '', stderr: 'python is missing' }
  const base = { shared: sh, spaces: () => [{ id: 's1', name: 'One', folder: '/w', tabs: [] }, { id: 's2', name: 'Two', tabs: [] }], exec: async (_n, a) => { args.push(a); return res }, run: (...a) => ran.push(a), closeOverlay() {}, layout: () => null }
  host(base); const v = Object.assign(Object.create(Search.prototype), { p: {}, q: 'word', space: 's1', hits: [], sel: 0, input: box() }); v.run(cx); await cx.settle(); assert.ok(args[0].includes('--cwd')); assert.match(says(v.render()), /didn't work: python is missing/); assert.ok(ui.find(v.render(), 's-s1')); assert.equal(ui.find(v.render(), 's-s2'), null)
  res = { code: 0, stdout: '{"hits":[]}' }; v.run(cx); await cx.settle(); assert.match(says(v.render()), /No messages match/); v.space = 's2'; v.run(cx); await cx.settle(); assert.equal(v.space, 'all'); assert.ok(!args.at(-1).includes('--cwd'))
  const members = () => [{ address: 'tm', state: 'live', labels: { team: 'a', 'chatdeck.name': 'dev' } }, { address: 'x', state: 'finished', labels: { team: 'a' } }]; host({ ...base, terminals: members, readTextFile: async (p) => (/sessions\/tm\.json/.test(p) ? '{"session_id":"s-dev"}' : null) })
  await v.go({ session: 's-dev', cwd: '/w' }); assert.ok(!ran.some((a) => a[0] === 'tab.new')); assert.equal(sh['chatdeck.cur'], 'tm'); await v.go({ session: 'ended', cwd: '/w' }); assert.ok(ran.some((a) => a[0] === 'tab.new' && a[1].argv.includes('ended')))
})
await t('the status bar popup copies a team member\'s branch and sends /compact once', async () => {
  const { Pop } = await ui.load('pop.js'), cx = mkCx(); let n = 0; host({ exec: async () => { n++; return { code: 0, stdout: '{}' } } }); const v = Object.assign(Object.create(Pop.prototype), { p: { kind: 'branch', addr: 't' }, data: { b: { workspace: { git_branch: 'work/dev' } } } })
  assert.match(says(v.render(cx)), /work\/dev/); click(v.render(cx), 'copyb', cx); assert.equal(cx.clip, 'work/dev'); assert.equal(v.done, 'Copied.'); v.data = {}; cx.clip = 'mine'; click(v.render(cx), 'copyb', cx); assert.equal(cx.clip, 'mine', 'the clipboard is left alone'); assert.match(v.done, /No branch/)
  v.done = null; v.act('/compact', 'Sent.', cx); v.act('/compact', 'Sent.', cx); await cx.settle(); assert.equal(n, 1); v.act('/compact', 'Sent.', cx); await cx.settle(); assert.equal(n, 2)
})
await t('what came of a tool\'s action is on its own card, and a failure is not green', async () => {
  const app = mkdtempSync(join(tmpdir(), 'uitools-')), src = readFileSync(new URL('../mods/chatdeck/lib/tools.js', import.meta.url), 'utf8'), fn = /function actionsEl\([\s\S]*?\n\}\n/.exec(src)[0]; let ok = false; const { div } = await import('gpui-kit'), { h_flex, v_flex } = G
  const actionsEl = new Function('v_flex', 'h_flex', 'div', 'btn', 'runToolAction', fn + 'return actionsEl')(v_flex, h_flex, div, M.btn, async () => (ran++, { ok, output: 'boom' })), part = {}, cx = mkCx(), tool = (id) => ({ id, actions: [{ i: 0, label: 'Go' }] }); let ran = 0
  click(actionsEl(T, part, tool('one')), 'ta-one:0', cx); click(actionsEl(T, part, tool('one')), 'ta-one:0', cx); await cx.settle(); assert.equal(ran, 1); const one = actionsEl(T, part, tool('one')); assert.match(says(one), /Failed: boom/); assert.ok(ui.has(one, (n) => ui.calls(n, 'text_color').some((a) => a[0] === '#blocked'))); assert.doesNotMatch(says(actionsEl(T, part, tool('two'))), /Failed/)
  ok = true; click(actionsEl(T, part, tool('one')), 'ta-one:0', cx); await cx.settle(); assert.match(says(actionsEl(T, part, tool('one'))), /Done/); assert.ok(app)
})
await t('a rename, a billing project or a delete that fails keeps the menu open with the reason', async () => {
  const { RowMenu } = await ui.load('rowmenu.js'), cx = mkCx(); let closed = 0, code = 1; const h = () => host({ exec: async () => ({ code, stdout: '', stderr: 'team: no such team' }) }); h()
  const mk = (o) => Object.assign(Object.create(RowMenu.prototype), { p: { kind: 'team', team: 'a', name: 'A' }, projects: { teams: {}, spaces: {}, convos: {} }, nameIn: box('B'), close: () => closed++, ...o })
  let r = mk({ renaming: true }); click(r.render(cx), 'rn-yes', cx); await wait(); assert.equal(closed, 0); assert.match(says(r.render(cx)), /Not saved: no such team/); assert.equal(r.nameIn.v, 'B'); r.billing = true; r.saveErr = null; click(r.render(cx), 'bl-yes', cx); await wait(); assert.equal(closed, 0); assert.match(says(r.render(cx)), /Not saved/)
  code = 0; click(r.render(cx), 'bl-yes', cx); await wait(); assert.equal(closed, 1); r.billing = false; click(r.render(cx), 'rn-yes', cx); await wait(); assert.equal(closed, 2)
  code = 1; r = mk({ p: { kind: 'past', item: { session: 's', path: '/p' } }, ask: 'delete' }); click(r.render(cx), 'rm-yes', cx); await cx.settle(); assert.equal(closed, 2); assert.match(says(r.render(cx)), /Not deleted/); code = 0; click(r.render(cx), 'rm-yes', cx); await cx.settle(); assert.equal(closed, 3)
})
await t('the sidebar says why the Chatdeck team did not start, and keeps Update now after a failed update', async () => {
  const { Rail } = await ui.load('rail.js'), cx = mkCx(), sh = {}; let out = { code: 1, stdout: '{"error":"No Chatdeck repository found."}' }; host({ shared: sh, exec: async () => out, layout: () => null }); const v = Object.assign(Object.create(Rail.prototype), { attI: 0, teams: [], watched: {}, last: {}, hist: [], histOpen: {}, dev: true, loadTeams() {} })
  click(v.render(cx), 'new-system', cx); await cx.settle(); assert.match(says(v.render(cx)), /Not started: No Chatdeck repository/); out = { code: 0, stdout: '{"team":"chatdeck"}' }; click(v.render(cx), 'new-system', cx); await cx.settle(); assert.equal(v.sysErr, null); assert.equal(sh['chatdeck.team'], 'chatdeck')
  v.upd = { newer: true, latest: '2.0', current: '1.0' }; v.updOpen = true; out = { code: 0, stdout: '{"ok":false,"error":"no network"}' }; click(v.render(cx), 'upd-go', cx); await cx.settle(); assert.match(says(v.render(cx)), /Update failed: no network/); out = { code: 0, stdout: '{"ok":true,"installed":"2.0"}' }; click(v.render(cx), 'upd-go', cx); await cx.settle(); assert.match(says(v.render(cx)), /Updated to 2.0/); assert.doesNotMatch(says(v.render(cx)), /failed/)
})
await t('a new command never replaces another, any name works, and Save twice saves one', async () => {
  const C = await ui.load('cmds.js'), w = makeWorld(); host({ exec: async (_n, a) => { const r = spawnSync('node', [join(BIN, 'commandsio.mjs'), ...a.slice(1)], { encoding: 'utf8', env: w.env }); return { code: r.status, stdout: r.stdout } } }); const v = { input: box(), chips: [] }, cx = mkCx()
  const saved = () => JSON.parse(spawnSync('node', [join(BIN, 'commandsio.mjs'), 'list'], { encoding: 'utf8', env: w.env }).stdout).filter((c) => !c.builtin).map((c) => c.id).sort(), add = async (name, twice) => { v.cmdModal = { kind: 'manage' }; click(C.cmdModalView(T, v), 'mg-new', cx); const f = v.cmdModal.f; f.name.v = name; f.text.v = 'text'; const tree = C.cmdModalView(T, v); click(tree, 'cf-save', cx); if (twice) click(tree, 'cf-save', cx); for (let i = 0; i < 40 && v.cmdModal.kind === 'form'; i++) await wait(50); assert.equal(v.cmdModal.kind, 'manage', f.err) }
  await add('My review'); await add('my review!', true); await add('検査'); await wait(200); assert.deepEqual(saved(), ['command', 'my-review', 'my-review-2'])
  const mine = JSON.parse(spawnSync('node', [join(BIN, 'commandsio.mjs'), 'list'], { encoding: 'utf8', env: w.env }).stdout).find((c) => c.id === 'my-review'); v.cmds = [mine]; click(C.cmdModalView(T, v), 'mge-my-review', cx); v.cmdModal.f.text.v = 'changed'; click(C.cmdModalView(T, v), 'cf-save', cx); await wait(400); assert.deepEqual(saved(), ['command', 'my-review', 'my-review-2'], 'an edit stays the same command')
})
await t('two quick clicks on + count twice, in order', async () => {
  const { Dev } = await ui.load('dev.js'), cx = mkCx(), ran = []; let now = 3, slow = 20; const data = () => ({ auto: true, repo: 'r', status: {}, items: {}, branches: [], runs: [], config: { max_per_day: now } })
  host({ exec: async (_n, a) => { if (a[1] === 'set') { const n = Number(a[2].split('=')[1]); await wait(slow); slow = 0; ran.push(n); now = n; return { stdout: 'Set.' } } return { stdout: JSON.stringify(data()) } } }); const v = Object.assign(Object.create(Dev.prototype), { sec: 'heal', data: { heal: data() }, busy: {}, input: box() })
  const plus = () => { const tree = v.healSec(T, v.data.heal).map((x) => ui.find(x, 'hs-max_per_day1')).find(Boolean); ui.calls(tree, 'on_click')[0][0]({}, cx) }; plus(); plus(); await cx.settle(); assert.deepEqual(ran, [4, 5]); assert.equal(v.data.heal.config.max_per_day, 5); assert.equal(v.busy.heal, false); plus(); await cx.settle(); assert.equal(now, 6)
})
await t('a notification says an answer was given only when the key was taken, and opens a team member\'s chat', async () => {
  const { default: Toast } = await ui.load(join('..', '..', 'chatdeck-toast', 'main.js')), scr = '────────────\n Bash command\n   ls\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n', cx = mkCx(); let key = async () => ({ code: 1 }); const sh = {}, ran = []
  host({ shared: sh, hc: async (a) => (a[0] === 'read' ? { code: 0, stdout: scr } : key()), run: (...a) => ran.push(a[1]?.child), closeOverlay() {}, layout: () => null, terminals: () => [{ address: 't', state: 'live', labels: { team: 'a' } }] }); const v = Object.assign(Object.create(Toast.prototype), { addr: 't', p: {}, dialog: M.parseDialog(scr), done: null, reply: box() })
  for (const bad of [key, async () => { throw new Error('gone') }]) { key = bad; v.answer(v.dialog.options[0], cx); await cx.settle(); assert.equal(v.done, null); assert.match(says(v.render(cx)), /Not answered/) } key = async () => ({ code: 0 }); v.answer(v.dialog.options[0], cx); await cx.settle(); assert.equal(v.done, 'Yes'); assert.equal(v.err, null)
  v.done = null; click(v.render(cx), 'open', cx); assert.equal(sh['chatdeck.cur'], 't'); assert.ok(ran.includes('convo'))
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
