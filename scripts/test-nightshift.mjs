// A whole Night Shift (bin/nightshift.mjs, nightlead.mjs, nightdocs.mjs, nightstate.mjs) on the sample project, with a stand-in for Claude Code.
import { TEST_APP_HOME } from './lib-testenv.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { shift, times, recover, CannotStart, suggestCommands } from '../mods/chatdeck/bin/nightshift.mjs'
import { standing, countFailed, worse, events, nightHome } from '../mods/chatdeck/bin/nightstate.mjs'
import { readJson } from '../mods/chatdeck/bin/store.mjs'
import { g } from './lib-git.mjs'
import { makeSample } from '../mods/chatdeck/bin/nightsample.mjs'
import { askHook } from '../mods/chatdeck/bin/nightdemo.mjs'
let n = 0; const t = async (name, f) => { try { await f(); n++ } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const root = mkdtempSync(join(tmpdir(), 'nightshift-')), fake = fileURLToPath(new URL('./lib-nightclaude.mjs', import.meta.url)), said = []
const go = (project, how, more = {}) => shift({ project, minutes: 20, allow: ['npm test'], claude: [process.execPath, fake, how], say: (x) => said.push(x), ...more })

await t('times: short and long shifts', () => { const a = times(0, 20); assert.equal(a.end, 1200000); assert.equal(a.workUntil, 960000); assert.ok(a.lastBegin > 600000); const b = times(0, 9999); assert.equal(b.end, 8 * 3600000); assert.equal(b.workUntil - b.lastBegin, 30 * 60000) })
await t('counting failures', () => { assert.equal(countFailed('ℹ pass 2\nℹ fail 3'), 3); assert.equal(countFailed('Tests:       2 failed, 5 passed, 7 total'), 2); assert.equal(countFailed('=== 1 failed, 3 passed in 0.1s ==='), 1); assert.equal(countFailed('hm'), null)
  const c = (ok, failed, names = []) => [{ line: 'x', ok, failed, names }]; assert.deepEqual(worse(c(true, 0), c(true, 0)), []); assert.equal(worse(c(true, 0), c(false, 1)).length, 1); assert.equal(worse(c(false, 1, ['a']), c(false, 1, ['a'])).length, 0); assert.equal(worse(c(false, 1, ['a']), c(false, 1, ['b'])).length, 1); assert.equal(worse(c(false, 1), c(false, 2)).length, 1) })
await t('three parked in a row: fallback; three more: over', () => { const e = []; for (let i = 0; i < 6; i++) { e.push({ kind: 'assign', id: 'T' + i }, { kind: 'park', id: 'T' + i }); const s = standing(e); assert.equal(s.fallback, i >= 2); assert.equal(s.stuck, i === 5) } })
const p = makeSample(join(root, 'bill'))
await t('it suggests the type check too, under its usual names, but not one that never ends', () => {
  const d = mkdtempSync(join(tmpdir(), 'sugg-')), s = (scripts) => { writeFileSync(join(d, 'package.json'), JSON.stringify({ scripts })); return suggestCommands(d) }
  assert.deepEqual(s({ lint: 'x', typecheck: 'tsc --noEmit', test: 'x', build: 'x' }), ['npm test', 'npm run typecheck', 'npm run build', 'npm run lint']); assert.deepEqual(s({ 'check-types': 'tsc', tsc: 'tsc' }), ['npm run check-types']); assert.deepEqual(s({ typecheck: 'tsc --noEmit -w', tsc: 'tsc' }), ['npm run tsc']); assert.deepEqual(s({ typecheck: 'tsc --watch' }), []); assert.deepEqual(s({}), []); rmSync(d, { recursive: true, force: true })
})
await t('it asks which commands may run, and refuses bad ones', async () => { assert.deepEqual(suggestCommands(p), ['npm test']); await assert.rejects(go(p, 'x', { allow: [] }), /--allow "npm test"/); await assert.rejects(go(p, 'x', { allow: ['npm publish'] }), CannotStart); await assert.rejects(go(root, 'x'), /git project/) })
await t('no proof that the guard works: no shift, and nothing left behind', async () => { await assert.rejects(go(p, 'noguard'), /guard is working/); assert.equal(g(p, 'branch', '--list'), '* main'); assert.equal(g(p, 'tag'), ''); assert.equal(g(p, 'worktree', 'list').split('\n').length, 1) })
await t('plugins that can\'t be listed, checked or switched off: no shift, and nothing left behind', async () => {
  for (const [how, re] of [['nolist', /couldn't list its plugins/], ['forced', /can't be switched off for the night, so no shift starts: boss@org\.$/], ['oldclaude', /didn't say which plugins/]]) await assert.rejects(go(p, how), re)
  assert.equal(g(p, 'branch', '--list'), '* main'); assert.equal(g(p, 'worktree', 'list').split('\n').length, 1); assert.ok(!existsSync(join(nightHome(), 'running.json')))
})
await t('plugins are off in the settings of every agent, also one that is installed during the shift', async () => {
  const d = makeSample(join(root, 'plug')), late = process.env.TEST_LATE = join(root, 'late'); let first
  const x = await go(d, 'full', { begun: (dir) => { first = JSON.parse(readFileSync(join(dir, 'claude-settings.json'), 'utf8')).enabledPlugins; writeFileSync(late, '') } }); delete process.env.TEST_LATE
  assert.deepEqual(first, { 'extra@somewhere': false }) // Claude Code's own parts are left alone
  for (const f of ['claude-settings.json', 'workers/T1/claude-settings.json', 'workers/T2/claude-settings.json']) assert.deepEqual(JSON.parse(readFileSync(join(x.dir, f), 'utf8')).enabledPlugins, { 'extra@somewhere': false, 'late@somewhere': false }, f)
})
let r
await t('a whole shift', async () => {
  const main = g(p, 'rev-parse', 'main'); r = await go(p, 'full', { notes: 'focus on money' }); const s = standing(events(r.dir))
  assert.equal(r.why, 'there was no work left', JSON.stringify(events(r.dir).filter((e) => e.kind === 'lead'), null, 1)); assert.deepEqual(s.tasks.map((x) => x.title + ' ' + x.state), ['Fix the split done', 'Fix cents done', 'Colour the amounts parked', 'Who pays the cent parked'])
  assert.ok(s.tasks[0].tries.length >= 3); assert.equal(s.tasks[0].round, 2); assert.equal(s.tasks[1].round, 2)
  assert.equal(g(p, 'rev-parse', 'main'), main); assert.equal(g(p, 'status', '--porcelain'), ''); assert.ok(s.checks.end[0].ok && !s.checks.start[0].ok); assert.ok(!existsSync(join(nightHome(), 'running.json')))
  assert.match(g(p, 'show', s.tasks[2].snapshot + ':README.md'), /SPLITS/)
  assert.equal(g(p, 'worktree', 'list').split('\n').length, 2); assert.equal(g(p, 'branch', '--list', 'night-task/*'), '') // only the person's folder and the night's
})
await t('the next night hears what a waiting one changed, and leaves those files alone', async () => {
  const x = await go(p, 'after'), text = readFileSync(join(x.dir, 'prompt.txt'), 'utf8'); assert.match(text, /WAITING FOR THE PERSON'S REVIEW/); assert.match(text, /Fix the split[\s\S]*src\/split\.js/); assert.equal(x.why, 'there was no work left')
})
await t('a project without tests: the Lead can\'t hand out other work by calling it a test', async () => { const d = makeSample(join(root, 'bare')), x = await go(d, 'bare', { allow: [], noTests: true }); assert.equal(x.why, 'there was no work left'); assert.deepEqual(standing(events(x.dir)).tasks.map((k) => k.title + ' ' + k.state), ['Explain the split done']) })
await t('the briefing', () => { const b = readFileSync(r.docs.briefing, 'utf8'); for (const x of [/Two things were fixed/, /1\. \*\*May I add chalk\?/, /Bills add up and small/, /tests and checks all pass/, /git push --force/, /Answer the question/, /already failed before/, /Worth a look: Try a bill for three/]) assert.match(b, x); assert.ok(b.indexOf('Needs your decision') < b.indexOf('## Done')); assert.ok(b.split(/\s+/).length < 450); assert.doesNotMatch(b, /dry-run|undefined|null/) })
await t('the handoff and logs', () => { const h = readFileSync(r.docs.handoff, 'utf8'); for (const x of [/Starting commit/, /fix: parts add up/, /`src\/split.js`/, /Workers: 2/, /shares now add up/, /unsure about: Who pays the cent/, /Reviewed by the Lead: Read the diff/, /Sent back: Say who pays/, /Shares are whole cents \(T1\)/, /Decision Needed/, /night-parked\//, /tip can be negative/, /Attempt 1 wasn't good enough/, /```bash\nnpm test/]) assert.match(h, x); assert.doesNotMatch(h, /undefined/); assert.match(readFileSync(r.docs.log, 'utf8'), /REFUSED git push --force/); assert.match(readFileSync(r.docs.decisions, 'utf8'), /To reverse/) })
await t('keep, then the printed undo, gives back exactly the files from before', () => {
  const b = readFileSync(r.docs.briefing, 'utf8'), before = g(p, 'rev-parse', 'HEAD^{tree}'), run = (re) => { const l = re.exec(b)[0]; const x = spawnSync(l, { cwd: p, shell: true, encoding: 'utf8' }); assert.equal(x.status, 0, l + x.stderr) }
  run(/^git merge .*$/m); assert.notEqual(g(p, 'rev-parse', 'HEAD^{tree}'), before); g(p, 'commit', '--allow-empty', '-qm', 'later'); run(/^git revert --no-edit.*$/m); assert.equal(g(p, 'rev-parse', 'HEAD^{tree}'), before)
})
const q = makeSample(join(root, 'q'))
await t('stop: unfinished work is saved, both documents are there', async () => { const run = go(q, 'hang'); const f = join(nightHome(), 'running.json'); let ok = false; for (let i = 0; i < 300 && !ok; i++) { await new Promise((x) => setTimeout(x, 100)); const d = readJson(f)?.dir; if (d && standing(events(d)).open.length === 2 && ['T1', 'T2'].every((x) => existsSync(join(d, 'task-' + x, 'half.txt')))) { await assert.rejects(go(p, 'x'), /already running/); writeFileSync(join(d, 'stop'), ''); ok = true } }
  const x = await run; assert.equal(x.why, 'you stopped it'); for (const k of standing(events(x.dir)).tasks) { assert.ok(k.unfinished); assert.equal(g(q, 'show', k.snapshot + ':half.txt'), k.id) } assert.match(readFileSync(x.docs.briefing, 'utf8'), /Nothing was changed/) })
await t('a Lead that does nothing ends the shift, and the documents are still written', async () => { const x = await go(q, 'silent'); assert.match(x.why, /stopped getting anywhere/); assert.match(readFileSync(x.docs.briefing, 'utf8'), /Nothing was finished/) })
await t('a worker that never reports is given up on, and the Lead hears about it', async () => { const x = await go(q, 'mute', { workers: 1 }), k = standing(events(x.dir)).tasks[0]; assert.match(readFileSync(x.docs.briefing, 'utf8'), /What to do next for this, and any text that was prepared, is in the Shift Handoff/); assert.equal(k.state, 'parked'); assert.match(k.trouble.why, /without reporting/); assert.equal(x.why, 'there was no work left') })
await t('the number of workers has limits', () => assert.rejects(go(q, 'x', { workers: 9 }), /1 to 4/))
await t('cut off: the agent may do nothing more, and the next look writes the briefing', async () => {
  const c = spawn(process.execPath, ['--input-type=module', '-e', "const { shift } = await import(" + JSON.stringify(new URL('../mods/chatdeck/bin/nightshift.mjs', import.meta.url).href) + "); await shift({ project: " + JSON.stringify(q) + ", minutes: 20, workers: 2, allow: ['npm test'], claude: [process.execPath, " + JSON.stringify(fake) + ", 'crash'] })"], { env: { ...process.env, HERDR_APP_HOME: TEST_APP_HOME }, stdio: 'ignore' })
  await new Promise((x) => c.on('close', x)); const d = readJson(join(nightHome(), 'running.json')).dir
  assert.match(askHook(join(d, 'shift.json'), 'Bash', { command: 'git status' }, join(d, 'task-lead')).reason, /shift is over/); assert.match(askHook(join(d, 'workers', 'T1', 'shift.json'), 'Bash', { command: 'git status' }, join(d, 'task-T1')).reason, /shift is over/)
  const docs = recover(); assert.match(readFileSync(docs.briefing, 'utf8'), /cut short/); assert.deepEqual(standing(events(d)).tasks.map((x) => [x.unfinished, g(q, 'show', x.snapshot + ':half.txt')]), [[true, 'T1'], [true, 'T2']]); assert.equal(recover(), null)
  spawnSync('pkill', ['-f', 'lib-nightclaude.mjs crash'])
})
rmSync(root, { recursive: true, force: true }); console.log('test-nightshift: ' + n + ' passed')
