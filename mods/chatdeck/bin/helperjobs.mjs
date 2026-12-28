// The work the helper (helper.mjs) does for the Chatdeck mod, in its worker thread: the same scripts the mod
// otherwise runs as a node process each time (transcript.mjs, history.mjs, running.mjs, the usage-limits read),
// called as functions. Each job takes the request's args and returns the JSON text to answer with.
import { join } from 'node:path'
import { HOME } from './teamkit.mjs'
import { newestLimits } from './limits.mjs'
import { readTranscript } from './transcript.mjs'
import { history } from './history.mjs'
import { runningOf } from './running.mjs'
import { artifactsOf } from './artifacts.mjs'
import { countWithKey, COUNT_MODEL } from './tokens.mjs'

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
  limits: () => JSON.stringify(newestLimits(join(HOME, 'chatdeck-data', 'sessions'))),
  // T212: the size of a text, counted with Chatdeck's own key (this process's environment; members and the lead do not have it). Answers a number and where it came from, never the key.
  count: async (args) => { const text = String((args && args.text) || ''), model = Object.hasOwn(COUNT_MODEL, args && args.model) ? args.model : 'sonnet'; if (text.length > 8 * 1024 * 1024) return JSON.stringify({ tokens: Math.ceil(text.length / 3), source: 'estimate', failed: 'too big' }); return JSON.stringify(await countWithKey(text, { model })) },
  ping: () => JSON.stringify({ ok: true }),
}
