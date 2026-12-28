// The two documents of a Night Shift (specs/night-shift.md section 7). PURE. Results, commits, times and refusals come from Chatdeck's records;
// the Lead's own words are used only where words are needed, so a shift that broke off still gets both.
import { gitWord } from './nightrepo.mjs'
import { some, clock, left } from './looks.mjs'
const long = (a, b) => left(new Date(b) - new Date(a))
const one = (s) => String(s ?? '').replace(/\s*\n\s*/g, ' ').trim()
const bullets = (l, none) => (l.length ? l.map((x) => '- ' + one(x)).join('\n') : none)

/** passed: every check is fine; same: some fail, as before; worse; none: no checks. */
export function health(before, after, worseList) {
  if (!after?.length) return 'none'
  return after.every((c) => c.ok) ? 'passed' : worseList.length ? 'worse' : 'same'
}
const HEALTH = { passed: 'The project\'s tests and checks all pass.', same: 'Some tests fail, but no more than when the shift started.', worse: 'Something that worked at the start fails now. Look at this before keeping anything.', none: 'The project\'s tests weren\'t run at the end, so nothing here is confirmed by tests.' }
export const keepMessage = (name) => 'Night shift ' + name + ' kept'

/** f: { project, name, start, end, why, night: {branch, tag, start, main}, endCommit, standing, commits, refused: [{at, refused, why}], worse, warnings, files: {handoff, decisions} } */
export function briefing(f) {
  const s = f.standing, done = s.tasks.filter((t) => t.state === 'done'), parked = s.tasks.filter((t) => t.state === 'parked'), ask = parked.filter((t) => t.decision), h = health(s.checks.start, s.checks.end, f.worse)
  const words = s.closing, kept = f.commits.length > 0
  const out = ['# Morning Briefing: ' + f.project + ', ' + f.name, '',
    '## Bottom line', '', words ? one(words.bottomLine) : some(done.length, 'task') + ' finished, ' + parked.length + ' parked.' + (f.cut ? ' The shift was cut short, so this was put together from its records.' : ''), '',
    '*' + clock(f.start) + ' to ' + clock(f.end) + ' (' + long(f.start, f.end) + '). It ended because ' + f.why + '.*', '']
  if (ask.length) { out.push('## Needs your decision', ''); ask.forEach((t, i) => out.push((i + 1) + '. **' + one(t.decision.question) + '**', '   - Options: ' + t.decision.options.map(one).join('; '), '   - Recommended: ' + one(t.decision.recommendation), '   - Waiting for it: ' + one(t.decision.waiting), '')) }
  out.push('## Done', '', bullets(done.length && words?.finished.length ? words.finished : done.map((t) => t.done), 'Nothing was finished.'), '')
  const other = parked.filter((t) => !t.decision)
  out.push('## Parked', '', bullets([...ask.map((t) => t.title + ': waits for your decision above.'), ...other.map((t) => t.title + ': ' + t.why)], 'Nothing was parked.'), '', ...(other.length ? ['What to do next for ' + (other.length === 1 ? 'this' : 'these') + ', and any text that was prepared, is in the Shift Handoff. Start my day opens a conversation that has read it.', ''] : []))
  out.push('## Health check', '', '- ' + HEALTH[h], ...(h === 'worse' ? f.worse.map((x) => '- ' + x) : []), ...(words ? words.lookAt.map((x) => '- Worth a look: ' + one(x)) : done.filter((t) => t.report.unsure).map((t) => '- Worth a look: ' + one(t.title) + '. ' + one(t.report.unsure))), ...(f.warnings || []).map((w) => '- ' + w), '')
  out.push('## Review, keep or undo', '')
  if (!kept) out.push('Nothing was changed, so there is nothing to keep or undo.', '')
  else out.push('Your project is as you left it. The night\'s work is on its own branch, `' + f.night.branch + '`.', '',
    'To keep nothing, do nothing.', '', 'To see what changed, run this in the project\'s folder:', '', '```bash', 'git diff --stat ' + f.night.tag + ' ' + f.night.branch, '```', '',
    'To keep all of it (on `' + f.night.main + '`, with your own changes committed first):', '', '```bash', gitWord(f.repo) + ' merge --no-ff -m "' + keepMessage(f.name) + '" ' + f.night.branch, '```', '',
    'To undo the whole night after keeping it:', '', '```bash', gitWord(f.repo) + ' revert --no-edit -m 1 ":/^' + keepMessage(f.name) + '"', '```', '')
  out.push('## Refused by the guard', '', f.refused.length ? some(f.refused.length, 'action') + ' refused before running:' + '\n\n' + [...new Set(f.refused.map((r) => '- `' + one(r.refused).replace(/`/g, "'").slice(0, 90) + '`'))].slice(0, 6).join('\n') + (new Set(f.refused.map((r) => r.refused)).size > 6 ? '\n- and more, in the shift log' : '') : 'Nothing was refused.', '')
  out.push('## Today', '', bullets(words?.suggestions?.slice(0, 4) || [ask.length ? 'Answer the question' + (ask.length > 1 ? 's' : '') + ' above.' : null, kept ? 'Look at the night\'s work, then keep it or leave it.' : null, parked.length ? 'Pick up what was parked.' : null].filter(Boolean), 'Nothing in particular.'), '')
  return out.join('\n')
}

const checkRows = (a = [], b = []) => { const say = (c) => (!c ? 'not run' : c.ok ? 'passed' : c.slow ? 'took too long' : 'failed' + (c.failed ? ' (' + c.failed + ')' : '')); const l = [...new Set([...a, ...b].map((c) => c.line))]; return l.length ? ['| Command | At the start | At the end |', '| --- | --- | --- |', ...l.map((x) => '| `' + x + '` | ' + say(a.find((c) => c.line === x)) + ' | ' + say(b.find((c) => c.line === x)) + ' |')].join('\n') : 'No commands were approved for this project.' }
export function decisionText(d) { return ['- Context: ' + one(d.context), '- Options: ' + d.options.map(one).join('; '), '- Why: ' + one(d.reason), '- To reverse: ' + one(d.reverse)].join('\n') }

const tries = (t) => t.tries.map((x, i) => '- Attempt ' + (i + 1) + ' wasn\'t good enough: ' + x.map(one).join(' '))
export function handoff(f) {
  const s = f.standing, w = s.closing, done = s.tasks.filter((t) => t.state === 'done'), parked = s.tasks.filter((t) => t.state === 'parked'), fails = [...(s.checks.end || [])].filter((c) => !c.ok)
  const out = ['# Shift Handoff: ' + f.project + ', ' + f.name, '', 'For the Day Shift Lead. Everything needed to carry on is here. The project\'s main branch has not changed.', '',
    '## Shift', '', '- Project: `' + f.repo + '`', '- Start: ' + f.start, '- End: ' + f.end + ' (' + long(f.start, f.end) + ')', '- Why it ended: ' + f.why, '- Branch: `' + f.night.branch + '`, from `' + f.night.main + '`', '- Start tag: `' + f.night.tag + '`', '- Starting commit: `' + f.night.start + '`', '- Ending commit: `' + f.endCommit + '`', '- Workers: ' + f.workers, ...(f.notes ? ['- The person\'s notes: ' + one(f.notes)] : []), ...(f.warnings || []).map((x) => '- Note: ' + x), '',
    '## Tests and build', '', checkRows(s.checks.start, s.checks.end), '', ...(f.worse.length ? ['Worse than at the start:', '', bullets(f.worse), ''] : []), ...(fails.length ? ['Failing at the end:', '', bullets(fails.flatMap((c) => (c.names.length ? c.names : [c.line]))), ''] : [])]
  out.push('## Tasks finished', '')
  if (!done.length) out.push('None.', '')
  for (const t of done) out.push('### ' + t.id + ' ' + one(t.title), '', '- From: ' + one(t.source), '- Result: ' + one(t.done), '- Change: ' + one(t.report.changed), '- Reasoning: ' + one(t.report.why), '- Tested: ' + one(t.report.tested), '- Reviewed by the Lead: ' + one(t.review), ...(t.report.unsure ? ['- The worker was unsure about: ' + one(t.report.unsure)] : []), ...tries(t), '- On the night branch as: `' + t.commit.slice(0, 10) + '`', '- To undo only this: `git revert -m 1 ' + t.commit.slice(0, 10) + '` on the night branch', '')
  out.push('## Commits, oldest first', '')
  if (!f.commits.length) out.push('None.', '')
  for (const c of f.commits) out.push('- `' + c.hash.slice(0, 10) + '` ' + one(c.subject) + (c.merge ? ' (puts the task on the night branch)' : ''), ...(c.files.length ? ['  - Files: ' + c.files.map((x) => '`' + x + '`').join(', ')] : []), ...(c.body && !c.merge ? ['  - ' + one(c.body)] : []))
  if (f.commits.length) out.push('')
  out.push('## Decisions made', '')
  if (!s.decisions.length) out.push('None recorded.', '')
  for (const d of s.decisions) out.push('### ' + one(d.choice) + (d.task ? ' (' + d.task + ')' : ''), '', decisionText(d), '')
  out.push('## Parked and unfinished', '')
  if (!parked.length) out.push('None.', '')
  for (const t of parked) { out.push('### ' + t.id + ' ' + one(t.title) + (t.unfinished ? ' (unfinished when the shift ended)' : ''), '', '- From: ' + one(t.source), '- Why: ' + one(t.why), '- Partial work: ' + (t.snapshot ? 'branch `' + t.snapshot + '`' : 'none'), '- Next steps: ' + one(t.next), ...tries(t)); if (t.decision) out.push('- **Decision Needed:** ' + one(t.decision.question), '  - Options: ' + t.decision.options.map(one).join('; '), '  - Recommended: ' + one(t.decision.recommendation), '  - Waiting for it: ' + one(t.decision.waiting)); out.push('') }
  out.push('## Risks and oddities', '', bullets(w?.risks || [], w ? 'None noted.' : 'The Lead didn\'t get to write these.'), '', '## Next tasks, best first', '', bullets(w?.nextTasks || parked.map((t) => t.title + ': ' + t.next), 'None noted.'), '')
  out.push('## Run first', '', '```bash', 'git log --oneline --graph ' + f.night.tag + '..' + f.night.branch, '```', '', ...(w?.firstCommands || []).flatMap((c) => ['```bash', String(c).replace(/```/g, ''), '```', '']))
  out.push('## Refused by the guard', '', bullets(f.refused.map((r) => clock(r.at) + ' `' + one(r.refused).replace(/`/g, "'") + '`: ' + r.why), 'Nothing.'), '')
  return out.join('\n')
}

export function shiftLog(evs, refused) {
  const say = { 'clock-in': (e) => 'Clocked in. ' + e.text, assign: (e) => e.id + ' to a worker: ' + e.title + ' (' + e.source + '). ' + e.plan, 'not-ready': (e) => e.id + ' not ready: ' + e.why.join(' '), report: (e) => e.id + ' reported: ' + e.report.changed, stuck: (e) => e.id + ' stuck: ' + e.trouble.why, sendback: (e) => e.id + ' sent back: ' + e.orders, accept: (e) => 'Accepted ' + e.id + ' as ' + e.commit.slice(0, 10), 'not-accepted': (e) => 'Not accepted, ' + e.id + ': ' + e.why.join(' '), park: (e) => 'Parked ' + e.id + ': ' + e.why, decision: (e) => 'Decided: ' + e.choice, finish: (e) => 'No work left: ' + e.why, phase: (e) => 'Now: ' + e.phase, checks: (e) => 'Checks (' + e.when + '): ' + (e.results.map((c) => c.line + ' ' + (c.ok ? 'passed' : 'failed')).join(', ') || 'none'), lead: (e) => e.text, closing: () => 'The Lead wrote its closing report', end: (e) => 'Clocked out: ' + e.why }
  return [...evs.map((e) => [e.at, one(say[e.kind] ? say[e.kind](e) : e.kind)]), ...refused.map((r) => [r.at, 'REFUSED ' + one(r.refused) + ': ' + r.why])].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([at, t]) => '- ' + at.slice(0, 19).replace('T', ' ') + ' UTC  ' + t).join('\n') + '\n'
}
