#!/usr/bin/env node
// T82: after Coordination switches team, nothing read for the other team is offered or shown: the Resume members list is empty until the log
// of the shown team has loaded, a read that finishes after the switch is dropped (and the new team is read again), and the modal resumes
// the team it was opened for. Runs lib/coord.js with the stubbed element builder (lib-stubui.mjs) against real team folders in a temp app home.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stubUi } from './lib-stubui.mjs'
const app = mkdtempSync(join(tmpdir(), 'coordsw-'))
const team = (id, log) => { const d = join(app, 'chatdeck-data', 'teams', id); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'team.json'), JSON.stringify({ id, name: id })); writeFileSync(join(d, 'log.jsonl'), log.map((e) => JSON.stringify({ t: '2026-12-14T10:00:00Z', ...e })).join('\n') + '\n'); writeFileSync(join(d, 'board.json'), JSON.stringify({ tasks: [{ id: id + '-T', title: 'task of ' + id, status: 'doing', owner: 'x' }] })) }
const st = (to) => ({ kind: 'start', from: 'lead', to, address: 't-' + to, role: 'implementer' })
team('chatdeck', [st('resume-work'), { kind: 'stop', from: 'lead', to: 'resume-work' }, st('lead')])
team('live', [st('security'), st('lead')])
const ui = await stubUi()
let shown = 'live', hook = null
const live = (name) => ({ name, address: 't-live-' + name, state: 'live', status: 'idle', labels: { team: 'live', 'chatdeck.name': name, role: name === 'lead' ? 'lead' : 'implementer' } })
ui.host.set({
  appHome: () => app, home: () => app, shared: { get 'chatdeck.team'() { return shown }, 'chatdeck.mode': 'coord' }, checking: () => false,
  terminals: () => [live('lead')], readTextFile: async (p) => { if (hook && p.endsWith('aw/projects.json')) { const h = hook; hook = null; h() } return readFile(p, 'utf8') }, exec: async () => ({ code: 1, stdout: '', stderr: '' }), helperJob: async () => '{}',
})
const { Coord } = await ui.load('coord.js')
const pending = []
const cx = { spawn: (fn) => { const p = Promise.resolve().then(() => fn(cx)); pending.push(p); return p }, notify() {}, timer: { every() {}, after() {} } }
const settle = async () => { while (pending.length) await pending.shift() }
const view = () => { const v = Object.create(Coord.prototype); Object.assign(v, { teams: [], log: [], board: { tasks: [] }, dataTeam: null, watched: {}, loading: false, running: {}, ctxOf: {}, kits: {} }); v.members = () => [live('lead')]; v.syncChat = () => {}; return v }
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const ms = [live('lead')]

await t('with the shown team loaded, its ended members are offered; the other team\'s are not', async () => {
  shown = 'live'; const v = view(); v.load(cx); await settle()
  assert.equal(v.dataTeam, 'live'); assert.deepEqual(v.resumable(ms), ['security'])
})
await t('right after a switch the log is still the other team\'s: nothing is offered until the new team has loaded', async () => {
  shown = 'live'; const v = view(); v.load(cx); await settle()
  shown = 'chatdeck'   // switched; the read for it has not run
  assert.deepEqual(v.resumable(ms), [], 'live\'s log must not offer members for chatdeck'); assert.equal(v.stoppedNames(ms).size, 0)
  v.load(cx); await settle(); assert.equal(v.dataTeam, 'chatdeck'); assert.deepEqual(v.resumable(ms), ['resume-work'])
  assert.equal(v.board.tasks[0].id, 'chatdeck-T', 'the board is the new team\'s too')
})
await t('a read that finishes after the switch is dropped, and the team now shown is read again', async () => {
  shown = 'live'; const v = view(); v.teams = []
  let first = true; hook = () => { if (first) { first = false; shown = 'chatdeck' } }   // the person switches while the read for "live" runs
  v.load(cx); await settle()
  assert.equal(v.dataTeam, 'chatdeck', 'ended with the shown team\'s data, not live\'s'); assert.equal(v.board.tasks[0].id, 'chatdeck-T'); assert.ok(!v.log.some((e) => e.to === 'security'), 'no entry of the other team')
  assert.deepEqual(v.resumable(ms), ['resume-work'])
})
await t('the Resume modal resumes the team it was opened for, and forgetting data closes it', async () => {
  shown = 'chatdeck'; const v = view(); v.load(cx); await settle()
  let got = null; v.resume = (_cx, names, tm) => { got = { names, tm } }
  v.openResume(ms, cx); assert.equal(v.resumeModal.team, 'chatdeck'); assert.deepEqual(v.resumeModal.names, ['resume-work']); assert.equal(v.resumeModal.sel.size, 0, 'a stopped one is not ticked')
  shown = 'live'; v.forgetData(); assert.equal(v.resumeModal, null); assert.deepEqual(v.log, [])
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
