// B8: a journal for the commands that take several steps (team release, team install-dev): chatdeck-data/journal/<cmd>-<id>.json.
// Each finished step is written as it finishes, so a run that is stopped (the terminal closed, a crash, a limit) can be run again and
// continue after the last finished step instead of starting over, or failing because the first half already happened.
//   { cmd, id, key, startedAt, steps: [{ step, ok, detail, at }], data: { pr, pushedSha, backup, ... }, complete }
// `key` says what the journal belongs to (the head commit, the branch): a rerun with another key starts a new journal.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { HOME, readJson, writeJson, now } from './teamkit.mjs'

export const journalFile = (cmd, id, home = HOME) => join(home, 'chatdeck-data', 'journal', cmd + '-' + String(id).replace(/[^\w.-]+/g, '-') + '.json')
const same = (a, b) => JSON.stringify(a || {}) === JSON.stringify(b || {})

/** Open (or start) the journal of one run. Options: key, fresh (ignore an old one), home. Returns { resumed, why, done(step), data, record(step, ok, detail, extra), finish(ok) }. */
export function openJournal(cmd, id, { key = {}, fresh = false, home = HOME } = {}) {
  const file = journalFile(cmd, id, home)
  const old = readJson(file, null)
  let j = null, why = null
  if (old && !fresh && !old.complete && same(old.key, key)) j = old
  else if (old && !old.complete && !fresh) why = 'an unfinished run of this command exists, but for different work (' + JSON.stringify(old.key) + '): started a new one'
  const resumed = Boolean(j)
  if (!j) j = { cmd, id, key, startedAt: now(), steps: [], data: {}, complete: false }
  const save = () => writeJson(file, j)
  save()
  return {
    file, resumed, why, journal: j,
    get data() { return j.data },
    /** Has this step finished (ok) in this run or an earlier one? */
    done: (step) => j.steps.some((s) => s.step === step && s.ok),
    record(step, ok, detail, extra = {}) { j.steps = j.steps.filter((s) => s.step !== step); j.steps.push({ step, ok, detail: String(detail || '').slice(0, 400), at: now() }); Object.assign(j.data, extra); save() },
    /** Steps whose work was undone (a rollback): a rerun does them again. */
    forget(...names) { j.steps = j.steps.filter((x) => !names.includes(x.step)); for (const n of names) delete j.data[n]; save() },
    finish(ok) { if (ok) { j.complete = true; j.completedAt = now() } save() },
  }
}
/** The unfinished journals: [{ cmd, id, lastStep, at }]. */
export function unfinished(home = HOME) {
  const dir = join(home, 'chatdeck-data', 'journal'); const out = []
  try { for (const n of readdirSync(dir).filter((n) => n.endsWith('.json'))) { const j = readJson(join(dir, n), null); if (j && !j.complete) out.push({ cmd: j.cmd, id: j.id, lastStep: (j.steps.filter((s) => s.ok).pop() || {}).step || null, at: (j.steps.at(-1) || {}).at || j.startedAt }) } } catch {}
  return out
}

/** The unfinished journal for this work, read only (nothing is created): or null. */
export function peek(cmd, id, { key = {}, home = HOME } = {}) {
  const old = readJson(journalFile(cmd, id, home), null)
  return old && !old.complete && same(old.key, key) ? old : null
}
