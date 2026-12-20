#!/usr/bin/env node
// Tests for bin/statstool.mjs and tools/stats/tool.json: the trend and thin rules, the chart bars, markers, the status file against the
// manifest (validateManifest + view), the computed status of a fixture team and that the daemon's cheap path only touches the heartbeat.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck')
const home = mkdtempSync(join(tmpdir(), 'statstool-')); process.env.HERDR_APP_HOME = join(home, 'app'); process.env.CHATDECK_STATS_DIR = join(home, 'out')
const X = await import(pathToFileURL(join(root, 'bin', 'statstool.mjs')).href)
const K = await import(pathToFileURL(join(root, 'bin', 'toolkit.mjs')).href)
const manifest = JSON.parse(readFileSync(join(root, 'tools', 'stats', 'tool.json'), 'utf8'))
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const row = (o) => ({ from: 0, to: 1, label: 'x', tasks: 6, thin: false, cost: 3, cost_per_task: 0.5, cost_per_task_median: 0.4, routing_saving: 1, routing_saving_pct: 25, jev_fallback_pct: 10, rework_pct: 0, reuse_pct: 20, person_min_per_task: 3, agent_min_per_task: 8, waiting_for_person_min: 6, question_wait_min: 0, questions: 0, ...o })

await t('trend: better and worse need a 5% move and two full windows; thin windows are never called', () => {
  assert.equal(X.trendOf(row({ cost_per_task: 0.4 }), row({ cost_per_task: 0.5 })), 'better')
  assert.equal(X.trendOf(row({ cost_per_task: 0.6 }), row({ cost_per_task: 0.5 })), 'worse')
  assert.equal(X.trendOf(row({ cost_per_task: 0.51 }), row({ cost_per_task: 0.5 })), 'flat')
  assert.equal(X.trendOf(row({ thin: true, tasks: 2 }), row({})), 'thin')
  assert.equal(X.trendOf(row({}), row({ thin: true })), 'thin')
  assert.equal(X.trendOf(row({ cost_per_task: null }), row({})), 'thin')
  assert.equal(X.trendOf(row({}), null), 'thin')
})
await t('pair and bars: the change in words; bars scale to the largest value, a missing window is empty, a small value still shows', () => {
  assert.equal(X.pair(0.5, 0.62, (v) => '$' + v), '$0.5 (was $0.62, -19%)')
  assert.equal(X.pair(2, 1, String), '2 (was 1, +100%)'); assert.equal(X.pair(1, null, String), '1'); assert.equal(X.pair(null, 1, String), '-'); assert.equal(X.pair(1, 0, String), '1 (was 0)')
  assert.deepEqual(X.barsOf([1, 2, null, 4, 0.001]), [25, 50, 0, 100, 3]); assert.deepEqual(X.barsOf([null, null]), [0, 0])
  const rows = [{ from: 0, to: 10 }, { from: 10, to: 20 }]
  assert.deepEqual(X.markerNotes(rows, [{ t: 12, label: 'v2' }, { t: 99, label: 'later' }, { t: 3, label: 'a' }]), ['▲ v2 at bar 2', '▲ a at bar 1'])
})
await t('statusOf: chip, state flags, rows, bars and markers', () => {
  const rows = Array.from({ length: 8 }, (_, i) => row({ from: i * 10, to: i * 10 + 10, cost_per_task: i === 7 ? 0.7 : 0.5 }))
  const s = X.statusOf({ rows, markers: [{ t: 5, label: 'hand' }, { t: 71, label: 'v0.9', auto: true }], now: 1e12 })
  assert.equal(s.chip, '$0.70/task'); assert.equal(s.trend, 'worse'); assert.equal(s.worse, true); assert.equal(s.thin, false)
  assert.equal(s.r_cost, '$0.70 (was $0.50, +40%)'); assert.equal(s.cost_hist.length, 8); assert.equal(s.cost_hist[7], 100); assert.equal(s.cost_hist[0], 71)
  assert.equal(s.cost_cap, '$0.50 · $0.50 · $0.50 · $0.50 · $0.50 · $0.50 · $0.50 · $0.70', 'the values only: one line'); assert.deepEqual(s.markers.map((m) => m.label + ' ' + m.when.split(' · ')[1]), ['v0.9 bar 8', 'hand bar 1'], 'newest first, each naming its bar')
  assert.equal(s.r_wait, '1 min (was 1 min, +0%)'); assert.equal(s.more, false)
  const thin = X.statusOf({ rows: [row({}), row({ tasks: 2, thin: true, cost_per_task: 1.2 })], now: 1e12 })
  assert.equal(thin.chip, '$1.20/task'); assert.equal(thin.thin, true); assert.equal(thin.worse, false); assert.match(thin.detail_line, /Only 2 completed tasks/); assert.match(thin.head_line, /too few tasks$/)
  const none = X.statusOf({ rows: [], now: 1e12 }); assert.equal(none.chip, 'no tasks'); assert.equal(none.thin, true)
})
await t('recompute rule: first time, file gone, old numbers, or changed files at most once a minute', () => {
  const r = X.shouldRecompute, M = 60000
  assert.equal(r({ have: false, fileThere: true, since: 0, changed: false }), true); assert.equal(r({ have: true, fileThere: false, since: 0, changed: false }), true)
  assert.equal(r({ have: true, fileThere: true, since: 10 * M, changed: false }), false)          // unchanged and young: heartbeat only
  assert.equal(r({ have: true, fileThere: true, since: 30 * M, changed: false }), true)           // unchanged but old: the windows moved
  assert.equal(r({ have: true, fileThere: true, since: 0.5 * M, changed: true }), false)          // changed, but not more than once a minute
  assert.equal(r({ have: true, fileThere: true, since: 2 * M, changed: true }), true)
})
await t('the manifest is valid, hidden without developer mode, and draws chip, state and card from a status', () => {
  const v = K.validateManifest(manifest, 'tools/stats/tool.json'); assert.equal(v.ok, true, JSON.stringify(v.errors))
  assert.equal(K.shownFor(manifest, false), false); assert.equal(K.shownFor(manifest, true), true)
  const now = 2e9, mk = (o) => X.statusOf({ now: now * 1000, rows: [row({}), row(o)] })
  const worse = K.view(manifest, mk({ cost_per_task: 0.9 }), now), better = K.view(manifest, mk({ cost_per_task: 0.3 }), now), thin = K.view(manifest, mk({ tasks: 1, thin: true }), now)
  assert.equal(worse.state, 'warn'); assert.equal(better.state, 'ok'); assert.equal(thin.state, 'dry-run')
  assert.equal(worse.chip.value, '$0.90/task'); assert.equal(worse.sections.find((x) => x.type === 'chart').head, null, 'no big number over the charts: it is in the headline and the rows'); assert.match(worse.sections[0].text, /· \$0\.90\/task · dearer$/); assert.deepEqual(worse.actions.map((x) => x.label), ['More', 'Mark now', 'Refresh'], 'no team switcher'); assert.equal(worse.actions.filter((x) => !x.confirm).length, 1, 'the view asks nothing')
  const allv = K.view(manifest, X.statusOf({ now: now * 1000, rows: [row({}), row({})], teams: [{ id: 'a', name: 'A', rows: [row({}), row({})] }] }), now); assert.deepEqual(allv.actions.map((x) => x.label), ['More', 'Mark now', 'Refresh'])
  assert.equal(worse.sections.some((x) => x.type === 'events' && (x.title || '').startsWith('Teams')), false, 'no team list on the card: the headline names the shown team, Next team cycles')
  assert.equal(worse.sections.filter((x) => x.type === 'chart').length, 2, 'the short view: cost and your time'); const full = K.view(manifest, { ...mk({ cost_per_task: 0.9 }), more: true }, now); assert.equal(full.sections.filter((x) => x.type === 'chart').length, 6, 'More adds agent time, waiting, cost per 1k lines and lines per task'); assert.deepEqual(full.actions.map((x) => x.label), ['Fewer details', 'Mark now', 'Refresh']); assert.equal(full.state, worse.state, 'the view does not touch the chip colour'); assert.equal(full.chip.value, worse.chip.value)
  assert.ok(worse.sections.find((s) => s.type === 'rows').rows[0].v.startsWith('$0.90 (was $0.50'))
  assert.equal(K.view(manifest, { ...mk({}), at: now - 100 }, now).state, 'stale')
})
await t('end to end: a fixture team gives a status with the rolling windows; refresh and mark write it; the heartbeat keeps the numbers', () => {
  const team = 'chatdeck', app = process.env.HERDR_APP_HOME, td = join(app, 'chatdeck-data', 'teams', team), sd = join(app, 'chatdeck-data', 'sessions')
  mkdirSync(td, { recursive: true }); mkdirSync(sd, { recursive: true })
  const now = Date.now(), MIN = 60000, iso = (ms) => new Date(ms).toISOString()
  const msg = (ms, id) => JSON.stringify({ type: 'assistant', timestamp: iso(ms), message: { id: 'msg_' + id, model: 'claude-sonnet-5-5', usage: { input_tokens: 1000, output_tokens: 500 }, content: [{ type: 'text', text: 'ok' }] } })
  const tp = join(home, 'w.jsonl'); writeFileSync(tp, [msg(now - 3 * 86400000, 1), msg(now - 10 * 86400000, 2)].join('\n') + '\n')
  writeFileSync(join(sd, 'a1.json'), JSON.stringify({ transcript_path: tp }))
  writeFileSync(join(td, 'team.json'), JSON.stringify({ name: team, cwd: home }))
  writeFileSync(join(td, 'log.jsonl'), [{ t: iso(now - 11 * 86400000), kind: 'start', to: 'w', address: 'a1' }, { t: iso(now - 2 * 86400000), kind: 'ask', from: 'w', question: 'Q1' }, { t: iso(now - 2 * 86400000 + 30 * MIN), kind: 'answer', question: 'Q1' }].map((e) => JSON.stringify(e)).join('\n') + '\n')
  const h = (what, ms) => ({ t: iso(ms), by: 'x', what })
  writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [
    { id: 'T1', owner: 'w', status: 'done', commits: ['abc'], history: [h('taken', now - 3 * 86400000 - 5 * MIN), h('done', now - 3 * 86400000 + 5 * MIN)] },
    { id: 'T2', owner: 'w', status: 'done', commits: ['abc'], history: [h('taken', now - 10 * 86400000 - 5 * MIN), h('done', now - 10 * 86400000 + 5 * MIN)] }] }))
  const r = X.compute(now)
  assert.equal(r.rows.length, 8); assert.equal(r.rows[7].tasks, 1); assert.equal(r.rows[6].tasks, 1); assert.equal(r.out.thin, true)
  assert.equal(r.rows[7].questions, 1); assert.equal(r.rows[7].question_wait_min, 30); assert.match(r.out.chip, /^\$\d/)
  // the commands (developer mode on through the environment)
  const env = { ...process.env, CHATDECK_DEVELOPER: '1' }, run = (...a) => spawnSync('node', [join(root, 'bin', 'statstool.mjs'), ...a], { encoding: 'utf8', env })
  assert.match(run('refresh').stdout, /Refreshed/); const f = join(process.env.CHATDECK_STATS_DIR, 'status.json'); const s1 = JSON.parse(readFileSync(f, 'utf8')); assert.equal(s1.tasks, 1)
  assert.match(run('mark', 'my change').stdout, /Marked "my change"/); const s2 = JSON.parse(readFileSync(f, 'utf8')); assert.ok(s2.markers.some((m) => m.label === 'my change'))
  assert.match(run('status').stdout, /cost per task/); assert.match(run('nonsense').stdout, /daemon \| status/)
  assert.equal(spawnSync('node', [join(root, 'bin', 'statstool.mjs'), 'status'], { encoding: 'utf8', env: { ...process.env, CHATDECK_DEVELOPER: '0' } }).status, 1) // developer mode off: refuses
  // fingerprint: only sizes and times; it changes when a transcript grows and not otherwise
  const fp = X.fingerprint(r.list); assert.equal(X.fingerprint(r.list), fp)
  writeFileSync(tp, readFileSync(tp, 'utf8') + msg(now, 3) + '\n'); assert.notEqual(X.fingerprint(r.list), fp)
})
await t('a negative saving prints -$0.50 and is not run through the % change; the headline says how many teams are in', () => {
  const neg = X.statusOf({ rows: [row({ routing_saving: -0.5, routing_saving_pct: -12, opus_saving: 4, opus_saving_pct: 30 }), row({ routing_saving: -0.5, routing_saving_pct: -12, opus_saving: 4, opus_saving_pct: 30 })], now: 1e12 })
  assert.equal(neg.r_saving, '-$0.50 (-12%)'); assert.equal(neg.r_opus, '$4.00 (30%)'); assert.doesNotMatch(neg.r_saving, /\$-|was/)
  const full = row({ cost_per_task: 0.9 }), prev = row({ cost_per_task: 0.5 })
  const s = X.statusOf({ rows: [prev, full], now: 1e12, teams: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] })
  assert.equal(s.chip, '$0.90/task'); assert.equal(s.worse, true); assert.equal(s.trend, 'worse'); assert.match(s.head_line, /^All 3 teams · 6 tasks \(6 before\) · \$0\.90\/task · dearer$/, 'the one-line note of how many teams are in')
  assert.equal(K.view(manifest, s, 1e9).sections.some((x) => x.type === 'events' && (x.title || '').startsWith('Teams')), false, 'no team list'); for (const k of ['team_list', 'few_line', 'is_all', 'team']) assert.equal(k in s, false, k + ' is gone from the status')
})
await t('the roll-up trend counts only teams that can be compared with their own earlier week: a team new this week does not make the chip cheaper or dearer', () => {
  const A = [row({ tasks: 6, cost_per_task: 0.5 }), row({ tasks: 6, cost_per_task: 0.5 })], B = [row({ tasks: 0, thin: true, cost_per_task: null }), row({ tasks: 6, cost_per_task: 0.1 })]
  const rollup = [row({ tasks: 6, cost_per_task: 0.5 }), row({ tasks: 12, cost_per_task: 0.3 })] // all teams together: 0.5 then 0.3, only because B joined
  const s = X.statusOf({ rows: rollup, overall: { trend_rows: A, trend_teams: 1 }, teams: [{ id: 'a', name: 'A', rows: A }, { id: 'b', name: 'B', rows: B }], now: 1e12 })
  assert.equal(s.chip, '$0.30/task', 'the number is all teams'); assert.equal(s.trend, 'flat', 'the colour is A against itself'); assert.equal(s.better, false); assert.match(s.detail_line, /counts only the 1 of 2 teams/)
  assert.match(s.head_line, /^All 2 teams · 12 tasks .* · about the same$/)
  const none = X.statusOf({ rows: rollup, overall: { trend_rows: [row({ tasks: 0, thin: true, cost_per_task: null }), row({ tasks: 0, thin: true, cost_per_task: null })], trend_teams: 0 }, teams: [{ id: 'b', name: 'B', rows: B }], now: 1e12 })
  assert.equal(none.trend, 'thin'); assert.equal(none.thin, true); assert.equal(none.better, false)
  const big = [row({ tasks: 6, cost_per_task: 0.5 }), row({ tasks: 40, cost_per_task: 0.3 })], few = X.statusOf({ rows: big, overall: { trend_rows: A, trend_teams: 1 }, teams: [{ id: 'a', name: 'A', rows: A }], now: 1e12 })
  assert.equal(few.trend, 'thin', 'the comparable team did 6 of 40 tasks: too little of the week to colour the chip'); assert.match(few.detail_line, /which did 15% of this week's tasks/); assert.match(few.head_line, /no trend yet$/)
})
await t('the card: More is kept, marks go to every team, the chip and rows are always all teams, an old team pick is ignored', () => {
  const app = process.env.HERDR_APP_HOME, td = join(app, 'chatdeck-data', 'teams', 'other'), sd = join(app, 'chatdeck-data', 'sessions'), now = Date.now(), iso = (ms) => new Date(ms).toISOString()
  mkdirSync(td, { recursive: true })
  const msg = (ms, id, model) => JSON.stringify({ type: 'assistant', timestamp: iso(ms), message: { id: 'msg_o' + id, model, usage: { input_tokens: 100000, output_tokens: 10000 }, content: [{ type: 'text', text: 'ok' }] } })
  const lp = join(home, 'o-lead.jsonl'), wp = join(home, 'o-work.jsonl')
  writeFileSync(lp, msg(now - 2 * 86400000, 1, 'claude-sonnet-5-5') + '\n'); writeFileSync(wp, [msg(now - 86400000, 2, 'claude-opus-5-5'), msg(now - 86400000 + 60000, 3, 'claude-opus-5-5')].join('\n') + '\n')
  writeFileSync(join(sd, 'oL.json'), JSON.stringify({ transcript_path: lp })); writeFileSync(join(sd, 'oW.json'), JSON.stringify({ transcript_path: wp }))
  writeFileSync(join(td, 'team.json'), JSON.stringify({ name: 'Other team', cwd: home, lead: 'oL' }))
  writeFileSync(join(td, 'log.jsonl'), JSON.stringify({ t: iso(now - 3 * 86400000), kind: 'start', to: 'w', address: 'oW' }) + '\n')
  writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [{ id: 'T1', owner: 'w', status: 'done', commits: ['abc'], history: [{ t: iso(now - 86400000 - 60000), by: 'x', what: 'taken' }, { t: iso(now - 86400000 + 120000), by: 'x', what: 'done' }] }] }))
  const env = { ...process.env, CHATDECK_DEVELOPER: '1' }, run = (...a) => spawnSync('node', [join(root, 'bin', 'statstool.mjs'), ...a], { encoding: 'utf8', env })
  const f = join(process.env.CHATDECK_STATS_DIR, 'status.json'), st = () => JSON.parse(readFileSync(f, 'utf8')), mk = (id) => { try { return JSON.parse(readFileSync(join(app, 'chatdeck-data', 'stats', id, 'markers.json'), 'utf8')).markers.map((m) => m.label) } catch { return [] } }
  run('refresh'); assert.equal(st().more, false); assert.match(st().head_line, /^All 2 teams · /); assert.equal(st().tasks >= 1, true)
  const sel = join(process.env.CHATDECK_STATS_DIR, 'select.json'), before = X.fingerprint([]); writeFileSync(sel, JSON.stringify({ team: 'other' })); run('refresh'); assert.match(st().head_line, /^All 2 teams · /, 'an old team pick changes nothing'); assert.notEqual(X.fingerprint([]), before)
  assert.match(run('view', 'more').stdout, /details/); assert.equal(st().more, true); run('mark', 'both'); assert.ok(mk('other').includes('both') && mk('chatdeck').includes('both'), 'every team'); assert.equal(st().more, true, 'a mark keeps More')
  run('view'); assert.equal(st().more, false, 'view alone toggles'); run('view', 'less'); assert.equal(st().more, false); assert.equal(run('status').stdout.includes('Total cost'), true); assert.equal(run('select', 'all').status, 1, 'the select command is gone')
})
await t('status carries cost per 1k lines, lines per task and the no-code share next to cost per task', () => {
  const r = (x) => ({ from: 0, to: 1, tasks: 6, thin: false, cost: 12, cost_per_task: 2, person_min_per_task: 1, agent_min_per_task: 1, waiting_for_person_min: 0, question_wait_min: 0, ...x })
  const o = X.statusOf({ now: 1000, rows: [r({ cost_per_1k_lines: 4, lines_per_task: 500, no_code_pct: 20 }), r({ cost_per_1k_lines: 3, lines_per_task: 400, no_code_pct: 25, excluded_tasks: 2 })] })
  assert.equal(o.r_per1k, '$3.00 (was $4.00, -25%)'); assert.equal(o.r_lines, '400 (was 500, -20%)'); assert.equal(o.r_nocode, '25% (was 20%, +25%)')
  assert.match(o.detail_line, /2 resume\/empty tasks left out/); assert.match(o.detail_line, /no lines/); assert.equal(o.per1k_hist.length, 2)
})
await t('layout: the short view of six teams stays small (estimated from the renderer\'s constants, not rendered); More is allowed to be taller', async () => {
  const { estimate } = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'measure-tool-layout.mjs')).href)
  const ids = ['ops-app', 'meeting-tool', 'pm-updates', 'app-development', 'case-management', 'chatdeck'], nm = (i) => i.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')
  const rowsOf = (k) => [row({ tasks: k, cost_per_task: 0.4 }), row({ tasks: k, cost_per_task: 0.6, cost: 3.6, routing_saving: -0.5, routing_saving_pct: -12, opus_saving: 2, opus_saving_pct: 40 })]
  const mkS = (more) => X.statusOf({ rows: rowsOf(20), overall: { trend_rows: rowsOf(20), trend_teams: 6 }, teams: ids.map((id, i) => ({ id, name: nm(id), rows: i % 2 ? rowsOf(3) : rowsOf(12) })), markers: [{ t: 5, label: 'v1' }, { t: 6, label: 'v2' }, { t: 7, label: 'v3' }, { t: 8, label: 'v4' }], now: 1e12, more })
  const short = estimate(K.view(manifest, mkS(false), 1e9)), full = estimate(K.view(manifest, mkS(true), 1e9))
  assert.ok(short.hub <= 520, 'the hub card fits in a normal window: ' + short.hub + ' px'); assert.ok(short.popover <= 440, 'the popover: ' + short.popover + ' px'); assert.ok(short.rows <= 22, 'lines drawn: ' + short.rows)
  assert.ok(full.hub > short.hub && full.rows > short.rows, 'More adds sections')
  assert.equal(mkS(false).chip, mkS(true).chip); assert.equal(mkS(false).trend, mkS(true).trend)
  const texts = (v) => v.sections.filter((x) => x.type === 'text').map((x) => x.text), fewS = mkS(true)
  assert.ok(texts(K.view(manifest, fewS, 1e9)).includes(fewS.detail_line), 'More adds the details text'); assert.equal(texts(K.view(manifest, mkS(false), 1e9)).includes(fewS.detail_line), false)
})
rmSync(home, { recursive: true, force: true })
if (!process.exitCode) process.stdout.write('statstool: ' + passed + ' tests passed\n')
