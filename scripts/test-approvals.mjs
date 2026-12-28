// Tests for approval tracking (bin/approvals.mjs, the gate's log, team stats approvals).
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { parseDialog } from '../mods/chatdeck/bin/dialog.mjs'
import { commandClass, dialogClass, answerKind, isPermission, rollup, rollupText, tracker, blockTracker, blockKind, blockTool, promptsRollup, promptsText, CANDIDATE_MIN } from '../mods/chatdeck/bin/approvals.mjs'
import { useFakeHc } from './lib-fakeherdr.mjs'
useFakeHc(mkdtempSync(join(tmpdir(), 'fakehc-')))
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
t('R4: the block tracker logs seen once and a blocked entry with the wait; no command or folder is kept', () => {
  let now = 1000; const log = []; const b = blockTracker((e) => log.push(e), () => now)
  b.seen('t/m1', 'permission', 'Claude needs your permission to use Bash: rm -rf /secret/path'); now += 5000; b.seen('t/m1', 'permission', 'again'); assert.equal(log.length, 1)
  b.seen('t/m2', 'startup prompt', 'Do you trust /Users/x/folder?'); now += 25000; b.clear('t/m1'); b.clear('t/m1'); b.clear('t/zzz')
  assert.deepEqual(log.map((e) => e.ev + ':' + e.member), ['seen:m1', 'seen:m2', 'blocked:m1'])
  assert.equal(log[2].waitMs, 30000); assert.equal(log[2].kind, 'permission'); assert.equal(log[2].tool, 'Bash'); assert.equal(log[1].kind, 'startup'); assert.ok(!/secret|folder|Users/.test(JSON.stringify(log)))
  assert.equal(b.open(), 1); assert.equal(blockKind('whatever'), 'other'); assert.equal(blockTool('nothing here'), 'unknown')
})
t('R4: promptsRollup and promptsText: counts per kind and tool, median and longest wait, open stops, window and team', () => {
  const T = (m) => new Date(Date.now() - m * 60000).toISOString()
  const es = [{ t: T(5), team: 'a', ev: 'seen', member: 'x', kind: 'permission', tool: 'Bash' }, { t: T(4), team: 'a', ev: 'blocked', member: 'x', kind: 'permission', tool: 'Bash', waitMs: 10000 },
    { t: T(3), team: 'a', ev: 'seen', member: 'y', kind: 'permission', tool: 'Bash' }, { t: T(2), team: 'a', ev: 'blocked', member: 'y', kind: 'permission', tool: 'Bash', waitMs: 30000 },
    { t: T(1), team: 'a', ev: 'seen', member: 'y', kind: 'startup', tool: 'unknown' }, { t: T(1), team: 'b', ev: 'seen', member: 'z', kind: 'other', tool: 'unknown' }, { t: T(99999), team: 'a', ev: 'seen', member: 'old', kind: 'other', tool: 'unknown' }]
  const r = promptsRollup(es, { from: Date.now() - 3600000, team: 'a' })
  assert.equal(r.seen, 3); assert.equal(r.ended, 2); assert.equal(r.still_open, 1); assert.deepEqual(r.rows, [{ what: 'permission:Bash', n: 2, median_s: 20, max_s: 30 }]); assert.deepEqual(r.members, { x: 1, y: 2 })
  assert.match(promptsText(r, 'team a'), /3 stops \(2 ended, 1 open\)[\s\S]*permission:Bash: 2, median wait 20 s, longest 30 s/); assert.match(promptsText(promptsRollup([]), 'x'), /none recorded/)
})
t('tracker: while a button\'s key is on its way, the prompt going away is not somebody else\'s answer; after a key that failed it is', () => {
  const out = [], T = tracker((_a, e) => out.push(e.outcome + ' ' + e.by)), d = (q) => ({ context: 'Bash command\n\n  npm test\n', question: q || 'Do you want to proceed?', options: [{ label: 'Yes' }, { label: 'No' }] })
  assert.ok(isPermission(d())); T.note('a', d()); T.hold('a', true); T.gone('a'); T.note('a', d('Another?')); T.answered('a', { label: 'Yes' }); T.hold('a', false); assert.deepEqual(out, ['allow person'])
  T.note('b', d()); T.hold('b', true); T.gone('b'); T.hold('b', false); T.gone('b'); assert.deepEqual(out, ['allow person', 'resolved terminal'])
})
console.log(n + ' passed')
