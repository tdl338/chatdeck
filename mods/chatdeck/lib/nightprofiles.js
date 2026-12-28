// The Profiles page of the Night Shift window (lib/night.js): the list, and one profile to change. bin/nightdesk.mjs keeps them; the rules are in
// bin/profiles.mjs. It is reached from the start form, which keeps what was typed there.
import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, Textarea, TextareaState } from "gpui-base";
import { fieldBox } from "./common.js";
import { btn } from "./nighttips.js";
import { small, heading, labelled, card, tick, chip } from "./parts.js";
import { ask, oops } from "./nightkit.js";
import { LIMITS, span, minutesOf, percentOf, profileLine, profileTrouble, freeName, FIRST_PROFILES } from "../bin/profiles.mjs";
import { duration } from "../bin/looks.mjs";
export function profileInputs(v) {
  const inp = (placeholder) => InputState.new({ placeholder });
  v.pf = { name: inp("Name"), minutes: inp("3 h"), week: inp("15"), five: inp("no limit"), speakUp: inp("never"), notes: TextareaState.new({ placeholder: "For every shift with this profile, e.g. only tests and documentation" }) };
}
export function openProfiles(v, cx) { v.mode = "profiles"; v.edit = null; v.drop = null; v.msg = null; v.menu = false; cx.notify(); }
function open(v, p, cx) {
  v.edit = { ...p }; v.drop = null; v.msg = null;
  v.pf.name.set_value(p.name); v.pf.minutes.set_value(duration(p.minutes)); v.pf.week.set_value(String(p.week)); v.pf.five.set_value(p.five == null ? "" : String(p.five)); v.pf.speakUp.set_value(p.speakUp == null ? "" : String(p.speakUp)); v.pf.notes.set_value(p.notes ?? "");
  cx.notify();
}
/** What is on the page, as a profile. */
export const typed = (v) => ({ ...v.edit, name: v.pf.name.value().trim(), minutes: minutesOf(v.pf.minutes.value()), week: percentOf(v.pf.week.value()), five: percentOf(v.pf.five.value()), speakUp: percentOf(v.pf.speakUp.value()), notes: v.pf.notes.value().trim() });
const took = (v, r) => { v.profiles = r.profiles; if (!r.profiles.some((p) => p.id === v.profile)) v.profile = (r.profiles.find((p) => p.id === "overnight") ?? r.profiles[0]).id; };

export function drawProfiles(v, t, body, foot, text) {
  if (v.edit) return drawOne(v, t, body, foot, text);
  body.child(text("A profile is how a shift runs, and fits any project. The commands it may run and what to leave alone stay with each project."));
  for (const p of v.profiles ?? []) {
    const ends = v.drop === p.id;
    body.child(card(t, "np-" + p.id).gap(8)
      .child(v_flex().gap(2).child(heading(t, p.name)).child(small(t, profileLine(p))))
      .child(ends
        ? h_flex().gap(8).items_center().child(div().flex_1().min_w(0).text_size(12.5).text_color(t.blocked).child("Delete " + p.name + "? Projects that use it get another profile."))
          .child(btn(t, "np-no-" + p.id, "Keep it", (_e, cx) => { v.drop = null; cx.notify(); }))
          .child(btn(t, "np-yes-" + p.id, "Delete", (_e, cx) => v.act("Deleting…", cx, async () => { const r = await ask("profile-delete", { id: p.id }); v.drop = null; if (r?.ok) took(v, r); else v.msg = oops(r); })))
        : h_flex().gap(8)
          .child(btn(t, "np-change-" + p.id, "Change", (_e, cx) => open(v, p, cx)))
          .child(btn(t, "np-copy-" + p.id, "Copy", (_e, cx) => open(v, { ...p, id: "", name: freeName(p.name.slice(0, 26) + " copy", v.profiles) }, cx)))
          .when(v.profiles.length > 1, (e) => e.child(btn(t, "np-delete-" + p.id, "Delete…", (_e, cx) => { v.drop = p.id; v.msg = null; cx.notify(); })))));
  }
  foot.push(btn(t, "np-new", "New profile", (_e, cx) => open(v, { ...FIRST_PROFILES[0], id: "", name: "" }, cx)), null, btn(t, "np-back", "Back", (_e, cx) => { v.mode = "form"; v.drop = null; v.msg = null; cx.notify(); }, "primary"));
}

function drawOne(v, t, body, foot) {
  const label = (x, el, note) => labelled(t, x, el, note), [fewest, most] = LIMITS.workers;
  const box = (el, w) => fieldBox(t, el, w);
  body.child(label("Name", box(Input.new(v.pf.name), 280)));
  body.child(label("Workers", h_flex().gap(6).children(Array.from({ length: most - fewest + 1 }, (_, i) => fewest + i).map((n) => chip(t, "np-w" + n, String(n), v.edit.workers === n, (_e, cx) => { v.edit.workers = n; cx.notify(); }))), "More workers get more done and use more of your Claude allowance."));
  body.child(label("Longest time", box(Input.new(v.pf.minutes), 130), span("minutes") + ", like 3 h or 45 min."));
  body.child(label("Share of your weekly limit (%)", box(Input.new(v.pf.week), 130), span("week") + ". The shift stops when usage has gone up by this much, your own use included."));
  body.child(label("Share of a 5-hour limit (%)", box(Input.new(v.pf.five), 130), span("five") + ", counted the same way. Empty means no limit: then it waits at a full 5-hour limit and carries on after the reset."));
  body.child(label("Speak up at (%)", box(Input.new(v.pf.speakUp), 130), span("speakUp") + ". When your 5-hour limit is used this far, Chatdeck offers to prepare a Reset List. Empty means never. For now the After reset profile decides this for every project."));
  const on = v.edit.internet;
  body.child(tick(t, "np-net", on, "It may search and read the internet", (_e, cx) => { v.edit.internet = !on; cx.notify(); }));
  body.child(label("Standing notes (optional)", box(Textarea.new(v.pf.notes).h(54))));
  foot.push(null, btn(t, "np-cancel", "Cancel", (_e, cx) => { v.edit = null; v.msg = null; cx.notify(); }), btn(t, "np-save", "Save", (_e, cx) => {
    const p = typed(v), why = profileTrouble(p, v.profiles); if (why) { v.msg = { bad: true, text: why }; cx.notify(); return; }
    v.act("Saving…", cx, async () => { const r = await ask("profile-save", { profile: p }); if (r?.ok) { took(v, r); v.edit = null; } else v.msg = oops(r); });
  }, "primary"));
}
