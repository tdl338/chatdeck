#!/usr/bin/env node
// T114: pre-trust folders Chatdeck creates, only with a "trust" policy; everything else still asks. Temp HOME, no real ~/.claude.json touched.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { rmSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const F = await import(pathToFileURL(join(bin, 'foldertrust.mjs')).href), P = await import(pathToFileURL(join(bin, 'policy.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const base = realpathSync(mkdtempSync(join(tmpdir(), 'ft-'))), home = join(base, 'app'), cj = join(base, 'claude.json')
mkdirSync(join(home, 'chatdeck-data'), { recursive: true })
function realWt(repo, name) { const p = join(repo, '.claude', 'worktrees', name); mkdirSync(p, { recursive: true }); mkdirSync(join(repo, '.git', 'worktrees', name), { recursive: true }); writeFileSync(join(p, '.git'), 'gitdir: ' + join(repo, '.git', 'worktrees', name) + '\n'); return realpathSync(p) }
const mk = (p, git = true) => { mkdirSync(p, { recursive: true }); if (git) writeFileSync(join(p, '.git'), 'gitdir: x\n'); return realpathSync(p) }
const wt = realWt(join(base, 'repo'), 'dev'), plain = mk(join(base, 'elsewhere', 'proj')), noGit = mk(join(base, 'repo', '.claude', 'worktrees', 'nogit'), false)
const clone = mk(join(tmpdir(), 'ft-clone-' + process.pid)), other = mk(join(tmpdir(), 'ft-other-' + process.pid))
const origins = { [clone]: 'https://github.com/Tdl338/chatdeck.git', [other]: 'git@github.com:someone-else/thing.git' }
const opts = { home, team: 'x', member: 'dev', claudeJson: cj, originOf: (d) => origins[d] || '', tmpRoots: [tmpdir()] }
const { rmSync: rm2 } = await import('node:fs')
const orig = { numStartups: 7, projects: { '/keep/me': { hasTrustDialogAccepted: false, allowedTools: ['a'] } }, oauth: { x: 1 } }
const write = () => writeFileSync(cj, JSON.stringify(orig, null, 2), { mode: 0o600 }), read = () => JSON.parse(readFileSync(cj, 'utf8'))
writeFileSync(join(home, 'chatdeck-data', 'config.json'), JSON.stringify({ trust_owners: ['tdl338'] }))
const pf = P.policyFile(home)
await t('without a trust policy nothing is trusted, even a member worktree', () => { write(); const r = F.autoTrust(wt, opts); assert.equal(r.trusted, false); assert.deepEqual(read(), orig) })
await t('team policy add trust: scoped to a team, expires, no path/branch; revocable; other teams not covered', () => {
  assert.throws(() => P.addPolicy(pf, { kind: 'trust', team: 'x', path: '/a/b' }), /no --path/); assert.throws(() => P.addPolicy(pf, { kind: 'trust' }), /no team/)
  const p = P.addPolicy(pf, { kind: 'trust', team: 'x', by: 'lead' }); assert.equal(p.kind, 'trust'); assert.equal(p.scope.team, 'x'); assert.ok(Date.parse(p.expires) > Date.now())
  assert.equal(F.trustPolicy(P.readPolicies(pf), 'y'), null); assert.equal(F.trustPolicy(P.readPolicies(pf), 'x').id, p.id)
  assert.equal(P.covers(P.readPolicies(pf), { kind: 'trust', target: wt }), null, 'the gate never relaxes it')
})
await t('with the policy: a member worktree and a scratchpad clone of the person\'s own repository are trusted; the rest of the file is kept; each is logged', () => {
  write(); const logs = []
  const a = F.autoTrust(wt, { ...opts, log: (x) => logs.push(x) }); assert.equal(a.result, 'set'); assert.match(a.reason, /member worktree/)
  const b = F.autoTrust(clone, { ...opts, log: (x) => logs.push(x) }); assert.equal(b.result, 'set'); assert.match(b.reason, /owned by Tdl338/)
  const j = read(); assert.equal(j.projects[wt].hasTrustDialogAccepted, true); assert.equal(j.projects[clone].hasTrustDialogAccepted, true)
  assert.deepEqual(j.projects['/keep/me'], orig.projects['/keep/me']); assert.equal(j.numStartups, 7); assert.deepEqual(j.oauth, { x: 1 }); assert.equal(statSync(cj).mode & 0o777, 0o600)
  assert.equal(logs.length, 2); assert.match(logs[0], /trusted .*dev.*member worktree.*policy P1/)
  const uses = P.usesOf(home).filter((u) => u.kind === 'trust'); assert.equal(uses.length, 2); assert.equal(uses[0].team, 'x'); assert.equal(uses[0].target, wt)
  assert.equal(F.autoTrust(wt, { ...opts, log: (x) => logs.push(x) }).result, 'already'); assert.equal(logs.length, 2, 'only a change is logged')
})
await t('other folders still ask: a plain folder, a worktree without .git, a clone of someone else\'s repository, an owner not listed', () => {
  write()
  for (const d of [plain, noGit, other]) { const r = F.autoTrust(d, opts); assert.equal(r.trusted, false, d); assert.match(r.why, /the person is asked/) }
  assert.equal(F.autoTrust(clone, { ...opts, originOf: () => 'https://github.com/tdl338evil/x.git' }).trusted, false)
  writeFileSync(join(home, 'chatdeck-data', 'config.json'), JSON.stringify({})); assert.equal(F.autoTrust(clone, opts).trusted, false, 'no trust_owners: no clone is trusted')
  assert.deepEqual(read(), orig)
})
await t('a missing or unreadable ~/.claude.json is left alone, and an expired or revoked policy trusts nothing', () => {
  const r1 = F.autoTrust(wt, { ...opts, claudeJson: join(base, 'nope.json') }); assert.equal(r1.trusted, false)
  writeFileSync(cj, '{broken'); assert.equal(F.autoTrust(wt, opts).trusted, false); assert.equal(readFileSync(cj, 'utf8'), '{broken')
  write(); P.revokePolicy(pf, 'P1', 'lead'); assert.equal(F.autoTrust(wt, opts).trusted, false); assert.deepEqual(read(), orig)
})
for (const d of [clone, other]) rmSync(d, { recursive: true, force: true })
await t('T141 the origin is anchored: a look-alike URL that merely contains github.com/<owner>/ is not the person\'s repository', () => {
  const O = (u) => F.githubOwnerOf(u)
  assert.equal(O('https://github.com/Tdl338/x.git'), 'Tdl338'); assert.equal(O('git@github.com:tdl338/x'), 'tdl338'); assert.equal(O('ssh://git@github.com/tdl338/x.git'), 'tdl338')
  for (const bad of ['https://evil.example/github.com/tdl338/x', 'https://evil.example/x?u=https://github.com/tdl338/x', 'http://github.com/tdl338/x', 'https://github.com.evil.io/tdl338/x', 'https://user@github.com/tdl338/x', 'file:///tmp/github.com/tdl338/x', '']) assert.equal(O(bad), null, bad)
  write(); P.addPolicy(pf, { kind: 'trust', team: 'x', by: 'lead' }); writeFileSync(join(home, 'chatdeck-data', 'config.json'), JSON.stringify({ trust_owners: ['tdl338'] }))
  assert.equal(F.autoTrust(clone, { ...opts, originOf: () => 'https://evil.example/github.com/tdl338/x' }).trusted, false); assert.deepEqual(read(), orig)
})
await t('T141 a worktree must be real: .git a file whose gitdir is <repo>/.git/worktrees/<name>; a .git folder, a gitdir elsewhere or a wrong name is not trusted', () => {
  assert.equal(F.isMemberWorktree(wt), true)
  const dirGit = join(base, 'r2', '.claude', 'worktrees', 'a'); mkdirSync(join(dirGit, '.git'), { recursive: true })
  const elsewhere = join(base, 'r3', '.claude', 'worktrees', 'b'); mkdirSync(elsewhere, { recursive: true }); mkdirSync(join(base, 'other', '.git', 'worktrees', 'b'), { recursive: true }); writeFileSync(join(elsewhere, '.git'), 'gitdir: ' + join(base, 'other', '.git', 'worktrees', 'b') + '\n')
  const wrongName = join(base, 'r4', '.claude', 'worktrees', 'c'); mkdirSync(wrongName, { recursive: true }); mkdirSync(join(base, 'r4', '.git', 'worktrees', 'zzz'), { recursive: true }); writeFileSync(join(wrongName, '.git'), 'gitdir: ' + join(base, 'r4', '.git', 'worktrees', 'zzz') + '\n')
  const missing = join(base, 'r5', '.claude', 'worktrees', 'd'); mkdirSync(missing, { recursive: true }); writeFileSync(join(missing, '.git'), 'gitdir: ' + join(base, 'r5', '.git', 'worktrees', 'd') + '\n')
  const junk = join(base, 'r6', '.claude', 'worktrees', 'e'); mkdirSync(junk, { recursive: true }); writeFileSync(join(junk, '.git'), 'not a pointer\n')
  for (const d of [dirGit, elsewhere, wrongName, missing, junk]) { assert.equal(F.isMemberWorktree(realpathSync(d)), false, d); write(); assert.equal(F.autoTrust(d, opts).trusted, false, d) }
  assert.deepEqual(read(), orig)
  const rel = join(base, 'r7', '.claude', 'worktrees', 'f'); mkdirSync(rel, { recursive: true }); mkdirSync(join(base, 'r7', '.git', 'worktrees', 'f'), { recursive: true }); writeFileSync(join(rel, '.git'), 'gitdir: ../../../.git/worktrees/f\n'); assert.equal(F.isMemberWorktree(realpathSync(rel)), true, 'a relative gitdir resolves too')
})
await t('T141 scratch roots are Claude\'s own area and the process temp folder, not all of /tmp or /var/folders', () => {
  assert.ok(!F.scratchRoots('/tmp').includes('/tmp') && !F.scratchRoots('/tmp/').includes('/tmp/')); const roots = F.scratchRoots(); assert.ok(roots.includes(tmpdir())); assert.ok(!roots.includes('/tmp') && !roots.includes('/private/tmp') && !roots.includes('/var/folders')); if (process.getuid) assert.ok(roots.includes('/private/tmp/claude-' + process.getuid()))
  write(); const o = { ...opts }; delete o.tmpRoots; const vt = mkdtempSync('/var/tmp/ft-out-'), outside = mk(join(vt, 'clone')); origins[outside] = 'https://github.com/tdl338/x.git'
  assert.equal(F.madeByChatdeck(outside, { owners: ['tdl338'], originOf: o.originOf }), null, 'a clone outside the scratch areas'); rm2(vt, { recursive: true, force: true })
})
await t('T141 the config is re-read before the rename: a change by another session is merged, not lost (3 tries, then it gives up and writes nothing)', () => {
  write(); let n = 0
  const r = F.markTrusted(cj, wt, { beforeRename: () => { if (n++ === 0) { const j = read(); j.projects['/other/session'] = { hasTrustDialogAccepted: true }; j.numStartups = 8; writeFileSync(cj, JSON.stringify(j, null, 2)) } } })
  assert.equal(r, 'set'); const j = read(); assert.equal(j.projects[wt].hasTrustDialogAccepted, true); assert.equal(j.projects['/other/session'].hasTrustDialogAccepted, true, 'their update is kept'); assert.equal(j.numStartups, 8); assert.equal(n, 2, 'merged again once')
  write(); let k = 0; const before = JSON.stringify(orig)
  const r2 = F.markTrusted(cj, plain, { beforeRename: () => { const j = read(); j.numStartups = 100 + k++; writeFileSync(cj, JSON.stringify(j, null, 2)) } })
  assert.match(r2, /kept changing/); assert.equal(k, 3); assert.equal(read().projects[plain], undefined, 'nothing of ours written'); assert.equal(read().numStartups, 102)
})
console.log('foldertrust: ' + passed + ' tests passed')
