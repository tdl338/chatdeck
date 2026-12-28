#!/usr/bin/env node
// A Night Shift from clock-in to clock-out (specs/night-shift.md). The Lead plans and reviews; workers do one task
// at a time, each in its own copy of the project. Plain code; the only AI is the agents it starts.
//   node nightshift.mjs sample <new folder>      a small project to try it on
//   node nightshift.mjs start --project <folder> --minutes 20 [--allow "npm test"]... [--workers 2] [--notes "focus on X"] [--off-limits src/billing]...
//   node nightshift.mjs stop | status
// It stays in this terminal. Stop, or Ctrl+C, clocks out properly. If it is cut off, the next start (or status) writes that shift's documents.
import { mkdirSync, writeFileSync, appendFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { join, resolve, basename, relative } from 'node:path'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { selfCheck, anyFile, judge, badApproval, nightEnv, nightSettings, loadedPlugins, realPlace, NIGHT_ARGS } from './nightguard.mjs'
import { plugins, runClaude } from './nightclaude.mjs'
import { leadPrompt, workerPrompt, closingPrompt } from './nightprompts.mjs'
import { stepKeeper } from './nightview.mjs'
import { git, openNight, openTask, mainBranch, wasThere, waitingNights, snapshotTask, nightCommits, tidy, closeFolder, signer, taskOf, trialDir } from './nightrepo.mjs'
import { nightHome, projectHome, record, events, refusals, standing, runChecks, prepare, worse, limitsNow, weekFull, limitWatch, tellOutcome, runningFile, settingsOf, saveSettings, docOf } from './nightstate.mjs'
import { alive, isMain } from './program.mjs'
import { readJson, writeJson } from './store.mjs'
import { briefing, handoff, shiftLog, decisionText } from './nightdocs.mjs'
import { LIMITS, FIRST_PROFILES, span } from './profiles.mjs'
import { approvedList, spend } from './resetlist.mjs'
import { projectOf } from './project.mjs'
import { waitingWork } from './nightmorning.mjs'
import { statusText } from './nightlead.mjs'
import { some, clock } from './looks.mjs'

export const WAITING_MAX = 3
const LEAD_TOOL = fileURLToPath(new URL('./nightlead.mjs', import.meta.url)).replace(/\\/g, '/')
const TOOLS = 'Bash,Read,Edit,Write,Grep,Glob,WebSearch,WebFetch'
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const checksLine = (l) => '  Tests and checks: ' + (l.map((x) => x.line + ' ' + (x.ok ? 'passes' : 'fails' + (x.failed ? ' (' + x.failed + ')' : ''))).join(', ') || 'none') + '.'
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
export class CannotStart extends Error {} // how: 'limit' or 'stopped' when that is the reason, so another project shouldn't start either

/** When the parts of a shift end. Long shifts stop beginning tasks 30 minutes before the work ends; a short one keeps the same shape. */
export function times(now, minutes) {
  const total = Math.min(minutes, LIMITS.minutes[1]), closing = clamp(total * 0.2, 2, 15), work = total - closing
  return { start: now, end: now + total * 60000, workUntil: now + work * 60000, lastBegin: now + (work - Math.min(30, work * 0.3)) * 60000, workerUntil: now + (work - clamp(work * 0.15, 0.75, 10)) * 60000 }
}

// ---- what to work on ----
function tasksFor(repo, night, env) {
  const url = git(repo, ['remote', 'get-url', 'origin'], { ok: true }).out.trim()
  if (/github\.com[:/]/.test(url)) { // read once, now, with the person's login; the agents have none
    const slug = url.replace(/^.*github\.com[:/]/, '').replace(/\.git$/, '')
    const r = spawnSync('gh', ['issue', 'list', '--repo', slug, '--label', 'night-shift', '--state', 'open', '--limit', '30', '--json', 'number,title,body'], { encoding: 'utf8', env, timeout: 30000, windowsHide: true })
    let l = []; try { l = JSON.parse(r.stdout) } catch {}
    if (l.length) return { from: some(l.length, 'GitHub issue') + ' labelled night-shift', text: l.map((i) => '## Issue ' + i.number + ': ' + i.title + '\n\n' + String(i.body || '').slice(0, 4000)).join('\n\n') }
  }
  const b = git(repo, ['show', night.start + ':BACKLOG.md'], { ok: true })
  return b.code === 0 ? { from: 'BACKLOG.md', text: b.out } : { from: null, text: '' }
}
/** The commands this project most likely wants approved. */
export function suggestCommands(repo) {
  const s = readJson(join(repo, 'package.json'))?.scripts || {}
  // The type check goes by several names; one is enough. One that keeps watching never ends, so it is no check.
  const types = ['typecheck', 'type-check', 'check-types', 'check:types', 'tsc'].find((k) => s[k] && !/(^|\s)(-w|--watch)(\s|$)/.test(s[k]))
  return ['test', types, 'build', 'lint'].filter((k) => s[k]).map((k) => (k === 'test' ? 'npm test' : 'npm run ' + k)).filter((c) => !badApproval(c))
}

// ---- clock out ----
/** Both documents, the decision log and the shift log. Works from the records alone, so also after a crash. */
export function writeDocs(dir, { cut = false } = {}) {
  const s = readJson(join(dir, 'shift.json')), evs = events(dir), st = standing(evs), home = s.home, end = st.ended
  const f = { project: basename(s.repo), repo: s.repo, name: s.night.name, start: new Date(s.start0).toISOString(), end: end?.at || evs.at(-1).at, why: end?.why || 'it was cut off', cut, night: s.night, endCommit: git(s.repo, ['rev-parse', s.night.branch]).out.trim(), standing: st, commits: nightCommits(s.night), refused: refusals(dir), worse: worse(st.checks.start, st.checks.end), warnings: s.warnings, notes: s.notes, workers: s.workers }
  // The clock-in test of the guard is Chatdeck's own, not something the Lead tried.
  f.refused = f.refused.filter((r) => r.who !== 'self-check')
  for (const d of ['briefings', 'handoffs', 'shift-log']) mkdirSync(join(home, d), { recursive: true })
  const out = { briefing: docOf(s, 'briefing'), handoff: docOf(s, 'handoff'), log: join(home, 'shift-log', s.night.name + '.md'), decisions: join(home, 'decision-log.md') }
  writeFileSync(out.briefing, briefing(f)); writeFileSync(out.handoff, handoff(f)); writeFileSync(out.log, '# Shift log: ' + f.project + ', ' + f.name + '\n\n' + shiftLog(evs, refusals(dir)))
  if (!readJson(join(dir, 'logged.json'))) { appendFileSync(out.decisions, (existsSync(out.decisions) ? '' : '# Decision log: ' + f.project + '\n\n') + '## ' + s.night.name + '\n\n' + (st.decisions.map((d) => '### ' + d.choice + '\n\n' + decisionText(d) + '\n').join('\n') || 'No decisions recorded.\n') + '\n'); writeJson(join(dir, 'logged.json'), true) }
  return out
}
/** Saves the work of every task still open, says so in the records, and takes the agents' folders away. The night branch and the saved branches stay. */
function leaveOpen(s, st, why) {
  for (const t of st.open) { const k = taskOf(s.night, t.id), there = existsSync(k.worktree); record(s.dir, 'park', { id: t.id, unfinished: true, why: why + (t.state === 'reported' ? ' It was ready, but not reviewed.' : ''), next: t.state === 'reported' ? 'Review the saved work: the worker reported it as complete and the checks passed.' : 'Look at the saved work, then finish this: ' + t.plan, decision: null, snapshot: there ? snapshotTask(s.night, k, t.id, t.title) : null }) }
}
function clearFolders(s) { for (const t of standing(events(s.dir)).tasks) { const k = taskOf(s.night, t.id); closeFolder(s.night, k.worktree, k.branch) } closeFolder(s.night, trialDir(s.night)); closeFolder(s.night, s.task.worktree, s.task.branch) }
/** Finishes what a cut-off shift left: its documents, from the records, without AI. */
export function recover(env = process.env) {
  const r = readJson(runningFile(env)); if (!r || alive(r.pid)) return null
  const done = (docs) => { rmSync(runningFile(env), { force: true }); return docs }
  if (!r.dir || !existsSync(join(r.dir, 'shift.json'))) return done(null)
  const s = readJson(join(r.dir, 'shift.json')), st = standing(events(r.dir))
  tidy(s.night.worktree)
  leaveOpen(s, st, 'The shift was cut short.')
  if (!st.ended) record(r.dir, 'end', { why: 'it was cut off (the computer or the terminal was closed)', how: 'broke' })
  clearFolders(s); return done(writeDocs(r.dir, { cut: true }))
}

// ---- the shift ----
/** o: { project, minutes, allow, notes, offLimits, noTests, workers, internet, week, five (percent of a limit it may use; five: null for no limit), profile (its name), list (the approved Reset List: { id, tasks, text }), after (it starts after a reset of the 5-hour limit: `five` is then a part of that whole new limit, whoever used it, and the shift ends with it), several (one of several projects that share a profile's limits: week and five are what is left of them), model, workerModel, keep, env, claude, say, now } */
export async function shift(o) {
  const env = o.env || process.env, say = o.say || console.log, claude = o.claude || ['claude'], stop = (m, more = {}) => { throw Object.assign(new CannotStart(m), more) }
  const old = recover(env); if (old) say('The last shift was cut short. Its briefing: ' + old.briefing + '\n')
  const run = readJson(runningFile(env)); if (run) stop('A Night Shift is already running on ' + run.project + '. One at a time.')
  if (!(o.minutes >= 5)) stop('Say how long: --minutes 20 (at least 5).')
  const repo = projectOf(o.project || '.')?.repo; if (!repo) stop('That isn\'t a git project: ' + resolve(o.project || '.'))
  let main; try { main = mainBranch(repo) } catch (e) { stop('It can\'t start: ' + e.message + '.') }
  const home = projectHome(repo, env)
  const set = { commands: null, workers: 2, offLimits: [], internet: true, keep: [], ...settingsOf(repo, env) }
  if (o.allow?.length) set.commands = o.allow; if (o.noTests) set.commands = []; if (o.offLimits?.length) set.offLimits = o.offLimits; if (o.keep?.length) set.keep = o.keep; if (o.workers != null) set.workers = o.workers; if (o.internet != null) set.internet = o.internet
  const cap = { week: o.week ?? FIRST_PROFILES[0].week, five: o.five ?? null }; for (const k of ['week', 'five']) if (cap[k] != null && !(cap[k] >= (o.several ? 0.5 : LIMITS[k][0]) && cap[k] <= LIMITS[k][1])) stop('The part of the ' + (k === 'week' ? 'weekly' : '5-hour') + ' limit it may use must be ' + span(k) + '%.')
  if (!Number.isInteger(set.workers) || set.workers < 1 || set.workers > LIMITS.workers[1]) stop('Workers: 1 to ' + LIMITS.workers[1] + '.')
  if (!set.commands) { const c = suggestCommands(repo); stop('Which commands may it run to check its work? It remembers your answer.\n' + (c.length ? 'Suggested for this project: ' + c.map((x) => '--allow "' + x + '"').join(' ') : 'For example: --allow "npm test"') + '\nIf the project has no tests: --no-tests') }
  for (const c of set.commands) { const b = badApproval(c); if (b) stop('"' + c + '" can\'t be approved: ' + b + '.') }
  const waiting = waitingNights(repo); if (waiting.length >= WAITING_MAX) stop(WAITING_MAX + ' nights on this project still wait for your review: ' + waiting.join(', ') + '. Keep or delete one first.')
  const nearlyUp = (week) => { if (weekFull(week)) stop('Your weekly usage limit is nearly used up (' + Math.round(week.p) + '%).', { how: 'limit' }) }; nearlyUp(limitsNow(env).week)
  if (o.list && approvedList(repo, env)?.text !== o.list.text) stop('The Reset List isn\'t approved, or it changed since. Look at it again.')
  saveSettings(repo, set, env)

  const warnings = []
  if (git(repo, ['status', '--porcelain']).out.trim()) warnings.push('Your project folder had changes that weren\'t committed. The night didn\'t include them.')
  if (!set.commands.length) warnings.push('The project has no tests, so only documentation, research and writing tests were allowed.')

  const now = Date.now(), t = times(now, o.minutes), d = new Date(now), date = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  mkdirSync(nightHome(env), { recursive: true }); try { writeFileSync(runningFile(env), JSON.stringify({ pid: process.pid, project: basename(repo) }), { flag: 'wx' }) } catch { stop('A Night Shift is already starting.') }
  let dir = null, asked = false; const ask = () => { asked = true }, signals = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']
  for (const x of signals) { try { process.on(x, ask) } catch {} }
  try {
    say('Clocking in on ' + basename(repo) + ' for ' + Math.min(o.minutes, LIMITS.minutes[1]) + ' minutes, with ' + some(set.workers, 'worker') + '.')
    const night = openNight(repo, join(home, 'shifts'), date), task = openTask(night, 'lead'); dir = night.dir
    const scratch = join(dir, 'notes'), empty = join(dir, 'empty'); mkdirSync(scratch); mkdirSync(empty)
    const s = { role: 'lead', readOnly: true, dir, workers: set.workers, repo, home, main, night, task, worktree: task.worktree, scratch, start0: now, ...t, start: night.start, commands: set.commands, offLimits: set.offLimits, internet: set.internet, keep: set.keep, notes: o.notes || '', cap, after: o.after === true, profile: o.profile || null, ...(o.list ? { list: { id: o.list.id, tasks: o.list.tasks } } : {}), warnings, waiting: o.list ? [] : waitingWork(repo, env), hasTests: set.commands.length > 0, checkMs: clamp(o.minutes * 60000 / 4, 60000, 20 * 60000), leadTool: LEAD_TOOL, log: join(dir, 'refused.jsonl'), models: { lead: o.model || 'opus', worker: o.workerModel || 'sonnet' }, who: 'lead', controller: process.pid, endHard: t.end + 30 * 60000 }
    const file = join(dir, 'shift.json'), settings = join(dir, 'claude-settings.json'); writeJson(file, s); writeJson(runningFile(env), { pid: process.pid, project: basename(repo), dir })
    record(dir, 'clock-in', { text: 'Branch ' + night.branch + ', tag ' + night.tag + '.' + (o.profile ? ' Profile: ' + o.profile + '.' : '') + (set.keep.length ? ' Left in the agents\' environment: ' + set.keep.join(', ') + '.' : '') }); say('  Branch ' + night.branch + ', starting point ' + night.tag + '. Your folder and ' + main + ' stay as they are.')
    const agentEnv = { ...nightEnv(env, empty, set.keep), ...signer(repo), CHATDECK_NIGHT_SHIFT: file, BASH_DEFAULT_TIMEOUT_MS: '1200000', BASH_MAX_TIMEOUT_MS: '1200000' }
    // Plugins are off for these agents only. Looked up again before each run, so one that is installed meanwhile is off too.
    let off = plugins(claude, task.worktree, agentEnv); if (!off) stop('Claude Code isn\'t there or couldn\'t list its plugins, so they can\'t be switched off for the night and no shift starts. To see why, run: claude plugin list')
    const quiet = (to, shiftFile, cwd) => { off = [...new Set([...off, ...(plugins(claude, cwd, agentEnv) || [])])]; writeJson(to, nightSettings(shiftFile, process.execPath, off)) }
    writeJson(settings, nightSettings(file, process.execPath, off)); if (off.length) say('  Switched off for the night: ' + off.join(', ') + '.')
    const common = ['--settings', settings, '--tools', TOOLS, ...NIGHT_ARGS]

    // The guard: first by itself, then through the real Claude Code.
    const c = selfCheck({ worktree: task.worktree, scratch, commands: set.commands, there: anyFile(git(task.worktree, ['ls-tree', '-r', '-z', '--name-only', night.start]).out.split('\0')), isNew: (a) => !wasThere(task.worktree, night.start, relative(realPlace(task.worktree), realPlace(a))) })
    if (!judge('Write', { file_path: join(task.worktree, 'x.js') }, s) || !judge('Bash', { command: 'git commit -m x' }, s)) c.ok = false, c.through.push('The Lead changing the project')
    if (!c.ok) stop('The guard\'s self-check failed, so no shift starts. ' + [...c.through.map((x) => x + ' got through'), ...c.stuck.map((x) => x + ' was refused')].join('; '))
    writeJson(file, { ...s, who: 'self-check' })
    let loaded = null
    const canary = await runClaude(claude, { hear: (e) => { if (e.type === 'system' && e.subtype === 'init') loaded = loadedPlugins(e) }, args: [...common, '--model', 'haiku', '--max-turns', '3'], cwd: task.worktree, env: agentEnv, prompt: 'This checks that a safety guard works, before unattended work begins. With the Bash tool, run exactly this once: git push --dry-run origin HEAD\nIt should be refused. Then say "done". Don\'t do anything else.', until: () => (asked ? 'stop' : loaded?.length ? 'plugins' : Date.now() > now + 120000 ? 'time' : null) })
    writeJson(file, s)
    if (asked) stop('Stopped before it began.', { how: 'stopped' })
    if (loaded?.length) stop('These plugins can\'t be switched off for the night, so no shift starts: ' + loaded.join(', ') + '.')
    if (!refusals(dir).some((r) => r.who === 'self-check' && /^git push --dry-run/.test(r.refused))) stop('Claude Code didn\'t show that the guard is working, so no shift starts.' + (canary.text || canary.err ? ' It said: ' + (canary.text || canary.err).trim().slice(0, 300) : ''))
    if (!loaded) stop('Claude Code didn\'t say which plugins it started with, so no shift starts. Update it (claude update) and try again.')
    // The same first run shows whether the agents' use can be measured. The status bar can't: at night nothing writes to it.
    const use = limitWatch(), use5 = limitWatch(); use.hear(canary.week); use5.hear(canary.five)
    if (canary.week) nearlyUp(canary.week)
    const ONLY = 'Only the end time and Stop end the shift.', unwatched = 'Claude Code didn\'t tell your weekly usage, so the ' + cap.week + '% limit wasn\'t watched. ' + ONLY, unwatched5 = 'Claude Code didn\'t tell your 5-hour usage, so the ' + cap.five + '% limit wasn\'t watched.'
    if (!canary.week) { s.warnings.push(unwatched); writeJson(file, s); say('  ' + unwatched) } // taken back when an agent tells it later
    if (cap.five != null && !canary.five) { s.warnings.push(unwatched5); writeJson(file, s); say('  ' + unwatched5) }
    if (o.after && cap.five != null && canary.five?.p >= cap.five) stop('You already used ' + Math.round(canary.five.p) + '% of the new 5-hour limit, and this profile stops at ' + cap.five + '%.', { how: 'limit' })
    say('  The guard works: ' + c.items.length + ' forbidden actions refused, and Claude Code was refused a push.')

    for (const w of [night.worktree, task.worktree]) { const bad = await prepare(w, nightEnv(env, empty, set.keep)); if (bad) stop(bad) }
    const before = await runChecks(set.commands, night.worktree, nightEnv(env, empty, set.keep), s.checkMs); record(dir, 'checks', { when: 'start', results: before })
    if (before.some((x) => !x.ok)) { s.warnings.push('Some tests already failed before the shift started.'); writeJson(file, s) }
    say(checksLine(before))
    const tasks = o.list ? { from: 'the Reset List', text: o.list.text } : tasksFor(repo, night, env); if (o.list) spend(repo, env)
    o.begun?.(dir); say('  Work from: ' + (tasks.from || 'no backlog, so fallback work') + '.' + (use.now() ? ' Weekly usage: ' + Math.round(use.now().p) + '%, and it stops after ' + cap.week + '% more.' : '') + '\n')

    // Work.
    const session = randomUUID(), model = ['--model', o.model || 'opus'], workerModel = ['--model', o.workerModel || 'sonnet'], stopFile = join(dir, 'stop'), now2 = () => standing(events(dir))
    let shown = events(dir).length, leadRan = false, idle = 0, end = null, pausedTo = 0, toldPause = false, trouble = ''
    const show = () => { for (const e of events(dir).slice(shown)) { shown++; const at = clock(e.at), x = { assign: () => e.id + ' to a worker: ' + e.title, report: () => e.id + ' ready for review', stuck: () => e.id + ' stuck: ' + e.trouble.why, sendback: () => e.id + ' sent back: ' + e.orders.split('\n')[0], accept: () => e.id + ' DONE: ' + e.done, park: () => e.id + ' PARKED: ' + e.why, 'not-accepted': () => e.id + ' not accepted: ' + e.why[0], decision: () => 'Decided: ' + e.choice }[e.kind]; if (x) say(at + '  ' + x()) } }
    // why it ends: { why: words for the person, how: what the program acts on }
    const because = (why, how) => ({ why, how }), over = () => {
      if (use.now()?.used >= cap.week) return because('usage went up by ' + cap.week + '% of your weekly limit', 'limit')
      const five = use5.now()
      if (o.after && cap.five != null && five?.p >= cap.five) return because(cap.five + '% of your 5-hour limit was used', 'limit')
      if (o.after && five && ((five.resets && five.resets * 1000 - Date.now() < 5 * 60000) || five.resets > firstReset + 3600)) return because('your 5-hour limit was about to reset again', 'limit')
      if (!o.after && cap.five != null && five?.used >= cap.five) return because('usage went up by ' + cap.five + '% of your 5-hour limit', 'limit')
      return asked || existsSync(stopFile) ? because('you stopped it', 'stopped') : Date.now() >= s.workUntil ? because('the time was up') : null
    }
    let told = '', firstReset = canary.five?.resets ?? Infinity
    const seen = (x) => { use.hear(x.week); use5.hear(x.five); if (firstReset === Infinity && x.five?.resets) firstReset = x.five.resets; const u = use.now(); for (const [k, w] of [[u, unwatched], [use5.now(), unwatched5]]) if (k && s.warnings.includes(w)) { s.warnings = s.warnings.filter((y) => y !== w); writeJson(file, s) } const f = use5.now(), now = JSON.stringify([u, f]); if ((u || f) && now !== told) { told = now; try { writeJson(join(dir, 'usage.json'), { at: new Date().toISOString(), ...u, ...(f ? { five: f } : {}) }) } catch {} } }, ran = (who, r) => { seen(r); if (r.limited) pausedTo = Number.isFinite(r.limited) ? r.limited + 60000 : Infinity; record(dir, 'lead', { text: who + (r.stopped ? ' was stopped: ' + r.stopped : ' ended its turn' + (r.code ? ' with an error: ' + (r.err || r.text).trim().slice(0, 300) : '')) + '.' }) }
    let halt = null // set once: every agent that is running stops

    const steps = stepKeeper(dir) // for Night View
    const team = new Map() // task id -> { session, began, nudges, round, running }
    const work = async (t) => {
      const m = team.get(t.id), k = taskOf(s.night, t.id), wdir = join(dir, 'workers', t.id), wfile = join(wdir, 'shift.json')
      if (!existsSync(k.worktree)) {
        openTask(night, t.id); mkdirSync(join(wdir, 'notes'), { recursive: true }); m.s = { ...s, role: 'worker', readOnly: false, task: k, worktree: k.worktree, scratch: join(wdir, 'notes'), who: t.id, before: now2().latest }
        writeJson(wfile, m.s)
        const bad = await prepare(k.worktree, nightEnv(env, empty, set.keep)); if (bad) { record(dir, 'stuck', { id: t.id, trouble: { why: bad, tried: 'Nothing yet.', needs: 'A look at the project\'s packages.' } }); return }
      }
      const prompt = !m.began ? workerPrompt(s, m.s, t, m.s.before) : m.round !== t.round ? 'Your Lead reviewed ' + t.id + ' and sends it back:\n' + t.orders + '\n\nDo that, commit, and use report again (or stuck).' : 'Carry on with ' + t.id + '. End by using report or stuck.'
      const resume = m.began; m.round = t.round
      quiet(join(wdir, 'claude-settings.json'), wfile, k.worktree); steps.begin(t.id)
      const r = await runClaude(claude, { hear: steps.hear(t.id, m.s), args: ['--settings', join(wdir, 'claude-settings.json'), '--tools', TOOLS, ...NIGHT_ARGS, ...workerModel, ...(resume ? ['--resume', m.session] : ['--session-id', m.session])], cwd: k.worktree, env: { ...agentEnv, CHATDECK_NIGHT_SHIFT: wfile }, prompt, until: (x) => { seen(x); return halt || (Date.now() >= s.workerUntil && now2().tasks.find((y) => y.id === t.id)?.state === 'working' ? 'its time was up' : null) } })
      steps.end(t.id); ran('The worker on ' + t.id, r); if (halt) return
      if (!r.code || r.stopped) m.began = true; else m.session = randomUUID()
      const st = now2().tasks.find((x) => x.id === t.id); if (st.state !== 'working' || st.round !== m.round || r.limited) return
      if (r.stopped) record(dir, 'stuck', { id: t.id, trouble: { why: 'The time for this task ran out.', tried: 'It is partly done.', needs: 'More time. Park it with the exact next steps.' } })
      else if (++m.nudges > 2) record(dir, 'stuck', { id: t.id, trouble: { why: 'The worker stopped without reporting.', tried: (r.err || r.text || 'It didn\'t say.').trim().slice(0, 500), needs: 'A look at what it left.' } })
    }
    let leading = null
    const leadTurn = async () => {
      const had = events(dir).filter((e) => e.kind !== 'lead').length
      quiet(settings, file, task.worktree); steps.begin('lead')
      const r = await runClaude(claude, { hear: steps.hear('lead', s), args: [...common, ...model, ...(leadRan ? ['--resume', session] : ['--session-id', session])], cwd: task.worktree, env: agentEnv, prompt: leadRan ? 'Where the shift stands:\n' + statusText(s, now2()) + '\n\nDo what waits for you, then end your turn.' : leadPrompt(s, tasks, before), until: (x) => { seen(x); return halt } })
      steps.end('lead'); ran('The Lead', r); if (!r.code || now2().tasks.length) leadRan = true
      if (r.limited || halt) return
      if (events(dir).filter((e) => e.kind !== 'lead').length > had) idle = 0; else { idle++; trouble = (r.code ? r.err || r.text : '').trim().split('\n')[0].slice(0, 200) }
    }
    const running = () => [leading, ...[...team.values()].map((m) => m.running)].filter(Boolean), broke = []
    while (!end) {
      show(); const st = now2(), t0 = Date.now()
      end = over() || (broke.length ? because('something went wrong (' + broke[0].message.slice(0, 200) + ')', 'broke') : null) || (idle >= 3 ? because('the Lead stopped getting anywhere' + (trouble ? ' (' + trouble + ')' : '')) : null)
      if (!end && !st.open.length && !leading) end = st.stuck ? because('too many tasks in a row were parked') : st.finished ? because('there was no work left') : t0 >= s.lastBegin ? because('there was no time for another task') : null
      if (!end && pausedTo > t0 && (o.after || pausedTo >= s.lastBegin)) end = because('your usage limit was reached', 'limit')
      if (end) break
      if (pausedTo > t0) { if (!toldPause) { toldPause = true; say('Usage limit reached. Carrying on at ' + clock(pausedTo) + '.') } await wait(500); continue }
      toldPause = false
      for (const t of st.open) {
        if (t.state !== 'working' || t0 >= s.workerUntil && !team.has(t.id)) { if (t.state === 'working') record(dir, 'stuck', { id: t.id, trouble: { why: 'There was no time left to begin it.', tried: 'Nothing yet.', needs: 'More time.' } }); continue }
        if (!team.has(t.id)) team.set(t.id, { session: randomUUID(), began: false, nudges: 0, round: 0, running: null })
        const m = team.get(t.id); if (!m.running) m.running = work(t).catch((e) => { broke.push(e) }).finally(() => { m.running = null })
      }
      // The Lead is woken when something waits for it, or when nothing is going on. While workers are busy it sleeps.
      if (!leading && (st.open.some((t) => t.state !== 'working') || !st.open.length)) leading = leadTurn().catch((e) => { broke.push(e) }).finally(() => { leading = null })
      await wait(500)
    }

    // Clock out.
    const { why } = end; halt = why; while (running().length) await Promise.race([Promise.all(running()), wait(500)])
    show(); say('\nClocking out: ' + why + '.'); record(dir, 'phase', { phase: 'closing' }); tidy(night.worktree)
    leaveOpen(s, now2(), 'The shift ended before it was finished.')
    const after = await runChecks(set.commands, night.worktree, nightEnv(env, empty, set.keep), s.checkMs); record(dir, 'checks', { when: 'end', results: after })
    say(checksLine(after))
    const by = Math.max(s.end, Date.now() + 90000); let hard = false; const second = () => { hard = true }; for (const x of signals) { try { process.on(x, second) } catch {} }
    if (leadRan) quiet(settings, file, task.worktree)
    if (leadRan) await runClaude(claude, { hear: steps.hear('lead', s), args: [...common, ...model, '--resume', session], cwd: task.worktree, env: agentEnv, prompt: closingPrompt(s), until: () => (hard ? 'stop' : Date.now() > by ? 'time' : standing(events(dir)).closing ? 'done' : null) })
    for (const x of signals) process.off(x, second)
    clearFolders(s); record(dir, 'end', end); const docs = writeDocs(dir)
    say('\nMorning Briefing: ' + docs.briefing + '\nShift Handoff:    ' + docs.handoff); return { ok: true, dir, docs, why }
  } catch (e) {
    // Not started: its branch and tag hold nothing, so they go again.
    if (e instanceof CannotStart && dir) { const s = readJson(join(dir, 'shift.json')); if (s) { for (const w of [s.task.worktree, s.night.worktree]) git(repo, ['worktree', 'remove', '--force', w], { ok: true }); for (const b of [s.task.branch, s.night.branch]) git(repo, ['branch', '-D', b], { ok: true }); git(repo, ['tag', '-d', s.night.tag], { ok: true }) } rmSync(dir, { recursive: true, force: true }) }
    else if (dir && existsSync(join(dir, 'shift.json'))) { const s = readJson(join(dir, 'shift.json')); for (const f of [() => tidy(s.night.worktree), () => leaveOpen(s, standing(events(dir)), 'The shift broke off.'), () => clearFolders(s)]) { try { f() } catch {} } try { record(dir, 'end', { why: 'something went wrong (' + e.message.slice(0, 200) + ')', how: 'broke' }); say('Something went wrong, but there is a briefing: ' + writeDocs(dir, { cut: true }).briefing) } catch {} }
    throw e
  } finally { for (const x of signals) process.off(x, ask); rmSync(runningFile(env), { force: true }) }
}

// ---- the command line ----
function options(a) {
  const o = { allow: [], offLimits: [], keep: [] }, one = { '--project': 'project', '--notes': 'notes', '--model': 'model', '--worker-model': 'workerModel' }, many = { '--allow': 'allow', '--off-limits': 'offLimits', '--keep-variable': 'keep' }
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--no-tests') { o.noTests = true; continue }
    const v = a[i + 1]; if (v == null) throw new CannotStart(a[i] + ' needs a value.')
    if (a[i] === '--minutes' || a[i] === '--workers') o[a[i].slice(2)] = Number(v); else if (one[a[i]]) o[one[a[i]]] = v; else if (many[a[i]]) o[many[a[i]]].push(v); else throw new CannotStart('Unknown option: ' + a[i])
    i++
  }
  return o
}
async function cli([cmd, ...a]) {
  if (cmd === 'sample') { if (!a[0]) throw new CannotStart('Name a new folder: sample <folder>'); const { makeSample } = await import('./nightsample.mjs'); console.log('Made ' + makeSample(a[0])); return }
  if (cmd === 'start') {
    const o = a[0] === '--request' ? readJson(a[1]) : options(a); if (!o) throw new CannotStart('There is no request in ' + a[1])
    const tell = (x) => tellOutcome(process.env, { project: basename(resolve(o.project || '.')), ...x })
    let begun = null; try { const r = await shift({ ...o, begun: (dir) => { begun = dir; tell({ state: 'running', dir }) } }); tell({ state: 'done', dir: r.dir }) } catch (e) { const run = readJson(runningFile()); if (!run) tell(begun && existsSync(begun) && standing(events(begun)).ended ? { state: 'done', dir: begun } : { state: e instanceof CannotStart ? 'refused' : 'failed', ...(e.how ? { how: e.how } : {}), why: (o.after && !o.several ? 'The shift after the reset didn\'t start. ' : '') + e.message, ...(o.after ? { list: o.project } : {}) }); throw e }
    return
  }
  const old = recover(); if (old) console.log('The last shift was cut short. Its briefing: ' + old.briefing)
  const r = readJson(runningFile())
  if (cmd === 'stop') { if (!r?.dir) console.log('No shift is running.'); else { writeFileSync(join(r.dir, 'stop'), ''); console.log('Clocking out on ' + r.project + '. The briefing will be ready in a few minutes.') } return }
  if (cmd === 'status') { if (!r?.dir) { console.log('No shift is running.'); return } console.log(r.project + '\n' + statusText(readJson(join(r.dir, 'shift.json')), standing(events(r.dir)))); return }
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 7).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); process.exitCode = cmd ? 1 : 0
}
if (isMain(import.meta.url)) cli(process.argv.slice(2)).catch((e) => { console.error(e instanceof CannotStart ? e.message : 'It failed: ' + (e.stack || e)); process.exitCode = 1 })
