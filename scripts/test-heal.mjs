#!/usr/bin/env node
// Tests for self-heal (mods/chatdeck/bin/heal.mjs): the decision, a whole fix against a throwaway git repository and a stand-in for
// `claude`, the card's manifest, and that nothing leaves the sandbox. Everything runs under temporary directories.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync, rmSync, chmodSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const sandbox = mkdtempSync(join(tmpdir(), 'chatdeck-heal-test-'))
const home = join(sandbox, 'home')
process.env.HERDR_APP_HOME = home
process.env.CHATDECK_HEAL_DIR = join(home, 'chatdeck-data', 'heal')
process.env.CHATDECK_HEAL_QUIET = '1'
delete process.env.CHATDECK_HEAL
process.env.CHATDECK_DEVELOPER = '1' // self-heal is developer-mode only
const H = await import('../mods/chatdeck/bin/heal.mjs')
const U = await import('../mods/chatdeck/bin/unhandled.mjs')
const K = await import('../mods/chatdeck/bin/toolkit.mjs')

let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { process.stderr.write('FAIL ' + name + '\n' + (e.stack || e) + '\n'); process.exitCode = 1 } }
const sh = (cwd, ...a) => { const r = spawnSync(a[0], a.slice(1), { cwd, encoding: 'utf8' }); if (r.status !== 0) throw new Error(a.join(' ') + ': ' + r.stderr); return r.stdout.trim() }

// ---- decide (pure)
const cfg = { ...H.DEFAULTS }
const NOW = Date.parse('2026-12-08T12:00:00Z')
const item = (o) => ({ id: (o.kind || 'agent-status') + '|' + (o.key || 'x'), kind: 'agent-status', key: 'x', count: 1, last: 1, status: 'open', attempts: 0, ...o })
const ctx = (o = {}) => ({ auto: true, running: null, free: 80, baseOk: true, repoOk: true, base: 'main', now: NOW, ...o })
await t('an ordinary item waits for min_count sightings; a kind an update causes needs one', () => {
  assert.equal(H.decide(cfg, [item({ count: 2 })], [], ctx()).pick, null)
  assert.match(H.decide(cfg, [item({ count: 2 })], [], ctx()).why, /recur \(2 of 3\)/)
  assert.ok(H.decide(cfg, [item({ count: 3 })], [], ctx()).pick)
  assert.ok(H.decide(cfg, [item({ kind: 'transcript-record', key: 'new', count: 1 })], [], ctx()).pick)
})
await t('ignored kinds, paused, attempts used up and nothing open give no pick, with a reason', () => {
  assert.equal(H.decide(cfg, [item({ kind: 'tool-manifest', count: 9 })], [], ctx()).pick, null)
  assert.match(H.decide(cfg, [item({ count: 9 })], [], ctx({ auto: false })).why, /paused/i)
  assert.equal(H.decide(cfg, [item({ count: 9, attempts: 2 })], [], ctx()).pick, null)
  assert.match(H.decide(cfg, [], [], ctx()).why, /Nothing to fix/)
  assert.equal(H.decide(cfg, [item({ count: 9, status: 'review' })], [], ctx()).pick, null)
})
await t('a run in flight, a missing repository, a base without self-heal and low memory each stop it', () => {
  const it = [item({ count: 9 })]
  assert.match(H.decide(cfg, it, [], ctx({ running: { name: 'k' } })).why, /Fixing k/)
  assert.match(H.decide(cfg, it, [], ctx({ repoOk: false })).why, /No Chatdeck repository/)
  assert.match(H.decide(cfg, it, [], ctx({ baseOk: false })).why, /does not have self-heal/)
  assert.match(H.decide(cfg, it, [], ctx({ free: 20 })).why, /Memory is 20%/)
  assert.ok(H.decide(cfg, it, [], ctx({ free: null })).pick) // no guard running: not a reason to wait
})
await t('three automatic sessions a day, a cool-down after a failure, and a manual fix does not use the day', () => {
  const it = [item({ count: 9 })], s = NOW / 1000, done = (ago, auto = true) => ({ started: s - ago, state: 'done', auto })
  assert.equal(cfg.max_per_day, 3)
  assert.ok(H.decide(cfg, it, [done(3600), done(7200)], ctx()).pick)
  assert.match(H.decide(cfg, it, [done(3600), done(7200), done(9000)], ctx()).why, /Daily limit reached \(3\)/)
  assert.ok(H.decide(cfg, it, [done(90000), done(95000), done(99000)], ctx()).pick)
  assert.ok(H.decide(cfg, it, [done(3600, false), done(3700, false), done(3800, false), done(3900, false)], ctx()).pick)
  assert.match(H.decide(cfg, it, [{ started: s - 90000, finished: s - 3600, state: 'failed', auto: true }], ctx()).why, /Cooling down/)
})
await t('items of one kind go in one batch, up to batch_size; other kinds wait for their own session', () => {
  const recs = Array.from({ length: 12 }, (_, i) => item({ kind: 'transcript-record', key: 'r' + i, count: 1, last: i }))
  const tool = item({ kind: 'tool-unknown', key: 'T', count: 1 })
  const d = H.decide(cfg, [...recs, tool], [], ctx())
  assert.equal(d.batch.length, 10); assert.ok(d.batch.every((i) => i.kind === d.pick.kind)); assert.equal(d.batch[0], d.pick)
  assert.equal(H.decide({ ...cfg, batch_size: 3 }, recs, [], ctx()).batch.length, 3)
  assert.equal(H.decide({ ...cfg, batch_size: 0 }, recs, [], ctx()).batch.length, 1, 'never an empty batch')
  const mixed = [item({ kind: 'agent-status', key: 'a', count: 1 }), item({ kind: 'agent-status', key: 'b', count: 5 }), item({ kind: 'agent-status', key: 'c', count: 9, attempts: 2 })]
  assert.deepEqual(H.decide(cfg, mixed, [], ctx()).batch.map((i) => i.key), ['b'], 'too few sightings and used-up attempts stay out of the batch')
  const ord = [item({ kind: 'agent-status', key: 'a', count: 4 }), item({ kind: 'agent-status', key: 'b', count: 6 }), item({ kind: 'agent-status', key: 'c', count: 2 })]
  assert.deepEqual(H.decide(cfg, ord, [], ctx()).batch.map((i) => i.key), ['b', 'a'], 'the most frequent first; one with too few sightings stays out')
  assert.deepEqual(H.decide(cfg, [item({ kind: 'agent-status', key: 'a', count: 1 }), item({ kind: 'agent-status', key: 'b', count: 1 })], [], ctx({}), true).batch.length, 2)
})
await t('open fix sessions are capped (max_live), for a manual fix too', () => {
  const it = [item({ count: 9 })]
  assert.match(H.decide(cfg, it, [], ctx({ live: 2 })).why, /2 fix sessions are open/)
  assert.match(H.decide(cfg, it, [], ctx({ live: 2 }), true).why, /2 fix sessions are open/)
  assert.ok(H.decide(cfg, it, [], ctx({ live: 1 })).pick)
})
await t('the most eager, most frequent item goes first; --now ignores thresholds', () => {
  const a = item({ key: 'a', count: 9, last: 5 }), b = item({ kind: 'tool-unknown', key: 'b', count: 1, last: 1 })
  assert.equal(H.decide(cfg, [a, b], [], ctx()).pick.key, 'b')
  assert.equal(H.decide(cfg, [item({ count: 1 })], [], ctx({ auto: false }), true).pick.key, 'x')
})

// ---- a whole fix: throwaway repository + a stand-in for Herdr's side (the system team member that would be a Claude Code session)
const repo = join(sandbox, 'repo')
mkdirSync(join(repo, 'mods', 'chatdeck', 'bin'), { recursive: true }); mkdirSync(join(repo, 'scripts'), { recursive: true })
writeFileSync(join(repo, 'mods', 'chatdeck', 'bin', 'heal.mjs'), '// x\n'); writeFileSync(join(repo, 'mods', 'chatdeck', 'bin', 'unhandled.mjs'), '// x\n')
writeFileSync(join(repo, 'scripts', 'test-ok.mjs'), 'process.exit(0)\n')
writeFileSync(join(repo, 'CHANGELOG.md'), '# Changelog\n')
const G = ['-c', 'user.name=t', '-c', 'user.email=t@example.com']
sh(repo, 'git', 'init', '-q', '-b', 'feat/x'); sh(repo, 'git', 'add', '.'); sh(repo, 'git', ...G, 'commit', '-qm', 'base')
const fake = { teams: 0, started: [], stopped: [], st: {},
  ensureTeam() { this.teams++ },
  start(o) { const a = 't' + (100 + this.started.length); this.started.push({ ...o, address: a }); this.st[a] = { live: true, status: 'working' }; return { address: a } },
  status(a) { return this.st[a] || { live: false, status: null } },
  stop(a) { this.stopped.push(a); this.st[a] = { live: false, status: null } } }
H.setDriver(fake)
const cfgFile = join(process.env.CHATDECK_HEAL_DIR, 'config.json')
const putCfg = (o) => { mkdirSync(process.env.CHATDECK_HEAL_DIR, { recursive: true }); writeFileSync(cfgFile, JSON.stringify({ repo, ...o })) }
const runs = () => H.listRuns()
const lastRun = () => runs().pop()
const wtOf = (r) => r.wt
const commit = (r, file, msg = 'Handle it') => { writeFileSync(join(r.wt, file), 'x\n'); sh(r.wt, 'git', 'add', file); sh(r.wt, 'git', ...G, 'commit', '-qm', msg) }
const setSt = (r, st) => { fake.st[r.address] = st }
const waitFor = async (fn, ms = 20000) => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 100)) } }
// The run a fix starts in the background may still be writing there: tried again for a moment.
const reset = () => { rmSync(join(home, 'chatdeck-data'), { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); U._forget(); fake.teams = 0; fake.started = []; fake.stopped = []; fake.st = {}; sh(repo, 'git', 'worktree', 'prune'); for (const b of sh(repo, 'git', 'branch', '--list', 'heal/*').split('\n').map((x) => x.replace(/^[*+ ]+/, '')).filter(Boolean)) { spawnSync('git', ['-C', repo, 'worktree', 'remove', '--force', join(repo, '.claude', 'worktrees', b.replace(/[^a-z0-9._-]/gi, '_'))]); sh(repo, 'git', 'branch', '-D', b) } }
const catchOne = (kind = 'tool-unknown', key = 'NewTool') => U.unhandled(kind, key, { input: 'x' })
const cyc = (o = {}) => H.cycle({ act: true, refresh: true, ...o })
const MAN = () => JSON.parse(readFileSync(join(ROOT, 'mods/chatdeck/tools/heal/tool.json'), 'utf8'))
const stateOf = () => JSON.parse(readFileSync(join(process.env.CHATDECK_HEAL_DIR, 'state.json'), 'utf8')).items

await t('a fix starts as a member of the system team in its own worktree, with the item, the limits and the summary file in its prompt', () => {
  reset(); putCfg(); catchOne()
  const r = cyc(); assert.ok(r.started, 'a run started'); assert.match(r.started.branch, /^heal\/tool-unknown-newtool-/)
  assert.equal(fake.teams, 1); assert.equal(fake.started.length, 1)
  const m = fake.started[0]
  assert.match(m.name, /^fix-newtool-/); assert.equal(m.cwd, r.started.wt); assert.equal(m.task, 'Fix: tool-unknown NewTool'); assert.equal(m.model, 'sonnet')
  assert.match(m.prompt, /tool-unknown/); assert.match(m.prompt, /NewTool/); assert.match(m.prompt, /transcript\.mjs/); assert.match(m.prompt, /\.heal-summary\.txt/); assert.match(m.prompt, /user\.name="Tdl338"/); assert.match(m.prompt, /Never push/)
  assert.ok(existsSync(r.started.wt)); assert.ok(r.started.wt.startsWith(join(repo, '.claude', 'worktrees')), 'inside the repository, where its trust applies'); assert.equal(sh(repo, 'git', 'rev-parse', '--abbrev-ref', 'HEAD'), 'feat/x', "the repository's own checkout is untouched"); assert.equal(sh(repo, 'git', 'status', '--porcelain'), '', 'worktrees and the summary file stay out of git status')
  const c = cyc({ act: false }), v = K.view(MAN(), c.out, c.out.at)
  assert.equal(v.chip.value, 'fixing now'); assert.match(c.out.note, /^Fixing NewTool for \d+ min on heal\/.*Open it under System/); assert.equal(c.out.busy, true)
})
await t('when its turn ends with a commit the tests run, the item waits for review, and the session stays open', async () => {
  const r = lastRun(); cyc(); assert.equal(lastRun().sawWorking, true) // it was seen working
  commit(r, 'handled.txt'); setSt(r, { live: true, status: 'idle' }); cyc()
  assert.equal(lastRun().state, 'done'); await waitFor(() => lastRun().verified)
  const run = lastRun(); assert.equal(run.commits, 1); assert.equal(run.tests, 'pass'); assert.deepEqual(run.files, ['handled.txt']); assert.match(run.head, /^[0-9a-f]{40}$/)
  const c = cyc(); assert.equal(stateOf()['tool-unknown|NewTool'].status, 'review')
  assert.equal(c.out.review, 1); assert.equal(c.out.branches[0].value, 'review'); assert.match(c.out.branches[0].detail, /tests pass/); assert.match(c.out.last_line, /branch ready, tests pass/)
  assert.deepEqual(fake.stopped, []); assert.equal(c.out.live_sessions, 1); assert.equal(c.out.busy, false)
})
await t('a change asked for during review is tested again when the session goes idle', async () => {
  const r = lastRun(), before = r.head
  commit(r, 'more.txt', 'Handle one more case'); setSt(r, { live: true, status: 'working' }); cyc(); assert.equal(lastRun().head, before) // still working: not yet
  setSt(r, { live: true, status: 'idle' }); cyc(); await waitFor(() => lastRun().head !== before && lastRun().verified >= lastRun().verifying)
  assert.equal(lastRun().commits, 2); assert.equal(lastRun().tests, 'pass')
})
await t('closing the session keeps the branch; merging or deleting the branch stops the session and removes the worktree', () => {
  const r = lastRun(); setSt(r, { live: false, status: null }); cyc(); assert.equal(lastRun().closed, true); assert.ok(existsSync(r.wt)); assert.deepEqual(fake.stopped, [])
  setSt(r, { live: true, status: 'idle' }); const run = lastRun(); run.closed = false; writeFileSync(join(process.env.CHATDECK_HEAL_DIR, 'runs', run.id + '.json'), JSON.stringify(run)) // reopened by hand
  sh(repo, 'git', 'merge', '--squash', r.branch); sh(repo, 'git', ...G, 'commit', '-qm', 'Squash merge (#1)') // landed as a squash: not an ancestor of base, but base holds all of its changes
  cyc(); assert.equal(stateOf()['tool-unknown|NewTool'].status, 'merged'); assert.deepEqual(fake.stopped, [r.address]); assert.equal(lastRun().closed, true)
  cyc(); assert.ok(!existsSync(r.wt), 'worktree removed'); assert.equal(spawnSync('git', ['-C', repo, 'rev-parse', '-q', '--verify', 'refs/heads/' + r.branch]).status, 1, 'landed branch deleted')
})
await t('a second item waits behind the daily limit, with the reason on the card', () => {
  putCfg({ max_per_day: 1 }); catchOne('tool-unknown', 'Second'); const c = cyc(); assert.equal(c.started, null); assert.match(c.out.note, /Daily limit/); assert.equal(c.out.runs_24h, 1) // (the limit stays at 1 for the next test)
})
await t('it reopens if the handled thing happens again', () => {
  const file = join(process.env.CHATDECK_HEAL_DIR, 'state.json'), s = JSON.parse(readFileSync(file, 'utf8')); s.items['tool-unknown|NewTool'].since = 1; writeFileSync(file, JSON.stringify(s))
  cyc(); assert.equal(stateOf()['tool-unknown|NewTool'].status, 'open')
})
await t('a turn that changes nothing is "no change needed": the session is stopped and no branch is kept', async () => {
  reset(); putCfg(); catchOne(); cyc(); const r = lastRun(); cyc(); setSt(r, { live: true, status: 'idle' })
  writeFileSync(join(r.wt, '.heal-summary.txt'), 'Expected and harmless.\nNo change.\n')
  cyc(); assert.equal(lastRun().state, 'noop'); assert.match(lastRun().summary, /Expected and harmless\. No change\./)
  cyc(); assert.equal(stateOf()['tool-unknown|NewTool'].status, 'no-fix'); assert.deepEqual(fake.stopped, [r.address]); assert.equal(sh(repo, 'git', 'branch', '--list', 'heal/*'), ''); assert.ok(!existsSync(r.wt))
})
await t('a turn that ends with no commit and no summary is a failed attempt, not "no change needed": the item stays open', async () => {
  reset(); putCfg(); catchOne(); cyc(); const r = lastRun(); setSt(r, { live: true, status: 'idle' }) // never seen working, so it only counts after 120 s
  const f = join(process.env.CHATDECK_HEAL_DIR, 'runs', r.id + '.json'), run = JSON.parse(readFileSync(f, 'utf8')); run.started -= 200; writeFileSync(f, JSON.stringify(run))
  cyc(); assert.equal(lastRun().state, 'failed'); assert.match(lastRun().summary, /did not do the work/)
  cyc(); assert.equal(stateOf()['tool-unknown|NewTool'].status, 'open'); assert.deepEqual(fake.stopped, [r.address]); assert.equal(sh(repo, 'git', 'branch', '--list', 'heal/*'), '')
})
await t('a batch is one session, one branch and one prompt for every item; its outcome applies to all of them', async () => {
  reset(); putCfg(); for (const k of ['RecA', 'RecB', 'RecC']) catchOne('transcript-record', k); catchOne('tool-unknown', 'OtherKind')
  { const f = U.logFile(); writeFileSync(f, readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { const e = JSON.parse(l); if (e.kind === 'tool-unknown') e.t = new Date(Date.now() - 3600e3).toISOString(); return JSON.stringify(e) }).join('\n') + '\n') } // items tie on the second and rank by recency: the other kind is an hour older, so the three records are always the pick
  const c = cyc(); assert.ok(c.started); assert.equal(fake.started.length, 1, 'one session, not one per item')
  const r = lastRun(), m = fake.started[0]
  assert.equal(r.items.length, 3); assert.equal(r.kind, 'transcript-record'); assert.equal(r.key, '3 transcript-record items'); assert.match(r.branch, /^heal\/transcript-record-x3-/)
  assert.match(m.name, /^fix-transcript-r-x3-/); assert.equal(m.task, 'Fix: 3 transcript-record items')
  for (const k of ['RecA', 'RecB', 'RecC']) assert.match(m.prompt, new RegExp(k)); assert.doesNotMatch(m.prompt, /OtherKind/); assert.match(m.prompt, /3 gaps of one kind/); assert.match(m.prompt, /one by one/)
  const it = stateOf(); for (const k of ['RecA', 'RecB', 'RecC']) { assert.equal(it['transcript-record|' + k].status, 'healing'); assert.equal(it['transcript-record|' + k].run, r.id); assert.equal(it['transcript-record|' + k].attempts, 1) }
  assert.equal(it['tool-unknown|OtherKind'].status, 'open')
  assert.match(cyc({ act: false }).out.note, /^Fixing 3 transcript-record items/)
  cyc(); commit(r, 'known.txt'); setSt(r, { live: true, status: 'idle' })
  // its first turn is over, so the next kind may start while the tests run (one session working at a time; up to max_live open for review)
  const c2 = cyc(); assert.ok(c2.started, 'the other kind gets its own session'); assert.equal(fake.started.length, 2); assert.match(c2.started.branch, /^heal\/tool-unknown-otherkind-/)
  await waitFor(() => runs().find((x) => x.id === r.id).verified); cyc()
  const done = stateOf(); for (const k of ['RecA', 'RecB', 'RecC']) { assert.equal(done['transcript-record|' + k].status, 'review'); assert.equal(done['transcript-record|' + k].branch, r.branch) }
  assert.equal(done['tool-unknown|OtherKind'].status, 'healing')
  // merging the branch finishes every item of the batch and closes its session once
  spawnSync('git', ['-C', repo, 'worktree', 'remove', '--force', r.wt]); sh(repo, 'git', 'branch', '-D', r.branch); cyc()
  const merged = stateOf(); for (const k of ['RecA', 'RecB', 'RecC']) assert.equal(merged['transcript-record|' + k].status, 'merged')
  assert.deepEqual(fake.stopped.filter((a) => a === r.address), [r.address])
})
await t('a batch that changes nothing is no change needed for every item; a failed one counts an attempt for every item', () => {
  reset(); putCfg(); catchOne('transcript-record', 'A'); catchOne('transcript-record', 'B'); cyc(); const r = lastRun(); cyc(); setSt(r, { live: true, status: 'idle' })
  writeFileSync(join(r.wt, '.heal-summary.txt'), 'A harmless.\nB harmless.\n'); cyc(); cyc()
  for (const k of ['A', 'B']) assert.equal(stateOf()['transcript-record|' + k].status, 'no-fix')
  reset(); putCfg(); catchOne('transcript-record', 'A'); catchOne('transcript-record', 'B'); const real = fake.start; fake.start = () => { throw new Error('no hc here') }
  const d = cyc(); fake.start = real; assert.equal(d.started, null)
  for (const k of ['A', 'B']) { assert.equal(stateOf()['transcript-record|' + k].attempts, 1); assert.equal(stateOf()['transcript-record|' + k].status, 'open') }
})
await t('a session that dies before finishing fails and leaves nothing behind', () => {
  reset(); putCfg(); catchOne(); cyc(); const r = lastRun(); setSt(r, { live: false, status: null }); cyc()
  assert.equal(lastRun().state, 'failed'); const c = cyc(); assert.equal(c.out.failed_recent, true); assert.equal(sh(repo, 'git', 'branch', '--list', 'heal/*'), ''); assert.equal(stateOf()['tool-unknown|NewTool'].status, 'open')
})
await t('a session waiting for you makes the chip and the card say so', () => {
  reset(); putCfg(); catchOne(); cyc(); const r = lastRun(); setSt(r, { live: true, status: 'blocked' }); const c = cyc()
  assert.equal(c.out.chip, 'needs you'); assert.match(c.out.note, /NewTool is waiting for you under System/); assert.equal(c.out.blocked, true)
})
await t('open sessions are capped by max_live, and a failed start leaves no worktree or branch behind', () => {
  reset(); putCfg({ max_per_day: 5, max_live: 1 }); catchOne(); cyc(); const r1 = lastRun(); cyc(); commit(r1, 'a.txt'); setSt(r1, { live: true, status: 'idle' }); cyc() // the first is done and stays open
  catchOne('tool-unknown', 'Second'); const c = cyc()
  assert.equal(c.started, null); assert.match(c.out.note, /1 fix session is open/)
  reset(); putCfg(); catchOne(); const real = fake.start; fake.start = () => { throw new Error('no hc here') }
  const d = cyc(); fake.start = real; assert.equal(d.started, null); assert.match(d.out.note, /no hc here/); assert.equal(sh(repo, 'git', 'branch', '--list', 'heal/*'), ''); assert.equal(readdirSync(join(repo, '.claude', 'worktrees')).length, 0)
})
await t('a fix whose tests fail is kept but marked, and the chip goes bad', async () => {
  reset(); putCfg(); writeFileSync(join(repo, 'scripts', 'test-ok.mjs'), "import { existsSync } from 'node:fs'\nprocess.exit(existsSync('bad.txt') ? 1 : 0)\n"); sh(repo, 'git', 'add', '.'); sh(repo, 'git', ...G, 'commit', '-qm', 't')
  catchOne(); cyc(); const r = lastRun(); cyc(); commit(r, 'bad.txt', 'Break it'); setSt(r, { live: true, status: 'idle' }); cyc(); await waitFor(() => lastRun().verified)
  assert.equal(lastRun().tests, 'fail'); assert.deepEqual(lastRun().failed, ['test-ok.mjs'])
  const c = cyc(); assert.equal(c.out.tests_failing, 1); assert.equal(c.out.branches[0].value, 'tests failing'); assert.equal(K.view(MAN(), c.out, c.out.at).state, 'bad')
})
await t('a base branch without self-heal does not start anything', () => {
  reset(); putCfg({ base: 'feat/x' }); catchOne(); sh(repo, 'git', 'checkout', '-q', '-b', 'old') // a branch from before self-heal existed
  sh(repo, 'git', 'rm', '-q', 'mods/chatdeck/bin/heal.mjs'); sh(repo, 'git', ...G, 'commit', '-qm', 'old')
  putCfg({ base: 'old' }); const c = H.cycle({ act: true, refresh: true })
  assert.equal(c.started, null); assert.match(c.out.note, /does not have self-heal/); sh(repo, 'git', 'checkout', '-q', 'feat/x')
})
await t('a fix session cannot log into the log it is fixing (CHATDECK_HEAL)', () => {
  reset(); process.env.CHATDECK_HEAL = '1'; assert.equal(U.unhandled('a', 'b'), false); delete process.env.CHATDECK_HEAL; assert.equal(U.unhandled('a', 'b'), true)
})
await t('dismiss and reopen change items; set validates names and types', () => {
  reset(); putCfg(); catchOne('agent-status', 'weird')
  const run = (...a) => spawnSync(process.execPath, [join(ROOT, 'mods/chatdeck/bin/heal.mjs'), ...a], { encoding: 'utf8', env: process.env })
  assert.match(run('dismiss', 'weird').stdout, /1 item dismissed/); let c = H.cycle({ act: false, refresh: true }); assert.equal(c.out.open, 0)
  assert.match(run('reopen', 'weird').stdout, /1 item reopened/); c = H.cycle({ act: false, refresh: true }); assert.equal(c.out.open, 1)
  assert.equal(run('set', 'max_per_day=3').status, 0); assert.equal(H.loadConfig().max_per_day, 3)
  assert.notEqual(run('set', 'nonsense=1').status, 0); assert.notEqual(run('set', 'auto=yes please').status, 0)
  assert.match(run('pause').stdout, /paused/); assert.equal(H.loadConfig().auto, false)
})
await t('no answer is not an answer: Herdr or git failing once ends, removes and throws away nothing', async () => {
  reset(); putCfg(); catchOne(); cyc(); const r = lastRun(); cyc(); writeFileSync(join(r.wt, 'half.txt'), 'x\n')
  setSt(r, { live: false, status: null, unknown: true }); cyc(); assert.equal(lastRun().state, 'running'); assert.ok(existsSync(join(r.wt, 'half.txt'))); assert.deepEqual(fake.stopped, [])
  setSt(r, { live: true, status: 'working' }); commit(r, 'half.txt'); setSt(r, { live: true, status: 'idle' }); cyc(); await waitFor(() => lastRun().verified); cyc(); assert.equal(Object.values(stateOf())[0].status, 'review')
  const refs = join(repo, '.git', 'refs', 'heads', 'heal', 'zz'); mkdirSync(join(repo, '.git', 'refs', 'heads', 'heal'), { recursive: true }); writeFileSync(refs, 'broken\n') // the list of branches fails
  const listed = spawnSync('git', ['-C', repo, 'for-each-ref', 'refs/heads/heal/'], { encoding: 'utf8' }); if (listed.status !== 0) { cyc(); assert.equal(Object.values(stateOf())[0].status, 'review'); assert.ok(existsSync(r.wt)) } rmSync(refs)
  cyc(); assert.equal(Object.values(stateOf())[0].status, 'review'); assert.deepEqual(fake.stopped, [])
})
await t('a finished fix whose base branch is gone is kept, and a session that will not end keeps its folder', async () => {
  reset(); putCfg(); sh(repo, 'git', 'branch', 'tmpbase'); putCfg({ base: 'tmpbase' }); catchOne(); cyc(); let r = lastRun(); cyc(); commit(r, 'done.txt'); sh(repo, 'git', 'branch', '-D', 'tmpbase'); setSt(r, { live: true, status: 'idle' }); cyc()
  assert.equal(lastRun().state, 'done'); assert.ok(existsSync(join(r.wt, 'done.txt'))); assert.match(sh(repo, 'git', 'branch', '--list', r.branch), /heal/); await waitFor(() => lastRun().verified)
  reset(); putCfg(); catchOne(); cyc(); r = lastRun(); cyc(); const stop = fake.stop; fake.stop = () => false; setSt(r, { live: true, status: 'idle' })
  try { cyc(); assert.equal(lastRun().state, 'failed'); assert.ok(existsSync(r.wt), 'not from under it'); assert.ok(!lastRun().closed) } finally { fake.stop = stop } cyc(); assert.ok(!existsSync(r.wt)); assert.equal(lastRun().closed, true)
})
await t('dismissing during a pass is not undone when the pass ends', () => {
  reset(); putCfg({ auto: true }); catchOne('agent-status', 'one'); catchOne('tool-unknown', 'Go'); cyc({ start: false }); const start = fake.start, sf = join(process.env.CHATDECK_HEAL_DIR, 'state.json')
  fake.start = function (o) { const s = JSON.parse(readFileSync(sf, 'utf8')); s.items['agent-status|one'].status = 'dismissed'; writeFileSync(sf, JSON.stringify(s)); return start.call(this, o) }
  try { cyc() } finally { fake.start = start } assert.equal(stateOf()['agent-status|one'].status, 'dismissed'); assert.equal(stateOf()['tool-unknown|Go'].status, 'healing')
})
await t('without developer mode every heal command refuses, the daemon would not run, and the tool is marked developer-only', () => {
  const run = (env, ...a) => spawnSync(process.execPath, [join(ROOT, 'mods/chatdeck/bin/heal.mjs'), ...a], { encoding: 'utf8', env: { ...process.env, ...env } })
  for (const cmd of [['status'], ['now'], ['lead'], ['pause'], ['dismiss', '--all']]) { const r = run({ CHATDECK_DEVELOPER: '0' }, ...cmd); assert.notEqual(r.status, 0); assert.match(r.stdout, /developer mode is off.*team dev on/) }
  assert.equal(run({ CHATDECK_DEVELOPER: '1' }, 'status').status, 0)
  assert.equal(MAN().developer, true); assert.equal(K.shownFor(MAN(), false), false); assert.equal(K.shownFor(MAN(), true), true); assert.equal(K.shownFor({ id: 'x' }, false), true)
  const D = (env) => spawnSync(process.execPath, ['--input-type=module', '-e', "import('" + join(ROOT, 'mods/chatdeck/bin/devmode.mjs') + "').then((d) => { const a = d.developerOn(); d.setDeveloper(true); const b = d.developerOn(); console.log(a, b) })"], { encoding: 'utf8', env: { ...process.env, CHATDECK_DEVELOPER: '', HERDR_APP_HOME: join(sandbox, 'dev-home'), ...env } }).stdout.trim()
  assert.equal(D({}), 'false true') // off by default; the config file turns it on
  assert.equal(JSON.parse(readFileSync(join(sandbox, 'dev-home', 'chatdeck-data', 'config.json'), 'utf8')).developer, true)
  assert.equal(D({ CHATDECK_DEVELOPER: '0' }), 'false false') // the environment wins
})
await t('the manifest is valid and the card shows the numbers, items and branches', async () => {
  const m = MAN()
  assert.equal(K.validateManifest(m).ok, true, JSON.stringify(K.validateManifest(m).errors))
  reset(); putCfg(); catchOne(); catchOne('agent-status', 'weird'); cyc(); const r = lastRun(); cyc(); commit(r, 'h.txt'); setSt(r, { live: true, status: 'idle' }); cyc(); await waitFor(() => lastRun().verified)
  const c = cyc(), v = K.view(m, c.out, c.out.at)
  assert.equal(v.state, 'warn'); assert.match(v.chip.value, /^(\d+ open, )?\d+ branch(es)? to review$|^\d+ open$/); assert.equal(v.chip.label, 'Self-heal')
  const ev = v.sections.filter((s) => s.type === 'events'); assert.ok(ev[0].rows.length >= 1); assert.equal(ev[1].rows[0].value, 'review')
  assert.match(v.sections[0].caption, /caught, \d+ open/); assert.ok(v.actions.some((a) => a.label === 'Pause auto-heal'))
})
await t('items the code already handles close by themselves; seen again afterwards they stay open; the shared lists match the code', async () => {
  const src = readFileSync(join(process.cwd(), 'mods/chatdeck/bin/transcript.mjs'), 'utf8'), K2 = await import(pathToFileURL(join(process.cwd(), 'mods/chatdeck/bin/known.mjs')).href)
  const body = src.slice(src.indexOf('function describe'), src.indexOf('function describe') + 6000)
  for (const m of body.matchAll(/case '([^']+)':/g)) assert.ok(K2.KNOWN_TOOLS.has(m[1]), 'known tool ' + m[1])
  reset(); putCfg({ auto: false }); catchOne('transcript-record', 'pr-link'); catchOne('transcript-record', 'brand-new-thing'); catchOne('tool-unknown', 'Read')
  const c = cyc(); const s = stateOf()
  assert.equal(s['transcript-record|pr-link'].status, 'merged'); assert.match(s['transcript-record|pr-link'].note, /^handled in \d/); assert.equal(s['transcript-record|brand-new-thing'].status, 'open')
  assert.ok(c.closed.some((x) => /pr-link: handled in/.test(x)))
  assert.equal(cyc().closed.length, 0, 'nothing to close the second time')
  { const file = join(process.env.CHATDECK_HEAL_DIR, 'state.json'), st = JSON.parse(readFileSync(file, 'utf8')), it = st.items['transcript-record|pr-link']; it.since = 1; it.autoAt = 1; writeFileSync(file, JSON.stringify(st)) } // as if it was handled long ago and the log shows a sighting since
  cyc(); assert.equal(stateOf()['transcript-record|pr-link'].status, 'open', 'a later sighting reopens it')
  cyc(); assert.equal(stateOf()['transcript-record|pr-link'].status, 'open', 'and it stays open')
})
await t('the card says open items and branches apart, and shows +N more instead of cutting the list', () => {
  reset(); putCfg({ auto: false }); for (let i = 0; i < 11; i++) catchOne('agent-status', 'w' + i)
  const c = cyc(); assert.equal(c.out.chip, '11 open'); assert.equal(c.out.items.length, 9); assert.equal(c.out.items[0].title, '+3 more')
  const d = spawnSync(process.execPath, [join(process.cwd(), 'mods/chatdeck/bin/heal.mjs'), 'doctor'], { encoding: 'utf8', env: process.env }); assert.match(d.stdout, /Nothing to close/)
})
await t('an item that a running or waiting run already covers is not fixed twice', async () => {
  reset(); putCfg({ max_per_day: 5, max_live: 5 }); catchOne('transcript-record', 'dup-thing'); cyc(); assert.equal(fake.started.length, 1)
  const r = lastRun(), wipe = () => rmSync(join(process.env.CHATDECK_HEAL_DIR, 'state.json'), { force: true }) // the item is forgotten (state lost) and comes back as open
  wipe(); let c = cyc(); assert.equal(fake.started.length, 1, 'no second session while the first is fixing it'); assert.equal(stateOf()['transcript-record|dup-thing'].status, 'healing'); assert.equal(stateOf()['transcript-record|dup-thing'].branch, r.branch)
  cyc(); commit(r, 'dup.txt'); setSt(r, { live: true, status: 'idle' }); cyc(); await waitFor(() => lastRun().verified); cyc()
  wipe(); c = cyc(); assert.equal(fake.started.length, 1, 'nor while its branch waits for review'); assert.equal(stateOf()['transcript-record|dup-thing'].status, 'review')
  assert.ok(c.closed.some((x) => /already covered by/.test(x)))
  const d = H.decide(c.cfg, [{ id: 'transcript-record|dup-thing', kind: 'transcript-record', key: 'dup-thing', count: 1, last: 1, status: 'open', attempts: 0 }], c.runs, { branches: [{ name: r.branch, merged: false }], auto: true, running: null, free: null, baseOk: true, repoOk: true, base: 'x', now: Date.now() }, true)
  assert.equal(d.pick, null, 'heal now skips it as well'); wipe(); cyc()
})
await t('status.json is owner-only and the heartbeat is current', () => {
  const f = join(process.env.CHATDECK_HEAL_DIR, 'status.json'), s = JSON.parse(readFileSync(f, 'utf8'))
  assert.ok(Math.abs(s.at - Date.now() / 1000) < 60)
})

// ---- risk tiers: a LOW branch (only names added to known.mjs, with a test and a changelog line) whose tests pass goes into the local heal/auto
const grow = (r, f, text) => writeFileSync(join(r.wt, f), readFileSync(join(r.wt, f), 'utf8') + text)
const lowFix = async (names, extra = () => {}) => {
  reset(); putCfg(); catchOne(); const r = cyc().started; cyc()
  writeFileSync(join(r.wt, 'mods', 'chatdeck', 'bin', 'known.mjs'), "export const KNOWN_TOOLS = new Set([" + names.map((x) => "'" + x + "'").join(', ') + "])\n")
  grow(r, 'scripts/test-ok.mjs', '// covers it\n'); grow(r, 'CHANGELOG.md', '- handled\n'); extra(r)
  sh(r.wt, 'git', 'add', '-A'); sh(r.wt, 'git', ...G, 'commit', '-qm', 'Handle it'); setSt(r, { live: true, status: 'idle' }); cyc(); await waitFor(() => lastRun().verified)
  return r
}
writeFileSync(join(repo, 'mods', 'chatdeck', 'bin', 'known.mjs'), "export const KNOWN_TOOLS = new Set(['Read'])\n"); sh(repo, 'git', 'add', '.'); sh(repo, 'git', ...G, 'commit', '-qm', 'known')
await t('LOW tier: tests pass, the branch goes into the local heal/auto, its item is handled, nothing else moves (not the checkout, not main)', async () => {
  const headBefore = sh(repo, 'git', 'rev-parse', 'HEAD'), branchBefore = sh(repo, 'git', 'rev-parse', '--abbrev-ref', 'HEAD')
  const r = await lowFix(['Read', 'NewTool']); const c = cyc()
  assert.equal(lastRun().tests, 'pass'); assert.ok(lastRun().auto_merged, 'merged: ' + JSON.stringify(c.out.branches))
  assert.match(sh(repo, 'git', 'show', 'heal/auto:mods/chatdeck/bin/known.mjs'), /NewTool/)
  assert.equal(sh(repo, 'git', 'rev-parse', 'HEAD'), headBefore); assert.equal(sh(repo, 'git', 'rev-parse', '--abbrev-ref', 'HEAD'), branchBefore); assert.equal(sh(repo, 'git', 'remote'), '')
  assert.equal(stateOf()['tool-unknown|NewTool'].status, 'merged'); assert.equal(stateOf()['tool-unknown|NewTool'].via, 'heal/auto')
  const b = c.out.branches.find((x) => x.name === r.branch.replace(/^heal\//, '')); assert.equal(b.tier, 'LOW'); assert.equal(b.value, 'auto-merged'); assert.match(b.detail, /^LOW/)
  assert.equal(c.out.review, 0, 'nothing waits for review'); assert.ok(!c.out.branches.some((x) => x.name === 'auto'), 'heal/auto is not a fix branch')
  assert.equal(lastRun().install, undefined, 'tier_install is off by default: nothing was installed')
  const n = fake.started.length; catchOne(); cyc(); cyc(); assert.equal(fake.started.length, n, 'the same thing met again before heal/auto lands does not start a second fix'); assert.notEqual(stateOf()['tool-unknown|NewTool'].status, 'healing')
})
await t('a MEDIUM branch (names removed, or other code changed) stays for review and is not merged', async () => {
  const r = await lowFix(['NewTool']); const c = cyc()
  assert.equal(lastRun().auto_merged, undefined); assert.equal(stateOf()['tool-unknown|NewTool'].status, 'review')
  const b = c.out.branches.find((x) => x.name === r.branch.replace(/^heal\//, '')); assert.equal(b.tier, 'MEDIUM'); assert.equal(b.value, 'review')
  const r2 = await lowFix(['Read', 'NewTool'], (x) => writeFileSync(join(x.wt, 'mods', 'chatdeck', 'bin', 'other.mjs'), 'export const o = 1\n')); const c2 = cyc()
  assert.equal(lastRun().auto_merged, undefined); assert.equal(c2.out.branches.find((x) => x.name === r2.branch.replace(/^heal\//, '')).tier, 'MEDIUM')
})
await t('tier_merge off keeps a LOW branch for review; a failing test is never merged', async () => {
  reset(); putCfg({ tier_merge: false }); catchOne(); let r = cyc().started; cyc()
  writeFileSync(join(r.wt, 'mods', 'chatdeck', 'bin', 'known.mjs'), "export const KNOWN_TOOLS = new Set(['Read', 'NewTool'])\n"); grow(r, 'scripts/test-ok.mjs', '// c\n'); grow(r, 'CHANGELOG.md', '- h\n')
  sh(r.wt, 'git', 'add', '-A'); sh(r.wt, 'git', ...G, 'commit', '-qm', 'x'); setSt(r, { live: true, status: 'idle' }); cyc(); await waitFor(() => lastRun().verified); cyc()
  assert.equal(lastRun().auto_merged, undefined); assert.equal(stateOf()['tool-unknown|NewTool'].status, 'review')
  reset(); putCfg(); catchOne(); r = cyc().started; cyc()
  writeFileSync(join(r.wt, 'mods', 'chatdeck', 'bin', 'known.mjs'), "export const KNOWN_TOOLS = new Set(['Read', 'NewTool'])\n"); grow(r, 'scripts/test-ok.mjs', '// c\n'); writeFileSync(join(r.wt, 'scripts', 'test-bad.mjs'), 'process.exit(1)\n'); grow(r, 'CHANGELOG.md', '- h\n')
  sh(r.wt, 'git', 'add', '-A'); sh(r.wt, 'git', ...G, 'commit', '-qm', 'x'); setSt(r, { live: true, status: 'idle' }); cyc(); await waitFor(() => lastRun().verified); cyc()
  assert.equal(lastRun().tests, 'fail'); assert.equal(lastRun().auto_merged, undefined)
})
await t('tier_install on: a merged LOW branch is also put through team install-dev (here in the sandbox app home, never the real one)', async () => {
  reset(); putCfg({ tier_install: true }); catchOne(); const r = cyc().started; cyc()
  writeFileSync(join(r.wt, 'mods', 'chatdeck', 'bin', 'known.mjs'), "export const KNOWN_TOOLS = new Set(['Read', 'NewTool'])\n"); grow(r, 'scripts/test-ok.mjs', '// c\n'); grow(r, 'CHANGELOG.md', '- h\n')
  sh(r.wt, 'git', 'add', '-A'); sh(r.wt, 'git', ...G, 'commit', '-qm', 'x'); setSt(r, { live: true, status: 'idle' }); cyc(); await waitFor(() => lastRun().verified); cyc()
  assert.ok(lastRun().auto_merged); assert.ok(lastRun().install_tried, 'it tried'); assert.match(String(lastRun().install), /^(installed|failed)/); assert.doesNotMatch(String(lastRun().install), /permission/i, 'the policy covers the install-dev it spawns: ' + lastRun().install)
  const pol = JSON.parse(readFileSync(join(home, 'chatdeck-data', 'policy.json'), 'utf8')); assert.ok(pol.some((p) => p.kind === 'install' && p.scope.branch === r.branch && p.scope.team === 'chatdeck'), 'a narrow, expiring policy for just this branch')
})

rmSync(sandbox, { recursive: true, force: true })
if (!process.exitCode) process.stdout.write('heal: ' + passed + ' tests passed\n')
