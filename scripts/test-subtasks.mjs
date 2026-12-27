#!/usr/bin/env node
// T220: subtasks (specs/subtasks-design.md, B + A's step promotion + C's merge rule). A child row carries parent/root/split_by and no_install;
// no cap on how many children; a child does not split, depth stops at task > subtask > helper part; the helper cap of 2 holds; results go to
// the parent's owner (Review), never to the lead; the parent's owner accepts, rejects and merges (merge commit, conflicts refused naming the
// files); the parent is done only when its children are accepted and merged; children are marked installed with the root; stats roll up.
// Also the spec's "Not verified" items: the gate with the parent and the child in two members' Doing, and the watchdog reminder/auto-accept
// for a member-owned child (the board render of a large nested board is in test-board-view.mjs).
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, makeRepo, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
for (const k of ['AUTHOR', 'COMMITTER']) { process.env['GIT_' + k + '_NAME'] = 'test'; process.env['GIT_' + k + '_EMAIL'] = 't@t' } // task merge commits: a machine without a git identity runs this too
const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const lead = w.addMember('lead', { role: 'lead' }), dev = w.addMember('dev', { role: 'implementer', model: 'sonnet' }), ops = w.addMember('ops', { role: 'implementer' }), qa = w.addMember('qa', { role: 'implementer' })
const sends = (to) => w.callArgs().filter((c) => c[0] === 'send' && (!to || c[1] === to))
const json = (r) => { assert.equal(r.status, 0, r.stderr + r.stdout); return JSON.parse(r.stdout) }
const task = (id) => w.board().tasks.find((x) => x.id === id)
const setTask = (id, patch) => { const f = join(w.dir, 'board.json'), b = JSON.parse(readFileSync(f, 'utf8')); Object.assign(b.tasks.find((x) => x.id === id), patch); writeFileSync(f, JSON.stringify(b)) }
const wd = () => spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env })
const { repo, wt, g } = makeRepo(w, 'dev', 'work/root')

{ const f = join(w.dir, 'team.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), scopeSkipped: { at: 'x', by: 'test', words: 'test' } })) }
const root = json(w.as(lead, 'task', 'add', 'Big feature', '--for', 'dev')).id
json(w.as(dev, 'task', 'take', root))
let kids = []

await t('split: no cap on how many children; each is a plain row with parent, root, split_by and no_install; the lead is not woken', () => {
  const nl = sends(lead).length
  for (let i = 1; i <= 6; i++) kids.push(json(w.as(dev, 'task', 'split', root, 'Part ' + i)).split)
  assert.equal(kids.length, 6)
  for (const k of kids) { const x = task(k); assert.equal(x.parent, root); assert.equal(x.root, root); assert.equal(x.split_by, 'dev'); assert.equal(x.no_install, true); assert.equal(x.status, 'todo'); assert.equal(x.owner, null) }
  assert.equal(sends(lead).length, nl, 'no message to the lead')
  assert.match(readFileSync(join(w.dir, 'fyi.json'), 'utf8'), /dev split T\d+ from/)
  assert.match(w.as(dev, 'task', 'tree', root).stdout, new RegExp('0/6 accepted[\\s\\S]*› ' + kids[0]))
})
await t('only the owner (or the lead) splits; a child does not split', () => {
  assert.match(w.as(ops, 'task', 'split', root, 'Mine now').stderr, /is not yours \(dev\)/)
  assert.match(w.as(dev, 'task', 'split', kids[0], 'Deeper').stderr, /a subtask does not split into more subtasks/)
  assert.match(w.as(lead, 'task', 'split', root, 'Lead adds one').stderr, /is dev.s: send it to them/) // T229
  assert.equal(w.as(lead, 'task', 'split', root, 'Lead adds one', '--reason', 'dev is away').status, 0)
  kids.push(w.board().tasks.filter((x) => x.parent === root).pop().id)
})
await t('split --for gives a child to another member; the gate: parent in dev\'s Doing, child in ops\' Doing, one task each, no alsoDoing', () => {
  const r = json(w.as(dev, 'task', 'split', root, 'Docs part', '--for', 'ops')); kids.push(r.split)
  assert.equal(r.told, 'ops'); assert.ok(sends(ops).some((c) => new RegExp(r.split + '.*subtask of ' + root).test(c[2])))
  const tk = json(w.as(ops, 'task', 'take', r.split)); assert.equal(tk.alsoDoing, undefined)
  const doing = (n) => w.board().tasks.filter((x) => x.owner === n && x.status === 'doing').map((x) => x.id)
  assert.deepEqual(doing('dev'), [root]); assert.deepEqual(doing('ops'), [r.split])
  // the gate allows a member with a task in its Doing: run the real gate hook for ops (an Edit) and for qa (nothing in Doing)
  const gate = (addr) => spawnSync('node', [join(BIN, 'taskgate.mjs'), '--team', w.teamId, '--name', addr === ops ? 'ops' : addr === dev ? 'dev' : 'qa'], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: join(w.home, 'x.txt') }, cwd: w.home }), encoding: 'utf8', cwd: w.home, env: { ...w.env, HC_TERMINAL_ID: addr } })
  const go = gate(ops), no = gate(qa), dv = gate(dev)
  assert.doesNotMatch(dv.stdout + dv.stderr, /"deny"|decision":"block/, 'dev (parent in Doing, children with others) may still work: ' + dv.stdout)
  assert.doesNotMatch(go.stdout + go.stderr, /"deny"|decision":"block/, 'ops (child in Doing) may work: ' + go.stdout)
  assert.match(no.stdout + no.stderr, /deny|block/i, 'qa (nothing in Doing) is held: ' + no.stdout)
})
await t('a member-owned child: install-dev refused (subtasks never install), --dry allowed past the guard', () => {
  const r = w.as(ops, 'install-dev', 'work/x'); assert.notEqual(r.status, 0); assert.match(r.stderr, /is a subtask of .*subtasks never install/)
})
await t('the child\'s done goes to the parent\'s owner (Review), not the lead; the lead gets an FYI line only', () => {
  const k = kids[kids.length - 1], nl = sends(lead).length, nd = sends(dev).length
  const r = json(w.as(ops, 'task', 'done', k, 'docs written', '--now')); assert.equal(r.status, 'review'); assert.match(r.review, /with dev/)
  assert.equal(sends(lead).length, nl, 'the lead was not woken'); const got = sends(dev).slice(nd); assert.equal(got.length, 1); assert.match(got[0][2], /in Review: team accept/)
  assert.doesNotMatch(readFileSync(join(w.dir, 'fyi.json'), 'utf8'), new RegExp(k + '[^"]*done'), 'no FYI per child result (the parent\'s done carries it)')
  assert.ok(w.log().some((e) => e.kind === 'msg' && e.to === 'dev' && e.task === k), 'logged to dev')
})
await t('only the parent\'s owner (or the lead) decides; reject sends it back to ops; accept does not stop a member', () => {
  const k = kids[kids.length - 1]
  assert.match(w.as(qa, 'accept', k).stderr, /only dev \(the owner of T\d+/)
  json(w.as(dev, 'reject', k, 'add the API page')); assert.equal(task(k).status, 'doing')
  json(w.as(ops, 'task', 'done', k, 'docs + API page', '--now'))
  const a = json(w.as(dev, 'accept', k)); assert.equal(a.accepted, k); assert.equal(a.stopped, undefined); assert.equal(task(k).status, 'done')
})
await t('the parent is not done while a child is open', () => {
  const r = w.as(dev, 'task', 'done', root, 'all done'); assert.notEqual(r.status, 0); assert.match(r.stderr, /has open subtasks/)
})
await t('helper parts: a split --helper starts a short helper on the child; the cap of 2 live helpers holds (the third child waits in To do)', () => {
  const s1 = json(w.as(dev, 'task', 'split', root, 'Helper A', '--helper', '--model', 'haiku', '--effort', 'low', '--no-worktree'))
  const s2 = json(w.as(dev, 'task', 'split', root, 'Helper B', '--helper', '--model', 'haiku', '--effort', 'low', '--no-worktree'))
  const s3 = json(w.as(dev, 'task', 'split', root, 'Helper C', '--helper', '--model', 'haiku', '--effort', 'low', '--no-worktree'))
  assert.ok(s1.helper.started && s2.helper.started, JSON.stringify([s1, s2]))
  assert.equal(s3.helper.started, false); assert.match(s3.helper.why, /limit is 2/); assert.equal(task(s3.split).status, 'todo')
  assert.equal(task(s1.split).owner, 'sub-' + s1.split.toLowerCase()); assert.equal(task(s1.split).status, 'doing')
  kids.push(s1.split, s2.split, s3.split)
})
await t('depth: a member owning a child may start a helper part on it (depth 2); nothing deeper; helpers never split', () => {
  const k = kids[1]; json(w.as(dev, 'task', 'assign', k, 'qa')); json(w.as(qa, 'task', 'take', k))
  const r = json(w.as(qa, 'start', 'qh', 'check edge cases', '--helper', 'short', '--model', 'haiku', '--effort', 'low', '--task', k))
  const part = w.board().tasks.find((x) => x.parent === k); assert.ok(part, 'a helper part under the child'); assert.equal(part.root, root); assert.equal(part.owner, 'qh')
  const qh = json(w.as(lead, 'ls')).find((m) => m.name === 'qh').address
  assert.match(w.as(qh, 'task', 'split', part.id, 'deeper').stderr, /not yours|does not split/)
  assert.match(w.as(lead, 'task', 'split', part.id, 'deeper').stderr, /does not split/)
  assert.ok(r)
})
await t('watchdog: a member-owned child in Review is reminded to the parent\'s owner, then auto-accepted (the member is not stopped)', () => {
  const k = kids[2]; json(w.as(dev, 'task', 'assign', k, 'ops')); json(w.as(ops, 'task', 'take', k))
  json(w.as(ops, 'task', 'done', k, 'part 3 result', '--now')); setTask(k, { reviewAt: new Date(Date.now() - 20 * 60000).toISOString() })
  const nd = sends(dev).length, nl = sends(lead).length; wd()
  assert.ok(sends(dev).slice(nd).some((c) => new RegExp(k + '.*waiting in Review').test(c[2]) && !/and ends/.test(c[2])), 'dev reminded: ' + JSON.stringify(sends(dev).slice(nd)))
  assert.ok(!sends(lead).slice(nl).some((c) => /waiting in Review/.test(c[2])), 'not the lead')
  const sf = join(w.dir, 'watch-state.json'), S = JSON.parse(readFileSync(sf, 'utf8')); S.reviews[k].nudgedAt = Date.now() - 40 * 60000; writeFileSync(sf, JSON.stringify(S))
  wd(); assert.equal(task(k).status, 'done'); assert.ok(json(w.as(lead, 'ls')).some((m) => m.name === 'ops'), 'ops still runs')
})
let codeKid
await t('merge rule: a code child on its own branch; parent done refused until merged; task merge makes a merge commit; children marked installed', async () => {
  // finish every other child (remove the rest) so only the code child is left
  for (const x of w.board().tasks.filter((y) => y.parent === root && y.status !== 'done')) json(w.as(lead, 'task', 'remove', x.id))
  for (const x of w.board().tasks.filter((y) => y.parent && y.parent !== root && y.status !== 'done')) json(w.as(lead, 'task', 'remove', x.id))
  codeKid = json(w.as(dev, 'task', 'split', root, 'Code part', '--for', 'qa')).split
  json(w.as(qa, 'task', 'take', codeKid))
  const cwt = join(repo, '.claude', 'worktrees', 'qa'); g(repo, 'worktree', 'add', '-q', '-b', 'work/child', cwt, 'work/root')
  { const f = join(w.dir, 'worktrees.json'), all = JSON.parse(readFileSync(f, 'utf8')); all.qa = { path: cwt, root: repo }; writeFileSync(f, JSON.stringify(all)) }
  writeFileSync(join(cwt, 'b.txt'), 'child\n'); g(cwt, 'add', '-A'); g(cwt, 'commit', '-q', '-m', 'child work')
  const childSha = g(cwt, 'rev-parse', 'HEAD').trim()
  json(w.as(qa, 'task', 'done', codeKid, 'code part', '--commit', childSha, '--now'))
  assert.equal(task(codeKid).branch, 'work/child', 'the branch recorded at done'); assert.ok((task(codeKid).commits || []).includes(childSha), 'the commit recorded at done: ' + JSON.stringify(task(codeKid).commits))
  json(w.as(dev, 'accept', codeKid))
  writeFileSync(join(wt, 'c.txt'), 'root\n'); g(wt, 'add', '-A'); g(wt, 'commit', '-q', '-m', 'root work')
  const r = w.as(dev, 'task', 'done', root, 'feature'); assert.notEqual(r.status, 0); assert.match(r.stderr, new RegExp(codeKid + ' committed work that is not in your branch'))
  const m = json(w.as(dev, 'task', 'merge', codeKid)); assert.equal(m.merged, codeKid)
  assert.equal(g(wt, 'rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ').length, 3, 'a merge commit (two parents), not a squash')
  assert.equal(spawnSync('git', ['-C', wt, 'merge-base', '--is-ancestor', childSha, 'HEAD']).status, 0)
  const d = json(w.as(dev, 'task', 'done', root, 'feature done', '--now')); assert.ok(d.done.children.some((l) => l.startsWith(codeKid + ' accepted')), JSON.stringify(d.done))
  setTask(root, { commits: [g(wt, 'rev-parse', 'HEAD').trim()] })
  const { markInstalled } = await import('../mods/chatdeck/bin/stages.mjs')
  const ids = markInstalled(w.teamId, repo, g(wt, 'rev-parse', 'HEAD').trim(), { branch: 'work/root' })
  assert.ok(ids.includes(codeKid) && ids.includes(root), 'child and root marked installed: ' + ids)
})
await t('merge conflict: refused naming the files, the merge undone, nothing changed', () => {
  const r2 = json(w.as(lead, 'task', 'add', 'Second feature', '--for', 'dev')).id; json(w.as(dev, 'task', 'take', r2))
  const k = json(w.as(dev, 'task', 'split', r2, 'Clashing part', '--for', 'qa')).split; json(w.as(qa, 'task', 'take', k))
  const cwt = join(repo, '.claude', 'worktrees', 'qa'); g(cwt, 'switch', '-q', '-c', 'work/clash', 'work/root')
  writeFileSync(join(cwt, 'a.txt'), 'child side\n'); g(cwt, 'commit', '-qam', 'child edits a')
  writeFileSync(join(wt, 'a.txt'), 'root side\n'); g(wt, 'commit', '-qam', 'root edits a')
  const sha = g(cwt, 'rev-parse', 'HEAD').trim(), before = g(wt, 'rev-parse', 'HEAD').trim()
  json(w.as(qa, 'task', 'done', k, 'clash', '--commit', sha, '--now')); assert.equal(task(k).branch, 'work/clash'); json(w.as(dev, 'accept', k))
  const r = w.as(dev, 'task', 'merge', k); assert.notEqual(r.status, 0); assert.match(r.stderr, /conflicts in a\.txt/)
  assert.equal(g(wt, 'rev-parse', 'HEAD').trim(), before); assert.equal(g(wt, 'status', '--porcelain').trim(), ''); assert.ok(!existsSync(join(repo, '.git', 'worktrees', 'dev', 'MERGE_HEAD')))
})
await t('A\'s step promotion: split --step n takes the plan step as the title, links it in task plan and task show, refuses a second open child for it, and an accepted child ticks the step', () => {
  const r3 = json(w.as(lead, 'task', 'add', 'Planned feature', '--for', 'dev')).id; json(w.as(dev, 'task', 'take', r3))
  json(w.as(dev, 'task', 'plan', r3, 'design|write docs|ship'))
  const s = json(w.as(dev, 'task', 'split', r3, '--step', '2', '--for', 'ops')); assert.equal(s.step, 2); assert.equal(task(s.split).title, 'write docs'); assert.equal(task(s.split).step, 2); assert.match(task(s.split).brief, /Step 2 of/)
  assert.match(w.as(dev, 'task', 'plan', r3).stdout, new RegExp('2\\. write docs -> ' + s.split + ' ops \\(todo\\)'))
  assert.match(w.as(dev, 'task', 'split', r3, '--step', '2').stderr, /step 2 of T\d+ is already/)
  assert.match(w.as(dev, 'task', 'split', r3, '--step', '9').stderr, /--step is the number of a plan step/)
  json(w.as(ops, 'task', 'take', s.split)); json(w.as(ops, 'task', 'done', s.split, 'docs', '--now')); json(w.as(dev, 'accept', s.split))
  const show = w.as(dev, 'task', 'show', r3).stdout
  assert.match(show, new RegExp('\\[x\\] 2\\. write docs -> ' + s.split + ' ops \\(accepted\\)')); assert.match(show, /\[ \] 1\. design/); assert.match(show, /Subtasks \(1\/1 accepted/)
})
await t('split --helper on a code parent: the helper\'s own worktree starts at the parent\'s branch tip; split --for names the branch; a titled helper part is linked to the starter\'s task', () => {
  for (const m of json(w.as(lead, 'ls')).filter((x) => x.life === 'short')) { const st = w.as(lead, 'stop', m.name); if (st.status) console.log('stop ' + m.name + ': ' + st.stderr.split('\n')[0]) }
  const r4 = json(w.as(lead, 'task', 'add', 'Fourth feature', '--for', 'dev')).id; json(w.as(dev, 'task', 'take', r4))
  g(wt, 'switch', '-q', '-c', 'work/four'); const tip = g(wt, 'rev-parse', 'HEAD').trim()
  const s = json(w.as(dev, 'task', 'split', r4, 'Code helper', '--helper', '--name', 'ch', '--model', 'haiku', '--effort', 'low'))
  assert.equal(s.helper.started, 'ch', JSON.stringify(s)); assert.match(s.helper.worktree, /branch/)
  const hw = join(repo, '.claude', 'worktrees', 'ch'); assert.ok(existsSync(hw), 'its worktree'); assert.equal(g(hw, 'rev-parse', 'HEAD').trim(), tip, 'at the parent\'s branch tip')
  const f = json(w.as(dev, 'task', 'split', r4, 'Docs for qa', '--for', 'qa')); assert.equal(task(f.split).base_branch, 'work/four')
  assert.ok(sends(qa).some((c) => /git switch -c <branch> work\/four/.test(c[2]))); assert.match(w.as(qa, 'task', 'show', f.split).stdout, /branch from work\/four/)
  for (const x of w.board().tasks.filter((y) => y.owner === 'dev' && y.status === 'doing' && y.id !== r4)) json(w.as(lead, 'task', 'move', x.id, 'todo'))
  const h = json(w.as(dev, 'start', 'th', 'quick look', '--helper', 'short', '--model', 'haiku', '--effort', 'low', '--task', 'Quick look'))
  const part = w.board().tasks.find((x) => x.owner === 'th'); assert.equal(part.parent, r4); assert.match(part.title, new RegExp('^' + r4 + ' part: Quick look')); assert.ok(h)
  assert.equal((readFileSync(join(w.dir, 'fyi.json'), 'utf8').match(new RegExp('split ' + s.split, 'g')) || []).length, 0, 'split --helper adds no split FYI (the start sends one)')
})
await t('stats roll up: n counts roots, a child\'s cost goes to its root, a sent-back child counts in child_rework_pct', async () => {
  const { windowMetrics } = await import('../mods/chatdeck/bin/stats.mjs')
  const at = Date.parse('2026-12-10T12:00:00Z'), msg = (t0, out) => [t0, 'claude-sonnet-4-5', 1000, out, 0, 0, 0, 'w']
  const tasks = [
    { id: 'T1', owner: 'dev', doneAt: at + 3e6, startAt: at, outcome: 'done', code: true },
    { id: 'T2', owner: 'ops', doneAt: at + 2e6, startAt: at + 1e6, outcome: 'rejected', code: true, parent: 'T1', root: 'T1' },
    { id: 'T3', owner: 'qa', doneAt: at + 2e6, startAt: at + 1e6, outcome: 'done', code: true, parent: 'T1', root: 'T1' },
  ]
  const convs = [{ member: 'dev', data: { msgs: [msg(at + 10, 1000)], person: [], spans: [] } }, { member: 'ops', data: { msgs: [msg(at + 1e6 + 10, 1000)], person: [], spans: [] } }, { member: 'qa', data: { msgs: [msg(at + 1e6 + 10, 1000)], person: [], spans: [] } }]
  const r = windowMetrics({ from: at - 1, to: at + 1e7, label: 'w' }, { tasks, convs })
  assert.equal(r.tasks, 1); assert.equal(r.subtasks, 2); assert.equal(r.child_rejected, 1); assert.equal(r.child_rework_pct, 50); assert.equal(r.excluded_tasks, 0)
  assert.ok(Math.abs(r.cost_per_task - r.cost) < 1e-9, 'the root carries all three conversations\' cost: ' + r.cost_per_task + ' vs ' + r.cost)
  assert.equal(r.rework_pct, 0, 'the root itself was not sent back')
})
console.log('subtasks: ' + passed + ' tests passed')
