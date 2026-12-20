#!/usr/bin/env node
// B5: a limit nearly used (95%): working members asked once to checkpoint and their trees snapshotted; after the reset and after an API error
// (backoff 1, 2, 4, 8 minutes, 4 tries, then the lead hears) the "carry on" message quotes the last checkpoint and next step.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, makeRepo, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld(); const R = makeRepo(w, 'dev'); const { g, wt } = R
const K = await import('../mods/chatdeck/bin/teamkit.mjs'), WIP = await import('../mods/chatdeck/bin/wip.mjs')
const sess = join(w.app, 'chatdeck-data', 'sessions'); mkdirSync(sess, { recursive: true })
const lead = w.addMember('lead', { role: 'lead' }); const dev = w.addMember('dev', { cwd: wt })
writeFileSync(join(w.dir, 'board.json'), JSON.stringify({ nextId: 6, tasks: [{ id: 'T5', title: 'Fix the nudge', status: 'doing', owner: 'dev', plan: ['find', 'fix', 'test'], progress: [{ at: new Date().toISOString(), done: 'found the double nudge', next: 'write the fix in nudge.js', step: 1, commit: R.base }], created: 'x', updated: 'x', history: [] }] }))
const setState = (addr, status) => { const s = w.state(); s.terminals.find((x) => x.address === addr).status = status; w.writeState(s) }
const bridge = (addr, o) => writeFileSync(join(sess, addr + '.json'), JSON.stringify(o))
const watch = () => spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env })
const sends = (to, re) => w.callArgs().filter((c) => c[0] === 'send' && c[1] === to && re.test(c[2] || '')).length
const stateFile = join(w.dir, 'watch-state.json'), S = () => JSON.parse(readFileSync(stateFile, 'utf8'))
const transcript = (lines) => { const p = join(w.home, 'tr-' + Math.random().toString(36).slice(2, 6) + '.jsonl'); writeFileSync(p, lines.map((l) => JSON.stringify(l)).join('\n') + '\n'); return p }
const limit = (pct, resetsAt) => bridge(lead, { session_id: 'l', rate_limits: { five_hour: { used_percentage: pct, resets_at: resetsAt } } })

await t('retryStep: waits 1, 2, 4, 8 minutes, four tries, then one giveup', () => {
  const M = 60000; let e = null, now = 1e12, seen = []
  let r = K.retryStep(e, now); assert.equal(r.action, 'wait'); e = r.entry; assert.equal(e.nextAt, now + M)
  for (const wait of [1, 2, 4, 8]) { now = e.nextAt; r = K.retryStep(e, now - 1); assert.equal(r.action, 'wait'); r = K.retryStep(e, now); assert.equal(r.action, 'try'); e = r.entry; seen.push(e.tries) ; if (e.tries < 4) assert.equal(e.nextAt - now, [1, 2, 4, 8][e.tries] * M) }
  assert.deepEqual(seen, [1, 2, 3, 4]); now = e.nextAt; r = K.retryStep(e, now); assert.equal(r.action, 'giveup'); assert.equal(K.retryStep(r.entry, now + 1e9).action, 'none')
})
await t('carryOnText quotes the last checkpoint and the next step; without one it says so', () => {
  const x = JSON.parse(readFileSync(join(w.dir, 'board.json'), 'utf8')).tasks[0]
  const q = K.carryOnText('Carry on.', x); assert.match(q, /T5/); assert.match(q, /found the double nudge/); assert.match(q, /step 1 of 3/); assert.match(q, /Next step: "write the fix in nudge\.js"/)
  assert.match(K.carryOnText('Carry on.', { id: 'T6', title: 'x' }), /No checkpoint was recorded/); assert.equal(K.carryOnText('Carry on.', null), 'Carry on.')
})
await t('at 95% a working member is asked once to checkpoint and its dirty tree is snapshotted; an idle member is not woken', () => {
  writeFileSync(join(wt, 'wip.txt'), 'half done\n'); setState(dev, 'working'); limit(96, Math.floor(Date.now() / 1000) + 3600)
  const r = watch(); assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.equal(sends(dev, /Checkpoint now.*team task progress T5/), 1, w.calls().join('\n'))
  const L = WIP.list(wt, { team: w.teamId, task: 'T5' }); assert.equal(L.length, 1); assert.match(L[0].why, /usage limit near \(96%\)/); assert.equal(g(wt, 'show', L[0].sha + ':wip.txt'), 'half done')
  watch(); assert.equal(sends(dev, /Checkpoint now/), 1, 'once per window'); assert.equal(WIP.list(wt, { team: w.teamId, task: 'T5' }).length, 1)
  g(wt, 'checkout', '-q', '--', '.'); g(wt, 'clean', '-fdq')
})
await t('a member stopped on the limit: snapshot when noticed, then after the reset it is told to carry on with the checkpoint quoted', () => {
  writeFileSync(join(wt, 'limit.txt'), 'at the limit\n'); setState(dev, 'idle'); limit(50, Math.floor(Date.now() / 1000) + 3600)
  const tp = transcript([{ type: 'assistant', isApiErrorMessage: true, message: { model: '<synthetic>', content: [{ type: 'text', text: "You've hit your usage limit · resets 3pm" }] } }]); bridge(dev, { session_id: 's', transcript_path: tp })
  watch(); assert.ok(S().limitStopped.dev); assert.ok(WIP.list(wt, { team: w.teamId, task: 'T5' }).some((x) => /stopped on a usage limit/.test(x.why)))
  const s = S(); s.limitStopped.dev.until = new Date(Date.now() - 60000).toISOString(); writeFileSync(stateFile, JSON.stringify(s))
  watch(); assert.equal(sends(dev, /usage limit has reset.*found the double nudge.*Next step: "write the fix in nudge\.js"/s), 1, w.calls().join('\n')); assert.equal(S().limitStopped.dev, undefined)
  g(wt, 'checkout', '-q', '--', '.'); g(wt, 'clean', '-fdq')
})
const teamJson = (o) => { const f = join(w.dir, 'team.json'); let j = {}; try { j = JSON.parse(readFileSync(f, 'utf8')) } catch {} writeFileSync(f, JSON.stringify({ ...j, ...o })) }
const stopOnLimit = () => { setState(dev, 'idle'); limit(50, Math.floor(Date.now() / 1000) + 3600); const tp = transcript([{ type: 'assistant', isApiErrorMessage: true, message: { model: '<synthetic>', content: [{ type: 'text', text: "You've hit your usage limit" }] } }]); bridge(dev, { session_id: 's', transcript_path: tp }); { const s0 = S(); s0.limitStopped = {}; writeFileSync(stateFile, JSON.stringify(s0)) } watch(); const s = S(); s.limitStopped.dev.until = new Date(Date.now() - 60000).toISOString(); writeFileSync(stateFile, JSON.stringify(s)) }
const logged = (re) => readFileSync(join(w.dir, 'log.jsonl'), 'utf8').split('\n').filter((l) => re.test(l)).length
await t('R6 limit reset, auto_resume on: a member with a Doing task and a checkpoint carries on, counted against the day and logged "resume by watchdog"', () => {
  teamJson({ auto_resume: true, auto_resume_cap: 2 }); stopOnLimit(); const n = sends(dev, /usage limit has reset/)
  watch(); assert.equal(sends(dev, /usage limit has reset/), n + 1, w.calls().join('\n')); assert.equal(logged(/resume by watchdog: limit reset \(T5; 1 of 2 left today\)/), 1); assert.equal(S().autoResume.n, 1)
})
await t('R6 limit reset: the daily cap stops it (nothing sent, the reason is logged), and a member without a checkpoint is not resumed by itself', () => {
  teamJson({ auto_resume: true, auto_resume_cap: 1 }); stopOnLimit(); const n = sends(dev, /usage limit has reset/)
  watch(); assert.equal(sends(dev, /usage limit has reset/), n, 'cap used up'); assert.equal(logged(/not resumed by the watchdog \(the daily cap of 1 is used up\)/), 1); assert.equal(S().limitStopped.dev, undefined)
  teamJson({ auto_resume_cap: 10 }); const b = JSON.parse(readFileSync(join(w.dir, 'board.json'), 'utf8')), prog = b.tasks[0].progress; b.tasks[0].progress = []; writeFileSync(join(w.dir, 'board.json'), JSON.stringify(b))
  stopOnLimit(); watch(); assert.equal(sends(dev, /usage limit has reset/), n); assert.equal(logged(/no Doing task with a checkpoint/), 1)
  b.tasks[0].progress = prog; writeFileSync(join(w.dir, 'board.json'), JSON.stringify(b))
})
await t('R6 limit reset, auto_resume off (the default): everyone is told to carry on as before, nothing counted or logged as a resume', () => {
  teamJson({ auto_resume: false }); const s0 = S(); delete s0.autoResume; writeFileSync(stateFile, JSON.stringify(s0)); const before = logged(/resume by watchdog/)
  stopOnLimit(); const n = sends(dev, /usage limit has reset/); watch(); assert.equal(sends(dev, /usage limit has reset/), n + 1); assert.equal(logged(/resume by watchdog/), before); assert.equal(S().autoResume, undefined)
})
await t('a turn that ended on an API error: carry on after 1, 2, 4, 8 minutes (4 tries), then the lead is told', () => {
  const err = { type: 'assistant', uuid: 'e1', timestamp: new Date().toISOString(), isApiErrorMessage: true, message: { model: '<synthetic>', content: [{ type: 'text', text: 'API Error: 529 overloaded_error' }] } }
  bridge(dev, { session_id: 's', transcript_path: transcript([err]) }); limit(10, Math.floor(Date.now() / 1000) + 3600); setState(dev, 'idle')
  const due = () => { const s = S(); s.errRetry.dev.nextAt = Date.now() - 1000; writeFileSync(stateFile, JSON.stringify(s)) }
  watch(); assert.equal(sends(dev, /API error/), 0, 'not at once'); assert.equal(S().errRetry.dev.tries, 0)
  for (let k = 1; k <= 4; k++) { due(); watch(); assert.equal(sends(dev, /ended on an API error.*found the double nudge.*Next step/s), k, 'try ' + k); assert.equal(S().errRetry.dev.tries, k) }
  assert.equal(sends(lead, /did not recover after 4 tries/), 0); due(); watch(); assert.equal(sends(lead, /dev stopped on an API error and did not recover after 4 tries/), 1, w.calls().join('\n'))
  due(); watch(); assert.equal(sends(lead, /did not recover/), 1, 'the lead is told once'); assert.equal(sends(dev, /API error/), 4)
})
await t('a success after the error clears the record', () => {
  const ok = { type: 'assistant', uuid: 'a2', timestamp: new Date(Date.now() + 5000).toISOString(), message: { model: 'claude', content: [{ type: 'text', text: 'done' }] } }
  const s = S(); s.errRetry.dev.gaveUp = false; s.errRetry.dev.lastTry = Date.now() - 100000; writeFileSync(stateFile, JSON.stringify(s))
  bridge(dev, { session_id: 's', transcript_path: transcript([ok]) }); watch(); assert.equal(S().errRetry.dev, undefined)
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
