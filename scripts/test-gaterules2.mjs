#!/usr/bin/env node
// The gate's rules on more ways to write the same thing (bin/gaterules.mjs, autoapprove.mjs): only strings are judged, nothing is run.
// Each part has what must be refused and the ordinary commands next to it that must pass.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import * as R from '../mods/chatdeck/bin/gaterules.mjs'
import * as A from '../mods/chatdeck/bin/autoapprove.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const H = '/home/p', ctx = { home: H, cwd: '/w/repo', worktree: '/w/repo', tmp: '/tmp', env: { TMPDIR: '/tmp' }, allowed: new Set() }
const kind = (command, tool = 'Bash', c = ctx) => (R.checkRules(tool, { command }, c) || {}).kind || null
const each = (f, want, list) => { for (const c of list) assert.equal(f(c), want, c) }
const audit = (command) => (R.auditRule('Bash', { command }) || {}).kind || null, mcp = (n, ti = {}) => (R.auditRule('mcp__s__' + n, ti) || {}).kind || null
const ro = (command) => Boolean(R.readOnlyRule('Bash', { command }, { cwd: '/w/repo', home: H, allow: ['/tmp'], tmp: '/tmp', env: ctx.env }))
const auto = (command) => A.decide('Bash', { command }, { ...ctx, decisions: [] }).verdict

await t('a one-time permission is one in every way it is written; a word later in the note is not', () => {
  const p = (x) => { const d = R.parseDecision(x); return d.kinds.join() + (d.once ? ' once' : '') }
  each(p, 'push once', ['allow push once', 'allow push (once)', 'allow push, once', 'allow push just once', 'allow push only once (0.1.23)', 'allow push -- once']); each(p, 'push', ['allow push', 'allow push (the person said so once more)', 'allow push -- after the review', 'forbid push -- once used by ann'])
  assert.equal(R.parseDecision('allow push (once) release 0.1.23').note, 'release 0.1.23')
})
await t('an unquoted $( ) is part of its word, and what it runs is still read', () => {
  assert.deepEqual(R.simpleCommands('cp $(ls a) b/$(date)/c'), [['cp', '$(ls a)', 'b/$(date)/c'], ['ls', 'a'], ['date']]); assert.deepEqual(R.simpleCommands('git log $(git merge-base a b)..HEAD')[0], ['git', 'log', '$(git merge-base a b)..HEAD'])
  each(kind, 'push', ['x=$(git push)', 'echo $(git push) done', 'echo $(cd a; git push)', 'ls $(echo "$(git push)")', "echo $(cat <<'E'\ngit push\nE\n)"]); assert.equal(kind('cp $(ls a) ~/.local/bin'), 'install'); assert.equal(kind('X=$(cd /tmp/a; pwd); rm -rf data', 'Bash', ctx), null)
  assert.equal(auto('git log $(git merge-base a b)..HEAD'), 'approve'); assert.notEqual(auto('echo $(npm test)'), 'approve'); assert.notEqual(auto('$(cat cmd)'), 'approve')
})
await t('rm -rf of a pattern or $(pwd) in the own folder passes; a bare * and patterns in the temp folder ask', () => {
  each(kind, null, ['rm -rf dist*', 'rm -rf *.egg-info', 'rm -rf "$PWD/dist"', 'rm -rf $(pwd)/dist', 'rm -rf build/*', 'rm -rf dist node_modules']); each(kind, 'rm', ['rm -rf *', 'rm -rf .*', 'rm -rf ?', 'rm -rf /tmp/*', 'rm -rf /tmp/abc*', 'rm -rf ../dist*', 'rm -rf /etc/x*', 'cd .. && rm -rf dist*'])
  assert.equal(kind('rm -rf claude*', 'Bash', { ...ctx, cwd: '/tmp', worktree: undefined }), 'rm', 'the session works in the temp folder itself'); assert.equal(kind('rm -rf x', 'Bash', { ...ctx, cwd: undefined, worktree: undefined }), 'rm')
  assert.notEqual(A.decide('Bash', { command: 'rm dist*' }, { ...ctx, decisions: [] }).rule, 'delete'); assert.equal(A.decide('Bash', { command: 'rm *' }, { ...ctx, decisions: [] }).rule, 'delete'); assert.equal(A.decide('Bash', { command: 'rm /tmp/a*' }, { ...ctx, decisions: [] }).rule, 'delete')
})
await t('the install: downloads, unpacking, in-place edits and git in it are writes; reading and copying out are not', () => {
  each(kind, 'install', ['curl -fsSL https://x.y/t -o ~/.local/bin/t', 'curl -sSLo ~/.local/bin/t https://x.y', 'curl -O --output-dir ~/.local/bin https://x.y/t', 'wget -O ~/.local/bin/t https://x.y', 'wget -P ~/.local/bin https://x.y/t', 'tar -xf a.tar -C ~/.config/herdr-app/mods', 'tar xzf a.tgz -C ~/.local/bin', 'curl -s https://x.y | tar -xz -C ~/.local/bin', 'unzip a.zip -d ~/.config/herdr-app/mods', 'dd if=a of=~/.local/bin/t',
    'perl -pi -e s/a/b/ ~/.local/bin/t', 'sed -i --expression=s/a/b/ ~/.local/bin/t', 'sed -Ei s/a/b/ ~/.local/bin/t', 'sed --in-place=.bak s/a/b/ ~/.local/bin/t', 'git -C ~/.config/herdr-app/mods/x pull', 'cd ~/.config/herdr-app/mods/x && git pull', 'git clone https://x.y/a ~/.config/herdr-app/mods/a'])
  each(kind, null, ['curl -s https://x.y -o t', 'tar -cf /tmp/b.tar -C ~/.config/herdr-app mods', 'tar -tf a.tar -C ~/.local/bin', 'unzip -l ~/.config/herdr-app/a.zip', 'dd if=~/.local/bin/t of=/tmp/t', 'sed -n 1,5p ~/.local/bin/t', "sed -i 's#x#~/.local/bin#' f", 'perl -Mstrict -ne print ~/.local/bin/t', 'git -C ~/.config/herdr-app/mods/x log', 'git -C ~/.config/herdr-app/mods/x stash list', 'git clone ~/.config/herdr-app/mods/x', 'git clone ~/.config/herdr-app/mods/x /tmp/x'])
})
await t('PowerShell: copying out of the install passes, writing to it does not, with the paths as they are written there', () => {
  const ps = (c) => kind(c, 'PowerShell'); each(ps, null, ['Copy-Item ~/.config/herdr-app/keys.json .', 'Copy-Item -Destination . -Path ~/.config/herdr-app/keys.json', 'Get-Content ~/.config/herdr-app/keys.json'])
  each(ps, 'install', ['Copy-Item a ~/.local/bin/t', 'Copy-Item -Destination ~/.local/bin/t -Path a', 'copy a ~/.local/bin/t', 'New-Item -ItemType File ~/.local/bin/t', 'Move-Item ~/.local/bin/t .', 'Set-Content ~/.local/bin/t x'])
  const W = 'C:\\Users\\me'; for (const x of ['~\\a\\b', '$HOME\\a\\b', '${HOME}\\a\\b', '$env:USERPROFILE\\a\\b']) assert.equal(R.expand(x, W), W + '\\a\\b', x)
  assert.equal(R.expand('$env:HERDR_APP_HOME\\mods', W, { HERDR_APP_HOME: 'D:\\h' }), 'D:\\h\\mods'); assert.equal(R.expand('/c/Users/me', W, {}, true), 'C://Users/me'); assert.equal(R.expand('/c/Users/me', W, {}, false), '/c/Users/me'); assert.equal(R.expand('/code/x', W, {}, true), '/code/x'); assert.equal(R.expand('~other/x', W), '~other/x'); assert.equal(R.expand('$HOMEDIR/x', W), '$HOMEDIR/x')
})
await t('an audit team: sending and saving are seen in every spelling of curl, wget, gh, aws and gsutil', () => {
  each(audit, 'external', ['curl -sd a=b https://x.y', 'curl -sSd a=1 https://x.y', 'curl -sT f https://x.y', 'curl -sF a=b https://x.y', "curl --json '{}' https://x.y", 'curl --form a=b https://x.y', 'curl -XPOST https://x.y', 'curl -G -T f https://x.y', 'wget --post-data=a https://x.y -O -', 'gh api -XDELETE repos/a/b', 'gh api --method=DELETE repos/a/b', 'gh api repos/a/b/issues --field=title=x', 'gh api repos/a/b/issues -ftitle=x', "gh api graphql -f query='mutation{x}'", 'gh repo create x', 'gh repo delete a/b --yes', 'gh workflow run ci.yml', 'gh run cancel 3', 'gh run rerun 3', 'gsutil rm gs://b/a', 'gsutil -m cp a gs://b', 'aws s3 rm s3://b/a', 'aws s3 cp a s3://b/a --acl private', 'aws s3 cp --acl private a s3://b/a', 'scp f host:/tmp'])
  each(audit, 'download', ['curl -ofile https://x.y', 'curl -sSLofile https://x.y', 'curl -sOJ https://x.y', 'curl -s https://x.y | tee f', 'curl https://x.y>f', 'wget https://x.y', 'wget -qO- https://x.y > f', 'gsutil -m cp gs://b/a .', 'aws --profile p s3 cp s3://b/a .', 'aws s3 cp s3://b/a . --region eu', 'scp host:f C:/tmp/f', 'scp host:f .'])
  each(audit, null, ['curl -s https://x.y', 'curl -sS -H "X: -d" https://x.y | jq .', 'curl -G -d q=x https://x.y', 'curl -sG --data-urlencode "q=a b" https://x.y', 'curl -s -o /dev/null -w "%{http_code}" https://x.y', 'curl -s https://x.y | tee /dev/null | wc', 'ls | tee f; curl -s https://x.y', 'wget -qO- https://x.y', 'wget -q -O - https://x.y | head', 'wget --spider https://x.y', 'gh api repos/a/b', 'gh api -X GET search/issues -f q=x', "gh api graphql -f query='query{viewer{login}}'", 'gh repo view a/b', 'gh run view 3 --log', 'gh workflow list', 'aws s3 ls s3://b', 'aws --profile p s3 ls', 'aws s3 cp s3://b/a -', 'gsutil ls gs://b', 'gsutil cp gs://b/a - | head', 'scp a C:/tmp/f'])
})
await t('an audit team: MCP tools that do something are refused; the ones that ask pass, also run_ and execute_ ones', () => {
  each(mcp, 'external', ['save_issue', 'save_comment', 'push_files', 'fork_repository', 'run_workflow', 'trigger_workflow', 'apply_migration', 'deploy_edge_function', 'start_timer', 's_start_timer', 'complete_task', 'enable_x', 'log_time', 'tag_task'])
  each(mcp, null, ['get_issue', 'list_deploys', 'get_deploy', 'get_push_status', 'list_forks', 'run_report', 'run_query', 'performance_start_trace', 'log_search', 'take_snapshot', 'workflow_run_details'])
  const sql = (query) => mcp('execute_sql', { query }); each(sql, null, ['select 1', '-- users\nSELECT * FROM update_log', 'with a as (select 1) select * from a', "select 'delete from x'", 'show create table x']); each(sql, 'external', ['delete from x', 'with a as (delete from x returning 1) select * from a', 'select 1; drop table x', 'update x set a = 1', 'vacuum']); assert.equal(mcp('run_search', { query: 'delete from the list' }), null)
})
await t('read-only: trying out changes nothing, and in-place edits are seen in every spelling', () => {
  each(ro, false, ['git clean -n', 'git clean -ndx', 'git add -n .', 'git add --dry-run .', 'git apply --check p.diff', 'git apply --stat p.diff', 'git commit --dry-run', 'git rm -n f', "perl -Mstrict -ne 'print' f", 'perl -MList::Util=sum -e 1', 'sed -i s/a/b/ /tmp/f', 'sed -i --expression=s/a/b/ /tmp/f']); each(ro, true, ['git clean -fd', 'git add .', 'git apply p.diff', 'git apply --stat --apply p.diff', 'git commit -n -m x', 'sed -i --expression=s/a/b/ f', 'sed --in-place=.bak s/a/b/ f', 'perl -pi -e s/a/b/ f'])
})
await t('git log -S over every branch: a path without -- counts, a branch, a version or an option\'s value does not', () => {
  const p = (command) => Boolean(R.pickaxeAllRule('Bash', { command })); each(p, false, ['git log --all -Sfoo src/a.js', 'git log --all -S foo src/', 'git log --all -S foo ./src', 'git log --all -Sfoo -- src']); each(p, true, ['git log --all -Sfoo', 'git log --all -S foo.js', 'git log --all -Sfoo --since 2.weeks', 'git log --all -Sfoo origin/main', 'git log --all -Sfoo v1.2', 'git log --all -Sfoo a..b.c'])
})
await t('the lead: the whole suite is delegated, one test file is a look', () => {
  const h = (c) => (R.leadHeavy(c) || {}).kind || null; each(h, 'tests', ['node scripts/run-tests.mjs', 'node scripts/run-tests.mjs --jobs 2', 'node scripts/run-tests.mjs > out.txt', 'node scripts/run-tests.mjs coord search', 'team test a b', 'python -m pytest', 'python3 -m pytest tests', 'node --test', 'node --test tests/', 'node --test a.mjs b.mjs', "node --test 'tests/*.mjs'"]); assert.equal(h('git --no-pager -C x merge y'), 'merge'); assert.equal(h('git -c a=b --no-pager rebase y'), 'merge'); assert.equal(h('make'), 'build'); assert.equal(h('make all'), 'build')
  each(h, null, ['node scripts/run-tests.mjs coord', 'node scripts/run-tests.mjs coord > out.txt 2>&1', 'node --check scripts/run-tests.mjs', 'cat scripts/run-tests.mjs', 'team test scripts/test-a.mjs', 'team test a > out.txt', 'python -m pytest tests/test_a.py', 'python -m http.server', 'node --test tests/a.mjs', 'make -n', 'make --dry-run all', 'git --no-pager log'])
})
await t('printing the environment is refused behind any wrapper; running something with it is not', () => {
  const k = (command) => Boolean(R.keyRule('Bash', { command })); each(k, true, ['timeout 5 env', 'timeout 5 printenv', 'sudo -u x printenv', 'nice -n 5 env', 'if env; then ls; fi', 'env -u A env']); each(k, false, ['timeout 5 env A=1 node a.js', 'command -v printenv', 'env -u FOO node a.js', 'timeout 5 npm test', 'which env'])
})
await t('the author a line exports is the author of its commit, also through a variable', () => {
  const c = (command) => Boolean(R.commitAuthorRule('Bash', { command }, { cwd: '/w/repo', env: {}, home: H, expectFor: () => ({ id: 'S1', source: 'A1', author: { name: 'P Q', email: 'p@x' } }), configAuthor: () => ({ name: 'Q', email: 'q@x' }) }))
  each(c, false, ['export GIT_AUTHOR_NAME="P Q" GIT_AUTHOR_EMAIL=p@x; git commit -m x', 'export GIT_AUTHOR_NAME="P Q"\nexport GIT_AUTHOR_EMAIL=p@x\ngit commit -m x', 'E=p@x; GIT_AUTHOR_NAME="P Q" GIT_AUTHOR_EMAIL=$E git commit -m x']); each(c, true, ['git commit -m x', 'export GIT_AUTHOR_NAME=Z GIT_AUTHOR_EMAIL=p@x; git commit -m x', 'export A=1; git commit -m x'])
})
await t('files added by name from another command count as all of them', () => { assert.deepEqual(R.commitCalls('git ls-files -o | xargs git add; git commit -m x', '/w')[0].add, [':/']); assert.equal(R.commitCalls('ls | xargs cat; git commit -m x', '/w')[0].add, undefined) })
await t('auto-approve: gh writes in every spelling go to the person, file -C writes', () => {
  const r = (command) => A.decide('Bash', { command }, { ...ctx, decisions: [] }).rule; each(r, 'client-write', ['gh api -XDELETE repos/a/b', 'gh api repos/a/b -ftitle=x', 'gh api --method=PATCH repos/a/b', "gh api graphql -f query='mutation{x}'", 'gh issue create']); each(r, null, ['gh api repos/a/b', "gh api graphql -f query='query{x}'"])
  assert.notEqual(auto('file -C -m x'), 'approve'); assert.equal(auto('file a.png'), 'approve')
})
await t('what stands behind a $( ) is judged; what comes out of one is no known option', () => {
  for (const p of ['env $(cat .env | xargs) ', 'env -i $(cat .env) ', 'env A=1 `cat .env` ', 'sudo $(cat o) ', 'time $(x) ', '$(x) ']) { assert.equal(kind(p + 'git push'), 'push', p); assert.equal(kind(p + 'rm -rf /etc/x'), 'rm', p); assert.equal(kind(p + 'cp a ~/.local/bin/t'), 'install', p); assert.equal(kind(p + 'npm run dev'), null, p) }
  assert.equal(R.commitCalls('env $(cat .env | xargs) git commit -m x', '/w/repo').length, 1); assert.ok(ro('env $(cat .env) sed -i s/a/b/ f')); assert.ok(R.leadHeavy('env $(cat .env | xargs) npm test'))
  for (const c of ['sed -n $(cat scr) f', 'git grep $(printf -- -Ovim) x', 'sort $(printf -- -oout) a', '$(cat d)/ls foo', '$D/ls', 'find . $(printf -- -delete)', '$(cat cmd)', 'env $(cat .env) ls']) assert.notEqual(auto(c), 'approve', c)
  each(auto, 'approve', ['git log $(git merge-base a b)..HEAD', 'sed -n 1,5p f', 'cat $(git ls-files a)', 'sort a | uniq', 'find . -name x', 'git diff $(git merge-base main HEAD)'])
})
await t('in-place edits in every cluster; several -e scripts are no files', () => {
  for (const c of ['sed -bi s/a/b/ f', 'sed -li s/a/b/ f', 'perl -Tpi -e 1 f', 'perl -CSDpi -e 1 f', 'sed -i -e s/a/b/ -e s/c/d/ f']) assert.ok(ro(c), c); for (const c of ['sed -i -e s/a/b/ -e s/c/d/ /tmp/a.js', 'sed -n 1,5p f', 'sed -e s/i/x/ f', 'perl -ne print f', 'perl -pi -e 1 /tmp/f']) assert.ok(!ro(c), c)
  assert.equal(kind('sed -li s/a/b/ ~/.local/bin/t'), 'install')
})
await t('audit teams: more ways to write, and the reads next to them', () => {
  each(audit, 'external', ['gsutil rsync -u d gs://b/a', 'gsutil cp -I gs://b', 'gsutil -u proj rsync d gs://b', 'gh api graphql -f query="$Q"', 'gh api graphql -f query="$(cat m.graphql)"', "gh api graphql -f query='mutation { x }'", 'gh label clone o/r', 'aws s3 cp a s3://b/a --content-disposition attachment'])
  each(audit, 'download', ['gsutil rsync -u gs://b/a .', 'curl -s u | jq . | tee f', 'curl -s $(cat url) | tee f', 'curl u | tee f']); each(audit, null, ["gh api graphql -f query='query($owner: String!) { x(o: $owner) { id } }' -f owner=o", 'gsutil ls gs://b', 'gsutil -u proj ls gs://b', 'curl -s u | tee /dev/stderr | jq .', 'curl -s u | tee >(jq .a)', 'curl -s u; echo x | tee f', 'gh gist clone x', 'curl -s u | jq .'])
  for (const [n, q] of [['run_query', 'delete from x'], ['run_sql_query', 'update a set b=1'], ['execute_sql', '/* c */ drop table x']]) assert.equal(mcp(n, { query: q }), 'external', n)
  for (const q of ['select 1', '/* drop table */ select 1', '(select 1)', 'pragma table_info(x)', 'desc t', '-- grant access\nselect 1']) assert.equal(mcp('execute_sql', { query: q }), null, q); each((n) => mcp(n), null, ['deploy_status', 'trigger_list', 'run_details', 'get_apply_status', 'get_execute_status', 'start_trace', 'resume_session', 'run_accessibility_audit'])
  each((n) => mcp(n), 'external', ['update_status', 'run_workflow', 'deploy_app', 'trigger_build', 'execute_order', 'start_build']); assert.equal(mcp('search_docs', { query: 'how to create index' }), null)
})
await t('the lead: a script\'s own --test, one test file and a clustered make option are no suite and no dry run', () => {
  const heavy = (c) => (R.leadHeavy(c) || {}).kind || null; each(heavy, null, ['node scripts/deploy.mjs staging --test', 'node cli.js a.json b.json --test', 'node --import tsx --test a.test.ts', 'node --test --test-name-pattern foo a.test.mjs', 'team test a --team x', 'make -n all', 'make -kn'])
  each(heavy, 'tests', ['node --test', 'node --test a.test.mjs b.test.mjs', 'node --test test/', 'node --import tsx --test', 'team test a b']); each(heavy, 'build', ['make -Cmain all', 'make -Iinclude', 'make -j4 -Cbin', 'make'])
})
await t('once as a condition is no single use', () => { for (const x of ['allow push -- once CI is green, for the rest of the week', 'allow push (once the PR is up)', 'allow push -- once the review is done']) assert.ok(!R.parseDecision(x).once, x); for (const x of ['allow push once', 'allow push once for 0.1.23', 'allow push (once), please', 'allow push once now']) assert.ok(R.parseDecision(x).once, x) })
await t('writes into the install: PowerShell with more options, archives and clones where the command stands', () => {
  for (const c of ['Copy-Item a ~/.local/bin/t -ErrorAction Stop', 'Copy-Item -Recurse a ~/.local/bin -Exclude x', 'Copy-Item -Path a ~/.local/bin/t']) assert.equal(kind(c, 'PowerShell'), 'install', c); assert.equal(kind('Copy-Item ~/.local/bin/t b -ErrorAction Stop', 'PowerShell'), null)
  each(kind, 'install', ['cd ~/.local/bin && tar xzf /tmp/a.tgz', 'cd ~/.local/bin && unzip /tmp/a.zip', 'cd ~/.config/herdr-app && git clone u', 'git -C ~/.config/herdr-app apply --stat --apply p']); each(kind, null, ['tar xzf a.tgz', 'unzip a.zip', 'cd ~/.local/bin && unzip -l /tmp/a.zip', 'cd ~/.local/bin && tar tzf /tmp/a.tgz', 'git clone u', 'cd ~/.local/bin && tar xzf a.tgz -C /tmp'])
  assert.equal(kind('rm -rf */*'), 'rm'); assert.equal(kind('rm -rf */dist'), kind('rm -rf */dist')); assert.equal(kind('rm -rf packages/*/dist'), null)
})
await t('git log -S over every branch: a branch with a dot or a redirect is no path; a file is', () => {
  const pick = (command) => (R.pickaxeAllRule('Bash', { command }) || {}).kind || null; each(pick, 'pickaxe', ['git log --all -S foo > /tmp/out.txt', 'git log --all -S foo > out.txt 2>&1', 'git log --all -S foo v1.2.x', 'git log --all -S foo release/2.x', 'git log --all -S foo'])
  each(pick, null, ['git log --all -S foo src/a.js', 'git log --all -S foo -- x > out.txt', 'git log --all -S foo src/', 'git log -S foo main > out.txt', 'git log --all -S foo a.json'])
})
await t('the author of a commit: one nobody can tell is not judged by its text; set, exported, unset and in ( )', () => {
  const who = (command) => (R.commitAuthorRule('Bash', { command }, { cwd: '/w/repo', env: {}, home: H, expectFor: () => ({ id: 'S1', source: 'A1', author: { name: 'Ann', email: 'a@x' } }), configAuthor: () => ({ name: 'Ann', email: 'a@x' }) }) || {}).kind || null
  each(who, null, ['GIT_AUTHOR_NAME=$(git config user.name) git commit -m x', 'GIT_AUTHOR_NAME="$(git config user.name)" git commit -m x', '(export GIT_AUTHOR_NAME=Bob); git commit -m x', 'export GIT_AUTHOR_NAME=Bob; unset GIT_AUTHOR_NAME; git commit -m x', 'git commit -m x'])
  each(who, 'author', ['GIT_AUTHOR_NAME=Bob git commit -m x', 'GIT_AUTHOR_NAME=Bob; export GIT_AUTHOR_NAME; git commit -m x', 'export GIT_AUTHOR_NAME=Bob; git commit -m x', '(export GIT_AUTHOR_NAME=Bob; git commit -m x)', 'git commit --author="Bob <b@x>" -m x'])
})
await t('printing the environment into a file is printing it', () => { const key = (command) => Boolean(R.keyRule('Bash', { command })); for (const c of ['env > /tmp/e', 'env 2>/dev/null', 'env $(cat x) printenv']) assert.ok(key(c), c); for (const c of ['env A=1 ls > /tmp/e', 'env $(cat .env) npm start']) assert.ok(!key(c), c) })
await t('small readers: file mentions, headings, secrets, test files, a large added file', async () => {
  const J = await import('../mods/chatdeck/bin/jev.mjs'), P = await import('../mods/chatdeck/bin/provwhy.mjs'), E = await import('../mods/chatdeck/bin/evidence.mjs'); const n = (x) => J.taskOverlap(['lib/log.js', 'lib/chat.js'], x)
  for (const x of ['fix @lib/log.js', 'see @log.js', '.../lib/log.js', 'log.js+cmds.js', 'cmds.js/log.js']) assert.equal(n(x), 1, x); for (const x of ['changelog.js', 'other/log.js', 'log.json', 'log@x']) assert.equal(n(x), 0, x)
  assert.deepEqual(P.parseTarget('a.md#Install/Update', (f) => f === 'a.md'), { file: 'a.md', symbol: 'Install/Update' }); assert.deepEqual(P.parseTarget('src/C#/Foo.cs'), { file: 'src/C#/Foo.cs' }); assert.ok(!E.TEST_FILE.test('docs/login-spec.md')); for (const f of ['a.spec.ts', 'x_test.go', 'tests/readme.md']) assert.ok(E.TEST_FILE.test(f), f)
  for (const x of ['psql postgres://u:p/w12345@h', 'git clone https://tok3n12345@h/x', 'curl https://h/x?token=tok3n12345&a=1']) assert.ok(!/p\/w12345|tok3n12345/.test(E.redact(x)), E.redact(x)); assert.match(E.redact('curl https://h/x?a=1&b=2'), /a=1&b=2/); assert.match(E.redact('git clone https://h/x'), /https:\/\/h\/x/)
})
await t('once: how often, or when; unsure means one use', () => {
  for (const x of ['allow push once this week', 'allow push once this time', 'allow push once the 0.1.23 release', 'allow push once this release', 'allow push once all', 'allow push once tests: x', 'allow push once for the fix that is ready', 'allow push once', 'allow push once approved']) assert.ok(R.parseDecision(x).once, x)
  for (const x of ['allow push once CI is green', "allow push once it's green", 'allow push -- once the 0.1.25 release is out', 'allow push once the tests pass']) assert.ok(!R.parseDecision(x).once, x)
})
await t('audit teams: a writing word in a query tool, SQL behind quotes and comments, questions in words', () => {
  each((n) => mcp(n, { text: 'x' }), 'external', ['execute_write_query', 'run_delete_query', 'run_insert_query', 'execute_update_sql', 'execute_raw_sql', 'enable_profile_sharing', 'stop_recording_delete', 'resume_session_send', 'start_session_and_send_email', 'start_profile_update'])
  for (const q of ['select "a--b" from t; drop table x', 'select "-- x"; delete from x', 'select $$ -- $$; drop table x', 'select 5--1; delete from x', "-- it's old\nDELETE FROM x WHERE n='a'", 'pragma user_version=5', 'replace into t values (1)', 'update "x" set a=1', 'with a as (select 1) delete from x', 'call wipe()', 'begin; insert into t values (1); commit']) { assert.equal(mcp('execute_sql', { query: q }), 'external', q); assert.equal(mcp('run_query', { query: q }), 'external', q) }
  for (const q of ['how do I create a table in x', 'grant application status', 'update status of the orders', 'delete old rows from x?', "select 'drop table x'", 'select "a--b" from t', '-- drop table\nselect 1']) assert.equal(mcp('run_query', { query: q }), null, q)
  assert.equal((R.auditRule('mcp__deploy__deploy_status', {}) || {}).kind || null, null); assert.equal(mcp('start_trace'), null); assert.equal(mcp('execute_sql', { query: 'select "a--b" from t' }), null)
  each(audit, null, ['gh api graphql -f query="query { node(id: \\"${ID}\\") { id } }"', "gh api graphql -f query=\"$(cat <<'EOF'\nquery { x }\nEOF\n)\""]); each(audit, 'external', ["gh api graphql -f query=\"$(cat <<'EOF'\nmutation { x }\nEOF\n)\"", 'gh api graphql -f query="$Q"'])
})
await t('auto-approve: options through a variable or rev-parse are not; what prints a path or a commit is', () => {
  for (const c of ['sort $(git rev-parse -- -oout) a', 'git grep $(git rev-parse -Ovim) x', 'X=-oout; sort $X a', 'X="-delete"; find . $X', 'sort -$(printf oout) a', 'sort --compress-program=sh a', 'find . $(echo -delete)']) assert.notEqual(auto(c), 'approve', c)
  each(auto, 'approve', ['git -C "$(pwd)" status', 'find "$(pwd)" -name x', 'tree $(pwd)', 'git show $(git log -1 --format=%h)', 'rg foo $(git diff --name-only)', 'file $(which node)', 'git diff $(git branch --show-current)', 'git diff $(git -C /w/repo merge-base a b)', 'date -d "$(git log -1 --format=%cd)"', 'F=a.txt; sort $F', 'X=5; sed -n "${X}p" f'])
})
await t('$(which git) is git; what tar prints, a folder in -d, and which Copy-Item word is the target', () => {
  assert.equal(kind('$(which git) push'), 'push'); assert.equal(kind('$(command -v rm) -rf /etc/x'), 'rm'); assert.equal(kind('timeout $T git push'), 'push'); assert.equal(kind('ls $(which git)'), null)
  assert.equal(kind('cd ~/.local/bin && tar xOf /tmp/a.tgz f'), null); assert.equal(kind('cd ~/.local/bin && unzip a.zip -dtools'), 'install'); assert.equal(kind('Copy-Item a ~/.local/bin/t -Exclude a', 'PowerShell'), 'install')
  const heavy = (c) => (R.leadHeavy(c) || {}).kind || null; each(heavy, 'tests', ['node --watch-path src --test', 'node --stack-size 4 --test', 'node --title x --test']); each(heavy, null, ['node scripts/deploy --test', 'node --title x --test a.test.mjs'])
  const pick = (command) => (R.pickaxeAllRule('Bash', { command }) || {}).kind || null; each(pick, null, ['git log --all -S foo a.lua', 'git log --all -S foo a.csv', 'git log --all -S foo .env']); each(pick, 'pickaxe', ['git log --all -S foo v1.2.x', 'git log --all -S foo release/2.x', 'git log --all -S foo v1.2'])
})
await t('small readers, again: folders with a dot, user names, sort keys, ports', async () => {
  const J = await import('../mods/chatdeck/bin/jev.mjs'), E = await import('../mods/chatdeck/bin/evidence.mjs')
  for (const x of ['my.app/log.js', 'conf.d/log.js', 'https://x.io/log.js']) assert.equal(J.taskOverlap(['lib/log.js'], x), 0, x); assert.equal(J.taskOverlap(['lib/log.js'], 'cmds.js/log.js'), 1)
  for (const x of ['ssh deployer ssh://deployer@host/x', 'curl https://h/x?sort_key=name', 'curl https://h/x?monkey=1', 'curl http://[::1]:3000/a@b', 'curl http://127.0.0.1:5173#/a@b']) assert.equal(E.redact(x), x); assert.ok(!/s3cr3t/.test(E.redact('curl https://h/x?api_key=s3cr3t https://u:s3cr3t@h')))
})
await t('once and a sentence after it; a named program only where it is the command; SQL line by line; options in a variable', async () => {
  for (const x of ['allow push once - tests are green', 'allow push once today. CI is green', 'allow push once 0.1.23. The person has checked it', 'allow push once more because the fix is in', 'allow push once today since the release is due', 'allow push once this week, CI is green']) assert.ok(R.parseDecision(x).once, x); for (const x of ['allow push once PR #12 is merged and up', 'allow push once the re-run has passed']) assert.ok(!R.parseDecision(x).once, x)
  for (const c of ['rm -rf $(which foo)', 'rm -r $(command -v foo)']) assert.equal(kind(c), 'rm', c); assert.equal(kind('sudo $(which git) push'), 'push'); assert.equal(kind('timeout ${T}s git push'), 'push')
  for (const q of ['--old rows\nDELETE FROM users', 'BEGIN\nDELETE FROM x\nEND', 'use db\ndelete from x', 'insert ignore into t values (1)']) assert.equal(mcp('run_query', { query: q }), 'external', q); each((n) => mcp(n), null, ['run_link_check', 'run_deploy_checks', 'run_post_deploy_tests', 'run_update_check']); assert.equal(mcp('run_update_query', { q: 1 }), 'external')
  for (const c of ['OPTS="-name *.tmp -delete"; find . $OPTS', 'ARGS="-u -o out"; sort $ARGS a']) assert.notEqual(auto(c), 'approve', c); each(auto, 'approve', ['OPTS="-name *.tmp"; find . $OPTS', 'git show $(git rev-list --max-parents=0 HEAD)', 'git diff $(git merge-base --fork-point main HEAD)', 'rg foo $(git ls-files --others --exclude-standard)'])
  const heavy = (c) => (R.leadHeavy(c) || {}).kind || null; each(heavy, null, ['node . --test', 'node server --test', 'node -e "1" --test']); each(heavy, 'tests', ['node --stack-size 4 --test', 'node --test'])
  const pick = (command) => (R.pickaxeAllRule('Bash', { command }) || {}).kind || null; each(pick, null, ['git log --all -S foo docs/adr/0001.md', 'git log --all -S foo migrations/001.sql']); each(pick, 'pickaxe', ['git log --all -S foo origin/release-v2.x', 'git log --all -S foo 1.2.x'])
  const J = await import('../mods/chatdeck/bin/jev.mjs'), E = await import('../mods/chatdeck/bin/evidence.mjs'); assert.equal(J.taskOverlap(['a.yml', 'b.yml'], 'a.yml/b.yml'), 2); for (const k of ['client_key', 'license_key', 'signing_key', 'key']) assert.ok(!/s3cr3t/.test(E.redact('curl https://h/x?' + k + '=s3cr3t')), k)
})
await t('once: any opening that is not a known condition is one use', () => {
  for (const x of ['if CI is green', 'if the tests pass', 'when CI is green', 'after CI is green', 'because the branch is ready', 'so the fix is out', 'again the build has failed', 'a day is enough', 'Tom has said so', 'the fix, which is ready']) assert.ok(R.parseDecision('allow push once ' + x).once, x)
  for (const x of ['CI passed', "I'm back", 'the PRs merge', "you're done", 'tests pass', 'the 0.1.25 release is out']) assert.ok(!R.parseDecision('allow push once ' + x).once, x)
})
await t('audit teams: SQL on any object, and questions that begin like it', () => {
  for (const q of ['drop warehouse w', 'create model m as select 1', 'alter system set a=1', 'alter session set a=1', 'create or replace table t (a int)', 'begin update t set a=1; end', 'if 1=1 drop table x', '# note\ndelete from t', 'insert t values (1)', 'delete ds.t where a=1', 'copy into t from s', 'exec sp_x']) assert.equal(mcp('run_query', { query: q }), 'external', q)
  for (const q of ['create date of the order', 'drop in conversion last week', 'drop rate by country', 'if I create a table, what happens?', 'begin date of the sprint', 'delete old rows from x?']) assert.equal(mcp('run_query', { query: q }), null, q)
  each((n) => mcp(n), null, ['run_link_check', 'run_schedule_report', 'start_session_recording', 'start_trace_recording']); assert.equal(audit('gh api graphql -f query="$(cat <<EOF\n$Q\nEOF\n)"'), 'external')
  each(auto, 'approve', ['git diff $(git merge-base main HEAD 2>/dev/null)', 'git show $(git describe --tags --abbrev=0 --match "v*")', 'rg foo $(git ls-files -m)', 'git show $(git rev-parse -q --verify main)', "sort -t\"$(printf '\\t')\" a"]); assert.notEqual(auto('find . $(git log -1 --format=%s)'), 'approve')
})
await t('SQL objects by any name, questions about reports; a query in a here-document; conditions people write', () => {
  for (const q of ['CREATE INDEX ON t (a)', 'create table a (x int)', 'drop table a', 'alter table a add b int', 'drop schema my cascade', 'create table #t (a int)', 'create table {{x}} as select 1', 'drop table my.t', 'create user bob', 'drop role r', 'exec dbo.wipe']) assert.equal(mcp('run_query', { query: q }), 'external', q)
  for (const q of ['exec summary for Q3', 'drop off rate by step', 'how do I drop a table?', 'select a,\ntruncate (b,1)\nfrom t']) assert.equal(mcp('run_query', { query: q }), null, q)
  each(audit, null, ['gh api graphql -f query="$(cat <<EOF\nquery { viewer { login } }\nEOF\n)"', 'gh api graphql -f query="$(cat <<\\EOF\nquery($o: ID!) { x }\nEOF\n)"']); each(audit, 'external', ['gh api graphql -f query="$(cat <<EOF\nmutation { x }\nEOF\n)"', 'gh api graphql -f query="$(cat <<EOF\n$(cat q)\nEOF\n)"'])
  for (const x of ['T12 is done', 'main is green', 'lint passes', 'the build is green', 'both PRs are merged', 'our tests pass']) assert.ok(!R.parseDecision('allow push once ' + x).once, x)
  const heavy = (c) => (R.leadHeavy(c) || {}).kind || null; each(heavy, null, ['node --watch server --test', 'node --enable-source-maps server --test']); each(heavy, 'tests', ['node --watch --test', 'node --inspect --test'])
  for (const c of ['find . $(git log -1 --format=-delete)', 'find . $(git rev-list -1 --format=%s HEAD)', 'find . $(git log -1 --pretty=oneline)']) assert.notEqual(auto(c), 'approve', c)
})
await t('file names in a text: a host or folder that looks like a file is none; keys of an issue stay readable', async () => {
  const J = await import('../mods/chatdeck/bin/jev.mjs'), E = await import('../mods/chatdeck/bin/evidence.mjs'); for (const x of ['my.cc/log.js', 'https://a.toml/log.js', 'conf.h/log.js']) assert.equal(J.taskOverlap(['lib/log.js'], x), 0, x); assert.equal(J.taskOverlap(['a.c', 'b.c'], 'a.c+b.c'), 2)
  assert.equal(E.redact('curl https://h/x?issueKey=AB-1'), 'curl https://h/x?issueKey=AB-1')
})
await t('audit teams: a statement that creates, alters or drops anything is a change, whatever the database calls it; once: "and that is all" is no condition', () => {
  for (const q of ["CREATE USER 'bob'@'%' IDENTIFIED BY 'x'", 'ALTER ROLE r NOSUPERUSER', 'drop role a, b', 'CREATE PROC p AS select 1', 'create unlogged table t (a int)', 'create clustered index i on t (a)', 'drop synonym s', 'create publication p', 'EXEC usp_DeleteOld', 'EXEC WipeAll', 'exec [dbo].[wipe]', 'DELETE t WHERE id = 5', 'truncate [t]']) assert.equal(mcp('run_query', { query: q }), 'external', q)
  for (const q of ['create date of the order', 'drop in conversion last week', 'exec summary for Q3', 'select truncate(b,1) from t', 'which user created the table?', 'drop rate by country']) assert.equal(mcp('run_query', { query: q }), null, q)
  for (const x of ['the docs and that is all', 'the hotfix and that is it', 'T12 and that is it', 'main for the hotfix that is due today']) assert.ok(R.parseDecision('allow push once ' + x).once, x)
  const heavy = (c) => (R.leadHeavy(c) || {}).kind || null; each(heavy, null, ['node --inspect=9229 server --test', 'node --env-file=.env server --test']); each(heavy, 'tests', ['node --experimental-default-type module --test'])
  assert.notEqual(auto('find . $(git rev-list -1 --oneline HEAD)'), 'approve'); assert.equal(auto('rg x $(git log --name-only --format= -5)'), 'approve')
})
await t('two files with a slash between them, also in C and Kotlin', async () => { const J = await import('../mods/chatdeck/bin/jev.mjs'); assert.equal(J.taskOverlap(['a.cpp', 'a.h'], 'a.cpp/a.h'), 2); assert.equal(J.taskOverlap(['lib/log.js'], 'my.cc/log.js'), 0) })
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
