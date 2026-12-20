#!/usr/bin/env node
// T189 (A35): the artifacts list in the fold on top of the chat. Published artifacts come from the publish calls in a
// session's log (one row per slug, newest title/link/time); never plain files, .md or other (A39, T194); logs are read on from
// where the last read stopped.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, appendFileSync, mkdtempSync, mkdirSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const A = await import('../mods/chatdeck/bin/artifacts.mjs')
const dir = mkdtempSync(join(tmpdir(), 'cd-artifacts-'))
const use = (id, name, input) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'mcp__claude-artifacts__' + name, input }] } }) + '\n'
const res = (id, j, extra = []) => JSON.stringify({ type: 'user', timestamp: '2026-12-01T00:00:00Z', message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: typeof j === 'string' ? j : JSON.stringify(j) }, ...extra] }] } }) + '\n'
const art = (slug, title, at, history, url = 'https://claude.ai/artifact/' + slug) => ({ slug, ...(title ? { title } : {}), url, updated_at: at, history })

await t('publish calls become one row per artifact, newest title, link and version count', () => {
  A._reset()
  const p = join(dir, 'a.jsonl')
  writeFileSync(p, use('u1', 'publish_files', { title: 'Release plan', files: [] }) + res('u1', art('s1', 'Release plan', '2026-12-01T10:00:00Z', ['v1']))
    + use('u2', 'publish_files', { slug: 's1', files: [] }) + res('u2', art('s1', 'Release plan v2', '2026-12-02T10:00:00Z', ['v2', 'v1']))
    + use('u3', 'guide', { topic: 'pages' }) + res('u3', art('sx', 'Not a publish', '2026-12-03T10:00:00Z', ['x'])))
  const r = A.artifactsOf({ logs: [{ who: 'lead', path: p }] })
  assert.equal(r.length, 1)
  assert.deepEqual({ ...r[0] }, { kind: 'artifact', id: 's1', title: 'Release plan v2', url: 'https://claude.ai/artifact/s1', at: '2026-12-02T10:00:00Z', versions: 2, who: 'lead' })
})

await t('a result with no title takes the title the call gave; a notice block, raw control characters and errors are handled', () => {
  A._reset()
  const p = join(dir, 'b.jsonl')
  const raw = JSON.stringify(art('c1', null, '2026-12-05T10:00:00Z', ['v1'])).replace('"history"', '"note":"a\u0001b","history"').replace('\\u0001', '\u0001')
  writeFileSync(p, use('c', 'create_from_type', { slug: 'type-slug', title: 'Onboarding canvas' }) + res('c', raw, [{ type: 'text', text: '<untrusted-document-x># rules' }])
    + use('e', 'publish_version', { content: 'x' }) + JSON.stringify({ message: { content: [{ type: 'tool_result', tool_use_id: 'e', is_error: true, content: JSON.stringify(art('bad', 'Bad', '2026-12-06T00:00:00Z', [])) }] } }) + '\n'
    + use('h', 'publish_version', { content: 'x' }) + res('h', art('h1', 'Not https', '2026-12-06T00:00:00Z', [], 'javascript:alert(1)')))
  const r = A.artifactsOf({ logs: [{ who: 'design', path: p }] })
  assert.deepEqual(r.map((x) => [x.id, x.title]), [['c1', 'Onboarding canvas']])
})

await t('a growing log is read on from the last read, a half-written last line waits, a shorter log is read again', () => {
  A._reset()
  const p = join(dir, 'c.jsonl')
  writeFileSync(p, use('u1', 'publish_files', {}) + res('u1', art('g1', 'One', '2026-12-01T00:00:00Z', ['v1'])))
  assert.equal(A.artifactsOf({ logs: [{ path: p }] }).length, 1)
  const line = res('u2', art('g2', 'Two', '2026-12-02T00:00:00Z', ['v1']))
  appendFileSync(p, use('u2', 'publish_files', {}) + line.slice(0, 40))
  assert.equal(A.artifactsOf({ logs: [{ path: p }] }).length, 1)
  appendFileSync(p, line.slice(40))
  assert.deepEqual(A.artifactsOf({ logs: [{ path: p }] }).map((x) => x.title), ['Two', 'One'])
  writeFileSync(p, use('u3', 'publish_files', {}) + res('u3', art('g3', 'Three', '2026-12-03T00:00:00Z', ['v1'])))
  assert.deepEqual(A.artifactsOf({ logs: [{ path: p }] }).map((x) => x.title), ['Three'])
})

await t('a team list merges members (an artifact two published is listed once, under the latest), newest first; spec files (.md, .html, .pdf) are never listed (A39)', () => {
  A._reset()
  const p1 = join(dir, 'm1.jsonl'), p2 = join(dir, 'm2.jsonl'), specs = join(dir, 'specs')
  writeFileSync(p1, use('a', 'publish_files', {}) + res('a', art('shared', 'Board', '2026-12-01T00:00:00Z', ['v1'])) + use('b', 'publish_files', {}) + res('b', art('only1', 'Report', '2026-12-04T00:00:00Z', ['v1'])))
  writeFileSync(p2, use('a', 'publish_files', {}) + res('a', art('shared', 'Board v2', '2026-12-03T00:00:00Z', ['v2', 'v1'])))
  mkdirSync(specs)
  for (const [n, d] of [['plan.md', 2], ['perf.html', 5], ['brief.pdf', 1], ['tool.mjs', 6], ['.hidden.md', 6]]) { const f = join(specs, n); writeFileSync(f, 'x'); const tm = new Date(Date.UTC(2026, 11, d)); utimesSync(f, tm, tm) }
  const r = A.artifactsOf({ logs: [{ who: 'lead', path: p1 }, { who: 'design', path: p2 }, { who: 'gone', path: join(dir, 'missing.jsonl') }, null], specs })
  assert.deepEqual(r.map((x) => [x.kind, x.title, x.who ?? null]), [['artifact', 'Report', 'lead'], ['artifact', 'Board v2', 'design']])
  assert.ok(r.every((x) => x.kind === 'artifact' && /^https:/.test(x.url)), 'only published artifacts')
  assert.deepEqual(A.artifactsOf({ logs: [], specs }), [], 'a specs folder is ignored')
  assert.equal(A.specFiles, undefined, 'no file source left')
  assert.deepEqual(A.artifactsOf(null), [])
})

await t('closed members (ended.json: session and folder) are found in the projects folder, by folder or by search, and listed once', () => {
  A._reset()
  const root = join(dir, 'projects'), sid = 'aaaabbbb-1111-2222-3333-444455556666', sid2 = 'ccccdddd-1111-2222-3333-444455556666'
  const enc = join(root, '-w-repo--claude-worktrees-dev'); mkdirSync(enc, { recursive: true }); mkdirSync(join(root, 'elsewhere'))
  writeFileSync(join(enc, sid + '.jsonl'), use('u', 'publish_files', {}) + res('u', art('e1', 'Dev report', '2026-12-09T00:00:00Z', ['v1'])))
  writeFileSync(join(root, 'elsewhere', sid2 + '.jsonl'), '')
  assert.equal(A.logOf(sid, '/w/repo/.claude/worktrees/dev', root), join(enc, sid + '.jsonl'))
  assert.equal(A.logOf(sid2, '/moved', root), join(root, 'elsewhere', sid2 + '.jsonl'))
  assert.equal(A.logOf('../../etc/passwd', null, root), null); assert.equal(A.logOf('ffffffff-0000', null, root), null)
  const prev = process.env.CLAUDE_CONFIG_DIR; process.env.CLAUDE_CONFIG_DIR = dir
  try {
    const r = A.artifactsOf({ logs: [{ who: 'dev', path: join(enc, sid + '.jsonl') }], ended: [{ who: 'dev-old', session: sid, cwd: '/w/repo/.claude/worktrees/dev' }, { who: 'x', session: sid2 }, null] })
    assert.deepEqual(r.map((x) => [x.title, x.who]), [['Dev report', 'dev']], 'a log already read as live is not read again')
    A._reset()
    assert.deepEqual(A.artifactsOf({ ended: [{ who: 'dev', session: sid, cwd: '/w/repo/.claude/worktrees/dev' }] }).map((x) => x.who), ['dev'])
  } finally { if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev }
})

await t('the helper answers the artifacts job', async () => {
  const { JOBS } = await import('../mods/chatdeck/bin/helperjobs.mjs')
  assert.deepEqual(JSON.parse(await JOBS.artifacts({ logs: [] })), [])
})
// The fold (lib/artifacts.js) with the stubbed element builder.
const { stubUi } = await import('./lib-stubui.mjs')
const ui = await stubUi()
const F = await ui.load('artifacts.js')
const items = [
  { kind: 'artifact', id: 'a', title: 'Release plan', url: 'https://claude.ai/artifact/a', at: new Date(Date.now() - 3600e3).toISOString(), versions: 4, who: 'lead' },
  { kind: 'file', id: '/x/specs/onboarding.md', title: 'onboarding.md', path: '/x/specs/onboarding.md', at: new Date(Date.now() - 7200e3).toISOString() },
  { kind: 'artifact', id: 'b', title: 'Usage report', url: 'https://claude.ai/artifact/b', at: null, versions: 1, who: 'design' },
  { kind: 'artifact', id: 'c', title: 'Pricing prototype', url: 'https://claude.ai/artifact/c', at: null, versions: 1, who: 'dev' },
  { kind: 'artifact', id: 'd', title: 'Billing', url: 'https://claude.ai/artifact/d', at: null, versions: 1, who: 'ops' },
]
await t('the fold shows the three newest and "N more"; open, it lists all; folded, only the header and the newest title', () => {
  ui.host.set({ shared: {} })
  assert.equal(F.artifactsFold({}, 'arts', [], {}), null, 'nothing made: no fold')
  const st = { more: false }
  let tree = F.artifactsFold({}, 'arts', items, st, { withWho: true })
  const o = ui.texts(tree); assert.deepEqual(o.bad, [])
  assert.ok(o.out.includes('ARTIFACTS') && o.out.includes('4') && o.out.includes('1 more'))
  assert.deepEqual(['Release plan', 'onboarding.md', 'Usage report', 'Pricing prototype', 'Billing'].map((x) => o.out.includes(x)), [true, false, true, true, false], 'a file row (from an older helper) is never shown')
  assert.ok(o.out.includes('lead · 1h') && o.out.includes('design'), 'who and when')
  assert.equal(F.artifactsFold({}, 'arts', [items[1]], {}), null, 'only files: no fold')
  st.more = true; tree = F.artifactsFold({}, 'arts', items, st, { withWho: true })
  assert.ok(ui.texts(tree).out.includes('Billing') && ui.texts(tree).out.includes('Show less'))
  assert.ok(ui.calls(ui.find(tree, 'arts-list'), 'overflow_y_scroll').length === 1, 'the open list scrolls')
  ui.host.set({ shared: { 'chatdeck.artifactsFolded': true } })
  const f = ui.texts(F.artifactsFold({}, 'arts', items, { more: false })).out
  assert.ok(f.includes('Release plan') && !f.includes('Usage report') && !f.includes('1 more'))
})
await t('a session list says versions, not who; rows open https links in the browser and nothing else', () => {
  assert.equal(F.metaOf(items[0], false), 'v4 · 1h'); assert.equal(F.metaOf(items[2], false), ''); assert.equal(F.metaOf(items[0], true), 'lead · 1h')
  const opened = []; const cx = { open_url: (u) => opened.push(u) }
  F.openItem(items[0], cx); F.openItem({ kind: 'artifact', url: 'javascript:x' }, cx); assert.deepEqual(opened, ['https://claude.ai/artifact/a'])
  const ran = []; ui.host.set({ exec: (...a) => { ran.push(a); return Promise.resolve({ code: 0 }) } })
  F.openItem(items[1], cx); assert.equal(ran.length, 0); assert.deepEqual(opened, ['https://claude.ai/artifact/a'], 'a file row opens nothing')
})
await t('Coordination: the lead sees the team list (with who, no files), a member only its own artifacts, between the chat header and the chat', async () => {
  const src = (f) => readFileSync(new URL('../mods/chatdeck/lib/' + f, import.meta.url), 'utf8')
  const coord = src('coord.js'), chat = src('chat.js')
  assert.match(coord, /d\.artifacts = a \?\? \(this\.dataTeam === id \? this\.artifacts : \[\]\)/)
  assert.match(coord, /const a = await readTeamArtifacts\(id, cx\)/)
  assert.match(coord, /\.when\(Boolean\(fold\), \(e\) => e\.child\(fold\)\)\n      \.child\(div\(\)\.flex_1\(\)\.min_h\(0\)\.child\(this\.chat\)\)/)
  const { Coord } = await ui.load('coord.js')
  const self = { artifacts: items }
  const lead = Coord.prototype.artFold.call(self, {}, { role: 'lead', name: 'lead', address: 'L' })
  assert.ok(ui.texts(lead).out.includes('Release plan') && !ui.texts(lead).out.includes('onboarding.md'))
  const dev = Coord.prototype.artFold.call(self, {}, { role: 'worker', name: 'dev', address: 'D' })
  assert.deepEqual(ui.texts(dev).out.filter((x) => /Pricing|Release|onboarding/.test(x)), ['Pricing prototype'])
  assert.equal(Coord.prototype.artFold.call(self, {}, { role: 'worker', name: 'nobody', address: 'N' }), null)
  assert.match(chat, /if \(!this\.p\.addr && !this\.float && path/, 'a session chat reads its own; inside Coordination it does not')
  assert.match(chat, /const team = lb\.role === "lead" && lb\.team \? lb\.team : null;\n.*team \? await readTeamArtifacts\(team, cx\) : await readArtifacts\(\[\{ path \}\], cx\)/, 'a lead\'s full-screen chat shows the team list')
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
