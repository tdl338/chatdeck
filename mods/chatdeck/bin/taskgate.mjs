#!/usr/bin/env node
// The task-board gate: a Claude Code PreToolUse hook that every non-lead team member runs with
// (team.mjs starts members with --settings pointing at it). A member may work only on a board task it
// has taken (status "doing"). Without one it may read, look around and use the team and hc commands,
// to take a task or ask the lead for one; everything else is refused with an explanation.
//   node taskgate.mjs --team <id> --name <member>     (stdin: the hook's JSON)
import { readFileSync, statSync, realpathSync, appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { HOME, SESSIONS, doneIdsOf, byRank, boardOf, nextTaskFor, changeTask, addTask, addFyi, appendLog, readJson, writeJson, teamFile, readLog, requestsOf } from './teamkit.mjs'
import { openSync, readSync, fstatSync, closeSync } from 'node:fs'
import { ruleClass } from './approvals.mjs'
import { readPolicies, policyFile, covers, logUse } from './policy.mjs'
import { checkRules, allowedKinds } from './gaterules.mjs'
import { snapshot as wipSnapshot } from './wip.mjs'
// The exact command, with the script's full path: it works even where "team" isn't on PATH.
const TEAM_JS = join(HOME, 'mods', 'chatdeck', 'bin', 'team.mjs').replace(/\\/g, '/')
const teamCmdText = (args) => 'node "' + TEAM_JS + '" ' + args

// The gate as a function, for the helper (helper.mjs) and for this script: the hook's arguments, its JSON input, and
// the member's environment and folder. Returns the exit code and what it would print; Claude Code reads exit 2 as
// "refused" with the reason on stderr.
class GateExit { constructor(code) { this.code = code } }
export function runGate(args, input = {}, env = process.env, cwd = process.cwd()) {
  const io = { out: '', err: '' }
  const out = (x) => { io.out += x }, err = (x) => { io.err += x }
  try {
    gate(args, input || {}, env, cwd, out, err)
    return { code: 0, ...io }
  } catch (e) {
    if (e instanceof GateExit) return { code: e.code, ...io }
    throw e
  }
}

function gate(args, input, env, cwd, out, err) {
const argv = args
const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null }
const team = arg('--team'), name = arg('--name')
// --reads-only: the lead runs this hook only for the re-read guard below, not the task board.
const tool = input.tool_name || ''
const ti = input.tool_input || {}
const allow = () => { throw new GateExit(0) }
if (!team || !name || env.CHATDECK_NO_GATE) allow()
const event = arg('--event') || 'pre-tool'
const isLeadHook = argv.includes('--reads-only')

// ---- After a compaction (SessionStart, source "compact"): the summary blurs the first message, which held the
// rules, the task and the worktree. Put the short rules and the exact current state back.
if (event === 'session-start') {
  const r = spawnSync('node', [TEAM_JS, 'brief', '--name', name, '--team', team], { encoding: 'utf8', env: { ...env, HC_TERMINAL_ID: '' } })
  const text = (r.stdout || '').trim()
  if (r.status === 0 && text) out(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } }))
  allow()
}

// ---- A turn ending (Stop): a member with a task in Doing that sent the team nothing this turn, and isn't waiting
// on an answer, is asked once to finish with task done or say what blocks it. So is one whose turn closed another
// task (task done) and never touched the one still in Doing: the turn that finishes one task is where the next one
// gets forgotten. Never twice in a row, and at most once per task every 20 minutes, so it can't loop or nag. The
// watchdog's later reminder (idle with a task in Doing) stays as a backup.
if (event === 'stop') {
  // B2: a turn that ends with uncommitted work leaves a snapshot behind (never touches the branch, index or stash), so a crash,
  // a limit or a stop right after loses nothing. Quick when the tree is clean (one git status).
  if (!isLeadHook && !env.CHATDECK_NO_SNAPSHOT) {
    try {
      const mine = boardOf(team).tasks.filter((t) => t.owner === name && t.status === 'doing')
      wipSnapshot(input.cwd || cwd, { team, task: mine.length ? mine[0].id : '_' + name, why: 'turn ended', member: name })
    } catch {}
  }
  if (isLeadHook || input.stop_hook_active || env.CHATDECK_NO_STOP_CHECK) allow()
  const doing = boardOf(team).tasks.filter((t) => t.owner === name && t.status === 'doing')
  const reqs = requestsOf(team).filter((x) => x.status === 'open')
  const owes = reqs.filter((x) => x.to === name), waits = reqs.filter((x) => x.from === name)
  if ((!doing.length || waits.length) && !owes.length) allow()
  // What this turn did: the tool calls since the last message that started it. Each command is looked at in parts
  // (a && b; c), so "task done T8 && task take T9" closes T8 and only takes T9.
  const parts = (c) => {
    const masked = c.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, (q) => q[0] + ' '.repeat(Math.max(0, q.length - 2)) + q[q.length - 1])
    const out = []; let last = 0
    for (const m of masked.matchAll(/&&|\|\||;|\n/g)) { out.push(c.slice(last, m.index)); last = m.index + m[0].length }
    out.push(c.slice(last)); return out.map((x) => x.trim()).filter(Boolean)
  }
  const sends = [], closed = new Set()
  let answered = new Set()
  try {
    const lines = readFileSync(input.transcript_path, 'utf8').trim().split('\n')
    for (let i = lines.length - 1; i >= 0; i--) {
      let e; try { e = JSON.parse(lines[i]) } catch { continue }
      const c = e.message && e.message.content
      if (e.type === 'user' && !e.isMeta && !(Array.isArray(c) && c.some((x) => x.type === 'tool_result'))) break
      if (e.type !== 'assistant' || !Array.isArray(c)) continue
      for (const x of c) if (x.type === 'tool_use') {
        const s = String((x.input && (x.input.command || x.input.code)) || '')
        for (const seg of parts(s)) {
          if (!/\bteam(?:\.mjs["']?|\.cmd)?\s+(task\s+(done|move|add)|report|send|forward|decided|ask)\b/.test(seg)) continue
          sends.push(seg)
          const c = seg.match(/\btask\s+(?:done|move)\s+(T\d+)/i); if (c) closed.add(c[1].toUpperCase())
        }
        for (const m of s.matchAll(/--re\s+(R\d+)/gi)) answered.add(m[1].toUpperCase())
      }
    }
  } catch { allow() }
  const owedNow = owes.filter((x) => !answered.has(x.id))
  // The task in Doing this turn said nothing about: nothing sent at all, or another task closed and this one not named.
  const named = (t) => sends.some((x) => new RegExp('\\b' + t.id + '\\b', 'i').test(x))
  const closedOther = [...closed].filter((x) => !doing.some((t) => t.id === x))
  const t = waits.length ? null : !sends.length ? doing[0] : closedOther.length ? [...doing].sort(byRank).find((x) => !named(x)) : null
  const needTask = Boolean(t)
  if (!needTask && !owedNow.length) allow()
  const f = teamFile(team, 'stop-nudges.json'), N = readJson(f, {})
  const key = (t ? t.id : '') + '|' + owedNow.map((x) => x.id).join(',')
  const prev = N[name]
  if (prev && prev.key === key && Date.now() - Date.parse(prev.at) < 20 * 60000) allow()
  N[name] = { key, at: new Date().toISOString() }; writeJson(f, N)
  const say = []
  if (needTask && closedOther.length) say.push('You closed ' + closedOther.join(', ') + ' this turn, but ' + t.id + ' ("' + String(t.title).slice(0, 80) + '") is still yours in Doing and nothing was done or said about it. Start on it now, in this turn. If something blocks it: ' + teamCmdText('report "' + t.id + ': <what blocks it>"') + '.')
  else if (needTask) say.push('You have ' + t.id + ' ("' + String(t.title).slice(0, 80) + '") in Doing and sent the team nothing this turn. If it is finished: ' + teamCmdText('task done ' + t.id + ' "<result in 1-3 lines>"') + '. If something blocks it: ' + teamCmdText('report "<what blocks it>"') + '.')
  if (owedNow.length) say.push('You owe an answer to ' + owedNow.map((x) => x.id + ' from ' + x.from).join(', ') + ': ' + teamCmdText('send <asker> "<answer>" --re <id>') + '.')
  say.push('If you are deliberately pausing (a background build is running, or you are waiting on a teammate), say so in one line and end your turn again: this reminder comes only once.')
  appendLog(team, { kind: 'watch', from: 'board', to: name, text: 'turn ended without ' + (needTask ? 'a report on ' + t.id : '') + (needTask && owedNow.length ? ' or ' : '') + (owedNow.length ? 'an answer to ' + owedNow.map((x) => x.id).join(', ') : '') + ': asked once' })
  out(JSON.stringify({ decision: 'block', reason: 'Before you end your turn: ' + say.join(' ') }))
  allow()
}

// ---- Permission rules are the person's (PreToolUse, lead and members): no team session writes Claude Code
// settings. A proposed rule goes through "team perms", which the person allows in Coordination > Permissions.
{
  const SETTINGS = /[\\/]\.claude[\\/]settings(\.local)?\.json\b/i
  const SETTINGS_REL = /(^|[\s"'`(=,])\.claude[\\/]settings(\.local)?\.json\b|[\\/]\.claude[\\/]settings(\.local)?\.json\b/i
  const writesFile = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool) && SETTINGS_REL.test(' ' + String(ti.file_path || ti.notebook_path || ''))
  const shellText = tool === 'Bash' || tool === 'PowerShell' ? String(ti.command || '') : tool === 'REPL' ? String(ti.code || '') : ''
  const shellWrites = shellText && SETTINGS_REL.test(shellText) && /(>|\btee\b|Set-Content|Add-Content|Out-File|\bsed\s+-i|\b(cp|mv|Copy-Item|Move-Item|Remove-Item|rm)\b|\b(write|edit)\s*\(|writeFile|appendFile|update-config)/i.test(shellText)
  if (writesFile || shellWrites) {
    err('Not changed: Claude Code\'s settings (permission rules among them) are the person\'s to change, not a team session\'s. To propose a permission rule, run ' + teamCmdText('perms') + ' to see the proposals and tell ' + (isLeadHook ? 'the person' : 'the lead') + ' which one you need' + (isLeadHook ? ' (team ask "Allow <rule>?", or ask them to use Permissions in Coordination)' : ' (team report)') + '; the person allows it in Coordination > Permissions. If the person asked for this change in your chat, ask them to apply it there.\n')
    throw new GateExit(2)
  }
}

// ---- Fixed rules (PreToolUse, lead and members; bin/gaterules.mjs, no Jev, no network): never git push, gh pr create/merge, gh release or write
// into the installed Chatdeck (~/.config/herdr-app) or ~/.local/bin unless the person said so (team decided "allow push"); rm -r outside the
// member's worktree is put to the person as a question. The text is looked at first, and only a hit reads the decisions.
{
  const first = checkRules(tool, ti, { cwd: input.cwd || cwd, env, team, allowed: new Set() })
  if (first) {
    const allowed = allowedKinds(readJson(teamFile(team, 'decisions.json'), []))
    const wt = (readJson(teamFile(team, 'worktrees.json'), {})[name] || {}).path
    // Standing authorizations (team policy): they can relax install and rm for a path they name, never push, pr, merge or release. Each use is logged.
    const policies = readPolicies(policyFile(HOME)), used = []
    const r = checkRules(tool, ti, { cwd: input.cwd || cwd, worktree: wt, env, team, allowed,
      policy: policies.length ? (info) => covers(policies, { ...info, team, gate: true }) : undefined,
      policyUsed: (p, info) => used.push({ p, info }) })
    // Logged only when the whole command went ahead: a use inside a command that another rule then refused did not happen.
    if (!r) for (const { p, info } of used) { logUse(HOME, { policy: p.id, kind: info.kind, target: info.target, team, member: name, via: 'gate' }); try { appendLog(team, { kind: 'policy', from: name, to: 'board', text: 'standing authorization ' + p.id + ' (' + p.kind + ') let ' + info.kind + ' of ' + info.target + ' go ahead' }) } catch {} }
    // Every outcome of a fixed rule is recorded for the rollups (bin/approvals.mjs): the rule and a class, never the command. A rule that would have fired but did not
    // was let through by a standing authorization or by the person's decision.
    const logGate = (outcome, by) => { try { appendFileSync(join(HOME, 'chatdeck-data', 'approvals.jsonl'), JSON.stringify({ t: new Date().toISOString(), ev: 'gate', team, member: name, tool, cls: ruleClass(first.kind, ''), rule: first.kind, outcome, by }) + '\n') } catch {} }
    if (r) logGate(r.action, 'rule'); else logGate('allow', used.length ? 'policy' : 'decision')
    if (r && r.action === 'ask') { out(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: r.message } })); allow() }
    if (r) { err(r.message + '\n'); throw new GateExit(2) }
  }
}

// Re-reading a large file whole: every Read stays in the conversation until it is compacted, and each later step
// reads the whole conversation again, so a second full copy of a big file costs on every step after it. The first
// re-read is refused with how to read just the part needed; doing the same Read again right after is allowed.
const READ_GUARD_BYTES = 40 * 1024
function rereadGuard() {
  if (tool !== 'Read' || !ti.file_path || ti.offset != null || ti.limit != null || env.CHATDECK_NO_READ_GUARD) return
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
  try { const j = JSON.parse(readFileSync(join(SESSIONS, (env.HC_TERMINAL_ID || '') + '.json'), 'utf8')); const u = j.context_window && j.context_window.current_usage; if (u && (!input.session_id || j.session_id === input.session_id)) ctx = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) } catch {}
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
  err('Not read again: you already read ' + ti.file_path + ' (' + kb + ' KB, about ' + tok + 'k tokens) in full at ' + new Date(prev.at).toLocaleTimeString() + ', and that copy is still in your conversation' + (changed ? '; the file has changed since' : ', and the file has not changed since') + '. A second full copy costs tokens on every step after it. Find what you need with Grep, then Read only those lines with offset and limit' + (changed ? ' (or see what changed with git diff)' : '') + '. If you really need the whole file again, run the same Read once more: it will be allowed.\n')
  throw new GateExit(2)
}
rereadGuard()
if (isLeadHook) allow()

// ---- Branch switching in a shared folder (PreToolUse, members): "git checkout <branch>" / "git switch" changes the
// files of everyone working in that folder. Allowed in the member's own worktree or a folder nobody else uses.
function gitGuard() {
  const text = tool === 'Bash' || tool === 'PowerShell' ? String(ti.command || '') : tool === 'REPL' ? [...String(ti.code || '').matchAll(/\$`([^`]*)`/g)].map((m) => m[1]).join(' ; ') : ''
  if (!/\bgit\b[^;&|]*\b(checkout|switch)\b/.test(text)) return
  const cwd0 = input.cwd || cwd
  let cwd = cwd0, hit = null
  for (const part of text.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, (q) => q.replace(/[;&|]/g, ' ')).split(/\s*(?:&&|\|\||;)\s*/)) {
    const cd = /^\s*(?:cd|Set-Location|pushd)\s+(?:-d\s+)?["']?([^"']+?)["']?\s*$/i.exec(part)
    if (cd) { cwd = resolve(cwd, cd[1]); continue }
    const g = /^\s*git\s+(?:-C\s+["']?([^"'\s]+)["']?\s+)?(?:-c\s+\S+\s+)*(checkout|switch)\b(.*)$/i.exec(part)
    if (!g) continue
    const rest = g[3] || ''
    // Restoring files (checkout -- path, checkout <ref> -- path) changes no branch.
    if (g[2] === 'checkout' && /(^|\s)--(\s|$)/.test(rest)) continue
    hit = { dir: g[1] ? resolve(cwd, g[1]) : cwd, cmd: part.trim() }; break
  }
  if (!hit) return
  const top = spawnSync('git', ['-C', hit.dir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' })
  if (top.status !== 0) return
  const norm = (p) => resolve(String(p).trim()).replace(/\\/g, '/').toLowerCase()
  const here = norm(top.stdout)
  const wts = readJson(teamFile(team, 'worktrees.json'), {})
  const own = wts[name] && norm(wts[name].path)
  if (own && here === own) return
  const other = Object.entries(wts).find(([n, w]) => n !== name && norm(w.path) === here)
  // Who works in the main folder: members started (or resumed) without a worktree and not stopped since.
  const info = readJson(teamFile(team, 'team.json'), {})
  const main = info.cwd ? (() => { const r = spawnSync('git', ['-C', info.cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }); return r.status === 0 ? norm(r.stdout) : null })() : null
  const live = new Map()
  for (const e of readLog(team)) { if ((e.kind === 'start' || e.kind === 'resume') && e.to && e.role !== 'lead' && e.to !== 'lead') live.set(e.to, true); if (e.kind === 'stop' && e.to) live.delete(e.to) }
  const sharers = [...live.keys()].filter((n) => n !== name && !wts[n])
  const shared = here === main && (own || sharers.length)
  if (!other && !shared) return
  err('Not run: ' + hit.cmd.slice(0, 100) + ' would switch the branch of ' + top.stdout.trim() + ', ' + (other ? other[0] + '\'s worktree' : 'the team\'s main folder, which ' + (sharers.length ? sharers.join(', ') + (sharers.length > 1 ? ' also work' : ' also works') + ' in' : 'others use')) + ', and change their files under them. '
    + (own ? 'Work in your own worktree, ' + wts[name].path + ': cd there and switch branches there.' : 'Make your own worktree and work there: git worktree add ../' + top.stdout.trim().split(/[\\/]/).pop() + '-' + name + ' <branch> (or ask the lead to restart you with --worktree). To build on another member\'s branch, have it pushed and branch from origin/<branch>.') + '\n')
  throw new GateExit(2)
}
gitGuard()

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
    if (/^<(hc|team-message|team-fyi)\b/.test(t) || /^You are (the lead|")|^You were stopped and are resumed now|^(Herdr|Chatdeck) restarted|^Your usage limit has reset/.test(t)) return null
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
      changeTask(team, t.id, { status: 'doing', fromPerson: pm.id, takenAt: new Date().toISOString() }, 'you', 'given directly by you, so in Doing')
      appendLog(team, { kind: 'task', from: 'you', to: name, text: t.id + ' given directly: ' + title, task: t.id })
      addFyi(team, { to: 'lead', from: 'board', text: 'The person gave ' + name + ' work directly; it is on the board as ' + t.id + ' "' + title + '", in Doing. Plan around it; no reply needed.' })
      allow()
    }
  }
}

// Allowed without a task: reading and finding things, waiting, skills, and the team's own commands.
const READ_ONLY = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'WebFetch', 'WebSearch', 'Poll', 'Skill', 'ToolSearch', 'TodoRead', 'TodoWrite', 'ListAgents', 'Monitor', 'TaskOutput', 'BashOutput', 'ExitPlanMode'])
if (READ_ONLY.has(tool)) allow()
const teamCmd = (c) => !/^\s*(team(\.cmd)?|node\s+["']?[^"'\s]*team\.mjs["']?)\s+(--team\s+\S+\s+)?(check|install-dev|release)\b/i.test(String(c)) && /^\s*(team(\.cmd)?|hc(\.exe)?|node\s+["']?[^"'\s]*team\.mjs["']?)\s/i.test(String(c) + ' ')
// Split at && || ; outside quotes only: a quoted message may contain them ("Go ahead; tree is yours.").
const split = (c) => String(c).replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, '""').split(/\s*(?:&&|\|\||;)\s*/).filter(Boolean)
if (tool === 'Bash' && ti.command && split(ti.command).every(teamCmd)) allow()
if (tool === 'REPL' && ti.code) {
  const cmds = [...String(ti.code).matchAll(/\$`([^`]*)`/g)].map((m) => m[1])
  const otherIO = /\b(edit|write|tools\.|Agent|Artifact)\s*\(/.test(String(ti.code))
  if (cmds.length && cmds.every(teamCmd) && !otherIO) allow()
}

// Claude Code's own memory (<config>/projects/<project>/memory/): a member noting what it learned after a task is not
// team work. Writing there, or looking there with a read-only command, needs no task and doesn't ask the lead (leads
// were answering "no memory file needed" several times a day).
const slash = (p) => String(p || '').replace(/\\/g, '/')
const claudeDir = slash(resolve(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'))).toLowerCase()
const isMemoryPath = (p) => {
  if (!p) return false
  const n = slash(resolve(String(p))).toLowerCase()
  return (n.startsWith(claudeDir + '/projects/') && /^[^/]+\/memory(\/|$)/.test(n.slice(claudeDir.length + 10))) || /\/\.claude\/projects\/[^/]+\/memory(\/|$)/.test(n)
}
if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool) && isMemoryPath(ti.file_path || ti.notebook_path)) allow()
if ((tool === 'Bash' || tool === 'PowerShell') && ti.command) {
  const c = String(ti.command)
  const mentionsMemory = /\.claude[\\/]projects[\\/][^\\/\s"']+[\\/]memory\b/i.test(c)
  // Only commands that read: no redirection, no command substitution, and every step (across ; && || |) one of these.
  const RO = new Set(['ls', 'cat', 'head', 'tail', 'grep', 'egrep', 'rg', 'find', 'wc', 'stat', 'file', 'echo', 'printf', 'pwd', 'test', '[', 'sort', 'uniq', 'cut', 'tr', 'basename', 'dirname', 'realpath', 'readlink', 'true', 'Get-ChildItem', 'Get-Content', 'Select-String', 'dir', 'gci', 'gc'])
  const bare = c.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, '""')
  const readsOnly = !/[<>`]|\$\(/.test(bare) && bare.split(/\s*(?:&&|\|\||;|\||\n)\s*/).filter(Boolean).every((step) => {
    const words = step.trim().split(/\s+/).filter((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w))
    if (!words.length) return true // only assignments, e.g. M=~/.claude/projects/x/memory
    return RO.has(words[0]) && !(words[0] === 'find' && /\s-(delete|exec|execdir|ok|fprint)/.test(step))
  })
  if (mentionsMemory && readsOnly) allow()
}

const doneIds = doneIdsOf(team, b.tasks)
// Without a task in Doing: take one for the member if there is one it may take, else ask the lead for one.
const what = tool === 'Bash' ? String(ti.command || '').slice(0, 80) : tool === 'Edit' || tool === 'Write' ? String(ti.file_path || '').split(/[\\/]/).pop() : tool
const block = (m) => { err('Blocked by the team\'s task board (' + tool + '). ' + m + ' You can still read files and use team and hc commands.\n'); throw new GateExit(2) }
const take = (t, how) => {
  changeTask(team, t.id, { owner: name, status: 'doing', takenAt: new Date().toISOString() }, name, how) // takenAt: where the diff in the done report starts (evidence.mjs)
  appendLog(team, { kind: 'task', from: name, to: 'board', text: t.id + ' taken (by the board, ' + how + '): ' + t.title, task: t.id })
  block('You had no task in Doing, so the board took ' + t.id + ' for you: "' + t.title + '".' + (t.notes ? ' Its notes: ' + t.notes.replace(/\s+/g, ' ') : '') + ' It is now yours, in Doing. Run your last step again; this time it is allowed. When the task is finished: ' + teamCmdText('task done ' + t.id + ' "<what you did>"'))
}
const ready = (t) => t.status === 'todo' && (!t.after || doneIds.has(t.after))
const mineReady = [...mine].sort(byRank).find(ready)
if (mineReady) take(mineReady, 'assigned to it')
const open = nextTaskFor(team, name)
if (open) take(open, 'the next open task')
// Nothing it may take: ask the lead, at most once every 10 minutes per member.
// An empty board (nothing todo or doing for anyone) and a member at rest: asking the lead is noise, the lead's own idle check already says the board is empty.
// The member is told plainly to wait; work sent to it becomes a task (team send), and a member with its own open task never gets here.
if (!b.tasks.some((t) => t.status === 'todo' || t.status === 'doing')) {
  block('The board is empty: there is nothing for you to do, and the lead has not been asked. End your turn and wait: work arrives as a message (and as a task). If you found something that needs doing, ' + teamCmdText('task add "<title>"') + ' puts it on the board for you.')
}
const asks = readJson(teamFile(team, 'gate-asks.json'), {})
const last = asks[name] ? Date.parse(asks[name]) : 0
let asked = false
if (Date.now() - last > 10 * 60000) {
  const waiting = mine.find((t) => t.status === 'todo')
  const text = name + ' needs a task: it tried to work (' + tool + (what && what !== tool ? ': ' + what : '') + ') with nothing in Doing' + (waiting ? ' (its ' + waiting.id + ' waits for ' + waiting.after + ')' : '') + '. Add one: team task add "…" --for ' + name + ' , or tell it to wait.'
  const r = spawnSync('node', [TEAM_JS, 'report', text, '--team', team], { encoding: 'utf8', env: env })
  asked = r.status === 0
  if (asked) { asks[name] = new Date().toISOString(); writeJson(teamFile(team, 'gate-asks.json'), asks) }
}
const recent = !asked && Date.now() - last <= 10 * 60000
if (!asked && !recent) block('You have no task on the board, and the board could not reach the lead to ask for one. Ask it yourself with: ' + teamCmdText('report "I need a task on the board"') + ' , then end your turn and wait. To check for an open task: ' + teamCmdText('task next'))
block((asked ? 'You have no task on the board, so the board has asked the lead for one for you.' : 'You have no task on the board; the lead was already asked for one at ' + new Date(last).toLocaleTimeString() + '.')
  + ' End your turn now and wait: the task arrives as a message. When it does, take it with: ' + teamCmdText('task take <id>') + ' . To check for an open task yourself: ' + teamCmdText('task next'))
}

if (process.argv[1] && (() => { try { return fileURLToPath(import.meta.url) === realpathSync(resolve(process.argv[1])) } catch { return false } })()) {
  let input = {}
  try { input = JSON.parse(readFileSync(0, 'utf8') || '{}') } catch {}
  const r = runGate(process.argv.slice(2), input)
  if (r.out) process.stdout.write(r.out)
  if (r.err) process.stderr.write(r.err)
  process.exitCode = r.code
}
