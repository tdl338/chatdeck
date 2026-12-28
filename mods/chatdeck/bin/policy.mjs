// Standing authorizations: chatdeck-data/policy.json. A policy lets the gate (bin/gaterules.mjs) and team install-dev go ahead on one narrow kind of action
// without asking each time. It is scoped (a team, a path prefix or a branch pattern), expires, can be revoked, and every use is logged.
// It can only relax "install" and "rm". push, pr, merge and release are never covered by a policy: only the person's say-so in the conversation (team decided "allow push").
import { changeFile } from './safefile.mjs'
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, renameSync, existsSync } from 'node:fs'
import { join, dirname, resolve, sep, basename, win32, posix } from 'node:path'
import { homedir } from 'node:os'

export const RELAXABLE = ['install', 'rm']
export const NEVER = ['push', 'pr', 'merge', 'release']
export const CONDITIONS = ['tests-green', 'backup-made'] // what team install-dev itself guarantees; the gate cannot check them
/** The team's own data files a condition-free policy may name (R9): the settings file only. Never a folder, never the decisions, policies or board, and never release-denylist.txt
 *  (with release_authors in config.json it is what keeps client names off the public repo: nothing a policy covers may change the release guard). */
export const DATA_FILES = ['config.json']
/** The settings that make up the release guard: a write that changes one is never covered by a policy. */
export const GUARDED_KEYS = ['release_authors']
export const MAX_DAYS = 90
const DEFAULT_HOURS = 24

export const policyFile = (home) => join(home, 'chatdeck-data', 'policy.json')
export const usesFile = (home) => join(home, 'chatdeck-data', 'policy-uses.jsonl')
export function readPolicies(file) { try { const j = JSON.parse(readFileSync(file, 'utf8')); return Array.isArray(j) ? j : Array.isArray(j.policies) ? j.policies : [] } catch { return [] } }
// The file is a list, or { policies: [...] } from an older version.
const change = (file, fn) => { const old = !Array.isArray(readSafe(file)); return old ? changeFile(file, {}, (o) => fn(o.policies = Array.isArray(o.policies) ? o.policies : [])) : changeFile(file, [], fn) }
const readSafe = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return [] } }
const addTo = (file, p) => change(file, (all) => { const rec = { id: 'P' + (all.reduce((m, x) => Math.max(m, Number(String(x.id).slice(1)) || 0), 0) + 1), ...p }; all.push(rec); return rec })

/** "30m", "2h", "7d" or a date with its year (alone: that day's start here) → ISO string, or null when it is not one. A bare "5" is none: Date.parse takes it for May 2001. */
export function parseWhen(s, now = Date.now()) {
  const m = /^(\d+)\s*(m|min|h|d)$/i.exec(String(s || '').trim())
  if (m) return new Date(now + Number(m[1]) * ({ m: 60e3, min: 60e3, h: 3600e3, d: 86400e3 }[m[2].toLowerCase()])).toISOString()
  const text = String(s || '').trim(); if (!/(^|\D)\d{4}(\D|$)/.test(text)) return null
  const t = Date.parse(/^\d{4}-\d\d-\d\d$/.test(text) ? text + 'T00:00' : text); return Number.isFinite(t) ? new Date(t).toISOString() : null
}
/** The other way round, for --since: "90m", "2h", "3d", "2w" ago, or a date → ISO string, or null when it is not one. */
export function parseSince(s, now = Date.now()) {
  const m = /^(\d+)\s*(m|min|h|d|w)$/i.exec(String(s || '').trim())
  return m ? new Date(now - Number(m[1]) * ({ m: 60e3, min: 60e3, h: 3600e3, d: 86400e3, w: 7 * 86400e3 }[m[2].toLowerCase()])).toISOString() : parseWhen(s, now)
}
const WIN = process.platform === 'win32'
const expandPath = (p, home, win = WIN) => (win ? win32 : posix).resolve(String(p).replace(win ? /^~(?=$|[\\/])/ : /^~(?=$|\/)/, () => home))
/** A policy path must be somewhere specific: not the root, not the home folder, no "..", and never the team data (policy.json, decisions) itself. */
export function checkPath(p, home = homedir(), appHome = join(home, '.config', 'herdr-app'), win = WIN) {
  if (!p || !(win ? /^(~|\/|[A-Za-z]:[\\/])/ : /^(~|\/)/).test(p)) return 'a path scope must be absolute (or start with ~)'
  if ((win ? /(^|[\\/])\.\.([\\/]|$)/ : /(^|\/)\.\.(\/|$)/).test(p)) return 'a path scope cannot contain ..'
  const sep = win ? '\\' : '/', fold = (x) => (win ? win32.resolve(x).toLowerCase() : x), a = fold(expandPath(p, home, win)); home = fold(home); appHome = fold(appHome)
  if (a === '/' || a === home || a.split(sep).filter(Boolean).length < 2) return 'that path is too wide for a standing authorization: name a folder'
  const data = appHome + sep + 'chatdeck-data'
  if (a === data || a.startsWith(data + sep) || data.startsWith(a + sep) || a === appHome || appHome.startsWith(a + sep)) return 'a policy cannot cover the team\'s own data (chatdeck-data) or the whole app folder'
  return null
}

/** Add one. Throws an Error with a plain message when the policy is not allowed. opts: kind, team (or anyTeam), path, branch, conditions[], expires (a string), by, note, now, home. */
export function addPolicy(file, opts) {
  const home = opts.home || homedir(), now = opts.now || Date.now(), kind = String(opts.kind || '').toLowerCase()
  if (NEVER.includes(kind)) throw new Error(kind + ' is never covered by a standing policy: push, pr, merge and release need the person\'s say-so in the conversation each time (team decided "allow ' + kind + '")')
  if (kind === 'trust') return addTrustPolicy(file, opts)
  if (!RELAXABLE.includes(kind)) throw new Error('a policy covers ' + RELAXABLE.join(' or ') + ' (not "' + (kind || 'nothing') + '")')
  const path = opts.path || null, branch = opts.branch || null, dataFile = opts.dataFile || null
  if (dataFile) { // R9: a data-write scope: one named file of chatdeck-data, no conditions (the gate cannot check them), install only
    if (kind !== 'install') throw new Error('--data-file applies to install only')
    if (path || branch) throw new Error('--data-file cannot be combined with --path or --branch')
    if (!DATA_FILES.includes(dataFile)) throw new Error('--data-file must be one of ' + DATA_FILES.join(', ') + ' (the release word list, the team\'s decisions, policies and board are never covered)')
    if ((opts.conditions || []).length) throw new Error('a data-file policy has no conditions: it covers writes to that one file only')
  }
  if (!path && !branch && !dataFile) throw new Error('a policy needs a scope: --path <folder> and/or --branch <pattern like feat/*>')
  if (path && branch) throw new Error('--path and --branch together would match nothing: a branch policy is for team install-dev, a path policy for the gate. Add two')
  if (!opts.team && !opts.anyTeam) throw new Error('no team to scope the policy to: run it in a team, or say --any-team')
  if (kind === 'rm' && !path) throw new Error('an rm policy needs --path <folder>: what it may remove, and nothing outside it')
  if (branch && kind !== 'install') throw new Error('--branch applies to install only')
  if (path) { const bad = checkPath(path, home, opts.appHome); if (bad) throw new Error(bad) }
  const conditions = [...new Set((opts.conditions || []).map((c) => String(c).trim()).filter(Boolean))]
  const unknown = conditions.filter((c) => !CONDITIONS.includes(c)); if (unknown.length) throw new Error('unknown condition ' + unknown.join(', ') + ' (known: ' + CONDITIONS.join(', ') + ')')
  if (path && conditions.length) throw new Error('--if goes with --branch only: the gate, which a path policy is for, cannot check conditions, so this one would never apply')
  const expires = opts.expires ? parseWhen(opts.expires, now) : new Date(now + DEFAULT_HOURS * 3600e3).toISOString()
  if (!expires) throw new Error('--expires must look like 30m, 12h, 7d or a date like "2027-01-05 09:00"')
  if (Date.parse(expires) <= now) throw new Error('--expires is in the past')
  if (Date.parse(expires) > now + MAX_DAYS * 86400e3) throw new Error('a standing authorization lasts at most ' + MAX_DAYS + ' days: renew it when it ends')
  const p = { kind, scope: { ...(opts.team ? { team: opts.team } : {}), ...(dataFile ? { dataFile } : {}), ...(path ? { path: expandPath(path, home) } : {}), ...(branch ? { branch } : {}) }, conditions, by: opts.by || 'unknown', at: new Date(now).toISOString(), expires, ...(opts.note ? { note: String(opts.note).slice(0, 200) } : {}) }
  return addTo(file, p)
}
export function revokePolicy(file, id, by, now = Date.now()) {
  return change(file, (all) => { const p = all.find((x) => x.id.toLowerCase() === String(id).toLowerCase()); if (!p) throw new Error('no policy ' + id); if (!p.revoked) p.revoked = { at: new Date(now).toISOString(), by: by || 'unknown' }; return p })
}
/** A deleted team's authorizations end: a new team of the same name doesn't get them. */
export const revokeTeam = (file, team, now = Date.now()) => change(file, (all) => { const mine = all.filter((p) => (p.scope || {}).team === team && stateOf(p, now) === 'active'); if (!mine.length) return null; for (const p of mine) p.revoked = { at: new Date(now).toISOString(), by: 'team delete' }; return mine.map((p) => p.id) })
export const stateOf = (p, now = Date.now()) => p.revoked ? 'revoked' : Date.parse(p.expires) <= now ? 'expired' : 'active'

/** Why a write to a data file must NOT ride on a data-file policy, or null when it may. Only a lead session (info.lead), and only the Write/Edit/MultiEdit tools, whose resulting
 *  content can be worked out here: the write must leave valid JSON in which no GUARDED_KEYS value changed. A shell command writing the file cannot be checked, so it is not covered. */
export function dataWriteRefusal(target, info, read = (f) => readFileSync(f, 'utf8')) {
  if (!info.lead) return 'only the lead\'s own session may use a data-file policy'
  const ti = info.ti || {}
  if (!['Write', 'Edit', 'MultiEdit'].includes(info.tool)) return 'only the Write and Edit tools are covered: what a shell command writes cannot be checked'
  let before = null; try { before = read(target) } catch (e) { if (!e || e.code !== 'ENOENT') return 'the current file could not be read' }
  let after
  if (info.tool === 'Write') after = typeof ti.content === 'string' ? ti.content : null
  else {
    after = before; const edits = info.tool === 'Edit' ? [ti] : Array.isArray(ti.edits) ? ti.edits : []
    if (after === null || !edits.length) after = null
    else for (const e of edits) {
      if (typeof e.old_string !== 'string' || typeof e.new_string !== 'string' || !after.includes(e.old_string)) { after = null; break }
      after = e.replace_all ? after.split(e.old_string).join(e.new_string) : after.replace(e.old_string, () => e.new_string)
    }
  }
  if (after === null) return 'the resulting file could not be worked out'
  let b = {}, a; if (before !== null) { try { b = JSON.parse(before) } catch { return 'the current file is not valid JSON' } }
  try { a = JSON.parse(after) } catch { return 'the result would not be valid JSON' }
  if (!a || typeof a !== 'object' || Array.isArray(a) || !b || typeof b !== 'object') return 'the file must stay a JSON object'
  for (const k of GUARDED_KEYS) if (JSON.stringify(b[k]) !== JSON.stringify(a[k])) return k + ' is part of the release guard and is never changed under a policy'
  return null
}
const globRe = (g) => new RegExp('^' + String(g).split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$')
/** The policy that covers this action, or null. info: { kind, target (absolute path), branch, team, gate (true when asked by the gate: conditions cannot be checked there, so a policy that has any is not used) }.
 *  Only install and rm are ever relaxed, whatever the file says. A target in chatdeck-data is never relaxed. */
export function covers(policies, info, now = Date.now(), home = homedir()) {
  if (!RELAXABLE.includes(info.kind)) return null
  const target = info.target ? resolve(info.target) : null
  const inData = target && (WIN ? /(^|[\\/])chatdeck-data([\\/]|$)/i : /(^|\/)chatdeck-data(\/|$)/).test(target)
  // R9: only a policy that names the exact data file (DATA_FILES) covers a target in chatdeck-data; every other target there is never relaxed.
  const dataHit = inData && info.kind === 'install' && DATA_FILES.includes(basename(target)) && basename(dirname(target)) === 'chatdeck-data' && (!info.appHome || resolve(dirname(dirname(target))) === resolve(info.appHome))
  if (inData && !dataHit) return null
  for (const p of policies) {
    if (p.kind !== info.kind || stateOf(p, now) !== 'active') continue
    const s = p.scope || {}
    if (inData) { if (s.dataFile === basename(target) && (!s.team || s.team === info.team)) return dataWriteRefusal(target, info) ? null : p; continue }
    if (s.dataFile) continue
    if (s.team && s.team !== info.team) continue
    if (info.gate && (p.conditions || []).length) continue
    if (s.path) { if (!target) continue; const [a, at] = [resolve(s.path), target].map((x) => (WIN ? x.toLowerCase() : x)); if (!(at === a || at.startsWith(a + sep))) continue }
    if (s.branch) { if (!info.branch || !globRe(s.branch).test(info.branch)) continue }
    if (info.kind === 'rm' && !s.path) continue
    if (!s.path && !s.branch) continue
    if (info.gate && !s.path) continue // a branch policy is for team install-dev; direct writes need a path
    return p
  }
  return null
}
/** Every use is logged: one line in chatdeck-data/policy-uses.jsonl (ids and kinds, no command text beyond a short class and the target path). */
export function logUse(home, rec) {
  try { mkdirSync(join(home, 'chatdeck-data'), { recursive: true }); appendFileSync(usesFile(home), JSON.stringify({ at: new Date().toISOString(), ...rec }) + '\n', { mode: 0o600 }) } catch {}
}
export function usesOf(home) { try { return readFileSync(usesFile(home), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) } catch { return [] } } // a damaged line is skipped

export function listText(policies, uses, { all = false, now = Date.now() } = {}) {
  const shown = policies.filter((p) => all || stateOf(p, now) === 'active')
  if (!shown.length) return 'No ' + (all ? '' : 'active ') + 'standing authorizations.' + (policies.length && !all ? ' (team policy list --all shows ' + policies.length + ' expired or revoked.)' : '')
  return shown.map((p) => {
    const s = p.scope || {}, used = uses.filter((u) => u.policy === p.id).length
    return p.id + '  ' + stateOf(p, now).padEnd(7) + ' ' + p.kind + '  ' + [s.team && 'team ' + s.team, s.dataFile && 'only ' + s.dataFile, s.path && 'path ' + s.path, s.branch && 'branch ' + s.branch].filter(Boolean).join(', ') + (p.conditions && p.conditions.length ? '  if ' + p.conditions.join(' + ') : '') + '  until ' + p.expires.slice(0, 16).replace('T', ' ') + '  by ' + p.by + '  used ' + used + 'x' + (p.note ? '  — ' + p.note : '')
  }).join('\n')
}

/** The proposal for the first policy, as the exact team ask command. Nothing is enabled by it. */
export function proposal() {
  const add = 'team policy add install --branch "*" --if tests-green,backup-made --expires 7d --note "install a tested branch into the local install, with a backup"'
  const ask = 'team ask "Allow standing permission to install a tested branch into the local Chatdeck install (tests must pass, a backup is made first, it rolls back by itself on failure) for the next 7 days? You can revoke it any time with team policy revoke." --options "Yes, for 7 days|No, ask me each time" --default "No, ask me each time" --reversible yes --deadline 24h'
  return { add, ask, text: 'Proposed first policy (not enabled): install a tested branch into the local install with a backup.\n  Ask the person: ' + ask + '\n  If they say yes, the lead runs: ' + add }
}
export const exists = (home) => existsSync(policyFile(home))

/** T114: a "trust" policy lets Chatdeck pre-trust the folders it creates (bin/foldertrust.mjs). No path or branch: the folder rules are in code. Scoped to a team, expires (default 30 days). */
function addTrustPolicy(file, opts) {
  const now = opts.now || Date.now()
  if (opts.path || opts.branch) throw new Error('a trust policy has no --path or --branch: it covers only folders Chatdeck made (member worktrees, scratchpad clones of the person\'s own repositories)')
  if (!opts.team && !opts.anyTeam) throw new Error('no team to scope the policy to: run it in a team, or say --any-team')
  const expires = opts.expires ? parseWhen(opts.expires, now) : new Date(now + 30 * 86400e3).toISOString()
  if (!expires || Date.parse(expires) <= now) throw new Error('--expires must look like 12h or 7d, in the future')
  if (Date.parse(expires) > now + MAX_DAYS * 86400e3) throw new Error('a standing authorization lasts at most ' + MAX_DAYS + ' days: renew it when it ends')
  const p = { kind: 'trust', scope: opts.team ? { team: opts.team } : {}, conditions: [], by: opts.by || 'unknown', at: new Date(now).toISOString(), expires, ...(opts.note ? { note: String(opts.note).slice(0, 300) } : {}) }
  return addTo(file, p)
}
