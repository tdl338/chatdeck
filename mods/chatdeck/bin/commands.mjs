// Chat commands: the built-ins and the person's own (chatdeck-data/commands/<id>.json), and the pure parts of using them. No imports: the mod
// (lib/chat.js, lib/cmds.js) and scripts/test-commands.mjs use it; reading and writing the files and running a team command is bin/commandsio.mjs.
//   command: { id, name, description, kind: 'prompt' | 'action' | 'team', text?, action?, argv?, gate?, needs_confirm? }
//   prompt  text goes into the reply box (placeholders {file} {task} {branch} {cwd} are filled where known, the rest stay for you to edit)
//   action  something Chatdeck does itself: 'digest' (While you were away)
//   team    argv runs as a command (placeholders filled); gate: a kind of the task-board gate (push|pr|release|install|rm) that must have been allowed
//           by a decision (team decided "allow install"), else it is refused; needs_confirm: the exact command is shown first
export const KINDS = ['prompt', 'action', 'team']
export const GATES = ['push', 'pr', 'release', 'install', 'rm']
export const BUILTINS = [
  { id: 'verify', name: 'Verify this', description: 'Ask the agent to check its last claim with evidence', kind: 'prompt', text: 'Check your last claim with evidence: run or render it, or read the real output, and show me what you saw. If you could not check it, say so plainly.' },
  { id: 'catchup', name: 'Catch me up', description: 'Where things stand, in a few lines', kind: 'prompt', text: 'Catch me up: what is done, what is in progress, what is blocked or needs me, in a few short lines.' },
  { id: 'digest', name: 'Summarise since I left', description: 'The "While you were away" card', kind: 'action', action: 'digest' },
  { id: 'install', name: 'Install this branch', description: 'team install-dev: test the branch, back up, copy, check, roll back on failure (installs with "allow install" or an active standing install policy covering the branch; without either it only does the dry run and says what is missing)', kind: 'team', gate: 'install', needs_confirm: true, argv: ['team', 'install-dev', '{branch}'] },
  { id: 'release', name: 'Release', description: 'team release: bump, push, PR, checks, squash-merge, tag (needs "allow push", "allow pr", "allow release")', kind: 'team', gate: ['push', 'pr', 'release'], needs_confirm: true, argv: ['team', 'release', '{version}'] },
]
/** The gate kinds a command needs (one or several; all must be allowed). */
export const gatesOf = (c) => (c.gate == null ? [] : Array.isArray(c.gate) ? c.gate : [c.gate])
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/
/** The problem with a command, or null. */
export function validate(c) {
  if (!c || typeof c !== 'object') return 'not a command'
  if (!ID.test(String(c.id || ''))) return 'the id is a-z, 0-9 and -, at most 40'
  if (!String(c.name || '').trim()) return 'it needs a name'
  if (!KINDS.includes(c.kind)) return 'kind is prompt, action or team'
  if (c.kind === 'prompt' && !String(c.text || '').trim()) return 'a prompt needs its text'
  if (c.kind === 'team' && !(Array.isArray(c.argv) && c.argv.length && c.argv.every((x) => typeof x === 'string'))) return 'a team command needs an argv (a list of words)'
  if (c.kind === 'action' && c.action !== 'digest') return 'unknown action'
  if (c.gate != null && !gatesOf(c).every((g) => GATES.includes(g))) return 'gate is one of ' + GATES.join(', ')
  return null
}
/** Built-ins first, then the person's own; a user file with a built-in's id replaces it. Invalid ones are dropped. */
export function merge(user) {
  const mine = (user || []).filter((c) => !validate(c)), ids = new Set(mine.map((c) => c.id))
  return [...BUILTINS.filter((b) => !ids.has(b.id)).map((b) => ({ ...b, builtin: true })), ...mine]
}
/** Ours are typed as /cd-<id> so they never collide with Claude Code's own slash commands. */
export const slashName = (c) => '/cd-' + c.id
export function filterCmds(list, q) {
  const s = String(q || '').toLowerCase().replace(/^\/(cd-?)?/, '')
  return s ? list.filter((c) => c.id.includes(s) || c.name.toLowerCase().includes(s)) : list
}
export const fill = (text, vars = {}) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null && vars[k] !== '' ? String(vars[k]) : m))
export const placeholders = (text) => [...new Set([...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))]
/** A team command's argv with the placeholders filled, and what is still missing. */
export function resolveArgv(c, vars) {
  const argv = c.argv.map((a) => fill(a, vars)), missing = placeholders(argv.join(' '))
  return { argv, missing }
}
/** The exact line shown in the confirm dialog (words with spaces quoted). */
export const commandLine = (argv) => argv.map((a) => (a === '' || /[\s"']/.test(a) ? '"' + a.replace(/\\(?=\\|"|$)|"/g, '\\$&') + '"' : a)).join(' ')
/** The words of a typed line, the way back from commandLine: "..." and '...' hold spaces, \" and \\ inside "..." are a quote and a backslash (any other backslash, as in C:\dir, is itself). null when a quote is not closed. */
export function splitLine(line) {
  const out = []; let word = null, q = ''
  const s = String(line)
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q) {
      if (c === q) q = ''
      else if (q === '"' && c === '\\' && (s[i + 1] === '"' || s[i + 1] === '\\')) word += s[++i]
      else word += c
    } else if (c === '"' || c === "'") { q = c; word ??= '' }
    else if (/\s/.test(c)) { if (word !== null) out.push(word); word = null }
    else word = (word ?? '') + c
  }
  if (q) return null
  if (word !== null) out.push(word)
  return out
}
