#!/usr/bin/env node
// team.mjs, what a command does with its words: flags (both spellings of a dry run, missing values, unknown ones, times), tasks that change hands, and
// answers, questions and requests that reach the wrong one or nobody. Each check has the ordinary use next to the one that went wrong.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, makeRepo, BIN } from './lib-fakeherdr.mjs'
import { parseWhen } from '../mods/chatdeck/bin/policy.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const json = (r) => { assert.equal(r.status, 0, r.stderr + r.stdout); return JSON.parse(r.stdout) }
const refused = (r, re) => { assert.notEqual(r.status, 0, 'expected a refusal: ' + r.stdout); assert.match(r.stderr + r.stdout, re) }
const iso = (ms = 0) => new Date(Date.now() + ms).toISOString(), H = 3600e3
function world() {
  const w = makeWorld(); mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')); w.env.CHATDECK_SPAWN_WAIT_MS = '0'; w.env.HOME = w.home
  w.file = (f, v) => (v === undefined ? (existsSync(join(w.dir, f)) ? JSON.parse(readFileSync(join(w.dir, f), 'utf8')) : null) : writeFileSync(join(w.dir, f), JSON.stringify(v)))
  w.tasks = (a) => w.file('board.json', { nextId: 50, tasks: a.map((x) => ({ title: x.id, notes: '', status: 'todo', owner: null, after: null, history: [], created: iso(), updated: iso(), ...x })) })
  w.task = (id) => w.board().tasks.find((x) => x.id === id); w.sent = (to) => w.callArgs().filter((c) => c[0] === 'send' && c[1] === to).map((c) => c[2]).join('\n'); w.fyis = (n) => (w.file('fyi.json') || []).filter((x) => x.to === n).map((x) => x.text).join('\n')
  w.end = (a) => { const s = w.state(); s.terminals.find((x) => x.address === a).state = 'finished'; w.writeState(s) }; w.fail = (cmds, fn) => { w.env.FAKE_HC_FAIL = cmds; try { return fn() } finally { delete w.env.FAKE_HC_FAIL } }
  return w
}

await t('times: a number and a unit, or a date; a bare number is neither', () => {
  for (const x of ['5', '30', 'tomorrow', '', 'T3', null]) assert.equal(parseWhen(x), null, String(x)); assert.ok(Math.abs(Date.parse(parseWhen('2h')) - Date.now() - 2 * H) < 5000); assert.equal(parseWhen('2027-01-05'), new Date(2027, 0, 5).toISOString()); assert.equal(parseWhen('2027-01-05T10:00:00Z'), '2027-01-05T10:00:00.000Z'); assert.equal(parseWhen('2027-01-05 09:30'), new Date(2027, 0, 5, 9, 30).toISOString())
})
await t('--since reads the same everywhere and refuses what it can not read', () => {
  const w = world(); w.addMember('ann'); for (const c of [['digest'], ['approvals', '--auto'], ['usage', '--wakes'], ['usage', '--prompts']]) { assert.equal(w.team(...c, '--since', '90m').status, 0, c.join(' ') + w.team(...c, '--since', '90m').stderr); assert.equal(w.team(...c, '--since', '2w').status, 0, c.join(' ')); refused(w.team(...c, '--since', 'yesterday'), /--since is 90m/) }
})
await t('--after-reset only where something can wait for it', () => { const w = world(); w.addMember('ann'); refused(w.team('stop', 'ann', '--after-reset'), /would run now/); assert.equal(w.state().terminals.filter((x) => x.labels['chatdeck.name'] === 'ann').length, 1) })
await t('both spellings of a dry run change nothing', () => {
  const w = world(); w.addMember('lead', { role: 'lead' }); w.tasks([{ id: 'T1', status: 'done' }]); for (const d of ['--dry', '--dry-run']) { assert.deepEqual(json(w.team('board', 'archive', d)).would_archive, ['T1']); refused(w.team('release', '1.2.3', d), /has no dry run/) } assert.ok(w.task('T1'))
  refused(w.team('board', 'archive', '--dri'), /does not know --dri/); assert.deepEqual(json(w.team('board', 'archive')).archived, ['T1']); assert.equal(w.task('T1'), undefined)
  const r = makeRepo(w); w.addMember('worker', { cwd: r.wt }); w.addMember('eve'); w.tasks([{ id: 'T2', owner: 'worker', status: 'doing' }]); for (const d of ['--dry', '--dry-run']) { w.team('task', 'handoff', 'T2', 'eve', d); assert.equal(w.task('T2').owner, 'worker', d) }
})
await t('unknown words are refused with what there is, not read as the default', () => {
  const w = world(); refused(w.team('status'), /team ls/); refused(w.team('task', 'finish', 'T1'), /has no "finish"\. There are: add, show/); refused(w.team('rules', 'ad', 'x'), /team rules list/); refused(w.team('dev', 'onn'), /team dev on \| off/); refused(w.team('micro', 'lst'), /micro/); assert.match(w.team('help', 'task').stdout, /Task board/)
  w.addMember('ann'); refused(w.team('send', 'ann', 'hello', '--expct'), /does not know --expct/); assert.equal(w.sent('t11'), ''); const s = w.team('send', 'ann', 'use the --force flag here'); assert.equal(s.status, 0, s.stderr)
})
await t('a deadline in the past is refused; one to come is taken', () => {
  const w = world(); w.addMember('lead', { role: 'lead' }); const ask = (d) => w.team('ask', 'Ship it?', '--options', 'Yes|No', '--default', 'Yes', '--reversible', 'yes', '--deadline', d); refused(ask('5'), /--deadline/); refused(ask('2020-01-01'), /already past/); assert.equal(json(ask('2h')).asked, 'Q1')
  refused(w.team('task', 'add', 'later', '--not-before', '2020-01-01'), /has passed already/); refused(w.team('task', 'add', 'later', '--not-before', '7'), /needs a time/); assert.equal(w.team('task', 'add', 'later', '--not-before', '2h').status, 0)
})
await t('lists: --all shows all, and an answered question is not waiting for you', () => {
  const w = world(); w.file('requests.json', [{ id: 'R1', from: 'a', to: 'b', text: 'x', status: 'open', at: iso() }, { id: 'R2', from: 'a', to: 'b', text: 'y', status: 'closed', at: iso() }, { id: 'R3', from: 'a', to: 'b', text: 'z', status: 'closed', at: iso() }]); assert.equal(json(w.team('requests', '--all')).length, 3); assert.equal(json(w.team('requests')).length, 1)
  w.file('questions.json', [{ id: 'Q1', q: 'old?', status: 'answered', from: 'lead', at: iso() }, { id: 'Q2', q: 'new?', status: 'open', from: 'lead', at: iso() }]); writeFileSync(join(w.dir, 'log.jsonl'), ['Q1', 'Q2'].map((q) => JSON.stringify({ t: iso(-1000), kind: 'ask', from: 'lead', to: 'you', text: q + ' text', question: q })).join('\n') + '\n')
  const d = w.team('digest').stdout; assert.match(d, /Q2 text/); assert.ok(!/needs[\s\S]*Q1 text/i.test(d.split(/\n\n/)[0]), d)
})
await t('several rules at once, repeated or with commas; a comma inside the brackets is part of the rule', () => {
  const w = world(), f = join(w.home, '.claude', 'settings.local.json'), allow = () => JSON.parse(readFileSync(f, 'utf8')).permissions.allow; json(w.team('perms', '--apply', 'Bash(ls:*)', '--apply', 'Bash(cat:*)')); json(w.team('perms', '--apply', 'Bash(git log:*), Read(src/{a,b}/**)'))
  assert.deepEqual(allow(), ['Bash(ls:*)', 'Bash(cat:*)', 'Bash(git log:*)', 'Read(src/{a,b}/**)']); json(w.team('perms', '--remove', 'Bash(ls:*)', '--remove', 'Bash(cat:*)')); assert.deepEqual(allow(), ['Bash(git log:*)', 'Read(src/{a,b}/**)'])
})
await t('take: taking your own task again keeps where it began; a done one starts clean; a todo one is taken', () => {
  const w = world(), a = w.addMember('ann'); w.tasks([{ id: 'T1', owner: 'ann', status: 'doing', base: 'abc123', takenAt: '2026-01-01T00:00:00Z' }, { id: 'T2' }, { id: 'T3', status: 'done', stage: 'installed', doneAt: iso() }]); assert.match(json(w.as(a, 'task', 'take', 'T1')).note, /already/); assert.equal(w.task('T1').base, 'abc123'); assert.equal(w.task('T1').takenAt, '2026-01-01T00:00:00Z')
  json(w.as(a, 'task', 'take', 'T2')); assert.equal(w.task('T2').owner, 'ann'); json(w.as(a, 'task', 'take', 'T3')); assert.equal(w.task('T3').status, 'doing'); assert.equal(w.task('T3').stage, undefined)
})
await t('done: refused before anything is written when it can not be; an ordinary one works', () => {
  const w = world(); w.addMember('lead', { role: 'lead' }); const a = w.addMember('ann'); w.addMember('bob'); w.tasks([{ id: 'T1', owner: 'bob', status: 'doing' }, { id: 'T2', owner: 'ann', status: 'doing' }, { id: 'T3', owner: 'ann', status: 'done', result: 'was good' }])
  const q = ['--ask', 'Next?', '--options', 'A|B', '--default', 'A', '--reversible', 'yes', '--deadline', '2h']; refused(w.as(a, 'task', 'done', 'T1', 'x', ...q), /only bob or the lead/); refused(w.as(a, 'task', 'done', 'T3', 'x', ...q), /done already: was good/); refused(w.as(a, 'task', 'done', 'T9', 'x', ...q), /no task T9/); assert.equal((w.file('questions.json') || []).length, 0)
  const r = w.as(a, 'task', 'done', 'T2', 'all good'); assert.equal(r.status, 0, r.stderr); assert.equal(w.task('T2').status, 'done')
})
await t('move: Done and Doing mean the same as with done and take', () => {
  const w = world(), a = w.addMember('ann'); w.addMember('lead', { role: 'lead' }); w.tasks([{ id: 'T1', owner: 'ann' }, { id: 'T2', after: 'T1' }, { id: 'T3', parent: 'T1', status: 'doing', owner: 'bob' }, { id: 'T4' }, { id: 'T5', owner: 'ann', not_before: iso(H) }])
  refused(w.team('task', 'move', 'T1', 'done'), /open subtasks: T3/); refused(w.team('task', 'move', 'T2', 'doing'), /comes after T1/); refused(w.team('task', 'move', 'T4', 'doing'), /no owner/); refused(w.team('task', 'move', 'T5', 'doing'), /locked until/); refused(w.as(a, 'task', 'move', 'T1', 'done'), /open subtasks|finish it with/)
  json(w.team('task', 'move', 'T1', 'doing')); assert.equal(w.task('T1').status, 'doing'); json(w.team('task', 'move', 'T3', 'done')); json(w.team('task', 'move', 'T1', 'done')); assert.equal(w.task('T1').stage, 'done'); json(w.team('task', 'move', 'T1', 'todo')); assert.equal(w.task('T1').stage, undefined); json(w.as(a, 'task', 'move', 'T4', 'doing')); assert.equal(w.task('T4').owner, 'ann')
})
await t('assign and remove tell whoever has the task, and only somebody who runs can be given one', () => {
  const w = world(), a = w.addMember('ann'), b = w.addMember('bob'), c = w.addMember('carl'); w.end(c); w.tasks([{ id: 'T1', owner: 'ann', status: 'doing' }, { id: 'T2' }]); refused(w.team('task', 'assign', 'T1', 'carl'), /carl|ended|not running/); assert.equal(w.task('T1').owner, 'ann')
  json(w.team('task', 'assign', 'T1', 'bob')); assert.match(w.sent(b), /T1 is yours now/); assert.match(w.fyis('ann'), /T1 .* went to bob/); assert.match(json(w.team('task', 'assign', 'T1', 'bob')).note, /already/); json(w.team('task', 'remove', 'T1')); assert.match(w.fyis('bob'), /taken off the board/)
  const h = w.addMember('hh', { life: 'short' }); w.tasks([{ id: 'T4', owner: 'hh', status: 'doing' }]); assert.match(json(w.team('task', 'remove', 'T4')).stillRunning, /team stop hh/); assert.ok(w.terminal(h)); assert.ok(a)
})
await t('a message that can not be sent leaves the request open; sent, it closes it; the wrong person is refused', () => {
  const w = world(), a = w.addMember('ann'), b = w.addMember('bob'), c = w.addMember('carl'); w.addMember('lead', { role: 'lead' }); const st = () => w.file('requests.json').find((x) => x.id === 'R1').status; json(w.as(a, 'send', 'bob', 'which port?', '--expect', '--direct'))
  refused(w.as(b, 'send', 'carl', '8080', '--re', 'R1', '--direct'), /asked by ann, not carl/); assert.equal(st(), 'open'); const f = w.fail('send', () => w.as(b, 'send', 'ann', '8080', '--re', 'R1', '--direct')); assert.notEqual(f.status, 0); assert.equal(st(), 'open'); json(w.as(b, 'send', 'ann', '8080', '--re', 'R1', '--direct')); assert.notEqual(st(), 'open'); assert.match(w.sent(a), /8080/); assert.equal(w.sent(c), '')
})
await t('dismissing a question tells the member who asked; an answered one is not dismissed, a dismissed one not answered', () => {
  const w = world(); w.addMember('lead', { role: 'lead' }); const a = w.addMember('ann'); const q = json(w.as(a, 'ask', 'Port?', '--options', '80|90', '--default', '80', '--reversible', 'yes', '--deadline', '2h')).asked; json(w.raw ? w.raw('drop-question', q) : w.team('drop-question', q)); assert.match(w.fyis('ann'), /was dismissed without an answer: "Port\?"/)
  refused(w.team('answer', q, '80'), /was dropped/); refused(w.team('drop-question', q), /is dropped already/); refused(w.team('drop-question', 'Q99'), /no such question/)
})
await t('--now stops the turn only once the rest of the command is known to be right', () => {
  const w = world(); w.addMember('lead', { role: 'lead' }); const a = w.addMember('ann', { status: 'working' }); const stops = () => w.callArgs().filter((c) => c[0] === 'interrupt').length
  refused(w.team('send', 'ann', 'stop', '--now', '--re', 'R77'), /R77/); refused(w.team('send', 'ann', 'stop', '--now', '--fyi'), /use one of them/); refused(w.team('send', 'ann', 'stop', '--now', '--nwo'), /does not know/); assert.equal(stops(), 0); assert.equal(w.sent(a), ''); const r = w.team('send', 'ann', 'stop now', '--now'); assert.equal(r.status, 0, r.stderr); assert.match(w.sent(a), /stop now/)
})
await t('handoff: not a finished or waiting task unless forced; the old owner need not run', () => {
  const w = world(), r = makeRepo(w), old = w.addMember('worker', { cwd: r.wt }); w.addMember('eve'); w.tasks([{ id: 'T1', owner: 'worker', status: 'done' }, { id: 'T2', owner: 'worker', after: 'T3' }, { id: 'T3', owner: 'worker', status: 'doing' }]); refused(w.team('task', 'handoff', 'T1', 'eve'), /is done already/); refused(w.team('task', 'handoff', 'T2', 'eve'), /comes after T3/)
  w.end(old); json(w.team('task', 'handoff', 'T3', 'eve')); assert.equal(w.task('T3').owner, 'eve')
})
await t('--fixes and --commit name something that exists', () => {
  const w = world(), r = makeRepo(w), a = w.addMember('worker', { cwd: r.wt }); w.addMember('lead', { role: 'lead' }); refused(w.team('task', 'add', 'x', '--fixes', 'T77'), /no such task/); w.tasks([{ id: 'T1', owner: 'worker', status: 'doing' }]); refused(w.as(a, 'task', 'done', 'T1', 'ok', '--commit', 'deadbeef'), /no such commit/); assert.equal(w.task('T1').status, 'doing')
  const sha = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: r.wt, encoding: 'utf8' }).stdout.trim(); const d = w.as(a, 'task', 'done', 'T1', 'ok', '--commit', sha.slice(0, 9)); assert.equal(d.status, 0, d.stderr)
})
await t('verify finds the checks of the member that reported, also when the task has another owner now', () => {
  const w = world(), r = makeRepo(w), a = w.addMember('worker', { cwd: r.wt }); w.addMember('eve'); w.addMember('lead', { role: 'lead' }); w.tasks([{ id: 'T1', owner: 'worker', status: 'doing', takenAt: iso(-H) }]); const at = (...c) => spawnSync('node', [join(BIN, 'team.mjs'), ...c, '--team', w.teamId], { encoding: 'utf8', cwd: r.wt, env: { ...w.env, HC_TERMINAL_ID: a } })
  assert.equal(at('check', 'true').status, 0); const d = at('task', 'done', 'T1', 'ok'); assert.equal(d.status, 0, d.stderr); assert.equal(w.task('T1').evidence.member, 'worker'); json(w.team('task', 'assign', 'T1', 'eve')); const v = json(w.team('verify', 'T1', '--json')); assert.equal(v.pass, true, JSON.stringify(v)); assert.ok(v.checks.length)
})
await t('smoke, spec add and the child programs report their own failure', () => {
  const w = world(); refused(w.team('spec', 'add', 'x', '--from', w.home), /no such file for --from/); refused(w.team('spec', 'add', 'x', '--from'), /--from needs a value/); refused(w.team('heal', 'nonsense'), /./); refused(w.team('smoke', '--mod'), /--mod needs a value/)
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
