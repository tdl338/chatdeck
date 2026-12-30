// The status bar under the conversation (and under a selected team member): Frugal on its
// own line, split into title, effort, agents and outputs; then model, context, compactions,
// branch and usage. Every piece opens a popup with more (and actions).
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, spaces, openOverlay, checking, agents, settings } from "herdr";
import { toolList, hasToolsRow, openHub } from "./tools.js";
import { S, onScreen, currentAddress, bridge, frugal, effortName, fmtTokens, isCoord, span, isPast, latestLimits, liveLimits, isPiTerm } from "./common.js";

export async function loadStatus(addr, cx = null) {
  let b = await bridge(addr);
  if (isPiTerm(addr)) return { b, f: null }; // Claude's usage limits and Frugal don't apply to pi
  // Usage limits are the account's, not one session's: always the newest any session reported, without windows
  // that have reset since. A conversation idle for days would otherwise show its own old numbers (or 0%).
  const l = liveLimits((await latestLimits(cx))?.rate_limits)
  if (l || b) b = { ...(b ?? {}), rate_limits: l ?? undefined };
  const f = b?.session_id ? await frugal(b.session_id) : null;
  return { b, f };
}

const resetIn = (sec) => (sec ? span((sec * 1000 - Date.now()) / 60000) : "");

let at = null; // where the pressed piece is, for placing its popup
// Each piece has a rank (keep) and sometimes a shorter text (short): when the bar is too narrow for all
// of them, the low ranks shorten first, then drop, so nothing is cut off at the edge.
const pieceW = (s) => ((s.label ? s.label.length + 1 : 0) + s.text.length) * 7.1 + (s.bar != null ? 50 : 0) + 25;
function fitRow(list, room) {
  let out = list.slice();
  const total = () => out.reduce((a, s) => a + pieceW(s), 0);
  const byRank = () => out.slice().sort((a, b) => a.keep - b.keep);
  for (const s of byRank()) { if (total() <= room) return out; if (s.short != null || s.bar != null) out = out.map((x) => (x === s ? { ...s, text: s.short ?? s.text, bar: null, short: null } : x)); }
  for (const s of byRank()) { if (total() <= room || out.length <= 1) break; out = out.filter((x) => x.id !== s.id); }
  return out;
}

export function statusPieces(addr, data) {
  const b = data?.b, f = data?.f;
  const a = agents().find((x) => x.address === addr);
  const sp = spaces().find((s) => s.id === a?.space);
  const v = f?.verdict || {};
  const st = f?.stats || {};
  const top = [];
  if (f && !f.ended) {
    top.push({ id: "frugal", text: "Frugal", color: "frugal", keep: 9 });
    top.push({ id: "effort", keep: 8, short: f.off ? null : effortName(v.effort), text: f.off ? "Paused" : v.effort ? effortName(v.effort) + (v.score != null ? " (" + v.score.toFixed(2) + ", conf " + (v.confidence ?? 0).toFixed(2) + ")" : "") : "Default" + (v.note ? " [" + v.note + "]" : "") });
    if (st.agentsRouted) top.push({ id: "fagents", keep: 5, text: st.agentsRouted + " Agents routed", short: st.agentsRouted + " routed" });
    if (st.trimmed) top.push({ id: "outputs", keep: 4, text: st.trimmed + " Outputs trimmed", short: st.trimmed + " trimmed" });
  } else if (b?.effort?.level) top.push({ id: "effort", keep: 8, text: "Effort " + effortName(b.effort.level), short: effortName(b.effort.level) });
  const left = [];
  const right = [];
  if (b?.model?.display_name) left.push({ id: "model", keep: 9, text: b.model.display_name, color: "model" });
  const ctx = b?.context_window?.used_percentage;
  if (ctx != null) left.push({ id: "context", keep: 8, label: "ctx", text: Math.round(ctx) + "%", bar: ctx });
  const cost = isPiTerm(addr) ? b?.cost?.total_cost_usd : null;
  if (cost != null) right.push({ id: "cost", keep: 7, label: "cost", text: "$" + cost.toFixed(cost < 1 ? 3 : 2) });
  const comp = addr ? S("compactions", {})[addr] : null;
  if (comp != null) left.push({ id: "compact", keep: 2, text: "↻ " + comp, color: "muted" });
  const branch = sp?.branch || b?.workspace?.git_branch;
  if (branch) left.push({ id: "branch", keep: 3, text: branch, short: branch.length > 14 ? branch.slice(0, 13) + "…" : null, color: "branch" });
  const rl = b?.rate_limits;
  if (rl?.five_hour?.used_percentage != null) { const pct = Math.round(rl.five_hour.used_percentage) + "%"; right.push({ id: "session", keep: 7, label: "5h", short: pct, text: pct + (rl.five_hour.resets_at ? " · resets " + resetIn(rl.five_hour.resets_at) : "") }); }
  if (rl?.seven_day?.used_percentage != null) right.push({ id: "weekly", keep: 5, label: "week", text: Math.round(rl.seven_day.used_percentage) + "%" });
  // A layout from before the tools bar has no row for it: show the worst tool here instead, opening the hub.
  if (!hasToolsRow()) {
    const live = toolList().filter((v) => v.state !== "off" && v.chip);
    if (live.length) right.push({ id: "tools", keep: 6, label: live[0].chip.label.toLowerCase(), text: live[0].chip.value + (live.length > 1 ? " +" + (live.length - 1) : ""), short: live[0].chip.value, color: live[0].state === "bad" ? "bad" : live[0].state === "warn" || live[0].state === "stale" ? "warn" : null });
  }
  return { top, left, right };
}

export function statusBar(t, addr, data, opts = {}) {
  const P = statusPieces(addr, data);
  // opts.width: the bar's width in logical px, when the caller knows it. Pieces that don't fit shorten or drop.
  if (opts.width) {
    const room = opts.width - 26 - (opts.name ? opts.name.length * 7.1 + 25 : 0);
    P.top = fitRow(P.top, room);
    const kept = fitRow([...P.left, ...P.right], room - 12);
    P.left = kept.filter((s) => P.left.some((x) => x.id === s.id));
    P.right = kept.filter((s) => P.right.some((x) => x.id === s.id));
  }
  const C = { frugal: "#5eead4", model: "#93c5fd", branch: "#d8b4fe", muted: t.muted, warn: "#fbbf24", bad: "#f87171" };
  const HEIGHT = { frugal: 520, effort: 420, fagents: 330, model: 270, context: 262, compact: 262, branch: 200, outputs: 215, session: 258, weekly: 258 };
  const seg = (s, i) => {
    const el = h_flex().id("sb-" + s.id + "-" + i).flex_none().h(22).px(6).mx(-6).gap(6).items_center().rounded(5).cursor_pointer().hover((h) => h.bg(t.hover))
      // The popup opens above the bar, lined up with the piece clicked, so it never covers it.
      .on_mouse_down("left", (ev) => { at = ev.bounds ? { x: ev.bounds.x, y: ev.bounds.y } : ev.position ? { x: ev.position.x - 20, y: ev.position.y - 12 } : null; })
      .on_click(() => {
        if (s.id === "tools") { openHub(); return; }
        if (isPiTerm(addr)) return; // the popups drive Claude Code's /model, /effort and /compact
        const z = Number(settings().zoom) || 1;
        const height = HEIGHT[s.id] ?? 320;
        const spec = { mod: "chatdeck", props: { part: "pop", kind: s.id, addr }, kind: "popup", width: 340, height };
        if (at) spec.at = { x: Math.max(8, Math.round(at.x)), y: Math.max(8, Math.round(at.y - height * z - 10)) };
        openOverlay(spec);
      })
      .when(Boolean(s.label), (x) => x.child(div().text_color(t.dim).child(s.label)))
      .child(div().text_color(s.color ? C[s.color] ?? t.foreground : t.foreground).child(s.text))
      .when(s.bar != null, (x) => x.child(div().w(44).h(4).rounded(2).bg(t.raised).overflow_hidden().child(div().h_full().w(Math.round(0.44 * Math.min(100, s.bar))).bg(t.working))));
    return el;
  };
  const sep = () => div().w(1).h(12).bg(t.border);
  const row = (list) => list.flatMap((s, i) => (i ? [sep(), seg(s, i)] : [seg(s, i)]));
  const empty = !P.top.length && !P.left.length && !P.right.length;
  return v_flex().w_full().rounded(10).border(1).border_color(t.border).bg(t.surface).overflow_hidden().text_size(11.5).font_family("JetBrains Mono").text_color(t.muted)
    .when(P.top.length > 0, (e) => e.child(h_flex().h(26).px(12).gap(12).items_center().border_b(1).border_color(t.border).overflow_hidden().children(row(P.top))))
    .child(h_flex().h(30).px(12).gap(12).items_center().overflow_hidden()
      .when(Boolean(opts.name), (e) => e.child(div().flex_none().font_semibold().text_color(t.foreground).child(opts.name)).child(sep())
        .when(empty, (x) => x.child(div().font_family("Geist").text_size(12).text_color(t.dim).truncate().child("No status yet: it shows after this member's first reply."))))
      .children(row(P.left))
      .when(!P.left.length && !opts.name, (e) => e.child(div().font_family("Geist").text_size(12).text_color(t.dim).child(opts.empty ?? "Status appears after the agent's first reply.")))
      .child(div().flex_1())
      .children(row(P.right)));
}

export class Status extends View {
  init(_p, cx) {
    this.data = null;
    if (checking()) return;
    // Redrawn only when what it shows changed: a mod's redraw redraws the whole window, and this ran every 3 seconds.
    const load = (cx) => cx.spawn(async (cx) => {
      const addr = currentAddress();
      const data = isPast(addr) ? null : await loadStatus(addr, cx);
      // The minute too: the bar counts down to the usage limits' reset.
      const key = JSON.stringify(data) + "|" + Math.floor(Date.now() / 60000);
      if (addr === this.addr && key === this.key) return;
      this.addr = addr; this.data = data; this.key = key;
      cx.notify();
    });
    load(cx);
    cx.timer.every(3000, (cx) => { if (onScreen()) load(cx); });
    cx.timer.every(250, (cx) => { if (currentAddress() !== this.addr) load(cx); });
  }
  render() {
    const t = theme();
    return div().size_full().pb(6)
      .on_size_change((s, cx) => { const z = Number(settings().zoom) || 1; const w = Math.round(s.width / z); if (Math.abs(w - (this.w ?? 0)) > 2) { this.w = w; cx.notify(); } })
      .child(isPast(this.addr ?? currentAddress())
        ? div().size_full().flex().items_center().px(14).rounded(10).border(1).border_color(t.border).bg(t.surface).text_size(12).text_color(t.dim).child("Ended conversation · read-only until you resume it")
        : statusBar(t, this.addr ?? currentAddress(), this.data, { width: this.w }));
  }
}
