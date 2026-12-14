// B2: snapshots of uncommitted work that never touch the branch, the index or the shared git stash.
//
// A snapshot is a commit object (parent: the HEAD the work was on) holding the whole working tree: tracked changes, deletions and
// untracked files that are not ignored (a file over MAX_FILE is left out and named in the message). It is built in a temporary
// index (GIT_INDEX_FILE), so the real index, HEAD, the branch and `git stash list` stay as they were, and kept alive by a ref
// refs/chatdeck/wip/<team>/<task>/<n> (git does not collect it, and `git branch` / `git log` do not show it). The last KEEP
// per task are kept. Refs are shared by all worktrees of a repository; they are named by team and task, so they do not clash.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, statSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const KEEP = 10
export const MAX_FILE = 5 * 1024 * 1024
const ID = { GIT_AUTHOR_NAME: 'Chatdeck', GIT_AUTHOR_EMAIL: 'chatdeck@localhost', GIT_COMMITTER_NAME: 'Chatdeck', GIT_COMMITTER_EMAIL: 'chatdeck@localhost' }
function git(cwd, args, { env, input } = {}) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: { ...process.env, ...ID, ...(env || {}) }, input, maxBuffer: 256 * 1024 * 1024 })
  return { code: r.status ?? 1, out: (r.stdout || '').replace(/\n$/, ''), err: (r.stderr || '').trim() }
}
const slug = (s) => String(s || '_').replace(/[^A-Za-z0-9._-]/g, '-')
export const refBase = (team, task) => 'refs/chatdeck/wip/' + slug(team) + '/' + slug(task) + '/'
export const isDirty = (cwd) => git(cwd, ['status', '--porcelain']).out.length > 0

/** Snapshot the working tree of `cwd`. Returns { skipped: why } when there is nothing to save, else { n, ref, sha, files }. */
export function snapshot(cwd, { team, task, why = 'snapshot', member = '' }) {
  if (!cwd || !existsSync(cwd)) return { skipped: 'no folder' }
  const head = git(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD'])
  if (head.code !== 0) return { skipped: 'no commit yet' }
  if (!isDirty(cwd)) return { skipped: 'clean' }
  const tmp = mkdtempSync(join(tmpdir(), 'cd-wip-'))
  try {
    const env = { GIT_INDEX_FILE: join(tmp, 'index') }
    if (git(cwd, ['read-tree', 'HEAD'], { env }).code !== 0) return { skipped: 'read-tree failed' }
    git(cwd, ['add', '-u'], { env })                                   // tracked: changes and deletions
    const top = git(cwd, ['rev-parse', '--show-toplevel']).out
    const untracked = git(cwd, ['ls-files', '-o', '--exclude-standard', '-z'], {}).out.split('\0').filter(Boolean)
    const base = git(cwd, ['rev-parse', '--show-prefix']).out
    const take = [], left = []
    for (const f of untracked) { let big = false; try { big = statSync(join(cwd, f)).size > MAX_FILE } catch {} (big ? left : take).push(f) }
    if (take.length) { const list = join(tmp, 'paths'); writeFileSync(list, take.map((f) => base + f).join('\0')); git(top, ['add', '--pathspec-from-file=' + list, '--pathspec-file-nul'], { env }) }
    const tree = git(cwd, ['write-tree'], { env }); if (tree.code !== 0) return { skipped: 'write-tree failed: ' + tree.err }
    const sha0 = head.out
    if (git(cwd, ['rev-parse', sha0 + '^{tree}']).out === tree.out) return { skipped: 'nothing but the index differs' }
    // The same content as the newest snapshot: nothing new to keep.
    const prev = list(cwd, { team, task })
    if (prev.length && git(cwd, ['rev-parse', prev[prev.length - 1].sha + '^{tree}']).out === tree.out && prev[prev.length - 1].parent === sha0) return { skipped: 'same as snapshot #' + prev[prev.length - 1].n, n: prev[prev.length - 1].n }
    const n = (prev.length ? prev[prev.length - 1].n : 0) + 1
    const msg = 'chatdeck wip ' + team + ' ' + (task || '-') + ' #' + n + '\nat: ' + new Date().toISOString() + '\nwhy: ' + why + '\nmember: ' + member + (left.length ? '\nleft-out (over ' + MAX_FILE + ' bytes): ' + left.join(', ') : '') + '\n'
    const c = git(cwd, ['commit-tree', tree.out, '-p', sha0, '-m', msg]); if (c.code !== 0) return { skipped: 'commit-tree failed: ' + c.err }
    const ref = refBase(team, task) + n
    if (git(cwd, ['update-ref', ref, c.out]).code !== 0) return { skipped: 'update-ref failed' }
    for (const old of list(cwd, { team, task }).slice(0, -KEEP)) git(cwd, ['update-ref', '-d', old.ref])
    return { n, ref, sha: c.out, files: files(cwd, c.out), leftOut: left }
  } finally { try { rmSync(tmp, { recursive: true, force: true }) } catch {} }
}
const files = (cwd, sha) => git(cwd, ['diff', '--name-status', sha + '^', sha]).out.split('\n').filter(Boolean).map((l) => l.replace(/\t/, ' '))

/** The snapshots of a task (oldest first): { n, ref, sha, parent, at, why, member, files }. */
export function list(cwd, { team, task }) {
  const base = refBase(team, task)
  const r = git(cwd, ['for-each-ref', '--format=%(refname)%09%(objectname)', base])
  return r.out.split('\n').filter(Boolean).map((l) => {
    const [ref, sha] = l.split('\t'), n = Number(ref.slice(base.length))
    const body = git(cwd, ['log', '-1', '--format=%P%n%B', sha]).out.split('\n'), parent = body.shift()
    const f = (k) => ((body.find((x) => x.startsWith(k + ': ')) || '').slice(k.length + 2))
    return { n, ref, sha, parent, at: f('at'), why: f('why'), member: f('member') }
  }).filter((s) => Number.isFinite(s.n)).sort((a, b) => a.n - b.n)
}
export const describe = (cwd, s) => '#' + s.n + '  ' + s.sha.slice(0, 9) + '  ' + s.at.slice(0, 16).replace('T', ' ') + '  ' + s.why + '  (' + files(cwd, s.sha).length + ' files on ' + s.parent.slice(0, 9) + ')'

/** Put a snapshot's changes back into the working tree. Refuses over a dirty tree unless force (which snapshots first).
 *  Returns { ok, n, snapshotBefore?, note } or { ok: false, error }. */
export function restore(cwd, { team, task, n, force = false, member = '' }) {
  const all = list(cwd, { team, task })
  const snap = n ? all.find((s) => s.n === Number(n)) : all[all.length - 1]
  if (!snap) return { ok: false, error: all.length ? 'no snapshot #' + n + ' (have ' + all.map((s) => '#' + s.n).join(', ') + ')' : 'no snapshots for ' + task }
  let before = null
  if (isDirty(cwd)) {
    if (!force) return { ok: false, error: 'the working tree in ' + cwd + ' has uncommitted changes; restoring would mix them in. Commit or snapshot them first, or use --force (it snapshots them first).' }
    before = snapshot(cwd, { team, task, why: 'before restoring #' + snap.n, member })
    if (before.skipped && !/^same as snapshot|^nothing but the index/.test(before.skipped)) return { ok: false, error: 'could not save the current changes first (' + before.skipped + '), so nothing was touched' }
  }
  const diff = git(cwd, ['diff', '--binary', snap.parent, snap.sha])
  if (!diff.out.trim()) return { ok: true, n: snap.n, note: 'snapshot #' + snap.n + ' holds no changes', ...(before && before.n ? { snapshotBefore: before.n } : {}) }
  if (before && before.n) git(cwd, ['reset', '--hard', '-q', 'HEAD']), git(cwd, ['clean', '-fdq'])   // its content is saved in the snapshot above
  const patch = diff.out + '\n'
  let a = git(cwd, ['apply', '--binary', '--whitespace=nowarn', '-'], { input: patch })
  let how = 'applied'
  if (a.code !== 0) {   // HEAD moved on since the snapshot: three-way against the files as they are now
    a = git(cwd, ['apply', '--3way', '--binary', '--whitespace=nowarn', '-'], { input: patch })
    if (a.code !== 0) return { ok: false, error: 'could not apply snapshot #' + snap.n + ': ' + a.err.split('\n')[0] + '. The snapshot is still there: git diff --binary ' + snap.parent.slice(0, 9) + ' ' + snap.sha.slice(0, 9), ...(before && before.n ? { snapshotBefore: before.n } : {}) }
    git(cwd, ['reset', '-q']); how = 'applied with a three-way merge (HEAD had moved; look for conflict markers)'
  }
  return { ok: true, n: snap.n, note: 'snapshot #' + snap.n + ' ' + how, ...(before && before.n ? { snapshotBefore: before.n } : {}) }
}
