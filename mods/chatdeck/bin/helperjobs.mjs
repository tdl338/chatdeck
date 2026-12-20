// The work the helper (helper.mjs) does for the Chatdeck mod, in its worker thread: the same scripts the mod
// otherwise runs as a node process each time (transcript.mjs, history.mjs, running.mjs, the usage-limits read),
// called as functions. Each job takes the request's args and returns the JSON text to answer with.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOME } from './teamkit.mjs'
import { readTranscript } from './transcript.mjs'
import { history } from './history.mjs'
import { runningOf } from './running.mjs'
import { artifactsOf } from './artifacts.mjs'
import { countWithKey, COUNT_MODEL } from './tokens.mjs'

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
  // T189: { logs: [{ who, path }], specs, limit }: the artifacts and files for the fold on top of the chat.
  artifacts: (args) => JSON.stringify(artifactsOf(args)),
  limits: () => JSON.stringify(limits()),
  // T212: the size of a text, counted with Chatdeck's own key (this process's environment; members and the lead do not have it). Answers a number and where it came from, never the key.
  count: async (args) => { const text = String((args && args.text) || ''), model = Object.hasOwn(COUNT_MODEL, args && args.model) ? args.model : 'sonnet'; if (text.length > 8 * 1024 * 1024) return JSON.stringify({ tokens: Math.ceil(text.length / 3), source: 'estimate', failed: 'too big' }); return JSON.stringify(await countWithKey(text, { model })) },
  ping: () => JSON.stringify({ ok: true }),
}
