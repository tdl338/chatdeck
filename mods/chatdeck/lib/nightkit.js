// What the pages of the Night Shift window, Night View and the sidebar share. The pages (nightlists.js, nightmany.js, nightprofiles.js, nightreset.js)
// don't know each other: they go through the window (lib/night.js), which is given to them as v and has a way to each: v.cards, v.resetList, v.several, v.form, v.brief.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay } from "herdr";
import { S, BIN, askWord, runNode } from "./common.js";
import { btn } from "./nighttips.js";
import { openAwake, sleepWarning } from "./awake.js";
import { profileLine, ALWAYS_OFF } from "../bin/profiles.mjs";

export const ask = askWord("nightdesk.mjs", 60000);
/** The message under the page when something was refused or didn't work. */
export const oops = (r, words = "That didn't work.") => ({ bad: true, text: r?.why ?? words });
let openId = null;
export const openNight = (o = {}) => { if (openId != null) { try { closeOverlay(openId); } catch {} } openId = openOverlay({ mod: "chatdeck", props: { part: "night", ...o }, kind: "dialog", modal: true, width: 640, height: 640 }); };
// Night View (lib/nightview.js) covers the whole window; Esc closes it.
let viewId = null;
export const openNightView = () => { for (const id of [openId, viewId]) if (id != null) { try { closeOverlay(id); } catch {} } openId = null; viewId = openOverlay({ mod: "chatdeck", props: { part: "nightview" }, kind: "dialog", modal: true, frame: "none", width: 1, height: 1 }); };

/** The commands to tick on a form, from what nightdesk.mjs says about the project: the ones chosen before, and new suggestions. */
export const commandsOf = (pr) => { const s = pr?.settings ?? {}; return [...new Set([...(s.commands ?? []), ...(pr?.suggested ?? [])])].map((line) => { const fresh = Boolean(pr?.fresh?.includes(line)); return { line, fresh, on: !s.commands || s.commands.includes(line) || fresh }; }); };
/** The ticked ones, and the one typed in the field under them. */
export const chosen = (commands, more) => { const extra = more.value().trim(); return [...commands.filter((c) => c.on).map((c) => c.line), ...(extra ? [extra] : [])]; };

/** Starts one of the shift's programs in a terminal of its own; false when Herdr couldn't. */
export const inTerminal = (name, args, repo) => runNode(name, [BIN() + "/" + args[0], ...args.slice(1)], repo).then((h) => Boolean(h) && (h.code ?? 0) === 0, () => false);
/** The terminal a plan waits in (r: what reset-plan answered). Without it the plan is taken back, and v says so; what: who couldn't start. */
export async function waitIn(v, r, name, what) {
  if (await inTerminal(name, ["resetshift.mjs", "wait", r.plan.id], r.repo)) return true;
  await ask("reset-cancel", { id: r.plan.id }); v.msg = oops(null, "Herdr couldn't open a terminal for the " + what + "."); return false;
}
/** Starts a shift from what a start form has: { folder, until, notes, profile, commands, offLimits, list }. after: it waits for the reset, with the approved list. { ok, why } */
export async function startShift({ after, ...o }) {
  const r = await ask(after ? "reset-plan" : "request", o), no = (text) => ({ ok: false, why: text }), v = {}; if (!r?.ok) return no(oops(r).text);
  if (after) return (await waitIn(v, r, "reset-shift", "shift to wait in")) ? { ok: true } : no(v.msg.text);
  return (await inTerminal("night-shift", ["nightshift.mjs", "start", "--request", r.file], r.repo)) ? { ok: true } : no("Herdr couldn't open a terminal for the shift.");
}
/** Keeping tests the night's work together with the project first, so it can take long. */
export const KEEPING = 45 * 60000;
/** What a button does that opens another page. */
export const go = (f) => (_e, cx) => { cx.spawn(async (cx) => { await f(cx); }); };
/** The profiles under an opened choice; id: the one chosen now. */
export const profileMenu = (t, name, all, id, pick) => v_flex().rounded(7).border(1).border_color(t.border).overflow_hidden().children((all ?? []).map((p) => v_flex().id(name + "-" + p.id).px(9).py(6).gap(1).cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_e, cx) => pick(p, cx))
  .child(div().text_size(13).text_color(p.id === id ? t.accent : t.foreground).child(p.name)).child(div().text_size(12).text_color(t.dim).child(profileLine(p)))));

// Whether this computer stays awake for a shift: at the top of a start form when it wouldn't, else in the lines under it.
const awakeBtn = (t) => h_flex().child(btn(t, "ni-awake", "Keep the computer awake…", () => openAwake()));
export const sleeps = () => sleepWarning(S("power", null)?.power);
export function drawSleep(t, body, text) { if (sleeps()) body.child(text(sleeps(), t.blocked)).child(awakeBtn(t)); }
/** Under every start form: what a team can never do. */
export function drawRules(t, body, text) {
  body.child(text(ALWAYS_OFF));
  if (!sleeps()) body.child(awakeBtn(t));
}
