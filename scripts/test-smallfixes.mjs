#!/usr/bin/env node
// Smaller things that were wrong: chats that start with a large screenshot were missing from the sidebar, checks looked stale after a commit, "team why --request
// A1" found nothing, a manifest with an object for a list ended the reader, scripts started through a link printed nothing, a lead started again had no watchdog,
// and a board that can't be read was shown as an empty one.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, mkdirSync, mkdtempSync, symlinkSync, appendFileSync, chmodSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
import { stubUi } from './lib-stubui.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

await t('a chat that starts with a large screenshot is listed, by its text or as "Image"', async () => {
  const { history } = await import('../mods/chatdeck/bin/history.mjs'), d = mkdtempSync(join(tmpdir(), 'hist-')), cache = join(d, 'cache.json')
  const user = (content) => JSON.stringify({ type: 'user', sessionId: 's', cwd: '/w', timestamp: '2026-12-01T00:00:00Z', message: { content } }) + '\n', shot = { type: 'image', source: { type: 'base64', data: 'A'.repeat(3e6) } }
  writeFileSync(join(d, 'a.jsonl'), user([shot, { type: 'text', text: 'Why is this button blue?' }]) + user('later'.repeat(200000))); writeFileSync(join(d, 'b.jsonl'), user([shot])); writeFileSync(join(d, 'c.jsonl'), user([{ type: 'image' }]))
  writeFileSync(join(d, 'none.jsonl'), JSON.stringify({ type: 'system', x: 'y'.repeat(400000) }) + '\n')
  const of = () => Object.fromEntries(history({ dirs: [d], cache }).items.map((x) => [x.path.split('/').pop(), x.first])), want = { 'a.jsonl': 'Why is this button blue?', 'b.jsonl': 'Image', 'c.jsonl': 'Image' }
  assert.deepEqual(of(), want); appendFileSync(join(d, 'a.jsonl'), user('more')); assert.deepEqual(of(), want, 'and still after it grew')
  const c = JSON.parse(readFileSync(cache, 'utf8')); for (const k of Object.keys(c)) { c[k].first = null; delete c[k].early; delete c[k].image } writeFileSync(cache, JSON.stringify(c)); assert.deepEqual(of(), want, 'with a cache from before')
})
await t('a check stays fresh when what it checked is committed, and not when a file changes', async () => {
  const E = await import('../mods/chatdeck/bin/evidence.mjs'), dir = mkdtempSync(join(tmpdir(), 'tree-')), g = (...a) => { const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr) }, put = (f, c) => writeFileSync(join(dir, f), c), fp = () => E.treeFingerprint(dir)
  g('init', '-q'); put('a', '1\n'); put('gone', 'x\n'); assert.match(fp(), /^[0-9a-f]{16}$/, 'before the first commit'); g('add', '-A'); g('commit', '-qm', '0'); const clean = fp()
  put('a', '2\n'); put('é new.txt', 'n\n'); rmSync(join(dir, 'gone')); symlinkSync('a', join(dir, 'link')); put('run.sh', '#!/bin/sh\n'); chmodSync(join(dir, 'run.sh'), 0o755); const checked = fp(); assert.notEqual(checked, clean)
  g('add', '-A'); assert.equal(fp(), checked, 'staged'); g('commit', '-qm', '1'); assert.equal(fp(), checked, 'committed'); mkdirSync(join(dir, 'sub')); assert.equal(E.treeFingerprint(join(dir, 'sub')), checked, 'from a folder inside')
  put('a', '3\n'); assert.notEqual(fp(), checked); put('a', '2\n'); assert.equal(fp(), checked); chmodSync(join(dir, 'a'), 0o755); assert.notEqual(fp(), checked, 'made executable')
})
await t('a manifest with an object where a list belongs is refused, not a crash', async () => {
  const { validateManifest } = await import('../mods/chatdeck/bin/toolkit.mjs'), r = validateManifest({ id: 'a', title: 'A', status: 's.json', state: {}, actions: { label: 'x' }, sections: 'no' })
  assert.equal(r.ok, false); for (const k of ['state', 'actions', 'sections']) assert.match(r.errors.join('|'), new RegExp(k + ' must be a list')); assert.equal(validateManifest({ id: 'a', title: 'A', status: 's.json' }).ok, true)
})
await t('scripts work when started through a link to the mod', () => {
  const w = makeWorld(), link = join(w.home, 'linked'); symlinkSync(BIN, link)
  for (const f of ['commandsio.mjs', 'devinfo.mjs', 'running.mjs']) { const r = spawnSync('node', [join(link, f)], { encoding: 'utf8', env: w.env, cwd: w.home }); assert.ok(r.stdout.trim().length > 1, f + ': ' + r.stderr) }
})
await t('team why --request A1 finds the work of the tasks filed for that request, on the board or archived', async () => {
  const P = await import('../mods/chatdeck/bin/provdb.mjs'), W = await import('../mods/chatdeck/bin/provwhy.mjs'), T = await import('../mods/chatdeck/bin/teamkit.mjs')
  const db = P.openDb ? P.openDb() : P.open(); P.upsertSession(db, { id: 's1', team: 'tm', member: 'dev', started: '2026-12-01T00:00:00Z' })
  for (const [i, task] of ['T1', 'T2', 'T3'].entries()) { P.addToolCall(db, { id: 'c' + i, session: 's1', request: null, task, at: '2026-12-01T00:0' + i + ':00Z', tool: 'Edit' }); P.addHunk(db, { tool_call: 'c' + i, file: 'f' + i, old_start: 1, old_lines: 0, new_start: 1, new_lines: 1, old_text: '', new_text: 'x' }) }
  mkdirSync(T.teamFile('tm', ''), { recursive: true }); writeFileSync(T.teamFile('tm', 'board.json'), JSON.stringify({ tasks: [{ id: 'T1', request: 'A1' }, { id: 'T3', request: 'A2' }] })); writeFileSync(T.teamFile('tm', 'board-archive.jsonl'), JSON.stringify({ id: 'T2', request: 'A1' }) + '\n')
  assert.deepEqual(W.whyBy('request', 'a1', { team: 'tm' }).changes.map((c) => c.call).sort(), ['c0', 'c1']); assert.equal(W.whyBy('request', 'A9', { team: 'tm' }).changes.length, 0)
})
await t('a board that can\'t be read is said by the commands that show it, and Coordination says so too', async () => {
  const w = makeWorld(); w.addMember('lead', { role: 'lead' }); assert.equal(w.team('board').status, 0, 'no board yet is an empty one'); writeFileSync(join(w.dir, 'board.json'), '{"tasks": [')
  for (const a of [['board'], ['task', 'show', 'T1'], ['waiting']]) { const r = w.team(...a); assert.notEqual(r.status, 0, a.join(' ')); assert.match(r.stderr, /task board can't be read.*board\.json/s) }
  assert.equal(w.team('ls').status, 0, 'the rest still works')
  const ui = await stubUi(), { Coord } = await ui.load('coord.js'); ui.host.set({ shared: {}, terminals: () => [], spaces: () => [] })
  const v = Object.create(Coord.prototype); Object.assign(v, { teamId: () => 'a', board: { tasks: [] }, boardBad: true, requests: [], qPick: {}, changed: {}, taskIn: { value: () => '' } }); assert.match(ui.texts(v.boardView(new Proxy({}, { get: (_t, k) => '#' + String(k) }), [])).out.join('|'), /task board can't be read/)
})
await t('a lead started again gets its watchdog', () => {
  const w = makeWorld(), env = { ...w.env }; delete env.CHATDECK_NO_WATCHDOG; writeFileSync(join(w.dir, 'team.json'), JSON.stringify({ id: w.teamId, name: 'x', goal: 'g', cwd: w.home }))
  const r = spawnSync('node', [join(BIN, 'team.mjs'), 'relead', '--team', w.teamId], { encoding: 'utf8', env, cwd: w.home }); assert.equal(r.status, 0, r.stderr); assert.ok(w.callArgs().some((c) => c[0] === 'run' && c.some((x) => /watchdog\.mjs$/.test(x))), JSON.stringify(w.callArgs().map((c) => c.slice(0, 4))))
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
