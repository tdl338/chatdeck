// Several projects one after another (specs/reset-shift.md, section 3): planning them, sharing time and limits, what stops the rest and what doesn't,
// a program that is gone, and the pages for it. Whole shifts run with the stand-in Claude Code.
import './lib-testenv.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { stubUi } from './lib-stubui.mjs'
import { makeSample } from '../mods/chatdeck/bin/nightsample.mjs'
import { desk } from '../mods/chatdeck/bin/nightdesk.mjs'
import { shift } from '../mods/chatdeck/bin/nightshift.mjs'
import { add } from '../mods/chatdeck/bin/resetlist.mjs'
import { readPlan, lookQueue, writeQueue, cutQueue, endQueue } from '../mods/chatdeck/bin/resetplan.mjs'
import { waitFor, step } from '../mods/chatdeck/bin/resetshift.mjs'
import { nightHome, projectHome, record, runningFile, outcomeFile } from '../mods/chatdeck/bin/nightstate.mjs'
import { dataHome, readJson, writeJson } from '../mods/chatdeck/bin/store.mjs'
let n = 0; const t = async (name, f) => { try { await f(); n++ } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const root = mkdtempSync(join(tmpdir(), 'many-')), fake = fileURLToPath(new URL('./lib-nightclaude.mjs', import.meta.url)), HOUR = 3600000, planFile = join(nightHome(), 'reset-plan.json'), sessions = join(dataHome(), 'sessions'); mkdirSync(sessions, { recursive: true })
const five = (p, resets) => writeJson(join(sessions, 'a.json'), { at: new Date().toISOString(), rate_limits: { five_hour: { used_percentage: p, resets_at: Math.round(resets / 1000) } } })
const approve = async (d) => { const [m] = (await desk('reset-ask', { repo: d, who: [{ addr: 't1', name: 'A' }] })).send; add(/add (\S+) <</.exec(m.text)[1], { tasks: ['Fix the split', 'Fix cents', 'Never begun'].map((title) => ({ title, what: 'w', done: 'd' })) }); const l = (await desk('reset-list', { repo: d })).list; assert.ok((await desk('reset-approve', { repo: d, key: l.key, order: l.tasks.map((x) => x.id) })).ok); return d }
const soon = () => { const d = new Date(Date.now() + 3 * HOUR); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') }
const item = (folder, o = {}) => ({ folder, commands: ['npm test'], offLimits: [], notes: '', ...o }), plan = (items, o = {}) => desk('reset-plan', { items, profile: 'overnight', after: false, until: soon(), ...o })
const out = () => readJson(outcomeFile()), clear = () => { for (const f of [planFile, runningFile(), outcomeFile()]) rmSync(f, { force: true }); endQueue() }
// What a shift leaves for the program that goes through the projects, without running one.
let ended = [], made = 0; const told = (x) => async (f) => { const q = readJson(f), y = typeof x === 'function' ? x(q) : x; ended.push(q); if (y.state) { writeJson(outcomeFile(), y); return } const dir = join(projectHome(q.project), 'shifts', 's' + ++made); mkdirSync(dir, { recursive: true }); record(dir, 'assign', { id: 'T1', title: 'x' }); record(dir, 'accept', { id: 'T1' }); record(dir, 'end', { why: y.why ?? 'there was no work left', how: y.how }); if (y.usage) writeJson(join(dir, 'usage.json'), y.usage); writeJson(outcomeFile(), { state: 'done', dir }) }
const go = async (p, start, more = {}) => { ended = []; await waitFor(p.id, { say() {}, every: 10, start, ...more }); const o = out(); assert.equal(o.state, 'all'); assert.equal(lookQueue().queue, null); return o.items }
const [a, b, c] = ['one', 'two', 'three'].map((x) => makeSample(join(root, x)))

await t('planning: every project needs its own approved list and its own sound commands; nothing is planned otherwise', async () => {
  await approve(a); assert.match((await plan([item(a), item(b)])).why, /^two: The Reset List isn't approved/); await approve(b); await approve(c); assert.match((await plan([item(a), item(b, { commands: ['git push'] })])).why, /^two: "git push" can't be used/); assert.match((await plan([item(a), item(a)])).why, /twice/); assert.match((await plan([])).why, /at least one/); assert.match((await plan([item(a)], { until: 'x' })).why, /end time/); assert.match((await plan([item(a), item(b)], { after: true })).why, /isn't known/); assert.equal(readPlan(), null)
  five(82, Date.now() + HOUR); const r = await plan([item(b, { notes: 'Only two' }), item(a)], { after: true, profile: 'after-reset' }); assert.ok(r.ok, r.why); const st = await desk('state'); assert.deepEqual(st.plan.items.map((x) => [x.name, x.tasks]), [['two', 3], ['one', 3]]); assert.equal(st.plan.tasks, 6); assert.equal((await desk('reset-list', { repo: a })).list.plan, r.plan.at); assert.deepEqual([r.plan.notes, r.plan.then[0].notes], ['Only two', '']); clear()
})
await t('one after another in the person\'s order, with one profile, sharing time and weekly limit', async () => {
  const items = await go((await plan([item(b), item(a), item(c)])).plan, told((q) => ({ usage: { p: 20, used: q.project === b ? 6.2 : 3 } }))); assert.deepEqual(items.map((x) => [x.name, x.state, x.done]), [['two', 'done', 1], ['one', 'done', 1], ['three', 'done', 1]]); assert.deepEqual(ended.map((q) => q.week), [15, 8.8, 5.8]); assert.ok(ended.every((q) => q.minutes > 170 && q.minutes <= 180 && q.list && !q.after && q.several)); clear()
})
await t('a limit, the time or Stop ends it for the rest; their lists are kept', async () => {
  const p = async (o) => (await plan([item(a), item(b)], o)).plan, left = (x, re) => { assert.deepEqual(x.map((y) => y.state), ['done', 'left']); assert.match(x[1].why, re); assert.equal(ended.length, 1) }
  left(await go(await p(), told({ usage: { p: 50, used: 14.5 } })), /limit these projects share/); left(await go(await p(), told({ why: 'any words', how: 'limit' })), /limit/); left(await go(await p(), told({ why: 'any words', how: 'stopped' })), /You stopped it/)
  let k = 0; left(await go(await p(), told({}), { stopped: () => k++ > 0 }), /You stopped it/); left(await go(await p(), async (f) => { await told({})(f); assert.ok(cutQueue(lookQueue().queue.id).ok) }), /chose to stop/); assert.equal(existsSync(join(nightHome(), 'queue-cut')), false)
  const pl = await p(); writeJson(planFile, { ...readPlan(), end: Date.now() + 12 * 60000 }); const w = Date.now; let x; try { x = await go(pl, async (f) => { await told({})(f); Date.now = () => w() + 5 * 60000 }) } finally { Date.now = w } left(x, /time was used up/)
  five(3, Date.now() + 5 * HOUR); const q = (await plan([item(a), item(b)], { after: true, profile: 'after-reset' })).plan; writeJson(planFile, { ...readPlan(), at: Date.now() - 1000 }); left(await go(q, told({ usage: { p: 1, used: 1, five: { p: 51, used: 48 } } })), /limit these/); assert.deepEqual([ended[0].after, ended[0].five], [true, 50])
  assert.equal((await desk('project', { folder: b })).list.approved, true); clear()
})
await t('a project that can\'t start doesn\'t hold up the next, unless a limit is the reason', async () => {
  const p = async () => (await plan([item(a), item(b)])).plan; let k = 0; const once = (x) => (q) => (k++ ? {} : x)
  assert.deepEqual((await go(await p(), told(once({ state: 'refused', why: 'The guard\'s self-check failed.' })))).map((x) => x.state), ['refused', 'done']); k = 0; assert.deepEqual((await go(await p(), told(once({ state: 'refused', why: 'Used up.', how: 'limit' })))).map((x) => x.state), ['refused', 'left']); k = 0; assert.match((await go(await p(), told(once({ state: 'refused', why: 'x', how: 'stopped' }))))[1].why, /You stopped it/); clear(); k = 0; assert.deepEqual((await go(await p(), told(once({ why: 'something went wrong (rate limit x)', how: 'broke' })))).map((x) => x.state), ['done', 'done'])
  const pl = await p(), [m] = (await desk('reset-ask', { repo: a, who: [{ addr: 't2', name: 'B' }] })).send; add(/add (\S+) <</.exec(m.text)[1], { tasks: [{ title: 'More', what: 'w', done: 'd' }] }); const x = await go(pl, told({})); assert.deepEqual(x.map((y) => y.state), ['refused', 'done']); assert.match(x[0].why, /isn't approved/); assert.deepEqual(ended.map((q) => q.project), [b]); clear()
})
await t('while it goes on: no other shift starts in between, and the window knows what comes next', async () => {
  let st, other, waits; const p = (await plan([item(b), item(c)])).plan; assert.equal((await desk('state')).outcome.state, 'starting'); await go(p, async (f) => { if (!st) { st = await desk('state'); other = await desk('request', { folder: b, until: soon(), profile: 'overnight', commands: [] }); writeJson(planFile, { ...p, id: 'zz', at: 1, tonight: undefined }); waits = step('zz', process.env, 2); rmSync(planFile) } await told({})(f) })
  assert.deepEqual(st.queue.items.map((x) => x.state), ['running', 'next']); assert.match(other.why, /already running/); assert.equal(waits, 'wait'); clear()
})
await t('its program is gone: what ran is kept, the rest is said not to have started', async () => {
  writeQueue('q', [{ repo: b, name: 'two', state: 'running', at: Date.now() }, { repo: c, name: 'three', state: 'next' }]); const f = join(nightHome(), 'queue.json'); writeJson(f, { ...readJson(f), boot: 1 }); const st = await desk('state'); assert.equal(st.queue, null); assert.deepEqual(st.outcome.items.map((x) => x.state), ['left', 'left']); assert.match(st.outcome.items[1].why, /restarted/); assert.equal(existsSync(f), false); clear()
})
await t('two real shifts in a row, each with its own branch and briefing', async () => {
  const d = await approve(makeSample(join(root, 'r1'))), e = await approve(makeSample(join(root, 'r2'))), p = (await plan([item(d), item(e)])).plan
  const x = await go(p, async (f) => { const o = readJson(f); try { const r = await shift({ ...o, claude: [process.execPath, fake, 'list'], say() {} }); writeJson(outcomeFile(), { state: 'done', dir: r.dir }) } catch (z) { writeJson(outcomeFile(), { state: 'refused', why: z.message }) } })
  assert.deepEqual(x.map((y) => [y.name, y.state, y.done]), [['r1', 'done', 2], ['r2', 'done', 2]], JSON.stringify(x)); for (const y of x) assert.match((await desk('night', { dir: y.dir })).text, /Morning Briefing/); assert.equal((await desk('state')).nights.filter((y) => y.state === 'waiting' && ['r1', 'r2'].includes(y.project)).length, 2); clear()
})

// ---- the window ----
const ui = await stubUi(), { Night, pollNight, summary } = await ui.load('night.js'), N = await ui.load('nightlists.js'), M = await ui.load('nightmany.js'), inp = (v = '') => ({ v, value() { return this.v }, set_value(z) { this.v = z } }), now = Date.now()
const cx = { notify() {}, stop_propagation() {}, spawn(f) { this.last = f(this); return this.last } }; let sent, opened, shared
const host = (answers = {}, files = {}) => { sent = []; opened = []; shared = {}; ui.host.set({ shared, setShared(k, v) { shared[k] = v }, appHome: () => '/a', spaces: [], terminals: [], openOverlay: (o) => { opened.push(o.props); return 'o2' }, closeOverlay() { sent.push(['closed']) }, notify() {}, window: () => ({ active: true }), hc: async (z) => { sent.push(['hc', z]); return { code: answers.hc ?? 0 } }, readTextFile: async (f) => { const k = Object.keys(files).find((z) => String(f).endsWith(z)); return k ? JSON.stringify(files[k]) : null }, exec: async (_n, z) => { const o = z[2] ? JSON.parse(z[2]) : {}; sent.push([z[1], o]); const r = answers[z[1]]; return { stdout: JSON.stringify(typeof r === 'function' ? r(o) : r ?? {}) } } }) }
const view = (o) => { const v = Object.assign(Object.create(Night.prototype), { p: { overlay: 'o' }, st: { nights: [] }, msg: null, busy: null, until: inp('7:00'), more: inp(), off: inp(), notes: inp() }); N.listInputs(v); return Object.assign(v, o) }
const see = (v) => { const tree = v.render(), z = ui.texts(tree); assert.deepEqual(z.bad, []); return { text: z.out.join('\n'), on: (id) => Boolean(ui.find(tree, id)), press: async (id) => { ui.calls(ui.find(tree, id), 'on_click')[0][0]({ stop_propagation() {} }, cx); await cx.last; await cx.last } } }
const five2 = { p: 82, resets: now + HOUR }, prof = { id: 'overnight', name: 'Overnight', workers: 2, minutes: 480, week: 15, five: null, internet: true, notes: '', speakUp: null }, pr = (folder, o = {}) => ({ folder, repo: folder, name: folder.slice(1), settings: { commands: ['npm test'] }, suggested: ['npm run lint'], fresh: [], profiles: [prof], profile: 'overnight', resetProfile: 'overnight', five: five2, list: { approved: true, tasks: 2 }, ...o })
const row = (repo, o = {}) => ({ repo, name: repo.slice(1), inView: true, who: [{ addr: 't', name: 'A' }], last: 't', main: 'main', files: 0, branch: null, tasks: 2, approved: true, profile: 'overnight', ...o })
await t('the card: several approved lists go to one page; one that isn\'t approved is asked first, without undoing the others', async () => {
  host({ project: (o) => pr(o.folder) }); let v = view({ mode: 'card', seen: { five: five2, rows: [row('/a'), row('/b')], profiles: [prof] } }); await see(v).press('nl-tonight'); assert.equal(v.mode, 'many'); assert.ok(!sent.some((z) => z[0] === 'reset-ask')); assert.deepEqual(v.many.map((x) => x.name), ['a', 'b'])
  v = view({ mode: 'card', p: { overlay: 'o', card: true }, seen: { five: five2, rows: [row('/a'), row('/b')], profiles: [prof] } }); await see(v).press('nl-after'); assert.deepEqual([opened[0].many, opened[0].after], [['/a', '/b'], true])
  host({ 'reset-ask': { ok: true, send: [] }, 'reset-list': { ok: true, list: { repo: '/b', name: 'b', key: 'k', approved: true, writing: [], tasks: [{ id: 'R1', title: 'x', what: 'w', done: 'd', from: 'A' }], questions: [], five: five2, plan: null } }, project: (o) => pr(o.folder) }); v = view({ mode: 'card', seen: { five: five2, rows: [row('/a'), row('/b', { approved: false })], profiles: [prof] } }); await see(v).press('nl-tonight'); assert.deepEqual(sent.filter((z) => z[0] === 'reset-ask').map((z) => z[1].repo), ['/b']); assert.equal(v.at, '/b'); await see(v).press('nl-start'); assert.equal(v.mode, 'many')
})
await t('the page: order, leaving out, what each may run, and Start', async () => {
  host({ project: (o) => pr(o.folder, o.folder === '/c' ? { list: { approved: false, tasks: 1 } } : {}), 'reset-plan': { ok: true, repo: '/b', plan: { id: 'x1' } } }); const v = view({}); await M.openMany(v, ['/a', '/b', '/c'], false, cx); let s = see(v); assert.match(s.text, /1\. a[\s\S]*2 tasks\. May run: npm test\.[\s\S]*2\. b[\s\S]*isn't approved yet/); assert.match(s.text, /share 8 (h|hours)/); assert.ok(s.on('nm-list-2') && !s.on('nm-up-0'))
  await s.press('nm-up-1'); assert.match(see(v).text, /1\. b[\s\S]*2\. a/); await see(v).press('nm-open-1'); await see(v).press('nm-c1-1'); assert.match(see(v).text, /npm test, npm run lint/); assert.match(see(v).text, /Start \(2 projects\)/); await see(v).press('nm-start'); const o = sent.find((z) => z[0] === 'reset-plan')[1]; assert.deepEqual(o.items.map((x) => [x.folder, x.commands]), [['/b', ['npm test']], ['/a', ['npm test', 'npm run lint']]]); assert.deepEqual([o.after, o.until, v.mode], [false, '7:00', 'running']); assert.match(sent.find((z) => z[0] === 'hc')[1].slice(-3).join(' '), /resetshift\.mjs wait x1/)
  host({ project: (o) => pr(o.folder), 'reset-plan': { ok: true, repo: '/a', plan: { id: 'x1' } }, hc: 1 }); const w = view({}); await M.openMany(w, ['/a', '/b'], false, cx); await see(w).press('nm-out-0'); assert.match(see(w).text, /1\. b/); await see(w).press('nm-start'); assert.ok(sent.some((z) => z[0] === 'reset-cancel')); assert.match(see(w).text, /couldn't open a terminal/)
})
await t('while it runs: what is next, stopping after this one, and no briefing in between', async () => {
  const q = { id: 'q', cut: false, items: [{ name: 'a', state: 'running' }, { name: 'b', state: 'next' }] }, st = { running: { project: 'a', dir: '/d', phase: 'work', tasks: [], warnings: [] }, queue: q, nights: [] }; host({ 'queue-cut': { ok: true }, state: { ...st, running: null, outcome: { state: 'done', dir: '/d', at: 1 } } }, { 'outcome.json': { at: 1 } }); const v = view({ mode: 'running', st }); assert.match(see(v).text, /Project 1 of 2\. Next: b\./); await see(v).press('nm-cut'); assert.match(see(v).text, /After this one it stops/)
  await v.look(cx); assert.equal(v.mode, 'running'); await pollNight(true); assert.equal(opened.length, 0); assert.equal(summary({ queue: q, nights: [] }).on, true); assert.equal(summary({ plan: { tonight: true, at: now }, nights: [] }).text, '')
})
await t('at the end one page says how each went', async () => {
  const items = [{ name: 'a', repo: '/a', state: 'done', dir: '/d', why: 'there was no work left', done: 2, parked: 1 }, { name: 'b', repo: '/b', state: 'left', why: 'The time was used up.' }], o = { state: 'all', at: 7, items }; host({ state: { running: null, queue: null, plan: null, nights: [], outcome: o } }, { 'outcome.json': o }); await pollNight(true); assert.deepEqual(opened[0].runs, items)
  const v = view({ mode: 'running' }); await v.look(cx); assert.equal(v.mode, 'runs'); const s = see(v); assert.match(s.text, /1 project of 2 is through[\s\S]*2 tasks done, 1 parked\. It ended because there was no work left\.[\s\S]*Didn't start\. The time was used up\./); assert.ok(s.on('nm-brief-0') && s.on('nm-its-1')); assert.match(see(view({ mode: 'plan', st: { nights: [], plan: { id: 'p', name: 'a', at: now + HOUR, resets: now + HOUR, tasks: 2, profile: prof, items: [{ name: 'a', tasks: 2 }, { name: 'b', tasks: 0 }] } } })).text, /in 2 projects, one after another[\s\S]*1\. a[\s\S]*not approved, left out/)
  assert.match(see(view({ mode: 'plan', p: { overlay: 'o', notice: true }, st: { nights: [], plan: { id: 'p', name: 'a', at: now + 200000, resets: now - 1, tasks: 2, profile: prof, items: [{ name: 'a', tasks: 2 }, { name: 'b', tasks: 0 }] } } })).text, /1\. a   2\. b \(not approved\)/)
})
rmSync(root, { recursive: true, force: true }); console.log('test-manyprojects: ' + n + ' passed')
