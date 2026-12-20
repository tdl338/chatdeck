#!/usr/bin/env node
// Tests for the ActivityWatch feed (mods/chatdeck/bin/aw.mjs, awpure.mjs, tools/aw/tool.json): the billing-project rule, the window
// title, and the daemon against a stand-in AW server on a free port of its own. Everything runs under temporary directories; the
// real AW (port 5600) is never contacted: the stand-in is the only server, and a test fails if any URL points at 5600.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync, rmSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const sandbox = mkdtempSync(join(tmpdir(), 'chatdeck-aw-test-'))
const home = join(sandbox, 'home')
process.env.HERDR_APP_HOME = home
process.env.CHATDECK_AW_DIR = join(home, 'chatdeck-data', 'aw')
process.env.CHATDECK_AW_TEST = '1'
const P = await import('../mods/chatdeck/bin/awpure.mjs')
const A = await import('../mods/chatdeck/bin/aw.mjs')
const K = await import('../mods/chatdeck/bin/toolkit.mjs')
const F = A.files()

let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { process.stderr.write('FAIL ' + name + '\n' + (e.stack || e) + '\n'); process.exitCode = 1 } }

// ---- a stand-in AW server (port 0: the system picks a free one)
const seen = []
let buckets = { 'aw-watcher-window_Test-Host.localdomain': { id: 'aw-watcher-window_Test-Host.localdomain', hostname: 'Test-Host.localdomain', last_updated: '2026-12-14T10:00:00Z' },
  'aw-watcher-window_Old-Host': { id: 'aw-watcher-window_Old-Host', hostname: 'Old-Host', last_updated: '2026-12-01T10:00:00Z' } }
let down = false
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (c) => { body += c })
  req.on('end', () => {
    if (down) { req.socket.destroy(); return }
    seen.push({ method: req.method, url: req.url, body: body ? JSON.parse(body) : null })
    const u = new URL(req.url, 'http://x')
    if (req.method === 'GET' && u.pathname === '/api/0/buckets/') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(buckets)); return }
    const m = u.pathname.match(/^\/api\/0\/buckets\/([^/]+)$/)
    if (req.method === 'POST' && m) { const id = decodeURIComponent(m[1]); if (buckets[id]) { res.statusCode = 304; res.end(); return } buckets[id] = { id, ...JSON.parse(body) }; res.end('{}'); return }
    if (req.method === 'POST' && /\/heartbeat$/.test(u.pathname)) { res.end('{}'); return }
    res.statusCode = 404; res.end('no')
  })
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const PORT = server.address().port
assert.notEqual(PORT, 5600)
const URL_ = 'http://127.0.0.1:' + PORT
const posts = () => seen.filter((x) => /heartbeat/.test(x.url))
const reset = () => { seen.length = 0 }

// ---- the billing project rule (section 12)
const projects = { teams: { 'team-a': 'Acme portal' }, spaces: { 's1': { project: 'Client work', name: 'Work', folder: '/x/work' } }, convos: { 'sess-1': 'Special job' } }
await t('a conversation override wins over its team and space', () => {
  assert.deepEqual(P.resolveProject({ session: 'sess-1', team: 'team-a', spaceId: 's1' }, projects), { project: 'Special job', source: 'conversation' })
})
await t('a team with a setting uses it; without one its own name, as the default', () => {
  assert.deepEqual(P.resolveProject({ team: 'team-a', teamName: 'Alpha' }, projects), { project: 'Acme portal', source: 'team' })
  assert.deepEqual(P.resolveProject({ team: 'team-b', teamName: 'Beta' }, projects), { project: 'Beta', source: 'default' })
  assert.deepEqual(P.resolveProject({ team: 'team-b' }, {}), { project: 'team-b', source: 'default' })
})
await t('a space uses its setting, else its name; with no space and no team it is Unassigned', () => {
  assert.deepEqual(P.resolveProject({ spaceId: 's1', spaceName: 'Work' }, projects), { project: 'Client work', source: 'space' })
  assert.deepEqual(P.resolveProject({ spaceId: 's9', spaceName: 'Other' }, projects), { project: 'Other', source: 'default' })
  assert.deepEqual(P.resolveProject({}, projects), { project: 'Unassigned', source: 'default' })
  // an ended conversation: its space's setting if known, else Unassigned, not the space's name (spec 12)
  assert.deepEqual(P.resolveProject({ kind: 'past', spaceId: 's9', spaceName: 'Other' }, projects), { project: 'Unassigned', source: 'default' })
  assert.deepEqual(P.resolveProject({ kind: 'past', spaceId: 's1', spaceName: 'Work' }, projects), { project: 'Client work', source: 'space' })
  assert.deepEqual(P.resolveProject({ session: 'nope' }, {}), { project: 'Unassigned', source: 'default' })
})
await t('a space whose id changed is matched again by its folder and name', () => {
  assert.equal(P.resolveProject({ spaceId: 'new-id', spaceName: 'Work', folder: '/x/work' }, projects).project, 'Client work')
  assert.equal(P.resolveProject({ spaceId: 'new-id', spaceName: 'Work', folder: '/elsewhere' }, projects).source, 'default')
})
await t('names that are not strings, or look like object keys, do not break it', () => {
  assert.equal(P.resolveProject({ session: '__proto__', team: 'constructor' }, {}).source, 'default')
  assert.equal(P.resolveProject({ team: 'team-a' }, { teams: { 'team-a': 42 } }).source, 'default')
})

// ---- the window title (phase 0)
await t('the title lists conversation, team, space, branch and project once each, ending with Herdr', () => {
  const f = { kind: 'convo', conversation: 'Fix login', team: 'chatdeck', space: 'Chatdeck', branch: 'feat/x' }
  assert.equal(P.windowTitle(P.titleParts(f, { project: 'Acme portal' })), 'Fix login · chatdeck · feat/x · Acme portal · Herdr')
  assert.equal(P.windowTitle(P.titleParts({ kind: 'tab', space: 'Acme', branch: 'main' }, { project: 'acme' })), 'Acme · main · Herdr')
  assert.equal(P.windowTitle(P.titleParts({ kind: 'coord', team: 'chatdeck' }, { project: 'Acme portal' })), 'Coordination · chatdeck · Acme portal · Herdr')
  assert.equal(P.windowTitle(P.titleParts({ kind: 'coord', team: 'tm-3', teamName: 'Team Name' }, { project: 'Acme portal' })), 'Coordination · Team Name · Acme portal · Herdr') // the team's name, not its id
  assert.equal(P.windowTitle(P.titleParts({ kind: 'none' }, { project: 'Unassigned' })), 'Unassigned · Herdr')
})
await t('the title is one line and bounded', () => {
  const ti = P.windowTitle(['a\nb', 'x'.repeat(500)])
  assert.ok(!/\n/.test(ti)); assert.ok(ti.length <= 140)
})

// ---- config and loopback
await t('the config is off by default; the title follows it unless set', () => {
  const c = P.normalizeConfig(undefined)
  assert.equal(c.enabled, false); assert.equal(P.titleOn(c), false)
  assert.equal(P.titleOn(P.normalizeConfig({ enabled: true })), true)
  assert.equal(P.titleOn(P.normalizeConfig({ enabled: true, title: false })), false)
  assert.equal(P.titleOn(P.normalizeConfig({ title: true })), true)
  assert.equal(P.normalizeConfig({ enabled: 'yes', url: 5 }).enabled, false)
})
await t('only addresses on this computer pass', () => {
  for (const u of ['http://127.0.0.1:5600', 'http://localhost:5666', 'http://[::1]:5600', 'http://127.0.0.2:1']) assert.ok(P.isLoopback(u), u)
  for (const u of ['http://192.168.1.4:5600', 'http://example.com', 'http://127.0.0.1.evil.com', 'file:///x', 'nonsense']) assert.ok(!P.isLoopback(u), u)
})
await t('the focus is billable only while Herdr is active, visible and the beat is fresh', () => {
  const f = (o) => ({ active: true, visible: true, kind: 'convo', beat: 1000, ...o })
  assert.ok(P.focusLive(f(), 1010))
  assert.ok(!P.focusLive(f({ active: false }), 1010)); assert.ok(!P.focusLive(f({ visible: false }), 1010))
  assert.ok(!P.focusLive(f(), 1046)); assert.ok(!P.focusLive(f({ kind: 'none' }), 1010)); assert.ok(!P.focusLive(null, 1010))
})

// ---- billing projects on disk
await t('projects are set, listed and cleared; an empty name clears; the file is ASCII-only and private', () => {
  A.setProject('team', 'team-a', 'Acme portal')
  A.setProject('space', 's1', 'Clément — work', { name: 'Work', folder: '/x/work' })
  A.setProject('convo', 'sess-1', 'One job')
  let p = A.loadProjects()
  assert.equal(p.teams['team-a'], 'Acme portal'); assert.equal(p.spaces.s1.project, 'Clément — work'); assert.equal(p.spaces.s1.folder, '/x/work')
  const raw = readFileSync(F.projects, 'utf8')
  assert.ok(!/[^\x00-\x7f]/.test(raw)); assert.equal(statSync(F.projects).mode & 0o777, 0o600)
  assert.equal(A.setProject('team', 'team-a', '   ').cleared, true)
  A.setProject('convo', 'sess-1', ''); p = A.loadProjects()
  assert.equal(p.teams['team-a'], undefined); assert.equal(p.convos['sess-1'], undefined)
  assert.throws(() => A.setProject('nope', 'x', 'y')); assert.throws(() => A.setProject('team', '', 'y'))
})
await t('the command line sets and clears a project, ignoring the --team a team command adds', () => {
  const run = (...a) => spawnSync(process.execPath, [join(ROOT, 'mods/chatdeck/bin/aw.mjs'), ...a], { encoding: 'utf8', env: process.env })
  let r = run('project', 'set', 'team', 'team-z', 'Big', 'client', '--team', 'team-z'); assert.equal(r.status, 0, r.stderr)
  assert.equal(A.loadProjects().teams['team-z'], 'Big client')
  r = run('project', 'set', 'space', 's2', 'Pitch', '--space-name', 'Sales', '--folder', '/x/s'); assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(A.loadProjects().spaces.s2, { project: 'Pitch', name: 'Sales', folder: '/x/s' })
  assert.match(run('project', 'list').stdout, /team-z.*Big client/)
  assert.equal(run('project', 'clear', 'team', 'team-z', '--team', 'team-z').status, 0); assert.equal(A.loadProjects().teams['team-z'], undefined)
  A.setProject('space', 's2', '')
})

// ---- the daemon against the stand-in
let clock = Date.parse('2026-12-14T12:00:00Z')
const branchCalls = []
const d = A.createDaemon({ now: () => clock, branchOf: async (f) => { branchCalls.push(f); return 'feat/branch' } })
const setFocus = (o) => writeFileSync(F.focus, JSON.stringify({ at: clock / 1000, beat: clock / 1000, active: true, visible: true, kind: 'convo', address: 't1', spaceId: 's1', space: 'Work', folder: sandbox, branch: 'old', team: null, session: null, ...o }))
const setCfg = (o) => { mkdirSync(dirname(F.config), { recursive: true }); writeFileSync(F.config, JSON.stringify({ url: URL_, ...o })) }
const advance = (ms) => { clock += ms }
mkdirSync(dirname(F.config), { recursive: true })

await t('off by default: no request of any kind, and the status says off', async () => {
  reset(); setFocus({})
  await d.tick(); advance(3000); await d.tick()
  assert.equal(seen.length, 0)
  const s = JSON.parse(readFileSync(F.status, 'utf8'))
  assert.equal(s.enabled, false); assert.equal(s.chip, 'off'); assert.ok(typeof s.at === 'number' && s.code > 0)
})
await t('turned on: creates the bucket for the live window watcher host and sends a heartbeat', async () => {
  reset(); A.setProject('space', 's1', 'Client work', { name: 'Work', folder: sandbox }); setCfg({ enabled: true }); setFocus({})
  const r = await d.tick()
  const b = seen.find((x) => x.method === 'POST' && !/heartbeat/.test(x.url))
  assert.equal(b.url, '/api/0/buckets/aw-watcher-herdr-focus_Test-Host.localdomain')
  assert.deepEqual(b.body, { client: 'aw-watcher-herdr', type: 'app.herdr.focus', hostname: 'Test-Host.localdomain' })
  const hb = posts()
  assert.equal(hb.length, 1)
  assert.equal(hb[0].url, '/api/0/buckets/aw-watcher-herdr-focus_Test-Host.localdomain/heartbeat?pulsetime=12')
  assert.equal(hb[0].body.duration, 0); assert.equal(hb[0].body.timestamp, new Date(clock).toISOString())
  assert.deepEqual(hb[0].body.data, { kind: 'convo', project: 'Client work', project_source: 'space', repo: sandbox.split('/').pop(), folder: sandbox, branch: 'feat/branch', space: 'Work', team: null, member: null, app: 'claude-code' })
  assert.deepEqual(r.sent, hb[0].body.data)
  const s = JSON.parse(readFileSync(F.status, 'utf8'))
  assert.equal(s.enabled, true); assert.equal(s.project, 'Client work'); assert.equal(s.bucket, 'aw-watcher-herdr-focus_Test-Host.localdomain')
})
await t('the real AW port is never used: every request went to the stand-in', () => { assert.ok(!/5600/.test(URL_)); assert.ok(seen.length > 0) })
await t('unchanged focus: a beat every 5 s, not on every tick; the event data does not change between beats', async () => {
  reset(); advance(1000); setFocus({}); await d.tick(); advance(1000); setFocus({}); await d.tick()
  assert.equal(posts().length, 0)
  advance(3500); setFocus({}); await d.tick()
  assert.equal(posts().length, 1)
  advance(5000); setFocus({}); await d.tick()
  const [a, b] = posts(); void a
  assert.equal(posts().length, 2); assert.deepEqual(posts()[0].body.data, b.body.data)
})
await t('the branch is looked up once per half minute, not on every beat', () => { assert.ok(branchCalls.length <= 2, 'calls: ' + branchCalls.length) })
await t('a change of what is in focus sends at once, with the new project', async () => {
  reset(); advance(1000); A.setProject('team', 'team-a', 'Acme portal'); setFocus({ kind: 'coord', team: 'team-a', teamName: 'Alpha', spaceId: null, space: null, folder: null, address: null }); await d.tick()
  assert.equal(posts().length, 1)
  assert.equal(posts()[0].body.data.project, 'Acme portal'); assert.equal(posts()[0].body.data.project_source, 'team'); assert.equal(posts()[0].body.data.kind, 'coord')
})
await t('a conversation override is sent as the project', async () => {
  reset(); advance(1000); A.setProject('convo', 'sess-9', 'Only this'); setFocus({ session: 'sess-9', team: 'team-a' }); await d.tick()
  assert.equal(posts()[0].body.data.project, 'Only this'); assert.equal(posts()[0].body.data.project_source, 'conversation')
})
await t('nothing set for it: the fallback name, marked default, so unassigned time can be listed', async () => {
  reset(); advance(1000); setFocus({ spaceId: 's77', space: 'Scratch', folder: null }); await d.tick()
  assert.equal(posts()[0].body.data.project, 'Scratch'); assert.equal(posts()[0].body.data.project_source, 'default')
  reset(); advance(1000); setFocus({ kind: 'tab', spaceId: null, space: null, folder: null }); await d.tick()
  assert.equal(posts()[0].body.data.project, 'Unassigned'); assert.equal(posts()[0].body.data.project_source, 'default')
})
await t('conversation names reach AW only when titles is on', async () => {
  reset(); advance(1000); setFocus({ conversation: 'Client X pricing' }); await d.tick()
  assert.equal(posts()[0].body.data.conversation, undefined)
  reset(); advance(1000); setCfg({ enabled: true, titles: true }); setFocus({ conversation: 'Client X pricing' }); await d.tick()
  assert.equal(posts()[0].body.data.conversation, 'Client X pricing')
  setCfg({ enabled: true })
})
await t('nothing is sent while Herdr is not in front, minimized, or the mod has gone quiet', async () => {
  reset(); advance(6000); setFocus({ active: false }); await d.tick()
  advance(6000); setFocus({ visible: false }); await d.tick()
  advance(6000); setFocus({ beat: clock / 1000 - 60 }); await d.tick()
  advance(6000); setFocus({ kind: 'none' }); await d.tick()
  rmSync(F.focus); advance(6000); await d.tick()
  assert.equal(posts().length, 0)
  assert.equal(JSON.parse(readFileSync(F.status, 'utf8')).project, null)
})
await t('the status says why nothing is sent: no focus file, a quiet one, hidden, away', async () => {
  const d5 = A.createDaemon({ now: () => clock, branchOf: async () => null }), line = () => JSON.parse(readFileSync(F.status, 'utf8')).mode_line
  setCfg({ enabled: true }); advance(6000); if (existsSync(F.focus)) rmSync(F.focus)
  await d5.tick(); assert.match(line(), /not written its focus yet/)
  advance(3000); setFocus({ beat: clock / 1000 - 60 }); await d5.tick(); assert.match(line(), /gone quiet/)
  advance(3000); setFocus({ visible: false }); await d5.tick(); assert.match(line(), /hidden or minimized/)
  advance(3000); setFocus({ active: false }); await d5.tick(); assert.match(line(), /in front/)
  setCfg({ enabled: true })
})
await t('T149: once Herdr is in front again the status no longer carries the old reason to wait', async () => {
  const d6 = A.createDaemon({ now: () => clock, branchOf: async () => null }), st = () => JSON.parse(readFileSync(F.status, 'utf8'))
  setCfg({ enabled: true }); advance(6000); setFocus({ active: false }); await d6.tick(); advance(3000); await d6.tick(); assert.equal(st().wait, 'away'); assert.equal(st().chip, 'idle')
  advance(3000); setFocus({}); await d6.tick(); advance(3000); await d6.tick()
  assert.equal(st().wait, null); assert.notEqual(st().chip, 'idle'); assert.match(st().mode_line, /^Billing /)
})
await t('the status changes at once when the chip changes (not up to 2 s later)', async () => {
  const d7 = A.createDaemon({ now: () => clock, branchOf: async () => null }), st = () => JSON.parse(readFileSync(F.status, 'utf8'))
  setCfg({ enabled: true }); advance(6000); setFocus({ active: false }); await d7.tick(); assert.equal(st().chip, 'idle')
  advance(300); setFocus({}); await d7.tick(); assert.notEqual(st().chip, 'idle') // 300 ms later: the old rule would still show idle
})
await t('AW down: the beat is dropped (never queued), the status says so, and it recovers by itself', async () => {
  reset(); advance(6000); down = true; setFocus({}); await d.tick()
  assert.match(JSON.parse(readFileSync(F.status, 'utf8')).error, /not reachable/)
  down = false; advance(2000); setFocus({}); await d.tick() // too soon to ask again
  assert.equal(posts().length, 0)
  advance(10000); setFocus({}); await d.tick()
  assert.equal(posts().length, 1); assert.equal(JSON.parse(readFileSync(F.status, 'utf8')).error, null)
  assert.ok(d.state.drops >= 1)
})
await t('an address that is not on this computer is refused: no request, a reason in the status', async () => {
  const d2 = A.createDaemon({ now: () => clock, branchOf: async () => null })
  reset(); advance(6000); setCfg({ enabled: true, url: 'http://192.0.2.1:5600' }); setFocus({}); await d2.tick()
  assert.equal(seen.length, 0); assert.match(JSON.parse(readFileSync(F.status, 'utf8')).error, /not on this computer/)
  setCfg({ enabled: true })
})
await t('turned off again: the beats stop', async () => {
  reset(); advance(6000); setCfg({ enabled: false }); setFocus({}); await d.tick()
  assert.equal(seen.length, 0); assert.equal(JSON.parse(readFileSync(F.status, 'utf8')).chip, 'off')
})
await t('a host set by hand is used without asking AW for its buckets', async () => {
  const d3 = A.createDaemon({ now: () => clock, branchOf: async () => null })
  reset(); advance(6000); setCfg({ enabled: true, host: 'My Mac.local' }); setFocus({}); await d3.tick()
  assert.ok(!seen.some((x) => x.method === 'GET'))
  assert.equal(seen[0].url, '/api/0/buckets/aw-watcher-herdr-focus_My%20Mac.local')
  assert.equal(posts()[0].url, '/api/0/buckets/aw-watcher-herdr-focus_My%20Mac.local/heartbeat?pulsetime=12')
})
await t('with no window bucket in AW the host is this computer\'s name', async () => {
  const keep = buckets; buckets = {}
  const d4 = A.createDaemon({ now: () => clock, branchOf: async () => null })
  reset(); advance(6000); setCfg({ enabled: true }); setFocus({}); await d4.tick()
  buckets = keep
  assert.match(seen.find((x) => x.method === 'POST' && !/heartbeat/.test(x.url)).url, /^\/api\/0\/buckets\/aw-watcher-herdr-focus_.+/)
  assert.equal(posts().length, 1)
})

// ---- the tool card and switch
await t('the manifest is valid; the card shows off, on and the switch', () => {
  const m = JSON.parse(readFileSync(join(ROOT, 'mods/chatdeck/tools/aw/tool.json'), 'utf8'))
  assert.deepEqual(K.validateManifest(m).errors, [])
  const off = K.view(m, { at: Date.now() / 1000, enabled: false, chip: 'off', mode_line: 'Off.' })
  assert.equal(off.chip.value, 'off'); assert.equal(off.actions.length, 1); assert.equal(off.actions[0].label, 'Turn on'); assert.equal(off.state, 'dry-run')
  const on = K.view(m, { at: Date.now() / 1000, enabled: true, chip: 'Acme', project: 'Acme', project_source: 'team', beats: 4, per_min: 12, dropped: 0, url: URL_, bucket: 'b', mode_line: 'Billing Acme' })
  assert.equal(on.chip.value, 'Acme'); assert.equal(on.actions[0].label, 'Turn off'); assert.equal(on.state, 'ok')
  const bad = K.view(m, { at: Date.now() / 1000, enabled: true, chip: 'AW unreachable', error: 'x', mode_line: 'x' })
  assert.equal(bad.state, 'warn')
  assert.deepEqual(m.actions.map((a) => a.run.slice(2)), [['on'], ['off']])
})
await t('team aw on/off/status go through the command line and flip the config', () => {
  const run = (...a) => spawnSync(process.execPath, [join(ROOT, 'mods/chatdeck/bin/aw.mjs'), ...a], { encoding: 'utf8', env: process.env })
  writeFileSync(F.config, JSON.stringify({ url: URL_ }))
  assert.match(run('status').stdout, /feed: off/)
  assert.equal(run('on').status, 0); assert.equal(A.loadConfig().enabled, true); assert.match(run('status').stdout, /feed: on/)
  assert.equal(run('off').status, 0); assert.equal(A.loadConfig().enabled, false)
  assert.equal(run('set', 'title=on').status, 0); assert.equal(A.loadConfig().title, true)
  assert.equal(run('set', 'title=auto').status, 0); assert.equal(A.loadConfig().title, null)
  assert.notEqual(run('set', 'url=not a url').status, 0)
  assert.equal(JSON.parse(run('status', '--json').stdout).config.url, URL_)
})

server.close()
rmSync(sandbox, { recursive: true, force: true })
process.stdout.write('aw: ' + passed + ' passed' + (process.exitCode ? ', some FAILED' : '') + '\n')
