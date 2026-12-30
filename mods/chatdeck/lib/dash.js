// The Dashboard (design E in specs/dashboard.md): one page over every team, space and the system.
// Top: a health bar (the micro tools from S("tools"), and the account's usage limits). Middle: the map of who is waiting
// on whom: you on the left, each team with what it waits on you for, then its live members. Bottom: the ask box, docked.
// It reads its data only while it is on screen, every few seconds, and keeps it on itself (not in shared state).
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { theme, props, terminals, spaces, run, closeOverlay } from "herdr";
import { setS, setSelOf, leaveHub, DATA, BEAT_STALE_MS, readJson, readJsonWhole, ICON, btn, dot, statusColor, listTeams, latestLimits, liveLimits, onScreen, isDash, openCoord } from "./common.js";
import { toolList, stateColor, openHub } from "./tools.js";

const READ_MS = 5000;
// Typing filters the map by name; Enter opens a new chat with the question and a snapshot of this page (decision D78, Q22).
export const PLACEHOLDER = "Ask about any team or the system, or type to filter…";

// The question plus what the page shows, as the new chat's first message. Text only, short; the chat can read the team files for more.
export function askPrompt(question, rows, cells, data, now = new Date()) {
  const out = [String(question).trim(), "", "Context: a snapshot of the Chatdeck Dashboard at " + now.toISOString() + "."];
  if (cells.length) { out.push("", "Health:"); for (const c of cells) out.push("- " + c.label + ": " + (c.value || "n/a") + " (" + c.state + ")"); }
  out.push("", rows.length ? "Teams (live members; what each waits on the person for):" : "No team has live members.");
  for (const r of rows) {
    const waits = [r.questions && r.questions + " open questions", r.blocked && r.blocked + " blocked members", r.review.length && "review: " + r.review.join(", ")].filter(Boolean).join("; ");
    out.push("- " + r.name + " (" + r.id + "): " + (r.members.map((m) => m.name + " " + m.status).join(", ") || "no one live") + (waits ? ". Waits on you: " + waits : ""));
  }
  out.push("", "Each team's files are in " + data + "/teams/<id>/ (board.json, questions.json, log.jsonl). The `team` command reads them too (team board, team ls). Answer the question; don't change anything unless asked.");
  return out.join("\n");
}

// What one team waits on you for, from its own files: open questions, and tasks waiting for your review.
export function teamNeeds(questions, board) {
  const q = (Array.isArray(questions) ? questions : []).filter((x) => x && x.status === "open").length;
  const review = (board?.tasks ?? []).filter((x) => x && (x.stage === "review" || x.status === "review")).map((x) => x.id);
  return { questions: q, review };
}

// The map's rows: one per team that has live members or waits on you. Filters: "needs" keeps teams that wait on you,
// "idle" keeps idle members only; q matches a team or member name.
export function mapRows(teams, members, filter = null, q = "") {
  const needle = String(q || "").trim().toLowerCase();
  const rows = [];
  for (const tm of teams) {
    if (String(tm.id).startsWith("selftest-")) continue;
    let mem = members.filter((m) => m.labels?.team === tm.id).map((m) => ({ addr: m.address, name: m.labels["chatdeck.name"] || m.address, status: m.status || "idle" }));
    const n = tm.needs ?? { questions: 0, review: [] };
    const blocked = mem.filter((m) => m.status === "blocked").length;
    const needsYou = blocked + n.questions + n.review.length;
    if (!mem.length && !needsYou && !tm.unread) continue;
    if (filter === "needs" && !needsYou) continue;
    if (filter === "idle") { mem = mem.filter((m) => m.status === "idle" || m.status === "done"); if (!mem.length) continue; }
    if (needle && !String(tm.name || tm.id).toLowerCase().includes(needle)) {
      mem = mem.filter((m) => m.name.toLowerCase().includes(needle));
      if (!mem.length) continue;
    }
    rows.push({ id: tm.id, name: tm.name || tm.id, system: Boolean(tm.system), members: mem, live: mem.length, blocked, questions: n.questions, review: n.review, needsYou, unread: tm.unread ?? null });
  }
  return rows.sort((a, b) => b.needsYou - a.needsYou || a.name.localeCompare(b.name));
}

// The health bar's cells: the watchdog (from its beat in watch.json), each running tool, then the 5-hour and weekly usage windows.
export function healthCells(tools, limits, beat = null, now = Date.now()) {
  const cells = [];
  const b = beat ? Date.parse(beat) : NaN;
  if (Number.isFinite(b)) {
    const s = Math.max(0, Math.round((now - b) / 1000));
    cells.push({ id: "watchdog", label: "Watchdog", value: "beat " + (s < 90 ? s + "s" : Math.round(s / 60) + " min") + " ago", pct: null, state: now - b > BEAT_STALE_MS ? "bad" : "ok" });
  }
  for (const v of tools) {
    if (v.state === "off") continue;
    const meter = v.sections?.find((s) => s.type === "meter" && typeof s.pct === "number");
    cells.push({ id: "tool-" + v.id, tool: v.id, label: v.chip?.label ?? v.title, value: v.chip?.value ?? "", pct: meter ? meter.pct : null, state: v.state });
  }
  const win = (k, label) => {
    const w = limits?.[k];
    if (w?.used_percentage == null) return;
    const pct = Math.round(w.used_percentage);
    cells.push({ id: "usage-" + k, label, value: pct + "% used", pct, state: pct >= 90 ? "bad" : pct >= 70 ? "warn" : "ok" });
  };
  win("five_hour", "Usage · 5 hours");
  win("seven_day", "Usage · week");
  return cells;
}

export class Dash extends View {
  init(_p, cx) {
    this.p = props() ?? {};
    this.teams = []; this.limits = null; this.filter = null; this.q = ""; this.readAt = 0;
    this.input = InputState.new({ placeholder: PLACEHOLDER });
    this.input.on("change", (_e, cx) => { this.q = this.input.value(); cx.notify(); });
    this.input.on("submit", (_e, cx) => this.ask(cx));
    cx.timer.every(1000, (cx) => {
      if (!this.shown() || Date.now() - this.readAt < READ_MS) return;
      this.read(cx);
    });
  }
  // Enter: a new Claude chat in the space you're in (else the first), seeded with the question and this page's data.
  ask(cx) {
    const q = String(this.input.value() ?? "").trim();
    if (!q) return;
    const sp = spaces().find((s) => s.active) ?? spaces()[0];
    if (!sp) { this.msg = "Start a space first: the chat opens in one."; cx.notify(); return; }
    const members = terminals().filter((x) => x.state === "live" && x.labels?.team);
    const prompt = askPrompt(q, mapRows(this.teams, members), healthCells(toolList(), this.limits, this.beat), DATA());
    run("tab.new", { space: sp.id, name: q.slice(0, 40), argv: ["claude", prompt], focus: true });
    this.input.set_value(""); this.q = ""; this.msg = null;
    if (this.p.overlay) closeOverlay(this.p.overlay);
    else { leaveHub(); setS("mode", "convo"); run("layout.select", { stack: "main", child: "convo" }); }
    cx.notify();
  }
  shown() { return onScreen() && (Boolean(this.p.overlay) || isDash()); }

  read(cx) {
    if (this.reading) return;
    this.reading = true; this.readAt = Date.now();
    cx.spawn(async (cx) => {
      try {
        const list = await listTeams();
        for (const tm of list) {
          const dir = DATA() + "/teams/" + tm.id + "/";
          const qs = await readJsonWhole(dir + "questions.json", []), bd = await readJsonWhole(dir + "board.json", { tasks: [] });
          tm.needs = teamNeeds(qs.value, bd.value);
          tm.unread = [qs.error && "questions.json " + qs.error, bd.error && "board.json " + bd.error].filter(Boolean).join("; ") || null;
        }
        this.teams = list;
        this.limits = liveLimits((await latestLimits(cx))?.rate_limits);
        this.beat = (await readJson(DATA() + "/watch.json"))?.beat ?? null;
      } catch {} finally { this.reading = false; }
      cx.notify();
    });
  }

  render() {
    const t = theme();
    const inOverlay = Boolean(this.p.overlay);
    const members = terminals().filter((x) => x.state === "live" && x.labels?.team);
    const rows = mapRows(this.teams, members, this.filter, this.q);
    const all = mapRows(this.teams, members);
    const needs = all.reduce((a, r) => ({ q: a.q + r.questions, r: a.r + r.review.length, b: a.b + r.blocked }), { q: 0, r: 0, b: 0 });
    const needN = needs.q + needs.r + needs.b;
    const cells = healthCells(toolList(), this.limits, this.beat);
    const trouble = cells.filter((c) => ["bad", "warn", "stale"].includes(c.state)).length;

    // ---------- health bar ----------
    const cell = (c) => v_flex().id("hb-" + c.id).flex_1().min_w(110).gap(5).px(12).py(8).rounded(8).border(1).border_color(c.state === "bad" ? "#7f2d2d" : t.border).bg(t.surface)
      .when(Boolean(c.tool), (e) => e.cursor_pointer().hover((h) => h.bg(t.hover)).tooltip("Open in the tools hub").on_click(() => openHub()))
      .child(h_flex().gap(6).items_center().child(dot(stateColor(t, c.state), 7)).child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(c.label)))
      .child(div().truncate().text_size(14).font_semibold().text_color(t.foreground).child(c.value || "—"))
      .when(c.pct != null, (e) => e.child(div().h(4).w_full().rounded(2).bg(t.raised).child(div().h(4).rounded(2).bg(stateColor(t, c.state)).w(Math.max(0, Math.min(100, Math.round(c.pct))) + "%"))));
    const healthBar = h_flex().id("dash-health").flex_none().gap(8)
      .children(cells.map(cell))
      .when(!cells.length, (e) => e.child(div().flex_1().px(12).py(10).rounded(8).border(1).border_color(t.border).text_size(12.5).text_color(t.dim).child("No health sources are running yet. Tools and usage limits appear here once they report.")));

    // ---------- map ----------
    const link = (r) => {
      const parts = [];
      if (r.questions) parts.push(r.questions + (r.questions === 1 ? " question" : " questions"));
      if (r.blocked) parts.push(r.blocked + " blocked");
      const ask = parts.length ? "asks you · " + parts.join(" · ") : "";
      const rev = r.review.length ? r.review.slice(0, 3).join(", ") + (r.review.length > 3 ? " +" + (r.review.length - 3) : "") + " wait for your review" : "";
      const label = ask || rev;
      const c = ask ? t.blocked : rev ? t.accent : t.border;
      return v_flex().flex_1().min_w(60).justify_center().gap(2)
        .child(div().h(14).truncate().text_size(11).text_color(c).text_center().child(label))
        .child(div().h(1).w_full().bg(c))
        .child(div().h(14).truncate().text_size(11).text_color(t.accent).text_center().child(ask && rev ? rev : ""));
    };
    const teamBox = (r) => h_flex().id("dm-" + r.id).flex_none().w(170).h(40).px(12).gap(8).items_center().rounded(10).border(1).border_color(r.needsYou ? t.blocked : t.border).bg(t.surface).cursor_pointer().hover((h) => h.bg(t.hover))
      .on_click(() => openCoord(r.id))
      .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(r.name))
      .when(Boolean(r.unread), (e) => e.tooltip("What this team waits on you for may be incomplete: " + r.unread))
      .child(div().flex_none().text_size(11).text_color(r.unread ? t.blocked : t.dim).child(r.unread ? "can't read" : r.live + " live"));
    const chip = (r, m) => h_flex().id("dc-" + m.addr).flex_none().h(24).px(9).gap(5).items_center().rounded(12).bg(t.raised).cursor_pointer().hover((h) => h.bg(t.hover))
      .when(m.status === "idle" || m.status === "done", (e) => e.opacity(0.6))
      .on_click(() => { setSelOf(r.id, m.addr); openCoord(r.id); })
      .child(dot(statusColor(t, m.status), 7)).child(div().text_size(11.5).text_color(t.foreground).child(m.name));
    const mapRow = (r) => h_flex().id("dr-" + r.id).flex_none().min_h(46).gap(0).items_center()
      .child(link(r)).child(teamBox(r))
      .child(h_flex().flex_1().min_w(0).pl(12).gap(5).flex_wrap().children(r.members.map((m) => chip(r, m))));
    const you = v_flex().id("dash-you").flex_none().w(190).gap(6).p(14).items_center().rounded(14).border(1).border_color(needN ? t.blocked : t.border).bg(t.raised)
      .child(div().text_size(17).font_semibold().text_color(t.foreground).child("You"))
      .when(needN > 0, (e) => e.child(div().min_w(22).h(20).px(7).rounded(10).bg(t.blocked).text_color("#1a1205").text_size(11.5).font_semibold().flex().items_center().justify_center().child(String(needN))))
      .child(div().text_size(11).text_color(t.dim).text_center().child(needN ? [needs.q && needs.q + " questions", needs.b && needs.b + " blocked", needs.r && needs.r + " reviews"].filter(Boolean).join(" · ") : "Nothing waits on you"));
    const empty = this.q || this.filter ? "No team or member matches." : "No team has live members.";
    const map = v_flex().id("dash-map").flex_1().min_h(0).gap(10).p(14).rounded(10).border(1).border_color(t.border).bg(t.surface)
      .child(h_flex().flex_none().items_center().gap(8)
        .child(div().flex_1().text_size(13.5).font_semibold().text_color(t.foreground).child("Who is waiting on whom"))
        .child(div().text_size(11.5).text_color(t.dim).child(all.length + (all.length === 1 ? " team" : " teams") + " · " + members.length + " live")))
      .child(h_flex().id("dash-map-body").flex_1().min_h(0).items_center().overflow_y_scroll()
        .child(you)
        .child(v_flex().flex_1().min_w(0).gap(10).children(rows.map(mapRow))
          .when(!rows.length, (e) => e.child(div().px(16).text_size(12.5).text_color(t.dim).child(empty)))));

    // ---------- ask dock ----------
    const quick = (id, label, f) => btn(t, "dq-" + id, label, (_e, cx) => { this.filter = this.filter === f ? null : f; cx.notify(); }, this.filter === f ? "primary" : "plain");
    const dock = h_flex().id("dash-ask").flex_none().h(46).px(14).gap(10).items_center().rounded(12).border(1).border_color(t.accent).bg(t.surface)
      .child(svg(ICON("search")).size(16).text_color(t.muted))
      .child(div().flex_1().min_w(0).text_size(15).child(Input.new(this.input)))
      .child(quick("needs", "Needs me", "needs"))
      .child(quick("idle", "Idle members", "idle"))
      .child(div().flex_none().text_size(11).text_color(t.dim).child("↵ new chat"));

    return v_flex().id("dash-page").size_full().bg(t.background).p(18).gap(14)
      .child(h_flex().flex_none().gap(12).items_center()
        .child(div().text_size(18).font_semibold().text_color(t.foreground).child("Dashboard"))
        .child(div().text_size(12).text_color(needN ? t.blocked : t.dim).child(needN ? needN + " need you" : "Nothing needs you"))
        .child(div().text_size(12).text_color(trouble ? "#fbbf24" : t.dim).child(cells.length ? (trouble ? trouble + " health warnings" : "All healthy") : ""))
        .child(div().flex_1())
        .when(inOverlay, (e) => e.child(btn(t, "dash-close", "Close", () => closeOverlay(this.p.overlay)))))
      .child(healthBar)
      .child(map)
      .child(dock)
      .when(Boolean(this.msg), (e) => e.child(div().flex_none().text_size(12).text_color(t.blocked).child(this.msg)));
  }
}
