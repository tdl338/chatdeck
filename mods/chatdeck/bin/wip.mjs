// B2: snapshots of uncommitted work that never touch the branch, the index or the shared git stash.
//
// A snapshot is a commit object (parent: the HEAD the work was on) holding the whole working tree: tracked changes, deletions and
// new files, staged or not, that are not ignored (a file over MAX_FILE is left out and named in the message; restore never removes it). It is built in a temporary
// index (GIT_INDEX_FILE), so the real index, HEAD, the branch and `git stash list` stay as they were, and kept alive by a ref
// refs/chatdeck/wip/<team>/<task>/<n> (git does not collect it, and `git branch` / `git log` do not show it). The last KEEP
// per task are kept. Refs are shared by all worktrees of a repository; they are named by team and task, so they do not clash.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, lstatSync, rmSync, rmdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'

export const KEEP = 10
export const MAX_FILE = 5 * 1024 * 1024
const ID = { GIT_AUTHOR_NAME: 'Chatdeck', GIT_AUTHOR_EMAIL: 'chatdeck@localhost', GIT_COMMITTER_NAME: 'Chatdeck', GIT_COMMITTER_EMAIL: 'chatdeck@localhost' }
function git(cwd, args, { env, input, raw } = {}) { // raw: out is the bytes as they are (a patch may hold text that isn't UTF-8)
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: raw ? 'buffer' : 'utf8', env: { ...process.env, ...ID, ...(env || {}) }, input, maxBuffer: 256 * 1024 * 1024 })
  return { code: r.status ?? 1, out: raw ? r.stdout || Buffer.alloc(0) : (r.stdout || '').replace(/\n$/, ''), err: String(r.stderr || '').trim() }
}
// The whole working tree, also when the member works in a folder inside it.
const topOf = (cwd) => git(cwd, ['rev-parse', '--show-toplevel']).out || cwd
const nul = (s) => s.split('\0').filter(Boolean)
const slug = (s) => String(s || '_').replace(/[^A-Za-z0-9._-]/g, '-')
export const refBase = (team, task) => 'refs/chatdeck/wip/' + slug(team) + '/' + slug(task) + '/'
// Whatever status.showUntrackedFiles says. A repository git can't read the state of counts as dirty: there may be work in it.
export const isDirty = (cwd) => { const r = git(cwd, ['status', '--porcelain', '--untracked-files=normal']); return r.out.length > 0 || (r.code !== 0 && git(cwd, ['rev-parse', '--git-dir']).code === 0) }

/** Snapshot the working tree of `cwd`. Returns { skipped: why } when there is nothing to save, else { n, ref, sha, files }. leftOut: new files it doesn't hold; took: new files it does; missed: changed files git would not take (it holds their old text). */
export function snapshot(cwd, { team, task, why = 'snapshot', member = '', spare = null }) { // spare: the number of one that is not dropped to make room
  if (!cwd || !existsSync(cwd)) return { skipped: 'no folder' }
  const head = git(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD'])
  if (head.code !== 0) return { skipped: 'no commit yet' }
  if (!isDirty(cwd)) return { skipped: 'clean' }
  const state = git(cwd, ['status', '--porcelain']); if (state.code !== 0) return { skipped: 'git can\'t read the state of the folder: ' + state.err.split('\n')[0], failed: true }
  cwd = topOf(cwd)
  const tmp = mkdtempSync(join(tmpdir(), 'cd-wip-'))
  try {
    const env = { GIT_INDEX_FILE: join(tmp, 'index') }
    if (git(cwd, ['read-tree', 'HEAD'], { env }).code !== 0) return { skipped: 'read-tree failed', failed: true }
    // Tracked: changes and deletions. One file git won't take (safecrlf, a filter such as git-lfs that isn't there) must not keep the others out.
    const missed = []
    if (git(cwd, ['add', '-u'], { env }).code !== 0) {
      const names = git(cwd, ['diff-index', '--no-renames', '--name-only', '-z', 'HEAD']) // git diff runs the same filter and fails with it; this only compares what git noted down
      if (names.code !== 0) return { skipped: 'git can\'t list the changed files: ' + names.err.split('\n')[0], failed: true }
      for (const f of nul(names.out)) if (git(cwd, ['--literal-pathspecs', 'add', '-u', '--', f], { env }).code !== 0) missed.push(f)
    }
    // New files: the untracked ones, and those in the real index that HEAD doesn't have (git add was run on them).
    const fresh = new Set([...nul(git(cwd, ['ls-files', '-o', '--exclude-standard', '-z']).out), ...nul(git(cwd, ['diff', '--cached', '--no-renames', '--name-only', '--diff-filter=A', '-z', 'HEAD']).out), ...nul(git(cwd, ['diff', '--no-ext-diff', '--no-renames', '--name-only', '--diff-filter=A', '-z', 'HEAD']).out)]) // the last: git add -N
    let take = []; const left = []
    for (const f of fresh) { let st = null; try { st = lstatSync(join(cwd, f)) } catch { continue } (st.isDirectory() || st.size > MAX_FILE ? left : take).push(f) } // a folder here is a repository of its own
    // Uncommitted work inside a submodule is in no snapshot of this repository.
    for (const l of nul(git(cwd, ['status', '--porcelain=v2', '-z']).out)) if (/^1 \S\S S(?:.M.|..U) /.test(l)) left.push(l.split(' ').slice(8).join(' '))
    const add = (list) => { const p = join(tmp, 'paths'); writeFileSync(p, list.join('\0')); return git(cwd, ['--literal-pathspecs', 'add', '-f', '--pathspec-from-file=' + p, '--pathspec-file-nul'], { env }).code === 0 }
    if (take.length && !add(take)) take = take.filter((f) => add([f]) || (left.push(f), false)) // one that can't be read must not keep the others out
    const tree = git(cwd, ['write-tree'], { env }); if (tree.code !== 0) return { skipped: 'write-tree failed: ' + tree.err, failed: true }
    const sha0 = head.out
    const also = missed.length ? { missed } : {}
    if (git(cwd, ['rev-parse', sha0 + '^{tree}']).out === tree.out) return missed.length ? { skipped: 'git would not take ' + missed.join(', '), failed: true, ...also } : { skipped: 'nothing but the index differs', leftOut: left, took: take }
    // The same content as the newest snapshot: nothing new to keep.
    const prev = list(cwd, { team, task })
    if (prev.length && git(cwd, ['rev-parse', prev[prev.length - 1].sha + '^{tree}']).out === tree.out && prev[prev.length - 1].parent === sha0) return { skipped: 'same as snapshot #' + prev[prev.length - 1].n, n: prev[prev.length - 1].n, leftOut: left, took: take, ...also }
    const n = (prev.length ? prev[prev.length - 1].n : 0) + 1
    const msg = 'chatdeck wip ' + team + ' ' + (task || '-') + ' #' + n + '\nat: ' + new Date().toISOString() + '\nwhy: ' + why + '\nmember: ' + member + (left.length ? '\nleft-out (over ' + MAX_FILE + ' bytes, not readable, or work inside a submodule): ' + left.join(', ') : '') + (missed.length ? '\nmissed (git would not take them): ' + missed.join(', ') : '') + '\n'
    const c = git(cwd, ['commit-tree', tree.out, '-p', sha0, '-m', msg]); if (c.code !== 0) return { skipped: 'commit-tree failed: ' + c.err, failed: true }
    const ref = refBase(team, task) + n
    if (git(cwd, ['update-ref', ref, c.out]).code !== 0) return { skipped: 'update-ref failed', failed: true }
    for (const old of list(cwd, { team, task }).slice(0, -KEEP)) if (old.n !== spare) git(cwd, ['update-ref', '-d', old.ref])
    return { n, ref, sha: c.out, files: files(cwd, c.out), leftOut: left, took: take, ...also }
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
  cwd = topOf(cwd)
  const all = list(cwd, { team, task })
  const snap = n ? all.find((s) => s.n === Number(n)) : all[all.length - 1]
  if (!snap) return { ok: false, error: all.length ? 'no snapshot #' + n + ' (have ' + all.map((s) => '#' + s.n).join(', ') + ')' : 'no snapshots for ' + task }
  let before = null
  if (isDirty(cwd)) {
    if (!force) return { ok: false, error: 'the working tree in ' + cwd + ' has uncommitted changes; restoring would mix them in. Commit or snapshot them first, or use --force (it snapshots them first).' }
    before = snapshot(cwd, { team, task, why: 'before restoring #' + snap.n, member, spare: snap.n })
    if (before.skipped && !/^same as snapshot|^nothing but the index/.test(before.skipped)) return { ok: false, error: 'could not save the current changes first (' + before.skipped + '), so nothing was touched' }
    if (before.missed) return { ok: false, error: 'git would not take the changes in ' + before.missed.join(', ') + ' into a snapshot, and restoring would lose them, so nothing was touched. Commit or copy them first' }
  }
  const diff = git(cwd, ['-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', 'diff', '--binary', '-U3', '--no-color', '--no-ext-diff', '--no-textconv', snap.parent, snap.sha], { raw: true })
  if (diff.code !== 0) return { ok: false, error: 'could not read snapshot #' + snap.n + ': ' + diff.err.split('\n')[0] }
  if (!diff.out.length) return { ok: true, n: snap.n, note: 'snapshot #' + snap.n + ' holds no changes', ...(before && before.n ? { snapshotBefore: before.n } : {}) }
  if (before && before.n) { // its content is saved in the snapshot above: only what that holds is removed, never a file it left out
    git(cwd, ['reset', '-q', 'HEAD']); git(cwd, ['-c', 'submodule.recurse=false', 'reset', '--hard', '-q', 'HEAD']) // work inside a submodule is in no snapshot: it stays
    for (const f of before.took || []) { rmSync(join(cwd, f), { force: true }); for (let d = dirname(f); d !== '.'; d = dirname(d)) { try { rmdirSync(join(cwd, d)) } catch { break } } }
  }
  const patch = diff.out
  let a = git(cwd, ['apply', '--binary', '--whitespace=nowarn', '-'], { input: patch })
  let how = 'applied'
  if (a.code !== 0) {   // HEAD moved on since the snapshot: three-way against the files as they are now
    a = git(cwd, ['apply', '--3way', '--binary', '--whitespace=nowarn', '-'], { input: patch })
    const clash = a.code === 0 ? [] : nul(git(cwd, ['diff', '--name-only', '--diff-filter=U', '-z']).out)
    if (clash.length) { git(cwd, ['reset', '-q']); return { ok: true, n: snap.n, conflicts: clash, note: 'snapshot #' + snap.n + ' was put back, but the same lines had changed since: resolve the conflict markers in ' + clash.join(', '), ...(before && before.n ? { snapshotBefore: before.n } : {}) } }
    if (a.code !== 0) return { ok: false, error: 'could not apply snapshot #' + snap.n + ': ' + a.err.split('\n')[0] + '. The snapshot is still there: git diff --binary ' + snap.parent.slice(0, 9) + ' ' + snap.sha.slice(0, 9), ...(before && before.n ? { snapshotBefore: before.n } : {}) }
    git(cwd, ['reset', '-q']); how = 'applied with a three-way merge (HEAD had moved)'
  }
  const kept = (before && before.leftOut) || []
  return { ok: true, n: snap.n, note: 'snapshot #' + snap.n + ' ' + how + (kept.length ? '. Left in place, in no snapshot (over ' + MAX_FILE / 1048576 + ' MB, not readable, or work inside a submodule): ' + kept.join(', ') : ''), ...(before && before.n ? { snapshotBefore: before.n } : {}) }
}
/** What a snapshot saved, for a sentence: '' when all of it is safe, else what isn't. */
export const lostNote = (s) => !s ? 'no snapshot could be made' : s.failed || s.skipped === 'no commit yet' ? 'no snapshot could be made (' + s.skipped + ')' : s.missed ? 'the snapshot lacks ' + s.missed.join(', ') + ' (git would not take them)' : s.leftOut && s.leftOut.length ? 'the snapshot leaves out ' + s.leftOut.join(', ') : ''
