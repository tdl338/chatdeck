// The person's standing rules, stated once (A33 item 1, A34): chatdeck-data/rules.json. Each rule has a scope (global, team <id>, repo <path>),
// a source (A<n>, the person's ask; or "you" when the person added it) and a kind:
//   brief        text: given to the lead and members of the teams/repos it applies to, as one short list (capped, BRIEF_CAP chars)
//   git-author   enforced: commits in that repo are made as this author (set in a member's worktree at start; the gate refuses any other)
// Built-in enforced rules (not stored, listed by `team rules list`): the gate's push/pr/release/install refusals, helpers over members
// (the lead's `team start` without --helper needs --reason) and the audit/scan defaults (read-only toward external systems, no downloads).
import { changeFile } from './safefile.mjs'
import { realpathSync } from 'node:fs'
import { join, resolve, dirname, basename } from 'node:path'
import { spawnSync } from 'node:child_process'
import { readJson, writeJson, now } from './teamkit.mjs'

export const BRIEF_CAP = 600
export const RULE_KINDS = ['brief', 'git-author']
export const BUILTIN = [
  { id: 'B1', kind: 'gate', text: 'no push, pull request, release or install without the person (team decided "allow <kind>")' },
  { id: 'B2', kind: 'helpers', text: 'helpers over members: the lead\'s team start without --helper needs --reason "<why a full member>"' },
  { id: 'B3', kind: 'audit', text: 'audit/scan teams: read-only toward external systems; file and attachment downloads refused unless team decided "allow download"; a connector tool that does not plainly read needs team decided "allow tool <name>"' },
  { id: 'B4', kind: 'kickoff', text: 'a new team answers its scope round (team kickoff) before the lead starts members, adds tasks, edits outside its specs or calls MCP' },
  { id: 'B5', kind: 'live-check', text: 'a task for a request tagged ui is done only after a team check that is a live check or render test' },
]

export const rulesFile = (home) => join(home, 'chatdeck-data', 'rules.json')
export const readRules = (home) => { const r = readJson(rulesFile(home), []); return Array.isArray(r) ? r : [] }

/** The main repository of a folder (the same for every worktree of it), realpath'd; null outside git. */
export function repoOf(cwd) {
  if (!cwd) return null
  const r = spawnSync('git', ['-C', cwd, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' })
  if (r.status !== 0) return null
  let d = resolve(cwd, r.stdout.trim()); try { d = realpathSync(d) } catch {}
  return basename(d) === '.git' ? dirname(d) : d
}
const real = (p) => { try { return realpathSync(p) } catch { return resolve(p) } }

/** The rules that apply to a team and a repository (either may be missing). */
export function rulesFor(home, { team, repo } = {}) {
  const rp = repo ? real(repo) : null
  return readRules(home).filter((r) => r.scope === 'global' || (r.scope === 'team' && team && r.team === team) || (r.scope === 'repo' && rp && real(r.repo) === rp))
}

/** "Name <email>" as { name, email }; a bare email or a bare name works too. */
export function parseAuthor(s) {
  const t = String(s || '').trim(); if (!t) return null
  const m = /^(.*?)\s*<([^<>\s]+)>\s*$/.exec(t)
  if (m) return { name: m[1].trim() || null, email: m[2] }
  return /@/.test(t) && !/\s/.test(t) ? { name: null, email: t } : { name: t, email: null }
}
export const authorText = (a) => a ? [a.name, a.email && '<' + a.email + '>'].filter(Boolean).join(' ') : ''

/** The git-author rule for a repository (the latest added wins), or null. */
export function gitAuthorFor(home, repo) {
  if (!repo) return null
  const hits = rulesFor(home, { repo }).filter((r) => r.kind === 'git-author' && r.scope === 'repo' && r.author)
  return hits.length ? hits[hits.length - 1] : null
}

/**
 * Sets the repo's author in a worktree's own config (git config --worktree, so the main folder and other worktrees are not changed).
 * Turns on extensions.worktreeConfig in the repository when it is off (it changes nothing else). Returns { set, error }.
 */
export function applyAuthor(worktree, author) {
  const g = (...a) => spawnSync('git', ['-C', worktree, ...a], { encoding: 'utf8' })
  if (g('config', '--get', 'extensions.worktreeConfig').stdout.trim() !== 'true') { const r = g('config', 'extensions.worktreeConfig', 'true'); if (r.status !== 0) return { error: r.stderr.trim() } }
  for (const [k, v] of [['user.name', author.name], ['user.email', author.email]]) if (v) { const r = g('config', '--worktree', k, v); if (r.status !== 0) return { error: r.stderr.trim() } }
  return { set: authorText(author) }
}

/** The brief rules for a team/repo as one short list, or '' when there are none. Over BRIEF_CAP it is cut and says so. */
export function briefText(home, { team, repo } = {}) {
  const rs = rulesFor(home, { team, repo }).filter((r) => r.kind === 'brief' && r.text)
  if (!rs.length) return { text: '', over: false, size: 0 }
  const body = rs.map((r) => r.id + ' ' + String(r.text).replace(/\s+/g, ' ').trim()).join('; ')
  const head = 'The person\'s standing rules: '
  const full = head + body
  if (full.length <= BRIEF_CAP) return { text: full, over: false, size: full.length }
  const cut = full.slice(0, BRIEF_CAP - 40).replace(/\s+\S*$/, '')
  return { text: cut + ' ... (more: team rules list)', over: true, size: full.length }
}

/** Adds a rule. rec: { scope, team?, repo?, source, kind, text?, author? }. Returns the stored rule. */
export function addRule(home, rec) {
  return changeFile(rulesFile(home), [], (all) => {
    const n = all.reduce((m, x) => Math.max(m, Number(String(x.id).slice(1)) || 0), 0) + 1, r = { id: 'S' + n, ...rec, at: now() }
    all.push(r); return r
  })
}
export function removeRule(home, id) {
  return changeFile(rulesFile(home), [], (all) => { const i = all.findIndex((r) => r.id.toLowerCase() === String(id).toLowerCase()); return i < 0 ? null : all.splice(i, 1)[0] })
}
/** Takes a deleted team's rules away; what they were. */
export const dropTeamRules = (home, team) => changeFile(rulesFile(home), [], (all) => { const mine = all.filter((r) => r.scope === 'team' && r.team === team); if (!mine.length) return null; for (const r of mine) all.splice(all.indexOf(r), 1); return mine })

export function ruleLine(r) {
  const where = r.scope === 'global' ? 'global' : r.scope === 'team' ? 'team ' + r.team : 'repo ' + r.repo
  const what = r.kind === 'git-author' ? 'commits as ' + authorText(r.author) + ' (enforced)' : String(r.text || '')
  return r.id + '  [' + where + ', ' + r.source + ']  ' + what
}

// ---- A33 item 9: a live check. A task for a request tagged ui is done only after a team check whose command is one of these (exit 0).
// The person can replace the list: chatdeck-data/livecheck.json { "patterns": ["<regex>", ...] }.
export const LIVE_DEFAULT = ['\\bteam\\s+smoke\\b', '\\bsmoke\\.mjs\\b', '\\bherdr-app\\s+(check|shot)\\b', '\\btest-(render|smoke|ui)\\b', '\\bplaywright\\b', '\\bcypress\\b', '\\blive-?check\\b', '\\bscreenshot\\b']
export function livePatterns(home) {
  const own = readJson(join(home, 'chatdeck-data', 'livecheck.json'), null)
  const list = own && Array.isArray(own.patterns) && own.patterns.length ? own.patterns : LIVE_DEFAULT
  return list.map((p) => { try { return new RegExp(p, 'i') } catch { return null } }).filter(Boolean)
}
// Words in the person's ask that make it a UI request (tag ui); the lead tags or untags by hand too (team request tag|untag A<n> ui).
export const UI_WORDS = /\b(ui|ux|buttons?|cards?|panels?|layouts?|screens?|sidebar|rail|dialogs?|popups?|pop-ups?|menus?|icons?|fonts?|colou?rs?|render(s|ed|ing)?|pixels?|css|tooltips?|scrollbars?|hover|visual(ly)?)\b/i
