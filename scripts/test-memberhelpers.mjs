#!/usr/bin/env node
// T136: a member starts its own short helpers (its own tasks, at most 2 live, never nested, never a larger model); the helper reports to that member, who accepts or rejects; the lead gets an FYI line (no wake) and sees the parent in team ls.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const lead = w.addMember('lead', { role: 'lead' }), dev = w.addMember('dev', { role: 'implementer', model: 'sonnet' }), ops = w.addMember('ops', { role: 'implementer' })
const sends = (to) => w.callArgs().filter((c) => c[0] === 'send' && (!to || c[1] === to))
const json = (r) => { assert.equal(r.status, 0, r.stderr + r.stdout); return JSON.parse(r.stdout) }
const start = (as, name, ...rest) => w.as(as, 'start', name, 'check the cache', '--helper', 'short', '--model', 'haiku', '--effort', 'low', ...rest)
let h1, h1task

await t('a member starts a short helper on a subtask: labelled with its starter, logged, FYI to the lead, no message to the lead', () => {
  const n = sends(lead).length, r = json(start(dev, 'h1', '--task', 'Check the cache'))
  h1 = r.address; h1task = r.task.split(' ')[0]
  const run = w.callArgs().filter((c) => c[0] === 'run').pop().join(' '); assert.match(run, /chatdeck\.starter=dev/); assert.match(run, /life=short/)
  assert.equal(sends(lead).length, n, 'the lead was not woken')
  assert.match(readFileSync(join(w.dir, 'fyi.json'), 'utf8'), /started helper h1 \(haiku\).*its result goes to dev/)
  assert.match(readFileSync(join(w.dir, 'log.jsonl'), 'utf8'), /"kind":"start"[^\n]*"starter":"dev"/)
  assert.match(w.as(dev, 'task', 'show', h1task).stdout, /owner h1|h1/)
})
await t('team ls shows the parent, and the lead can still see everyone', () => {
  const ls = json(w.as(lead, 'ls')); assert.equal(ls.find((m) => m.name === 'h1').parent, 'dev'); assert.equal(ls.find((m) => m.name === 'dev').parent, undefined)
})
await t('a second helper is fine, a third is refused (limit 2), and ops has its own allowance', () => {
  json(start(dev, 'h2', '--task', 'Second subtask'))
  const r = start(dev, 'h3', '--task', 'Third'); assert.notEqual(r.status, 0); assert.match(r.stderr, /already have 2 live helpers \(h1, h2\); the limit is 2/)
  json(start(ops, 'o1', '--task', 'Ops subtask'))
})
await t('helpers cannot start helpers', () => {
  const r = start(h1, 'deep', '--task', 'Nested'); assert.notEqual(r.status, 0); assert.match(r.stderr, /a short helper cannot start helpers/)
})
await t('a member starts only helpers, only with a task, only on its own tasks, never with a larger model', () => {
  assert.match(w.as(dev, 'start', 'newbie', 'do it', '--role', 'implementer').stderr, /starts only short helpers/)
  assert.match(w.as(ops, 'start', 'x', 'do it', '--helper', 'short', '--model', 'haiku', '--effort', 'low').stderr, /needs a board task/)
  const lt = json(w.as(lead, 'task', 'add', 'the lead keeps this')).id
  assert.match(w.as(ops, 'start', 'x', 'do it', '--helper', 'short', '--model', 'haiku', '--effort', 'low', '--task', lt).stderr, /is not yours/)
  assert.match(w.as(ops, 'start', 'x', 'do it', '--helper', 'short', '--model', 'opus', '--effort', 'low', '--task', 'Big').stderr, /never uses a larger model than yours \(sonnet\)/)
})
await t('the helper\'s done goes to its starter, not the lead, and lands in Review', () => {
  const nl = sends(lead).length, nd = sends(dev).length
  const r = w.as(h1, 'task', 'done', h1task, 'cache is cold on start', '--now'); assert.equal(r.status, 0, r.stderr + r.stdout)
  assert.equal(sends(lead).length, nl, 'nothing to the lead'); const got = sends(dev).slice(nd); assert.equal(got.length, 1); assert.match(got[0][2], new RegExp(h1task + ' done')); assert.match(got[0][2], /team accept/)
  assert.match(w.as(lead, 'task', 'show', h1task).stdout, /review/i)
})
await t('only the starter (or the lead) accepts or rejects: another member is refused, the starter can, and accepting ends the helper', () => {
  const r = w.as(ops, 'accept', h1task); assert.notEqual(r.status, 0); assert.match(r.stderr, /only the lead accepts or rejects a result \(h1 was started by dev/)
  const rej = w.as(dev, 'reject', h1task, 'check the warm start too'); assert.equal(rej.status, 0, rej.stderr); assert.ok(sends(h1).some((c) => /sent back for another pass: check the warm start too/.test(c[2])))
  assert.equal(w.as(h1, 'task', 'done', h1task, 'now also warm', '--now').status, 0)
  const acc = w.as(dev, 'accept', h1task); assert.equal(acc.status, 0, acc.stderr + acc.stdout); assert.equal(JSON.parse(acc.stdout).stopped, 'h1')
})
await t('with h1 ended, dev has room again; the lead still starts helpers as before', () => {
  json(start(dev, 'h4', '--task', 'Another'))
  json(w.as(lead, 'start', 'leadhelper', 'x', '--helper', 'short', '--model', 'haiku', '--effort', 'low', '--task', 'Lead subtask'))
})
await t('the watchdog reminds the starter (not the lead) about a helper result waiting in Review', () => {
  const h2 = json(w.as(lead, 'ls')).find((m) => m.name === 'h2'), board = JSON.parse(readFileSync(join(w.dir, 'board.json'), 'utf8')), tk = board.tasks.find((x) => x.owner === 'h2')
  assert.equal(w.as(h2.address, 'task', 'done', tk.id, 'second result', '--now').status, 0)
  const b = JSON.parse(readFileSync(join(w.dir, 'board.json'), 'utf8')); b.tasks.find((x) => x.id === tk.id).reviewAt = new Date(Date.now() - 20 * 60000).toISOString(); writeFileSync(join(w.dir, 'board.json'), JSON.stringify(b))
  const nd = sends(dev).length, nl = sends(lead).length
  spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env })
  assert.ok(sends(dev).slice(nd).some((c) => new RegExp(tk.id + '.*waiting in Review').test(c[2])), 'dev was reminded: ' + JSON.stringify(sends(dev).slice(nd)))
  assert.ok(!sends(lead).slice(nl).some((c) => /waiting in Review/.test(c[2])), 'the lead was not')
})
await t('the starter stopped: the helper\'s done reaches the lead as a normal review item (nothing lost)', () => {
  const o1 = json(w.as(lead, 'ls')).find((m) => m.name === 'o1'), tk = JSON.parse(readFileSync(join(w.dir, 'board.json'), 'utf8')).tasks.find((x) => x.owner === 'o1')
  const st = w.as(lead, 'stop', 'ops'); assert.equal(st.status, 0, st.stderr)
  const nl = sends(lead).length, r = w.as(o1.address, 'task', 'done', tk.id, 'ops helper result', '--now'); assert.equal(r.status, 0, r.stderr + r.stdout)
  const got = sends(lead).slice(nl); assert.equal(got.length, 1, 'the lead got it'); assert.match(got[0][2], new RegExp(tk.id + ' done')); assert.match(got[0][2], /team accept/)
  assert.equal(json(w.as(lead, 'accept', tk.id)).accepted, tk.id)
})
await t('idle closing: a member with a live helper it started is not a close candidate; an equally idle member without one is', () => {
  const busy = w.addMember('busy', { role: 'implementer' }), free = w.addMember('free', { role: 'implementer' })
  json(start(busy, 'bh', '--task', 'Busy subtask')); const bt = JSON.parse(readFileSync(join(w.dir, 'board.json'), 'utf8')).tasks.find((x) => x.owner === 'bh'); assert.ok(bt)
  const wdo = () => spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: { ...w.env, CHATDECK_NO_IDLE_CLOSE: '' } }); wdo() // first look: it learns the members
  const sf = join(w.dir, 'watch-state.json'); const S = JSON.parse(readFileSync(sf, 'utf8'))
  const old = Date.now() - 8 * 3600 * 1000; S.members = S.members || {}; for (const n of ['busy', 'free']) S.members[n] = { ...(S.members[n] || {}), since: old }; S.closing = { pending: {}, announced: true }; writeFileSync(sf, JSON.stringify(S))
  wdo()
  const log = readFileSync(join(w.dir, 'log.jsonl'), 'utf8')
  assert.match(log, /close candidates: [^"]*free/, 'the control: an idle member without a helper is a candidate'); assert.doesNotMatch(log, /close candidates: [^"]*busy/, 'busy has a live helper it started: not a candidate')
})
await t('auto-accept through the starter path: after the starter was reminded and stayed silent 30 min, the watchdog accepts and ends the helper', () => {
  const h4 = json(w.as(lead, 'ls')).find((m) => m.name === 'h4'), tk = JSON.parse(readFileSync(join(w.dir, 'board.json'), 'utf8')).tasks.find((x) => x.owner === 'h4')
  assert.equal(w.as(h4.address, 'task', 'done', tk.id, 'h4 result', '--now').status, 0)
  const bf = join(w.dir, 'board.json'), b = JSON.parse(readFileSync(bf, 'utf8')); b.tasks.find((x) => x.id === tk.id).reviewAt = new Date(Date.now() - 20 * 60000).toISOString(); writeFileSync(bf, JSON.stringify(b))
  const wd = () => spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env })
  const nd = sends(dev).length; wd(); assert.ok(sends(dev).slice(nd).some((c) => /waiting in Review/.test(c[2])), 'the starter was reminded')
  const sf = join(w.dir, 'watch-state.json'), S = JSON.parse(readFileSync(sf, 'utf8')); assert.ok(S.reviews[tk.id] && S.reviews[tk.id].nudgedAt, 'reminder recorded'); S.reviews[tk.id].nudgedAt = Date.now() - 40 * 60000; writeFileSync(sf, JSON.stringify(S))
  wd(); const after = JSON.parse(readFileSync(bf, 'utf8')).tasks.find((x) => x.id === tk.id); assert.equal(after.status, 'done', 'accepted by the watchdog')
  assert.match(readFileSync(join(w.dir, 'log.jsonl'), 'utf8'), new RegExp(tk.id + ' accepted \\(no answer from the lead\\)')); assert.ok(!json(w.as(lead, 'ls')).some((m) => m.name === 'h4'), 'h4 ended')
})
await t('T229: the lead cannot start a helper on, or split, a task a member owns; --reason passes (logged); the member splits its own task with --helper', () => {
  const own = w.addMember('own', { role: 'implementer', model: 'sonnet' })
  const id = json(w.as(own, 'task', 'add', 'Own work')).id; assert.equal(w.as(own, 'task', 'take', id).status, 0)
  const refusal = new RegExp(id + ' is own.s: send it to them; members start their own helpers \\(team help helpers\\)')
  const lead1 = w.as(lead, 'start', 'lh1', 'x', '--helper', 'short', '--model', 'haiku', '--effort', 'low', '--task', id); assert.notEqual(lead1.status, 0); assert.match(lead1.stderr, refusal)
  const lead2 = w.as(lead, 'task', 'split', id, 'Part', '--helper'); assert.notEqual(lead2.status, 0); assert.match(lead2.stderr, refusal)
  const own1 = w.as(own, 'task', 'split', id, 'My part', '--helper', '--model', 'haiku', '--effort', 'low'); assert.equal(own1.status, 0, own1.stderr + own1.stdout)
  assert.equal(start(own, 'own2', '--task', id).status, 0, 'own start on own task still fine')
  const ok = w.as(lead, 'start', 'lh1', 'x', '--helper', 'short', '--model', 'haiku', '--effort', 'low', '--task', id, '--reason', 'member is stuck'); assert.equal(ok.status, 0, ok.stderr)
  assert.match(readFileSync(join(w.dir, 'log.jsonl'), 'utf8'), /lead started lh1 on .*own's: member is stuck/)
})
console.log('memberhelpers: ' + passed + ' tests passed')
