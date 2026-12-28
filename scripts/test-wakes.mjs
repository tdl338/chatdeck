#!/usr/bin/env node
// Tests for the wake ledger (bin/wakes.mjs, T92): cause attribution, tokens per turn, nudge payoff, the report, the Jev override rate,
// and `team usage --wakes`. Measuring only: nothing here may change behaviour.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
for (const k of Object.keys(process.env)) if (/^(CHATDECK_|HC_)/.test(k)) delete process.env[k]
const home = mkdtempSync(join(tmpdir(), 'wakes-')); process.env.HERDR_APP_HOME = home
const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const W = await import(pathToFileURL(join(bin, 'wakes.mjs')).href)
let passed = 0
const t = (name, fn) => { try { fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const T0 = Date.parse('2026-12-14T12:00:00Z'), iso = (ms) => new Date(ms).toISOString()

t('causeFor: earliest unconsumed cause in the window; none means the person', () => {
  const cs = [{ t: iso(T0 - 10000), to: 'a', cause: 'message', from: 'b' }, { t: iso(T0 - 5000), to: 'a', cause: 'nudge:idle' }, { t: iso(T0 - 5000), to: 'c', cause: 'report' }]
  assert.deepEqual(W.causeFor(cs, 'a', T0), { cause: 'message', from: 'b', also: 1 })
  assert.equal(W.causeFor(cs, 'c', T0).cause, 'report')
  const none = W.causeFor(cs, 'z', T0); assert.equal(none.cause, 'person'); assert.equal(none.inferred, true)
  assert.equal(W.causeFor(cs, 'a', T0, T0 - 6000).cause, 'nudge:idle', 'a consumed cause (before the cursor) is not used again')
  assert.equal(W.causeFor(cs, 'a', T0 + W.CAUSE_WINDOW_MS + 20000).cause, 'person', 'a stale cause (an FYI that landed mid-turn) is not what started this turn')
})
t('noteCause and appendWake write jsonl under the team folder; readWakes filters by time', () => {
  W.noteCause('tm', 'a', 'resume', 'you'); assert.deepEqual(W.readCauses('tm'), [], 'a deleted team does not come back'); mkdirSync(join(home, 'chatdeck-data', 'teams', 'tm'), { recursive: true })
  W.noteCause('tm', 'a', 'resume', 'you'); W.appendWake('tm', { at: iso(T0), member: 'a', cause: 'resume', secs: 1, tok: { in: 1, out: 1, cacheRead: 0, cacheWrite: 0, calls: 1 } })
  assert.equal(W.readCauses('tm')[0].cause, 'resume'); assert.equal(W.readWakes('tm', T0 - 1).length, 1); assert.equal(W.readWakes('tm', T0 + 1).length, 0)
  W.noteCause('', 'a', 'x'); W.noteCause('tm', '', 'x')  // ignored, no throw
})
t('turnTokens counts each response once (the last record of a message id), inside the window, skipping sidechains', () => {
  const rec = (id, at, u, extra = {}) => JSON.stringify({ type: 'assistant', timestamp: iso(at), message: { id, usage: u }, ...extra })
  const f = join(home, 'tr.jsonl')
  writeFileSync(f, [rec('m0', T0 - 99999, { input_tokens: 999, output_tokens: 999 }), rec('m1', T0 + 1000, { input_tokens: 5, output_tokens: 1, cache_read_input_tokens: 100 }), rec('m1', T0 + 1001, { input_tokens: 5, output_tokens: 40, cache_read_input_tokens: 100 }),
    rec('m2', T0 + 2000, { input_tokens: 2, output_tokens: 10, cache_creation_input_tokens: 300 }), rec('m3', T0 + 3000, { input_tokens: 77, output_tokens: 77 }, { isSidechain: true }), 'not json', rec('m4', T0 + 99999, { input_tokens: 1000 })].join('\n'))
  assert.deepEqual(W.turnTokens(f, T0, T0 + 10000), { in: 7, out: 50, cacheRead: 100, cacheWrite: 300, calls: 2, model: null, usd: null })
  assert.deepEqual(W.turnTokens(join(home, 'missing'), T0), { in: 0, out: 0, cacheRead: 0, cacheWrite: 0, calls: 0, model: null, usd: null })
  const f2 = join(home, 'tr2.jsonl'); writeFileSync(f2, [JSON.stringify({ type: 'assistant', timestamp: iso(T0 + 1000), message: { id: 'a', model: 'claude-sonnet-5-5', usage: { input_tokens: 1 } } }), JSON.stringify({ type: 'assistant', timestamp: iso(T0 + 2000), message: { id: 'b', model: '<synthetic>', usage: { input_tokens: 1 } } })].join('\n'))
  assert.equal(W.turnTokens(f2, T0, T0 + 5000).model, 'claude-sonnet-5-5', 'the turn\'s model is the last real one')
  assert.equal(W.turnTokens(null, T0).calls, 0)
})
t('progressOf: a commit, a task move or a checkpoint is progress; anything else is a no-op', () => {
  const base = { member: 'a', sinceMs: T0, untilMs: T0 + 60000 }
  assert.deepEqual(W.progressOf({ ...base, log: [], headBefore: 'x', headAfter: 'y' }), { progress: true, via: ['commit'] })
  assert.deepEqual(W.progressOf({ ...base, log: [{ kind: 'task', from: 'a', t: iso(T0 + 5000), text: 'T9 checkpoint: did it' }], headBefore: 'x', headAfter: 'x' }), { progress: true, via: ['checkpoint'] })
  assert.equal(W.progressOf({ ...base, log: [{ kind: 'task', from: 'a', t: iso(T0 + 5000), text: 'T9 taken: x' }] }).via[0], 'task move')
  const noop = W.progressOf({ ...base, log: [{ kind: 'msg', from: 'a', t: iso(T0 + 5000), text: 'carrying on' }, { kind: 'task', from: 'b', t: iso(T0 + 5000), text: 'x' }, { kind: 'task', from: 'a', t: iso(T0 + 90000), text: 'late' }], headBefore: 'x', headAfter: 'x' })
  assert.deepEqual(noop, { progress: false, via: [] })
  assert.equal(W.progressOf({ ...base, log: [], headBefore: null, headAfter: 'y' }).progress, false, 'an unknown head before is not a commit')
})
const tok = (o) => ({ in: 0, out: 0, cacheRead: 0, cacheWrite: 0, calls: 1, ...o })
const wk = (member, cause, tokens, payoff) => ({ at: iso(T0), member, cause, secs: 60, tok: tok(tokens), ...(payoff ? { payoff } : {}) })
t('wakeRecord shape', () => {
  const r = W.wakeRecord({ member: 'a', role: 'implementer', session: 's1', cause: { cause: 'person', inferred: true, also: 0 }, startMs: T0, endMs: T0 + 90000, tokens: tok({ in: 1, out: 2 }), progress: null })
  assert.equal(r.secs, 90); assert.equal(r.inferred, true); assert.equal(r.payoff, undefined); assert.equal(r.at, iso(T0 + 90000))
  assert.equal(W.wakeRecord({ member: 'a', cause: { cause: 'nudge:idle' }, startMs: T0, endMs: T0, tokens: tok({}), progress: { progress: false, via: [] } }).payoff, 'noop')
})
t('reportOf: by cause, by member, wasted nudges and their tokens', () => {
  const r = W.reportOf([wk('a', 'message', { in: 10, out: 5, cacheRead: 100 }), wk('a', 'nudge:stall', { out: 20, cacheRead: 1000 }, 'noop'), wk('b', 'nudge:stall', { out: 30 }, 'progress'), wk('lead', 'nudge:idle', { cacheRead: 500 }, 'noop'), wk('lead', 'limit carry-on', { out: 1 }), wk('lead', 'report', { out: 7 })])
  assert.equal(r.wakes, 6); assert.equal(r.byCause['nudge:stall'].wakes, 2); assert.equal(r.byMember.a.wakes, 2); assert.equal(r.byMember.a.tokens, 10 + 5 + 100 + 20 + 1000)
  assert.deepEqual({ ...r.nudges, byKind: undefined }, { total: 4, progress: 1, noop: 2, unknown: 1, noopTokens: 1020 + 500, byKind: undefined })
  assert.equal(r.nudges.byKind['nudge:stall'].noop, 1)
  const text = W.formatReport(r, 'Team x'); assert.match(text, /6 wakes/); assert.match(text, /2 were no-ops \(67% wasted/); assert.match(text, /nudge:stall/)
})
t('T179 causeFor: a first turn with no cause noted is a start (inferred), a later one is the person; a noted start survives a slow boot', () => {
  const none = W.causeFor([], 'a', T0, 0, W.CAUSE_WINDOW_MS, true); assert.equal(none.cause, 'start'); assert.equal(none.inferred, true)
  assert.equal(W.causeFor([], 'a', T0, 0, W.CAUSE_WINDOW_MS, false).cause, 'person')
  const slow = [{ t: iso(T0 - 300000), to: 'a', cause: 'start', from: 'you' }]
  assert.equal(W.causeFor(slow, 'a', T0).cause, 'start', 'a start noted 5 minutes before its first turn is still its cause')
  assert.equal(W.causeFor([{ t: iso(T0 - 300000), to: 'a', cause: 'message' }], 'a', T0).cause, 'person', 'other causes keep the 150 s window')
})
t('T179 wakeRecord keeps model and effort; reportOf splits by model and prices known ones', () => {
  const r = W.wakeRecord({ member: 'a', cause: { cause: 'task' }, startMs: T0, endMs: T0 + 1000, tokens: tok({ in: 1000000 }), model: 'claude-opus-5-5', effort: 'high' })
  assert.equal(r.model, 'claude-opus-5-5'); assert.equal(r.effort, 'high')
  assert.equal(W.wakeRecord({ member: 'a', cause: { cause: 'task' }, startMs: T0, endMs: T0, tokens: tok({}) }).model, undefined)
  const rep = W.reportOf([r, wk('b', 'start', { out: 5 })])
  assert.equal(rep.byModel['opus-5-5 · high'].wakes, 1); assert.equal(rep.byModel.unknown.wakes, 1)
  assert.equal(rep.usdWakes, 1); assert.ok(Math.abs(rep.usd - 4) < 1e-9, 'a million input tokens on opus-5-5 is $4')
  const text = W.formatReport(rep, 'Team x'); assert.match(text, /By model:/); assert.match(text, /~\$4\.00/); assert.match(text, /1 of 2 wakes with a recorded model/)
  const inf = W.reportOf([{ ...wk('a', 'person', { out: 10 }), inferred: true }, wk('a', 'task', { out: 10 })]); assert.equal(inf.inferred, 1); assert.match(W.formatReport(inf, 'x'), /Cause inferred \(none noted\): 1 wake, 10 tokens \(50%\)/)
})
t('reportOf on nothing prints without dividing by zero', () => { const x = W.formatReport(W.reportOf([], []), 'Team x'); assert.match(x, /0 wakes/); assert.match(x, /n\/a/); assert.match(x, /no Jev picks/) })
t('jevOverrides: Jev picks that differ from the role default; fallbacks and "set by you" are not Jev picks', () => {
  const s = (role, model, effort, route, text = 'Design the new flow') => ({ kind: 'start', role, model, effort, text, route })
  const log = [s('implementer', 'sonnet', 'medium', { p: 0.9, by: 'jev', why: 'x' }), s('implementer', 'opus', 'high', { p: 0.8, why: 'x' }), s('tester', 'haiku', 'low', { p: 0.7 }), s('implementer', 'sonnet', 'medium', { p: null, by: 'default' }), s('implementer', 'opus', 'max', { p: null, why: 'set by you' }), { kind: 'msg' }]
  const j = W.jevOverrides(log)
  assert.equal(j.starts, 4); assert.equal(j.jev, 3); assert.equal(j.fallbacks, 1); assert.equal(j.differs, 2); assert.equal(Math.round(j.rate * 100), 67)
})
t('team usage --wakes reads a team folder end to end (no model call, no hc)', () => {
  const dir = join(home, 'chatdeck-data', 'teams', 'tm2'); mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'team.json'), JSON.stringify({ id: 'tm2', lead: 'x' }))
  writeFileSync(join(dir, 'wakes.jsonl'), [wk('a', 'nudge:idle', { out: 9 }, 'noop'), wk('a', 'message', { out: 1 })].map((w) => JSON.stringify({ ...w, at: new Date().toISOString() })).join('\n') + '\n')
  const r = spawnSync('node', [join(bin, 'team.mjs'), 'usage', '--wakes', '--since', '7d', '--team', 'tm2'], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: '' } })
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Team tm2/); assert.match(r.stdout, /2 wakes/); assert.match(r.stdout, /1 were no-ops/)
  const j = spawnSync('node', [join(bin, 'team.mjs'), 'usage', '--wakes', '--json', '--team', 'tm2'], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: '' } })
  assert.equal(JSON.parse(j.stdout).nudges.noop, 1)
  assert.equal(spawnSync('node', [join(bin, 'team.mjs'), 'usage', '--wakes', '--since', 'soon', '--team', 'tm2'], { encoding: 'utf8' }).status !== 0, true)
})

// ---- T94: team tune --replay ----
const DAY = 86400000
// per day: member a ends a turn, gets an idle nudge after 10 min that does nothing, and starts again on its own 12 min after the first turn ended
const ledger = (days, noop = true) => {
  const L = []
  for (let d = 0; d < days; d++) {
    const base = T0 + d * DAY
    L.push({ at: iso(base), member: 'a', cause: 'message', secs: 60, tok: tok({ out: 5 }) })
    for (let i = 0; i < 3; i++) {   // three nudges a day, each 10 min after the previous turn ended, each pre-empted by a self-start at 12 min
      const e = base + i * 3600000
      L.push({ at: iso(e + 10 * 60000 + 30000), member: 'a', cause: 'nudge:stall', secs: 30, tok: tok({ out: 100 }), payoff: noop ? 'noop' : 'progress' })
      L.push({ at: iso(e + 12 * 60000 + 90000), member: 'a', cause: 'person', secs: 90, tok: tok({ out: 5 }) })
      L.push({ at: iso(e + 3600000 - 1000), member: 'a', cause: 'message', secs: 1, tok: tok({ out: 1 }) })
    }
  }
  return L
}
t('replayOf: splits days into train and validation, and recommends a candidate that holds on both', () => {
  const r = W.replayOf(ledger(8))
  assert.equal(r.days, 8); assert.equal(r.trainDays, 6); assert.equal(r.validDays, 2); assert.ok(r.train >= 5 && r.valid >= 5); assert.ok(r.best)
  const fold = r.rows.find((c) => c.id === 'fold nudge:stall')
  assert.equal(fold.valid.avoided, fold.valid.nudges); assert.equal(fold.valid.lost, 0)
  assert.ok(r.rows.find((c) => c.id === 'timers x2'), 'timer candidates are replayed')
})
t('replayOf: nothing is recommended when avoided nudges had progress, or there are too few nudges or days', () => {
  const r = W.replayOf(ledger(6, false)); assert.equal(r.best, null); assert.ok(r.rows.every((c) => !c.recommend))
  const few = W.replayOf(ledger(1)); assert.equal(few.best, null); assert.match(W.formatReplay(few, 'x'), /Too little to split/)
  assert.equal(W.replayOf([]).best, null)
})
t('formatReplay states it is a recommendation only and leaves context size alone', () => {
  const x = W.formatReplay(W.replayOf(ledger(6)), 'Team x')
  assert.match(x, /not applied/); assert.match(x, /changes no setting/); assert.match(x, /Context size \(rec 7\): no change/); assert.match(x, /holds on both/)
})
t('team tune --replay prints a report and changes no file', () => {
  const dir = join(home, 'chatdeck-data', 'teams', 'tm3'); mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'team.json'), JSON.stringify({ id: 'tm3', lead: 'x' }))
  writeFileSync(join(dir, 'wakes.jsonl'), ledger(6).map((w) => JSON.stringify({ ...w, at: iso(Date.parse(w.at) + Math.floor((Date.now() - T0) / DAY) * DAY - 8 * DAY) })).join('\n') + '\n')
  const snap = () => spawnSync('bash', ['-c', 'cd "' + home + '" && find . -type f -exec cksum {} + | sort'], { encoding: 'utf8' }).stdout
  const before = snap()
  const r = spawnSync('node', [join(bin, 'team.mjs'), 'tune', '--replay', '--since', '14d', '--team', 'tm3'], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: '' } })
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Team tm3, since 14d: replay of/); assert.match(r.stdout, /Recommendation \(not applied\)/)
  assert.equal(snap(), before, 'no file under the app home changed')
  assert.equal(JSON.parse(spawnSync('node', [join(bin, 'team.mjs'), 'tune', '--replay', '--json', '--team', 'tm3'], { encoding: 'utf8' }).stdout).days, 6)
  assert.notEqual(spawnSync('node', [join(bin, 'team.mjs'), 'tune', '--team', 'tm3'], { encoding: 'utf8' }).status, 0)
})
console.log(process.exitCode ? 'FAILED' : 'wakes: ' + passed + ' passed')
