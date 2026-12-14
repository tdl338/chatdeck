#!/usr/bin/env node
// Tests for the watchdog's "everyone idle" nudge to the lead (idleNudgeDue in bin/teamkit.mjs): it backs off while the
// board does not change, starts over when it does, and leaves an empty board alone once a digest followed the last nudge.
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
process.env.HERDR_APP_HOME = mkdtempSync(join(tmpdir(), 'idlenudge-'))
const { idleNudgeDue, idleNudgeLogText, boardSig, NUDGE_CAP } = await import(pathToFileURL(join(bin, 'teamkit.mjs')).href)
let passed = 0
const t = (name, fn) => { try { fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const MIN = 60000, idle = 5 * MIN, T0 = 1e12
// idle since `since` minutes before now; the previous nudge `lastAgo` minutes ago
const ask = (o) => idleNudgeDue({ t: T0, idle, sig: '1/0/0/0/0', open: true, digestAt: null, changedAt: 0, last: null, idleSince: T0 - 6 * MIN, ...o })

t('the first nudge comes after 5 idle minutes, not before', () => {
  assert.equal(ask({ idleSince: T0 - 4 * MIN }).due, false)
  const v = ask({}); assert.equal(v.due, true); assert.equal(v.n, 1)
})
t('the wait doubles after each nudge that changed nothing', () => {
  const last = (n, ago) => ({ at: T0 - ago * MIN, sig: '1/0/0/0/0', n })
  assert.equal(ask({ last: last(1, 9) }).due, false); assert.equal(ask({ last: last(1, 10) }).due, true)
  assert.equal(ask({ last: last(2, 19) }).due, false); assert.equal(ask({ last: last(2, 20) }).due, true)
  assert.equal(ask({ last: last(3, 39) }).due, false); assert.equal(ask({ last: last(3, 40) }).due, true)
  assert.equal(ask({ last: last(1, 10) }).n, 2)
})
t('the wait is capped at one hour', () => {
  const last = (ago) => ({ at: T0 - ago * MIN, sig: '1/0/0/0/0', n: 9 })
  assert.equal(NUDGE_CAP, 60 * MIN)
  assert.equal(ask({ last: last(59) }).due, false); assert.equal(ask({ last: last(60) }).due, true)
})
t('a board change starts over: the next nudge needs only the idle time', () => {
  const v = ask({ sig: '0/1/0/0/1', last: { at: T0 - 1 * MIN, sig: '1/0/0/0/0', n: 5 } })
  assert.equal(v.due, true); assert.equal(v.n, 1)
})
t('an empty board is left alone once a digest came after the last nudge and the last board change', () => {
  const last = { at: T0 - 30 * MIN, sig: '0/0/0/0/3', n: 1 }
  const base = { open: false, sig: '0/0/0/0/3', last }
  assert.equal(ask({ ...base, digestAt: T0 - 10 * MIN, changedAt: T0 - 40 * MIN }).due, false)
  // no digest, or one older than the nudge: nudged (once the back-off allows)
  assert.equal(ask({ ...base, digestAt: null }).due, true)
  assert.equal(ask({ ...base, digestAt: T0 - 31 * MIN }).due, true)
  // work finished after the digest: a new digest is due
  assert.equal(ask({ ...base, digestAt: T0 - 10 * MIN, changedAt: T0 - 5 * MIN }).due, true)
})
t('an empty board with no earlier nudge is nudged even if a digest exists', () => {
  assert.equal(ask({ open: false, digestAt: T0 - 60 * MIN }).due, true)
})
t('open tasks keep being nudged (with back-off), a digest does not silence them', () => {
  const last = { at: T0 - 11 * MIN, sig: '1/0/0/0/0', n: 1 }
  assert.equal(ask({ last, digestAt: T0 - 2 * MIN, open: true }).due, true)
})
t('C5: one log line per idle state, not per nudge: the back-off repeats are sent without a line', () => {
  const same = { at: T0 - 11 * MIN, sig: '1/0/0/0/0', n: 1 }
  const first = ask({}); assert.equal(first.n, 1); assert.equal(idleNudgeLogText(first.n), 'team idle: nudged the lead')
  const again = ask({ last: same }); assert.equal(again.due, true); assert.equal(again.n, 2); assert.equal(idleNudgeLogText(again.n), null)
  assert.equal(idleNudgeLogText(ask({ last: { ...same, n: 3, at: T0 - 41 * MIN } }).n), null)
  const changed = ask({ sig: '0/1/0/0/1', last: same }); assert.equal(idleNudgeLogText(changed.n), 'team idle: nudged the lead', 'a board change is a new state: logged again')
  // the back-off itself is unchanged: a nudge 6 minutes after the last one (idle 5 min x 2) is not due
  assert.equal(ask({ last: { ...same, at: T0 - 6 * MIN } }).due, false)
})
t('boardSig counts each status', () => {
  assert.equal(boardSig([{ status: 'todo' }, { status: 'todo' }, { status: 'done' }, { status: 'review' }]), '2/0/1/0/1')
  assert.equal(boardSig([]), '0/0/0/0/0')
})
console.log(passed + ' passed'); if (process.exitCode) process.exit(1)
