#!/usr/bin/env node
// Tests for the coordination fixes: work sent to a member with nothing on the board becomes a task, a failed delivery is loud, team task add refuses stray flags
// and finds --context files from the team folder, an empty board does not make the gate ask the lead, and git reaches the private repository as the configured gh account.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'coord-'))), app = join(tmp, '.config', 'herdr-app'), td = join(app, 'chatdeck-data', 'teams', 'tt'), teamCwd = join(tmp, 'teamfolder')
mkdirSync(td, { recursive: true }); mkdirSync(join(teamCwd, 'notes'), { recursive: true }); writeFileSync(join(teamCwd, 'notes', 'spec.md'), 'a\nb\n')
writeFileSync(join(td, 'team.json'), JSON.stringify({ id: 'tt', name: 'tt', goal: 'g', cwd: teamCwd, started: new Date().toISOString(), lead: 't1' })); writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [] }))
const bin = join(tmp, 'bin'); mkdirSync(bin)
writeFileSync(join(bin, 'hc'), `#!/bin/sh
case "$1" in
  ls) echo '{"terminals":[{"address":"t9","name":"tt-docs","state":"live","status":"idle","labels":{"team":"tt","role":"writer","chatdeck.name":"docs","chatdeck.gate":"1"}}]}' ;;
  get) echo '{"address":"t9","name":"tt-docs","state":"live","status":"idle","labels":{"team":"tt","role":"writer","chatdeck.name":"docs","chatdeck.gate":"1"}}' ;;
  send) echo "$@" >> "$FAKE_HC_LOG"; [ -n "$FAKE_HC_FAIL" ] && { echo "terminal gone" >&2; exit 1; }; echo '{}' ;;
  *) echo '{}' ;;
esac
`); chmodSync(join(bin, 'hc'), 0o755)
const env = { ...process.env, HERDR_APP_HOME: app, PATH: bin + ':' + process.env.PATH, HC_TERMINAL_ID: '', CHATDECK_FAKE_HC: '1', CHATDECK_NO_WATCHDOG: '1', FAKE_HC_LOG: join(tmp, 'hc.log'), CHATDECK_JEV: 'off' }
delete env.CHATDECK_TEAM
const team = (...a) => { const r = spawnSync('node', [join(ROOT, 'team.mjs'), ...a, '--team', 'tt'], { encoding: 'utf8', env, cwd: tmp }); return { code: r.status, out: r.stdout, err: r.stderr } }
const board = () => JSON.parse(readFileSync(join(td, 'board.json'), 'utf8')).tasks
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

await t('work sent to a member with nothing on the board becomes a task for it, named in the message; information does not', () => {
  const r = team('send', 'docs', 'Please update the guide for the new flag', '--direct'); assert.equal(r.code, 0, r.err)
  const tk = board().find((x) => x.owner === 'docs'); assert.ok(tk, 'a task'); assert.match(tk.title, /^From you: Please update the guide/); assert.equal(tk.status, 'todo')
  assert.match(JSON.parse(r.out).taskNote, /nothing on the board/); assert.match(readFileSync(env.FAKE_HC_LOG, 'utf8'), new RegExp(tk.id + ' is on the board for you'))
  const r2 = team('send', 'docs', 'More', '--direct'); assert.equal(board().filter((x) => x.owner === 'docs').length, 1, 'it has a task now: no second one'); assert.equal(JSON.parse(r2.out).task, undefined)
  writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [] }))
  assert.equal(team('send', 'docs', 'FYI the tree is clean', '--direct', '--no-task').code, 0); assert.equal(board().length, 0)
  assert.equal(team('send', 'docs', 'FYI too', '--fyi').code, 0); assert.equal(board().length, 0)
})
await t('a message that cannot be delivered fails loudly and says so', () => {
  writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [] }))
  const r = spawnSync('node', [join(ROOT, 'team.mjs'), 'send', 'docs', 'hello', '--direct', '--team', 'tt'], { encoding: 'utf8', env: { ...env, FAKE_HC_FAIL: '1' }, cwd: tmp })
  assert.notEqual(r.status, 0); assert.match(r.stderr, /did NOT reach docs.*terminal gone/s)
})
await t('a failed delivery says exactly what was already recorded (request, auto-task); a member whose terminal is not live is refused by name; task add --for says the member was not told', () => {
  writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [] }))
  const run = (extra, e = {}) => spawnSync('node', [join(ROOT, 'team.mjs'), ...extra, '--team', 'tt'], { encoding: 'utf8', env: { ...env, ...e }, cwd: tmp })
  const a = run(['send', 'docs', 'do the thing', '--direct', '--expect'], { FAKE_HC_FAIL: '1' }); assert.equal(a.status, 1); assert.doesNotMatch(a.stderr, /Nothing was sent or changed/); assert.match(a.stderr, /already recorded: T\d+ is on docs's board; R\d+ is open/)
  writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [] }))
  const c = run(['task', 'add', 'Do it', '--for', 'docs'], { FAKE_HC_FAIL: '1' }); assert.equal(c.status, 3); assert.match(c.stderr, /is on the board for docs, but docs was NOT told/); assert.ok(board().some((x) => x.owner === 'docs' && x.title === 'Do it'))
  writeFileSync(join(bin, 'hc'), readFileSync(join(bin, 'hc'), 'utf8').replace(/"state":"live"/g, '"state":"finished"'))
  const d = run(['send', 'docs', 'hi', '--direct']); assert.equal(d.status, 1); assert.match(d.stderr, /docs is not running \(its terminal is finished\).*team resume docs/s)
  writeFileSync(join(bin, 'hc'), readFileSync(join(bin, 'hc'), 'utf8').replace(/"state":"finished"/g, '"state":"live"'))
})
await t('team jev stats warns when a model is reworked too often (T35)', () => {
  const tasks = [], logs = []
  for (let i = 1; i <= 6; i++) {
    const id = 'S' + i, rej = i <= 3
    tasks.push({ id, title: 'x', status: 'done', history: [{ what: 'given to w' }, ...(rej ? [{ what: 'sent back: redo' }] : [])] })
    logs.push(JSON.stringify({ t: new Date().toISOString(), kind: 'start', to: 'w', model: 'haiku', task: id, route: { p: 0.8, by: 'jev' } }))
  }
  writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks })); writeFileSync(join(td, 'log.jsonl'), logs.join('\n') + '\n')
  const r = team('jev', 'stats'); assert.equal(r.code, 0); assert.match(r.out, /WARNING haiku: 50% of 6 tasks were sent back or blocked/)
  const j = JSON.parse(team('jev', 'stats', '--json').out); assert.equal(j.warnings[0].model, 'haiku')
  writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [] })); writeFileSync(join(td, 'log.jsonl'), '')
})
await t('task add: a stray flag is refused (it would become part of the title) and a missing file says where it looked', () => {
  writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [] }))
  const a = team('task', 'add', 'Fix it', '--contxt', 'x'); assert.notEqual(a.code, 0); assert.match(a.err, /does not know --contxt/); assert.equal(board().length, 0)
  const b = team('task', 'add', 'Fix it', '--context', 'nope/missing.md'); assert.notEqual(b.code, 0); assert.match(b.err, /no such file for --context: nope\/missing\.md \(looked in .*teamfolder/)
})
await t('--context: relative to here, to the team folder, or absolute', () => {
  const rel = team('task', 'add', 'From team folder', '--context', 'notes/spec.md:1-2'); assert.equal(rel.code, 0, rel.err); assert.match(board().pop().notes, new RegExp(join(teamCwd, 'notes', 'spec.md').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  const abs = team('task', 'add', 'Absolute', '--context', join(teamCwd, 'notes', 'spec.md')); assert.equal(abs.code, 0, abs.err)
})
await t('the gate does not ask the lead for a task when the board is empty; it does when other work is open', async () => {
  process.env.HERDR_APP_HOME = app
  const G = await import(pathToFileURL(join(ROOT, 'taskgate.mjs')).href)
  const gate = () => G.runGate(['--team', 'tt', '--name', 'docs'], { tool_name: 'Bash', tool_input: { command: 'npm test' }, cwd: tmp }, { ...env }, tmp)
  writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [] }))
  const r = gate(); assert.equal(r.code, 2); assert.match(r.err, /The board is empty/); assert.ok(!existsSync(join(td, 'gate-asks.json')), 'the lead was not asked')
  writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [{ id: 'T1', title: 'other', status: 'doing', owner: 'someone', created: new Date().toISOString(), history: [] }] }))
  const r2 = gate(); assert.equal(r2.code, 2); assert.doesNotMatch(r2.err, /The board is empty/)
})
await t('the "you were stopped and are resumed" note is not the person: no "From you" task is made from it; a real message still is (T67)', async () => {
  process.env.HERDR_APP_HOME = app
  const G = await import(pathToFileURL(join(ROOT, 'taskgate.mjs')).href)
  const line = (text) => JSON.stringify({ type: 'user', uuid: 'u-' + text.length, timestamp: new Date().toISOString(), message: { role: 'user', content: text } }) + '\n'
  const run = (text, name) => { const tp = join(tmp, name + '.jsonl'); writeFileSync(tp, line(text)); return G.runGate(['--team', 'tt', '--name', 'docs'], { tool_name: 'Bash', tool_input: { command: 'npm test' }, cwd: tmp, transcript_path: tp, session_id: 's-' + name }, { ...env }, tmp) }
  writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [] }))
  run('You were stopped and are resumed now, in your own conversation and your own worktree (/x). Look at "team task show" for your task, then carry on where you left off. Your lead is t1.', 'resumed')
  assert.equal(board().length, 0, 'the resume note made no task')
  run('Please re-run the oracle on seed 7.', 'person')
  assert.equal(board().filter((x) => /^From you:/.test(x.title)).length, 1, 'a real message from the person still does')
})
const C = await import(pathToFileURL(join(ROOT, 'ghcred.mjs')).href)
await t('gh account: per repository first, else the default; names are checked', () => {
  const cfg = { gh_user: 'main-acct', repos: { '/r/a': { gh_user: 'acct-a' }, '/r/bad': { gh_user: 'x; rm' } } }
  assert.equal(C.ghUserFor(cfg, ['/r/a/']), 'acct-a'); assert.equal(C.ghUserFor(cfg, ['/r/b']), 'main-acct'); assert.equal(C.ghUserFor(cfg, ['/r/bad']), 'main-acct')
  assert.equal(C.ghUserFor({ gh_user: 'a b' }, []), null); assert.equal(C.ghUserFor({}, ['/r']), null); assert.equal(C.ghUserFor(null, []), null)
  assert.deepEqual(C.ghEnv('bad name', '/x'), []); const e = C.ghEnv('acct-a', '/p/ghcred.mjs'); assert.ok(e.includes('GIT_CONFIG_VALUE_0=') && e.some((x) => /^GIT_CONFIG_VALUE_1=!node "\/p\/ghcred\.mjs" acct-a$/.test(x)))
  assert.ok(!e.join(' ').match(/token|ghp_|password/i), 'no token in the environment')
})
await t('git asks the helper (through the environment only), which answers for github.com from gh auth token --user, and nothing else', () => {
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\n[ "$1 $2 $3" = "auth token --user" ] && { [ "$4" = "acct-a" ] && echo SECRET-TOKEN-1 && exit 0; exit 1; }\nexit 2\n'); chmodSync(join(bin, 'gh'), 0o755)
  const kv = Object.fromEntries(C.ghEnv('acct-a', join(ROOT, 'ghcred.mjs')).map((x) => [x.slice(0, x.indexOf('=')), x.slice(x.indexOf('=') + 1)]))
  const fill = (host, user = 'acct-a', e = {}) => spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=' + host + '\n\n', encoding: 'utf8', env: { ...env, ...kv, GIT_CONFIG_VALUE_1: kv.GIT_CONFIG_VALUE_1.replace(/ acct-a$/, ' ' + user), ...e } })
  const ok = fill('github.com'); assert.equal(ok.status, 0, ok.stderr); assert.match(ok.stdout, /username=acct-a/); assert.match(ok.stdout, /password=SECRET-TOKEN-1/)
  assert.notEqual(fill('example.com').status, 0, 'no credentials for another host'); const no = fill('github.com', 'other'); assert.notEqual(no.status, 0); assert.ok(!(no.stdout + no.stderr).includes('SECRET'), 'a missing account leaks nothing')
  assert.equal(C.credentialFor('host=github.com\n', 'acct-a', ''), null); assert.equal(C.credentialFor('host=evil.com\n', 'acct-a', 't'), null)
})
console.log(passed + ' passed')
