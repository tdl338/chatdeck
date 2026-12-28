// Teams and Night Shifts with Full control: the buttons and forms that start, pause, stop and resume them, and what becomes of a night. The computer does it the way its own buttons do
// (bin/phonemanage.mjs), and decides what needs a warning first.
import { el } from '/el.js'
import { acting, WENT } from '/acts.js'
import { former, pickRow } from '/form.js'
import { clock } from '/looks.mjs'
import { MODELS, LEVELS, effortName } from '/models.mjs'
import { RULES } from '/phonerules.mjs'

const STATUS = { todo: 'to do', doing: 'being worked on', review: 'in review', blocked: 'stuck', done: 'done' }
const TITLES = { project: 'New project', team: 'New team', shift: 'New Night Shift', member: 'New member', task: 'New task' }, GO = { project: 'Make the project', team: 'Start the team', shift: 'Start the shift', member: 'Start the member', task: 'Add the task' }
const row = (...kids) => el('div.does', null, ...kids), quiet = (...x) => el('p.quiet', null, ...x)
/** data(): what /data gave. post(x) and get(path) ask the computer; null: the page is shut. at(): { team, night, form } that is open. changed(): show it again. look(): get /data again. goTo(…names). fold(id, title, line, inside): a section that opens. */
export function managing({ data, post, get, at, changed, look, goTo, fold }) {
  let work = null, forms = new Map(), about = new Map(), ticks = null, some = null, turn = 0 // work: { id, … } of the team that is open. forms: by what they make. about: what is known of a project, by its place. ticks: who comes back. some: the tasks of a night to keep
  const again = () => { turn++; changed() }
  const FRESH = 'new' // in place of a project: one that has to be made
  const acts = acting({ changed: again, async send({ values, ...given }) {
    const f = values && forms.get(given.form), none = f?.missing(); if (none) return { ok: false, why: 'told', say: 'Fill in "' + none + '" first.' }
    return post({ ...values, ...given, ...(values && (values.place === FRESH || given.form === 'project' ? { place: values.beside || data().now.homes[0]?.id || null } : { project: null })), ...(values?.when === 'after' && { after: true }) })
  }, done(x) { if (x.form) { forms.delete(x.form); goTo(...(x.team ? ['team', x.team] : [])) } if (x.do.startsWith('night')) some = null; ticks = null; look(); refresh() } })
  const go = (key, label, given, cls = '.wide') => acts.button(key, label, given, cls)
  /** How something that takes long is getting on. */
  const job = (j) => (j.state === 'failed' ? el('p.warn', { role: 'alert' }, 'Didn\'t work. ' + j.what + '. ' + (j.say ?? WENT[j.why] ?? WENT.unsure)) : el('p.job' + (j.state === 'busy' ? '.busy' : ''), { role: 'status' }, (j.state === 'busy' ? 'Working on it. ' : 'Done. ') + j.what + (j.say ? '. ' + j.say : '')))
  const jobs = (key) => data().jobs.filter((j) => !key || j.key === key).map(job)

  // ---- a team ----
  function resume(id) {
    const back = work.back; if (!back.length) return []; ticks ??= new Set(back.filter((x) => !x.stopped).map((x) => x.name))
    return [quiet('These members ended. They can go on in their own conversations.'), el('div.card', { role: 'group', ariaLabel: 'Who comes back' }, back.map((x) => pickRow('back-' + x.name, ticks.has(x.name), true, () => { if (!ticks.delete(x.name)) ticks.add(x.name); again() }, x.name, x.stopped && el('div.quiet', null, 'stopped on purpose')))),
      ticks.size > 0 && go('t-resume', 'Resume ' + ticks.size, { do: 'team-resume', team: id, names: [...ticks] }), ...acts.about('t-resume')]
  }
  const LABEL = { 'team-stop': () => 'Stop the team', 'team-delete': () => 'Delete the team', 'member-stop': (x) => 'Stop ' + x.name }
  const said = (start) => acts.about(start, (x) => LABEL[x.do](x))
  const lead = (id) => [go('t-lead', work.back.some((x) => x.name === 'lead') ? 'Start a fresh lead' : 'Start a lead', { do: 'team-lead', team: id }), ...acts.about('t-lead')], remove = (id) => [go('t-delete', 'Delete the team…', { do: 'team-delete', team: id }), ...said('t-delete')]
  const tasks = (id) => fold('tasks', 'Tasks', work.tasks.length ? work.tasks.length + ' open' : work.done ? 'all done' : 'none', () => el('div.card.part', null, work.tasks.length ? work.tasks.map((t) => el('div.task', null, el('div', null, t.title), el('div.quiet', null, [STATUS[t.status] ?? t.status, t.owner].filter(Boolean).join(', ')))) : quiet(work.done ? 'Everything is done.' : 'Nothing is on the board.'),
    work.tasks.length > 0 && work.done > 0 && quiet(work.done + ' done'), el('button.go.wide', { type: 'button', id: 'new-task', onclick: () => goTo('new', 'task', id) }, 'New task')))
  /** Under a team at work: its tasks, and what can be done to it. */
  function team(id) {
    const x = data().now.teams.find((t) => t.id === id), rest = !x && data().now.resting.find((t) => t.id === id); if (work?.id !== id) return [...jobs('team-' + id), (x || rest) && quiet('Asking the computer about this team…')]
    if (rest) return [...jobs('team-' + id), quiet('Nobody of this team is at work.'), ...resume(id), ...lead(id), ...remove(id)]
    if (!x) return jobs('team-' + id)
    const helpers = x.members.filter((m) => m.role !== 'lead'), has = helpers.length < x.members.length
    return [...jobs('team-' + id), el('div.folds', null, tasks(id), fold('manage', 'Change the team', work.back.length ? work.back.length + ' can come back' : 'add, pause, stop', () => el('div.card.part', null,
      el('button.go.wide', { type: 'button', id: 'new-member', onclick: () => goTo('new', 'member', id) }, 'Add a member'), ...resume(id), ...(has ? [go('t-pause', 'Pause the team', { do: 'team-pause', team: id }), ...acts.about('t-pause'), acts.well('t-pause') && quiet('Asked. The lead tells everyone to stop after their step. Write to the lead to go on.')] : lead(id)),
      ...(helpers.length ? [el('div.quiet.which', null, 'Stop one member'), row(...helpers.map((m) => go('m-' + m.name, m.name, { do: 'member-stop', team: id, name: m.name }, ''))), ...said('m-')] : []), go('t-stop', 'Stop the team…', { do: 'team-stop', team: id }), ...said('t-stop'), ...remove(id))))]
  }
  /** Among the teams of the main page: those at rest, and a new one. */
  const teams = () => [...data().now.resting.map((t) => el('button.row', { type: 'button', onclick: () => goTo('team', t.id) }, el('div.grow', null, t.name), el('span.quiet', null, 'not at work'), el('span.go-on', null, '›'))), el('div.part', null, el('button.go.wide', { type: 'button', id: 'new-team', onclick: () => goTo('new', 'team') }, 'New team'))]

  // ---- a shift ----
  function shift() {
    const v = data().shift, about = (k, n) => acts.about(k, () => n), out = jobs('shift')
    if (v?.phase === 'planned') return [...out, go('s-now', 'Start it now', { do: 'shift-now' }), ...about('s-now'), go('s-cancel', 'Cancel it', { do: 'shift-cancel' }), ...about('s-cancel')]
    if (v?.lead && v.phase !== 'over') return v.phase === 'closing' ? out : [...out, acts.well('s-stop') ? quiet('Asked. It clocks out now and writes the briefing.') : go('s-stop', 'Stop the shift…', { do: 'shift-stop' }), ...about('s-stop', 'Stop the shift')]
    return v?.phase === 'starting' ? out : [...out, el('button.go.wide', { type: 'button', id: 'new-shift', onclick: () => goTo('new', 'shift') }, 'New Night Shift')]
  }
  /** Under a briefing: keep it, keep some of it, or not. brief: what /briefing gave. */
  function night(id, brief) {
    const n = data()?.nights.find((x) => x.id === id), key = 'night-' + id; if (!n || !brief?.tasks) return []
    const out = jobs(key), busy = data().jobs.some((j) => j.key === key && j.state === 'busy'), give = (word, more) => ({ do: 'night-' + word, night: id, ...more }), names = { 'night-keep': (x) => (x.tasks ? 'Keep ' + x.tasks.length + ' of ' + brief.tasks.length : 'Keep all'), 'night-discard': () => 'Discard' }, about = (k) => acts.about(k, (x) => names[x.do](x))
    if (busy) return [...out, quiet('It is tested together with your project first, which can take minutes. You can close the page: it goes on.')]
    if (n.state === 'aside') return [...out, quiet('Set aside. Your project didn\'t change, and the work can be brought back for 30 days.'), go('n-back', 'Bring back', give('back')), ...about('n-back')]
    if (n.state === 'kept' || n.state === 'some') return [...out, quiet(n.state === 'some' ? 'You kept part of this night. It is in your project now.' : 'You kept this night. It is in your project now.', ' The briefing on the computer says how to take it out again.')]
    if (n.state !== 'waiting') return n.state === 'empty' ? [...out, go('n-discard', 'Discard', give('discard')), ...about('n-discard')] : out
    if (some) return [...out, quiet('Choose what to keep. The rest is set aside for 30 days.'), el('div.card', { role: 'group', ariaLabel: 'What to keep' }, brief.tasks.map((t) => pickRow('keep-' + t.id, some.has(t.id), true, () => { if (!some.delete(t.id)) some.add(t.id); again() }, t.title, t.done && el('div.quiet', null, t.done)))),
      some.size > 0 && go('n-some', 'Keep ' + some.size, give('keep', { tasks: [...some] }), '.wide.main'), ...about('n-some'), el('button.go.wide', { type: 'button', id: 'keep-back', onclick: () => { some = null; again() } }, 'Back')]
    return [...out, go('n-keep', 'Keep all', give('keep'), '.wide.main'), ...about('n-keep'), brief.tasks.length > 1 && el('button.go.wide', { type: 'button', id: 'keep-some', onclick: () => { some = new Set(brief.tasks.map((t) => t.id)); again() } }, 'Keep some…'), go('n-discard', 'Discard…', give('discard')), ...about('n-discard')]
  }

  // ---- the forms ----
  /** What a new project needs: a name, and where, when there is a choice. */
  const project = (key) => [{ key: 'project', name: key, kind: 'line', most: RULES.line, need: true, note: 'An empty folder with Git in it, ' + (data().now.homes.length ? 'beside your other projects.' : 'in Projects in your home folder.') }, ...(data().now.homes.length > 1 ? [{ key: 'beside', name: 'Where', kind: 'one', more: true, of: data().now.homes.map((h, i) => ({ id: i ? h.id : '', name: 'Beside ' + h.name })) }] : [])]
  const places = () => data().now.spaces.filter((s) => s.id).map((s) => ({ id: s.id, name: s.name })), FIELDS = {
    project: () => project('Name'),
    team: (v) => [{ key: 'place', name: 'Project', kind: 'one', of: [...places(), { id: FRESH, name: 'A new project…' }], need: true }, ...(v.place === FRESH ? project('Name of the new project') : []), { key: 'name', name: 'Name of the team', kind: 'line', most: RULES.line, need: true }, { key: 'goal', name: 'What should it do?', kind: 'long', most: RULES.message, need: true, note: 'The lead plans the work and starts the members it needs.' }],
    member: () => [{ key: 'name', name: 'Name', kind: 'line', most: RULES.line, need: true, hint: 'one word, like tester' }, { key: 'task', name: 'What is it responsible for?', kind: 'long', most: RULES.message, need: true }, { key: 'role', name: 'Role', kind: 'line', most: RULES.line, hint: 'implementer', more: true },
      { key: 'model', name: 'Model', kind: 'one', more: true, of: [{ id: '', name: 'Automatic' }, ...MODELS.map(([id, name]) => ({ id, name }))], note: 'You don\'t have to choose one: Jev does, or its role.' }, { key: 'effort', name: 'Effort', kind: 'one', more: true, of: [{ id: '', name: 'Automatic' }, ...LEVELS.map((id) => ({ id, name: effortName(id) }))] }],
    task: (v, id) => [{ key: 'title', name: 'Task', kind: 'line', most: RULES.title, need: true }, { key: 'who', name: 'For', kind: 'one', of: [{ id: '', name: 'Whoever is free' }, ...(data().now.teams.find((t) => t.id === id)?.members.map((m) => ({ id: m.name, name: m.name })) ?? [])] }],
    shift(v) {
      const p = about.get(v.place), out = [{ key: 'place', name: 'Project', kind: 'one', of: places(), need: true }]; if (!p?.ok || p.bad) return out
      const after = v.when === 'after', prof = p.profiles.find((x) => x.id === v.profile)
      if (p.list && p.resets) out.push({ key: 'when', name: 'Starts', kind: 'one', of: [{ id: 'now', name: 'Now' }, { id: 'after', name: 'After my limit resets, at ' + clock(p.resets + 5 * 60000) }], note: after ? 'It works through its Reset List, and nothing else.' : null })
      if (!after) out.push({ key: 'until', name: 'Ends at', kind: 'line', most: 10, need: true, hint: '7:00' }); if (p.list && !after) out.push({ key: 'list', name: 'Work through its Reset List, ' + p.list + (p.list === 1 ? ' task' : ' tasks') + ', and nothing else', kind: 'yes' })
      return [...out, { key: 'profile', name: 'Profile', kind: 'one', of: p.profiles, note: prof?.line }, { key: 'notes', name: 'Notes for this shift', kind: 'long', most: RULES.message, more: true, hint: 'Focus on…, don\'t touch…' },
        { key: 'commands', name: 'Commands it may run to check its work', kind: 'any', more: true, of: p.commands.map((c) => ({ id: c.line, name: c.line, note: c.fresh ? 'new suggestion' : null })), note: v.commands?.length ? null : 'Without tests, it only writes documentation, research and tests.' }, { key: 'more', name: 'Another command', kind: 'line', most: 200, more: true }, { key: 'off', name: 'Leave alone', kind: 'line', most: 1000, more: true, hint: 'Folders or files, separated by commas' }]
    } }
  async function lookAt(f) {
    const place = f.v.place; if (!place || about.get(place)?.ok) return fill(f, about.get(place)); about.set(place, null); again()
    let r; try { r = await get('/form/' + encodeURIComponent(place)); if (!r) return } catch { r = { ok: false } } about.set(place, r); if (f.v.place === place) fill(f, r); again()
  }
  function fill(f, p) { if (p?.ok) Object.assign(f.v, { until: p.until, off: p.off, profile: p.profile, list: Boolean(p.list), when: 'now', commands: p.commands.filter((c) => c.on).map((c) => c.line) }) }
  /** The form that is open: { what, team }. */
  function form({ what, team: id }) {
    if (id && !data().now.teams.some((t) => t.id === id)) return [quiet('This team isn\'t at work any more.')]
    if (!forms.has(what)) forms.set(what, former((v) => FIELDS[what](v, id), (key) => { if (what === 'shift' && key === 'place') lookAt(f); if (key === 'when') { const p = about.get(f.v.place); f.v.profile = f.v.when === 'after' ? p.after : p.profile } again() }))
    const f = forms.get(what), p = what === 'shift' && about.get(f.v.place), wait = what === 'shift' && !p?.ok, warn = (x) => x && el('p.warn', { role: 'alert' }, x)
    if (what === 'shift' && !places().length) return [quiet('A Night Shift needs a project that is open in Chatdeck.')]
    return [...jobs(what === 'team' || what === 'project' ? 'new-' + what : what === 'shift' ? 'shift' : 'team-' + id), what === 'shift' && quiet('A team works on one project while you\'re away, on a separate copy. Your project doesn\'t change until you say so.'), ...f.draw(), f.v.place && what === 'shift' && p === null && quiet('Looking at the project…'),
      ...(p ? [warn(p.bad ?? (p.ok ? null : p.say ?? 'Couldn\'t look at this project. Try again.')), p.dirty && warn('Your project has changes that aren\'t committed. The night won\'t include them.'), warn(p.sleep), p.rules && quiet(p.rules)] : []), !wait && !p?.bad && go('f-go', GO[what], { do: what === 'shift' ? 'shift-start' : what + '-new', form: what, values: f.v, ...(id && { team: id }) }, '.wide.main'), ...acts.about('f-go')]
  }
  /** Asks what a team that is open has to do. */
  async function refresh() {
    const { team: id } = at(); if (!id) { work = null; return } if (work && work.id !== id) { work = null; ticks = null }
    let r; try { r = await get('/work/' + encodeURIComponent(id)) } catch { return } if (!r || at().team !== id) return
    const next = { id, ...r }; if (JSON.stringify(next) !== JSON.stringify(work)) { work = next; changed() }
  }
  /** Under the open projects of the main page. */
  const projects = () => el('div.part', null, el('button.go.wide', { type: 'button', id: 'new-project', onclick: () => goTo('new', 'project') }, 'New project'))
  return { team, teams, projects, shift, night, form, refresh, jobs, title: (what) => TITLES[what],
    /** Changes when a form or a choice has to be drawn again. */
    stand: () => turn + JSON.stringify(data()?.jobs ?? []),
    /** Another page was opened. */
    moved() { acts.clear(); some = null; ticks = null; for (const x of forms.keys()) if (x !== at().form) forms.delete(x); if (!at().form) about.clear(); refresh() },
    /** Nothing of what was typed or shown stays. */
    clear() { acts.clear(); work = null; ticks = null; some = null; forms = new Map(); about = new Map() } }
}
