#!/usr/bin/env node
// B7: after a restart the watchdog finds Doing tasks whose owner's conversation is gone: marks them interrupted, snapshots the tree, tells the lead
// the resume command; with `heal set auto_resume=on` it resumes the member itself. A member stopped on purpose is left alone.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, appendFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, makeRepo, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld(); const R = makeRepo(w, 'dev'); const { g, wt } = R
const WIP = await import('../mods/chatdeck/bin/wip.mjs')
const heal = join(w.app, 'chatdeck-data', 'heal'); mkdirSync(heal, { recursive: true })
// the watchdog runs `team` from the app home's mods folder: point that at this worktree's code
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const lead = w.addMember('lead', { role: 'lead' }); const dev = w.addMember('dev', { cwd: wt, session: '11111111-2222-3333-4444-555555555555' })
const startLog = (name, address) => appendFileSync(join(w.dir, 'log.jsonl'), JSON.stringify({ t: '2026-12-11T00:00:00Z', kind: 'start', from: 'lead', to: name, address, role: 'implementer', model: 'sonnet', effort: 'medium' }) + '\n')
startLog('lead', lead); startLog('dev', dev)
writeFileSync(join(w.dir, 'worktrees.json'), JSON.stringify({ dev: { path: wt, branch: 'work/dev' } }))
const board = (tasks) => writeFileSync(join(w.dir, 'board.json'), JSON.stringify({ nextId: 9, tasks }))
const task = (o) => ({ id: 'T5', title: 'Fix the nudge', status: 'doing', owner: 'dev', created: 'x', updated: 'x', history: [], ...o })
const watch = () => spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env })
const sends = (to, re) => w.callArgs().filter((c) => c[0] === 'send' && c[1] === to && re.test(c[2] || '')).length
const kill = (addr) => { const s = w.state(); s.terminals = s.terminals.filter((x) => x.address !== addr); w.writeState(s) }
const T5 = () => JSON.parse(readFileSync(join(w.dir, 'board.json'), 'utf8')).tasks.find((x) => x.id === 'T5')

await t('a Doing task whose owner is gone: marked interrupted, tree snapshotted, lead told the resume command; told once', () => {
  board([task()]); writeFileSync(join(wt, 'half.txt'), 'half done\n'); kill(dev)   // Herdr restarted: the terminal is gone, no ended record
  const r = watch(); assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.equal(T5().interrupted.owner, 'dev'); assert.equal(T5().status, 'doing'); assert.equal(T5().history.length, 0, 'quiet')
  const L = WIP.list(wt, { team: w.teamId, task: 'T5' }); assert.equal(L.length, 1); assert.match(L[0].why, /interrupted by a restart/); assert.equal(g(wt, 'show', L[0].sha + ':half.txt'), 'half done')
  assert.equal(sends(lead, /T5 \(dev\).*team resume dev.*team autoresume on/s), 1, w.calls().join('\n'))
  watch(); assert.equal(sends(lead, /team resume dev/), 1, 'once'); assert.equal(WIP.list(wt, { team: w.teamId, task: 'T5' }).length, 1)
  assert.match(w.team('task', 'show', 'T5').stdout, /Interrupted: .*team resume dev/)
})
await t('the mark clears when the owner is live again', () => {
  const addr = w.addMember('dev', { cwd: wt, session: '11111111-2222-3333-4444-555555555555' }); startLog('dev', addr)
  watch(); assert.equal(T5().interrupted, undefined); assert.equal(JSON.parse(readFileSync(join(w.dir, 'watch-state.json'), 'utf8')).interrupted.T5, undefined)
  kill(addr)
})
await t('a member stopped on purpose (ended record or stop log) is not reported', () => {
  board([task()]); const s = JSON.parse(readFileSync(join(w.dir, 'watch-state.json'), 'utf8')); s.interrupted = {}; writeFileSync(join(w.dir, 'watch-state.json'), JSON.stringify(s))
  appendFileSync(join(w.dir, 'log.jsonl'), JSON.stringify({ t: '2026-12-11T01:00:00Z', kind: 'stop', from: 'lead', to: 'dev' }) + '\n')
  const before = sends(lead, /interrupted|no conversation/); watch(); assert.equal(sends(lead, /no conversation/), before); assert.equal(T5().interrupted, undefined)
})
await t('heal auto_resume on: the watchdog resumes the member itself and does not nag the lead', () => {
  appendFileSync(join(w.dir, 'log.jsonl'), JSON.stringify({ t: '2026-12-11T02:00:00Z', kind: 'resume', from: 'lead', to: 'dev', address: 't99', role: 'implementer' }) + '\n')
  board([task({ progress: [{ done: 'x' }] })]); { w.team('dev', 'on'); const h = spawnSync('node', [join(BIN, 'heal.mjs'), 'set', 'auto_resume=on'], { encoding: 'utf8', env: w.env }); assert.equal(h.status, 0, h.stderr + h.stdout); assert.equal(JSON.parse(readFileSync(join(heal, 'config.json'), 'utf8')).auto_resume, true) }   // the exact command the lead is told to run
  const s = JSON.parse(readFileSync(join(w.dir, 'watch-state.json'), 'utf8')); s.interrupted = {}; writeFileSync(join(w.dir, 'watch-state.json'), JSON.stringify(s))
  const nag = sends(lead, /no conversation/); const r = watch(); assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /resume by watchdog: T5/, r.stdout); assert.equal(sends(lead, /no conversation/), nag)
  assert.ok(w.state().terminals.some((x) => (x.labels || {})['chatdeck.name'] === 'dev' || x.name === 'dev' || /dev/.test(JSON.stringify(x))), 'a terminal for dev was started')
})
// R6: the queue. Two more members lose their conversation in a restart; both have a Doing task with a checkpoint.
const teamJson = (o) => { const f = join(w.dir, 'team.json'); let j = {}; try { j = JSON.parse(readFileSync(f, 'utf8')) } catch {} writeFileSync(f, JSON.stringify({ ...j, ...o })) }
const stateOf = () => JSON.parse(readFileSync(join(w.dir, 'watch-state.json'), 'utf8')), saveState = (s) => writeFileSync(join(w.dir, 'watch-state.json'), JSON.stringify(s))
const logged = (re) => readFileSync(join(w.dir, 'log.jsonl'), 'utf8').split('\n').filter((l) => re.test(l)).length
const gone = (name, tid, progress) => { const a = w.addMember(name, { cwd: wt }); startLog(name, a); kill(a); return task({ id: tid, owner: name, progress }) }
await t('R6 queue: restart with auto_resume on resumes ONE member per look, waits while it works, counts the cap, logs each', () => {
  const ck = [{ at: 'x', done: 'a', next: 'b' }]
  const t6 = gone('dev2', 'T6', ck), t7 = gone('dev3', 'T7', ck), t8 = gone('dev4', 'T8', [])
  board([task({ progress: ck }), t6, t7, t8]); teamJson({ auto_resume: true, auto_resume_cap: 2 })
  const s0 = stateOf(); s0.interrupted = {}; delete s0.autoResume; delete s0.resumeQueue; saveState(s0)
  const resumed = () => w.callArgs().filter((c) => c[0] === 'run' || c[0] === 'new' || /resume/.test(JSON.stringify(c))).length
  const nag6 = sends(lead, /T[67] \(dev/), base = logged(/resume by watchdog: T\d/); let r = watch(); assert.equal(r.status, 0, r.stderr)
  assert.equal(logged(/resume by watchdog: T\d/), base + 1, 'one per look: ' + r.stdout); assert.equal(stateOf().autoResume.n, 1)
  assert.equal(sends(lead, /no conversation.*T8 \(dev4\)/s), 1, 'the one without a checkpoint is told to the lead'); assert.equal(sends(lead, /T[67] \(dev/), nag6, 'the others are not nagged')
  // the member resumed last is still working: the next one waits
  const first = stateOf().lastAutoResumed; const st = w.state(); const term = st.terminals.find((x) => (x.labels || {})['chatdeck.name'] === first); assert.ok(term, 'resumed ' + first); term.status = 'working'; w.writeState(st)
  watch(); assert.equal(logged(/resume by watchdog: T\d/), base + 1, 'waits while the last one works'); assert.equal(stateOf().resumeQueue.length, 1)
  term.status = 'idle'; w.writeState(st); watch(); assert.equal(logged(/resume by watchdog: T\d/), base + 2); assert.equal(stateOf().autoResume.n, 2)
})
await t('R6 queue: the daily cap holds the rest back, and turning it off empties the queue', () => {
  const ck = [{ at: 'x', done: 'a', next: 'b' }]
  const t9 = gone('dev5', 'T9', ck), t10 = gone('dev6', 'T10', ck)
  board([task({ progress: ck }), t9, t10]); teamJson({ auto_resume: true, auto_resume_cap: 1 })
  const s0 = stateOf(); s0.interrupted = {}; s0.resumeQueue = []; s0.autoResume = { day: new Date().toISOString().slice(0, 10), n: 1 }; delete s0.lastAutoResumed; saveState(s0)
  const n = logged(/resume by watchdog: T\d/); const r = watch(); assert.equal(logged(/resume by watchdog: T\d/), n, 'cap used up: nothing resumed'); assert.match(r.stdout, /daily cap of 1 is used up/); assert.equal(stateOf().resumeQueue.length, 2)
  teamJson({ auto_resume: false }); watch(); assert.equal(stateOf().resumeQueue.length, 0); assert.equal(logged(/resume by watchdog: T\d/), n)
})
await t('--dry names what it would do and changes nothing', () => {
  kill(w.state().terminals.find((x) => /dev/.test(JSON.stringify(x)) && x.address !== lead).address); board([task()])
  const s = JSON.parse(readFileSync(join(w.dir, 'watch-state.json'), 'utf8')); s.interrupted = {}; writeFileSync(join(w.dir, 'watch-state.json'), JSON.stringify(s))
  const n = w.callArgs().filter((c) => c[0] === 'send' || c[0] === 'run').length, r = spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--dry'], { encoding: 'utf8', cwd: w.home, env: w.env })
  assert.match(r.stdout, /would mark T5 interrupted/); assert.equal(T5().interrupted, undefined); assert.equal(w.callArgs().filter((c) => c[0] === 'send' || c[0] === 'run').length, n)
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
