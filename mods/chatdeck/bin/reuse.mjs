// Reuse of an idle member for a new start (team start). Pure parts, so they can be tested with Jev stubbed.
// A reused member does the task and stays what it was (a helper start gives it the task, not a short life).
// Role and model are hints in Jev's criteria, never filters: an idle reviewer can take work a lead called for an implementer.

// Why the reuse check does not run (null = it runs). Logged as kind 'reuse-skip' so a skipped check is visible.
export function reuseSkip({ byYou, forceNew, jev, idle }) {
  if (byYou) return 'started by the person: exactly the member asked for'
  if (forceNew) return '--new'
  if (!jev) return 'Jev is off or has no key'
  if (!idle) return 'nobody idle with nothing open on the board'
  return null
}
// The reason of a logged reuse-skip row (rows from before T210 carry only the text).
export function skipReasonOf(e) {
  const r = e.route || {}; if (r.reason) return r.reason
  const w = String(r.why || '')
  return w === '--new' ? 'new-flag' : /^started by the person/.test(w) ? 'person' : /^Jev is off/.test(w) ? 'jev-off' : /^nobody idle/.test(w) ? 'nobody-idle' : /^Jev gave no answer/.test(w) ? 'jev-no-answer' : /^Jev: nobody idle/.test(w) ? 'jev-said-new' : 'other'
}

// Idle members that could take the task. Not the lead, not short helpers, nothing open on the board.
// With --worktree: only one whose own worktree on the same repository is clean (worktreeOk). Role and model do not exclude.
export function idleWorkers(roster, { nameOf, openOn, wantWorktree = false, worktreeOk = () => true }) {
  return roster.filter((m) => m.labels.role !== 'lead' && m.labels.life !== 'short' && (m.status === 'idle' || m.status === 'done') && !openOn(nameOf(m)) && (!wantWorktree || worktreeOk(m)))
}

// The hint about what the start asked for, added to each candidate's criterion text.
export function askedHint(m, { role, model }) {
  const diff = [], same = []
  if (role) (m.labels.role === role ? same : diff).push('role ' + (m.labels.role || 'worker') + (m.labels.role === role ? '' : ', asked ' + role))
  if (model && m.labels['chatdeck.model']) (m.labels['chatdeck.model'] === model ? same : diff).push('model ' + m.labels['chatdeck.model'] + (m.labels['chatdeck.model'] === model ? '' : ', asked ' + model))
  return (diff.length ? '. Differs from the start: ' + diff.join('; ') + ' (a hint only: fine to reuse when its context fits)' : '') + (same.length ? '. Matches the start: ' + same.map((x) => x.split(' ')[0]).join(' and ') : '')
}

export const REUSE_INSTRUCTIONS = 'A team lead has a new task. Give it to an idle worker whose last task makes it a good fit (it keeps that context), or start a new worker. A worker with a large, stale context is slower and costlier to keep: reuse it only when the task clearly builds on its files. Files that overlap with the new task favour reuse. The role or model the lead asked for is a hint, not a requirement: an idle worker of another role or model is fine when its last task and files fit. A short helper start is no reason to start new: the idle worker does the task and stays a member.'
