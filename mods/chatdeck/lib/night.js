// The Night Shift window (part "night", specs/night-shift.md): the form that starts a shift, what it is doing, and the Morning Briefing with its choices.
// Everything is decided by bin/nightdesk.mjs; this draws it. The shift runs in a terminal of its own, so closing this or Herdr's window doesn't stop it.
import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, Textarea, TextareaState, TextView } from "gpui-base";
import { theme, props, closeOverlay, run, spaces, checking } from "herdr";
import { DATA, S, setS, waiting, mono, readJson, fieldBox } from "./common.js";
import { btn, tipped } from "./nighttips.js";
import { lookPower } from "./awake.js";
import { say, small, labelled, tick, tickBox, chip, frame } from "./parts.js";
import { ask, oops, openNight, openNightView, commandsOf, chosen, drawSleep, drawRules, startShift, KEEPING, go, profileMenu } from "./nightkit.js";
import { copyBtn } from "./copy.js";
import { profileLine, startAfter } from "../bin/profiles.mjs";
import { left, clock, some, duration, shown } from "../bin/looks.mjs";
import { listInputs, openCards, openList, tickLists, drawCard, cardSub, drawList } from "./nightlists.js";
import { drawPlan, noticeOf } from "./nightreset.js";
import { openMany, drawMany, drawNext, drawRuns } from "./nightmany.js";
import { openProfiles, drawProfiles, profileInputs } from "./nightprofiles.js";

const watched = () => Date.now() - S("nightViewAt", 0) < 10000;

// What the sidebar shows, from what nightdesk.mjs state says.
export function summary(st, now = Date.now()) {
  if (!st) return null;
  const wait = (st.nights ?? []).filter((n) => n.state === "waiting");
  if (st.running) return { on: true, text: st.running.phase === "closing" ? "Clocking out…" : st.running.end ? left(st.running.end - now) + " left" : "Starting…", waiting: wait.length };
  if (st.queue) return { on: true, text: "Next project…", waiting: wait.length };
  if (st.plan && !st.plan.tonight) return { on: false, calm: true, text: "Starts " + clock(st.plan.at), waiting: wait.length };
  return { on: false, text: wait.length ? some(wait.length, "night") + " to review" : "", waiting: wait.length };
}
// Two small files say whether anything changed; only then (or each minute of a running shift) is the program asked.
let seenKey = null, askedAt = 0, asking = false;
export async function pollNight(force = false) {
  if (checking() || asking) return;
  asking = true;
  try {
    const [r, o, w, q] = [await readJson(DATA() + "/night-shift/running.json"), await readJson(DATA() + "/night-shift/outcome.json"), await readJson(DATA() + "/night-shift/reset-plan.json"), await readJson(DATA() + "/night-shift/queue.json")];
    noticeOf(w);
    const key = JSON.stringify([r, o, w, q]);
    if (!force && key === seenKey && !((r || w || q) && Date.now() - askedAt > 30000)) return;
    seenKey = key; askedAt = Date.now();
    if (!r && !o && !w && !q && !force && !S("night", null)?.text) return;
    const st = await ask("state"), sum = summary(st);
    if (sum && JSON.stringify(sum) !== JSON.stringify(S("night", null))) setS("night", sum);
    // The end of a shift (or a start that didn't work) is shown once, by itself.
    const out = st?.outcome;
    if (!st?.running && !st?.queue && !watched() && ["done", "refused", "failed", "all"].includes(out?.state) && S("nightSeen", null) !== out.at) { setS("nightSeen", out.at); openNight(out.state === "all" ? { runs: out.items } : out.state === "done" ? { dir: out.dir } : out.list ? { list: out.list, why: out.why } : { form: true, why: out.why }); }
  } finally { asking = false; }
}
export const dayPrompt = (n) => "Good morning. You are the Day Shift Lead. Read the Shift Handoff at " + n.handoff.replace(/\\/g, "/") + " in full, then tell me in a few plain sentences where the project stands, what needs my decision, and what you suggest we do first. I'm not a developer. Don't change anything yet. "
  + (n.state === "waiting" ? "The night's work is not in the main branch yet; I still have to choose whether to keep it." : n.state === "kept" ? "I kept the night's work: it is in the main branch." : n.state === "some" ? "I kept only these tasks, now in the main branch: " + (n.kept ?? []).join("; ") + "." : n.state === "undone" ? "I kept the night's work and then took it out again; it is not in the project now." : n.state === "aside" ? "I set the night's work aside; it is not in the main branch." : "");
const same = (a, b) => String(a ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() === String(b ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

export class Night extends View {
  init(_p, cx) {
    this.p = props() ?? {};
    this.mode = "wait"; this.st = null; this.msg = this.p.why ? { bad: true, text: this.p.why } : null; this.busy = null; this.copied = null;
    const inp = (placeholder) => InputState.new({ placeholder });
    this.until = inp("7:00"); this.more = inp("Another command, e.g. npm run lint"); this.off = inp("Folders or files to leave alone, separated by commas");
    this.notes = TextareaState.new({ placeholder: "Focus on…, don't touch…" }); this.menu = false; profileInputs(this); listInputs(this);
    if (this.p.repos) this.repos = this.p.repos;
    cx?.spawn(async () => { await lookPower(); });
    cx?.spawn(async (cx) => { if (this.p.many) await openMany(this, this.p.many, Boolean(this.p.after), cx); else if (this.p.runs) this.showRuns(this.p.runs, cx); else if (this.p.card || this.p.cards) await openCards(this, cx); else if (this.p.list) await openList(this, this.p.list, cx); else await this.look(cx); });
    cx?.timer?.every?.(1000, (cx) => { if (this.mode === "plan" || (this.mode === "list" && this.list?.writing.length)) cx.notify(); }); // the time until it starts, or how long it has been writing
    cx?.timer?.every?.(5000, (cx) => { if (["card", "list"].includes(this.mode) && !this.busy) cx.spawn(async (cx) => { await tickLists(this, cx); }); });
    cx?.timer?.every?.(5000, (cx) => { if (["running", "plan"].includes(this.mode) && !this.busy) cx.spawn(async (cx) => { await this.look(cx); }); });
  }
  async look(cx) {
    this.st = await ask("state");
    if (!this.st) { this.mode = "none"; cx.notify(); return; }
    const run = this.st.running, wait = this.st.nights.filter((n) => n.state === "waiting");
    if (this.p.notice) { if (this.st.plan?.id !== this.p.notice) { closeOverlay(this.p.overlay); return; } this.mode = "plan"; cx.notify(); return; }
    if (!run && this.st.queue) this.mode = "running"; // between two projects
    else if (this.mode === "running" && this.st.outcome?.state === "all") { setS("nightSeen", this.st.outcome.at); this.showRuns(this.st.outcome.items, cx); return; }
    else if (run && !(this.mode === "plan" && this.st.plan)) this.mode = "running";
    else if (this.mode === "plan" && !this.st.plan && this.st.outcome?.list && Date.now() - this.st.outcome.at < 30000) { setS("nightSeen", this.st.outcome.at); this.p.why = this.st.outcome.why; await openList(this, this.st.outcome.list, cx); return; }
    else if (this.mode === "plan" && !this.st.plan && this.st.outcome?.state === "starting") this.mode = "running";
    else if (this.st.plan && !this.st.plan.tonight && this.mode !== "running" && !this.p.dir && !this.p.form) this.mode = "plan";
    else if (this.mode === "running" && this.st.outcome?.state === "done") { setS("nightSeen", this.st.outcome.at); await this.brief(this.st.outcome.dir, cx); return; }
    else if (this.mode === "running" && ["refused", "failed"].includes(this.st.outcome?.state)) { setS("nightSeen", this.st.outcome.at); this.msg = { bad: true, text: this.st.outcome.why }; await this.form(cx); return; }
    else if (this.mode === "running" && this.st.outcome?.state === "starting" && Date.now() - this.st.outcome.at < 60000) { /* its terminal is still opening */ }
    else if (this.mode === "running") { this.msg = { bad: true, text: "The shift didn't start. Try again, or run the check under Set up Chatdeck." }; await this.form(cx); return; }
    else if (this.p.dir) { await this.brief(this.p.dir, cx); return; }
    else if (!this.p.form && wait.length) { await this.brief(wait[0].dir, cx); return; }
    else { await this.form(cx); return; }
    cx.notify();
  }
  showRuns(items, cx) { this.runs = items; this.mode = "runs"; cx.notify(); }
  // The ways to the other pages, for the pages.
  resetList(repo, cx) { return openList(this, repo, cx); }
  cards(cx) { return openCards(this, cx); }
  several(repos, after, cx) { return openMany(this, repos, after, cx); }
  // after: for a shift that starts by itself after the reset, with the approved list.
  async form(cx, folder, after = false) {
    this.after = after;
    const list = spaces().filter((s) => s.folder && !s.machine);
    this.folder = folder ?? (list.find((s) => s.active) ?? list[0])?.folder ?? null;
    this.mode = "form"; this.pr = null; cx.notify();
    if (!this.folder) return;
    const pr = await ask("project", { folder: this.folder }); if (pr && pr.folder !== this.folder) return; // another one was chosen meanwhile
    this.pr = pr ?? { bad: "Couldn't look at this project." };
    const s = pr?.settings ?? {};
    this.profiles = pr?.profiles ?? []; this.profile = (after ? pr?.resetProfile : pr?.profile) ?? null; this.menu = false; this.useList = Boolean(pr?.list?.approved);
    this.commands = commandsOf(pr);
    this.until.set_value(s.until ?? "7:00"); this.notes.set_value(""); this.off.set_value((s.offLimits ?? []).join(", "));
    cx.notify();
  }
  async brief(dir, cx) { this.night = await ask("night", { dir }); this.pick = null; this.mode = this.night?.text ? "brief" : "none"; cx.notify(); }
  // One thing at a time; what it answers is shown.
  act(word, cx, f) {
    if (this.busy) return;
    this.busy = word; this.msg = null; cx.notify();
    cx.spawn(async (cx) => { try { await f(cx); } catch { this.msg = oops(); } this.busy = null; cx.notify(); pollNight(true).catch(() => {}); });
  }
  // What the window shows once a shift was set up: that it waits for the reset, or that it begins.
  async planned(cx) { this.after = false; this.p.form = this.p.dir = null; this.mode = "plan"; await this.look(cx); }
  starting() { this.mode = "running"; this.stopping = false; this.st = { running: null, nights: [], outcome: { state: "starting", at: Date.now() } }; }
  start(cx) {
    const after = this.after, o = { folder: this.folder, notes: this.notes.value(), profile: this.profile, commands: chosen(this.commands, this.more), offLimits: this.off.value().split(","), ...(after ? { after } : { until: this.until.value(), list: Boolean(this.useList) }) };
    this.act(after ? "Setting it up…" : "Starting…", cx, async (cx) => {
      const r = await startShift(o);
      if (!r.ok) this.msg = oops(r); else if (after) await this.planned(cx); else this.starting();
    });
  }
  choose(word, o, cx) {
    this.act(word === "keep" ? "Testing it together with your project. This can take a few minutes…" : "Working…", cx, async (cx) => {
      const dir = this.night.dir, r = await ask(word, { dir, ...o }, KEEPING);
      this.msg = r?.ok ? null : oops(r, "That didn't work. Look at the briefing again before you retry.");
      this.night = (await ask("night", { dir })) ?? this.night;
      if (r?.ok) this.pick = null;
    });
  }
  day(cx) {
    cx.spawn(async (cx) => {
      const n = this.night; let sp = spaces().find((s) => !s.machine && same(s.folder, n.repo));
      if (!sp) { await run("space.new", { folder: n.repo }); await cx.sleep(400); sp = spaces().find((s) => !s.machine && same(s.folder, n.repo)) ?? spaces().find((s) => s.active); }
      await run("tab.new", { ...(sp ? { space: sp.id } : {}), argv: ["claude", dayPrompt(n), "--add-dir", n.handoff.replace(/[\\/][^\\/]*$/, "")], focus: true });
      closeOverlay(this.p.overlay);
    });
  }

  render() {
    // The scrolling part gets a new id when what it shows changes, so a choice's answer at the top is seen.
    const t = theme(), close = () => closeOverlay(this.p.overlay);
    const text = (x, c) => say(t, x, c);
    const body = v_flex().id("ni-body-" + [this.mode, Boolean(this.edit), this.night?.name, this.night?.state, Boolean(this.pick), this.after].join("-")), foot = [];
    let title = "Night Shift", sub = null;
    if (this.mode === "wait") body.child(waiting(t, "Looking…"));
    else if (this.mode === "none") { body.child(text("Couldn't read the Night Shift's records. Check under Set up Chatdeck that Node.js is installed.")); foot.push(btn(t, "ni-close", "Close", close)); }
    else if (this.mode === "plan") { title = this.p.notice ? "A shift is about to start" : "A shift is waiting"; sub = this.st?.plan?.items?.length > 1 ? this.st.plan.items.length + " projects, one after another" : this.st?.plan?.name ?? null; drawPlan(this, t, body, foot, text, close); }
    else if (this.mode === "form") this.drawForm(t, body, foot, text, close);
    else if (this.mode === "profiles") { title = this.edit ? (this.edit.id ? "Change profile" : "New profile") : "Profiles"; drawProfiles(this, t, body, foot, text); }
    else if (this.mode === "card") { title = this.p.card ? "Before your limit" : "Reset Lists"; sub = cardSub(this); drawCard(this, t, body, foot, text, close); }
    else if (this.mode === "list") { title = "Reset List"; sub = this.list?.name ?? null; drawList(this, t, body, foot, text); }
    else if (this.mode === "many") { sub = "Several projects"; drawMany(this, t, body, foot, text); }
    else if (this.mode === "runs") { title = "How the projects went"; drawRuns(this, t, body, foot, text, close); }
    else if (this.mode === "running") {
      const r = this.st?.running; title = "Night Shift is running";
      sub = r ? r.project + (r.end ? " · ends at " + clock(r.end) + ", " + left(r.end - Date.now()) + " left" : "") : "Opening…";
      if (!r || r.phase === "starting") body.child(waiting(t, "Checking the guard and running the project's tests. This takes a minute or two."));
      else if (r.phase === "closing") body.child(waiting(t, "Clocking out: running the tests once more and writing the briefing."));
      drawNext(this, t, body, text);
      const word = { working: "being worked on", reported: "in review", stuck: "in review", done: "done", parked: "parked" };
      for (const k of r?.tasks ?? []) body.child(h_flex().gap(10).items_start().child(div().w(110).flex_none().text_size(12.5).text_color(k.state === "done" ? t.done : k.state === "parked" ? t.dim : t.working).child(word[k.state] ?? k.state)).child(div().flex_1().min_w(0).text_size(13).line_height(1.45).text_color(t.foreground).child(k.title)));
      if (r?.phase === "work" && !r.tasks.length) body.child(waiting(t, "The Lead is planning the night."));
      for (const w of r?.warnings ?? []) body.child(text(w, /tell your (weekly|5-hour) usage/.test(w) ? t.blocked : t.dim));
      body.child(text("You can close this, and Chatdeck. Leave the computer on, plugged in and awake. The Morning Briefing opens here when the shift ends."));
      if (r?.dir && r.phase !== "closing") foot.push(btn(t, "ni-stop", this.stopping ? "Stopping…" : "Stop", (_e, cx) => { if (this.stopping) return; this.stopping = true; cx.notify(); cx.spawn(async (cx) => { const x = await ask("stop"); if (!x?.ok) { this.stopping = false; this.msg = oops(x); } cx.notify(); }); }));
      foot.push(null, btn(t, "ni-close", "Close", close), btn(t, "ni-view", "Night View", () => openNightView(), "primary"));
    } else { title = "Morning Briefing"; sub = this.night.project + ", " + this.night.name; this.drawBrief(t, body, foot, text, close); }

    // The whole briefing as text, to paste into a conversation.
    const copy = this.mode === "brief" && this.night?.text && !this.pick ? tipped(copyBtn(t, this, "ni-copy", "Copy briefing", async () => ({ text: this.night.text.trim() })), "ni-copy") : null;
    const word = this.busy ?? this.msg?.text;
    const bottom = word && div().id("ni-say").flex_none().max_h(130).overflow_y_scroll().px(18).py(10).border_t(1).border_color(t.border).text_size(13).line_height(1.45).text_color(t.blocked).child(this.busy ? waiting(t, word) : word);
    return frame(t, "night", title, body, this.busy ? [null, btn(t, "ni-close", "Close", close)] : foot, { sub, side: copy, bottom, gap: 12 });
  }
  drawForm(t, body, foot, text, close) {
    const label = (x, el, note) => labelled(t, x, el, note);
    const box = (el) => fieldBox(t, el);
    const list = spaces().filter((s) => s.folder && !s.machine), p = this.pr;
    body.child(text("A team works on one project while you're away, on a separate copy. Your project doesn't change until you say so."));
    drawSleep(t, body, text);
    if (this.after) { this.drawAfter(t, body, foot, text, label, box); return; }
    if (this.folder && !list.some((s) => same(s.folder, this.folder))) list.push({ folder: this.folder }); // a list's project whose space is another folder of it
    if (!list.length) body.child(text("Add a project first: click + beside Spaces and choose its folder."));
    else body.child(label("Project", h_flex().flex_wrap().gap(6).children(list.map((s, i) => chip(t, "ni-p" + i, s.name || s.folder.replace(/\\/g, "/").split("/").pop(), same(s.folder, this.folder), (_e, cx) => { this.msg = null; cx.spawn(async (cx) => { await this.form(cx, s.folder); }); })))));
    if (list.length && !p) body.child(waiting(t, "Looking at the project…"));
    else if (p?.bad) body.child(text(p.bad, t.blocked));
    else if (p) {
      const prof = this.drawProfile(t, body, label);
      body.child(label("Ends at", div().w(110).child(box(Input.new(this.until))), prof ? "It never runs longer than " + duration(prof.minutes) + " with this profile." : null));
      if (p.list?.approved) body.child(tick(t, "ni-list", this.useList, "Work through its Reset List, " + some(p.list.tasks, "task") + ", and nothing else", (_e, cx) => { this.useList = !this.useList; cx.notify(); }));
      this.drawRest(t, body, text, label, box);
      if (p.dirty) body.child(text("Your project has changes that aren't committed. The night won't include them.", t.blocked));
    }
    if (this.st?.nights?.length) foot.push(btn(t, "ni-last", "Last briefing", (_e, cx) => { this.msg = null; cx.spawn(async (cx) => { await this.brief(this.st.nights[0].dir, cx); }); }));
    if (p && !p.bad) foot.push(btn(t, "ni-profiles", "Profiles", (_e, cx) => openProfiles(this, cx)), btn(t, "ni-lists", "Reset Lists", go((cx) => openCards(this, cx))));
    foot.push(null, btn(t, "ni-close", "Cancel", close));
    if (p && !p.bad) foot.push(btn(t, "ni-start", "Start", (_e, cx) => this.start(cx), "primary"));
  }
  drawProfile(t, body, label) {
    const prof = this.profiles?.find((x) => x.id === this.profile), pick = h_flex().id("ni-profile").gap(8).items_center().h(32).px(9).rounded(7).border(1).border_color(t.border).bg(t.background).cursor_pointer().on_click((_e, cx) => { this.menu = !this.menu; cx.notify(); })
      .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(prof?.name ?? "Choose a profile")).child(div().flex_none().text_size(12).text_color(t.dim).child(this.menu ? "▴" : "▾"));
    body.child(label("Profile", v_flex().gap(4).child(pick).when(Boolean(this.menu), (e) => e.child(profileMenu(t, "ni-prof", this.profiles, this.profile, (p, cx) => { this.profile = p.id; this.menu = false; this.msg = null; cx.notify(); }))), prof && !this.menu ? profileLine(prof) : null));
    return prof;
  }
  drawRest(t, body, text, label, box) {
    body.child(label("Notes for this shift (optional)", box(Textarea.new(this.notes).h(54))));
    body.child(label("Commands it may run to check its work", v_flex().gap(2).children(this.commands.map((c, i) => tick(t, "ni-c" + i, c.on, c.line + (c.fresh ? "  (new suggestion)" : ""), (_e, cx) => { c.on = !c.on; cx.notify(); }, true))).child(box(Input.new(this.more))), this.commands.some((c) => c.on) ? null : "Without tests, it only writes documentation, research and tests."));
    body.child(label("Leave alone (optional)", box(Input.new(this.off))));
    drawRules(t, body, text);
  }
  // The same choices as the start form, for a shift that starts by itself.
  drawAfter(t, body, foot, text, label, box) {
    const p = this.pr, back = (cx) => { cx.spawn(async (cx) => { await openList(this, p?.repo ?? this.folder, cx); }); };
    if (!p) body.child(waiting(t, "Looking at the project…"));
    else if (p.bad) body.child(text(p.bad, t.blocked));
    else if (!p.five) body.child(text("Your 5-hour usage isn't known right now, so there's no reset to wait for. Send a message in a conversation first, or start the shift yourself.", t.blocked));
    else {
      body.child(text("The shift on " + p.name + " starts by itself at " + clock(startAfter(p.five.resets)) + ", 5 minutes after your 5-hour limit resets. It works through the " + (p.list.tasks === 1 ? "one task" : some(p.list.tasks, "task")) + " you approved, and nothing else."));
      this.drawProfile(t, body, label);
      this.drawRest(t, body, text, label, box);
      if (p.dirty) body.child(text("Your project has changes that aren't committed. The shift only has them if you save them before it starts.", t.blocked));
    }
    foot.push(btn(t, "ni-back-list", "Back", (_e, cx) => back(cx)), null);
    if (p && !p.bad && p.five) foot.push(btn(t, "ni-plan", "Start after the reset", (_e, cx) => this.start(cx), "primary"));
  }
  drawBrief(t, body, foot, text, close) {
    const n = this.night, waiting = (this.st?.nights ?? []).filter((x) => x.state === "waiting" && x.dir !== n.dir);
    const code = (x) => h_flex().gap(8).items_center().px(10).py(6).rounded(7).border(1).border_color(t.border).child(div().flex_1().min_w(0).font_family(mono).text_size(12).text_color(t.foreground).child(x)).child(tipped(copyBtn(t, this, "ni-undo", "Copy", async () => ({ text: x })), "ni-undo"));
    if (this.pick) {
      body.child(text("Choose what to keep. It's tested together with your project first; the rest is set aside for 30 days."));
      for (const k of n.tasks) { const on = this.pick.has(k.id); body.child(h_flex().id("ni-t-" + k.id).gap(9).items_start().cursor_pointer().on_click((_e, cx) => { if (on) this.pick.delete(k.id); else this.pick.add(k.id); this.msg = null; cx.notify(); }).child(tickBox(t, on)).child(v_flex().flex_1().min_w(0).gap(2).child(div().text_size(13).text_color(t.foreground).child(k.title)).child(small(t, k.done)))); }
      foot.push(btn(t, "ni-back", "Back", (_e, cx) => { this.pick = null; this.msg = null; cx.notify(); }), null);
      if (this.pick.size) foot.push(btn(t, "ni-keep-some", "Keep " + this.pick.size, (_e, cx) => this.choose("keep", { tasks: [...this.pick] }, cx), "primary"));
      return;
    }
    if (n.state === "kept" || n.state === "some") { body.child(text(n.state === "some" ? "You kept part of this night. It's in your project now." : "You kept this night. It's in your project now.", t.done)); if (n.undo) body.child(text("To take it out again, run this in the project's folder:")).child(code(n.undo)); }
    if (n.state === "undone") body.child(text("You kept this night and took it out again. Your project is without it."));
    if (n.state === "aside") body.child(text("Set aside. Your project didn't change, and you can bring the work back for 30 days."));
    if (waiting.length) body.child(h_flex().id("ni-other").cursor_pointer().on_click((_e, cx) => { this.msg = null; cx.spawn(async (cx) => { await this.brief(waiting[0].dir, cx); }); }).child(div().text_size(12.5).text_color(t.accent).child("Also waiting: " + waiting[0].project + ", " + waiting[0].name)));
    body.child(div().text_size(13).line_height(1.55).text_color(t.foreground).child(TextView.markdown("ni-md-" + n.name, shown(n.text)).selectable(true)));
    if (n.state === "waiting") {
      foot.push(btn(t, "ni-discard", "Discard", (_e, cx) => this.choose("discard", {}, cx)), null);
      foot.push(btn(t, "ni-close", "Decide later", close));
      if (n.tasks.length > 1) foot.push(btn(t, "ni-some", "Keep some…", (_e, cx) => { this.pick = new Set(n.tasks.map((k) => k.id)); this.msg = null; cx.notify(); }));
      foot.push(btn(t, "ni-keep", "Keep all", (_e, cx) => this.choose("keep", {}, cx)), btn(t, "ni-day", "Start my day", (_e, cx) => this.day(cx), "primary"));
    } else {
      if (n.state === "aside") foot.push(btn(t, "ni-bring", "Bring back", (_e, cx) => this.choose("back", {}, cx)));
      foot.push(btn(t, "ni-new", "New shift", (_e, cx) => { this.msg = null; cx.spawn(async (cx) => { await this.form(cx, spaces().find((s) => !s.machine && same(s.folder, n.repo))?.folder); }); }), null, btn(t, "ni-close", "Close", close), btn(t, "ni-day", "Start my day", (_e, cx) => this.day(cx), "primary"));
    }
  }
}
