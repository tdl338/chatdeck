#!/usr/bin/env node
// R1 end to end: `team release` run as a real process in a temp repository (a local bare origin, a stub gh that logs its calls, a temp Chatdeck home).
// "approve release A14" opens push, pr and release for the ONE run that carries a task of request A14; "spent release A14" then closes it;
// a second release, or one that carries only another request's work, is refused before anything goes out.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, chmodSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'relapp-'))), app = join(tmp, 'app'), data = join(app, 'chatdeck-data'), tdir = join(data, 'teams', 'chatdeck')
mkdirSync(tdir, { recursive: true }); mkdirSync(join(tmp, 'stub'))
writeFileSync(join(data, 'release-denylist.txt'), 'foo-client\n'); writeFileSync(join(data, 'config.json'), JSON.stringify({ release_authors: ['t@t'] }))
writeFileSync(join(tdir, 'team.json'), JSON.stringify({ id: 'chatdeck', name: 'chatdeck' }))
const ghlog = join(tmp, 'gh.log')
writeFileSync(join(tmp, 'stub', 'gh'), `#!/bin/sh\necho "$@" >> "${ghlog}"\ncase "$1 $2" in "pr view") case "$*" in *mergeCommit*) echo aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa; exit 0;; esac; echo none >&2; exit 1;; "pr create") echo https://github.com/o/r/pull/12;; esac\nexit 0\n`); chmodSync(join(tmp, 'stub', 'gh'), 0o755)
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_COMMITTER_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_EMAIL: 't@t' })
const sh = (cwd, ...a) => { const r = spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }); if (r.status) throw new Error('git ' + a.join(' ') + ': ' + r.stderr); return r.stdout.trim() }
const write = (p, c) => { mkdirSync(dirname(join(repo, p)), { recursive: true }); writeFileSync(join(repo, p), c) }
const origin = join(tmp, 'origin.git'), repo = join(tmp, 'repo')
spawnSync('git', ['init', '-q', '--bare', '-b', 'main', origin]); mkdirSync(repo); sh(repo, 'init', '-q', '-b', 'main')
write('mods/chatdeck/mod.json', '{\n  "version": "0.1.20"\n}\n'); write('CHANGELOG.md', '# Changelog\n\n## Unreleased\n\n- a thing\n\n## 0.1.20 (2026-12-09)\n\n- old\n')
sh(repo, 'add', '-A'); sh(repo, 'commit', '-qm', 'base'); sh(repo, 'remote', 'add', 'origin', origin); sh(repo, 'push', '-q', 'origin', 'main'); sh(repo, 'fetch', '-q'); sh(repo, 'switch', '-qc', 'feat/x')
write('a.txt', 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-qm', 'work of A14'); const c14 = sh(repo, 'rev-parse', 'HEAD')
const decisions = [], board = { tasks: [{ id: 'T1', title: 'a14 work', status: 'done', request: 'A14', owner: 'm', commits: [c14], done: { commit: c14 } }, { id: 'T2', title: 'a15 work', status: 'done', request: 'A15', owner: 'm', commits: ['0'.repeat(40)] }] }
const save = () => { writeFileSync(join(tdir, 'decisions.json'), JSON.stringify(decisions)); writeFileSync(join(tdir, 'board.json'), JSON.stringify(board)) }
const decide = (text) => { decisions.splice(0, decisions.length, ...JSON.parse(readFileSync(join(tdir, 'decisions.json'), 'utf8'))); decisions.push({ id: 'D' + (decisions.length + 1), by: 'person', text, at: new Date().toISOString() }); save() }
const env = { ...process.env, HERDR_APP_HOME: app, CHATDECK_TEAM: 'chatdeck', CHATDECK_NAME: 'rel-test', PATH: join(tmp, 'stub') + ':' + process.env.PATH, GIT_AUTHOR_NAME: 't', GIT_COMMITTER_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_EMAIL: 't@t' }
for (const k of Object.keys(env)) if (/^HC_/.test(k)) delete env[k]
const release = (v) => spawnSync('node', [join(bin, 'team.mjs'), 'release', v, '--team', 'chatdeck'], { cwd: repo, env, encoding: 'utf8', timeout: 120000 })
const calls = () => existsSync(ghlog) ? readFileSync(ghlog, 'utf8') : ''
const originBranches = () => sh(origin, 'branch', '--list').replace(/\s+/g, ' ')
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
save()
await t('without an approval nothing goes out', () => {
  const r = release('0.1.21'); assert.notEqual(r.status, 0); assert.match(r.stdout + r.stderr, /needs the person's permission/); assert.equal(calls(), ''); assert.doesNotMatch(originBranches(), /feat\/x/)
})
await t("another request's approval does not open this release", () => {
  decide('approve release A15 -- Q99'); const r = release('0.1.21'); assert.notEqual(r.status, 0); assert.match(r.stdout + r.stderr, /needs the person's permission/); assert.equal(calls(), ''); assert.doesNotMatch(originBranches(), /feat\/x/)
})
await t('approve release A14: the run pushes, opens the PR, merges and releases', () => {
  decide('approve release A14 -- Q15'); const r = release('0.1.21'); assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(originBranches(), /feat\/x/); assert.match(calls(), /pr create/); assert.match(calls(), /pr merge/); assert.match(calls(), /release create v0\.1\.21/)
})
await t('the run spent it: the spent line is written, logged, and A15 stays pending', () => {
  const d = JSON.parse(readFileSync(join(tdir, 'decisions.json'), 'utf8')); assert.ok(d.some((x) => /^spent release A14 /.test(x.text)))
  assert.ok(readFileSync(join(tdir, 'log.jsonl'), 'utf8').split('\n').some((l) => /release approval of A14 spent/.test(l)))
  assert.ok(d.some((x) => /^approve release A15/.test(x.text)) && !d.some((x) => /^spent release A15/.test(x.text)))
})
await t('a second release (new work of A14, version 0.1.22) is refused and sends nothing', () => {
  const before = calls(); write('b.txt', 'b\n'); write('CHANGELOG.md', readFileSync(join(repo, 'CHANGELOG.md'), 'utf8').replace('## Unreleased\n', '## Unreleased\n\n- more\n')); sh(repo, 'add', '-A'); sh(repo, 'commit', '-qm', 'more')
  const c = sh(repo, 'rev-parse', 'HEAD'); board.tasks = JSON.parse(readFileSync(join(tdir, 'board.json'), 'utf8')).tasks; board.tasks.push({ id: 'T3', title: 'more a14', status: 'done', request: 'A14', owner: 'm', commits: [c], done: { commit: c } }); writeFileSync(join(tdir, 'board.json'), JSON.stringify(board))
  const r = release('0.1.22'); assert.notEqual(r.status, 0); assert.match(r.stdout + r.stderr, /needs the person's permission/); assert.equal(calls(), before)
})
console.log('release approval: ' + passed + ' tests passed')
