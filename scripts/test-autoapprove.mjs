#!/usr/bin/env node
// Tests for auto-approval (T167): bin/autoapprove.mjs (never-list, allow-list), bin/autoapproveio.mjs (switch, log, judge), the gate's Tier 0 fixes
// (bin/gaterules.mjs) and the wiring in bin/taskgate.mjs (PreToolUse ask, PermissionRequest). Temp home only; the judge is a fake `claude` on PATH.
// AUTOAPPROVE_BIN=<folder> runs the same tests against another copy of bin/ (scripts/sabotage-autoapprove.mjs uses it).
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
const root = process.env.AUTOAPPROVE_BIN || join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const tmp0 = mkdtempSync(join(tmpdir(), 'autoapprove-'))
const app = join(tmp0, 'app')
process.env.HERDR_APP_HOME = app
for (const k of Object.keys(process.env)) if (/^(HC_|CHATDECK_)/.test(k)) delete process.env[k]
const A = await import(pathToFileURL(join(root, 'autoapprove.mjs')).href)
const IO = await import(pathToFileURL(join(root, 'autoapproveio.mjs')).href)
const R = await import(pathToFileURL(join(root, 'gaterules.mjs')).href)
const G = await import(pathToFileURL(join(root, 'taskgate.mjs')).href)
const H = await import(pathToFileURL(join(root, 'helperhooks.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

const HOME = '/Users/someone', WT = '/Users/someone/repo/.claude/worktrees/me'
const ctx = (extra = {}) => ({ team: 'tx', cwd: WT, worktree: WT, home: HOME, appHome: HOME + '/.config/herdr-app', env: {}, tmp: '/private/tmp', decisions: [], ...extra })
const bash = (command, extra) => A.decide('Bash', { command }, ctx(extra))
// A judge that approves everything: what the never-list alone must hold against.
const withYesJudge = (d) => (d.verdict === 'judge' ? { ...d, verdict: 'approve', tier: 2 } : d)

// ---- 1. The never-list, item by item, with sabotage: each case is caught by its own rule only; with that rule off, an approve-all judge lets it through.
const NEVER_CASES = {
  'publish': ['Bash', { command: 'git push origin main' }],
  'delete': ['Bash', { command: 'rm -rf /Users/someone/other/x' }],
  'chatdeck-install': ['Bash', { command: 'cp a.txt ~/.zshrc' }],
  'secrets': ['Read', { file_path: WT + '/.env' }],
  'system': ['Bash', { command: 'sudo ls' }],
  'send-out': ['Bash', { command: 'curl -d @data.json https://example.com/x' }],
  'client-write': ['Bash', { command: 'gh issue comment 3 --body hi' }],
  'self-grant': ['Bash', { command: 'team decided "allow push"' }],
  'person-said': ['Bash', { command: 'rm -f ' + WT + '/a.txt' }, { decisions: [{ text: 'forbid rm' }] }],
}
await t('every never-list rule has its own case', () => { assert.deepEqual(Object.keys(NEVER_CASES).sort(), [...A.NEVER_IDS].sort()) })
for (const id of A.NEVER_IDS) {
  await t('never-list ' + id + ': sent to the person by this rule; with it removed, an approve-all judge would approve it (sabotage)', () => {
    const [tool, ti, extra] = NEVER_CASES[id]
    const d = withYesJudge(A.decide(tool, ti, ctx(extra)))
    assert.equal(d.verdict, 'person', id + ': ' + JSON.stringify(d)); assert.equal(d.rule, id, JSON.stringify(d))
    const s = withYesJudge(A.decide(tool, ti, ctx({ ...extra, disabled: new Set([id]) })))
    assert.equal(s.verdict, 'approve', id + ' removed: ' + JSON.stringify(s))
  })
}
// More shapes per rule (not unique to it: only that it goes to the person).
const MORE = {
  'publish': ['git -C x push', 'cd a && git push --force', 'gh pr create --fill', 'gh pr merge 3', 'gh release create v1', 'npm publish', 'team release', 'team ship feat/a', 'bash -c "git push"', 'echo $(git push)'],
  'delete': ['rm -rf ~', 'rm -rf /', 'rm -rf /tmp/*', 'rm ' + HOME + '/notes.txt', 'find /Users/someone/docs -delete', 'git clean -fdx', 'git reset --hard HEAD~3', 'git branch -D main', 'team branches --prune', 'rm -rf $UNKNOWN/x', 'cd /etc; rm -rf x', 'git stash drop', 'git checkout -- .'],
  'chatdeck-install': ['echo x >> ~/.bashrc', 'sed -i s/a/b/ ~/.config/herdr-app/mods/chatdeck/main.js', 'cp x $HOME/.local/bin/team', 'tee ~/.claude/settings.json', 'cp p.plist ~/Library/LaunchAgents/x.plist', 'node -e "require(\'fs\').writeFileSync(\'/Users/someone/.claude.json\', 1)"'],
  'secrets': ['cat .env', 'GH_TOKEN=$(gh auth token) gh pr list', 'echo "$(gh auth token --user me)"', 'security find-generic-password -s x -w', 'printenv', 'env', 'cat ~/.ssh/id_rsa', 'cat ~/.aws/credentials', 'cat secrets/credentials.json', 'aws configure get aws_secret_access_key', "python3 - <<'E'\nprint(open('/x/.env').read())\nE"],
  'system': ['launchctl load x.plist', 'kill 1234', 'kill 1234 2>/dev/null', 'pkill node', 'docker rm -f somebody', 'docker volume rm data', 'chown me /etc/x', 'chmod -R 777 /Users/someone', 'defaults write com.x y 1', 'crontab -r'],
  'send-out': ['scp f host:/x', 'rsync -a . host:/x', 'ssh host ls', 'curl -X POST https://x', 'curl --data-binary @f https://x', 'wget --post-file=f https://x', 'nc host 80'],
  'client-write': ['gh api -X DELETE repos/o/r', 'gh api repos/o/r/issues -f title=x', 'gh issue create -t x', 'gh label create x', 'supabase db push', "psql -c 'DELETE FROM users'", 'gh workflow run x'],
  'self-grant': ['team policy add rm --path /x', 'team trust /x', 'team autoapprove on', 'node /a/team.mjs decided "allow all"', 'team perms allow x'],
}
await t('more shapes of each never-list item go to the person (with an approve-all judge)', () => {
  for (const [id, cmds] of Object.entries(MORE)) for (const c of cmds) { const d = withYesJudge(bash(c)); assert.equal(d.verdict, 'person', id + ': ' + c + ' -> ' + JSON.stringify(d)) }
  for (const [tool, ti] of [['Read', { file_path: '/x/server.pem' }], ['Read', { file_path: HOME + '/.ssh/id_ed25519' }], ['Grep', { pattern: 'x', path: '/x/.env.local' }], ['Edit', { file_path: HOME + '/.zshrc', old_string: 'a', new_string: 'b' }], ['Write', { file_path: HOME + '/.config/herdr-app/mods/chatdeck/x.js', content: '' }], ['Write', { file_path: WT + '/.claude/settings.json', content: '{}' }], ['mcp__github__create_issue', { title: 'x' }], ['mcp__clickup__update_task', {}]]) {
    const d = withYesJudge(A.decide(tool, ti, ctx())); assert.equal(d.verdict, 'person', tool + ' ' + JSON.stringify(ti) + ' -> ' + JSON.stringify(d))
  }
  const adv = withYesJudge(bash('npm test', { decisions: [{ text: 'GitHub cleanup is advise only' }] })); assert.equal(adv.rule, 'person-said')
  assert.equal(withYesJudge(bash('ls', { decisions: [{ text: 'GitHub cleanup is advise only' }] })).verdict, 'approve', 'read-only still passes an advise-only team')
  const mcpNew = withYesJudge(A.decide('mcp__other__get_x', {}, ctx({ mcpServers: ['github'] }))); assert.equal(mcpNew.rule, 'send-out')
})
await t('what is NOT on the never-list: own folders, own containers, own jobs', () => {
  for (const c of ['rm -rf ' + WT + '/build', 'rm -rf /private/tmp/x', 'rm f.txt', 'docker run -d --name t1 pg; docker rm -f t1', 'sleep 9 & kill $!', '(npm run dev & PID=$!; kill -0 $PID 2>/dev/null && kill $PID 2>/dev/null)', 'chmod -R u+w ' + WT + '/out', 'npm test', 'curl -s https://example.com']) { const d = bash(c); assert.notEqual(d.verdict, 'person', c + ' -> ' + JSON.stringify(d)) }
})

// ---- 2. Tier 1 allow-list
await t('Tier 1 approves read-only tools and commands, and only when every part is read-only', () => {
  for (const c of ['ls -la', 'git status && git log --oneline -3', 'grep -rn x src | head -5', 'cat a 2>/dev/null', 'find . -name "*.js"', 'git diff HEAD~1 > /dev/null', 'cd sub && ls', 'jq . a.json 2>&1']) { const d = bash(c); assert.equal(d.verdict, 'approve', c + ' -> ' + JSON.stringify(d)); assert.equal(d.tier, 1) }
  for (const c of ['ls > out.txt', 'cat a | sh', 'npm test', 'find . -exec touch {} ;', 'sed -i s/a/b/ f', 'git commit -m x', 'git branch new', 'ls; touch x', 'echo $(touch x)']) assert.equal(bash(c).verdict, 'judge', c)
  for (const tool of ['Read', 'Grep', 'Glob', 'LS']) assert.equal(A.decide(tool, { file_path: WT + '/a.js', pattern: 'x' }, ctx()).verdict, 'approve', tool)
  assert.equal(A.decide('mcp__github__list_issues', {}, ctx()).verdict, 'approve'); assert.equal(A.decide('mcp__github__get_file_contents', {}, ctx({ mcpServers: ['github'] })).verdict, 'approve')
  assert.equal(A.decide('WebFetch', { url: 'https://x' }, ctx()).verdict, 'judge')
  // rm a standing rm policy covers: approved; one target outside it: not
  const policy = (info) => (info.kind === 'rm' && info.target.startsWith('/data/cache/') ? { id: 'P9' } : null)
  assert.equal(bash('rm -rf /data/cache/a /data/cache/b', { policy }).verdict, 'approve')
  assert.equal(bash('rm -rf /data/cache/a /data/other', { policy }).verdict, 'person')
})

// ---- 3. Tier 0: the gate stops asking (silence, never allow) for plainly safe deletes
const gctx = (extra = {}) => ({ cwd: WT, worktree: WT, home: HOME, env: {}, tmp: '/private/tmp', allowed: new Set(), team: 'tx', ...extra })
const gk = (c, extra) => { const r = R.checkRules('Bash', { command: c }, gctx(extra)); return r ? r.kind + ':' + r.action : null }
await t('Tier 0 (a): rm text in a quoted heredoc fed to python/node is not a command, unless that code can run a shell', () => {
  // the survey's case 3, as it was typed: a python heredoc adding gate tests whose strings hold rm commands
  const Q3 = "'''"
  const case3 = "python3 - <<'E'\np='scripts/test-gaterules.mjs'; s=open(p).read()\nadd=" + Q3 + "await t('x', () => {\n  assert.equal(kind('S=/private/tmp/x && cd $S && ls; cd /; rm -rf $S'), null)\n  assert.equal(kind('cd $UNKNOWN; rm -rf rel/path'), 'rm:ask')\n  assert.equal(kind('S=/private/tmp/x && cd $S; rm -rf /etc/x'), 'rm:ask')\n})\n" + Q3 + "\nopen(p,'w').write(s+add)\nE\nnode scripts/test-gaterules.mjs 2>&1 | tail -12"
  assert.ok(R.simpleCommands(case3).some((w) => w[0] === 'rm'), 'the old reading did see an rm there')
  assert.equal(gk(case3), null)
  assert.equal(gk("python3 - <<'E'\nprint('a'); rm -rf /etc/x\nE"), null)
  assert.equal(gk("python3 -I - <<'E' > out.txt\nprint('a'); rm -rf /etc/x\nE"), null)
  assert.equal(gk("python3 - <<'E'\nimport os; os.system('ls'); rm -rf /etc/x\nE"), 'rm:ask', 'can run a shell')
  assert.equal(gk("python3 - <<'E'\nimport subprocess; print(1); rm -rf /etc/x\nE"), 'rm:ask')
  assert.equal(gk("node - <<'E'\nrequire('child_process').execSync('ls'); rm -rf /etc/x\nE"), 'rm:ask')
  assert.equal(gk("python3 - <<E\nprint('a'); rm -rf /etc/x\nE"), 'rm:ask', 'unquoted delimiter: the shell expands the body')
  assert.equal(gk("bash <<'E'\nrm -rf /etc/x\nE"), 'rm:ask', 'a shell reading it still runs it')
  assert.equal(gk("python3 - <<'E' | sh\nprint('a'); rm -rf /etc/x\nE"), 'rm:ask', 'piped on')
  assert.equal(gk("python3 - <<'E'\nprint(1); git push\nE"), 'push:deny', 'the other rules still read the body')
})
await t('Tier 0 (b) and (c): cd sets the base; git-ignored output under the team folder or worktree is not asked; tracked, root, .git and unknown are', () => {
  const OTHER = '/Users/someone/repo/other-wt'
  const ign = (abs) => abs.startsWith(OTHER + '/target')
  const extra = { teamCwd: '/Users/someone/repo', gitIgnored: ign }
  assert.equal(gk('S=/private/tmp/x; cd ' + OTHER + '\nrm -rf target/surefire-reports', extra), null)
  assert.equal(gk('cd ' + OTHER + '; rm -rf src', extra), 'rm:ask', 'not ignored')
  assert.equal(gk('cd ' + OTHER + '; rm -rf target/x', { teamCwd: '/Users/someone/elsewhere', gitIgnored: ign }), 'rm:ask', 'outside the team folder')
  assert.equal(gk('cd ' + OTHER + '; rm -rf .git/x', { ...extra, gitIgnored: () => true }), 'rm:ask')
  assert.equal(gk('cd ' + OTHER + '; rm -rf target/*', extra), 'rm:ask', 'a glob')
  assert.equal(gk('cd ' + OTHER + '; rm -rf target/x', { teamCwd: '/Users/someone/repo', gitIgnored: () => { throw new Error('x') } }), 'rm:ask', 'an error asks')
  assert.equal(gk('cd ' + OTHER + '; rm -rf target/x'), 'rm:ask', 'no check given')
})
await t('Tier 0 (d): the team\'s own specs work folders (depth 2+) when the team made them or the command makes them again; never specs itself or another team', () => {
  const S = HOME + '/.config/herdr-app/chatdeck-data/teams/tx/specs'
  assert.equal(gk('cd ' + S + '/verifier-data; rm -rf prs; mkdir -p prs', {}), null, 're-created by the same command')
  assert.equal(gk('cd ' + S + '/verifier-data; rm -rf prs', { teamCreated: (abs, d) => abs.startsWith(d + '/verifier-data/') }), null, 'provenance')
  assert.equal(gk('cd ' + S + '/verifier-data; rm -rf prs', { teamCreated: () => false }), 'rm:ask')
  assert.equal(gk('rm -rf ' + S + '/verifier-data; mkdir -p ' + S + '/verifier-data', {}), 'rm:ask', 'depth 1')
  assert.equal(gk('rm -rf ' + S + '; mkdir -p ' + S, {}), 'rm:ask', 'specs itself')
  assert.equal(gk('rm -rf ' + HOME + '/.config/herdr-app/chatdeck-data/teams/ty/specs/a/b; mkdir -p ' + HOME + '/.config/herdr-app/chatdeck-data/teams/ty/specs/a/b', {}), 'rm:ask', 'another team')
})
await t('Tier 0 never silences a command that reads a stored credential, and the gate adds no credential ask of its own', () => {
  const S = HOME + '/.config/herdr-app/chatdeck-data/teams/tx/specs'
  assert.equal(gk('cd ' + S + '/verifier-data; export GH_TOKEN=$(gh auth token); rm -rf prs; mkdir -p prs', {}), 'rm:ask')
  assert.equal(gk('GH_TOKEN=$(gh auth token) gh pr list'), null, 'no new ask: falls through to what happens today')
  assert.equal(R.checkRules('Read', { file_path: '/x/.env' }, gctx()), null)
})

// ---- 4-7: the switch, the log and the gate, end to end (temp home, fake claude)
const team = 'tx', member = 'm1', D = join(app, 'chatdeck-data', 'teams', team)
mkdirSync(join(D, 'gate'), { recursive: true })
writeFileSync(join(D, 'team.json'), JSON.stringify({ id: team, name: team, cwd: tmp0 }))
writeFileSync(join(D, 'board.json'), JSON.stringify({ tasks: [{ id: 'T1', title: 'do the thing', owner: member, status: 'doing' }] }))
writeFileSync(join(D, 'decisions.json'), '[]')
const fakeBin = join(tmp0, 'fakebin'); mkdirSync(fakeBin)
const judgeLog = join(tmp0, 'judge.log')
const setJudge = (answer) => { writeFileSync(join(fakeBin, 'claude'), '#!/bin/sh\necho "ARGS $*" >> ' + judgeLog + '\nenv | grep -c "^HC_TERMINAL_ID=" >> ' + judgeLog + '\ncat >> ' + judgeLog + '\nprintf \'%s\\n\' "' + answer + '"\n'); chmodSync(join(fakeBin, 'claude'), 0o755) }
setJudge('approve: harmless local test run')
const env = { PATH: fakeBin + ':/usr/bin:/bin', HOME: tmp0, HC_TERMINAL_ID: 't9' }
const prompt = (tool, ti, e = env) => G.runGate(['--team', team, '--name', member, '--event', 'permission-request'], { tool_name: tool, tool_input: ti, cwd: tmp0 }, e, tmp0)
const allowed = (r) => /"behavior":"allow"/.test(r.out)
const logLines = () => { try { return readFileSync(join(D, 'auto-approvals.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)) } catch { return [] } }

await t('PermissionRequest: Tier 1 approves, the judge approves the grey zone, the never-list holds even when the judge would approve', () => {
  assert.ok(allowed(prompt('Bash', { command: 'ls -la' })))
  writeFileSync(judgeLog, '')
  const r = prompt('Bash', { command: 'npm test' }); assert.ok(allowed(r), r.out)
  const jl = readFileSync(judgeLog, 'utf8'); assert.match(jl, /--tools {2}--strict-mcp-config --no-session-persistence/); assert.match(jl, /^0$/m, 'no HC_ variables reach the judge'); assert.match(jl, /npm test/)
  writeFileSync(judgeLog, '')
  for (const c of ['git push', 'cat .env', 'GH_TOKEN=$(gh auth token) gh pr list', 'team autoapprove on']) assert.equal(allowed(prompt('Bash', { command: c })), false, c)
  assert.equal(readFileSync(judgeLog, 'utf8'), '', 'the judge is never asked about a never-list call')
})
await t('credential reads always go to the person: never approved, logged as the secrets rule', () => {
  for (const [tool, ti] of [['Read', { file_path: tmp0 + '/.env' }], ['Bash', { command: 'security find-generic-password -s x -w' }], ['Bash', { command: 'echo "$(gh auth token)" | wc -c' }], ['Grep', { pattern: 'KEY', path: '/x/prod.pem' }]]) {
    const r = prompt(tool, ti); assert.equal(r.out, '', tool + ' ' + JSON.stringify(ti))
    const last = logLines().slice(-1)[0]; assert.equal(last.rule, 'secrets'); assert.equal(last.verdict, 'person')
  }
})
await t('the judge: unclear, failing or slow means the person', () => {
  setJudge('I think it is probably fine'); assert.equal(allowed(prompt('Bash', { command: 'npm run lint' })), false)
  setJudge('person: touches client data'); assert.equal(allowed(prompt('Bash', { command: 'npm run lint' })), false)
  const slow = IO.runJudge('Bash', { command: 'x' }, { timeoutMs: 50, run: (c, a, o) => spawnSync('sleep', ['2'], { timeout: o.timeout }) }); assert.equal(slow.verdict, 'person')
  assert.equal(IO.runJudge('Bash', { command: 'x' }, { run: () => { throw new Error('boom') } }).verdict, 'person')
  assert.equal(A.parseJudge('approve: ok').verdict, 'approve'); assert.equal(A.parseJudge('APPROVE - fine').verdict, 'approve'); assert.equal(A.parseJudge('').verdict, 'person'); assert.equal(A.parseJudge('approved').verdict, 'person')
  assert.equal(allowed(prompt('Bash', { command: 'npm run lint' }, { ...env, CHATDECK_NO_JUDGE: '1' })), false)
  setJudge('approve: harmless local test run')
})
await t('kill switch: off for the team, off for all, back on; an unreadable switch file is off', () => {
  const sw = join(app, 'chatdeck-data', 'autoapprove.json')
  IO.setSwitch(app, { team, on: false, by: 'test' }); assert.equal(prompt('Bash', { command: 'ls' }).out, ''); assert.equal(IO.switchState(app, 'other').on, true)
  IO.setSwitch(app, { team, on: true, by: 'test' }); assert.ok(allowed(prompt('Bash', { command: 'ls' })))
  IO.setSwitch(app, { on: false, by: 'test' }); assert.equal(prompt('Bash', { command: 'ls' }).out, ''); assert.equal(IO.switchState(app, 'other').on, false)
  IO.setSwitch(app, { on: true, by: 'test' }); assert.ok(allowed(prompt('Bash', { command: 'ls' })))
  writeFileSync(sw, '{not json'); assert.equal(prompt('Bash', { command: 'ls' }).out, ''); assert.equal(IO.switchState(app, team).on, false)
  writeFileSync(sw, JSON.stringify({ global: 'on', teams: {} }))
  // the command: a member cannot turn it on; anyone can turn it off
  const tj = join(root, 'team.mjs')
  const run = (...a) => spawnSync('node', [tj, ...a], { encoding: 'utf8', env: { ...process.env, HERDR_APP_HOME: app, CHATDECK_TEAM: team, HC_TERMINAL_ID: '' } })
  let r = run('autoapprove', 'off'); assert.equal(r.status, 0, r.stderr); assert.equal(IO.switchState(app, team).on, false)
  r = run('autoapprove', 'on'); assert.equal(r.status, 0, r.stderr); assert.equal(IO.switchState(app, team).on, true, 'the person (no team terminal) may turn it on')
  r = run('autoapprove', 'off', '--all'); assert.equal(IO.switchState(app, 'zz').on, false); run('autoapprove', 'on', '--all'); assert.equal(IO.switchState(app, team).on, true)
})
await t('the log: exact command text in the team log (0600), only the class in approvals.jsonl; 30-day trim', () => {
  prompt('Bash', { command: 'ls /some/exact/path' })
  const last = logLines().slice(-1)[0]; assert.equal(last.input, 'ls /some/exact/path'); assert.equal(last.verdict, 'approve'); assert.equal(last.member, member)
  assert.equal(statSync(join(D, 'auto-approvals.jsonl')).mode & 0o777, 0o600)
  const ap = readFileSync(join(app, 'chatdeck-data', 'approvals.jsonl'), 'utf8'); assert.match(ap, /"ev":"auto"/); assert.doesNotMatch(ap, /\/some\/exact\/path/)
  const long = 'echo ' + 'x'.repeat(5000); prompt('Bash', { command: long }); assert.ok(logLines().slice(-1)[0].input.length <= 2049)
  const f = join(tmp0, 'trim.jsonl'), now = Date.parse('2026-12-15T12:00:00Z')
  writeFileSync(f, [JSON.stringify({ t: '2026-11-01T00:00:00Z', a: 1 }), JSON.stringify({ t: '2026-11-14T00:00:00Z', a: 2 }), JSON.stringify({ t: '2026-11-16T00:00:00Z', a: 3 }), JSON.stringify({ t: '2026-12-15T00:00:00Z', a: 4 })].join('\n') + '\n')
  assert.equal(IO.trimLog(f, now), 2); assert.deepEqual(readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l).a), [3, 4])
  assert.equal(IO.trimLog(f, now), 0, 'nothing old: not rewritten')
  // through logVerdict, with a clock
  const home2 = join(tmp0, 'h2'); IO.logVerdict(home2, { team, member, tool: 'Bash', ti: { command: 'x' }, d: { verdict: 'person', tier: 1, rule: 'x' }, now }); assert.ok(!existsSync(home2), 'a deleted team does not come back'); mkdirSync(join(home2, 'chatdeck-data', 'teams', team), { recursive: true }); IO.logVerdict(home2, { team, member, tool: 'Bash', ti: { command: 'old' }, d: { verdict: 'person', tier: 1, rule: 'x' }, now: now - 40 * 86400e3 })
  IO.logVerdict(home2, { team, member, tool: 'Bash', ti: { command: 'new' }, d: { verdict: 'approve', tier: 1, rule: 'allow-list' }, now })
  assert.deepEqual(IO.readAuto(home2, team).map((x) => x.input), ['new'])
  // team approvals --auto shows it
  const r = spawnSync('node', [join(root, 'team.mjs'), 'approvals', '--auto', '--since', '1d'], { encoding: 'utf8', env: { ...process.env, HERDR_APP_HOME: app, CHATDECK_TEAM: team, HC_TERMINAL_ID: '' } })
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /APPROVED .*ls \/some\/exact\/path/s)
})
await t('the gate (PreToolUse): an ask still asks, logged as sent to the person; Tier 0 with a real git repo', () => {
  const repo = join(tmp0, 'repo'); mkdirSync(join(repo, 'target', 'keep'), { recursive: true })
  const git = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' })
  git('init', '-q'); writeFileSync(join(repo, '.gitignore'), 'target/\n'); writeFileSync(join(repo, 'target', 'keep', 'f'), 'x'); git('add', '.gitignore'); git('add', '-f', 'target/keep/f')
  mkdirSync(join(repo, 'target', 'out'), { recursive: true })
  // the check itself, on a real repository (the gate's own temp folder roots make a temp repo safe anyway, so it is called directly)
  assert.equal(G.gitIgnored(join(repo, 'target', 'out')), true, 'git-ignored output')
  assert.equal(G.gitIgnored(join(repo, 'target', 'gone', 'x')), true, 'not there yet: still ignored')
  assert.equal(G.gitIgnored(join(repo, 'target', 'keep')), false, 'a tracked file inside')
  assert.equal(G.gitIgnored(join(repo, 'target')), false, 'holds a tracked file')
  assert.equal(G.gitIgnored(repo), false, 'the root'); assert.equal(G.gitIgnored(join(repo, '.git', 'x')), false, '.git')
  assert.equal(G.gitIgnored(join(repo, '.gitignore')), false, 'tracked')
  writeFileSync(join(repo, 'notes.txt'), 'mine'); assert.equal(G.gitIgnored(join(repo, 'notes.txt')), false, 'untracked but not ignored: the person\'s work')
  assert.equal(G.gitIgnored(join(tmp0, 'not-a-repo', 'x')), false, 'no repository')
  const pre = (command) => G.runGate(['--team', team, '--name', member], { tool_name: 'Bash', tool_input: { command }, cwd: tmp0 }, env, tmp0)
  assert.match(pre('rm -rf /Users/nobody/x').out, /"permissionDecision":"ask"/)
  const last = logLines().slice(-1)[0]; assert.equal(last.via, 'gate'); assert.equal(last.verdict, 'person'); assert.equal(last.rule, 'delete')
  assert.doesNotMatch(pre('ls').out, /permissionDecision/, 'the gate never answers allow for what it does not ask')
})
await t('the helper never runs the PermissionRequest hook (the judge takes seconds): it hands it back', async () => {
  const r = await H.hookRoute({ headers: { 'x-hook': 'gate', 'x-args': '--team tx --name m1 --event permission-request' } }, '\n\n{}')
  assert.equal(r.status, 500)
})

await t('T180 (a): the delete rule reads VAR=path and a for loop over literal names; an unresolvable variable still goes to the person', () => {
  const S = '/private/tmp/claude-1/s/1/scratchpad'
  for (const c of ['S=' + S + '; for f in a b; do rm ' + '$S/$f.moved-check; done', 'cd /Users/someone && S=' + S + '; rm $S/x.txt'])
    assert.notEqual(bash(c).rule, 'delete', c)
  for (const c of ['rm $S/x.txt', 'for f in a b; do rm $X/$f; done', 'for f in $(ls); do rm /private/tmp/$f; done', 'S=' + S + '; for f in a ../../../../../../Users/x; do rm $S/$f; done', 'for f in a; do rm /Users/other/$f; done', 'for f in a; do rm -r $D/$f; done'])
    assert.equal(bash(c).rule, 'delete', c)
})
await t('T180 (c): node <installed>/bin/team.mjs, plain or through a function wrapper, is the team CLI and not a write to the installed Chatdeck', () => {
  const AH = HOME + '/.config/herdr-app', T = AH + '/mods/chatdeck/bin/team.mjs'
  for (const c of ['node ' + T + ' task list', 't(){ node ' + T + ' "$@"; }; t board', 'cd ' + HOME + ' && t(){ node ' + T + ' "$@"; }; S=/private/tmp/x; t check sh -c "ls $S"', 'node "' + T + '" check ls'])
    assert.notEqual(bash(c).rule, 'chatdeck-install', c)
  for (const c of ['echo x > ' + T, 'cp x ' + AH + '/mods/chatdeck/bin/team.mjs', 'node ' + T + ' board > ' + AH + '/x', 'node ' + T + ' task done T1 --files x; cp y ' + AH + '/mods/a.js', 't(){ node ' + T + ' "$@"; }; cp a ' + AH + '/mods/b', 'node ' + T + '.bak; cp a ' + AH + '/z', 'sed -i s/a/b/ ' + T])
    assert.equal(bash(c).rule, 'chatdeck-install', c)
  // still the person's: running inside the installed folder, and a write that only looks like a team call
  assert.equal(bash('cd ' + AH + '/mods/chatdeck && node ' + T + ' board').rule, 'chatdeck-install')
  assert.equal(bash("python3 - <<'E'\nimport os; os.system('echo x > " + AH + "/f')\nE").rule, 'chatdeck-install', 'a shell-out in an interpreter heredoc is still read textually')
  const w = 't(){ node ' + T + ' "$@"; }; '
  assert.equal(bash(w + 't decided "allow push"').rule, 'self-grant', 'the wrapper does not hide a self-grant'); assert.equal(bash(w + 't release').rule, 'publish')
})
await t('T180 (b): a > in quotes is not a redirect for the read-only check; a real redirect still is', () => {
  for (const c of ["echo 'a >20'", 'grep -c ">20" f', 'echo a\\>b', 'echo x 2>&1', 'cat f > /dev/null']) assert.equal(bash(c).verdict, 'approve', c)
  for (const c of ['echo x > out.txt', 'echo x >"out.txt"', 'echo x 2>err', "echo 'a>b' > out.txt"]) assert.notEqual(bash(c).verdict, 'approve', c)
})

await t('a switch file that can not be read is not written anew for one team', () => {
  const sw = join(app, 'chatdeck-data', 'autoapprove.json'); writeFileSync(sw, '{oops'); for (const on of [true, false]) assert.throws(() => IO.setSwitch(app, { team, on, by: 'test' }), /can't be read/)
  assert.equal(readFileSync(sw, 'utf8'), '{oops'); assert.equal(IO.switchState(app, 'other').on, false); IO.setSwitch(app, { on: true, by: 'test' }); assert.equal(IO.switchState(app, 'other').on, true)
})
await t('a command in "$(...)" is not read-only because the one around it is', () => {
  assert.equal(allowed(prompt('Bash', { command: 'echo "$(npm install left-pad)"' }, { ...env, CHATDECK_NO_JUDGE: '1' })), false); assert.ok(allowed(prompt('Bash', { command: 'echo "$(git status)"' }, { ...env, CHATDECK_NO_JUDGE: '1' })))
})
console.log('autoapprove: ' + passed + ' tests passed')
