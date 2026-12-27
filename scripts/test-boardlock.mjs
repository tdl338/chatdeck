#!/usr/bin/env node
// Tests for changing the task board (withBoardLock, boardToChange, removeTask, claimNext in bin/teamkit.mjs): many programs changing it at once lose
// nothing and never share an id or a task, a lock left by a program that is gone is taken over, one in use is waited for, and a board that can't be read is
// refused and left as it is.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawn, spawnSync } from 'node:child_process'
const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin'), home = process.env.HERDR_APP_HOME
const NO_LIVE = { CHATDECK_NO_WATCHDOG: '1', CHATDECK_NO_HELPER: '1', CHATDECK_NO_TOOLS: '1' }, kit = pathToFileURL(join(bin, 'teamkit.mjs')).href
const K = await import(kit)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const dir = (id) => join(home, 'chatdeck-data', 'teams', id), boardFile = (id) => join(dir(id), 'board.json')
const fixture = (id, tasks = []) => { mkdirSync(dir(id), { recursive: true }); writeFileSync(join(dir(id), 'team.json'), JSON.stringify({ id, name: id, goal: 'g', cwd: home })); writeFileSync(boardFile(id), JSON.stringify({ tasks })) }
const task = (n, more = {}) => ({ id: 'T' + n, title: 'task ' + n, notes: '', status: 'todo', owner: null, after: null, by: 'lead', history: [], ...more })
const team = (id, ...args) => spawnSync('node', [join(bin, 'team.mjs'), '--team', id, ...args], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: '', ...NO_LIVE } })
/** Runs the same code in n programs that all begin at one moment; w is each one's number. What they printed. */
async function atOnce(n, code) {
  const at = Date.now() + 1200
  return Promise.all(Array.from({ length: n }, (_, w) => new Promise((done, bad) => {
    const c = spawn('node', ['--input-type=module', '-e', `const K = await import(${JSON.stringify(kit)}); const w = ${w}; while (Date.now() < ${at}) {} ${code}`], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = ''; c.stdout.on('data', (d) => { out += d }); c.stderr.on('data', (d) => { err += d }); c.on('close', (x) => (x === 0 ? done(out) : bad(new Error(err))))
  })))
}
const noLocks = (id) => assert.deepEqual(readdirSync(dir(id)).filter((f) => /\.(lock|break|tmp)/.test(f) && f !== 'log.lock'), [])

await t('tasks added by several programs at once are all there, each with its own id', async () => {
  fixture('add'); await atOnce(6, `for (let i = 0; i < 20; i++) K.addTask('add', { title: 'w' + w + '-' + i }, 'w' + w)`)
  const b = K.boardOf('add'); assert.equal(b.tasks.length, 120); assert.equal(new Set(b.tasks.map((x) => x.id)).size, 120); assert.equal(b.nextId, 121); noLocks('add')
})
await t('different kinds of changes at once all stay: checkpoints, notes and status', async () => {
  fixture('mix', [task(1), task(2)])
  await atOnce(4, `for (let i = 0; i < 15; i++) { if (w === 0) K.addCheckpoint('mix', 'T1', { done: 'step ' + i }); else if (w === 3) K.changeTask('mix', 'T2', { status: 'doing' }, 'lead', 'moved'); else K.appendTaskNote('mix', 'T1', { from: 'w' + w, text: 'note ' + i }) }`)
  const [a, b] = K.boardOf('mix').tasks; assert.equal(a.progress.length, 15); assert.equal(a.notes.split('\n').length, 30); assert.equal(b.status, 'doing'); assert.equal(b.history.length, 15)
})
await t('members asking for the next task at once each get another one', async () => {
  fixture('next', [task(1), task(2), task(3), task(4)])
  const got = (await atOnce(6, `const x = K.claimNext('next', 'm' + w, {}, 'taken'); console.log(x ? x.id : 'none')`)).map((x) => x.trim()).sort()
  assert.deepEqual(got, ['T1', 'T2', 'T3', 'T4', 'none', 'none'])
})
await t('a lock left by a program that is gone is taken over at once', () => {
  fixture('gone', [task(1)]); const dead = spawnSync('node', ['-e', '']).pid; writeFileSync(join(dir('gone'), 'board.lock'), dead + ' x')
  const t0 = Date.now(); K.changeTask('gone', 'T1', { status: 'doing' }, 'lead', 'moved'); assert.ok(Date.now() - t0 < 3000); assert.equal(K.boardOf('gone').tasks[0].status, 'doing'); noLocks('gone')
})
await t('a lock in use is waited for, and the change after it builds on what was written', async () => {
  fixture('busy', [task(1)])
  const [, late] = await atOnce(2, `if (w === 0) K.withBoardLock('busy', () => { const b = K.boardToChange('busy'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000); b.tasks[0].title = 'first'; K.saveBoard('busy', b) }); else { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300); console.log(K.changeTask('busy', 'T1', { notes: 'second' }, 'x', 'noted').title) }`)
  assert.equal(late.trim(), 'first'); assert.equal(K.boardOf('busy').tasks[0].notes, 'second')
})
await t('a lock inside a lock runs, and a failure lets go of it', () => {
  fixture('in', [task(1)]); assert.equal(K.withBoardLock('in', () => K.removeTask('in', 'T1').id), 'T1'); assert.throws(() => K.withBoardLock('in', () => { throw new Error('no') }), /no/); noLocks('in')
})
await t('a deleted team doesn\'t come back through a change', () => { assert.equal(K.changeTask('never', 'T1', {}, 'x', 'y'), null); assert.ok(!existsSync(dir('never'))) })
await t('a board that can\'t be read is refused and left as it is, by every kind of change', () => {
  for (const bad of ['{"tasks": [{"id": "T1"', '', '[]', 'null', '{"tasks": {}}']) {
    fixture('bad'); writeFileSync(boardFile('bad'), bad)
    for (const f of [() => K.addTask('bad', { title: 'x' }, 'x'), () => K.changeTask('bad', 'T1', {}, 'x', 'y'), () => K.removeTask('bad', 'T1'), () => K.orderTasks('bad', ['T1'], 'x'), () => K.setPlan('bad', 'T1', []), () => K.archiveDone('bad')]) assert.throws(f, (e) => e.code === 'BOARD' && /nothing was changed/.test(e.message))
    assert.equal(readFileSync(boardFile('bad'), 'utf8'), bad); noLocks('bad')
  }
  const r = team('bad', 'task', 'add', 'one more'); assert.equal(r.status, 1); assert.match(r.stderr, /nothing was changed/); assert.doesNotMatch(r.stderr, /\n\s+at /)
})
await t('a team without a board yet can get its first task', () => { mkdirSync(dir('new'), { recursive: true }); assert.equal(K.addTask('new', { title: 'first' }, 'x').id, 'T1') })
await t('team task remove and next work from the command line', () => {
  fixture('cli', [task(1), task(2)]); assert.equal(team('cli', 'task', 'remove', 'T1').status, 0); const r = team('cli', 'task', 'next'); assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).id, 'T2')
  assert.equal(JSON.parse(team('cli', 'task', 'add', 'again').stdout).id, 'T3', 'a removed id isn\'t given out again')
})
const gate = pathToFileURL(join(bin, 'taskgate.mjs')).href, proj = join(home, '..', '..', 'proj'); mkdirSync(proj, { recursive: true })
await t('the gate refuses a call when the person\'s work can\'t be written on the board', async () => {
  const { runGate } = await import(gate); fixture('gate'); writeFileSync(boardFile('gate'), '{"tasks": [')
  const log = join(proj, 'said.jsonl'); writeFileSync(log, JSON.stringify({ type: 'user', uuid: 'u1', timestamp: new Date().toISOString(), message: { content: 'Please rename the button' } }) + '\n')
  const r = runGate(['--team', 'gate', '--name', 'dev'], { tool_name: 'Edit', tool_input: { file_path: join(proj, 'a.js') }, transcript_path: log }, { ...process.env, ...NO_LIVE }, proj)
  assert.equal(r.code, 2, r.err); assert.match(r.err, /can't be read/); assert.equal(readFileSync(boardFile('gate'), 'utf8'), '{"tasks": [')
})
await t('tool calls of one member at once take one task, not one each', async () => {
  fixture('calls', [task(1), task(2), task(3)])
  await atOnce(3, `const { runGate } = await import(${JSON.stringify(gate)}); const r = runGate(['--team', 'calls', '--name', 'dev'], { tool_name: 'Edit', tool_input: { file_path: ${JSON.stringify(join(proj, 'a.js'))} } }, process.env, ${JSON.stringify(proj)}); if (![0, 2].includes(r.code)) throw new Error(r.err)`)
  assert.deepEqual(K.boardOf('calls').tasks.map((x) => x.owner), ['dev', null, null])
})
console.log('board lock: ' + passed + ' tests passed')
