#!/usr/bin/env node
// Tests for bin/evidence.mjs, `team check`, `team verify` and the gate reading `team check`'s inner command: a temp git repository, a temp app home.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'evidence-'))), app = join(tmp, 'app')
process.env.HERDR_APP_HOME = app
const E = await import(pathToFileURL(join(root, 'evidence.mjs')).href)
const R = await import(pathToFileURL(join(root, 'gaterules.mjs')).href)
const G = await import(pathToFileURL(join(root, 'taskgate.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const sh = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }); if (r.status) throw new Error('git ' + a.join(' ') + ': ' + r.stderr); return r.stdout.trim() }
const repo = join(tmp, 'repo'); mkdirSync(join(repo, 'mods', 'chatdeck', 'bin'), { recursive: true }); mkdirSync(join(repo, 'scripts'))
sh(repo, 'init', '-q'); writeFileSync(join(repo, 'mods/chatdeck/bin/a.mjs'), 'one\ntwo\n'); writeFileSync(join(repo, 'README.md'), 'x\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-qm', 'first')
const base = sh(repo, 'rev-parse', 'HEAD')
const iso = (ms) => new Date(ms).toISOString()

await t('tail, ansi and redaction: the last lines without colour, capped; secrets lose their value', () => {
  assert.equal(E.tailOf('\u001b[32mok\u001b[0m\na\r\nb\n\n'), 'ok\na\nb'); assert.equal(E.tailOf(Array.from({ length: 50 }, (_, i) => 'line' + i).join('\n')).split('\n').length, 12)
  assert.ok(E.tailOf('x'.repeat(5000)).length <= 1200)
  assert.equal(E.redact('API_KEY=abc123 node t.mjs --token ghp_' + 'a'.repeat(30)), 'API_KEY=… node t.mjs --token …'); assert.equal(E.redact('node t.mjs --filter foo'), 'node t.mjs --filter foo')
  assert.equal(E.lineOf(['node', 'a b.mjs']), "node 'a b.mjs'"); assert.equal(E.lineOf(['npm test && ls']), 'npm test && ls')
})
await t('runCheck: exit code and output pass through, a shell line works, NAME=value is environment, a noisy suite does not overflow', () => {
  const ok = E.runCheck(['node', '-e', 'console.log("hi")'], repo); assert.equal(ok.exit, 0); assert.match(ok.output, /hi/)
  assert.equal(E.runCheck(['node', '-e', 'process.exit(3)'], repo).exit, 3); assert.equal(E.runCheck(['definitely-not-a-command-x'], repo).exit, 127)
  assert.equal(E.runCheck(['echo a && exit 4'], repo).exit, 4); assert.match(E.runCheck(['FOO=bar', 'node', '-e', 'console.log(process.env.FOO)'], repo).output, /bar/)
  const big = E.runCheck(['node', '-e', 'for (let i=0;i<60000;i++) console.log("x".repeat(60))'], repo); assert.equal(big.exit, 0); assert.ok(big.output.length > 3.5e6)
  assert.equal(E.runCheck(['node', '-e', 'setTimeout(()=>{},5000)'], repo, { timeoutMs: 200 }).exit, 124)
})
await t('context: the sources a task names, mapped into this repo (the installed mod is the repo\'s mods/), else "none in this repo"', () => {
  const notes = 'Sources to work from (the originals, not a summary); read them before acting:\n- ' + app + '/mods/chatdeck/bin/a.mjs (2 lines)\n- /private/tmp/x/spec.md (23 lines)\n- ' + repo + '/scripts, lines 3-9 (folder)'
  assert.deepEqual(E.contextPathsOf(notes), [app + '/mods/chatdeck/bin/a.mjs', '/private/tmp/x/spec.md', repo + '/scripts'])
  mkdirSync(join(app, 'mods', 'chatdeck', 'bin'), { recursive: true }); writeFileSync(join(app, 'mods/chatdeck/bin/a.mjs'), 'x')
  assert.equal(E.inRepo(app + '/mods/chatdeck/bin/a.mjs', repo, app), 'mods/chatdeck/bin/a.mjs'); assert.equal(E.inRepo(repo + '/scripts', repo, app), 'scripts'); assert.equal(E.inRepo('/private/tmp/x/spec.md', repo, app), null)
})
await t('base: recorded, else the last commit before "taken", else none (never main)', () => {
  assert.equal(E.baseFor(repo, { base }).sha, base)
  assert.equal(E.baseFor(repo, { takenAt: iso(Date.now() + 5000) }).sha, base); assert.match(E.baseFor(repo, { takenAt: iso(Date.now() + 5000) }).how, /before the task was taken/)
  const none = E.baseFor(repo, { takenAt: '2001-01-01T00:00:00Z' }); assert.equal(none.sha, null); assert.match(none.how, /^no base/); assert.equal(E.baseFor(repo, {}).sha, null)
})
await t('evidence: committed, uncommitted and new files since the base; outside the context; flags', () => {
  writeFileSync(join(repo, 'mods/chatdeck/bin/a.mjs'), 'one\ntwo\nthree\n'); sh(repo, 'commit', '-qam', 'edit a')
  writeFileSync(join(repo, 'mods/chatdeck/bin/b.mjs'), 'new1\nnew2\n'); writeFileSync(join(repo, 'mods/chatdeck/bin/taskgate.mjs'), 'g\n'); writeFileSync(join(repo, 'README.md'), 'x\ny\n')
  const notes = 'Sources to work from:\n- ' + app + '/mods/chatdeck/bin/a.mjs (2 lines)'
  const ev = E.buildEvidence(repo, { notes, base, home: app, checks: [] })
  assert.equal(ev.nfiles, 4); assert.deepEqual(ev.outside.sort(), ['README.md', 'mods/chatdeck/bin/b.mjs', 'mods/chatdeck/bin/taskgate.mjs']); assert.equal(ev.add, 1 + 2 + 1 + 1)
  const ids = ev.flags.map((f) => f.id); for (const k of ['no_checks', 'outside_context', 'sensitive_paths', 'no_test_changes']) assert.ok(ids.includes(k), k + ' in ' + ids)
  assert.match(E.evidenceLines(ev)[1], /none run with team check; unverified/); assert.equal(ev.base, base)
  assert.equal(E.buildEvidence(repo, { notes: 'Sources to work from:\n- /private/tmp/x/spec.md (3 lines)', base, home: app, checks: [] }).outside.length, 0, 'context elsewhere: not judged'); assert.ok(E.buildEvidence(repo, { notes: 'Sources to work from:\n- /private/tmp/x/spec.md (3 lines)', base, home: app, checks: [] }).flags.some((f) => f.id === 'context_elsewhere'))
  assert.equal(E.buildEvidence(repo, { base: null, takenAt: '2001-01-01T00:00:00Z', home: app, checks: [] }).base, null)
  assert.equal(E.buildEvidence(tmp, { home: app }).git, false)
})
await t('flags: failing check (the last run of each), stale tree, big diff, tests present', () => {
  const tree = E.treeFingerprint(repo), mk = (o) => ({ id: 'C1', cmd: 'node t', exit: 0, tail: '', at: iso(Date.now()), tree, ...o })
  const f = (checks) => E.buildEvidence(repo, { base, home: app, checks }).flags.map((x) => x.id)
  assert.ok(f([mk({ exit: 1 })]).includes('failing_check')); assert.ok(!f([mk({ exit: 1 }), mk({ id: 'C2', exit: 0 })]).includes('failing_check'), 'a rerun that passes clears it')
  assert.ok(!f([mk({})]).includes('no_checks')); assert.ok(!f([mk({})]).includes('stale_checks')); assert.ok(f([mk({ tree: 'old' })]).includes('stale_checks'))
  assert.ok(E.riskFlags({ checks: [mk({})], tree, add: 500, del: 0, outside: [] }, ['a.mjs']).some((x) => x.id === 'big_diff')); assert.ok(E.riskFlags({ checks: [mk({})], tree, add: 1, del: 0, outside: [] }, Array.from({ length: 16 }, (_, i) => 'f' + i + '.md')).some((x) => x.id === 'big_diff'))
  assert.ok(!E.riskFlags({ checks: [mk({})], tree, add: 1, del: 0, outside: [] }, ['scripts/test-a.mjs', 'a.mjs']).some((x) => x.id === 'no_test_changes'))
  const a = E.treeFingerprint(repo); writeFileSync(join(repo, 'new.txt'), 'z'); assert.notEqual(E.treeFingerprint(repo), a, 'an untracked file changes the fingerprint'); rmSync(join(repo, 'new.txt')); assert.equal(E.treeFingerprint(repo), a)
})
await t('team check records and passes the exit code through; team verify re-runs: pass, fail, gate refusal, files changed since', () => {
  const env = { ...process.env, HERDR_APP_HOME: app, CHATDECK_TEAM: 'tm', HC_TERMINAL_ID: '' }, team = (cwd, ...a) => spawnSync('node', [join(root, 'team.mjs'), ...a], { cwd, env, encoding: 'utf8' })
  const td = join(app, 'chatdeck-data', 'teams', 'tm'); mkdirSync(td, { recursive: true }); writeFileSync(join(td, 'team.json'), JSON.stringify({ name: 'T', cwd: repo }))
  const c1 = team(repo, 'check', 'node', '-e', 'console.log("seen"); process.exit(0)'); assert.equal(c1.status, 0); assert.match(c1.stdout, /seen/); assert.match(c1.stderr, /recorded as C1/)
  const c2 = team(repo, 'check', '--', 'node', '-e', 'process.exit(2)'); assert.equal(c2.status, 2); assert.match(c2.stderr, /exit 2.*recorded as C2/)
  E.recordCheck(E.checksFile(td, 'you'), { at: iso(Date.now()), cmd: 'git push origin main', exit: 0, tail: '', cwd: repo, tree: E.treeFingerprint(repo), line: 'git push origin main' }) // written by hand: never run a push in a test
  const recs = E.readChecks(E.checksFile(td, 'you')); assert.equal(recs.length, 3); assert.equal(recs[0].exit, 0); assert.equal(recs[1].exit, 2); assert.equal(recs[0].cwd, repo); assert.ok(recs[0].tree && recs[0].tail.includes('seen'))
  const ev = E.buildEvidence(repo, { base, home: app, checks: recs })
  const gate = (line, cwd) => { const r = R.checkRules('Bash', { command: line }, { cwd, env: {}, allowed: new Set() }); return r ? r.message.split('.')[0] : null }
  const v = E.verifyEvidence(ev, recs, { gate, home: app }); assert.equal(v.pass, false); assert.equal(v.checks.length, 2, 'the push was not run'); assert.match(v.skipped[0].why, /needs a person: Not run: git push/)
  assert.match(E.verifyText('T9', 'x', v), /skip .*git push/)
  const ok = E.verifyEvidence({ ...ev, checks: ev.checks.filter((c) => c.id === 'C1'), flags: [] }, recs, { gate, home: app }); assert.equal(ok.checks[0].ok, true); assert.equal(ok.checks[0].now, 0)
  const bad = E.verifyEvidence({ ...ev, checks: ev.checks.filter((c) => c.id === 'C2') }, recs, { gate, home: app }); assert.equal(bad.checks[0].ok, false); assert.equal(bad.pass, false)
  const full = { ...ev, checks: ev.checks.filter((c) => c.id === 'C1') }; writeFileSync(join(repo, 'later.txt'), 'x'); const ch = E.verifyEvidence(full, recs, { gate, home: app }); assert.ok(ch.flags.some((f) => f.id === 'changed_since_done')); rmSync(join(repo, 'later.txt'))
  assert.equal(E.verifyEvidence(null, [], {}).pass, false); assert.equal(E.verifyEvidence(ev, [], { gate }).skipped.length, 3, 'checks not recorded through team check are not run')
  // the CLI: verify on a board task
  writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [{ id: 'T9', title: 'x', owner: 'you', status: 'done', history: [], evidence: { ...ev, checks: ev.checks.filter((c) => c.id === 'C1') } }, { id: 'T8', title: 'old', owner: 'you', status: 'done', history: [] }] }))
  const vv = team(repo, 'verify', 'T9', '--no-rerun'); assert.match(vv.stdout, /verify T9/); assert.match(vv.stdout, /not re-run/); const bd = JSON.parse(readFileSync(join(td, 'board.json'), 'utf8')); assert.ok(bd.tasks[0].verified && bd.tasks[0].verified.at)
  assert.equal(team(repo, 'verify', 'T8').status, 1); assert.match(team(repo, 'verify', 'T8').stderr, /carries no evidence/)
  const run = team(repo, 'verify', 'T9'); assert.match(run.stdout, /pass .*node -e/)
})
await t('the gate reads team check as the command it runs, and gives it no free pass without a task', () => {
  const k = (c) => { const r = R.checkRules('Bash', { command: c }, { cwd: '/w', worktree: '/w', home: '/h', env: {}, tmp: '/private/tmp', allowed: new Set() }); return r ? r.kind + ':' + r.action : null }
  assert.equal(k('team check git push'), 'push:deny'); assert.equal(k('team check "npm test && git push"'), 'push:deny'); assert.equal(k('node /x/team.mjs check -- gh pr merge 1'), 'pr:deny'); assert.equal(k('team --team a check rm -rf /etc/x'), 'rm:ask'); assert.equal(k('team check "ls && rm -rf /etc/x"'), 'rm:ask')
  assert.equal(k('team check bash -c "git push"'), 'push:deny'); assert.equal(k('team check -- sh -c "rm -rf /etc/x"'), 'rm:ask'); assert.equal(k('team check sudo git push'), 'push:deny'); assert.equal(k('team check env X=1 gh pr create'), 'pr:deny')
  assert.equal(k('team check cp a ~/.config/herdr-app/mods/chatdeck/a'), 'install:deny')
  assert.equal(k('team check node scripts/test-a.mjs'), null); assert.equal(k('team board'), null)
  assert.deepEqual(R.teamCheckInner(['team', 'check', '--', 'a', '--team']), ['a', '--team']); assert.equal(R.teamCheckInner(['team', 'board']), null)
  // no task in Doing: team commands are allowed, team check (any command) is not
  const td = join(app, 'chatdeck-data', 'teams', 'gt'); mkdirSync(td, { recursive: true }); writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [] })); writeFileSync(join(td, 'team.json'), JSON.stringify({ name: 'G', cwd: repo }))
  const gate = (command) => G.runGate(['--team', 'gt', '--name', 'm'], { tool_name: 'Bash', tool_input: { command }, cwd: repo }, { ...process.env, HERDR_APP_HOME: app, HC_TERMINAL_ID: '' }, repo)
  assert.equal(gate('team board').code, 0); assert.equal(gate('team install-dev feat/x').code, 2, 'install-dev runs a branch\'s tests: it needs a task too'); assert.equal(gate('team release 0.1.21').code, 2); assert.equal(gate('team check node -e 1').code, 2); assert.equal(gate('node /x/team.mjs --team gt check ls').code, 2)
})
await t('task take marks where the work began; task done attaches the evidence (apart from the result) and the checks run since', () => {
  const env = { ...process.env, HERDR_APP_HOME: app, CHATDECK_TEAM: 'te', HC_TERMINAL_ID: '' }, team = (...a) => spawnSync('node', [join(root, 'team.mjs'), ...a], { cwd: repo, env, encoding: 'utf8' })
  const td = join(app, 'chatdeck-data', 'teams', 'te'); mkdirSync(td, { recursive: true }); writeFileSync(join(td, 'team.json'), JSON.stringify({ name: 'E', cwd: repo }))
  writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [{ id: 'T1', title: 'do it', owner: 'you', status: 'todo', notes: 'Sources to work from:\n- ' + repo + '/mods/chatdeck/bin/a.mjs (3 lines)', history: [] }] }))
  sh(repo, 'checkout', '-q', '--', '.'); sh(repo, 'clean', '-qfd') // the earlier tests' leftovers
  const head = sh(repo, 'rev-parse', 'HEAD'); assert.equal(team('task', 'take', 'T1').status, 0)
  const board = () => JSON.parse(readFileSync(join(td, 'board.json'), 'utf8')).tasks[0]; assert.equal(board().base, head); assert.ok(board().takenAt)
  writeFileSync(join(repo, 'mods/chatdeck/bin/a.mjs'), 'one\ntwo\nthree\nfour\n'); writeFileSync(join(repo, 'extra.txt'), 'e\n')
  const tc = team('check', 'node', '-e', 'console.log("passed 3")'); assert.equal(tc.status, 0)
  const done = team('task', 'done', 'T1', 'did it'); assert.equal(done.status, 0, done.stderr); const out = JSON.parse(done.stdout)
  assert.match(out.evidence.summary[0], /^Evidence: head [0-9a-f]{9} on .*; 2 files/); assert.match(out.evidence.summary[1], /✓ node -e/); assert.ok(out.evidence.flags.some((f) => /outside the task's --context: extra\.txt/.test(f)))
  const t = board(); assert.equal(t.status, 'done'); assert.equal(t.result, 'did it'); assert.equal(t.evidence.base, head); assert.equal(t.evidence.checks.length, 1); assert.equal(t.evidence.checks[0].fresh, true); assert.deepEqual(t.evidence.outside, ['extra.txt']); assert.equal(JSON.stringify(t.result).includes('passed 3'), false, 'the result stays the member\'s own words')
  const v = team('verify', 'T1'); assert.match(v.stdout, /pass .*node -e/); assert.match(v.stdout, /outside the task's --context/); assert.equal(v.status, 0)
  sh(repo, 'checkout', '-q', '--', '.'); rmSync(join(repo, 'extra.txt'))
})
await t('team\'s own flags are read before the checked command only; verify skips installed-path writes and rm outside the folder', () => {
  const env = { ...process.env, HERDR_APP_HOME: app, CHATDECK_TEAM: 'tm', HC_TERMINAL_ID: '' }, team = (...a) => spawnSync('node', [join(root, 'team.mjs'), ...a], { cwd: repo, env, encoding: 'utf8' })
  const td = join(app, 'chatdeck-data', 'teams', 'tm'), n0 = E.readChecks(E.checksFile(td, 'you')).length
  writeFileSync(join(tmp, 'args.mjs'), 'console.log(process.argv.slice(2).join(","))'); const r = team('check', '--', 'node', join(tmp, 'args.mjs'), '--team', 'zz'); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /--team,zz/); assert.match(r.stderr, /recorded as C\d+/)
  const r2 = team('check', 'node', join(tmp, 'args.mjs'), '--name', 'qq'); assert.match(r2.stdout, /--name,qq/); assert.equal(E.readChecks(E.checksFile(td, 'you')).length, n0 + 2)
  const gate = (line, cwd) => { const x = R.checkRules('Bash', { command: line }, { cwd, worktree: cwd, env: {}, allowed: new Set() }); return x ? x.message.split('.')[0] : null }
  const mk = (line) => ({ id: 'X', cmd: line, exit: 0, tail: '', at: iso(Date.now()), cwd: repo, tree: 't', line })
  const recs = ['cp a ~/.config/herdr-app/mods/chatdeck/a', 'rm -rf /etc/zzz'].map(mk), ev = { git: true, checks: recs, flags: [], files: [], paths: [] }
  const v = E.verifyEvidence(ev, recs, { gate, home: app }); assert.equal(v.skipped.length, 2); assert.equal(v.checks.length, 0)
})
await t('two commands that look alike once values are taken out are two checks: a pass of one does not hide a failure of the other', () => {
  const f = join(tmp, 'alike', 'checks.jsonl'), rec = (line, exit) => E.recordCheck(f, { cmd: E.redact(line), line, exit, tail: '', at: iso(Date.now()), cwd: repo })
  rec('API_KEY=one node t.mjs', 1); rec('API_KEY=two node t.mjs', 0); const cs = E.readChecks(f); assert.equal(cs[0].cmd, cs[1].cmd); assert.deepEqual(cs.map((c) => c.id), ['C1', 'C2'])
  const ev = E.buildEvidence(repo, { base, home: app, checks: cs }); assert.ok(ev.flags.some((x) => /fail/.test(x.id)), JSON.stringify(ev.flags)); assert.ok(!JSON.stringify(ev).includes('=one'), 'the value is not in the evidence')
  writeFileSync(f, readFileSync(f, 'utf8') + '{"id":"C3","cm\n'); assert.equal(E.readChecks(f).length, 2, 'a damaged line hides only itself')
})
await t('base on another branch: the evidence starts where the two part, not from the other branch', () => {
  const r = join(tmp, 'parted'); mkdirSync(r); sh(r, 'init', '-q', '-b', 'main'); writeFileSync(join(r, 'a'), '1\n'); sh(r, 'add', '-A'); sh(r, 'commit', '-qm', 'a'); const fork = sh(r, 'rev-parse', 'HEAD')
  sh(r, 'switch', '-q', '-c', 'one'); writeFileSync(join(r, 'one'), '1\n'); sh(r, 'add', '-A'); sh(r, 'commit', '-qm', 'one'); const taken = sh(r, 'rev-parse', 'HEAD')
  sh(r, 'switch', '-q', '-c', 'two', fork); writeFileSync(join(r, 'two'), '1\n'); sh(r, 'add', '-A'); sh(r, 'commit', '-qm', 'two')
  assert.equal(E.baseFor(r, { base: taken }).sha, fork); assert.equal(E.buildEvidence(r, { base: taken, home: app, checks: [] }).nfiles, 1)
})
rmSync(tmp, { recursive: true, force: true })
if (!process.exitCode) process.stdout.write('evidence: ' + passed + ' tests passed\n')
