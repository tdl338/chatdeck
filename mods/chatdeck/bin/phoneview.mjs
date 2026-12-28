// What the phone page may show (specs/phone-page.md), picked field by field. PURE. Nothing gets on the page by being in the data:
// a new field in Chatdeck stays off it until it is named here.
import { STATUSES, shown } from './looks.mjs'
import { parentOf } from './subtasks.mjs'
import { parseRelay } from './wrapped.mjs'
import { hide } from './hide.mjs'
import { namesOnly } from './attach.mjs'
import { MODELS, LEVELS } from './models.mjs'
const text = (x) => (typeof x === 'string' ? x : null), num = (x) => (Number.isFinite(x) ? x : null), list = (x) => (Array.isArray(x) ? x : [])
const counts = (c) => Object.fromEntries(STATUSES.map((s) => [s, num(c?.[s]) ?? 0]))
const group = (x) => ({ name: text(x?.name) || 'No name', counts: counts(x?.counts) })
const meter = (m) => (m ? { p: num(m.p) ?? 0, up: num(m.up), stop: num(m.stop) } : null)

// A task's title is written for the list, with two exceptions that the board makes out of messages: "From <who>: <what they said>" (bin/taskgate.mjs, team send) and
// "T9 part: <what the helper was told>" (team start). Those say whose or what they are instead. Code and names of files are taken out of any title.
const SAID = /^\s*From ([\w-]+):/i, PART = /^\s*T\d+ part:/i, CODE = /`[^`]*`/g, PATH = /(?:\b[a-z]:|~|\.{1,2})?[\\/](?:[\w@.-]+[\\/])*[\w@.-]*[\w-]|\b[\w@.-]+(?:[\\/][\w@.-]+)*\.(?:[cm]?[jt]sx?|json|md|html?|s?css|py|rb|go|rs|java|kt|swift|cs|cpp|c|h|php|sql|sh|ps1|ya?ml|toml|ini|txt|csv|lock|env|xml|svg|png)\b|\B\.env\b|\b[\w@.-]+(?:[\\/][\w@.-]+){2,}/gi
const PRODUCT = /^(?:node|next|vue|nuxt|three|express|react)\.js$/i
/** What may be shown of a task's title, or null. tasks: the team's board. */
export function shownTitle(task, tasks = []) {
  const t = text(task?.title), who = t && SAID.exec(t)?.[1].toLowerCase(); if (!t) return null
  if (who) return 'A message from ' + who
  if (PART.test(t)) { const id = parentOf(task), whole = tasks.find((x) => x !== task && x.id === id), title = whole && !PART.test(whole.title) && shownTitle(whole, tasks); return title ? 'Part of: ' + title : 'Part of another task' }
  return t.replace(CODE, 'some code').replace(PATH, (x, at) => (PRODUCT.test(x) || (/^[\\/]/.test(x) && /\w/.test(t[at - 1] || '')) ? x : 'a file'))
}

/** A team's map: who is in it, who helps whom, how each is doing, how full its conversation is and how often it was compacted, the title of its task on the team's board, and how many messages went between two. Never what was said. */
const full = (x) => (num(x?.tokens) != null && num(x.window) > 0 ? { tokens: x.tokens, window: x.window } : null)
const member = (m) => ({ name: text(m?.name) || 'No name', role: text(m?.role), life: text(m?.life), parent: text(m?.parent), status: STATUSES.includes(m?.status) ? m.status : 'idle', title: shownTitle(m), context: full(m?.context), compacted: num(m?.compacted) })
const tie = (x) => ({ a: text(x?.a), b: text(x?.b), n: num(x?.n) ?? 0, direct: num(x?.direct) ?? 0, via: num(x?.via) ?? 0, recent: num(x?.recent) ?? 0 })
/** What a team asks the person: shown whole, so it can name code and files. Its Details stay on the computer. desk: it is only answered there; undo: the choice can be undone. */
const question = (q) => ({ id: text(q?.id), from: text(q?.from), at: num(q?.at), q: text(q?.q) || 'A question', why: text(q?.why), many: q?.many === true, more: q?.more === true, desk: q?.desk !== false, undo: q?.undo === true, options: list(q?.options).map((o) => ({ name: text(o?.name) || '', note: text(o?.note), best: o?.best === true })) })
const team = (x) => ({ ...group(x), id: text(x?.id), questions: list(x?.questions).map(question), members: list(x?.members).map(member), ties: list(x?.ties).map(tie), tokens: num(x?.tokens) })
/** Spaces and teams: a name and how many conversations are in each state. No titles of conversations and no folders. With Full control (all) also the teams with nobody at work, and by what name a project is asked for. */
export const pickNow = (n, all = false) => ({ at: num(n?.at), spaces: list(n?.spaces).map((x) => (all ? { ...group(x), id: text(x?.id) } : group(x))), teams: list(n?.teams).map(team), ...(all && { resting: list(n?.resting).map((x) => ({ id: text(x?.id), name: text(x?.name) || 'No name' })), homes: list(n?.homes).map((x) => ({ id: text(x?.id), name: text(x?.name) || 'No name' })) }) })
/** The account's two limits, each { p: percent, resets: ms } or null, and the tokens used since the weekly one began. */
const limit = (m) => (num(m?.p) != null && num(m.resets) != null ? { p: m.p, resets: m.resets } : null)
export const pickUse = (u) => ({ five: limit(u?.five), week: limit(u?.week), tokens: num(u?.tokens) })
/** v: what bin/nightview.mjs says about a shift. */
export function pickShift(v) {
  if (!v) return null
  if (v.phase === 'planned') return { phase: 'planned', at: num(v.at), project: text(v.project) }
  if (!v.lead) return { phase: text(v.phase) } // not why it didn't start: that can name folders and commands
  return { phase: text(v.phase), end: num(v.end), broke: v.broke === true, done: num(v.done), working: num(v.working), parked: num(v.parked), meters: { five: meter(v.meters?.five), week: meter(v.meters?.week) },
    lead: { model: text(v.lead.model), busy: v.lead.busy === true, step: text(v.lead.step) },
    workers: list(v.workers).map((w) => ({ name: text(w.name), model: text(w.model), state: text(w.state), title: shownTitle(w), step: text(w.step) })) }
}
/** The list of briefings. One is asked for by its id, never by a path. */
export const pickNights = (l) => list(l).map((n) => ({ id: text(n.id), project: text(n.project), name: text(n.name), done: num(n.done), parked: num(n.parked), state: text(n.state) }))
export const pickBriefing = (n, all = false) => (n ? { id: text(n.id), text: (all ? shown(n.text) : text(n.text)) || 'There is no briefing for this night.', ...(all && { tasks: list(n.tasks).map((t) => ({ id: text(t.id), title: text(t.title), done: text(t.done) })) }) } : null)

// ---- what agents say (only when the computer allows reading) ----
// With Full control (all) it is what the chat on the computer shows, passwords and keys hidden the same way. Else: what was written, without blocks of code: those hold files, commands and their output. What looks like a password or a key is hidden, before and after the blocks are taken out.
const FENCE = /^[ \t]*(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*$|(?![\s\S]))|$)/gm, NOTE = /<(system-reminder|local-command-[\w-]+)>[\s\S]*?(?:<\/\1>|$)/g
const NO_CODE = '*(code, not shown here)*'
const whole = (x) => hide(hide(namesOnly(text(x) ?? '')).replace(NOTE, '')).trim(), words = (x) => hide(whole(x).replace(FENCE, NO_CODE)).trim()
/** A step, by its kind in bin/transcript.mjs. Never what it was about, except with Full control. */
const STEP = { read: 'Read or looked something up', edit: 'Edited a file', run: 'Ran a command', agent: 'Started a helper', plan: 'Updated its plan', ask: 'Asked a question', tool: 'Used a tool' }
const nameIn = (from, names) => { const l = String(from || '').toLowerCase().split(/\s+/); return names.find((n) => l.includes(n.toLowerCase())) ?? (l.includes('you') ? 'You' : 'Chatdeck') }
/** A member's conversation: { mark, earlier, items: [{ from, at, text } | { step, n } | with all: { step, n: 1, id, bad }] }, or { same: true }. t: from bin/transcript.mjs; who: the member; names: everybody in the team. Without all, tool calls are only counted by kind. */
export function pickTalk(t, who, names = [], all = false) {
  if (t?.same === true) return { same: true }
  if (!t || t.error || !Array.isArray(t.items)) return null
  const out = [], say = (from, at, x) => { const said = (all ? whole : words)(x); if (said) out.push({ from, at: Date.parse(at) || null, text: said }) }
  const step = (s) => { const last = out.at(-1); if (last?.step === s) last.n++; else out.push({ step: s, n: 1 }) }
  for (const it of t.items) {
    if (it.k === 'text') say(who.name, it.ts, it.text)
    else if (it.k === 'user') for (const s of parseRelay(it.text) || [{ kind: 'text', body: it.text }]) say(s.kind === 'text' ? (who.role === 'lead' ? 'You' : 'Instructions') : nameIn(s.from, names), it.ts, s.body)
    else if (it.k === 'tool' && all) out.push({ step: hide([it.verb, it.what].filter(Boolean).join(' ')), n: 1, id: text(it.id), bad: it.error === true })
    else if (it.k === 'tool') step(STEP[it.icon] || STEP.tool)
    else if (it.k === 'compact') out.push({ step: 'Summed up what came before, to make room', n: 1 })
  }
  return { mark: num(t.size), earlier: t.earlier === true, items: out }
}
/** One step whole, with Full control: what it was given and what came out. id: from pickTalk. */
export function pickStep(t, id) { const it = list(t?.items).find((x) => x.k === 'tool' && x.id === id); return it ? { detail: whole(it.detail), result: whole(it.result), bad: it.error === true } : null }
/** The ordinary conversations, with Full control: no file, folder or address. */
export const pickChats = (l) => list(l).map((c) => ({ id: text(c.id), name: text(c.name) || 'No name', app: text(c.app), space: text(c.space), status: STATUSES.includes(c.status) ? c.status : 'idle' }))
/** How an agent stands now, with Full control: what waits to be sent, what it asks on its screen, its model and effort, whether Frugal sets the effort of each turn (auto) and whether Jev picked the model (jev). same: the text is the whole one, so it can be changed on the phone. null: not known. */
export const pickState = (s) => s && { status: STATUSES.includes(s.status) ? s.status : 'idle', sending: s.sending ? whole(s.sending) : null, queue: list(s.queue).map((x) => ({ id: text(x.id), text: whole(x.text), same: whole(x.text) === x.text, failed: text(x.failed) })),
  prompt: s.prompt ? { id: text(s.prompt.id), question: whole(s.prompt.question), context: whole(s.prompt.context), raw: s.prompt.raw === true, options: list(s.prompt.options).map((o) => whole(o.label)) } : null,
  model: s.model ? { name: text(s.model.display_name) ?? text(s.model.id), key: MODELS.find(([x]) => String(s.model.id).toLowerCase().includes(x))?.[0] ?? null } : null, effort: LEVELS.includes(s.effort) ? s.effort : null, auto: s.auto === true, jev: s.picked === 'jev' }
// ---- teams and shifts, with Full control (bin/phonemanage.mjs) ----
/** What a team has to do and who can come back into their conversations. */
export const pickWork = (w) => (w ? { tasks: list(w.tasks).map((t) => ({ id: text(t.id), title: text(t.title) || 'No title', status: text(t.status), owner: text(t.owner) })), done: num(w.done) ?? 0, back: list(w.back).map((x) => ({ name: text(x.name), stopped: x.stopped === true })) } : null)
/** What the form for a shift needs to know about a project. No folders. */
export const pickForm = (r) => (!r?.ok ? { ok: false, say: told(r?.say) } : { ok: true, name: text(r.name), bad: told(r.bad), dirty: r.dirty === true, until: text(r.until), off: text(r.off), list: r.list?.approved === true ? num(r.list.tasks) : null, resets: num(r.resets), profile: text(r.profile), after: text(r.after), sleep: text(r.sleep), rules: text(r.rules),
  commands: list(r.commands).map((c) => ({ line: text(c.line), on: c.on === true, fresh: c.fresh === true })), profiles: list(r.profiles).map((p) => ({ id: text(p.id), name: text(p.name), line: text(p.line) })) })
/** What was asked for and takes long, or lately did. */
export const pickJobs = (l) => list(l).map((j) => ({ id: text(j.id), key: text(j.key), what: whole(j.what), state: text(j.state), why: text(j.why), say: told(j.say) }))
/** Words of a program on the computer, for the person. */
export const told = (x) => (text(x) ? whole(x).slice(0, 600) : null)
/** An agent's commands and skills. text: one of Chatdeck's own, which puts this in the box. */
export const pickCommands = (r) => (r?.ok ? { ok: true, rows: list(r.rows).map((c) => ({ name: text(c.name), what: text(c.what), hint: text(c.hint), also: list(c.also).filter(text), text: text(c.own?.text) })) } : { ok: false, why: text(r?.why) })
/** The messages between two members, from the team's log. */
export const pickBetween = (t, all = false) => (t?.same === true ? { same: true } : !t ? null : { mark: num(t.size), earlier: t.earlier === true, items: list(t.items).map((e) => ({ from: text(e.from), at: Date.parse(e.t) || null, text: (all ? whole : words)(e.text) })).filter((x) => x.text) })
