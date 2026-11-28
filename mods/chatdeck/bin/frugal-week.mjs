#!/usr/bin/env node
// Frugal's savings estimate: tokens a session (and the past week) saved compared with
// running every turn at high effort. Reads Frugal's per-session status files.
// Usage: node frugal-week.mjs [<session-id>]
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
const dir = join(homedir(), '.claude', 'frugal', 'status')
const want = process.argv[2]
const week = Date.now() - 7 * 86400000
const files = []
try { for (const n of readdirSync(dir)) if (n.endsWith('.json')) { const p = join(dir, n); try { if (statSync(p).mtimeMs >= week) files.push(JSON.parse(readFileSync(p, 'utf8'))) } catch {} } } catch {}
const HIGH = ['high', 'xhigh', 'max']
const sum = (fs, pick) => fs.reduce((a, f) => { for (const [lvl, b] of Object.entries((f.stats && f.stats.byEffort) || {})) if (pick(lvl)) { a.turns += b.turns || 0; a.out += b.outputTokens || 0 } return a }, { turns: 0, out: 0 })
const high = sum(files, (l) => HIGH.includes(l))
const lowered = (l) => l === 'low' || l === 'medium'
// A lowered turn is taken to have written a typical share of what it would have at high effort
// (low 45%, medium 70%). Where this week has high-effort turns, their average output caps the
// estimate, and it is never the basis by itself: a short question compared with the average of long
// working turns would claim far more than it saved.
const ratio = { low: 0.45, medium: 0.7 }
function saved(fs) {
  let s = 0, actual = 0
  for (const f of fs) for (const [lvl, b] of Object.entries((f.stats && f.stats.byEffort) || {})) {
    actual += b.outputTokens || 0
    if (!lowered(lvl) || !b.turns) continue
    const typical = (b.outputTokens || 0) / ratio[lvl]
    const base = high.turns ? Math.min(typical, (high.out / high.turns) * b.turns) : typical
    s += Math.max(0, base - (b.outputTokens || 0))
  }
  return { saved: Math.round(s), pct: actual + s > 0 ? Math.round((100 * s) / (actual + s)) : 0 }
}
const mine = want ? files.filter((f) => f.session === want) : []
console.log(JSON.stringify({ session: saved(mine), week: saved(files), basis: 'a low turn writes about 45% of a high one, a medium turn about 70%', sessions: files.length }))
