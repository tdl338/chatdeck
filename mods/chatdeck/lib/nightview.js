// Night View (part "nightview", specs/night-view.md): a dark, dimmable picture of a Night Shift at work, over the whole window. It only shows;
// bin/nightdesk.mjs view works out what. Its map is made of the same parts as Coordination's (lib/map.js).
import { View, div } from "gpui-kit";
import { h_flex, v_flex, SliderState, Slider, SliderTrack, SliderIndicator, SliderThumb } from "gpui-base";
import { props, closeOverlay } from "herdr";
import { S, setS, mono, dot, statusColor, meterBar } from "./common.js";
import { btn } from "./nighttips.js";
import { LINE, LEAD, followSize, onEllipse, boxAt, clearSpot, lineWidth, line, count, leadNode, cardNode } from "./map.js";
import { ask, openNight } from "./nightkit.js";
import { DARK as C, METERS, shiftNumbers, workerLook, leadStep, meterLook, noShift, shiftLine } from "../bin/looks.mjs";

export const MIN = 25, LOW = 8000, CONTROLS = 4000, SLEEPS = [1, 2, 5, 10], SLEEP = 2;
/** Minutes without the mouse until everything is black, so nothing can burn into the screen. There is no "never". */
export const sleepAfter = (v) => (SLEEPS.includes(v) ? v : SLEEP);
export const asleep = (moved, minutes, now) => now - moved >= sleepAfter(minutes) * 60000;
/** How dark the sheet over the picture is, for a slider at v (MIN to 100). It never hides everything. */
export const shade = (v) => { const a = Math.round((1 - Math.max(MIN, Math.min(100, Number(v) || 100)) / 100) * 255); return "#000000" + a.toString(16).padStart(2, "0"); };
/** The picture moves a few pixels every two minutes, so nothing stays in one place all night. */
export const drift = (now) => { const i = Math.floor(now / 120000) % 8; return [[0, 0], [6, 3], [10, 8], [5, 12], [0, 8], [-6, 10], [-10, 4], [-5, 0]][i]; };
/** How much bigger than its base size everything is drawn: a big screen is looked at from further away. */
export const scale = (W, H) => Math.max(0.8, Math.min(2, W / 1100, H / 700));
/** Where everything goes in a picture of W by H: the Lead in the middle, the workers on an ellipse around it. */
export function places(n, W, H, k = 1) {
  const box = { w: Math.min(290 * k, W * 0.31), h: 116 * k }, L = 150 * k, cx = W / 2, cy = H / 2, rx = Math.max(0, Math.min(W / 2 - box.w / 2 - 16, 470 * k)), ry = Math.max(0, Math.min(H / 2 - box.h / 2 - 12, 250 * k));
  // One or two sit beside the Lead; three and four take the corners.
  const at = n === 1 ? [0] : n === 2 ? [Math.PI, 0] : n === 3 ? [Math.PI * 1.2, -Math.PI * 0.2, Math.PI / 2] : [Math.PI * 1.22, -Math.PI * 0.22, Math.PI * 0.78, Math.PI * 0.22];
  return { box, L, cx, cy, at: at.slice(0, n).map((a) => onEllipse(cx, cy, rx, ry, a)) };
}
const WORD = { done: "Done", now: "Working on", parked: "Parked for you" };
export const tick = (list, now) => (list?.length ? list[Math.floor(now / 6000) % list.length] : null);

export class NightView extends View {
  init(_p, cx) {
    this.p = props() ?? {}; this.v = null; this.size = null; this.moved = Date.now(); this.shown = true; this.black = false; this.at = null;
    this.dim = SliderState.new({ min: MIN, max: 100, step: 1, value: Math.max(MIN, S("nightDim", 70)) });
    this.dim.on("change", (_v, cx) => { this.moved = Date.now(); cx.notify(); });
    this.dim.on("release", (v) => { setS("nightDim", Array.isArray(v) ? v[0] : v); });
    cx?.spawn(async (cx) => { await this.look(cx); });
    cx?.timer?.every?.(3000, (cx) => { cx.spawn(async (cx) => { await this.look(cx); }); });
    cx?.timer?.every?.(1000, (cx) => { const was = this.black; this.shown = Date.now() - this.moved < CONTROLS; this.black = asleep(this.moved, S("nightSleep", SLEEP), Date.now()); if (!this.black || !was) cx.notify(); });
  }
  async look(cx) {
    setS("nightViewAt", Date.now()); // pollNight leaves the briefing closed while this is fresh
    if (this.busy) return; this.busy = true;
    try { const v = await ask("view", this.v?.dir ? { dir: this.v.dir } : {}, 20000); if (v?.phase) this.v = v; } finally { this.busy = false; }
    cx.notify();
  }
  // A mouse on a desk can report a move without having moved: only a few pixels away from where it lay counts.
  move(at, cx) { if (!at || !this.at || Math.abs(at.x - this.at.x) + Math.abs(at.y - this.at.y) > 3) { this.at = at ?? null; this.wake(cx); } }
  wake(cx) { this.moved = Date.now(); if (!this.shown || this.black) { this.shown = true; this.black = false; cx.notify(); } }
  leave() { setS("nightViewAt", 0); closeOverlay(this.p.overlay); }

  render() {
    const now = Date.now(), v = this.v, val = this.dim.value(), level = Array.isArray(val) ? val[0] : val;
    const root = div().id("nightview").relative().size_full().overflow_hidden().bg(C.background)
      .on_size_change(followSize(this))
      .on_mouse_move((e, cx) => this.move(e?.position, cx));
    // Only plain black, the shift's end included. It keeps looking, so what comes back is up to date.
    if (this.black) return root.bg("#000000").on_click((_e, cx) => this.wake(cx));
    if (this.size) { const [dx, dy] = drift(now); root.child(div().absolute().left(dx).top(dy).w(this.size.width).h(this.size.height).child(this.picture(v, now, this.size.width, this.size.height))); }
    root.child(div().absolute().top(0).left(0).size_full().bg(shade(level)));
    const over = v && (v.phase === "over" || v.phase === "none");
    // Stacked in the corner, so the meters beside it stay readable.
    if (this.shown || over) root.child(v_flex().id("nv-controls").absolute().top(8).right(10).px(8).py(6).rounded(8).bg(C.background).gap(6).items_end()
      .child(h_flex().gap(10)
        .when(v?.phase === "over", (e) => e.child(btn(C, "nv-brief", "Open briefing", () => { const dir = v.dir; this.leave(); openNight({ dir }); })))
        .child(btn(C, "nv-close", "Close", () => this.leave())))
      .when(this.shown, (e) => e.child(this.slider()).child(this.sleeper())));
    return root;
  }
  sleeper() {
    const now = sleepAfter(S("nightSleep", SLEEP));
    return h_flex().id("nv-sleep").tooltip("The screen goes black when the mouse hasn't moved for this long, so nothing burns in. Move the mouse to see it again.").gap(4).items_center().child(div().mr(4).text_size(12.5).text_color(C.dim).child("Black after"))
      .children(SLEEPS.map((m) => div().id("nv-sleep-" + m).px(6).h(24).flex().items_center().rounded(6).text_size(12.5).text_color(m === now ? C.foreground : C.dim).when(m === now, (e) => e.bg(C.border)).cursor_pointer().hover((h) => h.text_color(C.foreground)).on_click((_e, cx) => { setS("nightSleep", m); this.wake(cx); cx.notify(); }).child(String(m))))
      .child(div().text_size(12.5).text_color(C.dim).child("min"));
  }
  slider() {
    const d = this.dim;
    return h_flex().id("nv-dim").gap(10).items_center().child(div().text_size(12.5).text_color(C.dim).child("Brightness")).child(div().w(150).child(Slider.new(d).child(SliderTrack.new(d).flex().items_center().h(24).w_full()
      .child(SliderIndicator.new(d).relative().w_full().h(4).rounded(2).bg(C.border).range_style((f) => f.rounded(2).bg(C.dim)).child(SliderThumb.new(d).size(14).rounded(7).bg(C.muted).ml(-7).mt(-5))))));
  }
  picture(v, now, W, H) {
    const k = scale(W, H), all = v_flex().size_full(), TOP = Math.round(96 * k), FOOT = Math.round(72 * k), h = Math.max(200, H - TOP - FOOT);
    const stat = (n, name, color) => v_flex().items_center().gap(2).child(div().font_family(mono).text_size(26 * k).text_color(color ?? C.foreground).child(String(n))).child(div().text_size(12.5 * k).text_color(C.dim).child(name));
    const stats = h_flex().id("nv-stats").flex_none().h(TOP).pt(18 * k).pl(28 * k).gap(34 * k).items_start();
    if (v?.lead) {
      for (const x of shiftNumbers(v, now)) stats.child(stat(x.n, x.name, x.status && statusColor(C, x.status)));
      for (const [id, name] of METERS) stats.child(this.meter(id, name, v.meters?.[id], v.phase === "over", k));
    }
    all.child(stats);
    if (v?.lead) all.child(this.map(v, now, W, h, k)); else all.child(v_flex().h(h).items_center().justify_center().child(div().text_size(16 * k).text_color(C.muted).child(noShift(v))));
    const say = shiftLine(v), it = say ? null : tick(v?.ticker, now);
    return all.child(h_flex().id("nv-ticker").flex_none().h(FOOT).px(28).gap(12).items_center().justify_center()
      .when(Boolean(say), (e) => e.child(div().text_size(17 * k).text_color(C.foreground).child(say ?? "")))
      .when(Boolean(it), (e) => e.child(div().flex_none().text_size(15 * k).text_color(it?.kind === "done" ? C.done : it?.kind === "now" ? C.working : C.dim).child(WORD[it?.kind] ?? "")).child(div().min_w(0).truncate().text_size(15 * k).text_color(C.muted).child(it?.title ?? ""))));
  }
  // How full a limit is, with a mark where this shift stops.
  meter(id, name, m, over, k) {
    const w = 190 * k, x = meterLook(m, over), color = x.near ? C.working : C.accent;
    return v_flex().id("nv-" + id).flex_none().w(w).gap(6 * k).pt(5 * k)
      .child(h_flex().items_center().child(div().flex_1().text_size(12.5 * k).text_color(C.dim).child(name)).child(div().font_family(mono).text_size(14 * k).text_color(C.foreground).child(x.text)))
      .child(div().relative().child(meterBar(w, 6 * k, m?.p ?? 0, C.border, color))
        .when(x.stop != null, (e) => e.child(div().absolute().left(Math.max(0, Math.round((w * x.stop) / 100) - 1)).top(-3 * k).w(2).h(12 * k).bg(C.foreground))))
      .when(Boolean(x.note), (e) => e.child(div().truncate().text_size(11 * k).text_color(C.dim).child(x.note)));
  }
  map(v, now, W, H, k) {
    const p = places(v.workers.length, W, H, k), el = div().relative().w(W).h(H), lead = [p.cx, p.cy], nodes = [], counts = [];
    const boxes = [boxAt(lead, p.L / 2, p.L / 2), ...p.at.map((q) => boxAt(q, p.box.w / 2, p.box.h / 2))];
    v.workers.forEach((w, i) => {
      const lit = v.phase !== "over" && now - w.last < LOW, { word, status } = workerLook(w, v.phase === "over"), color = statusColor(C, status);
      el.child(line(W, H, lead, p.at[i], { width: lineWidth(w.passes, 1.5 * k), color: lit ? C.accent : LINE }));
      if (w.passes) counts.push(count(clearSpot(lead, p.at[i], null, String(w.passes), boxes, k), String(w.passes), { border: lit ? C.accent : C.border, bg: C.background, color: C.muted }, k));
      nodes.push(cardNode(p.at[i], p.box.w, p.box.h / 2, { border: w.state === "working" ? "#5b6470" : C.border, bg: C.surface }).id("nv-w" + (i + 1)).h(p.box.h).px(14 * k).py(11 * k).gap(4 * k)
        .child(h_flex().gap(8).items_center().child(dot(color, 8 * k)).child(div().text_size(14.5 * k).font_semibold().text_color(C.foreground).child(w.name)).child(div().text_size(12.5 * k).text_color(color).child(word)).child(div().flex_1()).child(div().font_family(mono).text_size(11 * k).text_color(C.dim).child(w.model)))
        .when(Boolean(w.title), (e) => e.child(div().h(38 * k).overflow_hidden().text_size(13 * k).line_height(1.45).text_color(C.muted).child(w.title ?? "")))
        .when(Boolean(w.step), (e) => e.child(div().truncate().text_size(12.5 * k).text_color(color).child(w.step ?? ""))));
    });
    nodes.push(leadNode(lead, p.L, { border: LEAD, bg: C.surface }).id("nv-lead").gap(4)
      .child(dot(v.lead.busy ? C.working : C.dim, 9 * k)).child(div().text_size(17 * k).font_semibold().text_color(C.foreground).child("lead")).child(div().font_family(mono).text_size(11 * k).text_color(C.dim).child(v.lead.model))
      .child(div().w(p.L - 28 * k).text_center().text_size(12 * k).line_height(1.35).text_color(v.lead.busy ? C.working : C.dim).child(leadStep(v))));
    return el.children(nodes).children(counts);
  }
}
