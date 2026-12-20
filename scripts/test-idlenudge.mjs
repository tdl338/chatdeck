#!/usr/bin/env node
// Tests for the watchdog's "everyone idle" nudge to the lead (idleNudgeDue in bin/teamkit.mjs): it backs off while the
// board does not change, starts over when it does, and leaves an empty board alone once a digest followed the last nudge.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
process.env.HERDR_APP_HOME = mkdtempSync(join(tmpdir(), 'idlenudge-'))
const { idleNudgeDue, idleNudgeLogText, boardSig, NUDGE_CAP, pendingWork, pendingExtras } = await import(pathToFileURL(join(bin, 'teamkit.mjs')).href)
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
t('R7: pendingWork lists owned todo/doing/review tasks, open requests and undelivered answers; done, unowned and closed ones do not count', () => {
  const tasks = [{ id: 'T1', title: 'a', owner: 'x', status: 'todo' }, { id: 'T2', title: 'b', owner: 'y', status: 'done' }, { id: 'T3', title: 'c', status: 'todo' }, { id: 'T4', title: 'd', owner: 'z', status: 'review' }]
  const p = pendingWork({ tasks, requests: [{ id: 'R1', from: 'lead', to: 'x', status: 'open' }, { id: 'R2', from: 'lead', to: 'x', status: 'closed' }], answers: [{ id: 'Q5' }] })
  assert.equal(p.items.length, 4); assert.match(p.items[0], /^T1 a \[x\] \(todo\)/); assert.ok(p.items.some((x) => /request R1/.test(x)) && !p.items.some((x) => /R2|T2|T3/.test(x)) && p.items.some((x) => /Q5/.test(x)))
  assert.equal(pendingWork({ tasks: [{ id: 'T2', owner: 'y', status: 'done' }, { id: 'T3', status: 'todo' }] }), null)
  assert.notEqual(p.sig, pendingWork({ tasks }).sig, 'the signature changes with the pending set, so the lead is told once per state')
  assert.equal(pendingExtras(p), 'request R1 from lead to x unanswered; answer to Q5 not delivered yet'); assert.equal(pendingExtras(pendingWork({ tasks })), '')
  const lockedT = [{ id: 'T7', owner: 'x', status: 'todo', not_before: new Date(Date.now() + 3600000).toISOString() }]; assert.equal(pendingWork({ tasks: lockedT }), null, 'a locked task is not pending'); assert.equal(pendingWork({ tasks: [{ ...lockedT[0], not_before: new Date(Date.now() - 1000).toISOString() }] }).items.length, 1)
})
{
  // R7 through the real watchdog: all members idle for 2+ minutes with an owned todo task: the lead hears it once, with what is pending
  const w = makeWorld()
  if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
  const lead = w.addMember('lead', { role: 'lead' }); w.addMember('worker')
  const J = (f, v) => writeFileSync(join(w.dir, f), JSON.stringify(v))
  J('board.json', { tasks: [{ id: 'T9', title: 'pending thing', owner: 'worker', status: 'todo', updated: new Date().toISOString() }] })
  const watch = () => spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env })
  const told = () => w.callArgs().filter((c) => c[0] === 'send' && c[1] === lead && /Also pending/.test(c[2] || ''))
  const age = (ms) => { const f = join(w.dir, 'watch-state.json'), S = JSON.parse(readFileSync(f, 'utf8')); S.idleSince = Date.now() - ms; writeFileSync(f, JSON.stringify(S)) }
  t('R7: one idle nudge after 5 minutes names the pending requests and answers; nothing earlier; not again for the same state', () => {
    J('board.json', { tasks: [{ id: 'T9', title: 'pending thing', owner: 'worker', status: 'todo', updated: new Date().toISOString() }] }); J('requests.json', [{ id: 'R1', from: 'lead', to: 'worker', status: 'open', at: new Date().toISOString(), text: 'x' }])
    watch(); age(3 * MIN); watch(); assert.equal(told().length, 0, 'before the idle time nothing is sent'); age(6 * MIN); watch()
    assert.equal(told().length, 1, 'one message'); assert.match(told()[0][2], /T9 pending thing \[worker\] \(todo\)[\s\S]*Also pending: request R1 from lead to worker unanswered/)
    age(7 * MIN); watch(); assert.equal(told().length, 1, 'not again for the same state')
  })

}
console.log(passed + ' passed'); if (process.exitCode) process.exit(1)
