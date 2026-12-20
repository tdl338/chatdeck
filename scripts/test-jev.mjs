#!/usr/bin/env node
// Tests for bin/jev.mjs (the parts that need no network).
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
const J = await import(join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin', 'jev.mjs'))
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

await t('mechanical work reads as mechanical; ambiguous or long work does not', () => {
  for (const x of ['Re-run the test suite and report', 'Bump the version to 0.1.21 and add the changelog line', 'Rename the helper foo to bar in team.mjs', 'Run `node scripts/test-heal.mjs`', 'Verify the install with herdr-app check', 'Format the new file with prettier', 'Run the heal tests again']) assert.equal(J.looksMechanical(x), true, x)
  for (const x of ['Investigate why the watchdog restarts', 'Design the new approval flow', 'Re-run the tests and figure out why they flake', 'Should we rename the helper?', 'Fix the bug in the gate', 'Fix the install script so it handles spaces in paths', 'Implement the retry and add a changelog line', 'Verify and fix the failing heal test', 'Update the docs and run the tests', 'Add a test for the gate and re-run the suite', '', 'Re-run the tests. ' + 'x'.repeat(300)]) assert.equal(J.looksMechanical(x), false, x)
})
await t('role defaults: mechanical tasks get haiku/low, except for lead and reviewer; the rest keep the role default', () => {
  const m = J.byRole('implementer', 'd', 'Re-run the test suite'); assert.deepEqual([m.model, m.effort, m.by], ['haiku', 'low', 'default']); assert.match(m.why, /mechanical/)
  const i = J.byRole('implementer', 'd', 'Fix the install script so it handles spaces'); assert.deepEqual([i.model, i.effort], ['sonnet', 'medium'])
  assert.deepEqual([J.byRole('lead', 'd', 'Re-run the tests').model, J.byRole('reviewer', 'd', 'Re-run the tests').model], ['opus', 'sonnet'])
  assert.equal(J.byRole('reviewer', 'd', 'Re-run the tests').effort, 'high'); assert.deepEqual([J.byRole('helper', 'd', 'look around').model, J.byRole('helper', 'd', 'look around').effort], ['haiku', 'low'])
  assert.deepEqual([J.byRole('implementer', 'd').model, J.byRole('tester', 'd', 'Write tests for the gate').model], ['sonnet', 'haiku'])
})
await t('the rubric and criteria say what is mechanical and the unsure rule', () => {
  assert.match(J.MODEL_CRITERIA.haiku, /re-running tests/); assert.match(J.MODEL_CRITERIA.haiku, /changelog or version edits/); assert.match(J.EFFORT_RUBRIC[0], /lowest level.*renames/)
  assert.match(J.UNSURE_RULE, /smaller model for mechanical.*larger for ambiguous/)
})
await t('rework warnings: a model over the threshold with enough tasks; none for few tasks, reuse or open ones', () => {
  const S = { outcomes: { haiku: { done: 5, rejected: 2, blocked: 1, open: 3, unknown: 0 }, sonnet: { done: 9, rejected: 1, blocked: 0, open: 0, unknown: 0 }, opus: { done: 1, rejected: 3, blocked: 0, open: 0, unknown: 0 }, reuse: { done: 0, rejected: 9, blocked: 0, open: 0, unknown: 0 } } }
  const w = J.reworkWarnings(S); assert.deepEqual(w.map((x) => [x.model, x.rework_pct, x.tasks]), [['haiku', 38, 8]]); assert.match(w[0].text, /sent back or blocked.*Mechanical work only on haiku/)
  assert.equal(J.reworkWarnings(S, { threshold: 0.5 }).length, 0); assert.equal(J.reworkWarnings({ outcomes: {} }).length, 0); assert.equal(J.reworkWarnings(null).length, 0)
  assert.equal(J.reworkWarnings({ outcomes: { haiku: { done: 5, rejected: 1, blocked: 0, open: 0 } } }).length, 0, '1 of 6 is under 25%')
})
await t('a conversation is large by size or by turns', () => {
  assert.equal(J.largeContext(null), false); assert.equal(J.largeContext({ kb: 100, turns: 10 }), false)
  assert.equal(J.largeContext({ kb: 5000, turns: 10 }), true); assert.equal(J.largeContext({ kb: 100, turns: 90 }), true); assert.equal(J.largeContext({ kb: 100, turns: null }), false)
})
await t('overlap counts the files a task names, by path or by file name', () => {
  const files = ['mods/chatdeck/bin/team.mjs', 'mods/chatdeck/bin/heal.mjs', 'README.md']
  assert.equal(J.taskOverlap(files, 'Fix team.mjs around l.900'), 1)
  assert.equal(J.taskOverlap(files, 'see mods/chatdeck/bin/heal.mjs and README.md'), 2)
  assert.equal(J.taskOverlap(files, 'unrelated'), 0); assert.equal(J.taskOverlap([], 'x'), 0)
})
await t('a score near x.5 rounds the same on both sides unless Jev is confident', () => {
  const lv = (score, conf) => J.readScore({ score, confidence: conf }).effort
  assert.equal(lv(1.48, 0.6), 'medium'); assert.equal(lv(1.52, 0.6), 'medium', '1.48 and 1.52 no longer flip')
  assert.equal(lv(1.48, 0.9), 'high'); assert.equal(lv(1.52, 0.9), 'high')
  assert.equal(lv(1.3, 0.6), 'medium'); assert.equal(lv(1.7, 0.6), 'high'); assert.equal(lv(0, 0.9), 'low'); assert.equal(lv(4.9, 0.9), 'max'); assert.equal(lv(-1, 0.9), 'low')
  assert.ok(J.readScore({ score: 2, confidence: 0.3 }).fail)
})
await t('a model choice just under the bar is used when it clearly leads (soft), else it is unsure', () => {
  const crit = { haiku: '', sonnet: '', opus: '' }
  const a = (probabilities, choice = 'sonnet') => ({ choice, probabilities })
  assert.equal(J.readChoice(a({ sonnet: 0.65, haiku: 0.2, opus: 0.15 }), crit).choice, 'sonnet')
  assert.ok(J.readChoice(a({ sonnet: 0.55, haiku: 0.3, opus: 0.15 }), crit).fail, 'strict by default')
  const s = J.readChoice(a({ sonnet: 0.55, haiku: 0.3, opus: 0.15 }), crit, { soft: true }); assert.equal(s.choice, 'sonnet'); assert.equal(s.soft, true)
  assert.ok(J.readChoice(a({ sonnet: 0.55, haiku: 0.45, opus: 0 }), crit, { soft: true }).fail, 'no clear lead')
  assert.ok(J.readChoice(a({ sonnet: 0.4, haiku: 0.1, opus: 0.1 }), crit, { soft: true }).fail, 'too low')
})
await t('outcomes come from the board history and the stats count them', () => {
  const T = (status, ...what) => ({ status, history: [{ what: 'added' }, { what: 'given to x as it started' }, ...what.map((w) => ({ what: w }))] })
  assert.equal(J.outcomeOf(T('done', 'done')), 'done'); assert.equal(J.outcomeOf(T('doing')), 'open')
  assert.equal(J.outcomeOf(T('done', 'done, in Review', 'sent back: fix', 'done')), 'rejected'); assert.equal(J.outcomeOf(T('doing', 'moved to blocked')), 'blocked'); assert.equal(J.outcomeOf(null), 'unknown')
  assert.equal(J.outcomeOf({ status: 'done', history: [{ what: 'sent back: old' }, { what: 'given to y as it started' }, { what: 'done' }] }), 'done', 'only what happened since it was given counts')
  const log = [
    { kind: 'start', model: 'sonnet', effort: 'medium', task: 'T1', route: { p: 0.8, conf: 0.7, by: 'jev' } },
    { kind: 'start', model: 'haiku', effort: 'low', task: 'T2', route: { p: null, conf: null, why: 'Jev unsure (0.50): fallback for tester', by: 'default' } },
    { kind: 'start', model: 'opus', effort: 'high', task: 'T3', route: { why: 'set by you' } },
    { kind: 'reuse', task: 'T4', route: {} },
  ]
  const S = J.statsOf(log, [{ id: 'T1', status: 'done', history: [{ what: 'given to a' }, { what: 'done' }] }, { id: 'T2', status: 'doing', history: [{ what: 'given to a' }] }, { id: 'T4', status: 'doing', history: [{ what: 'given to a' }, { what: 'moved to blocked' }] }])
  assert.equal(S.picks, 4); assert.equal(S.reused, 1); assert.equal(S.jev_picks, 2); assert.equal(S.fallbacks, 1); assert.equal(S.low_confidence, 1)
  assert.deepEqual(S.by_model, { sonnet: 1, haiku: 1, opus: 1 }); assert.equal(S.outcomes.sonnet.done, 1); assert.equal(S.outcomes.reuse.blocked, 1); assert.equal(S.outcomes.opus.unknown, 1)
})
await t('B10 resumeOffers: closed members whose files the task names; large contexts rank down; resumed, short, no-session ones are skipped', () => {
  const ended = {
    a: { name: 'a', session: 's1', role: 'implementer', why: 'idle close' },
    b: { name: 'b', session: 's2', role: 'implementer' },
    c: { name: 'c', session: 's3', role: 'implementer', resumedAt: 'x' },
    d: { name: 'd', role: 'implementer' },
    e: { name: 'e', session: 's5', life: 'short' },
    f: { name: 'f', session: 's6', role: 'implementer' },
  }
  const files = { a: ['bin/x.mjs', 'bin/y.mjs'], b: ['bin/x.mjs'], c: ['bin/x.mjs'], d: ['bin/x.mjs'], e: ['bin/x.mjs'], f: ['lib/none.js'] }
  const r = J.resumeOffers(ended, 'fix bin/x.mjs and bin/y.mjs', (n) => files[n], (n) => (n === 'a' ? 9000 : null))
  assert.deepEqual(r.map((o) => o.name), ['a', 'b']) // tie on score 1: the one naming more files first
  assert.equal(r.find((o) => o.name === 'a').heavy, true); assert.equal(r.find((o) => o.name === 'a').score, 1)
  assert.deepEqual(J.resumeOffers(ended, 'something else', (n) => files[n]), [])
})
await t('B10 regretOf: an idle close resumed within the hours is a regret; other stops and late resumes are not', () => {
  const at = (h) => new Date(Date.UTC(2026, 11, 11, h)).toISOString()
  const log = [
    { t: at(1), kind: 'stop', to: 'a', text: 'closed (idle close): kept as ended' }, { t: at(2), kind: 'resume', to: 'a' },
    { t: at(1), kind: 'stop', to: 'b', text: 'closed (idle close): kept as ended' }, { t: at(9), kind: 'resume', to: 'b' },
    { t: at(1), kind: 'stop', to: 'c', text: 'stopped: kept as ended' }, { t: at(2), kind: 'resume', to: 'c' },
    { t: at(3), kind: 'stop', to: 'd', text: 'closed (idle close): kept as ended' },
  ]
  const r = J.regretOf(log); assert.equal(r.closed, 3); assert.equal(r.regretted, 1); assert.ok(Math.abs(r.rate - 1 / 3) < 1e-9)
  assert.equal(J.regretOf([]).rate, null); assert.deepEqual(J.statsOf(log, []).idle_close, r)
})
if (!process.exitCode) process.stdout.write('jev: ' + passed + ' tests passed\n')
