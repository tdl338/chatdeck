// The morning after a Night Shift (specs/night-shift.md section 8): keep all of it, keep some tasks, or set it aside. The result is made and tested in a
// folder of the shift's own first; the person's main branch moves only when that worked, by one merge commit, so one command takes it all back.
import { join, resolve, sep, basename } from 'node:path'
import { existsSync, readdirSync, writeFileSync, rmSync } from 'node:fs'
import { git, gitWord, trialFolder, closeFolder, mainBranch, changedIn, trialDir } from './nightrepo.mjs'
import { nightEnv, realPlace } from './nightguard.mjs'
import { nightHome, events, standing, runChecks, prepare, worse } from './nightstate.mjs'
import { readJson, writeJson } from './store.mjs'
import { keepMessage } from './nightdocs.mjs'

export const KEEP_DAYS = 30
const line = (dir, a) => git(dir, a).out.trim()
const tip = (repo, b) => git(repo, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + b], { ok: true }).out.trim() || null
const aside = (s) => 'night-aside/' + s.night.name

/** A shift by its folder, only if it is one of ours. */
export function openShift(dir, env = process.env) {
  const d = resolve(String(dir || '')), s = realPlace(d).startsWith(realPlace(resolve(nightHome(env))) + sep) ? readJson(join(d, 'shift.json')) : null
  if (!s) throw new Error('That isn\'t a Night Shift.')
  return { ...s, dir: d }
}
/** Where a night stands: { state: 'running'|'waiting'|'empty'|'kept'|'some'|'aside'|'gone', … }. */
export function reviewOf(s) {
  const r = readJson(join(s.dir, 'review.json'), {}), st = standing(events(s.dir))
  if (!st.ended) return { state: 'running' }
  if (r.commit && git(s.repo, ['log', '--format=%h', '-1', '--fixed-strings', '--grep=This reverts commit ' + r.commit, r.commit + '..refs/heads/' + s.night.main], { ok: true }).out.trim()) return { ...r, state: 'undone' }
  if (r.state) return r
  const t = tip(s.repo, s.night.branch); if (!t) return { state: 'gone' }
  if (t === s.night.start) return { state: 'empty' }
  return git(s.repo, ['merge-base', '--is-ancestor', t, 'refs/heads/' + s.night.main], { ok: true }).code === 0 ? { state: 'kept' } : { state: 'waiting' } // kept: merged by hand
}
/** Every shift there is, newest first, from the folders alone. */
export function shiftFolders(env = process.env) {
  const ls = (d) => { try { return readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(d, e.name)) } catch { return [] } }, out = []
  for (const p of ls(nightHome(env))) for (const d of ls(join(p, 'shifts'))) { const s = readJson(join(d, 'shift.json')); if (s?.night && existsSync(s.repo)) out.push({ ...s, dir: d }) }
  return out.sort((a, b) => b.start0 - a.start0)
}
/** The same, with where each stands (which asks git). */
export const allShifts = (env = process.env) => shiftFolders(env).flatMap((s) => { try { return [{ s, review: reviewOf(s) }] } catch { return [] } })
/** What the nights of this project that wait for a review have done: [{ night, tasks: [title], files }]. */
export const waitingWork = (repo, env = process.env) => shiftFolders(env).filter((s) => s.repo === repo).flatMap((s) => { try { if (reviewOf(s).state !== 'waiting') return []; const done = standing(events(s.dir)).tasks.filter((t) => t.state === 'done'); return [{ night: s.night.name, tasks: done.map((t) => t.title), files: [...new Set(done.flatMap((t) => changedIn(repo, t.commit)))] }] } catch { return [] } })
/** The finished tasks of a night, to choose from. */
export const finished = (st) => st.tasks.filter((t) => t.state === 'done').map((t) => ({ id: t.id, title: t.title, done: t.done }))
/** The ones a list shows, and how many of them. */
export const toShow = (x) => x.review.state !== 'running' && x.review.state !== 'gone', SHOWN = 12

/** Makes the bundle in the trial folder: the whole night, or the chosen tasks picked onto the night's start. { head } | { why, needs } */
function bundle(s, st, ids, trial) {
  if (!ids) return { head: tip(s.repo, s.night.branch) }
  const done = st.tasks.filter((t) => t.state === 'done'), files = (t) => changedIn(s.repo, t.commit)
  git(trial, ['reset', '--hard', '--quiet', s.night.start])
  for (const t of done.filter((x) => ids.includes(x.id))) {
    if (git(trial, ['cherry-pick', '-m', '1', t.commit], { ok: true }).code === 0) continue
    git(trial, ['cherry-pick', '--abort'], { ok: true })
    const mine = files(t), left = done.slice(0, done.indexOf(t)).filter((x) => !ids.includes(x.id) && files(x).some((f) => mine.includes(f)))
    return { why: '"' + t.title + '" builds on work you left out' + (left.length ? ': ' + left.map((x) => '"' + x.title + '"').join(' and ') : '') + '.', needs: left.map((x) => x.id), task: t.id }
  }
  return { head: line(trial, ['rev-parse', 'HEAD']) }
}
/** ids: the tasks to keep, or null for all. { ok, commit, undo } | { ok: false, why, needs } */
export async function keep(s, ids = null, { env = process.env } = {}) {
  const no = (why, more = {}) => ({ ok: false, why, ...more }), st = standing(events(s.dir)), main = mainBranch(s.repo)
  if (reviewOf(s).state !== 'waiting') return no('This night doesn\'t wait for a review any more.')
  const done = st.tasks.filter((t) => t.state === 'done').map((t) => t.id)
  if (ids) { ids = done.filter((x) => ids.includes(x)); if (!ids.length) return no('Choose at least one task.'); if (ids.length === done.length) ids = null }
  const ready = () => {
    if (line(s.repo, ['branch', '--show-current']) !== main) return 'The project folder is on another branch. Switch it to ' + main + ' first.'
    if (git(s.repo, ['status', '--porcelain', '-uno']).out.trim()) return 'The project folder has changes that aren\'t committed. Commit them first, for example by asking your agent to, so nothing of yours gets mixed in.'
    return null
  }
  const busy = ready(); if (busy) return no(busy)
  // One at a time: the window can be closed and opened again while this is still testing.
  const lock = join(s.dir, 'keeping'), other = Number(readJson(lock)); if (other) { try { process.kill(other, 0); return no('It is already being tested. Give it a few minutes.') } catch { rmSync(lock, { force: true }) } }
  try { writeFileSync(lock, String(process.pid), { flag: 'wx' }) } catch { return no('It is already being tested. Give it a few minutes.') }
  const from = line(s.repo, ['rev-parse', 'refs/heads/' + main]), trial = trialDir(s.night), e = nightEnv(env, join(s.dir, 'empty'), s.keep), check = async () => (await prepare(trial, e)) ? null : runChecks(s.commands, trial, e, s.checkMs)
  try {
    trialFolder(s.night); const b = bundle(s, st, ids, trial); if (!b.head) return no(b.why, { needs: b.needs, task: b.task })
    git(trial, ['reset', '--hard', '--quiet', from])
    // Main has moved on since the night began: what counts as "no worse" is main as it is now.
    let before = st.checks.start; if (from !== s.night.start) { before = await check(); if (!before) return no('The project\'s packages couldn\'t be installed, so nothing was tested or kept.') }
    if (git(trial, ['merge', '--no-ff', '--quiet', '-m', keepMessage(s.night.name) + (ids ? '\n\nTasks: ' + ids.map((x) => st.tasks.find((t) => t.id === x).title).join('; ') : ''), b.head], { ok: true }).code !== 0) return no('The night\'s work clashes with changes made in the project since. Ask your agent to merge ' + s.night.branch + ' with you.')
    const commit = line(trial, ['rev-parse', 'HEAD'])
    if (line(trial, ['rev-parse', 'HEAD^{tree}']) !== line(s.repo, ['rev-parse', s.night.branch + '^{tree}']) || !st.checks.end) { // the very same files were tested when the shift ended
      const now = await check(); if (!now) return no('The project\'s packages couldn\'t be installed, so nothing was tested or kept.')
      const bad = worse(before, now); if (bad.length) return no((ids ? 'Without the tasks you left out, something breaks: ' : 'Together with the project as it is now, something breaks: ') + bad.join(' ') + ' Nothing was changed.')
    }
    const again = ready() || (line(s.repo, ['rev-parse', 'refs/heads/' + main]) !== from ? 'The project changed while this was being tested. Try again.' : null); if (again) return no(again)
    const m = git(s.repo, ['merge', '--ff-only', '--quiet', commit], { ok: true }); if (m.code !== 0) return no('Git couldn\'t update the project folder. A new file of yours may be in the way of one from the night. Nothing was changed.')
    const r = { state: ids ? 'some' : 'kept', commit, kept: st.tasks.filter((t) => (ids || done).includes(t.id)).map((t) => t.title), at: new Date().toISOString(), undo: gitWord(s.repo) + ' revert --no-edit -m 1 ' + commit.slice(0, 10) }
    closeFolder(s.night, trial); closeFolder(s.night, s.night.worktree)
    if (ids) { r.aside = aside(s); r.tip = tip(s.repo, s.night.branch); git(s.repo, ['branch', '-M', s.night.branch, r.aside]) }
    writeJson(join(s.dir, 'review.json'), r); return { ok: true, ...r }
  } finally { closeFolder(s.night, trial); rmSync(lock, { force: true }) }
}
/** Sets the night aside. Its work can be brought back for 30 days. */
export function discard(s) {
  const now = reviewOf(s).state; if (now !== 'waiting' && now !== 'empty') return { ok: false, why: 'This night doesn\'t wait for a review any more.' }
  closeFolder(s.night, s.night.worktree); const r = { state: 'aside', aside: aside(s), tip: tip(s.repo, s.night.branch), at: new Date().toISOString() }
  git(s.repo, ['branch', '-M', s.night.branch, r.aside]); writeJson(join(s.dir, 'review.json'), r); return { ok: true, ...r }
}
export function bringBack(s) {
  const r = reviewOf(s); if (r.state !== 'aside' || !tip(s.repo, r.aside)) return { ok: false, why: 'There is nothing to bring back.' }
  git(s.repo, ['branch', '-M', r.aside, s.night.branch]); writeJson(join(s.dir, 'review.json'), {}); return { ok: true, state: 'waiting' }
}
/** Deletes what was set aside more than 30 days ago, and only if nobody has worked on it since. */
export function sweep(shifts, now = Date.now()) {
  for (const { s, review: r } of shifts) if (r.aside && r.tip && now - new Date(r.at) > KEEP_DAYS * 86400000 && tip(s.repo, r.aside) === r.tip) { git(s.repo, ['branch', '-D', r.aside], { ok: true }); writeJson(join(s.dir, 'review.json'), { ...r, aside: null, state: r.state === 'aside' ? 'gone' : r.state }) }
}
export const label = (s) => basename(s.repo) + ', ' + s.night.name
