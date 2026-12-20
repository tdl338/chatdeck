#!/usr/bin/env node
// T191: with no question open Coordination shows the Graph: the questions panel closes when its last question is answered, and arriving
// (first read, or the first after being away) with none open switches a saved Board tab to Graph. A tab clicked while on the screen stays.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { stubUi } from './lib-stubui.mjs'
const app = mkdtempSync(join(tmpdir(), 'coordg-'))
const d = join(app, 'chatdeck-data', 'teams', 'tm'); mkdirSync(d, { recursive: true })
writeFileSync(join(d, 'team.json'), JSON.stringify({ id: 'tm', name: 'tm' })); writeFileSync(join(d, 'log.jsonl'), '')
const setQ = (open) => writeFileSync(join(d, 'questions.json'), JSON.stringify(open ? [{ id: 'Q1', status: 'open', text: 'x' }] : [{ id: 'Q1', status: 'answered', text: 'x' }]))
const ui = await stubUi()
ui.host.set({ appHome: () => app, home: () => app, shared: { 'chatdeck.team': 'tm', 'chatdeck.mode': 'coord' }, checking: () => false, readTextFile: (p) => readFile(p, 'utf8'), terminals: () => [], exec: async () => ({ code: 1, stdout: '', stderr: '' }), helperJob: async () => '{}' })
const { Coord } = await ui.load('coord.js')
const pending = []
const cx = { spawn: (fn) => { const p = Promise.resolve().then(() => fn(cx)); pending.push(p); return p }, notify() {}, timer: { every() {}, after() {} } }
const settle = async () => { while (pending.length) await pending.shift() }
const view = (tab) => { const v = Object.create(Coord.prototype); Object.assign(v, { teams: [], log: [], board: { tasks: [] }, dataTeam: null, watched: {}, loading: false, running: {}, ctxOf: {}, kits: {}, questions: [], panel: null, tab }); v.members = () => []; v.syncChat = () => {}; return v }
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
await t('answering the last question closes the questions panel for the Graph', async () => {
  setQ(true); const v = view('board'); v.arrived = false; v.panel = 'questions'; v.load(cx); await settle()
  assert.equal(v.panel, 'questions'); assert.equal(v.tab, 'board')
  setQ(false); v.load(cx); await settle(); assert.equal(v.panel, null); assert.equal(v.tab, 'graph')
})
await t('arriving with no open question shows the Graph', async () => {
  setQ(false); const v = view('board'); v.load(cx); await settle(); assert.equal(v.tab, 'graph')
})
await t('coming back after being away shows the Graph; a tab clicked afterwards stays', async () => {
  setQ(false); const v = view('graph'); v.load(cx); await settle()
  v.tab = 'board'; v.load(cx); await settle(); assert.equal(v.tab, 'board', 'clicked while on the screen')
  v.arrived = true; v.load(cx); await settle(); assert.equal(v.tab, 'graph')
})
await t('arriving with a question open keeps today\'s tab and panel', async () => {
  setQ(true); const v = view('board'); v.panel = 'questions'; v.load(cx); await settle(); assert.equal(v.tab, 'board'); assert.equal(v.panel, 'questions')
})
console.log(passed + ' passed')
