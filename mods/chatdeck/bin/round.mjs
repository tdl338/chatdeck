// Item 8 (A34): `team round "<topic>"`: the data for an improvement round gathered into a spec, then the numbered pick filed as ONE team ask
// with multi-select; the picked numbers become board tasks linked to the request (done in `team answer`, so it cannot be skipped).
// This file is the pure part: the data text, the options, reading a pick. team.mjs does the files, the question and the tasks.
import { createHash } from 'node:crypto'
import { waitingRows } from './whywait.mjs'

const DAY = 86400000
/** The file name of a topic. Where letters are left out (another alphabet, a long topic), a short mark of the whole topic keeps two rounds apart. */
export const roundSlug = (topic) => {
  const text = String(topic || '').trim().toLowerCase(), all = text.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''), cut = all.slice(0, 40).replace(/-+$/, '')
  return (cut || 'round') + (cut !== all || /[^\x00-\x7f]/.test(text.replace(/[^\p{L}\p{N}]/gu, '')) ? '-' + createHash('sha1').update(text).digest('hex').slice(0, 6) : '')
}

/** Markdown of what the team already knows, for the lead to read before it proposes items. d = { now, tasks, roster, requests, questions, held, usage } */
export function gatherRound(topic, d) {
  const now = d.now ?? Date.now(), tasks = d.tasks || [], L = ['# Round: ' + topic, '', 'Gathered ' + new Date(now).toISOString().slice(0, 16) + 'Z from the board, requests, questions and usage. Read it, then file the pick: team round "' + topic + '" --items "<title>|<title>|..." [--recommend 1,3] [--request A<n>]', '']
  const by = {}; for (const t of tasks) by[t.status] = (by[t.status] || 0) + 1
  L.push('## Board', Object.keys(by).length ? Object.entries(by).map(([k, v]) => v + ' ' + k).join(', ') : 'empty')
  const stale = tasks.filter((t) => t.status === 'doing' && t.updated && now - Date.parse(t.updated) > DAY)
  if (stale.length) L.push('', 'Doing for over a day without an update:', ...stale.map((t) => '- ' + t.id + ' ' + t.title + (t.owner ? ' (' + t.owner + ')' : '')))
  const blocked = tasks.filter((t) => t.status === 'blocked')
  if (blocked.length) L.push('', 'Blocked:', ...blocked.map((t) => '- ' + t.id + ' ' + t.title))
  const recent = tasks.filter((t) => t.status === 'done' && t.updated && now - Date.parse(t.updated) <= 7 * DAY)
  L.push('', '## Done in the last 7 days', recent.length ? recent.length + ': ' + recent.slice(-12).map((t) => t.id + ' ' + t.title).join('; ') : 'none')
  const rows = waitingRows({ now, roster: d.roster || [], requests: d.requests || [], questions: d.questions || [], tasks, held: d.held || [], log: [] })
  L.push('', '## Waiting', rows.length ? rows.map((r) => '- [' + r.kind + '] ' + r.who + ' → ' + r.on + (r.id ? ' (' + r.id + ')' : '') + ': ' + r.text).join('\n') : 'nothing')
  if (d.usage) L.push('', '## Usage', 'advice: ' + d.usage.advice + (d.usage.why ? ' (' + String(d.usage.why).slice(0, 160) + ')' : ''))
  return L.join('\n') + '\n'
}

/** items: [{ n, title, brief? }] from "title|title" or "title :: brief|..." */
export function parseItems(text) {
  return String(text || '').split('|').map((s) => s.trim()).filter(Boolean).map((s, i) => { const [title, ...b] = s.split('::'); return { n: i + 1, title: title.trim(), ...(b.length ? { brief: b.join('::').trim() } : {}) } })
}
export const optionsOf = (items) => items.map((x) => x.n + '. ' + x.title)
export const pickSection = (items) => '\n## Pick\n\n' + items.map((x) => x.n + '. ' + x.title + (x.brief ? ' — ' + x.brief : '')).join('\n') + '\n'

/** An answer in the person's own words ("later, ask me tomorrow") rather than a mistyped pick ("1,7"): it has a word, and either no number or two words in a row. */
export const inOwnWords = (text) => /\p{L}{2,}/u.test(text) && (!/\d/.test(text) || /\p{L}+\s+\p{L}+/u.test(text))
/** An answer to a multi-select: "1,3", "1 3", "2. Title", the option text, "all", "none" -> { picks: [n], error? }. Nothing is guessed: a token that matches no option is an error. */
export function parsePicks(answer, options) {
  const text = String(answer || '').trim(), n = options.length
  if (!text) return { picks: [], error: 'say which: numbers like 1,3 (or all, or none)' }
  if (/^(none|nothing|no|0)$/i.test(text)) return { picks: [] }
  if (/^all$/i.test(text)) return { picks: options.map((_, i) => i + 1) }
  const picks = new Set(), bad = []
  const whole = options.findIndex((o) => o.toLowerCase() === text.toLowerCase())
  const tokens = whole >= 0 ? [String(whole + 1)] : text.split(/[,;+\n]+|\s+(?=\d)/).map((s) => s.trim()).filter(Boolean)
  for (const tok of tokens) {
    const num = /^(\d+)\.?$/.exec(tok), byText = options.findIndex((o) => o.toLowerCase() === tok.toLowerCase())
    // T218: a range such as "1-6" (a checklist's recommended picks); a whole option label is matched first, above.
    const range = byText < 0 && /^(\d+)\s*[-–]\s*(\d+)$/.exec(tok)
    if (range && +range[1] >= 1 && +range[2] <= n && +range[1] <= +range[2]) { for (let k = +range[1]; k <= +range[2]; k++) picks.add(k); continue }
    if (num && +num[1] >= 1 && +num[1] <= n) picks.add(+num[1])
    else if (byText >= 0) picks.add(byText + 1)
    else bad.push(tok)
  }
  if (bad.length) return { picks: [], error: 'not an option: ' + bad.join(', ') + '. Options are 1 to ' + n }
  return { picks: [...picks].sort((a, b) => a - b) }
}
