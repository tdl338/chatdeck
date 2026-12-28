// Several projects one after another in the Night Shift window (specs/reset-shift.md, section 3): the page to choose their order and check what each
// may run, what comes next while one runs, and how each one went. bin/nightdesk.mjs checks it and bin/resetshift.mjs works through them.
import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { waiting, fieldBox } from "./common.js";
import { btn, link } from "./nighttips.js";
import { small, heading, labelled, card, tick } from "./parts.js";
import { ask, oops, commandsOf, chosen, drawRules, drawSleep, waitIn, go } from "./nightkit.js";
import { startAfter } from "../bin/profiles.mjs";
import { some, clock, duration } from "../bin/looks.mjs";

const inp = (placeholder) => InputState.new({ placeholder });
/** repos: the projects to begin with, in order. after: they start by themselves after the reset. */
export async function openMany(v, repos, after, cx) {
  v.mode = "many"; v.after = after; v.many = null; v.menu = false; v.msg = null; v.asked = repos; cx.notify();
  const got = await Promise.all(repos.map((folder) => ask("project", { folder }))); if (v.mode !== "many" || v.asked !== repos) return;
  v.many = got.map((pr, i) => {
    const s = pr?.settings ?? {}, off = inp("Folders or files to leave alone, separated by commas"), more = inp("Another command, e.g. npm run lint"), notes = inp("Notes for this project"); off.set_value((s.offLimits ?? []).join(", "));
    return { repo: pr?.repo ?? repos[i], name: pr?.name ?? repos[i].replace(/\\/g, "/").split("/").pop(), pr: pr ?? { bad: "Couldn't look at this project." }, off, more, notes, open: false, on: true,
      commands: commandsOf(pr) };
  });
  const first = got.find((p) => p?.profiles); v.profiles = first?.profiles ?? []; v.profile = (after ? first?.resetProfile : first?.profile) ?? null; v.until.set_value(first?.settings?.until ?? "7:00"); cx.notify();
}
const can = (x) => !x.pr.bad && Boolean(x.pr.list?.approved), going = (v) => (v.many ?? []).filter((x) => x.on && can(x));
const runs = (x) => chosen(x.commands, x.more);
function start(v, cx) {
  v.act(v.after ? "Setting it up…" : "Starting…", cx, async (cx) => {
    const r = await ask("reset-plan", { items: going(v).map((x) => ({ folder: x.repo, commands: runs(x), offLimits: x.off.value().split(","), notes: x.notes.value() })), profile: v.profile, after: v.after, ...(v.after ? {} : { until: v.until.value() }) });
    if (!r?.ok) { v.msg = oops(r); return; }
    if (!(await waitIn(v, r, v.after ? "reset-shift" : "night-shift", "shifts"))) return;
    if (v.after) await v.planned(cx); else { v.p.form = v.p.dir = null; v.starting(); }
  });
}
export function drawMany(v, t, body, foot, text) {
  const l = v.many, note = (x, c) => small(t, x, c);
  const label = (x, el, under) => labelled(t, x, el, under), box = (el) => fieldBox(t, el);
  body.child(text("One team works on these projects one after another, each on a separate copy and each with its own briefing. Your projects don't change until you say so."));
  drawSleep(t, body, text);
  if (!l) { body.child(waiting(t, "Looking at the projects…")); foot.push(btn(t, "nm-back", "Back", go((cx) => v.cards(cx))), null); return; }
  const run = going(v), five = l.find((x) => x.pr.five)?.pr.five;
  if (v.after) body.child(five ? text("They start by themselves at " + clock(startAfter(five.resets)) + ", 5 minutes after your 5-hour limit resets.") : text("Your 5-hour usage isn't known right now, so there's no reset to wait for. Send a message in a conversation first.", t.blocked));
  const prof = v.drawProfile(t, body, label);
  if (!v.after) body.child(label("Ends at", div().w(110).child(box(Input.new(v.until)))));
  if (prof) body.child(note("The projects share " + duration(prof.minutes) + " and the limits of this profile. When those are used up, the rest doesn't start and its list is kept."));
  body.child(note("In this order"));
  let nr = 0;
  l.forEach((x, i) => {
    const ok = can(x), on = ok && x.on, cmds = runs(x), move = (by) => (_e, cx) => { const j = i + by; [l[i], l[j]] = [l[j], l[i]]; cx.notify(); }, links = h_flex().flex_wrap().gap(8);
    if (on) links.child(link(t, "nm-open-" + i, x.open ? "Less" : "Change", (_e, cx) => { x.open = !x.open; cx.notify(); }));
    if (ok && i > 0) links.child(link(t, "nm-up-" + i, "Up", move(-1))); if (ok && i < l.length - 1) links.child(link(t, "nm-down-" + i, "Down", move(1)));
    if (ok) links.child(link(t, "nm-out-" + i, on ? "Leave out" : "Put back", (_e, cx) => { x.on = !x.on; cx.notify(); }));
    else if (!x.pr.bad) links.child(link(t, "nm-list-" + i, "Open its list", go((cx) => v.resetList(x.repo, cx))));
    body.child(card(t, "nm-row" + i).when(!on, (e) => e.opacity(0.6))
      .child(heading(t, (on ? ++nr + ". " : "") + x.name))
      .child(x.pr.bad ? note(x.pr.bad, t.blocked) : !ok ? note(x.pr.list?.tasks ? "Its list isn't approved yet, so it isn't included." : "It has no list yet, so it isn't included.") : note(some(x.pr.list.tasks, "task") + ". May run: " + (cmds.join(", ") || "no tests, so it only writes documentation, research and tests") + ".", t.muted))
      .when(ok && x.pr.dirty, (e) => e.child(note("It has changes that aren't committed. The shift won't have them.", t.blocked)))
      .when(on && x.open, (e) => e.child(v_flex().gap(8).pt(4).children(x.commands.map((c, j) => tick(t, "nm-c" + i + "-" + j, c.on, c.line + (c.fresh ? "  (new suggestion)" : ""), (_e, cx) => { c.on = !c.on; cx.notify(); }, true)))
        .child(box(Input.new(x.more))).child(box(Input.new(x.off))).child(box(Input.new(x.notes)))))
      .child(links));
  });
  drawRules(t, body, text);
  foot.push(btn(t, "nm-back", "Back", go((cx) => v.cards(cx))), null);
  if (run.length && prof && (five || !v.after)) foot.push(btn(t, "nm-start", (v.after ? "Start after the reset" : "Start") + (run.length > 1 ? " (" + run.length + " projects)" : ""), (_e, cx) => start(v, cx), "primary"));
}
/** In the window of a running shift: which project this is, and what comes after it. */
export function drawNext(v, t, body, text) {
  const q = v.st?.queue; if (!q) return;
  const at = q.items.findIndex((x) => x.state === "running"), next = q.items.filter((x) => x.state === "next").map((x) => x.name);
  body.child(h_flex().id("nm-next").gap(10).items_center().px(12).py(8).rounded(8).border(1).border_color(t.border)
    .child(div().flex_1().min_w(0).text_size(13).line_height(1.45).text_color(t.foreground).child((at >= 0 ? "Project " + (at + 1) + " of " + q.items.length + ". " : "") + (!next.length ? "It's the last one." : q.cut ? "After this one it stops. " + next.join(", ") + (next.length === 1 ? " keeps its list." : " keep their lists.") : "Next: " + next.join(", ") + ".")))
    .when(next.length > 0 && !q.cut, (e) => e.child(btn(t, "nm-cut", "Stop after this one", (_e, cx) => { cx.spawn(async (cx) => { const r = await ask("queue-cut", { id: q.id }); if (r?.ok) q.cut = true; else v.msg = oops(r); cx.notify(); }); }))));
  if (next.length && !q.cut) body.child(text("Stop ends this shift, and the projects after it don't start either.", t.dim));
}
/** All of them are through: one line on each, with its briefing or its list. */
export function drawRuns(v, t, body, foot, text, close) {
  const items = v.runs ?? [], ran = items.filter((x) => x.state === "done").length;
  body.child(text(ran === items.length ? (ran === 1 ? "The project is" : ran === 2 ? "Both projects are" : "All " + ran + " projects are") + " through. Each has its own briefing, where you choose what to keep." : ran ? some(ran, "project") + " of " + items.length + (ran === 1 ? " is" : " are") + " through. " + (items.length - ran === 1 ? "The other one didn't start, and its list is kept." : "The others didn't start, and their lists are kept.") : "None of the projects started. Their lists are kept."));
  items.forEach((x, i) => { const done = x.state === "done"; body.child(h_flex().id("nm-r" + i).flex_none().px(12).py(9).gap(10).items_center().rounded(8).border(1).border_color(t.border)
    .child(v_flex().flex_1().min_w(0).gap(3).child(heading(t, x.name))
      .child(small(t, done ? some(x.done, "task") + " done" + (x.parked ? ", " + x.parked + " parked" : "") + ". It ended because " + x.why + "." : "Didn't start. " + (x.why ?? ""), done ? t.muted : t.blocked)))
    .child(done ? btn(t, "nm-brief-" + i, "Briefing", (_e, cx) => { v.msg = null; cx.spawn(async (cx) => { await v.brief(x.dir, cx); }); }) : btn(t, "nm-its-" + i, "Its list", go((cx) => v.resetList(x.repo, cx))))); });
  foot.push(null, btn(t, "ni-close", "Close", close));
}
