#!/usr/bin/env node
// Tests for the task-board gate's fixed rules (bin/gaterules.mjs, wired into bin/taskgate.mjs).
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
await t('the gate refuses before looking at the board, tells how to allow it, and a decision lifts it', () => {
  const team = 'tg', d = join(process.env.HERDR_APP_HOME, 'chatdeck-data', 'teams', team); mkdirSync(d, { recursive: true })
  const run = (command) => G.runGate(['--team', team, '--name', 'w'], { tool_name: 'Bash', tool_input: { command }, cwd: WT }, { HERDR_APP_HOME: process.env.HERDR_APP_HOME }, WT)
  let r = run('git push origin x'); assert.equal(r.code, 2); assert.match(r.err, /git push/); assert.match(r.err, /team decided "allow push"/)
  r = run('rm -rf /Users/someone/other'); assert.equal(r.code, 0); assert.equal(JSON.parse(r.out).hookSpecificOutput.permissionDecision, 'ask')
  writeFileSync(join(d, 'decisions.json'), JSON.stringify([{ id: 'D1', text: 'allow push' }]))
  r = run('git push origin x'); assert.doesNotMatch(r.err, /git push/, 'no longer refused by the rule (the board decides next)')
  assert.equal(run('gh pr create').code, 2)
})
rmSync(home0, { recursive: true, force: true })
if (!process.exitCode) process.stdout.write('gaterules: ' + passed + ' tests passed\n')
