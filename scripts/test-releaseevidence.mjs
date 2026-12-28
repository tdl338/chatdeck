// Release and evidence: what a release checks and tags, and what "team check" and "team verify" record and say.
//   node scripts/test-releaseevidence.mjs
import './lib-testenv.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'relev-')))
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }))
process.env.HERDR_APP_HOME = join(tmp, 'app')
const Rl = await import('../mods/chatdeck/bin/release.mjs'), E = await import('../mods/chatdeck/bin/evidence.mjs'), J = await import('../mods/chatdeck/bin/journal.mjs')
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++; console.log('ok   ' + name) } catch (e) { console.log('FAIL ' + name + '\n' + e.stack); process.exitCode = 1 } }
const write = (dir, f, s) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), s) }
const sh = (dir, ...a) => { const r = spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' }); if (r.status) throw new Error('git ' + a.join(' ') + ': ' + r.stderr); return r.stdout.trim() }
const mkRepo = (n, first = true) => { const d = join(tmp, n); mkdirSync(d); sh(d, 'init', '-q', '-b', 'main'); sh(d, 'config', 'user.email', 'me@example.com'); sh(d, 'config', 'user.name', 'Me'); if (first) { write(d, 'a.txt', 'a\n'); sh(d, 'add', '-A'); sh(d, 'commit', '-qm', 'base') } return d }
const commit = (d, f, s, m = 'x') => { write(d, f, s); sh(d, 'add', '-A'); sh(d, 'commit', '-qm', m); return sh(d, 'rev-parse', 'HEAD') }
const gitIn = (d) => (...a) => Rl.defaultRun('git', ['-C', d, ...a])
const guard = { patterns: [{ line: 1, re: /secretword/i }], authors: ['me@example.com'] }, rel = { tag: 'v1', title: 'v1', notes: '' }

await t('the denylist sees an added line that itself begins with "++ ", and is not confused by one that looks like a header', () => {
  const d = mkRepo('plus'); sh(d, 'switch', '-qc', 'f'); write(d, 'b.diff', '++ secretword here\n'); sh(d, 'add', '-A')
  const p = guard.patterns
  assert.equal(Rl.commitDenyHits(gitIn(d), p).length, 1); assert.equal(Rl.commitDenyHits(gitIn(d), p, { all: true }).length, 1)
  sh(d, 'reset', '-q'); write(d, 'a.txt', 'a\n++ secretword\n'); assert.ok(Rl.commitDenyHits(gitIn(d), p, { tracked: ['a.txt'] }).some((h) => /added line/.test(h)))
  sh(d, 'add', '-A'); sh(d, 'commit', '-qm', 'one'); assert.match(Rl.releaseGuard(gitIn(d), guard, rel), /file number 1 of the diff/); assert.match(Rl.releaseGuard(gitIn(d), guard, rel), /added line of commit/)
  const c = mkRepo('plusok'); write(c, 'a.txt', 'secretword\n'); sh(c, 'commit', '-qam', 'old'); sh(c, 'switch', '-qc', 'f'); commit(c, 'a.txt', '++ fine\n-- fine\n'); assert.equal(Rl.releaseGuard(gitIn(c), guard, rel), null, 'a line taken out is no hit')
})
await t('the release check reads what a merge commit itself holds, and not the work it only brought in', () => {
  const d = mkRepo('merge'); sh(d, 'switch', '-qc', 'f'); commit(d, 'mine.txt', 'mine\n'); commit(d, 'a.txt', 'mine\n')
  sh(d, 'switch', '-q', 'main'); commit(d, 'a.txt', 'theirs\n', 'main moved'); commit(d, 'old.txt', 'secretword is public already\n'); sh(d, 'switch', '-q', 'f')
  spawnSync('git', ['-C', d, 'merge', '-q', 'main']); write(d, 'a.txt', 'both\n'); sh(d, 'add', '-A'); sh(d, 'commit', '-qm', 'merge main')
  assert.equal(Rl.releaseGuard(gitIn(d), guard, rel), null, 'main brought in')
  sh(d, 'reset', '-q', '--hard', 'HEAD^'); spawnSync('git', ['-C', d, 'merge', '-q', 'main']); write(d, 'a.txt', 'both\nsecretword\n'); write(d, 'secretword.txt', 'n\n'); sh(d, 'add', '-A'); sh(d, 'commit', '-qm', 'merge main')
  sh(d, 'rm', '-q', 'secretword.txt'); commit(d, 'a.txt', 'both\n', 'taken out')
  const r = Rl.releaseGuard(gitIn(d), guard, rel); assert.match(r, /an added line of commit/); assert.match(r, /a file name in one of the commits/)
})
await t('the denylist: one bad line leaves the others working for a commit and still refuses a release; an unreadable file is an error, not a crash', () => {
  const dd = join(tmp, 'data'); write(dd, 'config.json', '{"release_authors":["me@example.com"]}'); write(dd, 'release-denylist.txt', 'secretword\n(\nother\n')
  const dl = Rl.loadDenylist(dd); assert.equal(dl.error, undefined); assert.deepEqual(dl.patterns.map((p) => p.line), [1, 3]); assert.match(dl.bad, /line 2/); assert.match(Rl.loadGuard(dd).error, /line 2 is not a valid/)
  write(dd, 'release-denylist.txt', 'secretword\n'); assert.equal(Rl.loadGuard(dd).patterns.length, 1); assert.equal(Rl.loadDenylist(dd).bad, undefined)
  const d2 = join(tmp, 'data2'); mkdirSync(join(d2, 'release-denylist.txt'), { recursive: true }); assert.match(Rl.loadDenylist(d2).error, /cannot be read/)
})

// A fake GitHub: what each gh call answers, and every call made.
const github = (over = {}) => { const calls = []; const run = (cmd, args, o = {}) => {
  const key = cmd + ' ' + args.join(' '); calls.push(key)
  for (const [re, r] of Object.entries(over)) if (new RegExp(re).test(key)) return { code: 0, out: '', err: '', ...r }
  if (cmd === 'git' && args.includes('push')) return { code: 0, out: '', err: '' }
  if (key.includes('mergeCommit')) return { code: 0, out: 'c'.repeat(40), err: '' }
  if (key.startsWith('gh pr view 12')) return { code: 0, out: '{"state":"OPEN"}', err: '' }
  if (key.startsWith('gh pr view')) return { code: 1, out: '', err: 'no pull requests found' }
  if (key.startsWith('gh pr create')) return { code: 0, out: 'https://github.com/o/r/pull/12', err: '' }
  return cmd === 'gh' ? { code: 0, out: '', err: '' } : Rl.defaultRun(cmd, args, o) }; return { run, calls } }
const relRepo = (n) => { const d = mkRepo(n); write(d, 'mods/chatdeck/mod.json', '{\n  "version": "0.1.20"\n}\n'); write(d, 'CHANGELOG.md', '# Changelog\n\n## Unreleased\n\n- a thing\n'); sh(d, 'add', '-A'); sh(d, 'commit', '-qm', 'app'); sh(d, 'switch', '-qc', 'ship'); commit(d, 'b.txt', 'b\n'); return d }
const dataDir = join(tmp, 'app', 'chatdeck-data'); write(dataDir, 'config.json', '{"release_authors":["me@example.com"]}'); write(dataDir, 'release-denylist.txt', 'secretword\n')
const go = (d, v, over) => { const g = github(over), jr = J.openJournal('release', v, { key: { branch: d }, home: join(tmp, 'app') }), r = Rl.release(d, v, { run: g.run, journal: jr, date: '2026-12-10', pollMs: 0 }); jr.finish(r.ok); return { r, calls: g.calls } }
await t('the release is tagged on the commit the PR was merged as, whatever main is by then', () => {
  const d = relRepo('tag'), a = go(d, '0.1.21'); assert.equal(a.r.ok, true, Rl.releaseText('0.1.21', a.r))
  assert.ok(a.calls.some((c) => c.startsWith('gh release create v0.1.21 --target ' + 'c'.repeat(40))), a.calls.join('\n'))
  const b = relRepo('notsaid'), n = go(b, '0.1.21', { mergeCommit: { code: 1 } }); assert.equal(n.r.ok, false); assert.match(n.r.stopped, /merged, but GitHub did not say/); assert.ok(!n.calls.some((c) => c.startsWith('gh release')))
  const again = go(b, '0.1.21'); assert.equal(again.r.ok, true); assert.ok(!again.calls.some((c) => c.startsWith('gh pr merge')))
})
await t('commits made after the merge are not released with it: the rerun stops and says so', () => {
  const d = relRepo('late'), a = go(d, '0.1.21', { '^gh release create': { code: 1, err: 'no' } }); assert.equal(a.r.ok, false); assert.match(a.r.stopped, /merged, but the tag/)
  commit(d, 'late.txt', 'late\n'); const b = go(d, '0.1.21'); assert.equal(b.r.ok, false); assert.match(b.r.stopped, /already merged/); assert.match(b.r.stopped, new RegExp('c'.repeat(40)))
  assert.ok(!b.calls.some((c) => /push|gh release/.test(c)), b.calls.join('\n'))
  sh(d, 'reset', '-q', '--hard', 'HEAD^'); assert.equal(go(d, '0.1.21').r.ok, true, 'from the merged commit it goes on')
})
await t('a PR closed since the earlier run is opened anew; one merged by hand goes on to the tag', () => {
  const stop = { '^gh pr checks': { code: 1, err: 'a check failed' } }
  const d = relRepo('closed'); assert.match(go(d, '0.1.21', stop).r.stopped, /did not pass/)
  const b = go(d, '0.1.21', { '^gh pr view 12 .*state': { out: '{"state":"CLOSED"}' }, '^gh pr create': { out: 'https://github.com/o/r/pull/13' } }); assert.equal(b.r.ok, true, Rl.releaseText('0.1.21', b.r)); assert.equal(b.r.pr, '13'); assert.ok(b.calls.some((c) => c.startsWith('gh pr merge 13')))
  const m = relRepo('byhand'); go(m, '0.1.21', stop); const c = go(m, '0.1.21', { '^gh pr view 12 .*state': { out: JSON.stringify({ state: 'MERGED', headRefOid: sh(m, 'rev-parse', 'HEAD') }) } })
  const l = relRepo('byhand2'); go(l, '0.1.21', stop); const was = sh(l, 'rev-parse', 'HEAD'); commit(l, 'late.txt', 'late\n'); const e = go(l, '0.1.21', { '^gh pr view 12 .*state': { out: JSON.stringify({ state: 'MERGED', headRefOid: was }) } })
  assert.equal(e.r.ok, false, 'merged by hand before the last commit: that one is not released'); assert.match(e.r.stopped, /already merged at/); assert.ok(!e.r.steps.some((x) => x.step === 'release'))
  assert.equal(c.r.ok, true, Rl.releaseText('0.1.21', c.r)); assert.ok(!c.calls.some((x) => x.startsWith('gh pr merge'))); assert.ok(c.calls.some((x) => x.startsWith('gh release create')))
})

const rec = (o) => ({ id: 'C1', cmd: 'x', exit: 0, tail: '', at: '2026-01-01T00:00:00Z', ...o })
await t('team verify: a check whose record is gone does not pass; one from team test runs in a clean environment again', () => {
  const d = mkRepo('verify'), raw = [rec({ line: 'true', cwd: d }), rec({ id: 'C2', cmd: 'env', argv: ['node', 'env.mjs'], clean: true, cwd: d })]; write(d, 'env.mjs', 'process.exit(process.env.CHATDECK_TEAM || !/teamtest-/.test(process.env.HERDR_APP_HOME) ? 1 : 0)\n')
  const ev = { ...E.buildEvidence(d, { checks: raw.map((c) => ({ ...c, tree: E.treeFingerprint(d) })) }) }; process.env.CHATDECK_TEAM = 'x'
  const gone = E.verifyEvidence(ev, []); assert.equal(gone.pass, false); assert.match(E.verifyText('T1', 'x', gone), /^verify T1 "x": FAIL/)
  const ok = E.verifyEvidence(ev, raw); delete process.env.CHATDECK_TEAM; assert.equal(ok.pass, true, E.verifyText('T1', 'x', ok)); assert.match(E.verifyText('T1', 'x', ok), /: PASS\n/)
  assert.match(E.verifyText('T1', 'x', E.verifyEvidence(ev, raw, { rerun: false })), /PASS as recorded, nothing was run again/)
})
await t('before the first commit an edit changes the fingerprint, committing does not, and the files are counted', () => {
  const d = mkRepo('new', false); write(d, 'a.txt', 'one\n'); write(d, 'b.txt', 'two\n'); sh(d, 'add', 'a.txt'); const p1 = E.treeFingerprint(d)
  write(d, 'a.txt', 'one\nmore\n'); const p2 = E.treeFingerprint(d); assert.notEqual(p1, p2)
  assert.deepEqual([E.diffOf(d, null).files.length, E.diffOf(d, null).add], [2, 3]); sh(d, 'add', '-A'); assert.equal(E.treeFingerprint(d), p2); sh(d, 'commit', '-qm', 'first'); assert.equal(E.treeFingerprint(d), p2)
})
await t('a file kept with CRLF has one fingerprint before and after its commit, with text=auto or autocrlf=yes', () => {
  for (const [n, set] of [['attr', (d) => write(d, '.gitattributes', '* text=auto\n')], ['yes', (d) => sh(d, 'config', 'core.autocrlf', 'yes')], ['plain', () => {}]]) {
    const d = mkRepo('crlf' + n); commit(d, 'w.txt', 'one\r\ntwo\r\n'); set(d); sh(d, 'add', '-A'); spawnSync('git', ['-C', d, 'commit', '-qm', 's'])
    write(d, 'w.txt', 'one\r\ntwo\r\nthree\r\n'); write(d, 'n.txt', 'new\r\n'); const p = E.treeFingerprint(d); sh(d, 'add', '-A'); sh(d, 'commit', '-qm', 'edit'); assert.equal(E.treeFingerprint(d), p, n)
  }
})
await t('a token in a header or an address is taken out of a recorded command, and ordinary words stay', () => {
  for (const c of ['curl -H "Authorization: Bearer hunter22" https://x', 'curl -H "authorization: Basic hunter22" https://x', 'git clone https://me:hunter22@host/x', "curl -H 'X-Api-Key: hunter22' u", 'curl -d \'{"token":"hunter22"}\' u']) assert.ok(!E.redact(c).includes('hunter22'), E.redact(c))
  for (const c of ['npm run test:token unit', 'node scripts/test-token.mjs basic tests', 'curl http://localhost:3000/@scope/x', 'git log --author me']) assert.equal(E.redact(c), c)
})
// The memory guard runs on macOS only, so its masking is taken out of the file and run alone.
if (spawnSync('python3', ['--version']).status === 0) await t('the memory guard masks a token after Bearer, a login in an address and anything shaped like a key', () => {
  const py = `import re,sys\nsrc=open(sys.argv[1]).read()\nfor n in re.findall(r'(?m)^(?:\\w+_RE) = re\\.compile\\(.*$',src): exec(n)\nexec(re.search(r'(?s)def mask.*?\\n\\n\\n',src).group(0))\nfor c in sys.argv[2:]: print(mask(c))`
  const mask = (...c) => { const r = spawnSync('python3', ['-c', py, join(dirname(new URL(import.meta.url).pathname), '../mods/chatdeck/bin/memguard.py'), ...c], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout }
  assert.ok(!mask('curl -H "Authorization: Bearer hunter22" https://x', 'git clone https://me:hunter22@host/x', 'x --token hunter22', 'x sk-hunter22hunter22hunter22').includes('hunter22')); assert.equal(mask('node a.mjs --port 3000 http://localhost:3000/@s/x').trim(), 'node a.mjs --port 3000 http://localhost:3000/@s/x')
})
await t('what counts as a test, and as a sensitive file', () => {
  for (const f of ['tests/foo.js', 'test/foo.js', 'src/foo_test.go', 'scripts/test-a.mjs', 'a.test.ts', 'x/a.spec.js', 'FooTest.java', 'test_x.py', 'test.mjs', 'src/__tests__/a.js', 'spec/a_spec.rb']) assert.ok(E.TEST_FILE.test(f), f)
  for (const f of ['src/testimonials.tsx', 'latest.js', 'contest.py', 'src/attestation.ts', 'inspect.js']) assert.ok(!E.TEST_FILE.test(f), f)
  for (const f of ['src/auth.ts', 'src/authorize.ts', 'lib/token.js', 'oauth/x.js', '.env.local', 'db/schema.sql', 'src/authentication/a.ts']) assert.ok(E.SENSITIVE.test(f), f)
  for (const f of ['src/author.ts', 'src/AuthorCard.tsx', 'lib/tokenizer.js']) assert.ok(!E.SENSITIVE.test(f), f)
})
await t('a command only a shell can find is run through one on Windows, and nowhere else', () => {
  assert.equal(E.runCheck(['exit', '3'], tmp, { win: true }).exit, 3); assert.equal(E.runCheck(['exit', '3'], tmp, { win: false }).exit, 127); assert.equal(E.runCheck(['node', '-e', 'process.exit(4)'], tmp, { win: true }).exit, 4)
})
console.log('releaseevidence: ' + passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
