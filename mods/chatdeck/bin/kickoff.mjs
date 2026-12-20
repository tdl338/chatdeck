// A33 item 3: the scope round by kind of team. `team kickoff <kind>` files these as one round of team ask; the lead gives its own default per item
// (--set <item>="<default>"), drawn from what it read. The person can change the shipped sets in chatdeck-data/kickoff.json ({ "<kind>": [items] }).
// An item: { key, q, options?, default, reversible? } (options: the default and "Something else (say)" when left out).
import { join } from 'node:path'
import { readJson } from './teamkit.mjs'

const COMMON = [
  { key: 'goal', q: 'Goal, as I understood it', default: 'As stated in the team goal' },
  { key: 'scope', q: 'In scope', default: 'Only what the goal names' },
  { key: 'out', q: 'Out of scope', default: 'Anything the goal does not name' },
  { key: 'constraints', q: 'Constraints (time, cost, what must not change)', default: 'No changes outside the named folders; no cost limits beyond the usual' },
  { key: 'sources', q: 'Sources and access (accounts, MCP servers, files we may read)', default: 'Only the files and folders the goal names' },
  { key: 'done', q: 'Deliverable and what "done" means', default: 'A short report in the team specs' },
]
const pick = (...keys) => COMMON.filter((x) => keys.includes(x.key))
export const KICKOFF = {
  investigate: [...COMMON, { key: 'evidence', q: 'What counts as found (evidence bar)', default: 'A cause shown by a reproduced failure or a log line' }],
  audit: [...COMMON,
    { key: 'keep', q: 'Keep or skip sensitive material (PHI, attachments, personal data)', options: ['Skip: list it, never open or copy it', 'Keep: read it where it is'], default: 'Skip: list it, never open or copy it', reversible: false },
    { key: 'download', q: 'Downloads: may the team download files or attachments? (refused until you allow it)', options: ['No downloads', 'Allow downloads'], default: 'No downloads', reversible: false }],
  build: [...COMMON, { key: 'ship', q: 'Where it ends (a branch for review, an install, a release)', options: ['A branch for review', 'Install it locally', 'Release it'], default: 'A branch for review' }],
  design: [...pick('goal', 'scope', 'out', 'constraints', 'done'), { key: 'brand', q: 'Branding and format', default: 'Plain styling, no company branding' }, { key: 'concepts', q: 'How many concepts first', options: ['4 concepts, then combine', '1 direction'], default: '4 concepts, then combine' }],
  tickets: [...pick('goal', 'scope', 'out', 'sources', 'done'), { key: 'tracker', q: 'Which tracker and project, and which fields to fill', default: 'The project the goal names; title, description, owner' }],
}
export const ALIASES = { scan: 'audit', investigation: 'investigate', artifact: 'design', ticket: 'tickets' }
export const kindOf = (k) => { const x = String(k || '').toLowerCase(); return ALIASES[x] || x }
/** The item list for a kind: the person's own set (chatdeck-data/kickoff.json) when there is one, else the shipped one; null for an unknown kind. */
export function itemsFor(home, kind) {
  const k = kindOf(kind), own = readJson(join(home, 'chatdeck-data', 'kickoff.json'), {})
  const items = (own && Array.isArray(own[k]) && own[k].length ? own[k] : KICKOFF[k]) || null
  return items && items.map((x) => ({ reversible: true, ...x }))
}
export const kinds = (home) => [...new Set([...Object.keys(KICKOFF), ...Object.keys(readJson(join(home, 'chatdeck-data', 'kickoff.json'), {}) || {})])]
/** The questions to file: [{ key, q, options, default, reversible }], with the lead's defaults (sets: { key: text }) put in. */
export function roundFor(home, kind, sets = {}) {
  const items = itemsFor(home, kind); if (!items) return null
  return items.map((x) => {
    const def = sets[x.key] != null ? String(sets[x.key]) : x.default
    const options = x.options && x.options.length ? (x.options.includes(def) ? x.options : [def, ...x.options]) : [def, 'Something else (say)']
    return { key: x.key, q: x.q, options, default: def, reversible: x.reversible !== false }
  })
}
