// The Developer modal (sidebar, above Settings, developer mode only): what Chatdeck handles and what it met and did not, self-heal, Jev, stats,
// the gate, the system. A popup part ("dev"): sections on the left, the chosen one on the right. Every section is read once when it is first shown
// (bin/devinfo.mjs prints it as JSON) and again on Refresh, never while drawing. Read-only, except what already has a command: self-heal's
// dismiss / reopen / pause / resume / now / doctor / set, and developer mode itself. Nothing is sent anywhere.
import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { theme, props, closeOverlay, exec, openOverlay, checking } from "herdr";
import { BIN, mono, btn, ago, openPath } from "./common.js";
import { toolList } from "./tools.js";

const SECTIONS = [["handled", "Handled things"], ["unhandled", "Unhandled"], ["heal", "Self-heal"], ["jev", "Jev"], ["stats", "Stats"], ["gate", "Gate and decisions"], ["system", "System"]];
const TEAM = "chatdeck"; // the team whose Jev picks, stats and decisions are shown
export const openDev = () => openOverlay({ mod: "chatdeck", props: { part: "dev" }, kind: "popup", at: "top", offset: 40, width: 920, height: 640, frame: "none" });

const fmtT = (iso) => (iso ? ago(Date.parse(iso)) : "-");
const span = (s) => (s == null ? "-" : s >= 86400 ? Math.floor(s / 86400) + "d " + Math.floor((s % 86400) / 3600) + "h" : s >= 3600 ? Math.floor(s / 3600) + "h " + Math.floor((s % 3600) / 60) + "m" : Math.floor(s / 60) + "m " + (s % 60) + "s");
const kv = (o) => Object.entries(o || {}).map(([k, v]) => k + " " + v).join(", ") || "none";

export class Dev extends View {
  init(_p, cx) {
    this.p = props() ?? {};
    this.sec = "handled"; this.data = {}; this.busy = {}; this.msg = ""; this.filter = ""; this.out = "";
    this.input = InputState.new({ placeholder: "Filter…" });
    this.input.on("change", (_e, cx) => { this.filter = this.input.value().trim().toLowerCase(); cx.notify(); });
    if (checking()) return;
    this.load("handled", cx);
    this.input.focus();
    cx.timer.after(150, () => this.input.focus());
  }
  // One section, once: the command prints JSON (an {error} when developer mode is off). Not called from render.
  load(sec, cx) {
    this.busy[sec] = true; const mark = this.changed?.[sec]; cx.notify();
    cx.spawn(async (cx) => {
      let r;
      try { const x = await exec("node", [BIN() + "/devinfo.mjs", sec, "--team", TEAM], { timeout: 90000 }); r = JSON.parse(x.stdout || "null") ?? { error: "no answer" }; } catch (e) { r = { error: "could not read it" }; }
      // Something was changed here since this read began: another read follows it, and this one is old.
      if ((this.changed?.[sec] ?? undefined) !== mark && this.data[sec]) return;
      this.data[sec] = r; this.busy[sec] = false; cx.notify();
    });
  }
  pick(sec, cx) { this.sec = sec; this.msg = ""; if (!this.data[sec] && !this.busy[sec]) this.load(sec, cx); else cx.notify(); }
  // A heal.mjs command (dismiss, reopen, pause, resume, now, doctor, set), then the section is read again.
  heal(args, cx, show = false) {
    this.msg = "…"; cx.notify();
    const sec = this.sec, mark = ((this.changed ||= {})[sec] = (this.changed[sec] || 0) + 1), before = this.last;
    // One after the other: two at once could end in the wrong order, and the older number would stand.
    this.last = new Promise((done) => cx.spawn(async (cx) => {
      await before;
      try { const x = await exec("node", [BIN() + "/heal.mjs", ...args], { timeout: 120000 }); const t = ((x.stdout || "") + (x.stderr || "")).trim(); this.msg = show ? "" : t.split("\n")[0].slice(0, 160); this.out = show ? t : ""; } catch { this.msg = "That did not run."; }
      done();
      if (this.changed[sec] === mark) this.load(sec, cx); else cx.notify();
    }));
  }
  close() { closeOverlay(this.p.overlay); }

  // ---- small pieces
  head(t, text) { return div().text_size(12).font_semibold().text_color(t.muted).mt(6).child(text); }
  line(t, a, b, tone) { return h_flex().gap(10).min_h(20).items_start().child(div().w(150).flex_none().text_size(12).text_color(t.dim).child(a)).child(div().flex_1().min_w(0).text_size(12).text_color(tone || t.foreground).child(String(b ?? "-"))); }
  row(t, id, cells, widths, tone) { return h_flex().id(id).min_h(24).px(8).gap(8).items_center().rounded(6).hover((h) => h.bg(t.hover)).children(cells.map((c, i) => div().w(widths[i]).flex_none().truncate().text_size(11.5).font_family(mono).text_color(i === 0 ? t.dim : tone || t.foreground).child(String(c ?? "-")))); }
  note(t, text) { return div().text_size(11.5).line_height(1.45).text_color(t.dim).child(text); }

  // ---- the sections
  handled(t, d) {
    const f = this.filter, rows = d.rows.filter((r) => !f || (r.type + " " + r.key + " " + (r.added || "")).toLowerCase().includes(f));
    return [
      h_flex().gap(8).items_center().child(div().w(240).child(Input.new(this.input))).child(div().text_size(11.5).text_color(t.dim).child(rows.length + " of " + d.rows.length)),
      this.note(t, d.note),
      this.row(t, "h-head", ["type", "name", "added", "seen", "last seen"], [60, 210, 140, 50, 110], t.dim),
      ...rows.map((r, i) => this.row(t, "h" + i, [r.type, r.key, r.added || "unknown", r.seen || "", r.last ? fmtT(r.last) : ""], [60, 210, 140, 50, 110])),
    ];
  }
  unhandled(t, d) {
    if (!d.rows.length) return [this.note(t, "Nothing unrecognised or unhandled has been logged.")];
    return [
      this.note(t, d.file),
      ...d.rows.flatMap((r, i) => [h_flex().id("u" + i).min_h(28).px(8).gap(8).items_center().rounded(6).hover((h) => h.bg(t.hover))
        .child(div().w(120).flex_none().truncate().text_size(11.5).text_color(t.dim).child(r.kind))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_family(mono).text_color(t.foreground).child(r.key))
        .child(div().w(34).flex_none().text_size(11.5).text_color(t.dim).child("x" + r.count))
        .child(div().w(70).flex_none().text_size(11.5).text_color(t.dim).child(fmtT(r.last)))
        .child(div().w(100).flex_none().truncate().text_size(11.5).text_color(r.status === "open" ? t.blocked : t.dim).child(r.status + (r.handled_in ? " " + r.handled_in : "")))
        .child(r.status === "open" || r.status === "new" ? btn(t, "ud" + i, "Dismiss", (_e, cx) => this.heal(["dismiss", r.id], cx)) : r.status === "healing" ? div().w(64) : btn(t, "ur" + i, "Reopen", (_e, cx) => this.heal(["reopen", r.id], cx)))]),
    ];
  }
  healSec(t, d) {
    const c = d.config, bump = (k, by) => btn(t, "hs-" + k + by, by > 0 ? "+" : "-", (_e, cx) => { c[k] = Math.max(0, c[k] + by); this.heal(["set", k + "=" + c[k]], cx); }); // changed here at once, so the next click counts from it
    return [
      this.line(t, "Auto-heal", d.auto ? "on" : "paused", d.auto ? undefined : t.blocked),
      this.line(t, "Repository", d.repo || "not found", d.repo ? undefined : t.blocked), this.line(t, "Base branch", (d.base || "-") + (d.base_ok ? "" : " (cannot be used)")),
      this.line(t, "Status", d.status.chip || d.status.mode_line || "-"), this.line(t, "Running now", d.status.running === null ? "nothing" : d.status.running), this.line(t, "Open fix sessions", d.status.live_sessions),
      this.line(t, "Started in 24 h", d.status.runs_24h + " of " + d.status.max_per_day), this.line(t, "Items", kv(d.items)),
      h_flex().gap(8).items_center().child(div().w(150).flex_none().text_size(12).text_color(t.dim).child("Fixes per day")).child(bump("max_per_day", -1)).child(div().text_size(12).text_color(t.foreground).child(String(c.max_per_day))).child(bump("max_per_day", 1)),
      ...["max_live", "min_count", "batch_size", "model", "effort", "min_free_pct"].map((k) => this.line(t, k, c[k])),
      h_flex().gap(8).mt(4)
        .child(btn(t, "hs-now", "Fix next now", (_e, cx) => this.heal(["now"], cx), "primary"))
        .child(btn(t, "hs-pause", d.auto ? "Pause" : "Resume", (_e, cx) => this.heal([d.auto ? "pause" : "resume"], cx)))
        .child(btn(t, "hs-doctor", "Doctor", (_e, cx) => this.heal(["doctor"], cx, true))),
      ...(this.out ? [div().p(10).rounded(8).bg(t.background).border(1).border_color(t.border).text_size(11.5).font_family(mono).text_color(t.muted).child(this.out)] : []),
      this.line(t, "LOW tier merges", c.tier_merge ? "into heal/auto (local only)" : "off"), this.line(t, "LOW tier installs", c.tier_install ? "on (team install-dev)" : "off (team heal set tier_install=on)"),
      this.head(t, "Branches (" + d.branches.length + ", tier first: LOW, MEDIUM, HIGH)"),
      ...(d.branches.length ? d.branches.map((b, i) => this.row(t, "hb" + i, [b.value, b.tier || "-", b.name, b.detail], [90, 60, 240, 230])) : [this.note(t, "No heal branches.")]),
      this.head(t, "Runs (" + d.runs_total + ")"),
      ...(d.runs.length ? d.runs.map((r, i) => this.row(t, "hr" + i, [r.state, r.branch, r.tests || "", r.key || ""], [60, 290, 70, 200])) : [this.note(t, "No fix sessions yet.")]),
    ];
  }
  jev(t, d) {
    const S = d.stats;
    return [
      this.line(t, "Jev", d.on ? "on" : "off" + (d.off_by_env ? " (CHATDECK_JEV)" : !d.key_present ? " (no key)" : "")), this.line(t, "Key (in Herdr's environment)", d.key_present ? "present" : "missing"),
      this.line(t, "Team", d.team), this.line(t, "Picks", S.picks + ": " + S.started + " started, " + S.reused + " reused"),
      this.line(t, "By model", kv(S.by_model)), this.line(t, "By effort", kv(S.by_effort)),
      ...(d.warnings || []).map((w) => this.line(t, "Warning", w, t.blocked)),
      this.line(t, "Fell back to default", S.fallbacks + " of " + S.jev_picks + (d.fallback_rate == null ? "" : " (" + d.fallback_rate + "%)") + ", low confidence " + S.low_confidence),
      this.head(t, "Last picks"),
      ...(d.last.length ? d.last.map((e, i) => this.row(t, "jl" + i, [fmtT(e.t), (e.member || "") + " " + (e.model || "") + "/" + (e.effort || ""), e.by || "", e.why], [60, 230, 60, 340])) : [this.note(t, "None yet.")]),
    ];
  }
  statsSec(t, d) {
    const w = d.window, keys = Object.keys(w).filter((k) => !["from", "to"].includes(k));
    return [this.line(t, "Team", d.team), this.line(t, "Week", w.label || "-"), this.line(t, "Lead model", d.lead_model || "-"), ...keys.filter((k) => k !== "label").map((k) => this.line(t, k, typeof w[k] === "number" ? Math.round(w[k] * 100) / 100 : w[k])), this.note(t, d.note)];
  }
  gate(t, d) {
    return [
      this.note(t, "Fixed rules, checked on every tool call of every member (bin/gaterules.mjs). Team " + d.team + "."),
      ...d.kinds.map((k) => this.line(t, k.kind, k.state, k.state === "allowed" ? t.blocked : undefined)),
      this.head(t, "Decisions (newest first)"),
      ...(d.decisions.length ? d.decisions.map((e, i) => this.row(t, "gd" + i, [e.id, e.text, fmtT(e.at)], [40, 480, 90])) : [this.note(t, "None recorded.")]),
      ...this.approvals(t, d.approvals),
    ];
  }
  approvals(t, a) {
    if (!a) return [];
    const head = this.head(t, "Approvals, last " + a.days + " days (team stats approvals)");
    if (!a.prompts && !Object.keys(a.gate || {}).length) return [head, this.note(t, "Nothing recorded yet: permission prompts shown in a chat card and the gate's rule hits are logged from now on.")];
    return [head,
      this.line(t, "Prompts", a.prompts + (a.per_task != null ? " (" + a.per_task + " per task)" : "") + ", " + a.by_person + " answered by the person" + (a.elsewhere ? ", " + a.elsewhere + " in the terminal" : "")),
      this.line(t, "Approved", a.approval_rate_pct == null ? "-" : a.approval_rate_pct + "%"), this.line(t, "Median wait", a.median_wait_s == null ? "-" : a.median_wait_s + " s"),
      ...(Object.keys(a.gate || {}).length ? [this.line(t, "Gate outcomes", kv(Object.fromEntries(Object.entries(a.gate).map(([k, n]) => [k, n]))))] : []),
      this.line(t, "Candidates", a.candidates.length ? a.candidates.map((c) => c.cls + " (" + c.approved + ")").join(", ") : "none yet (5+ approvals, never denied)"),
      this.line(t, "Ever denied", a.ever_denied.length ? a.ever_denied.map((c) => c.cls + " (" + c.denied + ")").join(", ") : "none"),
      this.note(t, a.note)];
  }
  system(t, d, cx) {
    const path = (p, i) => h_flex().id("sp" + i).gap(8).items_center().min_h(26)
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_family(mono).text_color(p.exists === false ? t.dim : t.foreground).child(p.path))
      .child(btn(t, "sr" + i, "Reveal", () => openPath(p.path, true)))
      .child(btn(t, "sc" + i, "Copy", (_e, cx2) => { cx2.write_to_clipboard(p.path); this.msg = "Copied."; cx2.notify(); }));
    const h = d.helper, m = d.memguard, tools = toolList();
    return [
      this.line(t, "Chatdeck", d.version), this.line(t, "Install", d.install), this.line(t, "Data", d.data), this.line(t, "Node", d.node),
      this.line(t, "Developer mode", "on"),
      this.head(t, "Helper"),
      this.line(t, "Process", h ? "pid " + h.pid + (h.alive ? ", running" : ", not running") : "none"), this.line(t, "Uptime", h ? span(h.uptime_s) : "-"),
      ...(d.helper_stats ? [...Object.entries(d.helper_stats.jobs).map(([k, v]) => this.line(t, "job " + k, v.n + " runs, " + v.failed + " failed, " + v.ms + " ms total, max " + v.maxMs + " ms")), ...Object.entries(d.helper_stats.hooks).map(([k, v]) => this.line(t, "hook " + k, v.n + " calls, " + v.failed + " failed"))] : []),
      this.head(t, "Tools"),
      ...(tools.length ? tools.map((v) => this.line(t, v.id, v.state + (v.chip ? ": " + v.chip.label + " " + v.chip.value : ""))) : [this.note(t, "None are installed here.")]),
      this.head(t, "Memory guard"),
      ...(m ? [this.line(t, "Free", m.level + "% of " + m.total_gb + " GB" + (m.dry_run ? " (dry run)" : "")), this.line(t, "Stopped so far", m.kills), this.line(t, "Last reading", m.age_s == null ? "-" : m.age_s + " s ago")] : [this.note(t, "No reading.")]),
      this.head(t, "Team folders"), ...d.teams.map((x, i) => path({ path: x.path, exists: true }, "t" + i)),
      this.head(t, "Log files"), ...d.logs.map((x, i) => path(x, "l" + i)),
    ];
  }

  body(t, cx) {
    const d = this.data[this.sec];
    if (!d) return [this.note(t, this.busy[this.sec] ? "Reading…" : "")];
    if (d.error) return [div().text_size(12.5).text_color(t.blocked).child(d.error)];
    const f = { handled: () => this.handled(t, d), unhandled: () => this.unhandled(t, d), heal: () => this.healSec(t, d), jev: () => this.jev(t, d), stats: () => this.statsSec(t, d), gate: () => this.gate(t, d), system: () => this.system(t, d, cx) }[this.sec];
    return f();
  }
  render(_w, cx) {
    const t = theme();
    const side = v_flex().w(190).flex_none().h_full().p(8).gap(2)
      .child(div().px(8).py(8).text_size(14).font_semibold().text_color(t.foreground).child("Developer"))
      .children(SECTIONS.map(([id, label]) => div().id("ds-" + id).h(30).px(10).rounded(7).flex().items_center().text_size(12.5).cursor_pointer()
        .bg(this.sec === id ? t.raised : "#00000000").text_color(this.sec === id ? t.foreground : t.muted).hover((h) => h.bg(t.hover))
        .on_mouse_down("left", (_e, c) => c.stop_propagation()).on_click((_e, c) => { c.stop_propagation(); this.pick(id, c); }).child(label)));
    const title = (SECTIONS.find((s) => s[0] === this.sec) || [])[1];
    const main = v_flex().flex_1().min_w(0).h_full()
      .child(h_flex().flex_none().h(48).px(16).gap(10).items_center().border_b(1).border_color(t.border)
        .child(div().text_size(14).font_semibold().text_color(t.foreground).child(title))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(this.busy[this.sec] ? "Reading…" : this.msg))
        .child(btn(t, "dev-refresh", "Refresh", (_e, c) => { this.msg = ""; this.load(this.sec, c); }))
        .child(btn(t, "dev-close", "Close", () => this.close())))
      .child(v_flex().id("dev-body").flex_1().min_h(0).overflow_y_scroll().p(16).gap(6)
        .on_mouse_down("left", (_e, c) => c.stop_propagation()).on_click((_e, c) => c.stop_propagation())
        .children(this.body(t, cx)));
    return h_flex().id("dev").size_full().rounded(14).border(1).border_color(t.border).bg(t.popover ?? t.surface).shadow_lg().overflow_hidden()
      .on_key_down((ev) => { if (ev.key === "escape") this.close(); })
      .child(side).child(div().flex_none().w(1).h_full().bg(t.border)).child(main);
  }
}
