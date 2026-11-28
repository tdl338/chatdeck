// Jev client shared by the Chatdeck scripts (same API and rules as the Frugal plugin).
export const JEV_URL = 'https://api.typesafe.ai/v1/systemone'
export const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']
export const EFFORT_RUBRIC = [
  'Trivial or mechanical: a quick question, a rename, a one-line fix, running a command, formatting, small lookups.',
  'Routine coding: a contained feature or fix in known code, a straightforward explanation, simple refactors.',
  'Non-trivial work: multi-file changes, unfamiliar code, debugging with unclear cause, careful reviews.',
  'Hard problems: subtle bugs (concurrency, state, security), architecture or design decisions, tricky algorithms, advanced math.',
  'Exceptionally hard or high-stakes: deep multi-step reasoning, critical correctness, the person stresses thoroughness.',
]
export const MODEL_CRITERIA = {
  haiku: 'Read-only exploration, searching or summarizing files, simple lookups, mechanical edits following a clear spec.',
  sonnet: 'Ordinary implementation, writing tests, moderate refactors, routine debugging with a clear lead.',
  opus: 'Hard reasoning: architecture, subtle bugs, security-sensitive or correctness-critical work, ambiguous specs.',
}
export const MIN_P = 0.6
export const MIN_CONF = 0.5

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

export function readChoice(a, criteria) {
  const choice = a && a.choice
  if (!choice || !(choice in criteria)) return { fail: 'no answer' }
  const p = (a.probabilities && a.probabilities[choice]) ?? a.confidence ?? 0
  if (p < MIN_P) return { fail: 'unsure (' + p.toFixed(2) + ')', choice, p }
  return { choice, p }
}

export function readScore(a) {
  if (!a || typeof a.score !== 'number' || typeof a.confidence !== 'number') return { fail: 'no answer' }
  if (a.confidence < MIN_CONF) return { fail: 'unsure (' + a.score.toFixed(2) + ', conf ' + a.confidence.toFixed(2) + ')' }
  return { effort: LEVELS[Math.min(4, Math.max(0, Math.round(a.score)))], score: a.score, confidence: a.confidence }
}
