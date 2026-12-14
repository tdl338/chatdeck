#!/usr/bin/env node
// Tests for team install-dev (bin/installdev.mjs) and team release (bin/release.mjs): a temp repository, a temp installed home, a fake herdr-app and a fake gh/git push.
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync, chmodSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'idev-test-')))
const I = await import(pathToFileURL(join(root, 'installdev.mjs')).href)
const { allowedKinds } = await import(pathToFileURL(join(root, 'gaterules.mjs')).href)
const R = await import(pathToFileURL(join(root, 'gaterules.mjs')).href)
const allowedOf = (td) => allowedKinds(JSON.parse(readFileSync(join(td, 'decisions.json'), 'utf8')))
const Rl = await import(pathToFileURL(join(root, 'release.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const sh = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }); if (r.status) throw new Error('git ' + a.join(' ') + ': ' + r.stderr); return r.stdout.trim() }
// the fake herdr-app: `check <dir>` fails when the dir has FAILCHECK, or, only for the real install ($FAIL_IN), when it has BAD
const bin = join(tmp, 'fake-herdr-app'); writeFileSync(bin, '#!/bin/sh\n[ -e "$2/FAILCHECK" ] && { echo "scratch check failed"; exit 1; }\ncase "$2" in "$FAIL_IN"*) [ -e "$2/BAD" ] && { echo "real check failed"; exit 1; } ;; esac\necho ok; exit 0\n'); chmodSync(bin, 0o755)
process.env.HERDR_APP_BIN = bin
const write = (repo, p, c) => { mkdirSync(dirname(join(repo, p)), { recursive: true }); writeFileSync(join(repo, p), c) }
const mkRepo = (name) => {
  const repo = join(tmp, name); mkdirSync(repo); sh(repo, 'init', '-q', '-b', 'main')
  write(repo, 'mods/chatdeck/mod.json', '{\n  "version": "0.1.20",\n  "title": "Chatdeck"\n}\n'); write(repo, 'mods/chatdeck/bin/a.mjs', 'a1\n'); write(repo, 'mods/chatdeck/bin/b.mjs', 'b1\n'); write(repo, 'mods/chatdeck/bin/gone.mjs', 'g\n')
  write(repo, 'CHANGELOG.md', '# Changelog\n\n## Unreleased\n\n- a thing\n\n## 0.1.20 (2026-12-09)\n\n- old\n'); write(repo, 'scripts/test-ok.mjs', 'process.exit(0)\n')
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-qm', 'base'); return repo
}
const mkHome = (repo) => { const home = join(tmp, 'home-' + Math.random().toString(36).slice(2, 7)); for (const p of ['mods/chatdeck/mod.json', 'mods/chatdeck/bin/a.mjs', 'mods/chatdeck/bin/b.mjs', 'mods/chatdeck/bin/gone.mjs']) { mkdirSync(dirname(join(home, p)), { recursive: true }); writeFileSync(join(home, p), readFileSync(join(repo, p))) } return home }
const branchOf = (repo, name, fn) => { sh(repo, 'switch', '-q', '-c', name); fn(); sh(repo, 'add', '-A'); sh(repo, 'commit', '-qm', name); sh(repo, 'switch', '-q', 'main') }
const snapshot = (dir) => { const out = {}; const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? walk(p) : (out[p.slice(dir.length)] = readFileSync(p, 'utf8')) } }; walk(dir); return out }

const repo = mkRepo('repo')
branchOf(repo, 'feat/good', () => { write(repo, 'mods/chatdeck/bin/a.mjs', 'a2\n'); write(repo, 'mods/chatdeck/newdir/deep/c.mjs', 'c\n'); write(repo, 'mods/chatdeck/bin/hook', '#!/bin/sh\n'); chmodSync(join(repo, 'mods/chatdeck/bin/hook'), 0o755); sh(repo, 'rm', '-q', '--cached', 'mods/chatdeck/bin/gone.mjs'); rmSync(join(repo, 'mods/chatdeck/bin/gone.mjs')) })
branchOf(repo, 'feat/badtest', () => { write(repo, 'mods/chatdeck/bin/a.mjs', 'a3\n'); write(repo, 'scripts/test-bad.mjs', 'console.log("it broke"); process.exit(1)\n') })
branchOf(repo, 'feat/baddry', () => { write(repo, 'mods/chatdeck/FAILCHECK', 'x') })
branchOf(repo, 'feat/badreal', () => { write(repo, 'mods/chatdeck/bin/a.mjs', 'a4\n'); write(repo, 'mods/chatdeck/newd/c.mjs', 'c'); write(repo, 'mods/chatdeck/BAD', 'x') })
branchOf(repo, 'feat/empty', () => { write(repo, 'README.md', 'x') })

await t('classify: new, clean, same, differs, removed (against the install, from the merge-base)', () => {
  const home = mkHome(repo); writeFileSync(join(home, 'mods/chatdeck/bin/b.mjs'), 'edited by hand\n')
  const files = I.classify(repo, sh(repo, 'merge-base', 'main', 'feat/good'), 'feat/good', home), k = Object.fromEntries(files.map((f) => [f.path.replace('mods/chatdeck/', ''), f.kind]))
  assert.deepEqual(k, { 'bin/a.mjs': 'clean', 'bin/gone.mjs': 'removed', 'bin/hook': 'new', 'newdir/deep/c.mjs': 'new' })
  writeFileSync(join(home, 'mods/chatdeck/bin/a.mjs'), 'a2\n'); assert.equal(I.classify(repo, 'main', 'feat/good', home).find((f) => f.path.endsWith('a.mjs')).kind, 'same')
  writeFileSync(join(home, 'mods/chatdeck/bin/a.mjs'), 'something else\n'); assert.equal(I.classify(repo, 'main', 'feat/good', home).find((f) => f.path.endsWith('a.mjs')).kind, 'differs')
})
await t('a good branch: tests, dry run, backup, copy with new folders and the exec bit, check; removed files are left', () => {
  const home = mkHome(repo), r = I.installDev(repo, 'feat/good', home)
  assert.equal(r.ok, true, I.installText('feat/good', r)); assert.deepEqual(r.steps.map((s) => s.step), ['tests', 'files', 'dry run', 'backup', 'copy', 'check'])
  assert.equal(readFileSync(join(home, 'mods/chatdeck/bin/a.mjs'), 'utf8'), 'a2\n'); assert.equal(readFileSync(join(home, 'mods/chatdeck/newdir/deep/c.mjs'), 'utf8'), 'c\n'); assert.ok(statSync(join(home, 'mods/chatdeck/bin/hook')).mode & 0o100, 'executable'); assert.ok(existsSync(join(home, 'mods/chatdeck/bin/gone.mjs')))
  const m = JSON.parse(readFileSync(join(r.backup, 'manifest.json'), 'utf8')); assert.deepEqual(m.replaced, ['mods/chatdeck/bin/a.mjs']); assert.equal(readFileSync(join(r.backup, 'files/mods/chatdeck/bin/a.mjs'), 'utf8'), 'a1\n'); assert.ok(r.backup.includes('/chatdeck-data/backups/') && r.backup.endsWith('feat-good'))
  assert.match(I.installText('feat/good', r), /installed[\s\S]*Restart Chatdeck/)
  assert.equal(I.installDev(repo, 'feat/good', home).nothing, true, 'a second run has nothing to do')
})
await t('differs is refused and touches nothing, until --force; --base names the branch the install came from', () => {
  const home = mkHome(repo); writeFileSync(join(home, 'mods/chatdeck/bin/a.mjs'), 'hand edit\n'); const before = snapshot(home)
  const r = I.installDev(repo, 'feat/good', home); assert.equal(r.ok, false); assert.match(r.stopped, /--force/); assert.match(r.steps.at(-1).detail, /differs: mods\/chatdeck\/bin\/a\.mjs/); assert.deepEqual(snapshot(home), before)
  assert.equal(I.installDev(repo, 'feat/good', home, { force: true }).ok, true); assert.equal(readFileSync(join(home, 'mods/chatdeck/bin/a.mjs'), 'utf8'), 'a2\n')
  const h2 = mkHome(repo); writeFileSync(join(h2, 'mods/chatdeck/bin/a.mjs'), 'a2\n'); writeFileSync(join(h2, 'mods/chatdeck/bin/b.mjs'), 'b1\n')
  assert.equal(I.installDev(repo, 'feat/good', h2, { base: 'main' }).ok, true)
})
await t('failing tests, a failing dry run, an unknown branch and an empty change all stop before anything is written', () => {
  for (const [b, re] of [['feat/badtest', /tests fail/], ['feat/baddry', /dry run fails/], ['nope', /no branch/], ['feat/empty', /changes nothing under mods/]]) {
    const home = mkHome(repo), before = snapshot(home), r = I.installDev(repo, b, home); assert.equal(r.ok, false, b); assert.match(r.stopped, re, b); assert.deepEqual(snapshot(home), before, b); assert.ok(!existsSync(join(home, 'chatdeck-data')), 'no backup made for ' + b)
  }
  const r = I.installDev(repo, 'feat/badtest', mkHome(repo)); assert.match(r.steps[0].detail, /test-bad\.mjs[\s\S]*it broke/)
})
await t('a failing check on the real install rolls back: files, new files and new folders are put back, and the check passes again', () => {
  const home = mkHome(repo); process.env.FAIL_IN = home; const before = snapshot(home)
  const r = I.installDev(repo, 'feat/badreal', home); delete process.env.FAIL_IN
  assert.equal(r.ok, false); assert.equal(r.rolledBack, true); assert.deepEqual(r.steps.map((s) => s.step), ['tests', 'files', 'dry run', 'backup', 'copy', 'check', 'rollback']); assert.match(r.steps.at(-1).detail, /restored from .*; herdr-app check afterwards: chatdeck ok/)
  const after = snapshot(home); for (const k of Object.keys(after)) if (!k.includes('chatdeck-data')) assert.equal(after[k], before[k], k); for (const k of Object.keys(before)) assert.equal(after[k], before[k], k)
  assert.ok(!existsSync(join(home, 'mods/chatdeck/newd')), 'the new folder is gone'); assert.ok(!existsSync(join(home, 'mods/chatdeck/BAD')))
})
await t('--dry-run and --skip-tests', () => {
  const home = mkHome(repo), before = snapshot(home), r = I.installDev(repo, 'feat/good', home, { dryOnly: true }); assert.equal(r.ok, true); assert.equal(r.dryOnly, true); assert.deepEqual(snapshot(home), before)
  assert.equal(I.installDev(repo, 'feat/badtest', mkHome(repo), { skipTests: true }).ok, true)
})
await t('team install-dev: refused without allow install, --dry-run needs none, the ban comes back after an install', () => {
  const app = join(tmp, 'app'), td = join(app, 'chatdeck-data', 'teams', 'tm'); mkdirSync(td, { recursive: true }); writeFileSync(join(td, 'team.json'), JSON.stringify({ name: 'T', cwd: repo }))
  mkdirSync(join(app, 'mods/chatdeck/bin'), { recursive: true }); for (const p of ['mods/chatdeck/mod.json', 'mods/chatdeck/bin/a.mjs', 'mods/chatdeck/bin/b.mjs', 'mods/chatdeck/bin/gone.mjs']) writeFileSync(join(app, p), readFileSync(join(repo, p)))
  const env = { ...process.env, HERDR_APP_HOME: app, CHATDECK_TEAM: 'tm', HC_TERMINAL_ID: '' }, team = (...a) => spawnSync('node', [join(root, 'team.mjs'), ...a], { cwd: repo, env, encoding: 'utf8' })
  const no = team('install-dev', 'feat/good'); assert.equal(no.status, 1); assert.match(no.stderr, /needs the person's permission for install/); assert.equal(readFileSync(join(app, 'mods/chatdeck/bin/a.mjs'), 'utf8'), 'a1\n')
  const dry = team('install-dev', 'feat/good', '--dry-run'); assert.equal(dry.status, 0, dry.stderr); assert.match(dry.stdout, /dry run passed/)
  writeFileSync(join(td, 'decisions.json'), JSON.stringify([{ id: 'D1', by: 'you', text: 'allow install', at: 'x' }]))
  const yes = team('install-dev', 'feat/good'); assert.equal(yes.status, 0, yes.stdout + yes.stderr); assert.equal(readFileSync(join(app, 'mods/chatdeck/bin/a.mjs'), 'utf8'), 'a2\n')
  const dec = JSON.parse(readFileSync(join(td, 'decisions.json'), 'utf8')); assert.match(dec.at(-1).text, /^forbid install/)
  const again = team('install-dev', 'feat/good'); assert.equal(again.status, 1, 'the ban came back'); assert.match(again.stderr, /needs the person's permission/)
})
// ---- release ----
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 't'; process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 't@t'
const guardFiles = (dir) => { mkdirSync(join(dir, 'chatdeck-data'), { recursive: true }); writeFileSync(join(dir, 'chatdeck-data', 'release-denylist.txt'), '# made-up names only\nfoo-client\nbar[- ]person\n'); writeFileSync(join(dir, 'chatdeck-data', 'config.json'), JSON.stringify({ release_authors: ['t@t'] })) }
const relApp = join(tmp, 'relapp'); guardFiles(relApp); process.env.HERDR_APP_HOME = relApp
const relRepo = mkRepo('rel'); sh(relRepo, 'switch', '-q', '-c', 'feat/ship'); write(relRepo, 'mods/chatdeck/bin/a.mjs', 'ship\n'); sh(relRepo, 'commit', '-qam', 'ship')
const fake = (over = {}) => { const calls = []; const run = (cmd, args, o = {}) => { calls.push({ cmd, args, token: (o.env || {}).GH_TOKEN }); const key = cmd + ' ' + args.filter((a) => !a.startsWith('-c') && !/credential/.test(a)).join(' ')
  for (const [re, r] of Object.entries(over)) if (new RegExp(re).test(key)) return r
  if (cmd === 'gh' && args[0] === 'auth') return { code: 0, out: 'ghp_' + 'T'.repeat(30), err: '' }
  if (cmd === 'git' && /\bpush\b/.test(key)) return { code: 0, out: '', err: '' }
  if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'view') return { code: 1, out: '', err: 'no pull requests found' }
  if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'checks' && !over.__seen) { over.__seen = 1; return { code: 1, out: '', err: 'no checks reported on the branch' } }
  if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'create') return { code: 0, out: 'https://github.com/o/r/pull/12', err: '' }
  if (cmd === 'gh') return { code: 0, out: '', err: '' }
  return Rl.defaultRun(cmd, args, o) }; return { run, calls } }
await t('changelog bump and notes', () => {
  const log = Rl.bumpChangelog('# C\n\n## Unreleased\n\n- x\n- y\n\n## 0.1.20 (2026-12-09)\n\n- old\n', '0.1.21', '2026-12-10'); assert.equal(log, '# C\n\n## Unreleased\n\n## 0.1.21 (2026-12-10)\n\n- x\n- y\n\n## 0.1.20 (2026-12-09)\n\n- old\n'); assert.equal(Rl.notesOf(log, '0.1.21'), '- x\n- y')
  assert.throws(() => Rl.bumpChangelog('## Unreleased\n\n## 0.1.1 (d)\n- o', '0.1.2', 'd'), /empty/); assert.throws(() => Rl.bumpChangelog('nothing', '0.1.2', 'd'), /no "## Unreleased"/)
})
await t('release: every step in order, the account\'s token only in the environment of each command, never in the output', () => {
  const { run, calls } = fake(), r = Rl.release(relRepo, '0.1.21', { as: 'acct', run, date: '2026-12-10', pollMs: 0 })
  assert.equal(r.ok, true, Rl.releaseText('0.1.21', r)); assert.deepEqual(r.steps.map((s) => s.step), ['bump', 'guard', 'push', 'pr', 'checks', 'merge', 'release', 'installed version']); assert.equal(calls.filter((c) => c.args[1] === 'checks').length, 2, 'polled until checks appeared'); assert.deepEqual(r.steps.map((s) => s.step), ['bump', 'guard', 'push', 'pr', 'checks', 'merge', 'release', 'installed version'])
  assert.match(readFileSync(join(relRepo, 'mods/chatdeck/mod.json'), 'utf8'), /"version": "0.1.21"/); assert.match(readFileSync(join(relRepo, 'CHANGELOG.md'), 'utf8'), /## Unreleased\n\n## 0\.1\.21 \(2026-12-10\)\n\n- a thing/); assert.match(sh(relRepo, 'log', '-1', '--format=%s'), /Release v0\.1\.21/)
  const outward = calls.filter((c) => (c.cmd === 'gh' && c.args[0] !== 'auth') || (c.cmd === 'git' && c.args.includes('push'))); assert.ok(outward.length >= 5); for (const c of outward) assert.equal(c.token, 'ghp_' + 'T'.repeat(30))
  assert.ok(calls.find((c) => c.cmd === 'gh' && c.args[0] === 'auth').args.includes('--user')); assert.ok(!calls.some((c) => c.cmd === 'gh' && /auth\b.*\b(login|switch)/.test(c.args.join(' '))), 'the global login is never switched')
  assert.ok(calls.find((c) => c.args.includes('merge')).args.includes('--squash')); assert.ok(calls.find((c) => c.args[1] === 'create' && c.args[0] === 'release').args.includes('v0.1.21'))
  assert.ok(!JSON.stringify(r).includes('TTTTTTTT')); assert.ok(calls.some((c) => c.cmd === 'git' && c.args.some((a) => /credential\.helper=!gh auth git-credential/.test(a))))
})
await t('release stops where it fails and says so', () => {
  const mk = () => { const r = mkRepo('rel-' + Math.random().toString(36).slice(2, 6)); sh(r, 'switch', '-q', '-c', 'feat/s'); return r }
  let r = Rl.release(mk(), '0.1.21', { run: fake({ 'checks': { code: 1, out: 'lint FAIL', err: '' } }).run }); assert.equal(r.ok, false); assert.equal(r.steps.at(-1).step, 'checks'); assert.match(r.stopped, /checks did not pass/); assert.ok(!r.steps.some((s) => s.step === 'merge'))
  r = Rl.release(mk(), '0.1.21', { run: fake({ 'push': { code: 1, out: '', err: 'denied' } }).run }); assert.equal(r.steps.at(-1).step, 'push'); assert.ok(!r.steps.some((s) => s.step === 'pr'))
  r = Rl.release(mk(), '0.1.21', { run: fake({ 'pr merge': { code: 1, out: '', err: 'not mergeable' } }).run }); assert.equal(r.steps.at(-1).step, 'merge'); assert.match(r.stopped, /stays open/)
  r = Rl.release(mk(), '0.1.21', { run: fake({ 'release create': { code: 1, out: '', err: 'x' } }).run }); assert.match(r.stopped, /merged, but the tag/)
  assert.match(Rl.release(mk(), '0.1.21', { as: 'who', run: fake({ 'auth token': { code: 1, out: '', err: 'no such user' } }).run }).stopped, /no token for the gh account "who"/)
})
await t('release preconditions: version shape, newer, not on main, clean tree', () => {
  const { run } = fake(); assert.match(Rl.release(relRepo, 'v1', { run }).stopped, /1\.2\.3/); assert.match(Rl.release(relRepo, '0.1.20', { run }).stopped, /not newer/)
  const r2 = mkRepo('rel-main'); assert.match(Rl.release(r2, '0.1.21', { run }).stopped, /not main/)
  const r3 = mkRepo('rel-dirty'); sh(r3, 'switch', '-q', '-c', 'b'); write(r3, 'x.txt', 'x'); assert.match(Rl.release(r3, '0.1.21', { run }).stopped, /uncommitted/)
})
await t('team release is refused without push, pr and release permission, and says which', () => {
  const app = join(tmp, 'app2'), td = join(app, 'chatdeck-data', 'teams', 'tm'); mkdirSync(td, { recursive: true }); writeFileSync(join(td, 'team.json'), JSON.stringify({ name: 'T', cwd: repo })); writeFileSync(join(td, 'decisions.json'), JSON.stringify([{ id: 'D1', text: 'allow push' }]))
  const r = spawnSync('node', [join(root, 'team.mjs'), 'release', '0.1.21'], { cwd: relRepo, env: { ...process.env, HERDR_APP_HOME: app, CHATDECK_TEAM: 'tm', HC_TERMINAL_ID: '' }, encoding: 'utf8' }); assert.equal(r.status, 1); assert.match(r.stderr, /permission for pr, release/); assert.match(sh(relRepo, 'log', '-1', '--format=%s'), /Release v0\.1\.21/) // the earlier test's commit: nothing new
})
await t('the ban comes back after every non-dry run, also an early stop; flags before the branch do not become the branch', () => {
  const app = join(tmp, 'app3'), td = join(app, 'chatdeck-data', 'teams', 'tm'); mkdirSync(td, { recursive: true }); writeFileSync(join(td, 'team.json'), JSON.stringify({ name: 'T', cwd: repo }))
  mkdirSync(join(app, 'mods/chatdeck/bin'), { recursive: true }); for (const p of ['mods/chatdeck/mod.json', 'mods/chatdeck/bin/a.mjs', 'mods/chatdeck/bin/b.mjs', 'mods/chatdeck/bin/gone.mjs']) writeFileSync(join(app, p), readFileSync(join(repo, p)))
  writeFileSync(join(td, 'decisions.json'), JSON.stringify([{ id: 'D1', by: 'you', text: 'allow install', at: 'x' }]))
  const env = { ...process.env, HERDR_APP_HOME: app, CHATDECK_TEAM: 'tm', HC_TERMINAL_ID: '' }, team = (...a) => spawnSync('node', [join(root, 'team.mjs'), ...a], { cwd: repo, env, encoding: 'utf8' })
  const dry = team('install-dev', '--base', 'main', 'feat/good', '--dry-run'); assert.equal(dry.status, 0, dry.stderr + dry.stdout); assert.match(dry.stdout, /^install-dev feat\/good: dry run passed/); assert.equal(JSON.parse(readFileSync(join(td, 'decisions.json'), 'utf8')).length, 1, 'a dry run leaves the decisions alone')
  const bad = team('install-dev', 'feat/badtest'); assert.equal(bad.status, 1); assert.match(bad.stdout, /tests fail/)
  const allowed = allowedOf(td); assert.equal(allowed.has('install'), false, 'the early stop did not leave allow install open')
  const rules = R.checkRules('Bash', { command: 'cp x ~/.config/herdr-app/mods/chatdeck/a' }, { cwd: '/w', worktree: '/w', home: '/Users/x', env: {}, tmp: '/private/tmp', allowed })
  assert.equal(rules.kind + ':' + rules.action, 'install:deny')
})
await t('release: an open PR is reused (gh JSON), a checks timeout is said to be a timeout', () => {
  const mk = () => { const r = mkRepo('rel-' + Math.random().toString(36).slice(2, 6)); sh(r, 'switch', '-q', '-c', 'feat/s'); return r }
  const f = fake({ 'pr view': { code: 0, out: '{"number":7,"state":"OPEN"}', err: '' } }), r = Rl.release(mk(), '0.1.21', { run: f.run, pollMs: 0 })
  assert.equal(r.ok, true, Rl.releaseText('0.1.21', r)); assert.match(r.steps.find((s) => s.step === 'pr').detail, /PR #7 already open/); assert.ok(!f.calls.some((c) => c.args[1] === 'create' && c.args[0] === 'pr'))
  const to = Rl.release(mk(), '0.1.21', { run: fake({ 'pr checks': { code: 124, out: '', err: 'timed out after 1800 s' } }).run, pollMs: 0 }); assert.equal(to.ok, false); assert.match(to.stopped, /did not finish in 30 min \(--wait/)
})
// ---- T71: the release guard (denylist and authors live in chatdeck-data, never in the repository; made-up names only) ----
const shipRepo = (name, fn) => { const r = mkRepo(name); sh(r, 'switch', '-q', '-c', 'feat/' + name); fn(r); sh(r, 'add', '-A'); sh(r, 'commit', '-qm', 'work'); return r }
const pushed = (calls) => calls.some((c) => c.cmd === 'git' && c.args.includes('push'))
await t('T71: a denylisted word in the commit message, a changed file, its name or the CHANGELOG refuses the release before the push, without repeating the word', () => {
  const cases = {
    'a commit message': (r) => { write(r, 'mods/chatdeck/bin/a.mjs', 'x\n'); sh(r, 'add', '-A'); sh(r, 'commit', '-qm', 'built for Foo-Client'); write(r, 'mods/chatdeck/bin/b.mjs', 'y\n') },
    'an added line': (r) => write(r, 'mods/chatdeck/bin/a.mjs', '// made for foo-client\n'),
    'a file name': (r) => write(r, 'mods/chatdeck/bin/bar-person-notes.txt', 'n\n'),
    'the changelog': (r) => write(r, 'CHANGELOG.md', '# Changelog\n\n## Unreleased\n\n- a thing for Bar Person\n\n## 0.1.20 (2026-12-09)\n\n- old\n'),
  }
  for (const [what, fn] of Object.entries(cases)) {
    const repo = shipRepo('guard-' + what.replace(/\W+/g, '-'), fn), f = fake(), r = Rl.release(repo, '0.1.21', { run: f.run, date: '2026-12-10', pollMs: 0 })
    assert.equal(r.ok, false, what); assert.match(r.stopped, /refused before anything was pushed/, what); assert.match(r.stopped, /denylist line \d+/, what)
    assert.ok(!/foo-client|bar[- ]person/i.test(Rl.releaseText('0.1.21', r)), 'the word is not repeated: ' + what); assert.equal(pushed(f.calls), false, 'no push: ' + what)
    assert.equal(r.steps.at(-1).step, 'guard', what)
  }
})
await t('T71: a commit by an author or committer that is not a listed release author refuses it; a clean release with listed authors goes through', () => {
  const repo = shipRepo('guard-author', (r) => write(r, 'mods/chatdeck/bin/a.mjs', 'z\n')); sh(repo, 'commit', '-q', '--amend', '--no-edit', '--author=Someone <other@example.com>')
  const f = fake(), r = Rl.release(repo, '0.1.21', { run: f.run, date: '2026-12-10', pollMs: 0 })
  assert.equal(r.ok, false); assert.match(r.stopped, /not a listed release author/); assert.equal(pushed(f.calls), false)
  const ok = shipRepo('guard-clean', (r2) => write(r2, 'mods/chatdeck/bin/a.mjs', 'fine\n')), g = fake(), r2 = Rl.release(ok, '0.1.21', { run: g.run, date: '2026-12-10', pollMs: 0 })
  assert.equal(r2.ok, true, Rl.releaseText('0.1.21', r2)); assert.ok(r2.steps.some((s) => s.step === 'guard' && s.ok)); assert.ok(pushed(g.calls))
})
await t('T71: a missing denylist or author list refuses with how to create it; an empty or invalid one too', () => {
  const repo = shipRepo('guard-missing', (r) => write(r, 'mods/chatdeck/bin/a.mjs', 'fine\n'))
  const dd = join(tmp, 'dd-' + Math.random().toString(36).slice(2, 7)), run = (dir) => { const f = fake(); return { r: Rl.release(repo, '0.1.21', { run: f.run, dataDir: dir, date: '2026-12-10', pollMs: 0 }), f } }
  mkdirSync(dd, { recursive: true }); let o = run(dd); assert.equal(o.r.ok, false); assert.match(o.r.stopped, /no release denylist: create .*release-denylist\.txt/); assert.equal(pushed(o.f.calls), false)
  writeFileSync(join(dd, 'release-denylist.txt'), '# only a comment\n\n'); o = run(dd); assert.match(o.r.stopped, /no patterns/)
  writeFileSync(join(dd, 'release-denylist.txt'), 'foo-client\n(\n'); o = run(dd); assert.match(o.r.stopped, /line 2 is not a valid regular expression/)
  writeFileSync(join(dd, 'release-denylist.txt'), 'foo-client\n'); o = run(dd); assert.match(o.r.stopped, /no allowed release authors: add "release_authors"/); assert.equal(pushed(o.f.calls), false)
  writeFileSync(join(dd, 'config.json'), JSON.stringify({ release_authors: ['t@t'] })); o = run(dd); assert.equal(o.r.ok, true, Rl.releaseText('0.1.21', o.r))
})
await t('T71: the denylist is read from chatdeck-data, not from the repository (a list inside the repo guards nothing and its words are not special)', () => {
  const repo = shipRepo('guard-repo-list', (r) => { write(r, 'release-denylist.txt', 'zzz-secret\n'); write(r, 'mods/chatdeck/bin/a.mjs', '// zzz-secret\n') })
  const r = Rl.release(repo, '0.1.21', { run: fake().run, date: '2026-12-10', pollMs: 0 }); assert.equal(r.ok, true, Rl.releaseText('0.1.21', r))
})
await t('T71: the guard also checks the tag and the title it is given', () => {
  const g = { patterns: [{ line: 1, re: /^v0\.1\.99$/i }, { line: 2, re: /secret title/i }], authors: ['t@t'] }
  const git = (...a) => Rl.defaultRun('git', ['-C', relRepo, ...a])
  assert.match(Rl.releaseGuard(git, g, { tag: 'v0.1.99', title: 'x', notes: '' }), /denylist line 1 matches in the tag name/)
  assert.match(Rl.releaseGuard(git, g, { tag: 'v1', title: 'The Secret Title', notes: '' }), /denylist line 2 matches in the release title/)
  assert.equal(Rl.releaseGuard(git, g, { tag: 'v1', title: 'ok', notes: 'fine' }), null)
})
rmSync(tmp, { recursive: true, force: true })
if (!process.exitCode) process.stdout.write('installdev: ' + passed + ' tests passed\n')
