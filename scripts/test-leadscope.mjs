#!/usr/bin/env node
// A1 (efficiency items 6 and 5): a new lead asks for scope before any work; helpers start with their starter's kit; team start warns about
// tools a brief names that the kit lacks, and about a 3rd helper on one MCP server with no pilot report; a helper on the starter's own Doing
// task gets a linked subtask instead of taking the task away. Temp home, fake hc (lib-fakeherdr strips CHATDECK_/HC_/HERDR_).
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, symlinkSync, existsSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const json = (r) => { assert.equal(r.status, 0, r.stderr + r.stdout); return JSON.parse(r.stdout) }
const lastRun = () => w.callArgs().filter((c) => c[0] === 'run').pop()
const promptOf = (run) => run[run.length - 1]
const teamsDir = join(w.app, 'chatdeck-data', 'teams')
const runNew = (...args) => w.run(w.env, 'new', ...args)
const onTeam = (team, ...args) => spawnSync('node', [join(BIN, 'team.mjs'), ...args, '--team', team], { encoding: 'utf8', cwd: w.home, env: w.env })

await t('team new: the lead\'s first prompt says ask for scope first, in one round of team ask, before any work', () => {
  json(runNew('scopeteam', '--goal', 'Tidy the reports folder', '--cwd', w.home))
  const p = promptOf(lastRun())
  // A33 item 3: one line; the gate and team kickoff carry the rest (the questions live in data, kickoff.mjs)
  assert.match(p, /Your first turn: ask the scope round before any work \(the gate holds edits, members, tasks and MCP calls until it is answered\): team kickoff <kind>/)
  assert.doesNotMatch(p, /A team starts with its scope/) // enforced now, so the standing line is gone
  assert.match(p, /run ONE pilot helper first/)
})
await t('relead of a team that already has a task: no first-turn block (rules still there)', () => {
  const d = join(teamsDir, 'scopeteam'), info = JSON.parse(readFileSync(join(d, 'team.json'), 'utf8'))
  const s = w.state(); s.terminals = s.terminals.filter((x) => x.address !== info.lead); w.writeState(s)
  json(onTeam('scopeteam', 'task', 'add', 'Sort the files'))
  json(onTeam('scopeteam', 'relead'))
  const p = promptOf(lastRun()); assert.doesNotMatch(p, /Your first turn/); assert.match(p, /run ONE pilot helper first/)
})
await t('relead of an empty team with an open question: first-turn block names it and says not to ask again', () => {
  json(runNew('qteam', '--goal', 'Plan the move', '--cwd', w.home))
  const d = join(teamsDir, 'qteam'), info = JSON.parse(readFileSync(join(d, 'team.json'), 'utf8'))
  writeFileSync(join(d, 'questions.json'), JSON.stringify([{ id: 'Q1', q: 'Which folders are in scope?', status: 'open', options: ['a', 'b'], default: 'a' }]))
  const s = w.state(); s.terminals = s.terminals.filter((x) => x.address !== info.lead); w.writeState(s)
  json(onTeam('qteam', 'relead'))
  const p = promptOf(lastRun()); assert.match(p, /Your first turn/); assert.match(p, /Already asked, still open: Q1; do not ask again/)
})
await t('a system team (self-heal) gets no first-turn block', () => {
  json(runNew('sysx', '--goal', 'Fix what self-heal finds', '--cwd', w.home, '--system'))
  assert.doesNotMatch(promptOf(lastRun()), /Your first turn/)
})

// item 5
const lead = w.addMember('lead', { role: 'lead' }), dev = w.addMember('dev', { role: 'implementer', model: 'sonnet' })
writeFileSync(join(w.dir, 'kits.json'), JSON.stringify({ lead: 'lean+artifacts', dev: 'lean+mcp:ClickUp' }))
writeFileSync(join(w.dir, 'mcp-servers.json'), JSON.stringify({ at: new Date().toISOString(), servers: [{ id: 'ClickUp', name: 'claude.ai ClickUp', kind: 'connector' }, { id: 'Learn', name: 'claude.ai Learn', kind: 'connector' }, { id: 'Slack', name: 'claude.ai Slack', kind: 'connector' }] }))
const helper = (as, name, task, ...rest) => w.as(as, 'start', name, task, '--helper', 'short', '--model', 'haiku', '--effort', 'low', ...rest)
const kits = () => JSON.parse(readFileSync(join(w.dir, 'kits.json'), 'utf8'))

await t('a member\'s helper inherits its kit, MCP server included; the start log records the kit', () => {
  const r = json(helper(dev, 'h1', 'read the tickets', '--task', 'Read tickets'))
  assert.equal(r.kit, 'lean+mcp:ClickUp'); assert.equal(r.kitFrom, 'dev'); assert.equal(kits().h1, 'lean+mcp:ClickUp')
  assert.equal(w.log().filter((e) => e.kind === 'start' && e.to === 'h1').pop().kit, 'lean+mcp:ClickUp')
})
await t('the lead\'s helper inherits the lead\'s kit; --with replaces it; --with +x adds to it; a plain member start stays lean', () => {
  assert.equal(json(helper(lead, 'lh1', 'x', '--task', 'L1')).kit, 'lean+artifacts')
  assert.equal(json(helper(lead, 'lh2', 'x', '--task', 'L2', '--with', 'agents')).kit, 'lean+agents')
  assert.equal(json(helper(lead, 'lh3', 'x', '--task', 'L3', '--with', '+agents')).kit, 'lean+agents+artifacts')
  assert.equal(json(w.as(lead, 'start', 'plainmember', 'x', '--model', 'haiku', '--effort', 'low', '--task', 'L4', '--reason', 'long-lived reviewer')).kit, 'lean')
})
await t('a helper the person starts (no parent) stays lean', () => {
  assert.equal(json(w.team('start', 'ph', 'x', '--helper', 'short', '--model', 'haiku', '--effort', 'low')).kit, 'lean')
})
await t('team start warns when the brief names an MCP server or kit part the kit lacks; a common word alone is not a server', () => {
  const r = json(helper(lead, 'lh5', 'call mcp clickup_get_task for each id, and use subagents', '--task', 'L5'))
  assert.equal(r.kitWarnings.length, 1); assert.match(r.kitWarnings[0], /names agents, mcp:ClickUp, which this kit \(lean\+artifacts\) lacks/)
  const quiet = json(helper(lead, 'lh6', 'Learn how the cache works', '--task', 'L6')); assert.equal(quiet.kitWarnings, undefined)
  const has = json(helper(dev, 'h2', 'use the ClickUp MCP to read tickets', '--task', 'Read more')); assert.equal(has.kitWarnings, undefined)
})
await t('3rd helper on one MCP server in 10 min with no report: pilot warning; after a report from one, none', () => {
  writeFileSync(join(w.dir, 'kits.json'), JSON.stringify({ ...kits(), lead: 'lean+artifacts+mcp:Slack' }))
  const s1 = json(helper(lead, 'sl1', 'x', '--task', 'S1')), s2 = json(helper(lead, 'sl2', 'x', '--task', 'S2'))
  assert.equal(s1.kitWarnings, undefined); assert.equal(s2.kitWarnings, undefined)
  const s3 = json(helper(lead, 'sl3', 'x', '--task', 'S3')); assert.match(s3.kitWarnings.join(' '), /helper 3 on mcp:Slack in 10 minutes \(sl1, sl2 before it\) and none has reported yet/)
  appendFileSync(join(w.dir, 'log.jsonl'), JSON.stringify({ t: new Date().toISOString(), kind: 'msg', from: 'sl1', to: 'lead', text: 'pilot: rate limit 5/s' }) + '\n')
  assert.equal(json(helper(lead, 'sl4', 'x', '--task', 'S4')).kitWarnings, undefined)
})
await t('a member\'s helper on the member\'s own Doing task gets a linked subtask; the task stays in the member\'s Doing', () => {
  const own = json(w.as(lead, 'task', 'add', 'Big task', '--for', 'dev')).id
  json(w.as(dev, 'task', 'take', own))
  const st = w.state(); st.terminals = st.terminals.filter((x) => !['h1', 'h2'].includes(x.labels && x.labels['chatdeck.name'])); w.writeState(st) // dev's two helpers ended
  const r = json(helper(dev, 'h3', 'fetch half the rows', '--task', own))
  const tid = r.task.split(' ')[0]; assert.notEqual(tid, own)
  const b = w.board().tasks, parent = b.find((x) => x.id === own), sub = b.find((x) => x.id === tid)
  assert.equal(parent.owner, 'dev'); assert.equal(parent.status, 'doing')
  assert.equal(sub.owner, 'h3'); assert.equal(sub.status, 'doing'); assert.match(sub.title, new RegExp('^' + own + ' part: fetch half the rows')); assert.match(sub.brief, new RegExp('Helper subtask of ' + own))
})
await t('the lead naming a task it does not own still gives that task to the helper (unchanged)', () => {
  const tid = json(w.as(lead, 'task', 'add', 'Give away')).id
  const r = json(helper(lead, 'lh9', 'x', '--task', tid)); assert.equal(r.task.split(' ')[0], tid)
  assert.equal(w.board().tasks.find((x) => x.id === tid).owner, 'lh9')
})
console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''))
