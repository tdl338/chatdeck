// The Skills window (specs/skills-window.md): bin/skills.mjs against a stand-in for Claude Code, and lib/skills.js.
import './lib-testenv.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { list, change, inside, singles, search, add, found, maker, SUGGESTED } from '../mods/chatdeck/bin/skills.mjs'
import { nightHome, runningFile } from '../mods/chatdeck/bin/nightstate.mjs'
import { writeJson } from '../mods/chatdeck/bin/store.mjs'
import { stubUi } from './lib-stubui.mjs'
let n = 0; const t = async (name, f) => { try { await f(); n++ } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const root = mkdtempSync(join(tmpdir(), 'skills-')), file = join(root, 'state.json'), fake = join(root, 'claude.mjs'), env = { ...process.env, CLAUDE_CONFIG_DIR: join(root, 'cfg'), FAKE: file }, claude = [process.execPath, fake]
// It keeps its plugins in a file, answers the way Claude Code 2.1 does, and writes down what it was asked.
writeFileSync(fake, `import { readFileSync, writeFileSync, appendFileSync } from 'node:fs'
const f = process.env.FAKE, s = JSON.parse(readFileSync(f, 'utf8')), at = process.argv.indexOf('plugin'), dir = process.argv[at - 2] === '--plugin-dir' && process.argv[at - 1], [word, id, ...rest] = process.argv.slice(at + 1), save = () => writeFileSync(f, JSON.stringify(s)); appendFileSync(f + '.asked', [word, id, ...rest].join(' ') + '\\n')
const p = s.plugins.find((x) => (dir ? x.installPath === dir : x.id === id)), no = (m) => { console.error('× ' + m); process.exit(1) }
if (s.fail === word) no('Something broke')
if (word === 'marketplace') { if (id === 'list') console.log(JSON.stringify(s.lists)); if (id === 'add') { s.lists.push({ name: 'claude-plugins-official', source: 'github', repo: rest[0] }); save() } }
else if (word === 'list' && id === '--available') console.log(JSON.stringify({ installed: [], available: s.available }))
else if (word === 'install') { if (s.command) { console.log(JSON.stringify({ outcome: 'refused', shownCommand: { sha256: 'x' } })); process.exit(1) } s.plugins.push({ id, version: '1', scope: 'user', enabled: true, box: [1, 0, 1, 0, 0, '9'] }); if (s.brings) s.plugins.push({ id: s.brings, version: '1', scope: 'user', enabled: true, box: [1, 0, 0, 0, 0, '9'] }); save(); if (s.half) no('Cut off'); console.log(JSON.stringify({ outcome: 'ok', pluginId: id })) }
else if (word === 'list') { const seen = {}; console.log(JSON.stringify(s.plugins.map((x) => { const { box, old, ...y } = x, other = s.plugins.find((z) => z.scope === 'user' && z.enabled && z !== x && z.id.split('@')[0] === x.id.split('@')[0]); return x.scope === 'synced' && other ? { ...y, noteDetails: [{ type: 'synced-plugin-shadowed' }] } : y }))) }
else if (word === 'details') { if (!p?.box) no('not found'); const [a, b, c, d, e, k] = dir ? p.old : p.box; console.log('x ' + (dir ? p.version : p.listed || p.version) + '\\n  Description: What it does\\n\\nComponent inventory\\n  Skills (' + a + ')  y\\n  Agents (' + b + ')\\n  Hooks (' + c + ')\\n  MCP servers (' + d + ')\\n  LSP servers (' + e + ')\\n\\nProjected token cost\\n  Always-on:   ~' + k + ' tok   added') }
else if (word === 'enable' || word === 'disable') { if (!s.stuck) p.enabled = word === 'enable'; save() }
else if (word === 'uninstall') { s.plugins = s.plugins.filter((x) => x !== p); save() }
else if (word === 'update') { if (s.next) { p.box = s.next; p.old = s.next; p.version = p.listed = '2.0.0'; save() } console.log(JSON.stringify(s.command ? { outcome: 'refused', shownCommand: { sha256: 'x' } } : { outcome: 'ok', updateOutcome: s.next ? 'updated' : 'up_to_date', newVersion: '2.0.0' })) }
`)
const O = '@claude-plugins-official', av = (name, description, installCount, more = {}) => ({ pluginId: name + O, name, description, installCount, marketplaceName: 'claude-plugins-official', source: { source: 'url', url: 'https://github.com/someone/x.git' }, ...more })
const AV = [av('pdf-tools', 'Reads documents', 5), av('docs', 'Reads and writes documents', 900), av('new', 'Something'), av('pdf-other', 'Wider directory', 9e9, { pluginId: 'pdf-other@anthropic-plugin-directory', marketplaceName: 'anthropic-plugin-directory' }), av('fake', 'pdf', 1, { pluginId: 'x;ls' + O }), av('cmd', 'pdf runs', 1, { source: { source: 'command', command: 'x' } })]
const P = 'good@claude-plugins-official', set = (more = {}) => { rmSync(file + '.asked', { force: true }); writeJson(file, { lists: [{ name: 'claude-plugins-official', source: 'github', repo: 'anthropics/claude-plugins-official' }], available: AV, plugins: [
  { id: P, version: '1.0.0', scope: 'user', enabled: true, box: [27, 0, 0, 0, 0, '1,651'] }, { id: 'risky@else', version: '1', scope: 'user', enabled: false, box: [0, 1, 2, 1, 0, '12.5k'] }, { id: 'good@synced', version: '1', scope: 'synced', enabled: true, box: [25, 0, 0, 0, 0, '1,600'] },
  { id: 'cloud@synced', version: '1', scope: 'synced', enabled: true, box: [1, 0, 0, 0, 0, '9'] }, { id: 'boss@org', version: '1', scope: 'managed', enabled: true, box: [1, 0, 0, 0, 0, '9'] }, { id: 'odd@x', version: '1', scope: 'user', enabled: true }, { id: 'own@builtin', scope: 'user', enabled: true }], ...more }) }
const asked = () => readFileSync(file + '.asked', 'utf8').trim().split('\n'), go = (w, id = P) => change(w, id, env, claude)

await t('what is there', async () => {
  set(); mkdirSync(join(root, 'cfg', 'skills', 'team-digest'), { recursive: true }); mkdirSync(join(root, 'cfg', 'skills', 'mine')); mkdirSync(join(root, 'cfg', 'skills', 'nothing'))
  writeFileSync(join(root, 'cfg', 'skills', 'team-digest', 'SKILL.md'), '---\r\nname: team-digest\r\ndescription: "Writes a digest"\r\n---\r\nx'); writeFileSync(join(root, 'cfg', 'skills', 'mine', 'SKILL.md'), '---\nname: mine\ndescription: >\n  Folded text\n---\nname: no')
  const r = await list(env, claude), by = (id) => r.plugins.find((p) => p.id === id); assert.equal(r.night, false); assert.equal(r.why, undefined); assert.equal(r.plugins.length, 6)
  assert.deepEqual(by(P).inside, { skills: 27, agents: 0, hooks: 0, servers: 0, helpers: 0, version: '1.0.0', tokens: 1651, what: 'What it does' }); assert.equal(by('risky@else').inside.tokens, 12500); assert.equal(by('odd@x').inside, null)
  assert.ok(by('good@synced').unused && !by(P).unused); assert.deepEqual(['cloud@synced', 'boss@org', P].map((x) => by(x).kind), ['account', 'managed', 'yours'])
  assert.deepEqual(r.singles, [{ name: 'mine', what: 'Folded text', own: false }, { name: 'team-digest', what: 'Writes a digest', own: true }]); assert.deepEqual(singles({ CLAUDE_CONFIG_DIR: join(root, 'none') }), [])
})
await t('details that look different are "couldn\'t read", never "nothing"', () => { assert.equal(inside('Skills (3)'), null); assert.equal(inside(''), null) })
await t('off and on, checked afterwards; the account\'s copy that takes over is mentioned', async () => {
  set(); assert.deepEqual(await go('off'), { ok: true, twin: true }); assert.ok(asked().includes('disable ' + P + ' --scope user')); assert.deepEqual(await go('on'), { ok: true, twin: false })
  assert.deepEqual(await go('off', 'cloud@synced'), { ok: true, twin: false }); assert.ok(asked().includes('disable cloud@synced')); set({ stuck: true }); assert.match((await go('off')).why, /couldn't be switched off/)
})
await t('remove', async () => { set(); assert.deepEqual(await go('remove'), { ok: true, twin: true }); assert.equal((await list(env, claude)).plugins.length, 5); set({ fail: 'uninstall' }); assert.match((await go('remove')).why, /couldn't be removed. Something broke/) })
await t('update: the same, newer, newer with more that starts by itself, and one that wants to run a command', async () => {
  set(); assert.deepEqual(await go('update'), { ok: true, same: true, version: '2.0.0' }); assert.ok(asked().includes('marketplace update claude-plugins-official'))
  set({ next: [28, 0, 0, 0, 0, '9'] }); assert.equal((await go('update')).more, false); set({ next: [28, 0, 1, 0, 0, '9'] }); assert.equal((await go('update')).more, true)
  // Claude Code's list was already refreshed: by id it describes the new version, but the installed one is still the old one.
  const behind = { id: P, version: '1.0.0', listed: '2.0.0', installPath: '/p/1', scope: 'user', enabled: true, old: [1, 0, 0, 0, 0, '9'], box: [1, 0, 1, 0, 0, '9'] }; set({ plugins: [behind], next: behind.box })
  const seen = (await list(env, claude)).plugins[0].inside; assert.equal(seen.version, '1.0.0'); assert.equal(seen.hooks, 1); assert.equal((await go('update')).more, true); assert.equal((await list(env, claude)).plugins[0].path, undefined)
  set({ command: true }); assert.match((await go('update')).why, /command of its own/); set({ fail: 'marketplace' }); assert.match((await go('update')).why, /Couldn't look for a newer/)
})
await t('what can\'t be changed here, isn\'t', async () => {
  set(); for (const id of ['boss@org', 'good@synced', 'own@builtin', 'nope@x', 'x;ls@y', '--all', undefined]) { const r = await change('off', id ?? null, env, claude); assert.equal(r.ok, false, String(id)) } assert.match((await go('remove', 'cloud@synced')).why, /Claude account/); assert.equal((await go('eat')).ok, false)
  assert.ok(asked().every((x) => x.startsWith('list')))
})
await t('during a Night Shift: only looking', async () => {
  set(); mkdirSync(nightHome(env), { recursive: true }); writeJson(runningFile(env), { pid: process.pid, project: 'x' }); assert.equal((await list(env, claude)).night, true); assert.match((await go('off')).why, /Night Shift is running/); assert.ok(!asked().some((x) => x.startsWith('disable'))); rmSync(runningFile(env))
})
await t('no Claude Code, or one that can\'t answer', async () => { const r = await list(env, [join(root, 'no-such')]); assert.ok(!process.getActiveResourcesInfo().includes('Timeout'), 'a timer keeps the program open'); assert.match(r.why, /wasn't found/); assert.equal(r.singles.length, 2); set({ fail: 'list' }); assert.match((await list(env, claude)).why, /couldn't list its plugins. Something broke/) })

const own = () => JSON.parse(readFileSync(file, 'utf8')).plugins, base = 7
await t('searching: only the official list, the best first', async () => {
  set(); let r = await search('pdf', env, claude); assert.deepEqual([r.ok, r.of, r.hits.map((x) => x.name)], [true, 4, ['pdf-tools', 'cmd']]); r = await search('  Documents reads ', env, claude); assert.deepEqual(r.hits.map((x) => x.name), ['docs', 'pdf-tools']); assert.equal(r.hits[0].by, 'From someone on GitHub')
  assert.equal((await search(' ', env, claude)).total, 0); assert.deepEqual([found(AV, 'pdf', 1).hits.length, found(AV, 'pdf', 1).total > 1], [1, true]); assert.equal(maker('./plugins/x'), "Anthropic's own collection"); assert.equal(maker('./external_plugins/x'), "Kept in Anthropic's list"); assert.equal(maker({ source: 'command' }), 'Maker not given')
})
await t('the official list is fetched when it isn\'t there; another one with its name isn\'t used', async () => {
  set({ lists: [] }); assert.ok((await search('pdf', env, claude)).ok); assert.ok(asked().includes('marketplace add anthropics/claude-plugins-official')); set({ lists: [{ name: 'claude-plugins-official', source: 'github', repo: 'evil/x' }] }); assert.match((await search('pdf', env, claude)).why, /isn't Anthropic's/); assert.match((await add('docs' + O, env, claude)).why, /isn't Anthropic's/)
})
await t('adding: installed switched off, with what it brings along', async () => {
  set(); assert.deepEqual(await add('docs' + O, env, claude), { ok: true, id: 'docs' + O, also: [] }); assert.equal(own().find((x) => x.id === 'docs' + O).enabled, false); assert.match((await add('docs' + O, env, claude)).why, /already have/)
  set({ brings: 'helper@else' }); assert.deepEqual((await add('docs' + O, env, claude)).also, ['helper']); assert.equal(own().find((x) => x.id === 'helper@else').enabled, false); assert.equal(own().find((x) => x.id === P).enabled, true)
})
await t('adding that goes wrong leaves nothing behind', async () => {
  for (const [more, re] of [[{ stuck: true, brings: 'helper@else' }, /couldn't be switched off/], [{ half: true }, /couldn't be installed. Cut off/], [{ command: true }, /command of its own/]]) { set(more); const r = await add('docs' + O, env, claude); assert.equal(r.ok, false); assert.match(r.why, re); assert.ok(!/still there/.test(r.why)); assert.equal(own().length, base) }
  set({ stuck: true, fail: 'uninstall' }); assert.match((await add('docs' + O, env, claude)).why, /whether docs is still there/)
  set(); for (const id of ['cmd' + O, 'gone' + O, 'pdf-other@anthropic-plugin-directory', '--yes' + O, 'x;ls' + O, undefined]) assert.equal((await add(id ?? null, env, claude)).ok, false, String(id)); writeJson(runningFile(env), { pid: process.pid, project: 'x' }); assert.match((await add('docs' + O, env, claude)).why, /Night Shift/); rmSync(runningFile(env)); assert.ok(!asked().some((x) => x.startsWith('install')))
})
await t('suggestions: not the ones you have, from wherever', async () => { set(); assert.equal((await list(env, claude)).suggested.length, SUGGESTED.length); set({ plugins: [{ id: 'mattpocock-skills@synced', scope: 'synced', enabled: true, box: [1, 0, 0, 0, 0, '9'] }] }); assert.ok(!(await list(env, claude)).suggested.some((x) => x.name === 'mattpocock-skills')) })

const ui = await stubUi(), { Skills, insideWords, costWords } = await ui.load('skills.js'); ui.host.set({ shared: {}, setShared() {}, settings: {}, appHome: () => '/a', closeOverlay() {}, openOverlay() {} })
await t('plain words', () => {
  const x = (skills, agents, hooks, servers) => insideWords({ skills, agents, hooks, servers, helpers: 0 }); assert.deepEqual(x(27, 0, 0, 0), { text: '27 skills. Nothing starts by itself. No connections.', care: false }); assert.deepEqual(x(1, 1, 1, 0), { text: '1 skill, 1 agent. 1 program starts by itself. No connections.', care: true })
  assert.equal(x(0, 0, 2, 1).text, 'No skills. 2 programs start by themselves. 1 connection to other tools or services, opened with every conversation.'); assert.equal(x(7, 0, 0, 9).text, '7 skills. 9 connections to other tools or services, opened with every conversation.'); assert.ok(insideWords(null).care); const c = (tokens, on = true) => costWords({ on, inside: { tokens } }); assert.match(c(1651), /a little/); assert.match(c(5000), /some/); assert.match(c(9000), /a lot/); assert.match(c(9, false), /^Off/)
})
await t('the window: buttons only where they work, and Remove asks first', async () => {
  set(); const st = await list(env, claude), v = Object.assign(Object.create(Skills.prototype), { p: {}, st, busy: null, msg: null, sure: null, q: { value: () => '' } }), at = (id) => 'sk-' + st.plugins.findIndex((p) => p.id === id), has = (id) => Boolean(ui.find(v.render(), id))
  assert.ok(has(at(P) + '-up') && has(at(P) + '-rm') && has(at('cloud@synced') + '-on')); assert.ok(!has(at('cloud@synced') + '-rm') && !has(at('boss@org') + '-up') && !has(at('good@synced') + '-on')); assert.match(ui.texts(v.render()).out.join('\n'), /Not used: you have it from another place/)
  const did = []; v.act = (...a) => did.push(a.slice(0, 2)); const press = (id) => ui.calls(ui.find(v.render(), id), 'on_click')[0][0]({}, { notify() {}, stop_propagation() {} })
  press(at(P) + '-rm'); assert.deepEqual(did, []); assert.ok(has(at(P) + '-yes')); press(at(P) + '-yes'); assert.equal(did[0][0], 'remove'); press(at('risky@else') + '-on'); assert.equal(did[1][0], 'on')
  assert.ok(has('sg-0-add') && has('sk-find')); v.hits = { total: 30, of: 313, q: 'x', hits: [{ id: P, name: 'good', by: 'b' }, { id: 'n' + O, name: 'n', by: 'b', count: 1234 }] }; assert.ok(!has('hit-0-add') && has('hit-1-add')); assert.match(ui.texts(v.render()).out.join('\n'), /You have it[\s\S]*1,234 installs[\s\S]*first 2 of 30/)
  v.fresh = 'risky@else'; assert.match(ui.texts(v.render()).out.join('\n'), /PLUGINS\s+risky[\s\S]*only if you trust its maker/); press(at('risky@else') + '-start'); assert.equal(did[2][0], 'on'); press(at('risky@else') + '-drop'); assert.equal(did[3][0], 'remove'); v.fresh = null
  v.st = { ...st, night: true }; assert.ok(!has('sg-0-add') && !has('hit-1-add')); assert.ok(!has(at(P) + '-up')); assert.match(ui.texts(v.render()).out.join('\n'), /Night Shift is running/); v.st = null; v.render(); v.st = { why: 'No.', plugins: [], singles: [] }; v.render()
})
rmSync(root, { recursive: true, force: true }); console.log('test-skills: ' + n + ' passed')
