#!/usr/bin/env node
// The task-board gate: a Claude Code PreToolUse hook that every non-lead team member runs with
// (team.mjs starts members with --settings pointing at it). A member may work only on a board task it
// has taken (status "doing"). Without one it may read, look around and use the team and hc commands,
// to take a task or ask the lead for one; everything else is refused with an explanation.
//   node taskgate.mjs --team <id> --name <member>     (stdin: the hook's JSON)
import { readFileSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { HOME, SESSIONS, boardOf, nextTaskFor, changeTask, addTask, addFyi, appendLog, readJson, writeJson, teamFile } from './teamkit.mjs'
import { openSync, readSync, fstatSync, closeSync } from 'node:fs'
// The exact command, with the script's full path: it works even where "team" isn't on PATH.
const TEAM_JS = join(HOME, 'mods', 'chatdeck', 'bin', 'team.mjs').replace(/\\/g, '/')
const teamCmdText = (args) => 'node "' + TEAM_JS + '" ' + args

const argv = process.argv.slice(2)
const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null }
const team = arg('--team'), name = arg('--name')
// --reads-only: the lead runs this hook only for the re-read guard below, not the task board.
let input = {}
try { input = JSON.parse(readFileSync(0, 'utf8') || '{}') } catch {}
const tool = input.tool_name || ''
const ti = input.tool_input || {}
const allow = () => process.exit(0)
if (!team || !name || process.env.CHATDECK_NO_GATE) allow()

// Re-reading a large file whole: every Read stays in the conversation until it is compacted, and each later step
// reads the whole conversation again, so a second full copy of a big file costs on every step after it. The first
// re-read is refused with how to read just the part needed; doing the same Read again right after is allowed.
const READ_GUARD_BYTES = 40 * 1024
function rereadGuard() {
  if (tool !== 'Read' || !ti.file_path || ti.offset != null || ti.limit != null || process.env.CHATDECK_NO_READ_GUARD) return
  // Only a Read the model makes itself (tool_use_id "toolu_…") puts the file into the conversation. A Read inside a
  // REPL script ("repl_…") returns it to the script, which passes on only what it returns: refusing that saves
  // nothing and can break a script that reads a file to edit it. No id: let it through.
  if (!/^toolu_/.test(String(input.tool_use_id || ''))) return
  if (/\.(png|jpe?g|gif|webp|bmp|ico|pdf|ipynb)$/i.test(ti.file_path)) return
  let st; try { st = statSync(ti.file_path) } catch { return }
  if (!st.isFile() || st.size < READ_GUARD_BYTES) return
  // The conversation's size now, from the status-line bridge: when it is smaller than at the last read, the
  // conversation was compacted (or cleared) since, and that copy is gone.
  let ctx = null
  try { const j = JSON.parse(readFileSync(join(SESSIONS, (process.env.HC_TERMINAL_ID || '') + '.json'), 'utf8')); const u = j.context_window && j.context_window.current_usage; if (u && (!input.session_id || j.session_id === input.session_id)) ctx = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) } catch {}
  const f = teamFile(team, 'reads-' + name + '.json')
  const R = readJson(f, {})
  const sid = input.session_id || 'session'
  const mineR = (R[sid] = R[sid] || {})
  const key = String(ti.file_path).replace(/\\/g, '/').toLowerCase()
  const prev = mineR[key]
  const now = Date.now()
  const gone = !prev || (ctx != null && prev.ctx != null && ctx < prev.ctx - 20000) || now - Date.parse(prev.at) > 12 * 3600000
  const record = () => { mineR[key] = { at: new Date(now).toISOString(), ctx, size: st.size }; for (const s of Object.keys(R)) if (s !== sid) delete R[s]; writeJson(f, R) }
  if (gone || (prev.warned && now - Date.parse(prev.warned) < 10 * 60000)) { record(); return }
  prev.warned = new Date(now).toISOString(); writeJson(f, R)
  const kb = Math.round(st.size / 1024), tok = Math.round(st.size / 4 / 1000)
  const changed = st.mtimeMs > Date.parse(prev.at)
  process.stderr.write('Not read again: you already read ' + ti.file_path + ' (' + kb + ' KB, about ' + tok + 'k tokens) in full at ' + new Date(prev.at).toLocaleTimeString() + ', and that copy is still in your conversation' + (changed ? '; the file has changed since' : ', and the file has not changed since') + '. A second full copy costs tokens on every step after it. Find what you need with Grep, then Read only those lines with offset and limit' + (changed ? ' (or see what changed with git diff)' : '') + '. If you really need the whole file again, run the same Read once more: it will be allowed.\n')
  process.exit(2)
}
rereadGuard()
if (argv.includes('--reads-only')) allow()

const b = boardOf(team)
const mine = b.tasks.filter((t) => t.owner === name && t.status !== 'done')
if (mine.some((t) => t.status === 'doing')) allow()

// Work the person gave this member directly (typed in its chat or terminal) counts: the board records it as a
// task for the member, in Doing, and the lead hears about it. The latest instruction decides: a relayed team
// message after it means the member is back on team work.
function lastPersonMessage(path) {
  if (!path) return null
  let text = ''
  try { const fd = openSync(path, 'r'); try { const size = fstatSync(fd).size, len = Math.min(size, 256 * 1024), b = Buffer.alloc(len); readSync(fd, b, 0, len, size - len); text = b.toString('utf8') } finally { closeSync(fd) } } catch { return null }
  const lines = text.split('\n')
  const textOf = (c) => typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text).join('\n') : ''
  for (let i = lines.length - 1; i >= 0; i--) {
    let e; try { e = JSON.parse(lines[i]) } catch { continue }
    let t = null
    if (e.type === 'user' && !e.isMeta && !e.isCompactSummary && e.message && !(Array.isArray(e.message.content) && e.message.content.some((x) => x.type === 'tool_result'))) t = textOf(e.message.content)
    else if (e.type === 'attachment' && e.attachment && e.attachment.type === 'queued_command') t = typeof e.attachment.prompt === 'string' ? e.attachment.prompt : textOf(e.attachment.prompt)
    if (t == null) continue
    t = t.replace(/<\/?pasted_content(?:\s+id="[^"]*")?\s*>/g, '').trim()
    if (!t || /^<(local-command|command-|system-reminder|bash-|task-notification)/.test(t)) continue
    const you = /^<team-message from="you"[^>]*>([\s\S]*?)<\/team-message>/.exec(t)
    if (you) return { id: e.uuid || e.timestamp, at: e.timestamp, text: you[1].trim() }
    // The latest instruction is from a teammate, Herdr, the watchdog or a restart: not the person's.
    if (/^<(hc|team-message|team-fyi)\b/.test(t) || /^You are (the lead|")|^(Herdr|Chatdeck) restarted|^Your usage limit has reset/.test(t)) return null
    return { id: e.uuid || e.timestamp, at: e.timestamp, text: t }
  }
  return null
}
{
  const pm = lastPersonMessage(input.transcript_path)
  if (pm) {
    const already = b.tasks.find((t) => t.fromPerson === pm.id)
    if (!already) {
      const title = 'From you: ' + pm.text.replace(/\s+/g, ' ').slice(0, 90) + (pm.text.length > 90 ? '…' : '')
      const t = addTask(team, { title, notes: pm.text.length > 90 ? pm.text.slice(0, 1500) : '', owner: name }, 'you')
      changeTask(team, t.id, { status: 'doing', fromPerson: pm.id }, 'you', 'given directly by you, so in Doing')
      appendLog(team, { kind: 'task', from: 'you', to: name, text: t.id + ' given directly: ' + title, task: t.id })
      addFyi(team, { to: 'lead', from: 'board', text: 'The person gave ' + name + ' work directly; it is on the board as ' + t.id + ' "' + title + '", in Doing. Plan around it; no reply needed.' })
      allow()
    }
  }
}

// Allowed without a task: reading and finding things, waiting, skills, and the team's own commands.
const READ_ONLY = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'WebFetch', 'WebSearch', 'Poll', 'Skill', 'ToolSearch', 'TodoRead', 'TodoWrite', 'ListAgents', 'Monitor', 'TaskOutput', 'BashOutput', 'ExitPlanMode'])
if (READ_ONLY.has(tool)) allow()
const teamCmd = (c) => /^\s*(team(\.cmd)?|hc(\.exe)?|node\s+["']?[^"'\s]*team\.mjs["']?)\s/i.test(String(c) + ' ')
// Split at && || ; outside quotes only: a quoted message may contain them ("Go ahead; tree is yours.").
const split = (c) => String(c).replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, '""').split(/\s*(?:&&|\|\||;)\s*/).filter(Boolean)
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
  block('You had no task in Doing, so the board took ' + t.id + ' for you: "' + t.title + '".' + (t.notes ? ' Its notes: ' + t.notes.replace(/\s+/g, ' ') : '') + ' It is now yours, in Doing. Run your last step again; this time it is allowed. When the task is finished: ' + teamCmdText('task done ' + t.id + ' "<what you did>"'))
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
  const text = name + ' needs a task: it tried to work (' + tool + (what && what !== tool ? ': ' + what : '') + ') with nothing in Doing' + (waiting ? ' (its ' + waiting.id + ' waits for ' + waiting.after + ')' : '') + '. Add one: team task add "…" --for ' + name + ' , or tell it to wait.'
  const r = spawnSync('node', [TEAM_JS, 'report', text, '--team', team], { encoding: 'utf8', env: process.env })
  asked = r.status === 0
  if (asked) { asks[name] = new Date().toISOString(); writeJson(teamFile(team, 'gate-asks.json'), asks) }
}
const recent = !asked && Date.now() - last <= 10 * 60000
if (!asked && !recent) block('You have no task on the board, and the board could not reach the lead to ask for one. Ask it yourself with: ' + teamCmdText('report "I need a task on the board"') + ' , then end your turn and wait. To check for an open task: ' + teamCmdText('task next'))
block((asked ? 'You have no task on the board, so the board has asked the lead for one for you.' : 'You have no task on the board; the lead was already asked for one at ' + new Date(last).toLocaleTimeString() + '.')
  + ' End your turn now and wait: the task arrives as a message. When it does, take it with: ' + teamCmdText('task take <id>') + ' . To check for an open task yourself: ' + teamCmdText('task next'))
