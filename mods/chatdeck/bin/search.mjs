#!/usr/bin/env node
// Searches every Claude Code conversation for text.
// Usage: node search.mjs <query> [--days 7] [--cwd <folder>] [--limit 60]
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const args = process.argv.slice(2)
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined }
const q = (args[0] || '').trim().toLowerCase()
const days = Number(opt('--days')) || 0
const limit = Number(opt('--limit')) || 60
const slashes = (p) => (p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
const cwdFilter = slashes(opt('--cwd'))
const inFolder = (cwd) => { const c = slashes(cwd); return c === cwdFilter || c.startsWith(cwdFilter + '/') }
// The logs are JSON: a quote or a backslash is written \" and \\ there. The text is searched without its ** and ` marks, so the query loses them too.
const plain = (s) => s.toLowerCase().replace(/\*\*|`/g, '')
const textQ = plain(q) || q, rawQ = JSON.stringify(textQ).slice(1, -1)
if (!q) { console.log(JSON.stringify({ hits: [] })); process.exit(0) }
const since = days ? Date.now() - days * 86400000 : 0
const root = join(homedir(), '.claude', 'projects')
const textOf = (c) => typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => x.text).join('\n') : ''
const hits = []
let files = []
try {
  for (const dir of readdirSync(root)) {
    let names = []
    try { names = readdirSync(join(root, dir)) } catch { continue }
    for (const n of names) if (n.endsWith('.jsonl')) {
      const p = join(root, dir, n)
      try { const st = statSync(p); if (!since || st.mtimeMs >= since) files.push({ p, m: st.mtimeMs }) } catch {}
    }
  }
} catch {}
files.sort((a, b) => b.m - a.m)
for (const f of files) {
  let raw
  try { raw = readFileSync(f.p, 'utf8') } catch { continue }
  if (!plain(raw).includes(rawQ)) continue
  let title = null, cwd = null, session = null
  const found = []
  for (const line of raw.split('\n')) {
    if (!line || !line.includes('"ai-title"') && cwd && !plain(line).includes(rawQ)) continue
    let o; try { o = JSON.parse(line) } catch { continue }
    if (o.cwd) cwd = o.cwd
    if (o.sessionId) session = o.sessionId
    if (o.type === 'ai-title') title = o.aiTitle || o.title || title
    if (o.isSidechain || o.isMeta) continue
    if (since && Date.parse(o.timestamp) < since) continue // the file is recent, this message isn't
    if (o.type !== 'user' && o.type !== 'assistant') continue
    const c = o.message && o.message.content
    if (Array.isArray(c) && c.some((x) => x && x.type === 'tool_result')) continue
    // Relayed messages arrive wrapped in <hc from="…"> or <team-message …>: search and show what they say.
    const t = textOf(c).replace(/<\/?(?:hc|team-message|pasted_content)\b[^>]*>/g, ' ').replace(/\*\*|`/g, '')
    const i = t.toLowerCase().indexOf(textQ)
    if (i < 0 || /^<(command|local-command|system-reminder)/.test(t)) continue
    const start = Math.max(0, i - 60)
    const end = i + textQ.length + 120
    found.push({ who: o.type === 'user' ? 'you' : 'agent', ts: o.timestamp, text: ((start ? '…' : '') + t.slice(start, end).replace(/\s+/g, ' ').trim() + (end < t.length ? '…' : '')) })
  }
  if (cwdFilter && !inFolder(cwd)) continue
  for (const h of found.slice(-5).reverse()) hits.push({ ...h, session, cwd, title, file: f.p })
  if (hits.length >= limit) break
}
console.log(JSON.stringify({ hits: hits.slice(0, limit), searched: files.length }))
