#!/usr/bin/env node
// The efficiency tool: a chip with the cost per completed task and its trend, a card with this week against last week, and charts per
// metric in the hub. It is a micro tool (tools/README.md): this process writes chatdeck-data/stats-tool/status.json, tools/stats/tool.json
// says how it is drawn. All the maths is bin/stats.mjs (the same numbers as `team stats`); this file only turns windows into a status.
//
//   statstool.mjs daemon          run the watcher (Chatdeck starts it as the terminal "chatdeck-stats")
//   statstool.mjs status [--json] the numbers now, without writing the status file
//   statstool.mjs refresh         work it out now and write the status file (the card's "Refresh" button)
//   statstool.mjs view [more|less]   the card's "More" / "Fewer details": the short view (headline, five rows, two charts, markers) or the details too
//   statstool.mjs mark [label]    put a marker now on every team (the card's "Mark now"; the label defaults to "mark <date time>")
//
// The chip, the card and the hub charts are always the numbers of all teams together (the headline says how many teams); one team at a time is
// `team stats --team <id>`. The roll-up is the one `team stats --all` prints (bin/stats.mjs). The choice of More is kept in stats-tool/select.json.
//
// Windows are the last 7 days against the 7 days before, and 8 of them for the charts (rolling windows, so the number does not reset to a
// thin Monday). Cheap: the daemon looks only at file sizes and times every few seconds and works the numbers out again at most once a
// minute, and only when the log, the board, the markers or a transcript changed; the parsed transcripts stay in memory and in the cache
// that stats.mjs keeps. Nothing is sent anywhere; the status holds counts, money and times, no text of any conversation.
// Developer mode only, like self-heal (`team dev on`). CHATDECK_STATS_DIR moves the status file (tests);
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, statSync, appendFileSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { developerOn } from './devmode.mjs'
import { rollingWindows, addMarker, THIN_TASKS, OPUS_BASELINE, teamIds, viewOf, mergeViews, metricsOf, gitFor } from './stats.mjs'

const SELF = fileURLToPath(import.meta.url)
const appHome = () => process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
const dataDir = () => join(appHome(), 'chatdeck-data')
export const dir = () => process.env.CHATDECK_STATS_DIR || join(dataDir(), 'stats-tool')
const CODE = (() => { try { return statSync(SELF).mtimeMs } catch { return 0 } })()
const nowS = (ms = Date.now()) => Math.floor(ms / 1000)
export const TREND_BAND = 0.05    // a change of less than 5% either way is "flat"
export const TREND_COVER = 0.5   // the teams that can be compared must have done at least this share of the last 7 days' tasks for the chip to take a colour
export const BARS = 8             // windows in the charts
export const RECOMPUTE_MS = 60000 // at most this often when something changed
export const MAX_AGE_MS = 30 * 60000 // and at least this often: the windows move with the clock even when no file does

const money = (x) => (x == null ? '-' : (x < 0 ? '-$' : '$') + (Math.abs(x) >= 100 ? Math.abs(x).toFixed(0) : Math.abs(x).toFixed(2))) // a negative saving reads -$0.50
const mins = (x) => (x == null ? '-' : String(Math.round(x * 10) / 10) + ' min')
const pctText = (x) => (x == null ? '-' : Math.round(x) + '%')
const day = (ms) => new Date(ms).toISOString().slice(5, 10)

/** Better, worse or flat for a "lower is better" figure; thin when either window has fewer than THIN_TASKS tasks or no figure. */
export function trendOf(cur, prev, key = 'cost_per_task') {
  if (!cur || !prev || cur.thin || prev.thin || cur[key] == null || prev[key] == null || prev[key] === 0) return 'thin'
  const ch = (cur[key] - prev[key]) / prev[key]
  return ch <= -TREND_BAND ? 'better' : ch >= TREND_BAND ? 'worse' : 'flat'
}
/** "$0.50 (was $0.62, -19%)": this window's figure, the one before and the change. */
export function pair(cur, prev, show) {
  if (cur == null) return '-'
  if (prev == null) return show(cur)
  const d = prev !== 0 ? ', ' + (cur >= prev ? '+' : '') + Math.round((100 * (cur - prev)) / prev) + '%' : ''
  return show(cur) + ' (was ' + show(prev) + d + ')'
}
/** A series as bar heights 0 to 100 (scaled to its own largest value; a window with no value is 0, any value shows at least 3). */
export function barsOf(values) {
  const max = Math.max(0, ...values.filter((v) => typeof v === 'number'))
  return values.map((v) => (typeof v !== 'number' || max <= 0 ? 0 : Math.max(v > 0 ? 3 : 0, Math.round((100 * v) / max))))
}
/** Markers that fall in the charted windows, as "▲ v0.9 at bar 5" (bars counted from the left, from 1). */
export function markerNotes(rows, markers, limit = 3) {
  const notes = []
  for (const m of markers) { const i = rows.findIndex((r) => m.t >= r.from && m.t < r.to); if (i >= 0) notes.push('▲ ' + m.label + ' at bar ' + (i + 1)) }
  return notes.slice(-limit)
}

/** Should the daemon work the numbers out again? Never more than once a minute; then when a file changed or the numbers are old. */
export function shouldRecompute({ have, fileThere, since, changed }) {
  if (!have || !fileThere) return true
  return since >= MAX_AGE_MS || (since >= RECOMPUTE_MS && changed)
}

/**
 * The status file's content, always for all teams together. rows: the roll-up's windows (oldest first, the last is the most recent 7 days); overall: { trend_rows, trend_teams }:
 * trend_rows: the roll-up over only the teams with enough tasks
 * in both windows, trend_teams how many those are (the chip's colour: a team that is new this week must not make the roll-up look cheaper); teams: [{ id, name, rows }]. Pure.
 */
export function statusOf({ rows, markers = [], now = Date.now(), overall = null, teams = [], more = false }) {
  const cur = rows[rows.length - 1] || null, prev = rows[rows.length - 2] || null
  const ocur = cur
  const trows = overall && overall.trend_rows ? overall.trend_rows : rows, trend0 = trendOf(trows[trows.length - 1] || null, trows[trows.length - 2] || null), n = cur ? cur.tasks : 0
  const covered = overall && overall.trend_rows && ocur && ocur.tasks > 0 ? (trows[trows.length - 1] ? trows[trows.length - 1].tasks : 0) / ocur.tasks : 1
  const trend = covered < TREND_COVER ? 'thin' : trend0 // the comparable teams must be most of this week's work, else the colour says nothing about the whole
  const comparable = overall && overall.trend_rows ? overall.trend_teams : null
  const perTask = (r, k) => (r && r.tasks ? r[k] / r.tasks : null)
  const wait = (r) => (r && r.tasks ? (r.waiting_for_person_min + r.question_wait_min) / r.tasks : null)
  const series = (f) => rows.map(f)
  const subject = teams.length ? 'All ' + teams.length + ' team' + (teams.length === 1 ? '' : 's') : 'All teams' // the one-line note of how many teams are included
  const caption = (vals, show) => vals.slice(-BARS).map((v) => (v == null ? '-' : show(v))).join(' · ') // the bars' values, oldest first: one line (the subject is in the headline, the markers have their own list)
  const costS = series((r) => r.cost_per_task), personS = series((r) => r.person_min_per_task), agentS = series((r) => r.agent_min_per_task), waitS = series(wait), k1S = series((r) => r.cost_per_1k_lines == null ? null : r.cost_per_1k_lines), lptS = series((r) => r.lines_per_task == null ? null : r.lines_per_task)
  const thinNote = cur && cur.thin ? 'Only ' + n + ' completed task' + (n === 1 ? '' : 's') + ' in the last 7 days (fewer than ' + THIN_TASKS + ') for ' + subject + ': read the numbers as noise.' : ''
  const trendWord = cur && cur.thin ? 'too few tasks' : ({ better: 'cheaper', worse: 'dearer', flat: 'about the same', thin: 'no trend yet' })[trend]
  const plural = (k, w) => k + ' ' + w + (k === 1 ? '' : 's')
  const trendNote = comparable != null ? 'The trend counts only the ' + comparable + ' of ' + teams.length + ' teams with ' + THIN_TASKS + ' or more tasks in both weeks' + (covered < TREND_COVER ? ', which did ' + Math.round(100 * covered) + '% of this week\'s tasks: too little to colour the chip' : '') + '.' : ''
  const barAt = (m) => { const i = rows.slice(-BARS).findIndex((r) => m.t >= r.from && m.t < r.to); return i >= 0 ? i + 1 : null } // the bar a marker falls in, counted from the left
  const saving = (abs, pct) => (abs == null ? '-' : money(abs) + (pct != null ? ' (' + pct + '%)' : '')) // never through pair(): a change in % of a negative figure flips its sign
  return {
    at: nowS(now), code: CODE,
    chip: !ocur || ocur.cost_per_task == null ? 'no tasks' : money(ocur.cost_per_task) + '/task',
    trend, better: trend === 'better', worse: trend === 'worse', thin: trend === 'thin', is_thin: Boolean(ocur && ocur.thin),
    tasks: n, tasks_before: prev ? prev.tasks : 0,
    head_line: subject + ' · ' + plural(n, 'task') + ' (' + (prev ? prev.tasks : 0) + ' before) · ' + money(cur && cur.cost_per_task) + '/task · ' + trendWord,
    detail_line: ['Total cost ' + money(cur && cur.cost) + ' in the last 7 days.', cur && cur.excluded_tasks ? cur.excluded_tasks + ' resume/empty task' + (cur.excluded_tasks === 1 ? '' : 's') + ' left out (resume notices; no commits, no files, under $0.05).' : '', 'Research, reviews and installs add cost but no lines.', thinNote, trendNote, ''].filter(Boolean).join(' '), // the More view's text: what the headline leaves out
    more, // the card shows the details too
    r_cost: pair(cur && cur.cost_per_task, prev && prev.cost_per_task, money),
    r_per1k: pair(cur && cur.cost_per_1k_lines, prev && prev.cost_per_1k_lines, money),
    r_lines: pair(cur && cur.lines_per_task, prev && prev.lines_per_task, (x) => String(Math.round(x))),
    r_nocode: pair(cur && cur.no_code_pct, prev && prev.no_code_pct, pctText),
    r_median: pair(cur && cur.cost_per_task_median, prev && prev.cost_per_task_median, money),
    r_person: pair(cur && cur.person_min_per_task, prev && prev.person_min_per_task, mins),
    r_agent: pair(cur && cur.agent_min_per_task, prev && prev.agent_min_per_task, mins),
    r_wait: pair(wait(cur), wait(prev), mins),
    r_questions: cur ? cur.questions + ' (' + mins(cur.question_wait_min) + ' waited)' : '-',
    r_saving: cur ? saving(cur.routing_saving, cur.routing_saving_pct) : '-',
    r_opus: cur ? saving(cur.opus_saving, cur.opus_saving_pct) : '-',
    r_fallback: pair(cur && cur.jev_fallback_pct, prev && prev.jev_fallback_pct, pctText),
    r_rework: pair(cur && cur.rework_pct, prev && prev.rework_pct, pctText),
    r_reuse: pair(cur && cur.reuse_pct, prev && prev.reuse_pct, pctText),
    cost_hist: barsOf(costS), person_hist: barsOf(personS), agent_hist: barsOf(agentS), wait_hist: barsOf(waitS), per1k_hist: barsOf(k1S), lines_hist: barsOf(lptS),
    cost_cap: caption(costS, money), person_cap: caption(personS, mins), agent_cap: caption(agentS, mins), wait_cap: caption(waitS, mins), per1k_cap: caption(k1S, money), lines_cap: caption(lptS, (x) => String(Math.round(x))),
    markers: markers.slice(-6).reverse().map((m) => ({ label: m.label, when: day(m.t) + (barAt(m) ? ' · bar ' + barAt(m) : ''), detail: m.auto ? 'noted by itself' : 'marked by you', tone: 'muted', t: nowS(m.t) })),
    has_markers: markers.length > 0,
    note: 'Estimated at API list prices from transcripts, not billed per token. A negative saving means more was spent than that baseline.',
    note_long: '"All on Opus" prices the same tokens at ' + OPUS_BASELINE + ' list prices (effort changes how many tokens a model writes, not what a token costs). Each chart is 7 days a bar, oldest at the left, with the values under it. The charts have no marker line: a marker names the bar it falls in.',
  }
}

// ---- the collector ----------------------------------------------------------------------------------------------------------------
const memo = {} // { <team>: the parsed-transcript cache of that team }: one per team, so no team's cache is written into another team's file
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return d } }
const selFile = () => join(dir(), 'select.json')
/** Does the card show the details too (the "More" button)? Kept in select.json (the file once held a team pick too, which is ignored now). */
export const moreOn = () => readJson(selFile(), {}).more === true
const saveSel = (patch) => writeJson(selFile(), { ...readJson(selFile(), {}), ...patch })
/** Work everything out for all teams together (each team is read for the roll-up; `team stats --team <id>` shows one). */
export function compute(now = Date.now(), more = moreOn()) {
  const ids = teamIds(), views = ids.map((id) => viewOf(id, now, memo)), all = mergeViews(views)
  const wins = rollingWindows(now, BARS), rowsOf = (v, git = false) => wins.map((w) => metricsOf(w, v, git ? gitFor(v, w.from, w.to) : null)) // git (changed lines) only for the roll-up shown: it is the costly part
  const allRows = rowsOf(all, true), per = views.map((v) => ({ id: v.team, name: v.name, view: v, rows: rowsOf(v) }))
  const can = per.filter((t) => trendOf(t.rows[t.rows.length - 1], t.rows[t.rows.length - 2]) !== 'thin') // teams that can be compared with their own earlier week
  const trendRows = can.length === per.length ? allRows : rowsOf(mergeViews(can.map((t) => t.view)), true)
  const out = statusOf({ rows: allRows, markers: all.markers, now, overall: { trend_rows: trendRows, trend_teams: can.length }, teams: per, more })
  return { out, list: all.list, rows: allRows }
}
const writeJson = (f, o) => { mkdirSync(dirname(f), { recursive: true, mode: 0o700 }); const tmp = f + '.tmp'; writeFileSync(tmp, JSON.stringify(o), { mode: 0o600 }); renameSync(tmp, f) }
const statusFile = () => join(dir(), 'status.json')
const stamp = (f) => { try { const s = statSync(f); return s.size + ':' + Math.round(s.mtimeMs) } catch { return '-' } }
const pathOf = (c) => (typeof c === 'string' ? c : c.path)
/** The state of everything the numbers depend on, taken before they are worked out: what changes meanwhile (a click on "More") then still counts as a change. */
export function stampNow(list) {
  const own = teamIds().flatMap((id) => [stamp(join(dataDir(), 'teams', id, 'log.jsonl')), stamp(join(dataDir(), 'teams', id, 'board.json')), stamp(join(dataDir(), 'stats', id, 'markers.json'))])
  return { own: [...own, stamp(selFile())], files: new Map(list.map((c) => [pathOf(c), stamp(pathOf(c))])) }
}
/** What the numbers depend on, as one string: every team's log, board and markers, the pick, and each transcript read last time (sizes and times only). */
export function fingerprint(list, was = stampNow(list)) { return [...was.own, ...list.map((c) => was.files.get(pathOf(c)) || stamp(pathOf(c)))].join('|') }
function heartbeat() { const s = readJson(statusFile(), null); if (!s) return false; s.at = nowS(); s.code = CODE; writeJson(statusFile(), s); return true }

function human(o, rows) {
  const lines = ['Efficiency, all teams together: ' + o.chip + ', trend ' + o.trend, o.head_line, o.detail_line,
    '  cost per task      ' + o.r_cost, '  per 1k lines       ' + o.r_per1k, '  lines per task     ' + o.r_lines, '  tasks with no code ' + o.r_nocode, '  median             ' + o.r_median, '  person per task    ' + o.r_person, '  agents per task    ' + o.r_agent, '  waiting for you    ' + o.r_wait, '  questions to you   ' + o.r_questions,
    '  vs lead\'s model   ' + o.r_saving, '  vs all on Opus     ' + o.r_opus, '  Jev fell back      ' + o.r_fallback, '  rework             ' + o.r_rework, '  reuse              ' + o.r_reuse]
  lines.push('Cost per task by 7-day window: ' + o.cost_cap)
  for (const m of o.markers) lines.push('  marker ' + m.when + ' ' + m.label)
  return lines.join('\n')
}

async function main(argv) {
  const [cmd, ...rest] = argv
  if (!developerOn()) { process.stdout.write('The efficiency tool is for people who work on Chatdeck itself, and developer mode is off. Turn it on with: team dev on\n'); process.exitCode = 1; return }
  if (cmd === 'daemon') {
    mkdirSync(dir(), { recursive: true, mode: 0o700 })
    process.on('SIGTERM', () => process.exit(0)); process.on('SIGINT', () => process.exit(0))
    let fp = '', list = [], last = 0, have = false
    for (;;) {
      if (!developerOn()) process.exit(0)
      try {
        const since = Date.now() - last
        if (shouldRecompute({ have, fileThere: existsSync(statusFile()), since, changed: since >= RECOMPUTE_MS && fingerprint(list) !== fp })) {
          const was = stampNow(list), r = compute(); list = r.list; writeJson(statusFile(), r.out); fp = fingerprint(list, was); last = Date.now(); have = true
        } else heartbeat()
      } catch (e) { try { appendFileSync(join(dir(), 'stats.log'), new Date().toISOString() + ' ' + (e.stack || e) + '\n', { mode: 0o600 }) } catch {} }
      await new Promise((r) => setTimeout(r, 5000))
    }
  }
  if (cmd === 'refresh') { const r = compute(); writeJson(statusFile(), r.out); process.stdout.write('Refreshed: ' + r.out.chip + '.\n'); return }
  if (cmd === 'view') { // the card's "More" and "Fewer details": which sections show, kept in select.json
    const on = rest[0] === 'more' || (rest[0] !== 'less' && !moreOn()); saveSel({ more: on }); const r = compute(); writeJson(statusFile(), r.out)
    process.stdout.write(on ? 'Showing the details.\n' : 'Showing the short view.\n'); return
  }
  if (cmd === 'mark') {
    const label = rest.join(' ').trim() || 'mark ' + new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace('T', ' '), now = Date.now() // the time here, as on the clock
    const targets = teamIds(); for (const id of targets) addMarker(id, label, now)
    const r = compute(); writeJson(statusFile(), r.out)
    process.stdout.write('Marked "' + label + '" now on all ' + targets.length + ' teams.\n'); return
  }
  if (cmd === 'status' || cmd === undefined) { const r = compute(); process.stdout.write((rest.includes('--json') ? JSON.stringify(r.out, null, 2) : human(r.out, r.rows)) + '\n'); return }
  process.stdout.write('statstool.mjs daemon | status [--json] | refresh | view [more|less] | mark [label]\n'); process.exitCode = 1
}
if (process.argv[1] && (() => { try { return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) } catch { return false } })()) main(process.argv.slice(2))
