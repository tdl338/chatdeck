// Clean up: archives several old ended conversations at once (specs/hide-and-clean-up.md). The sidebar hands over the list
// when it opens this (never a running, archived or hidden one); nothing is archived until the button is pressed, and Undo takes back that batch.
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, props, closeOverlay, openOverlay } from "herdr";
import { S, setS, btn, ago } from "./common.js";
import { tickBox } from "./parts.js";
import { AGES, cleanable, setArchived } from "./hiding.js";

export const openCleanup = (items, space = null) => openOverlay({ mod: "chatdeck", props: { part: "cleanup", items: items ?? [], space }, kind: "popup", at: "top", offset: 40, width: 520, height: 520 });

export class Cleanup extends View {
  init() {
    this.p = props() ?? {};
    this.days = 7;
    this.off = new Set(); // the ones unticked, kept when the age changes
    this.done = null; // the sessions archived by the button, for Undo
  }
  list() { return cleanable(this.p.items ?? [], { space: this.p.space ?? null, days: this.days }); }
  picked() { return this.list().filter((it) => !this.off.has(it.session)); }
  archive() {
    const ids = this.picked().map((it) => it.session);
    if (!ids.length) return;
    setS("archived", setArchived(S("archived", {}), ids, true));
    this.done = ids;
  }
  undo() {
    setS("archived", setArchived(S("archived", {}), this.done ?? [], false));
    this.done = null;
  }
  render() {
    const t = theme();
    const close = () => closeOverlay(this.p.overlay);
    const count = (n) => n + (n === 1 ? " conversation" : " conversations");
    const box = v_flex().id("cleanup").size_full().bg(t.popover ?? t.surface);
    const note = (text) => div().flex_1().p(16).text_size(13).line_height(1.45).text_color(t.muted).child(text);
    const foot = () => h_flex().flex_none().px(14).py(10).gap(8).items_center().justify_end().border_t(1).border_color(t.border);
    if (this.done) return box.child(note("Archived " + count(this.done.length) + ". You'll find them under Archived in their space."))
      .child(foot().child(btn(t, "cl-undo", "Undo", (_e, cx) => { this.undo(); cx.notify(); })).child(btn(t, "cl-close", "Done", close, "primary")));
    const list = this.list(), n = this.picked().length;
    const groups = new Map();
    for (const it of list) { if (!groups.has(it.space)) groups.set(it.space, []); groups.get(it.space).push(it); }
    const chip = (d) => div().id("cl-" + d).h(26).px(10).rounded_full().border(1).border_color(this.days === d ? t.accent : t.border).bg(this.days === d ? t.raised : "#00000000")
      .text_size(12).text_color(t.foreground).flex().items_center().cursor_pointer().on_click((_e, cx) => { this.days = d; cx.notify(); }).child(d === 1 ? "1 day" : d + " days");
    const row = (it) => {
      const on = !this.off.has(it.session);
      return h_flex().id("cl-row-" + it.session).flex_none().h(32).px(14).gap(10).items_center().cursor_pointer().hover((h) => h.bg(t.hover))
        .on_click((_e, cx) => { if (on) this.off.add(it.session); else this.off.delete(it.session); cx.notify(); })
        .child(tickBox(t, on))
        .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(on ? t.foreground : t.dim).child(it.name || "Untitled conversation"))
        .child(div().flex_none().text_size(11).font_family("JetBrains Mono").text_color(t.dim).child(ago(it.mtime)));
    };
    return box
      .child(v_flex().flex_none().px(14).pt(14).pb(10).gap(10).border_b(1).border_color(t.border)
        .child(div().text_size(14).font_semibold().text_color(t.foreground).child("Clean up"))
        .child(div().text_size(12.5).line_height(1.45).text_color(t.muted).child("Archives ended conversations. Nothing is deleted, and you can resume them later."))
        .child(h_flex().gap(6).items_center().child(div().text_size(12).text_color(t.dim).child("Untouched for")).children(AGES.map(chip))))
      .child(!list.length ? note("No ended conversations untouched for " + (this.days === 1 ? "a day" : this.days + " days") + " or more.")
        : v_flex().id("cl-list").flex_1().min_h(0).py(6).overflow_y_scroll().children([...groups.values()].map((g) => v_flex().flex_none()
          .child(div().px(14).pt(8).pb(2).text_size(11.5).font_semibold().text_color(t.dim).child(g[0].spaceName || "Space")).children(g.map(row)))))
      .child(foot().child(btn(t, "cl-cancel", "Cancel", close))
        .child(n ? btn(t, "cl-go", "Archive " + n, (_e, cx) => { this.archive(); cx.notify(); }, "primary")
          : div().id("cl-none").h(28).px(11).rounded(7).flex().items_center().text_size(12.5).text_color(t.dim).border(1).border_color(t.border).child("Archive")));
  }
}
