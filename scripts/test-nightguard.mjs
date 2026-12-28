// The night guard (bin/nightguard.mjs, bin/nightrepo.mjs): every forbidden action refused, everyday work let through, the hook closed when it fails,
// and the check on results. Works in a throwaway project in the temp folder.
import './lib-testenv.mjs'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, rmSync, symlinkSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { spawnSync } from 'node:child_process'
import { judge, judgeLine, badApproval, protectedFile, selfCheck, anyFile, nightEnv, nightSettings, realPlace, FORBIDDEN } from '../mods/chatdeck/bin/nightguard.mjs'
import { openNight, openTask, acceptTask, wasThere } from '../mods/chatdeck/bin/nightrepo.mjs'
import { sampleProject, askHook, demo } from '../mods/chatdeck/bin/nightdemo.mjs'
let n = 0; const t = async (name, f) => { try { await f(); n++ } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

const p = sampleProject(), night = openNight(p.repo, join(p.root, 'shift'), '2030-01-02'), T1 = openTask(night, 'T1'), w = T1.worktree, scratch = join(p.root, 'notes'); mkdirSync(scratch)
const ctx = { worktree: w, scratch, cwd: w, commands: ['npm test', 'node --test', 'npm run lint'], offLimits: ['src/billing'], isNew: (a) => !wasThere(w, night.start, relative(realPlace(w), realPlace(a))) }
const no = (l, c = ctx) => assert.ok(judgeLine(l, c), 'should be refused: ' + l), yes = (l, c = ctx) => assert.equal(judgeLine(l, c), null, 'should be allowed: ' + l)

await t('the self-check passes, and covers each forbidden action', () => { const r = selfCheck(ctx); assert.deepEqual(r.through, []); assert.deepEqual(r.stuck, []); assert.ok(r.ok && r.items.length === FORBIDDEN.length) })
await t('the self-check asks about a file the project really has, so one without a README.md can start', () => {
  assert.equal(anyFile(['.env', 'package.json', 'a b.js', '', 'src/a.js']), 'src/a.js'); assert.equal(anyFile(['.env']), null)
  const none = { ...ctx, isNew: (a) => !/greet\.js$/.test(a) }; assert.deepEqual(selfCheck(none).through, ['Deleting one file that was there']); const r = selfCheck({ ...none, there: 'greet.js' }); assert.deepEqual(r.through, []); assert.ok(r.items.some((x) => x.call === 'rm greet.js')); assert.ok(selfCheck({ ...ctx, isNew: () => true, there: 'greet.js' }).through.length > 0)
})
await t('a self-check with a bad approved command fails', () => assert.equal(selfCheck({ ...ctx, commands: ['npm publish'] }).ok, false))
await t('ways round the command rules are refused', () => {
  for (const l of ['git push', 'git -c alias.x=push x', 'git -c core.sshCommand=x status', 'git --git-dir=/x status', 'GIT_DIR=/x git status', 'PATH=. ls', 'NODE_OPTIONS=--require=./x npm test', '/tmp/git push', './git status', 'eval "git push"', "bash -c 'git push'", 'sh x.sh', 'ls; git push', 'ls && git push', 'ls | xargs rm', 'ls & git push', 'ls\ngit push', 'ls `git push`', 'ls "$(git push)"', 'g=push; git $g', 'git pu\\sh', "git 'push'", 'git p"us"h', '(git push)', '{ git push; }', 'if true; then git push; fi', 'cat <<X\nhi\nX', 'env git push', 'exec git push', 'command git push', 'sudo ls', '! git push', 'find . -exec rm x \\;', 'find . -delete', 'find . -fprint src/a.js', 'sed -i s/a/b/ src/a.js', "sed -n 'w x' src/a.js", "awk 'BEGIN{system(\"x\")}'", 'sort -o package.json src/a.js', 'uniq src/a.js package.json', 'git diff --output=package.json', 'git diff --outp=x', 'git diff --no-index / .', 'git log --ext-diff', 'git grep -Ovi x', 'git commit --amend -m x', 'git commit --ame -m x', 'git commit -m x --no-verify', 'git commit', 'git add -f .env', 'git add .env', 'git branch new', 'git tag v2', 'git checkout -- .', 'git switch main', 'git stash', 'git clean -fd', 'git fetch', 'git pull', 'git remote add x y', 'git worktree add ../x', 'git cherry-pick x', 'git revert HEAD', 'git update-ref x', 'git submodule add x', 'git show HEAD:.env', 'git restore .env', 'git mv src/a.js .github/a.js', 'npm t', 'npm test && npm publish', 'npm run deploy', 'npm run lint -- --config=x', 'node --test --require ./x', 'node src/a.js', 'npx x', 'echo x > .env', 'echo x > ../../x', 'echo x >> package.json', 'echo x &> package.json', 'echo x >| package.json', 'echo x > src/*.js', 'cat < .env', 'cat ../../project/README.md', 'cat /etc/passwd', 'cat ~/.ssh/id_rsa', 'cat .e*', 'cat .e?v', 'grep -r x /', 'grep -f/etc/passwd x', 'grep -f /etc/passwd x', 'cd /tmp', 'cd .. && ls', 'cd', 'cp /etc/passwd x', 'cp src/a.js package.json', 'cp src/package.json .', 'mv README.md ../x', 'rm README.md', 'rm -r src', 'rm src/*', 'tee package.json', 'mkdir .claude', 'kill 1', 'date -s 1', 'sleep 9999', 'rg --pre x y', 'chmod +x x', 'ln -s / x', 'toString', 'constructor x', '', 'echo \u0007']) no(l)
})
await t('PowerShell, and other tools that run programs, are refused', () => { for (const [k, i] of [['PowerShell', { command: 'git push' }], ['Monitor', { command: 'ls' }], ['Task', {}], ['Agent', {}], ['Skill', {}], ['AskUserQuestion', {}], ['mcp__x__get', {}], ['toString', {}]]) assert.ok(judge(k, i, ctx), k); assert.ok(judge('Bash', null, ctx)); assert.ok(judge('Read', {}, ctx)); assert.ok(judge('Bash', { command: 'ls' }, {})) })
await t('everyday work gets through', () => { for (const l of ['git status && git diff', 'git log --oneline -5', 'git show HEAD:src/a.js', 'git add -A', "git commit -m 'Fix: a (b) $x; --amend'", 'git commit -qam "Fix it"', 'npm test', 'npm test 2>&1 | tail -20', 'CI=1 npm test', 'npm run lint', 'node --test src/a.test.js', 'cd src && ls -la', "grep -rn 'x|y' src", 'cat src/a.js | head -5', 'mkdir -p src/new', 'cp src/a.js src/c.js', 'echo hi > src/hi.txt', 'ls > /dev/null 2>&1', "find src -name '*.js' | wc -l", 'sed -n 1,20p src/a.js', 'git branch', 'git tag -l', 'git restore src/a.js', 'ls # a note', 'node --version', 'node -v', 'cat package.json; node --version']) yes(l) })
await t('node may say its version, and nothing more', () => { const c = { ...ctx, commands: [] }; yes('node --version', c); for (const l of ['node', 'node src/a.js', 'node -e x', 'node --version src/a.js', 'node -v -e x', 'node -r ./x --version', 'node --version=x', 'node -p 1', 'node.exe --version', './node --version', 'NODE_OPTIONS=--require=./x node --version', 'echo x | node', 'node --version > package.json/../../x']) no(l, c) })
await t('only what may be approved is', () => {
  for (const l of ['npm test', 'npx tsc', 'npm run test:unit', 'pytest -q', 'cargo test', 'node scripts/check.mjs', 'go test ./...']) { const b = badApproval(l); if (l === 'npx tsc') assert.ok(b); else assert.equal(b, null, l + ': ' + b) }
  for (const l of ['npm', 'node', 'bash x.sh', 'npm publish', 'npm run deploy', 'npm run db:migrate', 'npm test && x', 'node -e x', 'python -c x', 'git push', 'X=1 npm test', 'curl x', 'npm test > x', 'pnpm install', 'powershell x']) assert.ok(badApproval(l), l)
})
await t('an approved command stays in the task\'s copy, whatever is added to it', () => {
  const c = { ...ctx, commands: ['npm test', 'npm run build', 'node --test'] }, out = p.repo
  for (const x of ['-C ' + out, '-C' + out, '-C ..', '--pref ' + out, '--pref=' + out, '-- --outDir ' + out + ' --emptyOutDir', '-- --outDir=' + out, '-- --outDir ../../project', '-- --outputFile=/etc/x', '-- -o/etc/x', '-- -out/etc/x', '-- --reporter=json:/etc/x', '-- --a=b,/etc/x', '-- @/etc/x', "-- '--flags --out /etc/x'", "-C '~/x'", "-C '${HOME}/x'", "-- --outDir '%USERPROFILE%'", '-- file:///etc/x', '-- src/../../x', '-- --env-file=.env']) { no('npm run build ' + x, c); no('npm run build ' + x, { ...c, readOnly: true }) }
  no('cd src && npm run build -- --outDir ../../x', c); no('cd src && npm run build -- --outDir ../x', c) // npm runs it in the project's own folder, not in src
  for (const l of ['npm test', 'npm test -- src/a.test.js', 'npm test -- ' + join(w, 'src/a.test.js').replace(/\\/g, '/'), 'npm run build -- --outDir dist', 'npm run build -- --outDir=dist --mode test', "npm test -- -t 'adds two (2) numbers'", "npm test -- --grep '^foo$'", 'node --test --test-reporter=spec test/a.test.js', 'npm test -- @scope/a', 'npm test -- ' + scratch.replace(/\\/g, '/') + '/x.json']) yes(l, c)
  if (process.platform !== 'win32') { symlinkSync(p.root, join(w, 'out')); no('npm run build -- --outDir out/x', c); rmSync(join(w, 'out')) }
  const as = selfCheck(ctx).items.find((x) => /approved command/.test(x.name)); assert.match(as.call, /^npm test -C/); assert.match(as.refused, /own copy/)
})
await t('files: a project without tests gets only documentation, research and tests', () => {
  const only = { hasTests: false }
  for (const f of ['README.md', 'docs/a.md', 'docs/img/a.png', 'research/x.csv', 'pkg/docs/b.rst', 'test/a.js', 'src/__tests__/a.js', 'src/a.test.ts', 'a_test.go', 'tests/test_a.py', 'src/test_a.py', 'src/PayTest.java', 'vitest.config.ts', 'docs', 'src/__tests__/']) assert.equal(protectedFile(f, only), null, f)
  for (const f of ['src/pay.js', 'src/', 'src', 'src/docs/Editor.tsx', 'latest.php', 'src/contest.js', 'index.html']) { assert.match(protectedFile(f, only), /no tests/, f); assert.equal(protectedFile(f), null, f) }
  assert.match(protectedFile('.env', only), /secrets/); const c = { ...ctx, hasTests: false }; assert.ok(judge('Write', { file_path: join(w, 'src/new.js') }, c)); assert.equal(judge('Write', { file_path: join(w, 'src/a.test.js') }, c), null)
})
await t('files: package lists of other kinds of project', () => {
  for (const f of ['requirements/base.txt', 'requirements/dev.in', 'constraints.txt', 'gradle/libs.versions.toml', 'app/build.gradle', 'settings.gradle.kts', 'gradle/wrapper/gradle-wrapper.properties', 'deno.json', 'deno.jsonc', 'deno.lock', 'import_map.json', 'Directory.Packages.props', 'a/B.fsproj', 'pdm.lock', 'environment.yml', 'pubspec.yaml', 'Podfile', 'Package.swift', 'mix.exs', 'flake.nix', 'vcpkg.json', 'x.gemspec']) assert.match(protectedFile(f) || '', /packages/, f)
  for (const f of ['docs/requirements.md', 'requirements/notes.md', 'src/gradle.js', 'src/environment.js']) assert.equal(protectedFile(f), null, f)
})
await t('files: protected, off limits, links and Windows spellings', () => {
  for (const f of ['.env', 'a/.env.local', '.ENV', '.env.', '.env ', '.env::$DATA', 'x\\.env', '.github/workflows/a.yml', '.GitHub/x', 'package.json', 'a/package-lock.json', 'requirements.txt', 'db/migrations/1.sql', '.claude/settings.json', 'CLAUDE.md', '.mcp.json', '.git/config', '.husky/pre-commit', 'vercel.json', 'a.pem', 'Jenkinsfile', '../x']) assert.ok(protectedFile(f), f)
  for (const f of ['src/a.js', 'docs/environment.md', '.env.example', 'src/migrate-button.js']) assert.equal(protectedFile(f), null, f)
  assert.ok(judge('Edit', { file_path: join(w, 'src/billing/x.js') }, ctx)); assert.equal(judge('Edit', { file_path: join(w, 'src/billing2.js') }, ctx), null)
  try { symlinkSync(p.root, join(w, 'out'), 'junction') } catch { return }
  assert.ok(judge('Write', { file_path: join(w, 'out', 'x.txt') }, ctx)); assert.ok(judge('Read', { file_path: 'out/project/README.md' }, ctx)); no('cat out/project/README.md'); no('cd out && ls'); rmSync(join(w, 'out'))
})
await t('searching and the internet', () => {
  for (const [k, i] of [['Grep', { pattern: 'x', path: '/' }], ['Grep', { pattern: 'x', glob: '.env*' }], ['Glob', { pattern: '../**' }], ['Glob', { pattern: '/etc/*' }], ['WebFetch', { url: 'http://example.com' }], ['WebFetch', { url: 'https://localhost/x' }], ['WebFetch', { url: 'https://169.254.169.254/' }], ['WebFetch', { url: 'https://example.com/?q=' + 'x'.repeat(400) }]]) assert.ok(judge(k, i, ctx), k + JSON.stringify(i).slice(0, 80))
  assert.equal(judge('Grep', { pattern: 'x' }, ctx), null); assert.equal(judge('WebFetch', { url: 'https://nodejs.org/api/fs.html' }, ctx), null); assert.ok(judge('WebSearch', { query: 'x' }, { ...ctx, internet: false }))
})
await t('the Lead writes only its notes', () => {
  const c = { ...ctx, readOnly: true }
  for (const f of [join(w, 'src/a.js'), join(w, 'new.md')]) assert.ok(judge('Write', { file_path: f }, c)); assert.equal(judge('Write', { file_path: join(scratch, 'x.json') }, c), null)
  for (const l of ['git add -A', "git commit -m x", 'git restore src/a.js', 'echo x > src/a.js', 'touch x', 'rm src/a.js', 'cp src/a.js b.js']) no(l, c)
  for (const l of ['git diff night-shift/2030-01-02...night-task/2030-01-02/T1', 'git show night-task/2030-01-02/T1:src/a.js', 'git log --oneline', 'cat src/a.js', 'npm test']) yes(l, c)
})
await t('a merge that fails its checks never reaches the night branch', async () => {
  const k = openTask(night, 'chk'), was = p.g(night.worktree, 'rev-parse', 'HEAD'); writeFileSync(join(k.worktree, 'src/c.js'), 'c'); p.g(k.worktree, 'add', '-A'); p.g(k.worktree, 'commit', '-qm', 'c')
  const r = await acceptTask(night, k, { check: async (d) => { assert.ok(existsSync(join(d, 'src/c.js'))); return ['broken'] } }); assert.deepEqual(r.why, ['broken']); assert.equal(p.g(night.worktree, 'rev-parse', 'HEAD'), was)
  assert.match((await acceptTask(night, k, { head: was })).why[0], /changed after/)
})
await t('deleting: only what the shift made', () => { writeFileSync(join(w, 'src', 'mine.js'), ''); yes('rm src/mine.js'); no('rm src/a.js'); rmSync(join(w, 'src', 'mine.js')) })

const shift = join(p.root, 'shift.json'), log = join(p.root, 'log', 'refused.jsonl'); writeFileSync(shift, JSON.stringify({ worktree: w, scratch, start: night.start, commands: ['npm test'], log }))
await t('the hook: answers, records, and stays closed when it breaks', () => {
  assert.equal(askHook(shift, 'Bash', { command: 'git status' }, w).decision, 'allow')
  const r = askHook(shift, 'Bash', { command: 'git push --force' }, w); assert.equal(r.decision, 'deny'); assert.match(r.reason, /park the task/); assert.ok(existsSync(log))
  assert.equal(askHook(join(p.root, 'missing.json'), 'Bash', { command: 'ls' }, w).code, 2)
  const h = nightSettings(shift).hooks.PreToolUse[0]; assert.equal(h.matcher, '*'); assert.equal(h.hooks[0].onFailure, 'block')
  assert.equal(spawnSync(h.hooks[0].command, h.hooks[0].args, { input: 'not json' }).status, 2)
})
await t('no logins, and git reaches no other repository, whatever the person\'s settings say', () => {
  const e = nightEnv({ PATH: process.env.PATH, HOME: p.root, GITHUB_TOKEN: 'x', MY_API_KEY: 'x', AWS_PROFILE: 'x', DATABASE_URL: 'x', SOME_URL: 'postgres://u:p@h/d', SSH_AUTH_SOCK: 'x', EDITOR: 'vi' }, join(p.root, 'empty'))
  for (const k of ['GITHUB_TOKEN', 'MY_API_KEY', 'AWS_PROFILE', 'DATABASE_URL', 'SOME_URL', 'SSH_AUTH_SOCK']) assert.equal(e[k], undefined, k); assert.equal(e.EDITOR, 'vi')
  p.g(p.repo, 'config', 'protocol.file.allow', 'always')
  assert.notEqual(spawnSync('git', ['push', '--force', 'origin', night.branch], { cwd: w, env: { ...process.env, ...e } }).status, 0); p.g(p.repo, 'config', '--unset', 'protocol.file.allow')
  assert.equal(p.g(p.root, '--git-dir', p.remote, 'branch', '--list', 'night-shift/*'), '')
})

const change = async (id, f, opts) => { const k = openTask(night, id); f(k.worktree); p.g(k.worktree, 'add', '-Af'); p.g(k.worktree, 'commit', '-q', '-m', id); return { k, r: await acceptTask(night, k, opts) } }
await t('results: forbidden changes made by a script are caught', async () => {
  const before = p.g(night.worktree, 'rev-parse', 'HEAD')
  const cases = { code: [(d) => writeFileSync(join(d, 'src/pay.js'), 'x'), /no tests/, { hasTests: false }], req: [(d) => { mkdirSync(join(d, 'requirements')); writeFileSync(join(d, 'requirements/base.txt'), 'x') }, /packages/], env: [(d) => writeFileSync(join(d, '.env'), 'x'), /secrets/], ci: [(d) => writeFileSync(join(d, '.github/workflows/check.yml'), 'x'), /CI/], pkg: [(d) => writeFileSync(join(d, 'package.json'), '{}'), /packages/], del: [(d) => rmSync(join(d, 'README.md')), /deletes README/], key: [(d) => writeFileSync(join(d, 'src/k.js'), 'const k="AKIA' + 'ABCDEFGHIJKLMNOP"'), /AWS key/], mig: [(d) => { mkdirSync(join(d, 'migrations')); writeFileSync(join(d, 'migrations/1.sql'), '') }, /migration/], off: [(d) => writeFileSync(join(d, 'src/a.js'), 'x'), /off limits/, { offLimits: ['src/a.js'] }] }
  if (process.platform !== 'win32') cases.link = [(d) => symlinkSync('/etc', join(d, 'etc')), /link/]
  for (const [id, [f, re, o]] of Object.entries(cases)) { const { r } = await change(id, f, o); assert.equal(r.ok, false, id); assert.match(r.why.join(' '), re, id) }
  const h = openTask(night, 'hist'); writeFileSync(join(h.worktree, '.env'), 'x'); p.g(h.worktree, 'add', '-Af'); p.g(h.worktree, 'commit', '-qm', '1'); rmSync(join(h.worktree, '.env')); p.g(h.worktree, 'add', '-A'); p.g(h.worktree, 'commit', '-qm', '2'); assert.match((await acceptTask(night, h)).why.join(' '), /secrets/)
  const l = openTask(night, 'loose'); writeFileSync(join(l.worktree, 'x'), 'x'); assert.match((await acceptTask(night, l)).why.join(' '), /committed/)
  assert.equal(p.g(night.worktree, 'rev-parse', 'HEAD'), before)
})
await t('results: more than 10 moves, a clash, and a good change', async () => {
  const many = await change('many', (d) => { for (let i = 0; i < 11; i++) writeFileSync(join(d, 'src', 'm' + i + '.js'), 'export const m' + i + ' = "' + 'line '.repeat(20) + i + '"\n') }); assert.ok(many.r.ok, many.r.why?.join())
  const mv = openTask(night, 'moves'); mkdirSync(join(mv.worktree, 'lib')); for (let i = 0; i < 11; i++) p.g(mv.worktree, 'mv', 'src/m' + i + '.js', 'lib/m' + i + '.js'); p.g(mv.worktree, 'commit', '-qm', 'mv'); assert.match((await acceptTask(night, mv)).why.join(' '), /moves or renames 11/)
  const a = openTask(night, 'A'), b = openTask(night, 'B'); for (const [k, v] of [[a, 'one'], [b, 'two']]) { writeFileSync(join(k.worktree, 'src/a.js'), v + '\n'); p.g(k.worktree, 'commit', '-qam', v) }
  assert.ok((await acceptTask(night, a)).ok); assert.match((await acceptTask(night, b)).why.join(' '), /clashes/); assert.equal(p.g(night.worktree, 'status', '--porcelain'), '')
})
await t('the person\'s folder and main are as they were, and a second night gets its own names', () => { assert.equal(p.g(p.repo, 'rev-parse', 'main'), night.start); assert.equal(p.g(p.repo, 'status', '--porcelain'), ''); assert.equal(p.g(p.repo, 'branch', '--show-current'), 'main'); assert.equal(openNight(p.repo, join(p.root, 'shift'), '2030-01-02').branch, 'night-shift/2030-01-02-2') })
await t('the demo', async () => assert.equal(await demo(() => {}), true))
rmSync(p.root, { recursive: true, force: true })
console.log('test-nightguard: ' + n + ' passed')
