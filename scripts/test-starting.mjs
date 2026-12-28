#!/usr/bin/env node
// Starting members and handing out work: a held start, --all-tools, flags before the name, a start that fails, a team made again after its lead could not
// start, the order of tasks (--after), a handoff to a running member, the person's own terminal, the gate and a quoted path to team.mjs, relays that ran out.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync, spawn } from 'node:child_process'
import { makeWorld, makeRepo, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const json = (r) => { assert.equal(r.status, 0, r.stderr + r.stdout); return JSON.parse(r.stdout) }
const refused = (r, re) => { assert.notEqual(r.status, 0, 'expected a refusal: ' + r.stdout); assert.match(r.stderr + r.stdout, re) }
const w = makeWorld(); mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck'))
const M = ['--model', 'haiku', '--effort', 'low'], runs = () => w.callArgs().filter((c) => c[0] === 'run').length, file = (f) => JSON.parse(readFileSync(join(w.dir, f), 'utf8'))
const board = (tasks) => writeFileSync(join(w.dir, 'board.json'), JSON.stringify({ nextId: 50, tasks: tasks.map((x) => ({ title: x.id, notes: '', status: 'todo', owner: null, after: null, history: [], created: new Date().toISOString(), updated: new Date().toISOString(), ...x })) }))
const task = (id) => w.board().tasks.find((x) => x.id === id)

await t('start --after-reset is held, not started, and the command is kept whole', () => {
  const n = runs(), r = json(w.team('start', 'late', 'do it later', ...M, '--after-reset')); assert.ok(r.held); assert.equal(runs(), n, 'nobody was started')
  const h = file('holds.json')[0]; assert.equal(h.cmd, 'start'); assert.deepEqual(h.args.slice(0, 6), ['late', 'do it later', ...M]); assert.ok(!h.args.includes('--after-reset')); assert.equal(w.log().pop().to, 'late')
})
await t('flags may come before the name; --all-tools gives every tool; an unknown flag is refused', () => {
  const a = json(w.team('start', ...M, '--all-tools', 'early', 'do it')); assert.equal(a.started, 'early'); assert.equal(a.kit, 'all'); assert.equal(file('kits.json').early, 'all')
  const n = runs(); refused(w.team('start', 'x', 'do it', '--modle', 'haiku'), /does not know --modle/); assert.equal(runs(), n)
})
await t('a helper that can not be started leaves the board as it was', () => {
  const dev = w.addMember('dev'); board([{ id: 'T5', status: 'doing', owner: 'dev' }]); const before = w.board().tasks
  const r = w.run({ ...w.env, HC_TERMINAL_ID: dev, FAKE_HC_FAIL: 'run' }, 'start', 'help1', 'look it up', '--helper', 'short', '--task', 'T5', ...M); refused(r, /could not start help1/)
  assert.deepEqual(w.board().tasks.map((x) => [x.id, x.owner, x.status]), before.map((x) => [x.id, x.owner, x.status]))
})
await t('team new can be run again after the lead could not start', () => {
  const run = (env) => spawnSync('node', [join(BIN, 'team.mjs'), 'new', 'fresh', '--goal', 'a goal', '--cwd', w.home], { encoding: 'utf8', cwd: w.home, env: { ...w.env, ...env } })
  refused(run({ FAKE_HC_FAIL: 'run' }), /could not start the lead/); assert.equal(json(run({})).team, 'fresh')
  refused(run({}), /already exists/)
})
await t('task take refuses a task another member is working on; its own, an open one and one whose member has ended are fine', async () => {
  const a = w.addMember('busy'), b = w.addMember('eager'), lead = w.addMember('lead', { role: 'lead' }); board([{ id: 'T1', status: 'doing', owner: 'busy' }, { id: 'T2', status: 'doing', owner: 'gone' }, { id: 'T3', owner: 'busy' }, { id: 'T4', status: 'doing', owner: 'you' }, { id: 'T5' }])
  refused(w.as(b, 'task', 'take', 'T1'), /T1 is in Doing by busy, so it was not taken.*ask the lead.*task assign T1 eager/); refused(w.as(lead, 'task', 'take', 'T1'), /task assign T1 <name>/); refused(w.as(b, 'task', 'take', 'T4'), /by you/)
  assert.equal(task('T1').owner, 'busy'); assert.equal(json(w.as(a, 'task', 'take', 'T1')).owner, 'busy', 'again by its owner')
  json(w.as(lead, 'task', 'assign', 'T1', 'eager')); assert.equal(json(w.as(b, 'task', 'take', 'T1')).owner, 'eager', 'handed over'); assert.equal(json(w.as(b, 'task', 'take', 'T2')).owner, 'eager', 'its member is gone'); assert.equal(json(w.as(b, 'task', 'take', 'T3')).owner, 'eager', 'not started yet')
  const s = w.state(); s.terminals.find((x) => x.address === b).state = 'ended'; w.writeState(s); assert.equal(json(w.as(a, 'task', 'take', 'T2')).owner, 'busy', 'its member has ended')
  const both = await Promise.all([a, lead].map((x) => new Promise((done) => spawn('node', [join(BIN, 'team.mjs'), 'task', 'take', 'T5'], { cwd: w.home, env: { ...w.env, HC_TERMINAL_ID: x }, stdio: 'ignore' }).on('exit', done)))); assert.deepEqual(both.map((c) => c === 0).sort(), [false, true], 'two at once: one gets it')
})
await t('--after: an unknown task, itself and a circle are refused; a finished and archived one counts as done', () => {
  const dev = w.addMember('dev2'); board([{ id: 'T1' }, { id: 'T2', after: 'T1' }, { id: 'T3', after: 'T9' }]); writeFileSync(join(w.dir, 'board-archive.jsonl'), '')
  refused(w.team('task', 'add', 'x', '--after', 'T77'), /no such task/); refused(w.team('task', 'edit', 'T1', '--after', 'T1'), /wait for itself/); refused(w.team('task', 'edit', 'T1', '--after', 'T2'), /neither could start/)
  json(w.team('task', 'edit', 'T1', '--after', 'none')); refused(w.as(dev, 'task', 'take', 'T3'), /comes after T9/)
})
await t('an archived task lets the ones after it start', async () => {
  const K = await import('../mods/chatdeck/bin/teamkit.mjs'); board([{ id: 'T9', status: 'done', updated: '2026-01-01T00:00:00Z', created: '2026-01-01T00:00:00Z' }])
  K.archiveDone(w.teamId); assert.ok(!task('T9'), 'T9 is archived'); K.addTask(w.teamId, { title: 'three', after: 'T9' }, 'lead'); K.addTask(w.teamId, { title: 'four', after: 'T9' }, 'lead'); const [three, four] = w.board().tasks.map((x) => x.id); const dev = w.addMember('dev3')
  assert.equal(json(w.as(dev, 'task', 'take', three)).status, 'doing'); assert.equal(json(w.team('start', 'four', 'do it', '--task', four, ...M)).started, 'four'); json(w.team('task', 'add', 'later', '--after', 'T9'))
})
await t('a task a member adds for itself after an unfinished one waits; without one it is in Doing', () => {
  const dev = w.addMember('dev4'); board([{ id: 'T1' }]); const a = json(w.as(dev, 'task', 'add', 'then this', '--after', 'T1')); assert.equal(a.status, 'todo'); assert.match(a.note, /comes after T1/); assert.equal(task(a.id).status, 'todo')
  const b = json(w.as(dev, 'task', 'add', 'now this')); assert.equal(b.status, 'doing'); assert.equal(task(b.id).status, 'doing')
})
await t('a handoff to a running member: the work is recorded from the folder it was handed over in, and its own folder stays its own', () => {
  const R = makeRepo(w, 'alice', 'work/alice'); const own = join(R.repo, '.claude', 'worktrees', 'bob'); R.g(R.repo, 'worktree', 'add', '-q', '-b', 'work/bob', own, 'main')
  writeFileSync(join(w.dir, 'worktrees.json'), JSON.stringify({ alice: { path: R.wt, root: R.repo }, bob: { path: own, root: R.repo } })); const bob = w.addMember('bob', { cwd: own })
  board([{ id: 'T6', owner: 'alice', status: 'doing', base: R.base }]); json(w.team('task', 'handoff', 'T6', 'bob')); assert.equal(file('worktrees.json').bob.path, own)
  writeFileSync(join(R.wt, 'a.txt'), 'two\n'); R.g(R.wt, 'commit', '-qam', 'work'); const head = R.g(R.wt, 'rev-parse', 'HEAD')
  const r = w.as(bob, 'task', 'done', 'T6', 'finished', '--no-questions'); assert.equal(r.status, 0, r.stderr); const x = task('T6'); assert.equal(x.branch, 'work/alice'); assert.ok(x.commits.some((c) => head.startsWith(c) || c.startsWith(head)), JSON.stringify(x.commits))
})
await t('a terminal that belongs to no team is the person, not a member', () => {
  const s = w.state(); s.terminals.push({ address: 't900', name: 'shell', state: 'live', status: 'idle', labels: {} }); w.writeState(s); board([])
  const a = json(w.as('t900', 'task', 'add', 'from my own terminal')); assert.equal(a.by, 'you'); assert.equal(a.owner, null); assert.equal(task(a.id).status, 'todo')
})
await t('the gate lets a member without a task run team.mjs by a quoted path, also with a space in it, and nothing else that way', async () => {
  const G = await import('../mods/chatdeck/bin/taskgate.mjs'); w.addMember('idle'); board([])
  const gate = (command) => G.runGate(['--team', w.teamId, '--name', 'idle'], { tool_name: 'Bash', tool_input: { command }, cwd: w.home }, w.env, w.home).code
  assert.equal(gate('node "/Users/some one/mods/chatdeck/bin/team.mjs" board'), 0); assert.equal(gate("node '/x/team.mjs' task next && team board"), 0)
  assert.equal(gate('node "/x/other.mjs" board'), 2); assert.equal(gate('node "/x/team.mjs" board && touch y'), 2); assert.equal(gate('node "$(touch y)/team.mjs" board'), 2)
})
await t('a relay nobody could deliver for two hours: its sender is told, once', () => {
  const at = new Date(Date.now() - 3 * 3600000).toISOString(); w.addMember('lead', { role: 'lead' }); writeFileSync(join(w.dir, 'log.jsonl'), JSON.stringify({ t: at, kind: 'msg', from: 'dev', to: 'gone', text: 'which field?', route: { choice: 'lead' } }) + '\n'); writeFileSync(join(w.dir, 'fyi.json'), '[]')
  const watch = () => { const r = spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env }); assert.equal(r.status, 0, r.stderr) }
  watch(); watch(); assert.equal(w.log().filter((e) => e.kind === 'relay' && e.relay === 'expired').length, 1)
  const told = [...file('fyi.json').map((f) => f.text), ...w.callArgs().filter((c) => c[0] === 'send').map((c) => c[2])].filter((x) => /which field\?/.test(x) && /NOT delivered/.test(x)); assert.equal(told.length, 1)
})
// ---- a task handed over to a running member keeps its folder
const handed = () => {
  const x = makeWorld(), R = makeRepo(x, 'alice', 'work/alice'), own = join(R.repo, '.claude', 'worktrees', 'bob'); R.g(R.repo, 'worktree', 'add', '-q', '-b', 'work/bob', own, 'main')
  writeFileSync(join(x.dir, 'worktrees.json'), JSON.stringify({ alice: { path: R.wt, root: R.repo }, bob: { path: own, root: R.repo } })); const bob = x.addMember('bob', { cwd: own })
  writeFileSync(join(x.dir, 'board.json'), JSON.stringify({ nextId: 9, tasks: [{ id: 'T6', title: 'job', status: 'doing', owner: 'alice', base: R.base, history: [], created: new Date().toISOString(), updated: new Date().toISOString() }] }))
  json(x.team('task', 'handoff', 'T6', 'bob')); return { x, R, own, bob }
}
await t('a folder whose task was handed over is not removed until the task is done', () => {
  const { x, R } = handed(); refused(x.team('worktrees', '--remove', 'alice'), /T6 was handed over to bob in this folder/); assert.ok(existsSync(R.wt))
  const f = join(x.dir, 'board.json'), b = x.board(); b.tasks[0].status = 'done'; writeFileSync(f, JSON.stringify(b)); json(x.team('worktrees', '--remove', 'alice')); assert.ok(!existsSync(R.wt))
})
await t('team stop saves the folder the task is in, and the member\'s own one under its name', () => {
  const { x, R, own } = handed(); writeFileSync(join(R.wt, 'a.txt'), 'the task\n'); writeFileSync(join(own, 'a.txt'), 'something else\n'); json(x.team('stop', 'bob'))
  const refs = R.g(R.repo, 'for-each-ref', '--format=%(refname)', 'refs/chatdeck/wip').split('\n'), read = (re) => { const r = refs.filter((k) => re.test(k)); assert.equal(r.length, 1, refs.join()); return R.g(R.repo, 'show', r[0] + ':a.txt') }
  assert.equal(read(/\/T6\//), 'the task'); assert.equal(read(/\/_bob\//), 'something else')
})
await t('a checkpoint of a task that was handed over ends the reminder', () => {
  const { x, R, own, bob } = handed(); R.g(own, 'commit', '-q', '--allow-empty', '-m', 'own'); writeFileSync(join(R.wt, 'a.txt'), 'two\n'); R.g(R.wt, 'commit', '-qam', 'work')
  json(x.as(bob, 'task', 'progress', 'T6', 'half', '--next', 'rest')); const s = x.state(); s.terminals[0].status = 'working'; x.writeState(s)
  for (let i = 0; i < 3; i++) { const r = spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', x.teamId, '--once'], { encoding: 'utf8', cwd: x.home, env: x.env }); assert.equal(r.status, 0, r.stderr) }
  assert.equal(x.callArgs().filter((c) => c[0] === 'send' && /Checkpoint now/.test(c[2])).length, 0)
})
await t('task take refuses a task in Review or done by someone else; its own may be taken again', () => {
  const a = w.addMember('ann'), b = w.addMember('ben'); board([{ id: 'T1', status: 'review', owner: 'ann' }, { id: 'T2', status: 'done', owner: 'ann' }])
  refused(w.as(b, 'task', 'take', 'T1'), /in Review: ann finished it.*team reject T1/); refused(w.as(b, 'task', 'take', 'T2'), /is done: ann/); assert.equal(task('T1').owner, 'ann'); assert.equal(json(w.as(a, 'task', 'take', 'T1')).status, 'doing')
})
await t('task take asks Herdr nothing while it holds the board', () => {
  const src = readFileSync(join(BIN, 'team.mjs'), 'utf8'), i = src.indexOf('let busyWith = null'), lock = src.indexOf('withBoardLock', i); assert.ok(i > 0 && src.slice(i, lock).includes('rosterOf()') && src.slice(i, lock).includes('startMark()'))
})
await t('a scout held for the reset is held as a scout', () => {
  json(w.team('scout', 'the gate rules', '--files', 'bin', '--after-reset')); const h = file('holds.json').pop(); assert.equal(h.cmd, 'scout'); assert.deepEqual(h.args, ['the gate rules', '--files', 'bin'])
  assert.ok(json(w.team(h.cmd, ...h.args)).started, 'and runs as it was held')
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
