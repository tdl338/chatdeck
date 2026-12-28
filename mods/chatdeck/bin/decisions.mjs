// What the person decided, as it holds now. Apart from teamkit.mjs, so that the watchdog need not load the rules.
import { readJson, teamFile, boardOf } from './teamkit.mjs'
import { endedTurned } from './gaterules.mjs'

/** The team's decisions without the "allow ... until T12" that are over: T12 is done, was done since (reopened work needs a new word), or is off the board. The board is read only when a decision names a task. */
export function decisionsOf(id) {
  const all = readJson(teamFile(id, 'decisions.json'), []); if (!Array.isArray(all)) return []
  let tasks
  return endedTurned(all, (tid, d) => {
    const t = (tasks ??= new Map(boardOf(id).tasks.map((x) => [x.id, x]))).get(tid)
    return !t || t.status === 'done' || Boolean(t.last_done && (!d.at || t.last_done >= d.at))
  })
}
