// Switches a running conversation to another model or effort: for the popups of the status bar (lib/pop.js) and the phone page (lib/phonedo.js).
import { hc, terminals } from "herdr";
import { BIN, runNode, send } from "./common.js";

/** bin/setmodel.mjs sends /model, answers Claude Code's "Switch model?" prompt and updates a team member's model label. It runs on its own, so a busy agent
 *  still switches later. Gives null, or why it couldn't start. */
export async function setModel(addr, alias) {
  const helper = ("model-" + addr).replace(/[^a-z0-9_-]/gi, "-").slice(0, 32);
  await hc(["kill", helper]).catch(() => {}); // a switch still waiting on a busy agent holds the helper's name: end it first, so the latest choice wins
  try { const r = await runNode(helper, [BIN() + "/setmodel.mjs", addr, alias]); return r.code === 0 ? null : String(r.stderr || r.stdout).trim().split("\n")[0].slice(0, 120); } catch { return null; }
}
/** Claude Code's /effort runs even mid-turn. A team member's label follows, so Coordination shows the new level. Gives what send() gives. */
export async function setEffort(addr, level) {
  const r = await send(addr, "/effort " + level);
  if (r.ok && terminals().some((x) => x.address === addr && x.labels?.["chatdeck.effort"])) await hc(["label", addr, "chatdeck.effort=" + level]).catch(() => {});
  return r;
}
