// D5: commits, installs and releases for the code history. A commit is matched to recorded hunks by fingerprint (not by sha or
// position), so the link survives rebase, cherry-pick and a GitHub squash merge. install-dev and release then say which commits
// they held. Runs in the helper (Stop event) or in team install-dev / release; never on the agent's path.
import { spawnSync } from 'node:child_process'
import * as P from './provdb.mjs'
import { parseUnified, hunksOfPatch } from './provcapture.mjs'

const git = (repo, args) => { const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }); return { code: r.status, out: r.stdout || '' } }
const MAX_COMMITS = 200

/** The commits of `range` (a rev range like base..HEAD, or one rev with single: true), oldest first, with their added-line fingerprints. */
export function readCommits(repo, range, { single = false, since = null, max = MAX_COMMITS } = {}) {
  const args = ['-c', 'core.quotePath=false', 'log', '--reverse', '--no-merges', '-U1', '-p', '--format=%x01%H%x02%at%x02%D', '-n', String(max)]
  if (single) args.push('-1')
  if (since) args.push('--since=' + since)
  args.push(range)
  const r = git(repo, args); if (r.code !== 0) return []
  const out = []
  for (const chunk of r.out.split('\x01')) {
    if (!chunk) continue
    const nl = chunk.indexOf('\n'), head = (nl < 0 ? chunk : chunk.slice(0, nl)).split('\x02'), body = nl < 0 ? '' : chunk.slice(nl + 1)
    if (!/^[0-9a-f]{40}$/.test(head[0])) continue
    const files = new Map() // file -> [{fp, lfp}]
    for (const f of parseUnified(body)) for (const p of f.patches) for (const h of hunksOfPatch(p.oldStart, p.newStart, p.lines)) (files.get(f.file) || files.set(f.file, []).get(f.file)).push(...h.fps)
    out.push({ sha: head[0], at: new Date(Number(head[1]) * 1000).toISOString(), files })
  }
  return out
}

/** Hunks a commit contains: at least half of a hunk's fingerprinted lines are among the commit's added lines (the line with its
 *  neighbours anywhere, or the line alone in the same file). Returns hunk ids. */
export function hunksIn(db, commit) {
  const exact = new Set(), byFile = new Map()
  for (const [file, fps] of commit.files) for (const f of fps) { exact.add(f.fp); (byFile.get(file) || byFile.set(file, new Set()).get(file)).add(f.lfp) }
  if (!exact.size) return []
  const hit = new Map() // hunk -> number of matching lines
  const seen = new Set()
  for (const [file, fps] of commit.files) for (const f of fps) {
    for (const r of P.all(db, 'SELECT l.hunk, l.line, l.fp, h.file FROM line_fps l JOIN hunks h ON h.id = l.hunk WHERE l.lfp = ?', f.lfp)) {
      if (r.fp !== f.fp && r.file !== file) continue // the line alone only counts in the same file
      const key = r.hunk + ':' + r.line
      if (seen.has(key)) continue
      seen.add(key); hit.set(r.hunk, (hit.get(r.hunk) || 0) + 1)
    }
  }
  const out = []
  for (const [hunk, n] of hit) {
    const total = P.get(db, 'SELECT count(*) AS c FROM line_fps WHERE hunk = ?', hunk).c
    if (total && n * 2 >= total) out.push(hunk)
  }
  return out
}

/** Record `commits` (from readCommits) and link their hunks. Returns { commits, links }. */
export function linkCommits(db, commits, branch = null) {
  let links = 0
  P.tx(db, () => {
    for (const c of commits) {
      P.addCommit(db, { sha: c.sha, branch, at: c.at })
      for (const h of hunksIn(db, c)) { P.linkHunkCommit(db, h, c.sha); links++ }
    }
  })
  return { commits: commits.length, links }
}

/** Stop hook: the commits made in a session's worktree since the session started that are not recorded yet. */
export function linkSession(db, session) {
  const s = P.get(db, 'SELECT * FROM sessions WHERE id = ?', session)
  if (!s || !s.worktree || !s.started) return { commits: 0, links: 0 }
  const fresh = readCommits(s.worktree, 'HEAD', { since: s.started }).filter((c) => !P.get(db, 'SELECT 1 AS x FROM commits WHERE sha = ?', c.sha))
  return linkCommits(db, fresh, s.branch)
}

/** install-dev finished: record what was installed and the commits it held (base..commit), linked to hunks. */
export function recordInstall(db, repo, { commit, branch = null, base = null, at = null, backup = null }) {
  const cs = readCommits(repo, base ? base + '..' + commit : commit, { single: !base })
  const res = linkCommits(db, cs, branch)
  const id = P.addInstall(db, { commit, branch, base, at: at || new Date().toISOString(), backup })
  P.tx(db, () => { for (const c of cs) P.addStageCommit(db, 'install', id, c.sha) })
  return { install: id, ...res }
}

/** release finished: version, PR and the squash commit on main (when it is known locally), plus the commits the release branch held.
 *  A squash commit is matched by fingerprint like any other commit, so the attribution carries over to it. */
export function recordRelease(db, repo, { version, pr = null, squash = null, base = null, head = 'HEAD', at = null }) {
  const cs = readCommits(repo, base ? base + '..' + head : head, { single: !base })
  const res = linkCommits(db, cs, null)
  let sq = null
  if (squash && git(repo, ['cat-file', '-e', squash + '^{commit}']).code === 0) sq = linkCommits(db, readCommits(repo, squash, { single: true }), 'main')
  P.addRelease(db, { version, pr, squash_sha: squash, at: at || new Date().toISOString() })
  P.tx(db, () => { for (const c of cs) P.addStageCommit(db, 'release', version, c.sha) })
  return { ...res, squash: sq }
}
