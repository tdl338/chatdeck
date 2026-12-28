// A button of the page that does something at the computer: it shows that it is busy, what went wrong, and, when the computer asks for that, a warning with a
// slider before it is done (bin/phonewarn.mjs decides which).
import { el } from '/el.js'
import { slider } from '/slide.js'

export const WARN = { worker: (x) => x.name + ' isn\'t the lead. The lead doesn\'t know what you write here, so the two can work against each other.',
  power: () => 'This reads like it lets something out, in or away: push, merge, release, install or delete. The agent may do it right away, and some of that can\'t be taken back.',
  allow: () => 'This is a permission. The agent does it right away, and some things can\'t be taken back.', always: () => 'This is a permission, and not only for now: the agent won\'t ask again for this kind of thing.',
  blind: () => 'Chatdeck couldn\'t read this prompt, so it can\'t tell what Enter chooses. It may be a permission.', stop: () => 'All its sessions end now, in the middle of what they do. You can resume them later, in their own conversations.', end: () => 'It ends now, in the middle of what it does. You can resume it later, in its own conversation.',
  remove: () => 'All its sessions end, and the team is gone from Chatdeck. Its log, tasks and questions move to Chatdeck\'s own trash folder. This can\'t be taken back from the phone.',
  finish: () => 'The shift ends early. It tests what is finished and writes the briefing. It can\'t go on after that.', keep: () => 'This merges the night\'s work into your project, once the tests pass on both together. It can only be taken out again on the computer.',
  discard: () => 'The night\'s work is set aside, and your project stays as it is. You can bring it back for 30 days; after that it is deleted.', command: () => 'This runs on the computer right away, and what it sends out or replaces can\'t be taken back.', less: () => 'You can\'t turn this up again from the phone, only on the computer.' }
export const WENT = { gone: 'This conversation isn\'t there any more.', unfit: 'That is too long to send.', off: 'That is switched off on the computer.', closed: 'Nothing was done: Chatdeck on the computer didn\'t take it. Try again.', unsure: 'It isn\'t certain that this arrived. Look at the conversation before you do it again.',
  lost: 'Nothing was sent: a file isn\'t on the computer any more. Send it once more.', file: 'Nothing was sent: a file didn\'t get to the computer. Try again.',
  busy: 'Nothing was done: something you asked for here is still going on.',
  changed: 'Nothing was done: this changed meanwhile. Look at it again.', asks: 'Nothing was done: the agent waits for an answer. Answer that first.' }
/** send(given): asks the computer; null: the page is shut. changed(): show it again. done(given): it went well. One thing at a time. */
export function acting({ send, changed, done }) {
  let now = null // { key: the button, given, busy, warn, why, well }
  async function go(key, given, seen = []) {
    if (now?.busy) return; const mine = now = { key, given, busy: true }; changed()
    let r; try { r = await send({ ...given, seen }) } catch { r = { why: 'unsure' } }
    if (!r || now !== mine) return
    now = r.ok ? { key, well: true } : { key, given, why: r.why === 'warn' ? null : r.why ?? 'unsure', say: r.say, warn: r.warn }; changed(); if (r.ok) done(given)
  }
  const back = () => { now = null; changed() }
  return {
    clear() { now = null },
    /** Whether the last thing that went well was this button's. */
    well: (key) => now?.key === key && now.well === true,
    button: (key, label, given, cls = '') => el('button.go' + cls, { type: 'button', id: 'do-' + key, disabled: now?.busy === true, onclick: () => go(key, given) }, now?.busy && now.key === key ? 'One moment…' : label),
    /** What has to be said about one of these buttons, by the start of its key: a warning with its slider, or what went wrong. */
    about(start, name) {
      if (!now?.key.startsWith(start)) return []
      if (now.why) return [el('p.warn', { role: 'alert' }, now.say ?? WENT[now.why] ?? WENT.unsure)]
      const { key, given, warn } = now; return warn ? [el('div.sure', null, el('blockquote', null, name(given)), ...warn.map((w) => el('p.warn', { role: 'alert' }, WARN[w]({}))), slider('Slide to confirm', () => go(key, given, warn)), el('button.go.wide', { type: 'button', id: 'do-back', onclick: back }, 'Don\'t'))] : []
    },
  }
}
