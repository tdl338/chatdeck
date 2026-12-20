// team ship <branch...> (A1 item 4): the branches merged onto the installed commit in a fresh worktree, then team install-dev of the result
// (every scripts/test-*.mjs, per-file check, backup, copy, herdr-app check, smoke, rollback on failure), in one report.
// This file does the merge part only; team.mjs hands the merged branch to its install-dev path. Nothing is fetched or pushed.
//   prepareShip(repo, base, branches) -> { ok, path, branch, steps, stopped }
//   The merged branch (ship/<stamp>) is kept when it was installed, so the commit installed.json records stays in the repository; the worktree is removed after.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const git = (cwd, args) => { const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); return { code: r.status ?? 1, out: String(r.stdout || '').trim(), err: String(r.stderr || '').trim() } }
export const shipStamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)

export function prepareShip(repo, base, branches, { stamp = shipStamp() } = {}) {
  const steps = [], step = (name, ok, detail) => { steps.push({ step: name, ok, detail }); return ok }
  const res = (ok, stopped, extra = {}) => ({ ok, steps, stopped, ...extra })
  if (!branches.length) return res(false, 'no branches to ship')
  for (const b of branches) if (git(repo, ['rev-parse', '--verify', '--quiet', b + '^{commit}']).code) return res(false, 'no branch or commit "' + b + '" in this repository (nothing is fetched: push or name a local branch)')
  if (git(repo, ['rev-parse', '--verify', '--quiet', base + '^{commit}']).code) return res(false, 'the installed commit ' + String(base).slice(0, 9) + ' is not in this repository')
  const taken = (x) => existsSync(join(repo, '.claude', 'worktrees', 'ship-' + x)) || !git(repo, ['rev-parse', '--verify', '--quiet', 'refs/heads/ship/' + x]).code
  let tag = stamp; for (let n = 2; taken(tag) && n < 100; n++) tag = stamp + '-' + n
  const branch = 'ship/' + tag, path = join(repo, '.claude', 'worktrees', 'ship-' + tag)
  const add = git(repo, ['worktree', 'add', '-b', branch, path, base])
  if (!step('worktree', add.code === 0, add.code === 0 ? path + ' on ' + branch + ' at the installed commit ' + String(base).slice(0, 9) : (add.err || add.out).slice(0, 300))) return res(false, 'could not make the ship worktree')
  const drop = () => { git(repo, ['worktree', 'remove', '--force', path]); git(repo, ['branch', '-D', branch]) }
  for (const b of branches) {
    const m = git(path, ['merge', '--no-ff', '--no-edit', '-m', 'ship: merge ' + b, b])
    if (m.code !== 0) {
      const conflicts = git(path, ['diff', '--name-only', '--diff-filter=U']).out.split('\n').filter(Boolean)
      git(path, ['merge', '--abort'])
      step('merge ' + b, false, conflicts.length ? 'conflicts in ' + conflicts.join(', ') : (m.err || m.out).slice(0, 300))
      drop()
      return res(false, b + ' does not merge cleanly onto the installed commit' + (branches.indexOf(b) ? ' plus ' + branches.slice(0, branches.indexOf(b)).join(', ') : '') + ': nothing was installed; the ship worktree and branch were removed. Rebase it there and ship again.', { conflicts })
    }
    step('merge ' + b, true, /Already up to date/i.test(m.out) ? 'already in' : git(path, ['rev-parse', '--short', 'HEAD']).out)
  }
  return res(true, null, { path, branch, head: git(path, ['rev-parse', 'HEAD']).out })
}
/** Removes the ship worktree. The branch stays when it was installed (installed.json points at its commit); else it goes too. */
export function finishShip(repo, path, branch, keepBranch) { const r = git(repo, ['worktree', 'remove', '--force', path]); if (!keepBranch && branch) git(repo, ['branch', '-D', branch]); return r.code === 0 }
