// Reads a pi session log (JSONL, a tree of entries) into the same list transcript.mjs gives for Claude Code.
// The whole file is read each time and nothing is cached: pi conversations stay out of chatdeck-data, where
// other agents could read them.
import { readFileSync, statSync, openSync, readSync, closeSync } from 'node:fs'

const clip = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s)
const count = (s) => (s ? String(s).split('\n').length : 0)
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text).join('\n') : '')
const short = (p) => (p ? String(p).replace(/\\/g, '/').split('/').slice(-2).join('/') : '')

export function isPiLog(path) {
  let fd
  try {
    fd = openSync(path, 'r')
    const b = Buffer.alloc(400)
    const head = b.toString('utf8', 0, readSync(fd, b, 0, b.length, 0))
    return /^\{"type":"session",/.test(head) && /"version":\d/.test(head)
  } catch { return false } finally { if (fd !== undefined) closeSync(fd) }
}

function describe(name, input = {}) {
  const i = input || {}
  switch (name) {
    case 'read': return { verb: 'Read', what: short(i.path), icon: 'read' }
    case 'edit': {
      const e = Array.isArray(i.edits) ? i.edits : [i]
      return { verb: 'Edited', what: short(i.path), icon: 'edit', add: e.reduce((a, x) => a + count(x.newText), 0), del: e.reduce((a, x) => a + count(x.oldText), 0) }
    }
    case 'write': return { verb: 'Wrote', what: short(i.path), icon: 'edit', add: count(i.content), del: 0 }
    case 'bash': return { verb: 'Ran', what: clip(String(i.command || '').split('\n')[0], 90), icon: 'run' }
    case 'grep': return { verb: 'Searched', what: clip(String(i.pattern || ''), 60), icon: 'read' }
    case 'find': case 'ls': return { verb: 'Listed', what: clip(String(i.pattern || i.path || ''), 60), icon: 'read' }
    default: return { verb: String(name), what: '', icon: 'tool' }
  }
}
const detailOf = (name, i = {}) => (name === 'bash' && typeof i.command === 'string'
  ? i.command
  : Object.entries(i || {}).map(([k, v]) => (typeof v === 'string' ? (v.includes('\n') ? k + ':\n' + v : k + ': ' + v) : k + ': ' + JSON.stringify(v, null, 1))).join('\n'))

/** turns: how many of the latest turns to return. have: the size the caller's copy was made at. */
export function readPiTranscript(path, turns = 40, have = null) {
  const size = statSync(path).size
  if (have != null && have === size) return JSON.stringify({ same: true, size })
  const meta = { session: null, cwd: null, branch: null, model: null, title: null, compactions: 0, updated: null }
  const byId = new Map()
  let leaf = null
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line) continue
    let o; try { o = JSON.parse(line) } catch { continue } // a line still being written
    if (o.type === 'session') { meta.session = o.id; meta.cwd = o.cwd; continue }
    if (o.type === 'session_info') meta.title = o.name || null
    if (o.timestamp) meta.updated = o.timestamp
    if (o.id) { byId.set(o.id, o); leaf = o }
  }
  // The conversation is the path from the newest entry back to the start: other branches (/tree) are left out.
  const chain = []
  const seen = new Set()
  for (let e = leaf; e && !seen.has(e.id); e = byId.get(e.parentId)) { seen.add(e.id); chain.push(e) }
  chain.reverse()

  const items = []
  const tools = new Map()
  for (const e of chain) {
    const ts = e.timestamp
    if (e.type === 'compaction') { meta.compactions++; items.push({ k: 'compact', id: e.id, ts, trigger: null, pre: e.tokensBefore ?? null, post: null, summary: clip(String(e.summary || ''), 20000) }); continue }
    if (e.type === 'model_change') { meta.model = e.modelId; continue }
    if (e.type !== 'message' || !e.message) continue
    const m = e.message
    if (m.role === 'user') {
      const text = textOf(m.content).trim()
      if (text) items.push({ k: 'user', id: e.id, ts, text: clip(text, 6000) })
    } else if (m.role === 'assistant') {
      if (m.model) meta.model = m.model
      for (const c of Array.isArray(m.content) ? m.content : []) {
        if (c.type === 'text' && c.text && c.text.trim()) items.push({ k: 'text', id: e.id, ts, text: clip(c.text.trim(), 12000) })
        else if (c.type === 'toolCall') {
          const t = { k: 'tool', id: c.id, ts, name: c.name, ...describe(c.name, c.arguments), detail: clip(detailOf(c.name, c.arguments), 2500), result: null, error: false }
          tools.set(c.id, t)
          items.push(t)
        }
      }
      if (m.stopReason === 'error' && m.errorMessage) items.push({ k: 'system', id: e.id, ts, text: 'Error: ' + clip(String(m.errorMessage), 300) })
      if (m.stopReason === 'aborted') items.push({ k: 'system', id: e.id, ts, text: 'Stopped' })
    } else if (m.role === 'toolResult') {
      const t = tools.get(m.toolCallId)
      if (t) { t.result = clip(textOf(m.content), 4000); t.error = Boolean(m.isError) }
    } else if (m.role === 'bashExecution') {
      items.push({ k: 'tool', id: e.id, ts, name: 'bash', ...describe('bash', m), detail: clip(String(m.command || ''), 2500), result: clip(String(m.output || ''), 4000), error: Boolean(m.exitCode) })
    }
  }

  let first = 0
  for (let i = items.length - 1, n = 0; i >= 0; i--) if (items[i].k === 'user' && ++n === turns) { first = i; break }
  return JSON.stringify({ ...meta, size, total: items.length, earlier: first > 0, first, items: items.slice(first) })
}
