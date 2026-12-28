// Hiding ("not now") and cleaning up (specs/hide-and-clean-up.md): what the sidebar shows and what it leaves out.
// Pure: no Herdr imports, so scripts/test-hiding.mjs runs it. The state is one shared value, chatdeck.hidden:
//   { convos: { <key>: { addr? } }, spaces: { <id>: true }, teams: { <id>: true } }
// A conversation's key is its session id, so it stays hidden once it ends; one with no log yet is kept under its terminal's
// address until relink() learns the session. addr: the terminal running it now, if any.
const DAY = 86400000;
export const norm = (h) => ({ convos: h?.convos || {}, spaces: h?.spaces || {}, teams: h?.teams || {} });
const without = (o, k) => { const r = { ...o }; delete r[k]; return r; };

/** Hide one thing. what: { kind: "space" | "team", id } or { kind: "convo", session?, addr? }. */
export function hide(h, what) {
  const s = norm(h);
  if (what.kind === "space") return { ...s, spaces: { ...s.spaces, [what.id]: true } };
  if (what.kind === "team") return { ...s, teams: { ...s.teams, [what.id]: true } };
  const key = what.session || what.addr;
  return key ? { ...s, convos: { ...s.convos, [key]: what.addr ? { addr: what.addr } : {} } } : s;
}
/** Show one thing again (also when it is deleted or archived: it is no longer "not now"). */
export function show(h, what) {
  const s = norm(h);
  if (what.kind === "space") return { ...s, spaces: without(s.spaces, what.id) };
  if (what.kind === "team") return { ...s, teams: without(s.teams, what.id) };
  return { ...s, convos: Object.fromEntries(Object.entries(s.convos).filter(([k, e]) => k !== what.session && (!what.addr || (k !== what.addr && e.addr !== what.addr)))) };
}
/** Work started or resumed: the conversation and the space it is in are shown again for good. */
export const wake = (h, { session, addr, space }) => { const s = show(h, { kind: "convo", session, addr }); return space ? show(s, { kind: "space", id: space }) : s; };

export const liveHidden = (h, addr) => Object.entries(norm(h).convos).some(([k, e]) => k === addr || e.addr === addr);
export const pastHidden = (h, session) => Boolean(norm(h).convos[session]);

/** Ties hidden conversations to the terminals running them. live: [{ addr, session, fresh }], fresh: its terminal appeared while
 * Chatdeck was running, so someone started it. A hidden session in a fresh terminal was resumed: shown again. In any other
 * terminal (Herdr restarted) it stays hidden. A hidden terminal whose session changed (/clear) hides the new one too. Returns h itself when nothing changed. */
export function relink(h, live) {
  const s = norm(h);
  let convos = s.convos;
  for (const c of live) {
    if (!c.session) continue;
    const e = convos[c.session];
    if (e) {
      if (e.addr === c.addr) continue;
      convos = c.fresh ? without(convos, c.session) : { ...convos, [c.session]: { addr: c.addr } };
      continue;
    }
    const own = Object.keys(convos).find((k) => k === c.addr || convos[k].addr === c.addr);
    if (!own) continue;
    convos = own === c.addr ? without(convos, own) : { ...convos, [own]: {} };
    convos = { ...convos, [c.session]: { addr: c.addr } };
  }
  return convos === s.convos ? h : { ...s, convos };
}

/** What the sidebar shows. live: running conversations [{ address, space, status }]; past: ended ones [{ session, space }];
 * members: live team members [{ team, status }]; teams: [{ id, asks }] (asks: open questions for the person).
 * Something hidden comes back only while it needs the person: a blocked conversation (with its space's header), or a team with a
 * blocked member or an open question. Returns:
 *   convo(c), pastItem(it), team(tm): is it shown;  space(id): true, false, or "part" (hidden, but one of its agents needs the person)
 *   items: what the Hidden row lists: { spaces: [id], teams: [id], live: [c], past: [it] };  count */
export function visibility(h, { spaces = [], live = [], past = [], teams = [], members = [], archived = {} } = {}) {
  const s = norm(h);
  const away = (c) => Boolean(s.spaces[c.space]) || liveHidden(s, c.address);
  const convo = (c) => !away(c) || c.status === "blocked";
  const pastItem = (it) => !s.spaces[it.space] && !s.convos[it.session];
  const team = (tm) => !s.teams[tm.id] || tm.asks > 0 || members.some((m) => m.team === tm.id && m.status === "blocked");
  const space = (id) => (!s.spaces[id] ? true : live.some((c) => c.space === id && c.status === "blocked") ? "part" : false);
  const items = {
    spaces: spaces.filter((x) => s.spaces[x.id]).map((x) => x.id),
    teams: teams.filter((tm) => !team(tm)).map((tm) => tm.id),
    // A hidden space counts as one: what is in it is listed under it.
    live: live.filter((c) => !s.spaces[c.space] && !convo(c)),
    past: past.filter((it) => !s.spaces[it.space] && s.convos[it.session] && !archived[it.session]),
  };
  return { convo, pastItem, team, space, items, count: items.spaces.length + items.teams.length + items.live.length + items.past.length };
}

/** Herdr's next/previous agent order: the shown ones in the order given, then the hidden ones. */
export const agentOrder = (list, convo) => [...list.filter(convo), ...list.filter((c) => !convo(c))].map((c) => c.address);

export const AGES = [1, 7, 30];
/** The ended conversations Clean up offers: untouched for `days` days or more, not archived, not hidden one by one, and not in a
 * hidden space unless it was opened for that space. Oldest last. */
export function cleanable(past, { h, archived = {}, space = null, days = 0, now = Date.now() } = {}) {
  const s = norm(h);
  return past.filter((it) => (space ? it.space === space : !s.spaces[it.space]) && !archived[it.session] && !s.convos[it.session] && now - it.mtime >= days * DAY)
    .sort((a, b) => b.mtime - a.mtime);
}
/** archived, with these sessions added (on) or taken out. */
export function setArchived(archived, sessions, on) {
  const r = { ...archived };
  for (const x of sessions) { if (on) r[x] = true; else delete r[x]; }
  return r;
}
