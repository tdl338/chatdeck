// What an open conversation can be told with Full control, besides writing: answers to what the agent asks on its screen, what happens to the messages that wait,
// Stop, and its model and effort. It only draws: s is what /state gave, acts comes from acts.js.
import { el } from '/el.js'
import { MODELS, LEVELS, effortName } from '/models.mjs'

const mine = (text, note, bad, ...kids) => el('article.brief.other.mine', null, el('div.' + (bad ? 'warn' : 'quiet'), null, note), el('p', null, text), ...kids)
/** What the agent asks on its screen, with its choices. */
function prompt(d, acts) {
  const name = (n) => (d.raw ? { enter: 'Enter', esc: 'Esc' }[n] : d.options[n]), pick = (n) => acts.button('pick-' + d.id + '-' + n, name(n), { do: 'pick', prompt: d.id, n }, '.wide'), say = acts.about('pick-' + d.id, (x) => name(x.n))
  return el('section.asks', null, el('b', null, 'The agent needs you'), d.question && el('p', null, d.question), d.context && el('pre', { tabIndex: 0 }, el('code', null, d.context)), d.raw && el('p.quiet', null, 'Chatdeck couldn\'t read this prompt, so this is the terminal\'s text.'),
    ...(say.length && say[0].className === 'sure' ? say : [...(d.raw ? ['enter', 'esc'] : d.options.map((_, i) => i)).map(pick), ...say]))
}
/** Under a conversation: what the agent doesn't have yet, and what it asks. edit(text): puts it back in the box. */
export function below(s, acts, edit) {
  const many = s.queue.length > 1
  return [s.sending && mine(s.sending, 'Sending…'),
    ...s.queue.map((x, i) => mine(x.text, x.failed ? 'Not sent: ' + x.failed : 'Goes out when its turn ends', Boolean(x.failed), el('div.does', null, acts.button('q-' + x.id + '-now', 'Send now', { do: 'queue', op: 'now', id: x.id }), i > 0 && acts.button('q-' + x.id + '-up', 'Move up', { do: 'queue', op: 'up', id: x.id }), x.same && edit && acts.button('q-' + x.id + '-edit', 'Edit', { do: 'queue', op: 'remove', id: x.id, edit: x.text }), acts.button('q-' + x.id + '-remove', 'Remove', { do: 'queue', op: 'remove', id: x.id })), ...acts.about('q-' + x.id + '-'))),
    many && el('div.does', null, acts.button('all', 'Send all now', { do: 'queue', op: 'all' }), ...acts.about('all')), s.prompt && prompt(s.prompt, acts)].filter(Boolean)
}
/** Above the box: Stop while it works, and its model and effort, which open with a tap. */
export function tools(s, acts, open, turn) {
  const tuned = s.model || s.effort, now = [s.model?.name, s.auto ? 'effort set by Frugal' : s.effort && effortName(s.effort) + ' effort'].filter(Boolean).join(', '), row = (name, ...kids) => el('div.does', { role: 'group', ariaLabel: name }, ...kids), on = (yes) => (yes ? '.on' : '')
  if (!tuned && s.status !== 'working') return []
  return [el('div.tools', null, tuned && el('button.tune', { type: 'button', id: 'tune', ariaExpanded: String(open), onclick: turn }, now, el('span.' + (open ? 'less' : 'more'))), s.status === 'working' && acts.button('stop', 'Stop', { do: 'stop' }, '.stop')), ...acts.about('stop'),
    ...(open && tuned ? [el('p.quiet', null, [s.jev && 'Jev picked the model.', s.auto && 'Frugal sets the effort of each turn with Jev' + (s.effort ? ', now ' + effortName(s.effort) : '') + '.', 'You don\'t have to choose anything here.'].filter(Boolean).join(' ')), s.model && el('div.quiet', null, 'Change the model of this conversation'), s.model && row('Model', ...MODELS.map(([x, name]) => acts.button('model-' + x, name, { do: 'model', name: x }, on(s.model.key === x)))), ...acts.about('model-'), MODELS.some(([x]) => acts.well('model-' + x)) && el('p.quiet', { role: 'status' }, 'Asked for. It switches when the turn ends.'),
      el('div.quiet', null, s.auto ? 'Effort for the turns that Frugal leaves alone' : 'Change the effort'), row('Effort', ...LEVELS.map((x) => acts.button('effort-' + x, effortName(x), { do: 'effort', name: x }, on(s.effort === x)))), ...acts.about('effort-'), LEVELS.some((x) => acts.well('effort-' + x)) && el('p.quiet', { role: 'status' }, s.auto ? 'Set, for the turns that Frugal leaves alone.' : 'Set. The line above follows with its next turn.')].filter(Boolean) : [])]
}
