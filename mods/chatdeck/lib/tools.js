// Micro tools (tools/README.md): the tools bar under the title, the card a chip opens, and the hub that replaces the chat.
// The logic is bin/toolkit.mjs and the data is each tool's status file. The header polls (pollTools) and publishes the result in
// shared state only when something shown changed; every part here just draws S("tools"), so a redraw happens only for a change.
import * as fs from "fs/promises";
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, props, window, appHome, exec, run, layout, readTextFile, openOverlay, closeOverlay, settings } from "herdr";
import { S, setS, DATA, BIN, MOD, btn, mono, findNode, logUnhandled, readJson } from "./common.js";
import { validateManifest, supportedHere, shownFor, view, keyOf, sortTools } from "../bin/toolkit.mjs";

const COLORS = { ok: "#34d399", warn: "#fbbf24", bad: "#f87171", "dry-run": "#93c5fd", stale: "#fbbf24" };
// An events row's title: coloured by its tone (ok, warn, bad, muted) when the manifest names one, else red, or muted for a dry run.
const toneColor = (t, r) => (r.tone === "ok" ? COLORS.ok : r.tone === "warn" ? COLORS.warn : r.tone === "bad" ? t.blocked : r.tone === "muted" ? t.muted : r.dry ? t.muted : t.blocked);
const WORD = { ok: "Healthy", warn: "Look soon", bad: "Act now", "dry-run": "Dry run", stale: "Stopped", off: "Not running" };
export const stateColor = (t, s) => COLORS[s] ?? t.dim;
const platformNow = () => { const p = window()?.platform; return p === "macos" ? "darwin" : p === "windows" ? "win32" : p ?? "linux"; };

// ---------- the registry: manifests (rescanned each minute) and status files (read on every poll) ----------
const reg = { manifests: null, at: 0, key: null, askedAt: 0, offUntil: 0, shown: undefined };
async function manifests() {
  if (reg.manifests && Date.now() - reg.at < 60000) return reg.manifests;
  const found = new Map();
  const dev = (await readJson(DATA() + "/config.json"))?.developer === true; // developer mode (bin/devmode.mjs): the mod reads the file, not the environment
  for (const root of [appHome().replace(/\\/g, "/") + "/" + MOD + "/tools", DATA() + "/tools"]) {
    let ents = [];
    try { ents = await fs.readdir(root, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      if (!e.isDirectory()) continue;
      let m = null;
      try { m = JSON.parse(await readTextFile(root + "/" + e.name + "/tool.json")); } catch { continue; }
      const v = validateManifest(m);
      if (!v.ok || m.id !== e.name) { logUnhandled("tool-manifest", root.split("/").slice(-2).join("/") + "/" + e.name, { problem: v.ok ? "id must be the folder name" : v.errors.join("; ") }); continue; }
      if (!supportedHere(m, platformNow()) || !shownFor(m, dev)) continue;
      found.set(m.id, m); // your own tool replaces the shipped one with the same id
    }
  }
  reg.manifests = [...found.values()];
  reg.at = reg.manifests.length ? Date.now() : Date.now() - 55000; // an empty scan is looked at again in 5 s, not a minute
  return reg.manifests;
}
// Ask for the tools to be started (at most once a minute; once an hour when none applies here).
function askForTools() {
  if (Date.now() < reg.offUntil || Date.now() - reg.askedAt < 60000) return;
  reg.askedAt = Date.now();
  exec("node", [BIN() + "/team.mjs", "micro"]).then((r) => {
    try { const j = JSON.parse(r.stdout); if (j.tools?.length && j.tools.every((x) => x.why === "unsupported" || x.why === "off")) reg.offUntil = Date.now() + 3600000; } catch {}
  }).catch(() => {});
}
// Called by the header every couple of seconds. The bar's row is shown only while some tool is alive.
export async function pollTools() {
  if (reg.busy) return; // a slow read must not stack polls
  reg.busy = true;
  try { await pollOnce(); } finally { reg.busy = false; }
}
async function pollOnce() {
  const ms = await manifests();
  const list = [];
  for (const m of ms) {
    let status = null;
    try { const t = await readTextFile(DATA() + "/" + m.status); status = t ? JSON.parse(t) : null; } catch { status = null; }
    list.push(view(m, status));
  }
  const sorted = sortTools(list);
  const key = JSON.stringify(sorted.map(keyOf));
  if (key !== reg.key) { reg.key = key; setS("tools", { list: sorted }); }
  if (sorted.some((v) => v.state === "off" || v.state === "stale")) askForTools();
  const live = sorted.some((v) => v.state !== "off");
  if (live !== reg.shown && findNode(layout(), "tools")) { reg.shown = live; run(live ? "layout.show" : "layout.hide", { id: "tools" }); }
}
export const toolList = () => S("tools", null)?.list ?? [];
export const hasToolsRow = () => Boolean(findNode(layout(), "tools"));
export const hasHubPage = () => Boolean(findNode(layout(), "hub"));
export async function runToolAction(id, i) {
  try { const r = await exec("node", [BIN() + "/team.mjs", "micro", "run", id, String(i)]); return JSON.parse(r.stdout || "{}"); } catch { return { ok: false, output: "could not run it" }; }
}

// ---------- opening the hub ----------
export const isHub = () => findNode(layout(), "right")?.active === "hub"; // the hub takes the whole right side: the title row and the chat stack both
export function openHub() {
  if (hasHubPage()) { setS("mode", "hub"); run("layout.select", { stack: "right", child: "hub" }); }
  else openOverlay({ mod: "chatdeck", props: { part: "hub" }, kind: "popup", at: "top", offset: 40, width: 780, height: 620 }); // a layout from before the hub: a big popup
}
export function closeHub() {
  const a = S("cur", null);
  setS("mode", "convo");
  run("layout.select", { stack: "right", child: "work" });
  if (a) run("agent.focus", { terminal: a });
}

// ---------- drawing ----------
const hhmm = (sec) => { const d = new Date(sec * 1000); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
const dotEl = (c, s = 8) => div().size(s).rounded_full().flex_none().bg(c);

// One card's sections, top to bottom: the same drawing in the popover and the hub.
// side: a wide card's column. popover: the small card, which skips sections marked popover:false and shows only popover_limit rows.
function sectionEls(t, v, side, popover) {
  const out = [];
  const more = (n) => div().text_size(11.5).text_color(t.dim).child("+" + n + " more");
  const head = (s) => (s ? div().text_size(10.5).text_color(t.muted).font_weight(700).child(s.toUpperCase()) : div()); // never null: child() rejects it
  for (const s of v.sections) {
    if (side && s.side !== side) continue;
    if (popover && s.popover === false) continue;
    const rows = popover && s.plimit ? (s.rows ?? []).slice(0, s.plimit) : s.rows ?? [];
    const hidden = (s.more ?? 0) + ((s.rows ?? []).length - rows.length);
    if (s.type === "chart") {
      const span = (s.max - s.min) || 1, H = 48;
      const colour = (n) => { for (const b of s.bands) if (n <= b.at) return b.state === "bad" ? "#f87171" : "#fbbf24"; return "#3b6f69"; };
      const box = v_flex().gap(8).child(head(s.title));
      if (s.head) box.child(h_flex().items_end().gap(8).child(div().text_size(34).font_semibold().text_color(t.foreground).child(s.head.text)).child(div().pb(6).text_size(12.5).text_color(t.muted).child(s.head.label)));
      if (s.points.length > 1) box.child(h_flex().h(H).items_end().gap(2).children(s.points.map((n) => div().flex_1().h(Math.max(2, Math.round(H * Math.min(1, Math.max(0, (n - s.min) / span))))).rounded(1).bg(colour(n)))));
      else box.child(div().text_size(12).text_color(t.dim).child("Collecting…"));
      if (s.caption) box.child(div().text_size(11).text_color(t.dim).child(s.caption));
      out.push(box);
    } else if (s.type === "meter") {
      out.push(v_flex().gap(5)
        .child(h_flex().justify_between().text_size(12.5).child(div().text_color(t.foreground).child(s.label)).child(div().font_family(mono).text_size(12).text_color(t.foreground).child(s.pct == null ? "n/a" : Math.round(s.pct) + "%")))
        .child(div().h(6).rounded(3).bg(t.raised).overflow_hidden().child(div().h_full().w(Math.round(3 * (s.pct ?? 0))).bg(s.pct > 80 ? t.blocked : t.working)))
        .when(Boolean(s.note), (e) => e.child(div().text_size(11.5).line_height(1.4).text_color(t.dim).child(s.note))));
    } else if (s.type === "bars") {
      const box = v_flex().gap(8).child(head(s.title));
      if (!rows.length && !s.empty) continue; // a list with nothing to show and no message stays out of the card
      if (!rows.length) box.child(div().text_size(12).text_color(t.dim).child(s.empty));
      for (const r of rows) {
        box.child(v_flex().gap(3)
          .child(h_flex().justify_between().gap(10).text_size(12).child(div().truncate().text_color(t.foreground).child(r.name)).child(div().flex_none().font_family(mono).text_size(11.5).text_color(t.muted).child(r.text)))
          .when(r.pct != null, (e) => e.child(div().h(4).rounded(2).bg(t.raised).overflow_hidden().child(div().h_full().w(Math.round(3 * r.pct)).bg(r.pct >= 70 ? t.blocked : t.working)))));
      }
      if (hidden > 0) box.child(more(hidden));
      out.push(box);
    } else if (s.type === "events") {
      const box = v_flex().gap(8).child(head(s.title));
      if (!rows.length) box.child(div().text_size(12).text_color(t.dim).child(s.empty));
      for (const r of rows) {
        box.child(v_flex().gap(1)
          .child(h_flex().justify_between().gap(10).text_size(12).child(div().truncate().text_color(toneColor(t, r)).child(r.title)).child(div().flex_none().font_family(mono).text_size(11.5).text_color(t.muted).child([r.time ? hhmm(r.time) : "", r.value].filter(Boolean).join(" · "))))
          .when(Boolean(r.detail), (e) => e.child(div().text_size(11.5).text_color(t.dim).child(r.detail))));
      }
      if (hidden > 0) box.child(more(hidden));
      out.push(box);
    } else if (s.type === "rows") {
      const box = v_flex().gap(6).child(head(s.title));
      for (const r of s.rows) box.child(h_flex().justify_between().gap(12).text_size(12.5).child(div().text_color(t.muted).child(r.k)).child(div().font_family(mono).text_size(12).text_color(t.foreground).child(r.v)));
      out.push(box);
    } else if (s.type === "text") out.push(div().text_size(11.5).line_height(1.45).text_color(t.dim).child(s.text));
  }
  return out.filter(Boolean);
}
// An action asks twice: the first press turns the button into "Confirm: <label>", the second runs it. `part` holds pending, and in msgs what came of the last action of each tool.
function actionsEl(t, part, v) {
  if (!v.actions.length) return null;
  const msgs = (part.msgs ||= {}), msg = msgs[v.id];
  const asking = part.pending && part.pending.startsWith(v.id + ":");
  return v_flex().gap(8)
    .child(h_flex().flex_wrap().gap(8).children(v.actions.map((a) => {
      const key = v.id + ":" + a.i, on = part.pending === key;
      return btn(t, "ta-" + key, on ? "Confirm: " + a.label : a.label, (_e, cx2) => {
        if (msgs[v.id]?.busy) return;
        if (a.confirm && !on) { part.pending = key; delete msgs[v.id]; cx2.notify(); return; }
        part.pending = null; msgs[v.id] = { busy: true, ok: true, text: "Working…" }; cx2.notify();
        cx2.spawn(async (cx3) => { const r = await runToolAction(v.id, a.i); msgs[v.id] = { ok: Boolean(r?.ok), text: r?.ok ? "Done. It shows within a few seconds." : "Failed: " + String(r?.output || "no output").slice(0, 160) }; cx3.notify(); });
      }, on ? "amber" : "plain");
    })))
    .when(Boolean(asking), (e) => e.child(div().text_size(11.5).text_color(t.dim).child("Press again to run it.")))
    .when(Boolean(msg), (e) => e.child(div().text_size(12).text_color(msg.busy ? t.dim : msg.ok ? t.done : t.blocked).child(msg.text)));
}
function cardHead(t, v, extra) {
  return h_flex().items_center().gap(8)
    .child(dotEl(stateColor(t, v.state)))
    .child(div().text_size(14).font_semibold().text_color(t.foreground).child(v.title))
    .child(div().flex_1())
    .child(div().flex_none().h(20).px(8).rounded_full().flex().items_center().text_size(11).text_color(stateColor(t, v.state)).bg(t.raised).child(WORD[v.state] ?? v.state))
    .when(Boolean(extra), (e) => e.child(extra));
}

// ---------- the bar ----------
// How many chips fit, and how: whole chips (name over number), then compact (number only), then fewer with "+N". A chip is never cut.
const chipW = (v, compact) => (compact ? 34 : 42) + Math.max(compact ? 0 : v.chip.label.length * 6.1, v.chip.value.length * 7.3);
export function fitChips(live, room) {
  const all = (compact) => live.reduce((a, v) => a + chipW(v, compact) + 8, 0);
  if (all(false) <= room) return { compact: false, shown: live, more: 0 };
  if (all(true) <= room) return { compact: true, shown: live, more: 0 };
  const shown = [];
  let used = 56;
  for (const v of live) { if (used + chipW(v, true) + 8 > room) break; shown.push(v); used += chipW(v, true) + 8; }
  const n = Math.max(1, shown.length);
  return { compact: true, shown: shown.length ? shown : live.slice(0, 1), more: live.length - n };
}
// The popover for a tool: placed under the chip when we know where it is, else near the top left.
export function toolPopSpec(v, anchor) {
  const z = Number(settings().zoom) || 1;
  const height = Math.min(560, 150 + v.sections.reduce((a, s) => a + (s.popover === false ? 0 : s.type === "chart" ? 130 : s.type === "meter" ? 70 : s.type === "text" ? 44 : 34 + 30 * (Math.min(s.rows?.length || 1, s.plimit || 99) + (s.more ? 1 : 0))), 0) + (v.actions.length ? 52 : 0));
  const spec = { mod: "chatdeck", props: { part: "toolpop", tool: v.id }, kind: "popup", width: 380, height };
  spec.at = anchor ? { x: Math.max(8, Math.round(anchor.x)), y: Math.round(anchor.y + anchor.h + 6 * z) } : { x: 380, y: Math.round(130 * z) };
  return spec;
}
export const openToolPop = (id) => { const v = toolList().find((x) => x.id === id); if (v) openOverlay(toolPopSpec(v, null)); };
let at = null; // where the pressed chip is, for placing its popup
export class ToolsBar extends View {
  init(_p, _cx) { this.w = 0; }
  chip(t, v, compact) {
    return h_flex().id("tc-" + v.id).flex_none().h(compact ? 30 : 38).px(compact ? 11 : 13).gap(compact ? 7 : 9).items_center().rounded(9).border(1).border_color(t.border).bg(t.surface).cursor_pointer().hover((h) => h.bg(t.hover))
      .tooltip(v.title + ": " + v.chip.value)
      .on_mouse_down("left", (ev) => { at = ev.bounds ? { x: ev.bounds.x, y: ev.bounds.y, h: ev.bounds.height } : null; })
      .on_click(() => openOverlay(toolPopSpec(v, at)))
      .child(dotEl(stateColor(t, v.state), 8))
      .child(compact
        ? div().font_family(mono).text_size(12).text_color(t.foreground).child(v.chip.value)
        : v_flex().child(div().text_size(10.5).line_height(1.2).text_color(t.dim).child(v.chip.label)).child(div().font_family(mono).text_size(12).line_height(1.25).text_color(t.foreground).child(v.chip.value)));
  }
  render() {
    const t = theme();
    const live = toolList().filter((v) => v.state !== "off" && v.chip);
    const narrow = this.w > 0 && this.w < 700;
    const plan = fitChips(live, Math.max(120, (this.w || 1000) - (narrow ? 90 : 190)));
    return h_flex().id("toolsbar").size_full().items_center().gap(8).px(14).bg(t.chrome).border_b(1).border_color(t.border)
      .on_size_change((s, cx) => { const z = Number(settings().zoom) || 1; const w = Math.round(s.width / z); if (Math.abs(w - this.w) > 2) { this.w = w; cx.notify(); } })
      .children(plan.shown.map((v) => this.chip(t, v, plan.compact)))
      .when(plan.more > 0, (e) => e.child(div().id("tc-more").flex_none().h(30).px(11).rounded(9).border(1).border_color(t.border).flex().items_center().text_size(12).text_color(t.muted).cursor_pointer().hover((h) => h.bg(t.hover)).on_click(() => openHub()).child("+" + plan.more)))
      .child(div().flex_1())
      .child(btn(t, "tb-hub", narrow ? "→" : isHub() ? "← Back to chat" : "Go to hub →", () => (isHub() ? closeHub() : openHub())));
  }
}

// ---------- the card a chip opens ----------
export class ToolPop extends View {
  init(_p, _cx) { this.p = props() ?? {}; this.pending = null; this.msgs = {}; }
  render() {
    const t = theme();
    const v = toolList().find((x) => x.id === this.p.tool);
    if (!v) return v_flex().id("toolpop").size_full().p(14).bg(t.popover ?? t.surface).child(div().text_size(12.5).text_color(t.dim).child("This tool is no longer running."));
    return v_flex().id("toolpop").size_full().p(14).gap(12).bg(t.popover ?? t.surface).overflow_y_scroll()
      .child(cardHead(t, v, div().id("tp-hub").flex_none().text_size(12).text_color(t.accent).cursor_pointer().on_click(() => { openHub(v.id); closeOverlay(this.p.overlay); }).child("Go to hub →")))
      .when(Boolean(v.note), (e) => e.child(div().text_size(12).text_color(t.dim).child(v.note)))
      .children(sectionEls(t, v, undefined, true))
      .when(v.actions.length > 0, (e) => e.child(div().h(1).bg(t.border)).child(actionsEl(t, this, v)));
  }
}

// ---------- the hub ----------
export class Hub extends View {
  init(_p, _cx) { this.p = props() ?? {}; this.pending = null; this.msgs = {}; }
  render() {
    const t = theme();
    const inOverlay = Boolean(this.p.overlay);
    const list = toolList().slice();
    const live = list.filter((v) => v.state !== "off");
    const trouble = live.filter((v) => ["bad", "warn", "stale"].includes(v.state)).length;
    const card = (v) => v_flex().id("hc-" + v.id).w(v.wide ? 758 : 372).flex_none().gap(12).p(16).rounded(12).border(1).border_color(v.state === "bad" ? "#7f2d2d" : t.border).bg(t.surface).opacity(v.state === "off" ? 0.55 : 1)
      .child(cardHead(t, v, null))
      .when(Boolean(v.note), (e) => e.child(div().text_size(12).text_color(t.dim).child(v.note)))
      .child(v.wide
        ? h_flex().gap(28).items_start().child(v_flex().flex_1().min_w(0).gap(14).children(sectionEls(t, v, "left"))).child(v_flex().flex_1().min_w(0).gap(14).children(sectionEls(t, v, "right")))
        : v_flex().gap(12).children(sectionEls(t, v)))
      .when(v.actions.length > 0, (e) => e.child(div().h(1).bg(t.border)).child(actionsEl(t, this, v)));
    return v_flex().id("hub").size_full().bg(t.background).overflow_y_scroll()
      .child(h_flex().flex_none().h(60).px(22).gap(12).items_center().border_b(1).border_color(t.border)
        .child(div().text_size(18).font_semibold().text_color(t.foreground).child("Tools"))
        .child(div().text_size(12).text_color(trouble ? "#fbbf24" : COLORS.ok).child(live.length ? (trouble ? trouble + " need attention" : "All healthy") : "Nothing is running"))
        .child(div().flex_1())
        .when(inOverlay, (e) => e.child(btn(t, "hub-back", "Close", () => closeOverlay(this.p.overlay)))))
      .child(h_flex().flex_wrap().gap(14).p(22).items_start()
        .children(list.map(card))
        .when(!list.length, (e) => e.child(div().text_size(13).text_color(t.dim).child("No tools are installed here.")))
        .child(v_flex().w(372).flex_none().gap(6).p(16).rounded(12).border(1).border_color(t.border).child(div().text_size(14).font_semibold().text_color(t.muted).child("Add a tool"))
          .child(div().text_size(12).line_height(1.5).text_color(t.dim).child("Put a folder with a tool.json in chatdeck-data/tools. It appears in the bar and here. The format is in the mod's tools/README.md."))));
  }
}
