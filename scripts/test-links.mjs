#!/usr/bin/env node
// T213 (A50, Q40): cross-team links. Only the person links teams; a linked lead may send to the other lead (held as an FYI, no wake,
// --expect and --re across) and peek at its board, decisions, specs and requests, read only; members and unlinked teams are refused,
// both teams' logs record it, and the gate refuses direct reads of another team's folder unless linked (and never writes).
// Fake hc and a temp HERDR_APP_HOME (lib-fakeherdr.mjs): nothing touches the real Chatdeck folder or a live terminal.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, existsSync, symlinkSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
import { crossTeamRead, linkCommandIn, isLinked, linksOf, addLink, removeLink } from '../mods/chatdeck/bin/links.mjs'

let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

// Three teams: a and b get linked by the person, c never is (another client). s is the Chatdeck system team (team.json system: true).
const w = makeWorld({ team: 'a' })
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const TEAMS = join(w.app, 'chatdeck-data', 'teams'), dirOf = (id) => join(TEAMS, id)
for (const id of ['a', 'b', 'c', 's']) {
  mkdirSync(join(dirOf(id), 'specs'), { recursive: true })
  writeFileSync(join(dirOf(id), 'team.json'), JSON.stringify({ id, name: 'Team ' + id, goal: 'test', cwd: w.home, started: '2026-12-11T00:00:00Z', scopeSkipped: { at: 'x', by: 'test', words: 'test' }, ...(id === 's' ? { system: true } : {}) }))
  writeFileSync(join(dirOf(id), 'board.json'), JSON.stringify({ tasks: [{ id: 'T1', title: id + ' task', status: 'doing', owner: 'dev', brief: 'secret brief of ' + id }] }))
  writeFileSync(join(dirOf(id), 'decisions.json'), JSON.stringify([{ id: 'D1', by: 'you', text: id + ' decision', at: '2026-12-11T00:00:00Z' }]))
  writeFileSync(join(dirOf(id), 'specs', 'spec.md'), '# spec of ' + id + '\n')
  writeFileSync(join(dirOf(id), 'log.jsonl'), '')
}
// Terminals: a lead and a member in each team.
const term = {}
{
  const s = w.state()
  for (const id of ['a', 'b', 'c', 's']) for (const [name, role] of [['lead', 'lead'], ['dev', 'implementer']]) {
    s.n = (s.n || 10) + 1; const address = 't' + s.n; term[id + '.' + name] = address
    s.terminals.push({ address, name: id + '-' + name, state: 'live', status: 'idle', labels: { team: id, role, 'chatdeck.name': name, 'chatdeck.gate': '1' }, cwd: w.home })
  }
  w.writeState(s)
}
// The test itself may run inside a Claude Code session: the person's own runs must not carry its markers.
const personEnv = { ...w.env }; for (const k of Object.keys(personEnv)) if (/^CLAUDE/.test(k)) delete personEnv[k]
const run = (env, ...args) => spawnSync('node', [join(BIN, 'team.mjs'), ...args], { encoding: 'utf8', cwd: w.home, env })
const person = (...args) => run(personEnv, ...args)
const as = (who, ...args) => run({ ...personEnv, HC_TERMINAL_ID: term[who] }, ...args)
const logOf = (id) => readFileSync(join(dirOf(id), 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const json = (p, d) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return d } }
const fyis = (id) => json(join(dirOf(id), 'fyi.json'), [])
const hcSends = () => w.callArgs().filter((a) => a[0] === 'send')
const hashDir = (d) => { const h = createHash('sha256'); const walk = (p) => { for (const f of readdirSync(p).sort()) { const q = join(p, f); if (statSync(q).isDirectory()) walk(q); else h.update(f + '\0' + readFileSync(q)) } }; walk(d); return h.digest('hex') }

await t('links store: unordered pairs, add/remove idempotent', () => {
  const H = join(w.home, 'store-only')
  assert.equal(addLink(H, 'y', 'x').added, true); assert.equal(addLink(H, 'x', 'y').added, false)
  assert.ok(isLinked(H, 'x', 'y') && isLinked(H, 'y', 'x')); assert.ok(!isLinked(H, 'x', 'z')); assert.ok(!isLinked(H, 'x', 'x'))
  assert.deepEqual(linksOf(H, 'x'), ['y'])
  assert.equal(removeLink(H, 'y', 'x').removed, true); assert.ok(!isLinked(H, 'x', 'y'))
})

await t('only the person links: an agent terminal (lead or member) and a Claude Code session are refused', () => {
  for (const who of ['a.lead', 'a.dev']) {
    const r = as(who, 'link', 'a', 'b')
    assert.notEqual(r.status, 0); assert.match(r.stderr, /only the person links/)
  }
  const cc = run({ ...personEnv, CLAUDECODE: '1' }, 'link', 'a', 'b')
  assert.notEqual(cc.status, 0); assert.match(cc.stderr, /not from a Claude Code session/)
  assert.ok(!existsSync(join(w.app, 'chatdeck-data', 'links.json')), 'nothing written')
  assert.equal(person('link', 'a', 'nosuch').status, 1, 'an unknown team is refused')
  const ok = person('link', 'a', 'b'); assert.equal(ok.status, 0, ok.stderr)
  assert.deepEqual(JSON.parse(ok.stdout).linked, ['a', 'b'])
  assert.equal(JSON.parse(person('link', 'b', 'a').stdout).changed, false, 'already linked')
  for (const id of ['a', 'b']) assert.ok(logOf(id).some((e) => e.kind === 'link' && /linked with team/.test(e.text)), id + ' log records the link')
  assert.ok(!logOf('c').some((e) => e.kind === 'link'))
  assert.deepEqual(JSON.parse(person('links', 'a').stdout).linked, ['b'])
})

await t('linked leads send each other: held as an FYI (no hc send, no wake), both logs, --expect and --re round trip', () => {
  const before = hcSends().length
  const r = as('a.lead', 'send', 'lead', '--team', 'b', 'Can you share the API shape?', '--expect')
  assert.equal(r.status, 0, r.stderr)
  const o = JSON.parse(r.stdout); assert.equal(o.held, 'fyi'); assert.equal(o.request, 'R1')
  assert.equal(hcSends().length, before, 'nothing sent to a terminal: held for the next turn')
  const fy = fyis('b'); assert.equal(fy.length, 1); assert.equal(fy[0].to, 'lead'); assert.equal(fy[0].from, 'team a lead')
  assert.match(fy[0].text, /team send lead --team a "<answer>" --re R1/)
  const rq = json(join(dirOf('b'), 'requests.json'), []); assert.equal(rq[0].status, 'open'); assert.equal(rq[0].xteam, 'a')
  assert.ok(logOf('a').some((e) => e.kind === 'xteam' && e.from === 'lead' && e.to === 'team b lead' && /API shape/.test(e.text)), "a's log")
  assert.ok(logOf('b').some((e) => e.kind === 'xteam' && e.from === 'team a lead' && e.to === 'lead' && /API shape/.test(e.text)), "b's log")
  // The answer, the same way back; it closes R1 in b.
  const back = as('b.lead', 'send', 'lead', '--team', 'a', 'It is { id, name }.', '--re', 'R1')
  assert.equal(back.status, 0, back.stderr)
  assert.equal(json(join(dirOf('b'), 'requests.json'), [])[0].status, 'answered')
  const fa = fyis('a'); assert.equal(fa.length, 1); assert.equal(fa[0].from, 'team b lead'); assert.match(fa[0].text, /answers your R1/)
  assert.ok(logOf('a').some((e) => e.kind === 'xteam' && e.from === 'team b lead' && e.re === 'R1'))
  assert.equal(as('b.lead', 'send', 'lead', '--team', 'a', 'x', '--re', 'R9').status, 1, 'an unknown request is refused')
  assert.equal(hcSends().length, before, 'still nothing sent to a terminal')
})

await t('members and unlinked teams are refused: send, report, forward and any other command with another team', () => {
  const n = (id) => logOf(id).length, fyC = fyis('c').length
  const cases = [
    ['a.dev', ['send', 'lead', '--team', 'b', 'hi'], /only a lead sends to another team/],
    ['a.dev', ['report', '--team', 'b', 'hi'], /another team/],
    ['a.dev', ['forward', 'lead', '--team', 'b'], /another team/],
    ['a.dev', ['send', 'dev', '--team', 'b', 'hi'], /another team/],
    ['a.lead', ['send', 'dev', '--team', 'b', 'hi'], /another team/],
    ['a.lead', ['send', 'lead', '--team', 'c', 'hi'], /c is not linked with a/],
    ['c.lead', ['send', 'lead', '--team', 'a', 'hi'], /a is not linked with c/],
    ['a.lead', ['board', '--team', 'c'], /another team/],
    ['a.lead', ['task', 'add', 'x', '--team', 'b'], /another team/],
    ['a.lead', ['delete', '--team', 'c'], /another team/],
  ]
  for (const [who, args, re] of cases) { const r = as(who, ...args); assert.equal(r.status, 1, who + ' ' + args.join(' ') + ': ' + r.stdout); assert.match(r.stderr, re, args.join(' ')) }
  const env = { ...personEnv, HC_TERMINAL_ID: term['a.dev'], CHATDECK_TEAM: 'b' }
  assert.match(run(env, 'send', 'dev', 'hi').stderr, /another team/, 'CHATDECK_TEAM does not switch a session either')
  assert.equal(fyis('c').length, fyC); assert.equal(n('c'), 0, "c's log untouched")
  assert.ok(existsSync(dirOf('c')), 'c still there')
})

await t('peek: a linked lead reads board, decisions, specs, requests, read only; members, unlinked teams and other parts refused; both logs', () => {
  const h0 = hashDir(dirOf('b')), logLen = logOf('b').length
  const r = as('a.lead', 'peek', 'b'); assert.equal(r.status, 0, r.stderr)
  const o = JSON.parse(r.stdout)
  assert.equal(o.board[0].title, 'b task'); assert.equal(o.decisions[0].text, 'b decision'); assert.deepEqual(o.specs.map((s) => s.file), ['spec.md']); assert.ok(Array.isArray(o.requests))
  const one = JSON.parse(as('a.lead', 'peek', 'b', 'specs', 'spec.md').stdout); assert.match(one.spec.text, /spec of b/)
  assert.equal(JSON.parse(as('a.lead', 'peek', 'b', 'board').stdout).board[0].brief, 'secret brief of b')
  assert.equal(as('a.lead', 'peek', 'b', 'log').status, 1, 'only the four parts')
  assert.equal(as('a.lead', 'peek', 'b', 'specs', '../log.jsonl').status, 1, 'no way out of specs/')
  // Read only: apart from the peek lines in its log, nothing in b changed.
  const lines = logOf('b').slice(logLen); assert.ok(lines.length >= 1 && lines.every((e) => e.kind === 'peek' && /^team a lead$/.test(e.from)), "b's log records the peeks")
  writeFileSync(join(dirOf('b'), 'log.jsonl'), readFileSync(join(dirOf('b'), 'log.jsonl'), 'utf8').split('\n').filter(Boolean).slice(0, logLen).map((l) => l + '\n').join(''))
  assert.equal(hashDir(dirOf('b')), h0, 'b unchanged by the peeks (its log aside)')
  assert.ok(logOf('a').some((e) => e.kind === 'peek' && e.to === 'team b'), "a's log records them too")
  for (const [who, args, re] of [['a.dev', ['peek', 'b'], /only the lead/], ['a.lead', ['peek', 'c'], /c is not linked with a/], ['c.lead', ['peek', 'a'], /a is not linked with c/], ['a.dev', ['peek', 'b', '--team', 'b'], /another team/]]) {
    const x = as(who, ...args); assert.equal(x.status, 1, args.join(' ')); assert.match(x.stderr, re)
  }
  assert.equal(logOf('c').length, 0, "c's log untouched")
})

// ---- the gate (taskgate.mjs, as Claude Code runs it): reads of team folders, and the link command
const gate = (who, tool, toolInput) => {
  const [id, name] = who.split('.')
  return spawnSync('node', [join(BIN, 'taskgate.mjs'), '--team', id, '--name', name, ...(name === 'lead' ? ['--reads-only'] : [])], { encoding: 'utf8', input: JSON.stringify({ tool_name: tool, tool_input: toolInput, cwd: w.home }), env: { ...personEnv, HC_TERMINAL_ID: term[who], CHATDECK_NO_HELPER: '1' } })
}
await t('gate: own team read; linked lead reads the four parts only; unlinked, members and all teams at once refused; writes refused; link refused', () => {
  const ok = (r, m) => assert.equal(r.status, 0, m + ': ' + r.stderr), no = (r, re, m) => { assert.equal(r.status, 2, m + ': ' + r.stdout); if (re) assert.match(r.stderr, re, m) }
  ok(gate('a.lead', 'Read', { file_path: join(dirOf('a'), 'log.jsonl') }), 'own team')
  ok(gate('a.dev', 'Read', { file_path: join(dirOf('a'), 'board.json') }), 'member, own team')
  ok(gate('a.lead', 'Read', { file_path: join(dirOf('b'), 'board.json') }), 'linked lead, board')
  ok(gate('a.lead', 'Read', { file_path: join(dirOf('b'), 'specs', 'spec.md') }), 'linked lead, a spec')
  no(gate('a.lead', 'Read', { file_path: join(dirOf('b'), 'log.jsonl') }), /board, decisions, specs and requests/, 'linked lead, the log')
  no(gate('a.dev', 'Read', { file_path: join(dirOf('b'), 'board.json') }), /only its lead/, 'member, linked team')
  no(gate('a.lead', 'Read', { file_path: join(dirOf('c'), 'board.json') }), /not linked/, 'unlinked')
  no(gate('c.lead', 'Read', { file_path: join(dirOf('a'), 'decisions.json') }), /not linked/, 'unlinked, the other way')
  no(gate('a.lead', 'Grep', { pattern: 'x', path: TEAMS }), /every team/, 'all teams at once')
  no(gate('a.lead', 'Glob', { pattern: TEAMS + '/*/board.json' }), /every team/, 'glob over all teams')
  no(gate('a.lead', 'Bash', { command: 'cat ' + join(dirOf('c'), 'board.json') }), /not linked/, 'shell read, unlinked')
  no(gate('a.lead', 'Bash', { command: 'cat ' + join(dirOf('b'), 'fyi.json') }), /board, decisions/, 'shell read, linked, other file')
  no(gate('a.lead', 'Write', { file_path: join(dirOf('b'), 'specs', 'x.md'), content: 'x' }), null, 'write into a linked team')
  no(gate('a.lead', 'Write', { file_path: join(w.app, 'chatdeck-data', 'links.json'), content: '[]' }), null, 'write links.json')
  no(gate('a.lead', 'Bash', { command: 'team link a c' }), /only the person links/, 'team link from a lead')
  no(gate('a.dev', 'Bash', { command: 'node ' + join(BIN, 'team.mjs') + ' unlink a b' }), /only the person links/, 'unlink from a member')
  assert.ok(isLinked(w.app, 'a', 'b') && !isLinked(w.app, 'a', 'c'), 'links unchanged')
})

await t('crossTeamRead and linkCommandIn: shell forms', () => {
  const H = w.app, T = join(H, 'chatdeck-data', 'teams'), ctx = { team: 'a', lead: true, home: H, linked: (x) => x === 'b', cwd: w.home }
  assert.equal(crossTeamRead('Bash', { command: 'cat /tmp/elsewhere/chatdeck-data/teams/c/board.json' }, ctx), null, 'another app home (tests) is not this one')
  assert.ok(crossTeamRead('Bash', { command: 'ls ' + T + '/' }, ctx), 'listing every team')
  assert.ok(crossTeamRead('Bash', { command: 'cat ' + T + '/b/../c/board.json' }, ctx), 'no .. out of a linked team')
  assert.equal(crossTeamRead('Bash', { command: 'cat "' + T + '/b/decisions.json"' }, ctx), null)
  assert.equal(linkCommandIn('Bash', { command: 'team links a' }), null, 'listing links is fine')
  assert.equal(linkCommandIn('Bash', { command: 'echo link these' }), null)
  assert.ok(linkCommandIn('Bash', { command: 'cd x && team --team a link a b' }))
})

await t('the Chatdeck system team keeps cross-team access (--team, peek, folder reads); other teams stay refused', () => {
  const ok = (r, m) => assert.equal(r.status, 0, m + ': ' + r.stderr), no = (r, re, m) => { assert.notEqual(r.status, 0, m + ': ' + r.stdout); if (re) assert.match(r.stderr, re, m) }
  for (const who of ['s.lead', 's.dev']) {
    const b = as(who, 'board', '--team', 'c'); ok(b, who + ' board --team c'); assert.match(b.stdout, /c task/, who + ' sees c board')
    ok(as(who, 'task', 'show', 'T1', '--team', 'c'), who + ' task show --team c')
    ok(as(who, 'peek', 'c'), who + ' peek c (unlinked)')
    ok(gate(who, 'Read', { file_path: join(dirOf('c'), 'log.jsonl') }), who + ' reads c log')
    ok(gate(who, 'Bash', { command: 'cat ' + join(dirOf('c'), 'fyi.json') }), who + ' shell read of c')
    ok(gate(who, 'Grep', { pattern: 'x', path: TEAMS }), who + ' all teams at once')
    no(gate(who, 'Bash', { command: 'team link s c' }), /only the person links/, who + ' still cannot link')
  }
  ok(run({ ...personEnv, HC_TERMINAL_ID: term['s.dev'], CHATDECK_TEAM: 'c' }, 'board'), 'CHATDECK_TEAM from the system team')
  // The same calls from an ordinary team stay refused (the exemption is the system flag, not the name or role).
  no(as('a.dev', 'board', '--team', 'c'), /another team/, 'a member, --team c')
  no(as('a.lead', 'peek', 'c'), /not linked/, 'a lead, peek c')
  no(gate('a.dev', 'Read', { file_path: join(dirOf('c'), 'log.jsonl') }), /not linked/, 'a member reads c')
  no(gate('c.lead', 'Read', { file_path: join(dirOf('s'), 'board.json') }), /not linked/, 'c reads the system team')
})

await t('link detector: a command word only, never words inside quoted text', () => {
  for (const c of ['team task done T1 "person-only team link/unlink/links"', "team report 'use team link a b'", 'team task reject T2 "fix the team unlink detector"', 'grep -n "team link" f', 'echo team link'])
    assert.equal(linkCommandIn('Bash', { command: c }), null, c)
  for (const c of ['team link a b', 'FOO=1 team unlink a b', 'x; team.mjs link a b', 'echo $(team link a b)', 'node "' + join(BIN, 'team.mjs') + '" unlink a b'])
    assert.ok(linkCommandIn('Bash', { command: c }), c)
  const r = gate('a.lead', 'Bash', { command: 'team task done T1 "the person-only team link command"' }); assert.notEqual(r.status, 2, 'quoted text passes the gate: ' + r.stderr)
})

await t('unlink: the person only; then send and peek are refused again', () => {
  assert.equal(as('a.lead', 'unlink', 'a', 'b').status, 1)
  const r = person('unlink', 'b', 'a'); assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).changed, true)
  assert.match(as('a.lead', 'send', 'lead', '--team', 'b', 'hi').stderr, /not linked/)
  assert.match(as('a.lead', 'peek', 'b').stderr, /not linked/)
  assert.ok(logOf('b').some((e) => e.kind === 'link' && /unlinked/.test(e.text)))
})

console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
