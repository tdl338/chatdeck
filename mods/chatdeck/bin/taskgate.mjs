#!/usr/bin/env node
// The task-board gate: a Claude Code PreToolUse hook that every non-lead team member runs with
// (team.mjs starts members with --settings pointing at it). A member may work only on a board task it
// has taken (status "doing"). Without one it may read, look around and use the team and hc commands,
// to take a task or ask the lead for one; everything else is refused with an explanation.
//   node taskgate.mjs --team <id> --name <member>     (stdin: the hook's JSON)
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { HOME, boardOf, nextTaskFor, changeTask, appendLog, readJson, writeJson, teamFile } from './teamkit.mjs'
// The exact command, with the script's full path: it works even where "team" isn't on PATH.
const TEAM_JS = join(HOME, 'mods', 'chatdeck', 'bin', 'team.mjs').replace(/\\/g, '/')
const teamCmdText = (args) => 'node "' + TEAM_JS + '" ' + args

const argv = process.argv.slice(2)
const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null }
const team = arg('--team'), name = arg('--name')
let input = {}
try { input = JSON.parse(readFileSync(0, 'utf8') || '{}') } catch {}
const tool = input.tool_name || ''
const ti = input.tool_input || {}
const allow = () => process.exit(0)
if (!team || !name || process.env.CHATDECK_NO_GATE) allow()

const b = boardOf(team)
const mine = b.tasks.filter((t) => t.owner === name && t.status !== 'done')
if (mine.some((t) => t.status === 'doing')) allow()

// Allowed without a task: reading and finding things, waiting, skills, and the team's own commands.
const READ_ONLY = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'WebFetch', 'WebSearch', 'Poll', 'Skill', 'ToolSearch', 'TodoRead', 'TodoWrite', 'ListAgents', 'Monitor', 'TaskOutput', 'BashOutput', 'ExitPlanMode'])
if (READ_ONLY.has(tool)) allow()
const teamCmd = (c) => /^\s*(team(\.cmd)?|hc(\.exe)?|node\s+["']?[^"'\s]*team\.mjs["']?)\s/i.test(String(c) + ' ')
const split = (c) => String(c).split(/\s*(?:&&|\|\||;)\s*/).filter(Boolean)
if (tool === 'Bash' && ti.command && split(ti.command).every(teamCmd)) allow()
if (tool === 'REPL' && ti.code) {
  const cmds = [...String(ti.code).matchAll(/\$`([^`]*)`/g)].map((m) => m[1])
  const otherIO = /\b(edit|write|tools\.|Agent|Artifact)\s*\(/.test(String(ti.code))
  if (cmds.length && cmds.every(teamCmd) && !otherIO) allow()
}

const doneIds = new Set(b.tasks.filter((t) => t.status === 'done').map((t) => t.id))
// Without a task in Doing: take one for the member if there is one it may take, else ask the lead for one.
const what = tool === 'Bash' ? String(ti.command || '').slice(0, 80) : tool === 'Edit' || tool === 'Write' ? String(ti.file_path || '').split(/[\\/]/).pop() : tool
const block = (m) => { process.stderr.write('Blocked by the team\'s task board (' + tool + '). ' + m + ' You can still read files and use team and hc commands.\n'); process.exit(2) }
const take = (t, how) => {
  changeTask(team, t.id, { owner: name, status: 'doing' }, name, how)
  appendLog(team, { kind: 'task', from: name, to: 'board', text: t.id + ' taken (by the board, ' + how + '): ' + t.title, task: t.id })
  block('You had no task in Doing, so the board took ' + t.id + ' for you: "' + t.title + '". It is now yours, in Doing. Run your last step again; this time it is allowed. When the task is finished: ' + teamCmdText('task done ' + t.id + ' "<what you did>"'))
}
const ready = (t) => t.status === 'todo' && (!t.after || doneIds.has(t.after))
const mineReady = mine.find(ready)
if (mineReady) take(mineReady, 'assigned to it')
const open = nextTaskFor(team, name)
if (open) take(open, 'the next open task')
// Nothing it may take: ask the lead, at most once every 10 minutes per member.
const asks = readJson(teamFile(team, 'gate-asks.json'), {})
const last = asks[name] ? Date.parse(asks[name]) : 0
let asked = false
if (Date.now() - last > 10 * 60000) {
  const waiting = mine.find((t) => t.status === 'todo')
  const text = name + ' needs a task: it tried to work (' + tool + (what && what !== tool ? ': ' + what : '') + ') with nothing in Doing' + (waiting ? ' (its ' + waiting.id + ' waits for ' + waiting.after + ')' : '') + '. Add one: team task add "<title>" --for ' + name + ' , or tell it to wait.'
  const r = spawnSync('node', [TEAM_JS, 'report', text, '--team', team], { encoding: 'utf8', env: process.env })
  asked = r.status === 0
  if (asked) { asks[name] = new Date().toISOString(); writeJson(teamFile(team, 'gate-asks.json'), asks) }
}
const recent = !asked && Date.now() - last <= 10 * 60000
if (!asked && !recent) block('You have no task on the board, and the board could not reach the lead to ask for one. Ask it yourself with: ' + teamCmdText('report "I need a task on the board"') + ' , then end your turn and wait. To check for an open task: ' + teamCmdText('task next'))
block((asked ? 'You have no task on the board, so the board has asked the lead for one for you.' : 'You have no task on the board; the lead was already asked for one at ' + new Date(last).toLocaleTimeString() + '.')
  + ' End your turn now and wait: the task arrives as a message. When it does, take it with: ' + teamCmdText('task take <id>') + ' . To check for an open task yourself: ' + teamCmdText('task next'))
