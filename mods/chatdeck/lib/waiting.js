// Item 7 (A34): `team waiting` and `team why <member|team>`, and the Coordination card: one pure computation over what the team already keeps
// (roster, requests, questions, board, held reports, log). No new store, no new view: the Coordination card shows waitingRows().
//   waitingRows(d)  -> [{ kind, who, on, id, text, ageMin }] everything that is waiting on something now
//   whyMember(d, n) -> { name, status, because: [..], ... } why that member is in the state it is in
//   whyTeam(d)      -> { team, because: [..], waiting: [..], members: [{ name, status, because }] }
// d = { now, roster: [{ name, status, role, task?, running? }], requests, questions, tasks, held, log }
const ageMin = (at, now) => at ? Math.max(0, Math.round((now - Date.parse(at)) / 60000)) : null
const short = (s, n = 90) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t }
const ago = (m) => m == null ? '' : m < 60 ? m + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd'

export function waitingRows(d) {
  const rows = [], now = d.now ?? Date.now(), live = new Set((d.roster || []).map((m) => m.name))
  for (const r of d.requests || []) if (r.status === 'open') rows.push({ kind: 'request', who: r.from, on: r.to, id: r.id, text: short(r.text), ageMin: ageMin(r.at, now) })
  for (const q of d.questions || []) if (q.status === 'open') rows.push({ kind: 'question', who: q.by || q.from || 'team', on: 'you', id: q.id, text: short(q.q), ageMin: ageMin(q.at, now), deadline: q.deadline || undefined, reversible: !!q.reversible })
  for (const t of d.tasks || []) {
    if (t.status === 'done') continue
    const dep = t.after && (d.tasks || []).find((x) => x.id === t.after)
    if (dep && dep.status !== 'done' && (t.status === 'todo' || t.status === 'blocked')) rows.push({ kind: 'task', who: t.owner || 'board', on: dep.id, id: t.id, text: short(t.title, 70) + ' comes after ' + dep.id, ageMin: null })
    else if (t.status === 'blocked') rows.push({ kind: 'blocked', who: t.owner || 'board', on: 'a decision or unblock', id: t.id, text: short(t.title, 70), ageMin: ageMin(t.updated, now) })
  }
  for (const m of d.roster || []) if (m.status === 'blocked' && !rows.some((x) => x.who === m.name && x.kind === 'question')) rows.push({ kind: 'blocked', who: m.name, on: 'you', id: null, text: 'blocked on a question or permission', ageMin: null })
  const held = (d.held || []).filter((h) => !h.sent)
  if (held.length) rows.push({ kind: 'held', who: [...new Set(held.map((h) => h.from))].join(', '), on: 'lead', id: null, text: held.length + ' routine report' + (held.length === 1 ? '' : 's') + ' queued for the lead', ageMin: ageMin(held[0].at, now) })
  // The lead idle while a member holds a task in Doing: waiting for that member's report.
  const lead = (d.roster || []).find((m) => m.role === 'lead')
  if (lead && (lead.status === 'idle' || lead.status === 'done')) for (const t of d.tasks || []) if (t.status === 'doing' && t.owner && t.owner !== lead.name && live.has(t.owner)) rows.push({ kind: 'report', who: lead.name, on: t.owner, id: t.id, text: short(t.title, 70), ageMin: ageMin(t.updated, now) })
  return rows
}

const line = (r) => r.who + ' → ' + r.on + (r.id ? ' (' + r.id + ')' : '') + ': ' + r.text + (r.ageMin != null ? ' · ' + ago(r.ageMin) : '')

export function whyMember(d, name) {
  const now = d.now ?? Date.now(), m = (d.roster || []).find((x) => x.name === name)
  if (!m) return null
  const because = [], rows = waitingRows(d)
  const doing = (d.tasks || []).filter((t) => t.owner === name && t.status === 'doing')
  const mine = rows.filter((r) => r.who === name), owed = rows.filter((r) => r.kind === 'request' && r.on === name)
  if (m.status === 'working') because.push('working' + (doing.length ? ' on ' + doing.map((t) => t.id + ' ' + short(t.title, 60)).join('; ') : '') + (m.running ? ' · ' + m.running : ''))
  else if (m.status === 'blocked') because.push('blocked: it asked for a decision or permission and cannot go on without it')
  else if (m.status === 'done') because.push('finished its turn' + (doing.length ? ' (still holds ' + doing.map((t) => t.id).join(', ') + ' in Doing: not marked done yet)' : ''))
  else because.push('idle' + (doing.length ? ' with ' + doing.map((t) => t.id).join(', ') + ' in Doing' : ' with nothing in Doing'))
  for (const r of mine) because.push('waiting: ' + line(r))
  for (const r of owed) because.push('owes ' + r.who + ' an answer to ' + r.id + ': ' + r.text + ' · ' + ago(r.ageMin))
  const next = (d.tasks || []).filter((t) => t.owner === name && t.status === 'todo').map((t) => t.id)
  if (next.length) because.push('queued: ' + next.join(', '))
  const last = [...(d.log || [])].reverse().find((e) => e.from === name || e.to === name)
  if (last) because.push('last in the log (' + ago(ageMin(last.t, now)) + ' ago): ' + (last.kind !== 'msg' ? '[' + last.kind + '] ' : '') + last.from + ' → ' + last.to + ' ' + short(last.text, 80))
  return { name, status: m.status, role: m.role, because }
}

export function whyTeam(d) {
  const rows = waitingRows(d), members = (d.roster || []).map((m) => ({ name: m.name, status: m.status, because: whyMember(d, m.name).because[0] }))
  const because = []
  const counts = {}; for (const m of members) counts[m.status] = (counts[m.status] || 0) + 1
  because.push(members.length + ' members: ' + Object.entries(counts).map(([k, v]) => v + ' ' + k).join(', '))
  const you = rows.filter((r) => r.on === 'you')
  if (you.length) because.push('waiting on you: ' + you.map((r) => (r.id || r.who) + ' ' + r.text).join(' | '))
  else if (!rows.length) because.push('nothing is waiting on anyone')
  const stuck = rows.filter((r) => r.ageMin != null && r.ageMin >= 60 && r.on !== 'you')
  if (stuck.length) because.push('waiting an hour or more: ' + stuck.map(line).join(' | '))
  return { because, waiting: rows.map(line), members }
}
export const waitingText = (rows) => rows.length ? rows.map((r) => '- [' + r.kind + '] ' + line(r)).join('\n') : 'Nothing is waiting on anything.'
