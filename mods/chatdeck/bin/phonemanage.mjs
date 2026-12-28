// What the phone page does to teams and Night Shifts (specs/phone-page.md, Full control): start, pause, stop, resume and delete a team, its members and tasks; start and stop a shift, keep and discard a night.
// This program checks it against what is on the page and hands it to Chatdeck, which presses the same button as at the computer (lib/phonemanage.js). What is done is written down first.
import { handOver, phoneJobs } from './phonehand.mjs'
import { logged } from './phonelog.mjs'
import { MODELS, LEVELS } from './models.mjs'
import { RULES, typedText } from './phonerules.mjs'
import { unsaid } from './phonewarn.mjs'

const MIN = 60000, no = (why) => ({ ok: false, why }), unfit = no('unfit')
/** What was typed in a field of one line. */
const oneLine = (x, most = RULES.line) => typedText(String(x ?? '').replace(/\s+/g, ' '), most)
const names = (l) => l.join(', '), texts = (l) => (Array.isArray(l) ? l.filter((x) => typeof x === 'string') : [])

/** source: bin/phonedata.mjs. manage({ do, seen: [the warnings that were said], team | night | place, … }): { ok: true, later } or { ok: false, why, warn, say }, like act() in bin/phonesend.mjs. form(place): what the form for a shift needs. */
export function phoneManage(source, env = process.env, jobs = phoneJobs(), run = handOver(env), log = (x, f) => logged(env, x, f)) {
  const team = (f) => (x) => { const tm = source.team(x.team); return tm ? { key: 'team-' + tm.id, to: tm.name, ...f(tm, x) } : no('gone') }
  const night = (f) => (x) => { const n = source.night(x.night); return n ? { key: 'night-' + n.id, to: 'The night of ' + n.name + ' on ' + n.project, ...f(n, x) } : no('gone') }
  const plan = (word, said) => () => { const p = source.waits(); return p ? { key: 'shift', to: 'Night Shift', go: { id: p.id }, said } : no('changed') }
  const at = (place) => source.places().find((p) => p.id === place), beside = (place) => at(place) ?? (!place && !source.places().length ? { id: null } : null)
  /** What each asks of Chatdeck (go), how the list on the computer tells it (to, said), what has to be said first (warn), and how long it may take (most). */
  const PLAN = {
    // place: the project to work in; with project, the name of a new one, that one goes beside it, or into the home folder when nothing is open
    'project-new'({ place, project }) {
      const as = oneLine(project), p = beside(place); return as && p ? { key: 'new-project', to: 'New project ' + as, go: { place: p.id, project: as }, said: p.id ? 'Make it beside ' + p.name : 'Make it in the home folder', most: 2 * MIN } : unfit
    },
    'team-new'({ place, project, name, goal }) {
      const fresh = project ? oneLine(project) : null, p = fresh ? beside(place) : at(place), as = oneLine(name), what = typedText(goal, RULES.message); if (!p || !as || !what || (project && !fresh)) return unfit
      return { key: 'new-team', to: 'New team ' + as, go: { place: p.id, name: as, goal: what, ...(fresh && { project: fresh }) }, said: 'Start in ' + (fresh ? 'the new project ' + fresh : p.name) + ': ' + what, most: 4 * MIN }
    },
    'team-pause': team((tm) => (tm.lead ? { go: {}, said: 'Pause the team' } : no('changed'))),
    'team-stop': team((tm) => (tm.live.length ? { go: {}, said: 'Stop the team', warn: ['stop'] } : no('changed'))),
    'team-delete': team(() => ({ go: {}, said: 'Delete the team', warn: ['remove'], most: 2 * MIN })),
    'team-lead': team((tm) => (tm.lead ? no('changed') : { go: {}, said: 'Start a fresh lead', most: 2 * MIN })),
    'team-resume': team((tm, x) => { const back = source.work(tm.id).back.map((y) => y.name), l = texts(x.names).filter((n) => back.includes(n)); return l.length ? { go: { names: l }, said: 'Resume ' + names(l), most: 6 * MIN } : no('changed') }),
    'member-new': team((_tm, x) => {
      const name = oneLine(x.name), task = typedText(x.task, RULES.message), role = oneLine(x.role), pick = (y, l) => !y || l.includes(y); if (!name || !task || !pick(x.model, MODELS.map(([m]) => m)) || !pick(x.effort, LEVELS)) return unfit
      return { go: { name, task, role, model: x.model || null, effort: x.effort || null }, said: 'Add ' + name + ': ' + task, most: 3 * MIN }
    }),
    'member-stop': team((tm, x) => (tm.live.includes(x.name) && x.name !== 'lead' ? { go: { name: x.name }, said: 'Stop ' + x.name, warn: ['end'], most: 2 * MIN } : no('changed'))),
    'task-new': team((tm, x) => { const title = oneLine(x.title, RULES.title), who = x.who || null; return title && (!who || tm.live.includes(who)) ? { go: { title, who }, said: 'New task' + (who ? ' for ' + who : '') + ': ' + title, most: 3 * MIN } : unfit }),
    'shift-start'(x) {
      const p = at(x.place), after = x.after === true; if (!p) return unfit
      const o = { place: x.place, notes: typedText(x.notes, RULES.message), profile: oneLine(x.profile), commands: [...texts(x.commands), oneLine(x.more, RULES.message)].filter(Boolean), offLimits: oneLine(x.off, RULES.message).split(',') }
      return { key: 'shift', to: 'Night Shift', go: after ? { ...o, after } : { ...o, until: oneLine(x.until), list: x.list === true }, said: 'Start on ' + p.name + (after ? ' after the reset' : ', until ' + oneLine(x.until)) + (o.commands.length ? '. It may run: ' + o.commands.join('; ') : ''), most: 3 * MIN }
    },
    'shift-stop': () => (source.shiftRuns() ? { key: 'shift', to: 'Night Shift', go: {}, said: 'Stop the shift', warn: ['finish'] } : no('changed')),
    'shift-now': plan('now', 'Start the waiting shift now'), 'shift-cancel': plan('cancel', 'Cancel the waiting shift'),
    'night-keep': night((n, x) => {
      if (n.state !== 'waiting') return no('changed'); if (x.tasks == null) return { go: { dir: n.dir }, said: 'Keep all', warn: ['keep'], most: 50 * MIN }
      const l = n.tasks.filter((t) => texts(x.tasks).includes(t.id)); return l.length ? { go: { dir: n.dir, tasks: l.map((t) => t.id) }, said: 'Keep only: ' + l.map((t) => t.title).join('; '), warn: ['keep'], most: 50 * MIN } : unfit
    }),
    'night-discard': night((n) => (['waiting', 'empty'].includes(n.state) ? { go: { dir: n.dir }, said: 'Discard', warn: ['discard'], most: 2 * MIN } : no('changed'))),
    'night-back': night((n) => (n.state === 'aside' ? { go: { dir: n.dir }, said: 'Bring back', most: 2 * MIN } : no('changed'))),
  }
  return {
    async manage(given) {
      const what = given?.do; if (!Object.hasOwn(PLAN, what)) return unfit
      const p = PLAN[what](given); if (!p.go) return no(p.why)
      return unsaid(p.warn ?? [], given) ?? jobs.run(p.key, p.to + ': ' + p.said, () => log({ to: p.to, said: p.said }, async () => { const r = await run({ ...p.go, ...(given.team && { team: given.team }), do: what }, RULES.handOver, p.most ?? 2 * MIN); source.fresh(); return r }))
    },
    form: (place) => (at(place) ? run({ do: 'shift-form', place }, RULES.handOver, MIN) : null),
    jobs: jobs.list,
  }
}
