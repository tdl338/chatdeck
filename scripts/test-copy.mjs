#!/usr/bin/env node
// Copying (lib/copy.js, transcript.mjs --full): code comes out exactly as written, text the chat shows cut is copied whole,
// and the buttons and the Copy menu write the right thing to the clipboard.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stubUi } from './lib-stubui.mjs'
import { readTranscript } from '../mods/chatdeck/bin/transcript.mjs'

const ui = await stubUi()
const c = await ui.load('copy.js')
const { Chat } = await ui.load('chat.js')
const { Top } = await ui.load('top.js')
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const codes = (md) => c.codeBlocks(md).map((b) => b.code)

// ---- what a code block is ----
await t('code keeps its indentation, blank lines and tabs', () => assert.deepEqual(codes('Hi\n\n```py\ndef a():\n    if x:\n\n\treturn 1  \n```\nbye'), ['def a():\n    if x:\n\n\treturn 1  ']))
await t('pieces stay in order, with the language', () => assert.deepEqual(c.splitBlocks('a\n```js\n1\n```\nb\n~~~\n2\n~~~').map((b) => [b.k, b.lang ?? b.text, b.code]), [['md', 'a', undefined], ['code', 'js', '1'], ['md', 'b', undefined], ['code', '', '2']]))
await t('a longer fence holds a shorter one', () => assert.deepEqual(codes('````md\n```js\nx\n```\n````'), ['```js\nx\n```']))
await t('a block in a list loses the list indent only, and the text after it is not code', () => {
  const p = c.splitBlocks('1. do\n    ```sh\n    a\n      b\n    ```\n    then this\n2. next')
  assert.equal(p[1].code, 'a\n  b'); assert.equal(p[2].text, 'then this\n\n2. next')
})
await t('a block still being written runs to the end', () => assert.deepEqual(codes('x\n```js\nlet a'), ['let a']))
await t('inline ticks and Windows line ends', () => { assert.deepEqual(codes('```not a fence``` x'), []); assert.deepEqual(codes('```\r\na\r\nb\r\n```\r\n'), ['a\nb']) })
await t('a reply with no code is one piece; an empty one is none', () => { assert.deepEqual(c.splitBlocks('a\n\nb'), [{ k: 'md', text: 'a\n\nb' }]); assert.deepEqual(c.splitBlocks(''), []); assert.deepEqual(c.splitBlocks(null), []) })
await t('fenced() survives a round trip', () => { for (const code of ['a', '```\nx\n```', '````', '']) assert.deepEqual(codes(c.fenced({ lang: 'x', code })), [code]) })
await t('steps give their code', () => {
  assert.equal(c.stepCode('Write', { file_path: 'a', content: 'new' }, 'd'), 'new'); assert.equal(c.stepCode('Edit', { old_string: 'o', new_string: '' }, 'd'), '')
  assert.equal(c.stepCode('MultiEdit', { edits: [{ new_string: 'a' }, { new_string: 'b' }] }, 'd'), 'a\n\nb'); assert.equal(c.stepCode('Bash', { command: 'ls' }, 'ls'), 'ls')
})
await t('terminal text loses its padding, not its indent', () => assert.equal(c.tidyScreen('\n  a   \r\n\nb  \n   \n'), '  a\n\nb'))
await t('the menu lists code newest first, skipping empty blocks', () => assert.deepEqual(c.codeRows([{ k: 'text', text: '```\n1\n```\n```sh\n\n2\n3\n```' }, { k: 'tool' }, { k: 'text', text: '```\n4\n```\n```\n\n```' }]).map((r) => [r.first, r.n, r.meta]), [['4', 0, '1 line'], ['2', 1, 'sh · 3 lines'], ['1', 0, '1 line']]))
await t('a block the chat cuts says it has more lines', () => assert.equal(c.codeRows([{ k: 'text', text: '```\n1\n2…' }])[0].meta, '2+ lines'))

// ---- a log whose long texts the chat cuts ----
const dir = mkdtempSync(join(tmpdir(), 'chatdeck-copy-')), log = join(dir, 's.jsonl')
const bigCode = Array.from({ length: 3000 }, (_, i) => 'line ' + i).join('\n'), bigOut = 'o'.repeat(5000) + 'END', bigFile = 'f'.repeat(9000) + 'END', bigAsk = 'q'.repeat(7000) + 'END'
const rec = (o) => JSON.stringify({ timestamp: '2026-12-25T10:00:00Z', ...o })
const asst = (uuid, ...content) => rec({ type: 'assistant', uuid, message: { role: 'assistant', content } })
writeFileSync(log, [
  rec({ type: 'user', uuid: 'u1', message: { role: 'user', content: bigAsk } }),
  asst('a1', { type: 'text', text: 'short' }, { type: 'text', text: 'Here:\n```txt\n' + bigCode + '\n```\nafter' }),
  asst('a2', { type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: '/x/a.js', content: bigFile } }),
  rec({ type: 'user', uuid: 'r1', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'w1', content: bigOut }] } }),
].join('\n') + '\n')
const shown = JSON.parse(readTranscript([log, '--turns', '40'])).items
const [ask, small, big, step] = shown
// The mod runs the reader with node (no helper in the tests); this does the same.
const clip = []
const cx = { notify() {}, sleep: async () => {}, write_to_clipboard: (s) => clip.push(s), spawn(f) { this.last = f(this) }, stop_propagation() {} }
let canRead = true
const host = (o = {}) => ui.host.set({ shared: {}, terminals: [], spaces: [], settings: {}, appHome: () => dir, checking: () => true, exec: async (_n, args) => { if (!canRead) throw new Error('no node'); return { stdout: execFileSync(process.execPath, [new URL('../mods/chatdeck/bin/transcript.mjs', import.meta.url).pathname, ...args.slice(1)], { encoding: 'utf8' }) } }, ...o })
host()
await t('the chat shows these cut', () => { for (const s of [ask.text, big.text, step.detail, step.result]) assert.ok(c.maybeCut(s)); assert.equal(shown.length, 4) })
await t('a cut block, message, file and output are copied whole', async () => {
  assert.equal((await c.fullBlock(log, big, 0, cx)).text, bigCode); assert.ok((await c.fullText(log, big, cx)).text.endsWith('```\nafter')); assert.equal((await c.fullText(log, ask, cx)).text, bigAsk)
  assert.equal((await c.fullStep(log, step, 'code', cx)).text, bigFile); assert.equal((await c.fullStep(log, step, 'result', cx)).text, bigOut)
})
await t('the whole conversation is every message, in order and uncut', async () => assert.equal((await c.fullChat(log, cx)).text, 'You:\n' + bigAsk + '\n\nClaude:\nshort\n\nClaude:\nHere:\n```txt\n' + bigCode + '\n```\nafter'))
await t('when the log cannot be read, the part shown is copied and said to be a part', async () => {
  canRead = false
  try { const r = await c.fullText(log, big, cx); assert.equal(r.text, big.text); assert.equal(r.part, true); assert.equal((await c.fullStep(log, step, 'code', cx)).part, true); assert.equal(await c.fullChat(log, cx), null) } finally { canRead = true }
})

// ---- the buttons ----
const press = async (tree, id) => { const n = ui.find(tree, id); assert.ok(n, 'no ' + id); clip.length = 0; cx.last = null; ui.calls(n, 'on_click')[0][0]({}, cx); await cx.last; return clip[0] }
const th = new Proxy({}, { get: (_t, k) => '#' + String(k) })
const chat = () => Object.assign(Object.create(Chat.prototype), { path: log, copied: null, openTools: new Set(['w1']) })
await t('a reply has a button per block and one for all of it', async () => {
  const it = { k: 'text', id: 'x', text: 'a <b>\n```js\nif (a < b) {}\n```\nmid\n```\n2\n```' }
  const tree = { v: chat().reply(th, 'r', it) }
  assert.equal(await press(tree.v, 'cc-r-1'), 'if (a < b) {}'); assert.equal(await press(tree.v, 'cc-r-3'), '2'); assert.equal(await press(tree.v, 'cr-r'), it.text)
  assert.equal(ui.texts(tree.v).bad.length, 0)
})
await t('an open step copies its file and its output', async () => { const tree = { v: chat().toolLine(th, step) }; assert.equal(await press(tree.v, 'ct-w1'), bigFile); assert.equal(await press(tree.v, 'cu-w1'), bigOut); assert.ok(ui.texts(tree.v).out.includes('Copy file')) })
await t('the button says Copied, then goes back', async () => {
  const v = chat(); let wake; const cx2 = { ...cx, sleep: () => new Promise((r) => { wake = r }) }
  c.copyWith(v, 'k', async () => ({ text: 'x' }), cx2); await new Promise((r) => setImmediate(r)); assert.equal(v.copied.word, 'Copied'); wake(); await cx2.last; assert.equal(v.copied, null)
})
await t('nothing to copy leaves the clipboard alone', async () => { clip.length = 0; const v = chat(); c.copyWith(v, 'k', async () => ({ text: '' }), cx); await cx.last; assert.equal(clip.length, 0) })
await t('the menu copies the terminal, and offers no terminal for an ended conversation', async () => {
  host({ props: () => ({ addr: 't1' }), hc: async (a) => ({ stdout: a.at(-1) === '0' ? 'screen  \n\n' : 'history\nscreen  \n' }) })
  const m = Object.assign(Object.create(c.CopyMenu.prototype), { p: { addr: 't1' }, copied: null, term: true, chat: true, path: log, last: big, rows: c.codeRows(shown) })
  const tree = { v: m.render() }
  assert.equal(await press(tree.v, 'cp-screen'), 'screen'); assert.equal(await press(tree.v, 'cp-history'), 'history\nscreen'); assert.equal(await press(tree.v, 'cp-code-0'), bigCode)
  m.term = false; const t2 = { v: m.render() }; assert.equal(ui.find(t2.v, 'cp-screen'), null); assert.ok(ui.find(t2.v, 'cp-chat'))
  m.term = true; m.chat = false; const t3 = { v: m.render() }; assert.equal(ui.find(t3.v, 'cp-chat'), null); assert.ok(ui.find(t3.v, 'cp-screen'))
})
await t('the action bar has Copy for an ended conversation, and none with nothing open', () => {
  const top = Object.assign(Object.create(Top.prototype), { w: 900 })
  host({ shared: { 'chatdeck.cur': 'past:1', 'chatdeck.past': { id: 'past:1', session: 's', mtime: 1 } }, layout: () => null }); assert.ok(ui.find(top.render(), 'copy-menu'))
  host({ layout: () => null }); assert.equal(ui.find(top.render(), 'copy-menu'), null)
})
console.log('test-copy: ' + passed + ' passed')
