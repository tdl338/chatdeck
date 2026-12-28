#!/usr/bin/env node
// What the check of the third round's changes found: the wrong conversation or lead after a resume, members taken for ended, work a snapshot could not hold,
// and texts that said the opposite. Each with the ordinary use next to it.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync, spawn } from 'node:child_process'
import { makeWorld, makeRepo, BIN } from './lib-fakeherdr.mjs'
import * as WIP from '../mods/chatdeck/bin/wip.mjs'
import * as K from '../mods/chatdeck/bin/teamkit.mjs'
import * as D from '../mods/chatdeck/bin/usagelimit.mjs'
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

const row = (w, ...r) => writeFileSync(join(w.dir, 'log.jsonl'), r.map((x) => JSON.stringify({ t: iso(-1000), ...x }) + '\n').join('')), start = (to, address, session, o = {}) => ({ kind: 'start', from: 'lead', to, address, session, role: 'implementer', life: 'worker', model: 'haiku', effort: 'low', text: 'x', ...o })
const plan = (w, ...a) => JSON.parse(w.team('resume', '--dry', ...a).stdout), sid = (p, n) => (p.would.find((x) => x.name === n) || {}).session

await t('resume: the conversation of the last run of that name, not of an earlier one or of whoever had the address later', () => {
  let w = world(); row(w, start('bob', 't20', 'sid-bob'), start('alice', 't20', 'sid-alice')); w.session('t20', 'sid-alice', 'a'); let p = plan(w); assert.equal(sid(p, 'bob'), 'sid-bob'); assert.equal(sid(p, 'alice'), 'sid-alice')
  w = world(); row(w, start('bob', 't20', 's1'), start('bob', 't30', 's2')); w.file('ended.json', { bob: { name: 'bob', address: 't20', session: 's1' } }); assert.equal(sid(plan(w), 'bob'), 's2')
  w = world(); row(w, start('bob', 't20', 's1')); w.session('t20', 's1b', 'after a clear'); assert.equal(sid(plan(w), 'bob'), 's1b', 'the ordinary case: the last conversation its terminal had')
})
await t('hc ls answers and hc get does not: nobody is taken for ended', () => {
  const w = world(), a = w.addMember('ann'), R = makeRepo(w, 'ann'); row(w, start('ann', a, 's1')); const n = w.runs().length
  for (const c of [['resume'], ['resume', 'ann'], ['worktrees', '--remove', 'ann'], ['start', 'ann', 'x', ...M]]) refused(w.failing('get', () => w.team(...c)), /Herdr gave no answer/); refused(w.failing('get', () => w.raw('delete', 'chatdeck')), /Herdr gave no answer/); assert.ok(existsSync(R.wt)); assert.ok(existsSync(w.dir)); assert.equal(w.runs().length, n)
  json(w.team('resume')); assert.equal(w.live('ann').length, 1); w.set(a, { state: 'finished' }); json(w.team('resume', 'ann')); assert.equal(w.live('ann').length, 1, 'one that has ended comes back')
})
await t('resume --old-lead: when the earlier lead does not start, the command says so and fails; when it can, the one that ran comes back', () => {
  const mk = () => { const w = world(), a = w.addMember('lead', { role: 'lead' }); w.file('team.json', { ...w.file('team.json'), lead: a }); row(w, start('lead', 't5', 'old', { role: 'lead' }), start('lead', a, 'cur', { role: 'lead' })); w.session('t5', 'old', 'o'); w.session(a, 'cur', 'c'); return w }
  let w = mk(); const r = w.failing('run', () => w.team('resume', '--old-lead')); assert.equal(r.status, 1); assert.match(r.stdout, /team resume lead/); assert.equal(w.live('lead').length, 0); json(w.team('resume', 'lead')); assert.ok(w.live('lead')[0].argv.includes('cur'))
  w = mk(); json(w.team('resume', '--old-lead')); assert.ok(w.live('lead')[0].argv.includes('old'))
})
await t('Stop team, then a plain team resume: everybody is back with their requests, and nobody was told to carry on without the others', () => {
  const w = world(), a = w.addMember('ann'), b = w.addMember('bob'); row(w, start('ann', a, 's1'), start('bob', b, 's2')); w.session(a, 's1', 'x'); w.session(b, 's2', 'x'); w.file('requests.json', [{ id: 'R1', from: 'ann', to: 'bob', text: 'q?', status: 'open', at: iso() }])
  for (const n of ['bob', 'ann']) json(w.team('stop', n, '--reason', 'Stop team')); assert.deepEqual(w.sent(a), []); assert.equal(w.file('requests.json')[0].status, 'open'); json(w.team('resume')); assert.equal(w.live('ann').length + w.live('bob').length, 2)
  json(w.team('stop', 'bob')); assert.equal(w.file('requests.json')[0].status, 'closed'); assert.match(w.sent(w.live('ann')[0].address).join(), /R1 will not be answered/); json(w.team('resume')); assert.equal(w.live('bob').length, 0, 'one stopped by itself stays stopped')
})
await t('rules list --all shows every rule; without it, those of this team', () => {
  const w = world(); mkdirSync(join(w.data), { recursive: true }); json({ status: 0, stdout: '{}' }); const add = (x, ...f) => assert.equal(w.team('rules', 'add', x, ...f).status, 0)
  add('write short sentences', '--scope', 'team'); json(w.raw('new', 'beta', '--goal', 'g', '--no-lead')); const r = w.raw('rules', 'list', '--team', 'beta'), all = w.raw('rules', 'list', '--all', '--team', 'beta'); assert.ok(!/short sentences/.test(r.stdout), r.stdout); assert.match(all.stdout, /Every stored rule:[\s\S]*short sentences/)
})
await t('tools: a member that did not come back is not said to wait for a reload; one that works is', () => {
  const w = world(), a = w.addMember('ann'); w.session(a, 's1', 'x'); row(w, start('ann', a, 's1')); w.set(a, { status: 'working' }); assert.match(json(w.team('tools', 'ann', 'lean')).reloaded.queued, /once it is idle/); w.file('kit-reload.json', {}); w.set(a, { status: 'idle' })
  const r = w.failing('run', () => w.team('tools', 'ann', 'all')); assert.equal(r.status, 1, r.stdout); assert.ok(!/once it is idle/.test(r.stdout)); assert.deepEqual(w.file('kit-reload.json'), {})
})
await t('assign: the new owner starts from where it is, not from where the former one began; a todo task tells its former owner too', () => {
  const w = world(), a = w.addMember('ann'); w.addMember('bob'); w.tasks([{ id: 'T1', owner: 'bob', status: 'doing', base: 'abc', takenAt: '2026-01-01T00:00:00Z' }, { id: 'T2', owner: 'bob' }]); json(w.team('task', 'assign', 'T1', 'ann')); assert.notEqual(w.task('T1').base, 'abc'); assert.ok(Date.parse(w.task('T1').takenAt) > Date.now() - 60000)
  json(w.team('task', 'assign', 'T2', 'ann')); const f = w.file('fyi.json').filter((x) => x.to === 'bob').map((x) => x.text); assert.ok(f.some((x) => /T1.*stop working/.test(x))); assert.ok(f.some((x) => /T2.*no longer yours/.test(x)))
})
await t('done --commit: one, several, a range or with its branch; one that is not there is refused', () => {
  const w = world(), R = makeRepo(w, 'ann'), a = w.addMember('ann', { cwd: R.wt }); writeFileSync(join(R.wt, 'b'), '1'); R.g(R.wt, 'add', '.'); R.g(R.wt, 'commit', '-qm', 'b'); const h = R.g(R.wt, 'rev-parse', '--short', 'HEAD'), b = R.base.slice(0, 9)
  for (const c of [h, b + '..' + h, b + ', ' + h, 'work/ann: ' + h, h + ' (work/ann)']) { w.tasks([{ id: 'T1', owner: 'ann', status: 'doing' }]); const r = w.as(a, 'task', 'done', 'T1', 'ok', '--commit', c); assert.equal(r.status, 0, c + r.stderr) }
  for (const c of ['deadbeef1', h + '..deadbeef1']) { w.tasks([{ id: 'T1', owner: 'ann', status: 'doing' }]); refused(w.as(a, 'task', 'done', 'T1', 'ok', '--commit', c), /no such commit in/) }
})
await t('small ones: --json where JSON comes anyway, a held send with a mistyped flag, keep until a removed task, a name without letters', () => {
  const w = world(); w.addMember('lead', { role: 'lead' }); w.addMember('ann'); for (const c of ['holds', 'requests', 'tools']) json(w.team(c, '--json')); assert.equal(w.team('digest', '--json').status, 0); refused(w.team('send', 'ann', 'x', '--after-reset', '--expct'), /does not know --expct/)
  w.tasks([{ id: 'T7' }]); refused(w.team('keep', 'ann', 'why', '--until', 'T3'), /was removed/); assert.match(json(w.team('keep', 'ann', 'why', '--until', 'T99')).warning, /no task T99/); assert.ok(json(w.team('keep', 'ann', 'why', '--until', 'T7')).kept); refused(w.team('start', 'Анна', 'x', ...M), /a-z, 0-9/)
})
await t('snapshots: a file git can not read through its filter is named, and a restore touches nothing', () => {
  const w = world(), R = makeRepo(w, 'ann'), o = { team: w.teamId, task: 'T1', member: 'ann' }, put = (f, x) => writeFileSync(join(R.wt, f), x), get = (f) => readFileSync(join(R.wt, f), 'utf8')
  put('big.bin', 'v1\n'); R.g(R.wt, 'add', '.'); R.g(R.wt, 'commit', '-qm', 'big'); put('a.txt', 'first\n'); assert.equal(WIP.snapshot(R.wt, o).n, 1)
  put('big.bin', 'v2 edited\n'); put('a.txt', 'second\n'); put('.gitattributes', '*.bin filter=gone\n'); R.g(R.repo, 'config', 'filter.gone.clean', 'no-such-program-x'); R.g(R.repo, 'config', 'filter.gone.required', 'true')
  const s = WIP.snapshot(R.wt, o); assert.match(WIP.lostNote(s), /big\.bin|can't/); const r = WIP.restore(R.wt, { ...o, n: 1, force: true }); assert.equal(r.ok, false, JSON.stringify(r)); assert.equal(get('big.bin'), 'v2 edited\n'); assert.equal(get('a.txt'), 'second\n')
  R.g(R.repo, 'config', 'filter.gone.clean', 'cat'); assert.equal(WIP.restore(R.wt, { ...o, n: 1, force: true }).ok, true); assert.equal(get('a.txt'), 'first\n'); assert.equal(WIP.lostNote({ skipped: 'clean' }), ''); assert.match(WIP.lostNote({ skipped: 'no commit yet' }), /no snapshot/)
})
await t('usage limits: the limit named as such counts, also in a 429; a rate limit does not', () => {
  for (const x of ['API Error: 429 You have hit your usage limit, resets 3pm', 'You\'ve hit your limit · resets 3pm']) assert.ok(D.isLimit(x), x); for (const x of ['API Error: 429 rate_limit_error', 'Server is temporarily limiting requests (not your usage limit)', 'Overloaded']) assert.ok(!D.isLimit(x), x)
})
await t('rules proposed from commands: git push, not a bare git for git -C', () => { assert.equal(K.prefixOf('git push origin x'), 'git push'); assert.equal(K.prefixOf('git -C /x push'), null); assert.equal(K.prefixOf('ls -l'), 'ls') })
await t('a task handed over in Doing: the report shows what its new owner changed, and not what the former one did', () => {
  const w = world(), A = makeRepo(w, 'ann'), B = makeRepo(w, 'bob'), b = w.addMember('bob', { cwd: B.wt }); w.addMember('ann', { cwd: A.wt }); w.file('worktrees.json', { ann: { path: A.wt }, bob: { path: B.wt } })
  const put = (f) => { writeFileSync(join(B.wt, f), f); B.g(B.wt, 'add', '.'); B.g(B.wt, 'commit', '-qm', f) }; put('before.js')
  w.tasks([{ id: 'T1', owner: 'ann', status: 'doing', base: A.base, takenAt: '2026-01-01T00:00:00Z', history: [{ t: '2026-01-01T00:00:00Z', by: 'ann', what: 'taken' }] }]); json(w.team('task', 'assign', 'T1', 'bob')); assert.equal(w.task('T1').base, B.g(B.wt, 'rev-parse', 'HEAD'))
  put('after.js'); const r = spawnSync('node', [join(BIN, 'team.mjs'), 'task', 'done', 'T1', 'ok', '--team', w.teamId], { encoding: 'utf8', cwd: B.wt, env: { ...w.env, HC_TERMINAL_ID: b } }); assert.equal(r.status, 0, r.stderr); const e = JSON.stringify(w.task('T1').evidence); assert.match(e, /after\.js/); assert.ok(!/before\.js/.test(e), e)
})
await t('done --commit with several: the last one is kept with the others beside it, a date is none, and commits of two repositories are taken', async () => {
  const w = world(), R = makeRepo(w, 'ann'), a = w.addMember('ann', { cwd: R.wt }), c = (f) => { writeFileSync(join(R.wt, f), f + ' has a line that is long enough\n'); R.g(R.wt, 'add', '.'); R.g(R.wt, 'commit', '-qm', f); return R.g(R.wt, 'rev-parse', '--short=9', 'HEAD') }, one = c('one.js'), two = c('two.js')
  const done = (x) => { w.tasks([{ id: 'T1', owner: 'ann', status: 'doing' }]); const r = w.as(a, 'task', 'done', 'T1', 'ok', '--commit', x); assert.equal(r.status, 0, x + r.stderr); return w.task('T1').done }
  let d = done(one + ', ' + two); assert.equal(d.commit, two); assert.deepEqual(d.others, [one]); d = done(R.base + '..' + two); assert.ok(d.commit.startsWith(two)); assert.equal(d.others.length, 1); assert.ok(d.others[0].startsWith(one))
  for (const x of [two + ' ' + one, one + ' ' + two, one + '^..' + two, 'HEAD~2..HEAD']) { d = done(x); assert.ok(d.commit.startsWith(two), x + ': ' + d.commit); assert.equal(d.others.length, 1, x); assert.ok(d.others[0].startsWith(one), x) } assert.equal(done('HEAD').commit, two)
  d = done(two + ' (20261228)'); assert.equal(d.commit, two); assert.equal(d.others, undefined); for (const x of ['#' + two, '`' + two + '`', two + '.']) assert.equal(done(x).commit, two, x)
  const G = await import('../mods/chatdeck/bin/stages.mjs'), task = { done: { commit: two, others: [one] } }; assert.equal(G.netStands(R.wt, task, 'HEAD').stands, true); R.g(R.wt, 'revert', '--no-edit', two); R.g(R.wt, 'revert', '--no-edit', one); assert.equal(G.netStands(R.wt, task, 'HEAD').stands, false, 'taken out again: not installed')
})
await t('Stop team: a request to a short helper stays open until the watchdog tells whoever asked; --json after --team', () => {
  const w = world(), a = w.addMember('ann'), h = w.addMember('hal', { life: 'short' }); row(w, start('ann', a, 's1'), start('hal', h, 's2', { life: 'short' })); const s = w.state(); s.terminals.find((x) => x.address === h).labels.life = 'short'; w.writeState(s)
  w.file('requests.json', [{ id: 'R1', from: 'ann', to: 'hal', text: 'q?', status: 'open', at: iso() }]); json(w.team('stop', 'hal', '--reason', 'Stop team')); assert.equal(w.file('requests.json')[0].status, 'open'); json(w.raw('--team', w.teamId, 'holds', '--json'))
})
await t('decided says how long a permission lasts', () => { const w = world(); assert.match(json(w.team('decided', 'allow push once -- this week')).allowed, /push: for one use/); assert.match(json(w.team('decided', 'allow push')).allowed, /until the person forbids it/); assert.equal(json(w.team('decided', 'use tabs')).allowed, undefined) })
await t('work inside a submodule: named as not saved, and a forced restore leaves it, also with submodule.recurse', () => {
  const w = world(), R = makeRepo(w, 'ann'), sub = join(w.home, 'subrepo'), o = { team: w.teamId, task: 'T1', member: 'ann' }; mkdirSync(sub); R.g(sub, 'init', '-q'); writeFileSync(join(sub, 'f'), 'a\n'); R.g(sub, 'add', '.'); R.g(sub, 'commit', '-qm', 's')
  R.g(R.wt, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'sm'); R.g(R.wt, 'commit', '-qm', 'sm'); R.g(R.wt, 'config', 'submodule.recurse', 'true')
  writeFileSync(join(R.wt, 'n.txt'), 'first'); assert.equal(WIP.lostNote(WIP.snapshot(R.wt, o)), ''); writeFileSync(join(R.wt, 'sm', 'f'), 'precious\n'); writeFileSync(join(R.wt, 'n.txt'), 'second'); const s = WIP.snapshot(R.wt, o); assert.deepEqual(s.leftOut, ['sm']); assert.match(WIP.lostNote(s), /sm/)
  const r = WIP.restore(R.wt, { ...o, n: 1, force: true }); assert.ok(r.ok, r.error); assert.equal(readFileSync(join(R.wt, 'sm', 'f'), 'utf8'), 'precious\n'); assert.equal(readFileSync(join(R.wt, 'n.txt'), 'utf8'), 'first'); assert.match(r.note, /inside a submodule/)
})
await t('team start on a task in somebody else\'s Doing: the new member begins where it is', () => { const w = world(), A = makeRepo(w, 'ann'); w.addMember('ann'); w.tasks([{ id: 'T1', owner: 'ann', status: 'doing', base: 'abc', takenAt: '2026-01-01T00:00:00Z' }]); const r = w.team('start', 'cat', 'x', '--task', 'T1', '--cwd', A.wt, ...M); assert.equal(r.status, 0, r.stderr); assert.equal(w.task('T1').owner, 'cat'); assert.equal(w.task('T1').base, A.base); assert.ok(Date.parse(w.task('T1').takenAt) > Date.now() - 60000) })
await t('a task handed over by mistake and given back goes on from where its owner began; so does one whose new member could not start', () => {
  const w = world(), A = makeRepo(w, 'ann'); w.addMember('ann'); w.addMember('bob'); const T = { id: 'T1', owner: 'ann', status: 'doing', base: A.base, takenAt: '2026-01-01T00:00:00Z' }; w.tasks([T]); json(w.team('task', 'assign', 'T1', 'bob')); assert.notEqual(w.task('T1').takenAt, T.takenAt); json(w.team('task', 'assign', 'T1', 'ann')); assert.equal(w.task('T1').base, A.base); assert.equal(w.task('T1').takenAt, T.takenAt)
  w.tasks([T]); assert.notEqual(w.failing('run', () => w.team('start', 'cat', 'x', '--task', 'T1', '--cwd', A.wt, ...M)).status, 0); assert.equal(w.task('T1').owner, 'ann'); assert.equal(w.task('T1').base, A.base); assert.equal(w.task('T1').takenAt, T.takenAt)
})
await t('several commits with somebody else\'s in between: only the task\'s own count; commits of two repositories are each asked where they are', async () => {
  const G = await import('../mods/chatdeck/bin/stages.mjs'), w = world(), R = makeRepo(w, 'ann'), O = makeRepo(world(), 'bob'), c = (X, f, n = 3) => { writeFileSync(join(X.wt, f), Array.from({ length: n }, (_, i) => f + ' line number ' + i).join('\n') + '\n'); X.g(X.wt, 'add', '.'); X.g(X.wt, 'commit', '-qm', f); return X.g(X.wt, 'rev-parse', 'HEAD') }
  const a1 = c(R, 'a1'), other = c(R, 'big', 200), a2 = c(R, 'a2'), o1 = c(O, 'o1'), both = { done: { commit: o1, others: [a2] } }; assert.ok(other); assert.equal(G.inRef(R.wt, both, 'HEAD'), true); assert.equal(G.inRef(O.wt, both, 'HEAD'), true); assert.equal(G.inRef(O.wt, { done: { commit: a2, others: [a1] } }, 'HEAD'), false)
  const task = { done: { commit: a2, others: [a1] } }; assert.equal(G.netStands(R.wt, task, 'HEAD').stands, true); R.g(R.wt, 'revert', '--no-edit', a2); R.g(R.wt, 'revert', '--no-edit', a1); assert.equal(G.netStands(R.wt, task, 'HEAD').stands, false)
})
await t('decided: allowed and forbidden in one text answers what holds at the end', () => { const w = world(); assert.equal(json(w.team('decided', 'allow push\nforbid push')).allowed, undefined) })
await t('several commits: lines the task itself replaced later do not count against it; a shortened hash is one commit; the task\'s own list next to those of another repository', async () => {
  const G = await import('../mods/chatdeck/bin/stages.mjs'), w = world(), R = makeRepo(w, 'ann'), O = makeRepo(world(), 'bob'), a = w.addMember('ann', { cwd: R.wt }), c = (X, f, n, p = 'x') => { writeFileSync(join(X.wt, f), Array.from({ length: n }, (_, i) => p + ' line number ' + i).join('\n') + '\n'); X.g(X.wt, 'add', '.'); X.g(X.wt, 'commit', '-qm', f + p); return X.g(X.wt, 'rev-parse', 'HEAD') }
  const one = c(R, 'f', 500, 'draft'), two = c(R, 'f', 30, 'final'), task = { done: { commit: two, others: [one] } }; assert.equal(G.netStands(R.wt, task, 'HEAD').stands, true)
  w.tasks([{ id: 'T1', owner: 'ann', status: 'doing' }]); json({ status: 0, stdout: '{}' }); assert.equal(w.as(a, 'task', 'done', 'T1', 'ok', '--commit', one.slice(0, 9) + '... (f)').status, 0); assert.equal(w.task('T1').done.commit, one.slice(0, 9)); assert.equal(w.task('T1').done.others, undefined)
  const o1 = c(O, 'o', 5), both = { commits: [one, two], done: { commit: o1, others: [two] } }; assert.equal(G.inRef(O.wt, both, 'HEAD'), true); assert.equal(G.inRef(R.wt, both, 'HEAD'), true); assert.equal(G.inRef(R.wt, both, R.base), false)
  R.g(R.wt, 'revert', '--no-edit', two); R.g(R.wt, 'revert', '--no-edit', one); assert.equal(G.netStands(R.wt, task, 'HEAD').stands, false)
})
await t('a task given back after its owner did another one starts anew; what a short helper asked closes with Stop team; a name used before starts in its new folder', () => {
  let w = world(); const A = makeRepo(w, 'ann'); w.addMember('ann'); w.addMember('bob'); w.tasks([{ id: 'T1', owner: 'ann', status: 'doing', base: 'abc', takenAt: '2026-01-01T00:00:00Z' }]); json(w.team('task', 'assign', 'T1', 'bob')); const b = w.board(); b.tasks.push({ id: 'T2', title: 'T2', owner: 'ann', status: 'done', takenAt: iso(1000), history: [] }); w.file('board.json', b)
  json(w.team('task', 'assign', 'T1', 'ann')); assert.notEqual(w.task('T1').base, 'abc'); assert.notEqual(w.task('T1').takenAt, '2026-01-01T00:00:00Z')
  const h = w.addMember('hal'), s = w.state(); s.terminals.find((x) => x.address === h).labels.life = 'short'; w.writeState(s); w.file('requests.json', [{ id: 'R1', from: 'hal', to: 'ann', text: 'q?', status: 'open', at: iso() }]); json(w.team('stop', 'hal', '--reason', 'Stop team')); assert.equal(w.file('requests.json')[0].status, 'closed')
  w = world(); const B = makeRepo(w, 'ben'), C = makeRepo(world(), 'cat'); writeFileSync(join(C.wt, 'z'), 'z'); C.g(C.wt, 'add', '.'); C.g(C.wt, 'commit', '-qm', 'z'); assert.ok(A); w.addMember('ann'); w.file('ended.json', { cat: { name: 'cat', address: 't9', cwd: C.wt } }); w.tasks([{ id: 'T1', owner: 'ann', status: 'doing' }]); const r = w.team('start', 'cat', 'x', '--task', 'T1', '--cwd', B.wt, ...M); assert.equal(r.status, 0, r.stderr); assert.equal(w.task('T1').base, B.base)
})
await t('a range over a merge of main holds the task\'s own commits; a file renamed later, and a change taken out before the last commit, are judged right', async () => {
  const G = await import('../mods/chatdeck/bin/stages.mjs'), mk = () => { const w = world(), R = makeRepo(w, 'ann'), a = w.addMember('ann', { cwd: R.wt }); w.tasks([{ id: 'T1', owner: 'ann', status: 'doing' }]); return { w, R, a, g: (...x) => R.g(R.wt, ...x), c: (f, n, p = f) => { writeFileSync(join(R.wt, f), Array.from({ length: n }, (_, i) => p + ' line number ' + i).join('\n') + '\n'); R.g(R.wt, 'add', '.'); R.g(R.wt, 'commit', '-qm', f + p); return R.g(R.wt, 'rev-parse', 'HEAD') } } }
  let x = mk(); const mine = x.g('rev-parse', '--abbrev-ref', 'HEAD'), start = x.g('rev-parse', 'HEAD'), one = x.c('mine', 60); x.g('switch', '-q', '-c', 'side', start); const theirs = x.c('theirs', 5); x.g('switch', '-q', mine); x.g('merge', '-q', '--no-edit', 'side')
  const r = x.w.as(x.a, 'task', 'done', 'T1', 'ok', '--commit', start + '..HEAD'); assert.equal(r.status, 0, r.stderr); const d = x.w.task('T1').done; assert.equal(d.commit, one); assert.ok(!JSON.stringify(d).includes(theirs)); x.g('revert', '--no-edit', theirs); assert.equal(G.netStands(x.R.wt, { done: d }, 'HEAD').stands, true)
  x = mk(); const big = x.c('f', 60); x.g('mv', 'f', 'g'); x.g('commit', '-qm', 'mv'); const mv = x.g('rev-parse', 'HEAD'), T = { done: { commit: mv, others: [big] } }; assert.equal(G.netStands(x.R.wt, T, 'HEAD').stands, true); x.g('rm', '-q', 'g'); x.g('commit', '-qm', 'gone'); assert.equal(G.netStands(x.R.wt, T, 'HEAD').stands, false)
  x = mk(); const p = x.c('p', 500); x.g('revert', '--no-edit', p); const q = x.c('q', 30); assert.equal(G.netStands(x.R.wt, { done: { commit: q, others: [p] } }, 'HEAD').stands, false, 'most of it was taken out by somebody else')
  x = mk(); const b0 = x.g('rev-parse', 'HEAD'); x.g('branch', 'basis'); const n = x.c('n', 3); assert.equal(x.w.as(x.a, 'task', 'done', 'T1', 'ok', '--commit', 'basis...').status, 0); assert.equal(x.w.task('T1').done.commit, n); assert.ok(b0)
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
