// D2 + D3: capturing who changed what, and why, into the code-history database (provdb.mjs). Runs in the helper's prov
// worker (provworker.mjs), never on the agent's path.
//
// The hooks (team.mjs gateSettings) only write the hook's input into a spool folder (bin/chatdeck-hook prov, or
// provspool.mjs where there is no bash) and return. This file reads the spool in order and does the parsing, the
// diffing and the writing:
//   post-tool     Edit / Write / MultiEdit / NotebookEdit: the structured patch Claude Code gives (tool_response) is the hunks.
//                 Bash: the worktree is compared to what it was after the last event (a git tree kept per session,
//                 baselines table): whatever changed is the command's hunks, tool "shell". Edits move the baseline too, so
//                 an edit is never counted again by the next shell command.
//   prompt, session-start   a request is read from the transcript (it knows where a message came from); the baseline is
//                 taken again, so what the person changed between turns is not blamed on the next command.
//   stop          requests read; reasons still missing are looked up again (the transcript may not have been written yet).
// Requests come from the session transcript, not from the prompt hook, because a message that arrives mid-turn (a
// teammate's, queued) never fires UserPromptSubmit but is in the transcript with where it came from.
// Reasons (D3): the assistant's own text just before the tool_use, clipped, copied because Claude Code deletes old transcripts.
import { utimesSync, realpathSync, readdirSync, readFileSync, readSync, openSync, closeSync, fstatSync, statSync, unlinkSync, mkdirSync, renameSync, copyFileSync, existsSync, rmSync } from 'node:fs'
import { join, resolve, isAbsolute, dirname, basename } from 'node:path'
import { spawnSync } from 'node:child_process'
import { HOME, dirOf, boardOf, readJson } from './teamkit.mjs'
import * as P from './provdb.mjs'
import { symbolsForRanges, fingerprints, hunkFingerprint } from './provsym.mjs'

export const spoolDir = () => join(HOME, 'chatdeck-data', 'prov-spool')
const tmpDir = () => join(HOME, 'chatdeck-data', 'prov-tmp')
const END = '\n--chatdeck-end--\n'
const MAX_TEXT = 20000, REASON_MAX = 600, LAG_MS = 60000
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
// Commands that rewrite the worktree with other people's code: the change is not the agent's work.
const TREE_MOVERS = /\bgit\s+(?:-C\s+\S+\s+)?(?:checkout|switch|pull|merge|rebase|reset|stash|cherry-pick|revert|am|restore|worktree)\b/

/** The file as git and the filesystem know it (/var/folders -> /private/var/folders): the agent's path and a git diff's must be the same key. */
export function realFile(f) {
  try { return realpathSync(f) } catch {}
  try { return join(realpathSync(dirname(f)), basename(f)) } catch { return f }
}
/** The key a file is stored under: its path inside the worktree (the same in every worktree and the main checkout, so one question finds all of them); the real path where it is outside the repository. */
export function fileKey(root, file, win = process.platform === 'win32') {
  const sl = (p) => (win ? p.replace(/\\/g, '/') : p) // git names files with /, on Windows too
  const f = sl(realFile(file))
  const r = root ? sl(realFile(root)) : null
  return r && f.startsWith(r + '/') ? f.slice(r.length + 1) : f
}
const clip = (s, n) => (s == null ? null : s.length > n ? s.slice(0, n) : s)

// ---- git -----------------------------------------------------------------------------------------------------------

function git(cwd, args, env = null, max = 64 * 1024 * 1024) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: max, env: env ? { ...process.env, ...env } : process.env })
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' }
}
const rootOf = (cwd) => { if (!cwd) return null; const r = git(cwd, ['rev-parse', '--show-toplevel']); return r.code === 0 ? r.out.trim() : null }
const branchOf = (root) => { const r = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']); return r.code === 0 ? r.out.trim() : null }

/** A git tree of the worktree as it is now (tracked and untracked files that are not ignored), written with a private index. */
function snapshot(root, session) {
  mkdirSync(tmpDir(), { recursive: true })
  const idx = join(tmpDir(), session.replace(/[^\w.-]/g, '_') + '.index')
  const real = git(root, ['rev-parse', '--git-path', 'index'])
  try { rmSync(idx, { force: true }); if (real.code === 0) { const p = real.out.trim(); const src = isAbsolute(p) ? p : resolve(root, p); if (existsSync(src)) {
    copyFileSync(src, idx)
    // The copy keeps the real index's time: git decides which entries are "racily clean" (changed within the same second as
    // the index was written, so its size-and-seconds stat can't be trusted and the content is read) by that time.
    // A fresh time would let an edit of the same size in the same second go unseen.
    const st = statSync(src); utimesSync(idx, st.atime, st.mtime)
  } } } catch {}
  const env = { GIT_INDEX_FILE: idx }
  if (git(root, ['add', '-A', '--', '.'], env).code !== 0) { try { rmSync(idx, { force: true }) } catch {} return null }
  const w = git(root, ['write-tree'], env)
  try { rmSync(idx, { force: true }) } catch {} // made anew each time: left there, every conversation would keep one
  return w.code === 0 ? w.out.trim() : null
}

/** Unified diff text -> [{ file, patches: [{ oldStart, newStart, lines: ['+x', '-y', ' z'] }] }] */
export function parseUnified(text) {
  const files = []
  let f = null, p = null
  const path = (s) => { s = s.replace(/\t.*$/, ''); if (s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1); return s.replace(/^[ab]\//, '') }
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) { f = { file: null, patches: [], binary: false }; files.push(f); p = null; continue }
    if (!f) continue
    if (!p) {
      if (line.startsWith('--- ')) { if (!f.file && line !== '--- /dev/null') f.file = path(line.slice(4)) }
      else if (line.startsWith('+++ ')) { if (line !== '+++ /dev/null') f.file = path(line.slice(4)) }
      else if (line.startsWith('Binary files') || line.startsWith('GIT binary patch')) f.binary = true
    }
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (m) { p = { oldStart: +m[1], newStart: +m[3], lines: [] }; f.patches.push(p); continue }
    if (p && (line[0] === '+' || line[0] === '-' || line[0] === ' ')) p.lines.push(line)
  }
  return files.filter((x) => x.file && !x.binary && x.patches.length)
}

/**
 * One patch (a context diff hunk: lines prefixed '+', '-', ' ') split into hunks, one per run of changed lines, each
 * with its own line range, the old and the new text and the fingerprints of its added lines.
 */
export function hunksOfPatch(oldStart, newStart, lines) {
  const side = [] // the new file's lines of this patch, context included
  const groups = []
  let o = oldStart, n = newStart, g = null
  for (const l of lines) {
    const c = l[0], text = l.slice(1)
    if (c === ' ') { g = null; side.push({ text, added: false }); o++; n++; continue }
    if (!g) { g = { old_start: o, old_lines: 0, new_start: n, new_lines: 0, old: [], add: [] }; groups.push(g) }
    if (c === '-') { g.old.push(text); g.old_lines++; o++ } else { g.add.push(text); g.new_lines++; side.push({ text, added: true }); n++ }
  }
  const fps = fingerprints(side, newStart)
  return groups.map((g) => {
    const mine = fps.filter((f) => f.line >= g.new_start && f.line < g.new_start + g.new_lines)
    return { old_start: g.old_start, old_lines: g.old_lines, new_start: g.new_start, new_lines: g.new_lines, old_text: clip(g.old.join('\n'), MAX_TEXT), new_text: clip(g.add.join('\n'), MAX_TEXT), fingerprint: hunkFingerprint(g.add), fps: mine }
  })
}

/** A whole new file as one hunk. */
function wholeFile(content) {
  const lines = content.split('\n')
  if (lines.length && lines[lines.length - 1] === '') lines.pop()
  const capped = lines.slice(0, 5000)
  return { old_start: 0, old_lines: 0, new_start: 1, new_lines: lines.length, old_text: null, new_text: clip(lines.join('\n'), MAX_TEXT), fingerprint: hunkFingerprint(lines), fps: fingerprints(capped.map((t) => ({ text: t, added: true })), 1) }
}
/** An edit that came without a patch: old and new string, no line numbers. */
function bareEdit(oldS, newS) {
  const lines = String(newS == null ? '' : newS).split('\n')
  return { old_start: null, old_lines: null, new_start: null, new_lines: null, old_text: clip(oldS == null ? null : String(oldS), MAX_TEXT), new_text: clip(lines.join('\n'), MAX_TEXT), fingerprint: hunkFingerprint(lines), fps: fingerprints(lines.map((t) => ({ text: t, added: true })), 1) } // line numbers relative to the new text until it is found in the file
}

/** The file hunks of one Edit / Write / MultiEdit / NotebookEdit result: [{ file, hunks }]. */
export function hunksOfEdit(tool, input, response) {
  const ti = (input && input.tool_input) || {}
  const tr = response && typeof response === 'object' ? response : {}
  let file = tr.filePath || ti.file_path || ti.notebook_path
  if (!file) return []
  const root = input && input.cwd
  if (root && !isAbsolute(file)) file = resolve(root, file)
  if (tool === 'NotebookEdit') return [{ file, hunks: [bareEdit(null, ti.new_source)] }]
  const patch = Array.isArray(tr.structuredPatch) ? tr.structuredPatch : null
  // A new file is one hunk. An overwrite comes with a patch (checked against real Write results: type update, structuredPatch, originalFile null).
  if (tool === 'Write' && tr.type === 'create' && typeof (tr.content ?? ti.content) === 'string') return [{ file, hunks: [wholeFile(tr.content ?? ti.content)] }]
  if (patch && patch.length) return [{ file, hunks: patch.flatMap((x) => hunksOfPatch(x.oldStart, x.newStart, x.lines || [])) }]
  if (tool === 'MultiEdit' && Array.isArray(ti.edits)) return [{ file, hunks: ti.edits.map((e) => bareEdit(e.old_string, e.new_string)) }]
  if (tool === 'Write') return [{ file, hunks: [wholeFile(String(ti.content || ''))] }]
  if (ti.new_string != null || ti.old_string != null) return [{ file, hunks: [bareEdit(ti.old_string, ti.new_string)] }]
  return []
}

// ---- Requests (from the transcript) --------------------------------------------------------------------------------

const textOf = (c) => typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x && x.type === 'text' && !/^\s*<system-reminder/.test(x.text || '')).map((x) => x.text).join('\n') : ''
const SKIP = /^<(local-command|command-|system-reminder|bash-|task-notification)/

/** { text, origin, sender } of one prompt as the transcript has it, or null where it is not a request (Herdr's own notices, commands). */
export function classify(raw, lead) {
  let t = String(raw || '').replace(/<\/?pasted_content(?:\s+id="[^"]*")?\s*>/g, '').trim()
  if (!t || SKIP.test(t)) return null
  if (/^(Herdr|Chatdeck) restarted|^Your usage limit has reset/.test(t)) return null
  const m = /^<(team-message|team-fyi|hc)\b([^>]*)>/.exec(t)
  if (m) {
    const from = (/from="([^"]*)"/.exec(m[2]) || [])[1] || (/^<[^>]*>\s*(?:-\s*)?from\s+([\w.-]+)\s*:/.exec(t) || [])[1] || null
    const inner = t.replace(/^<[^>]*>/, '').replace(/<\/(?:team-message|team-fyi|hc)>\s*$/, '').trim()
    if (from === 'you') return { text: inner, origin: 'person', sender: null } // the person's own words, relayed
    const origin = from === 'watchdog' ? 'watchdog' : !from || from === 'lead' || from === lead ? 'lead' : 'member'
    return { text: t, origin, sender: from }
  }
  if (/^You are (the lead|")/.test(t)) return { text: t, origin: 'lead', sender: lead || null } // the lead's start message
  return { text: t, origin: 'person', sender: null }
}

function scanRequests(db, session, transcript, lead) {
  if (!transcript) return
  const s = P.get(db, 'SELECT scanned FROM sessions WHERE id = ?', session)
  let from = (s && s.scanned) || 0
  let size
  try { size = statSync(transcript).size } catch { return }
  if (from > size) from = 0
  if (size - from > 8e6) from = size - 8e6 // a long resumed session: the recent part is the part that matters
  if (size === from) return
  const fd = openSync(transcript, 'r')
  let buf
  try { buf = Buffer.alloc(size - from); readSync(fd, buf, 0, buf.length, from) } finally { closeSync(fd) }
  const start = from > 0 && from === size - 8e6 ? buf.indexOf(10) + 1 : 0 // cut mid-line: skip to the next one
  const last = buf.lastIndexOf(10)
  if (last < start) return // no complete line yet
  const text = buf.toString('utf8', start, last)
  const done = last + 1
  for (const line of text.split('\n')) {
    if (!line.includes('"user"') && !line.includes('queued_command')) continue
    let e; try { e = JSON.parse(line) } catch { continue }
    let t = null
    if (e.type === 'user' && !e.isMeta && !e.isCompactSummary && e.message && !(Array.isArray(e.message.content) && e.message.content.some((x) => x.type === 'tool_result'))) t = textOf(e.message.content)
    else if (e.type === 'attachment' && e.attachment && e.attachment.type === 'queued_command') t = typeof e.attachment.prompt === 'string' ? e.attachment.prompt : textOf(e.attachment.prompt)
    const c = t == null ? null : classify(t, lead)
    if (c) P.addRequest(db, { session, at: e.timestamp || new Date().toISOString(), text: clip(c.text, MAX_TEXT), origin: c.origin, sender: c.sender })
  }
  P.setBaseline(db, session, null, from + done)
}

// ---- Reasons (D3) --------------------------------------------------------------------------------------------------

function readTail(path, bytes) {
  let fd
  try { fd = openSync(path, 'r') } catch { return [] }
  try {
    const size = fstatSync(fd).size, from = Math.max(0, size - bytes)
    const buf = Buffer.alloc(size - from)
    readSync(fd, buf, 0, buf.length, from)
    const lines = buf.toString('utf8').split('\n')
    if (from > 0) lines.shift() // a partial first line
    return lines
  } finally { closeSync(fd) }
}

/** The assistant's words just before the tool_use with this id, clipped; null where the record is not in `lines` (yet), '' where it had no words. */
export function reasonIn(lines, id) {
  const needle = '"' + id + '"'
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes(needle) || !lines[i].includes('tool_use')) continue
    let rec; try { rec = JSON.parse(lines[i]) } catch { continue }
    const content = rec.type === 'assistant' && rec.message && Array.isArray(rec.message.content) ? rec.message.content : null
    if (!content || !content.some((b) => b && b.type === 'tool_use' && b.id === id)) continue
    const mid = rec.message.id
    const text = [], thinking = []
    const take = (r, stop) => {
      for (const b of r.message.content) {
        if (stop && b.type === 'tool_use' && b.id === id) break
        if (b.type === 'text' && b.text && b.text.trim()) text.push(b.text.trim())
        else if (b.type === 'thinking' && b.thinking && b.thinking.trim()) thinking.push(b.thinking.trim())
      }
    }
    // One record per content block, same message id, in order: walk back over the blocks that came before this one.
    const before = []
    for (let k = i - 1, steps = 0; k >= 0 && steps < 40; k--, steps++) {
      let r; try { r = JSON.parse(lines[k]) } catch { continue }
      if (r.type === 'assistant' && r.message && r.message.id === mid && Array.isArray(r.message.content)) before.unshift(r)
      else if (r.type === 'user' || r.type === 'assistant') break
    }
    for (const r of before) take(r, false)
    take(rec, true)
    let out = text.join('\n')
    if (thinking.length && out.length < REASON_MAX - 40) out += (out ? '\n' : '') + '(thinking) ' + thinking.join(' ')
    out = out.trim()
    return out.length > REASON_MAX ? out.slice(0, REASON_MAX - 1) + '…' : out
  }
  return null
}

function resolveReasons(db, session, transcript, ids, final) {
  if (!transcript || !ids.length) return
  let lines = readTail(transcript, 512 * 1024)
  for (const id of ids) {
    let r = reasonIn(lines, id)
    if (r == null && final) { lines = readTail(transcript, 24 * 1024 * 1024); r = reasonIn(lines, id) }
    if (r != null) P.addReason(db, id, r)
  }
}
const pendingReasons = (db, session) => P.all(db, "SELECT t.id FROM tool_calls t LEFT JOIN reasons r ON r.tool_call = t.id WHERE t.session = ? AND r.tool_call IS NULL AND t.at > ? ORDER BY t.at DESC LIMIT 40", session, new Date(Date.now() - 6 * 3600000).toISOString()).map((x) => x.id)

// ---- The events ----------------------------------------------------------------------------------------------------

function ensureSession(db, ev, refresh) {
  const { input, args } = ev
  const arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null }
  const id = input.session_id
  const known = P.get(db, 'SELECT * FROM sessions WHERE id = ?', id)
  const root = (known && known.worktree) || rootOf(input.cwd)
  const s = { id, team: arg('--team'), member: arg('--name'), worktree: root, branch: root && (refresh || !known) ? branchOf(root) : null, transcript: input.transcript_path || null, started: ev.at }
  if (!known || !known.model) {
    const lines = s.transcript ? readTail(s.transcript, 128 * 1024) : []
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"assistant"')) continue
      try { const r = JSON.parse(lines[i]); if (r.type === 'assistant' && r.message && r.message.model) { s.model = r.message.model; s.effort = r.effort || r.perTurnEffort || null; break } } catch {}
    }
  }
  P.upsertSession(db, s)
  const lead = s.team ? (readJson(join(dirOf(s.team), 'team.json'), {}).lead || null) : null
  return { id, root, transcript: s.transcript, lead, team: s.team, member: s.member, baseline: known && known.baseline }
}

const doingTask = (team, member) => { try { const t = boardOf(team).tasks.find((x) => x.owner === member && x.status === 'doing'); return t ? t.id : null } catch { return null } }

/** One hook event: { args: ['--event', 'post-tool', '--team', ..], input: <hook json>, at: iso }. Returns what it recorded. */
export async function processEvent(ev) {
  const db = P.openDb(HOME)
  if (!db || !ev.input || !ev.input.session_id) return { skipped: true }
  const arg = (k) => { const i = ev.args.indexOf(k); return i >= 0 ? ev.args[i + 1] : null }
  const kind = arg('--event') || 'post-tool'
  const s = ensureSession(db, ev, kind !== 'post-tool')
  scanRequests(db, s.id, s.transcript, s.lead)
  const out = { event: kind, hunks: 0 }

  if (kind === 'stop') {
    resolveReasons(db, s.id, s.transcript, pendingReasons(db, s.id), true)
    try { const l = await import('./provlink.mjs'); out.linked = l.linkSession(db, s.id) } catch (e) { out.linkError = String(e && e.message || e) } // D5: commits made so far
    return out
  }
  if (kind !== 'post-tool') { // prompt, session-start: what is in the worktree now is the new starting point
    if (s.root) { const tree = snapshot(s.root, s.id); if (tree) P.setBaseline(db, s.id, tree, null) }
    return out
  }

  const tool = ev.input.tool_name, id = ev.input.tool_use_id
  const isShell = tool === 'Bash'
  if (!id || !(isShell || EDIT_TOOLS.has(tool))) return out
  let files = []
  let command = null
  if (isShell) {
    command = String((ev.input.tool_input && ev.input.tool_input.command) || '')
    const before = s.baseline
    const after = s.root ? snapshot(s.root, s.id) : null
    if (after) P.setBaseline(db, s.id, after, null)
    // Compared only when the baseline is recent and the command did not just move other people's code in.
    if (before && after && before !== after && Date.now() - Date.parse(ev.at) < LAG_MS && !TREE_MOVERS.test(command)) {
      const d = git(s.root, ['-c', 'core.quotePath=false', 'diff-tree', '-r', '-p', '-U1', '--no-color', '--no-ext-diff', '--no-renames', before, after])
      if (d.code === 0) files = parseUnified(d.out).map((f) => ({ file: join(s.root, f.file), hunks: f.patches.flatMap((p) => hunksOfPatch(p.oldStart, p.newStart, p.lines)) }))
    }
  } else {
    files = hunksOfEdit(tool, ev.input, ev.input.tool_response)
    if (s.root) { const tree = snapshot(s.root, s.id); if (tree) P.setBaseline(db, s.id, tree, null) }
  }
  files = files.filter((f) => f.hunks.length)
  if (!files.length) return out

  // Symbols need the file as it is after the change (read from disk: the change is already in it).
  const rows = []
  let budget = 300
  for (const f of files) {
    let source = null
    try { if (statSync(f.file).size < 1.5e6) source = readFileSync(f.file, 'utf8') } catch {}
    const hs = f.hunks.slice(0, Math.max(0, budget)); budget -= hs.length
    if (source != null) for (const h of hs) { // an edit without a patch: find where its new text went
      if (h.new_start != null || !h.new_text) continue
      const at = source.indexOf(h.new_text)
      if (at < 0) continue
      const row = source.slice(0, at).split('\n').length
      h.new_start = row; h.new_lines = h.new_text.split('\n').length
      h.fps = h.fps.map((x) => ({ ...x, line: x.line + row - 1 }))
    }
    const per = source == null ? hs.map(() => []) : await symbolsForRanges(f.file, source, hs.map((h) => (h.new_start == null ? null : { start: h.new_start, lines: h.new_lines })))
    hs.forEach((h, i) => rows.push({ ...h, file: fileKey(s.root, f.file), symbols: per[i] }))
  }
  P.tx(db, () => {
    P.addToolCall(db, { id, session: s.id, request: P.lastRequest(db, s.id), task: s.team ? doingTask(s.team, s.member) : null, at: ev.at, tool: isShell ? 'shell' : tool, command: isShell ? clip(command, 4000) : null })
    for (const r of rows) P.addHunk(db, { tool_call: id, ...r })
  })
  out.hunks = rows.length
  resolveReasons(db, s.id, s.transcript, [id, ...pendingReasons(db, s.id).filter((x) => x !== id)], false)
  return out
}

// ---- The spool -----------------------------------------------------------------------------------------------------

/** The text of a spool file: first line the hook's arguments, then the hook's JSON, then a closing line (so a half-written file is known). */
export function parseSpool(text) {
  if (!text.endsWith(END)) return null
  const nl = text.indexOf('\n')
  const body = text.slice(nl + 1, text.length - END.length)
  let input
  try { input = JSON.parse(body) } catch { input = null }
  return { args: text.slice(0, nl).split(' ').filter(Boolean), input }
}

let draining = null
/** Processes everything in the spool, oldest first. Resolves to { done, failed }. */
export function drain() {
  if (draining) return draining
  draining = (async () => {
    const res = { done: 0, failed: 0 }
    const dir = spoolDir()
    let names = []
    try { names = readdirSync(dir).filter((n) => n.endsWith('.ev')) } catch { return res }
    const items = []
    for (const n of names) { try { items.push({ n, at: statSync(join(dir, n)).mtimeMs }) } catch {} }
    items.sort((a, b) => a.at - b.at || (a.n < b.n ? -1 : 1))
    for (const it of items) {
      const p = join(dir, it.n)
      let text
      try { text = readFileSync(p, 'utf8') } catch { continue }
      const ev = parseSpool(text)
      if (!ev) { if (Date.now() - it.at > 30000) try { unlinkSync(p) } catch {} ; continue } // still being written, or never finished
      try {
        if (ev.input) await processEvent({ ...ev, at: new Date(it.at).toISOString() })
        unlinkSync(p); res.done++
      } catch (e) {
        res.failed++
        try { mkdirSync(join(dir, 'failed'), { recursive: true }); renameSync(p, join(dir, 'failed', it.n)); } catch {}
        process.stdout.write('prov: ' + it.n + ': ' + ((e && e.stack) || e) + '\n')
      }
    }
    // Old leftovers: events nobody could read for a week (a spool that grew while no helper ran), failed events after three days.
    for (const it of items) if (Date.now() - it.at > 7 * 86400000) try { unlinkSync(join(dir, it.n)) } catch {}
    try { for (const n of readdirSync(join(dir, 'failed'))) { const f = join(dir, 'failed', n); if (Date.now() - statSync(f).mtimeMs > 3 * 86400000) unlinkSync(f) } } catch {}
    return res
  })().finally(() => { draining = null })
  return draining
}
