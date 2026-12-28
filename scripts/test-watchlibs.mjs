#!/usr/bin/env node
// The files the watchdog and the team commands share: what they read when a file or an answer is not what they expect, and what they keep.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, mkdirSync, existsSync, utimesSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
const w = makeWorld(); Object.assign(process.env, w.env); process.env.TZ = 'America/New_York' // a clock that is not UTC
const at = (f) => import(pathToFileURL(join(BIN, f)).href)
const K = await at('teamkit.mjs'), C = await at('closing.mjs'), R = await at('running.mjs'), A = await at('autoresume.mjs'), L = await at('logarchive.mjs'), Y = await at('relay.mjs'), id = w.teamId
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const MIN = 60000, ago = (min) => new Date(Date.now() - min * MIN).toISOString(), J = (f, o) => writeFileSync(join(w.dir, f), JSON.stringify(o))
const sess = join(w.app, 'chatdeck-data', 'sessions'); mkdirSync(sess, { recursive: true })

await t('sessionFileOf: the file of a terminal, but not one about another conversation; a damaged or missing one is null', () => {
  writeFileSync(join(sess, 't7.json'), JSON.stringify({ session_id: 'bob', transcript_path: '/x' })); writeFileSync(join(sess, 't8.json'), '{"a')
  assert.equal(K.sessionFileOf('t7').session_id, 'bob'); assert.equal(K.sessionFileOf('t7', 'bob').transcript_path, '/x'); assert.equal(K.sessionFileOf('t7', 'ann'), null); assert.equal(K.sessionFileOf('t8'), null); assert.equal(K.sessionFileOf('t9', 'x'), null); assert.equal(K.sessionFileOf(null), null)
})
await t('usage: a window the newest session does not report comes from the newest one that does', () => {
  const put = (f, min, limits) => { const p = join(sess, f); writeFileSync(p, JSON.stringify({ rate_limits: limits })); utimesSync(p, new Date(Date.now() - min * MIN), new Date(Date.now() - min * MIN)) }, r = Math.floor(Date.now() / 1000) + 3600
  put('a.json', 1, { five_hour: { used_percentage: 20, resets_at: r } }); put('b.json', 5, { five_hour: { used_percentage: 10, resets_at: r }, seven_day: { used_percentage: 96, resets_at: r } }); put('c.json', 50, { seven_day: { used_percentage: 3, resets_at: r } })
  const u = K.usage(); assert.equal(u.fiveHour.pct, 20); assert.equal(u.week.pct, 96); assert.equal(u.advice, 'hold')
})
await t('times in a task text are the person\'s clock', () => {
  assert.equal(K.localStamp('2026-12-20T03:30:00Z'), '2026-12-19 22:30'); assert.equal(K.localStamp(null), ''); assert.equal(K.localStamp('x'), '')
  const text = K.taskText({ id: 'T1', title: 'x', status: 'todo', created: '2026-12-20T03:30:00Z', updated: '2026-12-20T03:30:00Z', by: 'lead', history: [] }); assert.match(text, /Created 2026-12-19 22:30 by lead/)
})
await t('proposed rules: a harmless-looking prefix with a risky command under it is high risk; words that only begin like one are not', () => {
  for (const c of ['git reset --hard', 'git branch -D x', 'rm -rf x']) assert.equal(K.riskOf(c), 'high', c)
  for (const c of ['git status', 'git log', 'ls', 'grep']) assert.equal(K.riskOf(c), 'low', c)
  assert.notEqual(K.riskOf('sort-package-json'), 'low'); assert.notEqual(K.riskOf('rm-stale-things'), 'high'); assert.equal(K.riskOf('npm run', ['rm -rf /']), 'high')
})
await t('the auto-resume cap starts over at the person\'s midnight, and one that failed is given back', () => {
  const before = Date.parse('2026-12-20T04:30:00Z'), after = Date.parse('2026-12-20T05:30:00Z'), S = {}; assert.notEqual(A.dayOf(before), A.dayOf(after)); assert.equal(A.dayOf(after), A.dayOf(Date.parse('2026-12-21T04:00:00Z')))
  assert.ok(A.spend(S, before, 1)); assert.ok(!A.spend(S, before, 1)); A.refund(S, before); assert.ok(A.spend(S, before, 1)); assert.ok(A.spend(S, after, 1)); A.refund({}, after)
})
await t('the open tool call: one that was cut off is not running; a running one is, also with a subagent at work under it', () => {
  const call = (mid, tid, o = {}) => JSON.stringify({ type: 'assistant', timestamp: ago(3), message: { id: mid, content: [{ type: 'tool_use', id: tid, name: 'Bash', input: { command: 'npm test' } }] }, ...o }), res = (tid) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: tid }] } }), user = JSON.stringify({ type: 'user', message: { content: 'go on' } })
  assert.equal(R.openToolCall([call('m1', 'a')].join('\n')).tool, 'Bash'); assert.equal(R.openToolCall([call('m1', 'a'), res('a')].join('\n')), null)
  assert.equal(R.openToolCall([call('m1', 'a'), user].join('\n')), null, 'cut off, then a new message'); assert.equal(R.openToolCall([call('m1', 'a'), call('m2', 'b'), res('b')].join('\n')), null, 'cut off, then a new reply')
  assert.ok(R.openToolCall([call('m1', 'a'), call('m1', 'b'), res('a')].join('\n')), 'two calls of one reply, one still runs'); assert.ok(R.openToolCall([call('m1', 'a'), call('s1', 'c', { isSidechain: true }), JSON.stringify({ type: 'user', isSidechain: true, message: { content: 'sub' } })].join('\n')))
})
await t('keep --until: a task that was archived or removed ends it, also in keeps.json; one that is not made yet does not; bad or past times are refused', () => {
  J('board.json', { nextId: 5, tasks: [{ id: 'T3', title: 'x', status: 'todo' }] }); J('keeps.json', { a: { until: { task: 'T3' } }, b: { until: { task: 'T2' } }, c: { until: { task: 'T9' } }, d: {} })
  assert.deepEqual(Object.keys(C.keepsOf(id)), ['a', 'c', 'd']); assert.deepEqual(C.sweepKeeps(id), ['b']); assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(w.dir, 'keeps.json'), 'utf8'))), ['a', 'c', 'd']); assert.deepEqual(C.sweepKeeps(id), [])
  for (const bad of ['5', '12', 'soon', '2020-01-01']) assert.throws(() => C.addKeep(id, 'x', 'why', bad, 'lead'), /--until/, bad)
  C.addKeep(id, 'x', 'why', '2h', 'lead'); C.addKeep(id, 'y', 'why', '2099-01-31', 'lead'); const all = C.keepsOf(id); assert.ok(Date.parse(all.x.until.at) > Date.now()); assert.equal(new Date(all.y.until.at).getHours(), 0, 'midnight on this clock')
})
await t('a line that only its folder holds keeps a member, also where the main line has another name', () => {
  const dir = join(w.home, 'repo'), g = (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout }; mkdirSync(dir); g('init', '-q', '-b', 'develop'); writeFileSync(join(dir, 'a'), '1'); g('add', '.'); g('commit', '-qm', '1')
  const wt = join(w.home, 'wt'); g('worktree', 'add', '-q', '-b', 'dev', wt); const m = { name: 'dev', cwd: wt }, unsafe = () => C.hardKeeps({ m, name: 'dev', role: 'worker', cwd: wt, tasks: [], reqs: [], qs: [], keeps: {}, t: Date.now() }).filter((x) => /commit/.test(x))
  assert.deepEqual(unsafe(), []); writeFileSync(join(wt, 'b'), '2'); spawnSync('git', ['add', '.'], { cwd: wt }); spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', '2'], { cwd: wt }); assert.equal(unsafe().length, 1); g('merge', '-q', 'dev'); assert.deepEqual(unsafe(), [])
})
await t('trimOld: old lines go once a file is large, lines without a time stay, a small file is left alone', () => {
  const f = join(w.home, 'big.jsonl'), line = (o) => JSON.stringify(o) + '\n', all = line({ t: ago(60 * 24 * 100), a: 1 }) + line({ a: 2 }) + '{"broken\n' + line({ at: ago(5), a: 3 }); writeFileSync(f, all)
  assert.equal(L.trimOld(f, { days: 90 }), 0); assert.equal(readFileSync(f, 'utf8'), all); assert.equal(L.trimOld(f, { days: 90, minBytes: 1 }), 2); assert.deepEqual(readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l).a), [2, 3]); assert.equal(L.trimOld(join(w.home, 'none'), { days: 1 }), 0); assert.ok(!readdirSync(w.home).some((x) => /big.*tmp/.test(x)))
})
await t('a relay the lead answered itself: answered after the window; a forward, or an answer to another request, is not that', () => {
  const now = Date.now(), e = { t: ago(12), kind: 'msg', from: 'dev', to: 'bob', text: 'x?', route: { choice: 'lead' }, request: 'R1' }, back = { t: ago(11), kind: 'msg', from: 'lead', to: 'dev', text: 'no' }
  const o = (...rows) => Y.relayOutcomes([e, ...rows], now)[0].outcome; assert.equal(o({ ...back, re: 'R1' }), 'answered'); assert.equal(o(back), 'timed out', 'any other word to the sender is no answer'); assert.equal(o({ ...back, re: 'R9' }), 'timed out'); assert.equal(o({ ...back, forwarded: 'qa' }), 'timed out'); assert.equal(o(), 'timed out')
  assert.equal(Y.relayedRequests([{ ...e, t: ago(3) }], now).get('R1'), null); assert.ok(!Y.relayedRequests([{ ...e, route: { choice: 'direct' } }], now).has('R1'))
})
await t('a self-test\'s folder stays while its terminals may still run', () => {
  const root = join(w.home, 'teams'), dir = join(root, 'selftest-abc'); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'team.json'), JSON.stringify({ selftest: true, started: ago(60 * 48) })); const row = [{ state: 'live', name: 'selftest-abc-lead', address: 't1' }], o = { root, tmp: w.home }
  assert.deepEqual(K.sweepSelftestLeaks({ ...o, live: () => null }), []); assert.deepEqual(K.sweepSelftestLeaks({ ...o, live: () => row, kill: () => ({ code: 1 }) }), []); assert.ok(existsSync(dir)); assert.equal(K.sweepSelftestLeaks({ ...o, live: () => row, kill: () => ({ code: 0 }) }).length, 1); assert.ok(!existsSync(dir))
})
await t('the watchdog and the helper start again when any file they load changes', () => {
  const closure = (...from) => { const seen = new Set(), go = (f) => { if (seen.has(f) || !existsSync(f)) return; seen.add(f); for (const m of readFileSync(f, 'utf8').matchAll(/(?:from|import\(|new URL\()\s*['"](\.\/[^'"]+\.mjs)['"]/g)) go(join(dirname(f), m[1])) }; from.forEach((f) => go(join(BIN, f))); return [...seen].map((f) => f.split(/[\\/]/).pop()) }
  assert.deepEqual(closure('helper.mjs').filter((f) => !K.HELPER_FILES.includes(f)), []); const src = readFileSync(join(BIN, 'teamkit.mjs'), 'utf8'), listed = src.slice(src.indexOf('const WATCH_ALSO'), src.indexOf('// Everything the helper')); assert.ok(listed.length > 100)
  assert.deepEqual(closure('watchdog.mjs').filter((f) => !listed.includes("'" + f + "'") && f !== 'team.mjs'), [])
  for (const f of K.HELPER_FILES) assert.ok(existsSync(join(BIN, f)), f)
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
