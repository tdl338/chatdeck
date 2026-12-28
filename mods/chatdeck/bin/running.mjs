#!/usr/bin/env node
// What a member is stuck in: the tool call its Claude conversation started and hasn't finished.
// Messages sent to a busy member reach it after its current tool call, so a long one (a build,
// a test run, a long "hc wait") is what holds them up.
//   node running.mjs t2x t2y ...   ->  { "t2y": { "tool": "Bash", "what": "npm test", "since": "<iso>", "secs": 412 } }
import { readFileSync, openSync, readSync, fstatSync, closeSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

const HOME = process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')

function tail(path, max = 256 * 1024) {
  const fd = openSync(path, 'r')
  try {
    const size = fstatSync(fd).size, len = Math.min(size, max), b = Buffer.alloc(len)
    readSync(fd, b, 0, len, size - len)
    const t = b.toString('utf8')
    return len < size ? t.slice(t.indexOf('\n') + 1) : t
  } finally { closeSync(fd) }
}

const short = (s, n = 70) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }

/** The oldest tool call in this log that has no result yet, or null. */
export function openToolCall(text) {
  const open = new Map()
  let reply = null
  for (const line of text.split('\n')) {
    if (!line) continue
    let e; try { e = JSON.parse(line) } catch { continue }
    const c = e.message && e.message.content
    if (e.isSidechain) continue // a subagent's own steps: they come between a call and its result
    // Every call of a reply has its result before the next reply or message: one still open then was cut off (the session was killed or stopped).
    if (e.type === 'assistant' && e.message && e.message.id && e.message.id !== reply) { reply = e.message.id; open.clear() }
    if (e.type === 'user' && !e.isMeta && (typeof c === 'string' || (Array.isArray(c) && !c.some((x) => x.type === 'tool_result')))) open.clear()
    if (!Array.isArray(c)) continue
    if (e.type === 'assistant') for (const x of c) if (x.type === 'tool_use') open.set(x.id, { tool: x.name, input: x.input || {}, since: e.timestamp })
    if (e.type === 'user') for (const x of c) if (x.type === 'tool_result') open.delete(x.tool_use_id)
  }
  // Tools that end as soon as a message arrives don't hold messages up.
  // "hc wait" also ends when a message is typed into the waiting terminal.
  for (const [k, v] of open) if (v.tool === 'Poll' || v.tool === 'AskUserQuestion' || (v.tool === 'Bash' && /^\s*hc(\.exe)?\s+wait\b/.test(v.input.command || ''))) open.delete(k)
  const first = [...open.values()][0]
  if (!first || !first.since) return null
  const i = first.input
  return { tool: first.tool, what: short(i.description || i.command || i.prompt || i.code || first.tool), since: first.since, secs: Math.round((Date.now() - Date.parse(first.since)) / 1000) }
}

/** The open tool call of a member's terminal, through the status-line bridge's record of its conversation. */
export function runningOf(address) {
  try {
    const j = JSON.parse(readFileSync(join(HOME, 'chatdeck-data', 'sessions', address + '.json'), 'utf8'))
    return j.transcript_path ? openToolCall(tail(j.transcript_path)) : null
  } catch { return null }
}

if (process.argv[1] && (() => { try { return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) } catch { return false } })()) {
  const out = {}
  for (const a of process.argv.slice(2)) { const r = runningOf(a); if (r) out[a] = r }
  process.stdout.write(JSON.stringify(out))
}
