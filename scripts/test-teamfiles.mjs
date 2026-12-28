#!/usr/bin/env node
// Tests for the team files beside the board (questions, asks, FYIs, decisions...: changeTeamFile in bin/teamkit.mjs), for writeWhole, and for the weekly limit in the
// watchdog: several programs writing at once lose nothing, a file that can't be read is refused and left as it is, an answer is never replaced by the default.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync, readdirSync, symlinkSync, lstatSync, statSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
const kit = pathToFileURL(join(BIN, 'teamkit.mjs')).href, K = await import(kit), C = await import(pathToFileURL(join(BIN, 'closing.mjs')).href)
const dir = (id) => join(process.env.HERDR_APP_HOME, 'chatdeck-data', 'teams', id), read = (id, f) => JSON.parse(readFileSync(join(dir(id), f), 'utf8'))
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
async function atOnce(n, code) {
  const at = Date.now() + 1200
  return Promise.all(Array.from({ length: n }, (_, w) => new Promise((done, bad) => {
    const c = spawn('node', ['--input-type=module', '-e', `const K = await import(${JSON.stringify(kit)}); const w = ${w}; while (Date.now() < ${at}) {} ${code}`], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
    let err = ''; c.stderr.on('data', (d) => { err += d }); c.on('close', (x) => (x === 0 ? done() : bad(new Error(err))))
  })))
}
await t('questions, asks, requests, FYIs and decisions added at once are all there, each with its own id', async () => {
  mkdirSync(dir('many'), { recursive: true })
  await atOnce(4, `for (let i = 0; i < 10; i++) { K.addQuestion('many', { from: 'w' + w, text: 'q' + i + '?' }); K.addAsk('many', 'ask', 'w' + w); K.addRequest('many', { from: 'w' + w, text: 'r' }); K.addFyi('many', { to: 'lead', text: 'f' }); K.addDecision('many', { by: 'you', text: 'd' }) }`)
  for (const f of ['questions.json', 'asks.json', 'requests.json', 'decisions.json']) { const all = read('many', f); assert.equal(all.length, 40, f); assert.equal(new Set(all.map((x) => x.id)).size, 40, f) }
  assert.equal(read('many', 'fyi.json').length, 40); assert.deepEqual(readdirSync(dir('many')).filter((f) => /\.tmp$|board\.lock/.test(f)), [])
})
await t('settings of team.json changed at once all stay', async () => {
  mkdirSync(dir('set'), { recursive: true }); writeFileSync(join(dir('set'), 'team.json'), '{"id":"set"}')
  await atOnce(4, `for (let i = 0; i < 10; i++) K.setTeam('set', { ['w' + w + '_' + i]: 1 })`); assert.equal(Object.keys(read('set', 'team.json')).length, 41)
})
await t('a file that can not be read, or holds something else, is refused and left as it is', () => {
  mkdirSync(dir('bad'), { recursive: true }); const f = join(dir('bad'), 'questions.json')
  for (const text of ['[{"id":"Q1"', '{}']) { writeFileSync(f, text); assert.throws(() => K.addQuestion('bad', { from: 'x', text: 'q?' }), (e) => e.code === 'BOARD' && e.message.includes(f)); assert.equal(readFileSync(f, 'utf8'), text) }
  C.setKeep && assert.ok(C.dropKeep('bad', 'nobody') === null)
})
await t('writeWhole: a link stays a link, the permissions stay, no temp file is left', () => {
  const d = join(dir('w')); mkdirSync(d, { recursive: true }); const real = join(d, 'real.json'), link = join(d, 'link.json'); writeFileSync(real, '1'); chmodSync(real, 0o600); symlinkSync(real, link)
  K.writeWhole(link, '2'); assert.ok(lstatSync(link).isSymbolicLink()); assert.equal(readFileSync(real, 'utf8'), '2'); assert.equal(statSync(real).mode & 0o777, 0o600); assert.deepEqual(readdirSync(d).sort(), ['link.json', 'real.json'])
})
await t('the weekly limit: a member stopped on it, and a held command, wait for the week, not the 5-hour window', () => {
  const w = makeWorld(), sess = join(w.app, 'chatdeck-data', 'sessions'); mkdirSync(sess, { recursive: true }); const lead = w.addMember('lead', { role: 'lead' }), dev = w.addMember('dev'), sec = Math.floor(Date.now() / 1000)
  const now = new Date().toISOString(), put = (a, o) => writeFileSync(join(sess, a + '.json'), JSON.stringify({ at: now, ...o })), tp = join(w.home, 'tr.jsonl')
  writeFileSync(join(w.dir, 'board.json'), JSON.stringify({ nextId: 9, tasks: [{ id: 'T5', title: 'job', status: 'doing', owner: 'dev', progress: [{ at: now, done: 'half' }], created: now, updated: now, history: [] }] }))
  writeFileSync(join(w.dir, 'holds.json'), JSON.stringify([{ id: 'H1', status: 'held', at: now, after: new Date(Date.now() - 1000).toISOString(), args: ['ls'] }]))
  writeFileSync(tp, JSON.stringify({ type: 'assistant', uuid: 'u1', timestamp: now, isApiErrorMessage: true, message: { model: '<synthetic>', content: [{ type: 'text', text: "You've hit your weekly limit" }] } }) + '\n'); put(dev, { transcript_path: tp })
  const watch = (week) => { put(lead, { rate_limits: { five_hour: { used_percentage: 5, resets_at: sec + 3600 }, seven_day: { used_percentage: week, resets_at: sec + 3 * 86400 } } }); const r = spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env }); assert.equal(r.status, 0, r.stderr) }
  watch(100); watch(100); const S = JSON.parse(readFileSync(join(w.dir, 'watch-state.json'), 'utf8'))
  assert.ok(Date.parse(S.limitStopped.dev.until) > Date.now() + 2 * 86400000, JSON.stringify(S.limitStopped)); assert.equal(w.callArgs().filter((c) => c[0] === 'send' && c[1] === dev && /has reset/.test(c[2])).length, 0)
  assert.equal(JSON.parse(readFileSync(join(w.dir, 'holds.json'), 'utf8'))[0].status, 'held')
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
