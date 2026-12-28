// The pieces Chatdeck's windows are made of, so they look and behave alike. They only draw.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { btn as plain, mono } from "./common.js";

/** A line or paragraph; small: a side note. */
export const say = (t, x, color, size = 13) => div().text_size(size).line_height(1.5).text_color(color ?? t.muted).child(x);
export const small = (t, x, color) => say(t, x, color ?? t.dim, 12);
export const heading = (t, x) => div().text_size(13.5).font_semibold().text_color(t.foreground).child(x);
/** A field with its name above it, and maybe a note under it. */
export const labelled = (t, name, el, note) => v_flex().flex_none().gap(5).child(small(t, name)).child(el).when(Boolean(note), (e) => e.child(small(t, note)));
/** Something in a list: a box of its own. */
export const card = (t, id, color) => v_flex().id(id).flex_none().px(12).py(9).gap(4).rounded(8).border(1).border_color(color || t.border);
export const tickBox = (t, on) => div().w(16).flex_none().text_size(13).text_color(on ? t.accent : t.dim).child(on ? "☑" : "☐");
/** A line to tick; code: it is a command. */
export const tick = (t, id, on, name, go, code) => h_flex().id(id).flex_none().gap(9).items_center().h(24).cursor_pointer().on_click(go).child(tickBox(t, on)).child(div().flex_1().min_w(0).text_size(13).when(Boolean(code), (e) => e.font_family(mono).text_size(12)).text_color(t.foreground).child(name));
/** One of a few to choose from. */
export const chip = (t, id, name, on, go) => div().id(id).flex_none().h(27).px(11).rounded_full().border(1).border_color(on ? t.accent : t.border).bg(on ? t.raised : "#00000000").text_size(12.5).text_color(t.foreground).flex().items_center().cursor_pointer().on_click(go).child(name);
/** ✓ or ✕, what it is about and how it stands. */
export const mark = (t, ok, name, note, optional) => h_flex().gap(10).items_center().min_h(26)
  .child(div().w(16).flex_none().text_size(13).text_color(ok ? t.done : optional ? t.dim : t.blocked).child(ok ? "✓" : optional ? "–" : "✕"))
  .child(div().w(110).flex_none().text_size(13).text_color(t.foreground).child(name)).child(div().flex_1().min_w(0).text_size(12.5).line_height(1.4).text_color(t.dim).child(note));
/** A button that copies a text; v remembers which one was pressed. */
export const copyText = (t, v, id, text) => plain(t, id, v.copied === id ? "Copied" : "Copy", (_e, cx) => { cx.write_to_clipboard(text); v.copied = id; cx.notify(); });
/** A whole window: title, a body that scrolls, and buttons at the bottom right; null among the buttons pushes the ones before it to the left. sub: a line under the title. side: something at its right. top and bottom: above and below the body. */
export const frame = (t, id, title, body, buttons, { sub, side, top, bottom, gap = 10 } = {}) => v_flex().id(id).size_full().bg(t.popover ?? t.surface)
  .child(h_flex().flex_none().px(18).pt(16).pb(12).gap(10).items_center().border_b(1).border_color(t.border)
    .child(v_flex().flex_1().min_w(0).gap(4).child(div().text_size(15).font_semibold().text_color(t.foreground).child(title)).when(Boolean(sub), (e) => e.child(small(t, sub)))).when(Boolean(side), (e) => e.child(side)))
  .when(Boolean(top), (e) => e.child(top))
  .child(body.flex_1().min_h(0).overflow_y_scroll().px(18).py(14).gap(gap))
  .when(Boolean(bottom), (e) => e.child(bottom))
  .child(h_flex().flex_none().px(14).py(10).gap(8).items_center().justify_end().border_t(1).border_color(t.border).children(buttons.map((b) => b ?? div().flex_1())));
