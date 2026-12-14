// team branches [--into <ref>] [--json]            list the local branches: last commit, which refs contain it, worktree, unpushed commits
// team branches --prune [--dry] [--into <ref>]       delete the local branches that are fully contained in <ref> (default: the installed commit, else main)
//                                                    and are not checked out in any worktree. Never the current branch, main/master, <ref> itself, or the
//                                                    branches named in installed.json (they are still referred to by name). --dry only lists what would go.
// Nothing here fetches or pushes. A delete is verified twice (contained in <ref>, and not checked out) right before it runs, and uses
// `git branch -D` only after that check: -d would refuse a branch that is contained in <ref> but not in HEAD.
import { spawnSync } from 'node:child_process'
import { readInstalled } from './stages.mjs'

const PROTECTED = new Set(['main', 'master', 'HEAD'])
const git = (cwd, args) => { const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }); return { code: r.status ?? 1, out: String(r.stdout || '').trim(), err: String(r.stderr || '').trim() } }
const resolves = (cwd, ref) => git(cwd, ['rev-parse', '--verify', '-q', ref + '^{commit}']).code === 0
const contains = (cwd, ancestor, ref) => git(cwd, ['merge-base', '--is-ancestor', ancestor, ref]).code === 0

/** { branch: path } of the branches checked out in any worktree of the repository (the main folder included). */
export function checkedOut(cwd) {
  const map = {}; let path = null
  for (const l of git(cwd, ['worktree', 'list', '--porcelain']).out.split('\n')) {
    if (l.startsWith('worktree ')) path = l.slice(9)
    else if (l.startsWith('branch refs/heads/')) map[l.slice(18)] = path
  }
  return map
}
/** The refs a branch can be "merged into": the installed commit, main, origin/main and the --into ref, those that exist. */
function refsFor(cwd, into, home) {
  const inst = readInstalled(home) || {}, list = []
  if (into) list.push({ name: into, ref: into })
  if (inst.commit && resolves(cwd, inst.commit)) list.push({ name: 'installed (' + String(inst.commit).slice(0, 9) + ')', ref: inst.commit })
  for (const r of ['main', 'origin/main']) if (resolves(cwd, r)) list.push({ name: r, ref: r })
  return list.filter((x, i) => list.findIndex((y) => y.ref === x.ref && y.name === x.name) === i)
}
/** The default --into: the installed commit when there is one in this repository, else main. */
export function defaultInto(cwd, home) {
  const inst = readInstalled(home)
  if (inst && inst.commit && resolves(cwd, inst.commit)) return inst.commit
  return resolves(cwd, 'main') ? 'main' : null
}
const repoTop = (cwd) => { const r = git(cwd, ['rev-parse', '--show-toplevel']); return r.code === 0 ? r.out : null }

/** The branch rows: { branch, sha, date, subject, current, worktree, mergedInto: [names], unpushed, upstream }. */
export function listBranches(cwd, { into = null, home } = {}) {
  const wt = checkedOut(cwd), cur = git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).out, refs = refsFor(cwd, into, home)
  const rows = []
  const f = git(cwd, ['for-each-ref', '--format=%(refname:short)%1f%(objectname)%1f%(committerdate:short)%1f%(subject)%1f%(upstream:short)', 'refs/heads'])
  for (const line of f.out.split('\n')) {
    if (!line) continue
    const [branch, sha, date, subject, upstream] = line.split('\x1f')
    const mergedInto = refs.filter((r) => contains(cwd, sha, r.ref)).map((r) => r.name)
    // unpushed: not on the upstream; without one, not on any remote-tracking ref at all
    const un = upstream ? git(cwd, ['rev-list', '--count', upstream + '..' + sha]) : git(cwd, ['rev-list', '--count', sha, '--not', '--remotes'])
    rows.push({ branch, sha: sha.slice(0, 9), date, subject, current: branch === cur, worktree: wt[branch] || null, mergedInto, unpushed: un.code === 0 ? Number(un.out) : null, upstream: upstream || null })
  }
  return rows
}
/** What prune would delete from the rows, and what it keeps and why. */
export function pruneSet(cwd, into, { home } = {}) {
  const inst = readInstalled(home) || {}, wt = checkedOut(cwd), cur = git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).out
  const keepNames = new Set([...PROTECTED, cur, into, inst.branch, inst.base].filter(Boolean))
  const del = [], keep = []
  const f = git(cwd, ['for-each-ref', '--format=%(refname:short)%1f%(objectname)', 'refs/heads'])
  for (const line of f.out.split('\n')) {
    if (!line) continue
    const [branch, sha] = line.split('\x1f')
    const why = keepNames.has(branch) ? (PROTECTED.has(branch) ? 'main line' : branch === cur ? 'the current branch' : 'named as the target or in installed.json')
      : wt[branch] ? 'checked out in ' + wt[branch]
      : !contains(cwd, sha, into) ? 'not fully contained in ' + into
      : null
    if (why) keep.push({ branch, why }); else del.push({ branch, sha: sha.slice(0, 9), full: sha })
  }
  return { del, keep }
}
/** Deletes the pruneSet; every branch is verified again right before its delete. Returns { deleted, skipped }. */
export function prune(cwd, into, { dry = false, home } = {}) {
  const { del, keep } = pruneSet(cwd, into, { home }), deleted = [], skipped = [...keep]
  for (const d of del) {
    if (dry) { deleted.push({ branch: d.branch, sha: d.sha }); continue }
    const now = git(cwd, ['rev-parse', '--verify', '-q', 'refs/heads/' + d.branch]).out
    if (now !== d.full || !contains(cwd, now, into) || checkedOut(cwd)[d.branch]) { skipped.push({ branch: d.branch, why: 'changed while pruning' }); continue }
    const r = git(cwd, ['branch', '-D', d.branch])
    if (r.code === 0) deleted.push({ branch: d.branch, sha: d.sha }); else skipped.push({ branch: d.branch, why: 'git refused: ' + r.err.slice(0, 120) })
  }
  return { deleted, skipped }
}

/** The command: argv after "branches". Returns { text, json, code }. opts: cwd, home. */
export function runBranches(argv, opts = {}) {
  const cwd = opts.cwd || process.cwd(), a = [...argv]
  const has = (k) => { const i = a.indexOf(k); if (i < 0) return false; a.splice(i, 1); return true }
  const flag = (k) => { const i = a.indexOf(k); if (i < 0) return undefined; const v = a[i + 1]; a.splice(i, 2); return v }
  { const i = a.indexOf('--into'); if (i >= 0 && (!a[i + 1] || a[i + 1].startsWith('-'))) return { code: 1, text: 'team branches: --into needs a ref' } }
  const json = has('--json'), doPrune = has('--prune'), dry = has('--dry') || has('--dry-run'), into = flag('--into')
  if (a.length) return { code: 2, text: 'team branches: unknown argument ' + a.join(' ') + '. Usage: team branches [--json] | team branches --prune [--dry] [--into <ref>]' }
  if (dry && !doPrune) return { code: 2, text: 'team branches: --dry belongs to --prune' }
  const top = repoTop(cwd); if (!top) return { code: 1, text: 'team branches: ' + cwd + ' is not in a git repository' }
  if (into !== undefined && (!into || into.startsWith('-') || !resolves(top, into))) return { code: 1, text: 'team branches: --into ' + (into || '') + ' is not a commit in this repository' }
  const target = into || defaultInto(top, opts.home)
  if (doPrune) {
    if (!target) return { code: 1, text: 'team branches --prune: no installed commit and no main branch to compare against: give --into <ref>' }
    const r = prune(top, target, { dry, home: opts.home })
    const L = [(dry ? 'would delete ' : 'deleted ') + r.deleted.length + ' branch(es) fully contained in ' + target + ':']
    for (const d of r.deleted) L.push('  ' + d.branch + '  (' + d.sha + ')')
    if (r.skipped.length) { L.push('kept ' + r.skipped.length + ':'); for (const s of r.skipped) L.push('  ' + s.branch + '  - ' + s.why) }
    return { code: 0, json: { into: target, dry, deleted: r.deleted, kept: r.skipped }, text: L.join('\n') }
  }
  const rows = listBranches(top, { into, home: opts.home })
  const L = rows.map((r) => (r.current ? '* ' : '  ') + r.branch + '  ' + r.sha + ' ' + r.date + ' ' + r.subject.slice(0, 60) + '\n      merged into: ' + (r.mergedInto.join(', ') || 'nothing') + ' | worktree: ' + (r.worktree || 'none') + ' | unpushed: ' + (r.unpushed == null ? '?' : r.unpushed) + (r.upstream ? ' (vs ' + r.upstream + ')' : ' (no upstream: not on any remote branch)'))
  return { code: 0, json: rows, text: L.join('\n') || 'no local branches' }
}
