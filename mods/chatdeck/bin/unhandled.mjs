// A log of what Chatdeck met and didn't recognise or handle: a tool it has no label for, an agent state it doesn't know, a prompt it can't
// read, a manifest it rejected. One line each in chatdeck-data/logs/unhandled.jsonl, so a gap can be found and fixed later instead of
// showing up only as something quietly missing. `team unhandled` summarises it.
//
//   unhandled(kind, key, detail)   record one thing. kind: a-z, 0-9, - (what sort of thing); key: what it was (a tool's name, a state word);
//                                  detail: a small object of facts. Never throws, never blocks, never keeps long text.
//
// Each distinct (kind, key) is written at most once per 10 minutes, counting other Chatdeck processes (the file's tail is checked), so a
// state that recurs every second makes one line. The file is capped at 1 MB (one older copy is kept) and is readable by you alone.
// No imports from Chatdeck: the mod's scripts, the transcript reader and the tests all use it.
import { appendFileSync, mkdirSync, statSync, renameSync, readFileSync, existsSync, writeFileSync, openSync, readSync, closeSync, fstatSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

export const WINDOW_MS = 10 * 60 * 1000
export const MAX_BYTES = 1024 * 1024
const KIND = /^[a-z0-9-]{1,40}$/
const seen = new Map()

const home = () => process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
export const logFile = () => join(home(), 'chatdeck-data', 'logs', 'unhandled.jsonl')
let versionCache = null
const version = () => {
  if (versionCache) return versionCache
  try { versionCache = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'mod.json'), 'utf8')).version || '?' } catch { versionCache = '?' }
  return versionCache
}

export const clip = (v, n = 200) => { const s = String(v ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s }
// A small, flat, text-only copy of `detail`: long strings clipped, lists of at most 8, nested things as short JSON, all of it under 1.5 KB.
export function cleanDetail(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return d == null ? {} : { value: clip(d) }
  const out = {}
  for (const [k, v] of Object.entries(d).slice(0, 12)) {
    if (typeof v === 'number' || typeof v === 'boolean' || v === null) out[clip(k, 40)] = v
    else if (Array.isArray(v)) out[clip(k, 40)] = v.slice(0, 8).map((x) => (typeof x === 'number' ? x : clip(typeof x === 'string' ? x : JSON.stringify(x), 120)))
    else if (typeof v === 'object') out[clip(k, 40)] = clip(JSON.stringify(v), 160)
    else out[clip(k, 40)] = clip(v)
  }
  while (JSON.stringify(out).length > 1500) { const ks = Object.keys(out); if (!ks.length) break; delete out[ks[ks.length - 1]] }
  return out
}

// The last 64 KB of the log, as parsed lines: enough to see whether another process just wrote the same thing.
function tail(file) {
  try {
    const fd = openSync(file, 'r')
    try {
      const size = fstatSync(fd).size, len = Math.min(size, 64 * 1024), buf = Buffer.alloc(len)
      readSync(fd, buf, 0, len, size - len)
      return buf.toString('utf8').split('\n').slice(size > len ? 1 : 0).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
    } finally { closeSync(fd) }
  } catch { return [] }
}

export function unhandled(kind, key, detail) {
  try {
    if (process.env.CHATDECK_HEAL) return false // a fix session's own runs must not feed the next fix
    if (typeof kind !== 'string' || !KIND.test(kind)) return false
    const k = clip(key, 120), id = kind + '\0' + k, now = Date.now()
    if (now - (seen.get(id) || 0) < WINDOW_MS) return false
    seen.set(id, now)
    if (seen.size > 1000) seen.clear()
    const file = logFile()
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    if (tail(file).some((e) => e.kind === kind && e.key === k && now - Date.parse(e.t) < WINDOW_MS)) return false // another process wrote it a moment ago
    try { if (statSync(file).size > MAX_BYTES) renameSync(file, file + '.1') } catch {}
    appendFileSync(file, JSON.stringify({ t: new Date(now).toISOString(), v: version(), kind, key: k, detail: cleanDetail(detail) }) + '\n', { mode: 0o600 })
    return true
  } catch { return false } // logging must never be the thing that breaks
}

// ---- reading it back (team unhandled)
export function entries(includeOlder = true) {
  const out = []
  for (const f of includeOlder ? [logFile() + '.1', logFile()] : [logFile()]) {
    if (!existsSync(f)) continue
    for (const l of readFileSync(f, 'utf8').split('\n')) { if (!l) continue; try { const e = JSON.parse(l); if (e && e.kind) out.push(e) } catch {} }
  }
  return out
}
// One row per (kind, key): how many times, when first and last, which Chatdeck versions, and the latest detail. Newest first.
export function summarize(list) {
  const g = new Map()
  for (const e of list) {
    const id = e.kind + '\0' + e.key
    const r = g.get(id) || { kind: e.kind, key: e.key, count: 0, first: e.t, last: e.t, versions: new Set(), detail: {} }
    r.count++; if (e.t < r.first) r.first = e.t; if (e.t >= r.last) { r.last = e.t; r.detail = e.detail || {} }
    if (e.v) r.versions.add(e.v)
    g.set(id, r)
  }
  return [...g.values()].map((r) => ({ ...r, versions: [...r.versions].sort() })).sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0))
}
export function clear() {
  let n = 0
  for (const f of [logFile(), logFile() + '.1']) if (existsSync(f)) { writeFileSync(f, '', { mode: 0o600 }); n++ }
  seen.clear()
  return n
}
export const _forget = () => seen.clear() // tests: pretend this is a new process
