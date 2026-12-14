// The work the helper (helper.mjs) does for the Chatdeck mod, in its worker thread: the same scripts the mod
// otherwise runs as a node process each time (transcript.mjs, history.mjs, running.mjs, the usage-limits read),
// called as functions. Each job takes the request's args and returns the JSON text to answer with.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOME } from './teamkit.mjs'
import { readTranscript } from './transcript.mjs'
import { history } from './history.mjs'
import { runningOf } from './running.mjs'

// Usage limits are the account's: each window (5-hour, weekly) from the newest session that reported it.
function limits() {
  const d = join(HOME, 'chatdeck-data', 'sessions')
  const w = {}
  let at = null
  let names = []
  try { names = readdirSync(d) } catch {}
  for (const n of names) {
    if (!n.endsWith('.json')) continue
    try {
      const j = JSON.parse(readFileSync(join(d, n), 'utf8'))
      if (!j.rate_limits || !j.at) continue
      for (const [k, v] of Object.entries(j.rate_limits)) if (v && (!w[k] || j.at > w[k].at)) w[k] = { at: j.at, v }
      if (!at || j.at > at) at = j.at
    } catch {}
  }
  const rl = {}
  for (const k in w) rl[k] = w[k].v
  return at ? { at, rate_limits: rl } : null
}

// Code history for Coordination (Herdr's runtime has no sqlite): what each task changed, { tasks: [ids], team }.
async function whatTasks(args) {
  const { whatTasksChanged } = await import('./provwhy.mjs')
  return JSON.stringify(whatTasksChanged(Array.isArray(args && args.tasks) ? args.tasks.map(String).slice(0, 40) : [], { team: (args && args.team) || null }))
}

export const JOBS = {
  why: (args) => whatTasks(args),
  // args: the transcript.mjs arguments ([path, '--turns', n, '--cache', dir, …]).
  transcript: (args) => readTranscript(Array.isArray(args) ? args.map(String) : []),
  // args: { dirs, files, cache }, as history.mjs reads from its request file.
  history: (args) => JSON.stringify(history(args || {})),
  // args: terminal addresses.
  running: (args) => { const out = {}; for (const a of Array.isArray(args) ? args : []) { const r = runningOf(String(a)); if (r) out[a] = r } return JSON.stringify(out) },
  limits: () => JSON.stringify(limits()),
  ping: () => JSON.stringify({ ok: true }),
}
