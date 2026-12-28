// Members who ended and can come back into their own conversations (pure: no Herdr imports, so scripts/test-resumable.mjs runs it).
// The latest start per name; a member not running that is not a short helper. `stopped` marks one that "team stop" ended on purpose:
// it is offered too, but a Herdr restart or "Resume team" does not bring it back by itself.
// Coordination's Stop team ends everyone with this reason: "Resume team" brings those back together, so they are not marked.
export const TEAM_STOP = "Stop team";
export const byTeamStop = (e) => String(e.text || "").startsWith("closed (" + TEAM_STOP + ")");
export function resumableOf(log, liveNames) {
  const live = new Set(liveNames), last = new Map(), stopped = new Set();
  for (const e of log || []) {
    if ((e.kind === "start" || e.kind === "resume") && e.address) { last.set(e.to, e); stopped.delete(e.to); }
    if (e.kind === "convert" && last.has(e.to)) last.set(e.to, { ...last.get(e.to), life: e.life });
    if (e.kind === "stop") { if (byTeamStop(e)) stopped.delete(e.to); else stopped.add(e.to); }
  }
  return [...last.entries()].filter(([n, e]) => !live.has(n) && e.life !== "short").map(([n]) => ({ name: n, stopped: stopped.has(n) }));
}
