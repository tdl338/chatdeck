#!/usr/bin/env node
// The task-board gate: a Claude Code PreToolUse hook that every non-lead team member runs with
// (team.mjs starts members with --settings pointing at it). A member may work only on a board task it
// has taken (status "doing"). Without one it may read, look around and use the team and hc commands,
// to take a task or ask the lead for one; everything else is refused with an explanation.
//   node taskgate.mjs --team <id> --name <member>     (stdin: the hook's JSON)
import { readFileSync, statSync, realpathSync, appendFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { join, resolve, dirname } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { HOME, SESSIONS, doneIdsOf, byRank, boardOf, claimNext, withBoardLock, addDecision, changeTask, addTask, addFyi, appendLog, readJson, writeJson, teamFile, readLog, requestsOf, questionsOf } from './teamkit.mjs'
import { openSync, readSync, fstatSync, closeSync } from 'node:fs'
import { ruleClass } from './approvals.mjs'
import { readPolicies, policyFile, covers, logUse } from './policy.mjs'
import { shellOf, simpleCommands, withChecks, stripWrappers, redirectAt, checkRules, allowedKinds, leadHeavy, leadDelegateText, LEAD_OVERRIDE, onceKinds, folderWalk, variablesOf } from './gaterules.mjs'
import { snapshot as wipSnapshot } from './wip.mjs'
import { loadDenylist, commitDenyHits } from './release.mjs'
import { decide, readOnlyCmd } from './autoapprove.mjs'
import { switchState, logVerdict, runJudge } from './autoapproveio.mjs'
import { teamInfo } from './teamkit.mjs'
import { unfiledQuestions } from './questions.mjs'
import { readRules, gitAuthorFor, repoOf } from './rules.mjs'
import { commitAuthorRule, auditRule, auditAllowed, memberRemoteRule, fetchAllowed, askUserRule, keyRule, pickaxeAllRule, readOnlyRule, commitCalls } from './gaterules.mjs'
import { scopeOpen, SCOPE_LOCKED_TEXT } from './teamkit.mjs'
import { crossTeamRead, linkCommandIn, isLinked } from './links.mjs'
import { publishOf, publishCheck, draftOf, designLint, designWarning, isDesignRole } from './artifactcheck.mjs'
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
  const later = [], went = () => { for (const f of later) { try { f() } catch {} } } // what is recorded only once the whole gate has let the call through
  try {
    gate(args, input || {}, env, cwd, out, err, later)
    went(); return { code: 0, ...io }
  } catch (e) {
    if (e instanceof GateExit) { if (e.code === 0) went(); return { code: e.code, ...io } }
    if (e && e.code === 'BOARD') return { code: 2, out: io.out, err: io.err + 'Blocked by the team\'s task board. ' + e.message + '\n' } // refused, not a failed hook: that would let the call through
    throw e
  }
}

function gate(args, input, env, cwd, out, err, later) {
const argv = args
const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null }
const team = arg('--team'), name = arg('--name')
// --reads-only: the lead runs this hook only for the re-read guard below, not the task board.
const tool = input.tool_name || ''
const ti = input.tool_input || {}
// T167: a gate ask that the auto-approver approved is answered "allow" only once the rest of the gate (the board) has let the call through.
let autoAllow = null
// A34 item 5: a design-lint warning for the model rides on the allow (additionalContext); the call itself goes ahead.
let lintNote = null
const allow = () => { if (autoAllow || lintNote) out(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', ...(autoAllow ? { permissionDecision: 'allow', permissionDecisionReason: autoAllow } : {}), ...(lintNote ? { additionalContext: lintNote } : {}) } })); throw new GateExit(0) }
if (!team || !name || env.CHATDECK_NO_GATE) allow()
const event = arg('--event') || 'pre-tool'
const isLeadHook = argv.includes('--reads-only')

// ---- T167: a permission prompt Claude Code is about to show (PermissionRequest). Never-list, then the allow-list, then the Tier 2 judge; an approval is
// answered "allow", anything else is no answer (the person sees the prompt as before). Any error: no answer. Not through the helper (the judge takes seconds).
if (event === 'permission-request') {
  try {
    const st = switchState(HOME, team)
    if (st.on) {
      const ctx = autoCtx(team, name, input, env, cwd)
      let d = decide(tool, ti, ctx)
      if (d.verdict === 'judge') {
        const task = (boardOf(team).tasks.find((t) => t.owner === name && t.status === 'doing') || {}).title
        const j = env.CHATDECK_NO_JUDGE ? { verdict: 'person', reason: 'the judge is off here (CHATDECK_NO_JUDGE)' } : runJudge(tool, ti, { task, decisions: ctx.decisions, env })
        d = { verdict: j.verdict, tier: 2, rule: 'judge', reason: j.reason + (j.ms != null ? ' (' + j.ms + ' ms)' : '') }
      }
      logVerdict(HOME, { team, member: name, tool, ti, d, via: 'prompt' })
      if (d.verdict === 'approve') out(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } }))
    }
  } catch {}
  allow()
}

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
  // T108, the lead's check: a member's report that arrived this turn holds a question for the person, and the turn is ending with no team ask
  // (and no answer, decision or withdrawal) after it. Blocked once per set of questions, with the list.
  if (isLeadHook && !input.stop_hook_active && !env.CHATDECK_NO_STOP_CHECK) {
    try {
      // Reports arrive as team-message blocks: the message that started the turn, and ones injected mid-turn (user entries, also next to tool results, or attachments). Walk back to the last real
      // message (not a team message), then forward in order: a report counts until a team ask / answer / decided comes after it.
      const lines = readFileSync(input.transcript_path, 'utf8').trim().split('\n').slice(-600).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
      const textsOf = (e) => {
        const c = e.message && e.message.content, out = []
        if (typeof c === 'string') out.push(c); else if (Array.isArray(c)) for (const x of c) if (x && x.type === 'text' && typeof x.text === 'string') out.push(x.text)
        const a = e.attachment; if (a) for (const v of [a.prompt, a.content, a.text, a.message]) if (typeof v === 'string') out.push(v)
        return out.join('\n')
      }
      const isTeam = (tx) => /^\s*<(hc\b|team-message\b)/.test(String(tx).replace(/^\s*<pasted_content\b[^>]*>\s*/, ''))
      let start = 0
      for (let i = lines.length - 1; i >= 0; i--) { const e = lines[i]; if (e.type === 'user' && !e.isMeta) { const c = e.message && e.message.content; if (Array.isArray(c) && c.some((x) => x.type === 'tool_result')) continue; if (!isTeam(textsOf(e))) { start = i; break } } }
      const texts = []
      for (const e of lines.slice(start)) {
        if (e.type === 'assistant' && Array.isArray(e.message && e.message.content)) { for (const x of e.message.content) if (x.type === 'tool_use' && /\bteam(?:\.mjs["']?|\.cmd)?\s+(ask|answer|decided)\b/.test(String((x.input && (x.input.command || x.input.code)) || ''))) texts.length = 0 ; continue }
        if (e.type !== 'user' && e.type !== 'attachment') continue
        for (const m of textsOf(e).matchAll(/<team-message\b[^>]*\bfrom="([^"]+)"[^>]*>([\s\S]*?)<\/team-message>/g)) if (m[1] !== 'watchdog') texts.push({ from: m[1], text: m[2] })
      }
      const open = texts.length ? unfiledQuestions(texts, questionsOf(team).filter((q) => q.status !== 'withdrawn').map((q) => q.q)) : []
      if (open.length) {
        const f = teamFile(team, 'stop-nudges.json'), N = readJson(f, {}), key = 'lq|' + open.map((x) => x.line).join('|').slice(0, 300)
        if (!(N[name] && N[name].key === key)) {
          N[name] = { key, at: new Date().toISOString() }; writeJson(f, N)
          appendLog(team, { kind: 'watch', from: 'board', to: name, text: 'turn ended with ' + open.length + ' unfiled question(s) from a report: asked once' })
          out(JSON.stringify({ decision: 'block', reason: 'Before you end your turn: a report this turn holds ' + open.length + ' question' + (open.length > 1 ? 's' : '') + ' for the person and none went to team ask:\n' + open.slice(0, 6).map((x) => '- ' + x.line + ' (' + x.from + ')').join('\n') + '\nFile each with ' + teamCmdText('ask "<question>" --options "a|b" --default a --reversible yes --deadline 4h') + ', or answer it yourself with ' + teamCmdText('decided "<what>"') + ' if it was already settled. This reminder comes only once.' }))
        }
      }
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
  const SETTINGS_REL = /(^|[\s"'`(=,>])\.claude[\\/]settings(\.local)?\.json\b|[\\/]\.claude[\\/]settings(\.local)?\.json\b/i
  const writesFile = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool) && SETTINGS_REL.test(' ' + String(ti.file_path || ti.notebook_path || ''))
  const shellText = tool === 'Bash' || tool === 'PowerShell' ? String(ti.command || '') : tool === 'REPL' ? String(ti.code || '') : ''
  const shellWrites = shellText && SETTINGS_REL.test(shellText) && /(\btee\b|Set-Content|Add-Content|Out-File|\bsed\s+-i|\b(cp|mv|Copy-Item|Move-Item|Remove-Item|rm)\b|\b(write|edit)\s*\(|writeFile|appendFile|update-config)/i.test(shellText)
  // A redirect into a file; 2>/dev/null and 2>&1 on a command that reads them write nothing. What eval runs is not taken apart: any > in it counts.
  const redirects = shellText && SETTINGS_REL.test(shellText) && (tool === 'REPL' || /\beval\b/.test(shellText) ? shellText.includes('>') : simpleCommands(shellOf(tool, ti)).some((raw) => raw.some((_x, i) => { const m = redirectAt(raw, i); return m && !/^(&(\d+|-)|\/dev\/null|\$null)$/i.test(m[1] || raw[i + 1] || '') })))
  // awk writes by itself: print > "file".
  const awk = shellText && SETTINGS_REL.test(shellText) && simpleCommands(shellOf(tool, ti)).some((raw) => { const w = stripWrappers(raw); return /^[gmn]?awk$/.test((w[0] || '').replace(/^.*\//, '')) && w.some((x) => />/.test(x) && SETTINGS_REL.test(x)) })
  if (writesFile || shellWrites || redirects || awk) {
    err('Not changed: Claude Code\'s settings (permission rules among them) are the person\'s to change, not a team session\'s. To propose a permission rule, run ' + teamCmdText('perms') + ' to see the proposals and tell ' + (isLeadHook ? 'the person' : 'the lead') + ' which one you need' + (isLeadHook ? ' (team ask "Allow <rule>?", or ask them to use Permissions in Coordination)' : ' (team report)') + '; the person allows it in Coordination > Permissions. If the person asked for this change in your chat, ask them to apply it there.\n')
    throw new GateExit(2)
  }
}

// ---- T212 (A56), lead and members: Chatdeck's Anthropic key is not for a team session (bin/gaterules.mjs keyRule): no naming it, no api.anthropic.com, no dump of a
// Chatdeck process's environment, no hc run/exec. Nothing is looked up: the text alone decides.
{
  const r = keyRule(tool, ti)
  if (r) { try { appendLog(team, { kind: 'gate', from: name, to: 'team', text: 'refused a command that reaches for Chatdeck\'s Anthropic key (' + r.message.slice(10, 90).replace(/\.\s.*$/, '') + ')' }) } catch {} ; err(r.message + '\n'); throw new GateExit(2) }
}

// ---- The person's standing rules that compile to a check (A33 items 1-3; bin/rules.mjs, gaterules.mjs), lead and members:
// a commit in a repo with a git-author rule is made as that author; an audit/scan team only reads external systems and downloads nothing
// unless the person allowed it. Cheap when they do not apply: rules.json is read only for a git commit, team.json only for MCP and network commands.
{
  if ((tool === 'Bash' || tool === 'PowerShell') && /\bgit\b/.test(String(ti.command || '')) && /\bcommit\b/.test(String(ti.command || ''))) {
    if (readRules(HOME).some((r) => r.kind === 'git-author')) {
      const r = commitAuthorRule(tool, ti, { cwd: input.cwd || cwd, env, home: homedir(),
        expectFor: (dir) => gitAuthorFor(HOME, repoOf(dir)),
        configAuthor: (dir) => { const g = (k) => { const x = spawnSync('git', ['-C', dir, 'config', k], { encoding: 'utf8' }); return x.status === 0 ? x.stdout.trim() : '' }; return { name: g('user.name'), email: g('user.email') } } })
      if (r) { try { appendLog(team, { kind: 'gate', from: name, to: 'team', text: 'refused a commit with the wrong author (' + r.message.slice(10, 120) + ')' }) } catch {} ; err(r.message + '\n'); throw new GateExit(2) }
    }
  }
  // T211 item 9: in Chatdeck's own repository (public: mods/chatdeck/mod.json at its top), a commit whose message or staged change matches the
  // release denylist is refused at the commit, not at release time. The words are never repeated: line numbers and places only.
  if ((tool === 'Bash' || tool === 'PowerShell') && /\bgit\b/.test(String(ti.command || '')) && /\bcommit\b/.test(String(ti.command || ''))) {
    const calls = commitCalls(shellOf(tool, ti), input.cwd || cwd, homedir(), env)
    for (const c of calls) {
      const g = (...a) => { const x = spawnSync('git', ['-C', c.dir, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); return { code: x.status, out: (x.stdout || '').trim() } }
      const top = g('rev-parse', '--show-toplevel'); if (top.code !== 0 || !existsSync(join(top.out, 'mods', 'chatdeck', 'mod.json'))) continue
      const dl = loadDenylist(join(HOME, 'chatdeck-data')); if (dl.error) break
      const hits = commitDenyHits(g, dl.patterns, { text: ti.command, all: c.all, messageFiles: c.files || [], add: c.add || [], tracked: c.tracked || [], force: Boolean(c.force), dir: c.dir })
      if (hits.length) { try { appendLog(team, { kind: 'gate', from: name, to: 'team', text: 'refused a commit that matches the release denylist (' + hits.length + ' places)' }) } catch {} ; err('Not run: this commit in Chatdeck\'s public repository matches the release denylist (client or person names; the words are not repeated here): ' + hits.slice(0, 8).join('; ') + (hits.length > 8 ? '; ...' : '') + '. Take the names out (refer to teams and clients by id), git add again, and commit.\n'); throw new GateExit(2) }
    }
  }
  // T211 items 3 and 4 (lead and members): no AskUserQuestion; no git log -S/-G over every branch without a path filter.
  {
    const r = askUserRule(tool, isLeadHook) || ((tool === 'Bash' || tool === 'PowerShell') && /\bgit\b/.test(String(ti.command || '')) ? pickaxeAllRule(tool, ti) : null)
    if (r) { try { appendLog(team, { kind: 'gate', from: name, to: 'team', text: 'refused ' + (r.kind === 'ask-user' ? 'AskUserQuestion' : 'a git log -S/-G over every branch: ' + String(ti.command).slice(0, 100)) }) } catch {} ; err(r.message + '\n'); throw new GateExit(2) }
    // T211 item 5: a member whose Doing task is read-only changes only its output file (and the team's specs/scout, temp folders).
    if (!isLeadHook && ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash', 'PowerShell'].includes(tool)) {
      const ro = boardOf(team).tasks.find((t) => t.owner === name && t.status === 'doing' && t.read_only)
      if (ro) {
        const x = readOnlyRule(tool, ti, { output: ro.read_only.output, allow: [teamFile(team, 'specs'), teamFile(team, 'scout'), tmpdir(), '/tmp', '/private/tmp'], cwd: input.cwd || cwd, home: homedir(), env, task: ro.id })
        if (x) { try { appendLog(team, { kind: 'gate', from: name, to: 'team', text: 'refused a change in read-only ' + ro.id + ': ' + (tool === 'Bash' || tool === 'PowerShell' ? String(ti.command).slice(0, 100) : tool + ' ' + (ti.file_path || ti.notebook_path || '')) }) } catch {} ; err(x.message + '\n'); throw new GateExit(2) }
      }
    }
  }
  if (!isLeadHook && (tool === 'Bash' || tool === 'PowerShell') && /\bgit\b/.test(String(ti.command || '')) && /\b(fetch|pull|remote)\b/.test(String(ti.command || ''))) {
    const r = memberRemoteRule(tool, ti, fetchAllowed(readJson(teamFile(team, 'decisions.json'), [])))
    if (r) { try { appendLog(team, { kind: 'gate', from: name, to: 'team', text: 'refused a fetch/pull: ' + String(ti.command).slice(0, 100) }) } catch {} ; err(r.message + '\n'); throw new GateExit(2) }
  }
  if (/^mcp__/.test(tool) || ((tool === 'Bash' || tool === 'PowerShell') && /\b(curl|wget|gh|aws|gsutil|scp|rsync|http|https|xh)\b/.test(String(ti.command || '')))) {
    const kind = String((teamInfo(team) || {}).kind || '')
    if (kind === 'audit' || kind === 'scan') {
      const r = auditRule(tool, ti, auditAllowed(readJson(teamFile(team, 'decisions.json'), [])))
      if (r) { try { appendLog(team, { kind: 'gate', from: name, to: 'team', text: 'audit rule refused ' + r.kind + ': ' + (tool === 'Bash' ? String(ti.command).slice(0, 100) : tool) }) } catch {} ; err(r.message + '\n'); throw new GateExit(2) }
    }
  }
}

// ---- Fixed rules (PreToolUse, lead and members; bin/gaterules.mjs, no Jev, no network): never git push, gh pr create/merge, gh release or write
// into the installed Chatdeck (~/.config/herdr-app) or ~/.local/bin unless the person said so (team decided "allow push"); rm -r outside the
// member's worktree is put to the person as a question. The text is looked at first, and only a hit reads the decisions.
{
  const first = checkRules(tool, ti, { ...tier0Ctx(team, input.cwd || cwd), cwd: input.cwd || cwd, env, team, allowed: new Set() })
  if (first) {
    const allowed = allowedKinds(readJson(teamFile(team, 'decisions.json'), []))
    const wt = (readJson(teamFile(team, 'worktrees.json'), {})[name] || {}).path
    // Standing authorizations (team policy): they can relax install and rm for a path they name, never push, pr, merge or release. Each use is logged.
    const policies = readPolicies(policyFile(HOME)), used = []
    const r = checkRules(tool, ti, { ...tier0Ctx(team, input.cwd || cwd), cwd: input.cwd || cwd, worktree: wt, env, team, allowed,
      policy: policies.length ? (info) => covers(policies, { ...info, team, gate: true, appHome: HOME, lead: isLeadHook }) : undefined,
      policyUsed: (p, info) => used.push({ p, info }) })
    // Logged only when the whole command went ahead: a use inside a command that another rule then refused did not happen.
    if (!r) for (const { p, info } of used) later.push(() => { logUse(HOME, { policy: p.id, kind: info.kind, target: info.target, team, member: name, via: 'gate' }); try { appendLog(team, { kind: 'policy', from: name, to: 'board', text: 'standing authorization ' + p.id + ' (' + p.kind + ') let ' + info.kind + ' of ' + info.target + ' go ahead' }) } catch {} })
    // Every outcome of a fixed rule is recorded for the rollups (bin/approvals.mjs): the rule and a class, never the command. A rule that would have fired but did not
    // was let through by a standing authorization or by the person's decision.
    const logGate = (outcome, by) => { try { appendFileSync(join(HOME, 'chatdeck-data', 'approvals.jsonl'), JSON.stringify({ t: new Date().toISOString(), ev: 'gate', team, member: name, tool, cls: ruleClass(first.kind, ''), rule: first.kind, outcome, by }) + '\n') } catch {} }
    if (r) logGate(r.action, 'rule'); else logGate('allow', used.length ? 'policy' : 'decision')
    // R9: every kind opened by "allow <kind> once" that this command hit is closed by this first use: one forbid is recorded (and logged), so nobody toggles it back by hand.
    // A kind was hit when the command is refused again with that kind taken out of the allowed set.
    // Only when the call goes ahead: refused by the board below, the permission is still there for the next try.
    if (!r) later.push(() => {
      const f = teamFile(team, 'decisions.json'), all = readJson(f, []), open = allowedKinds(all)
      const spent = [...onceKinds(all)].filter((k) => open.has(k) && (() => { const a = new Set(open); a.delete(k); const x = checkRules(tool, ti, { cwd: input.cwd || cwd, worktree: wt, env, team, allowed: a }); return Boolean(x && x.kind === k) })())
      if (spent.length) {
        const { d } = addDecision(team, { by: 'team', in: name, text: 'forbid ' + spent.join(', ') + ' -- once used by ' + name, at: new Date().toISOString() })
        appendLog(team, { kind: 'decision', from: 'team', to: 'lead', text: d.id + ': permissions: ' + spent.join(', ') + ' closed (the one-time allow was used by ' + name + ')' })
      }
    })
    // T167: a gate ask goes past the auto-approver (Tier 1 only, no judge here). Its asks are all on the never-list today, so this logs "sent to the person";
    // an approval would answer "allow" after the board check below. Any error: the ask, exactly as before.
    if (r && r.action === 'ask') {
      let d = null
      try { if (switchState(HOME, team).on) { d = decide(tool, ti, { ...autoCtx(team, name, input, env, cwd), worktree: wt }); if (d.verdict === 'judge') d = { ...d, verdict: 'person', reason: 'the gate asks; the judge only sees prompts' }; logVerdict(HOME, { team, member: name, tool, ti, d, via: 'gate' }) } } catch { d = null }
      if (d && d.verdict === 'approve') autoAllow = 'Approved by Chatdeck (auto-approve, ' + d.rule + '): ' + d.reason
      else { out(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: r.message } })); allow() }
    }
    if (r) { err(r.message + '\n'); throw new GateExit(2) }
  }
}

// ---- T213 (bin/links.mjs), lead and members: only the person links teams; a session reads only its own team's folder, and a lead also
// the board, decisions, specs and requests of a team the person linked with its own. Writes there are refused by the fixed rules below.
if (event === 'pre-tool') {
  const lk = linkCommandIn(tool, ti)
  // The Chatdeck system team debugs every team, so it keeps reading their folders; only the link rule applies to it.
  const sys = !lk && !!(teamInfo(team) || {}).system
  const r = lk ? { message: lk } : sys ? null : crossTeamRead(tool, ti, { team, lead: isLeadHook || name === 'lead', home: HOME, cwd: input.cwd || cwd, linked: (o) => isLinked(HOME, team, o) })
  if (r) { try { appendLog(team, { kind: 'gate', from: name, to: 'team', text: 'refused: ' + r.message.slice(0, 160) }) } catch {} ; err(r.message + '\n'); throw new GateExit(2) }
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
// A33 item 3: a new team's lead asks its scope round first. Until it is answered (teamkit scopeOpen) the lead may read and use team commands,
// but not edit outside its team's specs/scout, call MCP tools (team start and team task add are refused by team.mjs itself).
if (isLeadHook && (/^mcp__/.test(tool) || ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) && !env.CHATDECK_NO_SCOPE_GATE) {
  const p = String(ti.file_path || ti.notebook_path || '').replace(/\\/g, '/')
  const teamDocs = ['specs', 'scout'].map((x) => join(HOME, 'chatdeck-data', 'teams', team, x).replace(/\\/g, '/') + '/')
  const own = p && (teamDocs.some((d) => resolve(p).replace(/\\/g, '/').startsWith(d)) || /\/\.claude\/projects\/[^/]+\/memory(\/|$)/.test(p))
  if (!own && !scopeOpen(team)) {
    err('Not yet: ' + (/^mcp__/.test(tool) ? tool + ' (an MCP call)' : 'editing ' + (p || 'that file')) + ' waits for the scope round: ' + SCOPE_LOCKED_TEXT + '\n')
    throw new GateExit(2)
  }
}
// T113: the lead delegates heavy work (installs, releases, merges, test-suite runs, long builds) to a member or a short helper.
// A soft refusal with the command to run instead. CHATDECK_LEAD_SELF=<why> in front of the command (or in the environment) lets it through for an emergency, and is logged.
if (isLeadHook && tool === 'Bash' && !env.CHATDECK_NO_DELEGATE_GUARD) {
  const cmd = String(ti.command || ''), heavy = leadHeavy(cmd)
  if (heavy) {
    const why = (LEAD_OVERRIDE.exec(cmd) || [])[1] || env.CHATDECK_LEAD_SELF
    if (why) { try { appendLog(team, { kind: 'gate', from: name, to: 'team', text: 'lead ran ' + heavy.what + ' itself (' + why + '): ' + cmd.replace(/\s+/g, ' ').slice(0, 160) }) } catch {} ; allow() }
    err(leadDelegateText(heavy, cmd)); throw new GateExit(2)
  }
}
// A34 items 4 and 5 (bin/artifactcheck.mjs; lead and members): an Artifact publish needs a "left out:" line, else it is refused with what to add.
// A design role gets a lint warning (title banners, long paragraphs), never a refusal.
// CHATDECK_NO_ARTIFACT_CHECK=1 turns it off. A publish that passed is remembered per page, so a later patch of other files goes through.
function artifactGuard() {
  if (env.CHATDECK_NO_ARTIFACT_CHECK) return
  const pub = publishOf(tool, ti); if (!pub) return
  const f = teamFile(team, 'artifact-ok.json'), ok = readJson(f, {})
  const r = publishCheck(pub, { passedBefore: Boolean(pub.slug && ok[pub.slug]) })
  if (r) {
    try { appendLog(team, { kind: 'gate', from: name, to: 'team', text: 'Artifact publish refused: missing ' + r.missing.map((x) => x.split(' (')[0]).join(' and ') + (pub.slug ? ' (page ' + pub.slug + ')' : '') }) } catch {}
    err(r.message + '\n'); throw new GateExit(2)
  }
  if (pub.slug) { try { ok[pub.slug] = new Date().toISOString(); writeJson(f, ok) } catch {} }
  let role = ''; try { for (const e of readLog(team)) if ((e.kind === 'start' || e.kind === 'resume') && e.to === name && e.role) role = e.role } catch {}
  if (isDesignRole(role)) { const findings = designLint(draftOf(pub)); if (findings.length) lintNote = designWarning(findings) }
}
artifactGuard()

if (isLeadHook) allow()

// ---- Branch switching in a shared folder (PreToolUse, members): "git checkout <branch>" / "git switch" changes the
// files of everyone working in that folder. Allowed in the member's own worktree or a folder nobody else uses.
function gitGuard() {
  const text = tool === 'Bash' || tool === 'PowerShell' ? String(ti.command || '') : tool === 'REPL' ? [...String(ti.code || '').matchAll(/\$`([^`]*)`/g)].map((m) => m[1]).join(' ; ') : ''
  if (!/\bgit\b/.test(text) || !/\b(checkout|switch)\b/.test(text)) return
  const cwd0 = input.cwd || cwd
  let hit = null; const line = tool === 'REPL' ? text : shellOf(tool, ti), F = folderWalk(cwd0, { env, sub: variablesOf(line, undefined, env).sub })
  // Command by command, as the other rules read them: also on a line of its own, after a pipe or &, in $( ), and behind env, timeout and the like.
  for (const raw of withChecks(simpleCommands(line))) {
    F.enter(raw); const w = stripWrappers(raw), prog = (w[0] || '').replace(/^.*[\\/]/, '').toLowerCase()
    if (F.cd(w)) continue
    if (!/^git(\.exe)?$/.test(prog)) continue
    let i = 1, dir = F.cur; while (i < w.length && w[i].startsWith('-')) { if (w[i] === '-C') dir = F.dir(dir, w[i + 1] || '.'); i += /^-[Cc]$|^--(git-dir|work-tree|namespace)$/.test(w[i]) ? 2 : 1 }
    if (w[i] !== 'checkout' && w[i] !== 'switch') continue
    // Restoring files (checkout -- path, checkout <ref> -- path) changes no branch.
    if (w[i] === 'checkout' && w.slice(i + 1).includes('--')) continue
    if (w.slice(i + 1).some((x) => /^(--help|-h|-p|--patch)$/.test(x))) continue
    hit = { dir: dir || cwd0, cmd: w.join(' ') }; break // a folder that can't be told: the session's own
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
      // Several tool calls can ask at once: only the first one adds it.
      const t = withBoardLock(team, () => {
        if (boardOf(team).tasks.some((x) => x.fromPerson === pm.id)) return null
        const x = addTask(team, { title, notes: pm.text.length > 90 ? pm.text.slice(0, 1500) : '', owner: name }, 'you')
        return changeTask(team, x.id, { status: 'doing', fromPerson: pm.id, takenAt: new Date().toISOString() }, 'you', 'given directly by you, so in Doing')
      })
      if (!t) allow()
      appendLog(team, { kind: 'task', from: 'you', to: name, text: t.id + ' given directly: ' + title, task: t.id })
      addFyi(team, { to: 'lead', from: 'board', text: 'The person gave ' + name + ' work directly; it is on the board as ' + t.id + ' "' + title + '", in Doing. Plan around it; no reply needed.' })
      allow()
    }
  }
}

// Allowed without a task: reading and finding things, waiting, skills, and the team's own commands.
const READ_ONLY = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'WebFetch', 'WebSearch', 'Poll', 'Skill', 'ToolSearch', 'TodoRead', 'TodoWrite', 'ListAgents', 'Monitor', 'TaskOutput', 'BashOutput', 'ExitPlanMode'])
if (READ_ONLY.has(tool)) allow()
const teamCmd = (c) => !/^\s*(team(\.cmd)?|node\s+["']?[^"'\s]*team\.mjs["']?)\s+(--team\s+\S+\s+)?(check|install-dev|ship|release)\b/i.test(String(c)) && /^\s*(team(\.cmd)?|hc(\.exe)?|node\s+["']?[^"'\s]*team\.mjs["']?)\s/i.test(String(c) + ' ')
// Split at && || ; outside quotes only: a quoted message may contain them ("Go ahead; tree is yours.").
// A quoted path to team.mjs is the program, not a message: that is how the gate's own refusals write the command.
// Every command in the line counts (a new line, a pipe, & and $( ) begin one too); what only shapes or feeds the team command's text may be there.
const noFile = (raw) => raw.some((_x, i) => { const m = redirectAt(raw, i); return m && !/^(&(\d+|-)|\/dev\/null)$/.test(m[1] || raw[i + 1] || '') }) // it writes a file
const readsOnly = (raw) => { const w = stripWrappers(raw); return readOnlyCmd({ raw, w, name: String(w[0] || '').replace(/^.*[\\/]/, ''), args: w.slice(1) }) }
const teamOnly = (c) => { const cmds = simpleCommands(c).map((raw) => ({ raw, w: stripWrappers(raw) })).filter((x) => x.w.length); let any = false
  return cmds.every(({ raw, w }) => {
    const js = w[0] === 'node' && /(^|[\\/])team\.mjs$/.test(w[1] || ''), prog = w[0].replace(/^.*[\\/]/, '').toLowerCase()
    if (js || /^(team(\.cmd)?|hc(\.exe)?)$/.test(prog)) { let i = js ? 2 : 1; if (w[i] === '--team') i += 2; if (!prog.startsWith('hc') && /^(check|install-dev|ship|release)$/i.test(w[i] || '')) return false; any = true; return !noFile(raw) }
    // The rest only reads (no redirect into a file, no sort -o), or takes the text apart: awk, and python -c or node -e that open and run nothing.
    if (readsOnly(raw)) return true
    if (/^(tee)$/.test(prog)) return w.slice(1).every((x) => x.startsWith('-') || x === '/dev/null')
    if (/^[gmn]?awk$/.test(prog)) return !noFile(raw) && !w.some((x) => />|\bsystem\s*\(|\|/.test(x.replace(/[<>]=?\s*-?\d|\|\|/g, '')))
    return !noFile(raw) && (/^python3?$/.test(prog) && w[1] === '-c' || prog === 'node' && /^-(e|p|pe)$/.test(w[1] || '')) && !/\b(open|exec|eval|compile|subprocess|os|shutil|pathlib|Path|socket|urllib|requests|child_process|fs|require|fetch|write_text|writeFile\w*|__import__)\b/.test(w[2] || '')
  }) && any }
const split = (c) => String(c).replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, (m) => (/^.(?:[^`]*[\\/])?team\.mjs.$/.test(m) && !m.includes('$(') ? 'team.mjs' : '""')).split(/\s*(?:&&|\|\||;)\s*/).filter(Boolean)
if (tool === 'Bash' && ti.command && split(ti.command).every(teamCmd) && teamOnly(ti.command)) allow()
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
const block = (m) => { err('Blocked by the team\'s task board (' + tool + '). ' + m + ' You can still read files and use team and hc commands.' + (tool === 'Bash' && /^\s*team\b[^']*"[^"]*`/.test(String(ti.command || '')) ? ' (Backticks inside double quotes run as a command: put a message that holds them in single quotes.)' : '') + '\n'); throw new GateExit(2) }
const taken = () => ({ takenAt: new Date().toISOString() }) // where the diff in the done report starts (evidence.mjs)
const tookIt = (t, how) => {
  appendLog(team, { kind: 'task', from: name, to: 'board', text: t.id + ' taken (by the board, ' + how + '): ' + t.title, task: t.id })
  block('You had no task in Doing, so the board took ' + t.id + ' for you: "' + t.title + '".' + (t.notes ? ' Its notes: ' + t.notes.replace(/\s+/g, ' ') : '') + ' It is now yours, in Doing. Run your last step again; this time it is allowed. When the task is finished: ' + teamCmdText('task done ' + t.id + ' "<what you did>"'))
}
const ready = (t) => t.status === 'todo' && (!t.after || doneIds.has(t.after))
const mineReady = [...mine].sort(byRank).find(ready)
if (mineReady) tookIt(changeTask(team, mineReady.id, { owner: name, status: 'doing', ...taken() }, name, 'assigned to it') || mineReady, 'assigned to it')
// Another tool call of this member may have taken one meanwhile: one task is enough.
const open = withBoardLock(team, () => (boardOf(team).tasks.some((t) => t.owner === name && t.status === 'doing') ? 'has one' : claimNext(team, name, taken(), 'the next open task')))
if (open === 'has one') allow()
if (open) tookIt(open, 'the next open task')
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

// ---- T167: what the gate's Tier 0 and the auto-approver need to know about the team (bin/gaterules.mjs, bin/autoapprove.mjs) ----------------
/** Tier 0 (c): abs is git-ignored inside a git work tree, is not its root or .git, and nothing under it is tracked. */
export function gitIgnored(abs) {
  let dir = dirname(abs)
  for (let i = 0; i < 40 && dir !== '/'; i++) { try { if (statSync(dir).isDirectory()) break } catch {} dir = dirname(dir) }
  try { const real = realpathSync(dir); abs = real + abs.slice(dir.length); dir = real } catch { return false } // git answers with real paths (/private/var, not /var)
  const g = (args, d) => spawnSync('git', ['-C', d, ...args], { encoding: 'utf8', timeout: 3000 })
  const top = g(['rev-parse', '--show-toplevel'], dir); if (top.status !== 0) return false
  const root = String(top.stdout).trim(); if (!root || abs === root || !abs.startsWith(root + '/')) return false
  if (abs.slice(root.length + 1).split('/').includes('.git')) return false
  if (g(['check-ignore', '-q', '--', abs], root).status !== 0) return false
  const ls = g(['ls-files', '--', abs], root); return ls.status === 0 && !String(ls.stdout).trim()
}
/** Tier 0 (d): provenance shows a session of this team wrote under specs/<first folder>, or named it in a shell command. */
function teamCreated(team) {
  return (abs, specsDir) => {
    const first = abs.slice(specsDir.length + 1).split('/')[0]; if (!first) return false
    const sqlite = process.getBuiltinModule && process.getBuiltinModule('node:sqlite'); if (!sqlite || !sqlite.DatabaseSync) return false
    const f = join(HOME, 'chatdeck-data', 'provenance.db'); try { statSync(f) } catch { return false }
    const db = new sqlite.DatabaseSync(f, { readOnly: true })
    try {
      const pre = specsDir + '/' + first
      const esc = (x) => x.replace(/[\\%_]/g, (c) => '\\' + c)
      const h = db.prepare("SELECT 1 AS x FROM hunks h JOIN tool_calls c ON c.id = h.tool_call JOIN sessions s ON s.id = c.session WHERE s.team = ? AND (h.file = ? OR h.file LIKE ? ESCAPE '\\') LIMIT 1").get(team, pre, esc(pre) + '/%')
      if (h) return true
      return Boolean(db.prepare("SELECT 1 AS x FROM tool_calls c JOIN sessions s ON s.id = c.session WHERE s.team = ? AND c.command LIKE ? ESCAPE '\\' LIMIT 1").get(team, '%' + esc(pre) + '%'))
    } finally { try { db.close() } catch {} }
  }
}
function tier0Ctx(team, cwd) {
  let teamCwd; try { teamCwd = (teamInfo(team) || {}).cwd } catch {}
  return { teamCwd, gitIgnored, teamCreated: teamCreated(team) }
}
/** The auto-approver's ctx for one call. */
function autoCtx(team, name, input, env, cwd) {
  const wt = (readJson(teamFile(team, 'worktrees.json'), {})[name] || {}).path
  const policies = readPolicies(policyFile(HOME))
  const gs = readJson(join(teamFile(team, 'gate'), name + '.json'), {})
  const list = Array.isArray(gs.allowedMcpServers) ? gs.allowedMcpServers : null
  // The team's MCP servers by name; a list with URL entries cannot be matched to tool names, so it is left to Claude Code's own allowlist.
  const mcpServers = list && list.every((x) => x && x.serverName) ? list.map((x) => x.serverName) : undefined
  return { ...tier0Ctx(team, input.cwd || cwd), team, cwd: input.cwd || cwd, worktree: wt, home: homedir(), appHome: HOME, env, decisions: readJson(teamFile(team, 'decisions.json'), []),
    policy: policies.length ? (info) => covers(policies, { ...info, team, gate: true, appHome: HOME, lead: false }) : undefined, mcpServers }
}
