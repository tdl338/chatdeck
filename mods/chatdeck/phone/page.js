// The phone page in the browser. It only draws what /data gives it, always as text and never as HTML. Words and colours: bin/looks.mjs.
import { DARK, STATUSES, some as many, statusWord, countWord, statusColor, shiftNumbers, METERS, meterLook, workerLook, leadStep, fullness, contextColor, tok, noShift, shiftLine, nightWord, left, clock } from '/looks.mjs'
import { blocks, pieces } from '/brief.js'
import { needs, glance, teamLink, clusters, wants } from '/home.js'
import { universe } from '/universe.js'
import { drawer } from '/drawer.js'
import { gauges } from '/gauges.js'
import { answering } from '/answer.js'
import { writer } from '/write.js'
import { upload } from '/files.js'
import { acting, WARN } from '/acts.js'
import { below, tools } from '/controls.js'
import { managing } from '/manage.js'
import { pickRow } from '/form.js'
import { slider } from '/slide.js'
import { el } from '/el.js'
import { RULES, LEVELS, LEVEL_NAMES, CHATS, allows } from '/phonerules.mjs'

const [page, top, head, meters, grip] = ['page', 'top', 'bar', 'gauges', 'grip'].map((x) => document.getElementById(x)), EVERY = 10000, OLD = 30000
for (const [k, v] of Object.entries(DARK)) document.documentElement.style.setProperty('--' + k, v)
const colour = (st) => statusColor(DARK, st)
const dot = (c) => { const e = el('span.dot'); e.style.background = c; return e }
const section = (title, ...kids) => el('section', null, el('h2', null, title), ...kids)
const ago = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 5 ? 'just now' : s < 90 ? s + ' seconds ago' : s < 5400 ? Math.round(s / 60) + ' minutes ago' : Math.round(s / 3600) + ' hours ago' }

// ---- the parts ----
/** go: where a tap leads. */
function group(x, go) {
  const some = STATUSES.filter((s) => x.counts[s] > 0)
  return el(go ? 'button.row' : 'div.row', go ? { type: 'button', onclick: () => { location.hash = go } } : null, el('div.grow', null, el('div', null, x.name), x.questions?.length > 0 && el('div', { color: DARK.blocked }, many(x.questions.length, 'question') + ' for you')), el('div.counts', null, some.length ? some.map((s) => el('span', { color: colour(s) }, dot(colour(s)), countWord(x.counts[s], s))) : el('span.quiet', null, 'no conversations')))
}
/** A bar that fills. text: at its right; note: under it; stop: a mark on it. */
function bar(name, text, p, color, note, stop = null) {
  const fill = el('i'), track = el('div.track', null, fill), at = (q) => Math.max(0, Math.min(100, q)) + '%'
  fill.style.width = at(p); if (color) fill.style.background = color
  if (stop != null) { const mark = el('u'); mark.style.left = at(stop); track.append(mark) }
  return el('div.limit', null, el('div.meter', null, el('span', null, name), el('span', null, text)), track, note && el('p.quiet', null, note))
}
function meter(name, m, over) { const x = meterLook(m, over); return bar(name, x.text, m?.p ?? 0, x.near && DARK.working, x.note, x.stop) }
/** How full an agent's conversation is, and how often it was compacted. */
const context = (m) => { const p = m.context && fullness(m.context); return m.context && bar('Context', tok(m.context.tokens) + ' of ' + tok(m.context.window).replace('.0M', 'M') + ', ' + p + '%', p, contextColor(DARK, p), m.compacted ? 'compacted ' + (m.compacted === 1 ? 'once' : m.compacted + ' times') : null) }
function worker(name, model, word, color, title, step, more) {
  return el('div.part', null, el('div.row', { style: 'padding:0;min-height:0' }, el('div.grow', null, el('b', null, name), el('span', { color }, ' ' + word)), el('span.quiet', null, model)), title && el('div', null, title), step && el('div.quiet', null, step), more)
}
function shift(v) {
  if (!v?.lead) return el('p.quiet', null, noShift(v || { phase: 'none' }))
  const over = v.phase === 'over', say = shiftLine(v)
  return el('div.card', null,
    say && el('div.row', null, say),
    el('div.numbers', null, shiftNumbers(v, Date.now()).map((x) => el(x.name === 'left' ? 'div.time' : 'div', null, el('b', x.status ? { color: colour(x.status) } : null, String(x.n)), el('span', null, x.name)))),
    el('div.part', null, METERS.map(([id, name]) => meter(name, v.meters?.[id], over))),
    worker('lead', v.lead.model, leadStep(v), v.lead.busy ? DARK.working : DARK.muted),
    v.workers.map((w) => { const l = workerLook(w, over); return worker(w.name, w.model, l.word, l.status === 'idle' ? DARK.muted : colour(l.status), w.title, l.status === 'working' ? w.step : null) }))
}
const nights = (l) => (l.length ? el('div.card', null, l.map((n) => el('button.row', { type: 'button', onclick: () => { location.hash = 'briefing-' + n.id } }, el('div.grow', null, el('div', null, n.project), el('div.quiet', null, n.name)), el('div.counts', null, el('span', { color: n.state === 'waiting' ? DARK.working : DARK.muted }, nightWord(n.state)), el('span.quiet', null, n.done + ' done, ' + n.parked + ' parked')))))
  : el('p.quiet', null, 'No Night Shift has run yet.'))
const line = (t) => pieces(t).map((p) => (p.k ? el({ b: 'b', i: 'i', c: 'code' }[p.k], null, p.t) : p.t))
const drawBlock = (b) => (b.items ? el(b.k, null, b.items.map((x) => el('li', null, line(x.t), x.sub.length > 0 && el('ul', null, x.sub.map((s) => el('li', null, line(s))))))) : b.k === 'code' ? el('pre', { tabIndex: 0 }, el('code', null, b.t)) : el(b.k, null, line(b.t)))

// ---- what is on screen ----
let data = null, got = 0, lost = false, brief = null, talk = null, reply = null, steps = new Map(), locked = false, said = null, tapped = true, touched = Date.now(), leaving = false, idle = Infinity // idle: how long without a tap, as the computer says. reply: the question being answered. steps: those that are open in the conversation, by their id: what the computer said about each
const lockButton = () => el('button.lock', { type: 'button', onclick: lockUp }, 'Lock')
const open = () => { const r = route(); return r.kind === 'briefing' ? r.id : null }
/** Where the page is, from its address: { kind: '' | 'team' | 'talk' | 'between' | 'answer' | 'shift' | 'briefing' | 'new' (a form; id: what it makes), id, who: [names] }. */
function route() {
  const [kind, id, ...who] = location.hash.slice(1).split('/').map((x) => { try { return decodeURIComponent(x) } catch { return '' } }), want = { team: 0, talk: 1, between: 2, answer: 1 }[kind]
  if (kind === 'shift') return { kind, who }
  if (/^briefing-[\w-]+$/.test(kind)) return { kind: 'briefing', id: kind.slice(9), who }
  if (kind === 'new' && ((who.length === 0 && ['project', 'team', 'shift'].includes(id)) || (who.length === 1 && who[0] && ['member', 'task'].includes(id)))) return { kind, id, who }
  return want != null && id && who.length === want && who.every(Boolean) ? { kind, id, who } : { kind: '', who: [] }
}
const atMap = () => !locked && data && !open() // the universe with the drawer; the PIN and a briefing are pages without it
const openShift = () => route().kind === 'shift'
const openForm = () => { const r = route(); return r.kind === 'new' ? { what: r.id, team: r.who[0] ?? null } : null }
const openTeam = () => { const r = route(); return r.kind === 'new' ? r.who[0] ?? null : ['team', 'talk', 'between', 'answer'].includes(r.kind) && r.id !== CHATS ? r.id : null }
/** The ordinary conversation that is open: { id, name, app, space, status }, or null. */
const openChat = () => { const r = route(); return (r.kind === 'talk' && r.id === CHATS && data?.chats.find((x) => x.id === r.who[0])) || null }
/** A conversation that is open: a member's, or what two wrote to each other. */
const openTalk = () => { const r = route(); return ['talk', 'between'].includes(r.kind) ? r : null }
/** The question that is open to be answered: { id: the team, q }. */
const openAnswer = () => { const r = route(); return r.kind === 'answer' ? { id: r.id, q: r.who[0] } : null }
const goTo = (...x) => { location.hash = x.map(encodeURIComponent).join('/') }
const backTo = (name, to = '', label = name ? 'All' : 'Back') => el('header', null, el('button.back', { type: 'button', onclick: () => { location.hash = to } }, '‹ ' + label), name ? el('h1', null, name) : el('span.grow'), lockButton())
/** How old what is shown is, when that needs saying. */
const stale = (d, what) => { const age = Date.now() - (d.now.at ?? 0); return lost ? el('p.warn', null, 'Can\'t reach the computer. This was ' + ago(Date.now() - got) + '.') : age > OLD && el('p.warn', null, d.now.at ? 'Chatdeck isn\'t reporting. ' + what + ' from ' + ago(age) + '.' : 'Chatdeck hasn\'t reported yet. Is it open on the computer?') }
// Which sections are open is kept on the phone: their names only, nothing that was shown.
const KEPT = 'chatdeck-open', opened = new Set((() => { try { return JSON.parse(localStorage.getItem(KEPT)) || [] } catch { return [] } })())
function turn(id, on = !opened.has(id)) { if (on) opened.add(id); else opened.delete(id); try { localStorage.setItem(KEPT, JSON.stringify([...opened])) } catch {} draw() }
/** A section that opens and closes with a tap. inside(): what is in it, made only while it is open. */
function fold(id, title, line, inside) {
  const on = opened.has(id)
  return el('section.fold', null, el('h2', null, el('button.row', { type: 'button', id: 'fold-' + id, ariaExpanded: String(on), onclick: () => turn(id) }, el('span', null, title), el('span.grow.line', null, on ? '' : line), el('span.' + (on ? 'less' : 'more')))), on && inside())
}
const needRow = (x) => el(x.go ? 'button.row' : 'div.row', x.go ? { type: 'button', onclick: () => { if (x.go === 'open-nights') turn('nights', true); else location.hash = x.go } } : null, dot(DARK.blocked), el('div.grow', null, el('div', null, x.name), el('div.quiet', null, x.what)), x.go && el('span.go-on', null, '›'))
/** Over the map: what you look at, how old it is and Lock. */
function overMap() {
  const d = data, age = Date.now() - (d.now.at ?? 0), t = openTeam(), talk = openTalk(), deep = talk || openAnswer() || openForm(), name = openForm() ? manage.title(openForm().what) : openAnswer() ? 'Answer' : talk?.id === CHATS ? openChat()?.name ?? 'Conversation' : talk ? talk.who.join(' and ') : openShift() ? 'Night Shift' : t && ([...d.now.teams, ...(d.now.resting ?? [])].find((x) => x.id === t)?.name ?? 'Team')
  return [deep && t ? backTo(name, teamLink(d.now.teams.find((x) => x.id === t) ?? { id: t, members: [1] }), 'Team') : name ? backTo(name) : el('header', null, el('h1', null, 'Chatdeck'), !lost && el('span.quiet', null, d.now.at && age <= OLD ? ago(age) : ''), lockButton()),
    d.made && !name && el('p.quiet', null, 'Made-up data, to look at the page.'), stale(d, name ? 'This is' : 'Now and Teams are'),
    !name && d.now.at && !clusters(d).length && el('p.quiet.nobody', null, 'No team is at work right now.')]
}
/** What the handle of the drawer says. */
function handle() {
  const t = data.now.teams.find((x) => x.id === openTeam()), talk = openTalk(), m = openChat() ?? (talk?.who.length === 1 && t?.members.find((x) => x.name === talk.who[0]))
  if (openForm()) return [el('i'), el('span', null, t?.name ?? 'Fill in, then start')]
  if (openAnswer()) return [el('i'), el('span', null, t?.name ?? 'Team')]
  const st = ['blocked', 'working'].includes(state?.status) ? state.status : m?.status // what it does now, when the computer said that
  if (talk) return [el('i'), el('span', m ? { color: colour(st) } : null, m ? statusWord(st) : talk.who.length === 1 ? 'Not there any more' : 'Messages between them')]
  if (openTeam() && !t) return [el('i'), el('span', null, full() && data.now.resting.some((x) => x.id === openTeam()) ? 'Team controls' : 'Not at work')]
  const n = needs(data).length, want = t ? wants(t) : !openShift() && n ? many(n, 'thing') + (n === 1 ? ' needs you' : ' need you') : null
  return [el('i'), el('span', want ? { color: DARK.blocked } : null, want ?? (t || openShift() ? (t ? 'Team ' : 'Night Shift ') + (full() ? 'controls' : 'details') : 'Nothing needs you right now'))]
}
const chatRow = (c) => el('button.row.chat', { type: 'button', onclick: () => goTo('talk', CHATS, c.id) }, dot(colour(c.status)), el('div.grow', null, c.name), el('span.quiet', null, statusWord(c.status)), el('span.go-on', null, '›'))
/** What it may do can be turned down here, never up. */
function may() {
  const lower = LEVELS.slice(0, LEVELS.indexOf(data.may)).reverse(), name = (x) => (x.level === 'off' ? 'Switch the page off' : 'Only: ' + LEVEL_NAMES[x.level])
  return el('div.card.part', null, el('p.quiet', null, 'It may do: ' + LEVEL_NAMES[data.may] + '. You can allow less from here. More is only chosen on the computer.'), ...[...lower, 'off'].map((level) => turnDown.button('less-' + level, name({ level }), { level }, '.wide')), ...turnDown.about('less-', name))
}
const full = () => allows(data.may, 'full')
/** Where the shift is, and what can be done about it. */
const shiftPart = () => (full() ? el('div', null, shift(data.shift), el('div.part', null, manage.shift())) : shift(data.shift))
/** The same on the main page and among the controls of a team. */
const shiftFold = () => fold('shift', 'Night Shift', glance(data, Date.now()).shift, shiftPart)
/** What can be done from a team's drawer. */
const controls = (id) => [...manage.team(id), el('div.folds', null, shiftFold())]
function main() {
  const d = data, need = needs(d), at = glance(d, Date.now())
  return [...(full() ? manage.jobs() : []),
    (d.now.at || need.length > 0) && section('Needs you', need.length ? el('div.card', null, need.map(needRow)) : el('p.quiet', null, 'Nothing needs you right now.')),
    el('div.folds', null,
      fold('now', 'Now', at.now, () => (!d.now.at ? el('p.quiet', null, 'Not known yet.') : d.now.spaces.length || full() ? el('div.card', null, d.now.spaces.flatMap((x) => [group(x), ...d.chats.filter((c) => c.space === x.name).map(chatRow)]), !d.now.spaces.length && el('div.part.quiet', null, 'Nothing is open.'), full() && manage.projects()) : el('p.quiet', null, 'Nothing is open.'))),
      (d.now.teams.length > 0 || full()) && fold('teams', 'Teams', at.teams, () => el('div.card', null, d.now.teams.map((x) => group(x, teamLink(x))), full() && manage.teams())),
      shiftFold(), fold('nights', 'Morning Briefings', at.nights, () => nights(d.nights)),
      fold('may', 'What this page may do', LEVEL_NAMES[d.may], may))]
}
function briefing(id) {
  const back = backTo()
  if (brief?.id !== id) return [back, el('p.quiet', null, 'Opening…')]
  return [back, brief.text == null ? el('p.warn', null, 'This briefing can\'t be opened right now.') : el('article.brief', null, blocks(brief.text).map(drawBlock)), el('section', { id: 'choice' })]
}
/** What a team asks, and how to answer it. */
const asked = (q) => [el('div.quiet', null, [q.from, q.at && ago(Date.now() - q.at)].filter(Boolean).join(', ')), el('div', null, el('b', null, q.q)), q.why && el('div.quiet', null, q.why)]
const DETAILS = 'There are more details on the computer.', choice = (o) => [o.name, o.best && el('span.best', null, 'Recommended'), o.note && el('div.quiet', null, o.note)]
const question = (team, q) => el('div.part', null, asked(q),
  q.options.length > 0 && el('div.quiet', null, q.many ? 'Pick any:' : 'Pick one:'), q.options.length > 0 && el('ul.choices', null, q.options.map((o) => el('li', null, choice(o)))), q.more && el('div.quiet', null, DETAILS),
  allows(data.may, 'answer') && (q.desk && !allows(data.may, 'full') ? el('div.quiet', null, 'This reads like a permission. Answer it on the computer.') : el('button.go.wide', { type: 'button', id: 'answer-' + q.id, onclick: () => goTo('answer', team, q.id) }, 'Answer')))
const WENT = { gone: 'This question isn\'t open any more. It was answered, or the team took it back.', desk: 'This reads like a permission, and those are only given on the computer: to push, merge, release, install or delete.', unfit: 'That answer doesn\'t fit. Is it too long?', unsure: 'It isn\'t certain that this arrived. If the question is still with the team in a minute, answer it again.' }
/** A question that is being answered: choose, then see it once more and send it. */
function replying() {
  if (!allows(data.may, 'answer')) return [el('p.quiet', null, 'Answering is off. To switch it on, open Phone page in Chatdeck on the computer and choose Read and answer.')]
  if (!reply) return [el('p.quiet', null, WENT.gone)]
  const { q } = reply, s = reply.now(), say = el('p.warn', { role: 'alert' }, s.why && s.why.why !== 'warn' ? WENT[s.why.why] ?? WENT.unsure : ''), button = (id, text, onclick, more) => el(id === 'change' ? 'button.go.wide' : 'button.go.wide.main', { type: 'button', id, onclick, ...more }, text)
  if (s.step === 'over') return [say]
  if (s.step === 'sent') return [el('p', { role: 'status' }, 'Sent. The team gets it within a minute.'), el('blockquote', null, s.words.map((w) => el('div', null, w)))]
  if (s.step !== 'pick') {
    const busy = s.step === 'busy', go = button('send', busy ? 'Sending…' : 'Send', () => reply.send(), { disabled: busy })
    return [el('p.quiet', null, 'Your answer to: ' + q.q), el('blockquote', null, s.words.map((w) => el('div', null, w))), !q.undo && el('p.warn', null, 'The team says this can\'t be undone.'),
      ...(s.warn.length && !busy ? [...s.warn.map((w) => el('p.warn', { role: 'alert' }, WARN[w]({}))), slider('Slide to send', () => reply.send())] : [go]), button('change', 'Change it', () => reply.back(), { disabled: busy }), say]
  }
  const row = (id, on, ...x) => pickRow(id, on, q.many, ...x)
  const next = button('next', 'Next', () => reply.check(), { disabled: !s.fits }), own = s.own && el('textarea', { id: 'own', rows: 4, maxLength: RULES.answer, value: s.text, oninput: (e) => { next.disabled = !reply.type(e.target.value) } }); if (own) own.setAttribute('aria-label', 'Your answer')
  return [el('div', null, asked(q)), q.more && el('p.quiet', null, DETAILS), el('p.quiet.which', null, q.many ? 'Pick any, or none:' : 'Pick one:'),
    el('div.card', { role: q.many ? 'group' : 'radiogroup' }, q.options.map((o, i) => row('pick-' + (i + 1), s.picks.has(i + 1), () => reply.pick(i + 1), choice(o))), reply.mayType && row('write', s.own, () => { reply.write(); document.getElementById('own')?.focus() }, 'Write my own answer')), own, next, say]
}
const talkRow = (team, name, row) => { const b = el('button.talk-row', { type: 'button', onclick: () => goTo('talk', team, name) }, row, el('span.go-on', null, '›')); b.setAttribute('aria-label', 'Read what ' + name + ' says'); return b }
/** A step of an agent, with Full control: a tap shows what it was given and what came out. */
function stepRow(x) {
  const on = steps.has(x.id), got = steps.get(x.id), part = (name, t) => t && [el('div.quiet', null, name), el('pre', { tabIndex: 0 }, el('code', null, t))]
  return el('div.did', null, el('button.step' + (x.bad ? '.bad' : ''), { type: 'button', id: 'step-' + x.id, ariaExpanded: String(on), onclick: () => openStep(x.id) }, x.step + (x.bad ? ' (failed)' : ''), el('span.' + (on ? 'less' : 'more'))),
    on && el('div.brief', null, got ? [part('What it did', got.detail), part('What came out', got.result), !got.detail && !got.result && el('p.quiet', null, 'There is nothing more to show.')].flat() : el('p.quiet', null, got === null ? 'Opening…' : 'This can\'t be opened right now.')))
}
async function openStep(id) {
  if (steps.delete(id)) return redrawTalk(); steps.set(id, null); redrawTalk(); const r = openTalk(), key = location.hash
  let x; try { x = await get('/' + ['step', r.id, r.who[0], id].map(encodeURIComponent).join('/')); if (!x) return } catch { x = false }
  if (location.hash === key && steps.has(id)) { steps.set(id, x); redrawTalk() }
}
const redrawTalk = () => { drawn = null; draw() }
/** What comes after what was said: what you wrote that the agent doesn't have yet, and what it asks. */
function still() {
  const x = writeTo(), s = x && state?.key === x.key ? state : null, tm = data.now.teams.find((y) => y.id === openTeam()), m = tm?.members.find((y) => y.name === x?.who); if (!s) return [x && (m ?? openChat())?.status === 'blocked' && el('p.quiet', { role: 'status' }, 'It waits for you. Asking the computer what for…')]
  return [...below(s, acts, true), !s.prompt && (tm?.questions.some((q) => q.from === m?.name) || (tm?.questions.length > 0 && m?.role === 'lead')) && el('p.stopped', null, 'The team waits for your answer. Its questions are on the page of the team.')]
}
/** A conversation, the newest at the bottom. It is what /talk or /between gave: only shown. */
function talking() {
  if (data.may === 'status') return [el('p.quiet', null, 'Reading conversations is off. To switch it on, open Phone page in Chatdeck on the computer and choose Read.')]
  if (!talk) return [el('p.quiet', null, 'Opening…')]
  if (!talk.items) return [el('p.warn', null, talk.lost ? 'Can\'t reach the computer.' : 'This conversation can\'t be read right now.')]
  const one = openTalk().who.length === 1 ? openChat()?.app ?? openTalk().who[0] : null
  return [talk.earlier && el('p.quiet.first', null, 'What came before is on the computer.'), talk.items.length ? el('div.talk', null, talk.items.map((x) => (x.id ? stepRow(x) : x.step ? el('p.step', null, x.step + (x.n > 1 ? ', ' + x.n + ' times' : ''))
    : el(x.from === one ? 'article.brief' : 'article.brief.other', null, el('div.quiet', null, el('b', null, x.from), x.at && ' ' + clock(x.at)), blocks(x.text).map(drawBlock))))) : el('p.quiet', null, 'Nothing has been said yet.'), ...still()]
}
/** A team in words: what it asks and what each works on. Its map is its place in the universe. */
function team(id) {
  const x = data.now.teams.find((t) => t.id === id); if (!x) return full() && data.now.resting.some((t) => t.id === id) ? controls(id) : [el('p.quiet', null, 'This team isn\'t at work any more.')]
  const asks = x.questions.length
  return [asks > 0 && el('p.stopped', { role: 'status' }, (x.counts.working ? 'Waiting for you' : 'Stopped: waiting for you') + ' on ' + many(asks, 'question') + '.' + (allows(data.may, 'answer') ? '' : ' Answer on the computer.')),
    asks > 0 && section('Questions for you', el('div.card', null, x.questions.map((q) => question(id, q)))), asks > 0 && el('h2', null, 'Team'),
    el('div.card', null, x.members.map((m) => talkRow(id, m.name, worker(m.name, m.role === 'lead' ? '' : m.role === 'helper' && m.parent ? 'helps ' + m.parent : '', statusWord(m.status), colour(m.status), m.title, null, context(m))))), ...(full() ? controls(id) : [])]
}
// The PIN box: the only thing on the page until the PIN is right.
const SAID = { wrong: (x) => 'That isn\'t the PIN. ' + (x.left === 1 ? 'One try' : x.left + ' tries') + ' left before it locks.', wait: (x) => 'Too many wrong PINs. Try again in ' + left(Math.max(60000, x.ms)) + '.', off: () => 'The page is switched off. Switch it on again at the computer.', lost: () => 'Can\'t reach the computer.' }
function pinBox() {
  const go = el('button.go', { type: 'submit' }, 'Open'), box = el('input', { type: 'password', inputMode: 'numeric', autocomplete: 'off', maxLength: RULES.digits, id: 'pin' })
  box.setAttribute('pattern', '[0-9]*'); box.oninput = () => { box.value = box.value.replace(/\D/g, ''); if (box.value.length === RULES.digits) enter(box, go) }
  const say = el('p.warn', { role: 'alert' }, said ? SAID[said.why](said) : '')
  return [el('form.pin', { onsubmit: (e) => { e.preventDefault(); enter(box, go) } }, el('h1', null, 'Chatdeck'), el('label.quiet', { htmlFor: 'pin' }, 'PIN'), box, go, say)]
}
async function enter(box, go) {
  if (go.disabled || !box.value) return; go.disabled = true; box.blur()
  let r; try { r = await send('/pin', { pin: box.value }) } catch { r = { why: 'lost' } }
  if (r.ok) { said = null; locked = false; leaving = false; tapped = true; touched = Date.now(); place = null; page.replaceChildren(el('p.quiet', null, 'Looking…')); await look(); moveOn() } else { said = r; place = null; draw(); document.getElementById('pin')?.focus() }
}
/** Nothing of what was shown stays on the page. */
function shut(why) { data = null; brief = null; talk = null; state = null; reply = null; steps.clear(); acts.clear(); turnDown.clear(); manage.clear(); write.clear(); locked = true; said = why || null; place = null; draw() }
function lockUp() { leaving = true; shut(); leave() }
async function leave() { try { await send('/lock', {}); leaving = false } catch {} } // tried again until the computer has heard it

let place = null, ready = false
let covered = 0
const sky = universe(document.getElementById('sky'), { onTeam: (id) => { location.hash = id }, onTalk: (...who) => { if (openTeam()) goTo(who.length === 1 ? 'talk' : 'between', openTeam(), ...who) }, onOwn: (yes) => document.body.classList.toggle('own', yes) })
const panel = drawer(document.getElementById('drawer'), grip, { top: () => head.offsetTop + head.offsetHeight + 4, onSize: (px) => { covered = px; measure(); sky.room(top.offsetHeight, px) } })
/** The limits, and with all teams in sight the odometer. An open drawer and a conversation have the room for themselves. */
const figures = gauges(meters), center = document.getElementById('center')
function measure() {
  const r = route(), low = document.getElementById('drawer').dataset.size === 'low'; meters.hidden = !data || !low || !['', 'team', 'shift'].includes(r.kind); meters.className = r.kind ? 'one' : ''
  const tm = data?.now.teams.find((x) => x.id === openTeam()); if (!meters.hidden) figures.show(data.use, r.kind === '' ? { n: data.use.tokens, words: 'this week' } : { n: tm?.tokens ?? null, words: 'this session' })
  center.style.top = top.offsetHeight + 6 + 'px'
}
/** The box to write in, under a conversation with one agent. */
const write = writer(document.getElementById('write'), { hand: (...a) => must(upload(...a)), commands: (x) => get('/' + ['commands', x.team, x.who].map(encodeURIComponent).join('/')), sent: () => readState(), lead: (x) => { const l = data.now.teams.find((t) => t.id === x.team)?.members.find((m) => m.role === 'lead'); if (!l) return null; goTo('talk', x.team, l.name); return talkKey(x.team, l.name) },
  send: (x, given) => must(send('/do', { do: 'send', team: x.team, who: x.who, ...given }, 40000)) })
/** What is done to the agent whose conversation is open, and to what the page may do. */
const acts = acting({ changed: () => { redrawTalk(); drawTools() }, done: (x) => { if (x.do === 'pick' && state) state = { ...state, prompt: null }; if (x.edit) write.put(x.edit); readState(); if (x.do !== 'queue') look() },
  send: async ({ edit, ...given }) => { const x = writeTo(); return x ? must(send('/do', { team: x.team, who: x.who, ...given }, 40000)) : { why: 'gone' } } })
const turnDown = acting({ changed: () => draw(), done: (x) => (x.level === 'off' ? shut({ why: 'off' }) : look()), send: (x) => must(send('/less', x)) })
/** Starting, stopping and the like of teams and shifts. */
const manage = managing({ data: () => data, post: (x) => must(send('/manage', x, 40000)), get: (path) => get(path, 70000), at: () => ({ team: !locked && data && full() && route().kind === 'team' ? route().id : null, form: openForm()?.what }), changed: () => draw(), look: () => look(), goTo, fold })
const drawChoice = () => { const box = document.getElementById('choice'); if (box && data && full()) box.replaceChildren(...manage.night(open(), brief).filter(Boolean)) }
const talkKey = (team, who) => team + '/' + who
/** Whose box it is now. */
function writeTo() { const r = openTalk(); return r && r.who.length === 1 && allows(data.may, 'full') && talk?.items ? { key: talkKey(r.id, r.who[0]), team: r.id, who: r.who[0], name: openChat()?.app ?? r.who[0] } : null }
center.onclick = () => sky.aim()
let chosen = '', drawn = null, shown = '' // the conversation that is on the screen; how the answer on it stood
function draw() {
  const r = route(), id = open(), tm = openTeam(), here = locked ? 'pin' : [r.kind, r.id, ...r.who].join('/'), moved = here !== place, has = Boolean(id) && brief?.id === id
  if (!moved && document.querySelector('.slide.held')) return // a slider is being pulled
  if ((locked || id) && !moved && has === ready) return locked ? null : id && chosen !== (chosen = manage.stand() + JSON.stringify(data?.nights)) ? drawChoice() : null // what is typed, or the place in a briefing, would be lost
  place = here; ready = has; const at = document.activeElement?.id, map = Boolean(atMap()), before = document.body.classList.contains('map')
  document.body.classList.toggle('map', map)
  if (map) {
    const said = openTalk(), answer = openAnswer(), made = openForm(), stand = made ? data.may + manage.stand() + data.now.teams.some((x) => x.id === made.team) : answer ? JSON.stringify([data.may, reply?.now(), [...(reply?.now().picks ?? [])]].map((y) => (y?.text != null ? { ...y, text: '', fits: 0, words: 0 } : y))) : '', low = page.scrollHeight - page.scrollTop - page.clientHeight < 60, fresh = said && (moved || !drawn)
    head.replaceChildren(...overMap().filter(Boolean)); measure(); grip.replaceChildren(...handle())
    if (answer || made ? moved || stand !== shown : !said || moved || talk !== drawn || data.may === 'status') page.replaceChildren(...(made ? (full() ? manage.form(made) : [el('p.quiet', null, 'That is switched off on the computer.')]) : answer ? replying() : said ? talking() : tm ? team(tm) : openShift() ? [shiftPart()] : main()).filter(Boolean)) // else what is selected or being read stays
    drawn = said ? talk : null; shown = stand
    if (moved && (said || answer || made)) { if (panel.size() !== 'high') panel.set('high') } else if (!before || (moved && here && panel.size() === 'high')) panel.set(before ? 'half' : undefined); else sky.room(top.offsetHeight, covered) // a team that is opened from the drawer is seen as well
    sky.show(clusters(data), tm ? teamLink({ id: tm, members: [1] }) : openShift() ? 'shift' : null, answer || made || !tm ? [] : r.who)
    if (said && (fresh || low)) requestAnimationFrame(() => { page.scrollTop = page.scrollHeight }) // the newest, unless something older is being read
  } else {
    if (before) panel.off(locked); if (locked) { sky.clear(); figures.clear() } head.replaceChildren(); meters.hidden = true; grip.replaceChildren(); drawn = null
    page.replaceChildren(...(locked ? pinBox() : id ? briefing(id) : [el('p.quiet', null, lost ? 'Can\'t reach the computer.' : 'Looking…')]))
    if (id) { chosen = manage.stand() + JSON.stringify(data?.nights); drawChoice() }
  }
  write.to(map ? writeTo() : null); drawTools()
  if (moved) { scrollTo(0, 0); if (!openTalk()) page.scrollTop = 0 } else if (at) document.getElementById(at)?.focus({ preventScroll: true }) // drawn again: whoever reads it by voice or keys stays there
}
const ask = async (path, more, wait = 8000) => { const r = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(wait), ...more }); if (r.status === 401) return null; if (!r.ok) throw new Error(String(r.status)); return r.json() }
const send = (path, x, wait) => ask(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(x) }, wait)
/** What was asked of the computer. null: the PIN is needed again, and the page is shut. */
const must = async (x) => { const r = await x; if (!r && !locked) shut(); return r }
/** Something from behind the PIN. null: the PIN is needed (again), and the page is shut. */
async function get(path, wait) { const t = tapped; tapped = false; let x; try { x = await ask(path + (t ? (path.includes('?') ? '&' : '?') + 'tapped' : ''), undefined, wait) } catch (e) { tapped ||= t; throw e } if (!x && !locked) shut(); return locked ? null : x }
/** The answer screen for the question in the address. What was sent isn't asked again. */
const sentOff = new Set()
function openReply() {
  const a = openAnswer(), key = a && a.id + '/' + a.q; if (!a || locked || !data) { reply = null; return }
  const q = data.now.teams.find((x) => x.id === a.id)?.questions.find((x) => x.id === a.q); if (reply?.key === key) { if (!q) reply.gone(); return }
  reply = q && (!q.desk || allows(data.may, 'full')) && !sentOff.has(key) ? answering(q, { mayType: !q.many, changed: () => { if (reply?.key === key) draw() },
    send: async (given) => { const r = await must(send('/answer', { team: a.id, q: a.q, ...given }, 70000)); if (r?.ok) { sentOff.add(key); drop(data) } return r } }) : null
  if (reply) reply.key = key
}
/** Takes out what was just answered, until Chatdeck has counted again. */
function drop(d) { for (const t of d?.now.teams ?? []) t.questions = t.questions.filter((q) => !sentOff.has(t.id + '/' + q.id)); return d }
async function look() {
  if (leaving) return leave()
  if (locked) return
  if (Date.now() - touched >= idle) return shut() // also when the computer can't be reached to say so
  try { data = drop(await get('/data')) || data; idle = data?.idle ?? idle; got = Date.now(); lost = false } catch { lost = true }
  if (locked) data = null; openReply(); draw(); if (!locked && data) manage.refresh()
}
async function showBriefing() {
  const id = open(); draw(); if (locked || !id || brief?.id === id) return
  let b; try { const x = await get('/briefing/' + id); if (!x) return; b = { id, text: x.text, tasks: x.tasks } } catch { b = { id, text: null } }
  if (open() === id && !locked) { brief = b; draw() }
}
for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { if (!locked && Date.now() - touched < idle) { tapped = true; touched = Date.now() } })
/** Reads the conversation that is open. While it is, again every few seconds: the computer says when nothing was added. */
let reading = 0
async function readTalk() {
  const r = openTalk(), key = location.hash; if (locked || !data || !r || data.may === 'status' || leaving) { talk = null; return }
  if (talk && talk.key !== key) talk = null
  const turn = ++reading, path = '/' + [r.kind, r.id, ...r.who].map(encodeURIComponent).join('/')
  let x; try { x = await get(path + (talk?.mark ? '?have=' + talk.mark : '')); if (!x) return } catch (e) { x = { items: talk?.items ?? null, lost: !/^\d+$/.test(e.message), mark: null } }
  if (turn !== reading || location.hash !== key || locked) return
  if (x.same) return
  const first = !talk; if (!(x.lost && talk?.items)) talk = { ...x, key }; draw(); if (first) readState()
}
/** How the agent that is open stands now, with Full control. The computer needs a moment for this, so the conversation doesn't wait for it. */
let state = null, asking = null, tuning = false
async function readState() {
  const x = locked || !data || leaving ? null : writeTo(), key = x?.key; if (!x) { state = null; return } if (asking === key) return; asking = key
  let s; try { s = (await get('/' + ['state', x.team, x.who].map(encodeURIComponent).join('/')))?.state } catch {} finally { if (asking === key) asking = null }
  if (locked || writeTo()?.key !== key) return
  const next = s ? { ...s, key } : null; if (JSON.stringify(next) === JSON.stringify(state)) return; state = next; redrawTalk()
}
function drawTools() { const box = document.getElementById('tools'), x = document.body.classList.contains('map') && writeTo(), at = document.activeElement?.id, kids = x && state?.key === x.key ? tools(state, acts, tuning, () => { tuning = !tuning; drawTools() }) : []; box.hidden = !kids.length; box.replaceChildren(...kids); if (at && !document.getElementById(at)?.matches(':focus')) document.getElementById(at)?.focus({ preventScroll: true }) }
const moveOn = () => { steps.clear(); acts.clear(); turnDown.clear(); if (data && !locked) manage.moved(); state = null; tuning = false; if (talk && talk.key !== location.hash) talk = null; openReply(); showBriefing(); readTalk() }
addEventListener('hashchange', moveOn)
document.addEventListener('visibilitychange', () => { if (!document.hidden) look().then(readTalk) })
setInterval(() => { if (!document.hidden && openTalk()) { readTalk(); readState() } }, 4000)
setInterval(() => { if (!document.hidden || Date.now() - touched >= idle) look() }, EVERY)
look().then(moveOn)
