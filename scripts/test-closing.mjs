#!/usr/bin/env node
// B10: closing idle members by judgement. Hard keeps (task, dirty tree, unmerged commits, owed request, open question, lead keep) make a member
// never a candidate; clear closes are settled in code; unclear ones go to the lead as ONE batched line and close after the countdown unless kept.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, makeRepo, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld(); const R = makeRepo(w, 'dev'); const { g, wt } = R
const C = await import('../mods/chatdeck/bin/closing.mjs')
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const lead = w.addMember('lead', { role: 'lead' }), dev = w.addMember('dev', { cwd: wt, session: '11111111-2222-3333-4444-555555555555' }), ops = w.addMember('ops')
const J = (f, o) => writeFileSync(join(w.dir, f), JSON.stringify(o))
const task = (o) => ({ created: 'x', updated: 'x', history: [], ...o })
const H = 3600e3
const ctx = (o = {}) => ({ name: 'dev', tasks: [], reqs: [], questions: [], keeps: {}, cwd: wt, refs: ['main'], t: Date.now(), ...o })

await t('hard keeps: a task in doing/review/blocked, an owed request, a question to the person, a lead keep', () => {
  assert.deepEqual(C.hardKeeps(ctx()), [])
  for (const st of ['doing', 'review', 'blocked']) assert.match(C.hardKeeps(ctx({ tasks: [task({ id: 'T1', status: st, owner: 'dev' })] }))[0], new RegExp('T1 in ' + st))
  assert.deepEqual(C.hardKeeps(ctx({ tasks: [task({ id: 'T1', status: 'done', owner: 'dev' })] })), [])
  assert.match(C.hardKeeps(ctx({ reqs: [{ id: 'R2', to: 'dev', from: 'lead' }] }))[0], /owes an answer to R2/); assert.match(C.hardKeeps(ctx({ reqs: [{ id: 'R2', to: 'lead', from: 'dev' }] }))[0], /waits for an answer to R2/, 'closed, its request would go too'); assert.deepEqual(C.hardKeeps(ctx({ reqs: [{ id: 'R2', to: 'lead', from: 'ops' }, { id: 'R3', to: 'lead', from: 'dev', xteam: 'other' }] })), [])
  assert.match(C.hardKeeps(ctx({ questions: [{ id: 'Q1', from: 'dev' }] }))[0], /open question to the person \(Q1\)/)
  assert.match(C.hardKeeps(ctx({ keeps: { dev: { why: 'review pending', until: null } } }))[0], /kept by the lead: review pending/)
})
await t('a keep lapses on its condition: a task done, or a time passed', () => {
  const kt = { dev: { why: 'x', until: { task: 'T9' } } }
  assert.equal(C.hardKeeps(ctx({ keeps: kt, tasks: [task({ id: 'T9', status: 'doing', owner: 'ops' })] })).length, 1)
  assert.equal(C.hardKeeps(ctx({ keeps: kt, tasks: [task({ id: 'T9', status: 'done', owner: 'ops' })] })).length, 0)
  const now = Date.now()
  assert.equal(C.hardKeeps(ctx({ keeps: { dev: { until: { at: new Date(now + H).toISOString() } } } })).length, 1)
  assert.equal(C.hardKeeps(ctx({ keeps: { dev: { until: { at: new Date(now - H).toISOString() } } } })).length, 0)
})
await t('hard keeps: uncommitted work, and commits that are in no install or merge (until an installed commit or main has them)', () => {
  writeFileSync(join(wt, 'x.txt'), 'x\n'); assert.match(C.hardKeeps(ctx()).join(), /uncommitted work/); g(wt, 'add', '-A'); g(wt, 'commit', '-q', '-m', 'work')
  assert.match(C.hardKeeps(ctx()).join(), /1 commit in no install or merge/)
  assert.deepEqual(C.hardKeeps(ctx({ refs: [g(wt, 'rev-parse', 'HEAD'), 'main'] })), [], 'an install that holds the head clears it')
  g(R.repo, 'merge', '-q', '--ff-only', 'work/dev'); assert.deepEqual(C.hardKeeps(ctx()), [], 'so does a merge into main')
})
await t('judge: a recent idle is left alone; 1-6 h with nothing pending asks; 6 h and more with nothing pending closes; pending work on its files asks', () => {
  assert.equal(C.judge(ctx(), 30 * 60e3).verdict, 'wait')
  const a = C.judge(ctx(), 3 * H); assert.equal(a.verdict, 'ask'); assert.equal(a.idleMin, 180)
  assert.equal(C.judge(ctx(), 7 * H).verdict, 'close')
  const tasks = [task({ id: 'T1', status: 'done', owner: 'dev', done: { files: ['mods/chatdeck/bin/coord.js'] }, updated: '2026-12-11' }), task({ id: 'T2', title: 'Fix lib coord.js ordering', status: 'todo' })]
  const r = C.judge(ctx({ tasks }), 7 * H); assert.equal(r.verdict, 'ask'); assert.match(r.why, /pending T2/); assert.equal(r.last, 'T1')
  assert.equal(C.judge(ctx({ tasks: [...tasks, task({ id: 'T3', status: 'doing', owner: 'dev' })] }), 7 * H).verdict, 'keep')
})
await t('the batched line names every candidate once, with idle, last task, why, resumable, and the countdown', () => {
  const l = C.candidateLine([{ name: 'dev', idleMin: 180, last: 'T10', why: 'nothing pending touches its work' }, { name: 'ops', idleMin: 90, last: null, why: 'pending T4 touches 1 file it worked on' }], 30)
  assert.match(l, /^Close candidates: dev \(idle 3h, last T10, nothing pending touches its work; resumable\); ops \(idle 90 min, pending T4/); assert.match(l, /team keep <member> "<why>"; the rest close in 30 min\.$/)
})
const state = () => { try { return JSON.parse(readFileSync(join(w.dir, 'watch-state.json'), 'utf8')) } catch { return { members: {}, idleSince: null, idleNudged: false, limitStopped: {}, emptySince: null } } }
const setIdle = (name, ms) => { const s = state(); s.members = s.members || {}; s.members[name] = { ...(s.members[name] || {}), state: 'idle', since: Date.now() - ms }; const tm = w.state().terminals.find((x) => (x.labels || {})['chatdeck.name'] === name); if (tm) s.members[name].address = tm.address; writeFileSync(join(w.dir, 'watch-state.json'), JSON.stringify(s)) }
const watch = () => spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env })
const sends = (to, re) => w.callArgs().filter((c) => c[0] === 'send' && c[1] === to && re.test(c[2] || '')).length
const startLog = (n, a) => writeFileSync(join(w.dir, 'log.jsonl'), (existsSync(join(w.dir, 'log.jsonl')) ? readFileSync(join(w.dir, 'log.jsonl'), 'utf8') : '') + JSON.stringify({ t: '2026-12-11T00:00:00Z', kind: 'start', from: 'lead', to: n, address: a, role: 'implementer' }) + '\n')
startLog('dev', dev); startLog('ops', ops); J('board.json', { nextId: 5, tasks: [] }); J('requests.json', []); J('questions.json', [])
const kills = () => w.callArgs().filter((c) => c[0] === 'kill').length
await t('idle_close off (the default): candidates are only listed to the lead, once; nobody is stopped, however long idle', () => {
  setIdle('lead', 9 * H); setIdle('dev', 3 * H); setIdle('ops', 7 * H); watch(); setIdle('dev', 3 * H); setIdle('ops', 7 * H)
  const k0 = kills(), r = watch(); assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.equal(sends(lead, /Close candidates: .*dev.*ops.*Idle closing is off: nothing closes by itself.*idle_close=on/s), 1, w.calls().join('\n')); assert.doesNotMatch(w.callArgs().filter((c) => c[0] === 'send').map((c) => c[2]).join(), /the rest close in/)
  for (let i = 0; i < 3; i++) { setIdle('dev', 30 * H); setIdle('ops', 30 * H); watch() }
  assert.equal(sends(lead, /Close candidates/), 1, 'listed once'); assert.equal(kills(), k0); assert.ok(w.terminal(dev) && w.terminal(ops)); assert.ok(!existsSync(join(w.dir, 'ended.json')), 'no ended record')
  assert.ok(!w.log().some((x) => x.kind === 'stop'), 'no stop in the log'); assert.deepEqual(state().closing.pending, {})
  const d = spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--dry'], { encoding: 'utf8', cwd: w.home, env: w.env }); assert.match(d.stdout, /dev: close candidate .*idle_close is off/)
})
await t('idle_close on (team heal set idle_close=on, developer mode): the behaviour below is unchanged', () => {
  w.team('dev', 'on'); const h = spawnSync('node', [join(BIN, 'heal.mjs'), 'set', 'idle_close=on'], { encoding: 'utf8', env: w.env }); assert.equal(h.status, 0, h.stdout + h.stderr)
  assert.equal(JSON.parse(readFileSync(join(w.app, 'chatdeck-data', 'heal', 'config.json'), 'utf8')).idle_close, true)
  const s = state(); s.closing = { pending: {} }; writeFileSync(join(w.dir, 'watch-state.json'), JSON.stringify(s))   // as after turning it on: nothing announced
})
await t('T132 idle_close on: candidates are NOT told to the lead; the countdown runs quietly; kept ones are dropped; the rest close after it, each logged', () => {
  setIdle('lead', 5 * H); setIdle('dev', 3 * H); setIdle('ops', 2 * H); watch()   // first sight sets state; set again so the idle age holds
  setIdle('dev', 3 * H); setIdle('ops', 2 * H)
  const r = watch(); assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.equal(sends(lead, /Close candidates/), 1, 'only the listing from the off state: nothing new for the lead'); assert.ok(state().closing.pending.dev && state().closing.pending.ops, 'the countdown runs'); assert.equal(state().closing.announced, true)
  assert.ok(w.log().some((x) => x.kind === 'watch' && x.to === 'dev' && /close candidate .*closes in 30 min unless kept \(the lead is not told\)/.test(x.text)))
  watch(); assert.equal(sends(lead, /Close candidates/), 1, 'still nothing'); assert.ok(w.terminal(dev) && w.terminal(ops), 'nobody closed yet')
  const k = w.team('keep', 'ops', 'review pending', '--until', 'T9'); assert.equal(k.status, 0, k.stderr + k.stdout)
  const s = state(); for (const n of Object.keys(s.closing.pending)) s.closing.pending[n] = Date.now() - 31 * 60e3; writeFileSync(join(w.dir, 'watch-state.json'), JSON.stringify(s))
  const msgs = sends(lead, /./); watch()
  assert.ok(!w.terminal(dev), 'dev closed after the countdown'); assert.ok(w.terminal(ops), 'ops kept')
  const e = JSON.parse(readFileSync(join(w.dir, 'ended.json'), 'utf8')); assert.ok(e.dev); assert.match(e.dev.why, /idle close/); assert.equal(e.ops, undefined)
  assert.ok(w.log().some((x) => x.kind === 'stop' && x.to === 'dev' && /closed \(idle close\)/.test(x.text)))
  assert.ok(w.log().some((x) => x.kind === 'watch' && x.to === 'dev' && /^closed: idle/.test(x.text)), 'the close is logged')
  assert.equal(sends(lead, /dev was closed|dev.*team resume dev/), 0, 'no message of its own'); assert.equal(sends(lead, /./), msgs, 'the lead was not woken at all')
  assert.equal(state().closing.closedNote.length, 1); assert.equal(state().closing.closedNote[0].name, 'dev')
})
await t('T132 the close rides along with the next message the lead gets anyway (held reports), once', () => {
  writeFileSync(join(w.dir, 'held-reports.json'), JSON.stringify([{ at: new Date(Date.now() - 10 * 60e3).toISOString(), from: 'ops', envelope: '<team-message from="ops">routine note</team-message>' }]))
  setIdle('lead', 5 * H); const before = sends(lead, /routine note/); watch()
  assert.equal(sends(lead, /routine note.*Closed idle by the watchdog: dev \(idle \d+ min; team resume dev\)\./s), before + 1, w.calls().join('\n')); assert.deepEqual(state().closing.closedNote, [])
  writeFileSync(join(w.dir, 'held-reports.json'), JSON.stringify([{ at: new Date(Date.now() - 10 * 60e3).toISOString(), from: 'ops', envelope: '<team-message from="ops">second note</team-message>' }])); watch()
  assert.equal(sends(lead, /second note/), 1); assert.equal(sends(lead, /second note.*Closed idle/s), 0, 'not repeated')
})
await t('T132 per team: team idleclose on/off in team.json beats the global heal setting; a team that never chose follows it', () => {
  const C = (info, g) => import('../mods/chatdeck/bin/closing.mjs').then((m) => m.idleCloseOf(info, g))
  return Promise.all([C(null, true), C({ idle_close: false }, true), C({ idle_close: true }, false), C({}, false)]).then(([a, b, c, d]) => { assert.equal(a.on, true); assert.equal(b.on, false); assert.equal(c.on, true); assert.equal(d.on, false); assert.equal(b.own, true); assert.equal(a.own, false) })
})
await t('T132 foldClosed puts the line inside the message, before the closing tag; no line, no change', async () => {
  const M = await import('../mods/chatdeck/bin/closing.mjs')
  assert.equal(M.foldClosed('<team-message from="watchdog">hi</team-message>', 'Closed x.'), '<team-message from="watchdog">hi Closed x.</team-message>'); assert.equal(M.foldClosed('plain', 'Closed x.'), 'plain\n\nClosed x.'); assert.equal(M.foldClosed('plain', ''), 'plain'); assert.equal(M.closedLine([]), '')
})
await t('a closed member can be resumed by name (nothing is lost)', () => {
  const r = w.team('resume', 'dev'); assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).resumed.length, 1, r.stdout)
})
await t('the first pass after a start still runs a clear close (idle 7 h) through the quiet countdown; the person can still keep it', () => {
  const s = state(); s.closing = { pending: {} }; writeFileSync(join(w.dir, 'watch-state.json'), JSON.stringify(s))   // as after an install: nothing announced yet
  setIdle('ops', 7 * H); w.team('keep', 'drop', 'ops'); const before = sends(lead, /Close candidates: ops/)
  watch(); assert.ok(w.terminal(ops), 'not closed on the first pass'); assert.equal(sends(lead, /Close candidates: ops \(idle 7h/), before, 'the lead is not told'); assert.ok(state().closing.pending.ops, 'the countdown started'); assert.equal(state().closing.announced, true)
  const s2 = state(); s2.closing.pending.ops = Date.now() - 31 * 60e3; writeFileSync(join(w.dir, 'watch-state.json'), JSON.stringify(s2)); watch(); assert.ok(!w.terminal(ops), 'closed after the countdown')
})
await t('later a clear close (idle 7 h, nothing pending) is settled in code: closed at once, the lead is not woken, the close waits for the next message', () => {
  const late = w.addMember('late'); startLog('late', late); setIdle('late', 7 * H); const before = sends(lead, /late was closed/)
  watch(); assert.ok(!w.terminal(late), 'late closed'); assert.equal(sends(lead, /late was closed/), before, 'no message of its own'); assert.ok(state().closing.closedNote.some((c) => c.name === 'late'))
})
await t('team keep: lead or person only; list; drop; bad --until refused', () => {
  const ghost = w.addMember('kept', { role: 'implementer' }); startLog('kept', ghost)
  const refused = w.as(ghost, 'keep', 'kept', 'because'); assert.notEqual(refused.status, 0); assert.match(refused.stderr + refused.stdout, /lead's/)
  const ok = w.as(lead, 'keep', 'kept', 'waiting for the person', '--until', '2h'); assert.equal(ok.status, 0, ok.stderr)
  const l = JSON.parse(w.team('keep', 'list').stdout); assert.equal(l.find((x) => x.member === 'kept').holds, true)
  assert.notEqual(w.team('keep', 'kept', 'x', '--until', 'someday').status, 0)
  assert.equal(w.team('keep', 'nobody', 'x').status === 0, false)
  w.team('keep', 'drop', 'kept'); assert.equal(JSON.parse(w.team('keep', 'list').stdout).some((x) => x.member === 'kept'), false)
})
await t('team jev stats shows the idle-close regret rate (closed, then resumed within hours)', () => {
  const r = w.team('jev', 'stats'); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /idle closes: \d+, resumed within 4 h \(regret\) \d+ \(\d+%\)/, r.stdout)
  const j = JSON.parse(w.team('jev', 'stats', '--json').stdout); assert.ok(j.idle_close.closed >= 1, JSON.stringify(j.idle_close)); assert.ok(j.idle_close.regretted >= 1, 'dev was closed, then resumed: ' + JSON.stringify(j.idle_close))
})
await t('Jev offers a closed member whose files the new task names, before a fresh one; --new starts anyway', () => {
  writeFileSync(join(wt, 'feature-x.txt'), 'wip\n')
  const ended = JSON.parse(readFileSync(join(w.dir, 'ended.json'), 'utf8')); ended.dev = { ...ended.dev, session: '11111111-2222-3333-4444-555555555555', resumedAt: null, role: 'implementer' }; J('ended.json', ended)
  const env = { ...w.env, TYPESAFE_API_KEY: 'test-key', CHATDECK_JEV: 'on', HC_TERMINAL_ID: lead }   // as the lead (the person's own starts skip Jev)
  // A33: the lead starts only once the scope round is done, and a full member only with --reason (test-enforce covers both)
  { const f = join(w.dir, 'team.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), scopeSkipped: { at: 'x', by: 'test', words: 'test' } })) }
  const r = spawnSync('node', [join(BIN, 'team.mjs'), 'start', 'fresh', 'extend feature-x.txt with more', '--role', 'implementer', '--reason', 'test', '--model', 'sonnet', '--effort', 'low', '--team', w.teamId], { encoding: 'utf8', cwd: w.home, env })
  assert.equal(r.status, 0, r.stderr); const o = JSON.parse(r.stdout); assert.equal(o.offered, 'dev', r.stdout); assert.match(o.note, /team resume dev/); assert.equal(o.started, undefined)
  assert.ok(readFileSync(join(w.dir, 'log.jsonl'), 'utf8').includes('"kind":"offer"'))
  const none = spawnSync('node', [join(BIN, 'team.mjs'), 'start', 'fresh2', 'something unrelated to any file', '--role', 'implementer', '--reason', 'test', '--model', 'sonnet', '--effort', 'low', '--team', w.teamId], { encoding: 'utf8', cwd: w.home, env })
  assert.equal(JSON.parse(none.stdout || '{}').offered, undefined, 'no overlap, no offer')
})
await t('CHATDECK_NO_IDLE_CLOSE turns it off; --dry only says what it would do', () => {
  setIdle('kept', 7 * H); const n = w.callArgs().filter((c) => c[0] === 'kill').length
  const d = spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--dry'], { encoding: 'utf8', cwd: w.home, env: w.env }); assert.match(d.stdout, /kept: would close/); assert.equal(w.callArgs().filter((c) => c[0] === 'kill').length, n)
  spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: { ...w.env, CHATDECK_NO_IDLE_CLOSE: '1' } }); assert.ok(w.terminal(w.state().terminals.find((x) => (x.labels || {})['chatdeck.name'] === 'kept').address))
})
await t('T169: Coordination leaves a kept member out of the closing countdown at once (lib/keeps.js), by the same rule as bin/closing.mjs', async () => {
  const K = await import('../mods/chatdeck/lib/keeps.js'), now = Date.now(), tasks = [{ id: 'T1', status: 'doing' }, { id: 'T2', status: 'done' }]
  const pending = { a: now - 1000, b: now - 1000, c: now - 1000, d: now - 1000, e: now - 1000, z: 0 }
  const keeps = { a: { why: 'kept from Coordination', until: null }, b: { until: { task: 'T1' } }, c: { until: { task: 'T2' } }, d: { until: { at: new Date(now - 60000).toISOString() } }, e: { until: { at: new Date(now + 60000).toISOString() } } }
  assert.deepEqual(K.closingOf(pending, keeps, tasks, now).map((x) => x.name), ['c', 'd'], 'kept a, b, e gone; lapsed keeps c, d and the unkept stay; at 0 is not closing')
  assert.deepEqual(K.closingOf(pending, {}, tasks, now).map((x) => x.name), ['a', 'b', 'c', 'd', 'e']); assert.deepEqual(K.closingOf(null, null, null), [])
  for (const [n, k] of Object.entries(keeps)) assert.equal(K.keepHolds(k, tasks, now), C.keepHolds(k, tasks, now), 'same rule as closing.mjs for ' + n)
  const src = readFileSync(new URL('../mods/chatdeck/lib/coord.js', import.meta.url), 'utf8'); assert.match(src, /d\.closing = closingOf\(ws\?\.closing\?\.pending, await rj\("keeps\.json"/)
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
