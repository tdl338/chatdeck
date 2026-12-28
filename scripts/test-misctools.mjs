// The smaller programs: install-dev, update, policies, search, costs, stats, team why, the model switch.
//   node scripts/test-misctools.mjs
import './lib-testenv.mjs'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'misct-'))), BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin'), app = join(tmp, 'app'), data = join(app, 'chatdeck-data')
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }))
process.env.HERDR_APP_HOME = app; process.env.HERDR_APP_BIN = 'true'
const imp = (n) => import('../mods/chatdeck/bin/' + n + '.mjs')
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++; console.log('ok   ' + name) } catch (e) { console.log('FAIL ' + name + '\n' + e.stack); process.exitCode = 1 } }
const write = (dir, f, s) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), typeof s === 'string' ? s : JSON.stringify(s)) }
const read = (...p) => readFileSync(join(...p), 'utf8')
const sh = (dir, ...a) => { const r = spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' }); if (r.status) throw new Error('git ' + a.join(' ') + ': ' + r.stderr); return r.stdout.trim() }
const mkRepo = (n) => { const d = join(tmp, n); mkdirSync(d); sh(d, 'init', '-q', '-b', 'main'); sh(d, 'config', 'user.email', 'me@example.com'); sh(d, 'config', 'user.name', 'Me'); return d }
const node = (file, args, o = {}) => spawnSync('node', [join(BIN, file), ...args], { encoding: 'utf8', env: { ...process.env, ...o.env }, cwd: o.cwd || tmp })

const I = await imp('installdev'), J = await imp('journal')
const two = (n) => { // a repository with a change on a branch, and an install of its main
  const d = mkRepo(n), home = join(tmp, n + '-home'); for (const w of [d, home]) { write(w, 'mods/a/x.txt', 'old x\n'); write(w, 'mods/a/run', 'run\n') }
  sh(d, 'add', '-A'); sh(d, 'commit', '-qm', 'base'); sh(d, 'switch', '-qc', 'f'); write(d, 'mods/a/x.txt', 'new x\n'); write(d, 'mods/a/new.txt', 'new file\n'); sh(d, 'add', '-A'); sh(d, 'commit', '-qm', 'f'); return { d, home }
}
const inst = (d, home, smoke = () => []) => I.installDev(d, 'f', home, { skipTests: true, smoke, journal: J.openJournal('install-dev', d, { home: app }) })
const stopped = (n, after) => { // an install that ends right after a step, as when its terminal is closed
  const x = two(n), jr = J.openJournal('install-dev', x.d, { home: app }), rec = jr.record
  assert.throws(() => I.installDev(x.d, 'f', x.home, { skipTests: true, journal: { ...jr, get data() { return jr.data }, forget() { throw new Error('killed') }, record: (...a) => { rec(...a); if (a[0] === after) throw new Error('killed') } } })); return x
}
await t('an interrupted install, run again: files put back meanwhile are copied, an edit made meanwhile is refused and stays', () => {
  const a = stopped('back', 'copy'); assert.equal(read(a.home, 'mods/a/x.txt'), 'new x\n'); write(a.home, 'mods/a/x.txt', 'old x\n')
  const r = inst(a.d, a.home); assert.equal(r.ok, true, I.installText('f', r)); assert.equal(read(a.home, 'mods/a/x.txt'), 'new x\n')
  const b = stopped('edit', 'backup'); write(b.home, 'mods/a/x.txt', 'by hand\n'); const q = inst(b.d, b.home); assert.equal(q.ok, false); assert.match(q.stopped, /changes the branch does not start from/); assert.equal(read(b.home, 'mods/a/x.txt'), 'by hand\n')
  const c = stopped('half', 'backup'); write(c.home, 'mods/a/new.txt', 'new f'); const h = inst(c.d, c.home); assert.equal(h.ok, true, I.installText('f', h)); assert.equal(read(c.home, 'mods/a/new.txt'), 'new file\n'); assert.ok(h.steps.some((s) => s.step === 'backup' && /earlier run/.test(s.detail)), 'cut off halfway through the copy: it goes on')
})
await t('a change of only the executable bit is installed, both ways', () => {
  const d = mkRepo('mode'), home = join(tmp, 'mode-home'), x = (p) => Boolean(statSync(p).mode & 0o100); for (const w of [d, home]) { write(w, 'mods/a/on', 'a\n'); write(w, 'mods/a/off', 'b\n'); chmodSync(join(w, 'mods/a/off'), 0o755) }
  sh(d, 'add', '-A'); sh(d, 'commit', '-qm', 'base'); sh(d, 'switch', '-qc', 'f'); chmodSync(join(d, 'mods/a/on'), 0o755); chmodSync(join(d, 'mods/a/off'), 0o644); sh(d, 'commit', '-qam', 'modes')
  const r = I.installDev(d, 'f', home, { skipTests: true, smoke: () => [] }); assert.equal(r.ok, true, I.installText('f', r)); assert.deepEqual([x(join(home, 'mods/a/on')), x(join(home, 'mods/a/off'))], [true, false])
  assert.equal(I.installDev(d, 'f', home, { skipTests: true }).nothing, true, 'and then there is nothing left to do')
})
await t('an update puts the record of the last install-dev aside with the old files', async () => {
  const { updateFiles, partsOf } = await imp('installfiles'), src = join(tmp, 'usrc'), dirs = { app: join(tmp, 'uapp'), claude: join(tmp, 'ucl'), bin: join(tmp, 'ubin') }
  for (const p of partsOf(src, dirs)) write(p.from, p.run ? '../' + p.name : 'f.txt', 'new'); write(dirs.app, 'chatdeck-data/installed.json', { commit: 'abc' })
  const r = updateFiles(src, dirs); assert.equal(r.ok, true, r.error); assert.ok(!existsSync(join(dirs.app, 'chatdeck-data/installed.json'))); assert.equal(JSON.parse(read(r.backup, 'installed.json')).commit, 'abc')
})

// update.mjs with a GitHub of its own: fetch is replaced before the program starts.
const upd = (args, { fetch = 'throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } })', wait } = {}) => { const pre = 'data:text/javascript,' + encodeURIComponent('globalThis.fetch = async () => { ' + fetch + ' }'), a = ['--import', pre, join(BIN, 'update.mjs'), ...args], env = { ...process.env, TMPDIR: tmp }; if (wait) return spawn('node', a, { env }); const r = spawnSync('node', a, { encoding: 'utf8', env }); let j = null; try { j = JSON.parse(r.stdout) } catch {} return { ...r, j } }
const latest = 'return { ok: true, status: 200, json: async () => ({ tag_name: "v99.0.0", body: "n" }) }', state = () => JSON.parse(read(data, 'update.json'))
await t('an update without a network says so and leaves no folder; a version that is none is refused; an older one only by name', () => {
  write(data, 'update.json', { latest: { version: '99.0.0' } }); const left = () => readdirSync(tmp).filter((n) => n.startsWith('chatdeck-update-')).length, n = left()
  const r = upd(['apply']); assert.equal(r.status, 1); assert.equal(r.j.ok, false); assert.match(r.j.error, /could not be reached \(ENOTFOUND\)/); assert.equal(left(), n)
  assert.match(upd(['apply', '--force']).j.error, /ENOTFOUND/, '--force is no version'); for (const v of ['banana', '../x']) { assert.match(upd(['apply', v]).j.error, /not a version/); assert.match(upd(['skip', v]).j.error, /not a version/) } assert.equal(state().skipped, undefined)
  write(data, 'update.json', { latest: { version: '0.0.1' } }); assert.match(upd(['apply']).j.error, /not newer/); assert.match(upd(['apply', '0.0.1']).j.error, /ENOTFOUND/); assert.equal(upd(['skip', 'v0.0.1']).j.skipped, '0.0.1')
})
await t('"off" or "skip" said while a check waits for GitHub stays said', async () => {
  write(data, 'update.json', '{}'); const p = upd(['check'], { fetch: 'await new Promise((r) => setTimeout(r, 1500)); ' + latest, wait: true }), done = new Promise((r) => p.on('exit', r)); await new Promise((r) => setTimeout(r, 500))
  upd(['off']); upd(['skip', '99.0.0']); await done; const s = state(); assert.deepEqual([s.off, s.skipped, s.latest.version], [true, '99.0.0', '99.0.0']); assert.equal(upd(['on']).j.latest, '99.0.0')
  write(data, 'update.json', '{"latest'); assert.equal(upd(['check'], { fetch: latest }).j.newer, true, 'a damaged file is only a cache')
})

const P = await imp('policy')
await t('a time is a span or a date with its year; a bare number is none; --since looks back', () => {
  const now = Date.parse('2026-12-20T12:00:00Z'); for (const x of ['5', '12', 'soon', '', 'May 5']) assert.equal(P.parseWhen(x, now), null, x)
  assert.equal(P.parseWhen('2h', now), '2026-12-20T14:00:00.000Z'); assert.equal(P.parseWhen('2027-01-02', now), new Date(2027, 0, 2).toISOString()); assert.equal(P.parseWhen('2027-01-02T10:00:00Z', now), '2027-01-02T10:00:00.000Z')
  assert.equal(P.parseSince('90m', now), '2026-12-20T10:30:00.000Z'); assert.equal(P.parseSince('2w', now), '2026-12-06T12:00:00.000Z'); assert.equal(P.parseSince('yesterday', now), null)
})
await t('a policy that could never apply is refused, a data-file one is shown as that, and Windows paths are understood', () => {
  const f = join(tmp, 'policy.json'), add = (o) => P.addPolicy(f, { team: 't', by: 'x', home: '/home/p', ...o })
  assert.throws(() => add({ kind: 'install', path: '/opt/x/y', conditions: ['tests-green'] }), /never apply/); add({ kind: 'install', path: '/opt/x/y' }); add({ kind: 'install', branch: 'feat/*', conditions: ['tests-green'] }); add({ kind: 'install', dataFile: 'config.json' })
  assert.match(P.listText(P.readPolicies(f), []).split('\n')[2], /only config\.json/)
  const w = (p) => P.checkPath(p, 'C:\\Users\\p', 'C:\\Users\\p\\.config\\herdr-app', true); for (const p of ['C:\\Users\\p\\work\\out', '~\\work', 'D:/builds/x']) assert.equal(w(p), null, p)
  assert.match(w('C:\\'), /too wide/); assert.match(w('~'), /too wide/); assert.match(w('c:\\users\\p\\.config\\herdr-app\\chatdeck-data'), /own data/); assert.match(w('C:\\a\\..\\b'), /\.\./); assert.match(P.checkPath('C:\\x\\y', '/home/p', '/home/p/a', false), /absolute/)
})
await t('a redirect is no command of its own in the approvals', async () => {
  const { commandClass: c } = await imp('approvals')
  const one = c('npm test'); for (const x of ['npm test 2>&1', 'npm test > out.log', 'npm test &> out.log', 'npm test 2>/dev/null', 'npm test >"a b.log" 2>&1']) assert.equal(c(x), one, x)
  assert.equal(c('npm test 2>&1 | tail -5'), c('npm test | tail -5')); assert.equal(c('npm test & npm run lint'), c('npm test; npm run lint')); assert.notEqual(c('npm test && rm x'), one)
})
await t('a page published as one text or edited in place is checked too; a small edit is not asked for the line', async () => {
  const A = await imp('artifactcheck'), go = (n, ti) => { const p = A.publishOf('mcp__claude-artifacts__' + n, ti); return p && A.publishCheck(p) }
  assert.ok(go('publish_version', { content: '<p>x</p>' })); assert.equal(go('publish_version', { content: '<p>x</p><footer>Left out: nothing</footer>' }), null)
  assert.equal(go('edit_version', { slug: 's', edits: [{ old_text: 'a', new_text: 'b' }] }), null); assert.ok(go('edit_version', { edits: [{ old_text: 'left out: y', new_text: '' }] })); assert.equal(go('edit_version', { edits: [{ old_text: 'left out: y', new_text: 'left out: z' }] }), null)
  assert.equal(A.publishOf('mcp__claude-artifacts__edit_version', { slug: 's' }).slug, '', 'an edit does not count as the page having passed'); assert.equal(A.publishOf('mcp__claude-artifacts__create_from_type', { slug: 's' }), null, 'an empty copy has nothing to check'); assert.equal(A.publishOf('mcp__claude-artifacts__read_artifact', { slug: 's' }), null)
})
await t('two rounds never share a file: another alphabet, or a long topic', async () => {
  const { roundSlug: s } = await imp('round'); assert.notEqual(s('аудит'), s('監査')); assert.equal(s('аудит'), s(' Аудит ')); for (const x of ['аудит', 'Café plans', 'x'.repeat(60)]) assert.match(s(x), /^[a-z0-9-]{1,47}$/)
  assert.notEqual(s('a'.repeat(45) + ' one'), s('a'.repeat(45) + ' two')); assert.equal(s('What to fix: speed!'), 'what-to-fix-speed'); assert.equal(s('Fix “this” now…'), 'fix-this-now'); assert.equal(s(''), 'round')
})
await t('a file counts as named by a task only as a name of its own', async () => {
  const { taskOverlap: o } = await imp('jev')
  assert.equal(o(['bin/log.mjs', 'a.js', 'lib/index.js'], 'Fix changelog.mjs and data.json and src/web/index.js'), 0)
  for (const x of ['Fix bin/log.mjs.', 'fix log.mjs:12', 'see /home/p/repo/bin/log.mjs', 'the (log.mjs) file', 'in ./bin/log.mjs, please', 'bin\\log.mjs']) assert.equal(o(['bin/log.mjs'], x), 1, x)
  assert.equal(o(['app/[id]/page.tsx', 'my docs/a b.md'], 'change app/[id]/page.tsx and "my docs/a b.md"'), 2)
})
const line = (o) => JSON.stringify(o) + '\n', iso = (ago) => new Date(Date.now() - ago).toISOString(), DAY = 86400000
await t('a search of the last day leaves out what is older in a conversation still going on', () => {
  const home = join(tmp, 'shome'), msg = (ts, text) => line({ type: 'user', timestamp: ts, cwd: '/w', sessionId: 's', message: { content: text } }); write(home, '.claude/projects/p/s.jsonl', msg(iso(80 * DAY), 'old needle') + msg(iso(1000), 'new needle'))
  const hits = (...a) => JSON.parse(node('search.mjs', ['needle', ...a], { env: { HOME: home } }).stdout).hits.map((h) => h.text); assert.deepEqual(hits('--days', '1'), ['new needle']); assert.equal(hits().length, 2)
})
await t('the cost report: --since in minutes to weeks or a date; anything else is an error, not a report of nothing', () => {
  const step = (id, ts) => line({ type: 'assistant', timestamp: ts, message: { id: 'msg_' + id, model: 'claude-opus-4-5', usage: { input_tokens: 100, output_tokens: 10 }, content: [] } }); write(tmp, 'cost.jsonl', step('a', iso(10 * DAY)) + step('b', iso(3600000)))
  const run = (since) => node('costreport.mjs', ['--json', ...(since ? ['--since', since] : []), 'x=' + join(tmp, 'cost.jsonl')]), calls = (s) => { const m = /"calls":\s*(\d+)/.exec(run(s).stdout); return m && Number(m[1]) }
  assert.deepEqual([calls(), calls('90m'), calls('2w'), calls('30m'), calls(iso(2 * DAY).slice(0, 10))], [2, 1, 2, 0, 1]); for (const x of ['yesterday', '5']) { const r = run(x); assert.equal(r.status, 1); assert.match(r.stderr, /--since is/); assert.equal(r.stdout, '') }
})
await t('team why: "#" in a folder name, a range the wrong way round, and a name that is nowhere', async () => {
  const { parseTarget: p, runWhy } = await imp('provwhy')
  assert.deepEqual(p('src/C#/Foo.cs'), { file: 'src/C#/Foo.cs' }); assert.deepEqual(p('src/C#/Foo.cs#Foo.Bar'), { file: 'src/C#/Foo.cs', symbol: 'Foo.Bar' }); assert.deepEqual(p('src/C#/Foo.cs:3'), { file: 'src/C#/Foo.cs', from: 3, to: 3 }); assert.deepEqual(p('chat.js#Chat.#x'), { file: 'chat.js', symbol: 'Chat.#x' })
  assert.deepEqual(p('a#b.js', (f) => f === 'a#b.js'), { file: 'a#b.js' }); assert.deepEqual(p('a.txt:60-40'), { file: 'a.txt', from: 40, to: 60 })
  const d = mkRepo('why'); write(d, 'a.txt', 'one\ntwo\nthree\n'); sh(d, 'add', '-A'); sh(d, 'commit', '-qm', 'first'); const w = (x) => runWhy([x], { cwd: d })
  assert.match(w('a.txt:3-2').text, /a\.txt:3/); assert.equal(w('annn').code, 1); assert.match(w('annn').text, /No member or file named annn/); assert.match(w('b/c.txt').text, /^No file named/); assert.equal(w('a.txt').code, 0)
})
await t('a chat command that failed ends with exit 1; the answer is still printed, and a plan that is refused is an answer', () => {
  const c = (...a) => { const r = node('commandsio.mjs', a); return [r.status, JSON.parse(r.stdout).ok] }; assert.deepEqual(c('run', 'nope'), [1, false]); assert.deepEqual(c('delete', 'nope'), [1, false]); assert.deepEqual(c('plan', 'nope'), [0, false]); assert.equal(node('commandsio.mjs', ['list']).status, 0)
})
await t('the stats count the conversation a member had, not the one that has its old address now', async () => {
  const S = await imp('stats'), T = 'st', dir = 'teams/' + T + '/', tr = (n) => { write(tmp, n + '.jsonl', ''); return join(tmp, n + '.jsonl') }, ses = (n, sid, path, at) => write(data, 'sessions/' + n + '.json', { at, session_id: sid, transcript_path: path }), at = (h) => iso((100 - h) * 3600000)
  write(data, dir + 'team.json', { lead: 't1' }); write(data, dir + 'ended.json', { dev: { name: 'dev', address: 't2', session: 'S2' }, old: { name: 'old', address: 't9', session: 'S9' } })
  write(data, dir + 'log.jsonl', [['start', 'dev', 't2', 1], ['stop', 'dev', null, 5], ['start', 'kim', 't3', 2], ['stop', 'kim', null, 6], ['start', 'ann', 't4', 3], ['start', 'bo', 't5', 4], ['stop', 'bo', null, 8]].map(([kind, to, address, h]) => line({ t: at(h), kind, to, ...(address ? { address } : {}) })).join(''))
  ses('t1', 'L', tr('lead'), at(90)); ses('t2', 'X', tr('private'), at(90)); ses('session-S2', 'S2', tr('dev'), at(5)); ses('t3', 'Y', tr('private2'), at(90)); ses('t4', 'A', tr('ann'), at(90)); ses('t5', 'B', tr('bo'), at(8))
  assert.deepEqual(S.conversationsOf(T).convs.map((c) => c.member + ' ' + c.path.slice(tmp.length + 1, -6)), ['lead lead', 'dev dev', 'ann ann', 'bo bo'])
})
await t('the efficiency card: a change made while the numbers are worked out counts as one', async () => {
  const S = await imp('statstool'), f = join(tmp, 'cost.jsonl'), was = S.stampNow([f]); assert.equal(S.fingerprint([f], was), S.fingerprint([f])); write(data, 'teams/st/board.json', { tasks: [], n: 1 }); assert.notEqual(S.fingerprint([f], was), S.fingerprint([f]))
})
await t('status files of conversations that are gone are removed after a month; the others stay', async () => {
  const { saveStatus } = await imp('statusline'), d = join(tmp, 'sapp', 'chatdeck-data', 'sessions'), old = (n, path, days) => { write(d, n + '.json', { transcript_path: path }); const at = Date.now() / 1000 - days * 86400; utimesSync(join(d, n + '.json'), at, at) }, env = { HERDR_APP_HOME: join(tmp, 'sapp'), HC_TERMINAL_ID: 't7' }
  old('gone', '/nowhere.jsonl', 40); old('kept', join(tmp, 'cost.jsonl'), 40); old('recent', '/nowhere.jsonl', 10); saveStatus(JSON.stringify({ session_id: 'n1' }), env); assert.deepEqual(readdirSync(d).sort(), ['kept.json', 'recent.json', 'session-n1.json', 't7.json'])
})

// The model switch against a fake hc: a script that answers from a folder.
const hcDir = join(tmp, 'hc'); write(hcDir, 'hc', `#!/usr/bin/env node
const fs = require('fs'), d = ${JSON.stringify(hcDir)}, a = process.argv.slice(2), has = (f) => fs.existsSync(d + '/' + f)
fs.appendFileSync(d + '/calls', a.join(' ') + '\\n'); const n = fs.readFileSync(d + '/calls', 'utf8').split('\\n').filter((l) => /^(get|ls)/.test(l)).length
if ((a[0] === 'get' || a[0] === 'ls') && has('silent') && n <= 6) process.exit(1)
if (a[0] === 'get') console.log(JSON.stringify({ address: 't1', state: 'live', labels: {} }))
if (a[0] === 'ls') console.log('{"terminals":[]}')
if (a[0] === 'send') { const s = ${JSON.stringify(join(tmp, 'cl', 'settings.json'))}; fs.mkdirSync(require('path').dirname(s), { recursive: true }); let o = {}; try { o = JSON.parse(fs.readFileSync(s)) } catch {} ; o.model = has('changed') ? 'haiku' : 'opus'; fs.writeFileSync(s, JSON.stringify(o)) }
if (a[0] === 'read') console.log(n >= (has('silent') ? 7 : 1) ? 'Set model to opus' : 'busy')
`); chmodSync(join(hcDir, 'hc'), 0o755)
const sw = (flags = [], settings) => { for (const f of ['calls', 'silent', 'changed']) rmSync(join(hcDir, f), { force: true }); rmSync(join(tmp, 'cl'), { recursive: true, force: true }); for (const f of flags) write(hcDir, f, ''); if (settings) write(tmp, 'cl/settings.json', settings); const r = node('setmodel.mjs', ['t1', 'opus'], { env: { PATH: hcDir + ':' + process.env.PATH, CHATDECK_FAKE_HC: '1', CLAUDE_CONFIG_DIR: join(tmp, 'cl') } }); return { r, s: JSON.parse(read(tmp, 'cl/settings.json')) } }
await t('switching one chat leaves the default model as it was: no settings file yet, one set, and one the person changed meanwhile', () => {
  const a = sw(); assert.equal(a.r.status, 0, a.r.stderr); assert.deepEqual(a.s, {}); assert.deepEqual(sw([], { model: 'sonnet', x: 1 }).s, { model: 'sonnet', x: 1 }); assert.deepEqual(sw(['changed'], { model: 'sonnet' }).s, { model: 'haiku' })
})
await t('a moment without an answer from Herdr does not end the wait for the switch', () => { const a = sw(['silent']); assert.equal(a.r.status, 0, a.r.stderr) })
console.log('misctools: ' + passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
