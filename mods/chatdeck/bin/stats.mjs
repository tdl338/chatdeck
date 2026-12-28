// Does a change save money and time? Cost and time per COMPLETED board task, over weekly windows and between markers, so that doing more
// work never looks like saving. Reads what Chatdeck already keeps (the team log, the board, the members' Claude Code transcripts) and
// keeps a small cache under chatdeck-data/stats/<team>/ (per transcript: one compact row per assistant message and a few timings; counts
// and ids only, no message text). Nothing is sent anywhere, not to Jev either.
//   team stats [--week|--day] [--since <marker>] [--json]     the windows, newest last, each with the tasks behind it
//   team stats --team <id>                                     another team than yours; --all: the roll-up over every team, then a block per team
//   team stats mark "<label>" [--team <id> | --all]            a marker on your team, another, or every team (a version change is marked by itself)
//   team stats approvals [--days N] [--team <id> | --all]      permission prompts and gate outcomes: per task, approval rate, median wait, classes always approved (candidates for allow rules; suggestions only) and ever denied
//   team stats compare <markerA> <markerB> [--all]             [A, B) next to [B, the next marker or now)
// Two baselines for routing: everything on the team's lead model, and everything on one fixed Opus (OPUS_BASELINE), so teams with an Opus lead and
// teams with a Sonnet lead and an Opus worker compare; a saving can be negative (more spent than the baseline would have).
// Pure parts (parseTranscript, windowMetrics, ...) are exported and tested in scripts/test-stats.mjs.
import { changeFile, writeWhole } from './safefile.mjs'
import { routingOf, routingLine } from './relay.mjs'
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync, writeFileSync, renameSync, realpathSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { homedir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { priceOf, usageCost, tierOf } from './prices.mjs'
import { outcomeOf, statsOf } from './jev.mjs'
import { reviewedOf, reworkOf, reuseCounts, reworkLines } from './rework.mjs'
import { parentOf } from './subtasks.mjs'
import { rollup, rollupText, parseLines, CANDIDATE_MIN } from './approvals.mjs'

export const AWAY_MIN = 10        // a gap before the person's next message longer than this is "away", not person time
export const AGENT_CAP_MIN = 20   // one step (a tool running, a reply being written) counts at most this long
export const ASK_CAP_MIN = 12 * 60 // a question nobody answered counts at most this long
export const THIN_TASKS = 5       // a window with fewer completed tasks than this is marked thin
export const OPUS_BASELINE = 'claude-opus-5-5' // the fixed second baseline: the same tokens at this Opus's list prices (effort changes the tokens, not the price)
export const ALL = 'all'          // the roll-up over every team (so a team cannot be called this)
const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'NotebookRead', 'ToolSearch', 'Skill'])
const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

// ---- one transcript into compact rows ---------------------------------------------------------------------------------------
// msgs: [t (ms), model, input, output, cacheRead, cacheWrite5m, cacheWrite1h, kind] per assistant message (kind: r read/search, w writing, o other);
// agentMs: time the agent was working (steps and tools, each capped); person: [t, gapMs|-1 (-1: no gap known), words] per person message;
// personMs: gaps up to AWAY_MIN before a person message (the person reading and typing); awayMs: longer gaps; waitMs: those gaps in this conversation
// from the agent's view when it was a member waiting (the same gaps, counted by the caller for member chats); spans: [startMs, endMs] of agent work.
export function parseTranscript(lines) {
  const byId = new Map(), order = []
  const person = [], spans = []
  let prev = null, agentMs = 0, personMs = 0, awayMs = 0
  const stamp = (j) => Date.parse(j.timestamp) || null
  for (const l of lines) {
    if (!l) continue
    let j; try { j = JSON.parse(l) } catch { continue }
    if (j.isSidechain || (j.type !== 'assistant' && j.type !== 'user') || !j.message) continue
    const t = stamp(j); if (!t) continue
    if (j.type === 'assistant') {
      const content = Array.isArray(j.message.content) ? j.message.content : []
      const tools = content.filter((c) => c.type === 'tool_use').map((c) => c.name)
      const mid = String(j.message.id || ''); const u = j.message.usage || {}
      if (mid.startsWith('msg')) {
        let m = byId.get(mid)
        if (!m) { m = { t, model: j.message.model, in: 0, out: 0, cr: 0, cw5: 0, cw1: 0, tools: [] }; byId.set(mid, m); order.push(m) }
        const cc = u.cache_creation || {}
        m.in = Math.max(m.in, u.input_tokens || 0); m.out = Math.max(m.out, u.output_tokens || 0); m.cr = Math.max(m.cr, u.cache_read_input_tokens || 0)
        m.cw1 = Math.max(m.cw1, cc.ephemeral_1h_input_tokens || 0)
        m.cw5 = Math.max(m.cw5, cc.ephemeral_5m_input_tokens ?? (cc.ephemeral_1h_input_tokens == null ? (u.cache_creation_input_tokens || 0) : 0))
        m.tools.push(...tools)
      }
      if (prev && (prev.type === 'user' || prev.tools)) { const gap = Math.min(t - prev.t, AGENT_CAP_MIN * 60000); if (gap > 0) { agentMs += gap; spans.push([t - gap, t]) } }
      prev = { type: 'assistant', t, tools: tools.length > 0 }
      continue
    }
    // a user record: a tool's result, a message from the team, or the person
    const c = j.message.content
    const isResult = Array.isArray(c) && c.some((x) => x.type === 'tool_result')
    const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((x) => x.type === 'text').map((x) => x.text).join(' ') : ''
    const fromTeam = /^\s*(<(team-message|team-fyi|hc[ >])|(Herdr|Chatdeck) restarted|You are (the lead|"))/.test(text)
    const isPerson = !isResult && !j.isMeta && !j.isCompactSummary && text.trim() !== '' && !fromTeam && !/^\s*<(command-name|local-command|command-message|task-notification|system-reminder)/.test(text)
    if (isPerson) {
      const words = text.replace(/<\/?pasted_content[^>]*>/g, ' ').trim().split(/\s+/).filter(Boolean).length
      let gap = -1
      if (prev && prev.type === 'assistant') { gap = t - prev.t; if (gap <= AWAY_MIN * 60000) personMs += gap; else awayMs += gap }
      person.push([t, gap, words])
    } else if (prev && prev.type === 'assistant' && prev.tools && isResult) { const gap = Math.min(t - prev.t, AGENT_CAP_MIN * 60000); if (gap > 0) { agentMs += gap; spans.push([t - gap, t]) } }
    prev = { type: 'user', t }
  }
  const msgs = order.map((m) => [m.t, m.model || '', m.in, m.out, m.cr, m.cw5, m.cw1, m.tools.length === 0 ? 'o' : m.tools.every((n) => READ_TOOLS.has(n)) ? 'r' : m.tools.some((n) => WRITE_TOOLS.has(n)) ? 'w' : 'o'])
  return { msgs, person, spans: mergeSpans(spans), agentMs, personMs, awayMs }
}
function mergeSpans(sp) {
  const s = sp.slice().sort((a, b) => a[0] - b[0]), out = []
  for (const x of s) { const l = out[out.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push([x[0], x[1]]) }
  return out
}
export const msgCost = (m, asModel) => usageCost(asModel || m[1], { input: m[2], output: m[3], cacheRead: m[4], cacheWrite5: m[5], cacheWrite1h: m[6] }) // null: model not priced

// ---- windows -------------------------------------------------------------------------------------------------------------------
export const median = (xs) => { const s = xs.filter((x) => typeof x === 'number' && !Number.isNaN(x)).sort((a, b) => a - b); if (!s.length) return null; const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2 }
export const weekStart = (ms) => { const d = new Date(ms); const day = (d.getUTCDay() + 6) % 7; return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day) }
export const dayStart = (ms) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) }
/** Windows [from, to) from the first event to now: one per week or day, or the spans between markers (a marker starts a window). */
export function windowsOf({ from, to, by = 'week', markers = [] }) {
  const out = []
  if (by === 'marker') {
    const ts = [from, ...markers.map((m) => m.t).filter((t) => t > from && t < to), to]
    for (let i = 0; i < ts.length - 1; i++) out.push({ from: ts[i], to: ts[i + 1], label: (markers.find((m) => m.t === ts[i]) || { label: 'start' }).label })
    return out
  }
  const step = by === 'day' ? 86400000 : 7 * 86400000, first = by === 'day' ? dayStart(from) : weekStart(from)
  for (let t = first; t < to; t += step) out.push({ from: t, to: t + step, label: new Date(t).toISOString().slice(0, 10) })
  return out
}

/**
 * Metrics for one window. inputs:
 *   tasks    [{ id, owner, doneAt (ms), startAt (ms), outcome ('done'|'rejected'|'blocked') }] completed tasks (status done)
 *   convs    [{ member, lead (bool), data: parseTranscript(...) }]
 *   log      team log entries (start / reuse with t, route, ...), boardTasks for outcomes
 *   leadModel the model the pure-frontier counterfactual runs everything on
 *   git      optional { commits, lines, testsAdded } for the window
 */
export function windowMetrics(win, { tasks, convs, log = [], boardTasks = [], leadModel = null, git = null }) {
  const inWin = (t) => t >= win.from && t < win.to
  const inTime = tasks.filter((t) => inWin(t.doneAt))
  let done = inTime.filter((t) => !t.system) // rule 1: resume/restart notices are not tasks
  let cost = 0, frontier = 0, opus = 0, unpriced = 0, read = 0, write = 0, other = 0
  const tok = { in: 0, out: 0, cr: 0, cw: 0 }, byModel = {}
  const tier = { turns: 0, over_turns: 0, cost: 0, over_cost: 0, extra: 0, models: {} } // T212: models priced by prompt length (Haiku 5.5: over 100k tokens every request costs 5x)
  const perTask = new Map(done.map((t) => [t.id, 0]))
  for (const cv of convs) for (const m of cv.data.msgs) {
    if (!inWin(m[0])) continue
    const c = msgCost(m); if (c == null) { unpriced++; continue }
    cost += c; tok.in += m[2]; tok.out += m[3]; tok.cr += m[4]; tok.cw += m[5] + m[6]
    const b = byModel[m[1]] || (byModel[m[1]] = { cost: 0, in: 0, out: 0, cr: 0, cw: 0 }); b.cost += c; b.in += m[2]; b.out += m[3]; b.cr += m[4]; b.cw += m[5] + m[6]
    { const tl = tierOf(m[1]); if (tl) { tier.turns++; tier.cost += c; tier.models[short(m[1])] = true; if (m[2] + m[4] + m[5] + m[6] > tl.tokens) { tier.over_turns++; tier.over_cost += c; tier.extra += c - (usageCost(m[1], { input: m[2], output: m[3], cacheRead: m[4], cacheWrite5: m[5], cacheWrite1h: m[6] }, true) || 0) } } }
    if (m[7] === 'r') read += c; else if (m[7] === 'w') write += c; else other += c
    const lm = cv.leadModel || leadModel // the roll-up carries each team's own lead model on its conversations
    if (lm) { const f = msgCost(m, lm); frontier += f == null ? c : f } else frontier += c
    { const o = msgCost(m, OPUS_BASELINE); opus += o == null ? c : o }
  }
  // a task's own cost: its owner's messages while it was in Doing (the gate keeps one task in Doing per member)
  for (const t of done) { let c = 0; for (const cv of convs) if (cv.member === t.owner) for (const m of cv.data.msgs) if (m[0] >= t.startAt && m[0] <= t.doneAt) c += msgCost(m) || 0; perTask.set(t.id, c) }
  // T220 core 5: subtasks roll up to their root. n counts roots only; a child's cost goes to its root (when the root is counted in this window);
  // a child sent back counts in child_rework_pct (rework stays where it happened).
  const kids = done.filter((t) => t.parent)
  done = done.filter((t) => !t.parent)
  const rootIds = new Set(done.map((t) => t.id))
  for (const k of kids) { const r = rootIds.has(k.root) ? k.root : rootIds.has(k.parent) ? k.parent : null; if (r) perTask.set(r, (perTask.get(r) || 0) + (perTask.get(k.id) || 0)) }
  done = done.filter((t) => t.code !== false || (perTask.get(t.id) || 0) >= EMPTY_TASK_USD) // rule 2: no commits, no files and near-zero cost is not a task either
  const excluded = inTime.length - kids.length - done.length
  const noCode = done.filter((t) => t.code === false).length // research, reviews, installs: cost but no lines
  const taskCosts = done.map((t) => perTask.get(t.id)).filter((c) => c > 0)
  // time
  let personMs = 0, awayMs = 0, personMsgs = 0, words = 0, agentMs = 0, waitMs = 0
  const spans = []
  for (const cv of convs) {
    for (const [t, gap, w] of cv.data.person) if (inWin(t)) { personMsgs++; words += w; if (gap >= 0) { if (gap <= AWAY_MIN * 60000) { personMs += gap; if (!cv.lead) waitMs += gap } else awayMs += gap } }
    for (const [a, b] of cv.data.spans) { const x = Math.max(a, win.from), y = Math.min(b, win.to); if (y > x) { agentMs += y - x; spans.push([x, y]) } }
  }
  const wall = mergeSpans(spans).reduce((a, [x, y]) => a + (y - x), 0)
  const n = done.length, mins = (ms) => ms / 60000
  const starts = log.filter((e) => (e.kind === 'start' || e.kind === 'reuse') && inWin(Date.parse(e.t)))
  const jev = statsOf(starts, boardTasks)
  // questions to the person (team ask -> team answer, paired by question id): how long the team waited for an answer
  const answered = new Map(log.filter((e) => (e.kind === 'answer' || (e.kind === 'ask' && e.withdrawn)) && e.question).map((e) => [e.question, Date.parse(e.t)]))
  let askMs = 0, asks = 0
  for (const e of log) { if (e.kind !== 'ask' || e.withdrawn) continue; const t = Date.parse(e.t); if (!inWin(t)) continue; asks++; const end = answered.get(e.question); askMs += Math.max(0, Math.min(end || win.to, Date.now(), t + ASK_CAP_MIN * 60000) - t) }
  const rw = reworkOf({ done, inTime: inTime.filter((t) => !t.parent), boardTasks, win }), ru = reuseCounts(log, win) // T210: only a send-back is rework; reuse over worker starts
  const per = (x) => (n ? x / n : null)
  return {
    from: win.from, to: win.to, label: win.label, tasks: n, thin: n < THIN_TASKS, excluded_tasks: excluded, no_code_tasks: noCode, no_code_pct: n ? Math.round(100 * noCode / n) : null,
    cost: round(cost), cost_per_task: per(cost) == null ? null : round(per(cost)), cost_per_task_median: taskCosts.length ? round(median(taskCosts)) : null, tasks_costed: taskCosts.length,
    tokens: tok, by_model: byModel, unpriced_messages: unpriced,
    tier: { models: Object.keys(tier.models), turns: tier.turns, over_turns: tier.over_turns, over_turns_pct: tier.turns ? Math.round(1000 * tier.over_turns / tier.turns) / 10 : null, cost: round(tier.cost), over_cost: round(tier.over_cost), over_cost_share_pct: cost > 0 ? Math.round(1000 * tier.over_cost / cost) / 10 : null, extra: round(tier.extra) },
    frontier_cost: round(frontier), routing_saving: round(frontier - cost), routing_saving_pct: frontier > 0 ? Math.round(100 * (frontier - cost) / frontier) : null,
    opus_cost: round(opus), opus_saving: round(opus - cost), opus_saving_pct: opus > 0 ? Math.round(100 * (opus - cost) / opus) : null, // negative when more was spent than all-on-Opus would have
    read_share_pct: cost > 0 ? Math.round(100 * read / cost) : null, write_share_pct: cost > 0 ? Math.round(100 * write / cost) : null, other_share_pct: cost > 0 ? Math.round(100 * other / cost) : null,
    routing: routingOf(log, win.from, win.to),
    subtasks: kids.length, child_rejected: kids.filter((k) => k.outcome === 'rejected').length, child_rework_pct: kids.length ? Math.round(100 * kids.filter((k) => k.outcome === 'rejected').length / kids.length) : null,
    rework: rw, reuse: ru, rework_pct: rw.rework_pct, reuse_pct: ru.reuse_pct, jev_fallback_pct: jev.jev_picks ? Math.round(100 * jev.fallbacks / jev.jev_picks) : null,
    ...(git ? { commits: git.commits, lines: git.lines, tests_added: git.testsAdded, cost_per_1k_lines: git.lines > 0 ? round(cost / (git.lines / 1000)) : null, lines_per_task: n ? Math.round(git.lines / n) : null } : {}),
    person_min: round(mins(personMs)), person_min_per_task: per(personMs) == null ? null : round(mins(personMs) / n), away_min: round(mins(awayMs)), person_msgs: personMsgs, person_words: words,
    agent_min: round(mins(agentMs)), agent_min_per_task: per(agentMs) == null ? null : round(mins(agentMs) / n), parallelism: wall > 0 ? round(agentMs / wall) : null, waiting_for_person_min: round(mins(waitMs)),
    questions: asks, question_wait_min: round(mins(askMs)), question_wait_min_per_task: per(askMs) == null ? null : round(mins(askMs) / n),
  }
}
const round = (x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x)

// ---- the collector -------------------------------------------------------------------------------------------------------------
const HOME = process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
import { readLogSince } from './logarchive.mjs'
const statsDir = (team) => join(HOME, 'chatdeck-data', 'stats', team)
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return d } }
const writeJson = (f, o) => { mkdirSync(dirname(f), { recursive: true }); writeWhole(f, JSON.stringify(o)) }
const teamDir = (team) => join(HOME, 'chatdeck-data', 'teams', team)

/** The conversations of a team: every terminal each member ran (from the log), and the lead's, with the transcript each one held. */
export function conversationsOf(team) {
  let entries = []; try { entries = readLogSince(teamDir(team), '0000-01-01T00:00:00Z') } catch {}
  const info = readJson(join(teamDir(team), 'team.json'), {})
  const ended = readJson(join(teamDir(team), 'ended.json'), {}), sessions = join(HOME, 'chatdeck-data', 'sessions')
  const seen = new Set(), out = []
  // Herdr gives an address out again, and what is kept under it is then somebody else's conversation. So: the conversation the member ended with, where
  // that is known; else what was written under its address while it still ran there. until: when it left it (null: still there).
  const add = (member, address, lead, until = null) => {
    if (!address) return
    const e = ended[member], sid = e && e.address === address && e.session, own = sid ? readJson(join(sessions, 'session-' + sid + '.json'), null) : null
    const j = own && own.transcript_path ? own : readJson(join(sessions, address + '.json'), {})
    if (sid ? j.session_id && j.session_id !== sid : until && Date.parse(j.at) > until + 60000) return
    const p = j.transcript_path; if (!p || !existsSync(p) || seen.has(member + '|' + p)) return
    seen.add(member + '|' + p); out.push({ member, lead, path: p })
  }
  if (info.lead) add('lead', info.lead, true)
  const next = new Map(), runs = [] // from the last entry back: when a member next stopped or started elsewhere, or its address went to another member
  for (const e of [...entries].reverse()) {
    const run = (e.kind === 'start' || e.kind === 'resume') && e.address && e.to, t = Date.parse(e.t)
    if (run) runs.push([e.to, e.address, e.role === 'lead', Math.min(next.get('m ' + e.to) ?? Infinity, next.get('a ' + e.address) ?? Infinity)])
    if ((run || e.kind === 'stop') && e.to && t) { next.set('m ' + e.to, t); if (run) next.set('a ' + e.address, t) }
  }
  for (const [to, address, lead, until] of runs.reverse()) add(to, address, lead, Number.isFinite(until) ? until : null)
  return { entries, convs: out, info }
}

/** Parse (or take from the cache) every conversation; a transcript is read again only when its size or time changed. */
export function loadConvs(team, list, memo = null) { // memo: a long-running caller keeps the parsed cache here and so reads convs.json once
  const cacheFile = join(statsDir(team), 'convs.json'), cache = (memo && memo.cache) || readJson(cacheFile, { v: 1, files: {} })
  if (memo) memo.cache = cache
  let dirty = false
  const convs = list.map((c) => {
    let st; try { st = statSync(c.path) } catch { return null }
    const key = c.path, hit = cache.files[key]
    if (!hit || hit.size !== st.size || hit.mtime !== Math.round(st.mtimeMs)) {
      const data = parseTranscript(readFileSync(c.path, 'utf8').split('\n'))
      cache.files[key] = { size: st.size, mtime: Math.round(st.mtimeMs), data }; dirty = true
    }
    return { member: c.member, lead: c.lead, data: cache.files[key].data }
  }).filter(Boolean)
  if (dirty) writeJson(cacheFile, cache)
  return convs
}

/** Completed tasks (status done) with when they started and finished and how they ended. */
/** The tasks team board archive moved off the board (the file is one JSON task per line). */
export function archivedTasks(team) { try { return readFileSync(join(teamDir(team), 'board-archive.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) } catch { return [] } }
/** Rule 1: a resume/restart notice the harness files as a task ("From you: You were stopped and are resumed now...") is not work. */
export const SYSTEM_TASK_RE = /^From you: (you were (stopped|restarted|interrupted|resumed)|you are (resumed|restarted)|carry on|resume)/i
export const isSystemTask = (t) => SYSTEM_TASK_RE.test(String(t.title || '').trim())
/** A task left code behind when it recorded a commit or changed files. */
export const hasCode = (t) => Boolean((t.commits && t.commits.length) || (t.done && t.done.commit) || (t.done && t.done.files && t.done.files.length))
export const EMPTY_TASK_USD = 0.05 // Rule 2: no commits, no files and a cost under this is an empty task (a no-op or an ack)
export function completedTasks(boardTasks) {
  const out = []
  for (const t of boardTasks) {
    if (t.status !== 'done') continue
    const h = t.history || []
    const doneAt = Date.parse((h.filter((x) => /^(done|accepted)/.test(x.what)).pop() || {}).t || t.updated || '') || null
    const startAt = Date.parse((h.filter((x) => /^(taken|given to|added by .* for itself)/.test(x.what)).pop() || {}).t || t.created || '') || null
    if (!doneAt) continue
    const parent = parentOf(t)
    out.push({ id: t.id, owner: t.owner, doneAt, startAt: startAt || doneAt, outcome: outcomeOf(t), system: isSystemTask(t), code: hasCode(t), reviewed: reviewedOf(t), ...(parent ? { parent, root: t.root || parent } : {}) })
  }
  return out
}

function gitWindow(cwd, from, to) { // commits, changed lines and added tests on local branches in a window
  if (!cwd || !existsSync(cwd)) return null
  const r = spawnSync('git', ['-C', cwd, 'log', '--branches', '--no-merges', '--since=' + new Date(from).toISOString(), '--until=' + new Date(to).toISOString(), '--numstat', '--format=@@%H'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (r.status !== 0) return null
  let commits = 0, lines = 0, testsAdded = 0
  for (const l of r.stdout.split('\n')) { if (l.startsWith('@@')) { commits++; continue } const m = /^(\d+)\t(\d+)\t(.*)$/.exec(l); if (m) lines += Number(m[1]) + Number(m[2]) }
  const d = spawnSync('git', ['-C', cwd, 'log', '--branches', '--no-merges', '--since=' + new Date(from).toISOString(), '--until=' + new Date(to).toISOString(), '-p', '--format=', '--', 'scripts', 'test', 'tests', '*.test.*', '*.spec.*'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (d.status === 0) for (const l of d.stdout.split('\n')) if (/^\+\s*(await t\(|t\(|test\(|it\(|def test_)/.test(l)) testsAdded++
  return { commits, lines, testsAdded }
}

const markersFile = (team) => join(statsDir(team), 'markers.json')
export const markersOf = (team) => readJson(markersFile(team), { markers: [], version: null }).markers
export function addMarker(team, label, t = Date.now(), auto = false) {
  return changeFile(markersFile(team), { markers: [], version: null }, (f) => { f.markers ??= []; f.markers.push({ t, label, ...(auto ? { auto: true } : {}) }); f.markers.sort((a, b) => a.t - b.t); return f.markers.length })
}
/** A change of the Chatdeck version since the last look puts a marker at the version's first appearance. */
export function noteVersion(team, version, t = Date.now()) {
  const f = readJson(markersFile(team), { markers: [], version: null })
  if (f.version === version) return false
  // A file that can't be read stays as it is: the report is still made.
  try { return changeFile(markersFile(team), { markers: [], version: null }, (g) => { const first = (g.version ?? null) === null; g.version = version; g.markers ??= []; if (!first) g.markers.push({ t, label: 'v' + version, auto: true }); g.markers.sort((a, b) => a.t - b.t); return !first }) } catch { return false }
}

/** Rolling windows of `days` days ending at `now`, oldest first (the last one is the most recent days, not a calendar week). */
export function rollingWindows(now, n = 8, days = 7) {
  const step = days * 86400000, out = []
  for (let i = n - 1; i >= 0; i--) { const to = now - i * step, from = to - step; out.push({ from, to, label: new Date(from).toISOString().slice(5, 10) }) }
  return out
}
/** What every view starts from: log, board, parsed conversations, markers, completed tasks and the model the counterfactual runs on. */
export function gather(team, now = Date.now(), memo = null) {
  const { entries, convs: list, info } = conversationsOf(team)
  const ver = readJson(join(dirname(fileURLToPath(import.meta.url)), '..', 'mod.json'), {}).version
  if (ver) noteVersion(team, ver, now)
  const raw = readJson(join(teamDir(team), 'board.json'), { tasks: [] })
  const board = { ...raw, tasks: [...(raw.tasks || []), ...archivedTasks(team)] } // the archive counts: done work does not vanish from the stats
  const convs = loadConvs(team, list, memo), tasks = completedTasks(board.tasks)
  const lead = convs.find((c) => c.lead), k = {}; if (lead) for (const m of lead.data.msgs) k[m[1]] = (k[m[1]] || 0) + 1
  const leadModel = Object.entries(k).sort((a, b) => b[1] - a[1]).map(([m]) => m)[0] || null
  return { entries, list, info, markers: markersOf(team), board, convs, tasks, leadModel }
}

// ---- teams: one view per team and the roll-up over all of them ------------------------------------------------------------------
/** The teams that have kept a board or a log (the folder names under chatdeck-data/teams). */
export function teamIds() {
  try { return readdirSync(join(HOME, 'chatdeck-data', 'teams'), { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== ALL && (existsSync(join(teamDir(d.name), 'board.json')) || existsSync(join(teamDir(d.name), 'log.jsonl')))).map((d) => d.name).sort() } catch { return [] }
}
/** One team's inputs, or (team = 'all') every team's merged. memo: { <team>: {...} }, one cache per team so no team's cache is written into another's file. */
export function viewOf(team, now = Date.now(), memo = null) {
  if (team === ALL) return mergeViews(teamIds().map((id) => viewOf(id, now, memo)))
  const g = gather(team, now, memo ? (memo[team] || (memo[team] = {})) : null)
  return { team, name: g.info.name || team, cwds: g.info.cwd ? [g.info.cwd] : [], leads: [{ team, name: g.info.name || team, model: g.leadModel }], ...g }
}
/**
 * The roll-up: the teams' tasks, conversations, log and board in one set, every id that is looked up (task id and owner, conversation member, the task
 * and question ids in the log, board task ids) prefixed with its team so T1 of one team is not T1 of another. Each conversation keeps its own
 * team's lead model, so the lead's-model baseline stays per team. Parallelism and the median come out over the whole set.
 */
export function mergeViews(vs) {
  const pre = (v, x) => v.team + '/' + x
  const entries = [], tasks = [], boardTasks = [], convs = [], markers = []
  for (const v of vs) {
    for (const e of v.entries) entries.push(e.task || e.question ? { ...e, ...(e.task ? { task: pre(v, e.task) } : {}), ...(e.question ? { question: pre(v, e.question) } : {}) } : e)
    for (const t of v.board.tasks) boardTasks.push({ ...t, id: pre(v, t.id) })
    for (const t of v.tasks) tasks.push({ ...t, id: pre(v, t.id), owner: t.owner == null ? t.owner : pre(v, t.owner) })
    for (const c of v.convs) convs.push({ ...c, member: pre(v, c.member), leadModel: v.leadModel })
    markers.push(...v.markers)
  }
  markers.sort((a, b) => a.t - b.t)
  const kept = []; for (const m of markers) if (!kept.some((x) => x.label === m.label && Math.abs(x.t - m.t) < 10 * 60000)) kept.push(m) // one marker made on every team, or one version seen by each, is one
  return { team: ALL, name: 'All teams', teams: vs.map((v) => v.team), cwds: vs.flatMap((v) => v.cwds), leads: vs.flatMap((v) => v.leads), entries, board: { tasks: boardTasks }, tasks, convs, markers: kept, leadModel: null, list: vs.flatMap((v) => v.list), info: {} }
}
export const metricsOf = (win, v, git = null) => windowMetrics(win, { tasks: v.tasks, convs: v.convs, log: v.entries, boardTasks: v.board.tasks, leadModel: v.leadModel, git })

const repoKeys = new Map()
function repoKey(cwd) { // two worktrees of one repository are one repository (so the roll-up's git lines are not counted twice)
  if (!cwd || !existsSync(cwd)) return null
  if (!repoKeys.has(cwd)) { const r = spawnSync('git', ['-C', cwd, 'rev-parse', '--git-common-dir'], { encoding: 'utf8' }); repoKeys.set(cwd, r.status === 0 && r.stdout.trim() ? (() => { const g = resolve(cwd, r.stdout.trim()); try { return realpathSync(g) } catch { return g } })() : null) }
  return repoKeys.get(cwd)
}
/** The git figures of a view: its own folder, or every team's folder summed once per repository. */
export function gitFor(v, from, to) {
  const seen = new Set(); let sum = null
  for (const cwd of v.cwds) {
    const k = repoKey(cwd); if (!k || seen.has(k)) continue; seen.add(k)
    const g = gitWindow(cwd, from, to); if (!g) continue
    sum = sum ? { commits: sum.commits + g.commits, lines: sum.lines + g.lines, testsAdded: sum.testsAdded + g.testsAdded } : g
  }
  return sum
}

/** Everything `team stats` shows for one team (or 'all'), as data. opts: { by: 'week'|'day'|'marker', since: marker label, now, git }; view: inputs already gathered. */
export function collect(team, opts = {}, view = null) {
  const now = opts.now || Date.now(), v = view || viewOf(team, now)
  const { markers, tasks, convs } = v
  const firsts = [...tasks.map((t) => t.startAt), ...convs.flatMap((c) => c.data.msgs.map((m) => m[0]).slice(0, 1))].filter(Boolean)
  let from = firsts.length ? Math.min(...firsts) : now
  if (opts.since) { const m = markers.find((x) => x.label === opts.since); if (!m) throw new Error('no marker "' + opts.since + '"; markers: ' + (markers.map((x) => x.label).join(', ') || 'none')); from = m.t }
  const wins = windowsOf({ from, to: now, by: opts.by || 'week', markers: opts.since ? markers.filter((m) => m.t >= from) : markers })
  const rows = wins.map((w) => metricsOf(w, v, opts.git === false ? null : gitFor(v, w.from, w.to)))
  return { team: v.team, name: v.name, by: opts.by || 'week', lead_model: v.leadModel || null, leads: v.leads, baseline: OPUS_BASELINE, markers, windows: rows, thin_below: THIN_TASKS, note: 'Estimated at API list prices from transcripts; a subscription is not billed per token. The Opus baseline prices the same tokens at ' + OPUS_BASELINE + ' list prices (effort changes how many tokens a model writes, not what a token costs).' }
}
/** The roll-up and one result per team (each with its own folder for git); a team that lacks the marker in `since` carries the error instead. */
export function collectAll(opts = {}) {
  const now = opts.now || Date.now(), views = teamIds().map((id) => viewOf(id, now)), all = mergeViews(views)
  return { all: collect(ALL, { ...opts, now }, all), teams: views.map((v) => { try { return collect(v.team, { ...opts, now }, v) } catch (e) { return { team: v.team, name: v.name, error: String(e.message || e), windows: [] } } }) }
}

/** Permission prompts and gate outcomes (chatdeck-data/approvals.jsonl, bin/approvals.mjs) for a team or all, rolled up over the last `days` days, and saved to
 *  chatdeck-data/stats/approvals.json for the Developer panel. Counts and normalised classes only. */
export function approvalsOf(team, { days = 7, now = Date.now(), min = CANDIDATE_MIN } = {}) {
  let entries = []; try { entries = parseLines(readFileSync(join(HOME, 'chatdeck-data', 'approvals.jsonl'), 'utf8')) } catch {}
  const from = now - days * 86400000, ids = team === ALL ? teamIds() : [team]
  let tasks = 0; for (const id of ids) tasks += completedTasks([...(readJson(join(teamDir(id), 'board.json'), { tasks: [] }).tasks || []), ...archivedTasks(id)]).filter((t) => !t.parent && t.doneAt >= from && t.doneAt < now + 1).length
  const r = { ...rollup(entries, { from, to: now + 1, team: team === ALL ? null : team, tasks, min }), days, at: new Date(now).toISOString() }
  try { writeJson(join(statsDir(team), 'approvals.json'), r) } catch {}
  return r
}
/** One period [from, to) between markers, for compare. markers: the team's (default) or the roll-up's. */
export function periodAt(team, markerA, markerB, now = Date.now(), markers = markersOf(team)) {
  const a = markers.find((m) => m.label === markerA), b = markers.find((m) => m.label === markerB)
  if (!a || !b) throw new Error('markers: ' + (markers.map((m) => m.label).join(', ') || 'none') + (a ? '' : '; no "' + markerA + '"') + (b ? '' : '; no "' + markerB + '"'))
  const next = markers.find((m) => m.t > b.t)
  return [{ from: a.t, to: b.t, label: markerA }, { from: b.t, to: next ? next.t : now, label: markerB }]
}

// ---- text -------------------------------------------------------------------------------------------------------------------------
const fmt$ = (x) => (x == null ? '-' : (x < 0 ? '-$' : '$') + (Math.abs(x) >= 100 ? Math.abs(x).toFixed(0) : Math.abs(x).toFixed(2))) // a negative saving reads -$0.50, not $-0.50
const fmtN = (x, d = 1) => (x == null ? '-' : String(Math.round(x * 10 ** d) / 10 ** d))
const day = (ms) => new Date(ms).toISOString().slice(0, 10)
/** The price-line row: how many turns of a model priced by prompt length ran over the line, what they cost, and how much of that was the extra. */
export const tierLine = (t) => '  ' + t.models.join(', ') + ' over its price line (' + (t.models.length ? Math.round((tierOf(t.models[0].startsWith('claude-') ? t.models[0] : 'claude-' + t.models[0]) || { tokens: 0 }).tokens / 1000) : 0) + 'k tokens): ' + t.over_turns + ' of ' + t.turns + ' turns (' + fmtN(t.over_turns_pct) + '%), ' + fmt$(t.over_cost) + ' = ' + fmtN(t.over_cost_share_pct) + '% of all spend, ' + fmt$(t.extra) + ' of it the higher price'
export function rowLines(r) {
  return [
    r.label + '  ' + r.tasks + ' task' + (r.tasks === 1 ? '' : 's') + (r.thin ? '  (thin: fewer than ' + THIN_TASKS + ')' : ''),
    '  cost ' + fmt$(r.cost) + ', per task ' + fmt$(r.cost_per_task) + ' (median ' + fmt$(r.cost_per_task_median) + ' over ' + r.tasks_costed + ')' + (r.cost_per_1k_lines != null ? ', per 1k changed lines ' + fmt$(r.cost_per_1k_lines) + ', ' + fmtN(r.lines_per_task, 0) + ' lines/task' : ''),
    '  no code in ' + fmtN(r.no_code_pct, 0) + '% of tasks (research, reviews, installs add cost, no lines)' + (r.excluded_tasks ? '; ' + r.excluded_tasks + ' system/empty left out' : ''),
    '  all on the lead\'s model: ' + fmt$(r.frontier_cost) + ' -> routing saves ' + fmt$(r.routing_saving) + (r.routing_saving_pct != null ? ' (' + r.routing_saving_pct + '%)' : '') + ' | all on ' + OPUS_BASELINE.replace(/^claude-/, '') + ': ' + fmt$(r.opus_cost) + ' -> saves ' + fmt$(r.opus_saving) + (r.opus_saving_pct != null ? ' (' + r.opus_saving_pct + '%)' : '') + ' | spend: read/search ' + fmtN(r.read_share_pct, 0) + '%, editing ' + fmtN(r.write_share_pct, 0) + '%, running and talking ' + fmtN(r.other_share_pct, 0) + '%',
    '  rework ' + fmtN(r.rework_pct, 0) + '% | reuse ' + fmtN(r.reuse_pct, 0) + '% | Jev fell back ' + fmtN(r.jev_fallback_pct, 0) + '%' + (r.commits != null ? ' | ' + r.commits + ' commits, ' + r.lines + ' lines changed, ' + r.tests_added + ' tests added' : ''),
    ...(r.rework && r.reuse ? reworkLines(r.rework, r.reuse) : []),
    ...(r.subtasks ? ['  subtasks: ' + r.subtasks + ' done, rolled into their top tasks; ' + r.child_rejected + ' sent back (' + r.child_rework_pct + '%)'] : []),
    ...(r.tier && r.tier.turns ? [tierLine(r.tier)] : []),
    routingLine(r.routing),
    '  person ' + fmtN(r.person_min) + ' min (' + fmtN(r.person_min_per_task) + '/task, ' + r.person_msgs + ' messages, ' + r.person_words + ' words, away ' + fmtN(r.away_min, 0) + ') | agents ' + fmtN(r.agent_min) + ' min (' + fmtN(r.agent_min_per_task) + '/task), parallelism ' + fmtN(r.parallelism) + ', waiting for the person ' + fmtN(r.waiting_for_person_min) + ' min | ' + r.questions + ' question' + (r.questions === 1 ? '' : 's') + ' to the person waited ' + fmtN(r.question_wait_min, 0) + ' min',
  ]
}
const short = (m) => String(m || '?').replace(/^claude-/, '')
export function statsText(S) {
  const who = S.team === ALL ? 'All teams (' + S.leads.length + '; leads: ' + S.leads.map((l) => l.team + ' ' + short(l.model)).join(', ') + ')' : 'Team ' + S.team + (S.lead_model ? ' (lead on ' + S.lead_model + ')' : '')
  const lines = [who + ' by ' + S.by + '. Markers: ' + (S.markers.map((m) => day(m.t) + ' ' + m.label).join(', ') || 'none')]
  for (const r of S.windows) lines.push(...rowLines(r))
  lines.push(S.note)
  return lines.join('\n')
}
/** `team stats --all`: the roll-up, then a block per team, then which teams had too few tasks to judge. */
export function allText(A) {
  const lines = [statsText(A.all)]
  for (const T of A.teams) { lines.push('', T.error ? 'Team ' + T.team + ': ' + T.error : statsText(T)) }
  const thin = thinTeams(A.teams), few = thin.filter((x) => x.why === 'few'), nobase = thin.filter((x) => x.why === 'nobase')
  lines.push('')
  if (few.length) lines.push('Too few tasks to judge (fewer than ' + THIN_TASKS + ' completed in the latest window): ' + few.map((x) => x.team + ' (' + x.now + ')').join(', '))
  if (nobase.length) lines.push('Nothing to compare with (fewer than ' + THIN_TASKS + ' in the window before): ' + nobase.map((x) => x.team + ' (' + x.before + ' before, ' + x.now + ' now)').join(', '))
  if (!thin.length) lines.push('Every team has ' + THIN_TASKS + ' or more completed tasks in its latest two windows.')
  return lines.join('\n')
}
/** Teams whose latest or previous window has fewer than THIN_TASKS completed tasks (the rule the efficiency chip uses for its trend). */
export function thinTeams(teams) {
  return teams.filter((T) => !T.error).map((T) => { const w = T.windows, a = w[w.length - 1], b = w[w.length - 2]; const now = a ? a.tasks : 0, before = b ? b.tasks : 0; return { team: T.team, now, before, why: now < THIN_TASKS ? 'few' : before < THIN_TASKS ? 'nobase' : null } }).filter((x) => x.why)
}
export function compareText(team, a, b, rows) {
  const [x, y] = rows
  const delta = (p, q, pct = true) => (p == null || q == null || p === 0 ? '' : ' (' + (q > p ? '+' : '') + Math.round(100 * (q - p) / p) + '%)')
  const pts = (p, q) => (p == null || q == null ? '' : ' (' + (q > p ? '+' : '') + Math.round(q - p) + ' pts)') // a figure that is itself a percentage (and can be negative) changes in points, not in % of itself
  const lines = [(team === 'all teams' ? 'All teams' : 'Team ' + team) + ': after ' + a + ' (' + day(x.from) + ' to ' + day(x.to) + ') vs after ' + b + ' (' + day(y.from) + ' to ' + day(y.to) + ')']
  const row = (name, f, show = fmtN, points = false) => lines.push('  ' + name.padEnd(26) + String(show(f(x))).padStart(9) + String(show(f(y))).padStart(9) + (points ? pts(f(x), f(y)) : delta(f(x), f(y))))
  row('completed tasks', (r) => r.tasks, (v) => v)
  row('cost per task', (r) => r.cost_per_task, fmt$); row('median cost per task', (r) => r.cost_per_task_median, fmt$)
  row('routing saving %', (r) => r.routing_saving_pct, (v) => fmtN(v, 0), true); row('saving vs all on Opus %', (r) => r.opus_saving_pct, (v) => fmtN(v, 0), true); row('rework %', (r) => r.rework_pct, (v) => fmtN(v, 0), true); row('reuse %', (r) => r.reuse_pct, (v) => fmtN(v, 0), true)
  row('person min per task', (r) => r.person_min_per_task); row('agent min per task', (r) => r.agent_min_per_task); row('parallelism', (r) => r.parallelism)
  if (x.thin || y.thin) lines.push('  thin windows (fewer than ' + THIN_TASKS + ' tasks): ' + [x.thin ? a : null, y.thin ? b : null].filter(Boolean).join(', ') + ': read the differences as noise.')
  return lines.join('\n')
}

/** `team stats ...` (argv after "stats"); returns the text or JSON to print. flags: { json, by, since, git, all, team }: --all is the roll-up and every team, --team <id> another team than the caller's. */
export function runStats(team, args, flags = {}) {
  const a = args.slice(), ids = flags.team || flags.all ? teamIds() : []
  if (flags.team && !ids.includes(flags.team)) throw new Error('no team "' + flags.team + '"; teams: ' + (ids.join(', ') || 'none'))
  const target = flags.team || team
  if (a[0] === 'mark') {
    const label = a.slice(1).join(' ').trim(); if (!label) throw new Error('stats mark needs a label: team stats mark "<label>"')
    if (flags.all) { const now = Date.now(); for (const id of ids) addMarker(id, label, now); return 'Marked "' + label + '" now on all ' + ids.length + ' teams.' }
    const n = addMarker(target, label); return 'Marked "' + label + '" now' + (target === team ? '' : ' on ' + target) + ' (' + n + ' marker' + (n === 1 ? '' : 's') + ').'
  }
  if (a[0] === 'compare') {
    if (!a[1] || !a[2]) throw new Error('team stats compare <markerA> <markerB>')
    const v = viewOf(flags.all ? ALL : target), wins = periodAt(v.team, a[1], a[2], Date.now(), v.markers)
    const rows = wins.map((w) => metricsOf(w, v, flags.git === false ? null : gitFor(v, w.from, w.to)))
    return flags.json ? { compare: [a[1], a[2]], team: v.team, windows: rows } : compareText(v.team === ALL ? 'all teams' : v.team, a[1], a[2], rows)
  }
  if (a[0] === 'approvals') { const days = Number(flags.days) || 7, r = approvalsOf(flags.all ? ALL : target, { days }); return flags.json ? r : rollupText(r, { days }) }
  const by = flags.by || 'week'
  const tail = (who) => { const r = approvalsOf(who, { days: 7 }); return r.prompts || r.gate_total ? '\n\n' + rollupText(r, { days: 7 }) : '' }
  if (flags.all) { const A = collectAll({ by, since: flags.since, git: flags.git }); return flags.json ? { ...A, approvals: approvalsOf(ALL) } : allText(A) + tail(ALL) }
  const S = collect(target, { by, since: flags.since, git: flags.git })
  return flags.json ? { ...S, approvals: approvalsOf(target) } : statsText(S) + tail(target)
}
