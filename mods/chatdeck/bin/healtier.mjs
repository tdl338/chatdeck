// Risk tiers for self-heal fix branches, and the local-only auto-merge of the safest tier.
//   LOW    the branch only adds names to the known sets in bin/known.mjs (nothing else in that file changes, no name is removed), adds lines to a scripts/test-*.mjs
//          and to CHANGELOG.md (no line of either is removed or changed) and touches nothing else.
//   HIGH   it touches the gate, the rules, heal itself, the team machinery, installing, releasing, hooks, manifests, or CI.
//   MEDIUM everything else (any logic, any UI).
// Auto-merge (LOW and tests pass) goes into the LOCAL branch heal/auto only: made with git plumbing (no checkout, so no working folder is touched), never
// main, never a remote. Pure parts take a `git(args)` function returning { status, stdout } so the tests can use fixture repositories.
export const AUTO_BRANCH = 'heal/auto'
export const LOW_KNOWN = 'mods/chatdeck/bin/known.mjs'
const isTest = (f) => /^scripts\/test-[\w.-]+\.mjs$/.test(f)
const HIGH = /(^|\/)(taskgate|gaterules|policy|heal|healtier|team|teamkit|watchdog|installdev|release|helperhooks|devmode|chatdeck-hook|approvals)\.mjs$|(^|\/)chatdeck-hook$|^\.github\/|(^|\/)(mod|tool)\.json$|(^|\/)package(-lock)?\.json$/

// The sets in known.mjs: name -> names, and the file with every set literal emptied (what must stay identical).
export function knownSets(text) {
  const sets = {}, bad = []
  const skeleton = String(text).replace(/(\bconst\s+(\w+)\s*=\s*new Set\(\[)([^\]]*)(\]\))/g, (_m, a, name, body, z) => {
    const noComments = body.replace(/\/\/[^\n]*/g, '')
    const names = [...noComments.matchAll(/'([^'\n]*)'|"([^"\n]*)"/g)].map((m) => m[1] ?? m[2])
    if (noComments.replace(/'[^'\n]*'|"[^"\n]*"/g, '').replace(/[\s,]/g, '')) bad.push(name) // something other than plain names in it
    sets[name] = names
    return a + z
  })
  return { sets, skeleton, bad }
}
/** known.mjs before and after: only plain names added to its sets (a name removed, a set added or removed, or any other line changed is not). */
export function onlyAddsNames(before, after) {
  const a = knownSets(before), b = knownSets(after)
  if (a.bad.length || b.bad.length) return 'a set holds more than plain names'
  if (a.skeleton !== b.skeleton) return 'known.mjs changed outside its name lists'
  for (const k of Object.keys(a.sets)) { if (!b.sets[k]) return 'set ' + k + ' removed'; const now = new Set(b.sets[k]); const gone = a.sets[k].filter((x) => !now.has(x)); if (gone.length) return 'names removed from ' + k + ': ' + gone.join(', ') }
  if (Object.keys(b.sets).some((k) => !a.sets[k])) return 'a new set was added'
  return null
}
/** { tier, why, files } for branch against base. */
export function classifyBranch(git, base, branch) {
  const mb = git(['merge-base', base, branch]); if (mb.status !== 0) return { tier: 'HIGH', why: 'no common ancestor with ' + base, files: [] }
  const from = mb.stdout.trim()
  const ns = git(['diff', '--numstat', '--no-renames', from, branch]); if (ns.status !== 0) return { tier: 'HIGH', why: 'the diff could not be read', files: [] }
  const rows = ns.stdout.split('\n').filter(Boolean).map((l) => { const [add, del, ...f] = l.split('\t'); return { file: f.join('\t'), add: Number(add), del: Number(del), bin: add === '-' } })
  const files = rows.map((r) => r.file)
  if (!rows.length) return { tier: 'LOW', why: 'no change', files, empty: true }
  const high = files.filter((f) => HIGH.test(f)); if (high.length) return { tier: 'HIGH', why: 'touches ' + high.slice(0, 3).join(', '), files }
  const why = []
  const other = files.filter((f) => f !== LOW_KNOWN && !isTest(f) && f !== 'CHANGELOG.md'); if (other.length) why.push('changes ' + other.slice(0, 3).join(', '))
  if (rows.some((r) => r.bin)) why.push('a binary file')
  if (!files.includes(LOW_KNOWN)) why.push('no change to known.mjs')
  if (!files.some(isTest)) why.push('no test added')
  if (!files.includes('CHANGELOG.md')) why.push('no changelog line')
  for (const r of rows) if ((isTest(r.file) || r.file === 'CHANGELOG.md') && r.del > 0) why.push(r.file + ' has lines removed or changed')
  if (!why.length) {
    const b = git(['show', from + ':' + LOW_KNOWN]), a = git(['show', branch + ':' + LOW_KNOWN])
    const bad = b.status !== 0 || a.status !== 0 ? 'known.mjs could not be read' : onlyAddsNames(b.stdout, a.stdout)
    if (bad) why.push(bad)
  }
  return why.length ? { tier: 'MEDIUM', why: why.join('; '), files } : { tier: 'LOW', why: 'only adds names to known.mjs, with a test and a changelog line', files }
}
/** Merge `branch` into the local heal/auto (created from `base` when missing) without touching any checkout. Returns { ok, sha } or { ok:false, why }. */
export function mergeIntoAuto(git, base, branch, ident = {}) {
  if (!/^heal\/[\w./-]+$/.test(branch) || branch === AUTO_BRANCH) return { ok: false, why: 'not a heal branch' }
  const ref = 'refs/heads/' + AUTO_BRANCH // the only ref this function ever writes
  let cur = git(['rev-parse', '-q', '--verify', ref]); const have = cur.status === 0, old = have ? cur.stdout.trim() : null
  const into = old || git(['rev-parse', base]).stdout.trim(); if (!into) return { ok: false, why: 'base ' + base + ' not found' }
  const tip = git(['rev-parse', branch]).stdout.trim(); if (!tip) return { ok: false, why: 'branch not found' }
  if (git(['merge-base', '--is-ancestor', tip, into]).status === 0) return { ok: true, sha: into, already: true }
  const mt = git(['merge-tree', '--write-tree', into, tip]); if (mt.status !== 0) return { ok: false, why: 'conflicts with ' + AUTO_BRANCH }
  const tree = mt.stdout.split('\n')[0].trim()
  const env = { GIT_AUTHOR_NAME: ident.name || 'Chatdeck', GIT_AUTHOR_EMAIL: ident.email || 'chatdeck@localhost', GIT_COMMITTER_NAME: ident.name || 'Chatdeck', GIT_COMMITTER_EMAIL: ident.email || 'chatdeck@localhost' }
  const c = git(['commit-tree', tree, '-p', into, '-p', tip, '-m', 'Auto-merge ' + branch + ' (LOW tier: only adds names to known.mjs; tests pass)'], { env: { ...process.env, ...env } })
  if (c.status !== 0) return { ok: false, why: 'could not commit' }
  const sha = c.stdout.trim(), u = git(['update-ref', ref, sha, old || '0000000000000000000000000000000000000000'])
  return u.status === 0 ? { ok: true, sha } : { ok: false, why: 'update-ref failed' }
}
