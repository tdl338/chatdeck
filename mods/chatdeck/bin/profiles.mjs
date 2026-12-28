// Profiles: how a Night Shift runs, in a named set that fits any project (specs/reset-shift.md, section 4). Pure: the window (lib/nightprofiles.js) and
// the helper (nightdesk.mjs) both use it. What a project may run and what to leave alone is never in here: that belongs to the project.
//   { id, name, workers, minutes, week, five, internet, notes, speakUp }   week and five: percent of the limit; five and speakUp: null for none
import { duration } from './looks.mjs'
export const LIMITS = { workers: [1, 4], minutes: [10, 480], week: [1, 50], five: [10, 100], speakUp: [50, 90] }
/** Those limits in words: "1 to 4". */
export const span = (k) => (k === 'minutes' ? LIMITS.minutes[0] + ' minutes to ' + LIMITS.minutes[1] / 60 + ' hours' : LIMITS[k].join(' to '))
/** Under every start form: what a team can never do. */
export const ALWAYS_OFF = 'Always off: sending anything to GitHub, installing packages, deploying, and touching passwords. Leave the computer on, plugged in and awake.'
/** The most tasks on a Reset List. */
export const MAX_TASKS = 5
/** After the 5-hour limit resets, a notice comes and a waiting shift starts this much later. */
export const NOTICE = 5 * 60000, startAfter = (resets) => resets + NOTICE
export const FIRST_PROFILES = [
  { id: 'overnight', name: 'Overnight', workers: 2, minutes: 480, week: 15, five: null, internet: true, notes: '', speakUp: 80 },
  { id: 'after-reset', name: 'After reset', workers: 2, minutes: 180, week: 15, five: 50, internet: true, notes: '', speakUp: 80 },
  { id: 'light', name: 'Light', workers: 1, minutes: 60, week: 5, five: 25, internet: true, notes: '', speakUp: 80 },
]
/** Minutes from "3", "1.5", "3 h", "1 h 30 min" or "45 min" (a number by itself is hours); null when it can't be read. */
export function minutesOf(text) {
  const x = String(text ?? '').trim().toLowerCase().replace(',', '.'); let m
  if ((m = /^(\d+(?:\.\d+)?)\s*(?:h|hrs?|hours?)?$/.exec(x))) return Math.round(Number(m[1]) * 60)
  if ((m = /^(?:(\d+)\s*(?:h|hrs?|hours?)\s*)?(\d+)\s*(?:m|mins?|minutes?)$/.exec(x))) return Number(m[1] || 0) * 60 + Number(m[2])
  return null
}
/** A whole percent from "15" or "15%"; null when empty; NaN when it can't be read. */
export const percentOf = (text) => { const x = String(text ?? '').trim(); return x === '' ? null : /^\d{1,3}\s*%?$/.test(x) ? parseInt(x, 10) : NaN }
/** What is wrong with a profile, in words for the person, or null. */
export function profileTrouble(p, others = []) {
  const out = (v, [lo, hi]) => !Number.isInteger(v) || v < lo || v > hi, name = String(p?.name ?? '').trim()
  if (!name) return 'Give the profile a name.'
  if (name.length > 40) return 'That name is too long. Use at most 40 letters.'
  if (others.some((o) => o.id !== p.id && o.name.trim().toLowerCase() === name.toLowerCase())) return 'There is already a profile called ' + name + '.'
  if (out(p.workers, LIMITS.workers)) return 'Choose ' + span('workers') + ' workers.'
  if (out(p.minutes, LIMITS.minutes)) return 'Write the longest time as ' + span('minutes') + ', like 3 h or 45 min.'
  if (out(p.week, LIMITS.week)) return 'Write ' + span('week') + ' for the weekly limit.'
  if (p.five != null && out(p.five, LIMITS.five)) return 'Write ' + span('five') + ' for the 5-hour limit, or leave it empty.'
  if (p.speakUp != null && out(p.speakUp, LIMITS.speakUp)) return 'Chatdeck can speak up at ' + span('speakUp') + '%, or never.'
  return null
}
/** Only the known fields, tidied. */
export const cleanProfile = (p) => ({ id: String(p.id ?? ''), name: String(p.name ?? '').trim(), workers: p.workers, minutes: p.minutes, week: p.week, five: p.five ?? null, internet: p.internet !== false, notes: String(p.notes ?? '').trim(), speakUp: p.speakUp ?? null })
/** The first free name: "Light copy", "Light copy 2". */
export function freeName(name, list) { const has = (x) => list.some((p) => p.name.trim().toLowerCase() === x.toLowerCase()), base = name.slice(0, 32).trim(); let x = base; for (let i = 2; has(x); i++) x = base + ' ' + i; return x }
/** A profile in one line. */
export const profileLine = (p) => [p.workers + (p.workers === 1 ? ' worker' : ' workers'), 'up to ' + duration(p.minutes), p.week + '% of the weekly limit', p.five != null ? p.five + '% of the 5-hour limit' : null, p.internet ? null : 'no internet', p.notes ? 'with notes' : null].filter(Boolean).join(' · ')
