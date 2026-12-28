#!/usr/bin/env node
// What the chat, Coordination, commands and search got wrong: Rewind picked another message that began the same way, a message to the lead that failed was
// lost, team commands ran in the wrong folder for the wrong team, words in quotes were split, an answer in the person's own words was refused, search missed
// quotes and took "app" for "app-old", "Open chat" left the Dashboard up, "after T2" with T2 done, and a renamed file that looked reverted.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
import { stubUi } from './lib-stubui.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const ui = await stubUi()
const mkCx = () => { const cx = { p: [], spawn: (f) => { cx.p.push(Promise.resolve().then(() => f(cx))) }, notify() {}, sleep: async () => {}, timer: { every() {}, after() {} } }; cx.settle = async () => { while (cx.p.length) await cx.p.shift() }; return cx }
const box = (v = '') => ({ v, value() { return this.v }, set_value(x) { this.v = x }, focus() {} })

// ---- rewind: a terminal with Claude Code's list, newest at the bottom, the marker moved by "up"
const { Chat } = await ui.load('chat.js')
async function rewind(msgs, i, { slow = 0, reload = false } = {}) {
  let at = msgs.length, picked = null, ups = 0
  let reads = 0; const list = [...msgs.map((m) => m.split('\n')[0].slice(0, 40)), '(current)'], calls = []
  ui.host.set({ shared: {}, checking: () => false, terminals: () => [], agents: () => [{ address: 't1', status: 'idle' }], exec: async () => ({ code: 0, stdout: "{}" }), hc: async (a) => {
    calls.push(a); if (a[0] === 'read' && reads++ < slow) return { code: 0, stdout: '❯ /rewind' }; if (a[0] === 'read') return { code: 0, stdout: picked === null ? list.map((l, k) => (k === at ? '❯ ' : '  ') + l).join('\n') : 'Picked' }
    if (a[0] === 'keys') { if (a[2] === 'up') { ups++; at = Math.max(0, at - 1) } if (a[2] === 'enter' && picked === null) picked = at } return { code: 0, stdout: '' } } })
  const items = msgs.map((text, k) => ({ k: 'user', id: 'm' + k, text })), v = Object.create(Chat.prototype), cx = mkCx(); Object.assign(v, { addr: 't1', data: { items }, status: () => 'idle' })
  if (reload) v.data = { items: items.map((x) => ({ ...x })) }
  v.rewind(items[i], 'both', null, cx); await cx.settle(); return { picked, ups, notice: v.notice }
}
await t('Rewind picks the message asked for when several begin the same way', async () => {
  const m = ['Please fix the login page of the shop', 'other', 'Please fix the login page of the blog', 'Why did you Please fix the login page of', 'continue', 'continue', 'last']
  assert.equal((await rewind(m, 0)).picked, 0); assert.equal((await rewind(m, 2)).picked, 2); assert.equal((await rewind(m, 4)).picked, 4); assert.equal((await rewind(m, 5)).picked, 5)
  assert.equal((await rewind(m, 0, { reload: true })).picked, 0, 'after the chat was read again'); assert.equal((await rewind(m, 0, { slow: 8 })).picked, 0, 'a list that opens slowly')
})
await t('a message that is not in the list: it stops at the top and says so', async () => {
  const m = ['a one', 'b two']; const v = await rewind([...m, 'gone'], 2); assert.equal(v.picked, 2)
  let ups = 0; ui.host.set({ shared: {}, terminals: () => [], agents: () => [], exec: async () => ({ code: 0, stdout: "{}" }), hc: async (a) => { if (a[2] === 'up') ups++; return { code: 0, stdout: '❯ something else' } } })
  const it = { k: 'user', text: 'missing' }, c = Object.create(Chat.prototype), cx = mkCx(); Object.assign(c, { addr: 't1', data: { items: [it] }, status: () => 'idle' }); c.rewind(it, 'both', null, cx); await cx.settle(); assert.match(c.notice.text, /Couldn't find/); assert.ok(ups < 5, ups + ' times up')
})

// ---- Coordination
const { Coord } = await ui.load('coord.js')
await t('a message to the lead that fails stays in the box, with the reason; one that is sent empties it', async () => {
  let code = 1, n = 0; ui.host.set({ shared: {}, appHome: () => '/x', terminals: () => [], exec: async () => { n++; return { code, stdout: '', stderr: 'team: no lead is running\n' } } })
  const v = Object.create(Coord.prototype), cx = mkCx(); Object.assign(v, { msgIn: box('do the thing'), teamId: () => 'a', load() {} })
  v.sendMsg(cx); v.sendMsg(cx); await cx.settle(); assert.equal(n, 1, 'Enter twice sends once'); assert.equal(v.msgIn.v, 'do the thing'); assert.match(v.sendErr.text, /Not sent: no lead is running/)
  code = 0; v.sendMsg(cx); await cx.settle(); assert.equal(v.msgIn.v, ''); assert.equal(v.sendErr, null)
  v.msgIn.v = 'one'; v.sendMsg(cx); v.msgIn.v = 'one and more'; await cx.settle(); assert.equal(v.msgIn.v, 'one and more', 'what was typed meanwhile is kept')
})
await t('a card is shown as waiting for T2 only while T2 is not done, also when T2 is a subtask', () => {
  ui.host.set({ shared: {}, terminals: () => [], spaces: () => [] })
  const words = (status) => { const v = Object.create(Coord.prototype), at = new Date().toISOString(), k = (id, o) => ({ id, title: id, status: 'todo', created: at, updated: at, history: [], ...o })
    Object.assign(v, { teamId: () => 'a', board: { tasks: [k('T1', { status: 'doing' }), k('T2', { parent: 'T1', status }), k('T3', { after: 'T2' }), k('T4', { after: 'T99' })] }, requests: [], qPick: {}, changed: {}, taskIn: box() }); return ui.texts(v.boardView(new Proxy({}, { get: (_t, k2) => '#' + String(k2) }), [])).out.join('|') }
  const n = (status, id) => words(status).split('|').filter((x) => x === 'after ' + id).length // the chip names the dependency always; the line where the age goes, only while it waits
  assert.equal(n('doing', 'T2'), 2); assert.equal(n('done', 'T2'), 1); assert.equal(n('done', 'T99'), 1, 'one that left the board was done')
})

// ---- commands
const C = await import('../mods/chatdeck/bin/commands.mjs')
await t('a command line reads back as the words it was written from', () => {
  for (const a of [['team', 'send', 'dev', 'fix the "big" one'], ['x', ''], ['x', "it's"], ['C:\\dir\\x', 'C:\\my dir\\'], ['a\\"b', '\\\\srv\\a b']]) assert.deepEqual(C.splitLine(C.commandLine(a)), a, C.commandLine(a))
  assert.deepEqual(C.splitLine(`git commit -m 'two words' --x="a b"  "C:\\Program Files\\n"`), ['git', 'commit', '-m', 'two words', '--x=a b', 'C:\\Program Files\\n']); assert.equal(C.splitLine('say "hello'), null)
})
await t('a team command runs in the chat\'s folder, for the chat\'s team, and shows that team', () => {
  const w = makeWorld(), io = (...a) => JSON.parse(spawnSync('node', [join(BIN, 'commandsio.mjs'), ...a], { encoding: 'utf8', env: w.env, cwd: w.home }).stdout), dir = realpathSync(mkdtempSync(join(tmpdir(), 'cmd-cwd-')))
  assert.equal(io('save', JSON.stringify({ id: 'where', name: 'Where', kind: 'team', argv: ['pwd'] })).ok, true); assert.equal(io('run', 'where', '--team', w.teamId, '--cwd', dir).output.trim(), dir)
  io('save', JSON.stringify({ id: 'brd', name: 'B', kind: 'team', argv: ['team', 'board'] })); assert.equal(io('plan', 'brd', '--team', w.teamId, '--cwd', dir).line, 'team --team ' + w.teamId + ' board')
  io('save', JSON.stringify({ id: 'brd2', name: 'B', kind: 'team', argv: ['team', 'board', '--team', 'other'] })); assert.equal(io('plan', 'brd2', '--team', w.teamId).line, 'team board --team other')
})
await t('picking a command asks for the terminal\'s team and removes the "/cd-" that was typed', async () => {
  const { runCmd } = await ui.load('cmds.js'), calls = []; ui.host.set({ shared: {}, appHome: () => '/x', terminals: () => [{ address: 't1', labels: { team: 'shop' } }], exec: async (_c, a) => { calls.push(a); return { code: 0, stdout: '{"ok":true,"line":"x"}' } } })
  const v = { addr: 't1', data: { cwd: '/w' }, chips: [], input: box('/cd-inst') }, cx = mkCx(); runCmd(v, { id: 'install', kind: 'team', name: 'I' }, cx); await new Promise((r) => setTimeout(r, 10))
  assert.equal(v.input.v, ''); assert.deepEqual(calls[0].slice(-4), ['--team', 'shop', '--cwd', '/w'])
  v.input.v = '/cd-ver'; runCmd(v, { id: 'verify', kind: 'prompt', text: 'Check it' }, cx); assert.equal(v.input.v, 'Check it'); v.input.v = 'draft'; runCmd(v, { id: 'verify', kind: 'prompt', text: 'Check it' }, cx); assert.equal(v.input.v, 'draft\nCheck it')
})

// ---- a checklist answered in words
await t('a checklist takes an answer in the person\'s own words, and still refuses a mistyped number', () => {
  const w = makeWorld(); w.addMember('lead', { role: 'lead' }); const f = join(w.dir, 'questions.json'), q = () => JSON.parse(readFileSync(f, 'utf8')).at(-1)
  writeFileSync(f, JSON.stringify([{ id: 'Q1', q: 'Which?', multi: true, options: ['1. A', '2. B'], status: 'open', from: 'lead', at: new Date().toISOString(), round: { topic: 'x', spec: 's', request: 'A1', items: [{ n: 1, title: 'A' }, { n: 2, title: 'B' }] } }]))
  assert.notEqual(w.team('answer', 'Q1', '1,7').status, 0); let r = w.team('answer', 'Q1', 'Not now, ask me again after the 2 releases'); assert.equal(r.status, 0, r.stderr); assert.equal(q().answer, 'Not now, ask me again after the 2 releases'); assert.ok(!existsSync(join(w.dir, 'board.json')), 'no tasks made')
  r = w.team('answer', 'Q1', '1'); assert.equal(r.status, 0, r.stderr); assert.equal(w.board().tasks.length, 1, 'the picks can still come'); assert.match(w.team('answer', 'Q1', '2').stderr, /already answered.*tasks exist/)
})

// ---- search
await t('search finds quotes, backslashes and `code`, and a folder is not one that begins the same', () => {
  const w = makeWorld(), d = join(w.home, '.claude', 'projects', 'p'); mkdirSync(d, { recursive: true })
  const log = (n, cwd, text) => writeFileSync(join(d, n + '.jsonl'), JSON.stringify({ type: 'user', cwd, sessionId: n, timestamp: '2026-12-01T00:00:00Z', message: { content: text } }) + '\n')
  log('a', '/w/app', 'He said "stop it" now'); log('b', '/w/app-old', 'look in C:\\temp\\x'); log('c', '/w/app/sub', 'run `npm test` first and stop')
  const find = (...a) => JSON.parse(spawnSync('node', [join(BIN, 'search.mjs'), ...a], { encoding: 'utf8', env: { ...w.env, HOME: w.home } }).stdout).hits.map((h) => h.session).sort()
  assert.deepEqual(find('said "stop'), ['a']); assert.deepEqual(find('C:\\temp'), ['b']); assert.deepEqual(find('`npm test`'), ['c']); assert.deepEqual(find('run npm test first'), ['c']); assert.deepEqual(find('o', '--cwd', '/w/app'), ['a', 'c']); assert.deepEqual(find('o', '--cwd', '/w/app/'), ['a', 'c'])
})
await t('a found conversation resumes in the space of its folder, the innermost one', async () => {
  const { Search } = await ui.load('search.js'); let ran = null
  ui.host.set({ shared: {}, agents: () => [], spaces: () => [{ id: 's1', folder: '/w/app' }, { id: 's2', folder: '/w' }, { id: 's3', folder: '/w/app/sub/' }], run: (...a) => { ran = a }, closeOverlay() {} })
  const v = Object.create(Search.prototype); v.p = {}; const at = async (cwd) => { ran = null; await v.go({ cwd, session: 'x' }); return ran[1].space ?? ran[0] }
  assert.equal(await at('/w/app-old'), 's2'); assert.equal(await at('/w/app'), 's1'); assert.equal(await at('/w/app/sub/z'), 's3'); assert.equal(await at('/else'), 'space.new')
})
await t('"Open chat" in a notification leaves the Dashboard', async () => {
  const { default: Toast } = await import('../mods/chatdeck-toast/main.js')
  const ran = []; const open = (active) => { ran.length = 0; ui.host.set({ shared: {}, setShared() {}, agents: () => [{ address: 't1' }], layout: () => ({ children: [{ id: 'right', active }] }), run: (...a) => ran.push(a[1]?.child), closeOverlay() {} })
    const v = Object.create(Toast.prototype); Object.assign(v, { p: { action: { args: { terminal: 't1' } } }, addr: 't1', dialog: null, done: null }); ui.calls(v.render(mkCx()), 'on_click')[0][0]({}, mkCx()); return [...ran] }
  assert.deepEqual(open('dash'), ['work', 'convo']); assert.deepEqual(open('work'), ['convo'])
})

// ---- a renamed file is not a revert
await t('work in a file that was renamed later, or has a name like "é b.txt", still stands', async () => {
  const { netStands } = await import('../mods/chatdeck/bin/stages.mjs'), dir = mkdtempSync(join(tmpdir(), 'stands-'))
  const g = (...a) => { const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim() }
  g('init', '-q'); writeFileSync(join(dir, 'x'), 'x\n'); g('add', '-A'); g('commit', '-qm', '0'); g('config', 'diff.mnemonicPrefix', 'true')
  const lines = Array.from({ length: 12 }, (_, i) => 'a meaningful line ' + i).join('\n') + '\n'; writeFileSync(join(dir, 'old.txt'), lines); g('add', '-A'); g('commit', '-qm', '1'); const one = g('rev-parse', 'HEAD')
  g('mv', 'old.txt', 'new.txt'); g('commit', '-qm', '2'); assert.deepEqual(netStands(dir, { done: { commit: one } }, 'HEAD'), { stands: true, kept: 12, total: 12 })
  writeFileSync(join(dir, 'é b.txt'), 'another meaningful line\n'); g('add', '-A'); g('commit', '-qm', '3'); const three = g('rev-parse', 'HEAD'); assert.equal(netStands(dir, { done: { commit: three } }, 'HEAD').kept, 1)
  g('rm', '-q', 'new.txt'); g('commit', '-qm', '4'); assert.equal(netStands(dir, { done: { commit: one } }, 'HEAD').stands, false, 'a real removal is still seen')
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
