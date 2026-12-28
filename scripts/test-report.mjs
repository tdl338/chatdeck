// The Reports page (specs/reports.md): counting Claude Code's records, whose work it was, the weekly limit, what a shift was worth, budgets, and the page.
import { TEST_APP_HOME } from './lib-testenv.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { stubUi } from './lib-stubui.mjs'
import { collect, look, placeOf, limitWeek, shiftOf, setBudget, readFile } from '../mods/chatdeck/bin/report.mjs'
import { projectHome } from '../mods/chatdeck/bin/nightstate.mjs'

let n = 0; const t = async (name, f) => { try { await f(); n++ } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const root = realpathSync(mkdtempSync(join(tmpdir(), 'report-'))), env = { ...process.env, CLAUDE_CONFIG_DIR: join(root, 'claude') }, data = join(TEST_APP_HOME, 'chatdeck-data'), NOW = Date.now(), DAY = 86400000
const put = (f, s) => { mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, typeof s === 'string' ? s : JSON.stringify(s)); return f }
const msg = (id, cwd, at, out, model = 'claude-opus-5-6', more = {}) => JSON.stringify({ type: 'assistant', cwd, timestamp: new Date(at).toISOString(), message: { id, model, usage: { input_tokens: 0, output_tokens: out } }, ...more }) + '\n'
const repo = join(root, 'shop'); mkdirSync(repo); const g = (...a) => assert.equal(spawnSync('git', ['-C', repo, '-c', 'user.name=T', '-c', 'user.email=t@localhost', ...a], { windowsHide: true }).status, 0); g('init', '-q', '-b', 'main'); g('commit', '-q', '--allow-empty', '-m', 'a')
const logs = join(root, 'claude', 'projects'), resets = Math.floor((NOW + 2 * DAY) / 1000)
put(join(data, 'sessions', 't1.json'), { at: new Date(NOW).toISOString(), rate_limits: { seven_day: { used_percentage: 40, resets_at: resets } } })
const night = join(projectHome(repo, env), 'shifts', 'n1'), T = (id, state) => ({ at: new Date(NOW).toISOString(), kind: state === 'done' ? 'accept' : 'park', id })
put(join(night, 'shift.json'), { repo, start0: NOW - 3600000, night: { name: 'n1', branch: 'night-shift/n1', main: 'main', start: 'x' } })
const evs = [{ kind: 'assign', id: 'T1', title: 'One' }, { kind: 'assign', id: 'T2', title: 'Two' }, T('T1', 'done'), T('T2', 'done'), { kind: 'assign', id: 'T3', title: 'Three' }, T('T3', 'park'), { kind: 'end', at: new Date(NOW - 1800000).toISOString() }]
put(join(night, 'events.jsonl'), evs.map((e) => JSON.stringify(e)).join('\n')); put(join(night, 'review.json'), { state: 'some', kept: ['One'], at: new Date(NOW).toISOString() })
const day = put(join(logs, 'a', 's.jsonl'), msg('m1', repo, NOW - DAY, 10) + msg('m1', repo, NOW - DAY, 100000) + msg('x', repo, NOW, 5, '<synthetic>') + '{broken\n')
put(join(logs, 'a', 's', 'subagents', 'h.jsonl'), msg('m2', repo, NOW - 8 * DAY, 100000, 'claude-sonnet-5-6', { isSidechain: true })) // a helper, the week before
put(join(logs, 'b', 'copy.jsonl'), msg('m1', repo, NOW - DAY, 100000)) // split off: the same message again
for (const [k, out] of [['lead', 100000], ['T1', 100000], ['T2', 50000], ['T3', 50000]]) put(join(logs, 'n-' + k, 's.jsonl'), msg('n' + k, join(night, 'task-' + k), NOW - 3000000, out))

await t('a message counts once, with its last figures, and helpers count too', async () => {
  assert.deepEqual((await readFile(day)).rows.map((r) => [r[0], r[4]]), [['m1', 100000]])
  const r = await look(env, NOW), w = r.weeks, k = placeOf(repo, env).key; assert.equal(w.length, 8); assert.deepEqual(r.names, { [k]: 'shop' })
  assert.equal(w[7].projects[k].day.tokens, 100000); assert.equal(w[7].projects[k].day.cost, 2) // $20 for a million written by this Opus
  assert.equal(w[6].projects[k].day.cost, 1); assert.equal(w[7].projects[k].night.tokens, 300000); assert.deepEqual(r.unpriced, [])
})
await t('what is kept, waiting and lost: the Lead is shared out by what the workers used', async () => {
  const s = (await look(env, NOW)).shifts[0]; assert.deepEqual([s.kept, s.lost, s.parked, s.waiting, s.state, s.known], [1, 1, 1, 0, 'some', true]); assert.deepEqual(s.part, { kept: 0.5, waiting: 0, lost: 0.5 }); assert.equal(Math.round(s.cost), 6)
  const base = { dir: night, start0: 0, night: { name: 'n' } }, use = { T1: { cost: 1, tokens: 1 }, T2: { cost: 1, tokens: 1 }, T3: { cost: 2, tokens: 2 } }, f = (state, e = evs) => { const x = shiftOf(base, { state }, e, use); return [x.kept, x.waiting, x.lost, x.part] }
  assert.deepEqual(f('waiting'), [0, 2, 0, { kept: 0, waiting: 0.5, lost: 0.5 }]); assert.deepEqual(f('kept'), [2, 0, 0, { kept: 0.5, waiting: 0, lost: 0.5 }]); for (const x of ['aside', 'undone', 'gone']) assert.deepEqual(f(x), [0, 0, 2, { kept: 0, waiting: 0, lost: 1 }], x)
  assert.deepEqual(f('running', evs.slice(0, -1))[3], { kept: 0, waiting: 1, lost: 0 }); assert.deepEqual(shiftOf(base, { state: 'empty' }, [evs.at(-1)], { lead: { cost: 1, tokens: 1 } }).part, { kept: 0, waiting: 0, lost: 1 })
})
await t('counts stay when Claude Code deletes its files, and a removed working copy keeps its project', async () => {
  g('worktree', 'add', '-q', join(root, 'copy')); const f = put(join(logs, 'c', 's.jsonl'), msg('w1', join(root, 'copy'), NOW, 50000)), k = placeOf(repo, env).key; await collect(env, NOW); g('worktree', 'remove', '--force', join(root, 'copy'))
  appendFileSync(f, msg('w2', join(root, 'copy'), NOW, 50000)); let r = await look(env, NOW); assert.equal(r.weeks[7].projects[k].day.tokens, 200000); assert.equal(Object.keys(r.names).length, 1)
  rmSync(logs, { recursive: true }); r = await look(env, NOW); assert.equal(r.weeks[7].projects[k].day.tokens, 200000)
  const later = await look(env, NOW + 70 * DAY); assert.ok(later.weeks.every((w) => !Object.keys(w.projects).length)); assert.equal(Object.keys((await collect(env, NOW + 70 * DAY)).files).length, 0)
})
await t('weeks follow the limit\'s own reset, and the highest use of each is remembered', () => {
  const w = limitWeek(env, NOW); assert.equal(w[7].to, resets * 1000); assert.equal(w[7].used, 40); assert.equal(w[6].used, null)
  const next = limitWeek(env, NOW + 3 * DAY); assert.equal(next[7].used, null); assert.equal(next[6].used, 40); assert.equal(next[6].to, resets * 1000)
  const none = limitWeek({ ...env, HERDR_APP_HOME: join(root, 'empty') }, NOW); assert.equal(new Date(none[7].from).getDay(), 1); assert.ok(none[7].from <= NOW && NOW < none[7].to)
})
await t('team tasks count for the team\'s project', async () => {
  const at = new Date(NOW).toISOString(), task = (id, more = []) => ({ id, title: id, status: 'done', history: [{ t: at, what: 'given to a' }, ...more.map((what) => ({ t: at, what })), { t: at, what: 'done' }] })
  put(join(data, 'teams', 'x', 'team.json'), { cwd: repo }); put(join(data, 'teams', 'x', 'board.json'), { tasks: [task('A'), task('B', ['sent back: no']), { id: 'C', title: 'C', status: 'open' }] })
  const r = await look(env, NOW), c = r.weeks[7].projects[placeOf(repo, env).key]; assert.deepEqual([c.done, c.back], [2, 1])
})
await t('a budget is a whole number from 1 to 100, or none', () => {
  for (const pct of [0, 101, 1.5, '5', undefined]) assert.equal(setBudget({ key: 'k', pct }, env).ok, false); assert.deepEqual(setBudget({ key: 'k', pct: 20 }, env).budgets, { k: 20 }); assert.deepEqual(setBudget({ key: 'k', pct: null }, env).budgets, {})
})

// ---- the page ----
const ui = await stubUi(), { Report, totals, verdict, money, tok, pct } = await ui.load('report.js')
const z = { cost: 0, tokens: 0 }, cell = (d, m, done = 0, back = 0) => ({ day: { cost: d, tokens: d * 1e6 }, night: { cost: m, tokens: m * 1e6 }, done, back })
const shift = (more) => ({ week: 1, project: 'a', known: true, dir: '/d', at: NOW, ended: NOW + 600000, state: 'kept', cost: 4, tokens: 4e6, kept: 2, waiting: 0, lost: 1, parked: 1, part: { kept: 0.75, waiting: 0, lost: 0.25 }, ...more })
const D = { ok: true, now: NOW, names: { a: 'shop', b: 'site' }, budgets: { a: 20 }, unpriced: [], weeks: [{ from: NOW - 9 * DAY, to: NOW - 2 * DAY, used: null, projects: { b: cell(1, 0) } }, { from: NOW - 2 * DAY, to: NOW + 5 * DAY, used: 50, projects: { a: cell(4, 4, 3, 1), b: cell(2, 0) } }], shifts: [shift(), shift({ known: false, cost: 0, tokens: 0, kept: 5, lost: 0 })] }
await t('adding up: shares of the weekly limit, and the price of a kept task with the lost work in it', () => {
  const x = totals(D, 1); assert.equal(x.cost, 10); assert.deepEqual(x.projects.map((p) => [p.name, p.share]), [['shop', 40], ['site', 10]]); assert.equal(x.nights.each.cost, 2); assert.equal(x.nights.waste, 25); assert.equal(x.finished, 10)
  assert.match(verdict(x.nights), /^2 tasks kept, at about 2\.0M tokens each\. 25% of the use went to work that was parked or not kept\.$/); assert.equal(totals(D, 'all').projects.length, 2); assert.equal(totals(D, 'all').projects[0].share, null); assert.match(verdict(totals(D, 0).nights), /No Night Shifts/)
  const one = (s) => verdict(totals({ ...D, shifts: [shift(s)] }, 1).nights); assert.match(one({ kept: 0, waiting: 1, part: { kept: 0, waiting: 1, lost: 0 } }), /1 task waits for your choice/); assert.match(one({ known: false }), /isn't known/); assert.match(one({ kept: 0, part: { kept: 0, waiting: 0, lost: 1 } }), /Nothing was kept/)
})
await t('numbers in plain form', () => { assert.deepEqual([0, 0.001, 1.5, 1234.4].map(money), ['$0', 'under $0.01', '$1.50', '$1,234']); assert.deepEqual([999, 1500, 999600, 12e6, 2.5e9].map(tok), ['999', '2k', '1.0M', '12M', '2.5B']); assert.deepEqual([0, 0.4, 12.4].map(pct), ['0%', 'under 1%', '12%']) })
const sent = [], runs = []; ui.host.set({ appHome: () => '/a', closeOverlay: () => sent.push('closed'), openOverlay: (o) => { sent.push(o.props); return 'o' }, shared: {}, setShared() {}, exec: async (_c, a) => { runs.push(a); return { stdout: JSON.stringify({ ok: true, budgets: { a: 30 } }) } } })
const make = (o) => Object.assign(Object.create(Report.prototype), { p: { overlay: 'o' }, d: D, sel: 1, edit: null, msg: null, every: false, inp: { value: () => '30', set_value() {} } }, o), see = (o) => { const v = make(o), tree = v.render(); return { v, tree, text: ui.texts(tree).out.join('\n'), bad: ui.texts(tree).bad } }
await t('the page: this week, one before, all weeks, and while it is counting', () => {
  const a = see(); assert.match(a.text, /This week[\s\S]*Weekly limit used[\s\S]*50%[\s\S]*Was Night Shift worth it\?[\s\S]*2 tasks kept[\s\S]*shop[\s\S]*At most about 40%[\s\S]*may be over its budget of 20%[\s\S]*site[\s\S]*Set a budget/); assert.match(a.text, /use not known/); assert.match(a.text, /80% of the use/); assert.deepEqual([a.text.match(/\$/g).length, /Pay-per-use price\s+\$10\.00\s+not your bill/.test(a.text)], [1, true]) // dollars once, and said to be no bill
  assert.deepEqual(a.bad, [])
  assert.match(see({ d: { ...D, budgets: { a: 80 } } }).text, /At most about 40% of your weekly limit of the 80% you set/); const b = see({ sel: 0 }); assert.match(b.text, /Week of/); assert.doesNotMatch(b.text, /budget/i); assert.doesNotMatch(see({ sel: 'all' }).text, /Weekly limit used/)
  assert.match(see({ d: null }).text, /Counting/); assert.match(see({ d: { ok: false, why: 'Nope.' } }).text, /Nope/)
})
await t('every button says what it does', () => { for (const o of [{}, { edit: 'a' }, { sel: 'all' }]) { const { tree } = see(o); ui.has(tree, (x) => { const c = (k) => ui.calls(x, k); const id = c('id')[0]?.[0]; if (c('on_click').length && id !== 'rp-close') assert.ok(c('tooltip').length, id + ' has no hover note'); return false }) } })
await t('setting a budget, and opening a shift\'s briefing', async () => {
  const cx = { notify() {}, spawn: (f) => f(cx) }, v = make({ edit: 'a' }); v.save(cx, 'a'); await new Promise((r) => setTimeout(r, 5)); assert.deepEqual(JSON.parse(runs.at(-1)[2]), { key: 'a', pct: 30 }); assert.equal(v.edit, null); assert.equal(v.d.budgets.a, 30)
  const w = make({ edit: 'a', inp: { value: () => 'lots' } }); w.save(cx, 'a'); assert.match(w.msg, /whole number/); w.save(cx, 'a', true); assert.equal(JSON.parse(runs.at(-1)[2]).pct, null)
  ui.calls(ui.find(see().tree, 'rp-s0'), 'on_click')[0][0]({}, {}); assert.ok(sent.includes('closed')); assert.deepEqual(sent.at(-1), { part: 'night', dir: '/d' })
})
rmSync(root, { recursive: true, force: true }); console.log('test-report: ' + n + ' passed')
