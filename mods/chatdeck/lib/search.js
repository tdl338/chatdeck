// Search every conversation (Claude Code session logs), from the bar at the top.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, ScrollHandle, TextView } from "gpui-base";
import { theme, props, closeOverlay, exec, spaces, agents, terminals, run, checking } from "herdr";
import { BIN, bridge, openConvo, ICON, mono, when, S, hiddenNow, wakeItem } from "./common.js";
import { norm as hiddenOf, pastHidden } from "./hiding.js";

// Text as Markdown source that renders as itself, so the match can be highlighted inside it.
const esc = (s) => s.replace(/[\\`*_{}\[\]()#+\-.!|<>~]/g, "\\$&");

export class Search extends View {
  init(_p, cx) {
    this.p = props() ?? {};
    this.q = "";
    this.space = "all";
    this.days = 0;
    this.hits = [];
    this.sel = 0;
    this.scroll = ScrollHandle.new();
    this.busy = false;
    this.searched = null;
    this.input = InputState.new({ placeholder: "Search every conversation…" });
    this.input.on("change", (_e, cx) => { this.q = this.input.value(); this.goFirst = false; this.schedule(cx); });
    this.input.on("submit", (_e, cx) => {
      // The list still belongs to an earlier text: search first, then open the best result of this one.
      if (this.q.trim() !== (this.shownQ ?? "") || (this.err && !this.busy)) { this.goFirst = true; this.seq = (this.seq || 0) + 1; this.run(cx); return; }
      if (this.busy) { this.goFirst = true; return; }
      const h = this.hits[this.sel] ?? this.hits[0]; if (h) this.go(h);
    });
    if (checking()) return;
    this.input.focus();
    cx.timer.after(150, () => this.input.focus());
  }
  schedule(cx) {
    const mine = (this.seq = (this.seq || 0) + 1);
    cx.timer.after(300, (cx) => { if (mine === this.seq) this.run(cx); });
  }
  run(cx) {
    const q = this.q.trim();
    if (q.length < 2) { this.runSeq = (this.runSeq || 0) + 1; this.busy = false; this.goFirst = false; this.shownQ = q; this.err = null; this.hits = []; this.sel = 0; cx.notify(); return; }
    this.busy = true; cx.notify();
    const mine = (this.runSeq = (this.runSeq || 0) + 1);
    const sp = spaces().find((s) => s.id === this.space);
    if (!sp?.folder) this.space = "all"; // the picked space is gone, or has no folder to look in
    const args = [BIN() + "/search.mjs", q, "--limit", "60"];
    if (this.days) args.push("--days", String(this.days));
    if (sp?.folder) args.push("--cwd", sp.folder);
    cx.spawn(async (cx) => {
      let hits = [], searched = null, err = null;
      try { const x = await exec("node", args, { timeout: 60000 }); try { const r = JSON.parse(x.stdout); hits = r.hits ?? []; searched = r.searched; } catch { err = String(x.stderr || "").trim().split("\n")[0].slice(0, 160) || "it gave no answer"; } } catch (e) { err = String(e?.message ?? e).slice(0, 160); }
      if (mine !== this.runSeq) return; // a newer search is on its way
      this.hits = hits; this.err = err; this.shownQ = q; this.sel = 0; this.searched = searched; this.busy = false; cx.notify();
      if (this.goFirst) { this.goFirst = false; if (hits[0]) this.go(hits[0]); }
    });
  }
  async go(h) {
    closeOverlay(this.p.overlay);
    // Running already: go there. A team member has no tab, so it is among the terminals only; starting its conversation again would put two sessions on one log.
    for (const a of new Set([...agents().map((x) => x.address), ...terminals().filter((x) => x.state === "live" && x.labels?.team).map((x) => x.address)])) {
      const b = await bridge(a);
      if (b?.session_id === h.session) { openConvo(a); return; }
    }
    const sp = this.spaceOf(h);
    wakeItem({ session: h.session, space: sp?.id });
    if (sp) run("tab.new", { space: sp.id, folder: h.cwd || undefined, name: h.title || "Resumed", argv: ["claude", "--resume", h.session] });
    else run("space.new", { folder: h.cwd, name: h.title || undefined, argv: ["claude", "--resume", h.session] });
  }
  // The space an ended conversation is resumed in: the one whose folder it ran in.
  // The space whose folder holds it, the innermost one (not one whose folder only begins with the same letters).
  spaceOf(h) {
    const norm = (s) => (s || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    return spaces().filter((s) => s.folder && (norm(h.cwd) + "/").startsWith(norm(s.folder) + "/")).sort((a, b) => norm(b.folder).length - norm(a.folder).length)[0];
  }
  // Left out of the sidebar, itself or with its space (the space it was listed in, else its folder's).
  isHidden(h) {
    const hid = hiddenNow();
    return pastHidden(hid, h.session) || Boolean(hiddenOf(hid).spaces[S("sessSpace", {})[h.session]?.space ?? this.spaceOf(h)?.id]);
  }
  // Up and Down move through the results (the typing stays in the box); Enter opens the marked one.
  move(d, cx) {
    if (!this.hits.length) return;
    this.sel = Math.max(0, Math.min(this.hits.length - 1, this.sel + d));
    this.scroll.scroll_to_item(this.sel);
    cx.notify();
  }
  // One result's text with the match highlighted.
  hitText(t, h, i) {
    const pre = h.who === "you" ? "you: " : "agent: ";
    const q = (this.shownQ || "").toLowerCase().replace(/\*\*|`/g, "");
    const at = q ? h.text.toLowerCase().indexOf(q) : -1;
    if (at < 0) return TextView.markdown("ht-" + i, esc(pre + h.text));
    const a = esc(pre + h.text.slice(0, at)), m = esc(h.text.slice(at, at + q.length));
    return TextView.markdown("ht-" + i, a + m + esc(h.text.slice(at + q.length))).highlight_range(a.length, a.length + m.length, t.accent + "66");
  }
  render() {
    const t = theme();
    const chip = (id, label, on, f) => div().id(id).h(26).px(10).rounded_full().border(1).border_color(on ? t.accent : t.border).bg(on ? t.raised : "#00000000").text_size(12).text_color(t.foreground).flex().items_center().cursor_pointer().on_click(f).child(label);
    const sp = spaces();
    return v_flex().id("search").size_full().rounded(14).border(1).border_color(t.border).bg(t.popover ?? t.surface).shadow_lg().overflow_hidden()
      .on_key_down((ev, cx) => { if (ev.key === "down") this.move(1, cx); else if (ev.key === "up") this.move(-1, cx); else if (ev.key === "pagedown") this.move(5, cx); else if (ev.key === "pageup") this.move(-5, cx); })
      .child(h_flex().px(14).py(12).gap(10).items_center().border_b(1).border_color(t.border)
        .child(svg(ICON("search")).size(15).text_color(t.dim)).child(div().flex_1().text_size(15).child(Input.new(this.input)))
        .child(div().font_family(mono).text_size(11).text_color(t.dim).child(this.busy ? "searching…" : "esc")))
      .child(h_flex().flex_wrap().px(14).py(10).gap(6).items_center().border_b(1).border_color(t.border)
        .child(div().text_size(11.5).text_color(t.dim).child("Space"))
        .child(chip("s-all", "All", this.space === "all", (_e, cx) => { this.space = "all"; this.run(cx); }))
        .children(sp.filter((s) => s.folder).map((s) => chip("s-" + s.id, s.name, this.space === s.id, (_e, cx) => { this.space = s.id; this.run(cx); })))
        .child(div().w(1).h(16).mx(4).bg(t.border)).child(div().text_size(11.5).text_color(t.dim).child("When"))
        .children([[0, "Any time"], [1, "Today"], [7, "This week"]].map(([d, l]) => chip("d-" + d, l, this.days === d, (_e, cx) => { this.days = d; this.run(cx); }))))
      .child(v_flex().id("hits").flex_1().min_h(0).overflow_y_scroll().track_scroll(this.scroll).p(6)
        .children(this.hits.map((h, i) => v_flex().id("h-" + i).flex_none().py(10).px(12).gap(4).rounded(9).cursor_pointer().when(i === this.sel, (x) => x.bg(t.raised)).hover((x) => x.bg(t.hover)).on_click(() => this.go(h))
          .child(h_flex().gap(8).items_center().text_size(12)
            .child(div().flex_shrink_1().min_w(0).font_semibold().text_color(t.foreground).truncate().child(h.title || "Untitled conversation"))
            .child(div().flex_shrink_1().min_w(0).text_color(t.dim).truncate().child((h.cwd || "").replace(/\\/g, "/").split("/").slice(-1)[0]))
            .when(this.isHidden(h), (e) => e.child(div().flex_none().text_color(t.dim).child("hidden")))
            .child(div().flex_1())
            .child(div().flex_none().font_family(mono).text_size(11).text_color(t.dim).child(h.ts ? when(h.ts) : "")))
          .child(div().w_full().min_w(0).overflow_hidden().text_size(13).line_height(1.45).text_color(t.muted).child(this.hitText(t, h, i)))))
        .when(!this.hits.length, (e) => e.child(div().p(16).text_size(13).text_color(this.err && !this.busy ? t.blocked : t.dim).child(this.err && !this.busy ? "The search didn't work: " + this.err + ". Press Enter to try again." : this.q.trim().length < 2 ? "Type at least two letters." : this.busy ? "Searching…" : "No messages match. Try another word, or widen the filters."))))
      .child(h_flex().px(14).py(8).border_t(1).border_color(t.border).text_size(11.5).text_color(t.dim)
        .child(this.hits.length + (this.hits.length === 1 ? " message" : " messages")).child(div().flex_1())
        .child(div().truncate().child(this.hits.length ? "↑↓ to move · Enter opens it (live, or resumed if it ended)" : "Opens the live conversation, or resumes an ended one")));
  }
}
