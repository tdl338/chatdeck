#!/usr/bin/env node
// The billing-project controls (lib/rowmenu.js menus, lib/coord.js "more" panel) run the right command, and that command, run for real by
// team.mjs in a temporary app home, stores the project in aw/projects.json. Herdr is stubbed (lib-stubui.mjs); nothing leaves the sandbox.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { stubUi } from './lib-stubui.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const app = realpathSync(mkdtempSync(join(tmpdir(), 'awui-')))
mkdirSync(join(app, 'mods'), { recursive: true }); symlinkSync(join(ROOT, 'mods', 'chatdeck'), join(app, 'mods', 'chatdeck'))
const data = join(app, 'chatdeck-data')
mkdirSync(join(data, 'sessions'), { recursive: true }); mkdirSync(join(data, 'aw'), { recursive: true })
writeFileSync(join(data, 'sessions', 't1.json'), JSON.stringify({ session_id: 'sess-1' }))
writeFileSync(join(data, 'aw', 'projects.json'), JSON.stringify({ teams: { tm: 'Existing' }, spaces: {}, convos: {} }))

const ui = await stubUi()
const calls = []
let propsNow = {}
ui.host.set({ appHome: () => app, home: () => app, shared: {}, checking: () => false, props: () => propsNow,
  spaces: () => [{ id: 's1', name: 'Work', folder: '/w', tabs: [] }], readTextFile: async (p) => readFile(p, 'utf8'),
  exec: async (cmd, args) => { calls.push([cmd, ...args]); return { code: 0, stdout: '', stderr: '' } } })
const G = await import('gpui-base')
G.InputState.new = () => ({ on() {}, value: () => G.InputState.text, set_value() {}, focus() {} })
const { RowMenu } = await ui.load('rowmenu.js')
const { Coord } = await ui.load('coord.js')
const cx = { spawn: (fn) => Promise.resolve().then(() => fn(cx)), notify() {} }
const BIN = app + '/mods/chatdeck/bin'

let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { process.stderr.write('FAIL ' + name + '\n' + (e.stack || e) + '\n'); process.exitCode = 1 } }
const menu = async (p) => { propsNow = p; calls.length = 0; const m = Object.create(RowMenu.prototype); m.close = () => {}; m.init(null, cx); await new Promise((r) => setTimeout(r, 30)); return m }
// the real team.mjs, with the argv the UI ran, in the temporary home (as the person: no terminal of a team)
const realRun = (argv) => { const env = { ...process.env, HERDR_APP_HOME: app }; delete env.HC_TERMINAL_ID; return spawnSync(argv[0], argv.slice(1), { encoding: 'utf8', env }) }
const stored = () => JSON.parse(readFileSync(join(data, 'aw', 'projects.json'), 'utf8'))

await t('team menu: the current project shows, setting one runs team aw project set team <id> <name>', async () => {
  const m = await menu({ kind: 'team', team: 'tm', name: 'Team Name' })
  assert.equal(m.billingNow(), 'Existing')
  G.InputState.text = 'Acme portal'; m.setBilling()
  assert.deepEqual(calls[0], ['node', BIN + '/team.mjs', 'aw', 'project', 'set', 'team', 'tm', 'Acme portal'])
  const r = realRun(calls[0]); assert.equal(r.status, 0, r.stderr); assert.equal(stored().teams.tm, 'Acme portal')
})
await t('an empty value clears (team aw project clear), it does not set an empty name', async () => {
  const m = await menu({ kind: 'team', team: 'tm', name: 'Team Name' })
  G.InputState.text = '  '; m.setBilling()
  assert.deepEqual(calls[0], ['node', BIN + '/team.mjs', 'aw', 'project', 'clear', 'team', 'tm'])
  const r = realRun(calls[0]); assert.equal(r.status, 0, r.stderr); assert.equal(stored().teams.tm, undefined)
})
await t('space menu: id, name and folder go with it, so the space is found again after a restart', async () => {
  const m = await menu({ kind: 'space', space: 's1', name: 'Work' })
  G.InputState.text = 'Client work'; m.setBilling()
  assert.deepEqual(calls[0], ['node', BIN + '/team.mjs', 'aw', 'project', 'set', 'space', 's1', 'Client work', '--space-name', 'Work', '--folder', '/w'])
  const r = realRun(calls[0]); assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(stored().spaces.s1, { project: 'Client work', name: 'Work', folder: '/w' })
})
await t('a live conversation: keyed by its session id (from the status bridge), not its terminal address', async () => {
  const m = await menu({ kind: 'live', addr: 't1' })
  assert.equal(m.session, 'sess-1')
  G.InputState.text = 'One job'; m.setBilling()
  assert.deepEqual(calls[0], ['node', BIN + '/team.mjs', 'aw', 'project', 'set', 'convo', 'sess-1', 'One job'])
  const r = realRun(calls[0]); assert.equal(r.status, 0, r.stderr); assert.equal(stored().convos['sess-1'], 'One job')
  const again = await menu({ kind: 'live', addr: 't1' }); assert.equal(again.billingNow(), 'One job')
})
await t('an ended conversation: keyed by its session id too', async () => {
  const m = await menu({ kind: 'past', item: { session: 'sess-old' } })
  assert.equal(m.session, 'sess-old')
  G.InputState.text = 'Old job'; m.setBilling()
  assert.deepEqual(calls[0].slice(2), ['aw', 'project', 'set', 'convo', 'sess-old', 'Old job'])
})
await t('Coordination: saving runs team aw project set team <id> <name> --team <id>, and the shown value follows at once', async () => {
  const v = Object.create(Coord.prototype)
  Object.assign(v, { teams: [{ id: 'tm' }], billIn: { value: () => ' Client B ' }, billEdit: true, billing: '', load() {} })
  ui.host.set({ ...globalThis.__HOST, shared: { 'chatdeck.team': 'tm' } })
  calls.length = 0; v.saveBilling(cx); await new Promise((r) => setTimeout(r, 30))
  assert.deepEqual(calls[0].slice(0, 8), ['node', BIN + '/team.mjs', 'aw', 'project', 'set', 'team', 'tm', 'Client B'])
  assert.deepEqual(calls[0].slice(8, 10), ['--team', 'tm'])
  assert.equal(v.billing, 'Client B'); assert.equal(v.billEdit, false)
  const r = realRun(calls[0]); assert.equal(r.status, 0, r.stderr); assert.equal(stored().teams.tm, 'Client B') // the --team a team command adds is ignored
  v.billIn = { value: () => '' }; calls.length = 0; v.saveBilling(cx); await new Promise((r) => setTimeout(r, 30))
  assert.deepEqual(calls[0].slice(2, 7), ['aw', 'project', 'clear', 'team', 'tm'])
  assert.equal(realRun(calls[0]).status, 0); assert.equal(stored().teams.tm, undefined)
})
process.stdout.write('aw-ui: ' + passed + ' passed' + (process.exitCode ? ', some FAILED' : '') + '\n')
