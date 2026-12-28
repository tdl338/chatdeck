#!/usr/bin/env node
// Team commands that did something else than they said: permission rules written over a damaged settings file, another team deleted, a member whose program
// ended taken for running, answers and requests lost by --fyi and --now, tasks owned by a terminal's address, two answers at the same moment.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync, spawn } from 'node:child_process'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const json = (r) => { assert.equal(r.status, 0, r.stderr + r.stdout); return JSON.parse(r.stdout) }
const refused = (r, re) => { assert.notEqual(r.status, 0, 'expected a refusal: ' + r.stdout); assert.match(r.stderr + r.stdout, re) }
const iso = (ms = 0) => new Date(Date.now() + ms).toISOString(), M = ['--model', 'haiku', '--effort', 'low']
function world() {
  const w = makeWorld(); mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')); w.env.CHATDECK_SPAWN_WAIT_MS = '0'; w.env.CHATDECK_RESUME_GAP_S = '0'
  w.file = (f, v) => (v === undefined ? (existsSync(join(w.dir, f)) ? JSON.parse(readFileSync(join(w.dir, f), 'utf8')) : null) : writeFileSync(join(w.dir, f), JSON.stringify(v)))
  w.tasks = (a) => w.file('board.json', { nextId: 50, tasks: a.map((x) => ({ title: x.id, notes: '', status: 'todo', owner: null, after: null, history: [], created: iso(), updated: iso(), ...x })) })
  w.task = (id) => w.board().tasks.find((x) => x.id === id); w.sent = (to) => w.callArgs().filter((c) => c[0] === 'send' && c[1] === to).map((c) => c[2])
  w.end = (a, state = 'finished') => { const s = w.state(); s.terminals.find((x) => x.address === a).state = state; w.writeState(s) }
  w.watch = () => { const r = spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env }); assert.equal(r.status, 0, r.stderr) }
  return w
}

await t('a rule is not written over settings that can not be read', () => {
  const w = world(), f = join(w.home, '.claude', 'settings.local.json'), had = '{ "permissions": { "deny": ["Bash(rm:*)"], } }'; mkdirSync(join(w.home, '.claude'), { recursive: true }); writeFileSync(f, had)
  refused(w.team('perms', '--apply', 'Bash(ls:*)'), /can't be read.*no rule was changed/); assert.equal(readFileSync(f, 'utf8'), had)
  writeFileSync(f, had.replace('], }', '] }')); json(w.team('perms', '--apply', 'Bash(ls:*)')); assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')).permissions, { deny: ['Bash(rm:*)'], allow: ['Bash(ls:*)'] })
})
await t('a team session deletes no other team, and a team id is a name, not a path', () => {
  const w = world(), a = w.addMember('dev'), other = join(w.dir, '..', 'other'); mkdirSync(other); writeFileSync(join(other, 'team.json'), '{"id":"other"}')
  const run = (env, ...x) => spawnSync('node', [join(BIN, 'team.mjs'), 'delete', ...x], { encoding: 'utf8', cwd: w.home, env: { ...w.env, ...env } })
  refused(run({ HC_TERMINAL_ID: a }, 'other', '--force'), /another team/); assert.ok(existsSync(other)); refused(run({}, '.', '--force'), /no team \./); assert.ok(existsSync(w.dir)); assert.equal(json(run({}, 'other')).deleted, 'other')
})
await t('a member whose program has ended is brought back by resume, start and a task for it', () => {
  const w = world(), a = w.addMember('carl', { session: 's-1' }); w.file('log.jsonl', undefined); writeFileSync(join(w.dir, 'log.jsonl'), JSON.stringify({ t: iso(-6e4), kind: 'start', from: 'lead', to: 'carl', address: a, role: 'implementer', model: 'haiku', effort: 'low' }) + '\n'); w.end(a)
  assert.deepEqual(json(w.team('resume', 'carl')).resumed.map((x) => x.name), ['carl']); const b = w.state().terminals.find((x) => x.address !== a).address
  json(w.team('send', 'carl', 'hello', '--no-task', '--direct')); assert.equal(w.sent(b).length, 1, 'the running one gets it'); assert.equal(w.sent(a).length, 0)
  w.end(b); const r = json(w.team('task', 'add', 'more', '--for', 'carl')); assert.match(r.note, /had ended, so it was resumed/); for (const x of w.state().terminals) w.end(x.address); assert.equal(json(w.team('start', 'carl', 'anew', ...M)).started, 'carl')
})
await t('an answer with --fyi answers, and --expect with --fyi is refused', () => {
  const w = world(), a = w.addMember('ann'), e = w.addMember('eve'); json(w.as(e, 'send', 'ann', 'which port?', '--expect', '--direct', '--no-task')); assert.equal(w.file('requests.json')[0].status, 'open')
  json(w.as(a, 'send', 'eve', '8080', '--re', 'R1', '--fyi', '--direct', '--no-task')); assert.equal(w.file('requests.json')[0].status, 'answered'); assert.match(w.sent(e).pop(), /re="R1">8080/)
  refused(w.as(a, 'send', 'eve', 'and yours?', '--expect', '--fyi'), /use one of them/)
})
await t('send --now answers a request with --re, and refuses --expect', () => {
  const w = world(), lead = w.addMember('lead', { role: 'lead' }), e = w.addMember('eve'); json(w.as(e, 'send', 'lead', 'which port?', '--expect')); json(w.as(lead, 'send', 'eve', '8080', '--now', '--re', 'R1'))
  assert.equal(w.file('requests.json')[0].status, 'answered'); assert.match(w.sent(e).pop(), /urgent="true" re="R1">8080</); refused(w.as(lead, 'send', 'eve', 'x', '--now', '--expect'), /does not open a request/); refused(w.as(lead, 'send', 'eve', 'x', '--now', '--re', 'R9'), /no request R9/)
})
await t('a task given to a terminal by its address or Herdr name is its member\'s', () => {
  const w = world(), a = w.addMember('bob'); w.tasks([{ id: 'T1' }, { id: 'T2', status: 'doing', owner: 'x' }]); json(w.team('task', 'assign', 'T1', a)); assert.equal(w.task('T1').owner, 'bob')
  assert.equal(json(w.team('task', 'add', 'one', '--for', w.teamId + '-bob')).owner, 'bob'); const c = json(w.team('task', 'split', 'T2', 'part', '--for', a)).split; assert.equal(w.task(c).owner, 'bob'); json(w.team('task', 'handoff', 'T2', a, '--in', join(BIN, '..'), '--force')); assert.equal(w.task('T2').owner, 'bob')
})
await t('a member stopped and later started anew is found when a restart ends it', async () => {
  const w = world(); json(w.team('start', 'carl', 'one', ...M)); json(w.team('stop', 'carl')); assert.equal(w.file('ended.json').carl.resumedAt, null); json(w.team('start', 'carl', 'two', ...M, '--new')); assert.ok(w.file('ended.json').carl.resumedAt)
  w.tasks([{ id: 'T1', status: 'doing', owner: 'carl' }]); const K = await import('../mods/chatdeck/bin/teamkit.mjs'); assert.equal(K.interruptedTasks(w.teamId, new Set()).length, 1)
})
await t('FYIs go back when a resumed member ends at once', () => {
  const w = world(), a = w.addMember('carl', { session: 's-1' }); writeFileSync(join(w.dir, 'log.jsonl'), JSON.stringify({ t: iso(-6e4), kind: 'start', from: 'lead', to: 'carl', address: a, role: 'implementer', model: 'haiku', effort: 'low' }) + '\n'); w.end(a)
  w.file('fyi.json', [{ to: 'carl', from: 'lead', text: 'the port is 8080', at: iso() }]); w.env.FAKE_HC_ENDS = '1'; const rr = w.team('resume', 'carl'), r = JSON.parse(rr.stdout); assert.equal(rr.status, 1, 'somebody asked for by name is not back'); assert.match(r.skipped[0].why, /exited at once/); assert.equal(w.file('fyi.json').length, 1)
})
await t('two answers at the same moment make the tasks once', async () => {
  const w = world(); w.addMember('lead', { role: 'lead' }); w.file('questions.json', [{ id: 'Q1', q: 'Which?', multi: true, options: ['1. A', '2. B'], status: 'open', from: 'lead', at: iso(), round: { topic: 'x', spec: 's', request: 'A1', items: [{ n: 1, title: 'A' }, { n: 2, title: 'B' }] } }])
  const codes = await Promise.all([1, 2, 3].map(() => new Promise((done) => spawn('node', [join(BIN, 'team.mjs'), 'answer', 'Q1', 'all', '--team', w.teamId], { cwd: w.home, env: w.env, stdio: 'ignore' }).on('exit', done))))
  assert.deepEqual(codes.sort(), [0, 1, 1]); assert.equal(w.board().tasks.length, 2); assert.ok(!existsSync(join(w.dir, 'board.lock')))
})
await t('a team that ended is logged as ended once, also when another one\'s name begins the same', async () => {
  const w = world(), d = join(w.dir, '..', w.teamId + '-2'); mkdirSync(d); writeFileSync(join(d, 'team.json'), JSON.stringify({ id: w.teamId + '-2', name: 'z' })); const s = w.state(); s.terminals.push({ address: 't90', name: w.teamId + '-2-lead', state: 'live', status: 'idle', labels: { team: w.teamId + '-2', role: 'lead', 'chatdeck.name': 'lead' } }); w.writeState(s)
  w.file('watch-state.json', { members: {}, limitStopped: {}, emptySince: Date.now() - 36e5 }); const said = () => w.log().filter((e) => /no live members/.test(e.text || '')).length
  const p = spawn('node', [join(BIN, 'watchdog.mjs'), '--all', '--child'], { cwd: w.home, env: { ...w.env, CHATDECK_WATCH_EVERY_MS: '200' }, stdio: 'ignore' })
  try { for (let i = 0; i < 80 && !said(); i++) await new Promise((r) => setTimeout(r, 100)); assert.equal(said(), 1); await new Promise((r) => setTimeout(r, 2500)); assert.equal(said(), 1) } finally { p.kill('SIGKILL') }
})
// ---- tasks, stopping, holding
await t('what came after a removed task no longer waits for it', () => {
  const w = world(), a = w.addMember('ann'); w.tasks([{ id: 'T1' }, { id: 'T2', after: 'T1' }, { id: 'T3', after: 'T2' }]); assert.deepEqual(json(w.team('task', 'remove', 'T2')).noLongerWaiting, ['T3']); assert.equal(w.task('T3').after, 'T1')
  json(w.team('task', 'remove', 'T1')); assert.equal(w.task('T3').after, null); json(w.as(a, 'task', 'take', 'T3'))
})
await t('a stop that fails says so and changes nothing', () => {
  const w = world(), a = w.addMember('ann'); w.env.FAKE_HC_FAIL = 'kill'; refused(w.team('stop', 'ann'), /could not stop ann, it is still running/); assert.ok(!w.log().some((e) => e.kind === 'stop')); assert.ok(w.file('ended.json').ann.resumedAt, 'not on record as stopped')
  delete w.env.FAKE_HC_FAIL; json(w.team('stop', 'ann')); assert.ok(!w.terminal(a))
})
await t('a member that can not be told its task came back, or that it got a subtask: said, and kept for it', () => {
  const w = world(); w.addMember('ann'); w.tasks([{ id: 'T1', status: 'review', owner: 'ann' }, { id: 'T2', status: 'doing', owner: 'x' }]); w.env.FAKE_HC_FAIL = 'send'
  const r = json(w.team('reject', 'T1', 'the button is still blue')); assert.equal(r.delivered, false); assert.match(r.note, /ann was NOT told yet/); assert.match(w.file('fyi.json')[0].text, /still blue/); assert.equal(w.task('T1').status, 'doing')
  assert.match(json(w.team('task', 'split', 'T2', 'part', '--for', 'ann')).notTold, /ann was NOT told/)
})
await t('a held command keeps the files it named; one to another team is not held', () => {
  const w = world(); w.addMember('ann'); writeFileSync(join(w.home, 'notes.md'), 'x\n'); json(w.team('send', 'ann', 'read this', '--context', 'notes.md:1-1', '--after-reset')); assert.deepEqual(w.file('holds.json')[0].args.slice(-2), ['--context', join(w.home, 'notes.md') + ':1-1'])
  const lead = w.addMember('lead', { role: 'lead' }), r = spawnSync('node', [join(BIN, 'team.mjs'), 'send', 'lead', '--team', 'other', 'hello', '--after-reset'], { encoding: 'utf8', cwd: w.home, env: { ...w.env, HC_TERMINAL_ID: lead } }); refused(r, /not held for a reset/); assert.equal(w.file('holds.json').length, 1)
})
await t('a hold that already ran can not be cancelled', () => {
  const w = world(); w.file('holds.json', [{ id: 'H1', cmd: 'send', args: ['ann', 'x'], status: 'sent' }, { id: 'H2', cmd: 'send', args: ['ann', 'y'], status: 'held' }]); refused(w.team('holds', '--cancel', 'h1'), /H1 is no longer held: it already ran/); assert.equal(json(w.team('holds', '--cancel', 'h2')).cancelled, 'H2'); refused(w.team('holds', '--cancel', 'H9'), /no hold/)
})
await t('a subtask can not wait for its own parent, directly or through another task', () => {
  const w = world(); w.tasks([{ id: 'T1', status: 'doing', owner: 'x' }, { id: 'T2', after: 'T1' }, { id: 'T3' }]); refused(w.team('task', 'split', 'T1', 'part', '--after', 'T1'), /T1 is done only when its subtasks are/); refused(w.team('task', 'split', 'T1', 'part', '--after', 'T2'), /T1 is done only when/)
  const c = json(w.team('task', 'split', 'T1', 'part', '--after', 'T3')).split; assert.equal(w.task(c).after, 'T3'); refused(w.team('task', 'edit', c, '--after', 'T1'), /T1 is done only when/)
})
await t('a task that is locked until later is not announced to its owner yet', () => {
  const w = world(), a = w.addMember('eve'); json(w.team('task', 'add', 'later', '--for', 'eve', '--not-before', '7d')); assert.equal(w.sent(a).length, 0); json(w.team('task', 'add', 'now', '--for', 'eve')); assert.equal(w.sent(a).length, 1)
})
await t('team new takes its flags before the id, and no flag as the id; a team setting needs a team', () => {
  const w = world(), run = (...a) => spawnSync('node', [join(BIN, 'team.mjs'), ...a], { encoding: 'utf8', cwd: w.home, env: w.env }); assert.equal(json(run('new', '--goal', 'g', '--no-lead', 'shop')).team, 'shop'); refused(run('new', '--gaol', 'g', '--no-lead'), /does not know --gaol/); refused(run('new', '-x', '--goal', 'g', '--no-lead'), /begins with a letter/); refused(run('new', '--goal', 'g', '--no-lead'), /needs a team id/)
  for (const c of ['idleclose', 'autoresume']) refused(run(c, 'on', '--team', 'typo'), /no team typo/); assert.ok(!existsSync(join(w.dir, '..', 'typo')))
})
await t('a task interrupted once is noticed again when its next owner is lost too', () => {
  const w = world(), lead = w.addMember('lead', { role: 'lead' }); w.tasks([{ id: 'T5', status: 'doing', owner: 'dev2' }]); writeFileSync(join(w.dir, 'log.jsonl'), JSON.stringify({ t: iso(-9e5), kind: 'start', from: 'lead', to: 'dev2', address: 't50', role: 'implementer' }) + '\n')
  w.file('watch-state.json', { members: {}, limitStopped: {}, interrupted: { T5: { owner: 'dev', at: Date.now() - 9e6 } } }); w.watch(); assert.equal(w.file('watch-state.json').interrupted.T5.owner, 'dev2'); assert.ok(w.sent(lead).some((x) => /T5/.test(x)), 'the lead is told')
})
await t('a turn is priced request by request', async () => {
  const W = await import('../mods/chatdeck/bin/wakes.mjs'), P = await import('../mods/chatdeck/bin/prices.mjs'), w = world(), f = join(w.home, 't.jsonl'), at = iso(), one = P.usageCost('claude-haiku-5-5', { cacheRead: 20000 })
  writeFileSync(f, Array.from({ length: 10 }, (_, i) => JSON.stringify({ type: 'assistant', timestamp: at, message: { id: 'm' + i, model: 'claude-haiku-5-5', usage: { cache_read_input_tokens: 20000 } } })).join('\n') + '\n'); const tk = W.turnTokens(f, 0)
  assert.ok(one > 0 && Math.abs(tk.usd - one * 10) < 1e-9, tk.usd + ' for ' + one * 10); const rec = W.wakeRecord({ member: 'a', cause: { cause: 'x' }, startMs: 0, endMs: 1, tokens: tk, model: tk.model }); assert.ok(Math.abs(W.wakeUsd(rec) - one * 10) < 1e-6); delete rec.usd; assert.ok(Math.abs(W.wakeUsd(rec) - one * 10) < 1e-9, 'an older line')
})
await t('a member waiting at a permission prompt is not told that its turn ended', () => {
  const w = world(), a = w.addMember('ann'), set = (status) => { const s = w.state(); s.terminals.find((x) => x.address === a).status = status; w.writeState(s) }, asked = () => w.sent(a).filter((x) => /ended without a report/.test(x)).length
  const begin = () => { w.file('watch-state.json', { members: { ann: { address: a, state: 'working', since: Date.now() - 6e5, turnStart: Date.now() - 6e5 } }, limitStopped: {} }) }
  begin(); set('blocked'); w.watch(); assert.equal(asked(), 0); begin(); set('idle'); w.watch(); assert.equal(asked(), 1, 'one that ended is')
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
