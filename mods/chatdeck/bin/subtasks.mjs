// T220: subtasks (spec specs/subtasks-design.md, design B on the common core, entered through A's step promotion, with C's merge rule).
// A child task is a plain board row with `parent` (its parent's id), `root` (the top task) and `split_by`; the children of a task are
// derived from the rows, never stored on the parent, so nothing drifts. Pure: board rows in, answers out (git helpers take a runner).
// Old rows: a "T9 part: ..." title with no parent field is read as a child of T9.

export const MAX_DEPTH = 2 // root -> member-owned child -> helper part; nothing deeper (core 4). There is no cap on how many children (T220 notes).
const PART_RE = /^(T\d+) part:/i

/** The parent id of a task: its `parent` field, else the old "T9 part:" title prefix; null for a root. */
export function parentOf(t) {
  if (!t) return null
  if (t.parent) return String(t.parent).toUpperCase()
  const m = PART_RE.exec(String(t.title || '')); return m ? m[1].toUpperCase() : null
}
const byId = (tasks) => { const m = new Map(); for (const t of tasks || []) m.set(String(t.id).toUpperCase(), t); return m }

/** Children of each task id, built once: Map<parentId, task[]> (in board order). */
export function childrenMap(tasks) {
  const m = new Map()
  for (const t of tasks || []) { const p = parentOf(t); if (!p) continue; if (!m.has(p)) m.set(p, []); m.get(p).push(t) }
  return m
}
export const childrenOf = (tasks, id) => (tasks || []).filter((t) => parentOf(t) === String(id).toUpperCase())
export const openChildren = (tasks, id) => childrenOf(tasks, id).filter((t) => t.status !== 'done')

/** The top task of t (itself for a root); follows parents on the board, stops at a missing one or a loop. */
export function rootOf(tasks, t) {
  if (!t) return null
  if (t.root) return String(t.root).toUpperCase()
  const ix = byId(tasks), seen = new Set(); let cur = t
  while (cur && parentOf(cur) && !seen.has(cur.id)) { seen.add(cur.id); const p = parentOf(cur); const up = ix.get(p); if (!up) return p; cur = up }
  return cur ? String(cur.id).toUpperCase() : null
}
/** 0 for a root, 1 for a child, 2 for a helper part of a child. */
export function depthOf(tasks, t) {
  const ix = byId(tasks), seen = new Set(); let d = 0, cur = t
  while (cur && parentOf(cur) && !seen.has(cur.id)) { seen.add(cur.id); d++; cur = ix.get(parentOf(cur)) }
  return d
}

/** The fields a new child row carries. */
export function childFields(tasks, parent, by, extra = {}) {
  return { parent: parent.id, root: rootOf(tasks, parent) || parent.id, split_by: by, no_install: true, ...extra }
}

/**
 * May `by` add a child under `parent`? kind: 'split' (team task split: children do not split, core 4) or 'part' (a helper part started with
 * team start --task: allowed on a root or on a child, up to MAX_DEPTH). Returns null when fine, else the refusal text.
 */
export function splitRefusal(tasks, parent, by, { isLead = false, kind = 'split' } = {}) {
  if (!parent) return 'no such task'
  if (parent.status === 'done') return parent.id + ' is done: split an open task'
  const d = depthOf(tasks, parent)
  if (kind === 'split' && d >= 1) return parent.id + ' is already a subtask of ' + parentOf(parent) + ': a subtask does not split into more subtasks. Do it yourself, or start a helper on it (team start <name> "<what>" --helper short --task ' + parent.id + ')'
  if (!isLead && parent.owner !== by) return parent.id + ' is not yours (' + (parent.owner || 'nobody') + '): only its owner (or the lead) splits it'
  if (d + 1 > MAX_DEPTH) return parent.id + ' is ' + d + ' levels down: nothing goes deeper than ' + MAX_DEPTH + ' (task, subtask, helper part)'
  return null
}

/** Who decides a child's result: the parent's owner when it is live and is not the one who did it; else null (the lead, as before). */
export function reviewerOf(tasks, t, isLive = () => true) {
  const p = parentOf(t); if (!p) return null
  const parent = byId(tasks).get(p)
  if (!parent || !parent.owner || parent.owner === t.owner || parent.owner === 'lead') return null
  return isLive(parent.owner) ? parent.owner : null
}

/** A child's line in its parent's done record and in task tree. */
export function childLine(t) {
  const d = t.done || {}
  return t.id + ' ' + (t.status === 'done' ? 'accepted' : t.status) + (t.owner ? ' (' + t.owner + ')' : '') + ': ' + String(d.summary || t.result || t.title || '').split('\n')[0].slice(0, 160)
    + (d.commit ? ' | commit ' + String(d.commit).slice(0, 9) : (t.commits && t.commits.length ? ' | ' + t.commits.length + ' commit' + (t.commits.length === 1 ? '' : 's') : '')) + (d.tests ? ' | tests: ' + String(d.tests).slice(0, 120) : '')
}

/** Commits a child left (its done commit, or the commits recorded at done). */
export const childCommits = (t) => [...new Set([...(t.commits || []), ...(t.done && t.done.commit ? [...(t.done.others || []), t.done.commit] : [])].filter(Boolean))]

/** `team task tree`: the task and its children (and their helper parts), indented, with status, owner and the step a child came from. */
export function treeText(tasks, id) {
  const ix = byId(tasks), kids = childrenMap(tasks), L = []
  const walk = (t, depth, seen) => {
    if (!t || seen.has(t.id)) return; seen.add(t.id)
    const ks = kids.get(String(t.id).toUpperCase()) || []
    const acc = ks.filter((k) => k.status === 'done').length
    L.push('  '.repeat(depth) + (depth ? '› ' : '') + t.id + '  [' + t.status + ']' + (t.owner ? ' ' + t.owner : ' anyone free') + (t.step ? ' (step ' + t.step + ')' : '') + '  ' + t.title + (ks.length ? '  (' + acc + '/' + ks.length + ' accepted)' : ''))
    for (const k of ks) walk(k, depth + 1, seen)
  }
  const t = ix.get(String(id).toUpperCase()); if (!t) return null
  walk(t, 0, new Set()); return L.join('\n')
}

/** Plan lines with a promoted step pointing at its child: "2. b → T231 scout (doing)". */
export function stepChild(tasks, t, step) {
  return childrenOf(tasks, t.id).filter((k) => k.step === step).pop() || null
}

// ---- Stats roll-up (core 5) ------------------------------------------------------------------------------------------------------
/**
 * rows: completedTasks rows (each with id, parent, root, outcome). Returns { roots, children, rootOf: Map(childId -> root id) }.
 * n counts roots only; a child's cost goes to its root; a rejected child counts in child_rework_pct.
 */
export function splitRows(rows) {
  const roots = [], children = []
  for (const r of rows) (r.parent ? children : roots).push(r)
  return { roots, children }
}

// ---- Merge rule (C's rule, core 6) -----------------------------------------------------------------------------------------------
/**
 * Merge a child's branch into the parent's checked-out branch with a merge commit (never squash, so the child's commits stay ancestors and
 * markInstalled marks the child installed). git: (args) => { code, out, err } run in the parent owner's worktree.
 * Returns { ok, commit } or { ok: false, conflicts: [files], why }.
 */
export function mergeChild(git, branch, message) {
  if (!branch) return { ok: false, why: 'no branch recorded for it' }
  if (git(['rev-parse', '--verify', '--quiet', branch + '^{commit}']).code !== 0) return { ok: false, why: 'branch ' + branch + ' is not in this repository' }
  const dirty = git(['status', '--porcelain', '--untracked-files=no']); if (dirty.out) return { ok: false, why: 'your worktree has uncommitted changes: commit them first' }
  const r = git(['merge', '--no-ff', '--no-edit', '-m', message, branch])
  if (r.code !== 0) {
    const u = git(['diff', '--name-only', '--diff-filter=U']); const files = u.out ? u.out.split('\n').filter(Boolean) : []
    git(['merge', '--abort'])
    return { ok: false, conflicts: files, why: files.length ? 'conflicts in ' + files.join(', ') : (r.err || r.out).slice(0, 200) }
  }
  return { ok: true, commit: git(['rev-parse', 'HEAD']).out }
}

/** Accepted children whose commits are not all in `head` (the parent's branch): the parent's owner has not merged them yet. */
export function unmergedChildren(git, tasks, id, head = 'HEAD') {
  const out = []
  for (const k of childrenOf(tasks, id)) {
    if (k.read_only) continue // a read-only subtask changes no code
    const cs = childCommits(k).filter((c) => git(['cat-file', '-e', c + '^{commit}']).code === 0)
    if (cs.some((c) => git(['merge-base', '--is-ancestor', c, head]).code !== 0)) out.push(k)
  }
  return out
}
