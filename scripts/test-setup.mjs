#!/usr/bin/env node
// The quick start: bin/setup.mjs changes only what it says, backs up first and never touches a file it can't read; lib/setup.js and lib/awake.js draw.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stubUi } from './lib-stubui.mjs'
import * as su from '../mods/chatdeck/bin/setup.mjs'
const ui = await stubUi()
import { systemOf, guideFor, SYSTEMS } from '../mods/chatdeck/bin/systems.mjs'
const { Setup, need, offerSetup, checklist } = await ui.load('setup.js'), { Awake, powerRows, sleepWarning } = await ui.load('awake.js')
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const fresh = () => { const d = mkdtempSync(join(tmpdir(), 'chatdeck-setup-')); return { app: d, data: join(d, 'data'), keys: join(d, 'keys.json'), settings: join(d, 'claude', 'settings.json') } }
const j = (p) => JSON.parse(readFileSync(p, 'utf8'))

await t('its keys are the ones in keys.json', () => assert.deepEqual({ [su.SECTION]: su.KEYS }, JSON.parse(readFileSync(new URL('../keys.json', import.meta.url), 'utf8'))))
await t('keys: made when there is no file, and a second time changes nothing', () => { const p = fresh(); assert.equal(su.addKeys(p).backup, null); assert.deepEqual(j(p.keys)[su.SECTION], su.KEYS); assert.equal(su.addKeys(p).same, true) })
await t('keys: everything else stays, a key of yours wins, and the old file is kept', () => {
  const p = fresh(), old = { global: { a: 'b' }, [su.SECTION]: { 'ctrl-alt-1': 'mine' } }
  writeFileSync(p.keys, '\uFEFF' + JSON.stringify(old)); const r = su.addKeys(p), now = j(p.keys)
  assert.deepEqual(now.global, old.global); assert.equal(now[su.SECTION]['ctrl-alt-1'], 'mine'); assert.equal(now[su.SECTION]['ctrl-shift-k'], 'chatdeck.search')
  assert.ok(readFileSync(r.backup, 'utf8').includes('"mine"')); assert.deepEqual(su.keysState(now), { missing: [], other: ['ctrl-alt-1'] })
})
await t('a file with a mistake in it is never changed', () => {
  const p = fresh(); writeFileSync(p.keys, '{ "a": 1, }'); assert.equal(su.addKeys(p).ok, false); assert.equal(readFileSync(p.keys, 'utf8'), '{ "a": 1, }')
  const q = { ...p, settings: p.keys }; assert.equal(su.connectBar(q, true).ok, false); assert.equal(readFileSync(p.keys, 'utf8'), '{ "a": 1, }'); assert.equal(existsSync(p.data), false)
})
await t('status bar: connects, keeps other settings, and is seen as connected', () => {
  const p = fresh(); assert.equal(su.connectBar(p).ok, true); assert.deepEqual(su.barState(j(p.settings)), { bar: 'on' })
  const q = fresh(); q.settings = join(q.app, 's.json'); writeFileSync(q.settings, '{"model":"x"}'); su.connectBar(q); assert.equal(j(q.settings).model, 'x')
})
await t('status bar: yours is replaced only when asked', () => {
  const p = fresh(); p.settings = join(p.app, 's.json'); const mine = '{"statusLine":{"type":"command","command":"my-bar"}}'; writeFileSync(p.settings, mine)
  const r = su.connectBar(p); assert.equal(r.ok, false); assert.equal(r.other, 'my-bar'); assert.equal(readFileSync(p.settings, 'utf8'), mine)
  const r2 = su.connectBar(p, true); assert.equal(readFileSync(r2.backup, 'utf8'), mine); assert.equal(su.barState(j(p.settings)).bar, 'on'); assert.equal(readdirSync(p.app).filter((f) => f.endsWith('.tmp')).length, 0)
})
await t('the command on Windows and elsewhere', () => {
  assert.equal(su.barCommand('C:\\h\\herdr-app', 'win32'), 'node "C:/h/herdr-app/mods/chatdeck/bin/statusline.mjs"')
  assert.equal(su.barCommand('/h/herdr-app', 'darwin'), 'bash "/h/herdr-app/mods/chatdeck/bin/chatdeck-hook" statusline')
})
const ready = { node: '22.1', git: '2.4', claude: '2.1', system: 'win32', keys: { missing: [], other: [] }, bar: 'on' }, keysMissing = { missing: ['a'], other: [] }
await t('what is still open; a status line of your own is not', () => {
  assert.equal(need.check(null), true); assert.equal(need.check({ ...ready, node: '16.20' }), true); assert.equal(need.check({ ...ready, claude: null }), true); assert.equal(need.check(ready), false)
  for (const x of [{ keys: keysMissing }, { keys: { error: 'x' } }, { bar: 'none' }, { bar: 'error' }]) assert.equal(need.connect({ ...ready, ...x }), true); assert.equal(need.connect(ready), false); assert.equal(need.connect({ ...ready, bar: 'other' }), false)
})
await t('connect: both at once, a status line of yours stays, and one that fails does not stop the other', () => {
  let p = fresh(); assert.equal(su.connect(p).ok, true); assert.deepEqual(j(p.keys)[su.SECTION], su.KEYS); assert.equal(su.barState(j(p.settings)).bar, 'on')
  p = fresh(); mkdirSync(join(p.app, 'claude')); writeFileSync(p.settings, '{"statusLine":{"type":"command","command":"mine"}}'); assert.equal(su.connect(p).ok, true); assert.equal(su.barState(j(p.settings)).command, 'mine'); assert.ok(existsSync(p.keys))
  p = fresh(); writeFileSync(p.keys, '{oops'); const r = su.connect(p); assert.equal(r.ok, false); assert.match(r.error, /keys\.json/); assert.equal(readFileSync(p.keys, 'utf8'), '{oops'); assert.equal(su.barState(j(p.settings)).bar, 'on')
})
// The one screen, in each state.
let calls, shared, st
const cx = { notify() {}, sleep: async () => {}, spawn(f) { return (this.last = f(this)) }, stop_propagation() {}, write_to_clipboard(x) { calls.push(['copied', x]) }, open_url(x) { calls.push(['url', x]) } }
const host = (o = {}) => { shared = {}; calls = []; ui.host.set({ shared, setShared(k, v) { shared[k] = v }, window: () => ({ platform: 'windows' }), spaces: [], appHome: () => '/a', openOverlay: (x) => { calls.push(['open', x.props.part]); return 'o' }, closeOverlay: () => { calls.push(['close']) }, pickFolder: async () => '/p', run: async (...a) => { calls.push(['run', ...a]) },
  exec: async (_n, a) => { calls.push(a.slice(1)); if (a[1] === 'connect') st = { ...st, keys: ready.keys, bar: 'on' }; return { stdout: a[1] === 'status' ? JSON.stringify(st) : '{"ok":true}' } }, ...o }) }
const view = (s, o = {}) => { st = s; return Object.assign(Object.create(Setup.prototype), { p: { overlay: 'o' }, st: s, busy: false, msg: null, tried: false, ...o }) }
const look = (v) => { const tree = v.render(), x = ui.texts(tree); assert.deepEqual(x.bad, []); return { text: x.out.join('\n'), on: (id) => Boolean(ui.find(tree, id)), press: async (id) => { cx.last = null; ui.calls(ui.find(tree, id), 'on_click')[0][0]({}, cx); await cx.last } } }
await t('the detected system is taken: no question, its own words, and links to the guides for the others', async () => {
  for (const [platform, name, own, others] of [['windows', 'Windows', /install\.ps1[\s\S]*/, ['darwin', 'linux']], ['macos', 'Mac', /install\.sh \| bash/, ['win32', 'linux']], ['linux', 'Linux', /install\.sh \| bash/, ['win32', 'darwin']]]) {
    host({ window: () => ({ platform }) }); const s = look(view({ ...ready, claude: null, system: undefined })); assert.match(s.text, own); assert.match(s.text, new RegExp('Set up for ' + name + '\\.')); assert.ok(!s.on('su-guide-' + systemOf(platform)))
    for (const id of others) { await s.press('su-guide-' + id); assert.deepEqual(calls.at(-1), ['url', guideFor(id)]) }
    assert.match(look(view(undefined, { busy: true })).text, new RegExp('Set up for ' + name)) // at once, before anything was looked up
  }
  assert.deepEqual(['macos', 'windows', 'linux', 'freebsd', undefined, 'darwin'].map(systemOf), ['darwin', 'win32', 'linux', 'linux', 'linux', 'darwin'])
  const guide = readFileSync(new URL('../docs/GETTING-STARTED.md', import.meta.url), 'utf8'); for (const id of Object.keys(SYSTEMS)) assert.ok(guide.split('\n').some((l) => l.startsWith('## ') && l.slice(3).toLowerCase().replace(/ /g, '-') === guideFor(id).split('#')[1]), id)
})
await t('the list: a check mark for what is there, a cross for what is not, and neither for what isn\'t known', () => {
  const marks = (s) => checklist(s).map((r) => (r.ok === true ? 'y' : r.ok === false ? 'x' : '-')).join(''); assert.deepEqual(checklist(ready).map((r) => r.name), ['Node.js', 'Git', 'Claude Code', 'Keys', 'Status bar'])
  assert.equal(marks(ready), 'yyyyy'); assert.equal(marks(null), 'x----'); assert.equal(marks({ ...ready, node: '16.1' }), 'xyyyy'); assert.equal(marks({ ...ready, git: null, claude: null }), 'yxxyy'); assert.equal(marks({ ...ready, keys: keysMissing, bar: 'none' }), 'yyyxx'); assert.equal(marks({ ...ready, keys: { error: 'x' }, bar: 'error' }), 'yyyxx'); assert.equal(marks({ ...ready, bar: 'other' }), 'yyyy-')
  host(); const s = look(view({ ...ready, git: null })); assert.match(s.text, /winget install Git\.Git/); assert.ok(s.on('su-start'), 'the chat works without Git')
})
await t('how to get what is missing is shown, and Start waits for what the chat needs', async () => {
  host(); let s = look(view(null)); assert.match(s.text, /Node\.js[\s\S]*winget install OpenJS/); assert.ok(s.on('su-again') && !s.on('su-start') && !/claude\.ai/.test(s.text))
  s = look(view({ ...ready, node: '16.1' })); assert.match(s.text, /too old/); assert.ok(s.on('su-again')); s = look(view({ ...ready, claude: null })); assert.ok(!/OpenJS/.test(s.text) && s.on('su-again') && !s.on('su-start')); await s.press('su-copy-claude'); assert.deepEqual(calls, [['copied', 'irm https://claude.ai/install.ps1 | iex']])
  s = look(view(ready)); assert.match(s.text, /Installed \(22\.1\)/); assert.ok(!s.on('su-copy-git') && s.on('su-start') && !s.on('su-again') && !s.on('su-replace')); s = look(view({ ...ready, bar: 'other', command: 'mine' })); assert.match(s.text, /it stays[\s\S]*mine/); assert.ok(s.on('su-replace') && s.on('su-start'))
})
await t('the key for a command is shown as the person has it', async () => {
  const { shortcutOf } = await ui.load('common.js'), has = (keys) => { host({ keys: () => keys }); return shortcutOf('app.palette') }
  assert.equal(has([{ section: 'x', keys: 'f1', action: 'app.palette' }, { section: 'global', keys: 'ctrl-shift-p', action: 'app.palette' }]), 'Ctrl+Shift+P'); assert.equal(has([{ section: 'global', keys: 'cmd-shift-p', action: 'app.palette' }]), 'Cmd+Shift+P'); assert.equal(has([]), null); assert.equal(has(undefined), null)
})
await t('Start connects, asks for a folder and opens the first conversation', async () => {
  host(); await look(view({ ...ready, keys: keysMissing, bar: 'none' })).press('su-start')
  assert.deepEqual(calls, [['connect'], ['status'], ['run', 'space.new', { folder: '/p' }], ['run', 'tab.new', { argv: ['claude'], focus: true }], ['close']]); assert.equal(shared['chatdeck.setupLeft'], false)
  host({ spaces: [{ id: 's', active: true }] }); await look(view(ready)).press('su-start'); assert.deepEqual(calls, [['run', 'tab.new', { space: 's', argv: ['claude'], focus: true }], ['close']])
  host({ pickFolder: async () => null }); await look(view(ready)).press('su-start'); assert.deepEqual(calls, [])
})
await t('what can\'t be connected is said once, and the next press starts anyway', async () => {
  const bad = { ...ready, keys: { error: 'has a mistake in it' } }; host({ spaces: [{ id: 's', active: true }], exec: async (_n, a) => { calls.push(a.slice(1)); return { stdout: a[1] === 'status' ? JSON.stringify(bad) : '{"ok":false,"error":"keys.json has a mistake in it"}' } } })
  const v = view(bad); await look(v).press('su-start'); assert.ok(!calls.some((c) => c[0] === 'run')); assert.match(look(v).text, /Not done: keys\.json has a mistake[\s\S]*Start anyway/); await look(v).press('su-start'); assert.ok(calls.some((c) => c[1] === 'tab.new'))
})
await t('it opens by itself once, and only when something is open', async () => {
  for (const [s, open] of [[ready, false], [{ ...ready, bar: 'other' }, false], [{ ...ready, bar: 'none' }, true], [{ ...ready, git: null }, true]]) { host(); st = s; await offerSetup(); assert.equal(calls.some((c) => c[0] === 'open'), open); assert.equal(shared['chatdeck.setupLeft'], open); const n = calls.length; await offerSetup(); assert.equal(calls.length, n) }
})
const pc = (ac, dc) => 'GUID del plan: 381b4222 (Equilibrado)\r\n  Alias: SUB_SLEEP\r\n    M\u00ednimo: 0x00000000\r\n    M\u00e1ximo: 0xffffffff\r\n    Incremento: 0x00000001\r\n  CA actual: 0x' + ac.toString(16).padStart(8, '0') + '\r\n  CC actual: 0x' + dc.toString(16).padStart(8, '0') + '\r\n\r\n'
await t('the power times: read in any language, plugged in, and only asked on Windows', () => {
  assert.equal(su.pluggedIn(pc(1800, 600)), 1800); assert.equal(su.pluggedIn(pc(0, 600)), 0); for (const x of [null, '', 'Invalid Parameters']) assert.equal(su.pluggedIn(x), null)
  const asked = [], q = (g, n) => { asked.push(g + ' ' + n); return n === 'HIBERNATEIDLE' ? null : pc(n === 'VIDEOIDLE' ? 300 : 0, 60) }; assert.deepEqual(su.power('win32', q), { sleep: 0, hibernate: null, screen: 300 }); assert.equal(asked.length, 3); assert.equal(su.power('linux', q), null); assert.equal(asked.length, 3)
})
await t('a Mac and GNOME: only the times for plugged in, and nothing when they are not told', () => {
  const pm = 'Battery Power:\n Sleep On Power Button 1\n sleep                1\n displaysleep         2\nAC Power:\n Sleep On Power Button 1\n disksleep            10\n sleep                0 (sleep prevented by caffeinate)\n displaysleep         5\n'
  assert.deepEqual(su.macPower(pm), { sleep: 0, hibernate: null, screen: 300 }); assert.deepEqual(su.macPower('AC Power:\n sleep 15\n'), { sleep: 900, hibernate: null, screen: null }); assert.equal(su.macPower('Battery Power:\n sleep 1\n'), null); assert.equal(su.macPower(null), null)
  const g = (type, time, idle) => su.gnomePower((_s, k) => ({ 'sleep-inactive-ac-type': type, 'sleep-inactive-ac-timeout': time, 'idle-delay': idle })[k])
  assert.deepEqual(g("'suspend'\n", '900\n', 'uint32 300\n'), { sleep: 900, hibernate: null, screen: 300 }); assert.deepEqual(g("'nothing'\n", '900\n', 'uint32 0\n'), { sleep: 0, hibernate: null, screen: 0 }); assert.deepEqual(g(null, null, null), { sleep: null, hibernate: null, screen: null })
})
await t('keeping awake: says what is wrong, opens the settings, and each system gets its own words', () => {
  const say = (x) => { host({ exec: async (n, a) => { calls.push([n, ...a]); return { stdout: '' } } }); shared['chatdeck.power'] = x; const tree = Object.assign(Object.create(Awake.prototype), { p: { overlay: 'o' } }).render(), w = ui.texts(tree); assert.deepEqual(w.bad, []); return { text: w.out.join('\n'), on: Boolean(ui.find(tree, 'aw-open')), click: () => { ui.calls(ui.find(tree, 'aw-open'), 'on_click')[0][0]({}, cx); return calls.at(-1) } } }
  const p = { sleep: 1800, hibernate: 10800, screen: 0 }, bad = say({ system: 'win32', power: p }); assert.match(bad.text, /Goes to sleep after 30 minutes[\s\S]*Hibernates after 3 hours[\s\S]*Never turns off/); assert.ok(powerRows(p).every((r) => !r[0])); assert.deepEqual(bad.click(), ['explorer', 'ms-settings:powersleep'])
  const good = say({ system: 'win32', power: { sleep: 0, hibernate: 0, screen: 300 } }); assert.match(good.text, /Never, while plugged in[\s\S]*Turns off after 5 minutes/); assert.ok(!good.on); assert.match(say({ system: 'win32', power: null }).text, /Power & battery/); assert.ok(say(null).on)
  const mac = say({ system: 'darwin', power: { sleep: 60, hibernate: null, screen: 600 } }); assert.match(mac.text, /Goes to sleep after 1 minute[\s\S]*Lock Screen/); assert.deepEqual(mac.click(), ['open', '-b', 'com.apple.systempreferences'])
  assert.deepEqual(say({ system: 'linux', gnome: true, power: null }).click(), ['gnome-control-center', 'power']); assert.ok(!say({ system: 'linux', gnome: false, power: null }).on)
  assert.match(sleepWarning(p), /sleep after 30 minutes/); assert.match(sleepWarning({ sleep: 0, hibernate: 10800 }), /hibernates after 3 hours/); for (const x of [null, undefined, { sleep: 0, hibernate: 0 }, { sleep: null, hibernate: null }]) assert.equal(sleepWarning(x), null)
})
await t('the Night Shift form warns when the computer would sleep, and leads to the settings', async () => {
  const { drawRules, drawSleep } = await ui.load("nightkit.js"), { div } = await import("gpui-kit"), { theme } = await import("herdr"), form = (power) => { host(); shared['chatdeck.power'] = power; const b = div(); const text = (x) => div().child(x); drawSleep(theme(), b, text); drawRules(theme(), b, text); return { b, text: ui.texts(b).out.join('\n') } }
  assert.match(form({ power: { sleep: 1800 } }).text, /^This computer goes to sleep after 30 minutes/); assert.match(form(null).text, /^Always off[\s\S]*plugged in and awake/); ui.calls(ui.find(form(null).b, 'ni-awake'), 'on_click')[0][0]({}, cx); assert.deepEqual(calls, [['open', 'awake']])
})
console.log('test-setup: ' + passed + ' passed')
