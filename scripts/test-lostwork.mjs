#!/usr/bin/env node
// Work, messages and choices that used to get lost or land in the wrong place: snapshots that left files out and restores that then deleted them, a
// member's folder removed under another, reports and FYIs whose send failed, a damaged log line, queued chat messages taken for double sends, and
// Coordination's panels acting on the team that was switched to.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, existsSync, mkdirSync, appendFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { makeWorld, makeRepo } from './lib-fakeherdr.mjs'
import { stubUi } from './lib-stubui.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const json = (r) => { assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout) }
const w = makeWorld(), R = makeRepo(w, 'dev'), { g, wt, repo } = R
const WIP = await import('../mods/chatdeck/bin/wip.mjs'), K = await import('../mods/chatdeck/bin/teamkit.mjs')
let n = 0; const opts = () => ({ team: w.teamId, task: 'T' + ++n, member: 'dev' })
const clean = () => { g(wt, 'reset', '-q', '--hard'); g(wt, 'clean', '-fdq') }, at = (...p) => join(wt, ...p), text = (...p) => readFileSync(at(...p), 'utf8')

await t('a new file that was git added is in the snapshot, also when it is the only change', () => {
  const o = opts(); writeFileSync(at('new.js'), 'staged\n'); g(wt, 'add', 'new.js'); const index = g(wt, 'ls-files', '-s')
  const s = WIP.snapshot(wt, o); assert.equal(s.n, 1, JSON.stringify(s)); assert.equal(g(wt, 'show', s.sha + ':new.js'), 'staged'); assert.equal(g(wt, 'ls-files', '-s'), index, 'the index is untouched')
  writeFileSync(at('a.txt'), 'later\n'); const r = WIP.restore(wt, { ...o, n: 1, force: true }); assert.equal(r.ok, true, r.error); assert.equal(text('new.js'), 'staged\n'); assert.equal(text('a.txt'), 'one\n'); clean()
})
await t('restore --force never removes a file the snapshot left out, staged or not, and names it', () => {
  const o = opts(); writeFileSync(at('a.txt'), 'two\n'); WIP.snapshot(wt, o)
  writeFileSync(at('a.txt'), 'three\n'); writeFileSync(at('small.txt'), 's\n'); mkdirSync(at('d', 'e'), { recursive: true }); writeFileSync(at('d', 'e', 'x.txt'), 'x\n')
  writeFileSync(at('big.db'), Buffer.alloc(6e6)); writeFileSync(at('big2.db'), Buffer.alloc(6e6)); g(wt, 'add', 'big2.db')
  const r = WIP.restore(wt, { ...o, n: 1, force: true }); assert.equal(r.ok, true, r.error); assert.equal(text('a.txt'), 'two\n')
  assert.ok(existsSync(at('big.db')) && existsSync(at('big2.db'))); assert.match(r.note, /big\.db/); assert.match(r.note, /big2\.db/)
  assert.ok(!existsSync(at('small.txt')) && !existsSync(at('d')), 'what is in the snapshot is put away'); assert.equal(g(wt, 'show', 'refs/chatdeck/wip/chatdeck/' + o.task + '/' + r.snapshotBefore + ':d/e/x.txt'), 'x')
  // Again, with the same content: the snapshot is not made a second time, and the big files still stay.
  writeFileSync(at('a.txt'), 'three\n'); assert.equal(WIP.restore(wt, { ...o, n: 1, force: true }).ok, true); assert.ok(existsSync(at('big.db')) && existsSync(at('big2.db'))); clean()
})
await t('text that isn\'t UTF-8 comes back byte for byte, new and edited', () => {
  const latin = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]), o = opts(); writeFileSync(at('m.txt'), latin); g(wt, 'add', 'm.txt'); g(wt, 'commit', '-qm', 'latin')
  const more = Buffer.concat([latin, latin]); writeFileSync(at('m.txt'), more); writeFileSync(at('n.txt'), latin); WIP.snapshot(wt, o); clean()
  const r = WIP.restore(wt, o); assert.equal(r.ok, true, r.error); assert.deepEqual(readFileSync(at('m.txt')), more); assert.deepEqual(readFileSync(at('n.txt')), latin); clean()
})
await t('a member working in a folder inside the repository: changes above it are saved and put back too', () => {
  const o = opts(), sub = at('sub'); mkdirSync(sub, { recursive: true }); writeFileSync(join(sub, 's.txt'), 's\n'); writeFileSync(at('root-new.txt'), 'r\n'); writeFileSync(at('a.txt'), 'edited\n')
  WIP.snapshot(sub, o); clean(); mkdirSync(sub, { recursive: true }); const r = WIP.restore(sub, o); assert.equal(r.ok, true, r.error)
  assert.equal(text('a.txt'), 'edited\n'); assert.equal(text('root-new.txt'), 'r\n'); assert.equal(text('sub', 's.txt'), 's\n'); clean()
})
await t('one damaged log line hides only itself, and the entry after a cut-off line is kept', () => {
  K.appendLog('chatdeck', { kind: 'msg', text: 'a' }); appendFileSync(join(w.dir, 'log.jsonl'), '{"t":"cut of'); K.appendLog('chatdeck', { kind: 'msg', text: 'b' })
  assert.deepEqual(K.readLog('chatdeck').map((e) => e.text), ['a', 'b']); assert.match(w.team('log').stdout, /a[\s\S]*b/); rmSync(join(w.dir, 'log.jsonl'))
})
await t('team worktrees --remove refuses a folder another live member works in, and commits on no branch', () => {
  const f = join(w.dir, 'worktrees.json'), fresh = w.addMember('fresh', { cwd: wt }); writeFileSync(f, JSON.stringify({ dev: { path: wt, root: repo }, fresh: { path: wt, root: repo, sharedWith: 'dev' } }))
  let r = w.team('worktrees', '--remove', 'dev'); assert.equal(r.status, 1); assert.match(r.stderr, /fresh works in this folder too/); assert.ok(existsSync(wt))
  const s = w.state(); s.terminals = s.terminals.filter((x) => x.address !== fresh); w.writeState(s)
  const loose = join(repo, '.claude', 'worktrees', 'loose'); g(repo, 'worktree', 'add', '-q', '--detach', loose, 'main'); writeFileSync(join(loose, 'z.txt'), 'z'); g(loose, 'add', '-A'); g(loose, 'commit', '-qm', 'z')
  writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), loose: { path: loose, root: repo } }))
  r = w.team('worktrees', '--remove', 'loose'); assert.equal(r.status, 1); assert.match(r.stderr, /1 commit in .* on no branch/); assert.ok(existsSync(loose))
  g(loose, 'switch', '-qc', 'work/loose'); json(w.team('worktrees', '--remove', 'loose')); assert.ok(!existsSync(loose))
  json(w.team('worktrees', '--remove', 'dev')); assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')), {}, 'nobody is left pointing at a folder that is gone')
})
const lead = w.addMember('lead', { role: 'lead' }), dev = w.addMember('dev'), noSend = (a, ...args) => w.run({ ...w.env, HC_TERMINAL_ID: a, FAKE_HC_FAIL: 'send' }, ...args)
await t('a report the lead can\'t be handed is kept, and the member is told it isn\'t delivered', () => {
  const r = json(noSend(dev, 'report', 'I am blocked: which db?')); assert.equal(r.sent, 'queued'); assert.match(r.note, /NOT delivered yet/); assert.match(K.heldReportsOf('chatdeck')[0].envelope, /which db/)
  K.addTask('chatdeck', { title: 'job', owner: 'dev' }, 'lead'); K.changeTask('chatdeck', 'T1', { status: 'doing' }, 'dev', 'taken')
  const d = json(noSend(dev, 'task', 'done', 'T1', 'all built', '--now')); assert.match(d.reported, /NOT delivered yet/); assert.equal(K.heldReportsOf('chatdeck').length, 2)
  json(w.as(dev, 'report', 'I am blocked: again?')); assert.equal(K.heldReportsOf('chatdeck').length, 0, 'they go with the next one that gets through')
})
await t('FYIs waiting for a member are kept when the send fails, with and without --now', () => {
  K.addFyi('chatdeck', { to: 'dev', from: 'lead', text: 'the port changed' })
  assert.equal(noSend(lead, 'send', 'dev', 'hello there', '--no-task').status, 1); assert.equal(K.fyisOf('chatdeck').length, 1)
  assert.equal(noSend(lead, 'send', 'dev', 'hello there', '--now').status, 1); assert.equal(K.fyisOf('chatdeck').length, 1)
  json(w.as(lead, 'send', 'dev', 'hello there', '--no-task')); assert.equal(K.fyisOf('chatdeck').length, 0)
})

const ui = await stubUi(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), shared = {}, sent = []; let fail = false
ui.host.set({ shared, setShared: (k, v) => { shared[k] = v }, appHome: () => w.app, home: () => w.home, checking: () => false, run() {}, layout: () => null, terminals: () => [{ address: 't1', state: 'live', status: 'idle', labels: {} }], panes: () => [], readTextFile: async (p) => readFileSync(p, 'utf8'),
  exec: async (c, a) => { if (c === 'hc' && a[0] === 'send') { if (fail) return { code: 1, stdout: '', stderr: 'terminal is busy' }; sent.push(a[3]) } return { code: 0, stdout: '{}', stderr: '' } }, hc: async () => ({ code: 0, stdout: '', stderr: '' }) })
const C = await ui.load('common.js'), { Chat } = await ui.load('chat.js'), { Coord } = await ui.load('coord.js'), q = () => (shared['chatdeck.queue'] || {}).t1 || []
const cx = { notify() {}, spawn: (f) => f(cx), sleep, timer: { every() {}, after() {} } }; C.useCx({ spawn: (f) => f({ sleep }) })
await t('a queued message goes out when its turn comes, however fast; a double click is still one message', async () => {
  C.sendMessage('t1', '/cost'); await sleep(50); C.sendMessage('t1', 'fix the login'); C.sendMessage('t1', 'fix the login'); assert.equal(q().length, 1)
  for (let i = 0; i < 40 && sent.length < 2; i++) { await sleep(50); C.dispatchQueues() }
  assert.deepEqual(sent, ['/cost', 'fix the login']); assert.equal(q().length, 0)
})
await t('"Send now" right after a failed send sends it', async () => {
  for (let i = 0; i < 40 && C.sendingOf('t1'); i++) await sleep(50)
  fail = true; C.sendMessage('t1', 'deploy it'); for (let i = 0; i < 40 && !q().length; i++) await sleep(50)
  fail = false; const v = Object.create(Chat.prototype); Object.assign(v, { addr: 't1', p: {} }); v.status = () => 'idle'; v.queueOp('now', q()[0].id, cx)
  for (let i = 0; i < 40 && sent.length < 3; i++) await sleep(50); assert.equal(sent[2], 'deploy it')
})
await t('switching team closes the panels and drops the choices made for the other team', async () => {
  const v = Object.create(Coord.prototype); Object.assign(v, { teams: [{ id: 'alpha' }, { id: 'beta' }] }); shared['chatdeck.team'] = 'alpha'; v.followTeam()
  Object.assign(v, { panel: 'more', confirmDel: true, perms: { file: '/w/alpha' }, permSel: new Set(['Bash(rm:*)']), links: { linked: [{ id: 'zeta' }] }, qPick: { Q2: new Set([1]) }, answering: 'Q2', pair: ['lead', 'dev'], taskFor: 'dev' })
  v.followTeam(); assert.equal(v.panel, 'more', 'the same team keeps them')
  shared['chatdeck.team'] = 'beta'; v.followTeam()
  assert.deepEqual([v.panel, v.confirmDel, v.perms, v.permSel.size, v.links, v.qPick, v.answering, v.pair, v.taskFor], [null, false, null, 0, null, {}, null, null, null])
})
console.log('lost work: ' + passed + ' tests passed')
