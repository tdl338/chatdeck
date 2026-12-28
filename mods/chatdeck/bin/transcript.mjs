#!/usr/bin/env node
// Turns a Claude Code session log (JSONL) into the compact list the chat view draws.
// Usage: node transcript.mjs <session.jsonl> [--turns 40] [--cache <folder>] [--have <size>]
// Prints JSON: { session, cwd, model, title, compactions, updated, size, total, earlier, items: [...] }.
// earlier: older turns exist than the ones printed (ask for more with a larger --turns).
// Changes only: --since <ver> --epoch <e> --first <n> --count <n> (what the caller holds, from an earlier answer) gives
// { delta: true, first, count, changed: [[index, item]…], …meta }: the window from item number "first" on, with only
// the items added or changed since (a tool's result arrives after its call). The caller fills in the rest from its copy.
// Every answer carries epoch and ver for the next one. Also callable: readTranscript(args) returns the JSON text.
// With --cache it keeps what it worked out in that folder and, next time, reads only what the log gained
// since (the log is only ever added to). With --have <size>, the size the caller's copy was made at, it
// prints { same: true } when nothing was added.
// With --full <item id|all> nothing is cut and no cache is used: { full: true, items } holds that item (a step with its input as given),
// or with "all" every message of the conversation. For copying.
import { openSync, readSync, closeSync, fstatSync, readFileSync, writeFileSync, renameSync, mkdirSync, readdirSync, statSync, unlinkSync, realpathSync } from 'node:fs'
import { unhandled } from './unhandled.mjs'
import { isCompaction } from './usage.mjs'
import { KNOWN_RECORDS, KNOWN_BLOCKS } from './known.mjs'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'

export function readTranscript(args) {
let fd
try {
const [path, ...rest] = args
const opt = (k) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : undefined }
const turnsWanted = Number(opt('--turns')) || 40
const full = opt('--full') || null
const cacheDir = full ? null : opt('--cache') || null
const have = opt('--have') != null ? Number(opt('--have')) : null
if (!path) return JSON.stringify({ error: 'no path' })

const clip = (s, n) => (!full && s.length > n ? s.slice(0, n) + '…' : s)
const lines = (s) => (s ? String(s).split('\n').length : 0)
const textOf = (content) => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.filter((c) => c && c.type === 'text').map((c) => c.text).join('\n')
}
const resultText = (content) => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((c) => (c.type === 'text' ? c.text : c.type === 'image' ? '[image]' : '')).join('\n')
}
const short = (p) => (p ? String(p).replace(/\\/g, '/').split('/').slice(-2).join('/') : '')

// One line saying what a tool call did, plus what it changed.
function describe(name, input = {}) {
  const i = input || {}
  switch (name) {
    case 'Read': return { verb: 'Read', what: short(i.file_path), icon: 'read' }
    case 'Edit': return { verb: 'Edited', what: short(i.file_path), icon: 'edit', add: lines(i.new_string), del: lines(i.old_string) }
    case 'MultiEdit': return { verb: 'Edited', what: short(i.file_path), icon: 'edit', add: (i.edits || []).reduce((a, e) => a + lines(e.new_string), 0), del: (i.edits || []).reduce((a, e) => a + lines(e.old_string), 0) }
    case 'Write': return { verb: 'Wrote', what: short(i.file_path), icon: 'edit', add: lines(i.content), del: 0 }
    case 'NotebookEdit': return { verb: 'Edited', what: short(i.notebook_path), icon: 'edit' }
    case 'Bash': case 'bash': case 'PowerShell': return { verb: 'Ran', what: clip(String(i.command || '').split('\n')[0], 90), icon: 'run' }
    case 'Grep': return { verb: 'Searched', what: clip(String(i.pattern || ''), 60), icon: 'read' }
    case 'Glob': return { verb: 'Listed', what: clip(String(i.pattern || ''), 60), icon: 'read' }
    case 'WebFetch': return { verb: 'Fetched', what: clip(String(i.url || ''), 70), icon: 'read' }
    case 'WebSearch': return { verb: 'Searched the web', what: clip(String(i.query || ''), 60), icon: 'read' }
    case 'Task': case 'Agent': return { verb: 'Started agent', what: clip(String(i.description || ''), 60), icon: 'agent' }
    case 'TodoWrite': return { verb: 'Updated the plan', what: '', icon: 'plan' }
    case 'AskUserQuestion': return { verb: 'Asked you', what: clip(String((i.questions && i.questions[0] && i.questions[0].question) || ''), 80), icon: 'ask' }
    case 'REPL': return { verb: 'Ran a script', what: clip(String(i.description || ''), 70), icon: 'run' }
    case 'bash_placeholder': return { verb: 'Ran', what: '', icon: 'run' }
    case 'TaskStop': return { verb: 'Stopped a task', what: clip(String(i.task_id || i.shell_id || ''), 40), icon: 'run' }
    case 'ToolSearch': return { verb: 'Looked up tools', what: clip(String(i.query || ''), 60), icon: 'read' }
    case 'Skill': return { verb: 'Used a skill', what: clip(String(i.skill || ''), 60), icon: 'tool' }
    case 'Monitor': return { verb: 'Watched', what: clip(String(i.description || i.command || ''), 70), icon: 'run' }
    default:
      // MCP tools are expected to be unknown; anything else is a Claude Code tool Chatdeck has no label for yet.
      if (!String(name).startsWith('mcp__')) unhandled('tool-unknown', name, { inputKeys: Object.keys(i).slice(0, 8) })
      return { verb: name.replace(/^mcp__/, '').replace(/__/g, ' · '), what: '', icon: 'tool' }
  }
}

// What a step was given, readable: a script or command as it was written, anything else as "name: value"
// lines (text values as they are, not as escaped JSON).
function detailOf(name, input) {
  const i = input || {}
  if (name === 'REPL' && typeof i.code === 'string') return i.code
  if ((name === 'Bash' || name === 'bash' || name === 'PowerShell') && typeof i.command === 'string') return i.command
  const out = []
  for (const [k, v] of Object.entries(i)) {
    if (typeof v === 'string') out.push(v.includes('\n') ? k + ':\n' + v : k + ': ' + v)
    else out.push(k + ': ' + JSON.stringify(v, null, 1))
  }
  return out.join('\n')
}
// Waiting on a running script is not a step of its own.
const SKIP = new Set(['Poll'])

// ---- what's been worked out so far: kept between runs when there's a cache folder ----
const VERSION = 4
// Text pasted into Claude Code (hc send pastes every message) is stored wrapped in <pasted_content id="x"> tags.
const unwrapPasted = (s) => String(s || '').replace(/<\/?pasted_content(?:\s+id="[^"]*")?\s*>/g, '').trim()
const KEEP = Math.max(turnsWanted, 60) // turns kept in the cache (a turn starts at a person's message)
const fresh = () => ({ v: VERSION, epoch: randomBytes(6).toString('hex'), ver: 0, offset: 0, head: '', tail: '', keep: KEEP, trimmed: false, total: 0,
  meta: { session: null, cwd: null, branch: null, model: null, title: null, compactions: 0, updated: null }, items: [] })

try { fd = openSync(path, 'r') } catch (e) { fd = undefined; return JSON.stringify({ error: 'unreadable: ' + e.message }) }
const size = fstatSync(fd).size
const bytes = (pos, len) => { const b = Buffer.alloc(len); const n = len ? readSync(fd, b, 0, len, pos) : 0; return b.subarray(0, n) }
const mark = (pos, len) => createHash('sha1').update(bytes(pos, len)).digest('hex')
const headOf = (offset) => mark(0, Math.min(256, offset))
const tailOf = (offset) => mark(Math.max(0, offset - 64), Math.min(64, offset))

const cacheFile = cacheDir ? join(cacheDir, createHash('sha1').update(path.replace(/\\/g, '/').toLowerCase()).digest('hex').slice(0, 20) + '.json') : null
let st = fresh()
if (cacheFile) {
  try {
    const c = JSON.parse(readFileSync(cacheFile, 'utf8'))
    // Usable when it's this log (same start, same bytes where it stopped) and it kept enough turns.
    const ok = c && c.v === VERSION && c.offset <= size && c.head === headOf(c.offset) && c.tail === tailOf(c.offset) && !(c.trimmed && c.keep < turnsWanted)
    if (ok) st = c
  } catch {}
}
if (have != null && st.offset > 0 && have === size && st.size === size) return JSON.stringify({ same: true, size })

const byTool = new Map()
for (const it of st.items) if (it.k === 'tool' && it.result === null) byTool.set(it.id, it)
const m = st.meta
// u: the change number of an item's latest version (added, or later given its result or summary).
const add = (it) => { it.u = ++st.ver; st.items.push(it); st.total++ }
// api-request: Claude Code's own request diagnostics (params, shape hash); nothing to show in the chat.
function feed(o) {
  if (o.type && !KNOWN_RECORDS.has(o.type)) unhandled('transcript-record', o.type, { subtype: o.subtype, keys: Object.keys(o).slice(0, 10) })
  if (o.sessionId) m.session = o.sessionId
  if (o.cwd) m.cwd = o.cwd
  if (o.gitBranch) m.branch = o.gitBranch
  if (o.timestamp) m.updated = o.timestamp
  if (o.type === 'ai-title' && o.aiTitle) m.title = o.aiTitle
  if (o.type === 'ai-title' && o.title) m.title = o.title
  if (isCompaction(o)) { m.compactions++; const cm = o.compactMetadata || {}; add({ k: 'compact', id: o.uuid, ts: o.timestamp, trigger: cm.trigger || null, pre: cm.preTokens || null, post: cm.postTokens || null, summary: null }); return }
  if (o.type === 'file-history-snapshot') { add({ k: 'checkpoint', ts: o.timestamp || m.updated, id: o.messageId || o.snapshot?.messageId || null }); return }
  if (o.isSidechain) return
  // A message that arrived while the agent was working: Claude Code hands it over between tool calls.
  if (o.type === 'attachment' && o.attachment && o.attachment.type === 'queued_command' && o.attachment.commandMode !== 'bash') {
    const text = unwrapPasted(typeof o.attachment.prompt === 'string' ? o.attachment.prompt : textOf(o.attachment.prompt))
    if (text && !/^<(local-command|system-reminder|bash-|task-notification)/.test(text)) add({ k: 'user', id: o.uuid, ts: o.timestamp || o.attachment.timestamp, text: clip(text, 6000), mid: true })
    return
  }
  if (o.type === 'user' && o.message) {
    const c = o.message.content
    if (Array.isArray(c) && c.some((x) => x && x.type === 'tool_result')) {
      for (const r of c) {
        if (r.type !== 'tool_result') continue
        const t = byTool.get(r.tool_use_id)
        if (t) { t.result = clip(resultText(r.content), 1500); t.error = !!r.is_error; t.u = ++st.ver }
      }
      return
    }
    if (o.isMeta) return
    // The summary Claude Code writes after compacting: kept on the compaction marker, without the preamble and the closing instructions.
    if (o.isCompactSummary) {
      let s = textOf(c)
      const at = s.search(/^Summary:\s*$/m)
      if (at >= 0) s = s.slice(at).replace(/^Summary:\s*/, '')
      s = s.split(/\n\s*If you need specific details from before compaction/)[0].replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
      const last = st.items.at(-1)
      if (last && last.k === 'compact' && !last.summary) { last.summary = clip(s, 20000); last.u = ++st.ver }
      else add({ k: 'compact', id: o.uuid, ts: o.timestamp, trigger: null, pre: null, post: null, summary: clip(s, 20000) })
      return
    }
    const text = unwrapPasted(textOf(c))
    if (!text) return
    const cmd = /<command-name>([^<]*)<\/command-name>/.exec(text)
    if (cmd) { add({ k: 'system', ts: o.timestamp, text: 'Ran ' + cmd[1].trim() }); return }
    if (/^<(local-command|system-reminder|bash-|task-notification)/.test(text)) return
    add({ k: 'user', id: o.uuid, ts: o.timestamp, text: clip(text, 6000) })
    return
  }
  if (o.type === 'assistant' && o.message && Array.isArray(o.message.content)) {
    if (o.message.model && !o.message.model.startsWith('<')) m.model = o.message.model
    for (const c of o.message.content) {
      if (c.type && !KNOWN_BLOCKS.has(c.type)) unhandled('transcript-block', c.type, { keys: Object.keys(c).slice(0, 10) })
      if (c.type === 'text' && c.text && c.text.trim()) add({ k: 'text', id: o.uuid, ts: o.timestamp, text: clip(c.text.trim(), 12000) })
      else if (c.type === 'tool_use') {
        if (SKIP.has(c.name)) continue
        const d = describe(c.name, c.input)
        const t = { k: 'tool', id: c.id, ts: o.timestamp, name: c.name, ...d, detail: clip(detailOf(c.name, c.input), 2500), result: null, error: false }
        if (full) t.input = c.input
        byTool.set(c.id, t)
        add(t)
      }
    }
  }
}
// The turn that starts `turns` messages from the end.
const cutAt = (items, turns) => { let seen = 0; for (let i = items.length - 1; i >= 0; i--) if (items[i].k === 'user' && ++seen === turns) return i; return 0 }

// Read what the log gained, whole lines only: a line still being written waits for the next run.
const start = st.offset
let carry = Buffer.alloc(0)
const CHUNK = 4 * 1024 * 1024
for (let pos = st.offset; pos < size;) {
  const got = bytes(pos, Math.min(CHUNK, size - pos))
  if (!got.length) break
  pos += got.length
  const buf = carry.length ? Buffer.concat([carry, got]) : got
  const nl = buf.lastIndexOf(10)
  if (nl < 0) { carry = buf; continue }
  for (const line of buf.toString('utf8', 0, nl).split('\n')) { if (!line || (full && full !== 'all' && !line.includes(full))) continue; try { feed(JSON.parse(line)) } catch {} }
  st.offset += nl + 1
  carry = buf.subarray(nl + 1)
}
// A last line with no line break yet counts once it's complete.
if (carry.length) { try { feed(JSON.parse(carry.toString('utf8'))); st.offset += carry.length } catch {} }

if (cacheFile && (st.offset !== start || st.size !== size)) {
  const cut = cutAt(st.items, KEEP)
  if (cut > 0) { st.items = st.items.slice(cut); st.trimmed = true }
  st.keep = st.trimmed ? Math.min(st.keep, KEEP) : KEEP
  st.size = size
  st.head = headOf(st.offset); st.tail = tailOf(st.offset)
  try {
    mkdirSync(cacheDir, { recursive: true })
    const tmp = cacheFile + '.' + process.pid + '.tmp'
    writeFileSync(tmp, JSON.stringify(st))
    try { renameSync(tmp, cacheFile) } catch { try { unlinkSync(tmp) } catch {} }
    // Now and then, drop caches of conversations not opened for two weeks.
    if (Math.random() < 0.02) for (const n of readdirSync(cacheDir)) { const p = join(cacheDir, n); try { if (Date.now() - statSync(p).mtimeMs > 14 * 86400000) unlinkSync(p) } catch {} }
  } catch {}
}
closeSync(fd); fd = undefined
if (full) return JSON.stringify({ full: true, items: st.items.filter((it) => (full === 'all' ? it.k === 'user' || it.k === 'text' : it.id === full)) })

// Print the last N turns. Stay well under the 8 MiB a mod can read back: drop the oldest until it fits.
const firstKept = cutAt(st.items, turnsWanted)
let keep = st.items.slice(firstKept)
// Item numbers count every item the log ever gave; the window is the end of the list, so it starts at total - length.
const earlier = () => firstKept > 0 || st.trimmed || keep.length < st.items.length - firstKept
const head = () => ({ session: m.session, cwd: m.cwd, branch: m.branch, model: m.model, title: m.title, compactions: m.compactions, updated: m.updated, size, total: st.total, earlier: earlier(), epoch: st.epoch, ver: st.ver })
const since = opt('--since') != null ? Number(opt('--since')) : null
const cFirst = Number(opt('--first')), cCount = Number(opt('--count'))
if (since != null && opt('--epoch') === st.epoch && since <= st.ver && Number.isFinite(cFirst) && Number.isFinite(cCount)) {
  const first = st.total - keep.length
  const changed = []
  keep.forEach((it, i) => { const sq = first + i; if (it.u > since || sq < cFirst || sq >= cFirst + cCount) changed.push([i, it]) })
  return JSON.stringify({ ...head(), delta: true, first, count: keep.length, changed })
}
const pack = () => JSON.stringify({ ...head(), first: st.total - keep.length, items: keep })
let out = pack()
while (out.length > 4 * 1024 * 1024 && keep.length > 20) { keep = keep.slice(Math.ceil(keep.length / 4)); out = pack() }
return out
} finally { if (fd !== undefined) { try { closeSync(fd) } catch {} } }
}

if (process.argv[1] && (() => { try { return fileURLToPath(import.meta.url) === realpathSync(resolve(process.argv[1])) } catch { return false } })()) console.log(readTranscript(process.argv.slice(2)))
