// What the phone page has to say before it does something that lets something out, in or away (specs/phone-page.md, Full control). PURE.
import { answerKind, isPermission } from './approvals.mjs'
import { asksPower } from './qshape.mjs'
import { isCommand } from './slash.mjs'

/** What the page has to say first: 'worker' (its lead doesn't know what you tell it), 'power' (it reads like it lets something out, in or away). commands: those the agent has; what the called one does counts too. PURE. */
export function warningsFor({ worker }, text, commands = []) {
  const called = isCommand(text) && commands.find((c) => c.name === text.split(/\s/)[0])
  return [worker && 'worker', asksPower([text, called?.what].filter(Boolean).join('\n')) && 'power'].filter(Boolean)
}
/** What has to be said before a prompt gets this answer: 'allow' or 'always' (a permission), 'blind' (nobody can tell what Enter chooses), 'power'. n: the option, or a key. PURE. */
export function promptWarnings(d, n) {
  if (d.raw) return n === 'enter' ? ['blind'] : []
  const { label } = d.options[n], kind = answerKind(label); if (kind === 'deny') return []
  return isPermission(d) ? [kind === 'allow-always' || /\bauto[- ](?:mode|accept)/i.test(label) ? 'always' : 'allow'] : asksPower([d.question, d.context, label].filter(Boolean).join('\n')) ? ['power'] : []
}
/** The answer that asks the page for a warning, or null when all of them were said. given.seen: those that were. */
export function unsaid(warn, given) { const seen = Array.isArray(given?.seen) ? given.seen : []; return warn.some((w) => !seen.includes(w)) ? { ok: false, why: 'warn', warn } : null }
/** What makes a prompt on an agent's screen the one it is, wherever its marker stands. */
export const promptKey = (d) => JSON.stringify([d.question, d.context, d.raw === true, d.options.map((o) => o.label)])
export const samePrompt = (a, b) => Boolean(a && b) && promptKey(a) === promptKey(b)
