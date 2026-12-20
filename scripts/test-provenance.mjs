#!/usr/bin/env node
// D2-D4 end to end: a recorded session (user prompt, Edit, Write, a shell edit, a teammate's message) is replayed through
// the real hook path (bash bin/chatdeck-hook prov, which spools) into the real helper (node helper.mjs --child, its prov
// worker) under a temp HERDR_APP_HOME; then the database is asked who changed what and why. Also: a squash of the
// branch still matches by fingerprint, old installs (no db, no helper) are fine, the hook is fast.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, readFileSync, readdirSync, existsSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync, spawn } from 'node:child_process'
import { useFakeHc } from './lib-fakeherdr.mjs'
useFakeHc(mkdtempSync(join(tmpdir(), 'fakehc-')))
const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const root = mkdtempSync(join(tmpdir(), 'prov-'))
const app = join(root, 'app'), repo = join(root, 'repo'), tr = join(root, 'session.jsonl')
process.env.HERDR_APP_HOME = app
mkdirSync(join(app, 'chatdeck-data', 'teams', 'tm'), { recursive: true })
writeFileSync(join(app, 'chatdeck-data', 'teams', 'tm', 'team.json'), JSON.stringify({ id: 'tm', lead: 'boss' }))
writeFileSync(join(app, 'chatdeck-data', 'teams', 'tm', 'board.json'), JSON.stringify({ tasks: [{ id: 'T5', title: 'Chat render', owner: 'dev', status: 'doing' }] }))
const P = await import(pathToFileURL(join(bin, 'provdb.mjs')).href)
const C = await import(pathToFileURL(join(bin, 'provcapture.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const rp = (f) => f // what is stored: the path inside the worktree, whichever way the agent spelled it (the temp folder is a symlink on macOS)
const git = (...a) => spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })

mkdirSync(repo)
git('init', '-q', '-b', 'main')
const CHAT = ['// chat', 'export class Chat {', '  render(a) {', '    const base = compute(a)', '    return a + 1', '  }', '', '  close() {', '    return 0', '  }', '}', ''].join('\n')
writeFileSync(join(repo, 'chat.js'), CHAT)
git('add', '.'); git('commit', '-q', '-m', 'base')
git('switch', '-q', '-c', 'work')

// ---- the transcript, as Claude Code writes it: one record per content block
let ts = Date.parse('2026-12-11T10:00:00Z'), uid = 0
const rec = (o) => appendFileSync(tr, JSON.stringify({ uuid: 'u' + ++uid, timestamp: new Date(ts += 1000).toISOString(), ...o }) + '\n')
const user = (text) => rec({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } })
const say = (mid, block) => rec({ type: 'assistant', effort: 'high', message: { id: mid, role: 'assistant', model: 'claude-test-1', content: [block] } })
const result = (id) => rec({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } })
const SID = 'sess-1'
const hookEnv = { ...process.env, HERDR_APP_HOME: app }
const hook = (event, input) => spawnSync('bash', [join(bin, 'chatdeck-hook'), 'prov', '--event', event, '--team', 'tm', '--name', 'dev'], { input: JSON.stringify({ session_id: SID, transcript_path: tr, cwd: repo, ...input }), encoding: 'utf8', env: hookEnv })
const spoolFiles = () => { try { return readdirSync(join(app, 'chatdeck-data', 'prov-spool')).filter((n) => n.endsWith('.ev')) } catch { return [] } }
const settle = async () => { for (let i = 0; i < 150; i++) { if (!spoolFiles().length) { await new Promise((r) => setTimeout(r, 150)); if (!spoolFiles().length) return } await new Promise((r) => setTimeout(r, 100)) } throw new Error('the spool never emptied: ' + spoolFiles()) }

// The helper itself (what Chatdeck runs), on the temp home.
const helper = spawn(process.execPath, [join(bin, 'helper.mjs'), '--child'], { env: { ...process.env, HERDR_APP_HOME: app }, stdio: ['ignore', 'pipe', 'pipe'] })
let helperOut = ''
helper.stdout.on('data', (d) => { helperOut += d }); helper.stderr.on('data', (d) => { helperOut += d })
const fin = () => { try { helper.kill() } catch {} }
process.on('exit', fin)
for (let i = 0; i < 100 && !existsSync(join(app, 'chatdeck-data', 'helper.json')); i++) await new Promise((r) => setTimeout(r, 50))

user('Make Chat.render add two instead of one')
say('m1', { type: 'text', text: 'Render adds one; the person wants two, so change the constant.' })
say('m1', { type: 'tool_use', id: 'toolu_edit', name: 'Edit', input: { file_path: join(repo, 'chat.js') } })
await t('session-start: the session is recorded with team, member, model, branch', async () => {
  assert.equal(hook('session-start', { hook_event_name: 'SessionStart', source: 'startup' }).stdout, '')
  await settle()
  const db = P.openDb(app); const s = P.get(db, 'SELECT * FROM sessions WHERE id = ?', SID)
  assert.equal(s.team, 'tm'); assert.equal(s.member, 'dev'); assert.equal(s.model, 'claude-test-1'); assert.equal(s.effort, 'high'); assert.equal(s.branch, 'work'); assert.ok(s.baseline)
  assert.equal(P.get(db, 'SELECT text, origin FROM requests').origin, 'person')
})

// ---- 1. Edit: line 5 of chat.js
writeFileSync(join(repo, 'chat.js'), CHAT.replace('return a + 1', 'return a + 2'))
const editResp = { filePath: join(repo, 'chat.js'), oldString: 'return a + 1', newString: 'return a + 2', originalFile: CHAT, userModified: false, replaceAll: false,
  structuredPatch: [{ oldStart: 2, oldLines: 7, newStart: 2, newLines: 7, lines: [' export class Chat {', '   render(a) {', '     const base = compute(a)', '-    return a + 1', '+    return a + 2', '   }', ' ', '   close() {'] }] }
result('toolu_edit')
await t('Edit: hunk with the exact line, the symbol, request, task, reason', async () => {
  assert.equal(hook('post-tool', { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_use_id: 'toolu_edit', tool_input: { file_path: join(repo, 'chat.js') }, tool_response: editResp }).stdout, '')
  await settle()
  const db = P.openDb(app)
  const c = P.get(db, "SELECT * FROM tool_calls WHERE id = 'toolu_edit'")
  assert.equal(c.tool, 'Edit'); assert.equal(c.task, 'T5'); assert.equal(c.request, SID + '#1')
  const hs = P.all(db, "SELECT * FROM hunks WHERE tool_call = 'toolu_edit'")
  assert.equal(hs.length, 1)
  assert.deepEqual([hs[0].file, hs[0].new_start, hs[0].new_lines, hs[0].old_lines, hs[0].old_text, hs[0].new_text], [rp('chat.js'), 5, 1, 1, '    return a + 1', '    return a + 2'])
  assert.deepEqual(P.all(db, 'SELECT path, kind FROM symbols WHERE hunk = ?', hs[0].id).map((x) => ({ ...x })), [{ path: 'chat.js › Chat.render', kind: 'method' }])
  assert.match(P.get(db, "SELECT text FROM reasons WHERE tool_call = 'toolu_edit'").text, /person wants two/)
  assert.equal(P.get(db, 'SELECT count(*) AS c FROM line_fps WHERE hunk = ?', hs[0].id).c, 1)
})

// ---- 2. Write: a new file
const UTIL = 'export function helper(x) {\n  return x * 2\n}\n'
writeFileSync(join(repo, 'util.js'), UTIL)
say('m2', { type: 'text', text: 'A helper for the doubling.' }); say('m2', { type: 'tool_use', id: 'toolu_write', name: 'Write', input: { file_path: join(repo, 'util.js'), content: UTIL } }); result('toolu_write')
await t('Write: the whole file is one hunk with its symbol', async () => {
  hook('post-tool', { tool_name: 'Write', tool_use_id: 'toolu_write', tool_input: { file_path: join(repo, 'util.js'), content: UTIL }, tool_response: { type: 'create', filePath: join(repo, 'util.js'), content: UTIL, structuredPatch: [], originalFile: null } })
  await settle()
  const db = P.openDb(app)
  const h = P.get(db, "SELECT * FROM hunks WHERE tool_call = 'toolu_write'")
  assert.deepEqual([h.new_start, h.new_lines, h.old_lines], [1, 3, 0])
  assert.deepEqual(P.all(db, 'SELECT path FROM symbols WHERE hunk = ?', h.id).map((x) => x.path), ['util.js › helper'])
  assert.match(P.get(db, "SELECT text FROM reasons WHERE tool_call = 'toolu_write'").text, /doubling/)
})

await t('Write over an existing file: only the changed lines (its patch), not the whole file', () => {
  const hs = C.hunksOfEdit('Write', { cwd: repo, tool_input: { file_path: join(repo, 'a.js'), content: 'x\nnew line here\nz\n' } }, { type: 'update', filePath: join(repo, 'a.js'), content: 'x\nnew line here\nz\n', originalFile: null, structuredPatch: [{ oldStart: 1, oldLines: 3, newStart: 1, newLines: 3, lines: [' x', '-old line here', '+new line here', ' z'] }] })
  assert.equal(hs.length, 1); assert.equal(hs[0].hunks.length, 1); assert.deepEqual([hs[0].hunks[0].new_start, hs[0].hunks[0].new_lines, hs[0].hunks[0].old_text], [2, 1, 'old line here'])
})

// ---- 3. a shell edit, then a shell command that changes nothing, then one that moves the tree
appendFileSync(join(repo, 'util.js'), 'export function viaShell() {\n  return "shell"\n}\n')
const CMD = "printf 'export function viaShell() {\\n  return \"shell\"\\n}\\n' >> util.js"
say('m3', { type: 'text', text: 'Adding a second helper from the shell.' }); say('m3', { type: 'tool_use', id: 'toolu_sh', name: 'Bash', input: { command: CMD } }); result('toolu_sh')
await t('shell edit: hunks from the worktree diff, tool shell, with the command', async () => {
  hook('post-tool', { tool_name: 'Bash', tool_use_id: 'toolu_sh', tool_input: { command: CMD }, tool_response: { stdout: '' } })
  await settle()
  const db = P.openDb(app)
  const c = P.get(db, "SELECT * FROM tool_calls WHERE id = 'toolu_sh'")
  assert.equal(c.tool, 'shell'); assert.equal(c.command, CMD)
  const hs = P.all(db, "SELECT * FROM hunks WHERE tool_call = 'toolu_sh'")
  assert.equal(hs.length, 1, helperOut + JSON.stringify(hs.map((h) => [h.file, h.new_start, h.new_lines, h.new_text])))
  assert.deepEqual([hs[0].file, hs[0].new_start, hs[0].new_lines], [rp('util.js'), 4, 3])
  assert.deepEqual(P.all(db, 'SELECT path FROM symbols WHERE hunk = ?', hs[0].id).map((x) => x.path), ['util.js › viaShell'])
  assert.match(P.get(db, "SELECT text FROM reasons WHERE tool_call = 'toolu_sh'").text, /second helper/)
  // the edit and the write are not counted again by the shell command
  assert.equal(P.get(db, "SELECT count(*) AS c FROM hunks WHERE file = 'chat.js'").c, 1)
})
await t('a shell command that changes nothing, or checks out other code, records nothing', async () => {
  say('m4', { type: 'tool_use', id: 'toolu_ls', name: 'Bash', input: { command: 'ls' } }); result('toolu_ls')
  hook('post-tool', { tool_name: 'Bash', tool_use_id: 'toolu_ls', tool_input: { command: 'ls' }, tool_response: {} })
  await settle()
  writeFileSync(join(repo, 'other.js'), 'export function other() { return "x".repeat(3) }\n')
  hook('post-tool', { tool_name: 'Bash', tool_use_id: 'toolu_co', tool_input: { command: 'git checkout main -- other.js' }, tool_response: {} })
  await settle()
  const db = P.openDb(app)
  assert.equal(P.get(db, "SELECT count(*) AS c FROM tool_calls WHERE id IN ('toolu_ls', 'toolu_co')").c, 0)
})

// ---- 4. a teammate's message arrives mid-turn (queued), the next edit belongs to it
rec({ type: 'attachment', attachment: { type: 'queued_command', prompt: '<team-message from="boss">Also make close() return 1</team-message>' } })
const CHAT2 = CHAT.replace('return a + 1', 'return a + 2').replace('    return 0', '    return 1')
writeFileSync(join(repo, 'chat.js'), CHAT2)
say('m5', { type: 'thinking', thinking: 'close should return one now' }); say('m5', { type: 'tool_use', id: 'toolu_edit2', name: 'Edit', input: {} }); result('toolu_edit2')
await t('a queued teammate message becomes a request with its origin; the next edit links to it', async () => {
  hook('post-tool', { tool_name: 'Edit', tool_use_id: 'toolu_edit2', tool_input: { file_path: join(repo, 'chat.js') }, tool_response: { filePath: join(repo, 'chat.js'), originalFile: CHAT.replace('return a + 1', 'return a + 2'),
    structuredPatch: [{ oldStart: 6, oldLines: 5, newStart: 6, newLines: 5, lines: [' ', '   close() {', '-    return 0', '+    return 1', '   }', ' }'] }] } })
  await settle()
  const db = P.openDb(app)
  const rq = P.all(db, 'SELECT id, origin, sender, text FROM requests ORDER BY rowid').map((x) => ({ ...x }))
  assert.equal(rq.length, 2)
  assert.deepEqual([rq[1].origin, rq[1].sender], ['lead', 'boss']); assert.match(rq[1].text, /close\(\) return 1/)
  assert.equal(P.get(db, "SELECT request FROM tool_calls WHERE id = 'toolu_edit2'").request, SID + '#2')
  assert.deepEqual(P.all(db, 'SELECT s.path FROM symbols s JOIN hunks h ON h.id = s.hunk WHERE h.tool_call = ?', 'toolu_edit2').map((x) => x.path), ['chat.js › Chat.close'])
  assert.match(P.get(db, "SELECT text FROM reasons WHERE tool_call = 'toolu_edit2'").text, /thinking\) close should return one/)
})
await t('a reason that is not in the transcript yet is found at the next event (Stop)', async () => {
  writeFileSync(join(repo, 'late.js'), 'export function late() { return "late" }\n')
  hook('post-tool', { tool_name: 'Write', tool_use_id: 'toolu_late', tool_input: { file_path: join(repo, 'late.js'), content: 'export function late() { return "late" }\n' }, tool_response: { type: 'create', filePath: join(repo, 'late.js'), content: 'export function late() { return "late" }\n', structuredPatch: [] } })
  await settle()
  const db = P.openDb(app)
  assert.equal(P.get(db, "SELECT count(*) AS c FROM reasons WHERE tool_call = 'toolu_late'").c, 0)
  say('m6', { type: 'text', text: 'Late helper.' }); say('m6', { type: 'tool_use', id: 'toolu_late', name: 'Write', input: {} })
  hook('stop', { hook_event_name: 'Stop' })
  await settle()
  assert.equal(P.get(db, "SELECT text FROM reasons WHERE tool_call = 'toolu_late'").text, 'Late helper.')
})
await t('nothing failed, nothing is left in the spool, the helper printed no error', () => {
  assert.deepEqual(spoolFiles(), [])
  assert.equal(existsSync(join(app, 'chatdeck-data', 'prov-spool', 'failed')), false, helperOut)
  assert.doesNotMatch(helperOut, /prov.*error|Error/)
})

// ---- D6: team why
const why = (...a) => { const env = { ...process.env, HERDR_APP_HOME: app }; delete env.CHATDECK_TEAM; return spawnSync(process.execPath, [join(bin, 'team.mjs'), 'why', '--team', 'tm', ...a], { cwd: repo, encoding: 'utf8', env }) }
await t('team why <file>:<line>: member, session, model, task and title, the request verbatim, the reason', () => {
  const r = why('chat.js:5')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /chat\.js:5 {2}in Chat\.render {2}Edit/)
  assert.match(r.stdout, /by dev · session sess-1 · claude-test-1 · branch work/)
  assert.match(r.stdout, /task T5 "Chat render"/)
  assert.match(r.stdout, /request \(person, sess-1#1\): Make Chat\.render add two instead of one/)
  assert.match(r.stdout, /why: Render adds one; the person wants two/)
  assert.match(r.stdout, /found by: the line itself/)
  assert.doesNotMatch(r.stdout, /blame/)
})
await t('team why finds the change after lines moved above it (by fingerprint)', () => {
  const keep = readFileSync(join(repo, 'chat.js'), 'utf8')
  writeFileSync(join(repo, 'chat.js'), '// one\n// two\n// three\n' + keep)
  const r = why('chat.js:8') // was line 5
  writeFileSync(join(repo, 'chat.js'), keep)
  assert.match(r.stdout, /request \(person, sess-1#1\)/); assert.match(r.stdout, /found by: the line itself/)
})
await t('team why a line range gives each change once; a line with no record falls back to git blame and says so', () => {
  const r = why('chat.js:1-5')
  assert.equal(r.stdout.match(/found by/g).length, 1)
  assert.match(r.stdout, /Lines 1-4 have no record in the code history: git blame instead\./)
  assert.match(r.stdout, /git blame \(not the code history\):\n {2}chat\.js:1 {2}[0-9a-f]{8} {2}t {2}\d{4}-\d\d-\d\d {2}base/)
})
await t('team why <file>#<symbol>: a method, and a class with all its methods', () => {
  const m = why('chat.js#Chat.render').stdout
  assert.match(m, /return a \+ 2|chat\.js:5/); assert.doesNotMatch(m, /Chat\.close/)
  assert.equal(m.match(/ {2}why: /g).length, 1)
  const c = why('chat.js#Chat').stdout
  assert.equal(c.match(/ {2}why: /g).length, 2)
  assert.ok(c.indexOf('Chat.close') < c.indexOf('Chat.render'), 'newest first')
  assert.match(c, /request \(lead boss, sess-1#2\): <team-message from="boss">Also make close\(\) return 1/)
  assert.match(c, /why: \(thinking\) close should return one now/)
})
await t('team why --task / --session / --request', () => {
  const task = why('--task', 'T5').stdout
  for (const w of ['chat.js', 'util.js', 'shell command', 'Write', 'late.js']) assert.ok(task.includes(w), w + ' in: ' + task.slice(0, 700))
  assert.match(task, /command: printf 'export function viaShell/)
  assert.equal(why('--session', SID, '--json').stdout && JSON.parse(why('--session', SID, '--json').stdout).changes.length, JSON.parse(why('--task', 'T5', '--json').stdout).changes.length)
  const rq = JSON.parse(why('--request', SID + '#2', '--json').stdout)
  assert.deepEqual(rq.changes.map((c) => c.call).sort(), ['toolu_edit2', 'toolu_late'])
  assert.equal(JSON.parse(why('--task', 'T99', '--json').stdout).changes.length, 0)
  assert.match(why('--task', 'T99').stdout, /Nothing recorded for task T99/)
})
await t('team why: bad use is refused with the usage; --json is data', () => {
  for (const a of [[], ['--bogus', 'x'], ['--task', 'T5', 'chat.js']]) { const r = why(...a); assert.notEqual(r.status, 0); assert.match(r.stderr + r.stdout, /team why/) }
  const j = JSON.parse(why('chat.js:5', '--json').stdout)
  assert.equal(j.changes[0].reason.slice(0, 6), 'Render'); assert.equal(j.changes[0].member, 'dev')
})
await t('no database yet (an old install): why answers, and does not create one', () => {
  const home2 = join(root, 'app2')
  const env = { ...process.env, HERDR_APP_HOME: home2 }; delete env.CHATDECK_TEAM
  const r = spawnSync(process.execPath, [join(bin, 'team.mjs'), 'why', '--team', 'tm', '--task', 'T1'], { cwd: repo, encoding: 'utf8', env })
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /No code history yet/)
  const f = spawnSync(process.execPath, [join(bin, 'team.mjs'), 'why', '--team', 'tm', 'chat.js:5'], { cwd: repo, encoding: 'utf8', env })
  assert.equal(f.status, 0); assert.match(f.stdout, /git blame/)
  assert.equal(existsSync(join(home2, 'chatdeck-data', 'provenance.db')), false)
})
await t('what a task changed, for Coordination: symbols with their reasons (also as the helper job)', async () => {
  const W = await import(pathToFileURL(join(bin, 'provwhy.mjs')).href)
  const x = W.whatTasksChanged(['T5', 'T404'], { team: 'tm' })
  assert.deepEqual(Object.keys(x), ['T5'])
  const names = x.T5.map((e) => e.what)
  assert.ok(names.includes('Chat.render') && names.includes('Chat.close') && names.includes('viaShell'), names.join())
  assert.match(x.T5.find((e) => e.what === 'Chat.render').reason, /person wants two/)
  const J = await import(pathToFileURL(join(bin, 'helperjobs.mjs')).href)
  assert.deepEqual(JSON.parse(await J.JOBS.why({ tasks: ['T5'], team: 'tm' })), { T5: x.T5 })
})

let workSha = null
// ---- 5. the branch is squashed: the same lines are found again by fingerprint
await t('a squash of the branch keeps the attribution: fingerprints of the squash diff match what was recorded', () => {
  git('add', '-A'); git('commit', '-q', '-m', 'work')
  workSha = git('rev-parse', 'HEAD').stdout.trim()
  git('switch', '-q', 'main'); git('merge', '--squash', 'work'); git('commit', '-q', '-m', 'squash')
  const diff = git('show', '-p', '-U5', '--format=', 'HEAD').stdout
  const db = P.openDb(app)
  const found = new Map() // file -> tool calls whose lines the squash contains
  for (const f of C.parseUnified(diff)) for (const p of f.patches) for (const h of C.hunksOfPatch(p.oldStart, p.newStart, p.lines)) for (const fp of h.fps) {
    for (const r of P.all(db, 'SELECT t.id FROM line_fps l JOIN hunks h ON h.id = l.hunk JOIN tool_calls t ON t.id = h.tool_call WHERE l.lfp = ?', fp.lfp)) (found.get(f.file) || found.set(f.file, new Set()).get(f.file)).add(r.id)
  }
  assert.ok(found.get('chat.js').has('toolu_edit'), 'render line -> the Edit')
  assert.ok(found.get('chat.js').has('toolu_edit2'), 'close line -> the second Edit')
  assert.ok(found.get('util.js').has('toolu_write') && found.get('util.js').has('toolu_sh'), 'util.js lines -> the Write and the shell edit')
  // the whole-line + neighbours fingerprint matches too where the neighbours are the same (the squash has more context than the Edit had)
  const exact = P.get(db, 'SELECT count(*) AS c FROM line_fps WHERE fp IN (' + [...C.parseUnified(diff)].flatMap((f) => f.patches.flatMap((p) => C.hunksOfPatch(p.oldStart, p.newStart, p.lines).flatMap((h) => h.fps.map((x) => "'" + x.fp + "'")))).join(',') + ')').c
  assert.ok(exact > 0)
  // and team why, asked on main after the squash (a different branch, a squash commit): the same request and reason
  const w = why('chat.js:5').stdout
  assert.match(w, /request \(person, sess-1#1\): Make Chat\.render add two/); assert.match(w, /found by: the line itself/)
  assert.match(why('util.js:2').stdout, /A helper for the doubling\./)
})

// ---- 5b. D5: commits, installs, releases (the links are by fingerprint, so they survive the squash)
await t('D5 Stop links the commit; install-dev and release add install and release; why shows all three; links survive the squash', async () => {
  const L = await import(pathToFileURL(join(bin, 'provlink.mjs')).href)
  const db = P.openDb(app)
  const base = git('merge-base', 'main', workSha).stdout.trim()
  const squashSha = git('rev-parse', 'HEAD').stdout.trim() // main, after the squash commit
  assert.notEqual(squashSha, workSha)
  // the squash commit itself, seen by the next Stop (HEAD is main now)
  assert.equal(hook('stop', { hook_event_name: 'Stop' }).status, 0); await settle()
  assert.ok(P.get(db, 'SELECT 1 AS x FROM commits WHERE sha = ?', squashSha), 'Stop recorded the squash commit')
  const viaSquash = P.all(db, 'SELECT hunk FROM hunk_commits WHERE commit_sha = ?', squashSha).length
  assert.ok(viaSquash >= 3, 'hunks linked to the squash commit by fingerprint: ' + viaSquash)
  // the work commit (made before the squash): linked when it is read, as the Stop hook of the branch would have
  const bd = L.readCommits(repo, base + '..' + workSha)
  assert.equal(bd.length, 1)
  assert.ok(L.linkCommits(db, bd, 'work').links >= 3, 'work commit linked')
  const ins = L.recordInstall(db, repo, { commit: workSha, branch: 'work', base })
  assert.ok(ins.install > 0)
  const rel = L.recordRelease(db, repo, { version: '9.9.9', pr: '42', squash: squashSha, base, head: workSha })
  assert.ok(rel.squash && rel.squash.links >= 3)
  const w = why('chat.js:5').stdout
  assert.match(w, new RegExp('commit [0-9a-f]{8}')); assert.match(w, /installed work /); assert.match(w, /PR 42 · release 9\.9\.9/)
  // the branch is gone, only the squash commit is left: the release is still found, through the squash sha
  git('branch', '-D', 'work')
  db.exec("DELETE FROM stage_commits WHERE kind = 'release'")
  const w2 = JSON.parse(why('chat.js:5', '--json').stdout)
  const rec = (Array.isArray(w2) ? w2 : w2.changes || w2.records || [])[0]
  assert.ok(rec && rec.commits.some((c) => c.sha === squashSha), 'the squash commit carries the change')
  assert.ok(rec.releases.some((r) => r.version === '9.9.9' && r.pr === '42'), 'release via the squash sha')
  assert.equal(L.recordRelease(db, repo, { version: '9.9.9', pr: '42', squash: squashSha, base, head: squashSha }).squash.commits, 1) // idempotent
  // an install of the squashed main is a second install holding the squash commit
  assert.ok(L.recordInstall(db, repo, { commit: squashSha, branch: 'main', base: workSha }).install > ins.install)
})

// ---- 6. old installs, latency
await t('no db and no helper (an old install): the hook still returns at once and a later helper start catches up', () => {
  const home2 = join(root, 'app2'); mkdirSync(home2)
  const r = spawnSync('bash', [join(bin, 'chatdeck-hook'), 'prov', '--event', 'post-tool', '--team', 'tm', '--name', 'dev'], { input: '{"session_id":"x"}', encoding: 'utf8', env: { ...process.env, HERDR_APP_HOME: home2 } })
  assert.equal(r.status, 0); assert.equal(r.stdout, ''); assert.equal(r.stderr, '')
  assert.equal(readdirSync(join(home2, 'chatdeck-data', 'prov-spool')).length, 1)
  assert.equal(existsSync(join(home2, 'chatdeck-data', 'provenance.db')), false)
  const n = spawnSync(process.execPath, [join(bin, 'provspool.mjs'), '--event', 'stop', '--team', 'tm', '--name', 'dev'], { input: '{"session_id":"x"}', encoding: 'utf8', env: { ...process.env, HERDR_APP_HOME: home2 } })
  assert.equal(n.status, 0); assert.equal(n.stdout, ''); assert.equal(readdirSync(join(home2, 'chatdeck-data', 'prov-spool')).length, 2)
})
await t('provHooks (what gateSettings writes into a team session): every event, the command works, CHATDECK_NO_PROV turns it off', async () => {
  const K = await import(pathToFileURL(join(bin, 'teamkit.mjs')).href)
  const base = 'bash "' + join(bin, 'chatdeck-hook') + '" prov'
  const h = K.provHooks(base, 'tm', 'dev')
  assert.deepEqual(Object.keys(h).sort(), ['PostToolUse', 'SessionStart', 'Stop', 'UserPromptSubmit'])
  assert.match(h.PostToolUse[0].matcher, /Edit.*Write.*MultiEdit.*NotebookEdit.*Bash/)
  assert.match(h.SessionStart[0].matcher, /startup/)
  const home5 = join(root, 'app5'); mkdirSync(home5)
  for (const g of Object.values(h)) for (const x of g) for (const c of x.hooks) {
    const r = spawnSync('bash', ['-c', c.command], { input: '{"session_id":"s"}', encoding: 'utf8', env: { ...process.env, HERDR_APP_HOME: home5 } })
    assert.equal(r.status, 0); assert.equal(r.stdout, ''); assert.equal(r.stderr, '') // nothing printed, nothing for the agent to read
  }
  const spooled = readdirSync(join(home5, 'chatdeck-data', 'prov-spool')).map((n) => readFileSync(join(home5, 'chatdeck-data', 'prov-spool', n), 'utf8').split('\n')[0]).sort()
  assert.deepEqual(spooled.map((l) => l.split(' ')[1]).sort(), ['post-tool', 'prompt', 'session-start', 'stop'])
  assert.ok(spooled.every((l) => l.endsWith('--team tm --name dev')))
  const off = spawnSync('bash', [join(bin, 'chatdeck-hook'), 'prov', '--event', 'stop'], { input: '{}', encoding: 'utf8', env: { ...process.env, HERDR_APP_HOME: join(root, 'app3'), CHATDECK_NO_PROV: '1' } })
  assert.equal(off.status, 0); assert.equal(existsSync(join(root, 'app3')), false)
  // team.mjs uses it: its source calls provHooks and adds each group
  const src = readFileSync(join(bin, 'team.mjs'), 'utf8')
  assert.match(src, /provHooks\(provBase, id, name\)/); assert.match(src, /PostToolUse: ph\.PostToolUse/); assert.match(src, /\.\.\.ph\.SessionStart/); assert.match(src, /\.\.\.ph\.Stop/)
})
await t('the spool does not grow without bound', () => {
  const home6 = join(root, 'app6'), d = join(home6, 'chatdeck-data', 'prov-spool'); mkdirSync(d, { recursive: true })
  for (let i = 0; i < 501; i++) writeFileSync(join(d, 'x' + i + '.ev'), 'a\n{}\n--chatdeck-end--\n')
  spawnSync('bash', [join(bin, 'chatdeck-hook'), 'prov', '--event', 'stop'], { input: '{}', env: { ...process.env, HERDR_APP_HOME: home6 } })
  assert.equal(readdirSync(d).length, 501)
})
const big = JSON.stringify({ session_id: 'lat', tool_name: 'Edit', tool_use_id: 'toolu_lat', cwd: '/nonexistent', tool_response: { originalFile: 'x'.repeat(300000), structuredPatch: [] } })
await t('latency of the hook (reported)', () => {
  const home4 = join(root, 'app4'); mkdirSync(home4)
  const time = (cmd, args, input, env) => { const n = 40; const t0 = process.hrtime.bigint(); for (let i = 0; i < n; i++) spawnSync(cmd, args, { input, env }); return Number(process.hrtime.bigint() - t0) / 1e6 / n }
  const env = { ...process.env, HERDR_APP_HOME: home4 }
  const small = time('bash', [join(bin, 'chatdeck-hook'), 'prov', '--event', 'post-tool', '--team', 'tm', '--name', 'dev'], '{"session_id":"x","tool_name":"Bash"}', env)
  const large = time('bash', [join(bin, 'chatdeck-hook'), 'prov', '--event', 'post-tool', '--team', 'tm', '--name', 'dev'], big, env)
  const none = time('bash', ['-c', 'cat >/dev/null'], big, env)
  console.log(`hook latency (mean of 40 runs): prov small input ${small.toFixed(1)} ms, prov 300 KB input ${large.toFixed(1)} ms; floor (bash -c cat) ${none.toFixed(1)} ms`)
  assert.ok(large < 100, 'the prov hook must stay well under 100 ms, was ' + large)
})
fin()
rmSync(root, { recursive: true, force: true })
console.log(process.exitCode ? 'provenance: FAILED' : 'ok: provenance (' + passed + ' checks)')
process.exit(process.exitCode || 0)
