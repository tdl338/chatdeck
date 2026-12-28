// A Night Shift's place in git (specs/night-shift.md sections 3 and 5, layer 2): its start tag, its branch, its worktrees, and the check on what a
// task really changed before that goes on the night branch. Agents can't do any of this; Chatdeck does. The person's folder and main are never touched.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { protectedFile, NO_REMOTE } from './nightguard.mjs'

export const MAX_MOVES = 10
const COMMITS = new Set(['commit', 'commit-tree', 'merge', 'cherry-pick', 'revert', 'stash', 'tag'])
// A computer where git was never told a name and email can't make commits. There, the night's commits are signed Night Shift.
const NOBODY = ['-c', 'user.name=NightShift', '-c', 'user.email=night-shift@localhost'], named = new Map()
const nameless = (dir, env) => { if (!named.has(dir)) named.set(dir, spawnSync('git', ['var', 'GIT_COMMITTER_IDENT'], { cwd: dir, env }).status === 0 && spawnSync('git', ['var', 'GIT_AUTHOR_IDENT'], { cwd: dir, env }).status === 0); return !named.get(dir) }
/** The same for the agents' own commits. */
export const signer = (dir) => (nameless(dir, process.env) ? { GIT_AUTHOR_NAME: 'NightShift', GIT_AUTHOR_EMAIL: 'night-shift@localhost', GIT_COMMITTER_NAME: 'NightShift', GIT_COMMITTER_EMAIL: 'night-shift@localhost' } : {})
/** How a command that makes a commit starts, for the person to copy. */
export const gitWord = (dir) => ['git', ...(nameless(dir, process.env) ? NOBODY : [])].join(' ')
/** git in dir. No hooks, no other repository, nobody asked: these run while the person is away. */
export function git(dir, args, { ok = false } = {}) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }
  for (const k of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|CONFIG.*|OBJECT_DIRECTORY|NAMESPACE)$/.test(k)) delete env[k]
  const r = spawnSync('git', ['-c', 'core.hooksPath=' + join(dir, '.no-hooks-here'), ...NO_REMOTE.flatMap((k) => ['-c', k + '=never']), '-c', 'core.quotePath=false', '-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false', '-c', 'core.fsmonitor=false', ...(COMMITS.has(args[0]) && nameless(dir, env) ? NOBODY : []), ...args], { cwd: dir, encoding: 'utf8', env, maxBuffer: 256 * 1024 * 1024, windowsHide: true })
  if (r.status !== 0 && !ok) throw new Error('git ' + args[0] + ': ' + (r.stderr || r.error?.message || 'failed').trim().split('\n').at(-1))
  return { code: r.status, out: r.stdout || '' }
}
const line = (dir, args) => git(dir, args).out.trim()
const has = (dir, ref) => git(dir, ['rev-parse', '--verify', '--quiet', ref], { ok: true }).code === 0

/** The project's main branch: what GitHub calls the default, else main or master. */
export function mainBranch(repo) {
  const o = git(repo, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { ok: true }).out.trim().replace(/^origin\//, '')
  const b = [o, 'main', 'master'].find((x) => x && has(repo, 'refs/heads/' + x))
  if (!b) throw new Error('this project has no main branch on this computer')
  return b
}
/** The tag at the start, the night branch from it, and a folder of its own for that branch. dir: where the shift's worktrees go, outside the project. */
export function openNight(repo, dir, date) {
  const main = mainBranch(repo), start = line(repo, ['rev-parse', 'refs/heads/' + main])
  let name = date
  for (let n = 2; has(repo, 'refs/heads/night-shift/' + name) || has(repo, 'refs/tags/night-shift/' + name + '-start'); n++) name = date + '-' + n
  const branch = 'night-shift/' + name, tag = branch + '-start', worktree = join(dir, name, 'night')
  mkdirSync(dirname(worktree), { recursive: true })
  git(repo, ['tag', tag, start])
  git(repo, ['worktree', 'add', '--quiet', '-b', branch, worktree, start])
  return { repo, main, start, branch, tag, worktree, name, dir: join(dir, name) }
}
/** Where a task's work is: a branch and a folder of its own. */
export const taskOf = (night, id) => ({ id, branch: 'night-task/' + night.name + '/' + id, worktree: join(night.dir, 'task-' + id) })
/** Where merges are tried. */
export const trialDir = (night) => join(night.dir, 'trial')
/** Makes them, from where the night is now. */
export function openTask(night, id) {
  if (!/^[A-Za-z0-9][\w-]{0,40}$/.test(id)) throw new Error('a task id is letters, digits, - and _')
  const { branch, worktree } = taskOf(night, id)
  if (existsSync(worktree)) throw new Error('task ' + id + ' already has a folder')
  const base = line(night.worktree, ['rev-parse', 'HEAD'])
  git(night.repo, ['worktree', 'add', '--quiet', '-b', branch, worktree, base])
  return { id, branch, worktree, base }
}
export const wasThere = (dir, start, rel) => git(dir, ['cat-file', '-e', start + ':' + rel.replace(/\\/g, '/')], { ok: true }).code === 0

const LEAKS = [[/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'], [/\b(AKIA|ASIA)[A-Z0-9]{16}\b/, 'an AWS key'], [/\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})/, 'a GitHub token'], [/\bsk-ant-[\w-]{20,}/, 'an Anthropic key'], [/\bsk_live_[A-Za-z0-9]{16,}/, 'a Stripe key'], [/\bxox[abprs]-[\w-]{20,}/, 'a Slack token']]
/** What a finished task changed. commit: its merge on the night branch. */
export const changedIn = (repo, commit) => line(repo, ['diff', '--name-only', commit + '^1', commit]).split('\n').filter(Boolean)
/** Everything wrong with the change from base to head, in plain words. Empty: it may go on the night branch. rules: { offLimits, hasTests }, as the guard's. */
export function checkChange(dir, start, base, head, rules = {}) {
  const bad = []
  if (git(dir, ['merge-base', '--is-ancestor', base, head], { ok: true }).code !== 0) return ['It doesn\'t build on the night\'s work: its history was rewritten.']
  // Every commit, not only the end: a secret added and taken out again is still in the history.
  const steps = line(dir, ['rev-list', '--reverse', base + '..' + head]).split('\n').filter(Boolean)
  if (!steps.length) return ['It has no commits.']
  const look = (from, to, whole) => {
    const f = git(dir, ['diff', '--raw', '-z', '-M90%', '-l0', '--no-ext-diff', '--no-textconv', from, to]).out.split('\0'); let moves = 0
    for (let i = 0; i < f.length - 1;) {
      const [, mode, , , kind] = f[i++].split(' '); const a = f[i++], b = /^[RC]/.test(kind) ? f[i++] : a
      if (kind[0] === 'R') moves++
      if (kind === 'D' && whole && wasThere(dir, start, a)) bad.push('It deletes ' + a + ', which was there before the shift.')
      for (const p of new Set([a, b])) { const why = protectedFile(p, rules); if (why) bad.push('It changes ' + p + ': ' + why + '.') }
      if (mode === '120000') bad.push(b + ' is a link to another place.')
      if (mode === '160000') bad.push(b + ' brings in another repository.')
    }
    if (whole && moves > MAX_MOVES) bad.push('It moves or renames ' + moves + ' files. The most is ' + MAX_MOVES + '.')
    let file = ''
    for (const l of git(dir, ['diff', '--no-ext-diff', '--no-textconv', '--text', '-U0', from, to]).out.split('\n')) { if (l.startsWith('+++ ')) file = l.slice(6); else if (l[0] === '+') for (const [re, what] of LEAKS) if (re.test(l)) bad.push(file + ' has ' + what + ' in it.') }
  }
  look(base, head, true)
  for (const c of steps) { const ps = line(dir, ['rev-list', '--parents', '-n', '1', c]).split(' ').slice(1); if (ps.length > 1) bad.push('It has a merge in it.'); look(ps[0], c, false) }
  return [...new Set(bad)]
}
/** What is wrong with a task's work as it stands, before anyone reviews it: { head, why: [] }. */
export function inspectTask(night, task, rules = {}) {
  const head = line(night.repo, ['rev-parse', 'refs/heads/' + task.branch])
  if (git(task.worktree, ['status', '--porcelain']).out.trim()) return { head, why: ['It has changes that aren\'t committed.'] }
  return { head, why: checkChange(night.repo, night.start, line(night.repo, ['merge-base', head, 'refs/heads/' + night.branch]), head, rules) }
}
/** Puts a finished task on the night branch as one merge commit, or says why not. The merge is made and tried in a folder of its own first
 *  (check: async (dir) => what is wrong), so the night branch only ever holds work that passed together with everything already on it.
 *  head: the commit that was reviewed; anything else on the task's branch is refused. { ok, commit } | { ok: false, why, clash } */
export async function acceptTask(night, task, { message, head, check = async () => [], ...rules } = {}) {
  const seen = inspectTask(night, task, rules); if (seen.why.length) return { ok: false, why: seen.why }
  if (head && seen.head !== head) return { ok: false, why: ['It changed after it was reported.'] }
  if (line(night.worktree, ['symbolic-ref', '--short', 'HEAD']) !== night.branch || git(night.worktree, ['status', '--porcelain', '-uno']).out.trim()) return { ok: false, why: ['The night branch\'s folder isn\'t as Chatdeck left it.'] }
  const trial = trialFolder(night), from = line(night.worktree, ['rev-parse', 'HEAD'])
  if (git(trial, ['merge', '--no-ff', '--quiet', '-m', message || 'Task ' + task.id, seen.head], { ok: true }).code !== 0) { git(trial, ['merge', '--abort'], { ok: true }); return { ok: false, clash: true, why: ['It clashes with work already on the night branch.'] } }
  const commit = line(trial, ['rev-parse', 'HEAD']), bad = await check(trial); if (bad.length) return { ok: false, why: bad }
  if (line(night.worktree, ['rev-parse', 'HEAD']) !== from) return { ok: false, why: ['The night branch moved meanwhile. Accept it again.'] }
  git(night.worktree, ['merge', '--ff-only', '--quiet', commit]); return { ok: true, commit }
}
/** The folder merges are tried in, on what the night branch has now. */
export function trialFolder(night) {
  const dir = trialDir(night)
  if (!existsSync(dir)) git(night.repo, ['worktree', 'add', '--quiet', '--detach', dir, 'refs/heads/' + night.branch])
  git(dir, ['merge', '--abort'], { ok: true }); git(dir, ['reset', '--hard', '--quiet', 'refs/heads/' + night.branch]); git(dir, ['clean', '-fdq']); return dir
}
/** Takes away a task's folder and branch. Only after its work is on the night branch or saved on a branch of its own. */
export function closeFolder(night, worktree, branch) {
  git(night.repo, ['worktree', 'remove', '--force', worktree], { ok: true }); if (branch && !existsSync(worktree)) git(night.repo, ['branch', '-D', branch], { ok: true })
}
/** Puts a task's folder on what the night branch has now. Only Chatdeck calls it, for a folder it made itself. */
export function catchUp(night, task) {
  git(task.worktree, ['reset', '--hard', '--quiet', 'refs/heads/' + night.branch]); git(task.worktree, ['clean', '-fdq'])
}
/** Keeps a parked task's unfinished work, committed or not, on a branch of its own, and gives the folder back clean. The branch's name, or null when there was nothing. */
export function snapshotTask(night, task, id, title) {
  if (git(task.worktree, ['status', '--porcelain']).out.trim()) { git(task.worktree, ['add', '-A']); git(task.worktree, ['commit', '--quiet', '--no-verify', '-m', 'Unfinished: ' + title]) }
  const head = line(task.worktree, ['rev-parse', 'HEAD']); let name = null
  if (Number(line(night.repo, ['rev-list', '--count', night.branch + '..' + head]))) { name = 'night-parked/' + night.name + '/' + id; for (let n = 2; has(night.repo, 'refs/heads/' + name); n++) name = 'night-parked/' + night.name + '/' + id + '-' + n; git(night.repo, ['branch', name, head]) }
  catchUp(night, task); return name
}
/** What a stopped program may have left half done in a folder of ours. */
export function tidy(dir) { git(dir, ['merge', '--abort'], { ok: true }) }
/** The night's commits, oldest first: [{ hash, subject, body, files, merge }]. */
export function nightCommits(night) {
  return line(night.repo, ['rev-list', '--reverse', '--topo-order', night.start + '..refs/heads/' + night.branch]).split('\n').filter(Boolean).map((hash) => {
    const [parents, subject, body] = git(night.repo, ['show', '-s', '--format=%P%x00%s%x00%b', hash]).out.split('\0')
    return { hash, subject, body: body.trim(), merge: parents.split(' ').length > 1, files: parents.split(' ').length > 1 ? [] : line(night.repo, ['diff-tree', '--no-commit-id', '--name-only', '-r', hash]).split('\n').filter(Boolean) }
  })
}
/** Nights whose work isn't in main yet. */
export const waitingNights = (repo) => line(repo, ['for-each-ref', '--format=%(refname:short)', '--no-merged', 'refs/heads/' + mainBranch(repo), 'refs/heads/night-shift/']).split('\n').filter(Boolean)
