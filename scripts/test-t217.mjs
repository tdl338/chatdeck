#!/usr/bin/env node
// T217: the three gaps T211 left. (1) git commit -F <file> is scanned against the release denylist; (2) a read-only task's owner may not write through
// shell redirection or tee; (3) team task take warns when the folder's HEAD does not contain installed.json's commit.
// Each guard has a mutation check: the guard's code is removed in a copy and the test must then fail.
import './lib-testenv.mjs'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, symlinkSync, existsSync, mkdtempSync, cpSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { makeWorld, makeRepo, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const G = await import(join(BIN, 'taskgate.mjs'))
const R = await import(join(BIN, 'gaterules.mjs'))
const json = (r) => { assert.equal(r.status, 0, r.stderr + r.stdout); return JSON.parse(r.stdout) }
const gate = (name, tool, ti, { cwd = w.home, lead = false } = {}) => G.runGate(['--team', w.teamId, '--name', name, ...(lead ? ['--reads-only'] : [])], { tool_name: tool, tool_input: ti, cwd }, { ...w.env }, cwd)

// ---- gap 1: git commit -F <file> -------------------------------------------------------------------------------------------------------
const home1 = join(w.home, 'r1'); mkdirSync(home1, { recursive: true })
const r1 = makeRepo({ ...w, home: home1 }, 'r1wt')
mkdirSync(join(r1.wt, 'mods', 'chatdeck'), { recursive: true }); writeFileSync(join(r1.wt, 'mods', 'chatdeck', 'mod.json'), '{}')
writeFileSync(join(w.app, 'chatdeck-data', 'release-denylist.txt'), '# test\nzorblaxcorp\n')
writeFileSync(join(r1.wt, 'new.txt'), 'fine\n'); r1.g(r1.wt, 'add', '-A')
const msgs = join(w.home, 'msgs'); mkdirSync(msgs, { recursive: true })
writeFileSync(join(msgs, 'bad.txt'), 'subject\n\nfor ZorblaxCorp only\n'); writeFileSync(join(msgs, 'good.txt'), 'subject\n\nall fine\n')
const lead = (cmd, cwd = r1.wt) => gate('lead', 'Bash', { command: cmd }, { cwd, lead: true })
await t('gap 1: commit -F / -F<file> / --file= / --file <file> with a denylist match is refused (place only); a clean file and stdin pass', () => {
  for (const c of ['git commit -F ' + join(msgs, 'bad.txt'), 'git commit -F' + join(msgs, 'bad.txt'), 'git commit --file=' + join(msgs, 'bad.txt'), 'git commit --file ' + join(msgs, 'bad.txt'), 'git commit -aF ' + join(msgs, 'bad.txt'), 'cd ' + r1.wt + ' && git commit -F ' + relative(r1.wt, join(msgs, 'bad.txt'))]) {
    const r = lead(c); assert.equal(r.code, 2, c); assert.match(r.err, /denylist line 2 matches in message file number 1 \(git commit -F\)/); assert.doesNotMatch(r.err, /zorblax/i)
  }
  assert.equal(lead('git commit -F ' + join(msgs, 'good.txt')).code, 0)
  assert.equal(lead('git commit -F - < ' + join(msgs, 'good.txt')).code, 0)
  assert.equal(lead('git commit -F ' + join(msgs, 'missing.txt')).code, 0) // git reports a missing file itself
  assert.deepEqual(R.commitCalls('git commit -F m.txt --file=n.txt -m x', '/a').map((c) => c.files), [['/a/m.txt', '/a/n.txt']])
  // another repository is not checked
  const other = makeRepo({ ...w, home: join(w.home, 'o') }, 'owt'); writeFileSync(join(other.wt, 'c.txt'), 'x\n'); other.g(other.wt, 'add', '-A')
  assert.equal(lead('git commit -F ' + join(msgs, 'bad.txt'), other.wt).code, 0)
})

// ---- gap 2: redirects in a read-only task ----------------------------------------------------------------------------------------------
w.addMember('reader')
process.env.TMPDIR = join(w.home, 'tmp'); mkdirSync(process.env.TMPDIR) // the gate lets a read-only task write to the temp folder: not the one these repositories are in
const out2 = join(w.dir, 'specs', 'review.md')
const tk = json(w.team('task', 'add', 'Review the gate', '--for', 'reader', '--read-only', '--output', out2))
{ const b = w.board(); const bt = b.tasks.find((x) => x.id === tk.id); bt.status = 'doing'; bt.owner = 'reader'; writeFileSync(join(w.dir, 'board.json'), JSON.stringify(b)) }
const ro = (c) => gate('reader', 'Bash', { command: c }, { cwd: r1.wt })
await t('gap 2: > / >> / &> / >| / tee to another file are refused in a read-only task; the output file, specs, /dev/null, fd moves, quoted > and < pass', () => {
  for (const c of ['echo hi > notes.txt', 'echo hi >notes.txt', 'cat a >> ' + join(r1.wt, 'a.txt'), 'ls &> out.log', 'echo x >| f', 'git log > log.txt', 'echo hi | tee notes.txt', 'echo hi | tee -a ' + join(r1.wt, 'a.txt'), 'echo "ok" && echo hi > /etc/x', 'cat <<EOF > f.txt\nhi\nEOF']) {
    const r = ro(c); assert.equal(r.code, 2, c); assert.match(r.err, new RegExp(tk.id + ' is read-only'))
  }
  for (const c of ['echo hi > ' + out2, 'echo hi >> ' + out2, 'echo hi | tee ' + out2, 'echo hi > ' + join(w.dir, 'specs', 'n.md'), 'ls > /dev/null 2>&1', 'git status 2>&1', 'echo x >&2', 'rg "a>b" .', "echo '>20'", 'cat < a.txt', 'git diff | head -5', 'echo hi | tee']) assert.equal(ro(c).code, 0, c)
  for (const c of ['cd ' + r1.wt + ' && echo x > a.txt', 'cd /nowhere/$X && echo x > ok.md']) assert.equal(ro(c).code, 2, c) // relative target after a cd
  assert.equal(ro('cd ' + join(w.dir, 'specs') + ' && echo x > n.md').code, 0)
  assert.equal(R.readOnlyRule('Bash', { command: 'echo > f' }, { output: '/x/o.md', cwd: '/w' }).kind, 'read-only')
  assert.equal(R.readOnlyRule('Bash', { command: 'echo > /x/o.md' }, { output: '/x/o.md', cwd: '/w' }), null)
})

// ---- gap 3: stale-base warning on team task take ---------------------------------------------------------------------------------------
await t('gap 3: task take warns (and still takes) when HEAD lacks installed.json\'s commit; no warning when it has it, or no installed.json', () => {
  const rep = makeRepo({ ...w, home: join(w.home, 'r3') }, 'r3wt')
  const old = rep.g(rep.wt, 'rev-parse', 'HEAD')
  rep.g(rep.wt, 'switch', '-q', '-c', 'installed-line'); writeFileSync(join(rep.wt, 'i.txt'), 'i\n'); rep.g(rep.wt, 'add', '-A'); rep.g(rep.wt, 'commit', '-q', '-m', 'installed')
  const inst = rep.g(rep.wt, 'rev-parse', 'HEAD')
  writeFileSync(join(w.app, 'chatdeck-data', 'installed.json'), JSON.stringify({ branch: 'installed-line', commit: inst }))
  const a = w.addMember('taker')
  const take = (cwd) => { const x = json(w.team('task', 'add', 'Job ' + Math.random(), '--for', 'taker')); const r = spawnSync('node', [join(BIN, 'team.mjs'), 'task', 'take', x.id, '--team', w.teamId], { encoding: 'utf8', cwd, env: { ...w.env, HC_TERMINAL_ID: a } }); const o = json(r); assert.equal(o.status, 'doing'); w.team('task', 'move', x.id, 'todo'); return o }
  const fresh = take(rep.wt); assert.equal(fresh.staleBase, undefined)
  rep.g(rep.wt, 'switch', '-q', '--detach', old)
  writeFileSync(join(w.dir, 'worktrees.json'), JSON.stringify({ taker: { path: rep.wt } })) // the member's worktree is found whatever folder its shell is in
  const stale = take(tmpdir()); assert.match(stale.staleBase, new RegExp('Stale base: HEAD \\w+ does not contain the installed commit ' + inst.slice(0, 9) + '.*git switch -c <branch> ' + inst.slice(0, 9)))
  rep.g(rep.wt, 'switch', '-q', 'installed-line'); writeFileSync(join(rep.wt, 'j.txt'), 'j\n'); rep.g(rep.wt, 'add', '-A'); rep.g(rep.wt, 'commit', '-q', '-m', 'ahead')
  assert.equal(take(rep.wt).staleBase, undefined) // ahead of the installed commit: fine
  writeFileSync(join(w.app, 'chatdeck-data', 'installed.json'), JSON.stringify({ commit: 'f'.repeat(40) })); rep.g(rep.wt, 'switch', '-q', '--detach', old)
  assert.equal(take(rep.wt).staleBase, undefined) // installed commit unknown to this repository
  rmSync(join(w.app, 'chatdeck-data', 'installed.json')); assert.equal(take(rep.wt).staleBase, undefined)
})

// ---- mutation checks: each guard removed in a copy of bin/, the matching test must fail --------------------------------------------------
if (!process.env.T217_MUTANT) {
  const mutate = (file, from, to, name) => {
    const d = mkdtempSync(join(tmpdir(), 't217mut-')); const here = import.meta.dirname
    cpSync(join(here, '..', 'mods'), join(d, 'mods'), { recursive: true }); cpSync(here, join(d, 'scripts'), { recursive: true })
    const f = join(d, 'mods', 'chatdeck', 'bin', file); const src = readFileSync(f, 'utf8'); assert.ok(src.includes(from), 'mutation target present: ' + name)
    writeFileSync(f, src.replace(from, to))
    const r = spawnSync('node', [join(d, 'scripts', 'test-t217.mjs')], { encoding: 'utf8', env: { ...process.env, T217_MUTANT: '1' } })
    rmSync(d, { recursive: true, force: true })
    assert.notEqual(r.status, 0, 'mutant survived: ' + name); assert.match(r.stdout, name.startsWith('gap 1') ? /FAIL gap 1/ : name.startsWith('gap 2') ? /FAIL gap 2/ : /FAIL gap 3/, name)
  }
  await t('mutation gap 1: without the message-file scan the test fails', () => mutate('taskgate.mjs', 'messageFiles: c.files || []', 'messageFiles: []', 'gap 1'))
  await t('mutation gap 2: without the redirect check the test fails', () => mutate('gaterules.mjs', "at === null || !okAt(target, at)) return deny('A redirect (>", "false) return deny('A redirect (>", 'gap 2'))
  await t('mutation gap 2b: without the tee check the test fails', () => mutate('gaterules.mjs', "if (bad) return deny('tee to '", "if (false) return deny('tee to '", 'gap 2'))
  await t('mutation gap 3: without the warning the test fails', () => mutate('team.mjs', '...(staleT ? { staleBase: staleT } : {}),', '', 'gap 3'))
}
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
