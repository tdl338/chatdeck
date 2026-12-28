// Does what the phone page asks for (specs/phone-page.md, Full control). Its program (bin/phonesend.mjs) checks it and puts it in the folder
// phone/do; here it goes the way the same button or box in Chatdeck does it.
import { terminals, exec } from "herdr";
import * as fs from "fs/promises";
import { S, BIN, DATA, readJson, sendOrQueue, sendingOf, statusOf, bridge, frugal, screen, parseDialog, readDialog, resolvedElsewhere, answerDialog, pressRaw, interrupt, queueOp } from "./common.js";
import { setModel, setEffort } from "./tune.js";
import { allows, levelOf, RULES } from "../bin/phonerules.mjs";
import { samePrompt } from "../bin/phonewarn.mjs";
import { manage, manages } from "./phonemanage.js";
import { menuOpen } from "../bin/menu.mjs";

const OK = { ok: true }, no = (why) => ({ ok: false, why });
/** What it asks on its screen, while it waits for an answer. A menu that a command opened, such as "Switch model?", is there while Herdr says that the agent rests; what is typed then is lost. */
async function prompt(addr) {
  const st = statusOf(addr); if (st === "blocked") return await readDialog(addr); resolvedElsewhere(addr); if (st === "working") return null;
  const text = await screen(addr); return menuOpen(text) ? parseDialog(text) : null;
}
/** Everything that can be asked for, by its name in bin/phonesend.mjs. */
const DO = {
  /** How the agent stands now, for the page to show. */
  async look({ addr }) {
    const b = await bridge(addr), f = await frugal(b?.session_id), auto = Boolean(f && !f.ended && !f.off); // auto: Frugal sets the effort of each turn
    return { ...OK, status: statusOf(addr), sending: sendingOf(addr)?.text ?? null, queue: (S("queue", {})[addr] ?? []).map(({ id, text, failed }) => ({ id, text, failed })), prompt: await prompt(addr), model: b?.model ?? null, effort: (auto && f.verdict?.effort) || b?.effort?.level || null, auto, picked: terminals().find((x) => x.address === addr)?.labels?.["chatdeck.picked"] ?? null };
  },
  async send({ addr, text }) { if (statusOf(addr) !== "blocked" && (await prompt(addr))) return no("asks"); sendOrQueue(addr, text); return OK; },
  async stop({ addr }) { await interrupt(addr); return OK; },
  queue: ({ addr, op, id }) => (queueOp(addr, op, id) == null ? no("changed") : OK),
  /** Only while the prompt that was seen on the phone is still the one on the screen. n: the option, or a key for one that can't be read. */
  async pick({ addr, seen, n }) { const d = await prompt(addr); if (!samePrompt(d, seen)) return no("changed"); const r = await (d.raw ? pressRaw(addr, n, d) : answerDialog(addr, d.options[n], d)); return r === true ? OK : no(r === false ? "changed" : "unsure"); },
  async model({ addr, name }) { return (await setModel(addr, name)) ? no("unsure") : OK; },
  async effort({ addr, name }) { const r = await setEffort(addr, name); return r.ok ? OK : no(r.blocked ? "asks" : "unsure"); },
};
async function take(x, level) {
  if (!allows(level, "full")) return no("off");
  if (manages(x)) { try { return await manage(x); } catch { return no("unsure"); } }
  if (!Object.hasOwn(DO, x.do) || !statusOf(x.addr)) return no("gone");
  try { return await DO[x.do](x); } catch { return no("unsure"); }
}
/** Files from the phone that are too old go, also while the page is off. */
export const sweepPhoneFiles = () => exec("node", [BIN() + "/phonefiles.mjs", "sweep"]);
let busy = false;
/** Every second, while the page is on and may do everything. */
export async function doForPhone() {
  if (busy || !S("phoneOn", false)) return;
  busy = true;
  try {
    const at = DATA() + "/phone/", level = levelOf((await readJson(at + "may.json"))?.level); if (!allows(level, "full")) return;
    let names = []; try { names = await fs.readdir(at + "do"); } catch {}
    for (const n of names.filter((n) => n.endsWith(".json"))) {
      const x = await readJson(at + "do/" + n); if (!x) continue;
      try { await fs.unlink(at + "do/" + n); } catch { continue; } // the page's program took it back, or another window has it
      if (!(Date.now() - x.at < RULES.handOver)) continue; // nobody waits for it any more
      const done = take(x, level).then((r) => fs.writeFile(at + "do/done/" + n, JSON.stringify(r))); if (!manages(x)) await done; else done.catch(() => {}); // a team or a shift can take minutes: the conversations don't wait for it
    }
  } finally { busy = false; }
}
