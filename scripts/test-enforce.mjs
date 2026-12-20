#!/usr/bin/env node
// Stream E (A33 items 1, 2-account, 3, 9; A34: enforced, not prompt text): the standing rules store (team rules), the repo's git author (set in a new
// worktree, refused otherwise by the gate), helpers over members (--reason), the scope round (team kickoff; the lead's gate and team.mjs wait for it),
// audit/scan teams (read-only toward external systems, no downloads unless allowed), and the live check before a UI task is done.
// Temp home, fake hc (lib-fakeherdr strips CHATDECK_/HC_/HERDR_), no real ActivityWatch.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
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
const teamsDir = join(w.app, 'chatdeck-data', 'teams')
const lastRun = () => w.callArgs().filter((c) => c[0] === 'run').pop()
const promptOf = (run) => run[run.length - 1]
// run team.mjs on a team, as the person (no terminal) or as a terminal
const on = (team, as, ...args) => spawnSync('node', [join(BIN, 'team.mjs'), ...args, '--team', team], { encoding: 'utf8', cwd: w.home, env: as ? { ...w.env, HC_TERMINAL_ID: as } : w.env })
const leadOf = (team) => JSON.parse(readFileSync(join(teamsDir, team, 'team.json'), 'utf8')).lead
const gate = (team, name, tool, ti, cwd = w.home, lead = true) => G.runGate(['--team', team, '--name', name, ...(lead ? ['--reads-only'] : [])], { tool_name: tool, tool_input: ti, cwd }, { ...w.env }, cwd)

// ---- item 3: the scope round ----------------------------------------------------------------------------------------------------------
json(w.run(w.env, 'new', 'fresh', '--goal', 'Tidy the reports folder', '--cwd', w.home))
let L = leadOf('fresh')
await t('a fresh team: the lead may read and write its specs, but not edit elsewhere, call MCP, start members or add tasks', () => {
  assert.equal(gate('fresh', 'lead', 'Read', { file_path: join(w.home, 'x') }).code, 0)
  const specs = join(teamsDir, 'fresh', 'specs', 'notes.md')
  assert.equal(gate('fresh', 'lead', 'Write', { file_path: join(teamsDir, 'fresh', 'scout', 'a.md') }).code, 0)
  const ed = gate('fresh', 'lead', 'Edit', { file_path: join(w.home, 'src', 'a.js') }); assert.equal(ed.code, 2); assert.match(ed.err, /waits for the scope round: .*team kickoff <kind>/)
  const mcp = gate('fresh', 'lead', 'mcp__clickup__clickup_get_task', {}); assert.equal(mcp.code, 2); assert.match(mcp.err, /an MCP call/)
  refused(on('fresh', L, 'task', 'add', 'Sort the files'), /Not added: this team has no answered scope round/)
  refused(on('fresh', L, 'start', 'dev', 'sort files', '--helper', 'short', '--model', 'haiku', '--effort', 'low', '--task', 'Sort'), /Not started: this team has no answered scope round/)
  // the person is never held
  json(on('fresh', null, 'task', 'add', 'Person task')); const b = JSON.parse(readFileSync(join(teamsDir, 'fresh', 'board.json'), 'utf8')); b.tasks = []; writeFileSync(join(teamsDir, 'fresh', 'board.json'), JSON.stringify(b))
  assert.equal(gate('fresh', 'lead', 'Write', { file_path: specs }).code, 0)
  // notes the lead drafts in specs/ do not open it; only a scope spec (specs/scope*.md) does
  mkdirSync(join(teamsDir, 'fresh', 'specs'), { recursive: true }); writeFileSync(specs, 'draft questions')
  assert.equal(gate('fresh', 'lead', 'Edit', { file_path: join(w.home, 'src', 'a.js') }).code, 2)
  json(w.run(w.env, 'new', 'scoped', '--goal', 'Scoped already', '--cwd', w.home))
  mkdirSync(join(teamsDir, 'scoped', 'specs'), { recursive: true }); writeFileSync(join(teamsDir, 'scoped', 'specs', 'scope.md'), '# Scope')
  assert.equal(gate('scoped', 'lead', 'Edit', { file_path: join(w.home, 'src', 'a.js') }).code, 0)
})
await t('team kickoff files one round from data, with the lead\'s defaults; the gate opens on the first answer', () => {
  const list = on('fresh', L, 'kickoff', '--list'); assert.equal(list.status, 0); assert.match(list.stdout, /audit:[\s\S]*download/)
  refused(on('fresh', L, 'kickoff', 'nonsense'), /no kickoff kind "nonsense"/)
  refused(on('fresh', L, 'kickoff', 'build', '--set', 'bogus=x'), /--set names no item of build: bogus/)
  const dry = json(on('fresh', L, 'kickoff', 'build', '--set', 'scope=only reports/', '--dry'))
  assert.equal(dry.questions.find((q) => q.key === 'scope').default, 'only reports/'); assert.deepEqual(dry.questions.find((q) => q.key === 'scope').options, ['only reports/', 'Something else (say)'])
  const r = json(on('fresh', L, 'kickoff', 'build', '--set', 'scope=only reports/'))
  assert.equal(r.kind, 'build'); assert.equal(r.asked.length, 7)
  const qs = JSON.parse(readFileSync(join(teamsDir, 'fresh', 'questions.json'), 'utf8'))
  assert.ok(qs.every((q) => q.kickoff === 'build' && q.options.length >= 2 && q.default && q.deadline)); assert.match(qs[1].q, /^Kickoff \(build\): In scope/); assert.ok(qs.every((q) => q.style === 'card' && q.q.length <= 80), 'kickoff questions are stored as cards')
  assert.equal(JSON.parse(readFileSync(join(teamsDir, 'fresh', 'team.json'), 'utf8')).kind, 'build')
  refused(on('fresh', L, 'kickoff', 'build'), /already open/)
  // still closed: asked is not answered
  refused(on('fresh', L, 'task', 'add', 'Sort the files'), /no answered scope round/)
  json(on('fresh', null, 'answer', r.asked[1], 'only reports/'))
  assert.equal(gate('fresh', 'lead', 'Edit', { file_path: join(w.home, 'src', 'a.js') }).code, 0)
  json(on('fresh', L, 'task', 'add', 'Sort the files'))
  // the prompt follows the gate: once open, a relead has no first-turn line
  const s = w.state(); s.terminals = s.terminals.filter((x) => x.address !== L); w.writeState(s)
  json(on('fresh', null, 'relead')); L = leadOf('fresh'); assert.doesNotMatch(promptOf(lastRun()), /Your first turn/); assert.match(promptOf(lastRun()), /--helper short --task "<board title>"/); assert.doesNotMatch(promptOf(lastRun()), /a full member needs --reason/) // T188: the refusal teaches it (team start without --helper)
})
await t('team kickoff --skip opens it with the person\'s words (logged); the system team is never held; a relead prompt is one line', () => {
  json(w.run(w.env, 'new', 'quick', '--goal', 'Fix one typo', '--cwd', w.home))
  const Q = leadOf('quick')
  assert.match(promptOf(lastRun()), /Your first turn: ask the scope round before any work/)
  refused(on('quick', Q, 'kickoff', '--skip', ''), /needs the person's words/)
  json(on('quick', Q, 'kickoff', '--skip', 'just fix the typo'))
  json(on('quick', Q, 'task', 'add', 'Fix typo'))
  const log = readFileSync(join(teamsDir, 'quick', 'log.jsonl'), 'utf8'); assert.match(log, /scope round skipped, the person said: just fix the typo/)
  json(w.run(w.env, 'new', 'sysy', '--goal', 'Self-heal', '--cwd', w.home, '--system'))
  assert.equal(gate('sysy', 'lead', 'Edit', { file_path: join(w.home, 'a.js') }).code, 0)
})

// ---- item 1: helpers over members ---------------------------------------------------------------------------------------------------------
await t('the lead starts a full member only with --reason (logged); a helper needs none; the person is never asked', () => {
  refused(on('fresh', L, 'start', 'big', 'long work', '--model', 'haiku', '--effort', 'low', '--task', 'Big'), /prefers short helpers over full members \(standing rule B2\).*--reason/)
  json(on('fresh', L, 'start', 'big', 'long work', '--model', 'haiku', '--effort', 'low', '--task', 'Big', '--reason', 'needs to stay for the week'))
  const st = readFileSync(join(teamsDir, 'fresh', 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.kind === 'start' && e.to === 'big').pop()
  assert.equal(st.reason, 'needs to stay for the week')
  json(on('fresh', L, 'start', 'h1', 'quick read', '--helper', 'short', '--model', 'haiku', '--effort', 'low', '--task', 'Quick read'))
  json(on('fresh', null, 'start', 'byperson', 'x', '--model', 'haiku', '--effort', 'low'))
})

// ---- item 1: the rules store -------------------------------------------------------------------------------------------------------------
await t('team rules: the lead adds only from a recorded ask; a member never; brief rules reach the lead and member prompts; list shows built-ins', () => {
  refused(on('fresh', L, 'rules', 'add', 'Answer in American English'), /--source A<n>/)
  refused(on('fresh', L, 'rules', 'add', 'Answer in American English', '--source', 'A9'), /no ask A9 on the record/)
  const a = json(on('fresh', L, 'request', 'add', 'Always American English in reports'))
  const r = json(on('fresh', L, 'rules', 'add', 'American English in reports', '--source', a.id))
  assert.equal(r.added, 'S1'); assert.match(r.rule, /\[team fresh, A1\]/)
  const big = w.state().terminals.find((x) => x.labels && x.labels['chatdeck.name'] === 'big').address
  refused(on('fresh', big, 'rules', 'add', 'x', '--source', a.id), /only the lead/)
  const list = on('fresh', L, 'rules'); assert.equal(list.status, 0); assert.match(list.stdout, /B1 .*push/); assert.match(list.stdout, /S1 .*American English/)
  json(on('fresh', L, 'start', 'h2', 'read more', '--helper', 'short', '--model', 'haiku', '--effort', 'low', '--task', 'More'))
  assert.match(promptOf(lastRun()), /The person's standing rules: S1 American English in reports/)
  // another team does not see a team rule; a global one (added by the person, no source needed) reaches everyone
  json(on('quick', null, 'start', 'q1', 'x', '--model', 'haiku', '--effort', 'low'))
  assert.doesNotMatch(promptOf(lastRun()), /standing rules/)
  const g = json(on('quick', null, 'rules', 'add', 'Same font on every artifact page', '--scope', 'global')); assert.match(g.rule, /\[global, you\]/)
  json(on('quick', null, 'start', 'q2', 'x', '--model', 'haiku', '--effort', 'low'))
  assert.match(promptOf(lastRun()), /The person's standing rules: S2 Same font on every artifact page/)
  // over the cap: cut, and the lead is told to consolidate
  const long = json(on('fresh', L, 'rules', 'add', 'x'.repeat(30) + ' ' + 'word '.repeat(120), '--source', a.id)); assert.match(long.consolidate, /over 600/)
  const s = w.state(); s.terminals = s.terminals.filter((x) => x.address !== L); w.writeState(s)
  json(on('fresh', null, 'relead'))
  const lp = promptOf(lastRun()), line = lp.split('\n').find((l) => l.startsWith('The person\'s standing rules'))
  assert.ok(line.length < 720, line.length); assert.match(line, /more: team rules list\) \(over 600 chars: ask the person to consolidate/)
  refused(on('fresh', leadOf('fresh'), 'rules', 'rm', 'B1', '--source', a.id), /built in/)
  json(on('fresh', leadOf('fresh'), 'rules', 'rm', 'S3', '--source', a.id))
})
await t('no rules: the prompts carry nothing extra', () => {
  writeFileSync(join(w.app, 'chatdeck-data', 'rules.json'), '[]')
  json(on('quick', null, 'start', 'q3', 'x', '--model', 'haiku', '--effort', 'low'))
  assert.doesNotMatch(promptOf(lastRun()), /standing rules/)
})

// ---- item 2: the repo's git author ---------------------------------------------------------------------------------------------------------
const repo = makeRepo(w, 'worker')
await t('a git-author rule is set in a new worktree\'s own config (not the main folder\'s); the gate refuses commits as anyone else', () => {
  const add = json(on('quick', null, 'rules', 'add', '--git-author', 'Ann Lee <ann@example.com>', '--repo', repo.repo)); assert.match(add.rule, /commits as Ann Lee <ann@example.com> \(enforced\)/)
  json(on('quick', null, 'start', 'wt1', 'fix', '--model', 'haiku', '--effort', 'low', '--worktree', '--cwd', repo.repo))
  const wt = join(repo.repo, '.claude', 'worktrees', 'wt1')
  const cfg = (dir, k) => spawnSync('git', ['-C', dir, 'config', k], { encoding: 'utf8' }).stdout.trim()
  assert.equal(cfg(wt, 'user.email'), 'ann@example.com'); assert.equal(cfg(wt, 'user.name'), 'Ann Lee')
  assert.notEqual(spawnSync('git', ['-C', repo.repo, 'config', '--local', 'user.email'], { encoding: 'utf8' }).stdout.trim(), 'ann@example.com', 'the main folder is unchanged')
  const ok = (c, cwd = wt) => gate('quick', 'lead', 'Bash', { command: c }, cwd)
  assert.equal(ok('git commit -m "fix"').code, 0)
  assert.equal(ok('git add -A && git commit -m "$(cat <<\'EOF\'\nfix --author=x\nEOF\n)"').code, 0)
  for (const c of ['git -c user.email=bob@example.com commit -m x', 'git commit --author="Bob <bob@example.com>" -m x', 'GIT_AUTHOR_EMAIL=bob@example.com git commit -m x', 'cd ' + wt + ' && git commit --author "Bob <bob@example.com>" -m x']) {
    const r = ok(c); assert.equal(r.code, 2, c); assert.match(r.err, /are made as Ann Lee <ann@example.com> \(standing rule S\d+, you\)/)
  }
  // the main folder has no such config: refused too (unless the session itself carries the author)
  const main = gate('quick', 'lead', 'Bash', { command: 'git commit -m x' }, repo.repo)
  if (spawnSync('git', ['-C', repo.repo, 'config', 'user.email'], { encoding: 'utf8' }).stdout.trim() !== 'ann@example.com') assert.equal(main.code, 2)
  assert.equal(G.runGate(['--team', 'quick', '--name', 'lead', '--reads-only'], { tool_name: 'Bash', tool_input: { command: 'git commit -m x' }, cwd: repo.repo }, { ...w.env, GIT_AUTHOR_NAME: 'Ann Lee', GIT_AUTHOR_EMAIL: 'ann@example.com' }, repo.repo).code, 0)
  // another repository has no rule
  assert.equal(gate('quick', 'lead', 'Bash', { command: 'git commit -m x' }, w.home).code, 0)
})

// ---- item 3: audit/scan teams ------------------------------------------------------------------------------------------------------------
await t('an audit team only reads external systems and downloads nothing until the person allows it ("allow all" never opens it)', () => {
  json(w.run(w.env, 'new', 'aud', '--goal', 'Audit the claims folder', '--cwd', w.home))
  const A = leadOf('aud')
  const k = json(on('aud', A, 'kickoff', 'audit')); assert.match(k.note, /read-only toward external systems/)
  const qs = JSON.parse(readFileSync(join(teamsDir, 'aud', 'questions.json'), 'utf8')); assert.equal(qs.find((q) => q.item === 'download').reversible, false)
  const g = (tool, ti) => gate('aud', 'lead', tool, ti).code
  json(on('aud', null, 'answer', k.asked[0], 'yes'))
  assert.equal(g('Bash', { command: 'curl -s https://api.example.com/x | jq .' }), 0)
  assert.equal(g('Bash', { command: 'curl -sO https://example.com/claim.pdf' }), 2)
  assert.equal(g('Bash', { command: 'wget https://example.com/claim.pdf' }), 2)
  assert.equal(g('Bash', { command: 'gh issue comment 4 -b "seen"' }), 2)
  assert.equal(g('mcp__clickup__clickup_get_task', {}), 0)
  assert.equal(g('mcp__clickup__clickup_create_task', {}), 2)
  assert.equal(g('mcp__drive__download_file', {}), 2)
  json(on('aud', null, 'decided', 'allow all'))
  assert.equal(g('Bash', { command: 'curl -sO https://example.com/claim.pdf' }), 2, 'allow all does not open downloads')
  json(on('aud', null, 'decided', 'allow download (the person said so)'))
  assert.equal(g('Bash', { command: 'curl -sO https://example.com/claim.pdf' }), 0)
  assert.equal(g('mcp__clickup__clickup_create_task', {}), 2, 'still read-only')
  // a build team is not held
  assert.equal(gate('fresh', 'lead', 'Bash', { command: 'curl -sO https://example.com/x' }).code, 0)
})
await t('auditRule and commitAuthorRule read the shell, not quoted text', () => {
  assert.equal(R.auditRule('Bash', { command: 'echo "curl -O x"' }), null)
  assert.equal(R.auditRule('Bash', { command: 'aws s3 cp s3://b/k ./k' }).kind, 'download')
  assert.equal(R.auditRule('Bash', { command: 'gh api repos/a/b/issues -f title=x' }).kind, 'external')
  assert.equal(R.auditRule('Bash', { command: 'gh api repos/a/b/issues' }), null)
  const ctx = { cwd: '/r', env: {}, expectFor: () => ({ id: 'S1', source: 'A1', author: { name: 'Ann', email: 'a@x' } }), configAuthor: () => ({ name: 'Ann', email: 'a@x' }) }
  assert.equal(R.commitAuthorRule('Bash', { command: 'git log --grep commit' }, ctx), null)
  assert.equal(R.commitAuthorRule('Bash', { command: 'echo "git commit --author=b@y"' }, ctx), null)
  assert.equal(R.commitAuthorRule('Bash', { command: 'git commit --author="B <b@y>"' }, ctx).kind, 'author')
})

// ---- item 9: live check before a UI task is done --------------------------------------------------------------------------------------------
await t('a ui request (by its words, or --tag) closes its tasks only after a passing live check for that task', () => {
  const lead = leadOf('fresh')
  const a = json(on('fresh', lead, 'request', 'add', 'The coord card is cut off at the bottom')); assert.deepEqual(a.tags, ['ui'])
  const plain = json(on('fresh', lead, 'request', 'add', 'Speed up the board read')); assert.equal(plain.tags, undefined)
  const dev = w.state().terminals.find((x) => x.labels && x.labels['chatdeck.name'] === 'big').address
  const t1 = json(on('fresh', lead, 'task', 'add', 'Fix the card', '--for', 'big', '--request', a.id)).id || JSON.parse(readFileSync(join(teamsDir, 'fresh', 'board.json'), 'utf8')).tasks.find((x) => x.title === 'Fix the card').id
  for (const x of JSON.parse(readFileSync(join(teamsDir, 'fresh', 'board.json'), 'utf8')).tasks.filter((x) => x.owner === 'big' && x.id !== t1)) json(on('fresh', null, 'task', 'remove', x.id))
  json(on('fresh', dev, 'task', 'take', t1))
  refused(on('fresh', dev, 'task', 'done', t1, 'fixed'), new RegExp('Not done: ' + t1 + ' is for ' + a.id + ', a UI request \\(tag ui\\), and no live check is on record for it.*team check team smoke'))
  spawnSync('node', [join(BIN, 'team.mjs'), 'check', '--', 'node', '-e', 'process.exit(0)', '--', 'unit.mjs', '--team', 'fresh'], { encoding: 'utf8', cwd: w.home, env: { ...w.env, HC_TERMINAL_ID: dev } })
  refused(on('fresh', dev, 'task', 'done', t1, 'fixed'), /no live check is on record/)
  spawnSync('node', [join(BIN, 'team.mjs'), 'check', '--', 'node', '-e', 'process.exit(1)', 'test-render.mjs', '--team', 'fresh'], { encoding: 'utf8', cwd: w.home, env: { ...w.env, HC_TERMINAL_ID: dev } })
  refused(on('fresh', dev, 'task', 'done', t1, 'fixed'), /its live check failed \(C\d+, exit 1\)/)
  spawnSync('node', [join(BIN, 'team.mjs'), 'check', '--', 'node', '-e', 'process.exit(0)', 'test-render.mjs', '--team', 'fresh'], { encoding: 'utf8', cwd: w.home, env: { ...w.env, HC_TERMINAL_ID: dev } })
  // a rework (sent back) needs a new live check: the one before it does not count
  { const f = join(teamsDir, 'fresh', 'board.json'), b = JSON.parse(readFileSync(f, 'utf8')), x = b.tasks.find((y) => y.id === t1); x.history.push({ t: new Date(Date.now() + 1000).toISOString(), by: 'lead', what: 'sent back: the card still clips' }); writeFileSync(f, JSON.stringify(b)) }
  refused(on('fresh', dev, 'task', 'done', t1, 'fixed'), /no live check is on record/)
  spawnSync('node', ['-e', 'setTimeout(() => {}, 1100)'])
  spawnSync('node', [join(BIN, 'team.mjs'), 'check', '--', 'node', '-e', 'process.exit(0)', 'test-render.mjs', '--team', 'fresh'], { encoding: 'utf8', cwd: w.home, env: { ...w.env, HC_TERMINAL_ID: dev } })
  json(on('fresh', dev, 'task', 'done', t1, 'fixed', '--no-questions'))
  // untagged by the lead (a member may not): no live check needed
  refused(on('fresh', dev, 'request', 'untag', a.id, 'ui'), /only the lead/)
  assert.deepEqual(json(on('fresh', lead, 'request', 'untag', a.id, 'ui')).tags, [])
  assert.deepEqual(json(on('fresh', lead, 'request', 'tag', plain.id, 'ui')).tags, ['ui'])
  assert.deepEqual(json(on('fresh', lead, 'request', 'add', 'Make the export faster', '--tag', 'ui')).tags, ['ui'])
})

// ---- A34 (T185 note): members never fetch or pull on their own -----------------------------------------------------------------------------
await t('the member gate refuses git fetch/pull/remote update (the lead is not held); team decided "allow fetch" opens it', () => {
  json(w.run(w.env, 'new', 'fet', '--goal', 'Fetch rule', '--cwd', w.home)); json(on('fet', null, 'kickoff', '--skip', 'test'))
  const m = (c) => gate('fet', 'dev', 'Bash', { command: c }, w.home, false)
  for (const c of ['git fetch', 'git fetch origin main', 'git -C /x pull --rebase', 'git remote update', 'git status && git pull']) { const r = m(c); assert.equal(r.code, 2, c); assert.match(r.err, /A member does not fetch or pull/, c) }
  for (const c of ['git log --grep fetch', 'git remote -v', 'echo "git fetch"']) assert.doesNotMatch(m(c).err, /does not fetch/, c)
  assert.equal(gate('fet', 'lead', 'Bash', { command: 'git fetch' }).code, 0)
  json(on('fet', null, 'decided', 'allow fetch'))
  assert.doesNotMatch(m('git fetch').err, /does not fetch/)
  json(on('fet', null, 'decided', 'allow all')); json(on('fet', null, 'decided', 'forbid fetch'))
  assert.match(m('git fetch').err, /does not fetch/)
})

console.log(passed + ' passed')
