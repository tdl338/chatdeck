#!/usr/bin/env node
// Files several programs change (bin/safefile.mjs): nothing is lost when they change one at once, one that can't be read is never saved over, a link stays a link;
// and every settings file shared by the teams goes through it. Also: snapshots and installs that could not be made are not taken for made.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync, lstatSync, statSync, readdirSync, chmodSync, realpathSync } from 'node:fs'
import { join, dirname, delimiter } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'cd-safefile-'))), home = join(tmp, 'app'), data = join(home, 'chatdeck-data'), BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
mkdirSync(data, { recursive: true }); process.env.HERDR_APP_HOME = home; process.env.CHATDECK_HEAL_DIR = join(data, 'heal'); process.env.CHATDECK_DEVELOPER = '1'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const load = (n) => import(pathToFileURL(join(BIN, n)).href), F = await load('safefile.mjs')
await t('six programs adding at once lose nothing, and no lock or temp file stays', async () => {
  const f = join(data, 'n.json'), code = 'const F = await import(' + JSON.stringify(pathToFileURL(join(BIN, 'safefile.mjs')).href) + '); for (let i = 0; i < 20; i++) F.changeFile(process.argv[1], [], (a) => { a.push(process.pid + "-" + i) })'
  const codes = await Promise.all(Array.from({ length: 6 }, () => new Promise((r) => spawn(process.execPath, ['--input-type=module', '-e', code, f], { stdio: 'inherit' }).on('exit', r)))); assert.deepEqual(codes, [0, 0, 0, 0, 0, 0])
  assert.equal(new Set(JSON.parse(readFileSync(f, 'utf8'))).size, 120); assert.deepEqual(readdirSync(data).filter((x) => /lock|tmp/.test(x)), [])
})
await t('a link stays a link, permissions stay, an older lock of a program that is gone is taken over', () => {
  const real = join(tmp, 'dot.json'), link = join(data, 'l.json'); writeFileSync(real, '{"a":1}', { mode: 0o640 }); chmodSync(real, 0o640); symlinkSync(real, link); writeFileSync(link + '.lock', '99999999 x')
  F.changeFile(link, {}, (o) => { o.b = 2 }); assert.ok(lstatSync(link).isSymbolicLink()); assert.deepEqual(JSON.parse(readFileSync(real, 'utf8')), { a: 1, b: 2 }); if (process.platform !== 'win32') assert.equal(statSync(real).mode & 0o777, 0o640)
  assert.equal(F.changeFile(link, {}, () => null), null); assert.throws(() => F.changeFile(link, [], () => 1), /doesn't hold/)
})
await t('every settings file shared by the teams: a damaged one is refused and stays as it was; a sound one is changed', async () => {
  const [D, Ru, P, L, W, H, St, A] = await Promise.all(['devmode.mjs', 'rules.mjs', 'policy.mjs', 'links.mjs', 'aw.mjs', 'heal.mjs', 'stats.mjs', 'autoapproveio.mjs'].map(load)), heal = (...a) => spawnSync(process.execPath, [join(BIN, 'heal.mjs'), ...a], { encoding: 'utf8', env: process.env })
  const cases = [
    ['config.json', () => D.setDeveloper(true)], ['rules.json', () => Ru.addRule(home, { scope: 'global', kind: 'brief', text: 'x' })], ['rules.json', () => Ru.removeRule(home, 'S1')], ['policy.json', () => P.addPolicy(P.policyFile(home), { kind: 'install', team: 'a', path: '/srv/x/y', by: 'me' })],
    ['links.json', () => L.addLink(home, 'a', 'b')], ['links.json', () => L.removeLink(home, 'a', 'b')], [join('aw', 'config.json'), () => W.saveConfig({ enabled: true })], [join('aw', 'projects.json'), () => W.setProject('team', 'a', 'Client')], [join('stats', 'a', 'markers.json'), () => St.addMarker('a', 'x')], [join('heal', 'config.json'), () => { const r = heal('set', 'max_live=1'); if (r.status) throw new Error(r.stdout) }],
  ]
  for (const [f, go] of cases) { const p = join(data, f), bad = '{"keep": "me",}'; mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, bad); assert.throws(go, /can't be read/, f); assert.equal(readFileSync(p, 'utf8'), bad, f); rmSync(p) }
  for (const [f, go] of cases) { go(); assert.ok(existsSync(join(data, f)) || /remove/.test(String(go)), f); JSON.parse(readFileSync(join(data, f), 'utf8')) }
  assert.equal(St.noteVersion('a', '1.0.0'), false); writeFileSync(join(data, 'stats', 'a', 'markers.json'), '{,'); assert.equal(St.noteVersion('a', '1.0.1'), false, 'the report is still made')
  // what a deleted team leaves behind
  L.addLink(home, 'a', 'b'); L.addLink(home, 'c', 'b'); Ru.addRule(home, { scope: 'team', team: 'a', kind: 'brief', text: 'only a' }); const p = P.addPolicy(P.policyFile(home), { kind: 'install', team: 'a', path: '/srv/x/z', by: 'me' }); A.setSwitch(home, { team: 'a', on: false })
  assert.equal(L.dropTeamLinks(home, 'a').length, 1); assert.deepEqual(L.linksOf(home, 'b'), ['c']); assert.equal(Ru.dropTeamRules(home, 'a').length, 1); assert.ok(P.revokeTeam(P.policyFile(home), 'a').includes(p.id)); assert.equal(P.stateOf(P.readPolicies(P.policyFile(home)).find((x) => x.id === p.id)), 'revoked'); assert.equal(A.dropTeamSwitch(home, 'a'), 'off'); assert.equal(A.switchState(home, 'a').on, true)
  assert.deepEqual(W.setProject('team', 'zz', ''), { cleared: false }); writeFileSync(P.usesFile(home), '{"policy":"P1"}\n{"pol'); assert.equal(P.usesOf(home).length, 1, 'a line cut short is skipped')
})
await t('auto-approval verdicts written while the log is trimmed all stay', async () => {
  const dir = join(data, 'teams', 'v'); mkdirSync(dir, { recursive: true }); const A = await load('autoapproveio.mjs'), f = A.logFile(home, 'v'), old = JSON.stringify({ t: '2020-01-01T00:00:00Z', verdict: 'approve' }) + '\n', now = JSON.stringify({ t: new Date().toISOString(), verdict: 'approve', pad: 'x'.repeat(300) }) + '\n'
  writeFileSync(f, old.repeat(50) + now.repeat(3000)); const code = 'const A = await import(' + JSON.stringify(pathToFileURL(join(BIN, 'autoapproveio.mjs')).href) + '); for (let i = 0; i < 12; i++) A.logVerdict(process.argv[1], { team: "v", member: "m" + process.pid + "-" + i, tool: "Bash", ti: { command: "ls" }, d: { verdict: "approve", tier: 1, rule: "r", reason: "" } })'
  await Promise.all(Array.from({ length: 4 }, () => new Promise((r) => spawn(process.execPath, ['--input-type=module', '-e', code, home], { stdio: 'inherit', env: process.env }).on('exit', r)))); assert.equal(readFileSync(f, 'utf8').split('\n').filter((l) => /"member"/.test(l)).length, 48); assert.ok(!/2020-01-01/.test(readFileSync(f, 'utf8')))
})
const git = (d, ...a) => { const r = spawnSync('git', ['-C', d, '-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }); if (r.status !== 0) throw new Error(a.join(' ') + ': ' + r.stderr); return r.stdout.trim() }
const repo = (n) => { const d = join(tmp, n); mkdirSync(d); git(d, 'init', '-q', '-b', 'main'); writeFileSync(join(d, 'code.js'), 'old\n'); writeFileSync(join(d, 'b.js'), 'old b\n'); git(d, 'add', '.'); git(d, 'commit', '-qm', 'x'); return d }
await t('a changed file git will not take: the others are saved, the snapshot says what it lacks, and restore --force touches nothing', async () => {
  const W = await load('wip.mjs'), d = repo('wip'), at = { team: 'a', task: 'T1' }; writeFileSync(join(d, 'b.js'), 'b one\n'); assert.equal(W.snapshot(d, at).n, 1)
  git(d, 'config', 'core.autocrlf', 'input'); git(d, 'config', 'core.safecrlf', 'true'); writeFileSync(join(d, 'code.js'), 'MY WORK\r\n'); writeFileSync(join(d, 'new.js'), 'n\n'); writeFileSync(join(d, 'b.js'), 'b two\n')
  const s = W.snapshot(d, at); assert.deepEqual(s.missed, ['code.js']); assert.match(git(d, 'show', s.sha + ':b.js'), /b two/); assert.match(W.lostNote(s), /code\.js/)
  const r = W.restore(d, { ...at, n: 1, force: true }); assert.equal(r.ok, false); assert.match(r.error, /code\.js/); assert.equal(readFileSync(join(d, 'code.js'), 'utf8'), 'MY WORK\r\n'); assert.equal(readFileSync(join(d, 'b.js'), 'utf8'), 'b two\n')
})
await t('git that can not read the folder is no clean folder; a restore over changed lines says where they clash', async () => {
  const W = await load('wip.mjs'), d = repo('wip2'), at = { team: 'a', task: 'T2' }; writeFileSync(join(d, 'code.js'), 'mine\n'); assert.equal(W.snapshot(d, at).n, 1); git(d, 'checkout', '-q', '--', '.'); assert.equal(W.isDirty(d), false)
  writeFileSync(join(d, 'code.js'), 'theirs\n'); git(d, 'commit', '-qam', 'y'); const r = W.restore(d, at); assert.equal(r.ok, true); assert.deepEqual(r.conflicts, ['code.js']); assert.match(readFileSync(join(d, 'code.js'), 'utf8'), /<<<<<<<[^]*mine/); assert.equal(git(d, 'diff', '--name-only', '--diff-filter=U'), '')
  writeFileSync(join(d, '.git', 'index'), 'broken'); assert.equal(W.isDirty(d), true); const s = W.snapshot(d, at); assert.equal(s.failed, true); assert.match(W.lostNote(s), /no snapshot/); assert.equal(W.isDirty(tmp), false, 'no repository, no work to lose')
})
await t('install-dev: a tar that is not there is a failure, not an empty tree', async () => {
  const I = await load('installdev.mjs'), d = repo('inst'), bin = join(tmp, 'nobin'); mkdirSync(bin); const g = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim(); symlinkSync(g, join(bin, 'git'))
  const was = process.env.PATH; process.env.PATH = bin; try { assert.throws(() => I.exportTree(d, 'main', join(tmp, 'out1', 't')), /tar failed/) } finally { process.env.PATH = was } I.exportTree(d, 'main', join(tmp, 'out2', 't')); assert.ok(existsSync(join(tmp, 'out2', 't', 'code.js')))
})
rmSync(tmp, { recursive: true, force: true })
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
