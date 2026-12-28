import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
// The list behind "/" in a message box: what is in it, what matches, how Claude Code is asked for it, and that a pick only fills the box.
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rowsOf, ownRows, matching, typing, isCommand, WINDOW_ONLY } from '../mods/chatdeck/bin/slash.mjs'
import { list } from '../mods/chatdeck/bin/slashio.mjs'
import { merge } from '../mods/chatdeck/bin/commands.mjs'
import { stubUi } from './lib-stubui.mjs'

let n = 0; const ok = async (name, f) => { try { await f(); n++; console.log('ok   ' + name) } catch (e) { process.exitCode = 1; console.error('FAIL ' + name + '\n' + (e.stack || e)) } }
const SAID = [
  { name: 'tidy', description: 'Tidies\n the notes (project)', argumentHint: '', source: 'project', descriptionEnding: ' (project)' },
  { name: 'mattpocock-skills:grill-with-docs', description: 'An interview (claude.ai sync)', aliases: ['grill-with-docs'], descriptionEnding: ' (claude.ai sync)' },
  { name: 'mattpocock-skills:tdd', description: '(mattpocock-skills) Tests first' }, { name: 'model', description: 'Switch model', argumentHint: '[name]' },
]
const rows = rowsOf(SAID), names = (l) => l.map((r) => r.name)
const tmp = mkdtempSync(join(tmpdir(), 'slash-'))

await ok('rows: name, one-line description without where it comes from, hint; what only a window has is added once', () => {
  assert.deepEqual(rows[0], { name: '/tidy', what: 'Tidies the notes', hint: '', also: [] }); assert.equal(rows[3].hint, '[name]'); assert.equal(rows[2].what, 'Tests first')
  assert.equal(rows.at(-1).name, WINDOW_ONLY[0].name); assert.equal(names(rowsOf([...SAID, { name: 'rewind' }])).filter((x) => x === '/rewind').length, 1); assert.equal(rowsOf(null).length, WINDOW_ONLY.length)
})
await ok('matching narrows, finds a plugin skill by any part of its name, and puts the start of a name first', () => {
  assert.equal(matching(rows, '/').length, rows.length); assert.deepEqual(names(matching(rows, '/grill')), ['/mattpocock-skills:grill-with-docs']); assert.deepEqual(names(matching(rows, '/GRILL-with')), ['/mattpocock-skills:grill-with-docs'])
  assert.deepEqual(names(matching(rows, '/t')).slice(0, 2), ['/tidy', '/mattpocock-skills:tdd']); assert.equal(matching(rows, '/mattpocock-skills:').length, 2); assert.deepEqual(matching(rows, '/nothing'), [])
  const own = ownRows(merge([])); assert.deepEqual(names(matching(own, '/cd-rel')), ['/cd-release']); assert.equal(matching(own, '/cd').length, own.length)
})
await ok('the list is open while the first word is typed; a path is no command', () => {
  for (const x of ['/', '/gri', '/a:b']) assert.ok(typing(x), x); for (const x of ['', 'a /b', '/tidy ', '/tidy\n', '/tidy now']) assert.ok(!typing(x), x)
  for (const x of ['/tidy', '/a:b-c do it', '/tidy\nmore']) assert.ok(isCommand(x), x); for (const x of ['/usr/bin is full', '/ x', 'see /tidy', '//']) assert.ok(!isCommand(x), x)
})
await ok('Claude Code is asked in the folder, without hooks, connections or a message; what goes wrong is said', async () => {
  const f = join(tmp, 'claude.mjs'), log = join(tmp, 'log.json')
  writeFileSync(f, `import { writeFileSync } from 'node:fs'; let b = ''; process.stdin.on('data', (d) => { b += d; if (!b.includes('\\n')) return
    writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), said: JSON.parse(b), cwd: process.cwd() }))
    console.log('not json'); console.log(JSON.stringify({ type: 'system' })); console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', response: { commands: ${JSON.stringify(SAID)} } } })) }); setInterval(() => {}, 1000)`)
  assert.deepEqual(await list(tmp, process.env, [process.execPath, f]), { ok: true, rows })
  const g = JSON.parse(readFileSync(log, 'utf8')); assert.equal(g.said.request.subtype, 'initialize'); assert.ok(g.args.includes('--strict-mcp-config') && g.args.includes('--no-session-persistence')); assert.ok(g.cwd.endsWith(tmp.split(/[\\/]/).pop()))
  assert.equal(JSON.parse(readFileSync(g.args[g.args.indexOf('--settings') + 1], 'utf8')).disableAllHooks, true)
  assert.match((await list(tmp, process.env, [process.execPath, '-e', '0'])).why, /didn't say/); assert.match((await list(tmp, process.env, [process.execPath, '-e', 'setInterval(()=>{},1000)', '--'], 300)).why, /too long/)
})
await ok('the box: keys only while it is open, a pick fills and never sends, Escape shuts it, a failure is shown', async () => {
  const { load, host, find, texts } = await stubUi(), t = new Proxy({}, { get: (_x, k) => '#' + String(k) })
  let answer = { ok: true, rows }, asked = 0, told = 0; const binds = []
  host.set({ appHome: () => '/h', exec: async (_p, a) => { asked++; assert.deepEqual(JSON.parse(a[2]), { cwd: '/w' }); return { code: 0, stdout: JSON.stringify(answer) } } })
  const { SlashList } = await load('slash.js'), waits = [], cx = { notify: () => told++, bind_keys: (b) => binds.push(...b), spawn: (f) => waits.push(f(cx)) }
  const make = (folder, more) => { let v = '', focused = 0, at = 0; const input = { value: () => v, set_value: (x) => { v = x; at = 0 }, set_selected_range: (r) => { at = r.end }, focus: () => focused++ }, s = new SlashList(input, { folder: () => folder, ...more }); return { s, input, type: async (x) => { v = x; s.changed(cx); await Promise.all(waits) }, focused: () => focused, at: () => at } }
  const el = 'the box'
  const ran = [], a = make('/w', { more: () => ownRows(merge([])), own: (c) => ran.push(c.id) })
  await a.type('hello /'); assert.equal(asked, 0); assert.equal(a.s.open(), null)
  await a.type('/'); assert.equal(asked, 1); assert.equal(a.s.open().rows.length, rows.length + merge([]).length); assert.ok(binds.length >= 4 && binds.every((b) => b.context === 'SlashList > Input'))
  await a.type('/t'); assert.equal(asked, 1); a.s.move(1, cx); a.s.pick(a.s.sel, cx); assert.equal(a.input.value(), '/mattpocock-skills:tdd '); assert.equal(a.focused(), 1); assert.equal(a.at(), a.input.value().length, 'typing goes on after it'); assert.equal(a.s.open(), null)
  await a.type('/t'); assert.equal(a.s.sel, 0); a.s.move(-1, cx); assert.equal(a.s.sel, a.s.open().rows.length - 1)
  await a.type('/cd-ver'); a.s.pick(0, cx); assert.deepEqual(ran, ['verify']); assert.equal(a.input.value(), '')
  await a.type('/ti'); const drawn = a.s.around(t, el); assert.ok(find(drawn, 'cm-/tidy')); assert.ok(texts(drawn).out.includes('Tidies the notes')); a.s.shut = true; assert.equal(a.s.open(), null); await a.type('/tid'); assert.ok(a.s.open())
  await make(null).type('/'); assert.equal(asked, 1)
  answer = { ok: false, why: 'Not there.' }; const b = make('/w2'); host.set({ appHome: () => '/h', exec: async () => ({ code: 0, stdout: JSON.stringify(answer) }) }); await b.type('/'); assert.deepEqual(b.s.open(), { rows: [], note: 'Not there.' }); assert.ok(texts(b.s.around(t, el)).out.includes('Not there.'))
  assert.ok(told > 0)
})
await ok('one list: no other fixed or second one, and both message boxes use it', () => {
  const lib = (f) => readFileSync(new URL('../mods/chatdeck/lib/' + f, import.meta.url), 'utf8')
  for (const f of ['chat.js', 'coord.js']) { assert.match(lib(f), /new SlashList\(/, f); assert.match(lib(f), /slash\.around\(/, f) }
  assert.ok(!/const SLASH/.test(lib('chat.js'))); assert.equal((lib('chat.js') + lib('coord.js')).match(/"queue", (addr|this\.addr), \[\.\.\.\(S\("queue"/g), null)
})
rmSync(tmp, { recursive: true, force: true }); console.log(n + ' passed')
