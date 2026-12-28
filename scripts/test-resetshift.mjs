// A shift that starts by itself after the 5-hour limit resets (bin/resetplan.mjs, bin/resetshift.mjs, lib/nightreset.js): planning it, what the person can
// change, when it starts and when it doesn't, how much of the new limit it may use, and the window.
import './lib-testenv.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { stubUi } from './lib-stubui.mjs'
import { makeSample } from '../mods/chatdeck/bin/nightsample.mjs'
import { desk } from '../mods/chatdeck/bin/nightdesk.mjs'
import { shift } from '../mods/chatdeck/bin/nightshift.mjs'
import { add } from '../mods/chatdeck/bin/resetlist.mjs'
import { readPlan, changePlan, imWaiting, lookPlan, LATE } from '../mods/chatdeck/bin/resetplan.mjs'
import { NOTICE } from '../mods/chatdeck/bin/profiles.mjs'
import { step, begin, waitFor } from '../mods/chatdeck/bin/resetshift.mjs'
import { nightHome, projectHome, runningFile, outcomeFile } from '../mods/chatdeck/bin/nightstate.mjs'
import { dataHome, readJson, writeJson } from '../mods/chatdeck/bin/store.mjs'
let n = 0; const t = async (name, f) => { try { await f(); n++ } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const root = mkdtempSync(join(tmpdir(), 'resetshift-')), fake = fileURLToPath(new URL('./lib-nightclaude.mjs', import.meta.url)), waiter = fileURLToPath(new URL('../mods/chatdeck/bin/resetshift.mjs', import.meta.url))
const HOUR = 3600000, planFile = join(nightHome(), 'reset-plan.json'), sessions = join(dataHome(), 'sessions'); mkdirSync(sessions, { recursive: true })
const five = (p, resets) => writeJson(join(sessions, 'a.json'), { at: new Date().toISOString(), rate_limits: { five_hour: { used_percentage: p, resets_at: Math.round(resets / 1000) } } })
const approve = async (d) => { const [m] = (await desk('reset-ask', { repo: d, who: [{ addr: 't1', name: 'A' }] })).send; add(/add (\S+) <</.exec(m.text)[1], { tasks: ['Fix the split', 'Fix cents', 'Never begun'].map((title) => ({ title, what: 'w', done: 'd' })) }); const l = (await desk('reset-list', { repo: d })).list; assert.ok((await desk('reset-approve', { repo: d, key: l.key, order: l.tasks.map((x) => x.id) })).ok) }
const form = (d, o = {}) => ({ folder: d, profile: 'after-reset', commands: ['npm test'], offLimits: [' docs ', ''], notes: 'Careful', ...o }), set = (o) => writeJson(planFile, { ...readPlan(), ...o }), clear = () => { for (const f of [planFile, runningFile(), outcomeFile()]) rmSync(f, { force: true }) }

const d = makeSample(join(root, 'one'))
await t('planning needs an approved list, a known reset and sound choices, and takes one at a time', async () => {
  assert.match((await desk('reset-plan', form(d))).why, /isn't approved/); await approve(d); assert.match((await desk('reset-plan', form(d))).why, /isn't known/); const resets = Date.now() + HOUR; five(82, resets)
  assert.match((await desk('reset-plan', form(d, { commands: ['git push'] }))).why, /can't be used/); assert.match((await desk('reset-plan', form(d, { profile: 'x' }))).why, /isn't there/); assert.equal(readPlan(), null)
  const r = await desk('reset-plan', form(d)); assert.ok(r.ok, r.why); assert.ok(Math.abs(r.plan.at - resets - NOTICE) < 1000); assert.deepEqual([r.plan.commands, r.plan.offLimits, r.plan.notes], [['npm test'], ['docs'], 'Careful']); assert.match((await desk('reset-plan', form(d))).why, /already waits/)
  const st = await desk('state'); assert.equal(st.plan.id, r.plan.id); assert.deepEqual([st.plan.tasks, st.plan.profile.name, st.running], [3, 'After reset', null]); assert.equal((await desk('reset-list', { repo: d })).list.plan, r.plan.at)
  const l = (await desk('reset-list', { repo: d })).list, ok = await desk('reset-approve', { repo: d, key: l.key, order: l.tasks.map((x) => x.id) }); assert.deepEqual(Object.keys(ok.list), Object.keys(l)); assert.ok(ok.list.five) // the page after Approve offers the same
})
await t('Wait an hour, Start now and Cancel are for the plan on screen', async () => {
  const p = readPlan(); assert.match(changePlan('old', 'cancel').why, /isn't waiting/); assert.match((await desk('reset-now', { id: p.id })).why, /hasn't reset/); assert.equal((await desk('reset-later', { id: p.id })).plan.at, p.at + HOUR); await desk('reset-later', { id: p.id }); assert.match((await desk('reset-later', { id: p.id })).why, /next 5-hour/)
  assert.ok(changePlan(p.id, 'now', process.env, p.resets + 1000).ok); assert.equal(readPlan().at, p.resets + 1000); assert.ok((await desk('reset-cancel', { id: p.id })).ok); assert.equal(readPlan(), null); assert.equal((await desk('project', { folder: d })).list.approved, true)
})
await t('when it starts: at its time, after a running shift, up to 2 hours late', async () => {
  const p = (await desk('reset-plan', form(d))).plan, at = p.at; assert.equal(step('x'), 'gone'); assert.equal(step(p.id, process.env, at - 1), 'wait'); assert.equal(step(p.id, process.env, at), 'start'); assert.equal(step(p.id, process.env, at + LATE - 1), 'start'); assert.equal(step(p.id, process.env, at + LATE + 1), 'late')
  writeJson(runningFile(), { pid: process.pid, project: 'x' }); assert.equal(step(p.id, process.env, at), 'wait'); clear()
})
await t('the waiting program starts it once, and Cancel ends the wait', async () => {
  let p = (await desk('reset-plan', form(d))).plan, files = []; const go = (id) => waitFor(id, { say() {}, every: 20, start: async (f) => { files.push(f) } })
  let w = go(p.id); await new Promise((r) => setTimeout(r, 60)); assert.equal(files.length, 0); changePlan(p.id, 'cancel'); assert.equal(await w, 'gone')
  p = (await desk('reset-plan', form(d))).plan; w = go(p.id); five(3, Date.now() + 5 * HOUR); set({ at: Date.now() - 1000 }); assert.equal(await w, 'start'); assert.equal(files.length, 1); assert.equal(readPlan(), null)
  const q = readJson(files[0]); assert.deepEqual([q.after, q.five, q.week, q.minutes, q.notes, q.list.tasks.length, q.workers], [true, 50, 15, 180, 'Careful', 3, 2]); const s = readJson(join(projectHome(q.project), 'settings.json')); assert.equal(s.profiles.reset, 'after-reset'); assert.notEqual(s.profiles.night, 'after-reset'); assert.equal(s.until, undefined); clear()
})
await t('it never plans past the 5-hour period it runs in', async () => { five(82, Date.now() + HOUR); const p = (await desk('reset-plan', form(d))).plan; five(20, Date.now() + 2 * HOUR); const m = readJson(begin(p).file).minutes; assert.ok(m === 114 || m === 115, String(m)); clear() })
await t('too late, a list that changed, a restart: it doesn\'t start, the list is kept and the person is told', async () => {
  const o = () => readJson(outcomeFile()), no = () => { throw new Error('started') }; five(82, Date.now() + HOUR); let p = (await desk('reset-plan', form(d))).plan; set({ at: Date.now() - LATE - 1000 }); assert.equal(await waitFor(p.id, { say() {}, start: no }), 'late'); assert.match(o().why, /more than 2 hours/); assert.ok(o().list); clear()
  p = (await desk('reset-plan', form(d))).plan; imWaiting(p.id); assert.ok(lookPlan().plan); const wf = join(nightHome(), 'reset-waiter.json'), w = readJson(wf); writeJson(wf, { ...w, boot: w.boot - HOUR }); assert.equal((await desk('state')).plan, null); assert.match((await desk('state')).outcome.why, /restarted/); assert.equal((await desk('project', { folder: d })).list.tasks, 3); clear()
  p = (await desk('reset-plan', form(d))).plan; assert.ok(lookPlan(process.env, p.made + 30000).plan); assert.ok(lookPlan(process.env, p.made + 61000).lost); clear() // its terminal never opened
  p = (await desk('reset-plan', form(d))).plan; const [m] = (await desk('reset-ask', { repo: d, who: [{ addr: 't2', name: 'B' }] })).send; add(/add (\S+) <</.exec(m.text)[1], { tasks: [{ title: 'More', what: 'w', done: 'd' }] }); set({ at: Date.now() - 1 }); assert.equal(await waitFor(p.id, { say() {}, start: no }), 'refused'); assert.match(o().why, /didn't start\. The Reset List isn't approved/); clear()
})
await t('the real program in its own terminal: it waits, and a Cancel ends it', async () => {
  const e = makeSample(join(root, 'cli')); await approve(e); five(82, Date.now() + HOUR); const p = (await desk('reset-plan', form(e))).plan, c = spawn(process.execPath, [waiter, 'wait', p.id]); let out = ''; c.stdout.on('data', (x) => { out += x }); const end = new Promise((r) => c.on('close', r))
  for (let i = 0; i < 100 && !/Waiting to start/.test(out); i++) await new Promise((r) => setTimeout(r, 50)); assert.match(out, /Waiting to start a shift on cli/); assert.equal(readJson(join(nightHome(), 'reset-waiter.json')).pid, c.pid); await desk('reset-cancel', { id: p.id }); assert.equal(await end, 0); assert.match(out, /Cancelled/); clear()
})
await t('how much it may use: a part of the whole new limit, whoever used it', async () => {
  let made = 0; const go = (how, more) => shift({ project: makeSample(join(root, 'u' + ++made)), minutes: 20, workers: 1, allow: ['npm test'], claude: [process.execPath, fake, how], say() {}, ...more })
  const plain = await go('five', { five: 20 }), used = readJson(join(plain.dir, 'usage.json')); assert.ok(used); assert.match(plain.why, /went up by 20%/)
  const x = await go('five', { five: 100, after: true }); assert.doesNotMatch(x.why, /went up by/); await assert.rejects(go('five', { five: 10, after: true }), /already used \d+% of the new 5-hour limit/)
  const y = await go('five', { five: 40, after: true }); assert.match(y.why, /^40% of your 5-hour limit was used/); assert.match(readFileSync(y.docs.briefing, 'utf8'), /40% of your 5-hour limit/)
})

// ---- the window ----
const ui = await stubUi(), { Night, summary, pollNight } = await ui.load('night.js'), N = await ui.load('nightlists.js'), Z = await ui.load('nightreset.js'), inp = (v = '') => ({ v, value() { return this.v }, set_value(z) { this.v = z } }), now = Date.now()
const cx = { notify() {}, sleep: async () => {}, spawn(f) { this.last = f(this); return this.last } }; let sent, shared, opened, toasts
const host = (answers = {}, files = {}) => { sent = []; opened = []; toasts = []; shared = { 'chatdeck.night': null }; ui.host.set({ shared, setShared(k, v) { shared[k] = v }, appHome: () => '/a', spaces: [{ id: 's1', name: 'Bill', folder: '/p', active: true }], terminals: [], openOverlay: (o) => { opened.push(o); return 'o2' }, closeOverlay() { sent.push(['closed']) }, notify: (z) => { toasts.push(z) }, window: () => ({ active: false }), run: async () => {}, hc: async (a) => { sent.push(['hc', a]); return { code: answers.hc ?? 0, stdout: '{}' } }, readTextFile: async (f) => { const k = Object.keys(files).find((z) => String(f).endsWith(z)); return k ? JSON.stringify(files[k]) : null }, exec: async (_n, a) => { const o = a[2] ? JSON.parse(a[2]) : {}; sent.push([a[1], o]); const r = answers[a[1]]; return { code: 0, stdout: JSON.stringify(typeof r === 'function' ? r(o) : r ?? {}) } } }) }
const view = (o) => { const v = Object.assign(Object.create(Night.prototype), { p: { overlay: 'o' }, st: { nights: [] }, msg: null, busy: null, until: inp('7:00'), more: inp(), off: inp('docs'), notes: inp('n') }); N.listInputs(v); v.mkInput = () => inp(); return Object.assign(v, o) }
const see = (v) => { const tree = v.render(), z = ui.texts(tree); assert.equal(z.bad.length, 0); return { tree, text: z.out.join('\n'), on: (id) => Boolean(ui.find(tree, id)), press: async (id) => { ui.calls(ui.find(tree, id), 'on_click')[0][0]({ stop_propagation() {} }, Object.assign(Object.create(cx), { stop_propagation() {}, spawn: (f) => (cx.last = f(cx)) })); await cx.last } } }
const prof = { id: 'after-reset', name: 'After reset', workers: 2, minutes: 180, week: 15, five: 50, internet: true, notes: '', speakUp: 80 }, light = { ...prof, id: 'light', name: 'Light', workers: 1 }, P = (o = {}) => ({ id: 'x1', repo: '/p', name: 'Bill', resets: now + HOUR, at: now + HOUR + NOTICE, notice: now + HOUR, canWait: true, tasks: 2, profile: prof, ...o })
const five2 = { p: 82, resets: now + HOUR }, row = { repo: '/p', name: 'Bill', worked: true, inView: true, who: [{ addr: 't1', name: 'A' }], last: 't1', main: 'main', files: 0, branch: null, tasks: 0, profile: 'after-reset' }, L = (o = {}) => ({ repo: '/p', name: 'Bill', key: 'k', approved: true, writing: [], tasks: [{ id: 'R1', title: 'One', what: 'w', done: 'd', from: 'A', night: null }], questions: [], five: five2, plan: null, ...o })
await t('the card: After the reset asks for the list and remembers the choice; the profile can be changed there', async () => {
  host({ 'reset-ask': { ok: true, send: [{ addr: 't1', text: 'Please' }] }, 'reset-list': { ok: true, list: L() }, 'reset-profile': { ok: true } }); const v = view({ mode: 'card', seen: { five: five2, week: null, rows: [{ ...row }], profiles: [prof, light] } }); assert.match(see(v).text, /After reset ▾/); await see(v).press('nl-prof0'); await see(v).press('nl-prof0-light'); assert.deepEqual(sent.find((z) => z[0] === 'reset-profile')[1], { repo: '/p', profile: 'light' }); assert.match(see(v).text, /Light ▾/)
  await see(v).press('nl-after'); assert.equal(v.mode, 'list'); assert.equal(v.afterReset, true); assert.ok(see(v).on('nl-after')); assert.ok(!see(view({ mode: 'card', seen: { five: null, week: null, rows: [row] } })).on('nl-after'))
  host({ 'reset-ask': { ok: true, send: [] } }); const c = view({ mode: 'card', p: { overlay: 'o', card: true }, seen: { five: five2, week: null, rows: [row] } }); await see(c).press('nl-after'); assert.equal(opened[0].props.after, true)
})
await t('an approved list goes on to its start, also when the limit is used up; nothing more is asked', async () => {
  host({ project: { folder: '/p', repo: '/p', name: 'Bill', five: five2, profiles: [prof], settings: {}, list: { approved: true, tasks: 1 } } }); const full = { ...five2, p: 100 }, v = view({ mode: 'card', seen: { five: full, week: null, rows: [{ ...row, tasks: 5, approved: true }] } }); await see(v).press('nl-after'); assert.deepEqual([v.mode, v.after], ['form', true]); assert.ok(!sent.some((z) => z[0] === 'reset-ask'))
  assert.ok(!see(view({ mode: 'card', seen: { five: full, week: null, rows: [row] } })).on('nl-after')); const c = view({ mode: 'card', p: { overlay: 'o', card: true }, seen: { five: five2, week: null, rows: [{ ...row, approved: true }] } }); await see(c).press('nl-after'); assert.deepEqual([opened[0].props.list, opened[0].props.after], ['/p', true])
})
await t('from the approved list to a shift that waits, in a terminal of its own', async () => {
  host({ project: { folder: '/p', repo: '/p', name: 'Bill', five: five2, profile: 'light', resetProfile: 'after-reset', profiles: [prof, light], settings: { commands: ['npm test'] }, suggested: [], list: { approved: true, tasks: 1 } }, 'reset-list': { ok: true, list: L() }, 'reset-plan': { ok: true, repo: '/p', plan: P() }, state: { running: null, plan: P(), nights: [] } }); const v = view({ mode: 'list' }); await N.openList(v, '/p', cx); await see(v).press('nl-after')
  assert.match(see(v).text, /starts by itself at \d\d:\d\d, 5 minutes after/); assert.equal(v.profile, 'after-reset'); assert.ok(!see(v).on('ni-start')); await see(v).press('ni-plan'); assert.deepEqual(sent.find((z) => z[0] === 'reset-plan')[1].commands, ['npm test']); const a = sent.find((z) => z[0] === 'hc')[1]; assert.ok(a.includes('--outlive-parent')); assert.match(a.slice(-3).join(' '), /resetshift\.mjs wait x1/); assert.equal(v.mode, 'plan'); assert.match(see(v).text, /one task|2 tasks/)
  host({ hc: 1, 'reset-plan': { ok: true, repo: '/p', plan: P() } }); const w = view({ mode: 'form', after: true, folder: '/p', pr: { name: 'Bill', five: five2, list: { tasks: 1 } }, commands: [] }); await see(w).press('ni-plan'); assert.ok(sent.some((z) => z[0] === 'reset-cancel')); assert.match(see(w).text, /couldn't open a terminal/)
})
await t('the notice: once, without the keyboard, and what can be chosen when', async () => {
  host(); Z.noticeOf(P()); assert.equal(opened.length, 0); const due = P({ resets: now - 1000, at: now + NOTICE - 1000 }); Z.noticeOf(due); Z.noticeOf(due); assert.equal(opened.length, 1); assert.deepEqual([opened[0].kind, opened[0].props.notice], ['window', 'x1']); assert.equal(toasts.length, 1); Z.noticeOf({ ...due, at: due.at + 1000 - 2000 }); assert.equal(opened.length, 2)
  const v = (plan, p = {}) => view({ mode: 'plan', p: { overlay: 'o', ...p }, st: { plan, nights: [] } }), ids = (x) => ['nr-cancel', 'nr-later', 'nr-now', 'nr-close'].filter(see(x).on).join(); assert.equal(ids(v(P())), 'nr-cancel,nr-later,nr-close'); assert.equal(ids(v(due, { notice: 'x1' })), 'nr-cancel,nr-later,nr-now'); assert.equal(ids(v({ ...due, canWait: false })), 'nr-cancel,nr-now'); assert.match(see(v(P({ tasks: 0 }))).text, /won't start/)
  host({ 'reset-later': { ok: true } }); await see(v(due, { notice: 'x1' })).press('nr-later'); assert.deepEqual(sent.filter((z) => z[0] !== 'state').map((z) => z[0]), ['reset-later', 'closed']); assert.match(see(v({ ...due, at: now - 1 })).text, /Starting…/)
})
await t('the sidebar and the window follow it, and say when it didn\'t start', async () => {
  assert.deepEqual([summary({ nights: [], plan: P() }).calm, /^Starts \d\d:\d\d$/.test(summary({ nights: [], plan: P() }).text)], [true, true]); host({ state: { running: null, plan: P(), nights: [{ state: 'waiting', dir: '/n' }] } }); const v = view({ mode: 'wait' }); await v.look(cx); assert.equal(v.mode, 'plan')
  const out = { state: 'refused', list: '/p', why: 'It was late.', at: Date.now() }; host({ state: { running: null, plan: null, nights: [], outcome: out }, 'reset-list': { ok: true, list: L() } }); await v.look(cx); assert.equal(v.mode, 'list'); assert.match(see(v).text, /It was late\./)
  host({ state: { running: null, plan: null, nights: [], outcome: out } }, { 'outcome.json': out }); await pollNight(true); assert.deepEqual([opened[0].props.list, opened[0].props.why], ['/p', 'It was late.'])
  host({ state: { running: { project: 'Bill', phase: 'starting', tasks: [], warnings: [] }, plan: null, nights: [] } }); const w = view({ mode: 'plan', st: { plan: P(), nights: [] } }); await w.look(cx); assert.equal(w.mode, 'running')
})
await t('every button and link in these windows says what it does when the mouse rests on it', async () => {
  const { tipOf, TIPS } = await ui.load('nighttips.js'), used = new Set()
  for (const f of ['night', 'nightkit', 'nightlists', 'nightreset', 'nightprofiles', 'nightmany', 'nightview']) for (const m of readFileSync(new URL('../mods/chatdeck/lib/' + f + '.js', import.meta.url), 'utf8').matchAll(/\b(?:btn\((?:t|C), |copyBtn\(t, this, |link\(t, )"([\w-]+)"/g)) { const id = m[1].replace(/-$/, ''); used.add(id); assert.ok(tipOf(id), f + ': ' + id) }
  assert.ok(used.size > 35, String(used.size)); assert.deepEqual(Object.keys(TIPS).filter((k) => !used.has(k) && k !== 'nl-prof'), []); assert.notEqual(tipOf('nl-no', 'Back'), tipOf('nl-no', 'Not now')); assert.equal(tipOf('nl-up-R1'), TIPS['nl-up']); assert.equal(tipOf('ni-p0'), null)
  host(); const v = view({ mode: 'list', list: L() }); v.order = ['R1']; const tree = v.render(); for (const id of ['nl-start', 'nl-after', 'nl-more-R1', 'nl-back']) assert.equal(ui.calls(ui.find(tree, id), 'tooltip').length, 1, id)
})
rmSync(root, { recursive: true, force: true }); console.log('test-resetshift: ' + n + ' passed')
