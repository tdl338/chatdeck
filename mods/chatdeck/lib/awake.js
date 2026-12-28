// Keeping the computer awake for a Night Shift while the monitor turns off (part "awake"): what the computer is set to now, what to choose and a
// button that opens the settings. It changes nothing. The Night Shift window links to it and warns when the computer would sleep.
import { View } from "gpui-kit";
import { v_flex } from "gpui-base";
import { theme, props, closeOverlay, openOverlay, exec, window as win } from "herdr";
import { S, setS, btn } from "./common.js";
import { askSetup } from "./setup.js";
import { say, mark, frame } from "./parts.js";
import { SYSTEMS, systemOf } from "../bin/systems.mjs";

export const openAwake = () => openOverlay({ mod: "chatdeck", props: { part: "awake" }, kind: "dialog", modal: true, width: 540, height: 460 });
/** Asks the computer and shares the answer, so an open Night Shift window follows it: { system, gnome, power }. */
export async function lookPower() { const r = await askSetup(["power"]); if (r && JSON.stringify(r) !== JSON.stringify(S("power", null))) setS("power", r); }

const after = (sec) => { const m = Math.round(sec / 60); return m < 1 ? "after " + sec + " seconds" : m < 120 ? "after " + m + (m === 1 ? " minute" : " minutes") : "after " + Math.round(m / 60) + " hours"; };
/** What the computer is set to while plugged in, as rows [good, name, words]. Only what it told. */
export const powerRows = (p) => [["sleep", "Sleep"], ["hibernate", "Hibernate"]].filter(([k]) => p?.[k] != null && (k === "sleep" || p[k] > 0)).map(([k, name]) => [p[k] === 0, name, p[k] === 0 ? "Never, while plugged in." : (k === "sleep" ? "Goes to sleep " : "Hibernates ") + after(p[k]) + ", and a shift stops with it. Set it to Never."])
  .concat(p?.screen == null ? [] : [[p.screen > 0, "Screen", p.screen > 0 ? "Turns off " + after(p.screen) + "." : "Never turns off. Set it to 5 or 10 minutes."]]);
/** The reason a shift would stop by itself, or null when there is none or it isn't known. */
export const sleepWarning = (p) => (p?.sleep > 0 ? "This computer goes to sleep " + after(p.sleep) + ", and a shift stops with it." : p?.hibernate > 0 ? "This computer hibernates " + after(p.hibernate) + ", and a shift stops with it." : null);

export class Awake extends View {
  init(_p, cx) {
    this.p = props() ?? {};
    cx?.spawn(async (cx) => { await lookPower(); cx.notify(); });
    cx?.timer?.every?.(5000, (cx) => { cx.spawn(async () => { await lookPower(); }); }); // follows what is changed in the settings
  }
  render() {
    const t = theme(), s = S("power", null), sys = SYSTEMS[systemOf(s?.system ?? win()?.platform)], body = v_flex().id("aw-body"), rows = powerRows(s?.power);
    body.child(say(t, "A Night Shift stops when the computer sleeps. The screen may turn off: the shift goes on, and nothing burns into the screen."));
    for (const [ok, name, note] of rows) body.child(mark(t, ok, name, note));
    for (const x of sys.awake) body.child(say(t, x));
    body.child(say(t, "On a laptop, keep the lid open and the charger in. Turn the screen off by waiting, not with the power button: that can put the computer to sleep."))
      .child(say(t, "In a virtual machine, set this on the computer that runs it as well. If that one sleeps, the shift stops too."));
    const open = (!sys.open.gnome || s?.gnome) && (!rows.length || rows.some((r) => !r[0]));
    return frame(t, "awake", "Keep the computer awake", body, [btn(t, "aw-close", "Close", () => closeOverlay(this.p.overlay)), ...(open ? [btn(t, "aw-open", sys.open.label, () => { exec(...sys.open.run).catch(() => {}); }, "primary")] : [])]);
  }
}
