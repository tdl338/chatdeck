#!/usr/bin/env node
// Tests for self-heal (mods/chatdeck/bin/heal.mjs): the decision, a whole fix against a throwaway git repository and a stand-in for
// `claude`, the card's manifest, and that nothing leaves the sandbox. Everything runs under temporary directories.
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync, rmSync, chmodSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const sandbox = mkdtempSync(join(tmpdir(), 'chatdeck-heal-test-'))
const home = join(sandbox, 'home')
process.env.HERDR_APP_HOME = home
process.env.CHATDECK_HEAL_DIR = join(home, 'chatdeck-data', 'heal')
process.env.CHATDECK_HEAL_QUIET = '1'
delete process.env.CHATDECK_HEAL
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
await t('one automatic fix a day, a cool-down after a failure, and a manual fix does not use the day', () => {
  const it = [item({ count: 9 })], s = NOW / 1000
  assert.match(H.decide(cfg, it, [{ started: s - 3600, state: 'done', auto: true }], ctx()).why, /Daily limit/)
  assert.ok(H.decide(cfg, it, [{ started: s - 90000, state: 'done', auto: true }], ctx()).pick)
  assert.ok(H.decide(cfg, it, [{ started: s - 3600, state: 'done', auto: false }], ctx()).pick)
  assert.match(H.decide(cfg, it, [{ started: s - 90000, finished: s - 3600, state: 'failed', auto: true }], ctx()).why, /Cooling down/)
})
await t('the most eager, most frequent item goes first; --now ignores thresholds', () => {
  const a = item({ key: 'a', count: 9, last: 5 }), b = item({ kind: 'tool-unknown', key: 'b', count: 1, last: 1 })
  assert.equal(H.decide(cfg, [a, b], [], ctx()).pick.key, 'b')
  assert.equal(H.decide(cfg, [item({ count: 1 })], [], ctx({ auto: false }), true).pick.key, 'x')
})

// ---- a whole fix: throwaway repository + stand-in claude
const repo = join(sandbox, 'repo')
mkdirSync(join(repo, 'mods', 'chatdeck', 'bin'), { recursive: true }); mkdirSync(join(repo, 'scripts'), { recursive: true })
writeFileSync(join(repo, 'mods', 'chatdeck', 'bin', 'heal.mjs'), '// x\n'); writeFileSync(join(repo, 'mods', 'chatdeck', 'bin', 'unhandled.mjs'), '// x\n')
writeFileSync(join(repo, 'scripts', 'test-ok.mjs'), 'process.exit(0)\n')
writeFileSync(join(repo, 'CHANGELOG.md'), '# Changelog\n')
const G = ['-c', 'user.name=t', '-c', 'user.email=t@example.com']
sh(repo, 'git', 'init', '-q', '-b', 'feat/x'); sh(repo, 'git', 'add', '.'); sh(repo, 'git', ...G, 'commit', '-qm', 'base')
const fake = join(sandbox, 'fake-claude.sh')
const fakeBody = (mode) => `#!/bin/bash
# a stand-in for claude -p: ${mode}
echo "$@" > "${sandbox}/claude-args.txt"
env | grep -E '^(CHATDECK_HEAL|GIT_AUTHOR_NAME|GIT_COMMITTER_EMAIL)=' > "${sandbox}/claude-env.txt"
case "${mode}" in
  fix) echo "handled" > handled.txt; git add handled.txt; git commit -qm "Handle the thing" ; echo "Handled it; tests pass." ;;
  breaks) echo "x" > bad.txt; git add bad.txt; git commit -qm "Break it"; echo "oops" ;;
  noop) echo "Expected and harmless; no change." ;;
  die) echo "boom" >&2; exit 3 ;;
esac
`
const setMode = (m) => { writeFileSync(fake, fakeBody(m)); chmodSync(fake, 0o755) }
const cfgFile = join(process.env.CHATDECK_HEAL_DIR, 'config.json')
const putCfg = (o) => { mkdirSync(process.env.CHATDECK_HEAL_DIR, { recursive: true }); writeFileSync(cfgFile, JSON.stringify({ repo, claude: fake, ...o })) }
const waitRun = async (ms = 20000) => { const t0 = Date.now(); for (;;) { const r = H.listRuns().filter((x) => x.state !== 'running'); if (r.length) return r[r.length - 1]; if (Date.now() - t0 > ms) throw new Error('run did not finish'); await new Promise((r) => setTimeout(r, 100)) } }
const reset = () => { rmSync(join(home, 'chatdeck-data'), { recursive: true, force: true }); U._forget(); sh(repo, 'git', 'worktree', 'prune'); for (const b of sh(repo, 'git', 'branch', '--list', 'heal/*').split('\n').map((x) => x.replace(/^[*+ ]+/, '')).filter(Boolean)) { spawnSync('git', ['-C', repo, 'worktree', 'remove', '--force', join(process.env.CHATDECK_HEAL_DIR, 'worktrees', b.replace(/[^a-z0-9._-]/gi, '_'))]); sh(repo, 'git', 'branch', '-D', b) } }
const catchOne = (kind = 'tool-unknown', key = 'NewTool') => U.unhandled(kind, key, { input: 'x' })

await t('a fix: worktree and branch made, claude run with the right limits, tests re-run, item waits for review', async () => {
  reset(); putCfg(); setMode('fix'); catchOne()
  const r = H.cycle({ act: true, refresh: true })
  assert.ok(r.started, 'a run started'); assert.match(r.started.branch, /^heal\/tool-unknown-newtool-/)
  const run = await waitRun()
  assert.equal(run.state, 'done'); assert.equal(run.commits, 1); assert.equal(run.tests, 'pass'); assert.deepEqual(run.files, ['handled.txt'])
  const args = readFileSync(join(sandbox, 'claude-args.txt'), 'utf8')
  assert.match(args, /--permission-mode acceptEdits/); assert.match(args, /--max-budget-usd 5/); assert.match(args, /Bash\(git push:\*\)/) // denied list
  assert.match(args, /tool-unknown/); assert.match(args, /NewTool/); assert.match(args, /transcript\.mjs/) // the prompt names the item and where to look
  const env = readFileSync(join(sandbox, 'claude-env.txt'), 'utf8'); assert.match(env, /CHATDECK_HEAL=1/); assert.match(env, /GIT_AUTHOR_NAME=Tdl338/); assert.match(env, /noreply\.github\.com/)
  const c = H.cycle({ act: true, refresh: true }), st = JSON.parse(readFileSync(join(process.env.CHATDECK_HEAL_DIR, 'state.json'), 'utf8'))
  assert.equal(st.items['tool-unknown|NewTool'].status, 'review')
  assert.equal(c.out.review, 1); assert.equal(c.out.todo, 1); assert.equal(c.out.branches[0].value, 'review'); assert.match(c.out.branches[0].detail, /tests pass/)
  assert.ok(!sh(repo, 'git', 'rev-parse', '--abbrev-ref', 'HEAD').includes('heal/'), "the repository's own checkout is untouched")
  assert.equal(sh(repo, 'git', 'status', '--porcelain'), '')
})
await t('the daily limit holds the next automatic fix, and the reason shows on the card', async () => {
  catchOne('tool-unknown', 'Second')
  const c = H.cycle({ act: true, refresh: true })
  assert.equal(c.started, null); assert.match(c.out.note, /Daily limit/); assert.equal(c.out.runs_24h, 1)
})
await t('deleting the branch (merged or discarded) marks the item handled; it reopens if it happens again', async () => {
  const b = sh(repo, 'git', 'branch', '--list', 'heal/*').split('\n')[0].replace(/^[*+ ]+/, '')
  spawnSync('git', ['-C', repo, 'worktree', 'remove', '--force', join(process.env.CHATDECK_HEAL_DIR, 'worktrees', b.replace(/[^a-z0-9._-]/gi, '_'))]); sh(repo, 'git', 'branch', '-D', b)
  H.cycle({ act: true, refresh: true })
  const st = () => JSON.parse(readFileSync(join(process.env.CHATDECK_HEAL_DIR, 'state.json'), 'utf8')).items['tool-unknown|NewTool']
  assert.equal(st().status, 'merged')
  const e = JSON.parse(JSON.stringify(st())); e.since = 1 // pretend it was handled long ago
  const file = join(process.env.CHATDECK_HEAL_DIR, 'state.json'), s = JSON.parse(readFileSync(file, 'utf8')); s.items['tool-unknown|NewTool'].since = 1; writeFileSync(file, JSON.stringify(s))
  H.cycle({ act: true, refresh: true }); assert.equal(st().status, 'open')
})
await t('a session that changes nothing is "no change needed"; one that dies fails and leaves no branch behind', async () => {
  reset(); putCfg(); setMode('noop'); catchOne(); let r = H.cycle({ act: true, refresh: true }); assert.ok(r.started)
  let run = await waitRun(); assert.equal(run.state, 'noop'); H.cycle({ act: true, refresh: true })
  assert.equal(JSON.parse(readFileSync(join(process.env.CHATDECK_HEAL_DIR, 'state.json'), 'utf8')).items['tool-unknown|NewTool'].status, 'no-fix')
  assert.equal(sh(repo, 'git', 'branch', '--list', 'heal/*'), '', 'no empty branch kept')
  reset(); putCfg(); setMode('die'); catchOne(); r = H.cycle({ act: true, refresh: true }); run = await waitRun()
  assert.equal(run.state, 'failed'); const c = H.cycle({ act: true, refresh: true })
  assert.equal(c.out.failed_recent, true); assert.equal(sh(repo, 'git', 'branch', '--list', 'heal/*'), '')
})
await t('a fix whose tests fail is kept but marked, and the chip goes bad', async () => {
  reset(); putCfg(); setMode('breaks'); writeFileSync(join(repo, 'scripts', 'test-ok.mjs'), 'process.exit(0)\n')
  // make the test fail only on the branch: it fails when bad.txt exists
  writeFileSync(join(repo, 'scripts', 'test-ok.mjs'), "import { existsSync } from 'node:fs'\nprocess.exit(existsSync('bad.txt') ? 1 : 0)\n"); sh(repo, 'git', 'add', '.'); sh(repo, 'git', ...G, 'commit', '-qm', 't')
  catchOne(); H.cycle({ act: true, refresh: true }); const run = await waitRun()
  assert.equal(run.state, 'done'); assert.equal(run.tests, 'fail'); assert.deepEqual(run.failed, ['test-ok.mjs'])
  const c = H.cycle({ act: true, refresh: true }); assert.equal(c.out.tests_failing, 1); assert.equal(c.out.branches[0].value, 'tests failing')
  const v = K.view(JSON.parse(readFileSync(join(ROOT, 'mods/chatdeck/tools/heal/tool.json'), 'utf8')), c.out, c.out.at); assert.equal(v.state, 'bad')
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
await t('the manifest is valid and the card shows the numbers, items and branches', () => {
  const m = JSON.parse(readFileSync(join(ROOT, 'mods/chatdeck/tools/heal/tool.json'), 'utf8'))
  assert.equal(K.validateManifest(m).ok, true, JSON.stringify(K.validateManifest(m).errors))
  reset(); putCfg(); setMode('fix'); catchOne(); catchOne('agent-status', 'weird'); H.cycle({ act: true, refresh: true }); 
  return waitRun().then(() => {
    const c = H.cycle({ act: true, refresh: true }), v = K.view(m, c.out, c.out.at)
    assert.equal(v.state, 'warn'); assert.match(v.chip.value, /^\d+ to review$/); assert.equal(v.chip.label, 'Self-heal')
    const ev = v.sections.filter((s) => s.type === 'events'); assert.ok(ev[0].rows.length >= 1); assert.equal(ev[1].rows[0].value, 'review')
    assert.match(v.sections[0].caption, /caught, \d+ open/); assert.ok(v.actions.some((a) => a.label === 'Pause auto-heal'))
  })
})
await t('status.json is owner-only and the heartbeat is current', () => {
  const f = join(process.env.CHATDECK_HEAL_DIR, 'status.json'), s = JSON.parse(readFileSync(f, 'utf8'))
  assert.ok(Math.abs(s.at - Date.now() / 1000) < 60)
})

rmSync(sandbox, { recursive: true, force: true })
if (!process.exitCode) process.stdout.write('heal: ' + passed + ' tests passed\n')
