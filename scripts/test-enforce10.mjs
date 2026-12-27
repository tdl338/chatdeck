#!/usr/bin/env node
// T211 (spec enforce-inventory.md, section B): the top 10 rules that were instructions, now enforced in code.
// Temp home, fake hc (lib-fakeherdr strips CHATDECK_/HC_/HERDR_), no real ActivityWatch.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { makeWorld, makeRepo, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const G = await import(join(BIN, 'taskgate.mjs'))
const R = await import(join(BIN, 'gaterules.mjs'))
const json = (r) => { assert.equal(r.status, 0, r.stderr + r.stdout); return JSON.parse(r.stdout) }
const refused = (r, re) => { assert.notEqual(r.status, 0, 'expected a refusal: ' + r.stdout); if (re) assert.match(r.stderr + r.stdout, re) }
const lastRun = () => w.callArgs().filter((c) => c[0] === 'run').pop()
const promptOf = (run) => run[run.length - 1]
const gate = (name, tool, ti, { cwd = w.home, lead = false, env = {} } = {}) => G.runGate(['--team', w.teamId, '--name', name, ...(lead ? ['--reads-only'] : [])], { tool_name: tool, tool_input: ti, cwd }, { ...w.env, ...env }, cwd)
const repo = makeRepo(w, 'worker')
process.env.TMPDIR = join(w.home, 'tmp'); mkdirSync(process.env.TMPDIR) // the gate lets a read-only task write to the temp folder: not the one these repositories are in
const HERE = dirname(fileURLToPath(import.meta.url))

// ---- item 1: a new worktree starts at the installed commit, not origin's main line ----------------------------------------------------
await t('item 1: a new worktree is detached at installed.json\'s commit, and the brief says so (no push, no origin/main)', () => {
  repo.g(repo.repo, 'switch', '-q', '-c', 'installed-line'); writeFileSync(join(repo.repo, 'b.txt'), 'two\n'); repo.g(repo.repo, 'add', '-A'); repo.g(repo.repo, 'commit', '-q', '-m', 'installed')
  const inst = repo.g(repo.repo, 'rev-parse', 'HEAD'); repo.g(repo.repo, 'switch', '-q', 'main')
  writeFileSync(join(w.app, 'chatdeck-data', 'installed.json'), JSON.stringify({ branch: 'installed-line', commit: inst }))
  json(w.team('start', 'wt1', 'fix it', '--model', 'haiku', '--effort', 'low', '--worktree', '--cwd', repo.repo))
  const wt = join(repo.repo, '.claude', 'worktrees', 'wt1')
  assert.equal(repo.g(wt, 'rev-parse', 'HEAD'), inst)
  const p = promptOf(lastRun())
  assert.match(p, new RegExp('detached at the installed commit ' + inst.slice(0, 9)))
  assert.doesNotMatch(p, /origin\/main|push from here/)
  // a repository without the installed commit falls back to its own line
  writeFileSync(join(w.app, 'chatdeck-data', 'installed.json'), JSON.stringify({ commit: 'f'.repeat(40) }))
  json(w.team('start', 'wt2', 'fix it', '--model', 'haiku', '--effort', 'low', '--worktree', '--cwd', repo.repo))
  assert.equal(repo.g(join(repo.repo, '.claude', 'worktrees', 'wt2'), 'rev-parse', 'HEAD'), repo.base)
  assert.doesNotMatch(promptOf(lastRun()), /installed commit/)
})

// ---- item 2: team test runs each test in a clean environment; lib-testenv guards every test ---------------------------------------------
await t('item 2: team test strips the session environment, uses a temp HERDR_APP_HOME, records each run', () => {
  mkdirSync(join(repo.wt, 'scripts'), { recursive: true })
  writeFileSync(join(repo.wt, 'scripts', 'test-probe.mjs'), 'console.log("ENV" + JSON.stringify(process.env))\n')
  const a = w.addMember('tester')
  w.team('task', 'add', 'probe the env', '--for', 'tester')
  const r = spawnSync('node', [join(BIN, 'team.mjs'), 'test', 'probe', '--team', w.teamId], { encoding: 'utf8', cwd: repo.wt, env: { ...w.env, HC_TERMINAL_ID: a, CHATDECK_SECRET_THING: 'x', HERDR_APP_HOME: w.app } })
  assert.equal(r.status, 0, r.stderr)
  const env = JSON.parse(/ENV(\{.*\})/.exec(r.stdout)[1])
  assert.equal(env.CHATDECK_SECRET_THING, undefined); assert.equal(env.HC_TERMINAL_ID, undefined)
  assert.notEqual(env.HERDR_APP_HOME, w.app); assert.match(env.HERDR_APP_HOME, /teamtest-/)
  assert.equal(env.CHATDECK_AW_TEST, '1')
  assert.match(r.stderr, /ok {3}scripts\/test-probe\.mjs \(exit 0, .*C\d+\)/)
  const checks = readFileSync(join(w.dir, 'checks', 'tester.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(checks.at(-1).cmd, 'team test scripts/test-probe.mjs'); assert.equal(checks.at(-1).exit, 0)
  writeFileSync(join(repo.wt, 'scripts', 'test-bad.mjs'), 'process.exit(3)\n')
  const b = spawnSync('node', [join(BIN, 'team.mjs'), 'test', 'scripts/test-bad.mjs', '--team', w.teamId], { encoding: 'utf8', cwd: repo.wt, env: { ...w.env, HC_TERMINAL_ID: a } })
  assert.equal(b.status, 3); assert.match(b.stderr, /FAIL scripts\/test-bad\.mjs/)
})
await t('item 2: lib-testenv drops CHATDECK_*/HC_*, replaces the real HERDR_APP_HOME with a temp one, keeps a scratch one', () => {
  const probe = (extra) => JSON.parse(spawnSync('node', ['--input-type=module', '-e', 'await import(' + JSON.stringify(join(HERE, 'lib-testenv.mjs')) + '); console.log(JSON.stringify(process.env))'], { encoding: 'utf8', cwd: HERE, env: { PATH: process.env.PATH, HOME: w.home, ...extra } }).stdout)
  const realish = join(w.home, '.config', 'herdr-app')
  const a = probe({ HERDR_APP_HOME: realish, CHATDECK_TEAM: 'chatdeck', HC_TERMINAL_ID: 't9' })
  assert.notEqual(a.HERDR_APP_HOME, realish); assert.match(a.HERDR_APP_HOME, /testenv-/); assert.equal(a.CHATDECK_TEAM, undefined); assert.equal(a.HC_TERMINAL_ID, undefined); assert.equal(a.CHATDECK_AW_TEST, '1')
  assert.equal(probe({ HERDR_APP_HOME: '/tmp/scratch-app' }).HERDR_APP_HOME, '/tmp/scratch-app')
  assert.match(probe({}).HERDR_APP_HOME, /testenv-/)
  for (const f of ['test-enforce10.mjs', 'test-gaterules.mjs', 'test-aw.mjs']) assert.match(readFileSync(join(HERE, f), 'utf8'), /^(#!.*\n)?(\/\/.*\n)*import '\.\/lib-testenv\.mjs'/, f + ' imports lib-testenv first')
})

// ---- items 3 and 4: AskUserQuestion and git log -S over every branch are refused (lead and members) ------------------------------------
await t('item 3: AskUserQuestion is refused for members and the lead, naming team report / team ask', () => {
  const m = gate('tester', 'AskUserQuestion', { questions: [{ question: 'Which?' }] }, { cwd: repo.wt })
  assert.equal(m.code, 2); assert.match(m.err, /team report/)
  const l = gate('lead', 'AskUserQuestion', { questions: [] }, { lead: true })
  assert.equal(l.code, 2); assert.match(l.err, /team ask "<question>"/)
  assert.equal(R.askUserRule('Read'), null)
})
await t('item 4: git log -S/-G with --all/--branches/--glob and no path filter is refused; a path filter or one branch goes ahead', () => {
  for (const c of ['git log -Sfoo --all', 'git log --all -G "a.b" --oneline', 'cd x && git -C . log --branches --pickaxe-regex -S x', 'git log -S foo --glob=refs/heads/*', 'git log --all -S x -- '])
    { assert.ok(R.pickaxeAllRule('Bash', { command: c }), c) }
  for (const c of ['git log -Sfoo --all -- bin/team.mjs', 'git log -Sfoo main', 'git log --all --oneline', 'git log --stat --all', 'echo git log -S x --all | wc', 'git grep foo --all'])
    assert.equal(R.pickaxeAllRule('Bash', { command: c }), null, c)
  const r = gate('tester', 'Bash', { command: 'git log -S secret --all' }, { cwd: repo.wt }); assert.equal(r.code, 2); assert.match(r.err, /path filter/)
  assert.equal(gate('lead', 'Bash', { command: 'git log --all -Gx' }, { lead: true }).code, 2)
})

// ---- item 5: a read-only task changes only its output file ---------------------------------------------------------------------------
await t('item 5: task add --read-only --output; the gate refuses other edits and git changes for its owner, allows the output and specs', () => {
  w.addMember('reader')
  const out = join(w.dir, 'specs', 'review.md')
  const tk = json(w.team('task', 'add', 'Review the gate', '--for', 'reader', '--read-only', '--output', out))
  assert.deepEqual(tk.read_only, { output: out })
  w.team('task', 'move', tk.id, 'doing')
  const b = w.board(); const bt = b.tasks.find((x) => x.id === tk.id); bt.status = 'doing'; bt.owner = 'reader'; writeFileSync(join(w.dir, 'board.json'), JSON.stringify(b))
  const as = (tool, ti) => gate('reader', tool, ti, { cwd: repo.wt })
  assert.equal(as('Write', { file_path: out, content: 'x' }).code, 0)
  assert.equal(as('Write', { file_path: join(w.dir, 'specs', 'notes.md'), content: 'x' }).code, 0)
  const e = as('Edit', { file_path: join(repo.wt, 'a.txt'), old_string: 'one', new_string: 'two' }); assert.equal(e.code, 2); assert.match(e.err, new RegExp(tk.id + ' is read-only: change nothing except'))
  for (const c of ['git commit -am x', 'git stash push -m y', 'git switch -c z', 'cd ' + repo.wt + ' && git reset --hard', "sed -i '' 's/a/b/' a.txt", 'git branch -D work/x']) assert.equal(as('Bash', { command: c }).code, 2, c)
  for (const c of ['git status', 'git log --oneline -3', 'git diff HEAD~1', 'git branch', 'git stash list', 'rg foo .', "sed -n '1,5p' a.txt"]) assert.equal(as('Bash', { command: c }).code, 0, c)
  assert.equal(as('Read', { file_path: join(repo.wt, 'a.txt') }).code, 0)
  assert.equal(R.readOnlyRule('Edit', { file_path: '/x/out.md' }, { output: '/x/out.md' }), null)
  refused(w.team('task', 'add', 'x', '--output', out), /--output goes with --read-only/)
  assert.match(w.team('task', 'show', tk.id).stdout, /Read-only: change nothing except/)
})

// ---- item 6: a --no-install task's owner cannot install ----------------------------------------------------------------------------------
await t('item 6: install-dev and ship are refused for the owner of a --no-install task, naming the task that installs; --dry still runs', () => {
  const a = w.addMember('builder')
  const tk = json(w.team('task', 'add', 'Build the thing', '--for', 'builder', '--no-install')); assert.equal(tk.no_install, true)
  const inst = json(w.team('task', 'add', 'Install the thing', '--after', tk.id))
  const b = w.board(); const bt = b.tasks.find((x) => x.id === tk.id); bt.status = 'doing'; bt.owner = 'builder'; writeFileSync(join(w.dir, 'board.json'), JSON.stringify(b))
  const run = (...args) => spawnSync('node', [join(BIN, 'team.mjs'), ...args, '--team', w.teamId], { encoding: 'utf8', cwd: repo.wt, env: { ...w.env, HC_TERMINAL_ID: a } })
  for (const c of [['install-dev', 'work/worker'], ['ship', 'work/worker']]) { const r = run(...c); refused(r, new RegExp('Not installed: ' + tk.id + ' was added with --no-install: ' + inst.id + ' installs it')) }
  assert.doesNotMatch(run('install-dev', 'work/worker', '--dry').stdout + run('install-dev', 'work/worker', '--dry').stderr, /--no-install/)
  assert.match(w.team('task', 'show', tk.id).stdout, /No install:/)
  // the lead (no such task in its Doing) is not refused by this rule
  assert.doesNotMatch(w.team('install-dev', 'work/worker', '--dry').stderr, /--no-install/)
})

// ---- item 7: the chatdeck repo's author is data (team rules add --git-author, S1 in the real store); the gate enforces it -----------------
await t('item 7: a git-author rule for Tdl338 noreply refuses a commit as the work identity and allows the noreply author', () => {
  const r2 = makeRepo({ ...w, home: join(w.home, 'r7'), dir: w.dir }, 'r7wt'); mkdirSync(join(w.home, 'r7'), { recursive: true })
  const add = json(w.team('rules', 'add', '--git-author', 'Tdl338 <16455825+tdl338@users.noreply.github.com>', '--repo', r2.repo)); assert.match(add.rule, /commits as Tdl338 <16455825\+tdl338@users\.noreply\.github\.com> \(enforced\)/)
  const c = (cmd) => gate('lead', 'Bash', { command: cmd }, { cwd: r2.wt, lead: true })
  assert.equal(c('git commit --author="Some One <some.one@work.example>" -m x').code, 2)
  assert.equal(c('git commit --author="Tdl338 <16455825+tdl338@users.noreply.github.com>" -m x').code, 0)
})

// ---- item 8: ActivityWatch's real port is refused in any run whose HERDR_APP_HOME is not the real one ----------------------------------
await t('item 8: awTestRun is true under CHATDECK_AW_TEST or a non-real HERDR_APP_HOME; false for the real home or none', async () => {
  const A = await import(join(BIN, 'aw.mjs'))
  const { userInfo } = await import('node:os'), homedir = () => userInfo().homedir // the real one, whatever HOME says
  assert.equal(A.awTestRun({ HERDR_APP_HOME: w.app }), true)
  assert.equal(A.awTestRun({ CHATDECK_AW_TEST: '1' }), true)
  assert.equal(A.awTestRun({ HERDR_APP_HOME: join(homedir(), '.config', 'herdr-app') }), false)
  assert.equal(A.awTestRun({}), false)
})

// ---- item 9: the release denylist is checked at the commit in Chatdeck's own repository ------------------------------------------------
await t('item 9: a commit whose staged change or message matches the denylist is refused (line numbers only); other repos are not checked', () => {
  writeFileSync(join(w.app, 'chatdeck-data', 'release-denylist.txt'), '# test patterns\nzorblaxcorp\nquuxholdings\n')
  const home9 = join(w.home, 'r9'); mkdirSync(home9, { recursive: true })
  const r9 = makeRepo({ ...w, home: home9 }, 'r9wt')
  mkdirSync(join(r9.wt, 'mods', 'chatdeck'), { recursive: true }); writeFileSync(join(r9.wt, 'mods', 'chatdeck', 'mod.json'), '{}')
  const c = (cmd, cwd = r9.wt) => gate('lead', 'Bash', { command: cmd }, { cwd, lead: true })
  writeFileSync(join(r9.wt, 'notes.md'), 'fine line\nfor ZorblaxCorp only\n'); r9.g(r9.wt, 'add', '-A')
  const r = c('git commit -m "notes"'); assert.equal(r.code, 2); assert.match(r.err, /denylist line 2 matches in an added line in file number \d/); assert.doesNotMatch(r.err, /zorblax/i)
  assert.equal(c('cd /tmp && git -C ' + r9.wt + ' commit -m x').code, 2)
  writeFileSync(join(r9.wt, 'notes.md'), 'fine line\n'); r9.g(r9.wt, 'add', '-A')
  assert.equal(c('git commit -m "notes"').code, 0)
  const m = c('git commit -m "for quuxholdings"'); assert.equal(m.code, 2); assert.match(m.err, /denylist line 3 matches in the commit command/)
  // -a: a tracked, unstaged change counts
  r9.g(r9.wt, 'commit', '-q', '-m', 'clean'); writeFileSync(join(r9.wt, 'notes.md'), 'quuxholdings\n')
  assert.equal(c('git commit -am "x"').code, 2); assert.equal(c('git commit -m "x"').code, 0)
  // a repository that is not Chatdeck's is not checked (client repos name clients)
  writeFileSync(join(repo.wt, 'c.txt'), 'zorblaxcorp\n'); repo.g(repo.wt, 'add', '-A')
  assert.equal(c('git commit -m x', repo.wt).code, 0)
  assert.deepEqual(R.commitCalls('cd /a && git -C b commit -am x; git status', '/'), [{ files: [], dir: '/a/b', all: true }])
})

// ---- item 10: a member files its question with team ask in the same call as its report or done ----------------------------------------
await t('item 10: team report / task done --ask file the question (team ask checks all four); a question that is not ready sends nothing', () => {
  const a = w.addMember('asker'); w.addMember('lead', { role: 'lead' })
  const tk = json(w.team('task', 'add', 'Look into it', '--for', 'asker'))
  const b = w.board(); const bt = b.tasks.find((x) => x.id === tk.id); bt.status = 'doing'; writeFileSync(join(w.dir, 'board.json'), JSON.stringify(b))
  const qs = () => { try { return JSON.parse(readFileSync(join(w.dir, 'questions.json'), 'utf8')) } catch { return [] } }
  const n0 = qs().length
  const bad = w.as(a, 'report', 'status so far', '--ask', 'Keep the old flag?', '--options', 'Yes|No', '--reversible', 'yes', '--deadline', '2h')
  refused(bad, /question was not filed.*--default/s); assert.equal(qs().length, n0)
  assert.ok(!w.log().some((e) => e.kind !== 'gate' && String(e.text || '').includes('status so far')), 'nothing was sent')
  const ok = w.as(a, 'report', 'status so far', '--ask', 'Keep the old flag?', '--options', 'Yes|No', '--default', 'Yes', '--reversible', 'yes', '--deadline', '2h')
  assert.equal(ok.status, 0, ok.stderr + ok.stdout); assert.equal(qs().length, n0 + 1)
  const q = qs().at(-1); assert.match(q.q, /Keep the old flag\?/)
  assert.ok(w.log().some((e) => String(e.text || '').includes('status so far (question filed for the person as ' + q.id + ')')))
  const d = w.as(a, 'task', 'done', tk.id, 'looked', '--ask', 'Drop the cache?', '--options', 'Yes|No', '--default', 'No', '--reversible', 'no', '--deadline', '4h', '--no-questions')
  assert.equal(d.status, 0, d.stderr + d.stdout); assert.equal(qs().length, n0 + 2)
  assert.match(w.board().tasks.find((x) => x.id === tk.id).result, /looked \(question filed for the person as Q\d+\)/)
})

console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
