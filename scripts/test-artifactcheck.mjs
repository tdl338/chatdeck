#!/usr/bin/env node
// A34 items 4 and 5: the Artifact publish check (a "left out:" line, refused otherwise) and the design lint (a warning for design roles),
// in bin/artifactcheck.mjs and the gate (taskgate.mjs artifactGuard). Temp home, no hc, no network; CHATDECK_*/HC_* stripped.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
for (const k of Object.keys(process.env)) if (/^(CHATDECK|HC|HERDR)_/.test(k)) delete process.env[k]
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck', 'bin')
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'artchk-'))), app = join(tmp, '.config', 'herdr-app'), td = join(app, 'chatdeck-data', 'teams', 'tt')
mkdirSync(td, { recursive: true }); process.env.HERDR_APP_HOME = app
const A = await import(pathToFileURL(join(ROOT, 'artifactcheck.mjs')).href), G = await import(pathToFileURL(join(ROOT, 'taskgate.mjs')).href)
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const env = { ...process.env, HERDR_APP_HOME: app, HC_TERMINAL_ID: '', CHATDECK_NO_WATCHDOG: '1' }
const MCP = 'mcp__claude-artifacts__publish_files'

const GOOD = '<html><body><div class="board">cards</div><footer>left out: the Q3 numbers (not ready)</footer></body></html>'
const NOLEFT = '<html><body><div>cards</div></body></html>'
const file = (name, text) => { const p = join(tmp, name.replace(/\//g, '_')); writeFileSync(p, text); return { as: name, path: p } }
const pub = (files, extra = {}) => ({ slug: 's1', mode: 'replace', files, ...extra })

await t('publishOf: only publish calls (the pages server publish_files, the Artifact tool with a publish-like action); reads and quickstart are not', () => {
  assert.ok(A.publishOf(MCP, pub([])))
  assert.ok(A.publishOf('Artifact', { action: 'publish', files: [{ as: 'a.html', content: 'x' }] }))
  assert.equal(A.publishOf('Artifact', { action: 'quickstart', intent: 'other' }), null)
  assert.equal(A.publishOf('Artifact', { action: 'create', title: 'x' }), null, 'a built-in call with no files or content is not a publish')
  assert.equal(A.publishOf('mcp__claude-artifacts__read_file', { slug: 'x', path: 'a' }), null)
  assert.equal(A.publishOf('mcp__claude-artifacts__create_from_type', { slug: 'x', title: 'y' }), null)
  assert.equal(A.publishOf('Bash', { command: 'publish_files' }), null)
})
await t('a draft with a left-out line passes (files read from their paths)', () => {
  assert.equal(A.publishCheck(A.publishOf(MCP, pub([file('project/Main.dc.html', GOOD)]))), null)
})
await t('no left-out line: refused with what to add; the message names only the left-out line', () => {
  const b = A.publishCheck(A.publishOf(MCP, pub([file('b.html', NOLEFT)]))); assert.ok(b); assert.match(b.message, /"left out:" line/); assert.equal(b.missing.length, 1)
  assert.doesNotMatch(b.message, /logo|unbranded/i)
})
await t('the left-out line counts from the metadata or footer field, or inline content', () => {
  const r = A.publishCheck(A.publishOf(MCP, pub([{ as: 'index.html', content: '<p>x</p>' }], { footer: 'Left out: pricing' })))
  assert.equal(r, null)
  assert.equal(A.publishCheck(A.publishOf('Artifact', { action: 'publish', html: GOOD })), null)
  assert.ok(A.publishCheck(A.publishOf('Artifact', { action: 'publish', html: NOLEFT })))
  assert.equal(A.publishCheck(A.publishOf(MCP, pub([{ as: 'a.html', content: '<p>x</p>' }], { metadata: { note: 'left out: nothing' } }))), null)
})
await t('a page without any branding marks is not refused for branding', () => {
  assert.equal(A.publishCheck(A.publishOf(MCP, pub([{ as: 'a.html', content: '<h2>Board</h2> left out: nothing' }]))), null)
})
await t('a patch of a page that passed before may leave the left-out line in files it does not touch; a patch of an unknown page may not', () => {
  const p = A.publishOf(MCP, pub([{ as: 'project/Other.dc.html', content: '<p>x</p>' }], { mode: 'patch' }))
  assert.equal(A.publishCheck(p, { passedBefore: true }), null)
  assert.ok(A.publishCheck(p, { passedBefore: false }))
})
await t('design lint: a title banner and long explanatory paragraphs are flagged; a compact board is not; markdown too', () => {
  const long = 'x'.repeat(200) + ' ' + 'y'.repeat(200)
  const f1 = A.designLint(A.draftOf(A.publishOf(MCP, pub([{ as: 'a.html', content: '<header><h1>Big Title</h1></header><p>' + long + '</p>' }]))))
  assert.equal(f1.length, 2); assert.match(f1[0], /title banner/); assert.match(f1[1], /long explanatory paragraph/)
  assert.deepEqual(A.designLint(A.draftOf(A.publishOf(MCP, pub([{ as: 'a.html', content: '<div class="canvas"><div class="card"><b>Concept A</b><p>Short note.</p></div></div>' }])))), [])
  assert.equal(A.designLint(A.draftOf(A.publishOf(MCP, pub([{ as: 'n.md', content: '# Title\n\n' + long + '\n\n- a\n- b' }])))).length, 2)
  assert.equal(A.designLint(A.draftOf(A.publishOf(MCP, pub([{ as: 'a.html', content: '<div class="hero">x</div>' }])))).length, 1)
  assert.ok(A.isDesignRole('designer') && A.isDesignRole('visualizer') && !A.isDesignRole('implementer'))
})

// ---- the gate ----
const gate = (as, tool, ti, e = env) => G.runGate(['--team', 'tt', '--name', as, ...(as === 'lead' ? ['--reads-only'] : [])], { tool_name: tool, tool_input: ti, cwd: tmp }, e, tmp)
writeFileSync(join(td, 'log.jsonl'), [{ kind: 'start', to: 'des', role: 'designer', at: '2026-12-18T00:00:00Z' }, { kind: 'start', to: 'dev', role: 'implementer', at: '2026-12-18T00:00:00Z' }].map((x) => JSON.stringify(x)).join('\n') + '\n')
writeFileSync(join(td, 'board.json'), JSON.stringify({ tasks: [{ id: 'T1', title: 'x', owner: 'des', status: 'doing' }, { id: 'T2', title: 'y', owner: 'dev', status: 'doing' }, { id: 'T3', title: 'z', owner: 'lead', status: 'doing' }] }))

await t('gate, lead: a publish without a left-out line is refused (exit 2) with the message and logged; with it, the publish goes through', () => {
  const r = gate('lead', MCP, pub([file('g1.html', NOLEFT)])); assert.equal(r.code, 2); assert.match(r.err, /Not published: the draft is missing a "left out:" line/)
  assert.match(readFileSync(join(td, 'log.jsonl'), 'utf8'), /Artifact publish refused: missing a \\"left out:\\" line/)
  assert.equal(gate('lead', MCP, pub([file('g2.html', GOOD)])).code, 0)
  assert.equal(gate('lead', 'mcp__claude-artifacts__read_file', { slug: 's1', path: 'a' }).code, 0)
})
await t('gate, member: refused the same way; a design role gets the lint as additionalContext on an allowed publish, an implementer does not', () => {
  assert.equal(gate('dev', MCP, pub([file('g3.html', NOLEFT)], { slug: 's9' })).code, 2)
  const banner = GOOD.replace('<div class="board">', '<header><h1>Title</h1></header><div class="board">')
  const d = gate('des', MCP, pub([file('g4.html', banner)], { slug: 's10' })); assert.equal(d.code, 0, d.err)
  const j = JSON.parse(d.out); assert.equal(j.hookSpecificOutput.hookEventName, 'PreToolUse'); assert.match(j.hookSpecificOutput.additionalContext, /Design-board lint.*title banner/); assert.equal(j.hookSpecificOutput.permissionDecision, undefined)
  const i = gate('dev', MCP, pub([file('g5.html', banner)], { slug: 's11' })); assert.equal(i.code, 0); assert.equal(i.out, '')
  const ok = gate('des', MCP, pub([file('g6.html', GOOD)], { slug: 's12' })); assert.equal(ok.code, 0); assert.equal(ok.out, '')
})
await t('gate: a passed page is remembered, so a patch of other files goes through; CHATDECK_NO_ARTIFACT_CHECK turns it off', () => {
  const patch = pub([{ as: 'project/P.dc.html', content: '<p>x</p>' }], { slug: 's12', mode: 'patch' })
  assert.equal(gate('dev', MCP, patch).code, 0)
  assert.equal(gate('dev', MCP, { ...patch, slug: 'unknown' }).code, 2)
  const nb = pub([file('g7.html', NOLEFT)], { slug: 's20' }); assert.equal(gate('dev', MCP, nb).code, 2)
  assert.equal(gate('dev', MCP, nb, { ...env, CHATDECK_NO_ARTIFACT_CHECK: '1' }).code, 0)
})
console.log(passed + ' passed')
