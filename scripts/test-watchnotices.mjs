#!/usr/bin/env node
// The watchdog when something does not go as planned: Herdr gives no answer (nobody is taken for gone), a one-time notice can't be delivered (it is made again),
// a member could not be brought back (the lead hears), a member or the lead is out of usage; and who is told what about questions, requests and held commands.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, mkdirSync, symlinkSync, existsSync, rmSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, makeRepo, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const MIN = 60000, ago = (min) => new Date(Date.now() - min * MIN).toISOString()
/** A team with a lead and dev (and more), its files, and one look of the watchdog. */
function world(more = []) {
  const w = makeWorld(); mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck'))
  const sess = join(w.app, 'chatdeck-data', 'sessions'); mkdirSync(sess, { recursive: true })
  const at = { lead: w.addMember('lead', { role: 'lead' }) }; for (const n of ['dev', ...more]) at[n] = w.addMember(n, { session: n + '-session' })
  const J = (f, o) => writeFileSync(join(w.dir, f), JSON.stringify(o)), R = (f, d) => { try { return JSON.parse(readFileSync(join(w.dir, f), 'utf8')) } catch { return d } }
  const row = (o) => appendFileSync(join(w.dir, 'log.jsonl'), JSON.stringify(o) + '\n')
  for (const [n, a] of Object.entries(at)) row({ t: ago(600), kind: 'start', from: 'lead', to: n, address: a, role: n === 'lead' ? 'lead' : 'implementer' })
  const x = { w, at, J, R, row, sess, S: () => R('watch-state.json', {}),
    task: (o) => ({ id: 'T1', title: 'Fix the footer', status: 'doing', owner: 'dev', created: ago(100), updated: ago(100), history: [], ...o }),
    board: (...tasks) => J('board.json', { nextId: 50, tasks }),
    // How each member stands: idle since so many minutes, as the watchdog saw it.
    idle: (o, patch = {}) => { const s = R('watch-state.json', {}); s.members = s.members || {}; for (const [n, m] of Object.entries(o)) s.members[n] = { ...(s.members[n] || {}), address: at[n], state: 'idle', since: Date.now() - m * MIN, restSince: Date.now() - m * MIN }; J('watch-state.json', { ...s, ...patch }) },
    status: (n, st) => { const s = w.state(); s.terminals.find((y) => y.address === at[n]).status = st; w.writeState(s) },
    kill: (n) => { const s = w.state(); s.terminals = s.terminals.filter((y) => y.address !== at[n]); w.writeState(s) },
    last: (n, rec, more = {}) => { const f = join(w.home, n + '.jsonl'); writeFileSync(f, JSON.stringify(rec) + '\n'); writeFileSync(join(sess, at[n] + '.json'), JSON.stringify({ session_id: n + '-session', transcript_path: f, ...more })) },
    usage: (pct, mins = 60) => writeFileSync(join(sess, 'acct.json'), JSON.stringify({ rate_limits: { five_hour: { used_percentage: pct, resets_at: Math.floor(Date.now() / 1000) + mins * 60 } } })),
    look: (env = {}) => { const r = spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: { ...w.env, ...env } }); assert.equal(r.status, 0, r.stderr); assert.doesNotMatch(r.stdout, /tick failed/, r.stdout); return r.stdout },
    sends: (n, re) => w.callArgs().filter((c) => c[0] === 'send' && c[1] === at[n] && re.test(c[2] || '')).length,
    logged: (re) => w.log().filter((e) => re.test(e.text || '')).length }
  return x
}
const apiError = (text, id = 'e1') => ({ type: 'assistant', uuid: id, timestamp: ago(1), isApiErrorMessage: true, message: { model: '<synthetic>', content: [{ type: 'text', text }] } })
const FAIL = { FAKE_HC_FAIL: 'send' }

await t('Herdr gives no answer for one call: the look is skipped, nobody is taken for gone; the next look goes on', () => {
  for (const cmd of ['get', 'ls']) {
    const x = world(['qa']); x.board(x.task()); x.J('requests.json', [{ id: 'R1', from: 'qa', to: 'dev', text: 'which port?', status: 'open', at: ago(20) }]); x.J('kit-reload.json', { dev: { kit: 'all' } }); x.status('dev', 'working')
    assert.match(x.look({ FAKE_HC_FAIL: cmd }), /Herdr gave no answer/); assert.equal(x.R('board.json').tasks[0].interrupted, undefined, cmd); assert.equal(x.w.callArgs().filter((c) => c[0] === 'send').length, 0)
    assert.ok(x.R('kit-reload.json').dev, 'the kit change still waits'); assert.equal(x.R('requests.json')[0].status, 'open'); assert.equal(existsSync(join(x.w.dir, 'watch-state.json')), false)
    x.look(); assert.equal(x.sends('qa', /not running/), 0); assert.ok(x.S().beat)
  }
})
await t('a member whose terminal is really gone is still noticed', () => {
  const x = world(['qa']); x.board(x.task()); x.kill('dev'); x.look(); assert.equal(x.R('board.json').tasks[0].interrupted.owner, 'dev'); assert.equal(x.sends('lead', /no conversation: T1 \(dev\)/), 1)
})
await t('the notice about interrupted tasks is made until it went out: a lead at a prompt, or not back yet', () => {
  const x = world(); x.board(x.task()); x.kill('dev'); x.look(FAIL); assert.equal(x.S().interrupted.T1.told, false)
  const s = x.S(); s.failed = {}; x.J('watch-state.json', s); const n = x.sends('lead', /no conversation/); x.look(); assert.equal(x.sends('lead', /no conversation/), n + 1); x.look(); assert.equal(x.sends('lead', /no conversation/), n + 1, 'then not again')
  const y = world(['qa']); y.board(y.task()); y.kill('dev'); y.kill('lead'); y.look(); y.at.lead = y.w.addMember('lead', { role: 'lead' }); y.look(); assert.equal(y.sends('lead', /no conversation/), 1)
})
await t('that notice says when the work could not be saved', () => {
  const x = world(); x.board(x.task()); x.kill('dev'); x.look(); assert.equal(x.sends('lead', /Not all saved: T1, no snapshot could be made/), 1); assert.equal(x.sends('lead', /snapshotted/), 0)
  const y = world(), R = makeRepo(y.w, 'dev'); writeFileSync(join(R.wt, 'a.txt'), 'two\n'); y.board(y.task()); y.kill('dev'); y.look(); assert.equal(y.sends('lead', /Their work is snapshotted/), 1); assert.equal(y.sends('lead', /Not all saved/), 0)
})
await t('while a team resume is bringing members back, the lead is not told to do it as well', () => {
  const x = world(['qa']); x.board(x.task()); x.kill('dev'); x.row({ t: ago(0.1), kind: 'resume', from: 'you', to: 'qa', address: x.at.qa }); x.look(); assert.equal(x.sends('lead', /no conversation/), 0)
  writeFileSync(join(x.w.dir, 'log.jsonl'), x.w.log().filter((e) => e.kind !== 'resume').map((e) => JSON.stringify(e) + '\n').join('')); x.look(); assert.equal(x.sends('lead', /no conversation/), 1, 'left out by it: told after')
})
await t('auto-resume: one that fails is not logged as done or counted, is tried three times, and then the lead is told', () => {
  const x = world(); x.board(x.task({ progress: [{ at: ago(30), done: 'half' }] })); x.kill('dev'); x.J('team.json', { ...x.R('team.json'), auto_resume: true })
  const again = () => { const s = x.S(); for (const v of Object.values(s.resumeTries || {})) v.at = 0; x.J('watch-state.json', s) }
  for (let i = 1; i <= 3; i++) { x.look({ FAKE_HC_FAIL: 'run' }); assert.equal(x.logged(/resume by watchdog failed \(try/), i); assert.equal(x.S().autoResume.n, 0); again() }
  assert.equal(x.logged(/resume by watchdog: T1/), 0); assert.equal(x.sends('lead', /T1 \(dev\).*team resume dev.*tried 3 times/s), 1); x.look(); assert.equal(x.sends('lead', /T1 \(dev\)/), 1)
  const y = world(); y.board(y.task({ progress: [{ at: ago(30), done: 'half' }] })); y.kill('dev'); y.J('team.json', { ...y.R('team.json'), auto_resume: true }); y.look({ FAKE_HC_FAIL: 'run' }); { const s = y.S(); s.resumeTries.dev.at = 0; y.J('watch-state.json', s) }
  y.look(); assert.equal(y.logged(/resume by watchdog: T1/), 1, 'the second try works'); assert.equal(y.S().autoResume.n, 1); assert.equal(y.sends('lead', /no conversation/), 0)
})
await t('a reload that does not bring the member back is not called one: the lead is told, once; one that works is logged as before', () => {
  const x = world(); x.J('kit-reload.json', { dev: { kit: 'all' } }); x.idle({ lead: 1, dev: 5 }); x.look({ FAKE_HC_FAIL: 'run' })
  assert.equal(x.logged(/reloaded in its own conversation/), 0); assert.equal(x.logged(/could not reload it/), 1); assert.equal(x.sends('lead', /did not come back.*team resume dev/s), 1); x.look(); assert.equal(x.sends('lead', /did not come back/), 1)
  const y = world(); y.board(y.task()); y.J('kit-reload.json', { dev: { kit: 'all' } }); y.idle({ lead: 1, dev: 5 }); y.look(); assert.equal(y.logged(/reloaded in its own conversation to apply its new kit/), 1, JSON.stringify(y.w.log())); assert.deepEqual(y.R('kit-reload.json'), {}); assert.equal(y.sends('lead', /did not come back/), 0)
})
await t('a short server throttle is an API error, tried again within minutes; with the limit nearly used up it is that limit', () => {
  for (const text of ['Server is temporarily limiting requests (not your usage limit)', 'API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your rate limit"}}']) {
    const x = world(); x.usage(10); x.last('dev', apiError(text)); x.idle({ lead: 1, dev: 1 }); x.look(); assert.deepEqual(x.S().limitStopped, {}, text); assert.equal(x.S().errRetry.dev.tries, 0)
  }
  const y = world(); y.usage(99); y.last('dev', apiError('API Error: 429 rate_limit_error')); y.look(); assert.ok(y.S().limitStopped.dev)
  const z = world(); z.usage(50); z.last('dev', apiError("You've hit your usage limit")); z.look(); assert.ok(z.S().limitStopped.dev, 'a real one, as before')
})
await t('an API error: a try that did not arrive is not counted, and the give-up notice is made until it arrives', () => {
  const x = world(); x.last('dev', apiError('API Error: 529')); x.look(); const due = (p = {}) => { const s = x.S(); Object.assign(s.errRetry.dev, { nextAt: 1 }, p); s.failed = {}; x.J('watch-state.json', s) }
  due(); x.look(FAIL); assert.equal(x.S().errRetry.dev.tries, 0); due(); x.look(); assert.equal(x.S().errRetry.dev.tries, 1); assert.equal(x.w.callArgs().filter((c) => c[1] === x.at.dev && /^<team-message from="watchdog">Your last turn ended on an API error/.test(c[2] || '')).length, 2)
  due({ tries: 4 }); x.look(FAIL); const n = x.sends('lead', /did not recover/); due(); x.look(); assert.equal(x.sends('lead', /did not recover.*not all saved/s), n + 1); due(); x.look(); assert.equal(x.sends('lead', /did not recover/), n + 1)
})
await t('a long turn that ended on an API error gets one message, not also "ended without a report"; a failed reminder is made again', () => {
  const x = world(), turn = () => x.J('watch-state.json', { members: { dev: { address: x.at.dev, state: 'working', since: Date.now() - 20 * MIN, turnStart: Date.now() - 20 * MIN } } })
  x.last('dev', apiError('API Error: 529')); turn(); x.look(); assert.equal(x.sends('dev', /without a report/), 0)
  const y = world(); y.J('watch-state.json', { members: { dev: { address: y.at.dev, state: 'working', since: Date.now() - 20 * MIN, turnStart: Date.now() - 20 * MIN } } }); y.look(FAIL); const n = y.sends('dev', /without a report/); { const s = y.S(); s.failed = {}; y.J('watch-state.json', s) }
  y.look(); assert.equal(y.sends('dev', /without a report/), n + 1); y.look(); assert.equal(y.sends('dev', /without a report/), n + 1)
})
await t('the usage limit resets with auto-resume on: the lead carries on; a member that is not resumed is reported until the lead has it', () => {
  const x = world(); x.J('team.json', { ...x.R('team.json'), auto_resume: true }); x.usage(5); const stop = { key: 'e1', at: ago(100), until: ago(1) }
  x.last('lead', apiError("You've hit your usage limit")); x.last('dev', apiError("You've hit your usage limit")); x.J('watch-state.json', { members: {}, limitStopped: { dev: stop } }); x.look(FAIL); assert.ok(x.S().limitStopped.dev, 'not settled: the lead does not know yet')
  { const s = x.S(); s.failed = {}; s.limitStopped = { lead: stop, dev: { ...s.limitStopped.dev } }; x.J('watch-state.json', s) } const n = x.sends('lead', /dev stopped on a usage limit/); x.look()
  assert.equal(x.sends('lead', /Your usage limit has reset\. Carry on/), 1); assert.equal(x.sends('lead', /dev stopped on a usage limit/), n + 1); assert.deepEqual(x.S().limitStopped, {}); assert.equal(x.logged(/not resumed by the watchdog/), 1, 'logged once'); assert.equal((x.S().autoResume || { n: 0 }).n, 0)
})
await t('a lead stopped on the limit is not reminded of a result, and nothing is accepted over its head; with a lead that can answer it goes as before', () => {
  const x = world(); x.w.addMember('hh', { life: 'short' }); x.board(x.task({ id: 'T2', status: 'review', owner: 'hh', updated: ago(60), reviewAt: ago(60) })); x.usage(99); x.J('watch-state.json', { members: {}, limitStopped: { lead: { key: 'e', at: ago(60), until: new Date(Date.now() + 60 * MIN).toISOString() } }, reviews: { T2: { nudgedAt: Date.now() - 40 * MIN } } })
  x.look(); assert.equal(x.R('board.json').tasks[0].status, 'review'); assert.equal(x.sends('lead', /waiting in Review/), 0)
  x.usage(5); { const s = x.S(); s.limitStopped = {}; x.J('watch-state.json', s) } x.look(); assert.equal(x.sends('lead', /waiting in Review/), 1, 'the time to answer begins again'); { const s = x.S(); s.reviews.T2.nudgedAt = Date.now() - 31 * MIN; x.J('watch-state.json', s) }
  x.look(); assert.equal(x.R('board.json').tasks[0].status, 'done'); assert.equal(x.logged(/accepted it and ended hh/), 1)
})
await t('a helper that could not be ended after the accept is not called ended', () => {
  const x = world(); x.w.addMember('hh', { life: 'short' }); x.board(x.task({ id: 'T2', status: 'review', owner: 'hh', updated: ago(60), reviewAt: ago(60) })); x.J('watch-state.json', { members: {}, reviews: { T2: { nudgedAt: Date.now() - 40 * MIN } } })
  x.look({ FAKE_HC_FAIL: 'kill' }); assert.equal(x.logged(/ended hh$/), 0); assert.equal(x.logged(/hh could not be ended/), 1); assert.equal(x.sends('lead', /T2 was accepted.*hh still runs/s), 1)
})
await t('no /compact for a member out of usage; a compaction that fails is said once and tried again later', () => {
  const big = { context_window: { current_usage: { input_tokens: 190000 } } }, ok = { type: 'assistant', uuid: 'a', timestamp: ago(9), message: { model: 'm', content: [] } }, compacts = (x) => x.w.callArgs().filter((c) => c[0] === 'send' && /^\/compact/.test(c[2] || '')).length
  const x = world(); x.usage(99); x.last('dev', ok, big); x.idle({ lead: 1, dev: 10 }); x.look(); assert.equal(compacts(x), 0)
  x.usage(5); x.idle({ lead: 1, dev: 10 }); x.look(FAIL); const n = compacts(x); x.idle({ lead: 1, dev: 10 }); x.look(FAIL); assert.equal(compacts(x), n, 'not at every look'); assert.equal(x.logged(/could not compact/), 1)
  { const s = x.S(); s.failed = {}; x.J('watch-state.json', s) } x.idle({ lead: 1, dev: 10 }); x.look(); assert.equal(compacts(x), n + 1); assert.equal(x.logged(/compacted while idle|compacted /), 1)
})
await t("a member's question that takes its default: the member is told, also without a lead; the lead gets an FYI. The lead's own goes to the lead", () => {
  const q = (o) => ({ id: 'Q1', q: 'Blue or green?', from: 'dev', status: 'open', reversible: true, default: 'Blue', deadline: ago(5), at: ago(60), ...o })
  const x = world(); x.J('questions.json', [q(), q({ id: 'Q2', from: 'lead' })]); x.look(); assert.equal(x.sends('dev', /Your question Q1 .*go ahead with the default: "Blue"/), 1); assert.equal(x.sends('lead', /Q1/), 0); assert.equal(x.sends('lead', /Question Q2 .*Blue/), 1); assert.ok(x.R('fyi.json').some((f) => f.to === 'lead' && /Q1/.test(f.text))); x.look(); assert.equal(x.sends('dev', /Q1/), 1)
  const y = world(); y.kill('lead'); y.J('questions.json', [q(), q({ id: 'Q3', status: 'answered', answer: 'Port 80', delivered: false, answeredAt: ago(5) })]); y.look(); assert.equal(y.sends('dev', /Q1/), 1); assert.equal(y.sends('dev', /Port 80/), 1, 'an answer needs no lead either')
  const z = world(); z.kill('dev'); z.J('questions.json', [q()]); z.look(); assert.equal(z.sends('lead', /Question Q1, asked by dev \(not running\)/), 1)
})
await t('a request to a member that is gone is closed once the asker knows, and does not count as waiting; the asker away is told when it is back', () => {
  const x = world(['bob']); x.kill('bob'); x.board(x.task()); x.J('requests.json', [{ id: 'R1', from: 'dev', to: 'bob', text: 'port?', status: 'open', at: ago(30) }]); x.idle({ lead: 1, dev: 1 }); x.look(); assert.equal(x.sends('dev', /bob is not running, so R1/), 1); assert.equal(x.R('requests.json')[0].status, 'closed')
  x.idle({ dev: 15 }); x.look(); assert.equal(x.sends('dev', /You have T1 .*Carry on/), 1, 'the stall reminder is back')
  const y = world(['bob', 'qa']); y.kill('bob'); const dev = y.w.state().terminals.find((q) => q.address === y.at.dev); y.kill('dev'); y.J('requests.json', [{ id: 'R1', from: 'dev', to: 'bob', text: 'port?', status: 'open', at: ago(30) }]); y.look(); { const s = y.w.state(); s.terminals.push(dev); y.w.writeState(s) } y.look(); assert.equal(y.sends('dev', /R1/), 1)
  const z = world(['bob']); z.J('requests.json', [{ id: 'R1', from: 'dev', to: 'bob', text: 'port?', status: 'open', at: ago(30) }]); z.look(); assert.equal(z.sends('bob', /still waiting for your answer to R1/), 1, 'as before'); assert.equal(z.R('requests.json')[0].status, 'open')
})
await t('a request that waits for the lead\'s decision is not delivered by the reminder; once passed on, it gets the usual time', () => {
  const x = world(['bob']), msg = { t: ago(7), kind: 'msg', from: 'dev', to: 'bob', text: 'drop the users table?', route: { choice: 'lead' }, request: 'R1' }; x.J('requests.json', [{ id: 'R1', from: 'dev', to: 'bob', text: msg.text, status: 'open', at: ago(7) }]); x.row(msg); x.look(); assert.equal(x.sends('bob', /users table/), 0)
  x.row({ t: ago(1), kind: 'msg', from: 'lead', to: 'bob', forwarded: 'dev', text: 'Forwarded from dev, unchanged:\ndrop the users table?' }); x.look(); x.look(); assert.equal(x.sends('bob', /users table/), 0)
  writeFileSync(join(x.w.dir, 'log.jsonl'), x.w.log().map((e) => JSON.stringify({ ...e, ...(e.kind === 'relay' ? { t: ago(6) } : {}) }) + '\n').join('')); x.look(); assert.equal(x.sends('bob', /still waiting for your answer to R1/), 1)
})
await t('a message the lead answered itself is not delivered against that answer; its sender is told', () => {
  const x = world(['bob']); x.J('requests.json', [{ id: 'R1', from: 'dev', to: 'bob', text: 'drop v1?', status: 'open', at: ago(12) }]); x.row({ t: ago(12), kind: 'msg', from: 'dev', to: 'bob', text: 'drop v1?', route: { choice: 'lead' }, request: 'R1' }); x.row({ t: ago(11), kind: 'msg', from: 'lead', to: 'dev', text: 'No: keep v1', re: 'R1' })
  x.look(); assert.equal(x.sends('bob', /drop v1/), 0); assert.ok(x.R('fyi.json').some((f) => f.to === 'dev' && /not passed on.*--direct.*drop v1/s.test(f.text))); assert.equal(x.R('requests.json')[0].status, 'closed'); x.look(); assert.equal(x.R('fyi.json').length, 1)
})
await t('a held command runs as whoever held it: the person, a member at its new address; one that is gone is not replaced by the lead', () => {
  const hold = (o) => ({ id: 'H1', status: 'held', at: ago(200), after: ago(1), cmd: 'send', args: ['lead', 'the build is green', '--direct'], ...o })
  const x = world(['bob']); x.J('holds.json', [hold({ by: 'you', args: ['dev', 'hello dev', '--no-task'] }), hold({ id: 'H2', by: 'dev', from: 't1' }), hold({ id: 'H3', by: 'gone', from: 't2' })]); x.look()
  assert.equal(x.sends('dev', /<team-message from="you">hello dev/), 1); assert.equal(x.w.log().filter((e) => e.kind === 'msg' && e.from === 'dev' && /green/.test(e.text)).length, 1); assert.deepEqual(x.R('holds.json').map((h) => h.status), ['sent', 'sent', 'failed']); assert.equal(x.sends('lead', /gone held a command.*team send lead "the build is green"/s), 1)
  const y = world(); y.kill('lead'); y.J('holds.json', [hold({ by: 'lead', from: 't1', args: ['dev', 'go on'] })]); y.look(); assert.equal(y.R('holds.json')[0].status, 'held', 'the lead\'s waits for a lead')
})
await t('a held command that was refused: the notice is made until it went out', () => {
  const x = world(); x.J('holds.json', [{ id: 'H1', status: 'held', at: ago(200), after: ago(1), by: 'dev', from: x.at.dev, cmd: 'send', args: ['nobody', 'hi'] }]); x.look(FAIL); const n = x.sends('dev', /held command H1/); { const s = x.S(); s.failed = {}; x.J('watch-state.json', s) } x.look(); assert.equal(x.sends('dev', /held command H1.*refused, so nothing went out.*no member named nobody/s), n + 1); x.look(); assert.equal(x.sends('dev', /held command H1/), n + 1)
})
await t('a member that has done nothing since is not woken to checkpoint, nor one that waits for an answer; one that works is reminded', () => {
  const cp = { progress: [{ at: ago(60), done: 'a' }] }, x = world(['bob']); x.board(x.task(cp)); x.J('requests.json', [{ id: 'R1', from: 'dev', to: 'bob', text: 'port?', status: 'open', at: ago(2) }]); x.idle({ lead: 1, dev: 1 }); x.look(); assert.equal(x.sends('dev', /Checkpoint now/), 0, 'it waits')
  const y = world(); y.board(y.task(cp)); y.idle({ lead: 1, dev: 58 }); { const s = y.S(); s.members.dev.stall = { key: 'T1 doing', memberAt: Date.now() - MIN }; y.J('watch-state.json', s) } y.look(); assert.equal(y.sends('dev', /Checkpoint now/), 0, 'idle since the checkpoint')
  const z = world(); z.board(z.task(cp)); z.status('dev', 'working'); z.look(); assert.equal(z.sends('dev', /Checkpoint now/), 1); z.look(); assert.equal(z.sends('dev', /Checkpoint now/), 1)
})
await t('a task that still waits for another is not called unlocked; it is once that one is done; and one look sends one reminder', () => {
  const x = world(); const t2 = x.task({ id: 'T2', status: 'todo', not_before: ago(30), after: 'T9' }), t9 = x.task({ id: 'T9', owner: 'x', status: 'doing' }); x.board(t2, t9); x.idle({ lead: 1, dev: 30 }); x.look(); assert.equal(x.sends('dev', /T2/), 0)
  x.board(t2, { ...t9, status: 'done' }); x.idle({ lead: 1, dev: 30 }); x.look(); assert.equal(x.sends('dev', /T2 .*is unlocked, start it/), 1); assert.equal(x.sends('dev', /./), 1, 'no stall reminder in the same look')
})
await t('a member that was stopped and resumed is reminded of its task again, and then the lead', () => {
  const x = world(); x.board(x.task()); x.idle({ lead: 1, dev: 15 }); const s = x.S(); Object.assign(s.members.dev, { address: 't999', stall: { key: 'T1 doing', memberAt: Date.now() - 60 * MIN, leadAt: Date.now() - 40 * MIN } }); x.J('watch-state.json', s)
  x.look(); assert.equal(x.sends('dev', /You have T1/), 0, 'just back'); x.idle({ dev: 15 }); x.look(); assert.equal(x.sends('dev', /You have T1/), 1); x.look(); assert.equal(x.sends('dev', /You have T1/), 1)
})
await t('a member is found stuck at a startup prompt when it was started through env', () => {
  const x = world(); const s = x.w.state(), d = s.terminals.find((y) => y.address === x.at.dev); d.argv = ['env', '-u', 'ANTHROPIC_API_KEY', 'claude', '--name', 'dev']; delete d.status; x.w.writeState(s); x.look(); assert.ok(x.S().members.dev.noStatusSince)
  { const st = x.S(); st.members.dev.noStatusSince = Date.now() - 4 * MIN; x.J('watch-state.json', st) } x.look(); assert.equal(x.sends('lead', /dev has not got past starting up/), 1)
})
await t('an answer on its way keeps a member from being closed, and so does one just delivered; a file that can\'t be read closes nobody', () => {
  const on = (x) => { x.J('team.json', { ...x.R('team.json'), idle_close: true }); x.idle({ lead: 500, dev: 500 }, { closing: { pending: {}, announced: true } }) }, alive = (x) => Boolean(x.w.terminal(x.at.dev))
  const x = world(); x.J('questions.json', [{ id: 'Q1', q: 'port?', from: 'dev', status: 'answered', answer: '80', delivered: false, answeredAt: ago(5), at: ago(600) }]); on(x); x.look(); assert.equal(x.sends('dev', /80/), 1); assert.ok(alive(x)); x.look(); assert.ok(alive(x), 'nor at the next look')
  const y = world(); writeFileSync(join(y.w.dir, 'board.json'), '{"tasks": ['); on(y); y.look(); assert.ok(alive(y)); assert.equal(y.logged(/idle members are not judged/), 1)
  const z = world(); z.board(); on(z); z.look(); assert.ok(!alive(z), 'a clear close, as before')
})
await t('a team deleted during a look does not come back', () => {
  const x = world(); const code = `import { rmSync } from 'node:fs'; const K = await import(${JSON.stringify(join(BIN, 'teamkit.mjs'))}); rmSync(K.dirOf('chatdeck'), { recursive: true }); K.appendLog('chatdeck', { kind: 'watch' }); for (const f of [() => K.addFyi('chatdeck', { to: 'x' }), () => K.addTask('chatdeck', { title: 'x' }, 'y'), () => K.writeJson(K.teamFile('chatdeck', 'watch-state.json'), {})]) { try { f(); console.log('no error') } catch (e) { console.log(e.code) } }`
  const r = spawnSync('node', ['--input-type=module', '-e', code], { encoding: 'utf8', env: x.w.env }); assert.deepEqual(r.stdout.trim().split('\n'), ['BOARD', 'BOARD', 'BOARD'], r.stderr); assert.ok(!existsSync(x.w.dir))
})
await t('after Stop team a request waits for the one asked to come back too; after ten minutes without it the asker hears', () => {
  const mk = (min) => { const x = world(['ann', 'bob']); x.J('requests.json', [{ id: 'R1', from: 'ann', to: 'bob', text: 'q?', status: 'open', at: ago(30) }]); x.kill('bob'); x.row({ t: ago(min + 1), kind: 'stop', from: 'you', to: 'bob', text: 'closed (Stop team): kept as ended' }); x.row({ t: ago(min), kind: 'resume', from: 'you', to: 'ann', text: 'resumed' }); x.look(); return x }
  let x = mk(1); assert.equal(x.R('requests.json')[0].status, 'open'); assert.equal(x.sends('ann', /will not be answered/), 0)
  x = mk(12); assert.equal(x.R('requests.json')[0].status, 'closed'); assert.equal(x.sends('ann', /will not be answered/), 1)
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
