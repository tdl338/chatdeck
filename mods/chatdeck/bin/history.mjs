#!/usr/bin/env node
// Past Claude Code conversations, for the sidebar: every session log in the given project folders (and any
// extra files), newest first, with a title. Logs are only read at their start and end, and what was found is
// cached by size and time, so this stays quick with large logs.
// Usage: node history.mjs <request.json>   request: { dirs: [projectDir], files: [path], cache: <file> }
import { readdirSync, statSync, openSync, readSync, closeSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { join, dirname, basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { realpathSync } from 'node:fs'

// Also callable: history(req) returns { items }.
export function history(req = {}) {
const cacheFile = req.cache || null
let cache = {}
if (cacheFile) { try { cache = JSON.parse(readFileSync(cacheFile, 'utf8')) } catch {} }

const files = new Map()
for (const d of req.dirs || []) {
  let names = []
  try { names = readdirSync(d) } catch { continue }
  for (const n of names) if (n.endsWith('.jsonl')) files.set(join(d, n), null)
}
for (const f of req.files || []) files.set(f, null)

const textOf = (c) => typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text).join('\n') : ''
const chunk = (fd, pos, len) => { const b = Buffer.alloc(len); const n = len > 0 ? readSync(fd, b, 0, len, pos) : 0; return b.toString('utf8', 0, n) }
const HEAD = 256 * 1024, TAIL = 512 * 1024
const DEEP = 16 * 1024 * 1024 // how far in the first message is looked for: a pasted screenshot is one line of several MB

function scan(path, st, before = null) {
  const r = scanTo(path, st, HEAD)
  if (r.early || st.size <= HEAD) return r.first || !r.image ? r : { ...r, first: 'Image' }
  // What was found before still holds (a log only grows), so a running chat isn't read this far every time.
  if (before && before.size <= st.size && (before.first || before.deep)) return { ...r, cwd: r.cwd || before.cwd, session: before.session, first: before.first, sidechain: before.sidechain, ...(before.deep ? { deep: true } : {}) }
  let d = r
  for (let n = HEAD * 4; !d.early && !d.image; n *= 4) { d = scanTo(path, st, Math.min(n, DEEP)); if (n >= DEEP || n >= st.size) break }
  return { ...d, first: d.early || !d.image ? d.first : 'Image', ...(d.early || d.image || st.size < DEEP ? {} : { deep: true }) }
}
function scanTo(path, st, HEAD) {
  const fd = openSync(path, 'r')
  try {
    const head = chunk(fd, 0, Math.min(HEAD, st.size))
    const tail = st.size > HEAD ? chunk(fd, Math.max(HEAD, st.size - TAIL), Math.min(TAIL, st.size - HEAD)) : ''
    let session = null, cwd = null, title = null, first = null, early = false, image = false, sidechain = false, last = null
    const lines = (s, dropFirst) => { const a = s.split('\n'); if (dropFirst) a.shift(); return a }
    for (const [part, drop] of [[head, false], [tail, true]]) {
      for (const line of lines(part, drop)) {
        if (!line || line[0] !== '{') continue
        let o; try { o = JSON.parse(line) } catch { continue }
        if (o.sessionId && !session) session = o.sessionId
        if (o.cwd && !cwd) cwd = o.cwd
        if (o.timestamp) last = o.timestamp
        if (o.type === 'ai-title' && (o.aiTitle || o.title)) title = o.aiTitle || o.title
        if (o.type === 'summary' && o.summary && !title) title = o.summary
        if (o.isSidechain && !first) sidechain = true
        if (!first && o.type === 'user' && !o.isMeta && !o.isSidechain && o.message) {
          const c = o.message.content
          if (Array.isArray(c) && c.some((x) => x && x.type === 'tool_result')) continue
          let t = textOf(c).replace(/<\/?pasted_content(?:\s+id="[^"]*")?\s*>/g, '').trim()
          if (!t && Array.isArray(c) && c.some((x) => x && x.type === 'image')) image = true
          if (!t || /^<(command|local-command|system-reminder|bash-|task-notification)/.test(t)) continue
          t = t.replace(/<\/?(?:hc|team-message)\b[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
          if (t) first = t.slice(0, 160)
        }
      }
      if (!drop) early = Boolean(first) // from the start of the log, not a later message in its last part
    }
    return { session: session || basename(path, '.jsonl'), cwd, title, first, early, image, sidechain: sidechain && !first, last }
  } finally { closeSync(fd) }
}

const out = []
const nextCache = {}
for (const path of files.keys()) {
  let st; try { st = statSync(path) } catch { continue }
  const key = path
  let info = cache[key]
  const old = info && !info.first && info.early === undefined // from before chats that start with an image were read further
  if (!info || old || info.size !== st.size || info.mtime !== st.mtimeMs) {
    // Only the ends of a log are read: a title found before may be in the middle by now.
    const had = info && info.title
    try { info = { ...scan(path, st, info), size: st.size, mtime: st.mtimeMs } } catch { continue }
    if (!info.title && had) info.title = had
  }
  nextCache[key] = info
  if (!info.first) continue // nothing was ever asked: not worth listing
  out.push({ path, session: info.session, cwd: info.cwd, title: info.title, first: info.first, mtime: info.mtime, size: info.size })
}
out.sort((a, b) => b.mtime - a.mtime)
if (cacheFile) { try { mkdirSync(dirname(cacheFile), { recursive: true }); const tmp = cacheFile + '.' + process.pid; writeFileSync(tmp, JSON.stringify(nextCache)); renameSync(tmp, cacheFile) } catch {} }
return { items: out }
}

if (process.argv[1] && (() => { try { return fileURLToPath(import.meta.url) === realpathSync(resolve(process.argv[1])) } catch { return false } })()) {
  let req = {}
  try { req = JSON.parse(readFileSync(process.argv[2], 'utf8')) } catch {}
  console.log(JSON.stringify(history(req)))
}
