// What the phone page does to an agent (specs/phone-page.md, Full control): write to it, stop it, answer what it asks on its screen, see to the messages that wait,
// change its model or effort. This program checks it and hands it to Chatdeck, which does it the way the same button at the computer does (lib/phonedo.js). What is
// done is written down first.
import { createHash } from 'node:crypto'
import { handOver, phoneJobs } from './phonehand.mjs'
import { logged } from './phonelog.mjs'
import { MODELS, LEVELS, effortName } from './models.mjs'
import { RULES, typedText } from './phonerules.mjs'
import { warningsFor, promptWarnings, promptKey, unsaid } from './phonewarn.mjs'
import { slashName } from './commands.mjs'
import { isCommand, ownRows } from './slash.mjs'
import { withFiles, namesOnly } from './attach.mjs'
import { list } from './slashio.mjs'
import { listAll, planFor } from './commandsio.mjs'

/** The commands and skills of agents, as the list in the chat has them: { ok, rows } or { ok: false, why }. Chatdeck's own ones are there when they are a text to send or run something for a team. */
export function phoneCommands(ask = list, own = listAll, clock = Date.now) {
  const known = new Map() // folder: { at, answer }
  return async (folder) => {
    if (!folder) return { ok: false, why: 'This conversation has no list of commands.' }
    let k = known.get(folder); if (!k || clock() - k.at > 60000) { k = { at: clock(), answer: ask(folder) }; known.set(folder, k) }
    const r = await k.answer; if (!r.ok) { known.delete(folder); return r }
    return { ok: true, rows: [...r.rows, ...ownRows(own().filter((c) => c.kind !== 'action'))] }
  }
}
const QUEUE = { now: 'Send now', all: 'Send all now', up: 'Move up', remove: 'Remove' }
/** source: bin/phonedata.mjs, with kept(id) of bin/phonefiles.mjs. run(x, wait): gives it to Chatdeck. log: bin/phonelog.mjs.
 *  jobs: bin/phonehand.mjs, for a command that takes long. check(id, { team, cwd }): what a command of Chatdeck's own would run.
 *  act(team, who, { do, seen: [the warnings that were said], … }): { ok: true } or { ok: false, why: 'gone' | 'unfit' | 'lost' | 'changed' | 'warn' (warn: which) | 'asks' | 'off' | 'closed' | 'unsure' }.
 *  state(team, who): how it stands now, as lib/phonedo.js tells it, its prompt with an id; or null. */
export function phoneActs(source, commands, env = process.env, jobs = phoneJobs(), run = handOver(env), log = (x, f) => logged(env, x, f), check = planFor, own = listAll) {
  const last = new Map(), no = (why) => ({ ok: false, why }) // address: what state() gave last
  /** One of Chatdeck's own that runs something, such as Release: the same check as at the computer, then the exact line is said before it runs. */
  function command(x, c, given) {
    const tm = { team: x.team ?? 'chatdeck', cwd: x.folder ?? '' }, p = check(c.id, tm); if (!p.ok) return { ok: false, why: 'told', say: p.why }
    if (given.line !== p.line || unsaid(['command'], given)) return { ok: false, why: 'warn', warn: ['command'], say: p.line }
    return { later: 'command-' + tm.team, go: { do: 'command', id: c.id, team: tm.team, folder: tm.cwd }, said: c.name + ': ' + p.line }
  }
  /** What each asks of Chatdeck, how the list on the computer tells it, and what has to be said first. */
  const plan = {
    async send(x, given) {
      const ids = given.files ?? [], alone = given.text === '' && ids.length > 0, text = typedText(given.text, RULES.message); if ((!text && !alone) || !Array.isArray(ids) || ids.length > RULES.files) return no('unfit')
      const mine = !ids.length && own().find((c) => c.kind === 'team' && slashName(c) === text); if (mine) return command(x, mine, given)
      const files = ids.map(source.kept); if (files.includes(null)) return no('lost')
      const r = isCommand(text) ? await commands(x.folder) : null, go = withFiles(text, files.map((f) => f.path)); return { go: { text: go }, said: namesOnly(go), warn: warningsFor(x, text, r?.rows) }
    },
    stop: () => ({ go: {}, said: 'Stop' }),
    queue(x, { op, id }) {
      if (!Object.hasOwn(QUEUE, op)) return no('unfit')
      const q = last.get(x.addr)?.queue ?? [], it = op === 'all' ? q[0] : q.find((y) => y.id === id); return it ? { go: { op, id }, said: QUEUE[op] + (op === 'all' ? '' : ': ' + namesOnly(it.text)) } : no('changed')
    },
    pick(x, { prompt, n }) {
      const d = last.get(x.addr)?.prompt; if (!d || d.id !== prompt) return no('changed')
      if (d.raw ? !['enter', 'esc'].includes(n) : !Number.isInteger(n) || !d.options[n]) return no('unfit')
      return { go: { seen: d, n }, about: d.question || 'What it asks', said: d.raw ? { enter: 'Enter', esc: 'Esc' }[n] : d.options[n].label, warn: promptWarnings(d, n) }
    },
    model(x, { name }) { const m = MODELS.find(([y]) => y === name); return m ? { go: { name }, said: 'Model: ' + m[1] } : no('unfit') },
    effort: (x, { name }) => (LEVELS.includes(name) ? { go: { name }, said: 'Effort: ' + effortName(name) } : no('unfit')),
  }
  return {
    async act(team, who, given) {
      const x = source.agent(team, who); if (!x) return no('gone'); if (!Object.hasOwn(plan, given?.do)) return no('unfit')
      const p = await plan[given.do](x, given); if (!p.go) return p
      const go = (...a) => log({ to: x.to, ...(p.about && { about: p.about }), said: p.said }, () => run({ addr: x.addr, do: given.do, ...p.go }, ...a))
      return unsaid(p.warn ?? [], given) ?? (p.later ? jobs.run(p.later, p.said, () => go(RULES.handOver, 35 * 60000)) : go())
    },
    async state(team, who) {
      const x = source.agent(team, who), r = x && await run({ addr: x.addr, do: 'look' }, RULES.look); if (!r?.ok) return null
      if (r.prompt) r.prompt.id = createHash('sha256').update(promptKey(r.prompt)).digest('hex').slice(0, 16)
      last.set(x.addr, r); return r
    },
  }
}
