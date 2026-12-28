// T169: who Coordination shows as closing. The watchdog keeps the countdown in watch-state.json closing.pending and only clears a
// kept member on its next round (up to 20 s), so a member kept with Keep or `team keep` is left out here, from keeps.json, at once.
// The same rule as keepHolds in bin/closing.mjs: a keep holds until the task it names is done or its time has passed; no end: until dropped.
// `archived`: the ids of done tasks that left the board (team board archive). One that is neither there nor on the board still holds.
export function keepHolds(k, tasks, t = Date.now(), archived = null) {
  if (!k) return false;
  if (k.until && k.until.task) { const x = (tasks || []).find((y) => y.id === k.until.task); return !(x ? x.status === "done" : archived?.has(k.until.task)); }
  if (k.until && k.until.at) return Date.parse(k.until.at) > t;
  return true;
}
/** The tasks that keeps wait for. */
export const keptUntil = (keeps) => Object.values(keeps || {}).map((k) => k?.until?.task).filter(Boolean);
/** pending: { name: ms when the lead was told }; keeps: keeps.json; tasks: the board's. Returns [{ name, at }] still closing. */
export function closingOf(pending, keeps, tasks, t = Date.now(), archived = null) {
  return Object.entries(pending || {}).filter(([name, at]) => Number(at) > 0 && !keepHolds((keeps || {})[name], tasks, t, archived)).map(([name, at]) => ({ name, at: Number(at) }));
}
