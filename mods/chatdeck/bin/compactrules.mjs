// When a member's conversation is compacted (T179 item 1). Pure rules: the watchdog (watchdog.mjs, step 4) acts on them.
// Every step re-reads the whole context, so a smaller one makes each later step cheaper (T175: 100k+ tokens per call for long-lived members).
//   afterTask    a member that finished a task and holds none in Doing: compact from 100k tokens, so each task starts small
//   area         ... and from 40k when its next task is in a different area than the one it finished (nothing of the old one helps)
//   idle         at rest 3 minutes: member 150k, lead 150k
//   budget       a worker turn that passes 120k gets a checkpoint + compaction nudge at its next tool boundary; the turn is not cut
export const CTX = { member: 150000, lead: 150000, afterTask: 100000, areaFloor: 40000, budget: 120000 }
// A model priced by prompt length (Haiku 5.5, prices.json) gets its turn budget just under the price line: every request over it costs several times more (T212).
import { tierOf } from './prices.mjs'
import { COUNT_MODEL, tierStatus } from './tokens.mjs'
export const TIER_MARGIN = 0.9
export const budgetFor = (model) => { const t = tierOf(COUNT_MODEL[model] || model); return t ? Math.min(CTX.budget, Math.floor(t.tokens * TIER_MARGIN)) : CTX.budget }

const STOP = new Set(['with', 'from', 'that', 'this', 'into', 'then', 'when', 'task', 'tasks', 'team', 'item', 'items', 'stream', 'make', 'add', 'the', 'and', 'for', 'new', 'fix', 'more', 'also', 'its', 'one', 'own', 'chatdeck', 'mjs', 'bin', 'mods', 'scripts', 'test', 'tests'])
/** The words that say what area of the code a task is about: its title and the files it touched (names and folders, without extensions). */
export function areaWords(task) {
  if (!task) return new Set()
  const files = task.done && Array.isArray(task.done.files) ? task.done.files : []
  const text = [task.title || '', ...files.map((f) => String(f).replace(/\.[a-z0-9]+$/i, '').replace(/[\\/_.-]+/g, ' '))].join(' ').toLowerCase()
  return new Set(text.split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !STOP.has(w) && !/^t?\d+$/.test(w)))
}
/** Do two tasks look like the same area? Shared words relative to the smaller set; a task with no words is treated as the same (nothing to go on: do not compact early). */
export function sameArea(a, b) {
  const x = areaWords(a), y = areaWords(b)
  if (!x.size || !y.size) return true
  let n = 0; for (const w of x) if (y.has(w)) n++
  return n / Math.min(x.size, y.size) >= 0.2
}

/** Why a member at rest is compacted now, or null. finished: it just finished a task and has none in Doing; lastDone: that task; next: the task it will do next (or null);
 *  idleMs: how long it has been at rest; recentlyCompacted: compacted within compactEvery. */
export function compactWhy({ role, tok, finished, lastDone, next, idleMs, recentlyCompacted, compactIdleMs = 180000, flagged = false }) {
  if (flagged && tok >= CTX.areaFloor) return 'its turn passed the context budget'
  if (finished && tok >= CTX.afterTask) return 'after its task'
  if (finished && next && lastDone && tok >= CTX.areaFloor && !sameArea(lastDone, next)) return 'between tasks in different areas'
  if (idleMs >= compactIdleMs && tok >= (role === 'lead' ? CTX.lead : CTX.member) && !recentlyCompacted) return 'while idle'
  return null
}

const tierPhrase = (model, tok) => { const s = model ? tierStatus(COUNT_MODEL[model] || model, tok) : null; return s && (s.over || s.near) ? ' (' + s.text.replace(/\s*\(\d+k\)/, '').replace(/\s+/g, ' ').trim() + ')' : '' }
/** The note a working member gets when its turn passes the budget (delivered between tool calls: it starts no turn and cuts nothing). */
export const budgetNote = (tok, task, model) => 'Your context is ' + Math.round(tok / 1000) + 'k tokens' + tierPhrase(model, tok) + ', and every step now re-reads all of it. Checkpoint at your next natural pause' + (task ? ': team task progress ' + task.id + ' "<what is done>" --next "<what comes next>"' : '') + ', and commit what works. When this turn ends the watchdog compacts your conversation, so write down anything you must keep (the checkpoint is kept). Do not stop what you are doing for this; it asks nothing else.'
