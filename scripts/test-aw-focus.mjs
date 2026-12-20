#!/usr/bin/env node
// The mod's side of the ActivityWatch feed (mods/chatdeck/lib/aw.js), with Herdr stubbed (lib-stubui.mjs): which thing has the focus,
// the window title, and the focus file. The rule that matters: time in a plain shell tab must not be billed to the conversation that
// was picked earlier in another tab. Runs under a temporary app home; nothing is sent anywhere.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stubUi } from './lib-stubui.mjs'

const app = mkdtempSync(join(tmpdir(), 'awfocus-'))
const data = join(app, 'chatdeck-data'), awdir = join(data, 'aw')
mkdirSync(join(data, 'sessions'), { recursive: true }); mkdirSync(join(data, 'teams', 'tm'), { recursive: true }); mkdirSync(awdir, { recursive: true })
writeFileSync(join(data, 'teams', 'tm', 'team.json'), JSON.stringify({ id: 'tm', name: 'Team Name' }))
writeFileSync(join(data, 'sessions', 't1.json'), JSON.stringify({ session_id: 'sess-1' }))
writeFileSync(join(data, 'sessions', 't9.json'), JSON.stringify({ session_id: 'sess-9' }))
const cfg = (o) => writeFileSync(join(awdir, 'config.json'), JSON.stringify(o))
const proj = (o) => writeFileSync(join(awdir, 'projects.json'), JSON.stringify(o))

const ui = await stubUi()
const shared = { 'chatdeck.mode': 'convo', 'chatdeck.cur': 't1' }
let win = { active: true, visible: true, platform: 'macos' }
let activeTab = 'tab1'
const spaces = () => [{ id: 's1', name: 'Work', folder: '/w', branch: 'main', active: true, tabs: [{ id: 'tab1', active: activeTab === 'tab1' }, { id: 'tab2', active: activeTab === 'tab2' }] }]
const panes = () => [
  { pane: 'p1', terminal: 't1', tab: 'tab1', cwd: '/w/a', branch: 'feat/a', focused: true, title: 'x', name: 'Fix login', program: { agent: true, key: 'claude', name: 'Claude' } },
  { pane: 'p2', terminal: 't2', tab: 'tab2', cwd: '/w/shell', branch: 'other', focused: true, title: 'zsh', name: null, program: null },
]
const terminals = () => [{ address: 't1', state: 'live', labels: {}, foreground: { name: 'claude' } }, { address: 't2', state: 'live', labels: {}, foreground: { name: 'zsh' } },
  { address: 't9', state: 'live', labels: { team: 'tm', role: 'implementer', 'chatdeck.name': 'builder' }, foreground: { name: 'claude' }, cwd: '/w/member' }]
let hostWrite = 'ok', hostWrites = 0
const writeTextFile = async (path, text, expected) => {
  if (hostWrite === 'fail') throw new Error('host write refused')
  if (hostWrite === 'hang') return new Promise(() => {})
  const cur = existsSync(path) ? readFileSync(path, 'utf8') : null
  if (cur !== expected) throw new Error('stale snapshot') // as the host: replaced only if it still matches what was read
  writeFileSync(path, text); hostWrites++
}
ui.host.set({ writeTextFile, appHome: () => app, home: () => app, shared, checking: () => false, window: () => win, spaces, panes, terminals, agents: () => [], layout: () => ({ id: 'root', children: [] }),
  readTextFile: async (p) => readFile(p, 'utf8') })
const A = await ui.load('aw.js')
const poll = async () => { await A.awPoll() }
const cx = { notify() { cx.n = (cx.n || 0) + 1 } }

let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { process.stderr.write('FAIL ' + name + '\n' + (e.stack || e) + '\n'); process.exitCode = 1 } }

await t('off by default: no title of its own, and nothing is written however long it runs', async () => {
  cfg({}); await poll()
  assert.equal(A.awTitle(), null)
  for (let i = 0; i < 3; i++) { A.awTick(cx); await new Promise((r) => setTimeout(r, 20)) }
  assert.ok(!existsSync(join(awdir, 'focus.json')))
})
await t('a conversation in the shown tab: its tab, space, branch and session; the project is the space\'s name until one is set', async () => {
  cfg({ enabled: true }); proj({}); await poll()
  const f = A.focusState()
  assert.equal(f.kind, 'convo'); assert.equal(f.address, 't1'); assert.equal(f.space, 'Work'); assert.equal(f.branch, 'feat/a'); assert.equal(f.folder, '/w/a'); assert.equal(f.session, 'sess-1')
  assert.equal(f.active, true)
  assert.equal(A.awTitle(), 'Fix login · Work · feat/a · Herdr') // the project (Work) is the same word as the space: shown once
})
await t('a billing project on the space, then an override on the conversation, show in the title', async () => {
  proj({ spaces: { s1: { project: 'Acme portal', name: 'Work', folder: '/w' } } }); await poll()
  assert.equal(A.awTitle(), 'Fix login · Work · feat/a · Acme portal · Herdr')
  proj({ spaces: { s1: { project: 'Acme portal' } }, convos: { 'sess-1': 'One-off' } }); await poll()
  assert.equal(A.awTitle(), 'Fix login · Work · feat/a · One-off · Herdr')
})
await t('a plain shell tab in front is never billed to the conversation picked earlier in another tab', async () => {
  activeTab = 'tab2'; await poll()
  const f = A.focusState()
  assert.equal(f.kind, 'tab'); assert.equal(f.address, null); assert.equal(f.session, null); assert.equal(f.conversation, null); assert.equal(f.folder, '/w/shell'); assert.equal(f.branch, 'other')
  assert.equal(A.awTitle(), 'Work · other · Acme portal · Herdr')
  activeTab = 'tab1'
})
await t('Coordination: the team, and its billing project (its own name until set)', async () => {
  shared['chatdeck.mode'] = 'coord'; shared['chatdeck.team'] = 'tm'; proj({}); await poll()
  const f = A.focusState()
  assert.equal(f.kind, 'coord'); assert.equal(f.team, 'tm'); assert.equal(f.teamName, 'Team Name'); assert.equal(f.spaceId, null)
  assert.equal(A.awTitle(), 'Coordination · Team Name · Herdr')
  proj({ teams: { tm: 'Client B' } }); await poll()
  assert.equal(A.awTitle(), 'Coordination · Team Name · Client B · Herdr')
})
await t('Coordination with no team chosen bills the team it shows (the first), not Unassigned', async () => {
  const { mkdirSync: mk, writeFileSync: wf } = await import('node:fs')
  mk(join(data, 'teams', 'aaa'), { recursive: true }); wf(join(data, 'teams', 'aaa', 'team.json'), JSON.stringify({ id: 'aaa', name: 'First Team' }))
  shared['chatdeck.mode'] = 'coord'; delete shared['chatdeck.team']; proj({ teams: { aaa: 'Client A' } }); await poll()
  let f = A.focusState()
  assert.equal(f.team, 'aaa'); assert.equal(f.teamName, 'First Team'); assert.equal(A.awTitle(), 'Coordination · First Team · Client A · Herdr')
  shared['chatdeck.team'] = 'gone'; await poll(); assert.equal(A.focusState().team, 'aaa') // a team that no longer exists: also the first, as Coord.teamId does
  shared['chatdeck.team'] = 'tm'; await poll(); assert.equal(A.focusState().team, 'tm')
  const { rmSync } = await import('node:fs'); rmSync(join(data, 'teams', 'aaa'), { recursive: true }); proj({ teams: { tm: 'Client B' } }); await poll()
})
await t('a team member opened full screen: its team and session, the team\'s project', async () => {
  shared['chatdeck.mode'] = 'convo'; shared['chatdeck.cur'] = 't9'; await poll()
  const f = A.focusState()
  assert.equal(f.kind, 'member'); assert.equal(f.team, 'tm'); assert.equal(f.session, 'sess-9'); assert.equal(f.address, 't9')
  assert.match(A.awTitle(), /Client B/)
  shared['chatdeck.cur'] = 't1'
})
await t('the window not in front, or hidden, says so (the daemon then sends nothing)', async () => {
  await poll()
  win = { active: false, visible: true, platform: 'macos' }; assert.equal(A.focusState().active, false)
  win = { active: true, visible: false, platform: 'macos' }; assert.equal(A.focusState().visible, false)
  win = { active: true, visible: true, platform: 'macos' }
})
await t('on: the focus file is written once, again only on a change or after 15 s; names are left out unless titles is on', async () => {
  shared['chatdeck.mode'] = 'convo'; proj({ spaces: { s1: { project: 'Acme portal' } } }); cfg({ enabled: true }); await poll()
  const file = join(awdir, 'focus.json'), wait = () => new Promise((r) => setTimeout(r, 40))
  A.awTick(cx); await wait()
  const a = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(a.kind, 'convo'); assert.equal(a.session, 'sess-1'); assert.equal(a.conversation, null); assert.equal(a.active, true); assert.ok(a.beat > 1e9)
  writeFileSync(file, '{"kept":true}'); A.awTick(cx); await wait()
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).kept, true, 'unchanged focus must not rewrite the file before the 15 s beat')
  activeTab = 'tab2'; A.awTick(cx); await wait()
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).kind, 'tab')
  activeTab = 'tab1'; cfg({ enabled: true, titles: true }); await poll(); A.awTick(cx); await wait()
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).conversation, 'Fix login')
})
await t('the focus file goes through the host\'s own write, is ASCII only and leaves no temp file', async () => {
  const { readdirSync } = await import('node:fs')
  assert.ok(hostWrites >= 2, 'host writes: ' + hostWrites)
  assert.ok(!/[^\x00-\x7f]/.test(readFileSync(join(awdir, 'focus.json'), 'utf8')))
  assert.ok(!readdirSync(awdir).some((n) => n.endsWith('.tmp')))
})
await t('the host cannot write (or the first write fails): plain fs still writes it, and a retry follows at once', async () => {
  hostWrite = 'fail'; rmSync(join(awdir, 'focus.json')); activeTab = 'tab2'; A.awTick(cx); await new Promise((r) => setTimeout(r, 60))
  assert.equal(JSON.parse(readFileSync(join(awdir, 'focus.json'), 'utf8')).kind, 'tab')
  hostWrite = 'ok'; activeTab = 'tab1'
})
await t('a write that never finishes does not stop the feed for good', async () => {
  hostWrite = 'hang'; activeTab = 'tab2'; A.awTick(cx); activeTab = 'tab1'; hostWrite = 'ok'
  const real = Date.now; Date.now = () => real() + 11000
  try { A.awTick(cx); await new Promise((r) => setTimeout(r, 60)) } finally { Date.now = real }
  assert.equal(JSON.parse(readFileSync(join(awdir, 'focus.json'), 'utf8')).kind, 'convo')
})
await t('the host cannot tell whether Herdr is in front: taken as in front; only an explicit false (or hidden) counts as away', async () => {
  win = null; assert.equal(A.focusState().active, true); assert.equal(A.focusState().visible, true)
  win = { platform: 'macos' }; assert.equal(A.focusState().active, true)
  win = { active: false, visible: true }; assert.equal(A.focusState().active, false)
  win = { active: true, visible: true, platform: 'macos' }
})
await t('T150: every change of active / visible / kind is traced in aw/trace.jsonl (changes only, with the host\'s raw answer)', async () => {
  cfg({ enabled: true }); await poll(); activeTab = 'tab1'
  const file = join(awdir, 'trace.jsonl'), wait = () => new Promise((r) => setTimeout(r, 60)), rows = () => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [])
  A.awTick(cx); await wait(); const n0 = rows().length; assert.ok(n0 >= 1)
  A.awTick(cx); await wait(); assert.equal(rows().length, n0) // nothing changed: nothing added
  win = { active: false, visible: true, platform: 'macos' }; A.awTick(cx); await wait()
  win = { active: true, visible: true, platform: 'macos' }; A.awTick(cx); await wait()
  const r = rows(); assert.equal(r.length, n0 + 2); assert.equal(r[r.length - 2].active, false); assert.equal(r[r.length - 1].active, true); assert.match(r[r.length - 2].raw, /"active":false/)
})
await t('T150: a restart keeps the trace history and marks its own first line "start"', async () => {
  const { copyFileSync, unlinkSync } = await import('node:fs'), { dirname } = await import('node:path'), { fileURLToPath } = await import('node:url')
  const lib = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'lib'), copy = join(lib, 'aw-restart-test.js')
  const file = join(awdir, 'trace.jsonl'), wait = () => new Promise((r) => setTimeout(r, 80)), before = readFileSync(file, 'utf8').trim().split('\n').length
  copyFileSync(join(lib, 'aw.js'), copy)
  try { const B = await ui.load('aw-restart-test.js'); cfg({ enabled: true }); await B.awPoll(); win = { active: false, visible: true, platform: 'macos' }; B.awTick(cx); await wait() } finally { unlinkSync(copy); win = { active: true, visible: true, platform: 'macos' } }
  const rows = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(rows.length, before + 1); assert.equal(rows[rows.length - 1].ev, 'start'); assert.equal(rows[rows.length - 1].active, false)
})
await t('a header redraw is asked for when a tab switch changes the title, not otherwise', async () => {
  cfg({ enabled: true }); await poll(); activeTab = 'tab1'
  A.awTick(cx); const n0 = cx.n || 0
  A.awTick(cx); assert.equal(cx.n || 0, n0)
  activeTab = 'tab2'; A.awTick(cx); assert.equal(cx.n, n0 + 1)
  activeTab = 'tab1'
})
process.stdout.write('aw-focus: ' + passed + ' passed' + (process.exitCode ? ', some FAILED' : '') + '\n')
