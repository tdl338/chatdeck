#!/usr/bin/env node
// T212: token sizes (tokens.mjs), the Haiku 5.5 100k price line (prices.json), reuse/hold/compaction advice, the watchdog budget and the stats row.
// count_tokens is stubbed: no call leaves the machine.
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PRICE_DATA, priceOf, usageCost, tierOf } from '../mods/chatdeck/bin/prices.mjs'
import { countText, countWithKey, askHelper, stripKeys, KEY_VARS, COUNT_URL, taskTokens, memberContext, tierStatus, reuseFit, pickNote, holdAdvice, estimateTokens, countKey, countingOn, bigTask } from '../mods/chatdeck/bin/tokens.mjs'
import { budgetFor, budgetNote, CTX } from '../mods/chatdeck/bin/compactrules.mjs'
import { largeContext } from '../mods/chatdeck/bin/jev.mjs'
import { windowMetrics, rowLines } from '../mods/chatdeck/bin/stats.mjs'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
import { mkdirSync, symlinkSync } from 'node:fs'
import { keyRule } from '../mods/chatdeck/bin/gaterules.mjs'
import { JOBS } from '../mods/chatdeck/bin/helperjobs.mjs'
import { cpSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { saveStatus } from '../mods/chatdeck/bin/statusline.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const dir = mkdtempSync(join(tmpdir(), 't212-'))
const H = 'claude-haiku-5-5'

await t('prices.json: Haiku 5.5 has two tiers, the others are flat; the source is recorded', () => {
  assert.deepEqual(priceOf(H, 100000), [0.1, 0.5, 0.01])
  assert.deepEqual(priceOf(H, 100001), [0.5, 2.5, 0.05])
  assert.deepEqual(priceOf(H), [0.1, 0.5, 0.01])
  assert.deepEqual(priceOf('claude-haiku-4-5-20251001', 900000), [1, 5, 0.1])
  assert.deepEqual(priceOf('claude-sonnet-5-5', 900000), [2, 10, 0.1])
  assert.equal(tierOf(H).tokens, 100000); assert.equal(tierOf('claude-opus-5-5'), null)
  assert.match(PRICE_DATA.source, /platform\.claude\.com/)
  assert.equal(PRICE_DATA.token_counting.free, true)
})
await t('usageCost: the prompt (input + cache reads + cache writes) picks the tier; flat shows the cost under the line', () => {
  const u = { input: 10, cacheRead: 150000, output: 1000 }
  assert.ok(Math.abs(usageCost(H, u) - (10 * 0.5 + 150000 * 0.05 + 1000 * 2.5) / 1e6) < 1e-12)
  assert.ok(Math.abs(usageCost(H, u, true) - (10 * 0.1 + 150000 * 0.01 + 1000 * 0.5) / 1e6) < 1e-12)
  assert.ok(Math.abs(usageCost(H, { input: 1, cacheWrite5: 100000 }) - (1 * 0.5 + 100000 * 0.5 * 1.25) / 1e6) < 1e-12) // cache writes count toward the line
  assert.equal(usageCost('claude-sonnet-5-5', u), usageCost('claude-sonnet-5-5', u, true))
})
await t('countWithKey (the helper side): no key (estimate), no call; with a key, automatic: counted, cached per model and text, never re-sent', async () => {
  const file = join(dir, 'c.json'); let calls = 0, last = null
  const f = async (url, o) => { calls++; last = { url, o }; return { ok: true, json: async () => ({ input_tokens: 77 }) } }
  const off = await countWithKey('hello world', { env: {}, fetchImpl: f, file }); assert.equal(off.source, 'estimate'); assert.equal(off.tokens, estimateTokens('hello world')); assert.equal(calls, 0)
  assert.equal(countingOn({ ANTHROPIC_API_KEY: 'k' }), true); assert.equal(countingOn({ ANTHROPIC_API_KEY: 'k', CHATDECK_COUNT_TOKENS: 'off' }), false); assert.equal(countingOn({ CHATDECK_COUNT_TOKENS: 'on' }), false); assert.equal(countingOn({ TYPESAFE_API_KEY: 'j' }), false); assert.equal(countingOn({ CHATDECK_ANTHROPIC_KEY: 'c' }), true); assert.equal(countKey({ CHATDECK_ANTHROPIC_KEY: 'c', ANTHROPIC_API_KEY: 'a' }), 'c'); assert.equal(countKey({ ANTHROPIC_API_KEY: 'a' }), 'a')
  const env = { ANTHROPIC_API_KEY: 'k' }
  const a = await countWithKey('hello world', { env, fetchImpl: f, file, model: 'haiku' }); assert.deepEqual([a.tokens, a.source], [77, 'counted']); assert.equal(calls, 1)
  assert.match(last.url, /\/v1\/messages\/count_tokens$/); assert.equal(last.o.headers['x-api-key'], 'k'); assert.equal(JSON.parse(last.o.body).model, H)
  const b = await countWithKey('hello world', { env, fetchImpl: f, file, model: 'haiku' }); assert.equal(b.cached, true); assert.equal(calls, 1)
  await countWithKey('hello world', { env, fetchImpl: f, file, model: 'sonnet' }); assert.equal(calls, 2) // another model, another tokenizer: its own count
  const off2 = await countWithKey('hello world', { env: {}, fetchImpl: f, file, model: 'haiku' }); assert.equal(off2.source, 'counted'); assert.equal(calls, 2) // a cached count needs no key
})
await t('countWithKey: a failed call falls back to the estimate and is not cached', async () => {
  const env = { ANTHROPIC_API_KEY: 'k' }, file = join(dir, 'f.json')
  for (const f of [async () => ({ ok: false, status: 429 }), async () => { throw new Error('down') }, async () => ({ ok: true, json: async () => ({}) })]) {
    const r = await countWithKey('abcdef', { env, fetchImpl: f, file }); assert.equal(r.source, 'estimate'); assert.equal(r.tokens, 2); assert.ok(r.failed)
  }
  assert.equal(existsSync(file), false)
})
await t('taskTokens: text plus files; a line hint counts only those lines; missing files and folders are skipped; source is counted only when all are', async () => {
  const p = join(dir, 'a.txt'); writeFileSync(p, ['x'.repeat(30), 'y'.repeat(30), 'z'.repeat(30)].join('\n'))
  const env = {}, file = join(dir, 'tt.json')
  const all = await taskTokens({ text: 'a'.repeat(30), files: [{ path: p }, { path: join(dir, 'nope') }, { path: dir }] }, { env, file })
  assert.equal(all.tokens, 10 + estimateTokens(readFileSync(p, 'utf8'))); assert.equal(all.files, 1); assert.equal(all.skipped, 2); assert.equal(all.source, 'estimate')
  const part = await taskTokens({ text: '', files: [{ path: p, from: 2, to: 2 }] }, { env, file }); assert.equal(part.tokens, 10)
})
await t('memberContext reads the real prompt size and window from the status JSON', () => {
  const m = memberContext({ context_window: { context_window_size: 1000000, current_usage: { input_tokens: 5, cache_read_input_tokens: 90000, cache_creation_input_tokens: 5000 } } })
  assert.deepEqual(m, { tokens: 95005, window: 1000000, source: 'member' }); assert.equal(memberContext({}), null)
})
await t('tierStatus: near, over, none for flat models', () => {
  assert.equal(tierStatus(H, 50000).text, null)
  assert.match(tierStatus(H, 85000).text, /near the 100k price line.*5x/)
  const o = tierStatus(H, 120000); assert.equal(o.over, true); assert.equal(o.factor, 5)
  assert.equal(tierStatus('claude-sonnet-5-5', 500000), null); assert.equal(tierStatus('claude-haiku-4-5-20251001', 500000), null)
})
await t('reuseFit: the tier jump and the compaction budget count against reuse; a new member starts under them', () => {
  const j = reuseFit({ model: H, memberTokens: 85000, taskTokens: 30000, window: 200000, budget: 120000 })
  assert.equal(j.tierJump, true); assert.equal(j.windowNear, false); assert.match(j.text, /85k to 115k.*100k price line.*5x/)
  const w = reuseFit({ model: 'claude-sonnet-5-5', memberTokens: 100000, taskTokens: 30000, window: 200000, budget: 120000 })
  assert.equal(w.tierJump, false); assert.equal(w.windowNear, true); assert.match(w.text, /130k.*120k compaction budget.*handover/)
  assert.equal(reuseFit({ model: H, memberTokens: 10000, taskTokens: 5000 }).text, '')
  assert.match(reuseFit({ model: H, memberTokens: 110000, taskTokens: 1000 }).text, /already over/)
  assert.equal(reuseFit({ model: H, memberTokens: null }).text, '')
  const noBudget = reuseFit({ model: 'claude-sonnet-5-5', memberTokens: 170000, taskTokens: 0, window: 200000 }); assert.match(noBudget.text, /85% of its 200k window/)
})
await t('pickNote: says where the task starts against the price line, and that Haiku over it stays under Sonnet; empty for small tasks and flat models', () => {
  assert.equal(pickNote(H, { tokens: 20000, source: 'estimate' }), '')
  assert.equal(pickNote('claude-sonnet-5-5', { tokens: 500000, source: 'estimate' }), '')
  const n = pickNote(H, { tokens: 130000, source: 'counted' }); assert.match(n, /130k tokens \(counted\).*over the 100k price line.*5x.*Splitting.*less than sonnet/)
})
await t('holdAdvice: the counted size decides what is big when usage is careful; hold always holds', () => {
  assert.equal(holdAdvice('ok', 90000, 'estimate').text, '')
  const big = holdAdvice('careful', 50000, 'counted', '2h 5m'); assert.equal(big.hold, true); assert.match(big.text, /big \(about 50k tokens \(counted\), from 40k\).*--after-reset.*2h 5m/)
  const small = holdAdvice('careful', 5000, 'estimate'); assert.equal(small.hold, false); assert.match(small.text, /small.*fine to start now/)
  assert.equal(holdAdvice('hold', 1000, 'estimate').hold, true); assert.equal(bigTask(40000), true); assert.equal(bigTask(39999), false)
})
await t('largeContext: real tokens when known (150k), the transcript size otherwise; many turns count either way', () => {
  assert.equal(largeContext({ tokens: 100000, kb: 99999 }), false); assert.equal(largeContext({ tokens: 150000, kb: 1 }), true)
  assert.equal(largeContext({ kb: 5000 }), true); assert.equal(largeContext({ tokens: 1, turns: 80 }), true); assert.equal(largeContext(null), false)
})
await t('watchdog budget: Haiku 5.5 is told just under the price line (90k), the others at 120k; the note names the line', () => {
  assert.equal(budgetFor('haiku'), 90000); assert.equal(budgetFor('sonnet'), CTX.budget); assert.equal(budgetFor(null), CTX.budget); assert.equal(budgetFor('opus'), CTX.budget)
  assert.match(budgetNote(95000, null, 'haiku'), /95k tokens \(near the 100k price line: over it every request costs 5x\)/)
  assert.match(budgetNote(130000, null, 'haiku'), /\(over the 100k price line: every request costs 5x\)/)
  assert.doesNotMatch(budgetNote(130000, null, 'sonnet'), /price line/); assert.doesNotMatch(budgetNote(130000, null), /price line/)
})
await t('statusline text says where a price-line model stands', () => {
  const j = (id, n) => JSON.stringify({ model: { id, display_name: id }, context_window: { used_percentage: 50, context_window_size: 200000, current_usage: { input_tokens: 1, cache_read_input_tokens: n } } })
  const env = { CHATDECK_STATUSLINE_TEXT: '1', HERDR_APP_HOME: join(dir, 'home') }
  assert.match(saveStatus(j(H, 104000), env), /OVER 100k line \(5x\)/); assert.match(saveStatus(j(H, 90000), env), /near 100k line/)
  assert.doesNotMatch(saveStatus(j(H, 10000), env), /line/); assert.doesNotMatch(saveStatus(j('claude-sonnet-5-5', 300000), env), /line/)
})
await t('stats: Haiku turns over the line, their cost, share of spend and the extra; a row line', () => {
  const T = Date.parse('2026-12-15T10:00:00Z')
  // message row: [t, model, in, out, cacheRead, cw5, cw1, kind]
  const convs = [{ member: 'a', lead: false, data: { person: [], spans: [], msgs: [[T, H, 10, 1000, 50000, 0, 0, 'o'], [T + 1, H, 10, 1000, 150000, 0, 0, 'o'], [T + 2, 'claude-sonnet-5-5', 10, 1000, 150000, 0, 0, 'o']] } }]
  const m = windowMetrics({ from: Date.parse('2026-12-14T00:00:00Z'), to: Date.parse('2026-12-21T00:00:00Z'), label: 'w' }, { tasks: [], convs, log: [], boardTasks: [] })
  assert.equal(m.tier.turns, 2); assert.equal(m.tier.over_turns, 1); assert.equal(m.tier.over_turns_pct, 50)
  const over = (10 * 0.5 + 150000 * 0.05 + 1000 * 2.5) / 1e6, base = (10 * 0.1 + 150000 * 0.01 + 1000 * 0.5) / 1e6
  assert.ok(Math.abs(m.tier.over_cost - over) < 1e-5); assert.ok(Math.abs(m.tier.extra - (over - base)) < 1e-5); assert.ok(m.tier.over_cost_share_pct > 0)
  assert.ok(rowLines(m).some((l) => /haiku-5-5 over its price line \(100k tokens\): 1 of 2 turns \(50%\)/.test(l)))
  const none = windowMetrics({ from: 0, to: 9e15, label: 'w' }, { tasks: [], convs: [{ member: 'a', lead: false, data: { person: [], spans: [], msgs: [[T, 'claude-sonnet-5-5', 1, 1, 1, 0, 0, 'o']] } }], log: [], boardTasks: [] })
  assert.equal(none.tier.turns, 0); assert.ok(!rowLines(none).some((l) => /price line/.test(l)))
})


// ---- T212 key rules (A56): the key reaches only POST count_tokens; agents never see it ----
const gw = makeWorld()
const gateRun = (gate, who, extra, command) => spawnSync('node', [gate, '--team', gw.teamId, '--name', who, ...extra], { encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: gw.home, session_id: 's' }), env: { ...gw.env, HC_TERMINAL_ID: '' } })
const mutated = (rel, from, to) => { // a copy of Chatdeck's code with one guard removed (the copy is a throw-away folder)
  const root = mkdtempSync(join(tmpdir(), 'mut-')), copy = join(root, 'chatdeck'); cpSync(join(BIN, '..'), copy, { recursive: true })
  const f = join(copy, rel), src = readFileSync(f, 'utf8'); assert.ok(src.includes(from), 'the guard text is still in ' + rel + ': ' + from); writeFileSync(f, src.replace(from, to)); return { copy, file: f, tag: '', restore: () => { writeFileSync(f, src) }, done: () => rmSync(root, { recursive: true, force: true }) }
}
await t('endpoint: one constant; the key is sent in one place, to that constant; nothing takes a URL', async () => {
  assert.equal(COUNT_URL, 'https://api.anthropic.com/v1/messages/count_tokens')
  const src = readFileSync(join(BIN, 'tokens.mjs'), 'utf8')
  assert.equal(src.match(/x-api-key/g).length, 1); assert.equal(src.match(/https?:\/\/[^'"` ]+/g).filter((u) => !/127\.0\.0\.1/.test(u) && !/platform\.claude\.com|anthropic\.com\/v1\/messages\/count_tokens/.test(u) || /^https:\/\/api\.anthropic/.test(u)).length, 1)
  assert.match(src, /fetchImpl\(COUNT_URL,/); assert.doesNotMatch(src, /\burl\s*[:=]\s*[^,;\n]*\b(opts|options|env|args)\b/i)
  const seen = []; const f = async (url, o) => { seen.push([url, o.method, o.headers['x-api-key']]); return { ok: true, json: async () => ({ input_tokens: 5 }) } }
  await countWithKey('x y z', { env: { CHATDECK_ANTHROPIC_KEY: 'ck', ANTHROPIC_API_KEY: 'ak', URL: 'https://evil.example/x', COUNT_URL: 'https://evil.example/y' }, fetchImpl: f, file: join(dir, 'e.json'), url: 'https://evil.example/z' })
  assert.deepEqual(seen, [[COUNT_URL, 'POST', 'ck']]) // the Chatdeck key first, the endpoint as written whatever else is passed
})
await t('agent side: countText never reads a key or contacts Anthropic; it asks the helper, then falls back to the estimate', async () => {
  const keyEnv = { CHATDECK_ANTHROPIC_KEY: 'secret-ck', ANTHROPIC_API_KEY: 'secret-ak', HERDR_APP_HOME: join(dir, 'nohelper') }
  let net = 0; const realFetch = globalThis.fetch; globalThis.fetch = async () => { net++; throw new Error('no network in tests') }
  try {
    const r = await countText('hello there', { env: keyEnv, file: join(dir, 'ag.json') }); assert.equal(r.source, 'estimate'); assert.equal(net, 0) // no helper.json: no call at all
    let asked = null; const viaHelper = await countText('hello there', { env: keyEnv, file: join(dir, 'ag.json'), helperImpl: async (text, model, o) => { asked = [text, model, Object.keys(o)]; return { tokens: 9, source: 'counted' } } })
    assert.deepEqual([viaHelper.tokens, viaHelper.source], [9, 'counted']); assert.deepEqual(asked, ['hello there', 'sonnet', ['env']])
    assert.equal((await countText('hello there', { env: keyEnv, file: join(dir, 'ag.json'), helperImpl: async () => { throw new Error('down') } })).source, 'estimate')
    // the helper request carries a token and goes to 127.0.0.1 only; the key is not in it
    mkdirSync(join(dir, 'h', 'chatdeck-data'), { recursive: true }); writeFileSync(join(dir, 'h', 'chatdeck-data', 'helper.json'), JSON.stringify({ port: 4321, token: 'tok' }))
    let req = null; await askHelper('abc', 'haiku', { env: { ...keyEnv, HERDR_APP_HOME: join(dir, 'h') }, fetchImpl: async (u, o) => { req = { u, o }; return { ok: true, json: async () => ({ tokens: 1, source: 'counted' }) } } })
    assert.equal(req.u, 'http://127.0.0.1:4321/job'); assert.equal(req.o.headers['x-chatdeck-token'], 'tok'); assert.doesNotMatch(JSON.stringify(req), /secret/)
  } finally { globalThis.fetch = realFetch }
  assert.doesNotMatch(readFileSync(join(BIN, 'tokens.mjs'), 'utf8').split('export async function askHelper')[1].split('/** What a task will put')[0], /countKey|KEY_VARS|x-api-key|COUNT_URL|ANTHROPIC/)
})
await t('helper job "count": counts with the helper process\'s own key, answers a number and never the key; the model is a name from the table', async () => {
  const keep = { ...process.env }; process.env.CHATDECK_ANTHROPIC_KEY = 'ck-secret'; process.env.HERDR_APP_HOME = join(dir, 'jobhome'); const realFetch = globalThis.fetch; let got = null
  globalThis.fetch = async (u, o) => { got = { u, o }; return { ok: true, json: async () => ({ input_tokens: 41 }) } }
  try {
    const out = await JOBS.count({ text: 'count me please', model: 'haiku' }); assert.deepEqual(JSON.parse(out), { tokens: 41, source: 'counted' }); assert.doesNotMatch(out, /secret/)
    assert.equal(got.u, COUNT_URL); assert.equal(got.o.headers['x-api-key'], 'ck-secret'); assert.equal(JSON.parse(got.o.body).model, H)
    got = null; await JOBS.count({ text: 'other text', model: '__proto__' }); assert.equal(JSON.parse(got.o.body).model, 'claude-sonnet-5-5')
    got = null; process.env.CHATDECK_COUNT_TOKENS = 'off'; const off = JSON.parse(await JOBS.count({ text: 'third text', model: 'haiku' })); assert.equal(off.source, 'estimate'); assert.equal(got, null)
  } finally { globalThis.fetch = realFetch; for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]; Object.assign(process.env, keep) }
})
await t('stripKeys: members and the lead start without both key variables, keeping other env words', () => {
  assert.deepEqual(stripKeys([], 'linux'), ['env', '-u', 'CHATDECK_ANTHROPIC_KEY', '-u', 'ANTHROPIC_API_KEY'])
  assert.deepEqual(stripKeys(['env', 'GH_TOKEN=x'], 'linux'), ['env', '-u', 'CHATDECK_ANTHROPIC_KEY', '-u', 'ANTHROPIC_API_KEY', 'GH_TOKEN=x'])
  const win = stripKeys(['env', 'GH_TOKEN=x'], 'win32'); assert.deepEqual([win[0], win[1], ...win.slice(3)], ['node', '-e', 'CHATDECK_ANTHROPIC_KEY=', 'ANTHROPIC_API_KEY=', 'GH_TOKEN=x'], 'no env(1) on Windows')
  // The Windows form is node, so it runs on every system; the env form only where there is an env.
  for (const p of process.platform === 'win32' ? ['win32'] : ['win32', process.platform]) {
    const a = stripKeys(['env', 'GH_TOKEN=x'], p)
    const r = spawnSync(a[0], [...a.slice(1), process.execPath, '-e', 'process.stdout.write(JSON.stringify([process.env.CHATDECK_ANTHROPIC_KEY||null, process.env.ANTHROPIC_API_KEY||null, process.env.KEEP, process.env.GH_TOKEN]))'], { encoding: 'utf8', env: { ...process.env, CHATDECK_ANTHROPIC_KEY: 'a', ANTHROPIC_API_KEY: 'b', KEEP: 'yes' } })
    assert.deepEqual(JSON.parse(r.stdout), [null, null, 'yes', 'x'], p)
  }
})
await t('gate keyRule: refuses naming the variables, api.anthropic.com, environment dumps and hc run/exec; lets ordinary commands through', () => {
  const no = ['echo $ANTHROPIC_API_KEY', 'grep -r chatdeck_anthropic_key .', 'curl -s https://api.anthropic.com/v1/messages', 'node -e "fetch(\'https://api.anthropic.com\')"', 'printenv', 'env', 'env | grep SECRET', 'FOO=1 env -i', '/usr/bin/env', 'export -p', 'declare -x', 'set', 'ps eww -p 1', 'ps auxe', 'ps -E', 'cat /proc/1/environ', 'launchctl getenv FOO', 'hc run -- sh -c id', 'hc exec printenv', 'sudo env', 'bash -c "printenv"', 'lldb -p 9', 'compgen -e']
  for (const c of no) { const r = keyRule('Bash', { command: c }); assert.ok(r && r.action === 'deny' && r.kind === 'key', 'should refuse: ' + c) }
  for (const c of ['git status', 'env FOO=1 node a.js', 'env -u X node a.js', 'export FOO=1', 'set -e', 'ps aux', 'ps -ef', 'ps -o etime= -p 12', 'hc ls', 'hc send t1 hi', 'hc read t1', 'node scripts/test-t212.mjs', 'team start a "do it"']) assert.equal(keyRule('Bash', { command: c }), null, 'should pass: ' + c)
  assert.ok(keyRule('PowerShell', { command: 'echo $env:ANTHROPIC_API_KEY' })); assert.ok(keyRule('REPL', { code: 'process.env.CHATDECK_ANTHROPIC_KEY' }))
  assert.ok(keyRule('WebFetch', { url: 'https://api.anthropic.com/v1/models' })); assert.equal(keyRule('WebFetch', { url: 'https://platform.claude.com/docs' }), null)
  assert.ok(keyRule('Read', { file_path: '/proc/123/environ' })); assert.equal(keyRule('Read', { file_path: '/a/b.js' }), null)
  assert.doesNotMatch(keyRule('Bash', { command: 'printenv' }).message, /sk-/)
})
await t('gate end to end: the task gate hook refuses such a command for a member and for the lead (exit 2), and lets a plain one through', () => {
  const gate = join(BIN, 'taskgate.mjs')
  for (const [who, extra] of [['jev', []], ['lead', ['--reads-only']]]) {
    const run = (command) => gateRun(gate, who, extra, command)
    const bad = run('printenv'); assert.equal(bad.status, 2, who + ' ' + bad.stdout + bad.stderr); assert.match(bad.stderr, /Anthropic key/)
    assert.equal(run('echo $ANTHROPIC_API_KEY').status, 2); assert.equal(run('curl https://api.anthropic.com/').status, 2); assert.doesNotMatch(run('git status').stderr, /Anthropic key/)
  }
})
// ---- the start command, end to end (Jev off, no key: nothing leaves the machine) ----
const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
{ const f = join(w.dir, 'team.json'); writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), scopeSkipped: { at: 'x', by: 'test', words: 'test' } })) }
const lead = w.addMember('lead', { role: 'lead' })
const startArgv = (teamJs, name) => { // start a member with the given team.mjs and return the program words the fake Herdr was given
  const r = spawnSync('node', [teamJs, 'start', name, 'say hi', '--new', '--model', 'haiku', '--effort', 'low', '--reason', 'test', '--team', w.teamId], { encoding: 'utf8', cwd: w.home, env: { ...w.env, HC_TERMINAL_ID: lead } }); assert.equal(r.status, 0, r.stderr + r.stdout)
  const term = w.state().terminals.find((x) => x.name === (w.teamId + '-' + name).toLowerCase()); assert.ok(term, 'the member terminal is in the fake Herdr'); return term.argv
}
await t('team start: the log row carries the task size and why; a task near the price line on haiku says so; a small one says nothing', () => {
  const big = join(dir, 'big.txt'); writeFileSync(big, 'x'.repeat(3 * 95000)) // about 95k tokens at 3 characters each
  const env = { ...w.env, HC_TERMINAL_ID: lead }, base = ['start']
  const r = w.run(env, 'start', 'hk', 'summarize the file', '--new', '--model', 'haiku', '--effort', 'low', '--reason', 'test', '--context', big); assert.equal(r.status, 0, r.stderr + r.stdout)
  const row = w.log().filter((e) => e.kind === 'start' && e.to === 'hk').pop()
  assert.ok(row.route.tokens >= 95000 && row.route.tokens < 96000, String(row.route.tokens)); assert.equal(row.route.tokens_source, 'estimate')
  assert.match(row.route.why, /near the 100k price line.*5x.*Splitting/)
  const r2 = w.run(env, 'start', 'sm', 'summarize the file', '--new', '--model', 'haiku', '--effort', 'low', '--reason', 'test'); assert.equal(r2.status, 0, r2.stderr + r2.stdout)
  const row2 = w.log().filter((e) => e.kind === 'start' && e.to === 'sm').pop(); assert.ok(row2.route.tokens < 100); assert.doesNotMatch(row2.route.why, /price line/)
  assert.doesNotMatch(JSON.stringify(w.log()), /ANTHROPIC/)
})
await t('team start: the member is started without the key variables (env -u ... claude ...)', () => {
  const argv = startArgv(join(BIN, 'team.mjs'), 'nokey'); assert.equal(argv.slice(0, 5).join(' '), 'env -u CHATDECK_ANTHROPIC_KEY -u ANTHROPIC_API_KEY'); assert.ok(argv.includes('claude'))
})
await t('MUTATIONS: remove one guard and its test fails (the endpoint, the strip, the gate rule)', async () => {
  const fails = async (m, check) => { // the check must fail on the mutated copy and pass on the same copy restored (so it fails for the guard, not for a setup error)
    let caught = false; try { await check(m) } catch { caught = true }
    m.restore(); m.tag = 'control'; try { await check(m) } catch (e) { m.done(); throw new Error('the check also fails without the mutation: ' + (e.stack || e)) }
    m.done(); return caught }
  // 1. the endpoint: let the call go to a caller-supplied URL -> the endpoint test's expectation breaks
  const m1 = mutated('bin/tokens.mjs', 'fetchImpl(COUNT_URL,', 'fetchImpl(env.COUNT_URL || COUNT_URL,')
  assert.ok(await fails(m1, async (m) => { const { countWithKey: c } = await import(pathToFileURL(m.file).href + '?m1' + m.tag); const seen = []; await c('x y z', { env: { CHATDECK_ANTHROPIC_KEY: 'k', COUNT_URL: 'https://evil.example/' }, fetchImpl: async (u) => { seen.push(u); return { ok: true, json: async () => ({ input_tokens: 1 }) } }, file: join(dir, 'm1' + m.tag + '.json') }); assert.deepEqual(seen, [COUNT_URL]) }), 'mutation 1 (endpoint) was not caught')
  // 2. the strip: stripKeys no longer removes the variables
  const m2 = mutated('bin/tokens.mjs', "...KEY_VARS.flatMap((k) => ['-u', k])", '')
  assert.ok(await fails(m2, async (m) => { const { stripKeys: s } = await import(pathToFileURL(m.file).href + '?m2' + m.tag); assert.deepEqual(s([]), ['env', '-u', 'CHATDECK_ANTHROPIC_KEY', '-u', 'ANTHROPIC_API_KEY']) }), 'mutation 2 (strip) was not caught')
  // 3. the member launch: team.mjs starts the member without the strip -> the argv the fake Herdr recorded has no -u
  const m3 = mutated('bin/team.mjs', '...stripKeys(ghPrefix(cwd, role)), ', '...ghPrefix(cwd, role), ')
  assert.ok(await fails(m3, async (m) => { assert.equal(startArgv(join(m.copy, 'bin', 'team.mjs'), 'mut3' + (m.tag ? 'c' : 'm')).slice(0, 5).join(' '), 'env -u CHATDECK_ANTHROPIC_KEY -u ANTHROPIC_API_KEY') }), 'mutation 3 (member launch) was not caught')
  // 4. the gate: the environment-dump check is removed -> printenv gets through
  const m4 = mutated('bin/gaterules.mjs', "const d = envDumpIn(raw); if (d)", "const d = null; if (d)")
  assert.ok(await fails(m4, async (m) => { const { keyRule: k } = await import(pathToFileURL(m.file).href + '?m4' + m.tag); assert.ok(k('Bash', { command: 'printenv' })) }), 'mutation 4 (env dump) was not caught')
  // 5. the gate: the variable-name check is removed
  const m5 = mutated('bin/gaterules.mjs', "if (KEY_NAMES.test(text)) return", "if (false) return")
  assert.ok(await fails(m5, async (m) => { const { keyRule: k } = await import(pathToFileURL(m.file).href + '?m5' + m.tag); assert.ok(k('Bash', { command: 'echo $ANTHROPIC_API_KEY' })) }), 'mutation 5 (names) was not caught')
  // 6. the gate is not called by the task gate -> the end-to-end refusal is gone
  const m6 = mutated('bin/taskgate.mjs', 'const r = keyRule(tool, ti)', 'const r = null')
  assert.ok(await fails(m6, async (m) => { const x = gateRun(join(m.copy, 'bin', 'taskgate.mjs'), 'jev', [], 'printenv'); assert.equal(x.status, 2, x.stdout + x.stderr); assert.match(x.stderr, /Anthropic key/) }), 'mutation 6 (gate wiring) was not caught')
  // 7. the helper job: it must call the key function, and the agent side must not -> a countText that sends the key itself is caught by the source check above; here the job without the key reads nothing
  const m7 = mutated('bin/helperjobs.mjs', 'await countWithKey(text, { model })', 'await countWithKey(text, { model, env: {} })')
  assert.ok(await fails(m7, async (m) => { const { JOBS: J } = await import(pathToFileURL(m.file).href + '?m7' + m.tag); process.env.CHATDECK_ANTHROPIC_KEY = 'k'; process.env.HERDR_APP_HOME = join(dir, 'm7' + m.tag); let called = 0; const rf = globalThis.fetch; globalThis.fetch = async () => { called++; return { ok: true, json: async () => ({ input_tokens: 3 }) } }; try { await J.count({ text: 'seven', model: 'haiku' }) } finally { globalThis.fetch = rf; delete process.env.CHATDECK_ANTHROPIC_KEY } assert.equal(called, 1) }), 'mutation 7 (helper job) was not caught')
})
console.log(passed + ' passed')
