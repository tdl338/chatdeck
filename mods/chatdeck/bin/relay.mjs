// T205 (A41, fix 4): a message Jev sent through the lead (route.choice 'lead') is a relay. The lead should pass it on
// (team forward) unchanged, change it, or answer it itself. A relay nobody forwarded within RELAY_MS is delivered to its
// recipient by the watchdog, directly and with no copy or wake for the lead (direct messages exist to save its time).
// Pure: the watchdog and the tests call relayOutcomes(); it reads the log rows, sends and writes nothing.
export const RELAY_MS = 10 * 60000
export const RELAY_LOOKBACK_MS = 2 * 3600000   // older relays are never delivered: what they say may no longer hold. The sender is told ('expired')
export const RELAY_EXPIRED_MS = 24 * 3600000   // and older than this they are history

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim()

/** Relays still to settle: [{ entry, outcome: 'unchanged' | 'changed' | 'answered' | 'timed out' | 'expired', lead?: row }]. A relay that is still
 *  inside its window with no answer yet is left out ('waiting', only with waiting: true). Rows already settled (kind 'relay', of = the relay's t) are skipped. */
export function relayOutcomes(log, nowMs, { ms = RELAY_MS, lookback = RELAY_LOOKBACK_MS, leadName = 'lead', waiting = false } = {}) {
  const settled = new Set(log.filter((e) => e.kind === 'relay' && e.of).map((e) => e.of + '|' + e.from + '|' + e.to))
  const relays = log.filter((e) => e.kind === 'msg' && e.route && e.route.choice === 'lead' && e.from !== leadName && e.to !== leadName && nowMs - Date.parse(e.t) <= Math.max(lookback, RELAY_EXPIRED_MS))
  const used = new Set(), out = []
  for (const e of relays) {
    if (settled.has(e.t + '|' + e.from + '|' + e.to)) continue
    const at = Date.parse(e.t)
    // The lead's later messages to the recipient. A forward belongs to the relay whose text it carries: one that carries
    // another relay's text, or another sender's, is not about this one.
    const carries = (x, r) => x.forwarded === r.from && norm(x.text).includes(norm(r.text))
    const later = log.filter((x) => x.kind === 'msg' && x.from === leadName && x.to === e.to && Date.parse(x.t) >= at && !used.has(x))
    const exact = later.find((x) => carries(x, e))
    if (exact) { used.add(exact); out.push({ entry: e, outcome: 'unchanged', lead: exact }); continue }
    const loose = later.find((x) => (!x.forwarded || x.forwarded === e.from) && !relays.some((r) => r !== e && r.from === e.from && r.to === e.to && carries(x, r)))
    if (loose) { used.add(loose); out.push({ entry: e, outcome: 'changed', lead: loose }); continue }   // forwarded with other words, or answered by the lead itself
    // The lead answered that very request to its sender instead: delivered now, it would go against that answer. Any other word from the lead to the sender may be about
    // something else, so it doesn't count: a question nobody gets is worse than one asked twice.
    const back = nowMs - at >= ms && e.request && log.find((x) => x.kind === 'msg' && x.from === leadName && x.to === e.from && Date.parse(x.t) >= at && !x.forwarded && x.re === e.request && !used.has(x))
    if (back) { used.add(back); out.push({ entry: e, outcome: 'answered', lead: back }); continue }
    if (nowMs - at > lookback) out.push({ entry: e, outcome: 'expired' })
    else if (nowMs - at >= ms) out.push({ entry: e, outcome: 'timed out' })
    else if (waiting) out.push({ entry: e, outcome: 'waiting' })
  }
  return out
}
/** Since when the member asked has had each request that went through the lead: a Map of request id to ms, or to null while it still waits with the lead. */
export function relayedRequests(log, nowMs) {
  const m = new Map(), at = new Map(log.filter((e) => e.kind === 'relay' && e.request).map((e) => [e.request, Date.parse(e.t)]))
  for (const [r, t] of at) m.set(r, t)
  for (const x of relayOutcomes(log, nowMs, { waiting: true })) if (x.entry.request) m.set(x.entry.request, x.lead && x.outcome !== 'answered' ? Date.parse(x.lead.t) : null)
  return m
}

/** The envelope the watchdog delivers for a timed-out relay. */
export const relayEnvelope = (e) => '<team-message from="' + e.from + '"' + (e.request ? ' request="' + e.request + '"' : '') + '>' + e.text + '</team-message>\n\n(Sent to you through the lead; it did not pass it on within ' + Math.round(RELAY_MS / 60000) + ' minutes, so the team delivered it. Answer ' + e.from + ' directly.)'

/** T205 fix 5: the owners of the tasks linked to this one by "after": the one it waits for, and those waiting for it.
 *  Lines like "T31 (backend, doing) comes before this one: team send backend ...". Skips tasks of the asker and ones with no owner. */
export function peerLines(tasks, task, me) {
  if (!task) return []
  const line = (x, how) => x && x.owner && x.owner !== me ? x.id + ' (' + x.owner + ', ' + x.status + ') ' + how + ': team send ' + x.owner + ' "..."' : null
  const before = task.after ? line(tasks.find((x) => x.id === task.after), 'comes before this one') : null
  const waiting = tasks.filter((x) => x.after === task.id && x.status !== 'done').map((x) => line(x, 'waits for this one'))
  return [before, ...waiting].filter(Boolean)
}

const NOT_MEMBERS = new Set(['lead', 'you', 'person', 'watchdog', 'team', 'board', 'all', 'selftest'])
/** T205 fix 6: the weekly routing line. Member -> member messages in [from, to): sent direct, direct because Jev was
 *  unsure / failed / was off (no copy to the lead), or through the lead (Jev: lead, or the older "unsure" relays), and
 *  what became of each relay (kind 'relay' rows, by the relay's own time). Counts only; no judgment. */
export function routingOf(log, from, to) {
  const r = { direct: 0, fallback: 0, via_lead: 0, relay_unchanged: 0, relay_changed: 0, relay_timed_out: 0, jev_unsure: 0, jev_failed: 0, jev_off: 0 }
  const inWin = (t) => { const x = Date.parse(t); return x >= from && x < to }
  for (const e of log) {
    if (!inWin(e.t)) continue
    if (e.kind === 'relay') { if (e.relay === 'unchanged') r.relay_unchanged++; else if (e.relay === 'changed') r.relay_changed++; else if (e.relay === 'timed out') r.relay_timed_out++; continue }
    if (e.kind !== 'msg' || NOT_MEMBERS.has(e.from) || NOT_MEMBERS.has(e.to)) continue
    const c = e.route && e.route.choice
    if (c === 'lead' || c === 'unsure') r.via_lead++
    else if (e.route && e.route.fallback) r.fallback++
    else r.direct++
    const f = (e.route && e.route.fallback) || (c === 'unsure' ? (e.route.why && /Jev off/.test(e.route.why) ? 'off' : e.route.why && /Jev (fail|timeout|HTTP|network|no answer)/.test(e.route.why) ? 'fail' : 'unsure') : null)
    if (f === 'unsure') r.jev_unsure++; else if (f === 'fail') r.jev_failed++; else if (f === 'off') r.jev_off++
  }
  r.total = r.direct + r.fallback + r.via_lead
  return r
}
export const routingLine = (r) => !r || !r.total && !r.relay_unchanged && !r.relay_changed && !r.relay_timed_out ? '  routing (member to member): none' : '  routing (member to member): ' + r.total + ' | direct ' + r.direct + ', direct after Jev unsure/failed/off ' + r.fallback + ' (unsure ' + r.jev_unsure + ', failed ' + r.jev_failed + ', off ' + r.jev_off + '), through the lead ' + r.via_lead + ' | relays: ' + r.relay_unchanged + ' passed on unchanged, ' + r.relay_changed + ' changed, ' + r.relay_timed_out + ' timed out'
