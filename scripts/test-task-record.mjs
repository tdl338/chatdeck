#!/usr/bin/env node
// Tests for the structured task record (spec stream A, A1): fields, flags, --help, title limit, show and edit,
// the stored id counter (no id reused after a removal), and an old board.json loading unchanged.
// Every run uses a temp HERDR_APP_HOME, never the real team folder.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, chmodSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const TEAM = join(root, 'team.mjs')
// The real folder is the OS user's home, not $HOME (a harness may point $HOME elsewhere).
const REAL_APP = resolve(userInfo().homedir, '.config', 'herdr-app')
// Guard: this suite never runs against the real Chatdeck folder (it would write its tasks and messages there).
if (process.env.HERDR_APP_HOME && resolve(process.env.HERDR_APP_HOME) === REAL_APP) throw new Error('refusing to run: HERDR_APP_HOME is the real ' + REAL_APP)
// The session's team variables (CHATDECK_*, HC_*, HERDR_*) would make team.mjs act as a member of the real team: drop them.
for (const k of Object.keys(process.env)) if (/^(CHATDECK|HC|HERDR)_/.test(k)) delete process.env[k]
const home = mkdtempSync(join(tmpdir(), 'task-record-'))
const app = join(home, '.config', 'herdr-app')
if (resolve(app) === REAL_APP || !resolve(app).startsWith(resolve(tmpdir()))) throw new Error('refusing to run: the test folder is not a temp folder: ' + app)
process.env.HERDR_APP_HOME = app
// A fake hc first on PATH: it logs what team.mjs asks of Herdr and sends nothing, so no message reaches a live member.
const fakeBin = join(home, 'bin'); mkdirSync(fakeBin, { recursive: true })
const hcLog = join(home, 'hc-calls.log')
// The fake answers the roster (the lead t1 and the member docs t9) and logs every call; it never reaches a terminal.
const member = { address: 't9', name: 'tt-docs', state: 'live', status: 'idle', labels: { team: 'chatdeck', role: 'writer', 'chatdeck.name': 'docs', 'chatdeck.gate': '1' } }
const lead = { address: 't1', name: 'tt-lead', state: 'live', status: 'idle', labels: { team: 'chatdeck', role: 'lead', 'chatdeck.name': 'lead' } }
const hcScript = '#!/bin/sh\necho "$@" >> "' + hcLog + '"\ncase "$1" in\n  ls) echo \'{"terminals":' + JSON.stringify([lead, member]).replace(/'/g, '') + '}\' ;;\n  get) case "$2" in t1) echo \'' + JSON.stringify(lead).replace(/'/g, '') + '\' ;; *) echo \'' + JSON.stringify(member).replace(/'/g, '') + '\' ;; esac ;;\n  *) echo \'{}\' ;;\nesac\n'
writeFileSync(join(fakeBin, 'hc'), hcScript); chmodSync(join(fakeBin, 'hc'), 0o755)
process.env.CHATDECK_FAKE_HC = '1' // T153: this test has its own fake hc
process.env.PATH = fakeBin + ':' + (process.env.PATH || '')
const hcCalls = () => existsSync(hcLog) ? readFileSync(hcLog, 'utf8').split('\n').filter(Boolean) : []
const team = 'chatdeck'
const dir = join(app, 'chatdeck-data', 'teams', team)
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, 'team.json'), JSON.stringify({ id: team, name: 'Test team', goal: 'test', cwd: home, started: '2026-12-11T00:00:00Z' }))
// An old board: the shape of today's board.json (no nextId, no structured fields), with T42 removed earlier.
const oldBoard = { tasks: [
  { id: 'T40', title: 'Old task', notes: 'n', status: 'done', owner: null, after: null, rank: 2, created: '2026-12-01T00:00:00Z', updated: '2026-12-02T00:00:00Z', history: [{ t: '2026-12-01T00:00:00Z', by: 'lead', what: 'added' }] },
  { id: 'T41', title: 'Doing one', notes: '', status: 'doing', owner: 'alpha', after: 'T40', created: '2026-12-03T00:00:00Z', updated: '2026-12-03T00:00:00Z', history: [] },
] }
writeFileSync(join(dir, 'board.json'), JSON.stringify(oldBoard, null, 2))
writeFileSync(join(dir, 'log.jsonl'), JSON.stringify({ t: '2026-12-04T00:00:00Z', kind: 'task', from: 'lead', to: 'board', text: 'T42 removed: gone', task: 'T42' }) + '\n')
// Runs from the temp folder (not a git repository), so the evidence is the same wherever the suite runs.
const runTeam = (...args) => spawnSync('node', [TEAM, ...args], { encoding: 'utf8', cwd: home, env: { ...process.env, HERDR_APP_HOME: app, PATH: process.env.PATH } })
// The same, as a member: HC_TERMINAL_ID names the terminal the fake hc returns for t9 (docs).
const runAs = (who, ...args) => spawnSync('node', [TEAM, ...args], { encoding: 'utf8', cwd: home, env: { ...process.env, HERDR_APP_HOME: app, PATH: process.env.PATH, HC_TERMINAL_ID: who } })
const board = () => JSON.parse(readFileSync(join(dir, 'board.json'), 'utf8'))
const T = await import(pathToFileURL(join(root, 'teamkit.mjs')).href)

let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

await t('an old board loads and lists unchanged', () => {
  const b = T.boardOf(team)
  assert.equal(b.tasks.length, 2)
  const r = runTeam('board', '--team', team)
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /T41  Doing one  \[alpha\]  \(after T40\)/)
  const s = runTeam('task', 'show', 'T41', '--team', team)
  assert.equal(s.status, 0, s.stderr)
  assert.match(s.stdout, /^T41  Doing one  \[doing\]  owner alpha  after T40/)
})

await t('a new task gets the next id and the stored counter, and optional fields stay absent unless given', () => {
  const rec = T.addTask(team, { title: 'Plain', owner: null }, 'lead')
  assert.equal(rec.id, 'T43')
  assert.ok(!('brief' in rec) && !('done_when' in rec) && !('spec' in rec) && !('request' in rec) && !('context' in rec))
  assert.equal(board().nextId, 44)
})

await t('ids are never reused: remove the highest, add again, the new id is higher', () => {
  const r = runTeam('task', 'remove', 'T43', '--team', team)
  assert.equal(r.status, 0, r.stderr)
  const again = T.addTask(team, { title: 'After removal' }, 'lead')
  assert.equal(again.id, 'T44')
  assert.equal(board().nextId, 45)
})

await t('ids are not reused when the counter is missing and the top task was removed (log names it)', () => {
  // The team's own remove writes a log line that names T44; the counter is then dropped, as an old board has none.
  assert.equal(runTeam('task', 'remove', 'T44', '--team', team).status, 0)
  const b = board(); delete b.nextId; writeFileSync(join(dir, 'board.json'), JSON.stringify(b))
  const rec = T.addTask(team, { title: 'Counter rebuilt' }, 'lead')
  assert.equal(rec.id, 'T45', 'T44 was removed, so the rebuilt counter must not hand it out again')
})

await t('--help anywhere prints help and creates nothing', () => {
  const before = board().tasks.length
  const r = runTeam('task', 'add', 'Some title', '--help', '--team', team)
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /team task add/)
  assert.equal(board().tasks.length, before)
  assert.ok(!board().tasks.some((x) => /--help/.test(x.title)))
})

await t('titles over 80 characters are refused on the CLI, with a hint to use --brief', () => {
  const before = board().tasks.length
  const r = runTeam('task', 'add', 'x'.repeat(81), '--team', team)
  assert.notEqual(r.status, 0)
  assert.match(r.stdout + r.stderr, /80/)
  assert.match(r.stdout + r.stderr, /--brief/)
  assert.equal(board().tasks.length, before)
})

await t('an 80-character title is accepted; an internal creator cuts a longer one and keeps the full text in brief', () => {
  const ok = runTeam('task', 'add', 'y'.repeat(80), '--team', team)
  assert.equal(ok.status, 0, ok.stderr)
  const long = 'Please check the watchdog nudge logic and the back-off timing across every member, then report which branch fixes it ' + 'z'.repeat(20)
  const rec = T.addTask(team, { title: long, owner: null }, 'lead')
  assert.ok(rec.title.length <= 80, rec.title)
  assert.ok(rec.title.endsWith('…'))
  assert.equal(rec.brief, long)
})

await t('A4: asks get A<n>; tasks link with --request; an unknown ask is refused; board --request shows progress', () => {
  const a = runTeam('request', 'add', 'Make the task board show the whole plan', '--team', team)
  assert.equal(a.status, 0, a.stderr)
  const ask = JSON.parse(a.stdout)
  assert.equal(ask.id, 'A1')
  const bad = runTeam('task', 'add', 'Linked to nothing', '--request', 'A9', '--team', team)
  assert.notEqual(bad.status, 0)
  assert.match(bad.stdout + bad.stderr, /no ask A9/)
  const ok = runTeam('task', 'add', 'Linked', '--request', 'A1', '--team', team)
  assert.equal(ok.status, 0, ok.stderr)
  const shown = runTeam('board', '--request', 'A1', '--team', team)
  assert.equal(shown.status, 0, shown.stderr)
  assert.match(shown.stdout, /^A1  Make the task board show the whole plan/)
  assert.match(shown.stdout, /Linked  \[todo\]/)
  const list = runTeam('request', 'list', '--team', team).stdout
  assert.match(list, /A1  Make the task board show the whole plan\n\s+1 task: todo 1/)
  // asks.json is separate from the R<n> requests of team send --expect
  assert.ok(existsSync(join(dir, 'asks.json')))
  assert.ok(!existsSync(join(dir, 'requests.json')) || !readFileSync(join(dir, 'requests.json'), 'utf8').includes('Make the task board'))
})

await t('--brief, --done-when (a|b|c with a command item), --spec and --request are stored and shown', () => {
  assert.equal(runTeam('spec', 'add', 'task-tracking', '--team', team).status, 0)
  const r = runTeam('task', 'add', 'Structured', '--brief', 'Long text '.repeat(20), '--done-when', 'npm test|node scripts/x.mjs', '--spec', 'task-tracking', '--request', 'A1', '--team', team)
  assert.equal(r.status, 0, r.stderr)
  const rec = JSON.parse(r.stdout)
  assert.equal(rec.done_when.length, 2)
  assert.equal(rec.done_when[1], 'node scripts/x.mjs')
  assert.equal(rec.spec, join(dir, 'specs', 'task-tracking.md'))
  assert.equal(rec.request, 'A1')
  const s = runTeam('task', 'show', rec.id, '--team', team).stdout
  assert.match(s, /Brief: Long text/)
  assert.match(s, /\[ \] node scripts\/x\.mjs/)
  assert.match(s, /Spec: .*task-tracking\.md/)
  assert.match(s, /request A1/)
})

await t('task edit changes only the given fields and refuses an over-long title', () => {
  const id = board().tasks.at(-1).id
  const r = runTeam('task', 'edit', id, '--done-when', 'one|two', '--team', team)
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(board().tasks.find((x) => x.id === id).done_when, ['one', 'two'])
  assert.equal(board().tasks.find((x) => x.id === id).spec, join(dir, 'specs', 'task-tracking.md'))
  const bad = runTeam('task', 'edit', id, '--title', 'q'.repeat(81), '--team', team)
  assert.notEqual(bad.status, 0)
  assert.notEqual(board().tasks.find((x) => x.id === id).title, 'q'.repeat(81))
})

await t('an unknown flag is still refused and not made part of a title', () => {
  const before = board().tasks.length
  const r = runTeam('task', 'add', 'Oops', '--bogus', 'x', '--team', team)
  assert.notEqual(r.status, 0)
  assert.equal(board().tasks.length, before)
})

await t('task done stores done{summary, commit, files, tests, unverified, risks}; history has a short line, result keeps the text', () => {
  const id = T.addTask(team, { title: 'To finish', owner: 'docs' }, 'lead').id
  const r = runAs('t9', 'task', 'done', id, 'Implemented it', '--commit', 'abc1234', '--files', 'a.mjs, b.mjs', '--tests', 'node scripts/test-x.mjs: 5 passed', '--unverified', 'live UI', '--risks', 'gate path', '--team', team)
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const t = board().tasks.find((x) => x.id === id)
  assert.equal(t.result, 'Implemented it')
  assert.deepEqual(t.done, { summary: 'Implemented it', commit: 'abc1234', files: ['a.mjs', 'b.mjs'], tests: 'node scripts/test-x.mjs: 5 passed', unverified: 'live UI', risks: 'gate path' })
  assert.match(t.history.at(-1).what, /^done: Implemented it$/)
  const s = runTeam('task', 'show', id, '--team', team).stdout
  assert.match(s, /commit: abc1234/)
  assert.match(s, /tests: node scripts\/test-x\.mjs: 5 passed/)
  // The lead's report is in the log (held while the lead is idle, sent with the next batch): it must carry the five fixed lines.
  const reportTo = readFileSync(join(dir, 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((x) => x.kind === 'msg' && x.to === 'lead' && x.task === id)
  assert.ok(reportTo, 'the lead has a report for ' + id)
  for (const line of ['Commit: abc1234', 'Files: a.mjs, b.mjs', 'Tests: node scripts/test-x.mjs: 5 passed', 'Unverified: live UI', 'Risks: gate path'])
    assert.ok(reportTo.text.includes(line), 'the lead report lacks the fixed line: ' + line)
})

await t('--context: a missing file is refused; an existing file is stored with its path', () => {
  const f = join(home, 'notes.txt'); writeFileSync(f, 'one\ntwo\nthree\n')
  assert.notEqual(runTeam('task', 'add', 'Ctx missing', '--context', join(home, 'nope.txt'), '--team', team).status, 0)
  const ok = runTeam('task', 'add', 'Ctx found', '--context', f + ':2-3', '--team', team)
  assert.equal(ok.status, 0, ok.stderr + ok.stdout)
  const t = board().tasks.find((x) => x.id === JSON.parse(ok.stdout).id)
  assert.equal(t.context.length, 1)
  assert.equal(t.context[0].path, f)
})

await t('task done refuses an unknown flag and records nothing', () => {
  const id = T.addTask(team, { title: 'Stray flag', owner: 'task-record' }, 'lead').id
  const r = runTeam('task', 'done', id, 'x', '--bogus', '--team', team)
  assert.notEqual(r.status, 0)
  assert.equal(board().tasks.find((x) => x.id === id).status, 'todo')
})

await t('team verify counts the tests stated at done as checks: no missing-tests alarm, unverified and risks shown as flags', () => {
  const id = T.addTask(team, { title: 'Verify me', owner: 'task-record' }, 'lead').id
  assert.equal(runTeam('task', 'done', id, 'Did it', '--tests', 'npm test: 12 pass', '--unverified', 'the UI', '--risks', 'none', '--team', team).status, 0)
  const v = runTeam('verify', id, '--team', team)
  assert.equal(v.status, 0, v.stdout + v.stderr)
  assert.match(v.stdout, /stated  npm test: 12 pass/)
  assert.match(v.stdout, /warn  not verified: the UI/)
  assert.match(v.stdout, /warn  risk: none/)
  assert.doesNotMatch(v.stdout, /HIGH|no checks/)
})

await t('team verify still fails a task that stated no tests and has no git evidence', () => {
  const id = T.addTask(team, { title: 'No tests', owner: 'task-record' }, 'lead').id
  assert.equal(runTeam('task', 'done', id, 'Did it', '--team', team).status, 0)
  const v = runTeam('verify', id, '--team', team)
  assert.notEqual(v.status, 0)
  assert.match(v.stdout, /HIGH  the task carries no git evidence/)
})

await t('A5: a task that comes after one not done cannot be taken; after done it can', () => {
  const first = T.addTask(team, { title: 'First', owner: null }, 'lead').id
  const second = T.addTask(team, { title: 'Second', owner: null, after: first }, 'lead').id
  const r = runTeam('task', 'take', second, '--team', team)
  assert.notEqual(r.status, 0)
  assert.match(r.stdout + r.stderr, new RegExp('comes after ' + first + ', which is not done'))
  assert.equal(runTeam('task', 'done', first, 'ok', '--team', team).status, 0)
  assert.equal(runTeam('task', 'take', second, '--team', team).status, 0)
})

await t('A5: task next does not offer a task whose after is not done; once the blocker is done, it does', () => {
  const blocker = T.addTask(team, { title: 'Blocker work', owner: 'docs' }, 'lead').id
  const blocked = T.addTask(team, { title: 'Blocked work', owner: 'docs', after: blocker }, 'lead').id
  const first = runAs('t9', 'task', 'next', '--team', team)
  assert.equal(first.status, 0, first.stderr + first.stdout)
  assert.match(first.stdout, new RegExp('"id": "' + blocker + '"'), 'the blocker is offered first')
  assert.doesNotMatch(first.stdout + first.stderr, new RegExp('\\b' + blocked + '\\b'), 'next offered ' + blocked + ' before ' + blocker + ' is done')
  T.changeTask(team, blocker, { status: 'done' }, 'lead', 'done for the test')
  const second = runAs('t9', 'task', 'next', '--team', team)
  assert.equal(second.status, 0, second.stderr + second.stdout)
  assert.match(second.stdout, new RegExp('"id": "' + blocked + '"'), 'after the blocker is done, next offers ' + blocked)
  T.changeTask(team, blocked, { status: 'done' }, 'lead', 'done for the test')
})

await t('A2: team spec add copies a file into the team folder; --spec takes a name, refuses a temp path, accepts a real path', () => {
  const src = join(home, 'draft.md'); writeFileSync(src, '# Draft\n\nBody\n')
  const add = runTeam('spec', 'add', 'draft-spec', '--from', src, '--team', team)
  assert.equal(add.status, 0, add.stderr + add.stdout)
  assert.ok(existsSync(join(dir, 'specs', 'draft-spec.md')))
  assert.equal(runTeam('spec', 'add', 'draft-spec', '--from', src, '--team', team).status, 1, 'an existing spec is not replaced without --force')
  assert.equal(runTeam('spec', 'add', 'Bad name!', '--team', team).status, 1)
  const list = runTeam('spec', 'list', '--team', team).stdout
  assert.match(list, /draft-spec/)
  const byName = runTeam('task', 'add', 'Uses a spec name', '--spec', 'draft-spec', '--team', team)
  assert.equal(byName.status, 0, byName.stderr)
  assert.equal(JSON.parse(byName.stdout).spec, join(dir, 'specs', 'draft-spec.md'))
  const tmpPath = runTeam('task', 'add', 'Temp spec', '--spec', src, '--team', team)
  assert.notEqual(tmpPath.status, 0)
  assert.match(tmpPath.stdout + tmpPath.stderr, /temp folder[\s\S]*team spec add/)
  // A real (non-temp) path that exists wherever the suite runs: the repo's README is not one when the suite runs in install-dev's export, which sits in a temp folder.
  const real = runTeam('task', 'add', 'Repo spec', '--spec', process.execPath, '--team', team)
  assert.equal(real.status, 0, real.stderr + real.stdout)
  const missing = runTeam('task', 'add', 'Missing spec', '--spec', 'no-such-spec', '--team', team)
  assert.notEqual(missing.status, 0)
  assert.match(missing.stdout + missing.stderr, /team spec add no-such-spec/)
})

await t('A3: a message to a member with a task in Doing goes into that task notes; --no-task and --fyi do not', () => {
  const id = T.addTask(team, { title: 'Docs work', owner: 'docs' }, 'lead').id
  T.changeTask(team, id, { status: 'doing' }, 'lead', 'set for the test')
  const sent0 = hcCalls().filter((x) => /^send /.test(x)).length
  const r = runTeam('send', 'docs', 'Also check the install path', '--direct', '--team', team)
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const notes = board().tasks.find((x) => x.id === id).notes
  assert.match(notes, /from you\] Also check the install path/)
  assert.ok(hcCalls().filter((x) => /^send /.test(x)).length > sent0, 'the message itself still goes to the member')
  assert.equal(runTeam('send', 'docs', 'Only information', '--direct', '--no-task', '--team', team).status, 0)
  assert.equal(runTeam('send', 'docs', 'FYI only', '--fyi', '--team', team).status, 0)
  assert.doesNotMatch(board().tasks.find((x) => x.id === id).notes, /Only information|FYI only/)
})

await t('appendTaskNote adds a stamped line and keeps the earlier notes', () => {
  const id = T.addTask(team, { title: 'Notes', owner: 'docs', notes: 'first' }, 'lead').id
  T.appendTaskNote(team, id, { from: 'lead', text: 'second', at: '2026-12-11T09:05:00Z' })
  assert.equal(board().tasks.find((x) => x.id === id).notes, 'first\n[09:05, from lead] second')
})

await t('the new-task message to a member carries the brief, done-when, spec and the show pointer', () => {
  const before = hcCalls().length
  // The spec is made in the team folder (by name): a path into the repo is a temp path when the suite runs in install-dev's export.
  const specSrc = join(home, 'tt-spec.md'); writeFileSync(specSrc, '# Task tracking\n')
  assert.equal(runTeam('spec', 'add', 'task-tracking', '--from', specSrc, '--force', '--team', team).status, 0)
  assert.equal(runTeam('task', 'add', 'Structured for docs', '--for', 'docs', '--brief', 'Brief for docs', '--done-when', 'npm test|npm run lint', '--spec', 'task-tracking', '--team', team).status, 0)
  const sent = hcCalls().slice(before).join('\n')
  assert.match(sent, /Brief: Brief for docs/)
  assert.match(sent, /\[ \] npm run lint/)
  assert.match(sent, /team task show T\d+/)
  assert.match(sent, /task-tracking\.md/)
})

await t("a fixed fixture board in today's shape loads: every task lists and shows, a new add gets a higher id, old records unchanged", () => {
  // A fixed fixture (never the live board, which changes during a run).
  const text = JSON.stringify({ tasks: [
    { id: 'T1', title: 'Old done task', status: 'done', owner: 'docs', result: 'ok', created: '2026-12-01T00:00:00Z' },
    { id: 'T7', title: 'Old doing task', status: 'doing', owner: 'docs', brief: 'b', created: '2026-12-02T00:00:00Z' },
    { id: 'T135', title: 'Old todo task', status: 'todo', created: '2026-12-03T00:00:00Z' }
  ] }, null, 2)
  const old = JSON.parse(text)
  const copyDir = join(app, 'chatdeck-data', 'teams', 'oldcopy'); mkdirSync(copyDir, { recursive: true })
  writeFileSync(join(copyDir, 'team.json'), JSON.stringify({ id: 'oldcopy', name: 'Old copy', goal: 'copy', cwd: home, started: '2026-12-11T00:00:00Z' }))
  writeFileSync(join(copyDir, 'board.json'), text)
  const listed = runTeam('board', '--team', 'oldcopy')
  assert.equal(listed.status, 0, listed.stderr)
  for (const x of old.tasks) {
    const sh = runTeam('task', 'show', x.id, '--team', 'oldcopy')
    assert.equal(sh.status, 0, x.id + ': ' + (sh.stderr || sh.stdout).slice(0, 200))
  }
  const top = Math.max(...old.tasks.map((x) => Number(String(x.id).slice(1)) || 0))
  const added = runTeam('task', 'add', 'Added to the copy', '--team', 'oldcopy')
  assert.equal(added.status, 0, added.stderr)
  const newId = JSON.parse(added.stdout).id
  assert.ok(Number(newId.slice(1)) > top, 'new id ' + newId + ' is above the highest ' + top)
  const after = JSON.parse(readFileSync(join(copyDir, 'board.json'), 'utf8'))
  for (const x of old.tasks) assert.deepEqual(after.tasks.find((y) => y.id === x.id), x, 'unchanged: ' + x.id)
})

if (!process.exitCode) console.log('task record: ' + passed + ' tests passed (hc calls to the fake: ' + hcCalls().length + ', sends: ' + hcCalls().filter((x) => /^send /.test(x)).length + ')')
rmSync(home, { recursive: true, force: true })
