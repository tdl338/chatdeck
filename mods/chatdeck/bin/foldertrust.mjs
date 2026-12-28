// T114: folders Chatdeck itself creates are pre-trusted, so a member is not stuck at Claude Code's "trust this folder" prompt.
// Only with a standing policy of kind "trust" (team policy add trust; off unless the person added it, scoped to a team, expiring). Then, before a session starts in a folder:
//   (a) a member worktree: the folder is <repo>/.claude/worktrees/<name> and has its own .git, or
//   (b) a folder in the temp/scratchpad area that is a git clone whose origin is a GitHub repository of one of the person's own accounts
//       (chatdeck-data/config.json  "trust_owners": ["tdl338"]; none listed: none trusted).
// Anything else still asks the person. "Trusted" is projects[<path>].hasTrustDialogAccepted = true in ~/.claude.json, written atomically with everything else kept.
// Each auto-trust is logged (policy-uses.jsonl, with the folder and the reason).
import { readFileSync, writeFileSync, renameSync, existsSync, realpathSync, statSync, chmodSync, unlinkSync } from 'node:fs'
import { join, sep, resolve } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { readPolicies, policyFile, stateOf, logUse } from './policy.mjs'

const real = (p) => { try { return realpathSync(p) } catch { return null } }
export const trustOwners = (home) => { try { const c = JSON.parse(readFileSync(join(home, 'chatdeck-data', 'config.json'), 'utf8')); return Array.isArray(c.trust_owners) ? c.trust_owners.map((x) => String(x).trim().toLowerCase()).filter(Boolean) : [] } catch { return [] } }
/** The active trust policy for the team, or null. */
export const trustPolicy = (policies, team, now = Date.now()) => (policies || []).find((p) => p.kind === 'trust' && stateOf(p, now) === 'active' && (!p.scope || !p.scope.team || p.scope.team === team)) || null
/** A real member worktree: <repo>/.claude/worktrees/<name> whose .git is a FILE "gitdir: <path>" that resolves to <repo>/.git/worktrees/<name>. A .git folder, or a gitdir pointing elsewhere, is not one. */
export function isMemberWorktree(r) {
  const m = /^(.*)\/\.claude\/worktrees\/([^/]+)$/.exec(r); if (!m) return false
  try {
    const g = join(r, '.git'); if (!statSync(g).isFile()) return false
    const line = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(g, 'utf8')); if (!line) return false
    const target = real(resolve(r, line[1])), want = real(join(m[1], '.git', 'worktrees', m[2]))
    return Boolean(target && want && target === want)
  } catch { return false }
}
/** GitHub origins only, from the start of the URL: https://github.com/<owner>/<repo>, git@github.com:<owner>/<repo> or ssh://git@github.com/<owner>/<repo>. Returns the owner or null. */
export const githubOwnerOf = (origin) => { const m = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s]+)\/[^/\s]+?(?:\.git)?\/?$/i.exec(String(origin || '').trim()); return m ? m[1] : null }
/** The scratch areas a Chatdeck-made clone lands in: Claude's own (/private/tmp/claude-<uid>) and the process temp folder. */
// The temp folder itself only when it is this user's own (macOS); on Linux it is /tmp, where anyone can put a folder.
const SHARED_TMP = ['/tmp', '/private/tmp', '/var/tmp']
export const scratchRoots = (tmp = tmpdir()) => [...(SHARED_TMP.includes(tmp.replace(/\/+$/, '')) ? [] : [tmp]), ...(typeof process.getuid === 'function' ? ['/private/tmp/claude-' + process.getuid(), '/tmp/claude-' + process.getuid()] : [])]
/** Why this folder is one Chatdeck made ({ reason }), or null. opts: { owners, tmpRoots, originOf(dir) }. */
export function madeByChatdeck(cwd, opts = {}) {
  const r = cwd && real(cwd); if (!r) return null
  if (isMemberWorktree(r)) return { reason: 'a member worktree under .claude/worktrees', path: r }
  const roots = (opts.tmpRoots || scratchRoots()).map(real).filter(Boolean)
  if (roots.some((t) => r.startsWith(t + sep)) && existsSync(join(r, '.git'))) {
    const origin = (opts.originOf || ((d) => { const g = spawnSync('git', ['-C', d, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }); return g.status === 0 ? g.stdout.trim() : '' }))(r)
    const owner = githubOwnerOf(origin)
    if (owner && (opts.owners || []).includes(owner.toLowerCase())) return { reason: 'a clone in the scratchpad of a repository owned by ' + owner, path: r }
  }
  return null
}
/** Set hasTrustDialogAccepted for the folder in the Claude Code config (every running session writes that file). Returns 'set', 'already', or a reason it was not done.
 *  Nothing else in the file changes: just before the rename the file is read again, and if it changed since the read the merge is redone on the fresh copy (3 tries). hooks.beforeRename is for tests. */
export function markTrusted(file, dir, hooks = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let raw; try { raw = readFileSync(file, 'utf8') } catch { return 'no ' + file }
    let j; try { j = JSON.parse(raw) } catch { return 'unreadable ' + file }
    if (!j || typeof j !== 'object') return 'unreadable ' + file
    j.projects = j.projects && typeof j.projects === 'object' ? j.projects : {}
    const p = j.projects[dir] && typeof j.projects[dir] === 'object' ? j.projects[dir] : (j.projects[dir] = {})
    if (p.hasTrustDialogAccepted === true) return 'already'
    p.hasTrustDialogAccepted = true
    let to = file; try { to = realpathSync(file) } catch {} // through a link, never over it
    const tmp = to + '.' + process.pid + '.chatdeck.tmp'; let mode = 0o600; try { mode = statSync(file).mode & 0o777 } catch {}
    writeFileSync(tmp, JSON.stringify(j, null, 2), { mode }); try { chmodSync(tmp, mode) } catch {}
    if (hooks.beforeRename) hooks.beforeRename(attempt)
    let now; try { now = readFileSync(file, 'utf8') } catch { return 'no ' + file }
    if (now === raw) { renameSync(tmp, to); return 'set' }
    try { unlinkSync(tmp) } catch {}   // someone else wrote meanwhile: merge again on their version
  }
  return 'the file kept changing; not trusted this time'
}
/** Before a session starts in cwd: trust it when a trust policy covers the team and Chatdeck made the folder. Returns { trusted, reason, policy } or { trusted: false, why }. */
export function autoTrust(cwd, { home, team, member, log, claudeJson = join(homedir(), '.claude.json'), now = Date.now(), ...opts } = {}) {
  const pol = trustPolicy(readPolicies(policyFile(home)), team, now); if (!pol) return { trusted: false, why: 'no trust policy' }
  const made = madeByChatdeck(cwd, { owners: trustOwners(home), ...opts}); if (!made) return { trusted: false, why: 'not a folder Chatdeck made: the person is asked' }
  const res = markTrusted(claudeJson, made.path)
  if (res === 'set') { logUse(home, { policy: pol.id, kind: 'trust', target: made.path, reason: made.reason, team, member }); if (log) log('trusted ' + made.path + ' (' + made.reason + '; policy ' + pol.id + ')') }
  return { trusted: res === 'set' || res === 'already', result: res, reason: made.reason, policy: pol.id }
}
