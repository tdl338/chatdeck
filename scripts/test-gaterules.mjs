#!/usr/bin/env node
// Tests for the task-board gate's fixed rules (bin/gaterules.mjs, wired into bin/taskgate.mjs).
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const home0 = mkdtempSync(join(tmpdir(), 'gaterules-'))
process.env.HERDR_APP_HOME = join(home0, '.config', 'herdr-app')
const R = await import(pathToFileURL(join(root, 'gaterules.mjs')).href)
const G = await import(pathToFileURL(join(root, 'taskgate.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const HOME = '/Users/someone', WT = '/Users/someone/repo/.claude/worktrees/me'
const ctx = (allowed = [], env = {}) => ({ cwd: WT, worktree: WT, home: HOME, env, tmp: '/private/tmp', allowed: new Set(allowed) })
const bash = (command, allowed, env) => R.checkRules('Bash', { command }, ctx(allowed, env))
const kind = (c, a, env) => { const r = bash(c, a, env); return r ? r.kind + ':' + r.action : null }

await t('push, pr, release are refused in every spelling, and allowed once the person said so', () => {
  for (const c of ['git push', 'git push origin main', 'git -C /x push', 'cd x && git push --force', 'echo hi; git push', 'bash -c "git push"', 'sudo git push', 'GIT_X=1 git push', '$(git push)']) assert.equal(kind(c), 'push:deny', c)
  assert.equal(kind('gh pr create --fill'), 'pr:deny'); assert.equal(kind('gh pr merge 3'), 'pr:deny'); assert.equal(kind('gh -R a/b pr merge 3'), 'pr:deny'); assert.equal(kind('gh release create v1'), 'release:deny')
  assert.equal(kind('git push', ['push']), null); assert.equal(kind('gh pr create', ['pr']), null); assert.equal(kind('gh release create', ['release']), null)
})
await t('everything else passes', () => {
  for (const c of ['git status', 'git log --oneline', 'git push --dry-run', 'gh pr view 3', 'gh pr list', 'gh issue create', 'echo "git push"', 'grep push file', 'ls ~/.config/herdr-app', 'cat ~/.config/herdr-app/x', 'cp ~/.config/herdr-app/x /tmp/x', 'node ~/.config/herdr-app/mods/chatdeck/bin/team.mjs board', 'rm -rf node_modules', 'rm file', 'rm -rf /tmp/x', 'rm -rf /private/tmp/claude-1/s']) assert.equal(kind(c), null, c)
  assert.equal(R.checkRules('Read', { file_path: HOME + '/.config/herdr-app/x' }, ctx()), null); assert.equal(R.checkRules('Edit', { file_path: WT + '/a.js' }, ctx()), null)
})
await t('writes under the installed Chatdeck and ~/.local/bin are refused', () => {
  for (const c of ['cp x ~/.config/herdr-app/mods/chatdeck/a', 'mv a $HOME/.local/bin/team', 'echo x > ~/.config/herdr-app/f', 'echo x >> /Users/someone/.local/bin/t', 'echo x >/Users/someone/.local/bin/t', 'sed -i s/a/b/ ~/.config/herdr-app/f', 'tee ~/.local/bin/x', 'ln -s a ~/.local/bin/b', 'rm ~/.config/herdr-app/f', 'chmod +x ~/.local/bin/team', 'install -m 755 a ~/.local/bin/a']) assert.equal(kind(c), 'install:deny', c)
  assert.equal(R.checkRules('Write', { file_path: HOME + '/.config/herdr-app/mods/a.js' }, ctx()).kind, 'install'); assert.equal(R.checkRules('Edit', { file_path: '~/.local/bin/team' }, ctx()).kind, 'install')
  assert.equal(kind('cp x ~/.local/bin/a', ['install']), null); assert.equal(kind('cd ~/.local/bin && touch t'), 'install:deny', 'after a cd')
})
await t('C1: redirects that only move a descriptor or write to /dev/null are not writes (and real ones still are)', () => {
  const AH = '~/.config/herdr-app'
  // run from inside the installed folder, so that a wrongly read target (&1, &2) would resolve under it: that was the false positive
  for (const redir of ['2>&1', '>&2', '1>&2', '&>/dev/null', '2>/dev/null', '>/dev/null', '>/dev/null 2>&1', '2>&1 >/dev/null', '2> /dev/null', '> /dev/null', '>&-', '&>> /dev/null'])
    assert.equal(kind('cd ' + AH + " && node -e 'x' " + redir), null, redir)
  assert.equal(kind("node -e 'x' 2>&1 | head; ls " + AH), null, 'the original report')
  for (const c of ['cd ' + AH + ' && echo x > f', 'echo x 2>' + AH + '/f', 'echo x >& ' + AH + '/f', 'echo x >&' + AH + '/f', 'echo x &>' + AH + '/f', 'echo x > ' + AH + '/f 2>&1', 'cd ' + AH + ' && node x 2>err.txt', 'cd ' + AH + ' && echo x >>f', 'cd ' + AH + ' && echo x >& f'])
    assert.equal(kind(c), 'install:deny', c)
})
await t('C6: a team session writes its own team documents (specs, scout) and nothing else under the app home', () => {
  const T = HOME + '/.config/herdr-app/chatdeck-data/teams/', c2 = (team) => ({ ...ctx(), team })
  const W = (p, team) => R.checkRules('Write', { file_path: p }, c2(team))
  assert.equal(W(T + 'chatdeck/specs/task-tracking.md', 'chatdeck'), null); assert.equal(W(T + 'chatdeck/scout/x.md', 'chatdeck'), null); assert.equal(W('~/.config/herdr-app/chatdeck-data/teams/chatdeck/specs/a.md', 'chatdeck'), null)
  assert.equal(R.checkRules('Edit', { file_path: T + 'chatdeck/specs/sub/a.md' }, c2('chatdeck')), null)
  for (const [p, team] of [[T + 'other/specs/a.md', 'chatdeck'], [T + 'chatdeck/specs/a.md', 'other'], [T + 'chatdeck/specs/a.md', undefined], [T + 'chatdeck/specs/../board.json', 'chatdeck'], [T + 'chatdeck/board.json', 'chatdeck'], [T + 'chatdeck/decisions.json', 'chatdeck'], [T + 'chatdeck/specsx/a.md', 'chatdeck'], [T + 'chatdeck/scout/../../chatdeck/log.jsonl', 'chatdeck'], [HOME + '/.config/herdr-app/mods/chatdeck/bin/team.mjs', 'chatdeck'], [T + 'chatdeck/specs/a.md', '..'], [T + '../teams/other/specs/a.md', 'chatdeck']])
    assert.equal(W(p, team)?.kind, 'install', p + ' as ' + team)
  const B = (command, team) => R.checkRules('Bash', { command }, c2(team))
  assert.equal(B('cp /tmp/s.md ' + T + 'chatdeck/specs/s.md', 'chatdeck'), null); assert.equal(B('cat x > ' + T + 'chatdeck/scout/n.md', 'chatdeck'), null); assert.equal(B('mkdir -p ' + T + 'chatdeck/specs', 'chatdeck'), null)
  assert.equal(B('cp /tmp/s.md ' + T + 'other/specs/s.md', 'chatdeck')?.kind, 'install'); assert.equal(B('cp /tmp/s.md ' + T + 'chatdeck/specs/s.md')?.kind, 'install'); assert.equal(B('echo x > ' + T + 'chatdeck/specs/../board.json', 'chatdeck')?.kind, 'install'); assert.equal(B('rm ' + T + 'chatdeck/board.json', 'chatdeck')?.kind, 'install')
})
await t('rm -r outside the worktree is a question; inside it, in the temp folder, or allowed it is not', () => {
  for (const c of ['rm -rf /Users/someone/other', 'rm -rf ~', 'rm -r ../..', 'rm -rf /', 'rm -fr $X/a', 'rm -Rf /Users/someone/repo/src', 'cd /x && rm -rf y']) assert.equal(kind(c), 'rm:ask', c)
  assert.equal(kind('rm -rf src build'), null); assert.equal(kind('rm -rf ' + WT + '/dist'), null); assert.equal(kind('rm -rf ../me/x'), null)
  assert.equal(kind('rm -rf /Users/someone/other', ['rm']), null)
  // temp folders: by path, by $TMPDIR, by a variable the command set itself, by mktemp
  for (const c of ['rm -rf /private/tmp/claude-501/s/1/scratch/sd.1', 'rm -rf /tmp/x', 'rm -rf "/var/folders/ab/cd/T/x"', 'rm -rf $TMPDIR/x', 'rm -rf "${TMPDIR}/x/y"', 'rm -rf ${TMPDIR:-/tmp}/x', 'D=$(mktemp -d); ls $D; rm -rf "$D"', 'D=$(mktemp -d /private/tmp/foo.XXXX) && rm -rf $D', 'D=`mktemp -d`; rm -rf $D/sub', 'T=/tmp/a; rm -rf $T/b', 'D=$(mktemp -d -p /private/tmp); rm -r $D', 'cd /tmp && rm -rf x', 'export D=/private/tmp/q\nrm -rf $D'])
    assert.equal(kind(c, [], { TMPDIR: '/var/folders/ab/cd/T/' }), null, c)
  for (const c of ['rm -rf $TMPDIR', 'rm -rf /tmp', 'rm -rf /private/tmp/*', 'rm -rf /tmp/.*', 'rm -rf $TMPDIR/../..', 'rm -rf $UNSET/x', 'D=$(mktemp -d -p /Users/someone); rm -rf $D', 'D=~; rm -rf $D', 'D=/tmp/a; D2=$D/..; rm -rf $D2', 'rm -rf $(mktemp -d)', 'D=$(mktemp -d); cd /Users/someone; rm -rf $D/../../x'])
    assert.equal(kind(c, [], { TMPDIR: '/var/folders/ab/cd/T/' }), 'rm:ask', c)
})
await t('decisions: allow and forbid, kinds, all, later wins', () => {
  const A = (...texts) => [...R.allowedKinds(texts.map((text) => ({ text })))].sort().join(',')
  assert.equal(A('allow push'), 'push'); assert.equal(A('allow push, pr'), 'pr,push'); assert.equal(A('allow all'), 'install,pr,push,release,rm')
  assert.equal(A('allow push', 'forbid push'), ''); assert.equal(A('allow all', 'forbid release'), 'install,pr,push,rm'); assert.equal(A('Release v1 is fine'), ''); assert.equal(A('allow nothing'), '')
})
await t('C2: a decision with a note counts by its start (allow, forbid, every kind)', () => {
  const A = (...texts) => [...R.allowedKinds(texts.map((text) => ({ text })))].sort().join(',')
  for (const k of R.KINDS) { assert.equal(A('allow ' + k + ' (any explanation)'), k, k); assert.equal(A('allow ' + k + ' (x)', 'forbid ' + k + ' (the person changed their mind)'), '', k) }
  assert.equal(A('allow install (any explanation)'), 'install'); assert.equal(A('Allow install: the person said so in chat'), 'install'); assert.equal(A('allow push and pr, thanks'), 'pr,push'); assert.equal(A('allow push pr (both)'), 'pr,push')
  assert.equal(A('allow all (they trust the team today)'), 'install,pr,push,release,rm'); assert.equal(A('allow all', 'forbid release, push -- after release 0.1.23'), 'install,pr,rm'); assert.equal(A('allow install', 'forbid install -- after install-dev feat/x'), '')
  assert.equal(A('allow install\n\nContext: a.md'), 'install'); assert.equal(A('allow install -- once'), 'install'); assert.equal(A('forbid install (not now)'), '')
  for (const no of ['allow installation', 'allow nothing', 'allow', 'allow the install', "don't allow push", 'Release v1 is fine', 'allow install-dev on friday', 'allowed push']) assert.equal(A(no), '', no)
  assert.deepEqual(R.parseDecision('allow install (any explanation)'), { verb: 'allow', kinds: ['install'], tools: [], once: false, until: null, note: 'any explanation', clear: true }); assert.equal(R.parseDecision('hello'), null)
})
await t('the gate refuses before looking at the board, tells how to allow it, and a decision lifts it', () => {
  const team = 'tg', d = join(process.env.HERDR_APP_HOME, 'chatdeck-data', 'teams', team); mkdirSync(d, { recursive: true })
  const run = (command) => G.runGate(['--team', team, '--name', 'w'], { tool_name: 'Bash', tool_input: { command }, cwd: WT }, { HERDR_APP_HOME: process.env.HERDR_APP_HOME }, WT)
  let r = run('git push origin x'); assert.equal(r.code, 2); assert.match(r.err, /git push/); assert.match(r.err, /team decided "allow push"/)
  r = run('rm -rf /Users/someone/other'); assert.equal(r.code, 0); assert.equal(JSON.parse(r.out).hookSpecificOutput.permissionDecision, 'ask')
  writeFileSync(join(d, 'decisions.json'), JSON.stringify([{ id: 'D1', text: 'allow push' }]))
  r = run('git push origin x'); assert.doesNotMatch(r.err, /git push/, 'no longer refused by the rule (the board decides next)')
  assert.equal(run('gh pr create').code, 2)
})
await t('C6 through the gate: a member writes its own team\'s specs and scout, not another team\'s folder or the team\'s board', () => {
  const app = process.env.HERDR_APP_HOME, team = 'tg'; mkdirSync(join(app, 'chatdeck-data', 'teams', team), { recursive: true })
  const run = (tool_name, tool_input) => G.runGate(['--team', team, '--name', 'w'], { tool_name, tool_input, cwd: WT }, { HERDR_APP_HOME: app }, WT)
  const T = (t, ...p) => join(app, 'chatdeck-data', 'teams', t, ...p)
  for (const f of [T(team, 'specs', 'a.md'), T(team, 'scout', 'x.md')]) { const r = run('Write', { file_path: f, content: 'x' }); assert.doesNotMatch(r.err || '', /installed Chatdeck/, f) }
  for (const f of [T('other', 'specs', 'a.md'), T(team, 'board.json'), T(team, 'specs', '..', 'board.json')]) { const r = run('Write', { file_path: f, content: 'x' }); assert.equal(r.code, 2, f); assert.match(r.err, /installed Chatdeck/, f) }
  const r = run('Bash', { command: 'cp /tmp/s.md ' + T(team, 'specs', 's.md') }); assert.doesNotMatch(r.err || '', /installed Chatdeck/)
  assert.match(run('Bash', { command: 'cp /tmp/s.md ' + T('other', 'specs', 's.md') }).err, /installed Chatdeck/)
  const n = run('Bash', { command: "cd " + app + " && node -e 'x' 2>&1" }); assert.doesNotMatch(n.err || '', /installed Chatdeck/, 'a 2>&1 inside the app home')
})
await t('cd $VAR after VAR=/tmp/x resolves; an absolute rm target stands even when cd is unknown', () => {
  assert.equal(kind('S=/private/tmp/x && cd $S && ls; cd /; rm -rf $S'), null)
  assert.equal(kind('S=/private/tmp/x && cd $S'), null)
  assert.equal(kind('S=/private/tmp/x && cd $S; rm -rf $S'), null)
  assert.equal(kind('cd $UNKNOWN; rm -rf rel/path'), 'rm:ask')
  assert.equal(kind('S=/private/tmp/x && cd $S; rm -rf /etc/x'), 'rm:ask')
  assert.equal(kind('cd $UNKNOWN; rm -rf /private/tmp/y'), null)
  assert.equal(kind('cd $UNKNOWN; rm -rf $S/y'), 'rm:ask')
})
await t('T70: a heredoc feeding cat or tee is text: "git push" in its body passes', () => {
  for (const c of ["cat <<'EOF'\ngit push\nEOF", 'cat <<EOF > f\nrun git push now\nEOF', "cat > f <<'E'\ngit push\nE", "tee f <<'E'\ngit push\nE\nls", "cat <<-'E'\n\tgit push\n\tE",
    "git commit -m \"$(cat <<'EOF'\nwhy git push is refused\nEOF\n)\"", 'git tag -a v1 -m "$(cat <<\'E\'\ngit push\nE\n)"'])
    assert.equal(kind(c), null, c)
})
await t('T70: every consumer that runs its input still reads the body as commands (bypass tests)', () => {
  const body = '\ngit push\nE'
  for (const c of ['bash <<E' + body, "sh <<'E'" + body, 'env bash <<E' + body, '/bin/bash <<E' + body, 'zsh <<E' + body, "awk 'BEGIN{}' <<E" + body, 'xargs -I{} sh -c {} <<E' + body, 'python3 <<E' + body,
    'node <<E' + body, 'ssh host <<E' + body, 'unknowncmd <<E' + body, 'sudo bash <<E' + body, 'sh -c "$(cat <<\'E\'' + body + '\n)"',
    "cat <<'E' | sh" + body, "cat <<'E' | bash -s" + body, "cat <<'E' |\nsh" + body, "x=$(cat <<'E'" + body + '\n); sh -c "$x"', 'perl <<E' + body, 'parallel <<E' + body])
    assert.equal(kind(c), 'push:deny', c)
})
await t('T70: the allowlist is narrow: substitutions in an unquoted body, no terminator, text after the heredoc, rm in a body to a shell', () => {
  assert.equal(kind('cat <<E\n$(git push)\nE'), 'push:deny'); assert.equal(kind('cat <<E\n`git push`\nE'), 'push:deny'); assert.equal(kind('cat <<E\n${x:-$(git push)}\nE'), 'push:deny')
  assert.equal(kind('cat <<E > >(bash)\ngit push\nE'), 'push:deny', 'process substitution'); assert.equal(kind("cat <<'E' > x.sh && sh x.sh\ngit push\nE"), 'push:deny'); assert.equal(kind('cat <<E < <(x)\ngit push\nE'), 'push:deny')
  assert.equal(kind("cat <<'E' > f 2>&1\ngit push\nE"), null); assert.equal(kind("cat <<'E' >> f\ngit push\nE"), null)
  assert.equal(kind('cat <<E\ngit push\n'), 'push:deny', 'no terminator: nothing skipped')
  assert.equal(kind('cat <<E\nhi\nE\ngit push'), 'push:deny'); assert.equal(kind('cat <<E\nhi\nE; git push'), 'push:deny'); assert.equal(kind("cat <<'E' && git push\nx\nE"), 'push:deny')
  assert.equal(kind("cat <<'E'\nx\nE\nbash <<'F'\ngit push\nF"), 'push:deny'); assert.equal(kind("cat <<'E' > ~/.local/bin/t\nx\nE"), 'install:deny', 'the redirect is still read')
  assert.equal(kind("bash <<'E'\nrm -rf /etc/x\nE"), 'rm:ask'); assert.equal(kind("cat <<'E'\nrm -rf /etc/x\nE"), null)
  assert.equal(kind("git log -m \"$(cat <<'E'\ngit push\nE\n)\"; git push"), 'push:deny'); assert.equal(kind("git log $(cat <<'E'\ngit push\nE\n)"), 'push:deny', 'only commit and tag')
  assert.equal(kind("echo $(cat <<'E'\ngit push\nE\n)"), 'push:deny', 'a substitution into echo is not on the list')
})
await t('T70: gh read-only (release list/view, pr list/view, api GET) passes; writes stay refused', () => {
  for (const c of ['gh release list', 'gh release view v1', 'gh -R a/b release view v1 --json name', 'gh release list --repo a/b', 'gh pr list', 'gh pr view 3', 'gh api repos/a/b/releases', 'gh api -X GET repos/a/b/pulls'])
    assert.equal(kind(c), null, c)
  for (const c of ['gh release create v1', 'gh release delete v1', 'gh release upload v1 f', 'gh release edit v1', 'gh release', 'gh -R a/b release create v1'])
    assert.equal(kind(c), 'release:deny', c)
  assert.equal(kind('gh pr create'), 'pr:deny'); assert.equal(kind('gh pr merge 3'), 'pr:deny'); assert.equal(kind('echo ok; gh release list; gh release create v1'), 'release:deny')
})
await t('T180 (b): a > inside quotes or in the body of a script-interpreter heredoc is not a redirect (real redirects still are)', () => {
  const AH = HOME + '/.config/herdr-app', cwd = { ...ctx(), cwd: AH + '/mods/chatdeck' } // inside the installed folder: a wrongly read "20" would resolve under it
  const k = (c) => { const r = R.checkRules('Bash', { command: c }, cwd); return r ? r.kind + ':' + r.action : null }
  for (const c of ["grep -c '>20' " + AH + '/log', 'grep -c ">20" ' + AH + '/log', "echo 'a >b' " + AH + '/x', 'echo a\\>b ' + AH + '/x', "python3 -c 'print(1>2)' " + AH + '/x',
    "python3 - <<'E'\nrows = [r for r in open('" + AH + "/log') if len(r)>20]\nprint(len(rows) > 3)\nE", "node - <<'E'\nif (a >20) console.log(1)\nE"])
    assert.equal(k(c), null, c)
  for (const c of ['echo x > ' + AH + '/f', 'echo x >"' + AH + '/f"', 'echo x 2>' + AH + '/f', "echo 'a>b' > " + AH + '/f', "python3 - <<'E' > " + AH + "/f\nprint(1>2)\nE", "bash - <<'E'\necho x > " + AH + "/f\nE"])
    assert.equal(k(c), 'install:deny', c)
})
await t('T180 (a): VAR=path and a for loop over literal names are read; an unresolvable variable still asks', () => {
  const S = '/private/tmp/claude-1/s/1/scratchpad'
  for (const c of ['S=' + S + '; rm -rf $S/x', 'S=' + S + '; for f in a b; do rm -r $S/$f.moved; done', 'cd / && S=' + S + '; for f in a.txt b-c; do rm -r "$S/$f"; done', 'D=$(mktemp -d); rm -rf $D/src', 'for f in x y; do rm -rf /tmp/z/$f; done'])
    assert.equal(kind(c), null, c)
  for (const c of ['rm -rf $D/src', 'for f in $(ls); do rm -r /tmp/z/$f; done', 'for f in *; do rm -r /tmp/z/$f; done', 'for f in ../../x; do rm -r /tmp/z/$f; done', 'S=' + S + '; for f in a ../../../../../../etc; do rm -r $S/$f; done', 'for f in a b; do rm -rf $X/$f; done', 'S=' + S + '; rm -rf $S/../../../../../../x', 'TMPDIR=/Users/other; rm -rf $TMPDIR/p', 'for f in a; do rm -rf /Users/other/$f; done'])
    assert.equal(kind(c), 'rm:ask', c)
})
await t('T180 (c): a team function wrapper is the team CLI (team branches --prune is seen through it)', () => {
  const w = 't(){ node ' + HOME + '/.config/herdr-app/mods/chatdeck/bin/team.mjs "$@"; }; '
  assert.equal(kind(w + 't board'), null); assert.equal(kind(w + 't branches --prune'), 'rm:ask'); assert.equal(kind(w + 't branches --prune --dry'), null)
  assert.deepEqual([...R.teamFunctions(w + 't board; node x.js')], ['t']); assert.equal(R.teamFunctions('t(){ node a.js "$@"; }').size, 0)
})
rmSync(home0, { recursive: true, force: true })
await t('what "$(...)" and "`...`" run is checked too; a commit message in a heredoc is not', () => {
  for (const c of ['echo "$(git push)"', 'OUT="$(git push 2>&1)"', 'echo "x `git push` y"', 'echo "a $(echo "b $(git push)")"', 'echo "$(ls # it\'s (\ngit push)"', 'x "$(cat <<\'E\'\ndon\'t )\nE\ngit push)"']) assert.equal(kind(c), 'push:deny', c)
  for (const c of ["echo '$(git push)'", 'echo "\\$(git push)"', 'echo "$((1 + 2))"', 'git commit -m "$(cat <<\'EOF\'\nDon\'t run git push here (yet\n\n"quoted" $(git push)\nEOF\n)"', 'echo "$(git status)" "git push"']) assert.equal(kind(c), null, c)
  assert.equal(kind('git commit -m "$(cat <<\'EOF\'\nit\'s\nEOF\n)" && git push'), 'push:deny')
})
if (!process.exitCode) process.stdout.write('gaterules: ' + passed + ' tests passed\n')
await t('R1: "approve release A<n>" is one pending approval, "spent release A<n>" closes it, and it is no allow decision', () => {
  assert.deepEqual(R.parseReleaseApproval('approve release A14 -- Q15'), { verb: 'approve', request: 'A14' })
  assert.equal(R.parseReleaseApproval('approve release'), null); assert.equal(R.parseReleaseApproval('allow release'), null)
  assert.equal(R.parseDecision('approve release A14'), null)
  const d = (...x) => x.map((text) => ({ text }))
  assert.deepEqual(R.pendingReleaseApprovals(d('approve release A14')), ['A14'])
  assert.deepEqual(R.pendingReleaseApprovals(d('approve release A14', 'spent release A14 -- after release 0.1.23')), [])
  assert.deepEqual(R.pendingReleaseApprovals(d('approve release A14', 'spent release A14', 'approve release A14', 'approve release A15')), ['A14', 'A15'])
  assert.equal(R.allowedKinds(d('approve release A14')).size, 0, 'opens nothing by itself')
})
await t('a comment is not a command, and does not hide the line after it', () => {
  assert.equal(kind('ls # then git push'), null); assert.equal(kind("# don't\ngit push"), 'push:deny'); assert.equal(kind('echo a#b; git push'), 'push:deny'); assert.equal(kind('echo "# x"; git push'), 'push:deny')
  assert.equal(kind("# the `x` branch isn't pushed yet\ngit push"), 'push:deny'); assert.equal(kind('# afterwards run `git push` by hand\nls'), null); assert.equal(kind('echo `ls # list`; git push'), 'push:deny')
})
await t('a command run through timeout, env, nice and the like is still that command', () => {
  for (const c of ['timeout 60 git push', 'timeout -k 5 60 git push', 'timeout --signal KILL 1m git push', 'env -u FOO git push', 'sudo -u me git push', 'nice -n 5 git push', 'stdbuf -oL git push', 'command git push', 'time git push']) assert.equal(kind(c), 'push:deny', c)
  assert.equal(kind('timeout 60 git status'), null); assert.equal(kind('command -v git'), null)
})
await t('a copy with a redirect or -t is judged by where it copies to', () => {
  for (const c of ['cp x ~/.local/bin/a 2>/dev/null', 'cp x ~/.local/bin/a > out.txt', 'mv x ~/.local/bin/a 2> err', 'cp -t ~/.local/bin x']) assert.equal(kind(c), 'install:deny', c)
  assert.equal(kind('cp ~/.local/bin/a . 2>/dev/null'), null)
})
await t('PowerShell: a backslash is part of a path, a backtick the escape', () => {
  const ps = (command) => { const r = R.checkRules('PowerShell', { command }, ctx()); return r ? r.kind + ':' + r.action : null }
  assert.equal(ps('cd C:\\work\\; git push'), 'push:deny'); assert.equal(ps('Write-Output "a`"b"; git push'), 'push:deny'); assert.equal(ps('git `\n push'), 'push:deny')
  assert.equal(ps('Remove-Item -Recurse -Force C:\\Users\\someone\\docs'), 'rm:ask'); assert.equal(ps('rm -r C:\\Users\\someone\\docs'), 'rm:ask'); assert.equal(ps('Get-ChildItem C:\\work'), null)
})
