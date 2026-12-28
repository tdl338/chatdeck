// The right-click menu for a conversation in the sidebar: open, resume (ended ones), archive and delete.
// Archiving or deleting a running one closes its tab first (that ends the agent), so both ask before doing it.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { theme, props, closeOverlay, run, terminals, spaces, checking, exec } from "herdr";
import { S, setS, BIN, DATA, openCoord, btn, ICON, openConvo, openPast, resumePast, archivePast, deletePast, transcriptPath, convos, bridge, readJson, hiddenNow, hideItem, showItem, wakeItem } from "./common.js";
import { deleteTeam } from "./teamdo.js";
import { norm as hiddenOf, liveHidden, pastHidden } from "./hiding.js";
import { openCleanup } from "./cleanup.js";

export class RowMenu extends View {
  init(_p, cx) {
    this.p = props() ?? {};
    this.billing = false; // the input is for the billing project (ActivityWatch, lib/aw.js), not a new name
    this.projects = { teams: {}, spaces: {}, convos: {} };
    this.session = null;
    this.ask = null;
    this.busy = null;
    this.renaming = false;
    this.nameIn = InputState.new({ placeholder: "Name" });
    this.nameIn.on("submit", (_e, cx) => (this.billing ? this.setBilling(cx) : this.rename(cx)));
    // The billing projects already set, and the session id of the conversation this menu is for: read once, the menu is short-lived.
    cx?.spawn(async (cx) => {
      const j = await readJson(DATA() + "/aw/projects.json");
      this.projects = { teams: j?.teams || {}, spaces: j?.spaces || {}, convos: j?.convos || {} };
      this.session = this.p.kind === "live" ? (await bridge(this.p.addr))?.session_id ?? null : this.p.item?.session ?? null;
      cx.notify();
    });
  }
  // What the billing project is now: the label set for this team, space or conversation (empty: none set, time goes to its own name).
  billingNow() {
    const p = this.p;
    if (p.kind === "team") return this.projects.teams[p.team] || "";
    if (p.kind === "space") return this.projects.spaces[p.space]?.project || "";
    return this.session ? this.projects.convos[this.session] || "" : "";
  }
  // Saved by `team aw project set` (one writer, also used from the shell); an empty name clears it. It applies to time from now on.
  setBilling(cx) {
    const p = this.p, name = this.nameIn.value().trim();
    const kind = p.kind === "team" ? "team" : p.kind === "space" ? "space" : "convo";
    const id = kind === "team" ? p.team : kind === "space" ? p.space : this.session;
    if (!id) { this.close(); return; }
    const sp = kind === "space" ? spaces().find((s) => s.id === p.space) : null;
    const args = name ? ["aw", "project", "set", kind, id, name, ...(sp ? ["--space-name", sp.name, "--folder", sp.folder || ""] : [])] : ["aw", "project", "clear", kind, id];
    this.save(args, cx);
  }
  // Runs a team command and closes; when it fails the menu stays, with what was typed and the reason.
  async save(args, cx) {
    if (this.saving) return; this.saving = true; this.saveErr = null;
    const r = await exec("node", [BIN() + "/team.mjs", ...args], { timeout: 60000 }).catch((e) => ({ code: 1, stderr: String(e) }));
    this.saving = false;
    if (r.code === 0) { this.close(); return; }
    this.saveErr = "Not saved: " + (String(r.stderr || r.stdout || "").replace(/^team: /, "").trim().slice(0, 200) || "it gave no reason"); cx?.notify();
  }
  errLine(t) { return (e) => e.child(div().px(8).pb(4).text_size(12).line_height(1.4).text_color(t.blocked).child(this.saveErr)); }
  billingItem(t, id) {
    const cur = this.billingNow();
    return this.item(t, id, "edit", cur ? "Billing project: " + cur + "…" : "Billing project…", (cx) => { this.billing = true; this.renaming = true; this.nameIn.set_value(cur); this.nameIn.focus?.(); cx.notify(); });
  }
  currentName() {
    const p = this.p;
    if (p.kind === "space") return spaces().find((s) => s.id === p.space)?.name ?? p.name ?? "";
    if (p.kind === "team") return p.name ?? "";
    if (p.kind === "live") return convos().find((c) => c.address === p.addr)?.task ?? "";
    return S("sessSpace", {})[p.item?.session]?.task || p.item?.title || "";
  }
  // A running chat is its tab: renaming the tab is what the sidebar shows. An ended one keeps its name with Chatdeck.
  rename(cx) {
    const name = this.nameIn.value().trim();
    const p = this.p;
    if (name === this.currentName()) { this.close(); return; } // unchanged: don't pin the shown name as a fixed one
    if (p.kind === "team") { if (name) { this.save(["rename", name, "--team", p.team], cx); return; } }
    else if (p.kind === "space") run("space.rename", { id: p.space, name });
    else if (p.kind === "live") {
      const tab = convos().find((c) => c.address === p.addr)?.tab;
      if (tab) run("tab.rename", { id: tab, name });
    } else if (p.item?.session) {
      const rec = { ...S("sessSpace", {}) };
      rec[p.item.session] = { ...(rec[p.item.session] ?? { space: p.item.space, path: p.item.path }), task: name || undefined };
      setS("sessSpace", rec);
    }
    this.close();
  }
  close() { closeOverlay(this.p.overlay); }
  item(t, id, icon, label, onClick, danger) {
    return h_flex().id(id).h(30).px(10).gap(10).items_center().rounded(6).cursor_pointer().hover((h) => h.bg(t.hover))
      .text_size(13).text_color(danger ? t.blocked : t.foreground)
      .on_click((_e, cx) => onClick(cx))
      .child(svg(ICON(icon)).size(14).flex_none().text_color(danger ? t.blocked : t.muted)).child(label);
  }
  // Hide ("not now": nothing stops) or, for something hidden, Show in sidebar. `live`: how many agents in it keep running.
  hideItemRow(t, id, live) {
    const p = this.p, h = hiddenNow(), s = hiddenOf(h);
    if (p.system) return null; // the System area is developer mode's own
    const space = p.kind === "live" ? convos().find((c) => c.address === p.addr)?.space : p.item?.space;
    // In a hidden space the space is what is hidden: showing one conversation of it would do nothing.
    if ((p.kind === "live" || p.kind === "past") && s.spaces[space]) return null;
    const on = p.kind === "space" ? s.spaces[p.space] : p.kind === "team" ? s.teams[p.team] : p.kind === "live" ? liveHidden(h, p.addr) : pastHidden(h, p.item?.session);
    // The session as the menu read it when it opened; until then a running one is known by its terminal (lib/hiding.js relink).
    const what = p.kind === "space" ? { kind: "space", id: p.space } : p.kind === "team" ? { kind: "team", id: p.team }
      : p.kind === "live" ? { kind: "convo", addr: p.addr, session: this.session || undefined } : { kind: "convo", session: p.item?.session };
    if (on) return this.item(t, id, "show", "Show in sidebar", () => { showItem(what); this.close(); });
    return this.item(t, id, "hide", "Hide" + (live ? " · " + (live === 1 ? "1 agent keeps" : live + " agents keep") + " running" : ""), () => { hideItem(what); this.close(); });
  }
  // A running conversation: its log, then close its tab (which ends the agent) and wait for the terminal to go.
  async endLive(cx) {
    const addr = this.p.addr;
    const path = await transcriptPath(addr).catch(() => null);
    const session = path ? path.replace(/\\/g, "/").split("/").pop().replace(/\.jsonl$/, "") : null;
    const tab = convos().find((c) => c.address === addr)?.tab;
    if (tab) run("tab.close", { id: tab, confirmed: true });
    for (let i = 0; i < 25 && terminals().some((x) => x.address === addr && x.state === "live"); i++) await cx.sleep(200);
    return { path, session };
  }
  act(kind, cx) {
    const p = this.p, it = p.item;
    if (kind === "open") { if (p.kind === "past") openPast(it); else openConvo(p.addr); this.close(); return; }
    if (kind === "resume") { resumePast({ ...it, session: it.session, space: it.space, cwd: it.cwd }); this.close(); return; }
    if (kind === "unarchive") { archivePast(it.session, false); this.close(); return; }
    if (p.kind === "past" && kind === "archive") { archivePast(it.session, true); this.close(); return; }
    this.busy = kind === "delete" ? "Deleting…" : "Archiving…"; this.saveErr = null; cx.notify();
    cx.spawn(async (cx) => {
      let target = it;
      if (p.kind === "live") { const r = await this.endLive(cx); target = r.path ? { path: r.path, session: r.session } : null; }
      if (target) { if (kind !== "delete") archivePast(target.session, true);
        else if (!(await deletePast(target))) { this.busy = null; this.saveErr = "Not deleted: its log could not be moved to chatdeck-data/trash."; cx.notify(); return; } }
      this.close();
    });
  }
  // A space: start a conversation in it, rename it, or delete it (which ends its running terminals).
  spaceMenu(t, box) {
    const p = this.p;
    if (this.ask === "space") {
      const n = p.live || 0;
      const text = "Delete the space \"" + this.currentName() + "\"?" + (n ? " Its " + (n === 1 ? "running conversation stops" : n + " running conversations stop") + "." : "") + " Chat logs are kept, and search still finds them.";
      return box.child(div().px(8).pt(6).pb(4).text_size(12.5).line_height(1.4).text_color(t.foreground).child(text))
        .child(h_flex().px(6).pb(6).pt(2).gap(6).justify_end()
          .child(btn(t, "sp-no", "Cancel", () => this.close()))
          .child(btn(t, "sp-yes", "Delete", () => { run("space.close", { id: p.space, confirmed: true }); showItem({ kind: "space", id: p.space }); this.close(); }, "amber")));
    }
    return box
      .child(this.item(t, "sp-new", "plus", "New conversation", () => { wakeItem({ space: p.space }); run("tab.new", { space: p.space, argv: ["claude"] }); this.close(); }))
      .child(this.item(t, "sp-rename", "edit", "Rename…", (cx) => { this.renaming = true; this.nameIn.set_value(this.currentName()); this.nameIn.focus?.(); cx.notify(); }))
      .child(this.billingItem(t, "sp-bill"))
      .child(div().h(1).mx(6).my(2).bg(t.border))
      .child(this.hideItemRow(t, "sp-hide", p.live))
      .child(this.item(t, "sp-clean", "broom", "Clean up this space…", () => { this.close(); openCleanup(p.clean, p.space); }))
      .child(this.item(t, "sp-del", "trash", "Delete space…", (cx) => { this.ask = "space"; cx.notify(); }, true));
  }
  // A Coordination team: open it, rename it, or delete it (stops its sessions; its files go to chatdeck-data/trash/teams).
  teamMenu(t, box) {
    const p = this.p;
    if (this.ask === "team") {
      const n = p.live || 0;
      return box.child(div().px(8).pt(6).pb(4).text_size(12.5).line_height(1.4).text_color(t.foreground).child("Delete the team \"" + this.currentName() + "\"?" + (n ? " Its " + (n === 1 ? "running session stops" : n + " running sessions stop") + "." : "") + " Its log, board and questions move to chatdeck-data\\trash."))
        .when(Boolean(this.delErr), (e) => e.child(div().px(8).pb(4).text_size(12).text_color(t.blocked).child(this.delErr)))
        .child(h_flex().px(6).pb(6).pt(2).gap(6).justify_end()
          .child(btn(t, "tm-no", "Cancel", () => this.close()))
          .child(btn(t, "tm-yes", "Delete", (_e, cx) => { this.busy = "Deleting…"; cx.notify(); cx.spawn(async (cx) => { const r = await deleteTeam(p.team); if (r.ok) { this.close(); return; } this.busy = null; this.delErr = r.why; cx.notify(); }); }, "amber")));
    }
    return box
      .child(this.item(t, "tm-open", "coord", "Open", () => { openCoord(p.team); this.close(); }))
      .child(this.item(t, "tm-rename", "edit", "Rename…", (cx) => { this.renaming = true; this.nameIn.set_value(this.currentName()); this.nameIn.focus?.(); cx.notify(); }))
      .child(this.billingItem(t, "tm-bill"))
      .child(div().h(1).mx(6).my(2).bg(t.border))
      .when(!p.system, (e) => e.child(this.hideItemRow(t, "tm-hide", p.live)))
      .child(this.item(t, "tm-del", "trash", "Delete team…", (cx) => { this.ask = "team"; cx.notify(); }, true));
  }
  render(cx) {
    const t = theme();
    const p = this.p, live = p.kind === "live";
    const archived = !live && !!S("archived", {})[p.item?.session];
    const box = v_flex().id("rowmenu").w_full().p(4).gap(2).bg(t.popover ?? t.surface);
    if (this.busy) return box.child(div().px(10).py(8).text_size(13).text_color(t.muted).child(this.busy));
    if (this.renaming && this.billing) return box.child(div().px(8).pt(6).pb(4).text_size(12.5).line_height(1.4).text_color(t.foreground).child("Billing project for " + (p.kind === "space" ? "this space" : p.kind === "team" ? "this team" : "this conversation") + (p.kind === "team" || p.kind === "space" ? "" : " (instead of its team's or space's)")))
      .child(div().mx(6).py(4).px(8).rounded(7).border(1).border_color(t.border).bg(t.background).text_size(13).child(Input.new(this.nameIn))).when(Boolean(this.saveErr), this.errLine(t))
      .child(div().px(8).pb(2).text_size(11.5).line_height(1.4).text_color(t.dim).child("ActivityWatch bills your focused time to this name from now on. Empty: its own name."))
      .child(h_flex().px(6).pb(6).pt(4).gap(6).justify_end()
        .child(btn(t, "bl-no", "Cancel", () => this.close()))
        .child(btn(t, "bl-yes", "Save", (_e, cx) => this.setBilling(cx), "primary")));
    if (this.renaming) return box.child(div().px(8).pt(6).pb(4).text_size(12.5).text_color(t.foreground).child(p.kind === "space" ? "Rename this space" : p.kind === "team" ? "Rename this team" : "Rename this conversation"))
      .child(div().mx(6).py(4).px(8).rounded(7).border(1).border_color(t.border).bg(t.background).text_size(13).child(Input.new(this.nameIn))).when(Boolean(this.saveErr), this.errLine(t))
      .child(h_flex().px(6).pb(6).pt(4).gap(6).justify_end()
        .child(btn(t, "rn-no", "Cancel", () => this.close()))
        .child(btn(t, "rn-yes", "Rename", (_e, cx) => this.rename(cx), "primary")));
    if (p.kind === "space") return this.spaceMenu(t, box);
    if (p.kind === "team") return this.teamMenu(t, box);
    if (this.ask) {
      const del = this.ask === "delete";
      const text = live
        ? (del ? "Close this conversation and delete its log? The agent stops." : "Close this conversation and archive it? The agent stops; you can resume it later.")
        : "Delete this conversation? Its log moves to chatdeck-data\\trash.";
      return box.child(div().px(8).pt(6).pb(4).text_size(12.5).line_height(1.4).text_color(t.foreground).child(text)).when(Boolean(this.saveErr), this.errLine(t))
        .child(h_flex().px(6).pb(6).pt(2).gap(6).justify_end()
          .child(btn(t, "rm-no", "Cancel", () => this.close()))
          .child(btn(t, "rm-yes", del ? "Delete" : "Archive", (_e, cx) => this.act(this.ask, cx), "amber")));
    }
    const hideRow = archived ? null : this.hideItemRow(t, "rm-hide", live ? 1 : 0);
    return box
      .child(this.item(t, "rm-open", "chat", "Open", (cx) => this.act("open", cx)))
      .when(!live, (e) => e.child(this.item(t, "rm-resume", "rewind", "Resume", (cx) => this.act("resume", cx))))
      .child(this.item(t, "rm-rename", "edit", "Rename…", (cx) => { this.renaming = true; this.nameIn.set_value(this.currentName()); this.nameIn.focus?.(); cx.notify(); }))
      .when(Boolean(this.session), (e) => e.child(this.billingItem(t, "rm-bill")))
      .child(div().h(1).mx(6).my(2).bg(t.border))
      .when(Boolean(hideRow), (e) => e.child(hideRow))
      .child(archived ? this.item(t, "rm-unarch", "unarchive", "Unarchive", (cx) => this.act("unarchive", cx))
        : this.item(t, "rm-arch", "archive", live ? "Archive…" : "Archive", (cx) => { if (live) { this.ask = "archive"; cx.notify(); } else this.act("archive", cx); }))
      .child(this.item(t, "rm-del", "trash", "Delete…", (cx) => { this.ask = "delete"; cx.notify(); }, true));
  }
}
