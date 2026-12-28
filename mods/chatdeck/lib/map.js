// Drawing a team as a map: lines, message counts and the shapes of the lead and the members. Where they go is bin/teammap.mjs, which the phone page uses too. Used by Coordination's graph (lib/coord.js)
// and Night View (lib/nightview.js). It knows no teams and no shifts: what a node says, its colours and its clicks are the caller's.
// k: how much bigger than its base size something is drawn.
import { div, PathBuilder } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { settings } from "herdr";
import { mono } from "./common.js";

export * from "../bin/teammap.mjs";
/** Keeps view.size ({ width, height } in logical px) at the element's real size. */
export const followSize = (view) => (s, cx) => {
  const z = Number(settings().zoom) || 1, width = s.width / z, height = s.height / z;
  if (!view.size || Math.abs(width - view.size.width) > 2 || Math.abs(height - view.size.height) > 2) { view.size = { width, height }; cx.notify(); }
};

// ---- shapes ----
/** A line over a picture of W by H. */
export function line(W, H, a, b, { width, color, dashed = false, bend = null }) {
  let pb = PathBuilder.stroke(width);
  if (dashed) pb = pb.dash_array([5, 4]);
  pb = pb.move_to(a[0], a[1]);
  pb = bend ? pb.curve_to(b[0], b[1], bend[0], bend[1]) : pb.line_to(b[0], b[1]);
  return div().absolute().top(0).left(0).w(W).h(H).child(globalThis.window.paint_path(pb.build(), color));
}
export const count = (spot, label, { border, bg, color }, k = 1) => div().absolute().left(Math.round(spot.x)).top(Math.round(spot.y)).h(22 * k).min_w(24 * k).px(7 * k).rounded_full().border(1).border_color(border).bg(bg)
  .font_family(mono).text_size(11 * k).text_color(color).flex().items_center().justify_center().child(label);
const at = (el, [x, y], hw, hh, border, bg) => el.absolute().left(Math.round(x - hw)).top(Math.round(y - hh)).border_color(border).bg(bg);
export const leadNode = (p, size, { border, bg }) => at(v_flex(), p, size / 2, size / 2, border, bg).size(size).rounded_full().border(2).items_center().justify_center();
export const cardNode = (p, w, hh, { border, bg }) => at(v_flex(), p, w / 2, hh, border, bg).w(w).rounded(14).border(1);
export const pillNode = (p, hw, hh, { border, bg }) => at(h_flex(), p, hw, hh, border, bg).px(10).gap(6).items_center().rounded_full().border(1);
