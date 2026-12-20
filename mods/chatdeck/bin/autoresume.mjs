// R6: opt-in automatic resume, per team. The setting lives in the team's own team.json: auto_resume (true/false, off unless set) and
// auto_resume_cap (resumes per calendar day, default 10). Not tied to developer mode. The older global `team heal set auto_resume=on` still turns it on
// for teams that never chose. A member is resumed only when it has a Doing task with a checkpoint; one per watchdog look, and not while the last
// one resumed is still working. Each resume is logged as "resume by watchdog". Pure helpers: the watchdog and `team autoresume` call them.
import { readFileSync, writeFileSync, renameSync } from 'node:fs'
export const DEFAULT_CAP = 10
/** { on, cap } from the team's team.json record and the global fallback. */
export function settingOf(info, globalOn = false) {
  const i = info || {}
  return { on: typeof i.auto_resume === 'boolean' ? i.auto_resume : Boolean(globalOn), cap: Number.isInteger(i.auto_resume_cap) && i.auto_resume_cap >= 0 ? i.auto_resume_cap : DEFAULT_CAP, own: typeof i.auto_resume === 'boolean' }
}
/** Has the task a Doing status and at least one checkpoint? Only such work is resumed by itself. */
export const resumable = (task) => Boolean(task && task.status === 'doing' && Array.isArray(task.progress) && task.progress.length)
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10)
/** Resumes left today (state.autoResume = { day, n }). */
export function leftToday(state, now, cap) { const a = state && state.autoResume; return Math.max(0, cap - (a && a.day === dayOf(now) ? a.n : 0)) }
/** Count one resume against today's cap; false (and nothing counted) when the cap is used up. */
export function spend(state, now, cap) {
  if (leftToday(state, now, cap) < 1) return false
  const a = state.autoResume && state.autoResume.day === dayOf(now) ? state.autoResume : (state.autoResume = { day: dayOf(now), n: 0 }); a.n++; return true
}
/** Write one field of team.json (atomically); the other fields stay. */
export function writeTeamSetting(file, patch) {
  let o = {}; try { o = JSON.parse(readFileSync(file, 'utf8')) } catch {}
  Object.assign(o, patch); const tmp = file + '.tmp'; writeFileSync(tmp, JSON.stringify(o, null, 2)); renameSync(tmp, file); return o
}
