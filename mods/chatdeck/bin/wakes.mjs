// The wake ledger (T92, HarnessMM brief section 6, recommendations 1, 5 and the measuring half of 6). MEASURING ONLY: nothing here
// changes what Chatdeck does, makes a model call, or sends a message.
//   wakes.jsonl         one line per session turn: member, session, cause, tokens in/out/cache, seconds, and for a nudge whether
//                       the turn made progress (a commit, a task move or a checkpoint) or was a no-op.
//   wake-causes.jsonl   what started a turn: appended by team.mjs (a message, a report, a resume) and by the watchdog (each nudge).
// The watchdog reads both when a member's turn ends and writes the wake line. A turn shorter than the watchdog's 20 s look is not seen.
// `team usage --wakes [--since 7d]` reads them back (reportOf / formatReport), with the Jev override rate from the team log.
import { appendFileSync, readFileSync, openSync, readSync, fstatSync, closeSync } from 'node:fs'
import { teamFile, now } from './teamkit.mjs'
import { trimOld } from './logarchive.mjs'
import { byRole } from './jev.mjs'
import { usageCost } from './prices.mjs'

export const WAKES = 'wakes.jsonl', CAUSES = 'wake-causes.jsonl'
// A cause older than this before the watchdog noticed the turn start is not what started it (an FYI that landed mid-turn).
export const CAUSE_WINDOW_MS = 150000
// A member that was just started takes a while to boot before its first turn shows as working: its 'start' cause stays valid longer.
export const START_WINDOW_MS = 600000
// Kinds of log entry by a member that count as progress for a nudged turn (task moves and checkpoints are 'task' entries); a commit counts too.
const PROGRESS_KINDS = ['task']

const addLine = (path, rec) => { try { appendFileSync(path, JSON.stringify(rec) + '\n') } catch {} }
const readLines = (path) => { try { return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) } catch { return [] } }

/** Record what is about to wake `to` (a member name). cause: 'report' | 'message' | 'nudge:<kind>' | 'resume' | 'limit carry-on' | 'other'. Never throws. */
export function noteCause(team, to, cause, from) {
  if (!team || !to || !cause) return
  addLine(teamFile(team, CAUSES), { t: now(), to, cause, ...(from ? { from } : {}) })
}
export const readCauses = (team) => readLines(teamFile(team, CAUSES))
export const readWakes = (team, sinceMs = 0) => readLines(teamFile(team, WAKES)).filter((w) => Date.parse(w.at) >= sinceMs)
/** Both files only grow and are read whole: causes matter for minutes, wakes for the reports (--since, the replay). */
export function trimWakes(team) { try { trimOld(teamFile(team, CAUSES), { days: 7, minBytes: 256 * 1024 }); trimOld(teamFile(team, WAKES), { days: 180, minBytes: 2 * 1024 * 1024 }) } catch {} }
export const appendWake = (team, rec) => addLine(teamFile(team, WAKES), rec)

/** The cause of the turn `member` started (noticed at `startMs`): the earliest unconsumed cause noted up to then and within CAUSE_WINDOW_MS
 *  (START_WINDOW_MS for a 'start': the member was still booting). Nothing recorded: if this is the member's first turn on record
 *  (`first`) the start of its session caused it ('start', inferred); otherwise nothing in Chatdeck sent it and the person typed it
 *  ('person', inferred). T179: before this, a member's first wake and every unlabeled one counted as 'person' (41% of tokens in T175). */
export function causeFor(causes, member, startMs, cursorMs = 0, win = CAUSE_WINDOW_MS, first = false) {
  const mine = causes.filter((c) => c.to === member).map((c) => ({ ...c, ms: Date.parse(c.t) }))
    .filter((c) => c.ms > cursorMs && c.ms <= startMs + 1000 && startMs - c.ms <= (c.cause === 'start' ? Math.max(win, START_WINDOW_MS) : win)).sort((a, b) => a.ms - b.ms)
  if (!mine.length) return first ? { cause: 'start', inferred: true, also: 0 } : { cause: 'person', inferred: true, also: 0 }
  return { cause: mine[0].cause, ...(mine[0].from ? { from: mine[0].from } : {}), also: mine.length - 1 }
}

/** Tokens a transcript recorded between two times: each model response once (Claude Code writes one record per content block with the same
 *  message id and usage). in: new input tokens; out: output; cache: cache reads and writes. Reads at most the last 16 MB. */
export function turnTokens(path, sinceMs, untilMs = Infinity) {
  const z = { in: 0, out: 0, cacheRead: 0, cacheWrite: 0, calls: 0, model: null, usd: null }
  if (!path) return z
  let text = ''
  try {
    const fd = openSync(path, 'r')
    try { const size = fstatSync(fd).size, len = Math.min(size, 16 * 1024 * 1024), b = Buffer.alloc(len); readSync(fd, b, 0, len, size - len); text = b.toString('utf8') } finally { closeSync(fd) }
  } catch { return z }
  const seen = new Map()
  for (const l of text.split('\n')) {
    if (!l || l.indexOf('"usage"') < 0) continue
    let e; try { e = JSON.parse(l) } catch { continue }
    if (e.type !== 'assistant' || !e.message || !e.message.usage || e.isSidechain) continue
    const at = Date.parse(e.timestamp || ''); if (!(at >= sinceMs && at <= untilMs)) continue
    seen.set(e.message.id || e.uuid || l.length + ':' + at, { u: e.message.usage, model: e.message.model })   // the last record of a response carries its final output count
    if (e.message.model && e.message.model !== '<synthetic>') z.model = e.message.model   // the model of the turn's last response
  }
  // Priced request by request: a model's higher price above a size counts for each request's own size, not for the turn's sum.
  for (const { u, model } of seen.values()) {
    const h1 = (u.cache_creation && u.cache_creation.ephemeral_1h_input_tokens) || 0, d = model && model !== '<synthetic>' ? usageCost(model, { input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite5: Math.max(0, (u.cache_creation_input_tokens || 0) - h1), cacheWrite1h: h1 }) : null
    if (d != null) z.usd = (z.usd || 0) + d
    z.in += u.input_tokens || 0; z.out += u.output_tokens || 0; z.cacheRead += u.cache_read_input_tokens || 0; z.cacheWrite += u.cache_creation_input_tokens || 0; z.calls++ }
  return z
}

/** Did a turn make progress? From the team log (entries by the member between the start and the end) and the member's git head. */
export function progressOf({ log, member, sinceMs, untilMs, headBefore, headAfter }) {
  const via = []
  if (headBefore && headAfter && headBefore !== headAfter) via.push('commit')
  for (const e of log) {
    if (e.from !== member || !PROGRESS_KINDS.includes(e.kind)) continue
    const t = Date.parse(e.t); if (t >= sinceMs && t <= untilMs) { via.push(/checkpoint/.test(e.text || '') ? 'checkpoint' : 'task move'); break }
  }
  return { progress: via.length > 0, via }
}

/** Build the wake line at the end of a turn. */
export function wakeRecord({ member, role, session, cause, startMs, endMs, tokens, progress, model, effort }) {
  return { at: new Date(endMs).toISOString(), member, role: role || null, session: session || null, cause: cause.cause, ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(cause.from ? { from: cause.from } : {}), ...(cause.inferred ? { inferred: true } : {}), ...(cause.also ? { also: cause.also } : {}),
    secs: Math.max(0, Math.round((endMs - startMs) / 1000)), tok: { in: tokens.in, out: tokens.out, cacheRead: tokens.cacheRead, cacheWrite: tokens.cacheWrite, calls: tokens.calls }, ...(tokens.usd != null ? { usd: Number(tokens.usd.toFixed(6)) } : {}),
    ...(progress ? { payoff: progress.progress ? 'progress' : 'noop', ...(progress.via.length ? { via: progress.via } : {}) } : {}) }
}
export const isNudge = (c) => /^nudge:/.test(c) || c === 'limit carry-on'
const total = (w) => (w.tok.in || 0) + (w.tok.out || 0) + (w.tok.cacheRead || 0) + (w.tok.cacheWrite || 0)

/** How often Jev's model/effort pick differs from the role default (byRole), from the log's start entries. Fallbacks to the default are counted apart. */
export function jevOverrides(log) {
  const starts = log.filter((e) => e.kind === 'start' && e.route && e.role && e.model && !/^set by you/.test(e.route.why || ''))
  const jev = starts.filter((e) => e.route.p != null && e.route.by !== 'default')
  const differs = jev.filter((e) => { const d = byRole(e.role, '', e.text); return d.model !== e.model || d.effort !== e.effort })
  return { starts: starts.length, jev: jev.length, fallbacks: starts.length - jev.length, differs: differs.length, rate: jev.length ? differs.length / jev.length : null }
}

/** Dollars at API list prices for one wake (null: no model recorded, or one the price table does not know). An estimate: a subscription is not billed per token. */
// A line from before usd was kept: its average request, times how many there were.
export const wakeUsd = (w) => { if (w.usd != null) return w.usd; const n = w.tok.calls || 1, d = w.model ? usageCost(w.model, { input: w.tok.in / n, output: w.tok.out / n, cacheRead: w.tok.cacheRead / n, cacheWrite5: w.tok.cacheWrite / n }) : null; return d == null ? null : d * n }
const bump = (m, k, w) => { const r = m[k] || (m[k] = { wakes: 0, tokens: 0, out: 0, cache: 0, secs: 0, usd: 0, usdWakes: 0 }); const d = wakeUsd(w); if (d != null) { r.usd += d; r.usdWakes++ } r.wakes++; r.tokens += total(w); r.out += w.tok.out || 0; r.cache += (w.tok.cacheRead || 0) + (w.tok.cacheWrite || 0); r.secs += w.secs || 0 }
/** Totals by cause and by member, wasted nudges, the Jev override rate. wakes: lines of wakes.jsonl (several teams allowed); log: team log entries. */
export function reportOf(wakes, log = []) {
  const byCause = {}, byMember = {}, byModel = {}, all = { wakes: wakes.length, tokens: 0, out: 0, usd: 0, usdWakes: 0, inferred: 0, inferredTokens: 0 }
  const nudges = { total: 0, progress: 0, noop: 0, unknown: 0, noopTokens: 0, byKind: {} }
  for (const w of wakes) {
    bump(byCause, w.cause, w); bump(byMember, w.member, w); bump(byModel, w.model ? w.model.replace(/^claude-/, '') + (w.effort ? ' · ' + w.effort : '') : 'unknown', w); all.tokens += total(w); all.out += w.tok.out || 0
    { const d = wakeUsd(w); if (d != null) { all.usd += d; all.usdWakes++ } }
    if (w.inferred) { all.inferred++; all.inferredTokens += total(w) }
    if (!isNudge(w.cause)) continue
    nudges.total++
    const k = nudges.byKind[w.cause] || (nudges.byKind[w.cause] = { total: 0, noop: 0, tokens: 0, noopTokens: 0 }); k.total++; k.tokens += total(w)
    if (w.payoff === 'progress') nudges.progress++
    else if (w.payoff === 'noop') { nudges.noop++; nudges.noopTokens += total(w); k.noop++; k.noopTokens += total(w) }
    else nudges.unknown++
  }
  return { ...all, byCause, byMember, byModel, nudges, jev: jevOverrides(log) }
}

const k = (n) => n >= 10000 ? Math.round(n / 1000) + 'k' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n)
const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : 'n/a'
export function formatReport(r, label) {
  const L = [label + ': ' + r.wakes + ' wake' + (r.wakes === 1 ? '' : 's') + ', ' + k(r.tokens) + ' tokens (' + k(r.out) + ' output)']
  const table = (title, m) => { const rows = Object.entries(m).sort((a, b) => b[1].tokens - a[1].tokens); if (!rows.length) return; L.push('', 'By ' + title + ':'); for (const [n, v] of rows) L.push('  ' + n.padEnd(24) + String(v.wakes).padStart(5) + ' wakes  ' + k(v.tokens).padStart(7) + ' tokens  ' + k(v.out).padStart(6) + ' out  ' + Math.round(v.secs / 60) + ' min' + (v.usdWakes ? '  ~$' + v.usd.toFixed(2) : '')) }
  table('cause', r.byCause); table('member', r.byMember); if (r.byModel) table('model', r.byModel)
  if (r.usdWakes) L.push('', 'Estimated cost at API list prices: ~$' + r.usd.toFixed(2) + ' over ' + r.usdWakes + ' of ' + r.wakes + ' wakes with a recorded model (wakes before T179 have none).')
  if (r.inferred) L.push('Cause inferred (none noted): ' + r.inferred + ' wake' + (r.inferred === 1 ? '' : 's') + ', ' + k(r.inferredTokens) + ' tokens (' + pct(r.inferredTokens, r.tokens) + ').')
  const n = r.nudges
  L.push('', 'Nudges: ' + n.total + ' woke a member; ' + n.progress + ' led to progress (a commit, task move or checkpoint), ' + n.noop + ' were no-ops (' + pct(n.noop, n.progress + n.noop) + ' wasted, ' + k(n.noopTokens) + ' tokens)' + (n.unknown ? ', ' + n.unknown + ' not judged' : ''))
  for (const [kind, v] of Object.entries(n.byKind).sort((a, b) => b[1].noopTokens - a[1].noopTokens)) L.push('  ' + kind.padEnd(24) + String(v.total).padStart(5) + ' sent  ' + String(v.noop).padStart(4) + ' no-op  ' + k(v.noopTokens).padStart(7) + ' tokens wasted')
  const j = r.jev
  L.push('', 'Jev: ' + (j.jev ? j.differs + ' of ' + j.jev + ' picks differ from the role default (' + pct(j.differs, j.jev) + ' override rate)' : 'no Jev picks in the log') + (j.fallbacks ? '; ' + j.fallbacks + ' start' + (j.fallbacks === 1 ? '' : 's') + ' fell back to the default' : ''))
  L.push('', 'Measuring only: a turn shorter than the watchdog\'s 20 s look is not seen; a cause none was noted for is "start" for a member\'s first turn on record and "person" otherwise (both marked inferred).')
  return L.join('\n')
}

// ---- Offline tuning replay (T92 follow-up T94, brief rec 8) ------------------------------------------------------------------
// Replays logged wakes against candidate nudge settings and ESTIMATES what each would have saved. It prints a recommendation and changes
// nothing: no setting is written, nothing is deployed. Days are split into train and validation; a candidate is recommended only if it
// saves tokens on both and loses (almost) no progress on validation. What the ledger cannot show (a nudge's idle time is estimated
// from the gap since the member's previous turn ended) is said in the output.
export const TUNE = { factors: [1.5, 2, 3], trainShare: 0.7, minNudges: 5, maxLostShare: 0.1 }
const dayOf = (w) => String(w.at).slice(0, 10)
const wtok = (w) => total(w)
/** For each nudge wake: its idle gap (secs between the member's previous turn end and this turn's start) and when the member's next
 *  non-nudge wake started after that previous end, so a longer timer can be tested for being pre-empted. */
export function nudgeFacts(wakes) {
  const by = {}; for (const w of wakes) (by[w.member] = by[w.member] || []).push(w)
  const out = []
  for (const list of Object.values(by)) {
    list.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    list.forEach((w, i) => {
      if (!isNudge(w.cause) || i === 0) return
      const prevEnd = Date.parse(list[i - 1].at), start = Date.parse(w.at) - (w.secs || 0) * 1000, gap = Math.max(0, (start - prevEnd) / 1000)
      // another wake of this member that started before this nudge: it would have come anyway (not possible to be earlier than prevEnd, so none); after
      // the nudge: the earliest non-nudge wake from the prior end is this one's successor.
      const next = list.slice(i + 1).find((x) => !isNudge(x.cause))
      const nextGap = next ? Math.max(0, (Date.parse(next.at) - (next.secs || 0) * 1000 - prevEnd) / 1000) : null
      out.push({ w, day: dayOf(w), gap, nextGap, tokens: wtok(w), progress: w.payoff === 'progress' })
    })
  }
  return out
}
// A candidate decides, for a nudge fact, whether the nudge would NOT have been sent.
export function candidatesOf(facts) {
  const kinds = [...new Set(facts.map((f) => f.w.cause))].sort()
  return [
    ...TUNE.factors.map((x) => ({ id: 'timers x' + x, what: 'every nudge timer ' + x + ' times longer', avoids: (f) => f.nextGap != null && f.nextGap < f.gap * x })),
    ...kinds.map((kd) => ({ id: 'fold ' + kd, what: 'stop sending ' + kd + ' (fold it into the next delivery)', avoids: (f) => f.w.cause === kd })),
  ]
}
const score = (facts, c) => { const a = facts.filter((f) => c.avoids(f)); return { nudges: facts.length, avoided: a.length, tokens: a.reduce((s, f) => s + f.tokens, 0), lost: a.filter((f) => f.progress).length } }
export function replayOf(wakes) {
  const facts = nudgeFacts(wakes), days = [...new Set(facts.map((f) => f.day))].sort()
  const nTrain = days.length < 2 ? days.length : Math.max(1, Math.min(days.length - 1, Math.round(days.length * TUNE.trainShare)))
  const trainDays = new Set(days.slice(0, nTrain)), train = facts.filter((f) => trainDays.has(f.day)), valid = facts.filter((f) => !trainDays.has(f.day))
  const rows = candidatesOf(facts).map((c) => {
    const tr = score(train, c), va = score(valid, c)
    const enough = tr.nudges >= TUNE.minNudges && va.nudges >= TUNE.minNudges
    const ok = enough && tr.tokens > 0 && va.tokens > 0 && va.lost <= Math.floor(va.nudges * TUNE.maxLostShare) && tr.lost <= Math.floor(tr.nudges * TUNE.maxLostShare)
    return { id: c.id, what: c.what, train: tr, valid: va, recommend: ok, enough }
  })
  return { days: days.length, trainDays: nTrain, validDays: days.length - nTrain, nudges: facts.length, train: train.length, valid: valid.length, rows,
    best: rows.filter((r) => r.recommend).sort((a, b) => b.valid.tokens - a.valid.tokens)[0] || null }
}
export function formatReplay(r, label) {
  const L = [label + ': replay of ' + r.nudges + ' nudge wake' + (r.nudges === 1 ? '' : 's') + ' over ' + r.days + ' day' + (r.days === 1 ? '' : 's') + ' (' + r.trainDays + ' train, ' + r.validDays + ' validation)']
  if (!r.valid || !r.train) L.push('Too little to split: need nudges on at least 2 days. Nothing is recommended.')
  if (r.rows.length) {
    L.push('', 'Candidate'.padEnd(34) + 'train: avoided / tokens / progress lost'.padEnd(44) + 'validation')
    for (const c of r.rows) L.push((c.id).padEnd(34) + (c.train.avoided + ' of ' + c.train.nudges + ' / ' + k(c.train.tokens) + ' / ' + c.train.lost).padEnd(44) + (c.valid.avoided + ' of ' + c.valid.nudges + ' / ' + k(c.valid.tokens) + ' / ' + c.valid.lost) + (c.recommend ? '  <- holds on both' : !c.enough ? '  (too few)' : ''))
  }
  L.push('', r.best ? 'Recommendation (not applied): ' + r.best.what + '. It would have avoided ' + r.best.valid.avoided + ' of ' + r.best.valid.nudges + ' nudges on the validation days (about ' + k(r.best.valid.tokens) + ' tokens) with ' + r.best.valid.lost + ' progress lost.' : 'Recommendation: change nothing. No candidate saved tokens on both train and validation days with (almost) no progress lost, on enough nudges (at least ' + TUNE.minNudges + ' in each).')
  L.push('', 'Estimates, not measurements: a nudge\'s idle time is taken from the gap since the member\'s previous turn ended, and "avoided" means the member started again on its own before a longer timer would have fired. "Progress lost" counts avoided nudges whose turn did make progress (an upper bound).',
    'Context size (rec 7): no change suggested. Compaction stays threshold-based; renewing banks every step added about 20% in the paper, an analogy and not a test here.',
    'This report changes no setting and nothing is deployed automatically: apply a change by hand, if at all, and re-measure with team usage --wakes.')
  return L.join('\n')
}
