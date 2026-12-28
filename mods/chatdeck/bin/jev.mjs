// Jev client shared by the Chatdeck scripts (same API and rules as the Frugal plugin).
export const JEV_URL = 'https://api.typesafe.ai/v1/systemone'
export const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']
// Mechanical work: the steps are known and only have to be carried out. Smaller model, lowest effort. Ambiguous work (unclear cause, a design choice, a spec that
// has to be interpreted) is the opposite: the larger model. When unsure which it is, the smaller model for mechanical work and the larger for ambiguous.
export const MECHANICAL_WORK = 'running a named script or command, re-running tests, changelog or version edits, installing or verifying, renames, formatting'
export const UNSURE_RULE = 'When unsure: prefer the smaller model for mechanical work and the larger for ambiguous work.'
export const EFFORT_RUBRIC = [
  'Trivial or mechanical (the lowest level): ' + MECHANICAL_WORK + '; a quick question, a one-line fix, small lookups.',
  'Routine coding: a contained feature or fix in known code, a straightforward explanation, simple refactors.',
  'Non-trivial work: multi-file changes, unfamiliar code, debugging with unclear cause, careful reviews.',
  'Hard problems: subtle bugs (concurrency, state, security), architecture or design decisions, tricky algorithms, advanced math.',
  'Exceptionally hard or high-stakes: deep multi-step reasoning, critical correctness, the person stresses thoroughness.',
]
export const MODEL_CRITERIA = {
  haiku: 'Mechanical work with known steps: ' + MECHANICAL_WORK + '; read-only exploration, searching or summarizing files, simple lookups, edits that follow a clear spec.',
  sonnet: 'Ordinary implementation, writing tests, moderate refactors, routine debugging with a clear lead.',
  opus: 'Hard reasoning: architecture, subtle bugs, security-sensitive or correctness-critical work, ambiguous specs.',
}
export const MIN_P = 0.6
/** Does this task text read as mechanical work (see MECHANICAL_WORK)? Narrow on purpose, because it changes the model when Jev is off or unsure: the task LEADS with a mechanical
 *  verb, is short, and has no word that asks for judgement or code changes (fix, implement, add, handle ...). Anything else is not mechanical, and gets the role default. */
export function looksMechanical(text) {
  const t = String(text || '').trim()
  if (!t || t.length > 200) return false
  if (/\b(why|investigate|diagnos\w*|debug\w*|figure out|design\w*|architect\w*|decide|refactor\w*|trade-?offs?|root cause|security|race condition|redesign|explore|options|propose|review|fix(es|ed)?|implement\w*|add(s|ed)?|writ(e|es|ing)|bug(s)?|fail(s|ed|ing|ure|ures)?|handl\w+|support\w*|improv\w*|change|update|make|build|create|flak\w*|broken)\b|\?/i.test(t.replace(/\badd (a |the )?(changelog|version)[^.]*$/i, ''))) return false
  return /^(please\s+)?(re-?run|run|bump|rename|format|re-?install|install|verify|lint|prettier|team\s+(check|verify|install-dev))\b/i.test(t) || /^(the )?(changelog|version) (edit|line|bump)\b/i.test(t)
}
const FALLBACK = { lead: 'opus', implementer: 'sonnet', tester: 'haiku', writer: 'haiku', reviewer: 'sonnet', helper: 'haiku' }
const DEF_EFFORT = { lead: 'high', reviewer: 'high', helper: 'low' }
// Mechanical work (running a named script, re-running tests, changelog or version edits, install or verify, renames, formatting) goes to haiku at low effort by default; a lead and a reviewer never.
export const byRole = (role, why, task) => (task && role !== 'lead' && role !== 'reviewer' && looksMechanical(task)) ? { model: 'haiku', effort: 'low', why: why + '; reads as mechanical work: haiku, low effort', p: null, by: 'default' } : { model: FALLBACK[role] || 'sonnet', effort: DEF_EFFORT[role] || 'medium', why, p: null, by: 'default' }
/** Warnings for `team jev stats`: a model whose picks were reworked (rejected or blocked) in more than `threshold` of at least `min` finished-or-reworked tasks. */
export const REWORK_WARN = 0.25, REWORK_MIN = 5
export function reworkWarnings(S, { threshold = REWORK_WARN, min = REWORK_MIN } = {}) {
  const out = []
  for (const [k, o] of Object.entries((S && S.outcomes) || {})) {
    if (k === 'reuse' || k === '?') continue
    const n = o.done + o.rejected + o.blocked, re = o.rejected + o.blocked // tasks still open or without a task say nothing yet
    if (n < min || re / n <= threshold) continue
    const pct = Math.round(100 * re / n)
    out.push({ model: k, rework_pct: pct, tasks: n, text: k + ': ' + pct + '% of ' + n + ' tasks were sent back or blocked (over ' + Math.round(100 * threshold) + '%)' + (k === 'haiku' ? '. Mechanical work only on haiku: give it ambiguous or multi-file work on sonnet, and check what it was given' : k === 'sonnet' ? '. Check whether ambiguous work is going to sonnet that needs opus' : '. Check the task descriptions, not only the model') })
  }
  return out
}
export const MIN_CONF = 0.5
// A choice just under MIN_P still counts when it is the clear favourite: at least SOFT_MIN_P and SOFT_LEAD ahead of the runner-up (0.54 to 0.56 was seen).
export const SOFT_MIN_P = 0.45
export const SOFT_LEAD = 0.15
// A score this close to .5 is a coin flip: it rounds down (the cheaper level) unless Jev is confident.
export const HALF_BAND = 0.06
export const HALF_CONF = 0.8

/** Jev is used only with a key, and can be turned off with CHATDECK_JEV=off. Without it everything still works, on defaults. */
export function jevOn() {
  return Boolean(process.env.TYPESAFE_API_KEY) && !/^(0|off|false|no)$/i.test(process.env.CHATDECK_JEV || '')
}

/** One Jev request; resolves { answers } or { fail }. Never throws. */
export async function ask(state, questions, { timeoutMs = 4000, model = 'jev-latest' } = {}) {
  const key = process.env.TYPESAFE_API_KEY
  if (!jevOn()) return { fail: 'off' }
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const res = await fetch(JEV_URL, {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, state, questions }),
    })
    if (!res.ok) return { fail: 'HTTP ' + res.status }
    const body = await res.json()
    return body.answers ? { answers: body.answers, usage: body.usage } : { fail: 'no answer' }
  } catch (e) {
    return { fail: e.name === 'AbortError' ? 'timeout' : 'network error: ' + String(e.message || e).slice(0, 120) }
  } finally { clearTimeout(timer) }
}

export function readChoice(a, criteria, { soft = false } = {}) {
  const choice = a && a.choice
  if (!choice || !(choice in criteria)) return { fail: 'no answer' }
  const probs = a.probabilities || {}
  const p = probs[choice] ?? a.confidence ?? 0
  if (p >= MIN_P) return { choice, p }
  if (soft) { // just under the bar: the favourite wins when it clearly leads the others, instead of the role default
    const rest = Object.entries(probs).filter(([k]) => k !== choice && k in criteria).map(([, v]) => v)
    const runnerUp = rest.length ? Math.max(...rest) : 0
    if (p >= SOFT_MIN_P && rest.length && p - runnerUp >= SOFT_LEAD) return { choice, p, soft: true }
  }
  return { fail: 'unsure (' + p.toFixed(2) + ')', choice, p }
}

/** Score to level. Round to nearest; within HALF_BAND of x.5 (where 1.48 and 1.52 used to land on different levels) round down unless confidence is high. */
export function scoreLevel(score, confidence) {
  const f = score - Math.floor(score)
  const idx = Math.abs(f - 0.5) <= HALF_BAND ? (confidence >= HALF_CONF ? Math.ceil(score - HALF_BAND) : Math.floor(score)) : Math.round(score)
  return Math.min(4, Math.max(0, idx))
}
export function readScore(a) {
  if (!a || typeof a.score !== 'number' || typeof a.confidence !== 'number') return { fail: 'no answer' }
  if (a.confidence < MIN_CONF) return { fail: 'unsure (' + a.score.toFixed(2) + ', conf ' + a.confidence.toFixed(2) + ')' }
  return { effort: LEVELS[scoreLevel(a.score, a.confidence)], score: a.score, confidence: a.confidence }
}

// What an idle member would carry into a new task (the reuse question): a conversation this big is slow and costly to keep.
// Large and stale: by real tokens (the member's status JSON, T212) when known, else by the transcript size; many turns count either way.
export const LARGE_CONTEXT_KB = 4096, LARGE_CONTEXT_TURNS = 80, LARGE_CONTEXT_TOKENS = 150000
export const largeContext = (c) => Boolean(c) && ((c.tokens != null ? c.tokens >= LARGE_CONTEXT_TOKENS : c.kb >= LARGE_CONTEXT_KB) || (c.turns != null && c.turns >= LARGE_CONTEXT_TURNS))
/** How many of these files (repo-relative paths) the task text names, by path or by file name. */
export function taskOverlap(files, text) {
  // "@lib/log.js" is how a file is mentioned to Claude Code; a.js/b.js and a.js+b.js are two files.
  const t = String(text || '').replace(/\\/g, '/').replace(/(^|[\s(,"'`])@(?=[\w./])/g, '$1').replace(/(^|\s)\.{3}\//g, '$1').replace(/(\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|swift|css|scss|html|vue|svelte|md|json|ya?ml)[/+]|\.(?:cc?|cpp|h|hpp|kt|php|cs|sh|toml|txt)\/(?=[\w-]+\.(?:cc?|cpp|h|hpp|kt|php|cs|sh|toml|txt)\b)|\.[a-z]{1,4}\+)(?=[\w-]+\.[a-z]{1,4}\b)/gi, (m) => m.slice(0, -1) + ' ')
  return files.filter((f) => { // the name as a word of its own (not log.mjs in changelog.mjs), and a path written before it must be this file's
    const name = f.split('/').pop().replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
    for (const m of t.matchAll(new RegExp('(?<![\\p{L}\\p{N}_./@~+-])((?:[\\p{L}\\p{N}_.@~+-]*/)*)' + name + '(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}_])', 'gu'))) { const said = m[0].replace(/^(?:\.{0,2}\/)+/, ''); if (said === f || f.endsWith('/' + said) || said.endsWith('/' + f)) return true }
    return t.includes(f) && f.includes('/') && new RegExp('(?<![\\p{L}\\p{N}_.-])' + f.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}_])', 'u').test(t) // a folder name with other signs in it
  }).length
}

/** B10 (d): closed members whose files the new task names, best first. ended: endedOf(); filesOf(name) -> repo-relative files or null; kbOf(name) -> context KB or null.
 * Score = files named, less a resume cost: a member whose conversation is large and stale is slower and dearer to bring back (B10 b). Only live-resumable ones (a session id, not resumed yet). */
export function resumeOffers(ended, text, filesOf, kbOf = () => null) {
  const out = []
  for (const e of Object.values(ended || {})) {
    if (!e || !e.session || e.resumedAt || e.life === 'short' || e.role === 'lead') continue
    const files = filesOf(e.name); if (!files || !files.length) continue
    const ov = taskOverlap(files, text); if (!ov) continue
    const kb = kbOf(e.name), heavy = kb != null && kb >= LARGE_CONTEXT_KB
    out.push({ name: e.name, overlap: ov, kb, heavy, score: ov - (heavy ? 1 : 0), why: e.why || null })
  }
  return out.sort((a, b) => b.score - a.score || b.overlap - a.overlap).filter((o) => o.score > 0)
}
/** B10 (e): idle closes that were resumed within `hours` (a regret). From the log: a stop "closed (idle close)" followed by a resume of the same member. */
export function regretOf(log, hours = 4) {
  const closes = {}; let n = 0, regret = 0
  for (const e of log) {
    if (e.kind === 'stop' && /closed \(idle close\)/.test(e.text || '')) { n++; closes[e.to] = Date.parse(e.t || '') || null }
    else if (e.kind === 'resume' && closes[e.to] !== undefined) {
      const t = Date.parse(e.t || '')
      if (closes[e.to] && t && t - closes[e.to] <= hours * 3600000) regret++
      delete closes[e.to]
    }
  }
  return { closed: n, regretted: regret, hours, rate: n ? regret / n : null }
}

/** How a pick turned out, from the board task's history since it was given (start or reuse): rejected, blocked, done (first time) or open. */
export function outcomeOf(task) {
  if (!task) return 'unknown'
  const h = task.history || []
  let from = 0; for (let i = 0; i < h.length; i++) if (/^given to /.test(h[i].what)) from = i
  const after = h.slice(from)
  if (after.some((x) => /^sent back/.test(x.what))) return 'rejected'
  if (after.some((x) => /^moved to blocked/.test(x.what))) return 'blocked'
  return task.status === 'done' ? 'done' : 'open'
}
/** Counts for `team jev stats` from the team's log (start and reuse entries) and board tasks. */
export function statsOf(log, tasks) {
  const byId = new Map((tasks || []).map((t) => [t.id, t]))
  const picks = log.filter((e) => e.kind === 'start' || e.kind === 'reuse')
  const tally = (key) => { const m = {}; for (const e of picks) { const k = key(e); if (k != null) m[k] = (m[k] || 0) + 1 } return m }
  const starts = picks.filter((e) => e.kind === 'start' && !(e.route && /^set by you/.test(e.route.why || '')))
  const fell = (e) => e.route && (e.route.p == null || e.route.by === 'default') // the model pick fell back to the role default
  const outcomes = {}
  for (const e of picks) {
    const o = e.task ? outcomeOf(byId.get(e.task)) : 'unknown', k = e.kind === 'reuse' ? 'reuse' : (e.model || '?')
    const r = outcomes[k] || (outcomes[k] = { done: 0, rejected: 0, blocked: 0, open: 0, unknown: 0 }); r[o]++
  }
  return {
    picks: picks.length, started: picks.filter((e) => e.kind === 'start').length, reused: picks.filter((e) => e.kind === 'reuse').length,
    by_model: tally((e) => e.kind === 'start' ? e.model : null), by_effort: tally((e) => e.kind === 'start' ? e.effort : null),
    jev_picks: starts.length, fallbacks: starts.filter(fell).length, low_confidence: starts.filter((e) => /unsure/.test((e.route || {}).why || '')).length,
    soft: starts.filter((e) => (e.route || {}).soft).length, outcomes, idle_close: regretOf(log),
  }
}
