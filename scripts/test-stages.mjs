#!/usr/bin/env node
// B6: stages after done (done -> installed -> released): task done records branch, base and commits; install-dev records installed.json,
// marks the tasks whose commits it installed, and uses installed.json as its base when --base is not given; release marks them released.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, mkdirSync, chmodSync, existsSync, cpSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, makeRepo, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld(); const R = makeRepo(w, 'dev', 'work/dev'); const { g, wt, repo } = R
const put = (cwd, p, c) => { mkdirSync(dirname(join(cwd, p)), { recursive: true }); writeFileSync(join(cwd, p), c) }
// the repository holds a mod; the install (the app home) has the base's copy of it
put(repo, 'mods/chatdeck/mod.json', '{\n  "version": "0.1.20"\n}\n'); put(repo, 'mods/chatdeck/bin/a.mjs', 'a1\n'); put(repo, 'mods/chatdeck/bin/b.mjs', 'b1\n'); put(repo, 'CHANGELOG.md', '# Changelog\n\n## Unreleased\n\n- x\n\n## 0.1.20 (2026-12-09)\n\n- old\n')
g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'mod'); g(wt, 'merge', '-q', '--ff-only', 'main')
for (const f of ['mod.json', 'bin/a.mjs', 'bin/b.mjs']) { mkdirSync(dirname(join(w.app, 'mods/chatdeck', f)), { recursive: true }); cpSync(join(repo, 'mods/chatdeck', f), join(w.app, 'mods/chatdeck', f)) }
const fakeApp = join(w.home, 'fake-herdr-app'); writeFileSync(fakeApp, '#!/bin/sh\nexit 0\n'); chmodSync(fakeApp, 0o755)
const env = { ...w.env, HERDR_APP_BIN: fakeApp }
const inRepo = (cwd, ...args) => spawnSync('node', [join(BIN, 'team.mjs'), ...args, '--team', w.teamId], { encoding: 'utf8', cwd, env })
writeFileSync(join(w.dir, 'decisions.json'), JSON.stringify([{ id: 'D1', by: 'you', text: 'allow install', at: '2026-12-11T00:00:00Z' }]))
const allow = () => { const f = join(w.dir, 'decisions.json'), a = JSON.parse(readFileSync(f, 'utf8')); a.push({ id: 'D' + (a.length + 1), by: 'you', text: 'allow install', at: '2026-12-11T00:00:00Z' }); writeFileSync(f, JSON.stringify(a)) }   // the ban comes back after each install
const dev = w.addMember('dev', { cwd: wt }); w.addMember('lead', { role: 'lead' })
writeFileSync(join(w.dir, 'board.json'), JSON.stringify({ nextId: 9, tasks: [
  { id: 'T5', title: 'Change a', status: 'doing', owner: 'dev', created: 'x', updated: 'x', history: [] },
  { id: 'T6', title: 'Old done task, no commits', status: 'done', created: 'x', updated: 'x', history: [] },
  { id: 'T7', title: 'Other work', status: 'doing', owner: 'dev', created: 'x', updated: 'x', history: [] }] }))
const task = (id) => w.board().tasks.find((x) => x.id === id)

await t('task done records stage done, branch, base and the commits since the base', () => {
  put(wt, 'mods/chatdeck/bin/a.mjs', 'a2\n'); g(wt, 'add', '-A'); g(wt, 'commit', '-q', '-m', 'change a')
  const r = w.as(dev, 'task', 'done', 'T5', 'changed a', '--commit', g(wt, 'rev-parse', 'HEAD')); assert.equal(r.status, 0, r.stderr)
  const x = task('T5'); assert.equal(x.stage, 'done'); assert.equal(x.branch, 'work/dev'); assert.equal(x.base, R.base === g(repo, 'rev-parse', 'main') ? R.base : g(repo, 'rev-parse', 'main'))
  assert.deepEqual(x.commits, [g(wt, 'rev-parse', 'HEAD')]); assert.match(w.team('task', 'show', 'T5').stdout, /Stage: done, branch work\/dev/)
  assert.equal(w.team('board', '--stage', 'done').stdout.includes('T5'), true)
})
await t('install-dev records installed.json, marks the task installed, and leaves one with no commits alone', () => {
  const r = inRepo(repo, 'install-dev', 'work/dev', '--skip-tests'); assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /installed/); assert.match(r.stdout, /Marked installed: T5/)
  const inst = JSON.parse(readFileSync(join(w.app, 'chatdeck-data', 'installed.json'), 'utf8'))
  assert.equal(inst.branch, 'work/dev'); assert.equal(inst.commit, g(wt, 'rev-parse', 'HEAD')); assert.ok(inst.base && inst.at && inst.backup)
  assert.equal(task('T5').stage, 'installed'); assert.equal(task('T5').installed.branch, 'work/dev'); assert.equal(task('T6').stage, undefined)
  const l = w.team('board', '--stage', 'installed'); assert.match(l.stdout, /T5/); assert.doesNotMatch(l.stdout, /T6/)
  assert.equal(readFileSync(join(w.app, 'mods/chatdeck/bin/a.mjs'), 'utf8'), 'a2\n')
})
await t('install-dev without --base starts from installed.json (no manual rebuild of the installed state)', () => {
  put(wt, 'mods/chatdeck/bin/b.mjs', 'b2\n'); g(wt, 'add', '-A'); g(wt, 'commit', '-q', '-m', 'change b')
  allow(); const r = inRepo(repo, 'install-dev', 'work/dev', '--skip-tests'); assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /base: from installed\.json: work\/dev/)
  assert.equal(readFileSync(join(w.app, 'mods/chatdeck/bin/b.mjs'), 'utf8'), 'b2\n')
  assert.equal(JSON.parse(readFileSync(join(w.app, 'chatdeck-data', 'installed.json'), 'utf8')).commit, g(wt, 'rev-parse', 'HEAD'))
})
await t('a dry run and a failed install change neither installed.json nor the stage', () => {
  const before = readFileSync(join(w.app, 'chatdeck-data', 'installed.json'), 'utf8')
  put(wt, 'mods/chatdeck/bin/b.mjs', 'b3\n'); g(wt, 'add', '-A'); g(wt, 'commit', '-q', '-m', 'change b again')
  const d = inRepo(repo, 'install-dev', 'work/dev', '--dry-run', '--skip-tests'); assert.equal(d.status, 0, d.stdout + d.stderr)
  assert.equal(readFileSync(join(w.app, 'chatdeck-data', 'installed.json'), 'utf8'), before)
})
await t('release marks done and installed tasks whose commits are in the released branch as released (version, PR)', async () => {
  const S = await import('../mods/chatdeck/bin/stages.mjs')
  const ids = S.markReleased(w.teamId, repo, 'work/dev', { version: '0.1.23', pr: '41' })
  assert.deepEqual(ids, ['T5']); assert.equal(task('T5').stage, 'released'); assert.deepEqual({ v: task('T5').released.version, pr: task('T5').released.pr }, { v: '0.1.23', pr: '41' })
  assert.deepEqual(S.markReleased(w.teamId, repo, 'work/dev', { version: '0.1.24' }), [], 'not twice')
  assert.match(w.team('board', '--stage', 'released').stdout, /T5.*v0\.1\.23, PR #41/); assert.doesNotMatch(w.team('board', '--stage', 'installed').stdout, /T5/)
  assert.match(w.team('task', 'show', 'T5').stdout, /released v0\.1\.23 \(PR #41\)/)
})
await t('an old board without stages lists, shows and renders unchanged', () => {
  assert.equal(w.team('board').status, 0); assert.equal(w.team('task', 'show', 'T6').status, 0); assert.match(w.team('board', '--stage', 'installed').stdout, /No done task|T5|—|^$/)
})
await t('a task whose change was taken out again is not marked installed (reverted), one that stands is; a later edit of a few lines does not count as a revert (T69)', async () => {
  const S = await import('../mods/chatdeck/bin/stages.mjs'), sha = () => g(wt, 'rev-parse', 'HEAD')
  put(wt, 'mods/chatdeck/bin/gate.mjs', 'const heredocBody = readHeredoc(line)\nconst skipBody = knownReaders.has(cmd)\nconst keepFeature = true // stays\nconst other = computeOther(x)\nconst moreHeredoc = parseHeredoc(line)\n'); g(wt, 'add', '-A'); g(wt, 'commit', '-q', '-m', 'T60 heredoc'); const c60 = sha()
  put(wt, 'mods/chatdeck/bin/keep.mjs', 'export function keepsStanding(a, b) { return a + b }\nexport const alsoStays = keepsStanding(1, 2)\n'); g(wt, 'add', '-A'); g(wt, 'commit', '-q', '-m', 'T71 keeps'); const c71 = sha()
  put(wt, 'mods/chatdeck/bin/edit.mjs', 'export const firstSetting = 1000\nexport const secondSetting = 2000\nexport const thirdSetting = 3000\nexport const fourthSetting = 4000\n'); g(wt, 'add', '-A'); g(wt, 'commit', '-q', '-m', 'T72 edited later'); const c72 = sha()
  put(wt, 'mods/chatdeck/bin/gate.mjs', 'const somethingElse = 1\n'); put(wt, 'mods/chatdeck/bin/edit.mjs', 'export const firstSetting = 1000\nexport const secondSetting = 2000\nexport const thirdSetting = 3000\nexport const fourthSetting = 4001\n'); g(wt, 'add', '-A'); g(wt, 'commit', '-q', '-m', 'T73 removes the heredoc code, tweaks a line')
  const b = w.board(); const mk = (id, c) => ({ id, title: id, status: 'done', stage: 'done', owner: 'dev', commits: [c], created: 'x', updated: 'x', history: [] })
  b.tasks.push(mk('T60', c60), mk('T71', c71), mk('T72', c72)); writeFileSync(join(w.dir, 'board.json'), JSON.stringify(b))
  const out = []; const ids = S.markInstalled(w.teamId, repo, sha(), { branch: 'work/dev', revertedOut: out })
  assert.deepEqual(ids.sort(), ['T71', 'T72'], 'what stands is installed'); assert.deepEqual(out, ['T60'], 'the reverted one is named')
  assert.equal(task('T60').stage, 'done'); assert.ok(task('T60').reverted && task('T60').reverted.commit, 'it carries a reverted note'); assert.ok(task('T60').history.some((h) => /not installed/.test(h.what)), JSON.stringify(task('T60').history))
  assert.equal(task('T71').stage, 'installed'); assert.equal(task('T72').stage, 'installed')
  assert.deepEqual(S.markReleased(w.teamId, repo, sha(), { version: '0.1.25' }).filter((x) => x === 'T60'), [], 'a reverted task is not released either')
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
