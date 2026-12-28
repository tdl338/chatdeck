// The Reports page (part "report", specs/reports.md): what Claude used by week and by project, by day and in Night Shifts, what came of it, and
// a Weekly Budget per project. bin/report.mjs does the counting; this adds up the chosen weeks and draws them.
import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { theme, props, closeOverlay, openOverlay } from "herdr";
import { askWord, fieldBox, btn, mono, waiting } from "./common.js";
import { openNight } from "./nightkit.js";
import { say, heading, frame } from "./parts.js";
import { some, comma, nightWord, tok } from "../bin/looks.mjs";

const ask = askWord("report.mjs", 900000);
export const openReport = () => openOverlay({ mod: "chatdeck", props: { part: "report" }, kind: "dialog", modal: true, width: 760, height: 720 });

// ---- words and numbers ----
export const money = (x) => (x <= 0 ? "$0" : x < 0.01 ? "under $0.01" : x < 100 ? "$" + x.toFixed(2) : "$" + comma(Math.round(x)));
export { tok };
export const pct = (x) => (x > 0 && x < 1 ? "under 1%" : Math.round(x) + "%");
const NOT_BILL = "What the same use would cost someone who pays Anthropic by use. A subscription is a fixed price, so this isn't what you pay.";
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (ms) => { const d = new Date(ms); return d.getDate() + " " + MONTH[d.getMonth()]; };

const spell = (m) => (m < 60 ? Math.max(1, Math.round(m)) + " min" : (m / 60).toFixed(1).replace(".0", "") + " h");

// ---- adding up ----
/** The figures for one week (its number) or for all of them ("all"). */
export function totals(d, sel) {
  const on = (i) => sel === "all" || i === sel, zero = () => ({ cost: 0, tokens: 0 }), all = { day: zero(), night: zero(), done: 0, back: 0 }, by = {};
  const add = (a, b) => { a.cost += b.cost; a.tokens += b.tokens; };
  d.weeks.forEach((w, i) => { if (on(i)) for (const [key, c] of Object.entries(w.projects)) {
    const p = (by[key] ??= { key, name: d.names[key] ?? key, day: zero(), night: zero(), done: 0, back: 0, kept: 0, lost: 0, waiting: 0 });
    for (const x of [all, p]) { add(x.day, c.day); add(x.night, c.night); x.done += c.done; x.back += c.back; }
  } });
  const shifts = d.shifts.filter((s) => on(s.week)), night = { shifts: shifts.length, unknown: 0, kept: 0, waiting: 0, lost: 0, parked: 0, use: { kept: zero(), waiting: zero(), lost: zero() }, paid: 0 };
  for (const s of shifts) {
    for (const k of ["kept", "waiting", "lost", "parked"]) night[k] += s[k];
    const p = by[s.project]; if (p) { p.kept += s.kept; p.waiting += s.waiting; p.lost += s.lost; }
    if (!s.known) { night.unknown++; continue; } // its conversation files were deleted before they were counted
    night.paid += s.kept; for (const k of ["kept", "waiting", "lost"]) add(night.use[k], { cost: s.cost * s.part[k], tokens: s.tokens * s.part[k] });
  }
  // What a kept task really cost includes the work that came to nothing. Work that still waits for a choice counts for neither.
  const u = night.use, spent = { cost: u.kept.cost + u.lost.cost, tokens: u.kept.tokens + u.lost.tokens };
  night.each = night.paid ? { cost: spent.cost / night.paid, tokens: spent.tokens / night.paid } : null;
  night.waste = spent.tokens ? (u.lost.tokens / spent.tokens) * 100 : null;
  const cost = all.day.cost + all.night.cost, tokens = all.day.tokens + all.night.tokens, used = sel === "all" ? null : d.weeks[sel]?.used ?? null;
  const projects = Object.values(by).map((p) => ({ ...p, cost: p.day.cost + p.night.cost, tokens: p.day.tokens + p.night.tokens, share: used == null || !cost ? null : (used * (p.day.cost + p.night.cost)) / cost, part: tokens ? ((p.day.tokens + p.night.tokens) / tokens) * 100 : 0 }))
    .filter((p) => p.tokens || p.done || p.kept || p.waiting || p.lost).sort((a, b) => b.tokens - a.tokens);
  return { ...all, cost, tokens, used, nights: night, shifts, projects, finished: all.done + night.kept };
}
/** One plain sentence on whether the nights were worth it. */
export function verdict(x) {
  if (!x.shifts) return "No Night Shifts in this time.";
  if (!x.each) return x.waiting ? "Nothing kept yet. " + some(x.waiting, "task waits", "tasks wait") + " for your choice in the Morning Briefing." : x.kept ? some(x.kept, "task") + " kept. What that cost isn't known: Claude's records of it were already gone." : "Nothing was kept, so this use brought you nothing yet.";
  return some(x.paid, "task") + " kept, at about " + tok(x.each.tokens) + " tokens each. " + (x.waste < 0.5 ? "Everything decided so far was kept." : pct(x.waste) + " of the use went to work that was parked or not kept.");
}
const result = (state) => { const x = nightWord(state) || String(state); return x[0].toUpperCase() + x.slice(1); };

export class Report extends View {
  init(_p, cx) {
    this.p = props() ?? {}; this.d = null; this.sel = null; this.edit = null; this.msg = null; this.every = false;
    this.inp = InputState.new({ placeholder: "For example 20" }); this.inp.on("submit", (_e, cx) => { if (cx && this.edit) this.save(cx, this.edit); });
    cx?.spawn(async (cx) => { const r = await ask("look"); this.d = r ?? { ok: false, why: "Couldn't read Claude's records. Check under Set up Chatdeck that Node.js is installed." }; if (r?.ok) this.sel = r.weeks.length - 1; cx.notify(); });
  }
  save(cx, key, none) {
    const v = this.inp.value().trim().replace(/\s*%$/, ""), pct = none ? null : Number(v);
    if (!none && !(/^\d+$/.test(v) && pct >= 1 && pct <= 100)) { this.msg = "Type a whole number from 1 to 100."; cx.notify(); return; }
    cx.spawn(async (cx) => { const r = await ask("budget", { key, pct }, 30000); if (r?.ok) { this.d.budgets = r.budgets; this.edit = null; this.msg = null; } else this.msg = r?.why ?? "That didn't work. Try again."; cx.notify(); });
  }
  render() {
    const t = theme(), d = this.d, close = () => closeOverlay(this.p.overlay), text = (s, c, size = 12.5) => say(t, s, c, size);
    const body = v_flex().id("rp-body");
    if (!d) body.child(waiting(t, "Counting. The first time can take a minute or two…"));
    else if (!d.ok) body.child(text(d.why, t.blocked));
    else {
      const x = totals(d, this.sel);
      body.child(this.weeks(t, d, text)).child(this.tiles(t, x, text)).child(this.nights(t, d, x, text)).child(this.projects(t, d, x, text));
      if (d.unpriced.length) body.child(text("No price is known for " + d.unpriced.join(", ") + ", so its tokens count but its cost doesn't.", t.dim, 12));
    }
    return frame(t, "report", "Reports", body, [btn(t, "rp-close", "Close", close)], { gap: 18, sub: "Counted from Claude Code's records on this computer. The Claude app and other computers aren't in it." });
  }
  head(t, s, more) { return h_flex().gap(8).items_center().child(heading(t, s)).child(div().flex_1()).when(Boolean(more), (e) => e.child(more)); }
  key(t, color, s) { return h_flex().flex_none().gap(6).items_center().child(div().size(9).rounded(2).bg(color)).child(div().text_size(12).text_color(t.muted).child(s)); }
  // Two colours that also stay apart for colour-blind eyes, on light and on dark.
  hues(t) { const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(String(t.popover ?? t.surface ?? "")), dark = m ? m.slice(1).reduce((a, h) => a + parseInt(h, 16), 0) < 384 : false; return dark ? { day: "#338ced", night: "#e76624", kept: "#00a888", lost: "#9887ef" } : { day: "#257de0", night: "#f47230", kept: "#00b894", lost: "#6a4ce2" }; }
  weeks(t, d, text) {
    const H = 92, c = this.hues(t), of = d.weeks.map((_w, i) => totals(d, i)), top = Math.max(...of.map((x) => x.tokens), 1), last = d.weeks.length - 1;
    const pick = (v) => (_e, cx) => { this.sel = v; this.edit = null; this.msg = null; cx.notify(); };
    return v_flex().flex_none().gap(16).child(this.head(t, this.sel === "all" ? "All " + d.weeks.length + " weeks" : this.sel === last ? "This week" : "Week of " + day(d.weeks[this.sel].from),
      h_flex().gap(14).items_center().child(this.key(t, c.day, "By day")).child(this.key(t, c.night, "Night Shift")).child(btn(t, "rp-all", this.sel === "all" ? "Only this week" : "All weeks", pick(this.sel === "all" ? last : "all")).tooltip(this.sel === "all" ? "Back to this week's figures." : "Adds up every week shown here."))))
      .child(h_flex().h(H + 40).gap(8).items_end().children(d.weeks.map((w, i) => {
        const x = of[i], h = (v) => (v > 0 ? Math.max(2, Math.round((v / top) * H)) : 0), a = h(x.day.tokens), b = h(x.night.tokens), on = this.sel === "all" || this.sel === i;
        return v_flex().id("rp-w" + i).flex_1().h(H + 40).justify_end().items_center().gap(4).rounded(6).pb(4).cursor_pointer().hover((s) => s.bg(t.hover)).when(this.sel === i, (e) => e.bg(t.raised ?? t.hover))
          .tooltip(day(w.from) + " to " + day(w.to) + ": by day " + tok(x.day.tokens) + " tokens, Night Shift " + tok(x.night.tokens) + (w.used != null ? ", " + pct(w.used) + " of the weekly limit" : "")).on_click(pick(i))
          .child(div().text_size(11).text_color(on ? t.muted : t.dim).child(x.tokens ? tok(x.tokens) : ""))
          .child(v_flex().w(26).gap(2).opacity(on ? 1 : 0.5).when(b > 0, (e) => e.child(div().w(26).h(b).rounded(3).bg(c.night))).when(a > 0, (e) => e.child(div().w(26).h(a).rounded(3).bg(c.day))).when(!a && !b, (e) => e.child(div().w(26).h(1).bg(t.border))))
          .child(div().text_size(11).text_color(on ? t.foreground : t.dim).child(i === last ? "Now" : day(w.from)));
      })));
  }
  tiles(t, x, text) {
    const tile = (id, name, value, note, tip) => v_flex().id(id).flex_1().min_w(0).gap(2).px(12).py(10).rounded(9).border(1).border_color(t.border).tooltip(tip)
      .child(text(name, t.muted, 12)).child(div().text_size(20).font_semibold().text_color(t.foreground).child(value)).child(div().truncate().text_size(11.5).text_color(t.dim).child(note || " "));
    const row = h_flex().flex_none().gap(10);
    if (this.sel !== "all") row.child(tile("rp-t-week", "Weekly limit used", x.used == null ? "–" : pct(x.used), x.used == null ? "not known" : "by everything you do", x.used == null ? "Chatdeck learns this from the status bar or a Night Shift. It has no reading for this week." : "The highest reading in this week, use in the Claude app and on other computers included."));
    return row.child(tile("rp-t-tok", "Tokens", tok(x.tokens), x.tokens ? pct((x.night.tokens / x.tokens) * 100) + " Night Shift" : "", "Pieces of text Claude read and wrote. Most are Claude rereading the conversation, which costs far less than new text."))
      .child(tile("rp-t-done", "Tasks finished", String(x.finished), x.done + " teams, " + x.nights.kept + " nights", "Tasks teams finished on their board, and Night Shift tasks you kept. Conversations without a team have no tasks to count."))
      .child(tile("rp-t-cost", "Pay-per-use price", money(x.cost), "not your bill", NOT_BILL));
  }
  nights(t, d, x, text) {
    const g = x.nights, c = this.hues(t), el = v_flex().flex_none().gap(8).child(this.head(t, "Was Night Shift worth it?")).child(div().id("rp-verdict").child(text(verdict(g), t.foreground, 13)));
    const all = g.use.kept.tokens + g.use.waiting.tokens + g.use.lost.tokens, parts = [["kept", "Kept", c.kept], ["waiting", "Waiting for your choice", t.dim], ["lost", "Parked or not kept", c.lost]].filter(([k]) => g.use[k].tokens > 0);
    if (all > 0) el.child(h_flex().h(10).gap(2).children(parts.map(([k, , c]) => div().h(10).rounded(3).bg(c).flex_basis(0).flex_grow(Math.max(0.02, g.use[k].tokens / all)))))
      .child(h_flex().gap(16).flex_wrap().children(parts.map(([k, name, c]) => this.key(t, c, name + ": " + tok(g.use[k].tokens) + " tokens, " + pct((g.use[k].tokens / all) * 100)))));
    if (g.parked) el.child(text(some(g.parked, "task was", "tasks were") + " parked: not finished, or waiting for an answer from you.", t.dim, 12));
    const show = this.every ? x.shifts : x.shifts.slice(0, 5);
    el.children(show.map((s, i) => h_flex().id("rp-s" + i).flex_none().gap(10).items_center().px(10).py(6).rounded(7).border(1).border_color(t.border).cursor_pointer().hover((h) => h.bg(t.hover)).tooltip("Opens this shift's Morning Briefing.")
      .on_click(() => { closeOverlay(this.p.overlay); openNight({ dir: s.dir }); })
      .child(div().flex_none().w(56).text_size(12.5).text_color(t.muted).child(day(s.at))).child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(d.names[s.project] ?? ""))
      .child(div().flex_none().text_size(12).text_color(t.dim).child([s.ended ? spell((s.ended - s.at) / 60000) : null, s.known ? tok(s.tokens) + " tokens" : "use not known"].filter(Boolean).join(" · ")))
      .child(div().flex_none().w(150).text_size(12).text_color(s.state === "waiting" ? t.accent : t.muted).child(result(s.state) + (s.kept || s.waiting ? ", " + some(s.kept || s.waiting, "task") : "")))));
    if (x.shifts.length > 5) el.child(h_flex().child(btn(t, "rp-every", this.every ? "Show fewer" : "Show all " + x.shifts.length, (_e, cx) => { this.every = !this.every; cx.notify(); }).tooltip("The shifts in the chosen time.")));
    return el;
  }
  projects(t, d, x, text) {
    const now = this.sel === d.weeks.length - 1, el = v_flex().flex_none().gap(8).child(this.head(t, "Projects"));
    if (!x.projects.length) return el.child(text("No use in this time."));
    if (now) el.child(text(x.used == null ? "Budgets can be checked once Chatdeck knows how much of your weekly limit is used." : "A project's part of your weekly limit is at most what it says here: Claude counts the app and other computers in the same limit, and Chatdeck can't tell those apart.", t.dim, 12));
    return el.children(x.projects.map((p, i) => this.project(t, d, p, i, now, text)));
  }
  project(t, d, p, i, now, text) {
    const b = d.budgets[p.key] ?? null, editing = this.edit === p.key, full = b && p.share != null ? (p.share / b) * 100 : null, over = full != null && full > 100, color = over ? t.blocked : full >= 80 ? t.working : t.accent;
    const did = [p.done && some(p.done, "team task") + " finished" + (p.back ? " (" + p.back + " sent back first)" : ""), p.kept && some(p.kept, "night task") + " kept", p.lost && p.lost + " not kept", p.waiting && p.waiting + " waiting"].filter(Boolean).join(", ");
    const row = v_flex().id("rp-p" + i).tooltip("At pay-per-use prices: " + money(p.cost) + ". " + NOT_BILL).flex_none().gap(5).px(12).py(10).rounded(9).border(1).border_color(over ? t.blocked : t.border)
      .child(h_flex().gap(10).items_center().child(div().flex_1().min_w(0).truncate().text_size(13.5).font_semibold().text_color(t.foreground).child(p.name)).child(div().flex_none().font_family(mono).text_size(12.5).text_color(t.foreground).child(pct(p.part) + " of the use")))
      .child(text(tok(p.tokens) + " tokens · by day " + tok(p.day.tokens) + " · Night Shift " + tok(p.night.tokens) + (did ? " · " + did : ""), t.muted, 12));
    if (!now) return row;
    const say = p.share == null ? null : "At most about " + pct(p.share) + " of your weekly limit" + (b ? over ? ". It may be over its budget of " + b + "%." : " of the " + b + "% you set." : ".");
    if (b && p.share != null) row.child(div().w_full().h(6).rounded(3).bg(t.border).child(h_flex().w_full().h(6).child(div().h(6).rounded(3).bg(color).flex_basis(0).flex_grow(Math.max(0.01, Math.min(1, full / 100)))).child(div().flex_basis(0).flex_grow(Math.max(0.0001, 1 - Math.min(1, full / 100))))));
    if (!editing) return row.child(h_flex().gap(10).items_center().child(div().flex_1().min_w(0).child(text(say ?? (b ? "Budget: " + b + "% of the weekly limit." : ""), over ? t.blocked : t.dim, 12)))
      .child(btn(t, "rp-b" + i, b ? "Change budget" : "Set a budget", (_e, cx) => { this.edit = p.key; this.msg = null; this.inp.set_value(b ? String(b) : ""); cx.notify(); }).tooltip("How much of your weekly limit this project may use. It warns you here; it doesn't stop anything.")));
    return row.child(text("How much of your weekly limit may this project use? It warns you here; it doesn't stop anything.", t.dim, 12))
      .child(h_flex().gap(8).items_center().child(fieldBox(t, Input.new(this.inp), 120)).child(text("%")).child(btn(t, "rp-save", "Save", (_e, cx) => this.save(cx, p.key), "primary").tooltip("Saves this budget."))
        .when(Boolean(b), (e) => e.child(btn(t, "rp-none", "No budget", (_e, cx) => this.save(cx, p.key, true)).tooltip("Takes the budget away."))).child(btn(t, "rp-cancel", "Cancel", (_e, cx) => { this.edit = null; this.msg = null; cx.notify(); }).tooltip("Leaves the budget as it was.")))
      .when(Boolean(this.msg), (e) => e.child(text(this.msg ?? "", t.blocked, 12)));
  }
}
