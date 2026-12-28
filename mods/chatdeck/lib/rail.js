// The left sidebar: the Dashboard (its badge goes to the next thing that needs you), Coordination and its teams, then spaces as
// folding sections with their agents (newest update first), unread counts and drafts.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import { spaces, terminals, theme, run, exec, checking, settings, openOverlay, readTextFile, writeTextFile, setAgentOrder, pickFolder } from "herdr";
import { openDev } from "./dev.js";
import { S, setS, setSelOf, patchS, teamLog, listTeams, openAsks, liveMembers, shortcutOf, onScreen, helperJob, convos, currentAddress, openConvo, openCoord, openDash, isDash, statusColor, statusWord, dot, ago, iconBtn, ICON, viewOf, railFolded, toggleRail, setRailFolded, BIN, DATA, watchStale, readJson, isCoord, CLAUDE, encodeCwd, transcriptPath, isPast, openPast, btn, bridge, hiddenNow, setHidden, wakeItem } from "./common.js";
import { visibility, agentOrder, relink, cleanable, norm as hiddenOf } from "./hiding.js";
import { openCleanup } from "./cleanup.js";
import { openSetup } from "./setup.js";
import { openSkills } from "./skills.js";
import { openReport } from "./report.js";
import { openPhone } from "./phone.js";
import { openNight, openNightView } from "./nightkit.js";

const ROW = 44;
// Terminals that appear this soon after the sidebar starts are Herdr bringing back what was open, not work someone started.
const SETTLE = 15000;
// The sidebar runs the window's full height under the 37 px header: that's how the other parts learn the height.
const noteH = (s, z) => { const h = Math.round(s.height / z) + 37; if (Math.abs(h - S("winH", 0)) > 3) setS("winH", h); };

export class Rail extends View {
  init(_p, cx) {
    this.attI = 0;
    this.teams = [];
    this.watched = {};
    this.last = {};
    this.drag = null;
    if (checking()) return;
    this.hist = [];
    this.histOpen = {};
    this.hidOpen = {}; // the hidden spaces unfolded in the Hidden list
    this.bornAt = Date.now(); this.seen = new Set(); this.fresh = new Set();
    this.loadTeams(cx);
    this.loadHistory(cx);
    // Updates: tagged releases only, looked up at most once a day (update.mjs caches the answer); never installed by itself.
    this.upd = null; this.updOpen = false; this.updLater = false; this.updBusy = false; this.updMsg = null; this.updErr = null; this.updChecking = false; this.updCheckMsg = null;
    this.checkUpdate(cx);
    cx.timer.every(3 * 3600 * 1000, (cx) => this.checkUpdate(cx));
    // Past conversations and team badges are only for the screen: while the window is hidden they wait, and they're
    // read again the moment it shows (track notices).
    cx.timer.every(30000, (cx) => { if (onScreen()) this.loadHistory(cx); });
    cx.timer.every(500, (cx) => this.track(cx));
    cx.timer.every(10000, (cx) => { if (onScreen()) this.loadTeams(cx); });
  }

  checkUpdate(cx) {
    // Reports: Claude Code deletes old conversation files, so the counts are kept once a day (report.mjs decides whether it's time).
    exec("node", [BIN() + "/report.mjs", "collect"], { timeout: 900000 })?.catch?.(() => {});
    cx.spawn(async (cx) => {
      try { this.upd = JSON.parse((await exec("node", [BIN() + "/update.mjs", "check"])).stdout || "null"); } catch { this.upd = null; }
      cx.notify();
    });
  }
  updateCmd(args, cx, then) {
    cx.spawn(async (cx) => {
      let r = null;
      try { r = JSON.parse((await exec("node", [BIN() + "/update.mjs", ...args])).stdout || "null"); } catch (e) { r = { ok: false, error: String(e).slice(0, 200) }; }
      then(r); cx.notify();
    });
  }

  // Counts updates for conversations you're not looking at: each status change is one.
  track(cx) {
    const vis = onScreen();
    if (vis && this.hidden) { this.loadTeams(cx); this.loadHistory(cx); }
    this.hidden = !vis;
    // A conversation started or ended, or the spaces changed (they arrive a moment after the app starts): list the past ones again.
    const key = convos().map((c) => c.address).join(",") + "|" + spaces().map((s) => s.id + ":" + (s.folder || "")).join(",");
    if (key !== this.liveKey) { this.liveKey = key; this.loadHistory(cx); }
    this.noteFresh();
    const cur = !isCoord() && !isDash() ? currentAddress() : null;
    if (cur !== this.lastCur) { this.lastCur = cur; cx.notify(); }
    const unread = { ...S("unread", {}) };
    let dirty = false;
    for (const c of convos()) {
      const prev = this.last[c.address];
      this.last[c.address] = c.status;
      if (prev === undefined || prev === c.status) continue;
      if (c.address === cur) continue;
      unread[c.address] = (unread[c.address] || 0) + 1;
      dirty = true;
    }
    if (cur && unread[cur]) { delete unread[cur]; dirty = true; }
    if (dirty) setS("unread", unread);
  }

  // A conversation started in a hidden space, from anywhere (a key, a fork, another part): the space is shown again.
  noteFresh() {
    for (const c of convos()) {
      if (this.seen.has(c.address)) continue;
      this.seen.add(c.address);
      if (Date.now() - this.bornAt < SETTLE) continue;
      this.fresh.add(c.address);
      wakeItem({ space: c.space });
    }
  }
  // Hidden conversations follow their session: the terminal running each is looked up again (lib/hiding.js relink).
  async relinkHidden() {
    if (!Object.keys(hiddenOf(hiddenNow()).convos).length) return;
    const live = [];
    for (const c of convos()) if (c.isClaude) live.push({ addr: c.address, session: (await bridge(c.address).catch(() => null))?.session_id, fresh: this.fresh.has(c.address) });
    setHidden(relink(hiddenNow(), live));
    // Only its first look decides: hidden later on, it stays hidden.
    for (const c of live) if (c.session) this.fresh.delete(c.addr);
  }

  // Past conversations: every Claude Code session log for the spaces' folders that no live terminal is using.
  // Each live one is remembered with its space and name, so once it ends it's listed in the space it ran in.
  loadHistory(cx) {
    if (this.histBusy) { this.histAgain = true; return; }
    this.histBusy = true;
    cx.spawn(async (cx) => {
      try {
        const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
        const live = new Set();
        const rec = { ...S("sessSpace", {}) };
        let dirty = false;
        for (const c of convos()) {
          if (!c.isClaude) continue;
          const p = await transcriptPath(c.address).catch(() => null);
          if (!p) continue;
          live.add(norm(p));
          const sess = p.replace(/\\/g, "/").split("/").pop().replace(/\.jsonl$/, "");
          const task = c.task && c.task !== "New conversation" ? c.task : rec[sess]?.task;
          if (rec[sess]?.space !== c.space || rec[sess]?.task !== task || rec[sess]?.path !== p) { rec[sess] = { space: c.space, task, path: p }; dirty = true; }
        }
        // A team member runs without a tab, so it isn't among the conversations: its log is in use all the same.
        for (const x of terminals()) if (x.state === "live" && x.labels?.team) { const p = await transcriptPath(x.address).catch(() => null); if (p) live.add(norm(p)); }
        if (dirty) setS("sessSpace", rec);
        await this.relinkHidden();
        const sp = spaces();
        const dirs = [...new Set(sp.filter((s) => s.folder && !s.machine).map((s) => CLAUDE() + "/projects/" + encodeCwd(s.folder)))];
        const files = Object.values(rec).map((r) => r.path).filter(Boolean);
        const reqPath = DATA() + "/history-req.json";
        // Herdr's own write (atomic; it needs the current contents, so read them first and retry once if they changed).
        const req = JSON.stringify({ dirs, files, cache: DATA() + "/history-cache.json" });
        for (let i = 0; i < 2; i++) { try { const old = await readTextFile(reqPath).catch(() => null); if (old !== req) await writeTextFile(reqPath, req, old); break; } catch {} }
        // Through the helper when it's there; else the script reads the request file written above.
        const viaHelper = await helperJob("history", { dirs, files, cache: DATA() + "/history-cache.json" }, 60000, cx);
        const r = viaHelper != null ? { stdout: viaHelper } : await exec("node", [BIN() + "/history.mjs", reqPath], { timeout: 60000 });
        const items = JSON.parse(r.stdout || "{}").items || [];
        const byFolder = new Map(sp.filter((s) => s.folder).map((s) => [norm(s.folder), s.id]));
        const ids = new Set(sp.map((s) => s.id));
        this.hist = items.filter((it) => !live.has(norm(it.path))).map((it) => {
          const k = rec[it.session];
          const space = k?.space && ids.has(k.space) ? k.space : byFolder.get(norm(it.cwd));
          return { ...it, space, name: k?.task || it.title || it.first || "Untitled conversation" };
        }).filter((it) => it.space);
      } catch {}
      this.histBusy = false;
      if (this.histAgain) { this.histAgain = false; this.loadHistory(cx); }
      cx.notify();
    });
  }

  // Right-click on a conversation (running or ended): open, resume, archive, delete.
  // A new space starts where you choose: a folder picker first; cancelling it makes nothing.
  newSpace(cx) {
    cx.spawn(async () => {
      const folder = await pickFolder({ prompt: "Start the space here" }).catch(() => null);
      if (folder) run("space.new", { folder });
    });
  }
  menu(spec) { openOverlay({ mod: "chatdeck", props: { part: "rowmenu", ...spec }, kind: "popup", width: 250, height: 250 }); }

  spaceMenu(s, running) { this.menu({ kind: "space", space: s.id, name: s.name, live: running, clean: this.cleanList(s.id) }); }
  // What Clean up lists, for every space or one: the ended conversations with their space's name, whatever their age.
  cleanList(space = null) {
    const names = new Map(spaces().map((s) => [s.id, s.name]));
    return cleanable(this.hist, { h: hiddenNow(), archived: S("archived", {}), space })
      .map((it) => ({ session: it.session, space: it.space, spaceName: names.get(it.space) || "", name: S("sessSpace", {})[it.session]?.task || it.name, mtime: it.mtime }));
  }

  // The last row of the list: everything hidden, folded until opened. A hidden space unfolds to what is in it, so it can be opened and read.
  hiddenList(t, vis, { all, cur, newest, liveRow, teamRow }) {
    const isOpen = S("hiddenOpen", false);
    const box = v_flex().id("hidden-list").flex_none().gap(2)
      .child(div().flex_none().h(1).mx(8).my(6).bg(t.border))
      .child(h_flex().id("hidden-head").flex_none().h(32).pl(10).pr(8).gap(8).items_center().rounded(8).cursor_pointer().hover((h) => h.bg(t.hover))
        .on_click(() => setS("hiddenOpen", !isOpen))
        .child(svg(ICON(isOpen ? "chevron-down" : "chevron")).size(12).flex_none().text_color(t.dim))
        .child(div().flex_1().text_size(12.5).text_color(t.dim).child("Hidden (" + vis.count + ")")));
    if (!isOpen) return box;
    const archived = S("archived", {});
    const spaceItem = (id) => {
      const s = spaces().find((x) => x.id === id), mine = all.filter((c) => c.space === id).sort(newest), unfolded = this.hidOpen[id] === true;
      const ended = this.hist.filter((it) => it.space === id && !archived[it.session]);
      return v_flex().flex_none()
        .child(h_flex().id("hsp-" + id).flex_none().h(34).pl(14).pr(8).gap(8).items_center().rounded(8).cursor_pointer().hover((h) => h.bg(t.hover))
          .tooltip((s.folder || s.name) + " · hidden · right-click to show in sidebar")
          .on_click((_e, cx) => { this.hidOpen[id] = !unfolded; cx.notify(); })
          .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.spaceMenu(s, mine.length); })
          .child(svg(ICON(unfolded ? "chevron-down" : "chevron")).size(12).flex_none().text_color(t.dim))
          .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.muted).child(s.name))
          .child(h_flex().gap(3).children(mine.slice(0, 5).map((c) => dot(statusColor(t, c.status), 7)))))
        .when(unfolded, (e) => e.children(mine.filter((c) => !vis.convo(c)).map(liveRow)).children(ended.map((it) => this.pastRow(t, it, cur, false)))
          .when(!mine.length && !ended.length, (x) => x.child(div().pl(34).py(4).text_size(12).text_color(t.dim).child("No agents yet"))));
    };
    return box.children(vis.items.spaces.map(spaceItem))
      .children(this.teams.filter((tm) => vis.items.teams.includes(tm.id)).map(teamRow))
      .children([...vis.items.live].sort(newest).map(liveRow))
      .children(vis.items.past.map((it) => this.pastRow(t, it, cur, false)));
  }

  pastRow(t, it, cur, archived) {
    const sel = cur === "past:" + it.session;
    return h_flex().id("past-" + it.session).flex_none().h(40).pl(30).pr(8).gap(10).items_center().rounded(8).cursor_pointer()
      .when(sel, (e) => e.bg(t.raised)).hover((h) => h.bg(sel ? t.raised : t.hover))
      .tooltip(it.name + " · ended" + (archived ? ", archived" : "") + " · right-click for more")
      .on_click(() => openPast(it))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.menu({ kind: "past", item: { session: it.session, path: it.path, cwd: it.cwd, space: it.space, title: it.title, mtime: it.mtime } }); })
      .child(div().size(8).rounded_full().flex_none().border(1).border_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(sel ? t.foreground : t.dim).child(S("sessSpace", {})[it.session]?.task || it.name))
      .child(div().text_size(11).font_family("JetBrains Mono").text_color(t.dim).child(ago(it.mtime)));
  }

  // The Chatdeck team: made (without a lead) the first time, its lead started if it isn't running, then shown in Coordination's screen.
  startSystem(cx) {
    if (this.sysBusy) return; this.sysBusy = true; this.sysErr = null; cx.notify();
    cx.spawn(async (cx) => {
      const r = await exec("node", [BIN() + "/heal.mjs", "lead"]).catch((e) => ({ code: 1, stderr: String(e) }));
      let j = null; try { j = JSON.parse(r.stdout); } catch {}
      this.sysBusy = false;
      if (j?.team) { this.loadTeams(cx); openCoord(j.team); }
      else this.sysErr = "Not started: " + (String(j?.error || r.stderr || "").trim().slice(0, 240) || "it gave no reason");
      cx.notify();
    });
  }
  async loadTeams(cx) {
    cx.spawn(async (cx) => {
      try {
        // Read here, not by node processes (one per team every 10 seconds); a log is read again only for what it gained.
        const list = await listTeams();
        for (const tm of list) {
          tm.log = await teamLog(tm.id);
          // A hidden team comes back while a question of its waits for you; a shown one doesn't need the count here.
          if (hiddenOf(hiddenNow()).teams[tm.id]) tm.asks = await openAsks(tm.id);
          // A team with live members has its watchdog running: checked once per team while Herdr is up ("team watch"
          // starts one only if none runs). Coordination used to do this for the team it showed, even while hidden.
          // Not a self-test's throwaway team: it runs without a watchdog on purpose, and one started here outlived it.
          // Not only once per session (T148): a watchdog that died or hung later is started again: "team watch" replaces one
          // whose beat in watch.json is older than 2 minutes, and is asked at most once a minute.
          if (!tm.id.startsWith("selftest-") && terminals().some((x) => x.state === "live" && x.labels?.team === tm.id)) {
            const w = this.watched[tm.id];
            if (!w || (Date.now() - w > 60000 && (await watchStale(DATA())))) {
              this.watched[tm.id] = Date.now();
              exec("node", [BIN() + "/team.mjs", "watch", "--team", tm.id]).catch(() => {});
            }
          }
        }
        this.teams = list;
        this.dev = (await readJson(DATA() + "/config.json"))?.developer === true; // developer mode (team dev on): System is for people who work on Chatdeck
      } catch { this.teams = []; }
      cx.notify();
    });
  }

  // What is shown and what is hidden now (lib/hiding.js), from the live conversations, the ended ones and the teams.
  vis(all = convos()) {
    return visibility(hiddenNow(), { spaces: spaces(), live: all, past: this.hist, teams: this.teams.filter((tm) => !tm.system), archived: S("archived", {}),
      members: liveMembers() });
  }

  // Something hidden counts only when it needs you, not when it finishes.
  attention(vis = this.vis()) {
    const items = [];
    for (const c of convos()) {
      if (!vis.convo(c)) continue;
      if (c.status === "blocked") items.push({ kind: "convo", addr: c.address, label: c.task + " · needs you", n: 1 });
      else if (c.status === "done") items.push({ kind: "convo", addr: c.address, label: c.task + " · done", n: 1 });
    }
    const listed = new Set(convos().map((c) => c.address));
    for (const tm of terminals()) {
      if (tm.state !== "live" || !tm.labels?.team || listed.has(tm.address)) continue;
      if (tm.status === "blocked") items.push({ kind: "team", team: tm.labels.team, addr: tm.address, label: (tm.labels["chatdeck.name"] || tm.address) + " · needs you", n: 1 });
    }
    return items;
  }

  goNext(items) {
    if (!items.length) return;
    const cur = currentAddress();
    let i = this.attI % items.length;
    for (let k = 0; k < items.length; k++) { const j = (this.attI + k) % items.length; if (items[j].addr !== cur) { i = j; break; } }
    const it = items[i];
    this.attI = i + 1;
    if (it.kind === "team") { setSelOf(it.team, it.addr); openCoord(it.team); } else openConvo(it.addr);
  }

  teamUnread(tm) { const seen = S("teamSeen", {})[tm.id] || ""; return (tm.log || []).filter((e) => e.t > seen).length; }

  render(cx) {
    const t = theme();
    const folded = railFolded();
    const all = convos();
    const cur = !isCoord() && !isDash() ? currentAddress() : null;
    const unread = S("unread", {});
    const drafts = S("draftFlags", {});
    const vis = this.vis(all);
    const att = this.attention(vis).filter((x) => x.addr !== cur);
    const attN = att.length;
    const sysIds = new Set(this.teams.filter((tm) => tm.system).map((tm) => tm.id));
    const allMembers = terminals().filter((x) => x.state === "live" && x.labels?.team);
    const shownTeams = this.teams.filter((tm) => !tm.system && vis.team(tm));
    const awayTeams = new Set(vis.items.teams);
    const everyMember = allMembers.filter((x) => !sysIds.has(x.labels.team)); // Coordination's; the system team's are under System
    const teamMembers = everyMember.filter((x) => !awayTeams.has(x.labels.team));
    const spAll = spaces();
    const sp = spAll.filter((s) => vis.space(s.id)); // a hidden space with an agent that needs you is shown with only that agent
    const open = S("open", {});
    const arranging = !!this.arranging;

    if (folded) {
      return v_flex().id("rail").size_full().bg(t.chrome).items_center()
        .on_size_change((s, cx) => { const z = Number(settings().zoom) || 1; if (s.width / z >= 160 && railFolded()) setS("railFold", false); noteH(s, z); })
        .child(v_flex().id("rail-strip").flex_1().min_h(0).w_full().items_center().gap(10).py(10).overflow_y_scroll()
        .child(iconBtn(t, "dash-strip", svg(ICON("dashboard")).size(15).text_color(t.accent), "Dashboard", () => openDash()))
        .when(attN > 0, (e) => e.child(div().id("att-strip").flex_none().min_w(24).h(24).px(6).rounded(12).bg(t.blocked).text_color("#1a1205").text_size(12).font_semibold().flex().items_center().justify_center().cursor_pointer().tooltip("Next: " + att[0].label).on_click(() => this.goNext(att)).child(String(attN))))
        .child(iconBtn(t, "coord-strip", svg(ICON("coord")).size(15).text_color(t.accent), "Coordination", () => openCoord()))
        .child(iconBtn(t, "night-strip", svg(ICON("moon")).size(15).text_color(t.accent), "Night Shift" + (S("night", null)?.text ? ": " + S("night", null).text : ""), () => openNight()))
        .when(this.dev === true, (e) => e.child(iconBtn(t, "system-strip", svg(ICON("fork")).size(15).text_color(this.sysErr ? t.blocked : t.accent), this.sysErr ? "System. " + this.sysErr : "System", (_e, cx) => (sysIds.size ? openCoord([...sysIds][0]) : this.startSystem(cx)))))
        .child(div().flex_none().w(24).h(1).bg(t.border))
        .children(sp.map((s) => v_flex().id("strip-" + s.id).flex_none().w(40).py(6).gap(4).items_center().rounded(8).cursor_pointer().hover((h) => h.bg(t.hover)).tooltip(s.name)
          .on_click(() => { patchS("open", s.id, true); setRailFolded(false); })
          .child(div().text_size(11).font_semibold().text_color(t.muted).child(s.name.slice(0, 3)))
          .child(h_flex().flex_wrap().justify_center().gap(3).max_w(30).children(all.filter((c) => c.space === s.id && vis.convo(c)).map((c) => dot(statusColor(t, c.status), 7)))))))
        .when(this.dev === true, (e) => e.child(div().flex_none().pt(8).child(iconBtn(t, "developer-strip", svg(ICON("terminal")).size(15).text_color(t.muted), "Developer", () => { if (this.dev === true) openDev(); }))))
        .child(div().flex_none().pt(8).child(iconBtn(t, "commands-strip", svg(ICON("commands")).size(15).text_color(t.muted), "Commands", () => run("app.palette"))))
        .child(div().flex_none().py(8).child(iconBtn(t, "settings-strip", svg(ICON("settings")).size(15).text_color(t.muted), "Herdr settings", () => run("app.settings"))));
    }

    // A newer Chatdeck release: a quiet row; clicking it shows what changed and lets you update, wait or skip it.
    const u = this.upd;
    const showUpd = (u && (u.newer || u.forced) && !this.updLater) || this.updMsg;
    const updRow = !showUpd ? null : v_flex().flex_none().px(4).pt(4).gap(4)
      .child(h_flex().id("upd").h(34).pl(10).pr(8).gap(8).items_center().rounded(8).bg(t.accent + "1a").cursor_pointer().hover((h) => h.bg(t.accent + "2e"))
        .on_click((_e, cx) => { this.updOpen = !this.updOpen; cx.notify(); })
        .child(div().flex_1().truncate().text_size(13).text_color(t.accent).child(this.updMsg || ("Update to " + u.latest)))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(this.updMsg ? "" : this.updOpen ? "hide" : "what's new")))
      .when(this.updOpen && !this.updMsg && Boolean(u), (e) => e.child(v_flex().px(10).py(8).gap(8).rounded(8).border(1).border_color(t.border).bg(t.surface)
        .child(div().text_size(11.5).text_color(t.dim).child("You have " + u.current + ". Updating replaces Chatdeck's own files; your teams, history and settings stay, and the old files are kept in chatdeck-data/backups."))
        .child(div().id("upd-notes").max_h(180).overflow_y_scroll().text_size(12).line_height(1.45).text_color(t.muted).child(TextView.markdown("upd-md-" + (u.latest || ""), String(u.notes || "").replace(/</g, "\\<").trim() || "No notes for this release.")))
        .when(Boolean(this.updErr), (e2) => e2.child(div().id("upd-err").text_size(12).line_height(1.45).text_color(t.blocked).child(this.updErr)))
        .child(h_flex().flex_wrap().gap(6)
          .child(btn(t, "upd-go", this.updBusy ? "Updating…" : "Update now", (_e, cx) => {
            if (this.updBusy) return;
            this.updBusy = true; this.updErr = null; cx.notify();
            // A failure stays in the open panel, where Update now is there for another try.
            this.updateCmd(["apply", u.latest], cx, (r) => { this.updBusy = false; if (r && r.ok) { this.updOpen = false; this.updMsg = "Updated to " + r.installed; } else { this.updOpen = true; this.updErr = "Update failed: " + ((r && r.error) || "unknown error"); } });
          }, "primary"))
          .child(btn(t, "upd-later", "Later", (_e, cx) => { this.updErr = null; this.updLater = true; this.updOpen = false; cx.notify(); }))
          .child(btn(t, "upd-skip", "Skip this version", (_e, cx) => this.updateCmd(["skip", u.latest], cx, (r) => { if (r && r.ok === false) { this.updErr = r.error || "Not skipped."; return; } this.upd = r; this.updOpen = false; }))))
        .child(div().id("upd-off").text_size(11).text_color(t.dim).cursor_pointer().hover((h) => h.text_color(t.muted))
          .on_click((_e, cx) => this.updateCmd(["off"], cx, (r) => { this.upd = r; this.updOpen = false; }))
          .child("Don't check for updates"))));

    // Herdr's own settings, always at the bottom of the sidebar.
    // A row at the bottom: icon, name, and a word at the right when there is one.
    const footRow = (id, icon, label, go, tip, word) => h_flex().id(id).h(36).pl(10).pr(8).gap(8).items_center().rounded(8).cursor_pointer().hover((h) => h.bg(t.hover))
      .when(Boolean(tip), (e) => e.tooltip(tip)).on_click(go).child(svg(ICON(icon)).size(15).flex_none().text_color(t.muted))
      .child(div().flex_1().truncate().text_size(13).text_color(t.muted).child(label)).when(Boolean(word), (e) => e.child(div().flex_none().text_size(11.5).text_color(t.dim).child(word)));
    const settingsRow = v_flex().flex_none().px(4).pb(6)
      .child(div().flex_none().h(1).mx(8).my(6).bg(t.border))
      .when(Boolean(S("setupLeft", false)), (e) => e.child(h_flex().id("setup-row").h(32).pl(10).pr(8).gap(8).items_center().rounded(8).cursor_pointer().hover((h) => h.bg(t.hover))
        .tooltip("Finish setting up Chatdeck").on_click(() => openSetup())
        .child(div().w(15).flex_none().text_size(13).text_color(t.accent).child("→")).child(div().flex_1().truncate().text_size(13).text_color(t.foreground).child("Set up Chatdeck"))))
      // Check for updates now, rather than at the daily check. A newer release opens its note; otherwise it says so here.
      .child(h_flex().id("upd-check").h(32).pl(10).pr(8).gap(8).items_center().rounded(8).cursor_pointer().hover((h) => h.bg(t.hover))
        .on_click((_e, cx) => {
          if (this.updChecking) return;
          this.updChecking = true; this.updCheckMsg = null; cx.notify();
          this.updateCmd(["check", "--force"], cx, (r) => {
            this.updChecking = false;
            if (r && r.available) { this.upd = { ...r, forced: true }; this.updLater = false; this.updMsg = null; this.updErr = null; this.updOpen = true; }
            else this.updCheckMsg = !r ? "Couldn't check" : r.error ? "Couldn't check: " + r.error : "Up to date (" + r.current + ")";
          });
        })
        .child(div().flex_none().w(15).text_size(13).text_color(t.muted).child("↻"))
        .child(div().flex_1().truncate().text_size(13).text_color(t.muted).child(this.updChecking ? "Checking…" : this.updCheckMsg || "Check for updates")))
      .when(this.dev === true, (e) => e.child(footRow("developer", "terminal", "Developer", () => { if (this.dev === true) openDev(); }))) // developer mode only: hidden and refused when it is off
      .child(footRow("report-row", "report", "Reports", () => openReport(), "What Claude used by week and project, and what came of it."))
      .child(footRow("skills-row", "skills", "Skills", () => openSkills()))
      .child(footRow("phone-row", "phone", "Phone page", () => openPhone(), "See from your phone what is going on here, and answer or write when you allow it.", S("phoneOn", false) ? "On" : null))
      .child(footRow("commands-row", "commands", "Commands", () => run("app.palette"), "Find any command by name, such as Set up Chatdeck.", shortcutOf("app.palette")))
      .child(footRow("settings", "settings", "Settings", () => run("app.settings")));

    // The Dashboard (placement 0.2, specs/dashboard.md): first row, same height and padding as Coordination. Its badge is what the
    // amber "Next" row was: the count of things that need you; clicking the badge goes to the next one, the rest of the row opens the page.
    const dash = isDash();
    const dashRow = h_flex().id("dash").flex_none().h(40).pl(10).pr(8).gap(8).items_center().rounded(8).cursor_pointer()
      .when(dash, (e) => e.bg(t.raised)).hover((h) => h.bg(t.hover))
      .on_click(() => openDash())
      .child(svg(ICON("dashboard")).size(15).text_color(t.accent))
      .child(div().flex_1().text_size(13.5).font_semibold().text_color(t.foreground).child("Dashboard"))
      .when(attN > 0, (e) => e.child(div().id("att").flex_none().min_w(22).h(20).px(7).rounded(10).bg(t.blocked).text_color("#1a1205").text_size(11.5).font_semibold().flex().items_center().justify_center().cursor_pointer()
        .tooltip("Next: " + att[this.attI % attN].label)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.goNext(att); })
        .child(String(attN))));

    const coordNeeds = teamMembers.filter((x) => x.status === "blocked").length;
    const coordRow = h_flex().id("coord").flex_none().h(40).pl(10).pr(4).gap(8).items_center().rounded(8).cursor_pointer()
      .when(isCoord() && !dash && !this.teams.some((tm) => tm.id === S("team", null)), (e) => e.bg(t.raised)).hover((h) => h.bg(t.hover)) // a team shown (System or not) highlights its own row, not this header
      .on_click(() => openCoord())
      .child(svg(ICON("coord")).size(15).text_color(t.accent))
      .child(div().flex_1().text_size(13.5).font_semibold().text_color(t.foreground).child("Coordination"))
      .when(coordNeeds > 0, (e) => e.child(div().text_size(11).text_color(t.blocked).child(coordNeeds + " need you")))
      .child(h_flex().gap(3).children(teamMembers.slice(0, 6).map((m) => dot(statusColor(t, m.status), 7))))
      .child(iconBtn(t, "new-team", ICON("plus"), "New team", () => { setS("newTeam", Date.now()); openCoord(); }));

    // Night Shift (specs/night-shift.md): the time left while one runs, else the nights that wait for a review.
    const ns = S("night", null);
    const nightRow = h_flex().id("night-row").tooltip("A team that works on a project while you're away. Click to start one, or to see how it went.").flex_none().h(40).pl(10).pr(8).gap(8).items_center().rounded(8).cursor_pointer().hover((h) => h.bg(t.hover))
      .on_click(() => openNight())
      .child(svg(ICON("moon")).size(15).text_color(t.accent))
      .child(div().flex_1().text_size(13.5).font_semibold().text_color(t.foreground).child("Night Shift"))
      .when(Boolean(ns?.text), (e) => e.child(div().id("night-note").flex_none().text_size(11).text_color(ns.on ? t.working : ns.calm ? t.dim : t.blocked).child(ns.text)))
      .when(Boolean(ns?.on), (e) => e.child(iconBtn(t, "night-view", ICON("show"), "Night View", () => openNightView(), 24)));

    // Same look as the Coordination row: icon, title, then its actions.
    const spacesHead = h_flex().id("spaces-head").flex_none().h(40).pl(10).pr(4).gap(8).items_center()
      .child(svg(ICON("spaces")).size(15).text_color(t.accent))
      .child(div().flex_1().text_size(13.5).font_semibold().text_color(t.foreground).child("Spaces"))
      .child(div().id("arrange").h(24).px(8).rounded(6).flex().items_center().text_size(12).cursor_pointer()
        .when(arranging, (e) => e.bg(t.accent).text_color("#ffffff")).when(!arranging, (e) => e.text_color(t.dim).hover((h) => h.bg(t.hover)))
        .on_click((_e, cx) => { this.arranging = !arranging; this.drag = null; cx.notify(); })
        .child(arranging ? "Done" : "Rearrange"))
      .child(iconBtn(t, "clean", ICON("broom"), "Clean up: archive old ended conversations", () => openCleanup(this.cleanList())))
      .child(iconBtn(t, "new-space", ICON("plus"), "New space: choose its folder", (_e, cx) => this.newSpace(cx)));

    const teamRow = (tm) => {
      const n = this.teamUnread(tm);
      const on = isCoord() && !dash && S("team", null) === tm.id;
      const mem = everyMember.filter((m) => m.labels.team === tm.id);
      return h_flex().id("team-" + tm.id).flex_none().h(34).pl(32).pr(8).gap(6).items_center().rounded(8).cursor_pointer().when(on, (e) => e.bg(t.raised)).hover((h) => h.bg(t.hover))
        .on_click(() => openCoord(tm.id))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.menu({ kind: "team", team: tm.id, name: tm.name || tm.id, live: mem.length, system: tm.system === true }); })
        .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(on ? t.foreground : t.muted).child(tm.name || tm.id))
        .child(h_flex().gap(3).children(mem.slice(0, 5).map((m) => dot(statusColor(t, m.status), 7))))
        .when(n > 0, (e) => e.child(div().id("tu-" + tm.id).min_w(22).h(20).px(6).rounded(10).bg(t.accent).text_color("#ffffff").text_size(11).font_semibold().flex().items_center().justify_center()
          .tooltip(n + " updates since you left: catch me up")
          .on_click((_e, cx) => { cx.stop_propagation(); setS("digest", { team: tm.id, mode: "big", at: Date.now() }); openCoord(tm.id); })
          .child(String(n))));
    };
    const teamRows = shownTeams.map(teamRow);

    // System: the agents that work on Chatdeck itself. The Chatdeck team (a team marked "system": self-heal's fix sessions are its members); its sessions are not listed here (open the team to reach them).
    const dev = this.dev === true;
    const sysTeams = this.teams.filter((tm) => tm.system);
    const sysMembers = allMembers.filter((x) => sysIds.has(x.labels.team));
    const sysNeeds = sysMembers.filter((x) => x.status === "blocked").length;
    const sysHead = h_flex().id("system-head").flex_none().h(40).pl(10).pr(4).gap(8).items_center()
      .child(svg(ICON("fork")).size(15).text_color(t.accent))
      .child(div().flex_1().text_size(13.5).font_semibold().text_color(t.foreground).child("System"))
      .when(sysNeeds > 0, (e) => e.child(div().text_size(11).text_color(t.blocked).child(sysNeeds + " need you")))
      .child(h_flex().gap(3).children(sysMembers.slice(0, 6).map((m) => dot(statusColor(t, m.status), 7))))
      .child(iconBtn(t, "new-system", ICON("plus"), sysTeams.length ? "Open the Chatdeck team (starts its lead if it isn't running)" : "Start the Chatdeck team", (_e, cx) => this.startSystem(cx)));
    const sysRows = sysTeams.map(teamRow);

    // Herdr's next/previous agent keys go in the order shown here: spaces top to bottom, newest update first, hidden ones last.
    const newest = (a, b) => (b.changed || 0) - (a.changed || 0) || b.seq - a.seq;
    const order = agentOrder(spAll.flatMap((s) => all.filter((c) => c.space === s.id).sort(newest)), vis.convo);
    const orderKey = order.join(",");
    if (orderKey !== this.orderKey && !checking()) { this.orderKey = orderKey; setAgentOrder(order); }

    // A running conversation's row.
    const liveRow = (c) => {
      const sel = c.address === cur;
      const n = unread[c.address];
      const glyph = { chat: "", split: "◧", terminal: ">_" }[viewOf(c.address)];
      return h_flex().id("cv-" + c.address).flex_none().h(46).pl(30).pr(10).gap(10).items_center().rounded(8).cursor_pointer()
        .when(sel, (e) => e.bg(t.raised)).hover((h) => h.bg(sel ? t.raised : t.hover))
        .on_click(() => {
          if (n) setS("digest", { addr: c.address, mode: "big", at: Date.now() });
          openConvo(c.address);
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.menu({ kind: "live", addr: c.address }); })
        .child(dot(statusColor(t, c.status), 8))
        .child(v_flex().flex_1().min_w(0)
          .child(div().truncate().text_size(13).text_color(sel ? t.foreground : t.muted).child(c.task))
          .child(h_flex().gap(4).text_size(11.5).text_color(t.dim).child(c.app + " ·").child(div().text_color(statusColor(t, c.status)).child(statusWord(c.status)))
            .when(Boolean(drafts[c.address]) && !sel, (e) => e.child(div().italic().text_color("#c9a96e").child("· Draft")))))
        .when(Boolean(n) && !sel, (e) => e.child(div().min_w(18).h(18).px(5).rounded(9).bg(t.accent).text_color("#ffffff").text_size(10.5).font_semibold().flex().items_center().justify_center().child(String(n))))
        .child(div().text_size(11).font_family("JetBrains Mono").text_color(t.dim).child(ago(c.changed)))
        .child(div().w(16).text_size(10.5).font_family("JetBrains Mono").text_color(t.dim).child(glyph));
    };
    const spaceList = sp.map((s, si) => {
      const running = all.filter((c) => c.space === s.id).length; // hidden ones too: the menu warns what a delete would stop
      const mine = all.filter((c) => c.space === s.id && vis.convo(c)).sort(newest);
      const part = vis.space(s.id) === "part";
      const isOpen = part || (open[s.id] ?? true);
      const dragging = this.drag?.id === s.id;
      const head = h_flex().id("sp-" + s.id).flex_none().h(ROW).pr(4).items_center().gap(4).rounded(8)
        .when(Boolean(this.drag) && this.drag.over === si && !dragging, (e) => e.border_t(2).border_color(t.accent))
        .when(dragging, (e) => e.opacity(0.4))
        .when(arranging, (e) => e.child(div().id("grip-" + s.id).w(18).h(ROW).flex().items_center().justify_center().text_color(t.dim).cursor_pointer()
          .on_mouse_down("left", (ev, cx) => { cx.stop_propagation(); this.drag = { id: s.id, from: si, over: si, y0: ev.position.y }; cx.notify(); })
          .child(svg(ICON("grip")).w(10).h(14))))
        .child(h_flex().id("sph-" + s.id).flex_1().min_w(0).h(ROW).pl(arranging ? 0 : 8).gap(8).items_center().rounded(8).cursor_pointer().hover((h) => h.bg(t.hover))
          .tooltip((s.folder || s.name) + " · right-click to rename, hide or delete")
          .on_click(() => patchS("open", s.id, !isOpen))
          .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.spaceMenu(s, running); })
          .child(svg(ICON(isOpen && !arranging ? "chevron-down" : "chevron")).size(12).flex_none().text_color(t.dim))
          .child(v_flex().flex_1().min_w(0)
            .child(div().truncate().text_size(13.5).font_semibold().text_color(t.foreground).child(s.name))
            .child(div().truncate().text_size(11).font_family("JetBrains Mono").text_color(t.dim).child([s.machine, s.folder?.replace(/\\/g, "/").replace(/^.*\/(?=[^/]+\/[^/]+$)/, "…/"), s.branch].filter(Boolean).join(" · "))))
          .child(h_flex().gap(3).children(mine.map((c) => dot(statusColor(t, c.status), 7)))))
        .child(iconBtn(t, "new-" + s.id, ICON("plus"), "New agent in " + s.name, () => { wakeItem({ space: s.id }); run("tab.new", { space: s.id, argv: ["claude"] }); }));
      const rows = isOpen && !arranging ? mine.map(liveRow) : [];
      // Ended conversations: the five most recent, then "Show more"; archived ones behind their own row.
      const archived = S("archived", {});
      const pastAll = isOpen && !arranging && !part ? this.hist.filter((it) => it.space === s.id) : [];
      const past = pastAll.filter((it) => !archived[it.session] && vis.pastItem(it));
      const arch = pastAll.filter((it) => archived[it.session]);
      const ho = this.histOpen[s.id] ?? {};
      const shown = ho.more ? past : past.slice(0, 5);
      const toggle = (key) => (_e, cx) => { this.histOpen[s.id] = { ...ho, [key]: !ho[key] }; cx.notify(); };
      const small = (id, label, onClick) => h_flex().id(id + s.id).flex_none().h(28).pl(34).pr(8).items_center().rounded(8).cursor_pointer().hover((h) => h.bg(t.hover))
        .on_click(onClick).child(div().text_size(12).text_color(t.dim).child(label));
      return v_flex().flex_none().child(head).children(rows)
        .when(isOpen && !arranging && !part && !mine.length && !past.length, (e) => e.child(div().pl(34).py(4).text_size(12).text_color(t.dim).child(running || pastAll.some((it) => !archived[it.session]) ? "Everything here is hidden" : "No agents yet")))
        .children(shown.map((it) => this.pastRow(t, it, cur, false)))
        .when(past.length > 5, (e) => e.child(small("pm-", ho.more ? "Show fewer" : "Show " + (past.length - 5) + " more", toggle("more"))))
        .when(arch.length > 0, (e) => e.child(small("pa-", (ho.arch ? "Hide archived" : "Archived") + " (" + arch.length + ")", toggle("arch"))))
        .when(Boolean(ho.arch), (e) => e.children(arch.map((it) => this.pastRow(t, it, cur, true))));
    });

    return v_flex().id("rail").size_full().bg(t.chrome)
      .on_size_change((s, cx) => { const z = Number(settings().zoom) || 1; if (s.width / z < 120 && !railFolded()) setS("railFold", true); noteH(s, z); })
      .on_window_mouse_move((ev, cx) => {
        if (!this.drag) return;
        if (ev.pressed_button !== "left") { this.drag = null; cx.notify(); return; }
        const z = Number(settings().zoom) || 1;
        const over = Math.max(0, Math.min(sp.length - 1, this.drag.from + Math.round((ev.position.y - this.drag.y0) / z / ROW)));
        if (over !== this.drag.over) { this.drag.over = over; cx.notify(); }
      })
      .on_window_mouse_up("left", (_ev, cx) => {
        if (!this.drag) return;
        const d = this.drag; this.drag = null;
        // Rows are the shown spaces; Herdr counts all of them.
        if (d.over !== d.from && sp[d.over]) run("space.move", { id: d.id, index: spAll.findIndex((s) => s.id === sp[d.over].id) + 1 });
        cx.notify();
      })
      .child(v_flex().id("rail-list").flex_1().min_h(0).px(4).py(6).gap(2).overflow_y_scroll()
        .child(dashRow)
        .child(div().flex_none().h(1).mx(8).my(6).bg(t.border))
        .child(coordRow)
        .children(teamRows)
        .child(div().flex_none().h(1).mx(8).my(6).bg(t.border))
        .child(nightRow)
        .child(div().flex_none().h(1).mx(8).my(6).bg(t.border))
        .when(dev, (e) => e.child(sysHead).when(Boolean(this.sysErr), (e2) => e2.child(div().id("system-err").flex_none().pl(33).pr(8).pb(6).text_size(11.5).line_height(1.4).text_color(t.blocked).child(this.sysErr))).children(sysRows)
          .when(!sysTeams.length, (x) => x.child(div().pl(34).py(4).text_size(12).text_color(t.dim).child("Nothing yet. Press + to start the Chatdeck team.")))
          .child(div().flex_none().h(1).mx(8).my(6).bg(t.border)))
        .child(spacesHead)
        .children(spaceList)
        .when(!spAll.length, (e) => e.child(div().px(10).py(8).text_size(12.5).text_color(t.dim).child("No spaces yet. Press + to start one.")))
        .when(vis.count > 0, (e) => e.child(this.hiddenList(t, vis, { all, cur, newest, liveRow, teamRow }))))
      .when(Boolean(updRow), (e) => e.child(updRow))
      .child(settingsRow);
  }
}
