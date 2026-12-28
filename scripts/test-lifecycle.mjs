#!/usr/bin/env node
// Starting, ending and bringing back members and teams: what happens when Herdr gives no answer, a kill or a start fails, an address is given out again,
// two commands bring the same member back, or a flag is mistyped. And that the ordinary way through each of them still works.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync, spawn } from 'node:child_process'
import { makeWorld, makeRepo, BIN } from './lib-fakeherdr.mjs'
import { addLink } from '../mods/chatdeck/bin/links.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const json = (r) => { assert.equal(r.status, 0, r.stderr + r.stdout); return JSON.parse(r.stdout) }
const refused = (r, re) => { assert.notEqual(r.status, 0, 'expected a refusal: ' + r.stdout); assert.match(r.stderr + r.stdout, re) }
const iso = (ms = 0) => new Date(Date.now() + ms).toISOString(), M = ['--model', 'haiku', '--effort', 'low']
function world(team = 'chatdeck') {
  const w = makeWorld({ team }); mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')); w.env.CHATDECK_SPAWN_WAIT_MS = '0'; w.env.CHATDECK_RESUME_GAP_S = '0'
  w.data = join(w.app, 'chatdeck-data'); w.file = (f, v) => (v === undefined ? (existsSync(join(w.dir, f)) ? JSON.parse(readFileSync(join(w.dir, f), 'utf8')) : null) : writeFileSync(join(w.dir, f), JSON.stringify(v)))
  w.tasks = (a) => w.file('board.json', { nextId: 50, tasks: a.map((x) => ({ title: x.id, notes: '', status: 'todo', owner: null, after: null, history: [], created: iso(), updated: iso(), ...x })) })
  w.task = (id) => w.board().tasks.find((x) => x.id === id); w.sent = (to) => w.callArgs().filter((c) => c[0] === 'send' && c[1] === to).map((c) => c[2]); w.runs = () => w.callArgs().filter((c) => c[0] === 'run')
  w.set = (a, o) => { const s = w.state(); Object.assign(s.terminals.find((x) => x.address === a), o); w.writeState(s) }; w.live = (n) => w.state().terminals.filter((x) => x.state === 'live' && x.labels['chatdeck.name'] === n)
  w.raw = (...a) => spawnSync('node', [join(BIN, 'team.mjs'), ...a], { encoding: 'utf8', cwd: w.home, env: w.env }); w.failing = (cmds, fn) => { w.env.FAKE_HC_FAIL = cmds; try { return fn() } finally { delete w.env.FAKE_HC_FAIL } }
  w.conv = (sid, text) => { const d = join(w.home, '.claude', 'projects', 'p'); mkdirSync(d, { recursive: true }); const p = join(d, sid + '.jsonl'); writeFileSync(p, JSON.stringify({ type: 'user', timestamp: iso(-1000), message: { content: text } }) + '\n'); return p }
  w.session = (a, sid, text) => { mkdirSync(join(w.data, 'sessions'), { recursive: true }); writeFileSync(join(w.data, 'sessions', a + '.json'), JSON.stringify({ session_id: sid, transcript_path: w.conv(sid, text) })) }
  w.env.HOME = w.home; return w
}

await t('delete: names one team, moves nothing while Herdr gives no answer or a member will not end, and works', () => {
  const w = world(), ann = w.addMember('ann'); json(w.raw('new', 'beta', '--goal', 'g', '--no-lead'))
  refused(w.raw('delete', 'beta', '--team', 'chatdeck'), /two teams are named/); refused(w.raw('delete', 'chatdeck'), /still has 1 running session/)
  refused(w.failing('ls', () => w.raw('delete', 'chatdeck')), /Herdr gave no answer/); refused(w.failing('kill', () => w.raw('delete', '--force', 'chatdeck')), /could not stop ann .*the team was kept/); assert.ok(existsSync(w.dir)); assert.ok(w.terminal(ann))
  assert.deepEqual(json(w.raw('delete', '--force', 'chatdeck')).stopped, ['ann']); assert.ok(!existsSync(w.dir)); assert.ok(!w.terminal(ann)); assert.equal(json(w.raw('delete', 'beta')).deleted, 'beta')
})
await t('delete does not ask for --force for a member that has ended', () => { const w = world(), a = w.addMember('ann'); w.set(a, { state: 'finished' }); assert.equal(json(w.raw('delete', 'chatdeck')).deleted, 'chatdeck') })
await t('a new team with a deleted team\'s id is not linked, allowed or billed as the old one was', () => {
  const w = world(); json(w.raw('new', 'beta', '--goal', 'g', '--no-lead')); addLink(w.app, 'chatdeck', 'beta'); json(w.raw('policy', 'add', 'install', '--path', '/srv/tools/x', '--team', 'chatdeck')); json(w.raw('autoapprove', 'off', '--team', 'chatdeck'))
  mkdirSync(join(w.data, 'aw'), { recursive: true }); writeFileSync(join(w.data, 'aw', 'projects.json'), JSON.stringify({ teams: { chatdeck: 'Client A', beta: 'Client B' } }))
  const d = json(w.raw('delete', 'chatdeck')); assert.equal(d.kept, undefined, JSON.stringify(d)); json(w.raw('new', 'chatdeck', '--goal', 'other', '--no-lead'))
  assert.ok(!/chatdeck/.test(readFileSync(join(w.data, 'links.json'), 'utf8'))); assert.match(w.raw('permissions', '--team', 'chatdeck').stdout, /install: closed|closed/); assert.ok(!/standing P/.test(w.raw('permissions', '--team', 'chatdeck').stdout)); assert.deepEqual(JSON.parse(readFileSync(join(w.data, 'aw', 'projects.json'), 'utf8')).teams, { beta: 'Client B' })
})
await t('new: a mistyped flag, a folder that is not there and an unreadable team are refused; a failed start leaves nothing; a relative folder is stored whole', () => {
  const w = world(); refused(w.raw('new', 'a1', '--gaol', 'x'), /does not know --gaol/); refused(w.raw('new', 'a1', '--goal', 'x', '--cwd', 'nope'), /no such folder/); refused(w.failing('run', () => w.raw('new', 'a1', '--goal', 'x')), /could not start the lead/); assert.ok(!existsSync(join(w.dir, '..', 'a1')))
  json(w.raw('new', 'a1', '--goal', 'x', '--no-lead', '--cwd', '.')); assert.equal(JSON.parse(readFileSync(join(w.dir, '..', 'a1', 'team.json'), 'utf8')).cwd, w.home)
  writeFileSync(join(w.dir, 'team.json'), '{,'); refused(w.raw('new', 'chatdeck', '--goal', 'x', '--no-lead'), /can't be read/); assert.equal(readFileSync(join(w.dir, 'team.json'), 'utf8'), '{,')
  const n = json(w.raw('new', 'a2', '--goal', 'big', 'words')); assert.ok(n.lead)
})
await t('start: the task in quotes, a known kind of helper, a name of its own; nothing starts otherwise', () => {
  const w = world(); refused(w.team('start', 'bob', 'fix', 'the', 'bug', ...M), /Quote the task: team start bob "fix the bug"/); refused(w.team('start', 'bob', 'x', '--helper', 'shrt', ...M), /--helper is short/); refused(w.team('start', 'bob', 'x', '--helper', '--task', 'T1', ...M), /--helper needs a value, and --task is a flag/)
  for (const n of ['you', 'lead', 'watchdog']) refused(w.team('start', n, 'x', ...M), /not a member's name/); refused(w.team('start', 'bob', 'x', '--cwd', 'gone', ...M), /no such folder/); assert.equal(w.runs().length, 0)
  assert.equal(json(w.team('start', 'René', 'fix the bug', ...M)).started, 'rene'); assert.equal(json(w.team('start', '-eve', 'x', '--helper', 'long', '--cwd', '.', ...M)).started, 'eve'); assert.equal(w.runs().at(-1)[w.runs().at(-1).indexOf('--cwd') + 1], w.home); assert.equal(json(w.team('start', 'check', 'do it', '--helper', 'short', ...M)).started, 'check')
})
await t('two members of a team with a long id get two terminal names', () => {
  const w = world('website-redesign-for-acm'); for (const n of ['implementer-a', 'implementer-b']) json(w.team('start', n, 'x', ...M)); const names = w.runs().map((a) => a[a.indexOf('--name') + 1]); assert.equal(new Set(names).size, 2); assert.ok(names.every((n) => n.length <= 32), names.join())
  const s = world(); json(s.team('start', 'bob', 'x', ...M)); assert.equal(s.runs()[0][s.runs()[0].indexOf('--name') + 1], 'chatdeck-bob')
})
await t('ended helpers do not count against the limit', () => {
  const w = world(); w.addMember('lead', { role: 'lead' }); const dev = w.addMember('dev'); w.tasks([{ id: 'T1', owner: 'dev', status: 'doing' }]); for (const n of ['h1', 'h2']) w.set(w.addMember(n, { life: 'short', starter: 'dev' }), { state: 'finished' })
  assert.equal(json(w.as(dev, 'start', 'h3', 'look', '--helper', 'short', '--task', 'T1', ...M)).started, 'h3')
})
await t('a failed start says what is already there', () => {
  const w = world(), r = makeRepo(w); const f = w.failing('run', () => w.team('start', 'ann', 'x', '--worktree', '--cwd', r.repo, ...M)); refused(f, /Already done before that: the worktree .* was made/); assert.ok(!/Nothing was sent or changed\. Fix/.test(f.stderr))
})
await t('resume and reload keep who started a helper and what it may not use; a new start with the same name does not', () => {
  const w = world(); w.addMember('lead', { role: 'lead' }); const dev = w.addMember('dev'); w.tasks([{ id: 'T1', owner: 'dev', status: 'doing' }]); json(w.as(dev, 'start', 'hh', 'look', '--helper', 'short', '--task', 'T1', '--deny', 'Edit,WebFetch', ...M))
  assert.equal(json(w.team('reload', 'hh', '--reason', 'kit')).reloaded[0], 'hh'); assert.equal(w.live('hh').length, 1); assert.equal(w.live('hh')[0].labels['chatdeck.starter'], 'dev'); assert.match(w.runs().at(-1).join(' '), /--disallowedTools=Edit,WebFetch/)
  json(w.team('stop', 'hh')); json(w.team('resume', 'hh')); assert.equal(w.live('hh')[0].labels['chatdeck.starter'], 'dev'); assert.match(w.runs().at(-1).join(' '), /--disallowedTools=Edit,WebFetch/)
  json(w.team('stop', 'hh')); json(w.team('start', 'hh', 'other work', ...M)); json(w.team('stop', 'hh')); json(w.team('resume', 'hh')); assert.ok(!w.live('hh')[0].labels['chatdeck.starter']); assert.ok(!/--disallowedTools/.test(w.runs().at(-1).join(' ')))
})
await t('reload by address brings the member back; one that can not come back, or will not end, is left running', () => {
  const w = world(); json(w.team('start', 'ann', 'x', ...M)); const a = w.live('ann')[0].address; assert.deepEqual(json(w.team('reload', a, '--reason', 'kit')).reloaded, ['ann']); assert.equal(w.live('ann').length, 1); assert.notEqual(w.live('ann')[0].address, a)
  json(w.team('tools', w.live('ann')[0].address, '+agents')); assert.ok(/agents/.test(w.file('kits.json') ? JSON.stringify(w.file('kits.json').ann) : json(w.team('tools', 'ann')).kit)); assert.equal(w.live('ann').length, 1)
  const b = w.addMember('bare'), r = JSON.parse(w.team('reload', 'bare').stdout); assert.match(r.skipped[0].why, /left running/); assert.ok(w.terminal(b))
  const k = w.failing('kill', () => w.team('reload', 'ann')); assert.equal(k.status, 1); assert.match(JSON.parse(k.stdout).skipped[0].why, /could not be ended/); assert.equal(w.live('ann').length, 1)
  const f = w.failing('run', () => w.team('reload', 'ann')), j = JSON.parse(f.stdout); assert.equal(f.status, 1); assert.deepEqual(j.reloaded, []); assert.match(j.skipped[0].why, /did NOT come back/)
})
await t('resume: exit 1 when somebody asked for is not back, 0 when they already run; no second one while another command brings them back', async () => {
  const w = world(); json(w.team('start', 'bob', 'x', ...M)); assert.equal(json(w.team('resume', 'bob')).skipped[0].why, 'already running'); refused(w.team('resume', 'zed'), /never started a member/); refused(w.team('resume', '--dry-rn'), /does not know/); json(w.team('stop', 'bob')); assert.equal(json(w.team('resume', 'bob', '--dry-run')).would[0].name, 'bob'); assert.equal(w.live('bob').length, 0)
  refused(w.failing('ls', () => w.team('resume')), /Herdr gave no answer/)
  const go = () => new Promise((r) => spawn('node', [join(BIN, 'team.mjs'), 'resume', 'bob', '--team', w.teamId], { cwd: w.home, env: { ...w.env, CHATDECK_SPAWN_WAIT_MS: '400' }, stdio: 'ignore' }).on('exit', r)); await Promise.all([go(), go(), go()]); assert.equal(w.live('bob').length, 1); assert.deepEqual(w.file('resuming.json'), {})
})
await t('resume --old-lead keeps the lead that runs when the earlier one can not come back', () => {
  const w = world(), now = w.addMember('lead', { role: 'lead', session: 's-new' }); const row = (a, session) => JSON.stringify({ t: iso(-6e4), kind: 'start', from: 'you', to: 'lead', address: a, role: 'lead', model: 'opus', effort: 'high', ...(session ? { session } : {}) }) + '\n'
  writeFileSync(join(w.dir, 'log.jsonl'), row('t3') + row(now)); refused(w.team('resume', '--old-lead'), /the lead that runs now was kept/); assert.ok(w.terminal(now))
  writeFileSync(join(w.dir, 'log.jsonl'), row('t3', 's-old') + row(now)); assert.equal(json(w.team('resume', '--old-lead')).resumed[0].name, 'lead'); assert.ok(!w.terminal(now)); assert.match(w.runs().at(-1).join(' '), /--resume s-old/)
})
await t('an address given out again: the conversation there now is nobody else\'s, and is not resumed into the team', () => {
  const w = world(); json(w.team('start', 'dev', 'x', ...M)); const a = w.live('dev')[0].address, sid = w.live('dev')[0].labels['chatdeck.session']; w.conv(sid, 'dev words'); w.session(a, sid, 'dev words'); assert.match(w.team('context', 'dev').stdout, /dev words/)
  json(w.team('stop', 'dev')); assert.match(w.team('context', 'dev').stdout, /dev words/); const s = w.state(); s.terminals.push({ address: a, name: 'private', state: 'live', status: 'idle', labels: {}, cwd: w.home }); w.writeState(s); w.session(a, 'private-1', 'my private words')
  const c = w.team('context', 'dev').stdout; assert.match(c, /dev words/); assert.ok(!/private/.test(c), c); json(w.team('resume', 'dev')); assert.match(w.runs().at(-1).join(' '), new RegExp('--resume ' + sid)); assert.ok(w.terminal(a), 'the private one is left alone')
})
await t('stop: one at a time, tells who waits for an answer, drops the keep, says when the work could not be saved', () => {
  const w = world(), ann = w.addMember('ann'), bob = w.addMember('bob'); refused(w.team('stop', 'ann', 'bob'), /one member at a time/); json(w.as(ann, 'send', 'bob', 'which port?', '--expect', '--direct')); json(w.team('keep', 'bob', 'needed')); assert.deepEqual(json(w.team('stop', 'bob')).closedRequests, ['R1'])
  assert.match(w.sent(ann).join('\n'), /bob was stopped, so R1 will not be answered: "which port\?"/); assert.deepEqual(w.file('keeps.json'), {}); refused(w.failing('kill,get,ls', () => w.team('stop', 'ann')), /refused/)
  const r = makeRepo(w), c = w.addMember('worker', { cwd: r.wt }); writeFileSync(join(r.wt, 'a.txt'), 'mine\n'); const o = json(w.team('stop', 'worker')); assert.match(o.snapshot, /team task wip worker/); assert.equal(o.warning, undefined); assert.ok(!w.terminal(c)); assert.match(w.team('task', 'wip', 'worker').stdout, /#?1/)
  const d = w.addMember('worker', { cwd: r.wt }); const gitfile = readFileSync(join(r.wt, '.git'), 'utf8').trim().slice(8); writeFileSync(join(gitfile, 'index'), 'broken'); assert.match(json(w.team('stop', 'worker')).warning, /no snapshot could be made/); assert.ok(!w.terminal(d))
})
await t('keep: a time that has passed or a finished task is refused, a missing task is said, dropping none is said', () => {
  const w = world(); w.addMember('ann'); w.tasks([{ id: 'T1', status: 'done' }, { id: 'T2' }]); refused(w.team('keep', 'ann', 'x', '--until', '2020-01-01'), /has passed/); refused(w.team('keep', 'ann', 'x', '--until', 'T1'), /done already/); refused(w.team('keep', 'ann', 'x', '--until'), /--until needs a value/); refused(w.team('keep', 'drop', 'ann'), /has no keep/)
  assert.match(json(w.team('keep', 'ann', 'x', '--until', 'T99')).warning, /no task T99/); assert.equal(json(w.team('keep', 'ann', 'x', '--until', 'T2')).warning, undefined); json(w.team('keep', 'ann', 'x', '--until', '2h')); assert.equal(json(w.team('keep', 'drop', 'ann')).dropped, 'ann')
})
await t('accept and reject: only the watchdog says --auto, one decision counts, an ended member gets nothing, what a helper still had is free again', () => {
  const w = world(), lead = w.addMember('lead', { role: 'lead' }), h = w.addMember('hh', { life: 'short' }); w.tasks([{ id: 'T1', owner: 'hh', status: 'review' }, { id: 'T2', owner: 'hh', status: 'todo' }]); refused(w.as(h, 'accept', 'T1', '--auto'), /for the watchdog/)
  const a = json(w.as(lead, 'accept', 'T1')); assert.equal(a.stopped, 'hh'); assert.deepEqual(a.backOnBoard, ['T2']); assert.equal(w.task('T2').owner, null); assert.equal(w.task('T1').status, 'done'); refused(w.as(lead, 'accept', 'T2'), /not in Review/)
  const d = w.addMember('dev'); w.tasks([{ id: 'T3', owner: 'dev', status: 'review' }]); assert.equal(json(w.as(lead, 'reject', 'T3', 'fix it')).delivered, true); assert.equal(w.task('T3').status, 'doing'); w.tasks([{ id: 'T3', owner: 'dev', status: 'review' }]); w.set(d, { state: 'finished' }); refused(w.as(lead, 'reject', 'T3', 'fix it'), /dev is not running/); assert.equal(w.task('T3').status, 'review')
  assert.equal(JSON.parse(w.failing('', () => w.team('accept', 'T3', '--auto')).stdout).accepted, 'T3')
})
await t('a worktree is kept while Herdr gives no answer', () => {
  const w = world(), r = makeRepo(w); w.addMember('worker', { cwd: r.wt }); refused(w.failing('ls', () => w.team('worktrees', '--remove', 'worker')), /Herdr gave no answer/); assert.ok(existsSync(r.wt)); refused(w.team('worktrees', '--remove', 'worker'), /still running/); w.set(w.live('worker')[0].address, { state: 'finished' }); assert.equal(json(w.team('worktrees', '--remove', 'worker')).removed, 'worker'); assert.ok(!existsSync(r.wt))
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
