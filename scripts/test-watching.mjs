#!/usr/bin/env node
// What the watchdog, the helper, the Dashboard and the updater got wrong: interrupted tasks of every team after a restart, which messages are usage limits,
// members told to carry on who already had, one log line said again at every look, members closed with work waiting, a caller that hangs up on the helper, a
// red watchdog with no team running, updates and "Reveal" outside Windows.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, existsSync, mkdirSync, readdirSync, statSync, mkdtempSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import net from 'node:net'
import { spawn, spawnSync } from 'node:child_process'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
import { stubUi } from './lib-stubui.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const iso = (ms = 0) => new Date(Date.now() + ms).toISOString(), sec = Math.floor(Date.now() / 1000)
function setup() {
  const w = makeWorld(), sess = join(w.app, 'chatdeck-data', 'sessions'); mkdirSync(sess, { recursive: true }); const lead = w.addMember('lead', { role: 'lead' }), dev = w.addMember('dev'), tp = join(w.home, 'dev.jsonl')
  const put = (a, o) => writeFileSync(join(sess, a + '.json'), JSON.stringify({ at: iso(), ...o })), stateFile = join(w.dir, 'watch-state.json')
  let n = 0
  const x = { w, lead, dev, S: () => JSON.parse(readFileSync(stateFile, 'utf8')), setS: (s) => writeFileSync(stateFile, JSON.stringify(s)),
    limits: (pct, inS = 3600) => put(lead, { rate_limits: { five_hour: { used_percentage: pct, resets_at: sec + inS } } }),
    says: (text, more = {}) => { writeFileSync(tp, JSON.stringify({ type: 'assistant', uuid: 'u' + ++n, timestamp: iso(1000), isApiErrorMessage: true, message: { model: '<synthetic>', content: [{ type: 'text', text }] }, ...more }) + '\n'); put(dev, { transcript_path: tp }) },
    board: (tasks, dir = w.dir) => writeFileSync(join(dir, 'board.json'), JSON.stringify({ nextId: 9, tasks: tasks.map((k) => ({ title: 'job', status: 'doing', owner: 'dev', created: iso(), updated: iso(), history: [], ...k })) })),
    watch: (...a) => { const r = spawnSync('node', [join(BIN, 'watchdog.mjs'), ...(a.length ? a : ['--team', w.teamId]), '--once'], { encoding: 'utf8', cwd: w.home, env: w.env }); assert.equal(r.status, 0, r.stderr); assert.doesNotMatch(r.stdout, /tick failed/) },
    sent: (to, re) => w.callArgs().filter((c) => c[0] === 'send' && c[1] === to && re.test(c[2])).length, said: (re) => w.log().filter((e) => re.test(e.text || '')).length }
  return x
}
const expire = (x) => { const s = x.S(); s.limitStopped.dev.until = iso(-1000); x.setS(s) }

await t('after a restart the interrupted tasks of every team are found, not only the first', () => {
  const x = setup(), d2 = join(x.w.app, 'chatdeck-data', 'teams', 'zeta'); mkdirSync(d2, { recursive: true }); writeFileSync(join(d2, 'team.json'), JSON.stringify({ id: 'zeta', name: 'z' }))
  const s = x.w.state(); s.terminals = s.terminals.filter((k) => k.address === x.lead); s.terminals.push({ address: 't90', name: 'zeta-lead', state: 'live', status: 'idle', labels: { team: 'zeta', role: 'lead', 'chatdeck.name': 'lead' } }); x.w.writeState(s)
  x.board([{ id: 'T1' }]); x.board([{ id: 'T2', owner: 'zed' }], d2); for (const d of [x.w.dir, d2]) writeFileSync(join(d, 'log.jsonl'), JSON.stringify({ t: iso(-9e5), kind: 'start', from: 'lead', to: d === d2 ? 'zed' : 'dev', address: 't50', role: 'implementer', life: 'worker' }) + '\n')
  x.watch('--all'); for (const d of [x.w.dir, d2]) assert.equal(Object.keys(JSON.parse(readFileSync(join(d, 'watch-state.json'), 'utf8')).interrupted).length, 1, d)
})
await t('only a usage limit counts as one; "No response requested." is no error', () => {
  const x = setup(); x.board([{ id: 'T5' }]); x.limits(10)
  for (const text of ['API Error: Claude Code is unable to respond to this request, which appears to violate our Usage Policy.', 'API Error: 400 input length and `max_tokens` exceed context limit: 199000 + 20000 > 200000']) { x.says(text); x.watch(); assert.deepEqual(x.S().limitStopped, {}, text); assert.ok(x.S().errRetry.dev, text) }
  for (const text of ["You've hit your usage limit · resets 3pm", "You've hit your weekly limit · resets Dec 30", 'Claude AI usage limit reached|1766000000', '5-hour limit reached ∙ resets 3pm', "You've hit your limit · resets 5am"]) { x.setS({ ...x.S(), limitStopped: {}, errRetry: {} }); x.says(text); x.watch(); assert.ok(x.S().limitStopped.dev, text) }
  const y = setup(); y.board([{ id: 'T5' }]); y.says('No response requested.', { isApiErrorMessage: undefined }); y.watch(); assert.ok(!(y.S().errRetry || {}).dev); assert.deepEqual(y.S().limitStopped, {})
})
await t('a member that worked again before the reset is not told to carry on', () => {
  const x = setup(); x.board([{ id: 'T5' }]); x.limits(50); x.says("You've hit your usage limit"); x.watch(); assert.ok(x.S().limitStopped.dev)
  x.says('All finished.', { isApiErrorMessage: undefined, timestamp: iso(5000), message: { model: 'claude-sonnet', content: [{ type: 'text', text: 'All finished.' }] } }); expire(x); x.watch(); assert.equal(x.sent(x.dev, /limit has reset/), 0); assert.deepEqual(x.S().limitStopped, {})
})
await t('a stop not resumed by itself is logged once and the lead is told once; one that is resumed is told once', () => {
  const x = setup(); x.board([{ id: 'T5' }]); x.limits(50); writeFileSync(join(x.w.dir, 'team.json'), JSON.stringify({ id: x.w.teamId, name: 'x', auto_resume: true }))
  x.says("You've hit your usage limit"); x.watch(); expire(x); for (let i = 0; i < 3; i++) x.watch()
  assert.equal(x.said(/not resumed by the watchdog/), 1); assert.equal(x.sent(x.lead, /dev stopped on a usage limit, which has reset/), 1); assert.equal(x.sent(x.dev, /limit has reset/), 0)
  const y = setup(); y.board([{ id: 'T5' }]); y.limits(50); y.says("You've hit your usage limit"); y.watch(); expire(y); for (let i = 0; i < 3; i++) y.watch(); assert.equal(y.sent(y.dev, /limit has reset/), 1)
  y.says("You've hit your usage limit"); y.watch(); assert.ok(y.S().limitStopped.dev, 'the next stop counts again')
})
await t('a member with its next task waiting in To do is kept', async () => {
  const C = await import('../mods/chatdeck/bin/closing.mjs'); assert.match(C.hardKeeps({ name: 'dev', tasks: [{ id: 'T7', owner: 'dev', status: 'todo' }] }).join(), /T7 in todo/); assert.deepEqual(C.hardKeeps({ name: 'dev', tasks: [{ id: 'T7', owner: 'qa', status: 'todo' }] }), [])
})
await t('a caller that hangs up in the middle does not end the helper', async () => {
  const w = makeWorld(), h = spawn('node', [join(BIN, 'helper.mjs'), '--child'], { env: w.env, cwd: w.home, stdio: ['ignore', 'pipe', 'pipe'] }); let text = '', err = ''; h.stdout.on('data', (d) => { text += d }); h.stderr.on('data', (d) => { err += d })
  try {
    const wait = async (f) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 100)) }
    await wait(() => /Listening on 127/.test(text)); const port = Number(/127\.0\.0\.1:(\d+)/.exec(text)?.[1]); assert.ok(port, text + err)
    const find = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? find(join(d, e.name)) : [join(d, e.name)])); let token = null
    for (const f of find(join(w.app, 'chatdeck-data')).filter((f) => f.endsWith('.json'))) { try { const j = JSON.parse(readFileSync(f, 'utf8')); if (j.token && j.port === port) token = j.token } catch {} }
    assert.ok(token, 'its token'); const c = net.connect(port, '127.0.0.1'); await new Promise((r) => c.on('connect', r)); c.write('POST /job HTTP/1.1\r\nhost: x\r\nx-chatdeck-token: ' + token + '\r\ncontent-length: 100\r\n\r\n{"jo'); await new Promise((r) => setTimeout(r, 200)); c.destroy(); await new Promise((r) => setTimeout(r, 500))
    const r = await fetch('http://127.0.0.1:' + port + '/nothing', { headers: { 'x-chatdeck-token': token } }); assert.equal(r.status, 404); assert.equal(h.exitCode, null, err)
  } finally { h.kill('SIGKILL') }
})
const ui = await stubUi()
await t('the watchdog is not shown as trouble when no team is running', async () => {
  const { healthCells } = await ui.load('dash.js'), now = Date.parse('2026-12-15T19:00:00Z'), at = '2026-12-15T18:00:00Z'
  assert.deepEqual(healthCells([], null, at, now, false).map((c) => [c.value, c.state]), [['no team running', 'off']]); assert.equal(healthCells([], null, at, now, true)[0].state, 'bad')
})
await t('open and reveal use what the system has', async () => {
  const { openCommand } = await ui.load('common.js')
  assert.deepEqual(openCommand('/a/b.txt', true, 'macos'), ['open', ['-R', '/a/b.txt']]); assert.deepEqual(openCommand('/a/b.txt', true, 'linux'), ['xdg-open', ['/a']]); assert.deepEqual(openCommand('/a/b', false, 'linux'), ['xdg-open', ['/a/b']])
  assert.deepEqual(openCommand('C:/a/b.txt', true, 'windows'), ['explorer', ['/select,C:\\a\\b.txt']]); assert.deepEqual(openCommand('C:/a', false, 'windows'), ['explorer', ['C:\\a']])
})
await t('an update replaces the files and keeps the old ones; one that fails halfway puts everything back; a release that lacks a part changes nothing', async () => {
  const { updateFiles, partsOf } = await import('../mods/chatdeck/bin/installfiles.mjs'), root = mkdtempSync(join(tmpdir(), 'update-')), src = join(root, 'src'), dirs = { app: join(root, 'app'), claude: join(root, 'claude'), bin: join(root, 'bin') }
  const parts = partsOf(src, dirs)
  const put = (path, run, v) => { if (run) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, v) } else { mkdirSync(path, { recursive: true }); writeFileSync(join(path, 'f'), v) } }, get = (p) => readFileSync(p.run ? p.to : join(p.to, 'f'), 'utf8')
  for (const p of parts) { put(p.from, p.run, 'new'); if (p.name !== 'team.cmd') put(p.to, p.run, 'old') } 
  let n = 0; const { renameSync } = await import('node:fs'), bad = updateFiles(src, dirs, { swap: (a, b) => { if (++n === 9) throw new Error('disk full'); renameSync(a, b) } })
  assert.equal(bad.ok, false); assert.match(bad.error, /disk full.*put back as they were/); for (const p of parts) if (p.name !== 'team.cmd') assert.equal(get(p), 'old', p.name)
  assert.ok(!existsSync(parts.at(-1).to)); assert.ok(!readdirSync(join(dirs.app, 'mods')).some((f) => /\.new-/.test(f)))
  const ok = updateFiles(src, dirs); assert.equal(ok.ok, true, ok.error); for (const p of parts) assert.equal(get(p), 'new', p.name); assert.equal(readFileSync(join(ok.backup, 'chatdeck', 'f'), 'utf8'), 'old'); assert.ok(statSync(join(dirs.bin, 'team')).mode & 0o100)
  const { rmSync } = await import('node:fs'); rmSync(parts[1].from, { recursive: true }); put(parts[0].from, false, 'newer'); const lacks = updateFiles(src, dirs); assert.match(lacks.error, /lacks chatdeck-toast; nothing was changed/); assert.equal(get(parts[0]), 'new')
})
await t('a folder that Windows says is in use: tried again, then what is in it is moved, and put back when something fails', async () => {
  const { updateFiles, partsOf, mover } = await import('../mods/chatdeck/bin/installfiles.mjs'), { renameSync } = await import('node:fs'), busy = () => Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
  const world = () => { const root = mkdtempSync(join(tmpdir(), 'busy-')), src = join(root, 'src'), dirs = { app: join(root, 'app'), claude: join(root, 'claude'), bin: join(root, 'bin') }, parts = partsOf(src, dirs)
    for (const [v, k] of [['new', 'from'], ['old', 'to']]) for (const p of parts) { const f = p.run ? p[k] : join(p[k], 'bin', 'f'); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, v); if (!p.run) writeFileSync(join(p[k], v), v) } return { src, dirs, at: parts[0].to } }
  const has = (d, v) => { assert.deepEqual(readdirSync(d).sort(), ['bin', v]); assert.equal(readFileSync(join(d, 'bin', 'f'), 'utf8'), v) }
  let w = world(), n = 0, r = updateFiles(w.src, w.dirs, { swap: mover({ rename: (a, b) => { if (a === w.at && ++n < 3) throw busy(); renameSync(a, b) } }) }); assert.equal(r.ok, true, r.error); assert.equal(n, 3); has(w.at, 'new'); has(join(r.backup, 'chatdeck'), 'old')
  const held = (more = () => false) => mover({ patience: 0, rename: (a, b) => { if (a === w.at || b === w.at || more(a)) throw busy(); renameSync(a, b) } })
  w = world(); r = updateFiles(w.src, w.dirs, { swap: held(), back: held() }); assert.equal(r.ok, true, r.error); has(w.at, 'new'); has(join(r.backup, 'chatdeck'), 'old')
  w = world(); r = updateFiles(w.src, w.dirs, { swap: held((a) => a === join(w.at, 'old')), back: held() }); assert.equal(r.ok, false); assert.match(r.error, /put back as they were/); has(w.at, 'old')
  w = world(); r = updateFiles(w.src, w.dirs, { swap: held((a) => a === join(w.dirs.bin, 'team')), back: held() }); assert.equal(r.ok, false); assert.match(r.error, /put back as they were/); has(w.at, 'old'); assert.ok(!readdirSync(join(w.dirs.app, 'mods')).some((f) => /\.new-/.test(f)))
})
await t('installfiles runs from a release folder as "Update now" starts it', () => {
  const home = mkdtempSync(join(tmpdir(), 'upd-home-')), r = spawnSync('node', [join(BIN, 'installfiles.mjs'), '--update', join(BIN, '..', '..', '..')], { encoding: 'utf8', env: { ...process.env, HOME: home, HERDR_APP_HOME: join(home, 'app') } })
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Chatdeck \d+\.\d+\.\d+ installed/); assert.ok(existsSync(join(home, 'app', 'mods', 'chatdeck', 'mod.json')) && existsSync(join(home, '.local', 'bin', 'team')))
})
await t('a "carry on" that can not be delivered does not use up the day', () => {
  const x = setup(); x.limits(50); writeFileSync(join(x.w.dir, 'team.json'), JSON.stringify({ id: x.w.teamId, name: 'x', auto_resume: true }))
  x.board([{ id: 'T5', progress: [{ at: iso(-6e4), done: 'half', next: 'rest' }] }]); x.says("You've hit your usage limit"); x.watch(); expire(x)
  x.w.env.FAKE_HC_FAIL = 'send'; for (let i = 0; i < 3; i++) x.watch(); assert.ok(!(x.S().autoResume || {}).n, JSON.stringify(x.S().autoResume)); assert.ok(x.S().limitStopped.dev, 'still tried')
  delete x.w.env.FAKE_HC_FAIL; x.watch(); assert.equal(x.S().autoResume.n, 1); assert.equal(x.said(/resume by watchdog: limit reset/), 1)
})
await t('"out of extra usage" is a usage limit too', () => {
  for (const text of ["You're out of extra usage · resets 3pm", 'Your limit will reset at 5pm']) { const x = setup(); x.board([{ id: 'T5' }]); x.limits(10); x.says(text); x.watch(); assert.ok(x.S().limitStopped.dev, text) }
})
await t('a damaged fyi.json does not keep relays from being settled', () => {
  const x = setup(); x.board([]); writeFileSync(join(x.w.dir, 'fyi.json'), '{oops'); writeFileSync(join(x.w.dir, 'log.jsonl'), JSON.stringify({ t: iso(-3 * 3600e3), kind: 'msg', from: 'dev', to: 'gone', text: 'which field?', route: { choice: 'lead' } }) + '\n')
  x.watch(); x.watch(); assert.equal(x.w.log().filter((e) => e.kind === 'relay' && e.relay === 'expired').length, 1); assert.equal(x.said(/relay check failed/), 0)
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
