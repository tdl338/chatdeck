#!/usr/bin/env node
// team selftest: checks the team machinery on a throwaway team, then removes it.
// Members are plain terminals (no model, no cost); their conversations are synthetic files; every check runs the
// real team.mjs, taskgate.mjs and watchdog.mjs. --live adds one real Haiku member (a few cents) to check tool kits
// and reporting end to end. --keep leaves the team and terminals in place for a look.
//   node selftest.mjs [--live [--cwd <trusted folder>]] [--keep] [--json]
import { spawnSync, spawn } from 'node:child_process'
import { writeFileSync, mkdirSync, rmSync, readFileSync, existsSync, chmodSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { HOME, ROOT, SESSIONS, hc, hcJson, readJson, writeJson, sweepSelftestLeaks } from './teamkit.mjs'

const argv = process.argv.slice(2)
const LIVE = argv.includes('--live'), KEEP = argv.includes('--keep'), JSONOUT = argv.includes('--json')
// The live member works in a folder Claude Code already trusts (a new one stops at the trust prompt): --cwd, else here.
const LIVE_CWD = argv.includes('--cwd') ? argv[argv.indexOf('--cwd') + 1] : process.cwd()
const BIN = join(HOME, 'mods', 'chatdeck', 'bin')
const TEAMJS = join(BIN, 'team.mjs'), GATE = join(BIN, 'taskgate.mjs'), WATCH = join(BIN, 'watchdog.mjs')
const id = 'selftest-' + Date.now().toString(36).slice(-5)
const dir = join(ROOT, id)
const work = join(tmpdir(), 'chatdeck-' + id)
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const terms = {}, bridges = []
const results = []

const base = { ...process.env, CHATDECK_TEAM: id, CHATDECK_NO_WATCHDOG: '1', CHATDECK_JEV: 'off', CHATDECK_SELFTEST: '1' }
// team.mjs as a member (its terminal), or as the person (no terminal)
function team(as, args) {
  const r = spawnSync('node', [TEAMJS, ...args], { encoding: 'utf8', env: { ...base, HC_TERMINAL_ID: as ? terms[as] : '' } })
  let json = null; try { json = JSON.parse(r.stdout) } catch {}
  return { code: r.status, out: r.stdout || '', err: r.stderr || '', json }
}
function gate(as, input) {
  const f = join(work, 'hook-' + Date.now() + '.json'); writeFileSync(f, JSON.stringify(input))
  const r = spawnSync('node', [GATE, '--team', id, '--name', as], { encoding: 'utf8', input: readFileSync(f), env: { ...base, HC_TERMINAL_ID: terms[as] } })
  return { code: r.status, err: r.stderr || '' }
}
function watchOnce() { return spawnSync('node', [WATCH, '--team', id, '--once'], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: '' } }).stdout || '' }
const log = () => { try { return readFileSync(join(dir, 'log.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch { return [] } }
const file = (name, d) => readJson(join(dir, name), d)
function check(name, fn) {
  const t0 = Date.now()
  let ok = false, detail = ''
  try { const r = fn(); ok = r === true || (r && r.ok === true); detail = r && r.detail ? r.detail : '' } catch (e) { detail = String(e && e.message || e).slice(0, 300) }
  results.push({ name, ok, ms: Date.now() - t0, detail })
  if (!JSONOUT) process.stdout.write((ok ? '  pass  ' : '  FAIL  ') + name + (detail && !ok ? '\n        ' + detail : '') + '\n')
}
const expect = (cond, detail) => ({ ok: !!cond, detail: cond ? '' : detail })
function dummy(name, role) {
  const r = hc(['run', '--bg', '--no-notify', '--name', (id + '-' + name).slice(0, 32), '--label', 'team=' + id, '--label', 'chatdeck.name=' + name, '--label', 'role=' + role, '--label', 'chatdeck.gate=1', '--json', '--', 'node', '-e', 'setInterval(()=>{},1e9)'])
  terms[name] = JSON.parse(r.stdout).address
}
function bridge(name, data) { const p = join(SESSIONS, terms[name] + '.json'); writeFileSync(p, JSON.stringify(data)); bridges.push(p) }
function transcript(name, lines) { const p = join(work, name + '.jsonl'); writeFileSync(p, lines.map((l) => JSON.stringify(l)).join('\n') + '\n'); return p }

// Runs once, from the finally below. A run killed outright (a signal cannot reach it while its checks run) skips this:
// the next self-test, or the watchdog, sweeps its leftovers after an hour (sweepSelftestLeaks in teamkit.mjs).
let cleaned = false
function cleanup() {
  if (cleaned) return
  cleaned = true
  if (KEEP) { process.stdout.write('Kept: team ' + id + ', terminals ' + Object.values(terms).join(' ') + ', files ' + work + '\n'); return }
  for (const a of Object.values(terms)) hc(['kill', a])
  for (const p of bridges) rmSync(p, { force: true })
  rmSync(dir, { recursive: true, force: true })
  rmSync(work, { recursive: true, force: true })
}

if (!JSONOUT) process.stdout.write('Chatdeck self-test on a throwaway team (' + id + ')\n')
// Leftovers of earlier self-tests that died before their cleanup (over an hour old, so never one running now).
for (const s of sweepSelftestLeaks()) process.stdout.write('Removed the leftover self-test team ' + s.team + ' (' + s.ageMin + ' min old)\n')
mkdirSync(work, { recursive: true }); mkdirSync(dir, { recursive: true })
writeJson(join(dir, 'team.json'), { id, name: 'Self-test', goal: 'check the team machinery', cwd: work, started: new Date().toISOString(), selftest: true })
try {
  for (const [n, r] of [['lead', 'lead'], ['engine', 'implementer'], ['verifier', 'tester'], ['docs', 'writer']]) dummy(n, r)
  sleep(800)

  check('requests between members: --expect opens one, --re answers it straight back', () => {
    const q = team('engine', ['send', 'verifier', 'Which seed failed?', '--expect', '--direct'])
    const rid = q.json && q.json.request
    const a = team('verifier', ['send', 'engine', 'Seed 4242.', '--re', rid || 'R1'])
    const req = file('requests.json', []).find((x) => x.id === rid)
    const ans = log().find((e) => e.from === 'verifier' && e.re === rid)
    return expect(rid && req && req.status !== 'open' && ans && ans.route.choice === 'direct', 'request ' + rid + ' ' + (req && req.status) + '; answer route ' + (ans && ans.route.choice) + ' ' + a.err)
  })

  check('team forward passes a message on unchanged', () => {
    team('engine', ['report', 'Which parser should I use?'])
    const f = team('lead', ['forward', 'verifier', '--from', 'engine', 'for you'])
    const e = log().find((x) => x.from === 'lead' && x.to === 'verifier' && x.forwarded === 'engine')
    return expect(e && /Which parser should I use\?/.test(e.text), 'forwarded: ' + (f.err || f.out).slice(0, 200))
  })

  check('team decided records a decision and tells the lead with an FYI', () => {
    team('verifier', ['decided', 'Use parser v2'])
    const d = file('decisions.json', [])
    const fyi = file('fyi.json', []).find((x) => x.to === 'lead' && /Use parser v2/.test(x.text))
    return expect(d.length === 1 && d[0].id === 'D1' && fyi, 'decisions ' + d.length + ', fyi ' + !!fyi)
  })

  check('task done reports to the lead, is held while the lead is idle, and names the next task', () => {
    team(null, ['task', 'add', 'Parse the files', '--for', 'engine'])
    team(null, ['task', 'add', 'Write the parser tests', '--for', 'engine'])
    team('engine', ['task', 'take', 'T1'])
    const d = team('engine', ['task', 'done', 'T1', 'Parsed 40 files; docs/parse.md'])
    const held = file('held-reports.json', [])
    return expect(d.json && /held/.test(d.json.reported || '') && /^T2 /.test(d.json.next || '') && held.length === 1, 'reported ' + (d.json && d.json.reported) + ', next ' + (d.json && d.json.next) + ', held ' + held.length)
  })

  check('an urgent report goes at once and takes the held ones with it', () => {
    const r = team('engine', ['report', 'Blocked: the build fails on Windows'])
    return expect(r.json && r.json.sent === 'direct' && file('held-reports.json', []).length === 0, 'sent ' + (r.json && r.json.sent) + ', still held ' + file('held-reports.json', []).length)
  })

  check('report --now skips the hold', () => {
    const r = team('engine', ['report', 'Deployed to staging.', '--now'])
    return expect(r.json && r.json.sent === 'direct', 'sent ' + (r.json && r.json.sent))
  })

  check('the watchdog delivers held reports when nobody else has work in progress', () => {
    team('docs', ['report', 'Guide updated; docs/guide.md'])
    const before = file('held-reports.json', []).length
    const out = watchOnce()
    return expect(before === 1 && file('held-reports.json', []).length === 0 && /delivered 1 held report/.test(out), 'held before ' + before + ', watchdog: ' + out.trim().slice(-200))
  })

  check('the board stops a member without a task and asks the lead for one', () => {
    const g = gate('docs', { tool_name: 'Edit', tool_input: { file_path: join(work, 'x.md') }, session_id: 's-docs', tool_use_id: 'toolu_1' })
    const asked = log().find((e) => e.from === 'docs' && e.to === 'lead' && /needs a task/.test(e.text || ''))
    return expect(g.code === 2 && asked, 'exit ' + g.code + ', asked lead ' + !!asked + ' ' + g.err.slice(0, 200))
  })

  check('work the person gives a member directly is allowed and recorded on the board', () => {
    const tp = transcript('verifier', [{ type: 'user', uuid: 'u1', timestamp: new Date().toISOString(), message: { role: 'user', content: 'Please re-run the oracle on seed 7.' } }])
    const g = gate('verifier', { tool_name: 'Bash', tool_input: { command: 'npm test' }, session_id: 's-ver', transcript_path: tp, tool_use_id: 'toolu_2' })
    const t = (file('board.json', { tasks: [] }).tasks || []).find((x) => x.owner === 'verifier' && /^From you:/.test(x.title) && x.status === 'doing')
    return expect(g.code === 0 && t, 'exit ' + g.code + ', task ' + !!t + ' ' + g.err.slice(0, 200))
  })

  check('a team command whose quoted message contains ; or && is allowed without a task', () => {
    const g = gate('docs', { tool_name: 'Bash', tool_input: { command: 'team send verifier "Go ahead; tree is yours && thanks" --re R9' }, session_id: 's-docs2', tool_use_id: 'toolu_q' })
    const g2 = gate('docs', { tool_name: 'Bash', tool_input: { command: 'team send verifier "hi"; rm -rf build' }, session_id: 's-docs2', tool_use_id: 'toolu_r' })
    return expect(g.code === 0 && g2.code === 2, 'quoted: ' + g.code + ', real second command: ' + g2.code)
  })

  check('a member with no task may write and look through its Claude Code memory without asking the lead', () => {
    const mem = join(work, '.claude', 'projects', '-proj', 'memory')
    const asksBefore = log().filter((e) => e.from === 'docs' && /needs a task/.test(e.text || '')).length
    const w = gate('docs', { tool_name: 'Write', tool_input: { file_path: join(mem, 'project_notes.md'), content: 'x' }, session_id: 's-mem', tool_use_id: 'toolu_m1' })
    const ls = gate('docs', { tool_name: 'Bash', tool_input: { command: 'M=' + mem + '; ls $M | head -5 && cat "$M/MEMORY.md"' }, session_id: 's-mem', tool_use_id: 'toolu_m2' })
    const mixed = gate('docs', { tool_name: 'Bash', tool_input: { command: 'cat ' + mem + '/MEMORY.md; rm -rf build' }, session_id: 's-mem', tool_use_id: 'toolu_m3' })
    const redirect = gate('docs', { tool_name: 'Bash', tool_input: { command: 'echo hi > ' + mem + '/x.md' }, session_id: 's-mem', tool_use_id: 'toolu_m4' })
    const asksAfter = log().filter((e) => e.from === 'docs' && /needs a task/.test(e.text || '')).length
    return expect(w.code === 0 && ls.code === 0 && mixed.code === 2 && redirect.code === 2 && asksAfter === asksBefore,
      'write ' + w.code + ', ls ' + ls.code + ', with rm ' + mixed.code + ', redirect ' + redirect.code + ', lead asked ' + (asksAfter - asksBefore) + ' more time(s) ' + (w.err + ls.err).slice(0, 200))
  })

  check('a watchdog whose team folder was removed stops at once and does not bring the folder back', () => {
    const gone = 'selftest-gone-' + Date.now().toString(36).slice(-4)
    const t0 = Date.now()
    const r = spawnSync('node', [WATCH, '--team', gone, '--child'], { encoding: 'utf8', timeout: 15000, env: { ...process.env, HC_TERMINAL_ID: '' } })
    const back = existsSync(join(ROOT, gone))
    return expect(r.status === 0 && Date.now() - t0 < 10000 && !back, 'exit ' + r.status + ' after ' + (Date.now() - t0) + ' ms, folder back ' + back + ' ' + (r.stderr || '').slice(0, 200))
  })

  check('one watchdog watches several teams in a round, and leaves a removed team folder removed', () => {
    const second = id + '-b', gone = id + '-gone'
    const d2 = join(ROOT, second); mkdirSync(d2, { recursive: true }); writeFileSync(join(d2, 'team.json'), JSON.stringify({ name: second }))
    const r = spawnSync('node', [WATCH, '--all', '--once', '--teams', [id, second, gone].join(',')], { encoding: 'utf8', timeout: 60000, env: { ...process.env, HC_TERMINAL_ID: '' } })
    const both = new RegExp('teams ' + id + ', ' + second).test(r.stdout || '')
    const stateB = existsSync(join(d2, 'watch-state.json'))
    const back = existsSync(join(ROOT, gone))
    rmSync(d2, { recursive: true, force: true })
    return expect(r.status === 0 && both && stateB && !back, 'exit ' + r.status + ', saw ' + (r.stdout || '').split('\n')[0] + ', second watched ' + stateB + ', removed folder back ' + back + ' ' + (r.stderr || '').slice(0, 200))
  })

  check('the hook client answers exactly like the gate script, through the helper and without it', () => {
    if (process.platform === 'win32' || spawnSync('bash', ['-c', 'true']).status !== 0) return true
    // A helper for this check, unless one is running already (then it's used).
    const info = readJson(join(HOME, 'chatdeck-data', 'helper.json'), {})
    let alive = false
    try { alive = Boolean(info.pid && process.kill(info.pid, 0)) } catch {}
    const started = alive ? null : spawn('node', [join(BIN, 'helper.mjs')], { stdio: 'ignore' })
    if (started) sleep(2500)
    const client = (as, input, extra = {}) => {
      const r = spawnSync('bash', [join(BIN, 'chatdeck-hook'), 'gate', '--team', id, '--name', as], { input: JSON.stringify(input), encoding: 'utf8', env: { ...base, HC_TERMINAL_ID: terms[as], ...extra } })
      return { code: r.status, err: r.stderr || '', out: r.stdout || '' }
    }
    const norm = (r) => JSON.stringify([r.code, r.out, r.err.replace(/\d{1,2}:\d{2}:\d{2}(\s?[AP]M)?/g, 't')])
    const cases = [
      ['docs', { tool_name: 'Edit', tool_input: { file_path: join(work, 'x.md') }, session_id: 's-docs', tool_use_id: 'toolu_c1' }],
      ['docs', { tool_name: 'Write', tool_input: { file_path: join(work, '.claude', 'settings.local.json'), content: '{}' }, session_id: 's-docs', tool_use_id: 'toolu_c2' }],
      ['docs', { tool_name: 'Write', tool_input: { file_path: join(work, '.claude', 'projects', 'p', 'memory', 'n.md'), content: 'x' }, session_id: 's-docs', tool_use_id: 'toolu_c3' }],
    ]
    const bad = []
    for (const [as, input] of cases) {
      const g = gate(as, input), viaHelper = client(as, input), without = client(as, input, { CHATDECK_NO_HELPER: '1' })
      const want = norm({ code: g.code, out: '', err: g.err })
      if (norm(viaHelper) !== want || norm(without) !== want) bad.push(input.tool_name + ': script ' + g.code + ', helper ' + viaHelper.code + ', without ' + without.code + ' ' + viaHelper.err.slice(0, 80))
    }
    if (started) started.kill()
    return expect(!bad.length, bad.join(' | '))
  })

  check('re-reading a large file whole is refused once; reads inside scripts are left alone', () => {
    const big = join(work, 'big.txt'); writeFileSync(big, 'x'.repeat(60 * 1024))
    const read = (idTool) => gate('verifier', { tool_name: 'Read', tool_input: { file_path: big }, session_id: 's-ver', tool_use_id: idTool }).code
    const r = [read('toolu_a'), read('toolu_b'), read('toolu_c'), read('repl_a'), read('repl_b')]
    return expect(r.join(',') === '0,2,0,0,0', 'exit codes ' + r.join(','))
  })

  check('a held command that fails tells the member who held it', () => {
    team('engine', ['send', 'ghost', 'hello', '--after-reset'])
    const holds = file('holds.json', [])
    for (const h of holds) h.after = new Date(Date.now() - 60000).toISOString()
    writeJson(join(dir, 'holds.json'), holds)
    const out = watchOnce()
    const h = file('holds.json', [])[0]
    return expect(h && h.status === 'failed' && /which failed/.test(out), 'hold ' + (h && h.status) + ', watchdog: ' + out.trim().slice(-200))
  })

  check('a member stopped on a usage limit is noticed and told to carry on after the reset', () => {
    const tp = transcript('engine-limit', [{ type: 'assistant', isApiErrorMessage: true, message: { model: '<synthetic>', content: [{ type: 'text', text: "You've hit your usage limit · resets 3pm" }] } }])
    bridge('engine', { session_id: 's-eng', transcript_path: tp })
    watchOnce()
    const noticed = !!(readJson(join(dir, 'watch-state.json'), {}).limitStopped || {}).engine
    const S = readJson(join(dir, 'watch-state.json'), {}); S.limitStopped.engine.until = new Date(Date.now() - 60000).toISOString(); writeJson(join(dir, 'watch-state.json'), S)
    const out = watchOnce()
    return expect(noticed && /told it to carry on/.test(out), 'noticed ' + noticed + ', watchdog: ' + out.trim().slice(-200))
  })

  check('a member that finished a task with a large context is compacted once', () => {
    team(null, ['task', 'add', 'Write the guide', '--for', 'docs'])
    const tid = (file('board.json', { tasks: [] }).tasks || []).find((x) => x.owner === 'docs').id
    team('docs', ['task', 'take', tid]); team('docs', ['task', 'done', tid, 'Wrote docs/guide.md'])
    bridge('docs', { session_id: 's-docs', context_window: { current_usage: { input_tokens: 0, cache_read_input_tokens: 180000, cache_creation_input_tokens: 0 } } })
    const S = readJson(join(dir, 'watch-state.json'), {}); S.members = S.members || {}; S.members.docs = { ...(S.members.docs || {}), state: 'idle', since: Date.now() - 5 * 60000 }; writeJson(join(dir, 'watch-state.json'), S)
    const first = watchOnce(), second = watchOnce()
    return expect(/docs: compacted after its task/.test(first) && !/docs: compacted/.test(second), 'first: ' + first.trim().slice(-160) + ' | second: ' + second.trim().slice(-160))
  })

  check('tool kits: parsing, adding and refusing unknown parts', () => {
    const a = team(null, ['tools', 'ghost', 'lean+agents']), b = team(null, ['tools', 'ghost', '+artifacts']), c = team(null, ['tools', 'ghost', '+telepathy'])
    return expect(a.json && a.json.kit === 'lean+agents' && b.json && b.json.kit === 'lean+agents+artifacts' && c.code !== 0 && /unknown tool kit part/.test(c.err + c.out), 'got ' + [a.json && a.json.kit, b.json && b.json.kit, c.code].join(', '))
  })

  // A known MCP server list, so no check runs `claude mcp list`.
  writeJson(join(dir, 'mcp-servers.json'), { at: new Date().toISOString(), servers: [
    { id: 'claude-in-chrome', name: 'Claude in Chrome', kind: 'builtin', status: 'built into Claude Code' },
    { id: 'Fireflies', name: 'claude.ai Fireflies', kind: 'connector', url: 'https://api.fireflies.ai/mcp', status: 'Connected' },
    { id: 'Acme_Ops', name: 'claude.ai Acme Ops', kind: 'connector', url: 'https://ops.example/mcp', status: 'Connected' },
    { id: 'app-stack', name: 'app-stack', kind: 'server', status: 'Connected' },
  ] })

  check('tool kits: MCP servers one by one (mcp:<id>), every server (mcp), and none (-mcp)', () => {
    const k = (spec) => { const r = team(null, ['tools', 'ghost2', spec]); return r.json ? r.json.kit : 'error: ' + (r.err + r.out).trim().slice(0, 120) }
    const steps = [
      [k('lean+artifacts'), 'lean+artifacts'],
      [k('+mcp:fireflies,mcp:claude.ai_acme_ops'), 'lean+artifacts+mcp:Fireflies+mcp:Acme_Ops'],
      [k('+mcp:app-stack'), 'lean+artifacts+mcp:Fireflies+mcp:Acme_Ops+mcp:app-stack'],
      [k('-mcp:acme_ops'), 'lean+artifacts+mcp:Fireflies+mcp:app-stack'],
      [k('+mcp'), 'lean+artifacts+mcp'],
      [k('-mcp'), 'lean+artifacts'],
    ]
    const bad = team(null, ['tools', 'ghost2', '+mcp:nosuchserver'])
    const off = steps.filter(([got, want]) => got !== want)
    return expect(!off.length && bad.code !== 0 && /unknown MCP server/.test(bad.err + bad.out), 'got ' + off.map(([g, w]) => g + ' (want ' + w + ')').join('; ') + ', unknown: ' + bad.code)
  })

  check('a member adds a task for itself (in its Doing, FYI to the lead) but not for others', () => {
    const own = team('verifier', ['task', 'add', 'Add a regression test for seed 4242'])
    const other = team('verifier', ['task', 'add', 'Fix the parser', '--for', 'engine'])
    const t = own.json && (file('board.json', { tasks: [] }).tasks || []).find((x) => x.id === own.json.id)
    const fyi = file('fyi.json', []).find((x) => x.to === 'lead' && x.text.includes(own.json && own.json.id) && /for itself/.test(x.text))
    return expect(t && t.owner === 'verifier' && t.status === 'doing' && fyi && other.code !== 0 && /only for itself/.test(other.err + other.out), 'task ' + JSON.stringify(t && { owner: t.owner, status: t.status }) + ', fyi ' + !!fyi + ', other ' + other.code)
  })

  check('team cost reads a conversation and prices it', () => {
    const tp = transcript('cost', [
      { type: 'user', message: { role: 'user', content: 'Add a cache.' }, timestamp: new Date().toISOString() },
      { type: 'assistant', timestamp: new Date().toISOString(), message: { id: 'msg_1', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Done.' }], usage: { input_tokens: 10, cache_read_input_tokens: 20000, cache_creation_input_tokens: 1000, cache_creation: { ephemeral_1h_input_tokens: 1000 }, output_tokens: 500 } } },
      { type: 'assistant', timestamp: new Date().toISOString(), message: { id: 'msg_2', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Also tested.' }], usage: { input_tokens: 10, cache_read_input_tokens: 21000, cache_creation_input_tokens: 200, cache_creation: { ephemeral_1h_input_tokens: 200 }, output_tokens: 300 } } },
    ])
    const r = team(null, ['cost', '--session', tp, '--json'])
    const row = r.json && r.json.rows[0]
    // 2 steps; cost = reads (41k x $0.20) + writes (1.2k x $8) + output (800 x $20) + input (20 x $4), per million
    const want = (41000 * 0.2 + 1200 * 8 + 800 * 20 + 20 * 4) / 1e6
    return expect(row && row.calls === 2 && Math.abs(row.costTotal - want) < 1e-6, 'row ' + JSON.stringify(row && { calls: row.calls, cost: row.costTotal, want }) + ' ' + r.err.slice(0, 200))
  })

  check('team task order sets the order team task next follows', () => {
    const a = team(null, ['task', 'add', 'Order A']).json, b = team(null, ['task', 'add', 'Order B']).json, c = team(null, ['task', 'add', 'Order C']).json
    const o = team('lead', ['task', 'order', c.id, a.id])
    const n = team('docs', ['task', 'next']).json
    for (const x of [a, b, c]) if (x.id !== (n && n.id)) team(null, ['task', 'remove', x.id])
    if (n && n.id) team('docs', ['task', 'done', n.id, 'ok'])
    return expect(o.json && o.json.order[0] === c.id && n && n.id === c.id, 'order ' + JSON.stringify(o.json || o.err) + ', next ' + (n && n.id))
  })

  check('team start --task starts a member with its board task in Doing (new or existing)', () => {
    const env = { ...base, CHATDECK_FAKE_MEMBER: '1', HC_TERMINAL_ID: '' }
    const run = (args) => { const r = spawnSync('node', [TEAMJS, ...args], { encoding: 'utf8', env }); let j = null; try { j = JSON.parse(r.stdout) } catch {} return { code: r.status, err: (r.stderr || '') + (r.stdout || ''), json: j } }
    const s1 = run(['start', 'probe1', 'Write the importer', '--task', 'Importer: CSV', '--model', 'haiku', '--effort', 'low'])
    if (s1.json && s1.json.address) terms.probe1 = s1.json.address
    const pre = team(null, ['task', 'add', 'Exporter: JSON']).json
    const s2 = run(['start', 'probe2', 'Write the exporter', '--task', pre.id, '--model', 'haiku', '--effort', 'low'])
    if (s2.json && s2.json.address) terms.probe2 = s2.json.address
    const tasks = file('board.json', { tasks: [] }).tasks
    const t1 = tasks.find((x) => x.title === 'Importer: CSV'), t2 = tasks.find((x) => x.id === pre.id)
    const dup = run(['start', 'probe1', 'again', '--model', 'haiku', '--effort', 'low'])
    return expect(t1 && t1.owner === 'probe1' && t1.status === 'doing' && t2.owner === 'probe2' && t2.status === 'doing' && dup.code !== 0,
      's1 ' + s1.err.slice(0, 160) + ' | s2 ' + s2.err.slice(0, 160) + ' | t1 ' + JSON.stringify(t1 && { o: t1.owner, s: t1.status }) + ' t2 ' + JSON.stringify(t2 && { o: t2.owner, s: t2.status }))
  })

  check('team start --worktree gives a member its own git worktree, kept out of git status', () => {
    const repo = join(work, 'repo'); mkdirSync(repo, { recursive: true })
    const g = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' })
    g('init', '-q'); writeFileSync(join(repo, 'a.txt'), 'a'); g('add', '.'); g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'one')
    const env = { ...base, CHATDECK_FAKE_MEMBER: '1', HC_TERMINAL_ID: '' }
    const r = spawnSync('node', [TEAMJS, 'start', 'wt', 'Change a.txt', '--worktree', '--cwd', repo, '--model', 'haiku', '--effort', 'low'], { encoding: 'utf8', env })
    let j = null; try { j = JSON.parse(r.stdout) } catch {}
    if (j && j.address) terms.wt = j.address
    const path = join(repo, '.claude', 'worktrees', 'wt')
    const term = j && hcJson(['get', j.address]); const cwd = term && (term.terminal || term).cwd
    const status = g('status', '--porcelain').stdout.trim()
    const listed = (file('worktrees.json', {}).wt || {}).path
    // The same folder can have two spellings: macOS's temp folder /var/… is a link to /private/var/…, and git (which
    // names the worktree) gives the resolved one. Compare them resolved.
    const same = (a, b) => { const r = (p) => { try { return realpathSync(p) } catch { return resolve(String(p)) } }; return r(a).replace(/\\/g, '/').toLowerCase() === r(b).replace(/\\/g, '/').toLowerCase() }
    return expect(j && existsSync(join(path, 'a.txt')) && status === '' && listed && cwd && same(cwd, path) && same(listed, path),
      'out ' + (r.stdout + r.stderr).slice(0, 200) + ' | exists ' + existsSync(path) + ' | status "' + status + '" | cwd ' + cwd)
  })

  check('stopping a member closes its requests and keeps its worktree until removed', () => {
    const q = team('engine', ['send', 'wt', 'Which branch?', '--expect', '--direct'])
    const rid = q.json && q.json.request
    const s = team(null, ['stop', 'wt']); delete terms.wt
    sleep(500)
    const req = file('requests.json', []).find((x) => x.id === rid)
    const path = join(work, 'repo', '.claude', 'worktrees', 'wt')
    const kept = existsSync(path)
    const rm = team(null, ['worktrees', '--remove', 'wt'])
    return expect(rid && req && req.status === 'closed' && kept && !existsSync(path) && rm.code === 0, 'req ' + JSON.stringify(req && req.status) + ', kept ' + kept + ', removed ' + (rm.err || rm.out).slice(0, 160) + ' stop ' + s.out.slice(0, 120))
  })

  check('team requests --close closes one nobody needs any more', () => {
    const q = team('engine', ['send', 'docs', 'Still need the guide?', '--expect', '--direct'])
    const rid = q.json && q.json.request
    const c = team('lead', ['requests', '--close', rid, 'not needed'])
    const req = file('requests.json', []).find((x) => x.id === rid)
    return expect(req && req.status === 'closed' && c.json && c.json.closed === rid, 'req ' + JSON.stringify(req) + ' ' + c.err.slice(0, 120))
  })

  check('hints at the point of use: --re for a named request, team help topics, task order on remove', () => {
    const q = team('engine', ['send', 'docs', 'Is the guide current?', '--expect', '--direct'])
    const rid = q.json && q.json.request
    const r = team('lead', ['send', 'engine', 'Answer to ' + rid + ': yes, it is current.'])
    const h = team(null, ['help', 'requests'])
    const t = team(null, ['task', 'add', 'Temp']).json
    const rm = team(null, ['task', 'remove', t.id])
    team('lead', ['requests', '--close', rid || 'R0'])
    return expect(r.json && /--re /.test(r.json.reTip || '') && /--expect opens/.test(h.out) && rm.json && /task order/.test(rm.json.tip || ''), 'reTip ' + (r.json && r.json.reTip) + ' | help ' + h.out.slice(0, 60) + ' | rm ' + JSON.stringify(rm.json))
  })

  check('hooks: a member cannot switch the branch of the shared main folder; its own worktree is fine', () => {
    const repo = join(work, 'shared'); mkdirSync(repo, { recursive: true })
    const g = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' })
    g('init', '-q'); writeFileSync(join(repo, 'a.txt'), 'a'); g('add', '.'); g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'one')
    const info = file('team.json', {}); writeJson(join(dir, 'team.json'), { ...info, cwd: repo })
    // engine and verifier both started without worktrees: the main folder is shared
    for (const n of ['engine', 'verifier']) spawnSync('node', ['-e', 'require("fs").appendFileSync(process.argv[1], JSON.stringify({t:new Date().toISOString(),kind:"start",from:"lead",to:process.argv[2],role:"implementer"})+"\\n")', join(dir, 'log.jsonl'), n])
    team(null, ['task', 'add', 'Branch work', '--for', 'engine']); const tid = file('board.json', { tasks: [] }).tasks.filter((x) => x.owner === 'engine' && x.status === 'todo').pop().id; team('engine', ['task', 'take', tid])
    const sw = gate('engine', { tool_name: 'Bash', tool_input: { command: 'git switch -c feature' }, cwd: repo, session_id: 's-e', tool_use_id: 'toolu_g1' })
    const restore = gate('engine', { tool_name: 'Bash', tool_input: { command: 'git checkout -- a.txt' }, cwd: repo, session_id: 's-e', tool_use_id: 'toolu_g2' })
    const wtPath = join(repo, '.claude', 'worktrees', 'engine'); g('worktree', 'add', '-q', '--detach', wtPath)
    writeJson(join(dir, 'worktrees.json'), { engine: { path: wtPath.replace(/\\/g, '/'), root: repo.replace(/\\/g, '/') } })
    const inOwn = gate('engine', { tool_name: 'Bash', tool_input: { command: 'git switch -c feature' }, cwd: wtPath, session_id: 's-e', tool_use_id: 'toolu_g3' })
    const viaCd = gate('engine', { tool_name: 'Bash', tool_input: { command: 'cd ' + repo + ' && git checkout main' }, cwd: wtPath, session_id: 's-e', tool_use_id: 'toolu_g4' })
    writeJson(join(dir, 'team.json'), info); writeJson(join(dir, 'worktrees.json'), {})
    return expect(sw.code === 2 && /main folder/.test(sw.err) && restore.code === 0 && inOwn.code === 0 && viaCd.code === 2, 'switch ' + sw.code + ' ' + sw.err.slice(0, 120) + ' | restore ' + restore.code + ' | own ' + inOwn.code + ' ' + inOwn.err.slice(0, 100) + ' | cd ' + viaCd.code)
  })

  check('hooks: no team session writes Claude Code settings; perms --apply is the person\'s', () => {
    const w = gate('engine', { tool_name: 'Write', tool_input: { file_path: join(work, '.claude', 'settings.local.json'), content: '{}' }, session_id: 's-e', tool_use_id: 'toolu_s1' })
    const sh = gate('engine', { tool_name: 'Bash', tool_input: { command: 'echo {} > .claude/settings.local.json' }, session_id: 's-e', tool_use_id: 'toolu_s2' })
    const rd = gate('engine', { tool_name: 'Read', tool_input: { file_path: join(work, '.claude', 'settings.local.json') }, session_id: 's-e', tool_use_id: 'toolu_s3' })
    const f = join(work, 'hook-lead.json'); writeFileSync(f, JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: 'C:/x/.claude/settings.json' }, tool_use_id: 'toolu_s4' }))
    const lead = spawnSync('node', [GATE, '--team', id, '--name', 'lead', '--reads-only'], { encoding: 'utf8', input: readFileSync(f), env: { ...base, HC_TERMINAL_ID: terms.lead } })
    const pm = team('lead', ['perms', '--apply', 'Bash(gh pr merge:*)'])
    return expect(w.code === 2 && sh.code === 2 && rd.code === 0 && lead.status === 2 && pm.code !== 0 && /only the person/.test(pm.err + pm.out), [w.code, sh.code, rd.code, lead.status, pm.code].join(','))
  })

  check('hooks: a turn ending with a task in Doing and nothing sent is asked once; after a report it is not', () => {
    const stop = (extra) => { const f = join(work, 'stop-' + Date.now() + '.json'); writeFileSync(f, JSON.stringify(extra)); const r = spawnSync('node', [GATE, '--team', id, '--name', 'engine', '--event', 'stop'], { encoding: 'utf8', input: readFileSync(f), env: { ...base, HC_TERMINAL_ID: terms.engine } }); let j = null; try { j = JSON.parse(r.stdout) } catch {} return j }
    const idle = transcript('stop-idle', [{ type: 'user', message: { role: 'user', content: '<team-message from="lead">go</team-message>' } }, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_x', name: 'Bash', input: { command: 'cargo build' } }] } }])
    const first = stop({ transcript_path: idle, stop_hook_active: false })
    const again = stop({ transcript_path: idle, stop_hook_active: true })
    const repeat = stop({ transcript_path: idle, stop_hook_active: false })
    const doingNow = ((file('board.json', { tasks: [] }).tasks || []).find((x) => x.owner === 'engine' && x.status === 'doing') || {}).id || 'T9'
    const reported = transcript('stop-rep', [{ type: 'user', message: { role: 'user', content: 'go' } }, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_y', name: 'Bash', input: { command: 'team task done ' + doingNow + ' "built"' } }] } }])
    writeJson(join(dir, 'stop-nudges.json'), {})
    const after = stop({ transcript_path: reported, stop_hook_active: false })
    return expect(first && first.decision === 'block' && /task done/.test(first.reason) && !again && !repeat && !after, JSON.stringify({ first, again, repeat, after }).slice(0, 300))
  })

  check('hooks: after a compaction the member gets the rules and its current state back', () => {
    const r = spawnSync('node', [GATE, '--team', id, '--name', 'engine', '--event', 'session-start'], { encoding: 'utf8', input: '{"source":"compact"}', env: { ...base, HC_TERMINAL_ID: terms.engine } })
    let j = null; try { j = JSON.parse(r.stdout) } catch {}
    const ctx = j && j.hookSpecificOutput && j.hookSpecificOutput.additionalContext || ''
    const gs = readJson(join(dir, 'gate', 'probe1.json'), null)
    return expect(/How the team works/.test(ctx) && /In your Doing: T\d+/.test(ctx), 'ctx ' + ctx.slice(-200) + ' ' + r.stderr.slice(0, 200))
  })

  check('hooks: a member\'s settings file has the board, compaction and stop hooks and an earlier compaction', () => {
    const gs = readJson(join(dir, 'gate', 'probe1.json'), null)
    return expect(gs && gs.hooks.PreToolUse && gs.hooks.SessionStart[0].matcher === 'compact' && gs.hooks.Stop && gs.modelSettings && gs.modelSettings['claude-opus-5-5'].autoCompactWindow === 250000, JSON.stringify(gs).slice(0, 300))
  })

  check('a member given MCP servers gets only those (allowlist by name and URL), with ToolSearch; a lean one gets none', () => {
    const env = { ...base, CHATDECK_FAKE_MEMBER: '1', HC_TERMINAL_ID: '' }
    const r = spawnSync('node', [TEAMJS, 'start', 'probe3', 'Read meeting notes', '--with', 'mcp:Fireflies,mcp:app-stack', '--model', 'haiku', '--effort', 'low'], { encoding: 'utf8', env })
    let j = null; try { j = JSON.parse(r.stdout) } catch {}
    if (j && j.address) terms.probe3 = j.address
    const gs = readJson(join(dir, 'gate', 'probe3.json'), {}), lean = readJson(join(dir, 'gate', 'probe1.json'), {})
    const allow = JSON.stringify(gs.allowedMcpServers || [])
    const shown = team(null, ['tools', 'probe3']).json || {}
    return expect(/"serverUrl":"https:\/\/api\.fireflies\.ai\/mcp"/.test(allow) && /"serverName":"app-stack"/.test(allow) && /"serverName":"chatdeck-none"/.test(allow) && !/Acme/.test(allow)
      && /\bToolSearch\b/.test(shown.tools || '') && /Fireflies, app-stack/.test(shown.mcp || '') && !lean.allowedMcpServers,
      'allow ' + allow + ', tools ' + JSON.stringify(shown) + ', lean ' + JSON.stringify(lean.allowedMcpServers))
  })

  check('a member given MCP servers in a new folder has its project servers approved and the rest off, so Claude Code asks nothing', () => {
    const up = join(work, 'mcpup'), cwd = join(up, 'wt'); mkdirSync(cwd, { recursive: true })
    writeFileSync(join(up, '.mcp.json'), JSON.stringify({ mcpServers: { 'parent-srv': { command: 'true' } } }))
    writeFileSync(join(cwd, '.mcp.json'), JSON.stringify({ mcpServers: { 'own-srv': { command: 'true' } } }))
    const env = { ...base, CHATDECK_FAKE_MEMBER: '1', HC_TERMINAL_ID: '' }
    const r = spawnSync('node', [TEAMJS, 'start', 'probe4', 'Check the stack', '--with', 'mcp:app-stack', '--cwd', cwd, '--model', 'haiku', '--effort', 'low'], { encoding: 'utf8', env })
    let j = null; try { j = JSON.parse(r.stdout) } catch {}
    if (j && j.address) terms.probe4 = j.address
    const gs = readJson(join(dir, 'gate', 'probe4.json'), {})
    return expect(JSON.stringify(gs.enabledMcpjsonServers) === '["own-srv"]' && JSON.stringify(gs.disabledMcpjsonServers) === '["parent-srv"]',
      'enabled ' + JSON.stringify(gs.enabledMcpjsonServers) + ', disabled ' + JSON.stringify(gs.disabledMcpjsonServers) + ' ' + (r.stderr || '').slice(0, 160))
  })

  // Stalls. park(): a member's other tasks in Doing go back to To do for the check, and come back after it.
  const tasksNow = () => file('board.json', { tasks: [] }).tasks || []
  const taskId = (title) => (tasksNow().find((x) => x.title === title) || {}).id
  const park = (name) => { const ids = tasksNow().filter((x) => x.owner === name && x.status === 'doing').map((x) => x.id); for (const x of ids) team(null, ['task', 'move', x, 'todo']); return () => { for (const x of ids) team(null, ['task', 'move', x, 'doing']) } }
  const stopAs = (name, tp) => { const f = join(work, 'stop-' + Date.now() + '.json'); writeFileSync(f, JSON.stringify({ transcript_path: tp, stop_hook_active: false })); const r = spawnSync('node', [GATE, '--team', id, '--name', name, '--event', 'stop'], { encoding: 'utf8', input: readFileSync(f), env: { ...base, HC_TERMINAL_ID: terms[name] } }); let j = null; try { j = JSON.parse(r.stdout) } catch {} return j }
  const turn = (name, command) => transcript(name + '-' + Date.now(), [{ type: 'user', message: { role: 'user', content: 'go' } }, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_t', name: 'Bash', input: { command } }] } }])

  check('a turn that closes one task and leaves another in Doing untouched is asked to start it; task take and task done say so too', () => {
    const restore = park('engine')
    team(null, ['task', 'add', 'Stall check A', '--for', 'engine']); team(null, ['task', 'add', 'Stall check B', '--for', 'engine'])
    const A = taskId('Stall check A'), B = taskId('Stall check B')
    team('engine', ['task', 'take', A]); const tb = team('engine', ['task', 'take', B])
    const d = team('engine', ['task', 'done', A, 'done A'])
    writeJson(join(dir, 'stop-nudges.json'), {})
    const asked = stopAs('engine', turn('engine', 'team task done ' + A + ' "done A" && team task take ' + B))
    writeJson(join(dir, 'stop-nudges.json'), {})
    const named = stopAs('engine', turn('engine', 'team task done ' + A + ' "done A"; team report "' + B + ': waiting on the verifier"'))
    team('engine', ['task', 'done', B, 'done B']); restore()
    return expect(tb.json && /also have/.test(tb.json.alsoDoing || '') && d.json && new RegExp('still have ' + B).test(d.json.next || '') && asked && asked.decision === 'block' && /still yours in Doing/.test(asked.reason) && asked.reason.includes(B) && !named,
      'take ' + JSON.stringify(tb.json && tb.json.alsoDoing) + ', done next ' + (d.json && d.json.next) + ', asked ' + JSON.stringify(asked).slice(0, 200) + ', named ' + JSON.stringify(named).slice(0, 120))
  })

  check('the board starts a member\'s tasks in the lead\'s order', () => {
    const restore = park('docs')
    team(null, ['task', 'add', 'Order: added first', '--for', 'docs']); team(null, ['task', 'add', 'Order: added second', '--for', 'docs'])
    const F = taskId('Order: added first'), S2 = taskId('Order: added second')
    team(null, ['task', 'order', S2, F])
    const g = gate('docs', { tool_name: 'Write', tool_input: { file_path: join(work, 'order.txt'), content: 'x' }, session_id: 's-docs', tool_use_id: 'toolu_order' })
    const started = (tasksNow().find((x) => x.id === S2) || {}).status === 'doing'
    team('docs', ['task', 'done', S2, 'x']); team('docs', ['task', 'take', F]); team('docs', ['task', 'done', F, 'x']); restore()
    return expect(g.code === 2 && g.err.includes('took ' + S2) && started, 'gate ' + g.code + ' ' + g.err.slice(0, 200))
  })

  check('an FYI to a member at rest with a task in Doing goes now; to one with nothing in Doing it waits', () => {
    const restore = park('verifier')
    team(null, ['task', 'add', 'Run the suite on the stack', '--for', 'verifier'])
    const T = taskId('Run the suite on the stack'); team('verifier', ['task', 'take', T])
    const a = team('engine', ['send', 'verifier', 'Stack s1 is up', '--fyi'])
    const sentNow = log().some((e) => e.kind === 'msg' && e.from === 'engine' && e.to === 'verifier' && e.fyiNow === T)
    const heldA = file('fyi.json', []).some((x) => x.to === 'verifier' && /Stack s1 is up/.test(x.text))
    team('verifier', ['task', 'done', T, 'ran it'])
    team('engine', ['send', 'verifier', 'Docs moved to docs/v2', '--fyi'])
    const heldB = file('fyi.json', []).some((x) => x.to === 'verifier' && /Docs moved/.test(x.text))
    restore()
    return expect(a.json && /Sent now/.test(a.json.note || '') && sentNow && !heldA && heldB, 'first ' + JSON.stringify(a.json || a.err).slice(0, 200) + ', held ' + heldA + '/' + heldB)
  })

  check('the watchdog reminds a member idle with a task in Doing, then tells the lead when that did not help', () => {
    // A member that has said nothing yet: a word from it after the reminder would explain the wait.
    dummy('idler', 'worker'); sleep(500)
    team(null, ['task', 'add', 'Check the build', '--for', 'idler'])
    const T = taskId('Check the build'); team('idler', ['task', 'take', T])
    const ws = join(dir, 'watch-state.json'), ago = Date.now() - 11 * 60000
    const S = readJson(ws, { members: {} }); S.members = S.members || {}; S.members.idler = { state: 'idle', since: ago, restSince: ago, address: terms.idler }; writeJson(ws, S)
    const first = watchOnce()
    const S2 = readJson(ws, {}); if (S2.members.idler.stall) S2.members.idler.stall.memberAt = ago; writeJson(ws, S2)
    const second = watchOnce()
    team('idler', ['task', 'done', T, 'checked']); hc(['kill', terms.idler])
    return expect(new RegExp('idler: idle with ' + T + ' in Doing for \\d+ min: reminded it').test(first) && new RegExp('lead: idler still idle on ' + T + ': told the lead').test(second), 'first: ' + first.trim().slice(-300) + ' | second: ' + second.trim().slice(-300))
  })

  check('a resumed member (new terminal) does not inherit its old idle clock and is not closed at once (T170)', () => {
    dummy('comeback', 'worker'); sleep(500)
    const ws = join(dir, 'watch-state.json'), old = Date.now() - 7 * 3600000
    const S = readJson(ws, { members: {} }); S.members = S.members || {}; S.members.comeback = { state: 'idle', since: old, restSince: old, address: 'old-terminal' }
    S.closing = S.closing || { pending: {} }; S.closing.announced = true; writeJson(ws, S)
    const out = watchOnce()
    const p = (readJson(ws, {}).members || {}).comeback || {}
    const closed = log().some((e) => e.kind === 'stop' && e.to === 'comeback') || /comeback.*closed/.test(out)
    hc(['kill', terms.comeback])
    return expect(!closed && p.address === terms.comeback && Date.now() - p.since < 60000, 'closed ' + closed + ', since ' + Math.round((Date.now() - p.since) / 60000) + ' min ago, address ' + p.address + ', out ' + out.slice(-200))
  })

  check('a member whose old watch-state has no address (kept before T170) also starts a fresh clock on resume', () => {
    dummy('oldshape', 'worker'); sleep(500)
    const ws = join(dir, 'watch-state.json'), old = Date.now() - 7 * 3600000
    const S = readJson(ws, { members: {} }); S.members = S.members || {}; S.members.oldshape = { state: 'idle', since: old, restSince: old }
    S.closing = S.closing || { pending: {} }; S.closing.announced = true; writeJson(ws, S)
    const out = watchOnce()
    const p = (readJson(ws, {}).members || {}).oldshape || {}
    const closed = log().some((e) => e.kind === 'stop' && e.to === 'oldshape') || /oldshape.*closed/.test(out)
    hc(['kill', terms.oldshape])
    return expect(!closed && p.address === terms.oldshape && Date.now() - p.since < 60000, 'closed ' + closed + ', since ' + Math.round((Date.now() - p.since) / 60000) + ' min ago, address ' + p.address)
  })

  check('a Claude Code terminal stuck at a prompt before its first turn is reported to the lead, with its screen', () => {
    if (process.platform === 'win32') return { ok: true }
    const fake = join(work, 'fakebin', 'claude'); mkdirSync(join(work, 'fakebin'), { recursive: true })
    writeFileSync(fake, '#!/bin/sh\nprintf "2 new MCP servers found in this project\\nEnable selected\\n"\nexec sleep 100000\n'); chmodSync(fake, 0o755)
    const r = hc(['run', '--bg', '--no-notify', '--name', (id + '-stuck').slice(0, 32), '--label', 'team=' + id, '--label', 'chatdeck.name=stuck', '--label', 'role=worker', '--label', 'chatdeck.gate=1', '--json', '--', fake])
    try { terms.stuck = JSON.parse(r.stdout).address } catch { return expect(false, 'could not start it: ' + r.stderr.slice(0, 200)) }
    sleep(1000)
    watchOnce()
    const ws = join(dir, 'watch-state.json'), S = readJson(ws, {}); S.members.stuck.noStatusSince = Date.now() - 4 * 60000; writeJson(ws, S)
    const out = watchOnce()
    const told = log().find((e) => e.kind === 'watch' && e.to === 'lead' && /stuck stuck on a startup prompt/.test(e.text))
    hc(['kill', terms.stuck])
    return expect(/stuck stuck on a startup prompt: told the lead/.test(out) && told, 'watchdog: ' + out.trim().slice(-200))
  })

  // Short helpers: task done goes to Review; the lead accepts (the helper ends) or rejects (back to the same helper).
  const startHelper = (name, title) => {
    const env = { ...base, CHATDECK_FAKE_MEMBER: '1', HC_TERMINAL_ID: '' }
    const r = spawnSync('node', [TEAMJS, 'start', name, 'Look into ' + title, '--helper', 'short', '--task', title, '--model', 'haiku', '--effort', 'low'], { encoding: 'utf8', env })
    let j = null; try { j = JSON.parse(r.stdout) } catch {}
    if (j && j.address) terms[name] = j.address
    const t = file('board.json', { tasks: [] }).tasks.find((x) => x.title === title)
    return { address: j && j.address, tid: t && t.id, err: (r.stderr || '') + (r.stdout || '') }
  }
  const taskOf = (tid) => file('board.json', { tasks: [] }).tasks.find((x) => x.id === tid) || {}
  const isLive = (address) => { const g = hcJson(['get', address]); const x = g && (g.terminal || g); return !!x && x.state === 'live' }

  check('a short helper\'s task done goes to Review; reject sends it back, only the lead decides, accept ends the helper', () => {
    const h = startHelper('scout1', 'Scout: whiteboard store shape')
    if (!h.address || !h.tid) return expect(false, 'start: ' + h.err.slice(0, 200))
    const g = hcJson(['get', h.address]); const detached = (g && (g.terminal || g)).die_with_parent === false
    const d1 = team('scout1', ['task', 'done', h.tid, 'Store is a JSON doc with layers'])
    const inReview = taskOf(h.tid).status === 'review' && d1.json && /for review/.test(d1.json.review || '')
    const byMember = team('engine', ['accept', h.tid])
    const rej = team('lead', ['reject', h.tid, 'Also list the comment fields'])
    const back = taskOf(h.tid).status === 'doing' && rej.json && rej.json.delivered === true
    team('scout1', ['task', 'done', h.tid, 'Store shape plus comment fields'])
    const acc = team('lead', ['accept', h.tid])
    sleep(500)
    const ended = taskOf(h.tid).status === 'done' && acc.json && acc.json.stopped === 'scout1' && !isLive(h.address)
    return expect(detached && inReview && byMember.code !== 0 && back && ended,
      'detached ' + detached + ', review ' + inReview + ', member refused ' + (byMember.code !== 0) + ', sent back ' + back + ', accepted and ended ' + ended + ' ' + JSON.stringify(acc.json || acc.err).slice(0, 160))
  })

  check('the watchdog reminds the lead of a result waiting in Review, then accepts it and ends the helper', () => {
    const h = startHelper('scout2', 'Scout: comment threads')
    if (!h.address || !h.tid) return expect(false, 'start: ' + h.err.slice(0, 200))
    team('scout2', ['task', 'done', h.tid, 'Threads are flat'])
    const b = file('board.json', { tasks: [] }); b.tasks.find((x) => x.id === h.tid).reviewAt = new Date(Date.now() - 11 * 60000).toISOString(); writeJson(join(dir, 'board.json'), b)
    const first = watchOnce()
    const reminded = /waits in Review: reminded the lead/.test(first)
    const S = readJson(join(dir, 'watch-state.json'), {}); S.reviews[h.tid].nudgedAt = Date.now() - 31 * 60000; writeJson(join(dir, 'watch-state.json'), S)
    const second = watchOnce()
    sleep(500)
    const accepted = taskOf(h.tid).status === 'done' && /accepted it and ended scout2/.test(second) && !isLive(h.address)
    return expect(reminded && accepted, 'reminded ' + reminded + ', accepted ' + accepted + ' | ' + first.trim().slice(-160) + ' | ' + second.trim().slice(-160))
  })

  if (LIVE) {
    check('live: a lean member starts without the Skill tool and reports with team report', () => {
      const s = team(null, ['start', 'probe', 'Send the lead the single word ok with team report, then stop.', '--role', 'tester', '--model', 'haiku', '--effort', 'low', '--cwd', LIVE_CWD])
      if (!s.json || !s.json.address) return expect(false, 'start: ' + (s.err || s.out).slice(0, 200))
      terms.probe = s.json.address
      const g = hcJson(['get', s.json.address]); const args = (g && (g.terminal || g).argv) || []
      const toolsArg = args.find((a) => a.startsWith('--tools=')); const tools = toolsArg ? toolsArg.slice(8) : (args[args.indexOf('--tools') + 1] || '')
      let rep = null
      let trust = false
      for (let i = 0; i < 45 && !rep && !trust; i++) { sleep(2000); rep = log().find((e) => e.from === 'probe' && e.to === 'lead'); trust = /trust (this|the files in this) folder/i.test(hc(['read', s.json.address]).stdout) }
      if (trust) return expect(false, 'Claude Code asks whether to trust ' + LIVE_CWD + ': run the self-test from a folder you already use with Claude Code, or pass --cwd <folder>')
      bridges.push(join(SESSIONS, s.json.address + '.json'))
      return expect(tools && !/\bSkill\b/.test(tools) && args.includes('--strict-mcp-config') && args.includes('--no-chrome') && rep, 'tools ' + tools + ', report ' + !!rep)
    })
  }
} finally {
  cleanup()
}
const failed = results.filter((r) => !r.ok)
if (JSONOUT) process.stdout.write(JSON.stringify({ team: id, passed: results.length - failed.length, failed: failed.length, results }, null, 2) + '\n')
else process.stdout.write((failed.length ? failed.length + ' of ' + results.length + ' checks failed' : 'All ' + results.length + ' checks passed') + '\n')
process.exit(failed.length ? 1 : 0)
