// Cross-team links (T213, A50, Q40): two teams the person linked may reach each other's lead, and nothing else.
// Teams are often different clients, so by default nothing crosses between teams.
//   chatdeck-data/links.json   [{ a, b, by, at }] with a < b: an unordered pair. Only the person writes it (team link/unlink
//                              from a terminal that is no team session, or Coordination > Linked teams); the gate refuses
//                              an agent's write there (it is in chatdeck-data, never relaxed by a policy).
// With a link, the lead of either team may:
//   team send lead --team <other> "<msg>" [--expect] [--re R<n>]   held as an FYI for the other lead's next turn (no wake)
//   team peek <other> [board|decisions|specs|requests]             read only those parts of the other team's folder
// Without one, both are refused, and the gate (crossTeamRead below) refuses any session's direct read of another team's folder.
import { expand } from './gaterules.mjs'
import { changeFile } from './safefile.mjs'
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { join, resolve, isAbsolute, sep } from 'node:path'
import { homedir } from 'node:os'

export const PEEK_PARTS = ['board', 'decisions', 'specs', 'requests']
// What a linked lead may read in the other team's folder, by part: a file, or a folder (specs/).
const PART_PATHS = { board: 'board.json', decisions: 'decisions.json', requests: 'requests.json', specs: 'specs' }
export const validTeamId = (id) => typeof id === 'string' && /^[\w.-]+$/.test(id) && id !== '.' && id !== '..'

export const linksFile = (home) => join(home, 'chatdeck-data', 'links.json')
export function readLinks(home) {
  try { const a = JSON.parse(readFileSync(linksFile(home), 'utf8')); return Array.isArray(a) ? a.filter((l) => l && validTeamId(l.a) && validTeamId(l.b)) : [] } catch { return [] }
}
const pair = (x, y) => (x < y ? [x, y] : [y, x])
export function isLinked(home, x, y) {
  if (!validTeamId(x) || !validTeamId(y) || x === y) return false
  const [a, b] = pair(x, y)
  return readLinks(home).some((l) => l.a === a && l.b === b)
}
/** The teams linked with id, sorted. */
export function linksOf(home, id) {
  return readLinks(home).flatMap((l) => (l.a === id ? [l.b] : l.b === id ? [l.a] : [])).sort()
}
/** Adds the pair; { added: true } or { added: false } when it was there already. */
export function addLink(home, x, y, by = 'you') {
  const [a, b] = pair(x, y)
  return changeFile(linksFile(home), [], (all) => { if (all.some((l) => l && l.a === a && l.b === b)) return null; all.push({ a, b, by, at: new Date().toISOString() }); return { added: true, a, b } }) || { added: false, a, b }
}
const drop = (home, gone) => changeFile(linksFile(home), [], (all) => { const out = all.filter((l) => l && gone(l)); if (!out.length) return null; for (const l of out) all.splice(all.indexOf(l), 1); return out })
export function removeLink(home, x, y) { const [a, b] = pair(x, y); return { removed: Boolean(drop(home, (l) => l.a === a && l.b === b)), a, b } }
/** Takes a deleted team's links away; what they were. */
export const dropTeamLinks = (home, id) => drop(home, (l) => l.a === id || l.b === id)

/** Why a caller may not link teams, or null when it may: only the person, never a team session or any Claude Code session. */
export function linkRefusal(env, inTeamSession) {
  if (inTeamSession) return 'only the person links or unlinks teams (Coordination > Linked teams). A team session cannot, so teams that are different clients never get linked by an agent. Ask the lead to put it to the person.'
  if (env.CLAUDECODE || env.CLAUDE_CODE_SESSION_ID) return 'only the person links or unlinks teams, from Coordination > Linked teams or a terminal of their own: not from a Claude Code session.'
  return null
}

/** The other team's file or folder for a peek part. */
export const peekPath = (teamsRoot, id, part) => join(teamsRoot, id, PART_PATHS[part])

// ---- The gate: a session's direct reads of other teams' folders (Read, Grep, Glob, NotebookRead, and shell text).
// Its own team's folder: as before. The teams folder itself (all teams at once): refused. Another team's folder: refused,
// except board.json, decisions.json, requests.json and specs/ of a team linked with the caller's, for a lead, to read.
// Writes there were already refused by the install rule (gaterules.mjs); this adds reads.
const TEAMS_RE = /([^\s'"`;|&<>()=]*?)chatdeck-data[\\/]+teams(?![\w.-])([\\/]+([^\\/\s'"`;|&<>()$*?[\]{}]*))?([\\/]+([^\s'"`;|&<>()]*))?/g
function partAllowed(rest) {
  const r = String(rest || '').replace(/\\/g, '/').replace(/^\/+/, '')
  if (!r || r.split('/').includes('..')) return false
  return ['board.json', 'decisions.json', 'requests.json'].includes(r) || r === 'specs' || r.startsWith('specs/')
}
/**
 * null, or { message } when this tool call reads a team folder it may not.
 * ctx: { team (the caller's), lead (bool), home (the app home), linked(other) -> bool, cwd }
 */
export function crossTeamRead(tool, ti, ctx) {
  const team = ctx.team, linked = ctx.linked || (() => false)
  const verdict = (other, rest, whole) => {
    if (whole) return { message: 'Not read: that is every team\'s folder at once (chatdeck-data/teams). Teams are often different clients, so a session reads only its own team\'s folder' + (ctx.lead ? ', and the board, decisions, specs and requests of a team linked with yours: team peek <team> [part]' : '') + '.' }
    if (!other || other === team) return null
    if (!linked(other)) return { message: 'Not read: ' + other + ' is another team, not linked with ' + team + '. Teams are often different clients, so nothing crosses between them unless the person links the two teams (Coordination > Linked teams).' }
    if (!ctx.lead) return { message: 'Not read: ' + other + ' is linked with ' + team + ', but only its lead reads a linked team (team peek ' + other + '). Ask your lead.' }
    if (!partAllowed(rest)) return { message: 'Not read: of a linked team (' + other + ') a lead reads only its board, decisions, specs and requests: team peek ' + other + ' [board|decisions|specs|requests].' }
    return null
  }
  const roots = [...new Set([ctx.home, join(homedir(), '.config', 'herdr-app')].filter(Boolean).map((h) => resolve(h, 'chatdeck-data', 'teams')))]
  const byPath = (p) => {
    if (!p) return null
    const s = expand(p, homedir(), null)
    const abs = isAbsolute(s) ? resolve(s) : ctx.cwd ? resolve(ctx.cwd, s) : null
    if (!abs) return null
    for (const root of roots) {
      if (abs === root || root.startsWith(abs + sep)) return verdict(null, null, true)
      if (abs.startsWith(root + sep)) { const [other, ...rest] = abs.slice(root.length + 1).split(sep); return verdict(other, rest.join('/'), !validTeamId(other)) }
    }
    return null
  }
  if (tool === 'Read' || tool === 'NotebookRead') return byPath(ti.file_path || ti.notebook_path)
  if (tool === 'Grep') return byPath(ti.path)
  if (tool === 'Glob') return byPath(ti.path) || (isAbsolute(String(ti.pattern || '')) ? byPath(String(ti.pattern).split(/[*?[{]/)[0].replace(/[\\/][^\\/]*$/, '') || '/') : null)
  if (tool === 'LS') return byPath(ti.path)
  const text = tool === 'Bash' || tool === 'PowerShell' ? String(ti.command || '') : tool === 'REPL' ? String(ti.code || '') : ''
  if (!text || !/chatdeck-data/.test(text)) return null
  const homes = [ctx.home, join(homedir(), '.config', 'herdr-app')].filter(Boolean).map((h) => resolve(h))
  // The folder before chatdeck-data: a temp app home (tests) is not the real one; ~, $HOME/.config/herdr-app and $HERDR_APP_HOME are.
  const realPrefix = (pre) => {
    if (!pre) return true
    let p = pre.replace(/^["']+/, '').replace(/[\\/]+$/, '')
    if (/^\$\{?HERDR_APP_HOME\}?$/.test(p)) return true
    p = expand(p, homedir(), null)
    if (/[$`]/.test(p)) return false
    const abs = isAbsolute(p) ? resolve(p) : ctx.cwd ? resolve(ctx.cwd, p) : null
    return !abs || homes.includes(abs)
  }
  for (const m of text.matchAll(TEAMS_RE)) {
    if (!realPrefix(m[1])) continue
    const other = m[3], rest = m[5]
    const r = verdict(other, rest, !other || !validTeamId(other))
    if (r) return r
  }
  return null
}

/** The gate: a team session's shell text that runs team link / unlink (only the person links teams), or null. */
export function linkCommandIn(tool, ti) {
  const text = tool === 'Bash' || tool === 'PowerShell' ? String(ti.command || '') : tool === 'REPL' ? String(ti.code || '') : ''
  if (!text || !/\blink\b|\bunlink\b/.test(text)) return null
  // Quoted strings are arguments (a message, a title), not commands: blank them, but keep a quoted path to team.mjs as one word.
  // Then match "team link|unlink" only as a command word: at the start, or after ; & | ( ` or $( (env assignments allowed before it).
  const bare = text.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, (q) => /^["'][^\s"']*team\.mjs["']$/.test(q) ? 'team.mjs' : '_Q_')
  return /(?:^|[;&|(`\n]|\$\()\s*(?:\w+=\S*\s+)*(?:(?:node|bun|deno)\s+)?(?:team(?:\.cmd|\.mjs)?|\S*\/team\.mjs)\s+(?:--team\s+\S+\s+)?(?:link|unlink)\b/.test(bare)
    ? 'Not run: only the person links or unlinks teams (Coordination > Linked teams). Teams are often different clients, so a team session never links them. Ask the lead to put it to the person.'
    : null
}
