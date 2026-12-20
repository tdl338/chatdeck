// T169: who Coordination shows as closing. The watchdog keeps the countdown in watch-state.json closing.pending and only clears a
// kept member on its next round (up to 20 s), so a member kept with Keep or `team keep` is left out here, from keeps.json, at once.
// The same rule as keepHolds in bin/closing.mjs: a keep holds until the task it names is done or its time has passed; no end: until dropped.
export function keepHolds(k, tasks, t = Date.now()) {
  if (!k) return false;
  if (k.until && k.until.task) { const x = (tasks || []).find((y) => y.id === k.until.task); return !(x && x.status === "done"); }
  if (k.until && k.until.at) return Date.parse(k.until.at) > t;
  return true;
}
/** pending: { name: ms when the lead was told }; keeps: keeps.json; tasks: the board's. Returns [{ name, at }] still closing. */
export function closingOf(pending, keeps, tasks, t = Date.now()) {
  return Object.entries(pending || {}).filter(([name, at]) => Number(at) > 0 && !keepHolds((keeps || {})[name], tasks, t)).map(([name, at]) => ({ name, at: Number(at) }));
}
