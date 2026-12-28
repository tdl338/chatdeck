#!/usr/bin/env node
// Tests for team install-dev (bin/installdev.mjs) and team release (bin/release.mjs): a temp repository, a temp installed home, a fake herdr-app and a fake gh/git push.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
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
await t('a good branch: tests, dry run, backup, copy with new folders and the exec bit, check; a file the branch deleted is deleted from the install (T227)', () => {
  const home = mkHome(repo), r = I.installDev(repo, 'feat/good', home)
  assert.equal(r.ok, true, I.installText('feat/good', r)); assert.deepEqual(r.steps.map((s) => s.step), ['tests', 'files', 'dry run', 'backup', 'copy', 'check', 'smoke'])
  assert.equal(readFileSync(join(home, 'mods/chatdeck/bin/a.mjs'), 'utf8'), 'a2\n'); assert.equal(readFileSync(join(home, 'mods/chatdeck/newdir/deep/c.mjs'), 'utf8'), 'c\n'); assert.ok(statSync(join(home, 'mods/chatdeck/bin/hook')).mode & 0o100, 'executable'); assert.ok(!existsSync(join(home, 'mods/chatdeck/bin/gone.mjs')), 'deleted file removed')
  const m = JSON.parse(readFileSync(join(r.backup, 'manifest.json'), 'utf8')); assert.deepEqual(m.replaced, ['mods/chatdeck/bin/a.mjs', 'mods/chatdeck/bin/gone.mjs']); assert.deepEqual(m.deleted, ['mods/chatdeck/bin/gone.mjs']); assert.equal(readFileSync(join(r.backup, 'files/mods/chatdeck/bin/gone.mjs'), 'utf8'), 'g\n'); assert.match(I.installText('feat/good', r), /1 removed[\s\S]*copy: 3 files copied, 1 of 1 removed/); assert.equal(readFileSync(join(r.backup, 'files/mods/chatdeck/bin/a.mjs'), 'utf8'), 'a1\n'); assert.ok(r.backup.includes('/chatdeck-data/backups/') && r.backup.endsWith('feat-good'))
  assert.match(I.installText('feat/good', r), /installed[\s\S]*Restart Chatdeck/)
  assert.equal(I.installDev(repo, 'feat/good', home).nothing, true, 'a second run has nothing to do')
})
await t('T227: a deleted file edited by hand is differs; one not installed is gone; a rollback puts deleted files back', () => {
  const h = mkHome(repo); writeFileSync(join(h, 'mods/chatdeck/bin/gone.mjs'), 'hand\n')
  let r = I.installDev(repo, 'feat/good', h); assert.equal(r.ok, false); assert.match(r.steps.at(-1).detail, /differs: mods\/chatdeck\/bin\/gone\.mjs/); assert.ok(existsSync(join(h, 'mods/chatdeck/bin/gone.mjs')))
  assert.equal(I.installDev(repo, 'feat/good', h, { force: true }).ok, true); assert.ok(!existsSync(join(h, 'mods/chatdeck/bin/gone.mjs')))
  const h2 = mkHome(repo); rmSync(join(h2, 'mods/chatdeck/bin/gone.mjs')); r = I.installDev(repo, 'feat/good', h2); assert.equal(r.ok, true); assert.match(r.steps.find((s) => s.step === 'files').detail, /1 already gone/)
  const h3 = mkHome(repo); const before = snapshot(h3); process.env.FAIL_IN = h3
  const del = 'feat/delbad'; branchOf(repo, del, () => { sh(repo, 'rm', '-q', 'mods/chatdeck/bin/b.mjs'); write(repo, 'mods/chatdeck/BAD', 'x') })
  r = I.installDev(repo, del, h3); delete process.env.FAIL_IN; assert.equal(r.rolledBack, true, I.installText(del, r))
  const noBak = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('/chatdeck-data/'))); assert.deepEqual(noBak(snapshot(h3)), before)
})
await t('T227: a file an older install left (deleted from git before the base) is removed; untracked files are kept', () => {
  const sr = mkRepo('stale-repo'), h = mkHome(sr), h2 = mkHome(sr); sh(sr, 'rm', '-q', 'mods/chatdeck/bin/b.mjs'); sh(sr, 'commit', '-qm', 'drop b')
  branchOf(sr, 'feat/s', () => { write(sr, 'mods/chatdeck/bin/a.mjs', 'a2\n') })
  write(h, 'mods/chatdeck/lib/gen.d.ts', 'generated\n')
  const r = I.installDev(sr, 'feat/s', h); assert.equal(r.ok, true, I.installText('feat/s', r))
  assert.ok(!existsSync(join(h, 'mods/chatdeck/bin/b.mjs')), 'stale b.mjs removed'); assert.ok(existsSync(join(h, 'mods/chatdeck/lib/gen.d.ts')), 'untracked kept'); assert.ok(existsSync(join(h, 'mods/chatdeck/bin/gone.mjs')), 'tracked file kept')
  assert.match(I.installText('feat/s', r), /1 left by an older install \(removed\)/); assert.equal(readFileSync(join(r.backup, 'files/mods/chatdeck/bin/b.mjs'), 'utf8'), 'b1\n')
  write(h2, 'mods/chatdeck/bin/b.mjs', 'my own edit\n'); assert.equal(I.installDev(sr, 'feat/s', h2).ok, true); assert.ok(existsSync(join(h2, 'mods/chatdeck/bin/b.mjs')), 'an edited leftover is not git content: kept')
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
await t('R2: the smoke after the copy rolls back a part that fails (retried once by the default), and the part goes to the heal log as render-error', () => {
  const U = join(tmp, 'smoke-home'); const mk = () => { const h = mkHome(repo); writeFileSync(join(h, 'mods/chatdeck/main.js'), 'x\n'); return h }
  const saveH = process.env.HERDR_APP_HOME, saveHeal = process.env.CHATDECK_HEAL; delete process.env.CHATDECK_HEAL
  try {
    const home = mk(); process.env.HERDR_APP_HOME = home; const before = snapshot(home)
    const r = I.installDev(repo, 'feat/good', home, { smoke: () => [{ part: 'rail', ok: true }, { part: 'chat', ok: false, error: 'setTimeout is not defined' }] })
    assert.equal(r.ok, false); assert.equal(r.rolledBack, true); assert.deepEqual(r.steps.map((s) => s.step), ['tests', 'files', 'dry run', 'backup', 'copy', 'check', 'smoke', 'rollback']); assert.match(r.stopped, /smoke failed on the install: chatdeck\/chat/)
    const after = snapshot(home); for (const k of Object.keys(before)) assert.equal(after[k], before[k], k); assert.ok(!existsSync(join(home, 'mods/chatdeck/newdir')))
    const log = readFileSync(join(home, 'chatdeck-data/logs/unhandled.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.kind === 'render-error')
    assert.equal(log.length, 1); assert.equal(log[0].key, 'chatdeck/chat'); assert.match(JSON.stringify(log[0]), /setTimeout is not defined/)
    const h2 = mk(); process.env.HERDR_APP_HOME = h2; const ok = I.installDev(repo, 'feat/good', h2, { smoke: () => [{ part: 'chat', ok: true }] })
    assert.equal(ok.ok, true); assert.ok(ok.steps.some((s) => s.step === 'smoke' && s.ok)); assert.equal(readFileSync(join(h2, 'mods/chatdeck/bin/a.mjs'), 'utf8'), 'a2\n')
    const h3 = mk(); process.env.HERDR_APP_HOME = h3; const crash = I.installDev(repo, 'feat/good', h3, { smoke: () => { throw new Error('boom') } })
    assert.equal(crash.rolledBack, true); assert.equal(readFileSync(join(h3, 'mods/chatdeck/bin/a.mjs'), 'utf8'), 'a1\n')
  } finally { saveH === undefined ? delete process.env.HERDR_APP_HOME : (process.env.HERDR_APP_HOME = saveH); if (saveHeal !== undefined) process.env.CHATDECK_HEAL = saveHeal }
})
await t('--dry-run and --skip-tests', () => {
  const home = mkHome(repo), before = snapshot(home), r = I.installDev(repo, 'feat/good', home, { dryOnly: true }); assert.equal(r.ok, true); assert.equal(r.dryOnly, true); assert.deepEqual(snapshot(home), before)
  assert.equal(I.installDev(repo, 'feat/badtest', mkHome(repo), { skipTests: true }).ok, true)
})
await t('team install-dev: without allow install it does the dry run only (exit 2, NOT INSTALLED), --dry-run/--dry need none, the ban comes back after an install', () => {
  const app = join(tmp, 'app'), td = join(app, 'chatdeck-data', 'teams', 'tm'); mkdirSync(td, { recursive: true }); writeFileSync(join(td, 'team.json'), JSON.stringify({ name: 'T', cwd: repo }))
  mkdirSync(join(app, 'mods/chatdeck/bin'), { recursive: true }); for (const p of ['mods/chatdeck/mod.json', 'mods/chatdeck/bin/a.mjs', 'mods/chatdeck/bin/b.mjs', 'mods/chatdeck/bin/gone.mjs']) writeFileSync(join(app, p), readFileSync(join(repo, p)))
  const env = { ...process.env, HERDR_APP_HOME: app, CHATDECK_TEAM: 'tm', HC_TERMINAL_ID: '', CHATDECK_NO_WATCHDOG: '1' }, team = (...a) => spawnSync('node', [join(root, 'team.mjs'), ...a], { cwd: repo, env, encoding: 'utf8' })
  const no = team('install-dev', 'feat/good'); assert.equal(no.status, 2, no.stdout + no.stderr); assert.match(no.stdout, /dry run passed, nothing installed/); assert.match(no.stdout, /NOT INSTALLED: this was the dry run only.*allow install.*missing: install/s); assert.equal(readFileSync(join(app, 'mods/chatdeck/bin/a.mjs'), 'utf8'), 'a1\n')
  assert.ok(!existsSync(join(td, 'decisions.json')), 'a dry fallback writes no ban')
  const dry2 = team('install-dev', 'feat/good', '--dry'); assert.equal(dry2.status, 0, dry2.stderr); assert.match(dry2.stdout, /dry run passed/); assert.doesNotMatch(dry2.stdout, /NOT INSTALLED/)
  const dry = team('install-dev', 'feat/good', '--dry-run'); assert.equal(dry.status, 0, dry.stderr); assert.match(dry.stdout, /dry run passed/)
  writeFileSync(join(td, 'decisions.json'), JSON.stringify([{ id: 'D1', by: 'you', text: 'allow install', at: 'x' }]))
  const yes = team('install-dev', 'feat/good'); assert.equal(yes.status, 0, yes.stdout + yes.stderr); assert.equal(readFileSync(join(app, 'mods/chatdeck/bin/a.mjs'), 'utf8'), 'a2\n')
  const dec = JSON.parse(readFileSync(join(td, 'decisions.json'), 'utf8')); assert.match(dec.at(-1).text, /^forbid install/)
  const again = team('install-dev', 'feat/good'); assert.notEqual(again.status, 0, 'the ban came back'); assert.match(again.stdout, /NOT INSTALLED: this was the dry run only/)
})
// ---- release ----
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 't'; process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 't@t'
const guardFiles = (dir) => { mkdirSync(join(dir, 'chatdeck-data'), { recursive: true }); writeFileSync(join(dir, 'chatdeck-data', 'release-denylist.txt'), '# made-up names only\nfoo-client\nbar[- ]person\n'); writeFileSync(join(dir, 'chatdeck-data', 'config.json'), JSON.stringify({ release_authors: ['t@t'] })) }
const relApp = join(tmp, 'relapp'); guardFiles(relApp); process.env.HERDR_APP_HOME = relApp
const relRepo = mkRepo('rel'); sh(relRepo, 'switch', '-q', '-c', 'feat/ship'); write(relRepo, 'mods/chatdeck/bin/a.mjs', 'ship\n'); sh(relRepo, 'commit', '-qam', 'ship')
const fake = (over = {}) => { const calls = []; const run = (cmd, args, o = {}) => { calls.push({ cmd, args, token: (o.env || {}).GH_TOKEN }); const key = cmd + ' ' + args.filter((a) => !a.startsWith('-c') && !/credential/.test(a)).join(' ')
  if (cmd === 'gh' && args.includes('mergeCommit')) return { code: 0, out: 'a'.repeat(40), err: '' } // what GitHub says once the PR is merged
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
  const env = { ...process.env, HERDR_APP_HOME: app, CHATDECK_TEAM: 'tm', HC_TERMINAL_ID: '', CHATDECK_NO_WATCHDOG: '1' }, team = (...a) => spawnSync('node', [join(root, 'team.mjs'), ...a], { cwd: repo, env, encoding: 'utf8' })
  const dry = team('install-dev', '--base', 'main', 'feat/good', '--dry-run'); assert.equal(dry.status, 0, dry.stderr + dry.stdout); assert.match(dry.stdout, /^install-dev feat\/good: dry run passed/); assert.equal(JSON.parse(readFileSync(join(td, 'decisions.json'), 'utf8')).length, 1, 'a dry run leaves the decisions alone')
  const bad = team('install-dev', 'feat/badtest'); assert.equal(bad.status, 1); assert.match(bad.stdout, /tests fail/)
  const allowed = allowedOf(td); assert.equal(allowed.has('install'), false, 'the early stop did not leave allow install open')
  const rules = R.checkRules('Bash', { command: 'cp x ~/.config/herdr-app/mods/chatdeck/a' }, { cwd: '/w', worktree: '/w', home: '/Users/x', env: {}, tmp: '/private/tmp', allowed })
  const had = readFileSync(join(td, 'decisions.json'), 'utf8'); writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [{ id: 'T1', title: 'x', status: 'todo', history: [] }] })); writeFileSync(join(td, 'decisions.json'), JSON.stringify([{ id: 'D1', by: 'you', text: 'allow install until T1', at: new Date().toISOString() }]))
  assert.equal(team('install-dev', 'feat/badtest').status, 1); assert.equal(allowedOf(td).has('install'), true, 'a permission until a task is not used up by one run'); writeFileSync(join(td, 'decisions.json'), had)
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
    'the name of a binary file': (r) => write(r, 'mods/chatdeck/bar-person.png', Buffer.from([0, 1, 2, 0, 255])),
    'the name of an empty file': (r) => write(r, 'mods/chatdeck/foo-client.txt', ''),
    'the new name of a file': (r) => sh(r, 'mv', 'mods/chatdeck/bin/a.mjs', 'mods/chatdeck/bin/foo-client.mjs'),
    'a name git quotes': (r) => write(r, 'mods/chatdeck/é-foo-client.txt', 'n\n'),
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
await t('T168: changed layouts are classified, copied, backed up, listed, checked as JSON and rolled back', () => {
  const lr = mkRepo('layout-repo'); write(lr, 'layouts/chatdeck.json', '{"v":1}\n'); write(lr, 'layouts/old.json', '{"o":1}\n'); sh(lr, 'add', '-A'); sh(lr, 'commit', '-qm', 'layouts')
  branchOf(lr, 'feat/lay', () => { write(lr, 'layouts/chatdeck.json', '{"v":2}\n'); write(lr, 'layouts/new.json', '{"n":1}\n') })
  branchOf(lr, 'feat/laybadjson', () => { write(lr, 'layouts/chatdeck.json', '{"v":') })
  branchOf(lr, 'feat/laybadreal', () => { write(lr, 'layouts/chatdeck.json', '{"v":3}\n'); write(lr, 'layouts/fresh.json', '{}\n'); write(lr, 'mods/chatdeck/BAD', 'x') })
  const mkL = () => { const h = mkHome(lr); mkdirSync(join(h, 'layouts')); writeFileSync(join(h, 'layouts/chatdeck.json'), '{"v":1}\n'); writeFileSync(join(h, 'layouts/old.json'), '{"o":1}\n'); return h }
  // copy + backup + report
  const home = mkL(), r = I.installDev(lr, 'feat/lay', home)
  assert.equal(r.ok, true, I.installText('feat/lay', r))
  assert.equal(readFileSync(join(home, 'layouts/chatdeck.json'), 'utf8'), '{"v":2}\n'); assert.equal(readFileSync(join(home, 'layouts/new.json'), 'utf8'), '{"n":1}\n')
  const m = JSON.parse(readFileSync(join(r.backup, 'manifest.json'), 'utf8')); assert.deepEqual(m.replaced, ['layouts/chatdeck.json']); assert.deepEqual(m.created, ['layouts/new.json'])
  assert.equal(readFileSync(join(r.backup, 'files/layouts/chatdeck.json'), 'utf8'), '{"v":1}\n')
  assert.match(I.installText('feat/lay', r), /layouts: chatdeck\.json \(clean\), new\.json \(new\)/)
  assert.match(r.steps.find((s) => s.step === 'dry run').detail, /layouts\/chatdeck\.json ok/)
  assert.ok(!I.modsOf(r.files).includes('chatdeck.json'), 'a layout is not a mod')
  // a layout edited by hand is refused like a mod file
  const h2 = mkL(); writeFileSync(join(h2, 'layouts/chatdeck.json'), '{"mine":1}\n'); const before = snapshot(h2)
  const r2 = I.installDev(lr, 'feat/lay', h2); assert.equal(r2.ok, false); assert.match(r2.steps.at(-1).detail, /differs: layouts\/chatdeck\.json/); assert.deepEqual(snapshot(h2), before)
  // broken JSON stops at the dry run, nothing touched
  const h3 = mkL(), b3 = snapshot(h3), r3 = I.installDev(lr, 'feat/laybadjson', h3)
  assert.equal(r3.ok, false); assert.equal(r3.steps.at(-1).step, 'dry run'); assert.match(r3.steps.at(-1).detail, /layouts\/chatdeck\.json FAILED[\s\S]*not valid JSON/); assert.deepEqual(snapshot(h3), b3)
  // a failed check on the install puts the layouts back too (replaced restored, created removed)
  const h4 = mkL(), b4 = snapshot(h4); process.env.FAIL_IN = h4
  const r4 = I.installDev(lr, 'feat/laybadreal', h4); delete process.env.FAIL_IN
  assert.equal(r4.ok, false); assert.equal(r4.rolledBack, true, I.installText('feat/laybadreal', r4)); const noBak = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('/chatdeck-data/'))); assert.deepEqual(noBak(snapshot(h4)), b4)
})
// ---- team ship (A1 item 4) ----
await t('team ship: merges the branches onto the installed commit in a fresh worktree, tests, installs, records it; conflicts and missing permission install nothing', async () => {
  const sr = mkRepo('shiprepo'), base = sh(sr, 'rev-parse', 'HEAD')
  branchOf(sr, 'feat/s1', () => write(sr, 'mods/chatdeck/bin/a.mjs', 'a-s1\n'))
  branchOf(sr, 'feat/s2', () => write(sr, 'mods/chatdeck/bin/b.mjs', 'b-s2\n'))
  branchOf(sr, 'feat/clash', () => write(sr, 'mods/chatdeck/bin/a.mjs', 'a-clash\n'))
  branchOf(sr, 'hotfix/h', () => write(sr, 'mods/chatdeck/bin/gone.mjs', 'g-h\n'))
  sh(sr, 'config', 'user.name', 't'); sh(sr, 'config', 'user.email', 't@t')
  const app = join(tmp, 'shipapp'), td = join(app, 'chatdeck-data', 'teams', 'tm'); mkdirSync(td, { recursive: true }); writeFileSync(join(td, 'team.json'), JSON.stringify({ name: 'T', cwd: sr }))
  mkdirSync(join(app, 'mods/chatdeck/bin'), { recursive: true }); for (const p of ['mods/chatdeck/mod.json', 'mods/chatdeck/bin/a.mjs', 'mods/chatdeck/bin/b.mjs', 'mods/chatdeck/bin/gone.mjs']) writeFileSync(join(app, p), readFileSync(join(sr, p)))
  writeFileSync(join(app, 'chatdeck-data', 'installed.json'), JSON.stringify({ branch: 'main', commit: base, base }))
  const env = { ...process.env, HERDR_APP_HOME: app, CHATDECK_TEAM: 'tm', HC_TERMINAL_ID: '', CHATDECK_NO_WATCHDOG: '1' }, team = (...a) => spawnSync('node', [join(root, 'team.mjs'), ...a], { cwd: sr, env, encoding: 'utf8' })
  const cur = (p) => readFileSync(join(app, p), 'utf8'), wts = () => sh(sr, 'worktree', 'list').split('\n').length, ships = () => sh(sr, 'branch', '--list', 'ship/*').split('\n').filter(Boolean).length
  // no permission: dry run of the merged branches, NOT INSTALLED, exit 2, the worktree gone
  const no = team('ship', 'feat/s1', 'feat/s2'); assert.equal(no.status, 2, no.stdout + no.stderr)
  assert.match(no.stdout, /^ship feat\/s1 feat\/s2 \(ship\/[\d-]+\): dry run passed/); assert.match(no.stdout, /merge feat\/s1/); assert.match(no.stdout, /merged onto the installed commit/); assert.match(no.stdout, /NOT INSTALLED.*every branch shipped \(feat\/s1, feat\/s2\)/s)
  assert.equal(cur('mods/chatdeck/bin/a.mjs'), 'a1\n'); assert.equal(wts(), 1, 'ship worktree removed'); assert.equal(ships(), 0, 'a dry ship keeps no branch')
  // a conflict stops before anything is touched; worktree and branch removed
  writeFileSync(join(td, 'decisions.json'), JSON.stringify([{ id: 'D1', by: 'you', text: 'allow install', at: 'x' }]))
  const n0 = ships(), clash = team('ship', 'feat/s1', 'feat/clash'); assert.equal(clash.status, 1, clash.stdout + clash.stderr)
  assert.match(clash.stdout, /conflicts in mods\/chatdeck\/bin\/a\.mjs/); assert.match(clash.stdout, /feat\/clash does not merge cleanly onto the installed commit plus feat\/s1: nothing was installed/)
  assert.equal(cur('mods/chatdeck/bin/a.mjs'), 'a1\n'); assert.equal(wts(), 1); assert.equal(ships(), n0, 'no ship branch left from a conflict')
  assert.equal(JSON.parse(readFileSync(join(td, 'decisions.json'), 'utf8')).length, 1, 'a merge stop spends no permission')
  // with allow install: installed for real, installed.json names the ship branch and the sources, the branch stays, the ban comes back
  // item 2 (A34): the work of request A1 is in feat/s1; a real ship ends with ONE Release / Not yet card for the person
  const s1 = sh(sr, 'rev-parse', 'feat/s1'), reqFile = join(td, 'asks.json'), boardFile = join(td, 'board.json')
  writeFileSync(reqFile, JSON.stringify([{ id: 'A1', text: 'make the thing faster', by: 'you', at: 'x', status: 'open' }]))
  writeFileSync(boardFile, JSON.stringify({ tasks: [{ id: 'T1', title: 'Faster', status: 'done', request: 'A1', done: { commit: s1 }, history: [] }] }))
  const ok = team('ship', 'feat/s1', 'feat/s2'); assert.equal(ok.status, 0, ok.stdout + ok.stderr); assert.match(ok.stdout, /: installed/); assert.match(ok.stdout, /tests: 1 of 1 suites passed/)
  assert.match(ok.stdout, /ship card.*Q1 asks the person: Release \/ Not yet \(A1\)/s)
  const qs = () => JSON.parse(readFileSync(join(td, 'questions.json'), 'utf8')), card = qs()[0]
  assert.equal(qs().length, 1); assert.deepEqual(card.options, ['Release', 'Not yet']); assert.equal(card.default, 'Not yet'); assert.equal(card.reversible, false); assert.deepEqual(card.ship.requests, ['A1']); assert.match(card.details, /A1 "make the thing faster"/); assert.equal(card.style, 'card'); assert.ok(card.q.length <= 80 && /^Release /.test(card.q), card.q); assert.deepEqual(card.notes.length, 2)
  const decs = () => JSON.parse(readFileSync(join(td, 'decisions.json'), 'utf8'))
  assert.notEqual(team('answer', 'Q1', 'maybe').status, 0, 'only Release or Not yet')
  const rel = team('answer', 'Q1', 'release'); assert.equal(rel.status, 0, rel.stdout + rel.stderr)
  assert.match(decs().at(-1).text, /^approve release A1 -- ship card Q1/); assert.equal(qs()[0].status, 'answered'); assert.match(qs()[0].answer, /^Release: approved A1/)
  { const G = await import('../mods/chatdeck/bin/gaterules.mjs'); assert.deepEqual(G.pendingReleaseApprovals(decs()), ['A1'], 'the same approval team release takes') }
  assert.equal(team('answer', 'Q1', 'Not yet').status === 0, false, 'answered once')
  assert.equal(cur('mods/chatdeck/bin/a.mjs'), 'a-s1\n'); assert.equal(cur('mods/chatdeck/bin/b.mjs'), 'b-s2\n')
  const inst = JSON.parse(readFileSync(join(app, 'chatdeck-data', 'installed.json'), 'utf8')); assert.match(inst.branch, /^ship\//); assert.deepEqual(inst.shipped, ['feat/s1', 'feat/s2']); assert.equal(sh(sr, 'rev-parse', inst.branch), inst.commit)
  assert.equal(wts(), 1); assert.match(JSON.parse(readFileSync(join(td, 'decisions.json'), 'utf8')).find((d) => /^forbid install/.test(d.text)).text, /^forbid install -- after install-dev ship\//)
  // a standing policy must cover every branch shipped: feat/* covers feat/s1 but not hotfix/h
  rmSync(join(td, 'decisions.json')); assert.equal(team('policy', 'add', 'install', '--branch', 'feat/*', '--if', 'tests-green,backup-made').status, 0)
  const part = team('ship', 'hotfix/h'); assert.equal(part.status, 2, part.stdout + part.stderr); assert.match(part.stdout, /NOT INSTALLED/); assert.equal(cur('mods/chatdeck/bin/gone.mjs'), 'g\n')
  const feat = team('ship', 'feat/s2'); assert.equal(feat.status, 1, feat.stdout + feat.stderr); assert.match(feat.stdout, /nothing to install|changes nothing/)
  assert.equal(team('ship').status, 1); assert.match(team('ship').stderr, /team ship needs the branches/)
})
await t('A34: install-dev refuses to drop installed work unless --replace', async () => {
  const repo = mkRepo('drop'), home = mkHome(repo)
  branchOf(repo, 'feat/inst', () => write(repo, 'mods/chatdeck/bin/a.mjs', 'a-inst\n'))
  branchOf(repo, 'feat/other', () => write(repo, 'mods/chatdeck/bin/b.mjs', 'b-other\n'))
  const instC = sh(repo, 'rev-parse', 'feat/inst').trim()
  const before = snapshot(home)
  const r = I.installDev(repo, 'feat/other', home, { installed: instC })
  assert.equal(r.ok, false); assert.match(r.stopped, /would drop installed work: [0-9a-f]{9} feat\/other; merge it first/); assert.deepEqual(snapshot(home), before)
  assert.equal(I.droppedWork(repo, instC, 'feat/inst'), null, 'the installed commit itself is fine')
  sh(repo, 'switch', '-q', 'feat/other'); sh(repo, 'merge', '-q', '--no-edit', 'feat/inst'); sh(repo, 'switch', '-q', 'main')
  assert.equal(I.droppedWork(repo, instC, 'feat/other'), null, 'a branch that merged it is fine')
  assert.equal(I.droppedWork(repo, 'f'.repeat(40), 'feat/other'), null, 'an installed commit not in this repository is not checked')
  branchOf(repo, 'feat/third', () => write(repo, 'mods/chatdeck/bin/b.mjs', 'b-third\n'))
  const rep = I.installDev(repo, 'feat/third', home, { installed: instC, replace: true, base: 'main' }); assert.equal(rep.ok, true, JSON.stringify(rep.stopped || rep.steps))
})
await t('what was tested is what gets installed, also when the branch moves meanwhile', () => {
  const r2 = mkRepo('moves'); branchOf(r2, 'feat/m', () => { write(r2, 'mods/chatdeck/bin/a.mjs', 'tested\n'); write(r2, 'scripts/test-move.mjs', "import { spawnSync } from 'node:child_process'\nconst g = (...a) => spawnSync('git', ['-C', process.env.MOVE_REPO, ...a], { encoding: 'utf8' }).stdout.trim()\nif (process.env.MOVE_REPO) g('update-ref', 'refs/heads/feat/m', g('rev-parse', 'later'))\n") })
  sh(r2, 'switch', '-q', '-c', 'later', 'feat/m'); write(r2, 'mods/chatdeck/bin/a.mjs', 'untested\n'); sh(r2, 'commit', '-qam', 'later'); sh(r2, 'switch', '-q', 'main'); const was = sh(r2, 'rev-parse', 'feat/m'), h = mkHome(r2)
  process.env.MOVE_REPO = r2; let r; try { r = I.installDev(r2, 'feat/m', h) } finally { delete process.env.MOVE_REPO }
  assert.equal(r.ok, true, I.installText('feat/m', r)); assert.notEqual(sh(r2, 'rev-parse', 'feat/m'), was, 'it moved'); assert.equal(readFileSync(join(h, 'mods/chatdeck/bin/a.mjs'), 'utf8'), 'tested\n'); assert.equal(r.commit, was)
})
await t('the release guard reads every commit, and not through the person\'s own diff tool', () => {
  const git = (r) => (...a) => { const x = spawnSync('git', ['-C', r, ...a], { encoding: 'utf8' }); return { code: x.status, out: x.stdout } }, guard = { patterns: [{ line: 2, re: /foo-client/i }], authors: ['t@t'] }, rel = { tag: 'v1', title: 't', notes: 'n' }
  const r3 = mkRepo('each'); sh(r3, 'switch', '-q', '-c', 'f'); write(r3, 'note.txt', 'for foo-client\n'); sh(r3, 'add', '-A'); sh(r3, 'commit', '-qm', 'one'); assert.match(Rl.releaseGuard(git(r3), guard, rel), /an added line in file/)
  sh(r3, 'config', 'diff.external', 'true'); assert.match(Rl.releaseGuard(git(r3), guard, rel), /an added line in file/); write(r3, 'x.txt', 'foo-client\n'); sh(r3, 'add', 'x.txt'); assert.ok(Rl.commitDenyHits(git(r3), guard.patterns).length); sh(r3, 'reset', '-q', '--hard')
  sh(r3, 'rm', '-q', 'note.txt'); sh(r3, 'commit', '-qm', 'two'); assert.match(Rl.releaseGuard(git(r3), guard, rel), /an added line of commit [0-9a-f]{9}/)
  const r4 = mkRepo('eachname'); sh(r4, 'switch', '-q', '-c', 'f'); write(r4, 'foo-client.txt', 'x\n'); sh(r4, 'add', '-A'); sh(r4, 'commit', '-qm', 'one'); sh(r4, 'mv', 'foo-client.txt', 'ok.txt'); sh(r4, 'commit', '-qm', 'two'); assert.match(Rl.releaseGuard(git(r4), guard, rel), /a file name in one of the commits/)
})
rmSync(tmp, { recursive: true, force: true })
if (!process.exitCode) process.stdout.write('installdev: ' + passed + ' tests passed\n')

await t('T208 lock: a second install is refused while the first holds it, a dead holder is recovered', () => {
  const h = join(tmp, 'lockhome'), a = I.acquireLock(h)
  assert.ok(a.ok)
  const b = I.acquireLock(h); assert.ok(!b.ok); assert.match(b.text, new RegExp('pid ' + process.pid)); assert.match(b.text, /Rerun after/)
  a.release(); const c = I.acquireLock(h); assert.ok(c.ok); c.release()
  writeFileSync(join(h, '.install-dev.lock'), JSON.stringify({ pid: 2 ** 22 + 12345, at: 'x' }))   // a pid that is not running
  const d = I.acquireLock(h); assert.ok(d.ok, 'stale lock recovered'); d.release()
  assert.ok(!existsSync(join(h, '.install-dev.lock')))
})
