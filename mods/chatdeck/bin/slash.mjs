// The list that opens when a message starts with "/" (lib/slash.js draws it): what is in it and what matches. Nothing of node: the mod and the
// tests use it; asking Claude Code which commands there are is bin/slashio.mjs.
//   row: { name: '/…', what, hint?, also?: other names, own?: one of Chatdeck's commands (bin/commands.mjs) }
import { slashName } from './commands.mjs'

/** Works in a conversation's own window only, so Claude Code leaves it out when asked from outside. */
export const WINDOW_ONLY = [{ name: '/rewind', what: 'Go back to an earlier point: the code, the conversation or both', hint: '', also: [] }]
const words = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
/** Claude Code's answer as rows. Its descriptions say where a command comes from, at the end like " (project)" or, for a plugin, at the start: left out. */
export function rowsOf(commands) {
  const rows = (commands || []).filter((c) => c?.name).map((c) => {
    const end = c.descriptionEnding || '', said = String(c.description ?? ''), from = '(' + c.name.split(':')[0] + ') ', d = said.startsWith(from) ? said.slice(from.length) : said
    return { name: '/' + c.name, what: words(end && d.endsWith(end) ? d.slice(0, -end.length) : d).slice(0, 200), hint: words(c.argumentHint).slice(0, 40), also: c.aliases || [] }
  })
  return [...rows, ...WINDOW_ONLY.filter((w) => !rows.some((r) => r.name === w.name))]
}
/** Chatdeck's own commands as rows. */
export const ownRows = (cmds) => cmds.map((c) => ({ name: slashName(c), what: c.name + (c.description ? ': ' + c.description : ''), also: [], own: c }))
/** Whether the text is still the first word of a command being typed: then the list is open. */
export const typing = (text) => /^\/\S*$/.test(text)
/** Whether a message is a command for Claude Code ("/name …"), not a text that happens to start with a path. */
export const isCommand = (text) => /^\/[\w-][\w:.-]*(\s|$)/.test(text)
/** The rows that match, best first: the name starts with it, a part of the name does, it is somewhere in the name. */
export function matching(rows, typed) {
  const q = typed.slice(1).toLowerCase(); if (!q) return rows
  const rank = (r) => { const n = [r.name.slice(1), ...r.also].map((x) => x.toLowerCase()); return n[0].startsWith(q) ? 0 : n.some((x) => x.startsWith(q) || x.split(/[:_-]/).some((p) => p.startsWith(q))) ? 1 : n.some((x) => x.includes(q)) ? 2 : 3 }
  return rows.map((r) => ({ r, k: rank(r) })).filter((x) => x.k < 3).sort((a, b) => a.k - b.k).map((x) => x.r)
}
