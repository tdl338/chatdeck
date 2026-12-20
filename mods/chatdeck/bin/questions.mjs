// T108: questions meant for the person must go through team ask, not sit in prose. This finds the CLEAR signals only, never every "?":
//   (1) a section headed "Open questions" / "Questions for the person|you|user" (or **bold** or "Questions:" on its own line) with something under it, and
//   (2) a line ending in "?" that is addressed to the person ("do you want", "should we", "your call", "Q1:", "Question:") .
// A question counts as filed when one of `filed` (the question texts the member already put to team ask) shares most of its words.

const HEAD = /^\s*(?:#{1,6}\s*|\*\*|__)?\s*(open questions?|questions? (?:for|to) (?:the )?(?:person|user|you|human|owner)|questions? for [a-z]+|unresolved questions?|questions? for review)\s*(?::|\*\*|__)*\s*$/i
const ANY_HEAD = /^\s*(#{1,6}\s+\S|\*\*[^*]+\*\*\s*:?\s*$)/
const NONE = /^\s*(?:[-*]\s*)?(none|n\/a|nothing|no open questions?|no questions?)\b[.!]?\s*$/i
const ADDRESSED = /\b(do you|did you|would you|are you|will you|can you|could you|should we|should i|shall we|shall i|want me to|do we want|is it ok|is that ok|ok to|your call|your preference|which (?:do|would) you|what do you)\b/i
const LABELLED = /^\s*(?:[-*]\s*)?(?:\*\*)?(?:q\d*|question|for the person|to the person|for you)(?:\*\*)?\s*[:.)]/i

const clean = (s) => String(s).replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').replace(/[*_`]/g, '').trim()
const words = (s) => new Set(String(s).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2))

/** The clear question signals in `text`: [{line, why}] with why 'section' or 'addressed'. Fenced code blocks are skipped. */
export function questionSignals(text) {
  const out = [], seen = new Set()
  const add = (line, why) => { const k = clean(line).toLowerCase(); if (k && !seen.has(k)) { seen.add(k); out.push({ line: clean(line).slice(0, 220), why }) } }
  let fence = false, inSection = false
  for (const raw of String(text || '').split('\n')) {
    if (/^\s*(```|~~~)/.test(raw)) { fence = !fence; continue }
    if (fence) continue
    if (HEAD.test(raw)) { inSection = true; continue }
    if (inSection && ANY_HEAD.test(raw)) inSection = false
    if (inSection) {
      if (!raw.trim() || NONE.test(raw)) { if (NONE.test(raw)) inSection = false; continue }
      add(raw, 'section'); continue
    }
    if (/\?\s*(?:\*\*|__|\)|"|')?\s*$/.test(raw) && (ADDRESSED.test(raw) || LABELLED.test(raw))) add(raw, 'addressed')
  }
  return out
}

/** True when `line` shares at least half of the larger word set with one of the `filed` question texts. */
export function isFiled(line, filed) {
  const a = words(line); if (!a.size) return true
  return filed.some((f) => { const b = words(f); if (!b.size) return false; let n = 0; for (const w of a) if (b.has(w)) n++; return n / Math.max(a.size, b.size) >= 0.5 })
}

/** The signals in `texts` ({from, text}) that none of `filed` covers. */
export function unfiledQuestions(texts, filed = []) {
  const res = []
  for (const t of texts) for (const s of questionSignals(t.text)) if (!isFiled(s.line, filed)) res.push({ ...s, from: t.from })
  return res
}

/** T218: a structured question (team ask --style card|checklist). The asker picks the style; the layout is fed by these fields, not one block of text.
 * card: one choice, 2-4 options side by side, each saying what happens. checklist: pick any, 3-12 items, one line each.
 * Returns { style, headline, why, options, notes, multi, chose } or { error }: an ask that does not fit its style is refused, with the length. */
export const ASK_LIMITS = { headline: 80, why: 200, details: 4000, card: { min: 2, max: 4, label: 40, note: 100 }, checklist: { min: 3, max: 12, label: 70, note: 80 } }
// T223: every new team ask is shaped. Without --style the style follows the answer (one choice: card; --multi: checklist), the question is the
// headline (refused over 80 characters), plain --options "a|b" become the options and saying what each does is optional.
export function shapeAsk({ style, headline, why, options = [], multi = false, headlineGiven = true }) {
  const L = ASK_LIMITS, bad = [], auto = !style
  const s = style ? String(style).toLowerCase() : multi ? 'checklist' : 'card'
  if (!['card', 'checklist'].includes(s)) return { error: '--style is card (one choice, 2-4 options that each say what happens) or checklist (pick any of 3-12 one-line items); not "' + style + '"' }
  const h = String(headline || '').trim(), w = String(why || '').trim()
  if (!h) bad.push('a headline (--headline "<at most ' + L.headline + ' characters>")')
  else if (h.length > L.headline && !headlineGiven) bad.push('the question is ' + h.length + ' characters; a headline is at most ' + L.headline + '. Give a short --headline "<the question in at most ' + L.headline + '>" and put the rest in --why "<at most ' + L.why + '>" (or after the headline, kept under the fold)')
  else if (h.length > L.headline) bad.push('the headline is ' + h.length + ' characters; at most ' + L.headline + '. Put the rest in --why or --details <file>')
  if (w.length > L.why) bad.push('--why is ' + w.length + ' characters; at most ' + L.why + '. Put the rest in --details <file>')
  const split = options.map((o) => { const i = String(o).indexOf('::'); return i < 0 ? [String(o).trim(), ''] : [String(o).slice(0, i).trim(), String(o).slice(i + 2).trim()] }).filter(([l]) => l)
  const lim = auto && s === 'checklist' ? { ...L.checklist, min: 2 } : L[s], name = s === 'card' ? 'option' : 'item'
  if (s === 'card' && multi) bad.push('a card is one choice; for picks use --style checklist')
  if (split.length < lim.min || split.length > lim.max) bad.push('a ' + s + ' has ' + lim.min + '-' + lim.max + ' ' + name + 's; this has ' + split.length + (s === 'card' && split.length > lim.max ? ' (more choices: --style checklist --multi, or cut some)' : ''))
  split.forEach(([l, n], i) => {
    if (l.length > lim.label) bad.push(name + ' ' + (i + 1) + ' label is ' + l.length + ' characters; at most ' + lim.label)
    if (n.length > lim.note) bad.push(name + ' ' + (i + 1) + ' note is ' + n.length + ' characters; at most ' + lim.note)
  })
  const mute = split.map(([, n], i) => (n ? 0 : i + 1)).filter(Boolean)
  if (s === 'card' && mute.length && !auto) bad.push('option' + (mute.length > 1 ? 's ' : ' ') + mute.join(', ') + ' do' + (mute.length > 1 ? '' : 'es') + ' not say what happens: --option "' + split[mute[0] - 1][0] + ' :: <what happens>"')
  const labels = split.map(([l]) => l.toLowerCase()); if (new Set(labels).size !== labels.length) bad.push('two ' + name + 's have the same label')
  if (bad.length) return { error: 'the question does not fit a ' + s + ': ' + bad.join('; ') }
  return { style: s, headline: h, why: w, options: split.map(([l]) => l), notes: split.map(([, n]) => n), multi: s === 'checklist', chose: style ? 'asker' : 'from --multi' }
}
