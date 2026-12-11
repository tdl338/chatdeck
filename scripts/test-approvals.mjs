// Tests for approval tracking (bin/approvals.mjs, the gate's log, team stats approvals).
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { parseDialog } from '../mods/chatdeck/bin/dialog.mjs'
import { commandClass, dialogClass, answerKind, isPermission, rollup, rollupText, tracker, CANDIDATE_MIN } from '../mods/chatdeck/bin/approvals.mjs'
let n = 0
const t = (name, f) => { try { f(); n++; console.log('ok', name) } catch (e) { console.error('FAIL', name, e.message); process.exitCode = 1 } }

t('classes keep the tool and subcommand, never arguments', () => {
  assert.equal(commandClass('git push origin main'), 'git push')
  assert.equal(commandClass('git -C /some/path status'), 'git status')
  assert.equal(commandClass('npm test -- --token=abc123'), 'npm test')
  assert.equal(commandClass('ls -la /Users/x/secret'), 'ls')
  assert.equal(commandClass('API_KEY=sk-123 node scripts/a.mjs'), 'node <script>')
  assert.equal(commandClass('gh pr create --title hi'), 'gh pr create')
  assert.equal(commandClass('a && b && c'), 'a | b +')
  for (const c of ['curl -H "Authorization: Bearer sk-secret" https://x.y/z', 'cat /etc/passwd', 'API_KEY=sk-123 ls']) assert.ok(!/sk-|secret|passwd|\/etc/.test(commandClass(c)), c)
})
t('operators and secrets inside quotes never reach a class', () => {
  for (const c of ['echo "x | sk-secret123"', 'grep "foo|bar" f', "jq '.a | .b' f", 'node -e "a; process.env.TOKEN"', 'echo "unclosed | sk-secret123', 'curl -H "X: a && b" u'])
    assert.ok(!/sk-|secret|foo|bar|\.a|\.b|TOKEN|process|X:/.test(commandClass(c)), c + ' -> ' + commandClass(c))
  assert.equal(commandClass('echo "a | b" && git status'), 'echo | git status')
})
t('real dialogs from the dialog fixtures classify', () => {
  const sep = ' ' + '─'.repeat(90)
  const box = (title, line, opts) => ['Earlier agent text.', '', sep, title, '', line, '', 'Do you want to proceed?', ...opts].join('\n')
  const d = parseDialog(box('Bash command', 'mvn -q test -Dtest=X', ['❯ 1. Yes', "  2. Yes, and don't ask again for mvn commands", '  3. No, and tell Claude what to do differently (esc)']))
  assert.ok(d && isPermission(d), 'permission'); assert.deepEqual(dialogClass(d.context), { tool: 'Bash', cls: 'mvn' })
  assert.deepEqual(d.options.map((o) => answerKind(o.label)), ['allow', 'allow-always', 'deny'])
  const e = parseDialog(['Earlier agent text.', '', sep, 'Edit file', 'mods/chatdeck/bin/stats.mjs', '', 'Do you want to make this edit?', '❯ 1. Yes', '  2. Yes, allow all edits during this session (shift+tab)', '  3. No, and tell Claude what to do differently (esc)'].join('\n'))
  assert.ok(e && isPermission(e)); assert.equal(dialogClass(e.context).tool, 'Edit'); assert.ok(!/stats/.test(dialogClass(e.context).cls))
})
t('tracker: answered, gone, replaced, ignored non-permission', () => {
  const out = []; let now = 1000; const T = tracker((addr, e) => out.push([addr, e]), () => now)
  const perm = (c) => ({ question: 'Do you want to proceed?', context: 'Bash command\n' + c, options: [{ label: 'Yes' }, { label: 'No' }] })
  T.note('a', perm('npm test')); now = 5000; T.note('a', perm('npm test')); T.answered('a', { label: 'Yes' })
  assert.equal(out.length, 1); assert.deepEqual([out[0][1].cls, out[0][1].outcome, out[0][1].by, out[0][1].waitMs], ['npm test', 'allow', 'person', 4000])
  T.answered('a', { label: 'Yes' }); assert.equal(out.length, 1, 'nothing shown, nothing logged')
  T.note('a', perm('git status')); now = 6000; T.note('a', perm('ls')); assert.equal(out.length, 2); assert.equal(out[1][1].outcome, 'resolved'); assert.equal(out[1][1].cls, 'git status')
  T.gone('a'); assert.equal(out.length, 3); assert.equal(out[2][1].cls, 'ls'); T.gone('a'); assert.equal(out.length, 3)
  T.note('b', { question: 'Pick', context: '', options: [{ label: 'Red' }, { label: 'Blue' }] }); assert.equal(T.open(), 0)
})
t('dialog context to tool and class', () => {
  assert.deepEqual(dialogClass('Bash command\nnpm test\nRun the tests'), { tool: 'Bash', cls: 'npm test' })
  assert.deepEqual(dialogClass('Edit file\n/a/b.js'), { tool: 'Edit', cls: 'Edit' })
})
t('answers and permission dialogs', () => {
  assert.equal(answerKind('Yes'), 'allow'); assert.equal(answerKind("Yes, and don't ask again for npm test commands"), 'allow-always'); assert.equal(answerKind('No, and tell Claude what to do differently'), 'deny')
  assert.ok(isPermission({ options: [{ label: 'Yes' }, { label: 'No' }] })); assert.ok(!isPermission({ options: [{ label: 'Red' }, { label: 'Blue' }] }))
})
const E = (cls, outcome, extra = {}) => ({ t: new Date(Date.now() - 1000).toISOString(), ev: 'answer', team: 'a', member: 'm', tool: 'Bash', cls, outcome, by: 'person', waitMs: 4000, ...extra })
t('rollup: rate, wait, per task, candidates, denied', () => {
  const es = []
  for (let i = 0; i < CANDIDATE_MIN; i++) es.push(E('npm test', 'allow'), E('git status', 'allow'), E('node <script>', 'allow'))
  es.push(E('git commit', 'allow'), E('git commit', 'deny'), E('rm -r', 'deny', { waitMs: 8000 }), E('ls', 'resolved', { by: 'terminal', waitMs: 1 }))
  const r = rollup(es, { tasks: 4 })
  assert.equal(r.prompts, es.length); assert.equal(r.resolved_elsewhere, 1); assert.equal(r.denied, 2)
  assert.equal(r.approval_rate_pct, Math.round(100 * 16 / 18)); assert.equal(r.median_wait_s, 4); assert.equal(r.prompts_per_task, Math.round(10 * es.length / 4) / 10)
  assert.deepEqual(r.candidates.map((c) => c.cls).sort(), ['git status', 'npm test'])
  assert.ok(r.always_approved.includes('node <script>') && !r.candidates.some((c) => c.cls === 'node <script>'), 'broad classes are listed but never suggested')
  assert.deepEqual(r.ever_denied.map((c) => c.cls).sort(), ['git commit', 'rm -r'])
  assert.ok(!r.candidates.some((c) => c.cls === 'git commit'))
})
t('a denial long ago still blocks a suggestion; window limits counts only', () => {
  const old = new Date(Date.now() - 40 * 86400000).toISOString(), es = [E('npm run build', 'deny', { t: old })]
  for (let i = 0; i < 6; i++) es.push(E('npm run build', 'allow'))
  const r = rollup(es, { from: Date.now() - 7 * 86400000 })
  assert.equal(r.denied, 0); assert.equal(r.candidates.length, 0); assert.equal(r.ever_denied[0].cls, 'npm run build')
})
t('question defaults in the team log are not approvals', () => {
  assert.equal(rollup([{ t: new Date().toISOString(), kind: 'answer', from: 'default', team: 'a' }]).prompts, 0)
})
t('text says nothing recorded, and never suggests adding', () => {
  assert.match(rollupText(rollup([], {})), /nothing recorded/)
  assert.match(rollupText(rollup([E('git status', 'allow'), E('git status', 'allow'), E('git status', 'allow'), E('git status', 'allow'), E('git status', 'allow')], {})), /Candidates.*git status.*\n.*Suggestions only/s)
})
t('team stats approvals reads the log and writes the panel file', () => {
  const home = mkdtempSync(join(tmpdir(), 'appr-')), d = join(home, 'chatdeck-data'); mkdirSync(join(d, 'teams', 'a'), { recursive: true })
  writeFileSync(join(d, 'teams', 'a', 'board.json'), JSON.stringify({ tasks: [{ id: 'T1', status: 'done', owner: 'm', created: new Date().toISOString(), history: [{ t: new Date().toISOString(), what: 'done: ok' }] }] }))
  writeFileSync(join(d, 'approvals.jsonl'), [E('npm test', 'allow'), E('npm test', 'deny')].map((e) => JSON.stringify(e)).join('\n') + '\nnot json\n')
  const run = (...a) => spawnSync('node', [new URL('../mods/chatdeck/bin/stats.mjs', import.meta.url).pathname.replace('stats.mjs', 'team.mjs'), 'stats', 'approvals', '--team', 'a', ...a], { env: { ...process.env, HERDR_APP_HOME: home }, encoding: 'utf8' })
  const r = run('--json'); const j = JSON.parse(r.stdout); assert.equal(j.prompts, 2); assert.equal(j.prompts_per_task, 2); assert.equal(j.approval_rate_pct, 50)
  assert.ok(existsSync(join(d, 'stats', 'a', 'approvals.json')))
  assert.match(run().stdout, /Approvals \(7 days, a\)/)
})
{
  const { realpathSync } = await import('node:fs'), { pathToFileURL } = await import('node:url')
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'appr-gate-'))), app = join(tmp, '.config', 'herdr-app'); mkdirSync(join(app, 'chatdeck-data', 'teams', 'gp'), { recursive: true })
  process.env.HERDR_APP_HOME = app
  const G = await import(pathToFileURL(new URL('../mods/chatdeck/bin/taskgate.mjs', import.meta.url).pathname).href)
  const gate = (command) => G.runGate(['--team', 'gp', '--name', 'm'], { tool_name: 'Bash', tool_input: { command }, cwd: tmp }, { ...process.env, HERDR_APP_HOME: app, HC_TERMINAL_ID: '' }, tmp)
  await gate('git push origin main --token=SECRET123')
  const f = join(app, 'chatdeck-data', 'approvals.jsonl'), txt = existsSync(f) ? readFileSync(f, 'utf8') : ''
  t('the gate logs a rule hit with its class, not the command', () => {
    const e = txt.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((x) => x.ev === 'gate')
    assert.ok(e, 'a gate entry'); assert.equal(e.rule, 'push'); assert.equal(e.team, 'gp'); assert.ok(['deny', 'ask'].includes(e.outcome)); assert.ok(!/SECRET123|origin/.test(txt))
  })
}
console.log(n + ' passed')
