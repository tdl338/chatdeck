// The morning after (bin/nightmorning.mjs), the window's helper (bin/nightdesk.mjs) and the window itself (lib/night.js), on real shifts made with the
// stand-in for Claude Code.
import { clockIn } from './lib-testenv.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { stubUi } from './lib-stubui.mjs'
import { shift } from '../mods/chatdeck/bin/nightshift.mjs'
import { g } from './lib-git.mjs'
import { makeSample } from '../mods/chatdeck/bin/nightsample.mjs'
import { desk, minutesTo } from '../mods/chatdeck/bin/nightdesk.mjs'
import { openShift, sweep, allShifts } from '../mods/chatdeck/bin/nightmorning.mjs'
import { projectHome } from '../mods/chatdeck/bin/nightstate.mjs'
import { readJson, writeJson } from '../mods/chatdeck/bin/store.mjs'
const END = clockIn(8)
let n = 0; const t = async (name, f) => { try { await f(); n++ } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const root = mkdtempSync(join(tmpdir(), 'nightmorning-')), fake = fileURLToPath(new URL('./lib-nightclaude.mjs', import.meta.url))
const has = (d, b) => spawnSync('git', ['rev-parse', '-q', '--verify', 'refs/heads/' + b], { cwd: d }).status === 0
// A computer where git was never told who you are: its own process, since the name is looked up once.
async function nameless() {
  const d = makeSample(join(root, 'nn')); for (const c of ['user.name', 'user.email']) spawnSync('git', ['config', '--unset', c], { cwd: d }); spawnSync('git', ['config', 'user.useConfigOnly', 'true'], { cwd: d })
  assert.notEqual(spawnSync('git', ['var', 'GIT_COMMITTER_IDENT'], { cwd: d }).status, 0); const before = g(d, 'rev-parse', 'HEAD^{tree}')
  const s = await shift({ project: d, minutes: 20, allow: ['npm test'], claude: [process.execPath, fake, 'full'], say() {} }), x = await desk('keep', { dir: s.dir }); assert.ok(x.ok, x.why)
  assert.equal(spawnSync(x.undo, { cwd: d, shell: true }).status, 0, x.undo); assert.equal(g(d, 'rev-parse', 'HEAD^{tree}'), before); assert.equal(g(d, 'log', '-1', '--format=%an'), 'NightShift'); rmSync(root, { recursive: true, force: true }); console.log('nameless ok'); process.exit(0)
}
if (process.argv[2] === 'nameless') await nameless()
const p = makeSample(join(root, 'bill')), r = await shift({ project: p, minutes: 20, allow: ['npm test'], claude: [process.execPath, fake, 'full'], say() {} })
// Each case gets its own copy of that finished night: the project, its records, its branches.
let k = 0
const base = { start: g(p, 'rev-parse', 'main'), branch: readJson(join(r.dir, 'shift.json')).night.branch }
const fresh = () => { // back to the morning: main as it was, the night waiting
  g(p, 'reset', '-q', '--hard', base.start); const s = readJson(join(r.dir, 'shift.json')), rev = readJson(join(r.dir, 'review.json')) || {}
  if (rev.aside && has(p, rev.aside)) g(p, 'branch', '-M', rev.aside, base.branch)
  rmSync(join(r.dir, 'review.json'), { force: true }); k++; return s
}
const state = async () => (await desk('state')).nights[0]

await t('reading an end time', () => { const now = new Date(2030, 0, 1, 23, 0); assert.equal(minutesTo('7:00', now), 480); assert.equal(minutesTo('07.30', now), 510); assert.equal(minutesTo('7 am', now), 480); assert.equal(minutesTo('11:30 pm', now), 30); assert.equal(minutesTo('12am', now), 60); for (const x of ['', '7', '25:00', '7:99', 'soon', '13 pm']) assert.equal(minutesTo(x, now), null, x) })
await t('a finished night waits, with its briefing and tasks', async () => { const x = await state(); assert.equal(x.state, 'waiting'); const d = await desk('night', { dir: r.dir }); assert.match(d.text, /# Morning Briefing/); assert.deepEqual(d.tasks.map((y) => y.id), ['T1', 'T2']); assert.ok(existsSync(d.handoff)) })
await t('only our own shifts can be named', async () => { for (const d of [p, '/', '', join(r.dir, '..', '..', '..', '..')]) await assert.rejects(desk('keep', { dir: d }), /isn't a Night Shift/) })
await t('Keep needs a clean folder on main', async () => {
  fresh(); writeFileSync(join(p, 'README.md'), 'mine'); let x = await desk('keep', { dir: r.dir }); assert.match(x.why, /aren't committed/); assert.equal(readFileSync(join(p, 'README.md'), 'utf8'), 'mine'); g(p, 'checkout', '-q', '--', '.')
  g(p, 'checkout', '-q', '-b', 'other'); x = await desk('keep', { dir: r.dir }); assert.match(x.why, /another branch/); g(p, 'checkout', '-q', 'main'); g(p, 'branch', '-q', '-D', 'other'); assert.equal(g(p, 'rev-parse', 'main'), base.start)
})
await t('Keep all: one merge, and the printed command gives back exactly what was there', async () => {
  fresh(); const before = g(p, 'rev-parse', 'HEAD^{tree}'), night = g(p, 'rev-parse', base.branch + '^{tree}'), x = await desk('keep', { dir: r.dir }); assert.ok(x.ok, x.why)
  assert.equal(g(p, 'rev-parse', 'HEAD^{tree}'), night); assert.equal(g(p, 'rev-list', '--count', '--first-parent', base.start + '..main'), '1'); assert.equal(g(p, 'status', '--porcelain'), ''); assert.equal((await state()).state, 'kept')
  assert.match(x.undo, /^git revert --no-edit -m 1 [0-9a-f]{10}$/); g(p, ...x.undo.split(' ').slice(1)); assert.equal(g(p, 'rev-parse', 'HEAD^{tree}'), before); assert.equal((await state()).state, 'undone')
  assert.match((await desk('keep', { dir: r.dir })).why, /any more/); assert.equal(g(p, 'worktree', 'list').split('\n').length, 1)
})
await t('Keep some: a task that builds on one left out is named, and nothing changes', async () => { fresh(); const x = await desk('keep', { dir: r.dir, tasks: ['T2'] }); assert.equal(x.ok, false); assert.match(x.why, /"Fix cents" builds on work you left out: "Fix the split"/); assert.deepEqual(x.needs, ['T1']); assert.equal(g(p, 'rev-parse', 'main'), base.start); assert.equal((await state()).state, 'waiting') })
await t('Keep some: only the chosen task, as one bundle that one command takes out', async () => {
  fresh(); const before = g(p, 'rev-parse', 'HEAD^{tree}'), x = await desk('keep', { dir: r.dir, tasks: ['T1'] }); assert.ok(x.ok, x.why); assert.match(readFileSync(join(p, 'src/split.js'), 'utf8'), /totalCents % people/); assert.doesNotMatch(readFileSync(join(p, 'src/money.js'), 'utf8'), /padStart/)
  assert.equal((await state()).state, 'some'); assert.ok(!has(p, base.branch) && has(p, x.aside)); g(p, ...x.undo.split(' ').slice(1)); assert.equal(g(p, 'rev-parse', 'HEAD^{tree}'), before)
})
await t('the project moved on: the two are tested together first', async () => {
  fresh(); writeFileSync(join(p, 'test/new.test.js'), "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { format } from '../src/money.js'\ntest('yours', () => assert.equal(format(505), '5.5'))\n"); g(p, 'add', '-A'); g(p, 'commit', '-qm', 'mine'); const mine = g(p, 'rev-parse', 'main')
  let x = await desk('keep', { dir: r.dir }); assert.equal(x.ok, false); assert.match(x.why, /something breaks.*yours/s); assert.equal(g(p, 'rev-parse', 'main'), mine)
  fresh(); writeFileSync(join(p, 'NOTES.md'), 'x'); g(p, 'add', '-A'); g(p, 'commit', '-qm', 'mine'); x = await desk('keep', { dir: r.dir }); assert.ok(x.ok, x.why); assert.ok(existsSync(join(p, 'NOTES.md')) && existsSync(join(p, 'docs.md')))
  fresh(); writeFileSync(join(p, 'src/split.js'), 'export const split = 1\n'); g(p, 'commit', '-qam', 'mine'); x = await desk('keep', { dir: r.dir }); assert.match(x.why, /clashes/); assert.equal(g(p, 'status', '--porcelain'), '')
})
await t('a new file of yours in the way is never overwritten', async () => { fresh(); writeFileSync(join(p, 'docs.md'), 'mine'); const x = await desk('keep', { dir: r.dir }); assert.equal(x.ok, false); assert.match(x.why, /in the way/); assert.equal(readFileSync(join(p, 'docs.md'), 'utf8'), 'mine'); assert.equal(g(p, 'rev-parse', 'main'), base.start); rmSync(join(p, 'docs.md')); assert.ok((await desk('keep', { dir: r.dir })).ok) })
await t('Discard sets it aside, Bring back returns it, and after 30 days it goes, unless someone worked on it', async () => {
  fresh(); const tip = g(p, 'rev-parse', base.branch); assert.ok((await desk('discard', { dir: r.dir })).ok); assert.equal((await state()).state, 'aside'); assert.equal(g(p, 'rev-parse', 'main'), base.start); assert.ok((await desk('back', { dir: r.dir })).ok); assert.equal(g(p, 'rev-parse', base.branch), tip); assert.equal((await state()).state, 'waiting')
  const x = await desk('discard', { dir: r.dir }), later = (d) => Date.now() + d * 86400000; sweep(allShifts(), later(29)); assert.ok(has(p, x.aside))
  g(p, 'branch', '-f', x.aside, base.start); sweep(allShifts(), later(31)); assert.ok(has(p, x.aside)); g(p, 'branch', '-f', x.aside, tip); sweep(allShifts(), later(31)); assert.ok(!has(p, x.aside)); assert.equal((await desk('back', { dir: r.dir })).ok, false)
})
await t('a whole night, Keep all and undo work where git has no name or email', () => {
  const env = { ...process.env, HOME: join(root, 'none'), USERPROFILE: join(root, 'none'), XDG_CONFIG_HOME: join(root, 'none') }; for (const v of Object.keys(env)) if (/^(GIT_(AUTHOR|COMMITTER)_|EMAIL$|HERDR_APP_HOME$|GIT_CONFIG_GLOBAL$)/.test(v)) delete env[v]
  const x = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'nameless'], { encoding: 'utf8', env }); assert.match(x.stdout, /nameless ok/, x.stderr)
})
const q = makeSample(join(root, 'q'))
await t('the form: checked, remembered, and turned into a request', async () => {
  const f = { folder: q, until: END, notes: "Don't touch \"money\"", profile: 'light', commands: ['npm test'], offLimits: [' src/money.js ', ''] }
  assert.deepEqual((await desk('project', { folder: q })).suggested, ['npm test']); assert.match((await desk('project', { folder: root })).bad, /git/)
  for (const [k2, v, re] of [['until', 'x', /end time/], ['profile', 'gone', /Choose another/], ['commands', ['npm publish'], /can't be used/]]) assert.match((await desk('request', { ...f, [k2]: v })).why, re)
  const x = await desk('request', f); assert.ok(x.ok, x.why); assert.equal(readJson(x.file).notes, f.notes); const s = (await desk('project', { folder: q })).settings; assert.equal(s.workers, 1); assert.equal(s.profiles.night, 'light'); assert.equal(s.notes, undefined); assert.deepEqual(s.offLimits, ['src/money.js']); assert.equal(s.internet, true); assert.equal(s.until, END)
})
await t('a shift that breaks off leaves a briefing and no folders behind', async () => {
  const d = makeSample(join(root, 'broke')); let at; await assert.rejects(shift({ project: d, minutes: 20, allow: ['npm test'], claude: [process.execPath, fake, 'full'], say() {}, begun: (x) => { at = x; throw new Error('boom') } }), /boom/)
  assert.equal(g(d, 'worktree', 'list').split('\n').length, 2); assert.match((await desk('night', { dir: at })).text, /something went wrong \(boom\)/); assert.equal((await desk('state')).running, null) // the night's own folder stays until it is reviewed
})
await t('a start that is refused says why, for the window', async () => {
  const cli = fileURLToPath(new URL('../mods/chatdeck/bin/nightshift.mjs', import.meta.url)), x = await desk('request', { folder: q, until: END, profile: 'light', commands: ['npm test'] }), empty = mkdtempSync(join(root, 'path-'))
  const git = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['git'], { encoding: 'utf8' }).stdout.trim().split(/\r?\n/)[0]; if (process.platform !== 'win32') spawnSync('ln', ['-s', git, join(empty, 'git')]) // a PATH with git and no claude
  spawnSync(process.execPath, [cli, 'start', '--request', x.file], { encoding: 'utf8', env: { ...process.env, PATH: empty } }); const o = (await desk('state')).outcome; assert.equal(o.state, 'refused'); assert.match(o.why, /guard is working|Claude/)
})

// ---- the window ----
const ui = await stubUi(), { Night, summary, dayPrompt } = await ui.load('night.js'), { left, shown } = await ui.load('../bin/looks.mjs')
const inp = (v = '') => ({ v, value() { return this.v }, set_value(x) { this.v = x } }), cx = { notify() {}, sleep: async () => {}, spawn(f) { this.last = f(this); return this.last } }
let sent
const host = (answers = {}) => { sent = []; ui.host.set({ shared: { 'chatdeck.night': null }, setShared() {}, appHome: () => '/a', spaces: [{ id: 's1', name: 'Bill', folder: '/p', active: true }], openOverlay: () => 'o', closeOverlay() { sent.push(['closed']) }, run: async (...a) => { sent.push(['run', ...a]) }, hc: async (a) => { sent.push(['hc', a]); return { code: 0, stdout: '{}' } }, exec: async (_n, a) => { sent.push([a[1], a[2] ? JSON.parse(a[2]) : null]); return { stdout: JSON.stringify(answers[a[1]] ?? {}) } } }) }
const view = (o) => Object.assign(Object.create(Night.prototype), { p: { overlay: 'o' }, st: { nights: [] }, msg: null, busy: null, copied: null, until: inp('7:00'), more: inp(), off: inp('a, b'), notes: inp('n') }, o)
const see = (v) => { const tree = v.render(), x = ui.texts(tree); assert.equal(x.bad.length, 0); return { tree, text: x.out.join('\n'), on: (id) => Boolean(ui.find(tree, id)), press: async (id) => { ui.calls(ui.find(tree, id), 'on_click')[0][0]({ stop_propagation() {} }, Object.assign(Object.create(cx), { stop_propagation() {} , spawn: (f) => (cx.last = f(cx)) })); await cx.last } } }
const N = { dir: '/n', project: 'Bill', repo: '/p', name: '2030-01-02', handoff: '/h/x-handoff.md', text: '# T\n\n## Bottom line\n\nGood.\n\n## Review, keep or undo\n\n```bash\ngit merge\n```\n\n## Today\n\n- x\n', tasks: [{ id: 'T1', title: 'One', done: 'a' }, { id: 'T2', title: 'Two', done: 'b' }] }
await t('the sidebar line', () => { assert.equal(left(125 * 60000), '2 h 5 min'); assert.equal(summary({ running: { phase: 'work', end: 3600000 }, nights: [] }, 0).text, '1 h left'); assert.equal(summary({ nights: [{ state: 'waiting' }, { state: 'kept' }] }).text, '1 night to review'); assert.equal(summary({ nights: [] }).text, '') })
await t('the briefing on screen leaves out the commands the buttons stand for', () => assert.equal(shown(N.text), '## Bottom line\n\nGood.\n\n## Today\n\n- x'))
await t('the buttons for each state', () => {
  host(); const at = (o) => { const s = see(view({ mode: 'brief', night: { ...N, ...o } })); return ['ni-day', 'ni-keep', 'ni-some', 'ni-discard', 'ni-bring', 'ni-new', 'ni-undo'].filter(s.on).join() }
  assert.equal(at({ state: 'waiting' }), 'ni-day,ni-keep,ni-some,ni-discard'); assert.equal(at({ state: 'kept', undo: 'git revert x' }), 'ni-day,ni-new,ni-undo'); assert.equal(at({ state: 'aside' }), 'ni-day,ni-bring,ni-new'); assert.equal(at({ state: 'empty' }), 'ni-day,ni-new')
  assert.ok(!see(view({ mode: 'form', folder: '/p', pr: { bad: 'No git.' }, commands: [] })).on('ni-start')); assert.match(see(view({ mode: 'form', folder: '/p', pr: { dirty: true }, commands: [{ line: 'npm test', on: true }], workers: 2 })).text, /won't include them/); for (const mode of ['wait', 'none']) see(view({ mode }))
  assert.ok(see(view({ mode: 'running', st: { running: { project: 'x', dir: '/n', phase: 'work', end: Date.now() + 9e5, tasks: [{ id: 'T1', title: 'A', state: 'reported' }] }, nights: [] } })).on('ni-stop'))
})
await t('Start sends the form, then opens a terminal that outlives the window', async () => { host({ request: { ok: true, file: '/f', repo: '/p' } }); const v = view({ mode: 'form', folder: '/p', pr: {}, commands: [{ line: 'npm test', on: true }, { line: 'npm run lint', on: false }], workers: 2, internet: true }); await see(v).press('ni-start'); assert.deepEqual(sent[0][1].commands, ['npm test']); const h = sent.find((x) => x[0] === 'hc')[1]; assert.ok(h.includes('--outlive-parent') && h.includes('--no-parent')); assert.deepEqual(h.slice(-3), ['start', '--request', '/f']); assert.equal(v.mode, 'running') })
await t('a suggestion the form never showed is new and ticked; one that was left out stays out', async () => {
  const d = makeSample(join(root, 'sugg')), pk = join(d, 'package.json'), add = (more) => { const x = readJson(pk); writeFileSync(pk, JSON.stringify({ ...x, scripts: { ...x.scripts, ...more } })) }, ask = () => desk('project', { folder: d }), f = { folder: d, until: END, profile: 'overnight' }
  add({ lint: 'x' }); assert.deepEqual((await ask()).fresh, []); await desk('request', { ...f, commands: ['npm test'] })
  const set = join(projectHome(d), 'settings.json'), { offered, ...old } = readJson(set); writeJson(set, old) // as an older Chatdeck wrote it: lint had been shown, and left out
  assert.ok(offered.includes('npm run lint')); assert.deepEqual((await ask()).fresh, []); add({ typecheck: 'tsc --noEmit' }); const pr = await ask(); assert.deepEqual(pr.fresh, ['npm run typecheck'])
  const v = view({}); v.form = Night.prototype.form; host({ project: pr }); await v.form(cx, d); assert.deepEqual(v.commands.map((c) => [c.line, c.on]), [['npm test', true], ['npm run typecheck', true], ['npm run lint', false]]); assert.match(see(v).text, /npm run typecheck\s+\(new suggestion\)/)
  await desk('request', { ...f, commands: ['npm test'] }); assert.deepEqual((await ask()).fresh, [])
})
await t('a form that is refused says why and starts nothing', async () => { host({ request: { ok: false, why: 'Nope.' } }); const v = view({ mode: 'form', folder: '/p', pr: {}, commands: [], workers: 2 }); await see(v).press('ni-start'); assert.ok(!sent.some((x) => x[0] === 'hc')); assert.match(see(v).text, /Nope/) })
await t('Keep some sends the ticked tasks, and keeps them ticked when it is refused', async () => { host({ keep: { ok: false, why: 'Needs One.', needs: ['T1'] }, night: { ...N, state: 'waiting' } }); const v = view({ mode: 'brief', night: { ...N, state: 'waiting' } }); await see(v).press('ni-some'); ui.calls(ui.find(see(v).tree, 'ni-t-T1'), 'on_click')[0][0]({}, cx); await see(v).press('ni-keep-some'); assert.deepEqual(sent.find((x) => x[0] === 'keep')[1], { dir: '/n', tasks: ['T2'] }); assert.deepEqual([...v.pick], ['T2']); assert.match(see(v).text, /Needs One/) })
await t('Copy briefing copies all of it, not only what the window shows', async () => {
  host(); let got = null; const v = view({ mode: 'brief', night: { ...N, state: 'kept' } }); ui.calls(ui.find(see(v).tree, 'ni-copy'), 'on_click')[0][0]({}, { ...cx, stop_propagation() {}, write_to_clipboard: (x) => { got = x }, spawn(f) { this.last = f(this) }, sleep: async () => { assert.match(see(v).text, /Copied/) } }); await new Promise((r) => setTimeout(r, 20)); assert.equal(got, N.text.trim())
  assert.ok(!see(view({ mode: 'form', profiles: [], commands: [] })).on('ni-copy'))
})
await t('Start my day opens Claude in the project with the handoff', async () => { host(); await see(view({ mode: 'brief', night: { ...N, state: 'waiting' } })).press('ni-day'); const c = sent.find((x) => x[1] === 'tab.new')[2]; assert.equal(c.space, 's1'); assert.match(c.argv[1], /x-handoff\.md.*not in the main branch yet/); assert.deepEqual(c.argv.slice(2), ['--add-dir', '/h']); assert.match(dayPrompt({ ...N, state: 'kept' }), /I kept/); assert.match(dayPrompt({ ...N, state: 'some', kept: ['Two'] }), /only these tasks, now in the main branch: Two\./) })
rmSync(root, { recursive: true, force: true }); console.log('test-nightmorning: ' + n + ' passed')
