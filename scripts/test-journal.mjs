#!/usr/bin/env node
// B8: release and install-dev journal each step; run again after a stop and they continue after the last finished step.
// Fake gh and git push (the injected `run`), a temp repository, a temp install; a process killed mid-install for the install-dev case.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync, chmodSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'journal-test-')))
const app = join(tmp, 'app'); process.env.HERDR_APP_HOME = app
const guardFiles = (dir) => { mkdirSync(join(dir, 'chatdeck-data'), { recursive: true }); writeFileSync(join(dir, 'chatdeck-data', 'release-denylist.txt'), '# made-up names only\nfoo-client\nbar[- ]person\n'); writeFileSync(join(dir, 'chatdeck-data', 'config.json'), JSON.stringify({ release_authors: ['t@t'] })) }
guardFiles(app)
for (const k of Object.keys(process.env)) if (/^(CHATDECK|HC)_/.test(k)) delete process.env[k]
process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = 't'; process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = 't@t'
const Rl = await import(pathToFileURL(join(root, 'release.mjs')).href), I = await import(pathToFileURL(join(root, 'installdev.mjs')).href), J = await import(pathToFileURL(join(root, 'journal.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const sh = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }); if (r.status) throw new Error('git ' + a.join(' ') + ': ' + r.stderr); return r.stdout.trim() }
const write = (repo, p, c) => { mkdirSync(dirname(join(repo, p)), { recursive: true }); writeFileSync(join(repo, p), c) }
const mkRepo = (name) => {
  const repo = join(tmp, name); mkdirSync(repo); sh(repo, 'init', '-q', '-b', 'main')
  write(repo, 'mods/chatdeck/mod.json', '{\n  "version": "0.1.20"\n}\n'); write(repo, 'mods/chatdeck/bin/a.mjs', 'a1\n'); write(repo, 'CHANGELOG.md', '# Changelog\n\n## Unreleased\n\n- a thing\n\n## 0.1.20 (2026-12-09)\n\n- old\n')
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-qm', 'base'); return repo
}
// A fake gh and git push: records every call; `crashAt` (a regexp on "cmd args") throws, like a process killed at that moment.
const fake = ({ crashAt } = {}) => { const calls = []; const run = (cmd, args, o = {}) => {
  const key = cmd + ' ' + args.filter((a) => !/credential|^-c$/.test(a)).join(' '); calls.push(key)
  if (crashAt && crashAt.test(key)) throw new Error('KILLED at ' + key)
  if (cmd === 'git' && /\bpush\b/.test(key)) return { code: 0, out: '', err: '' }
  if (cmd === 'gh' && key.includes('mergeCommit')) return { code: 0, out: 'a'.repeat(40), err: '' } // what GitHub says once the PR is merged
  if (cmd === 'gh' && key.startsWith('gh pr view')) return { code: 1, out: '', err: 'no pull requests found' }
  if (cmd === 'gh' && key.startsWith('gh pr create')) return { code: 0, out: 'https://github.com/o/r/pull/12', err: '' }
  if (cmd === 'gh') return { code: 0, out: '', err: '' }
  return Rl.defaultRun(cmd, args, o) }; return { run, calls } }
const outward = (calls) => calls.filter((c) => /^(gh|git .*push)/.test(c) || c.includes('push'))
const jopen = (cmd, id, key) => J.openJournal(cmd, id, { key, home: app })

await t('a release stopped after the push resumes at the PR (no second push, no repeated bump)', () => {
  const repo = mkRepo('rel1'); sh(repo, 'switch', '-q', '-c', 'feat/ship'); write(repo, 'mods/chatdeck/bin/a.mjs', 'ship\n'); sh(repo, 'commit', '-qam', 'ship')
  const key = { branch: 'feat/ship' }
  const a = fake({ crashAt: /^gh pr view/ })
  assert.throws(() => Rl.release(repo, '0.1.21', { run: a.run, journal: jopen('release', '0.1.21', key), date: '2026-12-10', pollMs: 0 }), /KILLED/)
  const mid = JSON.parse(readFileSync(J.journalFile('release', '0.1.21', app), 'utf8')); assert.deepEqual(mid.steps.map((s) => s.step), ['bump', 'guard', 'push']); assert.equal(mid.complete, false)
  const b = fake(), jr = jopen('release', '0.1.21', key); assert.equal(jr.resumed, true)
  const r = Rl.release(repo, '0.1.21', { run: b.run, journal: jr, date: '2026-12-10', pollMs: 0 }); jr.finish(r.ok)
  assert.equal(r.ok, true, Rl.releaseText('0.1.21', r))
  assert.ok(!b.calls.some((c) => /\bpush\b/.test(c)), 'the push is not repeated: ' + b.calls.join(' | '))
  assert.ok(b.calls.some((c) => c.startsWith('gh pr create')), 'it went on at the PR')
  assert.match(r.steps.find((s) => s.step === 'push').detail, /done in the earlier run/)
  assert.equal(sh(repo, 'log', '--format=%s').split('\n').filter((l) => l === 'Release v0.1.21').length, 1, 'one bump commit')
  assert.equal(JSON.parse(readFileSync(J.journalFile('release', '0.1.21', app), 'utf8')).complete, true)
})
await t('a release stopped after the merge resumes at the tag (no second PR, no second merge)', () => {
  const repo = mkRepo('rel2'); sh(repo, 'switch', '-q', '-c', 'feat/ship'); write(repo, 'mods/chatdeck/bin/a.mjs', 'ship\n'); sh(repo, 'commit', '-qam', 'ship')
  const key = { branch: 'feat/ship' }, a = fake({ crashAt: /^gh release create/ })
  assert.throws(() => Rl.release(repo, '0.1.22', { run: a.run, journal: jopen('release', '0.1.22', key), date: '2026-12-10', pollMs: 0 }), /KILLED/)
  const mid = JSON.parse(readFileSync(J.journalFile('release', '0.1.22', app), 'utf8')); assert.deepEqual(mid.steps.map((s) => s.step), ['bump', 'guard', 'push', 'pr', 'checks', 'merge']); assert.equal(mid.data.pr, '12')
  const b = fake(), jr = jopen('release', '0.1.22', key); const r = Rl.release(repo, '0.1.22', { run: b.run, journal: jr, date: '2026-12-10', pollMs: 0 })
  assert.equal(r.ok, true, Rl.releaseText('0.1.22', r)); assert.equal(r.pr, '12')
  assert.deepEqual(b.calls.filter((c) => /^gh/.test(c)).map((c) => c.split(' ').slice(0, 3).join(' ')), ['gh release create'], 'only the tag and release: ' + b.calls.join(' | '))
})
await t('another branch (or --fresh) does not pick up a journal that is not its own', () => {
  const other = jopen('release', '0.1.22', { branch: 'feat/other' }); assert.equal(other.resumed, false)
  const fresh = J.openJournal('release', '0.1.99', { key: { branch: 'x' }, home: app }); fresh.record('bump', true, 'x')
  assert.equal(J.openJournal('release', '0.1.99', { key: { branch: 'x' }, home: app, fresh: true }).resumed, false)
  assert.equal(J.peek('release', '0.1.99', { key: { branch: 'x' }, home: app }) !== null, true)
})
await t('install-dev killed after the copy: run again, it continues at the check (no new backup, no second copy)', () => {
  const repo = mkRepo('inst'); sh(repo, 'switch', '-q', '-c', 'feat/x'); write(repo, 'mods/chatdeck/bin/a.mjs', 'a2\n'); sh(repo, 'commit', '-qam', 'x')
  const home = join(tmp, 'install'); for (const f of ['mod.json', 'bin/a.mjs']) { mkdirSync(dirname(join(home, 'mods/chatdeck', f)), { recursive: true }); cpSync(join(repo, 'mods/chatdeck', f), join(home, 'mods/chatdeck', f)) }
  sh(repo, 'show', 'main:mods/chatdeck/bin/a.mjs'); writeFileSync(join(home, 'mods/chatdeck/bin/a.mjs'), 'a1\n')
  // the fake herdr-app kills its parent (the installing process) when it checks the real install: the process dies after the copy
  const bin = join(tmp, 'fake-app'); writeFileSync(bin, '#!/bin/sh\n[ -n "$KILL_IN" ] && case "$2" in "$KILL_IN"*) kill -9 $PPID; sleep 5;; esac\nexit 0\n'); chmodSync(bin, 0o755)
  const script = join(tmp, 'run-install.mjs')
  writeFileSync(script, `import { installDev } from ${JSON.stringify(pathToFileURL(join(root, 'installdev.mjs')).href)}\nimport { openJournal } from ${JSON.stringify(pathToFileURL(join(root, 'journal.mjs')).href)}\nconst [repo, home] = process.argv.slice(2)\nconst jr = openJournal('install-dev', 'feat/x', { key: { head: 'h1' } })\nconst r = installDev(repo, 'feat/x', home, { skipTests: true, journal: jr })\njr.finish(r.ok)\nconsole.log(JSON.stringify({ ok: r.ok, steps: r.steps, resumed: jr.resumed }))\n`)
  const env = { ...process.env, HERDR_APP_HOME: app, HERDR_APP_BIN: bin }
  const k = spawnSync('node', [script, repo, home], { encoding: 'utf8', env: { ...env, KILL_IN: home } }); assert.notEqual(k.status, 0, 'the process was killed')
  assert.equal(readFileSync(join(home, 'mods/chatdeck/bin/a.mjs'), 'utf8'), 'a2\n', 'the copy had happened')
  const mid = JSON.parse(readFileSync(J.journalFile('install-dev', 'feat/x', app), 'utf8')); assert.deepEqual(mid.steps.map((s) => s.step), ['files', 'dry run', 'backup', 'copy'], 'tests that were skipped are not recorded as passed'); assert.equal(mid.complete, false)
  const backups = () => existsSync(join(home, 'chatdeck-data', 'backups')) ? spawnSync('ls', [join(home, 'chatdeck-data', 'backups')], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean).length : 0
  assert.equal(backups(), 1)
  const r2 = spawnSync('node', [script, repo, home], { encoding: 'utf8', env }); assert.equal(r2.status, 0, r2.stderr); const o = JSON.parse(r2.stdout)
  assert.equal(o.ok, true); assert.equal(o.resumed, true); assert.deepEqual(o.steps.filter((s) => /earlier run/.test(s.detail)).map((s) => s.step), ['files', 'dry run', 'backup', 'copy'])
  assert.deepEqual(o.steps.slice(-2).map((s) => s.step), ['check', 'smoke']); assert.equal(backups(), 1, 'no second backup')
})
await t('a failed check rolls back and forgets what it saw and did, so a rerun looks at the install again', () => {
  const repo = mkRepo('inst2'); sh(repo, 'switch', '-q', '-c', 'feat/y'); write(repo, 'mods/chatdeck/bin/a.mjs', 'a3\n'); sh(repo, 'commit', '-qam', 'y')
  const home = join(tmp, 'install2'); for (const f of ['mod.json']) { mkdirSync(dirname(join(home, 'mods/chatdeck', f)), { recursive: true }); cpSync(join(repo, 'mods/chatdeck', f), join(home, 'mods/chatdeck', f)) }
  mkdirSync(join(home, 'mods/chatdeck/bin'), { recursive: true }); writeFileSync(join(home, 'mods/chatdeck/bin/a.mjs'), 'a1\n')
  const bin = join(tmp, 'fake-app2'); writeFileSync(bin, '#!/bin/sh\ncase "$2" in "$FAIL_IN"*) echo bad; exit 1;; esac\nexit 0\n'); chmodSync(bin, 0o755); process.env.HERDR_APP_BIN = bin; process.env.FAIL_IN = home
  const jr = jopen('install-dev', 'feat/y', { head: 'h2' }); const r = I.installDev(repo, 'feat/y', home, { skipTests: true, journal: jr })
  assert.equal(r.ok, false); assert.equal(readFileSync(join(home, 'mods/chatdeck/bin/a.mjs'), 'utf8'), 'a1\n', 'rolled back')
  const j = JSON.parse(readFileSync(J.journalFile('install-dev', 'feat/y', app), 'utf8')); assert.ok(!j.steps.some((s) => s.step === 'backup' || s.step === 'copy'), 'backup and copy forgotten'); assert.ok(!j.steps.some((s) => s.step === 'files' || s.step === 'dry run'), 'so are the comparison and the dry run')
  writeFileSync(join(home, 'mods/chatdeck/bin/a.mjs'), 'changed by hand\n'); process.env.FAIL_IN = '/nowhere'
  const r2 = I.installDev(repo, 'feat/y', home, { skipTests: true, journal: jopen('install-dev', 'feat/y', { head: 'h2' }) }); assert.equal(r2.ok, false); assert.match(r2.stopped, /changes the branch does not start from/); assert.equal(readFileSync(join(home, 'mods/chatdeck/bin/a.mjs'), 'utf8'), 'changed by hand\n')
})
await t('a commit made after the checks passed is checked again before the merge, and only the checked commit is merged', () => {
  const repo = mkRepo('rel3'); sh(repo, 'switch', '-q', '-c', 'feat/ship'); write(repo, 'mods/chatdeck/bin/a.mjs', 'ship\n'); sh(repo, 'commit', '-qam', 'ship')
  const key = { branch: 'feat/ship' }, a = fake({ crashAt: /^gh pr merge/ })
  assert.throws(() => Rl.release(repo, '0.1.23', { run: a.run, journal: jopen('release', '0.1.23', key), date: '2026-12-10', pollMs: 0 }), /KILLED/)
  write(repo, 'mods/chatdeck/bin/a.mjs', 'later\n'); sh(repo, 'commit', '-qam', 'later'); const head = sh(repo, 'rev-parse', 'HEAD')
  const b = fake(), r = Rl.release(repo, '0.1.23', { run: b.run, journal: jopen('release', '0.1.23', key), date: '2026-12-10', pollMs: 0 })
  assert.equal(r.ok, true, Rl.releaseText('0.1.23', r)); assert.ok(b.calls.some((c) => c.startsWith('gh pr checks')), b.calls.join(' | ')); assert.ok(b.calls.some((c) => c.startsWith('gh pr merge') && c.includes(head)))
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
