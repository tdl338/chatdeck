#!/usr/bin/env node
// Tests for the all-teams side of bin/stats.mjs: one view per team, the roll-up, the two baselines (the lead's model and a fixed Opus), a
// negative saving, --team / --all, markers on one team or all, one cache per team, and git figures from each team's own folder.
// Two fixture teams: A has an Opus lead and a Haiku worker, B a Sonnet lead and an Opus worker. Both number their tasks and questions T1, T2, Q1.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const home = mkdtempSync(join(tmpdir(), 'teams-')); const app = join(home, 'app'); process.env.HERDR_APP_HOME = app
const S = await import(pathToFileURL(join(bin, 'stats.mjs')).href)
const X = await import(pathToFileURL(join(bin, 'statstool.mjs')).href)
let passed = 0
Date.now = () => Date.UTC(2026, 11, 17, 12)
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

// A fixed clock: stats windows are calendar weeks (Monday, UTC), so fixtures dated "3 days ago" fell into last week whenever the test ran early in a week (T78).
// Thursday 2026-12-17 noon UTC; the fixtures run Monday 01:00 to Wednesday 01:00 of that same week.
const MIN = 60000, DAY = 86400000, now = Date.UTC(2026, 11, 17, 12), base = Date.UTC(2026, 11, 14, 1), iso = (ms) => new Date(ms).toISOString()
const git = (cwd, ...a) => spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: iso(base + DAY), GIT_COMMITTER_DATE: iso(base + DAY) } })
// one real repository and a worktree of it: team A works in the repository, team B in its worktree (one repository, counted once)
const repo = join(home, 'repo'), wt = join(home, 'repo-wt'); mkdirSync(repo)
git(repo, 'init', '-q', '-b', 'main'); writeFileSync(join(repo, 'f.txt'), 'a\nb\nc\n'); git(repo, 'add', '.'); git(repo, 'commit', '-q', '-m', 'one'); git(repo, 'worktree', 'add', '-q', '-b', 'side', wt)

let seq = 0
const msg = (ms, model) => JSON.stringify({ type: 'assistant', timestamp: iso(ms), message: { id: 'msg_' + (++seq), model, usage: { input_tokens: 100000, output_tokens: 10000 }, content: [{ type: 'text', text: 'ok' }] } })
const h = (what, ms) => ({ t: iso(ms), by: 'x', what })
function team(id, name, cwd, leadModel, workerModel) {
  const td = join(app, 'chatdeck-data', 'teams', id), sd = join(app, 'chatdeck-data', 'sessions'); mkdirSync(td, { recursive: true }); mkdirSync(sd, { recursive: true })
  const lead = join(home, id + '-lead.jsonl'), work = join(home, id + '-work.jsonl')
  writeFileSync(lead, [msg(base + MIN, leadModel), msg(base + 2 * DAY, leadModel)].join('\n') + '\n')
  writeFileSync(work, [msg(base + 5 * MIN, workerModel), msg(base + 8 * MIN, workerModel), msg(base + DAY + 5 * MIN, workerModel)].join('\n') + '\n')
  writeFileSync(join(sd, id + '-L.json'), JSON.stringify({ transcript_path: lead })); writeFileSync(join(sd, id + '-W.json'), JSON.stringify({ transcript_path: work }))
  writeFileSync(join(td, 'team.json'), JSON.stringify({ id, name, cwd, lead: id + '-L' }))
  writeFileSync(join(td, 'log.jsonl'), [
    { t: iso(base), kind: 'start', to: 'w', address: id + '-W', model: workerModel, task: 'T1', route: { p: 0.8, by: 'jev' } },
    { t: iso(base + DAY), kind: 'start', to: 'w', address: id + '-W', model: workerModel, task: 'T2', route: { p: null, by: 'default' } },
    { t: iso(base + 10 * MIN), kind: 'ask', from: 'w', question: 'Q1' }, { t: iso(base + 40 * MIN), kind: 'answer', question: 'Q1' },
  ].map((e) => JSON.stringify(e)).join('\n') + '\n')
  writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [
    { id: 'T1', owner: 'w', status: 'done', commits: ['abc'], history: [h('taken', base + 4 * MIN), h('done', base + 10 * MIN)] },
    { id: 'T2', owner: 'w', status: 'done', commits: ['abc'], history: [h('taken', base + DAY + MIN), h('sent back', base + DAY + 8 * MIN), h('done', base + DAY + 10 * MIN)] }] }))
}
team('opus-haiku', 'Opus Haiku', repo, 'claude-opus-5-5', 'claude-haiku-5-5')
team('sonnet-opus', 'Sonnet Opus', wt, 'claude-sonnet-5-5', 'claude-opus-5-5')
const WIN = { from: base - DAY, to: now + DAY, label: 'all' } // one window around everything

await t('two baselines per team: an Opus lead with a Haiku worker saves against both (the same figure); a Sonnet lead with an Opus worker is negative against its lead and positive against Opus', () => {
  const A = S.metricsOf(WIN, S.viewOf('opus-haiku', now)), B = S.metricsOf(WIN, S.viewOf('sonnet-opus', now))
  assert.equal(A.tasks, 2); assert.equal(B.tasks, 2)
  assert.ok(A.routing_saving > 0 && A.opus_saving > 0); assert.equal(A.routing_saving, A.opus_saving, 'an Opus lead: its model is the fixed baseline')
  assert.ok(B.routing_saving < 0, 'Opus workers under a Sonnet lead cost more than all on Sonnet: ' + B.routing_saving); assert.ok(B.routing_saving_pct < 0)
  assert.ok(B.opus_saving > 0, 'but less than all on Opus (the lead\'s own messages are on Sonnet): ' + B.opus_saving)
  const line = S.rowLines({ ...B, label: 'w' }).join('\n'); assert.match(line, /routing saves -\$\d+\.\d\d \(-\d+%\)/, 'a negative saving prints -$0.50, not $-0.50'); assert.doesNotMatch(line, /\$-/)
  assert.match(S.rowLines({ ...A, label: 'w' }).join('\n'), /all on opus-5-5: \$[\d.]+ -> saves \$[\d.]+ \(\d+%\)/)
})
await t('the roll-up is the sum of the teams: tasks, cost, both baselines, questions, costed tasks (ids are prefixed, so T1 and Q1 of two teams stay apart)', () => {
  const A = S.metricsOf(WIN, S.viewOf('opus-haiku', now)), B = S.metricsOf(WIN, S.viewOf('sonnet-opus', now)), all = S.metricsOf(WIN, S.viewOf(S.ALL, now))
  for (const k of ['tasks', 'tasks_costed', 'questions', 'person_msgs']) assert.equal(all[k], A[k] + B[k], k)
  for (const k of ['cost', 'frontier_cost', 'opus_cost', 'routing_saving', 'opus_saving', 'question_wait_min']) assert.ok(Math.abs(all[k] - (A[k] + B[k])) < 0.01, k + ' ' + all[k] + ' vs ' + (A[k] + B[k]))
  assert.equal(all.tasks, 4); assert.equal(all.questions, 2); assert.equal(all.question_wait_min, 60, 'both Q1 answers paired with their own team\'s ask')
  assert.equal(all.rework_pct, 50, 'T2 of each team was sent back; a colliding id would have mixed them up')
  assert.ok(Math.abs(all.cost_per_task - (A.cost + B.cost) / 4) < 0.01)
})
await t('collect: --team gives one team, --all the roll-up and a block per team, each marked thin; the text names the teams and says which had too few tasks', () => {
  const one = S.runStats('opus-haiku', [], { json: true, git: false, team: 'sonnet-opus' }); assert.equal(one.team, 'sonnet-opus'); assert.equal(one.name, 'Sonnet Opus')
  assert.throws(() => S.runStats('opus-haiku', [], { team: 'nope' }), /no team "nope"; teams: opus-haiku, sonnet-opus/)
  const A = S.runStats('x', [], { json: true, git: false, all: true }); assert.equal(A.all.team, 'all'); assert.deepEqual(A.teams.map((x) => x.team), ['opus-haiku', 'sonnet-opus'])
  assert.deepEqual(A.all.leads.map((l) => l.model), ['claude-opus-5-5', 'claude-sonnet-5-5'], 'each team keeps its own lead model')
  const sum = (T, k) => T.windows.reduce((a, w) => a + w[k], 0); assert.equal(sum(A.all, 'tasks'), sum(A.teams[0], 'tasks') + sum(A.teams[1], 'tasks'))
  const text = S.runStats('x', [], { git: false, all: true })
  assert.match(text, /^All teams \(2; leads: opus-haiku opus-5-5, sonnet-opus sonnet-5-5\) by week/); assert.match(text, /\nTeam opus-haiku \(lead on claude-opus-5-5\)/); assert.match(text, /\nTeam sonnet-opus \(lead on claude-sonnet-5-5\)/)
  assert.match(text, /Too few tasks to judge \(fewer than 5 completed in the latest window\): .*opus-haiku \(2\).*sonnet-opus \(2\)/)
})
await t('mark: on your team, on another team (--team) or on every team (--all); the roll-up lists a marker made on every team once', () => {
  assert.match(S.runStats('opus-haiku', ['mark', 'mine']), /Marked "mine" now \(1 marker\)/); assert.deepEqual(S.markersOf('sonnet-opus').map((m) => m.label), [])
  assert.match(S.runStats('opus-haiku', ['mark', 'theirs'], { team: 'sonnet-opus' }), /Marked "theirs" now on sonnet-opus/); assert.deepEqual(S.markersOf('sonnet-opus').map((m) => m.label), ['theirs']); assert.equal(S.markersOf('opus-haiku').some((m) => m.label === 'theirs'), false)
  assert.match(S.runStats('opus-haiku', ['mark', 'everyone'], { all: true }), /on all 2 teams/)
  for (const id of ['opus-haiku', 'sonnet-opus']) assert.ok(S.markersOf(id).some((m) => m.label === 'everyone'), id)
  assert.equal(S.viewOf(S.ALL, now).markers.filter((m) => m.label === 'everyone').length, 1)
  assert.throws(() => S.runStats('opus-haiku', ['mark'], { all: true }), /needs a label/)
  const cmp = S.runStats('x', ['compare', 'mine', 'everyone'], { git: false, all: true }); assert.match(cmp, /^All teams: after mine/)
})
await t('one cache per team: with one shared memo, each team\'s convs.json holds only that team\'s transcripts', () => {
  const memo = {}; S.viewOf('opus-haiku', now, memo); S.viewOf('sonnet-opus', now, memo); S.viewOf(S.ALL, now, memo)
  const files = (id) => Object.keys(JSON.parse(readFileSync(join(app, 'chatdeck-data', 'stats', id, 'convs.json'), 'utf8')).files)
  for (const id of ['opus-haiku', 'sonnet-opus']) { const f = files(id); assert.equal(f.length, 2, id); assert.ok(f.every((p) => p.includes(id + '-')), id + ' cache holds only its own transcripts: ' + f.join(',')) }
})
await t('git: each team uses its own folder, and two worktrees of one repository are counted once in the roll-up', () => {
  const A = S.runStats('x', [], { json: true, all: true }), c = (T) => T.windows.reduce((a, w) => a + (w.commits || 0), 0)
  assert.equal(c(A.teams[0]), 1); assert.equal(c(A.teams[1]), 1); assert.equal(c(A.all), 1, 'one repository, one commit')
  assert.equal(A.teams[0].windows.at(-1).tests_added >= 0, true)
})
await t('the chip: the all-teams figure, but muted when no team has an earlier week of its own to be compared with (a mix change is not a saving)', () => {
  const r = X.compute(now); assert.match(r.out.chip, /^\$\d/); assert.equal(r.out.trend, 'thin'); assert.equal(r.out.thin, true); assert.equal(r.out.better, false)
  assert.match(r.out.detail_line, /counts only the 0 of 2 teams/); assert.match(r.out.head_line, /^All 2 teams · /)
})
await t('compare: a saving that is itself a percentage changes in points, so -12% to -6% is +6 pts and not -50%', () => {
  const B = S.metricsOf(WIN, S.viewOf('sonnet-opus', now)), x = { ...B, from: 1, to: 2, routing_saving_pct: -12, opus_saving_pct: -12 }, y = { ...B, from: 2, to: 3, routing_saving_pct: -6, opus_saving_pct: -6 }
  const text = S.compareText('b', 'a', 'b', [x, y]); assert.match(text, /saving vs all on Opus %\s+-12\s+-6 \(\+6 pts\)/); assert.match(text, /routing saving %\s+-12\s+-6 \(\+6 pts\)/); assert.doesNotMatch(text, /-50%/)
  assert.match(S.runStats('x', ['compare', 'theirs', 'everyone'], { git: false, team: 'sonnet-opus' }), /^Team sonnet-opus: after theirs[\s\S]*saving vs all on Opus %/)
})
rmSync(home, { recursive: true, force: true })
if (!process.exitCode) process.stdout.write('teams: ' + passed + ' tests passed\n')
