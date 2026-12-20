#!/usr/bin/env node
// B3: a stopped member keeps its record and can be resumed by name, in its own conversation and worktree.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { makeWorld, makeRepo } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld()
const R = makeRepo(w, 'nudge-fix')
const lead = w.addMember('lead', { role: 'lead' })
const sid = '11111111-2222-3333-4444-555555555555'
const addr = w.addMember('nudge-fix', { cwd: R.wt, session: sid })
// the roster says who was started (formerMembers reads these from the log)
const fs = await import('node:fs')
fs.appendFileSync(join(w.dir, 'log.jsonl'), JSON.stringify({ t: '2026-12-11T00:00:00Z', kind: 'start', from: 'lead', to: 'nudge-fix', address: addr, role: 'implementer', model: 'sonnet', effort: 'medium', text: 'task' }) + '\n')
fs.writeFileSync(join(w.dir, 'board.json'), JSON.stringify({ nextId: 3, tasks: [{ id: 'T2', title: 'Fix nudges', status: 'doing', owner: 'nudge-fix', created: '2026-12-11T00:00:00Z', updated: '2026-12-11T00:00:00Z', history: [] }] }))

await t('team stop keeps an ended record (session, worktree, branch, tasks) taken before the kill', () => {
  const r = w.team('stop', 'nudge-fix'); assert.equal(r.status, 0, r.stderr)
  assert.ok(!w.terminal(addr), 'the terminal is gone')
  const e = JSON.parse(readFileSync(join(w.dir, 'ended.json'), 'utf8'))['nudge-fix']
  assert.equal(e.session, sid); assert.equal(e.cwd, R.wt); assert.equal(e.branch, 'work/nudge-fix'); assert.deepEqual(e.tasks, ['T2']); assert.equal(e.role, 'implementer')
  assert.equal(w.board().tasks[0].owner, 'nudge-fix'); assert.equal(w.board().tasks[0].status, 'doing')
})
await t('a bare team resume leaves a stopped member alone; a named one brings it back', () => {
  const dry = w.team('resume', '--dry'); assert.equal(dry.status, 0, dry.stderr); assert.deepEqual(JSON.parse(dry.stdout).would, [])
  const r = w.team('resume', 'nudge-fix'); assert.equal(r.status, 0, r.stderr)
  const j = JSON.parse(r.stdout); assert.equal(j.resumed.length, 1, r.stdout)
  const term = w.terminal(j.resumed[0].address)
  assert.equal(term.cwd, R.wt, 'in its own worktree')
  const i = term.argv.indexOf('--resume'); assert.ok(i > 0, 'claude --resume'); assert.equal(term.argv[i + 1], sid, 'its own conversation')
  assert.equal(term.labels['chatdeck.name'], 'nudge-fix'); assert.match(term.argv.at(-1), /You were stopped and are resumed/)
  assert.ok(JSON.parse(readFileSync(join(w.dir, 'ended.json'), 'utf8'))['nudge-fix'].resumedAt)
  assert.equal(w.board().tasks[0].owner, 'nudge-fix')
})
await t('assign to an ended member says how to resume it; task add --for resumes it (T68); a name never started is refused', () => {
  w.team('stop', 'nudge-fix')
  const a = w.team('task', 'assign', 'T2', 'nudge-fix'); assert.notEqual(a.status, 0); assert.match(a.stderr, /nudge-fix is stopped.*team resume nudge-fix/); assert.doesNotMatch(a.stderr, /no member named/)
  const r = w.team('task', 'add', 'More work', '--for', 'nudge-fix'); assert.equal(r.status, 0, r.stderr); assert.match(JSON.parse(r.stdout).note, /nudge-fix had ended, so it was resumed/)
  const none = w.team('task', 'add', 'x', '--for', 'ghost'); assert.match(none.stderr, /no member named ghost/)
  w.team('stop', 'nudge-fix')   // back to ended for the next test
})
await t('an old stop (no ended record) can still be resumed by name from the saved session file', () => {
  const fs2 = fs; fs2.rmSync(join(w.dir, 'ended.json'))
  fs2.mkdirSync(join(w.app, 'chatdeck-data', 'sessions'), { recursive: true })
  const last = w.log().filter((e) => e.kind === 'resume' || e.kind === 'start').pop().address
  fs2.writeFileSync(join(w.app, 'chatdeck-data', 'sessions', last + '.json'), JSON.stringify({ session_id: sid }))
  fs2.appendFileSync(join(w.dir, 'log.jsonl'), JSON.stringify({ t: '2026-12-11T01:00:00Z', kind: 'stop', from: 'lead', to: 'nudge-fix' }) + '\n')
  const r = w.team('resume', 'nudge-fix'); const j = JSON.parse(r.stdout); assert.equal(j.resumed.length, 1, r.stdout)
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
