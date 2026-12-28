// A shift that starts by itself after the 5-hour limit resets (specs/reset-shift.md, section 3): what waits, and the notice before it starts.
// bin/resetplan.mjs keeps it and bin/resetshift.mjs waits in a terminal of its own; this draws, and passes on what the person chooses.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { openOverlay, closeOverlay, notify, window as win } from "herdr";
import { S, setS, waiting } from "./common.js";
import { btn } from "./nighttips.js";
import { labelled } from "./parts.js";
import { ask, oops, go } from "./nightkit.js";
import { profileLine, NOTICE } from "../bin/profiles.mjs";
import { some, clock, duration } from "../bin/looks.mjs";

const KEY = "chatdeck-reset-notice";
/** Once per start time: the notice, from 5 minutes before. A window that doesn't take the keyboard, so typing goes on. */
export function noticeOf(p) {
  if (!p?.id || Date.now() < p.at - NOTICE || Date.now() >= p.at) return;
  const key = p.id + "@" + p.at; if (S("resetNoticed", null) === key) return;
  setS("resetNoticed", key);
  openOverlay({ mod: "chatdeck", props: { part: "night", notice: p.id }, kind: "window", key: KEY, width: 440, height: 270 });
  if (win()?.active === false) notify({ title: "A shift on " + p.name + (p.then?.length ? " and " + p.then.length + " more" : "") + " starts at " + clock(p.at), body: "It starts by itself. Open Chatdeck to wait or cancel.", action: { name: "chatdeck.night" } });
}
const until = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)), m = Math.floor(s / 60); return m >= 5 ? duration(m) : m + ":" + String(s % 60).padStart(2, "0"); };
const choose = (v, word, cx) => v.act("One moment…", cx, async (cx) => {
  const r = await ask("reset-" + word, { id: v.st.plan.id });
  if (!r?.ok) v.msg = oops(r);
  else if (word === "now") v.st.plan = { ...v.st.plan, at: Date.now() };
  else if (v.p.notice) { closeOverlay(v.p.overlay); return; }
  else if (word === "cancel") { v.st.plan = null; await v.look(cx); }
  else await v.look(cx);
});
export function drawPlan(v, t, body, foot, text, close) {
  const p = v.st?.plan, many = p?.items?.length > 1 ? p.items : null; if (!p) { body.child(waiting(t, "Looking…")); return; }
  const now = Date.now(), n = p.tasks, small = v.p.notice, due = now >= p.at;
  if (due) body.child(waiting(t, v.st.running ? "Another shift is running. This one starts when it's done." : "Starting…"));
  else body.child(h_flex().gap(10).items_baseline().child(div().text_size(24).font_semibold().text_color(t.foreground).child(until(p.at - now))).child(div().text_size(13).text_color(t.muted).child("until it starts, at " + clock(p.at))));
  if (!n) body.child(text(many ? "None of the lists is approved any more, so nothing will start." : "Its list isn't approved any more, so it won't start. Look at the list again.", t.blocked));
  else body.child(text("It starts by itself and works through the " + (n === 1 ? "one task" : some(n, "task")) + " you approved" + (many ? " in " + many.length + " projects, one after another" : "") + ", and nothing else." + (small ? "" : " It starts even if you're working then, and your own use counts too.")));
  if (many && small) body.child(text(many.map((x, i) => (i + 1) + ". " + x.name + (x.tasks ? "" : " (not approved)")).join("   "), t.foreground));
  else if (many) body.child(v_flex().gap(4).children(many.map((x, i) => h_flex().gap(8).items_center().child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child((i + 1) + ". " + x.name)).child(div().flex_none().text_size(12).text_color(x.tasks ? t.dim : t.blocked).child(x.tasks ? some(x.tasks, "task") : "not approved, left out"))
    .child(btn(t, "nr-list-" + i, "Its list", go((cx) => v.resetList(x.repo, cx)))))));
  if (!small) {
    body.child(labelled(t, "Profile", text(p.profile ? p.profile.name : "This profile was deleted, so the shift can't start.", t.foreground), p.profile && profileLine(p.profile)));
    body.child(text(now < p.resets ? "Your 5-hour limit resets at " + clock(p.resets) + ". A notice comes then, with 5 minutes to choose Start now, Wait an hour or Cancel. Without an answer it starts." : "Your 5-hour limit has reset."));
    body.child(text("You can close this, and Chatdeck. Leave the computer on, plugged in and awake. If it was asleep, the shift starts when it wakes, up to 2 hours late."));
  }
  if (due) { foot.push(null, btn(t, "nr-close", "Close", close)); return; }
  foot.push(btn(t, "nr-cancel", many ? "Cancel" : "Cancel the shift", (_e, cx) => choose(v, "cancel", cx)));
  if (!small && !many) foot.push(btn(t, "nr-list", "Its list", go((cx) => v.resetList(p.repo, cx))));
  foot.push(null);
  if (p.canWait) foot.push(btn(t, "nr-later", "Wait an hour", (_e, cx) => choose(v, "later", cx)));
  if (now >= p.resets) foot.push(btn(t, "nr-now", "Start now", (_e, cx) => choose(v, "now", cx), "primary"));
  else foot.push(btn(t, "nr-close", "Close", close, "primary"));
}
