// What the main page says at a glance: what needs you, one line for each section while it is closed, and which teams are in the universe. It works on what /data gives and draws nothing.
import { STATUSES, some, countWord, noShift, shiftLine, workerLook, left } from '/looks.mjs'
import { CHATS } from '/phonerules.mjs'

/** The states of all of them together in words, what is idle only when nothing else is: "1 needs you, 3 working". */
function together(groups, none) {
  const n = Object.fromEntries(STATUSES.map((s) => [s, groups.reduce((a, x) => a + x.counts[s], 0)])), busy = STATUSES.filter((s) => s !== 'idle' && n[s] > 0)
  return busy.length ? busy.map((s) => countWord(n[s], s)).join(', ') : n.idle ? 'all idle' : none
}
/** What a team wants from you, or null. */
export const wants = (x) => (x.questions.length ? some(x.questions.length, 'question') + ' for you' : x.counts.blocked ? countWord(x.counts.blocked, 'blocked') : null)
export const teamLink = (x) => (x.members.length ? 'team/' + encodeURIComponent(x.id) : null)
/** The conversation in that space that waits for you, when the page may open it. */
const blockedChat = (d, x) => { const c = d.chats?.find((y) => y.space === x.name && y.status === 'blocked'); return c ? 'talk/' + CHATS + '/' + c.id : null }
/** What needs you, most pressing first: [{ name, what, go }]. go: the address a tap leads to, or null. */
export function needs(d) {
  const { teams, spaces } = d.now, wait = d.nights.filter((n) => n.state === 'waiting'), trouble = ['cut', 'refused'].includes(d.shift?.phase)
  return [
    ...teams.filter(wants).map((x) => ({ name: x.name, what: wants(x), go: teamLink(x) })),
    ...spaces.filter((x) => x.counts.blocked).map((x) => ({ name: x.name, what: some(x.counts.blocked, 'conversation') + (x.counts.blocked === 1 ? ' needs' : ' need') + ' you', go: blockedChat(d, x) })),
    ...(trouble ? [{ name: 'Night Shift', what: noShift(d.shift), go: null }] : []),
    ...(wait.length === 1 ? [{ name: wait[0].project, what: 'Morning Briefing to review', go: 'briefing-' + wait[0].id }] : wait.length ? [{ name: 'Morning Briefings', what: wait.length + ' to review', go: 'open-nights' }] : [])]
}
const SHIFT = { cut: 'was cut off', refused: 'didn\'t start', starting: 'starting' }
/** The line of each section while it is closed. */
export function glance(d, now) {
  const v = d.shift, wait = d.nights.filter((n) => n.state === 'waiting').length
  return {
    now: d.now.at ? together(d.now.spaces, 'nothing is open') : 'not known yet', teams: together(d.now.teams, 'nobody at work'),
    shift: v?.lead ? shiftLine(v) ?? left(v.end - now) + ' left, ' + v.done + ' done, ' + v.parked + ' parked' : SHIFT[v?.phase] ?? 'not running',
    nights: wait ? wait + ' to review' : d.nights.length ? 'latest: ' + d.nights[0].name : 'none yet' }
}
/** The teams in the universe, a running Night Shift as one of them: [{ id, name, members, ties, talks, needs, line }]. talks: its members' conversations can be opened. id: the address a tap leads to; line: how it is doing, under its name. */
export function clusters(d) {
  const v = d.shift, all = d.now.teams.filter(teamLink).map((x) => ({ id: teamLink(x), name: x.name, members: x.members, ties: x.ties, talks: true, needs: Boolean(wants(x)), line: wants(x) ?? together([x], '') }))
  if (v?.lead && v.phase !== 'over') all.push({ id: 'shift', name: 'Night Shift', ties: [], needs: false, line: glance(d, Date.now()).shift, members: [{ name: 'lead', role: 'lead', status: v.lead.busy ? 'working' : 'idle' }, ...v.workers.map((w) => ({ name: w.name, role: 'worker', parent: 'lead', status: workerLook(w).status }))] })
  return all.map((x) => ({ ...x, members: x.members.map((m) => ({ ...m, address: m.name })) }))
}
