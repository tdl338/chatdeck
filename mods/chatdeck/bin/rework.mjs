// Rework and reuse counts for the stats (T210, from the T209 review). Pure: the log and board tasks in, numbers and lines out.
import { skipReasonOf } from './reuse.mjs'

export const SKIP_REASONS_SINCE = '2026-12-18' // reuse-skip rows with a reason exist from this day; earlier weeks cannot be rebuilt
const REASON_TEXT = { 'nobody-idle': 'nobody idle', 'new-flag': '--new', 'jev-off': 'Jev off', 'jev-said-new': 'Jev said new', 'jev-no-answer': 'Jev no answer', person: 'started by the person', other: 'other' }
const pct = (a, b) => (b ? Math.round(100 * a / b) : null)

/** A done task went through Review when its history shows a result in Review, an accept or a send-back. */
export const reviewedOf = (t) => (t.history || []).some((h) => /in Review|^accepted|^sent back/.test(h.what || ''))

/**
 * Rework for one window. done: the window's counted tasks (completedTasks rows, after rules 1 and 2); inTime: all done in the window before rule 2;
 * boardTasks: the raw board tasks (open rework, fix-up links).
 */
export function reworkOf({ done, inTime, boardTasks = [], win }) {
  const inWin = (t) => t >= win.from && t < win.to
  const rejected = done.filter((t) => t.outcome === 'rejected').length
  const blocked = done.filter((t) => t.outcome === 'blocked').length
  const reviewed = done.filter((t) => t.reviewed), rejectedReviewed = reviewed.filter((t) => t.outcome === 'rejected').length
  // A task sent back and not yet done again: counted in the week of the reject (item 3).
  let open = 0
  for (const t of boardTasks) {
    if (t.status === 'done') continue
    const sb = (t.history || []).filter((h) => /^sent back/.test(h.what || '')).pop()
    if (sb && inWin(Date.parse(sb.t))) open++
  }
  // Rule 2 drops (item 4): how many of the dropped tasks were rejected ones.
  const kept = new Set(done.map((t) => t.id))
  const dropped = inTime.filter((t) => !t.system && !kept.has(t.id)), droppedRejected = dropped.filter((t) => t.outcome === 'rejected').length
  const fixups = boardTasks.filter((t) => t.fixes && inWin(Date.parse(t.created || '')))
  return {
    n: done.length, rejected, blocked, reviewed: reviewed.length, rejected_reviewed: rejectedReviewed, open_rework: open, dropped_rule2: dropped.length, dropped_rejected: droppedRejected, fixup_tasks: fixups.length,
    rework_pct: pct(rejected, done.length), reviewed_pct: pct(reviewed.length, done.length), rejected_of_reviewed_pct: pct(rejectedReviewed, reviewed.length),
  }
}

/**
 * Reuse and resume counts for one window from the team log (items 8-10). reuse % = reuse / (worker starts + reuse): lead starts are left out and
 * short helpers are shown apart. Resumes are split by who brought the member back; offers by whether a resume followed.
 */
export function reuseCounts(log, win) {
  const inWin = (e) => { const t = Date.parse(e.t); return t >= win.from && t < win.to }
  const rows = log.filter(inWin)
  const starts = rows.filter((e) => e.kind === 'start' && e.role !== 'lead')
  const helpers = starts.filter((e) => e.life === 'short'), workers = starts.length - helpers.length
  const reused = rows.filter((e) => e.kind === 'reuse').length
  const skips = {}; for (const e of rows) if (e.kind === 'reuse-skip') { const k = skipReasonOf(e); skips[k] = (skips[k] || 0) + 1 }
  const resumes = { person: 0, lead: 0, member: 0 }
  for (const e of rows) if (e.kind === 'resume') resumes[e.from === 'you' ? 'person' : e.from === 'lead' ? 'lead' : 'member']++
  const offers = rows.filter((e) => e.kind === 'offer').length, taken = rows.filter((e) => e.kind === 'resume' && e.offered).length
  return {
    worker_starts: workers, helper_starts: helpers.length, reused, reuse_pct: pct(reused, workers + reused),
    skips, skip_total: Object.values(skips).reduce((a, b) => a + b, 0), offers, offers_taken: taken, resumes, resume_total: resumes.person + resumes.lead + resumes.member,
    new_flag_starts: starts.filter((e) => e.flags && e.flags.new).length,
  }
}

export const skipsText = (skips) => Object.entries(skips).sort((a, b) => b[1] - a[1]).map(([k, v]) => v + ' ' + (REASON_TEXT[k] || k)).join(', ')

/** The rework and reuse lines of a window row. */
export function reworkLines(w, u) {
  const L = []
  L.push('  rework: ' + w.rejected + ' of ' + w.n + ' done sent back (' + (w.rework_pct == null ? '-' : w.rework_pct + '%') + ')'
    + ' | reviewed ' + w.reviewed + ' of ' + w.n + ' (' + (w.reviewed_pct == null ? '-' : w.reviewed_pct + '%') + '), sent back ' + w.rejected_reviewed + ' of ' + w.reviewed + ' reviewed (' + (w.rejected_of_reviewed_pct == null ? '-' : w.rejected_of_reviewed_pct + '%') + ')'
    + (w.blocked ? ' | ' + w.blocked + ' blocked (not rework)' : '') + (w.open_rework ? ' | ' + w.open_rework + ' sent back, not done yet' : '')
    + (w.fixup_tasks ? ' | ' + w.fixup_tasks + ' fix-up task' + (w.fixup_tasks === 1 ? '' : 's') + ' (--fixes)' : '')
    + (w.dropped_rule2 ? ' | ' + w.dropped_rule2 + ' empty left out' + (w.dropped_rejected ? ' (' + w.dropped_rejected + ' of them sent back)' : '') : ''))
  L.push('  reuse: ' + u.reused + ' of ' + (u.worker_starts + u.reused) + ' worker starts (' + (u.reuse_pct == null ? '-' : u.reuse_pct + '%') + '), ' + u.helper_starts + ' short helper start' + (u.helper_starts === 1 ? '' : 's') + ' apart'
    + ' | check skipped ' + u.skip_total + (u.skip_total ? ' (' + skipsText(u.skips) + '; reasons known since ' + SKIP_REASONS_SINCE + ')' : '')
    + ' | offers ' + u.offers + ', taken ' + u.offers_taken + ' | resumes ' + u.resume_total + ' (person ' + u.resumes.person + ', lead ' + u.resumes.lead + ', member ' + u.resumes.member + ')')
  return L
}
