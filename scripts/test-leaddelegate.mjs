#!/usr/bin/env node
// T113: the lead delegates heavy work. Its Bash gate (the --reads-only hook) refuses install-dev, release, git merge/rebase, test-suite loops and long builds with the delegate command;
// spot checks and bookkeeping stay allowed; CHATDECK_LEAD_SELF=<why> lets one through and logs it; members are unaffected.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'leaddel-'))), app = join(tmp, '.config', 'herdr-app'), td = join(app, 'chatdeck-data', 'teams', 'tt')
mkdirSync(td, { recursive: true }); process.env.HERDR_APP_HOME = app
const R = await import(pathToFileURL(join(ROOT, 'gaterules.mjs')).href), G = await import(pathToFileURL(join(ROOT, 'taskgate.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const env = { ...process.env, HERDR_APP_HOME: app, HC_TERMINAL_ID: '', CHATDECK_NO_WATCHDOG: '1' }; delete env.CHATDECK_LEAD_SELF; delete env.CHATDECK_NO_GATE
const lead = (command, e = env) => G.runGate(['--team', 'tt', '--name', 'lead', '--reads-only'], { tool_name: 'Bash', tool_input: { command }, cwd: tmp }, e, tmp)

await t('heavy: install-dev, release, merge, rebase, suite loops, npm test, selftest, builds (also inside team check, sh -c, cd &&, other wrappers)', () => {
  for (const c of ['team install-dev feat/x', 'team ship feat/a fix/b', 'node /x/mods/chatdeck/bin/team.mjs --team chatdeck ship feat/a', 'node /x/mods/chatdeck/bin/team.mjs release 0.1.24', 'team --team chatdeck release', 'git merge feat/x', 'git -C /repo rebase origin/main', 'cd /r && git merge --no-edit feat/y',
    'for f in scripts/test-*.mjs; do node $f; done', "team check sh -c 'for f in scripts/test-*.mjs; do node $f >/dev/null 2>&1 || echo FAIL $f; done'", 'npm test', 'npm run test:unit', 'node --test', 'node mods/chatdeck/bin/selftest.mjs', 'npm run build', 'cargo build --release', 'time make', 'env A=1 team install-dev x'])
    assert.ok(R.leadHeavy(c), 'should be heavy: ' + c)
})
await t('allowed: spot checks and bookkeeping (merge-base, merge --abort, one test file, git log/diff, team board/task/verify, ls and grep of test files)', () => {
  for (const c of ['git merge-base HEAD main', 'git merge --abort', 'git rebase --abort', 'node scripts/test-render.mjs', 'git log --oneline -5', 'git diff --stat', 'team board', 'team task done T1 "x"', 'team verify T5', 'team decided "ok"',
    'ls scripts/test-*.mjs', 'rg "test-\\*" scripts', 'cat scripts/test-a.mjs', 'node --check mods/chatdeck/bin/team.mjs', 'team check node scripts/test-a.mjs', 'git status --short', 'grep -n merge CHANGELOG.md', 'echo "team install-dev"'])
    assert.equal(R.leadHeavy(c), null, 'should be allowed: ' + c)
})
await t('the lead gate refuses a heavy command (exit 2) with the delegate command and the override token', () => {
  const r = lead('team install-dev feat/x'); assert.equal(r.code, 2); assert.match(r.err, /Not run by the lead: team install-dev is heavy work/); assert.match(r.err, /team start <name> ".*" --role implementer --helper short --task/); assert.match(r.err, /CHATDECK_LEAD_SELF=<why>/)
  assert.match(lead("team check sh -c 'for f in scripts/test-*.mjs; do node $f; done'").err, /a test-suite loop/)
  assert.equal(lead('git merge feat/z').code, 2)
})
await t('the same commands are allowed when light, and for non-Bash tools', () => {
  assert.equal(lead('team board').code, 0); assert.equal(lead('git merge-base a b').code, 0); assert.equal(lead('node scripts/test-x.mjs').code, 0)
  assert.equal(G.runGate(['--team', 'tt', '--name', 'lead', '--reads-only'], { tool_name: 'Grep', tool_input: { pattern: 'git merge' }, cwd: tmp }, env, tmp).code, 0)
})
await t('the override (inline CHATDECK_LEAD_SELF=<why>, or in the environment) lets it through and is logged with the command', () => {
  const r = lead('CHATDECK_LEAD_SELF=helper-down team install-dev feat/x'); assert.equal(r.code, 0, r.err)
  assert.match(readFileSync(join(td, 'log.jsonl'), 'utf8'), /lead ran team install-dev itself \(helper-down\): CHATDECK_LEAD_SELF=helper-down team install-dev feat\/x/)
  assert.equal(lead('git merge feat/q', { ...env, CHATDECK_LEAD_SELF: 'emergency' }).code, 0)
})
await t('a member (not the lead hook) is not affected by this check', () => {
  const r = G.runGate(['--team', 'tt', '--name', 'dev'], { tool_name: 'Bash', tool_input: { command: 'git merge feat/x' }, cwd: tmp }, env, tmp)
  assert.doesNotMatch(r.err, /Not run by the lead/)
})
console.log('leaddelegate: ' + passed + ' tests passed')
