#!/usr/bin/env node
// Tests for bin/stats.mjs: the maths (normalisation by completed tasks, windows, thin flag, markers, time split) on fixture transcripts.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const home = mkdtempSync(join(tmpdir(), 'stats-')); process.env.HERDR_APP_HOME = join(home, 'app')
const S = await import(pathToFileURL(join(bin, 'stats.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

const T0 = Date.UTC(2026, 11, 7, 9, 0, 0) // a Monday
const iso = (ms) => new Date(ms).toISOString(), MIN = 60000
let n = 0
const asst = (ms, { model = 'claude-sonnet-5-5', input = 1000, output = 500, read = 0, tools = [] } = {}) => JSON.stringify({ type: 'assistant', timestamp: iso(ms), message: { id: 'msg_' + (++n), model, usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: 0 }, content: tools.length ? tools.map((name) => ({ type: 'tool_use', name })) : [{ type: 'text', text: 'ok' }] } })
const person = (ms, text) => JSON.stringify({ type: 'user', timestamp: iso(ms), message: { content: text } })
const result = (ms) => JSON.stringify({ type: 'user', timestamp: iso(ms), message: { content: [{ type: 'tool_result', content: 'x' }] } })
const fromTeam = (ms) => JSON.stringify({ type: 'user', timestamp: iso(ms), message: { content: '<team-message from="lead">do it</team-message>' } })

await t('a transcript becomes compact rows: usage per message (streamed chunks count once), kinds, person and agent time', () => {
  const lines = [
    person(T0, 'please fix the gate now'),                           // person, no earlier gap
    asst(T0 + 1 * MIN, { tools: ['Read'] }), result(T0 + 2 * MIN),   // 1 min agent, 1 min tool
    asst(T0 + 3 * MIN, { tools: ['Edit'] }), result(T0 + 3 * MIN + 30000),
    asst(T0 + 4 * MIN), asst(T0 + 4 * MIN, { output: 900 }),         // end of turn: text only (second chunk of the same id is a new id here: two messages)
    person(T0 + 7 * MIN, 'thanks, and one more thing'),              // 3 min of the person reading and typing
    asst(T0 + 8 * MIN),
    person(T0 + 40 * MIN, 'back again'),                             // 32 min later: away
    fromTeam(T0 + 41 * MIN),
  ]
  const p = S.parseTranscript(lines)
  assert.equal(p.msgs.length, 5); assert.deepEqual(p.msgs.map((m) => m[7]), ['r', 'w', 'o', 'o', 'o'])
  assert.equal(p.person.length, 3, 'the message from the team is not the person'); assert.deepEqual(p.person.map((x) => x[2]), [5, 5, 2])
  assert.equal(p.personMs, 3 * MIN, 'only the gap up to the away limit'); assert.equal(p.awayMs, 32 * MIN)
  assert.ok(p.agentMs >= 4 * MIN && p.agentMs <= 8 * MIN, 'agent minutes ' + p.agentMs / MIN)
  const chunk = (ms, out) => JSON.stringify({ type: 'assistant', timestamp: iso(ms), message: { id: 'msg_stream', model: 'claude-sonnet-5-5', usage: { input_tokens: 10, output_tokens: out, cache_read_input_tokens: 5 }, content: [{ type: 'text', text: 'x' }] } })
  const st = S.parseTranscript([chunk(T0, 20), chunk(T0 + 1000, 80), JSON.stringify({ type: 'assistant', timestamp: iso(T0), isSidechain: true, message: { id: 'msg_side', usage: {}, content: [] } }), 'not json'])
  assert.equal(st.msgs.length, 1, 'streamed chunks of one message count once, a sidechain and junk are skipped'); assert.equal(st.msgs[0][3], 80, 'the final output count')
})
await t('cost uses one price table; an unknown model is left out and counted', () => {
  const m = [T0, 'claude-sonnet-5-5', 1e6, 1e6, 0, 0, 0, 'o'] // 1M in + 1M out on sonnet-5-5 = $2 + $10
  assert.ok(Math.abs(S.msgCost(m) - 12) < 1e-9); assert.equal(S.msgCost([T0, 'mystery', 1, 1, 0, 0, 0, 'o']), null)
  assert.ok(Math.abs(S.msgCost(m, 'claude-opus-5-5') - 24) < 1e-9, 'the same tokens on the lead\'s model')
})
const conv = (member, msgs, extra = {}) => ({ member, lead: false, data: { msgs, person: [], spans: [], agentMs: 0, personMs: 0, awayMs: 0, ...extra } })
const row = (ms, model = 'claude-sonnet-5-5', kind = 'o') => [ms, model, 100000, 10000, 0, 0, 0, kind]
const task = (id, owner, startAt, doneAt, outcome = 'done') => ({ id, owner, startAt, doneAt, outcome })
const WEEK = { from: T0 - 9 * 3600000, to: T0 - 9 * 3600000 + 7 * 86400000, label: 'w' }

await t('cost is normalised by completed tasks: twice the work at the same price per task is not a saving', () => {
  const one = S.windowMetrics(WEEK, { tasks: [task('T1', 'a', T0, T0 + 10 * MIN)], convs: [conv('a', [row(T0 + MIN), row(T0 + 2 * MIN)])] })
  const two = S.windowMetrics(WEEK, { tasks: [task('T1', 'a', T0, T0 + 10 * MIN), task('T2', 'a', T0 + 20 * MIN, T0 + 30 * MIN)], convs: [conv('a', [row(T0 + MIN), row(T0 + 2 * MIN), row(T0 + 21 * MIN), row(T0 + 22 * MIN)])] })
  assert.ok(two.cost > one.cost * 1.99); assert.equal(two.cost_per_task, one.cost_per_task); assert.equal(two.tasks, 2)
  assert.equal(one.cost_per_task_median, one.cost); assert.equal(one.tasks_costed, 1)
})
await t('a task is charged its owner\'s messages while it was in Doing, and the median ignores the outlier', () => {
  const tasks = [task('T1', 'a', T0, T0 + 10 * MIN), task('T2', 'a', T0 + 20 * MIN, T0 + 30 * MIN), task('T3', 'b', T0, T0 + 60 * MIN)]
  const m = S.windowMetrics(WEEK, { tasks, convs: [conv('a', [row(T0 + MIN), row(T0 + 25 * MIN)]), conv('b', Array.from({ length: 10 }, (_, i) => row(T0 + (i + 1) * MIN)))] })
  const c = S.msgCost(row(0)); assert.ok(Math.abs(m.cost_per_task_median - c) < 1e-6, 'median is the one-message tasks, not the ten-message one'); assert.ok(m.cost_per_task > m.cost_per_task_median)
})
await t('thin windows (fewer than 5 tasks) are marked', () => {
  const mk = (k) => S.windowMetrics(WEEK, { tasks: Array.from({ length: k }, (_, i) => task('T' + i, 'a', T0, T0 + (i + 1) * MIN)), convs: [conv('a', [row(T0 + MIN)])] })
  assert.equal(mk(4).thin, true); assert.equal(mk(5).thin, false); assert.equal(mk(0).cost_per_task, null)
})
await t('the pure-frontier counterfactual prices the same tokens on the lead\'s model, so routing savings are explicit', () => {
  const m = S.windowMetrics(WEEK, { tasks: [task('T1', 'a', T0, T0 + MIN)], convs: [conv('a', [row(T0, 'claude-haiku-5-5'), row(T0, 'claude-sonnet-5-5')])], leadModel: 'claude-opus-5-5' })
  assert.ok(m.frontier_cost > m.cost); assert.ok(Math.abs(m.routing_saving - (m.frontier_cost - m.cost)) < 1e-3); assert.ok(m.routing_saving_pct > 0)
  const none = S.windowMetrics(WEEK, { tasks: [], convs: [conv('a', [row(T0)])], leadModel: 'claude-sonnet-5-5' }); assert.equal(none.routing_saving, 0)
})
await t('spend shares, rework and reuse', () => {
  const tasks = [task('T1', 'a', T0, T0 + MIN), task('T2', 'a', T0, T0 + MIN, 'rejected'), task('T3', 'a', T0, T0 + MIN, 'blocked'), task('T4', 'a', T0, T0 + MIN)]
  const log = [{ t: iso(T0), kind: 'start', model: 'haiku', route: { p: 0.9, by: 'jev' } }, { t: iso(T0), kind: 'reuse', route: {} }, { t: iso(T0 - 90 * 86400000), kind: 'reuse', route: {} }]
  const m = S.windowMetrics(WEEK, { tasks, log, convs: [conv('a', [row(T0, undefined, 'r'), row(T0, undefined, 'w'), row(T0, undefined, 'o'), row(T0, undefined, 'o')])] })
  assert.equal(m.read_share_pct, 25); assert.equal(m.write_share_pct, 25); assert.equal(m.other_share_pct, 50); assert.equal(m.rework_pct, 25, 'T210: only a send-back is rework'); assert.equal(m.rework.blocked, 1, 'blocked is counted apart'); assert.equal(m.reuse_pct, 50, 'only this window\'s picks')
})
await t('time: person minutes per task, away not counted, parallelism from overlapping agent spans', () => {
  const a = conv('a', [], { person: [[T0 + 5 * MIN, 3 * MIN, 4], [T0 + 60 * MIN, 40 * MIN, 2]], spans: [[T0, T0 + 10 * MIN]] })
  const b = conv('b', [], { person: [], spans: [[T0 + 5 * MIN, T0 + 15 * MIN]] })
  const m = S.windowMetrics(WEEK, { tasks: [task('T1', 'a', T0, T0 + 20 * MIN), task('T2', 'b', T0, T0 + 20 * MIN)], convs: [a, b] })
  assert.equal(m.person_min, 3); assert.equal(m.person_min_per_task, 1.5); assert.equal(m.away_min, 40); assert.equal(m.person_msgs, 2); assert.equal(m.person_words, 6)
  assert.equal(m.agent_min, 20); assert.equal(m.agent_min_per_task, 10); assert.equal(m.parallelism, 1.333, '20 member-minutes over 15 minutes of wall time'); assert.equal(m.waiting_for_person_min, 3)
})
await t('windows: weeks start on Monday, days, and the spans between markers; the median', () => {
  const w = S.windowsOf({ from: T0 + 2 * 86400000, to: T0 + 15 * 86400000, by: 'week' }); assert.equal(w.length, 3); assert.equal(w[0].label, '2026-12-07'); assert.equal(w[0].to, w[1].from)
  assert.equal(S.windowsOf({ from: T0, to: T0 + 3 * 86400000, by: 'day' }).length, 4)
  const mk = S.windowsOf({ from: T0, to: T0 + 10 * 86400000, by: 'marker', markers: [{ t: T0 + 3 * 86400000, label: 'v2' }, { t: T0 + 6 * 86400000, label: 'v3' }] })
  assert.deepEqual(mk.map((x) => x.label), ['start', 'v2', 'v3']); assert.equal(mk[1].to, mk[2].from)
  assert.equal(S.median([3, 1, 2]), 2); assert.equal(S.median([1, 2, 3, 4]), 2.5); assert.equal(S.median([]), null)
})
await t('markers: a manual one, a version change marks itself once, compare takes the periods after each', () => {
  const team = 'tm'; mkdirSync(join(process.env.HERDR_APP_HOME, 'chatdeck-data', 'stats', team), { recursive: true })
  assert.equal(S.noteVersion(team, '1.0', T0), false, 'the first look only records the version'); assert.equal(S.noteVersion(team, '1.0', T0 + 1), false)
  assert.equal(S.noteVersion(team, '1.1', T0 + 2 * 86400000), true); assert.equal(S.noteVersion(team, '1.1', T0 + 3 * 86400000), false)
  S.addMarker(team, 'jev on', T0 + 4 * 86400000)
  assert.deepEqual(S.markersOf(team).map((m) => m.label), ['v1.1', 'jev on'])
  const [a, b] = S.periodAt(team, 'v1.1', 'jev on', T0 + 9 * 86400000); assert.equal(a.to, b.from); assert.equal(b.to, T0 + 9 * 86400000)
  assert.throws(() => S.periodAt(team, 'v1.1', 'nope'), /no "nope"/)
  assert.match(S.runStats(team, ['mark', 'x y']), /Marked "x y"/)
  assert.throws(() => S.runStats(team, ['mark']), /needs a label/)
})
await t('end to end: a fixture team (log, board, session, transcript) gives weekly windows, a version marker and a compare', () => {
  const team = 'e2e', app = process.env.HERDR_APP_HOME, td = join(app, 'chatdeck-data', 'teams', team), sd = join(app, 'chatdeck-data', 'sessions')
  mkdirSync(td, { recursive: true }); mkdirSync(sd, { recursive: true })
  const tp = join(home, 'w1.jsonl'); writeFileSync(tp, [person(T0, 'go'), asst(T0 + MIN, { tools: ['Read'] }), result(T0 + 2 * MIN), asst(T0 + 3 * MIN), asst(T0 + 9 * 86400000)].join('\n') + '\n')
  writeFileSync(join(sd, 'addr1.json'), JSON.stringify({ transcript_path: tp }))
  writeFileSync(join(td, 'team.json'), JSON.stringify({ name: team, cwd: home }))
  writeFileSync(join(td, 'log.jsonl'), [{ t: iso(T0), kind: 'start', to: 'w1', address: 'addr1', model: 'sonnet', task: 'T1', route: { p: 0.8, by: 'jev' } }].map((e) => JSON.stringify(e)).join('\n') + '\n')
  const hist = (what, ms) => ({ t: iso(ms), by: 'x', what })
  writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [{ id: 'T1', owner: 'w1', status: 'done', commits: ['abc'], history: [hist('given to w1 as it started', T0), hist('done', T0 + 5 * MIN)] }, { id: 'T2', owner: 'w1', status: 'doing', history: [hist('taken', T0)] }] }))
  const r = S.runStats(team, [], { json: true, by: 'week', git: false, now: undefined })
  assert.equal(r.team, team); assert.ok(r.windows.length >= 1); const w0 = r.windows[0]
  assert.equal(w0.tasks, 1); assert.equal(w0.thin, true); assert.ok(w0.cost > 0); assert.equal(w0.person_msgs, 1); assert.ok(w0.agent_min > 0)
  assert.match(S.runStats(team, [], { by: 'week', git: false }), /Team e2e by week/)
  S.addMarker(team, 'before', T0 - 86400000); S.addMarker(team, 'after', T0 + 86400000)
  assert.match(S.runStats(team, ['compare', 'before', 'after'], { git: false }), /after before .*vs after after/)
  assert.throws(() => S.runStats(team, [], { since: 'nope', git: false }), /no marker "nope"/)
})
await t('questions to the person: ask to answer by question id; an unanswered one counts to the window end but at most 12 hours', () => {
  const win = { from: T0, to: T0 + 3 * 86400000, label: 'w' }, e = (kind, ms, q) => ({ t: iso(ms), kind, question: q })
  const log = [e('ask', T0 + MIN, 'Q1'), e('answer', T0 + 31 * MIN, 'Q1'), e('ask', T0 + 60 * MIN, 'Q2'), e('ask', T0 + 2 * 86400000, 'Q3'), { t: iso(T0 - MIN), kind: 'ask', question: 'Q0' }]
  const r = S.windowMetrics(win, { tasks: [], convs: [], log })
  assert.equal(r.questions, 3); assert.equal(r.question_wait_min, 30 + 720 + 720)  // Q1 30 min; Q2 and Q3 unanswered, capped
  assert.equal(S.windowMetrics({ from: T0, to: T0 + 3600000, label: 'w' }, { tasks: [], convs: [], log: [e('ask', T0, 'Q9')] }).question_wait_min, 60) // short window: to the window end
  { const now = Date.now(), at = now - 10 * 60000, w = S.windowMetrics({ from: now - 3600000, to: now + 7200000, label: 'today' }, { tasks: [], convs: [], log: [e('ask', at, 'Q1'), e('ask', at, 'Q2'), { ...e('ask', at + 60000, 'Q2'), withdrawn: true }] })
    assert.equal(w.questions, 2, 'a withdrawal is not another question'); assert.ok(Math.abs(w.question_wait_min - 11) < 0.1, w.question_wait_min + ': 10 minutes until now, and 1 until it was withdrawn') }
})
await t('system and empty tasks are left out of the counts; no-code share and lines per task', () => {
  const sys = S.completedTasks([{ id: 'S', title: 'From you: You were stopped and are resumed now, in your own conversation…', status: 'done', owner: 'a', updated: iso(T0 + 5 * MIN), history: [] }])[0]
  assert.equal(sys.system, true); assert.equal(S.isSystemTask({ title: 'Cost stats: size-adjusted view' }), false)
  assert.equal(S.isSystemTask({ title: 'From you: please fix the gate' }), false, 'a real request from the person is a task')
  const mk = (id, extra, s = T0, d = T0 + 10 * MIN) => ({ ...task(id, 'a', s, d), ...extra })
  const tasks = [mk('T1', { code: true }), mk('T2', { code: false }, T0 + 20 * MIN, T0 + 30 * MIN), mk('S1', { system: true, code: false }, T0 + 40 * MIN, T0 + 41 * MIN), mk('E1', { code: false }, T0 + 50 * MIN, T0 + 50 * MIN + 1000)]
  const c = [conv('a', [row(T0 + MIN), row(T0 + 22 * MIN), row(T0 + 40 * MIN + 1000)])] // E1 and S1 cost: S1 has a row, E1 none
  const m = S.windowMetrics(WEEK, { tasks, convs: c, git: { commits: 2, lines: 4000, testsAdded: 1 } })
  assert.equal(m.tasks, 2, 'the system task and the empty one (no code, under $0.05) are not counted'); assert.equal(m.excluded_tasks, 2)
  assert.equal(m.no_code_tasks, 1); assert.equal(m.no_code_pct, 50); assert.equal(m.lines_per_task, 2000)
  assert.equal(m.cost_per_1k_lines, S.windowMetrics(WEEK, { tasks, convs: c, git: { commits: 2, lines: 4000, testsAdded: 1 } }).cost_per_1k_lines)
  assert.ok(Math.abs(m.cost_per_1k_lines - m.cost / 4) < 0.01, 'cost per 1k changed lines')
  const costly = S.windowMetrics(WEEK, { tasks: [mk('R', { code: false })], convs: [conv('a', [row(T0 + MIN)])] })
  assert.equal(costly.tasks, 1, 'a no-code task with real cost (research, review) stays in')
  assert.equal(S.windowMetrics(WEEK, { tasks: [mk('X', { code: false })], convs: [] }).tasks, 0, 'no commits, no files, no cost')
})
rmSync(home, { recursive: true, force: true })
if (!process.exitCode) process.stdout.write('stats: ' + passed + ' tests passed\n')
