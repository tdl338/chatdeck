// B6: a done task goes on: done -> installed -> released. At done the task records its git position (branch, base, commits); install-dev
// records what it installed in chatdeck-data/installed.json and marks the done tasks whose commits are in it; release marks them released.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { HOME, boardOf, changeTask, readJson, writeJson, now } from './teamkit.mjs'
import { baseOf } from './handoff.mjs'
import { addedLines } from './release.mjs'

const git = (cwd, args) => { const r = spawnSync('git', ['-C', cwd, '-c', 'core.quotePath=false', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); return { code: r.status ?? 1, out: (r.stdout || '').trim() } }
export const STAGES = ['done', 'installed', 'released']
export const installedFile = (home = HOME) => join(home, 'chatdeck-data', 'installed.json')
/** What the last install-dev put in: { branch, commit, base, at, backup }, or null. */
export const readInstalled = (home = HOME) => readJson(installedFile(home), null)
export function writeInstalled(rec, home = HOME) { writeJson(installedFile(home), { ...rec, at: rec.at || now() }) }

/** The git position of the work in `cwd`: { branch, base, commits: [sha...] (oldest first, at most 60), head }; {} when it is not a git folder or has none. */
export function gitPosition(cwd, task) {
  if (!cwd || !existsSync(cwd) || git(cwd, ['rev-parse', '--git-dir']).code !== 0) return {}
  const head = git(cwd, ['rev-parse', 'HEAD']); if (head.code !== 0) return {}
  const br = git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).out, base = baseOf(cwd, task)
  const commits = base && base !== head.out ? git(cwd, ['rev-list', '--reverse', '-n', '60', base + '..HEAD']).out.split('\n').filter(Boolean) : []
  return { ...(br && br !== 'HEAD' ? { branch: br } : {}), ...(base ? { base } : {}), commits, head: head.out }
}
/** Is every commit of the task reachable from `ref` in `repo`? A task with no commits cannot be placed. */
export function inRef(repo, task, ref) {
  const said = task.done && task.done.commit ? [...(task.done.others || []), task.done.commit] : [], own = task.commits || []
  const cs = said.length > 1 ? [...new Set([...own, ...said])] : own.length ? own : said // the task's own list holds only the repository its owner works in
  if (!cs.length) return false
  // Reported with commits of two repositories: each repository answers for its own.
  const here = task.done && task.done.others ? cs.filter((c) => git(repo, ['cat-file', '-e', c + '^{commit}']).code === 0) : cs
  return here.length > 0 && here.every((c) => git(repo, ['merge-base', '--is-ancestor', c, ref]).code === 0)
}
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
/**
 * Does the task's net change still stand in `ref`? Its commits being ancestors is not enough: a later commit may have taken the change out again
 * (T60 and T61 were reverted by T63 and were still marked installed). The rule: take what the task added (the diff of the commit it was reported done with), keep the added lines that mean something (trimmed, 8+ characters), and count how many are still in the same file at `ref`.
 * The change stands when at least a tenth of them are (later edits reword some) and at least one is; T57's cd fix, kept 9 of 46 after the heredoc part of its commit was removed, stands, T60's 1 of 41 does not. A task that added nothing of that
 * kind (only removals, or tiny edits) cannot be judged this way and stands. Returns { stands, kept, total }.
 */
export function netStands(repo, task, ref) {
  // The commit the task was reported done with (its `commits` list is everything since the branch's base, often 60 commits of other work).
  const several = task.done && task.done.others && task.done.others.length ? [...task.done.others, task.done.commit].filter((c) => git(repo, ['cat-file', '-e', c + '^{commit}']).code === 0) : []
  const cs = several.length ? several.slice(-1) : task.done && task.done.commit ? [task.done.commit] : task.commits && task.commits.length ? [task.commits[task.commits.length - 1]] : []
  if (!cs.length || git(repo, ['cat-file', '-e', cs[0] + '^{commit}']).code !== 0) return { stands: true, kept: 0, total: 0 }
  // The done commit alone can be a one-line fixup of a larger task (T186: 0 of 1 lines): start at the task's earliest checkpoint commit still in the repo.
  const early = (task.progress || []).map((p) => p.commit).filter((c) => c && git(repo, ['cat-file', '-e', c + '^{commit}']).code === 0 && git(repo, ['merge-base', '--is-ancestor', c, cs[0]]).code === 0)
  const first = early.length ? early[0] : cs[0], last = cs[cs.length - 1]
  const from = git(repo, ['rev-parse', '--verify', '--quiet', first + '^']).code === 0 ? first + '^' : EMPTY_TREE
  // Reported with several commits: what each of them added, never what somebody else committed in between, and without what a later one of them took away again.
  const added = new Map()   // file -> added lines
  const linesOf = (p, q) => { const d = git(repo, ['diff', '--unified=0', '--no-color', '--no-ext-diff', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/', p, q]); return d.code === 0 ? addedLines(d.out).map(({ path, text }) => [path, text.trim()]).filter(([path, l]) => path && l.length >= 8) : null }
  for (const [p, q] of several.length > 1 ? several.map((c) => [git(repo, ['rev-parse', '--verify', '--quiet', c + '^']).code === 0 ? c + '^' : EMPTY_TREE, c]) : [[from, last]]) {
    const plus = linesOf(p, q), minus = several.length > 1 && added.size ? linesOf(q, p) : []; if (!plus || !minus) return { stands: true, kept: 0, total: 0 }
    const gone = new Map(); for (const [f, l] of minus) if (added.has(f)) { if (!gone.has(f)) gone.set(f, new Set()); gone.get(f).add(l) }
    for (const [f, ls] of gone) added.set(f, added.get(f).filter((l) => !ls.has(l)))
    for (const [f, l] of plus) { if (added.has(f)) added.get(f).push(l); else added.set(f, [l]) }
  }
  let kept = 0, total = 0, moved = null
  // A file renamed since then: its lines are under its new name.
  const nameNow = (f) => { if (!moved) { moved = new Map(); const n = git(repo, ['diff', '--name-status', '-z', '-M', '--diff-filter=R', last, ref]).out.split('\0'); for (let i = 0; i + 2 < n.length; i += 3) moved.set(n[i + 1], n[i + 2]) } return moved.get(f) }
  for (const [f, lines] of added) {
    if (!lines.length) continue
    let now = git(repo, ['show', ref + ':' + f]); if (now.code !== 0 && nameNow(f)) now = git(repo, ['show', ref + ':' + nameNow(f)])
    const have = new Set(now.code === 0 ? now.out.split('\n').map((x) => x.trim()) : [])
    for (const l of lines) { total++; if (have.has(l)) kept++ }
  }
  return { stands: total === 0 || (kept > 0 && kept / total >= 0.1), kept, total }
}
/** After install-dev: the done tasks whose commits are in `commit` and whose change still stands there become installed. Returns their ids;
 *  a task whose commits are in it but whose change was taken out again is marked `reverted` (not installed), listed in `reverted`. */
export function markInstalled(teamId, repo, commit, { branch, by = 'install-dev', revertedOut } = {}) {
  const ids = []
  for (const t of boardOf(teamId).tasks) {
    if (t.status !== 'done' || (t.stage && t.stage !== 'done') || !inRef(repo, t, commit)) continue
    const n = netStands(repo, t, commit)
    if (!n.stands) {
      if (!t.reverted || t.reverted.commit !== commit.slice(0, 12)) changeTask(teamId, t.id, { reverted: { at: now(), commit: commit.slice(0, 12), kept: n.kept, total: n.total } }, by, 'not installed: its commits are in ' + commit.slice(0, 9) + ' but its change was taken out again (' + n.kept + ' of ' + n.total + ' added lines remain)')
      if (revertedOut) revertedOut.push(t.id)
      continue
    }
    changeTask(teamId, t.id, { stage: 'installed', installed: { at: now(), commit: commit.slice(0, 12), ...(branch ? { branch } : {}) }, ...(t.reverted ? { reverted: null } : {}) }, by, 'installed' + (branch ? ' (' + branch + ')' : ''))
    ids.push(t.id)
  }
  return ids
}
/** After release: done and installed tasks whose commits are in `ref` become released (version, PR). Returns their ids. */
export function markReleased(teamId, repo, ref, { version, pr, by = 'release' } = {}) {
  const ids = []
  for (const t of boardOf(teamId).tasks) {
    if (t.status !== 'done' || t.stage === 'released' || !inRef(repo, t, ref) || !netStands(repo, t, ref).stands) continue
    changeTask(teamId, t.id, { stage: 'released', released: { at: now(), version, ...(pr ? { pr } : {}) } }, by, 'released in v' + version + (pr ? ' (PR #' + pr + ')' : ''))
    ids.push(t.id)
  }
  return ids
}
