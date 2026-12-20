#!/usr/bin/env node
// Tests for team branches (bin/branches.mjs): the list and the prune, in a temp repository; and the gate's ask for a real prune.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'branches-test-')))
const app = join(tmp, 'app'); process.env.HERDR_APP_HOME = app
const B = await import(pathToFileURL(join(root, 'branches.mjs')).href)
const R = await import(pathToFileURL(join(root, 'gaterules.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const sh = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }); if (r.status) throw new Error('git ' + a.join(' ') + ': ' + r.stderr); return r.stdout.trim() }
const commit = (repo, msg) => { writeFileSync(join(repo, 'f.txt'), msg + Math.random()); sh(repo, 'add', '-A'); sh(repo, 'commit', '-qm', msg) }
const names = (repo) => sh(repo, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').filter(Boolean).sort()
// main: m1 m2. merged-a, merged-b: at m2 (contained). ahead: one commit beyond main (not contained). wt-merged: contained but checked out in a worktree.
const mk = () => {
  const repo = join(tmp, 'repo-' + Math.random().toString(36).slice(2, 7)); mkdirSync(repo); sh(repo, 'init', '-q', '-b', 'main'); commit(repo, 'm1'); commit(repo, 'm2')
  for (const b of ['merged-a', 'merged-b', 'wt-merged', 'installed-br']) sh(repo, 'branch', b)
  sh(repo, 'switch', '-q', '-c', 'ahead'); commit(repo, 'ahead work'); sh(repo, 'switch', '-q', 'main')
  sh(repo, 'worktree', 'add', '-q', join(tmp, 'wt-' + repo.slice(-5)), 'wt-merged')
  return repo
}
const run = (repo, ...a) => B.runBranches(a, { cwd: repo })

await t('list shows branch, last commit, merged into, worktree and unpushed commits', () => {
  const repo = mk(), r = run(repo, '--json'), rows = Object.fromEntries(r.json.map((x) => [x.branch, x]))
  assert.deepEqual(Object.keys(rows).sort(), ['ahead', 'installed-br', 'main', 'merged-a', 'merged-b', 'wt-merged'])
  assert.deepEqual(rows['merged-a'].mergedInto, ['main']); assert.deepEqual(rows.ahead.mergedInto, []); assert.equal(rows.main.current, true)
  assert.equal(rows['wt-merged'].worktree.includes('wt-'), true); assert.equal(rows['merged-a'].worktree, null); assert.equal(rows.ahead.unpushed, 3, 'no upstream: every commit that is on no remote branch'); assert.equal(rows.ahead.upstream, null)
  sh(repo, 'branch', '--set-upstream-to=main', 'ahead'); const up = run(repo, '--json').json.find((x) => x.branch === 'ahead'); assert.equal(up.upstream, 'main'); assert.equal(up.unpushed, 1, 'vs its upstream: just its own commit')
  assert.match(rows['merged-a'].subject, /m2/); assert.match(rows['merged-a'].sha, /^[0-9a-f]{9}$/); assert.match(rows['merged-a'].date, /^\d{4}-\d\d-\d\d$/)
  const text = run(repo).text; assert.match(text, /merged into: main \| worktree: none \| unpushed: \d+/); assert.match(text, /^\* main/m)
})
await t('prune --dry lists what would go and deletes nothing', () => {
  const repo = mk(), before = names(repo), r = run(repo, '--prune', '--dry')
  assert.equal(r.code, 0); assert.deepEqual(r.json.deleted.map((x) => x.branch).sort(), ['installed-br', 'merged-a', 'merged-b']); assert.match(r.text, /^would delete 3 /)
  assert.deepEqual(names(repo), before)
})
await t('prune deletes only branches fully contained in the ref, not checked out, not main and not the current one', () => {
  const repo = mk(), r = run(repo, '--prune')
  assert.deepEqual(r.json.deleted.map((x) => x.branch).sort(), ['installed-br', 'merged-a', 'merged-b']); assert.deepEqual(names(repo), ['ahead', 'main', 'wt-merged'])
  const why = Object.fromEntries(r.json.kept.map((k) => [k.branch, k.why])); assert.match(why.ahead, /not fully contained in main/); assert.match(why['wt-merged'], /checked out in /); assert.match(why.main, /main line/)
  // from a worktree on a contained branch: that one is the current branch and stays
  const repo2 = mk(); sh(repo2, 'switch', '-q', 'merged-a'); const r2 = run(repo2, '--prune'); assert.ok(names(repo2).includes('merged-a')); assert.ok(r2.json.kept.some((k) => k.branch === 'merged-a' && /current/.test(k.why)))
  assert.ok(!names(repo2).includes('merged-b'))
})
await t('prune never touches an uncontained branch even with --into pointing at it from elsewhere; --into must be a commit', () => {
  const repo = mk(); const r = run(repo, '--prune', '--into', 'ahead')   // everything on main is contained in ahead; ahead itself is the target and stays; main stays
  assert.deepEqual(names(repo), ['ahead', 'main', 'wt-merged']); assert.ok(r.json.kept.some((k) => k.branch === 'ahead'))
  const bad = run(repo, '--prune', '--into', 'no-such-ref'); assert.equal(bad.code, 1); assert.match(bad.text, /not a commit/); assert.equal(run(repo, '--prune', '--into', '--dry').code, 1)
  assert.equal(run(repo, '--bogus').code, 2); assert.equal(run(repo, '--dry').code, 2); assert.equal(run(join(tmp, 'nowhere-not-a-repo-' + Date.now())).code, 1)
})
await t('the default target is the installed commit; the installed branch names are kept', () => {
  const repo = mk(), head = sh(repo, 'rev-parse', 'main'); mkdirSync(join(app, 'chatdeck-data'), { recursive: true })
  writeFileSync(join(app, 'chatdeck-data', 'installed.json'), JSON.stringify({ branch: 'installed-br', commit: head, base: 'merged-b', at: 'x' }))
  const dry = run(repo, '--prune', '--dry'); assert.match(dry.json.into, /^[0-9a-f]{40}$/); assert.deepEqual(dry.json.deleted.map((x) => x.branch), ['merged-a'])
  assert.ok(dry.json.kept.some((k) => k.branch === 'installed-br') && dry.json.kept.some((k) => k.branch === 'merged-b'))
  assert.match(run(repo).json.find((x) => x.branch === 'merged-a').mergedInto.join(), /installed \(/)
  rmSync(join(app, 'chatdeck-data', 'installed.json'))
})
await t('a branch that moves between the check and the delete is kept (verified again right before)', () => {
  const repo = mk(), ps = B.pruneSet(repo, 'main'); assert.ok(ps.del.some((d) => d.branch === 'merged-a'))
  sh(repo, 'switch', '-q', 'merged-a'); commit(repo, 'late work'); sh(repo, 'switch', '-q', 'main')
  const again = B.prune(repo, 'main'); assert.ok(names(repo).includes('merged-a'), 'it now holds a commit that main does not'); assert.ok(!again.deleted.some((d) => d.branch === 'merged-a'))
})
await t('the gate asks before a real prune, and not for a list or --dry', () => {
  const ctx = { cwd: '/w', worktree: '/w', home: '/h', env: {}, tmp: '/private/tmp', allowed: new Set() }, k = (c, allowed) => { const r = R.checkRules('Bash', { command: c }, { ...ctx, allowed: new Set(allowed || []) }); return r ? r.kind + ':' + r.action : null }
  for (const c of ['team branches --prune', 'team branches --into main --prune', 'team --team x branches --prune', 'node /x/bin/team.mjs branches --prune', 'cd /w && team branches --prune --into main', 'team check -- team branches --prune'])
    assert.equal(k(c), 'rm:ask', c)
  for (const c of ['team branches', 'team branches --json', 'team branches --prune --dry', 'team branches --prune --dry-run --into main', 'git branch', 'echo branches --prune']) assert.equal(k(c), null, c)
  assert.equal(k('team branches --prune', ['rm']), null, 'allow rm covers it')
})
rmSync(tmp, { recursive: true, force: true })
if (!process.exitCode) process.stdout.write('branches: ' + passed + ' tests passed\n')
