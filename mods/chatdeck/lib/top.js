// The title bar: sidebar toggle, what you're looking at, search in the middle (VS Code style),
// the per-conversation Chat / Split / Terminal switch, and window buttons where the system has none.
import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, run, window, openOverlay, closeOverlay, nextCommand, checking, setWindowTitle, spaces, settings, layout } from "herdr";
import { useCx, currentAddress, onScreen, isCoord, isDash, openDash, dispatchQueues, convos, pastOf, ago, activeTab, isPast, openCoord, openConvo } from "./common.js";
import { openCopy } from "./copy.js";
import { openSetup, offerSetup } from "./setup.js";
import { openSkills } from "./skills.js";
import { pollNight } from "./night.js";
import { openNight, openNightView } from "./nightkit.js";
import { tellPhone } from "./phonenow.js";
import { doForPhone, sweepPhoneFiles } from "./phonedo.js";
import { openPhone } from "./phone.js";
import { pollReset } from "./nightlists.js";
import { pollTools, isHub, openHub, openToolPop } from "./tools.js";
import { awPoll, awTick, awTitle } from "./aw.js";
import { S, setS, currentConvo, viewOf, setView, applyView, toggleRail, railFolded, setRailFolded, canSplit, findNode, iconBtn, ICON, digestFloats } from "./common.js";

// Below this window width (logical px) the sidebar folds itself; it comes back when there's room again.
const NARROW = 900;

export function openSearch() {
  openOverlay({ mod: "chatdeck", props: { part: "search" }, kind: "popup", at: "top", offset: 4, width: 680, height: 560, frame: "none" });
}

// Commands, the window title and the per-conversation view live in the header (one copy).
function watch(view, cx) {
  view.lastTitle = null;
  cx.spawn(async () => { try { await offerSetup(); } catch {} });
  cx.timer.every(1000, (cx) => { useCx(cx); dispatchQueues(); awTick(cx); cx.spawn(async () => { try { await doForPhone(); } catch {} }); }); // the last one: what the phone page asks for
  // Night Shift (lib/night.js): the time left in the sidebar, and the Morning Briefing when a shift has ended.
  cx.spawn(async () => { try { await pollNight(true); } catch {} });
  cx.timer.every(5000, (cx) => { if (onScreen()) cx.spawn(async () => { try { await pollNight(); } catch {} }); });
  cx.timer.every(5000, (cx) => { cx.spawn(async () => { try { await pollReset(); } catch {} }); }); // also while the window is minimized: that is when a message helps
  cx.timer.every(10000, (cx) => { cx.spawn(async () => { try { await tellPhone(); } catch {} }); }); // the phone page; nothing happens while it is off
  const tidy = (cx) => cx.spawn(async () => { try { await sweepPhoneFiles(); } catch {} }); tidy(cx); cx.timer.every(6 * 3600e3, tidy);
  // The micro tools (lib/tools.js): read their status files every couple of seconds and publish what changed.
  cx.spawn(async () => { try { await pollTools(); } catch {} });
  cx.timer.every(2000, (cx) => { if (onScreen()) cx.spawn(async () => { try { await pollTools(); } catch {} }); });
  // ActivityWatch (lib/aw.js): its config and billing projects, read now and then; the title and focus file follow them. Off: nothing is written.
  cx.spawn(async () => { try { if (await awPoll()) cx.notify(); } catch {} });
  cx.timer.every(2000, (cx) => { cx.spawn(async () => { try { if (await awPoll()) cx.notify(); } catch {} }); });
  view.lastAddr = undefined; // the first tick applies the view (the layout may have been saved in Split)
  setS("digestWin", null); // a card left over from before this copy started closes itself
  cx.timer.every(300, (cx) => {
    fitWindow(view);
    fitDigest(view);
    // Another tab was brought up (a key, a new agent, a notification) while an ended conversation was open: follow it.
    const tabNow = activeTab();
    if (tabNow !== view.lastTab) { const was = view.lastTab; view.lastTab = tabNow; if (was !== undefined && isPast(S("cur", null))) { setS("past", null); setS("cur", null); } }
    const a = currentAddress();
    if (a === view.lastAddr) return;
    // The hub and the Dashboard stay open until "Back to chat" or you pick a conversation (openConvo closes it): a focus change alone doesn't.
    if (isHub() || isDash()) { view.lastAddr = a; if (a && S("cur", null) !== a) setS("cur", a); return; }
    // Focus moved to another agent from outside (a key, a notification) while Coordination was up: show it.
    // A conversation that ended and handed over to its neighbour doesn't count.
    const moved = view.lastAddr && convos().some((c) => c.address === view.lastAddr);
    view.lastAddr = a;
    if (a && S("cur", null) !== a) setS("cur", a);
    if (a && isCoord() && moved) { setS("mode", "convo"); run("layout.select", { stack: "main", child: "convo" }); }
    if (a && (!isCoord() || moved)) applyView(viewOf(a));
    else if (!isCoord()) applyView("chat");
    cx.notify();
  });
  cx.spawn(async (cx) => {
    for (;;) {
      const c = await nextCommand();
      const cv = currentConvo();
      if (c === "search") openSearch();
      else if (c === "copy" && currentAddress()) openCopy(currentAddress());
      else if (c === "toggle-rail") toggleRail();
      else if (c === "toggle-panel") togglePanel();
      else if (c.startsWith("pop-")) openOverlay({ mod: "chatdeck", props: { part: "pop", kind: c.slice(4), addr: currentAddress() }, kind: "popup", at: { x: 380, y: 420 }, width: 340, height: c === "pop-frugal" ? 600 : 420 });
      else if (c.startsWith("view-") && cv) setView(cv.address, c.slice(5));
      // "chatdeck.open-t4w" shows that conversation (a team member too); "chatdeck.coord" shows Coordination. For scripts and tests.
      else if (c.startsWith("open-")) openConvo(c.slice(5));
      else if (c === "setup") openSetup();
      else if (c === "night") openNight();
      else if (c === "reset-lists") openNight({ cards: true });
      else if (c === "night-view") openNightView();
      else if (c === "skills") openSkills();
      else if (c === "phone") openPhone();
      else if (c === "coord") openCoord();
      else if (c === "hub") openHub();
      else if (c === "dashboard") openDash();
      else if (c.startsWith("tool-")) openToolPop(c.slice(5)); // "chatdeck.tool-memguard" opens that tool's card
      cx.notify();
    }
  });
}

// The window's width settled at a new value: fold the sidebar when it gets narrow, bring it back when it
// was folded here and there's room again, and re-fit Split's terminal.
function fitWindow(view) {
  const w = view.winW;
  if (!w) return;
  // The sidebar's width counts too: dragging or folding it changes the room Split has.
  const key = w + ":" + (findNode(layout(), "rail")?.size?.px ?? 0);
  if (key === view.fitKey) { view.fitSeen = key; return; }
  if (key !== view.fitSeen) { view.fitSeen = key; return; } // still changing: wait for it to hold for a beat
  view.fitKey = key;
  if (Math.abs(w - S("winW", 0)) > 4) setS("winW", w);
  const narrow = w < NARROW;
  if (narrow !== view.narrow) {
    view.narrow = narrow;
    if (narrow && !railFolded()) { setRailFolded(true); setS("railAuto", true); }
    else if (!narrow && railFolded() && S("railAuto", false)) { setS("railAuto", false); setRailFolded(false); }
  }
  const cv = currentConvo();
  if (cv && !isCoord() && viewOf(cv.address) === "split") applyView("split");
}

// "While you were away" with the terminal on screen: a floating card kept at the bottom right of the conversation
// area (above the status bar), over the terminal. It's placed by its top left, so it's put again when its size,
// the window or the zoom changes.
function fitDigest(view) {
  const dg = S("digest", null), a = currentAddress();
  const W = S("winW", 0), H = S("winH", 0);
  const want = dg && dg.mode !== "closed" && a && dg.addr === a && !isCoord() && digestFloats(a) && W && H;
  if (!want) { if (view.dgWin) { closeOverlay(view.dgWin); view.dgWin = null; view.dgKey = null; setS("digestWin", null); } return; }
  const z = Number(settings().zoom) || 1;
  const big = dg.mode === "big";
  const sz = S("digestSize", {})[big ? "big" : "small"] ?? { w: big ? 420 : 340, h: big ? 300 : 196 };
  // Right edge: the window less the work area's 6 px padding; bottom edge: above the 64 px status bar and its gap. Then the card's own 14 px margin.
  const x = Math.round((W - 6 - 14 - sz.w) * z), y = Math.round(Math.max(90, H - 64 - 6 - 14 - sz.h) * z);
  const key = [a, dg.mode, x, y].join(":");
  if (key === view.dgKey) { view.dgSeen = key; return; }
  if (view.dgWin && key !== view.dgSeen) { view.dgSeen = key; return; } // still changing: wait a beat
  if (view.dgWin) closeOverlay(view.dgWin);
  view.dgKey = key; view.dgSeen = key;
  view.dgWin = openOverlay({ mod: "chatdeck", props: { part: "digest" }, kind: "window", frame: "none", at: { x, y } });
  setS("digestWin", view.dgWin);
}

// The right-hand panel: the terminal beside the chat, or the Coordination log.
export function togglePanel() {
  if (isCoord()) { const k = S("coordNarrow", false) ? "coordLogN" : "coordLog"; setS(k, !S(k, k === "coordLog")); return; }
  const cv = currentConvo();
  if (!cv || viewOf(cv.address) === "terminal") return;
  setView(cv.address, viewOf(cv.address) === "chat" ? "split" : "chat");
}
const panelUsable = () => { if (isCoord()) return true; const cv = currentConvo(); return !!cv && viewOf(cv.address) !== "terminal"; };
const panelOpen = () => isCoord() ? (S("coordNarrow", false) ? S("coordLogN", false) : S("coordLog", true)) : (() => { const cv = currentConvo(); return cv ? viewOf(cv.address) !== "chat" : false; })();

// The header bar: only the global things. Sidebar and panel toggles, search in the middle, window buttons.
export class Header extends View {
  init(_p, cx) {
    if (checking()) return;
    watch(this, cx);
  }
  render() {
    const t = theme();
    const w = window();
    const coord = isCoord();
    const cv = currentConvo();
    const past = !coord && !cv ? pastOf(currentAddress()) : null;
    const title = coord ? "Coordination" : cv ? cv.task : past ? (S("sessSpace", {})[past.session]?.task || past.title || "Ended conversation") : "Herdr";
    // With the ActivityWatch title on (team aw on), the window title also says team, space, branch and billing project (lib/aw.js).
    const winTitle = (!checking() && awTitle()) || title + " · Herdr";
    if (!checking() && winTitle !== this.lastTitle) { this.lastTitle = winTitle; setWindowTitle(winTitle); }
    const winBtn = (id, icon, cmd) => div().id(id).w(44).h_full().flex().items_center().justify_center().text_color(t.muted).cursor_pointer()
      .hover((h) => h.bg(id === "w-close" ? "#c42b1c" : t.hover).text_color(id === "w-close" ? "#ffffff" : t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run(cmd)).child(svg(ICON(icon)).size(11));
    const side = (fill) => h_flex().flex_1().min_w(0).items_center().gap(4).child(fill);
    const folded = railFolded();
    return h_flex().id("header").size_full().bg(t.chrome).border_b(1).border_color(t.border).items_center().gap(8)
      .on_size_change((s) => { const z = Number(settings().zoom) || 1; this.winW = Math.round(s.width / z); })
      .pl(w?.platform === "macos" && !w?.fullscreen ? 80 : 8)
      // On Windows the frame covers the top pixel row of a window with no title bar (not when maximized): make up for it so the search bar sits centered (2 px of padding moves the centre down 1 px).
      .when(w?.platform === "windows" && !w?.maximized && !w?.fullscreen, (e) => e.pt(2 / (Number(settings().zoom) || 1)))
      .child(side(h_flex().gap(2).items_center()
        .child(iconBtn(t, folded ? "rail-show" : "rail-hide", ICON("sidebar-left"), folded ? "Show sidebar (Ctrl+Shift+B)" : "Hide sidebar (Ctrl+Shift+B)", () => toggleRail()))))
      .child(h_flex().id("search").flex_1().min_w(160).max_w(460).h(26).px(10).gap(8).items_center().justify_center().rounded(7).border(1).border_color(t.border).bg(t.surface).text_color(t.dim).cursor_pointer()
        .hover((h) => h.text_color(t.muted))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click(() => openSearch())
        .child(svg(ICON("search")).size(13).flex_none()).child(div().truncate().text_size(12.5).child("Search all chats"))
        .when((this.winW ?? 1000) >= 700, (e) => e.child(div().flex_none().text_size(11).font_family("JetBrains Mono").text_color(t.dim).child("Ctrl+Shift+K"))))
      .child(side(h_flex().flex_1().justify_end().items_center().gap(2)
        // Only where it does something: the log in Coordination, the side terminal in Chat or Split (not Terminal, not without a conversation).
        .when(panelUsable(), (e) => e.child(iconBtn(t, "panel-" + (coord ? "c" : "v") + (panelOpen() ? "1" : "0"), ICON("sidebar-right"), coord ? (panelOpen() ? "Hide the log" : "Show the log") : (panelOpen() ? "Hide the terminal" : "Show the terminal beside the chat"), () => togglePanel())))
        .when(Boolean(w?.buttons), (e) => e.child(div().w(6)).child(winBtn("w-min", "win-min", "window.minimize")).child(winBtn("w-max", "win-max", "window.maximize")).child(winBtn("w-close", "win-close", "window.close")))
        .when(!w?.buttons, (e) => e.pr(8))));
  }
}

// The action bar, over the main area: what you're looking at, and its view.
export class Top extends View {
  render() {
    const t = theme();
    const coord = isCoord();
    const cv = currentConvo();
    const view = cv ? viewOf(cv.address) : "chat";
    const sp = cv ? spaces().find((s) => s.id === cv.space) : null;
    const past = !coord && !cv ? pastOf(currentAddress()) : null;
    const psp = past ? spaces().find((s) => s.id === past.space) : null;
    const title = coord ? "Coordination" : cv ? cv.task : past ? (S("sessSpace", {})[past.session]?.task || past.title || "Ended conversation") : "No conversation";
    // Only on the member's own page: back in Coordination the member is still the current conversation.
    const mem = !coord ? cv?.member : null;
    const sub = coord ? "teams and their sessions" : mem ? [mem.team, mem.role, [mem.model, mem.effort].filter(Boolean).join(" · ")].filter(Boolean).join(" · ") : cv ? [cv.appName, sp?.name, sp?.branch].filter(Boolean).join(" · ") : past ? ["Ended " + ago(past.mtime) + " ago", psp?.name].filter(Boolean).join(" · ") : "";
    // Tight on room: the switch goes icon-only, then the subtitle goes, so the title keeps its width.
    const w = this.w ?? 800;
    const icons = w < 560, noSub = w < 440;
    const roomy = canSplit();
    const seg = (id, label, icon) => {
      const on = view === id;
      const off = id === "split" && !roomy;
      return h_flex().id("v-" + id + (icons ? "i" : "") + (off ? "x" : "")).h(26).px(icons ? 9 : 10).gap(6).items_center().rounded(6).cursor_pointer().text_size(12.5)
        .bg(on ? t.raised : "#00000000").text_color(on ? t.foreground : t.dim).when(off, (e) => e.opacity(0.45)).hover((h) => h.text_color(t.foreground))
        .tooltip(off ? "Split needs a wider window: the chat shows alone until there's room" : label + " view for this conversation (Ctrl+Alt+" + ({ chat: 1, split: 2, terminal: 3 })[id] + ")")
        .on_click(() => cv && setView(cv.address, id))
        .child(svg(ICON(icon)).w(15).h(13)).when(!icons, (e) => e.child(label));
    };
    return h_flex().id("action").size_full().px(8).gap(10).items_center()
      .on_size_change((s, cx) => { const z = Number(settings().zoom) || 1; const nw = Math.round(s.width / z); if (Math.abs(nw - (this.w ?? 0)) > 2) { this.w = nw; cx.notify(); } })
      // A team member opened full screen: back to its team in Coordination.
      .when(Boolean(mem), (e) => e.child(h_flex().id("back-coord").flex_none().h(26).px(8).gap(6).items_center().rounded(6).cursor_pointer().text_size(12.5).text_color(t.dim)
        .hover((h) => h.bg(t.hover).text_color(t.foreground)).tooltip("Back to the team in Coordination")
        .on_click(() => openCoord(mem.team))
        .child(div().child("←")).child(svg(ICON("coord")).size(13)).when(!icons, (x) => x.child("Coordination"))))
      .child(div().flex_shrink_1().min_w(0).truncate().text_size(14).font_semibold().text_color(t.foreground).child(title))
      .when(!noSub, (e) => e.child(div().flex_1().w(0).min_w(0).truncate().text_size(12).text_color(t.dim).child(sub)))
      .when(noSub, (e) => e.child(div().flex_1()))
      .when(!coord && Boolean(cv || past), (e) => e.child(h_flex().id("copy-menu" + (icons ? "i" : "")).flex_none().h(28).px(icons ? 8 : 10).gap(6).items_center().rounded(7).cursor_pointer().text_size(12.5).text_color(t.dim)
        .hover((h) => h.bg(t.hover).text_color(t.foreground)).tooltip("Copy code, replies or the terminal's text")
        .on_click(() => openCopy(currentAddress()))
        .child(svg(ICON("copy")).size(13)).when(!icons, (x) => x.child("Copy"))))
      .when(!coord && Boolean(cv), (e) => e.child(h_flex().flex_none().p(2).gap(2).rounded(8).border(1).border_color(t.border).bg(t.surface)
        .child(seg("chat", "Chat", "chat")).child(seg("split", "Split", "split")).child(seg("terminal", "Terminal", "terminal"))));
  }
}
