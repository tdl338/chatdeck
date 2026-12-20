#!/usr/bin/env node
// D4: symbols (tree-sitter WebAssembly, JS and TS) and line fingerprints.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Worker, isMainThread, parentPort } from 'node:worker_threads'
if (!isMainThread) {
  const S = await import(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin', 'provsym.mjs')).href)
  parentPort.postMessage((await S.symbolsFor('chat.js', 'class Chat {\n  render(a) {\n    return a + 1\n  }\n}\n', [{ start: 3, lines: 1 }])).map((x) => x.path + ':' + x.kind))
  process.exit(0)
}
const bin = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const S = await import(pathToFileURL(join(bin, 'provsym.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

const JS = [
  'import x from "y"',                               // 1
  'class Chat {',                                    // 2
  '  render(a) {',                                   // 3
  '    return a + 1',                                // 4
  '  }',                                             // 5
  '}',                                               // 6
  'function top() {',                                // 7
  '  const inner = () => {',                         // 8
  '    return 2',                                    // 9
  '  }',                                             // 10
  '  return [1].map((v) => v * 2)',                  // 11
  '}',                                               // 12
  'const arrow = async (q) => {',                    // 13
  '  return q',                                      // 14
  '}',                                               // 15
  'const plain = 5',                                 // 16
  'export const obj = {',                            // 17
  '  run: function () {',                            // 18
  '    return 1',                                    // 19
  '  },',                                            // 20
  '  go: () => 2,',                                  // 21
  '}',                                               // 22
].join('\n')
const sym = async (file, src, start, lines = 1) => (await S.symbolsFor(file, src, [{ start, lines }])).map((s) => s.path + ':' + s.kind)

await t('a method is Class.method', async () => assert.deepEqual(await sym('chat.js', JS, 4), ['chat.js › Chat.render:method']))
await t('a class header is the class', async () => assert.deepEqual(await sym('chat.js', JS, 2), ['chat.js › Chat:class']))
await t('a nested arrow is outer.inner; an anonymous callback is its function', async () => {
  assert.deepEqual(await sym('chat.js', JS, 9), ['chat.js › top.inner:function'])
  assert.deepEqual(await sym('chat.js', JS, 11), ['chat.js › top:function'])
})
await t('const f = async () => is a function; top-level code has none', async () => {
  assert.deepEqual(await sym('chat.js', JS, 14), ['chat.js › arrow:function'])
  assert.deepEqual(await sym('chat.js', JS, 16), [])
  assert.deepEqual(await sym('chat.js', JS, 1), [])
})
await t("methods in an object literal", async () => assert.deepEqual((await S.symbolsFor("a.mjs", JS, [{ start: 19, lines: 3 }])).map((s) => s.path).sort(), ["a.mjs › obj.go", "a.mjs › obj.run"]))
await t('a range over two symbols returns both; a deletion (0 lines) uses its line', async () => {
  assert.deepEqual((await sym('chat.js', JS, 4, 6)).sort(), ['chat.js › Chat.render:method', 'chat.js › Chat:class', 'chat.js › top.inner:function', 'chat.js › top:function'])
  assert.deepEqual(await sym('chat.js', JS, 9, 0), ['chat.js › top.inner:function'])
})
await t('TypeScript: interface, class method, type', async () => {
  const src = 'interface Opts { a: number }\nclass Box<T> {\n  put(v: T): void {\n    this.v = v\n  }\n}\ntype Id = string\n'
  assert.deepEqual(await sym('box.ts', src, 1), ['box.ts › Opts:interface'])
  assert.deepEqual(await sym('box.ts', src, 4), ['box.ts › Box.put:method'])
  assert.deepEqual(await sym('box.ts', src, 7), ['box.ts › Id:type'])
})
await t('other languages and broken source: no symbol, no error', async () => {
  assert.deepEqual(await sym('a.py', 'def f():\n  pass\n', 2), [])
  assert.deepEqual(await sym('a.js', 'function (((', 1), [])
  await sym('a.js', 'class A {\n  m() {\n', 2) // half-written: whatever the parser makes of it, no error
})
await t('fingerprints: stable under moved context, skip trivial lines', () => {
  const a = S.fingerprints([{ text: '  if (x) {', added: false }, { text: '    doSomethingUseful(x, y)', added: true }, { text: '  }', added: true }, { text: '  return z', added: false }], 10)
  assert.equal(a.length, 1); assert.equal(a[0].line, 11)
  const b = S.fingerprints([{ text: 'if (x) {', added: false }, { text: 'doSomethingUseful(x,   y)', added: true }, { text: '}', added: true }, { text: 'return z', added: false }], 90)
  assert.equal(b[0].fp, a[0].fp, 'whitespace and line number do not matter')
  const c = S.fingerprints([{ text: 'other();', added: false }, { text: 'doSomethingUseful(x, y)', added: true }, { text: 'more();', added: false }], 1)
  assert.notEqual(c[0].fp, a[0].fp, 'other neighbours: other fp'); assert.equal(c[0].lfp, a[0].lfp, 'same line: same lfp')
  assert.deepEqual(S.fingerprints([{ text: '}', added: true }, { text: '', added: true }, { text: 'break;', added: true }]), [])
  assert.equal(S.hunkFingerprint(['a  b', '']), S.hunkFingerprint(['a b'])); assert.equal(S.hunkFingerprint(['']), null)
})
await t('it runs in a worker thread (the helper uses it there)', async () => {
  const w = new Worker(fileURLToPath(import.meta.url))
  const r = await new Promise((res, rej) => { w.on('message', res); w.on('error', rej) })
  assert.deepEqual(r, ['chat.js › Chat.render:method'])
})
console.log(process.exitCode ? 'provsym: FAILED' : 'ok: provsym (' + passed + ' checks)')
