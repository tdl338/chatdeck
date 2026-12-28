// Gives an answer from the phone page to a team (specs/phone-page.md). It goes in the way an answer in
// Coordination does, with `team answer`, which refuses a permission, unless the phone may do everything and the person slid to confirm it. What was sent is written down first.
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { deskOnly } from './qshape.mjs'
import { logged } from './phonelog.mjs'
import { RULES, allows, typedText } from './phonerules.mjs'
import { unsaid } from './phonewarn.mjs'

/** What was tapped or typed as `team answer` wants it: { say: what it is given, words: how the list tells it }, or null when it doesn't fit the question. given: { picks: [numbers from 1] } or { text }. PURE. */
export function answerOf(q, given) {
  const names = q.options || [], many = q.style !== 'card'
  if (Array.isArray(given?.picks)) {
    const picks = [...new Set(given.picks)].sort((a, b) => a - b); if (!picks.every((n) => Number.isInteger(n) && n >= 1 && n <= names.length) || (!many && picks.length !== 1)) return null
    const words = picks.map((n) => names[n - 1]).join('; ') || 'none'; return { say: many ? picks.join(',') || 'none' : words, words }
  }
  const text = !many ? typedText(given?.text, RULES.answer) : ''
  return text ? { say: text, words: text } : null
}
// The space in front: what begins with -- is then an answer, not a setting of the command.
const teamAnswer = (env) => (team, id, say, power) => new Promise((ok) => execFile(process.execPath, [fileURLToPath(new URL('./team.mjs', import.meta.url)), 'answer', id, ' ' + say, '--phone', ...(power ? ['--permission'] : []), '--team', team], { env, timeout: 60000, windowsHide: true }, (e) => ok(!e)))

/** source: bin/phonedata.mjs. Gives answer(team, question, given): { ok: true } or { ok: false, why: 'gone' | 'desk' | 'warn' (warn: which) | 'unfit' | 'unsure' }. One at a time, so the same question isn't answered twice. */
export function phoneAnswer(source, env = process.env, run = teamAnswer(env), log = (x, f) => logged(env, x, f)) {
  async function one(team, id, given) {
    const x = source.asked(team, id); if (!x) return { ok: false, why: 'gone' }
    const full = allows(source.may(), 'full'); if (deskOnly(x.q) && !full) return { ok: false, why: 'desk' }
    const a = answerOf(x.q, given); if (!a) return { ok: false, why: 'unfit' }
    const power = deskOnly(x.q) || (given.text != null && deskOnly({ q: a.words })); if (power && !full) return { ok: false, why: 'desk' }
    const warn = unsaid(power ? ['power'] : [], given); if (warn) return warn
    return log({ to: x.team, about: x.q.q, said: a.words }, async () => ((await run(team, x.q.id, a.say, power)) ? { ok: true } : { ok: false, why: 'unsure' }))
  }
  let line = Promise.resolve(); return (...x) => (line = line.then(() => one(...x)).catch(() => ({ ok: false, why: 'unsure' })))
}
