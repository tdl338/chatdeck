// A35/T189: what a session or a team has published, for the fold on top of the chat: each claude-artifacts
// publish/create/edit call in a session's log, with the JSON its result carries (slug, title, url, updated_at, history).
// One row per slug: newest title, link and time. Only published artifacts (A39, T194): no plain files (.md or other).
// Logs are read from where the last read stopped (a log only grows), so a refresh reads only the new lines.
import { openSync, readSync, closeSync, statSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const PUBLISH = /^mcp__claude-artifacts__(publish_files|publish_version|edit_version|create_from_type)$/
const CHUNK = 1 << 20
const seen = new Map() // log path -> { size, offset, uses: Map(tool_use id -> name), items: Map(slug -> item) }

// The result's JSON: the whole text, or the first text block that parses (results can carry a notice block too).
function jsonOf(content) {
  const texts = typeof content === 'string' ? [content] : Array.isArray(content) ? content.filter((b) => b && b.type === 'text').map((b) => String(b.text)) : []
  for (const x of texts) {
    if (!x.trimStart().startsWith('{')) continue
    // Some results carry raw control characters inside strings (not valid JSON): spaces read the same here.
    for (const y of [x, x.replace(/[\u0000-\u001f]/g, ' ')]) { try { const j = JSON.parse(y); if (j && typeof j === 'object') return j } catch {} }
  }
  return null
}

// One log line: remembers publish calls, and turns their results into items.
export function readLine(st, line) {
  if (!st.titles) st.titles = new Map()
  if (!line.includes('claude-artifacts__') && !line.includes('"slug')) return
  let d
  try { d = JSON.parse(line) } catch { return }
  const c = d && d.message && d.message.content
  if (!Array.isArray(c)) return
  for (const b of c) {
    if (!b) continue
    if (b.type === 'tool_use' && PUBLISH.test(String(b.name || ''))) st.uses.set(b.id, { name: b.name, title: b.input && typeof b.input.title === 'string' ? b.input.title : null, slug: b.input && typeof b.input.slug === 'string' ? b.input.slug : null })
    else if (b.type === 'tool_result' && st.uses.has(b.tool_use_id)) {
      if (b.is_error) continue
      const j = jsonOf(b.content)
      if (!j || typeof j.slug !== 'string' || typeof j.url !== 'string' || !/^https:\/\//.test(j.url)) continue
      const at = j.updated_at || d.timestamp || null
      const prev = st.items.get(j.slug)
      const use = st.uses.get(b.tool_use_id)
      // create_from_type names the type's slug as input.slug: its title is the new artifact's.
      if (use.title) st.titles.set(j.slug, use.title)
      const versions = Array.isArray(j.history) ? j.history.length : (prev ? prev.versions + 1 : 1)
      if (prev && prev.at && at && prev.at > at) continue
      st.items.set(j.slug, { kind: 'artifact', id: j.slug, title: String(j.title || st.titles.get(j.slug) || (prev && prev.title) || 'Untitled'), url: j.url, at, versions: Math.max(versions, prev ? prev.versions : 0) })
    }
  }
}

// The artifacts one session log holds, read on from the last read.
export function artifactsInLog(path) {
  let size
  try { size = statSync(path).size } catch { return [] }
  let st = seen.get(path)
  if (!st || size < st.size) { st = { size: 0, offset: 0, uses: new Map(), items: new Map(), titles: new Map() }; seen.set(path, st) }
  if (size > st.offset) {
    const fd = openSync(path, 'r')
    try {
      let rest = Buffer.alloc(0)
      let pos = st.offset
      const buf = Buffer.alloc(CHUNK)
      while (pos < size) {
        const n = readSync(fd, buf, 0, Math.min(CHUNK, size - pos), pos)
        if (n <= 0) break
        pos += n
        let all = rest.length ? Buffer.concat([rest, buf.subarray(0, n)]) : buf.subarray(0, n)
        let start = 0
        for (let i = all.indexOf(10); i !== -1; i = all.indexOf(10, start)) {
          readLine(st, all.toString('utf8', start, i))
          start = i + 1
        }
        rest = Buffer.from(all.subarray(start))
      }
      // A last line without its newline yet is read next time.
      st.offset = pos - rest.length
    } finally { closeSync(fd) }
  }
  st.size = size
  return [...st.items.values()]
}

// A closed member's log, from its session id and folder (teams/<id>/ended.json): Claude Code keeps a session's log in
// projects/<the folder with every / and . as ->/<session>.jsonl; another projects folder when the session moved.
const found = new Map()
export function logOf(session, cwd, root = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')) {
  if (!/^[0-9a-f-]{8,}$/i.test(String(session || ''))) return null
  const name = session + '.jsonl'
  if (cwd) { const p = join(root, String(cwd).replace(/[^A-Za-z0-9]/g, '-'), name); if (existsSync(p)) return p }
  const k = root + '|' + session
  if (found.has(k)) return found.get(k)
  let v = null
  try { for (const d of readdirSync(root)) { const p = join(root, d, name); if (existsSync(p)) { v = p; break } } } catch {}
  found.set(k, v)
  return v
}

// args: { logs: [{ who, path }], ended: [{ who, session, cwd }], limit }. Newest first; an artifact two members published is
// listed once, under whoever touched it last.
export function artifactsOf(args) {
  const a = args || {}
  const by = new Map()
  const logs = (Array.isArray(a.logs) ? a.logs : []).filter((l) => l && typeof l.path === 'string')
  const have = new Set(logs.map((l) => l.path))
  for (const e of Array.isArray(a.ended) ? a.ended : []) { const p = e && logOf(e.session, e.cwd); if (p && !have.has(p)) { have.add(p); logs.push({ who: e.who || null, path: p }) } }
  for (const l of logs) {
    if (!l || typeof l.path !== 'string') continue
    for (const it of artifactsInLog(l.path)) {
      const prev = by.get(it.id)
      if (!prev || String(it.at || '') > String(prev.at || '')) by.set(it.id, { ...it, who: l.who || null })
    }
  }
  const all = [...by.values()].sort((x, y) => String(y.at || '').localeCompare(String(x.at || '')))
  return all.slice(0, Math.max(1, Math.min(200, Number(a.limit) || 50)))
}

export function _reset() { seen.clear(); found.clear() }
