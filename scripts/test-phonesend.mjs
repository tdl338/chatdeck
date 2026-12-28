#!/usr/bin/env node
// What the phone page does to an agent (Full control): checked by its program (bin/phonesend.mjs), done by Chatdeck (lib/phonedo.js) the way the same thing goes there.
import './lib-testenv.mjs' // first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, readdirSync, existsSync, realpathSync, rmSync, utimesSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { stubUi } from './lib-stubui.mjs'
import { phoneData, nowFile, talkFile, mayFile, doFolder } from '../mods/chatdeck/bin/phonedata.mjs'
import { phoneActs, phoneCommands } from '../mods/chatdeck/bin/phonesend.mjs'
import { phoneFiles, safeName, sweep } from '../mods/chatdeck/bin/phonefiles.mjs'
import { withFiles, namesOnly } from '../mods/chatdeck/bin/attach.mjs'
import { warningsFor, promptWarnings } from '../mods/chatdeck/bin/phonewarn.mjs'
import { menuOpen } from '../mods/chatdeck/bin/menu.mjs'
import { parseDialog } from '../mods/chatdeck/bin/dialog.mjs'
import { sentLately } from '../mods/chatdeck/bin/phonelog.mjs'
import { RULES, allows, typedText } from '../mods/chatdeck/bin/phonerules.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

const root = realpathSync(mkdtempSync(join(tmpdir(), 'phonesend-'))), env = { ...process.env, HERDR_APP_HOME: root }, put = (f, x) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(x)) }
put(nowFile(env), { at: 1, teams: [{ id: 't1', name: 'Shop', members: [{ name: 'lead', role: 'lead' }, { name: 'api', role: 'worker' }] }] })
put(talkFile(env), { t1: { lead: { path: null, addr: '@1', folder: '/a' }, api: { path: null, addr: '@2', folder: '/b' }, over: { addr: '@9' } }, '~': { 3: { path: null, addr: '@3', folder: '/c', name: 'Which licence?', app: 'Claude Code', status: 'idle' }, 4: { addr: '@4', folder: null, name: 'Gone' } } })
let screen = '', fast = false, two = 'working'; const sentTo = [], files = phoneFiles(env), data = { ...phoneData(env), ...files }, ui = await stubUi(), shared = { 'chatdeck.phoneOn': true, 'chatdeck.sending': {}, 'chatdeck.queue': {} }, term = (address, status) => ({ address, status, state: 'live', labels: {} })
const herdr = async (a) => { sentTo.push(a); return a[0] === 'send' && !fast ? new Promise(() => {}) : { code: 0, stdout: a[0] === 'read' ? screen : fast ? '{"ok":true}' : '', stderr: '' } }
ui.host.set({ home: () => root, appHome: () => root, shared, setShared: (k, v) => { shared[k] = v }, readTextFile: async (p) => readFileSync(p, 'utf8'), terminals: () => [term('@1', 'idle'), term('@2', two), term('@3', 'idle')], agents: () => [], panes: () => [], spaces: () => [], exec: (_, a) => herdr(a), hc: (a) => herdr(a) }) // Herdr never says that a message arrived, so it stays "Sending…"
const { doForPhone } = await ui.load('phonedo.js'), level = (x) => put(mayFile(env), { level: x }), rows = [{ name: '/ship', what: 'Merge the work and publish it' }, { name: '/tdd', what: 'Build test-first' }]
const { act, state } = phoneActs(data, async () => ({ ok: true, rows }), env), send = (id, who, x) => act(id, who, { do: 'send', ...x }), stand = async (id, who) => { const r = await ticks(state(id, who)); return r }, ticks = async (p) => { let on = true; p.finally(() => { on = false }); while (on) { await doForPhone(); await new Promise((ok) => setTimeout(ok, 30)) } return p }

await t('a message goes the way one typed at the computer goes: sent, or kept while the agent works', async () => {
  level('full'); assert.deepEqual(await ticks(send('t1', 'lead', { text: ' Make it blue\r\nplease ' })), { ok: true }); assert.equal(shared['chatdeck.sending']['@1'].text, 'Make it blue\nplease'); assert.equal((await stand('t1', 'lead')).sending, 'Make it blue\nplease')
  assert.deepEqual(await ticks(send('t1', 'api', { text: 'And the button', seen: ['worker'] })), { ok: true }); assert.deepEqual(shared['chatdeck.queue']['@2'].map((x) => x.text), ['And the button']); assert.deepEqual((await stand('t1', 'api')).queue.map((x) => x.text), ['And the button'])
  assert.deepEqual(await ticks(send('~', '3', { text: 'Take MIT' })), { ok: true }); assert.equal(shared['chatdeck.sending']['@3'].text, 'Take MIT'); assert.deepEqual(sentTo.filter((x) => x[0] === 'send'), [['send', '--json', '@1', 'Make it blue\nplease'], ['send', '--json', '@3', 'Take MIT']])
  assert.deepEqual(sentLately(env).map((x) => [x.to, x.said, x.failed]), [['Which licence?', 'Take MIT', false], ['api in Shop', 'And the button', false], ['lead in Shop', 'Make it blue\nplease', false]]); assert.deepEqual(readdirSync(doFolder(env)), ['done']); assert.deepEqual(readdirSync(join(doFolder(env), 'done')), [])
})
await t('what needs a warning isn\'t sent until it was said', async () => {
  const n = sentLately(env, 99).length, no = async (id, who, text, seen) => { const r = await send(id, who, { text, seen }); assert.deepEqual([r.ok, r.why], [false, 'warn']); return r.warn }
  assert.deepEqual(await no('t1', 'api', 'Hi'), ['worker']); assert.deepEqual(await no('t1', 'lead', 'Push it to GitHub'), ['power']); assert.deepEqual(await no('t1', 'api', 'Now merge it', ['worker']), ['worker', 'power']); assert.deepEqual(await no('~', '3', '/ship today'), ['power'], 'what the skill does counts'); assert.deepEqual(await no('~', '3', 'Delete it', 'power'), ['power'])
  assert.equal(sentLately(env, 99).length, n); assert.deepEqual(await ticks(send('~', '3', { text: '/ship today', seen: ['power'] })), { ok: true })
  assert.deepEqual(warningsFor({}, '/tdd the total', rows), []); assert.deepEqual(warningsFor({}, 'Is /ship any good?', rows), []); for (const x of ['git push', 'delete the old file', 'Make a PR']) assert.deepEqual(warningsFor({}, x), ['power'])
})
await t('only an agent that is on the page, and only text that fits', async () => {
  for (const q of [['t1', 'over'], ['t1', 'nobody'], ['t2', 'lead'], ['~', '9'], ['~', 'constructor'], ['__proto__', 'x']]) assert.equal((await send(...q, { text: 'Hi' })).why, 'gone', q.join()); for (const text of ['', '  ', undefined, 5, 'x'.repeat(RULES.message + 1)]) assert.equal((await send('t1', 'lead', { text })).why, 'unfit')
  assert.equal(typedText('a\x1b[31mb\x03', 99), 'a [31mb'); const r = await ticks(send('~', '4', { text: 'Hi' })); assert.deepEqual(r, { ok: false, why: 'gone' }, 'its terminal ended'); assert.equal(sentLately(env)[0].failed, true)
})
await t('Chatdeck looks at the level itself, and nothing is sent late', async () => {
  const before = JSON.stringify([shared['chatdeck.sending'], shared['chatdeck.queue']]), ask = (n, x) => put(join(doFolder(env), n + '.json'), { do: 'send', addr: '@1', text: 'Late', at: Date.now(), ...x })
  level('full'); ask('old', { at: Date.now() - RULES.handOver - 1 }); ask('none', { at: undefined }); await doForPhone(); level('answer'); ask('x'); await doForPhone(); assert.ok(existsSync(join(doFolder(env), 'x.json')), 'not even looked at'); assert.equal(JSON.stringify([shared['chatdeck.sending'], shared['chatdeck.queue']]), before)
  rmSync(join(doFolder(env), 'x.json')); shared['chatdeck.phoneOn'] = false; level('full'); ask('y'); await doForPhone(); assert.ok(existsSync(join(doFolder(env), 'y.json'))); rmSync(join(doFolder(env), 'y.json')); shared['chatdeck.phoneOn'] = true
  const wait = RULES.handOver; RULES.handOver = 300; try { assert.deepEqual(await send('t1', 'lead', { text: 'Anyone there?' }), { ok: false, why: 'closed' }) } finally { RULES.handOver = wait } assert.deepEqual(readdirSync(doFolder(env)), ['done'], 'taken back'); assert.equal(sentLately(env)[0].failed, true)
})
const RULE = '─'.repeat(40), box = (command, q, ...o) => [RULE, ' Bash command', '', '   ' + command, '', ' ' + q, ...o.map((x, i) => (i ? '   ' : ' ❯ ') + (i + 1) + '. ' + x), '', ' Esc to cancel'].join('\n'), PUSH = box('git push origin main', 'Do you want to proceed?', 'Yes', "Yes, and don't ask again for git push commands", 'No, and tell Claude what to do differently (esc)')
await t('what an agent asks on its screen is answered as with the button in the chat, a permission only after its warning', async () => {
  level('full'); two = 'blocked'; screen = PUSH; const s = await stand('t1', 'api'), prompt = s.prompt.id, pick = (n, more) => ticks(act('t1', 'api', { do: 'pick', prompt, n, ...more })), keys = () => sentTo.filter((x) => x[0] === 'keys').map((x) => x.slice(1)); assert.equal(s.status, 'blocked'); assert.equal(s.prompt.options.length, 3)
  assert.deepEqual((await pick(0)).warn, ['allow']); assert.deepEqual((await pick(1, { seen: ['allow'] })).warn, ['always']); for (const n of [3, -1, '0', undefined, 'enter']) assert.equal((await pick(n)).why, 'unfit', String(n)); assert.equal((await pick(0, { prompt: 'x', seen: ['allow'] })).why, 'changed'); assert.deepEqual(keys(), [])
  screen = PUSH.replace('origin main', 'origin --force'); assert.equal((await pick(0, { seen: ['allow'] })).why, 'changed', 'another command stands there now'); assert.deepEqual(keys(), [])
  screen = PUSH; assert.deepEqual(await pick(0, { seen: ['allow'] }), { ok: true }); assert.deepEqual(keys(), [['@2', '1']]); assert.deepEqual([sentLately(env)[0].about, sentLately(env)[0].said, sentLately(env)[0].failed], ['Do you want to proceed?', 'Yes', false]); assert.deepEqual(await pick(2), { ok: true }, 'a no needs no slider')
  two = 'working'; assert.equal((await pick(0, { seen: ['allow'] })).why, 'changed', 'it doesn\'t wait any more'); assert.equal((await stand('t1', 'api')).prompt, null)
  two = 'blocked'; screen = 'Something new\npress a key'; const raw = (await stand('t1', 'api')).prompt; assert.equal(raw.raw, true); assert.deepEqual((await pick('enter', { prompt: raw.id })).warn, ['blind']); assert.deepEqual(await pick('esc', { prompt: raw.id }), { ok: true }); assert.deepEqual(keys().at(-1), ['@2', 'esc']); two = 'working'
  const blue = parseDialog(box('x', 'Which colour?', 'Blue', 'Green')), go = parseDialog(box('x', 'What next?', 'Push it to GitHub', 'Wait')); assert.deepEqual(promptWarnings(parseDialog(box('x', 'Do you want to proceed?', 'Yes', 'Yes, and switch to auto mode', 'No')), 1), ['always']); assert.deepEqual([promptWarnings(blue, 0), promptWarnings(go, 0)], [[], ['power']])
})
await t('a menu that a command opened is shown and answered, and nothing is typed into it', async () => {
  const MENU = '❯ /model opus\n▔▔▔▔\n  Switch model?\n  Your next response will be slower\n\n  ❯ 1. Yes, switch to Opus\n    2. No, go back\n\n  enter to confirm · esc to cancel', n = JSON.stringify(shared['chatdeck.sending']); level('full'); screen = MENU
  const p = (await stand('~', '3')).prompt; assert.deepEqual(p.options.map((o) => o.label), ['Yes, switch to Opus', 'No, go back']); assert.equal((await ticks(send('~', '3', { text: 'Go on then' }))).why, 'asks'); assert.equal(JSON.stringify(shared['chatdeck.sending']), n); assert.deepEqual(await ticks(act('~', '3', { do: 'pick', prompt: p.id, n: 1 })), { ok: true }); assert.deepEqual(sentTo.at(-1), ['keys', '@3', '2'])
  for (const x of ['', '● I would do this:\n❯ 1. Tests\n  2. Docs\nesc to cancel\n────\n❯ \n────', '❯ 1. an old message of mine\n● Done\n❯ ']) assert.equal(menuOpen(x), false, x); screen = ''
})
await t('the page is told when Frugal sets the effort and Jev picked the model', async () => {
  const f = join(root, '.claude', 'frugal', 'status', 's1.json'), of = async (x) => { put(f, x); const r = await stand('~', '3'); return [r.effort, r.auto] }; put(join(root, 'chatdeck-data', 'sessions', '@3.json'), { session_id: 's1', effort: { level: 'medium' }, model: { id: 'claude-opus-5-6' } }); level('full')
  assert.deepEqual(await of({ verdict: { effort: 'low' } }), ['low', true]); assert.deepEqual(await of({ verdict: {} }), ['medium', true]); assert.deepEqual(await of({ off: true, verdict: { effort: 'low' } }), ['medium', false]); assert.deepEqual(await of({ ended: true, verdict: { effort: 'low' } }), ['medium', false]); rmSync(f); assert.equal((await stand('~', '3')).auto, false)
})
await t('stop, the messages that wait, the model and the effort', async () => {
  const did = (id, who, x) => ticks(act(id, who, x)), queue = () => (shared['chatdeck.queue']['@2'] ?? []).map((x) => x.text), q = (op, id) => did('t1', 'api', { do: 'queue', op, id }); fast = true; sentTo.length = 0
  assert.deepEqual(await did('t1', 'api', { do: 'stop' }), { ok: true }); assert.deepEqual(sentTo.at(-1), ['interrupt', '@2'])
  shared['chatdeck.queue'] = { '@2': ['a', 'b', 'c'].map((text) => ({ id: 'i' + text, text })) }; assert.equal((await q('remove', 'ix')).why, 'changed'); await stand('t1', 'api'); assert.deepEqual(await q('up', 'ib'), { ok: true }); assert.deepEqual(queue(), ['b', 'a', 'c']); assert.deepEqual(await q('remove', 'ia'), { ok: true }); assert.deepEqual(queue(), ['b', 'c']); assert.equal((await q('remove', 'ia')).why, 'changed', 'gone meanwhile'); assert.equal((await q('clear', 'ib')).why, 'unfit')
  assert.deepEqual(await q('now', 'ib'), { ok: true }); assert.deepEqual(queue(), ['c']); assert.deepEqual(sentLately(env)[0].said, 'Send now: b')
  sentTo.length = 0; assert.deepEqual(await did('~', '3', { do: 'effort', name: 'high' }), { ok: true }); assert.ok(sentTo.some((x) => x[0] === 'send' && x.at(-1) === '/effort high'), JSON.stringify(sentTo)); assert.deepEqual(await did('~', '3', { do: 'model', name: 'opus' }), { ok: true }); assert.ok(sentTo.some((x) => x.some((y) => /setmodel\.mjs$/.test(y)) && x.at(-1) === 'opus'), JSON.stringify(sentTo))
  for (const x of [{ do: 'effort', name: 'ultra' }, { do: 'model', name: 'opus; rm' }, { do: 'constructor' }, { do: 'look' }, {}, null]) assert.equal((await did('~', '3', x)).why, 'unfit', JSON.stringify(x)); fast = false
})
await t('the commands are asked once a minute for each folder, with Chatdeck\'s own texts', async () => {
  let n = 0, now = 0, ok = true; const own = () => [{ id: 'catchup', name: 'Catch me up', kind: 'prompt', text: 'Catch me up.' }, { id: 'release', name: 'Release', kind: 'team', argv: ['x'] }], c = phoneCommands(async () => { n++; return ok ? { ok, rows } : { ok, why: 'No.' } }, own, () => now)
  assert.deepEqual((await c('/a')).rows.map((x) => x.name), ['/ship', '/tdd', '/cd-catchup', '/cd-release']); await c('/a'); assert.equal(n, 1); await c('/b'); assert.equal(n, 2); now = 60001; ok = false; assert.deepEqual(await c('/a'), { ok: false, why: 'No.' }); ok = true; assert.equal((await c('/a')).ok, true); assert.equal((await c(null)).ok, false)
})
await t('each level has what the ones before it have', () => {
  assert.deepEqual(['status', 'read', 'answer', 'full'].map((l) => ['read', 'answer', 'full'].map((x) => allows(l, x))), [[false, false, false], [true, false, false], [true, true, false], [true, true, true]])
})
await t('files go along with their place, are told by their name, and are gone after a week', async () => {
  level('full'); shared['chatdeck.sending'] = {}; fast = false; const a = files.file('../../Was für ein Bild?.PNG', Buffer.from('png')), b = files.file('notes.txt', Buffer.from('hi')), A = files.kept(a.id), B = files.kept(b.id), at = join(root, 'chatdeck-data', 'phone', 'files'); assert.equal(A.path, join(at, a.id, 'Was-für-ein-Bild-.PNG')); assert.equal(readFileSync(A.path, 'utf8'), 'png')
  assert.deepEqual(await ticks(send('~', '3', { text: 'Look', files: [a.id, b.id] })), { ok: true }); assert.equal(shared['chatdeck.sending']['@3'].text, 'Look @' + A.path + ' @' + B.path); assert.equal(sentLately(env)[0].said, 'Look [file: Was-für-ein-Bild-.PNG] [file: notes.txt]'); assert.equal(namesOnly((await stand('~', '3')).sending), sentLately(env)[0].said)
  shared['chatdeck.sending'] = {}; assert.deepEqual(await ticks(send('~', '3', { text: '', files: [b.id] })), { ok: true }, 'a file alone'); shared['chatdeck.sending'] = {}
  for (const x of ['x', '../' + b.id, '0'.repeat(12), null, {}]) assert.equal((await send('~', '3', { text: 'Hi', files: [x] })).why, 'lost', String(x)); for (const x of [{ files: [] }, { files: 'abc' }, { files: Array(RULES.files + 1).fill(b.id) }, { text: 'x'.repeat(RULES.message + 1), files: [b.id] }]) assert.equal((await send('~', '3', { text: '', ...x })).why, 'unfit'); assert.deepEqual((await send('t1', 'api', { text: 'Push it', files: [b.id] })).warn, ['worker', 'power'])
  for (const [x, y] of [['', 'file'], ['..', 'file'], ['.env', 'env'], ['con.txt', 'file-con.txt'], ['a/b\\c"@d.md', 'a-b-c-d.md'], ['x'.repeat(300) + '.jpeg', 'x'.repeat(60) + '.jpeg'], [undefined, 'file']]) assert.equal(safeName(x), y)
  assert.equal(withFiles('', ['/a b/c.txt', '/d']), '@"/a b/c.txt" @/d'); assert.equal(namesOnly('To me@x.org @"C:\\Users\\A B\\chatdeck-data\\phone\\files\\' + b.id + '\\n.txt" @src/a.js'), 'To me@x.org [file: n.txt] @src/a.js')
  const old = new Date(Date.now() - RULES.keep - 1000); utimesSync(join(at, a.id), old, old); mkdirSync(join(at, 'mine')); utimesSync(join(at, 'mine'), old, old); sweep(env); assert.deepEqual(readdirSync(at).sort(), [b.id, 'mine'].sort()); sweep({ ...env, HERDR_APP_HOME: join(root, 'none') })
})
rmSync(root, { recursive: true })
console.log('phonesend: ' + passed + ' tests passed')
