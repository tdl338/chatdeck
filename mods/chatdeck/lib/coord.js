// Coordination: a lead in the middle, its long-lived workers around it, helpers further out.
// Lines get thicker with the messages sent along them; click a count for those messages,
// click a member for its chat on the right. The log on the far right folds away.
import { View, div, svg, PathBuilder } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { theme, terminals, spaces, exec, readTextFile, checking, hc, run, settings, pickFolder } from "herdr";
import { S, setS, patchS, readTail, currentConvo, BIN, DATA, statusColor, statusWord, dot, btn, iconBtn, ICON, send, mono, hhmm, railFolded } from "./common.js";

// Narrower than this (logical px) and Coordination shows one thing at a time: the team, a member's chat, or the log.
const NARROW = 720;
// Who chose a member's model and effort (its chatdeck.picked label; older members have none).
const PICKED = (p) => ({ jev: "picked by Jev", you: "set by you", default: "a default for its role" }[p] ?? "picked at launch");
// A text box with a visible edge.
const field = (t, input) => h_flex().h(34).px(10).rounded(8).border(1).border_color(t.border).bg(t.background).items_center().text_size(13).child(div().flex_1().min_w(0).child(input));
import { Chat } from "./chat.js";
import { statusBar, loadStatus } from "./status.js";

const TEAL = "#5eead4", PURPLE = "#c4b5fd";

export class Coord extends View {
  init(_p, cx) {
    this.teams = [];
    this.log = [];
    this.digest = null;
    this.size = { width: 900, height: 600 };
    this.pair = null;
    this.filter = "all";
    this.chatW = 380;
    this.logW = 300;
    this.drag = null;
    this.chat = null;
    this.status = null;
    this.creating = false;
    this.newReq = S("newTeam", 0);
    this.nameIn = InputState.new({ placeholder: "Team name, e.g. Auth migration" });
    this.goalIn = InputState.new({ placeholder: "What should the team get done?" });
    this.msgIn = InputState.new({ placeholder: "Message the lead…" });
    // Add member: a teammate you start yourself, attached to the lead.
    this.adding = false; this.addModel = null; this.addEffort = null;
    this.mNameIn = InputState.new({ placeholder: "Name, e.g. qa-lead" });
    this.mRoleIn = InputState.new({ placeholder: "Role, e.g. QA lead" });
    this.mTaskIn = InputState.new({ placeholder: "What it's responsible for" });
    this.msgIn.on("submit", (_e, cx) => this.sendMsg(cx));
    if (checking()) return;
    this.load(cx);
    cx.timer.every(3000, (cx) => this.load(cx));
  }

  teamId() { const id = S("team", null); return this.teams.find((x) => x.id === id) ? id : this.teams[0]?.id ?? null; }

  load(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        this.teams = JSON.parse((await exec("node", [BIN() + "/team.mjs", "teams"])).stdout || "[]");
        const id = this.teamId();
        if (id) {
          const raw = await readTail(DATA() + "/teams/" + id + "/log.jsonl");
          this.log = (raw || "").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
          const dg = await readTextFile(DATA() + "/teams/" + id + "/digest.json").catch(() => null);
          try { this.digest = dg ? JSON.parse(dg) : null; } catch { this.digest = null; }
        } else this.log = [];
        let sel = S("teamSel", null);
        // A member that ended is no longer selected: its chat closes and the status bar stops showing its leftovers.
        if (sel && terminals().length && !terminals().some((x) => x.address === sel && x.state === "live")) { setS("teamSel", null); sel = null; this.status = null; }
        this.syncChat(cx, sel);
        if (sel) this.status = await loadStatus(sel);
        else for (const m of terminals().filter((x) => x.state === "live")) { const s = await loadStatus(m.address); if (s?.b?.rate_limits) { this.usage = { b: { rate_limits: s.b.rate_limits } }; break; } }
      } catch {}
      this.loading = false;
      cx.notify();
    });
  }

  members() {
    const id = this.teamId();
    return terminals().filter((x) => x.state === "live" && x.labels?.team === id).map((x) => ({
      address: x.address, name: x.labels["chatdeck.name"] || x.name || x.address, role: x.labels.role || "worker", life: x.labels.life || "worker",
      model: x.labels["chatdeck.model"] || "", effort: x.labels["chatdeck.effort"] || "", picked: x.labels["chatdeck.picked"] || "", task: x.labels["chatdeck.task"] || "", status: x.status === "error" ? "blocked" : x.status, parent: x.parent,
    }));
  }

  // One embedded chat, always showing the selected member; released (timers and all) when nobody is selected.
  syncChat(cx, addr) {
    if (!addr) { if (this.chat) { this.chat.release(); this.chat = null; this.chatAddr = null; } return; }
    if (!this.chat) { this.chat = cx.new(Chat, { addr, compact: true }); this.chatAddr = addr; }
    else if (this.chatAddr !== addr) { this.chat.set_props({ addr, compact: true }); this.chatAddr = addr; }
  }

  // Clicking the selected member again closes its chat; open = true always opens it.
  select(addr, cx, open = false) {
    const cur = S("teamSel", null);
    const next = cur === addr && !open ? null : addr;
    setS("teamSel", next);
    this.pair = null;
    this.syncChat(cx, next);
    if (next) {
      setS("coordLog", false);
      cx.spawn(async (cx) => { this.status = await loadStatus(next); cx.notify(); });
    }
    cx.notify();
  }

  addMember(cx) {
    const id = this.teamId();
    const name = this.mNameIn.value().trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
    const role = this.mRoleIn.value().trim() || "implementer", task = this.mTaskIn.value().trim();
    if (!id || this.adding === "starting") return;
    if (!name || !task) { this.adding = "Give it a name and what it's responsible for."; cx.notify(); return; }
    this.adding = "starting"; cx.notify();
    const args = [BIN() + "/team.mjs", "start", name, task, "--role", role, "--team", id];
    if (this.addModel) args.push("--model", this.addModel);
    if (this.addEffort) args.push("--effort", this.addEffort);
    cx.spawn(async (cx) => {
      const r = await exec("node", args, { timeout: 60000 }).catch((e) => ({ code: 1, stderr: String(e) }));
      if (r.code === 0) {
        this.adding = false; this.mNameIn.set_value(""); this.mRoleIn.set_value(""); this.mTaskIn.set_value(""); this.addModel = null; this.addEffort = null;
        let a = null; try { a = JSON.parse(r.stdout).address; } catch {}
        this.load(cx); if (a) this.select(a, cx);
      } else this.adding = "Couldn't start it: " + String(r.stderr || r.stdout || "").trim().replace(/^team: /, "").slice(0, 200);
      cx.notify();
    });
  }
  // Members who ended (Herdr restarted, or Stop team) and can come back into their own conversations.
  // Same rules as "team resume": the latest start per name; "team stop" keeps one ended; short helpers stay ended.
  resumable(ms) {
    const live = new Set(ms.map((m) => m.name)), last = new Map(), stopped = new Set();
    for (const e of this.log) {
      if ((e.kind === "start" || e.kind === "resume") && e.address) { last.set(e.to, e); stopped.delete(e.to); }
      if (e.kind === "stop") stopped.add(e.to);
    }
    return [...last.entries()].filter(([n, e]) => !live.has(n) && !stopped.has(n) && e.life !== "short").map(([n]) => n);
  }
  resume(cx) {
    const id = this.teamId();
    if (!id || this.resuming) return;
    this.resuming = true; this.resumeMsg = null; cx.notify();
    cx.spawn(async (cx) => {
      const r = await exec("node", [BIN() + "/team.mjs", "resume", "--team", id], { timeout: 300000 }).catch((e) => ({ code: 1, stderr: String(e) }));
      this.resuming = false;
      if (r.code !== 0) this.resumeMsg = "Couldn't resume: " + String(r.stderr || r.stdout || "").trim().replace(/^team: /, "").slice(0, 200);
      else { try { const j = JSON.parse(r.stdout); if (j.skipped?.length) this.resumeMsg = "Not resumed: " + j.skipped.map((s) => s.name + " (" + s.why + ")").join(", "); } catch {} }
      this.load(cx); cx.notify();
    });
  }
  relead(cx) {
    const id = this.teamId();
    if (!id || this.releading) return;
    this.releading = true; this.releadErr = null; cx.notify();
    cx.spawn(async (cx) => {
      const r = await exec("node", [BIN() + "/team.mjs", "relead", "--team", id], { timeout: 60000 }).catch((e) => ({ code: 1, stderr: String(e) }));
      this.releading = false;
      if (r.code !== 0) this.releadErr = "Couldn't start the lead: " + String(r.stderr || r.stdout || "").trim().replace(/^team: /, "").slice(0, 200);
      this.load(cx); cx.notify();
    });
  }
  sendMsg(cx) {
    const text = this.msgIn.value().trim();
    if (!text) return;
    const id = this.teamId();
    this.msgIn.set_value("");
    cx.spawn(async (cx) => { await exec("node", [BIN() + "/team.mjs", "send", "lead", text, "--team", id]).catch(() => {}); this.load(cx); });
  }

  createTeam(cx) {
    const name = this.nameIn.value().trim(), goal = this.goalIn.value().trim();
    if (!name || !goal) return;
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "team";
    this.creating = "starting";
    cx.notify();
    cx.spawn(async (cx) => {
      const folder = this.teamFolder();
      const r = await exec("node", [BIN() + "/team.mjs", "new", id, "--name", name, "--goal", goal, ...(folder ? ["--cwd", folder] : [])], { timeout: 60000, cwd: folder || undefined }).catch((e) => ({ code: 1, stderr: String(e) }));
      this.creating = r.code === 0 ? false : "Couldn't start the team: " + (r.stderr || "").trim();
      if (r.code === 0) { setS("team", id); this.nameIn.set_value(""); this.goalIn.set_value(""); this.pickedFolder = null; }
      this.load(cx);
    });
  }

  // Where a new team works: the current conversation's folder, else the shown space's.
  teamFolder() {
    if (this.pickedFolder) return this.pickedFolder; // chosen with Change…
    const cv = currentConvo();
    const tm = cv && terminals().find((x) => x.address === cv.address);
    const sp = spaces().find((s) => s.active);
    return tm?.foreground?.cwd || tm?.cwd || sp?.folder || null;
  }

  edgeCounts(ms) {
    const by = new Map();
    const key = (a, b) => [a, b].sort().join("|");
    for (const e of this.log) {
      if (e.kind !== "msg" && e.kind !== "reuse") continue;
      if (e.from === "you" || e.to === "you") continue;
      const k = key(e.from, e.to);
      const x = by.get(k) || { a: e.from, b: e.to, n: 0, direct: 0, via: 0, recent: 0 };
      x.n++;
      if (e.route?.choice === "direct" && e.from !== "lead" && e.to !== "lead") x.direct++;
      if (e.route?.choice === "lead" || e.route?.choice === "unsure") x.via++;
      if (Date.now() - Date.parse(e.t) < 5 * 60000) x.recent++;
      by.set(k, x);
    }
    return [...by.values()];
  }

  graph(t, ms) {
    // The panel's real size (small floors only): assuming more room than there is put nodes outside it.
    const W = Math.max(300, this.size.width), H = Math.max(150, this.size.height);
    const cx0 = W / 2, cy0 = H / 2;
    const lead = ms.find((m) => m.role === "lead");
    const workers = ms.filter((m) => m.role !== "lead" && m.role !== "helper" && m.life !== "short" && (!lead || m.parent === lead.address || !ms.some((p) => p.address === m.parent && p.role !== "lead")));
    const helpers = ms.filter((m) => !workers.includes(m) && m !== lead);
    // Small panel: workers as pills, a smaller lead, and every node kept inside the panel.
    const compact = W < 600 || H < 440;
    const half = compact ? { w: 56, h: 15 } : { w: 80, h: 22 };
    const L = compact ? 84 : 112;
    // An ellipse that uses the panel's width and its height (not a circle sized by the smaller of the two).
    const Rx = Math.max(L / 2 + half.w * 0.6, Math.min(W / 2 - half.w - 14, 300)), Ry = Math.max(L / 2 + half.h + 14, Math.min(H / 2 - half.h - 30, 280));
    const R2x = Math.min(W / 2 - 68, Rx + 150), R2y = Math.min(H / 2 - 22, Ry + 90);
    const clampP = ([x, y], hw = half.w, hh = half.h) => [Math.max(hw + 6, Math.min(W - hw - 6, x)), Math.max(hh + 6, Math.min(H - hh - 6, y))];
    const pos = new Map();
    if (lead) pos.set(lead.name, [cx0, cy0]);
    workers.forEach((w, i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, workers.length) + Math.PI / 4; pos.set(w.name, clampP([cx0 + Rx * Math.cos(a), cy0 + Ry * Math.sin(a)])); });
    helpers.forEach((h, i) => {
      const parent = ms.find((m) => m.address === h.parent);
      const pp = parent && pos.get(parent.name);
      const a = pp ? Math.atan2(pp[1] - cy0, pp[0] - cx0) + (i % 2 ? 0.25 : -0.25) : (2 * Math.PI * i) / Math.max(1, helpers.length);
      // Out past its parent; where that lands on another node (a small panel), the nearest clear spot around the ring.
      const base = pp ? Math.atan2((pp[1] - cy0) / Ry, (pp[0] - cx0) / Rx) : a;
      const taken = [...pos.entries()].map(([n, [x, y]]) => { const m = ms.find((q) => q.name === n); const lead_ = m?.role === "lead", help = m && !workers.includes(m) && !lead_; const hw = lead_ ? L / 2 : help ? 66 : half.w, hh = lead_ ? L / 2 : help ? 14 : half.h + 2; return { x: x - hw, y: y - hh, w: hw * 2, h: hh * 2 }; });
      let spot = null;
      for (const d of [i % 2 ? 0.25 : -0.25, i % 2 ? -0.25 : 0.25, 0.55, -0.55, 0.9, -0.9, 1.3, -1.3, 1.8, -1.8, 2.4, -2.4, Math.PI]) {
        const p = clampP([cx0 + R2x * Math.cos(base + d), cy0 + R2y * Math.sin(base + d)], 66, 14);
        if (!spot) spot = p;
        const r = { x: p[0] - 66, y: p[1] - 14, w: 132, h: 28 };
        if (!taken.some((b) => r.x < b.x + b.w + 6 && b.x < r.x + r.w + 6 && r.y < b.y + b.h + 6 && b.y < r.y + r.h + 6)) { spot = p; break; }
      }
      pos.set(h.name, spot);
    });
    // Where the nodes are, so a count is never drawn under one (or on another count).
    const boxes = ms.map((m) => {
      const [x, y] = pos.get(m.name) ?? [cx0, cy0];
      const hw = m.role === "lead" ? L / 2 : helpers.includes(m) ? 66 : half.w, hh = m.role === "lead" ? L / 2 : helpers.includes(m) ? 14 : half.h + 2;
      return { x: x - hw, y: y - hh, w: hw * 2, h: hh * 2 };
    });
    const hits = (r, q) => r.x < q.x + q.w + 5 && q.x < r.x + r.w + 5 && r.y < q.y + q.h + 5 && q.y < r.y + r.h + 5;
    const counts = this.edgeCounts(ms);
    const sel = S("teamSel", null);
    const layers = [], chips = [];
    // Lines: lead to every worker, worker to its helpers, then any pair that messaged directly.
    const lines = [];
    for (const w of workers) if (lead) lines.push({ a: lead.name, b: w.name });
    for (const h of helpers) { const p = ms.find((m) => m.address === h.parent); if (p) lines.push({ a: p.name, b: h.name, helper: true }); }
    for (const c of counts) if (!lines.some((l) => (l.a === c.a && l.b === c.b) || (l.a === c.b && l.b === c.a)) && pos.has(c.a) && pos.has(c.b)) lines.push({ a: c.a, b: c.b, curve: true });
    const W2 = Math.round(W), H2 = Math.round(H);
    for (const l of lines) {
      const p1 = pos.get(l.a), p2 = pos.get(l.b);
      if (!p1 || !p2) continue;
      const c = counts.find((x) => (x.a === l.a && x.b === l.b) || (x.a === l.b && x.b === l.a));
      const n = c?.n ?? 0;
      const color = l.helper ? "#4a4f57" : c?.via && !c?.direct && l.curve ? PURPLE : l.curve ? TEAL : c?.recent ? t.accent : "#4a5058";
      let pb = PathBuilder.stroke(l.helper ? 1 : 1 + Math.min(6, n * 0.45));
      if (l.helper || (l.curve && c?.via && !c?.direct)) pb = pb.dash_array([5, 4]);
      pb = pb.move_to(p1[0], p1[1]);
      const mx = (p1[0] + p2[0]) / 2, my = (p1[1] + p2[1]) / 2 - (l.curve ? 60 : 0);
      pb = l.curve ? pb.curve_to(p2[0], p2[1], mx, my) : pb.line_to(p2[0], p2[1]);
      layers.push(div().absolute().top(0).left(0).w(W2).h(H2).child(globalThis.window.paint_path(pb.build(), color)));
      if (n > 0) {
        const on = this.pair && this.pair.join() === [l.a, l.b].join();
        const label = c.direct && l.curve ? c.direct + " direct" : c.via && l.curve ? c.via + " via lead" : String(n);
        // The count sits on its line, at the first spot from the middle outward that is clear of every node.
        const cw = Math.max(24, label.length * 6.8 + 16);
        const at = (u) => l.curve ? [(1 - u) * (1 - u) * p1[0] + 2 * (1 - u) * u * mx + u * u * p2[0], (1 - u) * (1 - u) * p1[1] + 2 * (1 - u) * u * my + u * u * p2[1]] : [p1[0] + (p2[0] - p1[0]) * u, p1[1] + (p2[1] - p1[1]) * u];
        let spot = null, least = Infinity;
        const overlap = (r, b) => Math.max(0, Math.min(r.x + r.w, b.x + b.w) - Math.max(r.x, b.x)) * Math.max(0, Math.min(r.y + r.h, b.y + b.h) - Math.max(r.y, b.y));
        for (const u of [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.2, 0.8]) {
          const [x, y] = at(u);
          const r = { x: x - cw / 2, y: y - 11, w: cw, h: 22 };
          if (!boxes.some((b) => hits(r, b))) { spot = r; break; }
          const o = boxes.reduce((s, b) => s + overlap(r, b), 0);
          if (o < least) { least = o; spot = r; }
        }
        boxes.push(spot);
        chips.push(div().id("cnt-" + l.a + "-" + l.b).absolute().left(Math.round(spot.x)).top(Math.round(spot.y)).h(22).min_w(24).px(7).rounded_full().border(1).border_color(on ? t.accent : t.border).bg(t.background)
          .font_family(mono).text_size(11).text_color(l.curve ? (c.direct ? TEAL : PURPLE) : t.muted).flex().items_center().justify_center().cursor_pointer()
          .tooltip("Show the messages between " + l.a + " and " + l.b)
          .on_click((_e, cx) => { this.pair = on ? null : [l.a, l.b]; setS(S("coordNarrow", false) ? "coordLogN" : "coordLog", true); cx.notify(); }).child(label));
      }
    }
    const node = (m) => {
      const [x, y] = pos.get(m.name) ?? [cx0, cy0];
      const on = sel === m.address, col = statusColor(t, m.status);
      if (m.role === "lead") return v_flex().id("n-" + m.address).absolute().left(Math.round(x - L / 2)).top(Math.round(y - L / 2)).size(L).rounded_full().border(2).border_color(on ? t.accent : "#4c3f7a").bg(on ? t.raised : t.background)
        .items_center().justify_center().gap(2).cursor_pointer().on_click((_e, cx) => this.select(m.address, cx))
        .child(dot(col, 9)).child(div().text_size(compact ? 13 : 15).font_semibold().text_color(t.foreground).child("lead")).when(!compact, (e) => e.child(div().font_family(mono).text_size(10.5).text_color(t.dim).child(m.model + " · " + m.effort))).child(div().text_size(11).text_color(col).child(statusWord(m.status)));
      if (compact && !helpers.includes(m)) return h_flex().id("n-" + m.address).absolute().left(Math.round(x - 56)).top(Math.round(y - 15)).w(112).h(30).px(10).gap(6).items_center().rounded_full().border(1).border_color(on ? t.accent : t.border).bg(on ? t.raised : t.background).cursor_pointer()
        .tooltip(m.name + " · " + statusWord(m.status) + " · " + m.model + " · " + m.effort).on_click((_e, cx) => this.select(m.address, cx))
        .child(dot(col, 8)).child(div().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(m.name));
      if (helpers.includes(m)) return h_flex().id("n-" + m.address).absolute().left(Math.round(x - 60)).top(Math.round(y - 14)).h(28).px(10).gap(6).items_center().rounded_full().border(1).border_dashed().border_color("#4a4f57").bg(t.background).cursor_pointer()
        .tooltip(m.name + ": helper · " + m.model + " · " + m.effort).on_click((_e, cx) => this.select(m.address, cx))
        .child(dot(col, 6)).child(div().text_size(11.5).text_color(t.muted).child(m.name)).child(div().text_size(11).text_color(t.dim).child(m.life === "short" ? "short-lived" : "long-lived"));
      return v_flex().id("n-" + m.address).absolute().left(Math.round(x - 80)).top(Math.round(y - 22)).w(160).py(6).px(10).rounded(14).border(1).border_color(on ? t.accent : t.border).bg(on ? t.raised : t.background).shadow_lg().cursor_pointer()
        .tooltip(m.name + " · " + m.role + (m.task ? " · " + m.task : "") + " · model and effort " + PICKED(m.picked))
        .on_click((_e, cx) => this.select(m.address, cx))
        .child(h_flex().gap(7).items_center().child(dot(col, 9)).child(div().text_size(13).font_semibold().text_color(t.foreground).child(m.name)).child(div().flex_1().truncate().text_size(11).text_color(col).child(statusWord(m.status))))
        .child(div().pl(16).truncate().font_family(mono).text_size(10.5).text_color(t.dim).child(m.model + " · " + m.effort));
    };
    return div().id("graph").size_full().relative().overflow_hidden()
      .on_size_change((s, cx) => { const z = Number(settings().zoom) || 1; const w = s.width / z, h = s.height / z; if (Math.abs(w - this.size.width) > 2 || Math.abs(h - this.size.height) > 2) { this.size = { width: w, height: h }; cx.notify(); } })
      // Counts are drawn last so a node never hides one, even where a small panel leaves them no clear spot.
      .children(layers).children(ms.map(node)).children(chips)
      .when(!ms.length, (e) => e.child(v_flex().size_full().px(24).items_center().justify_center().gap(6).child(div().text_center().text_size(14).text_color(t.foreground).child("This team has no live sessions"))
        .child(div().max_w(420).text_center().text_size(12.5).line_height(1.5).text_color(t.dim).child(this.resumeMsg || this.releadErr || (this.resumable(ms).length ? "Herdr restarted or the team was stopped. Resume brings every member back into its own conversation, where it left off." : "Its lead has ended. Start it again to pick the team back up; the team's log stays.")))
        .child(h_flex().pt(6).gap(8)
          .when(this.resumable(ms).length > 0, (e) => e.child(btn(t, "resume-all", this.resuming ? "Resuming…" : "Resume team (" + this.resumable(ms).length + ")", (_e, cx) => this.resume(cx), "primary")))
          .child(btn(t, "relead", this.releading ? "Starting the lead…" : this.resumable(ms).length ? "Start a fresh lead" : "Restart lead", (_e, cx) => this.relead(cx), this.resumable(ms).length ? "plain" : "primary")))));
  }

  logPane(t, ms, fill = false) {
    const sel = S("teamSel", null);
    const selName = ms.find((m) => m.address === sel)?.name;
    let L = this.log.slice().reverse();
    if (this.pair) L = L.filter((e) => this.pair.includes(e.from) && this.pair.includes(e.to));
    else if (selName) L = L.filter((e) => e.from === selName || e.to === selName);
    if (this.filter === "you") L = L.filter((e) => e.to === "you" || ms.some((m) => m.status === "blocked" && m.name === e.from));
    const who = (n) => (n === "you" ? t.foreground : n === "lead" ? PURPLE : "#93c5fd");
    const RL = { direct: "sent direct", lead: "sent through lead", unsure: "was unsure, so sent through lead", model: "picked the model and effort", reuse: "gave it to an idle worker" };
    const title = this.pair ? this.pair.join(" ↔ ") : selName ? "Messages with " + selName : "Coordination log";
    return v_flex().when(fill, (e) => e.flex_1().min_w(0)).when(!fill, (e) => e.w(Math.min(this.logW, Math.round((this.full ?? 1000) * 0.4))).flex_none()).h_full().rounded(12).border(1).border_color(t.border).bg(t.surface).overflow_hidden()
      .child(h_flex().flex_wrap().py(10).pl(14).pr(8).gap(8).items_center()
        .child(div().flex_1().min_w(80).truncate().text_size(13).font_semibold().text_color(t.foreground).child(title))
        .when(Boolean(this.pair), (e) => e.child(btn(t, "pair-x", "Show all", (_e, cx) => { this.pair = null; cx.notify(); })))
        .child(h_flex().flex_none().p(2).gap(2).rounded(7).border(1).border_color(t.border)
          .children([["all", "All"], ["you", "Needs you"]].map(([k, l]) => div().id("lf-" + k).h(22).px(8).rounded(5).text_size(11.5).flex().items_center().cursor_pointer().bg(this.filter === k ? t.raised : "#00000000").text_color(this.filter === k ? t.foreground : t.dim).on_click((_e, cx) => { this.filter = k; cx.notify(); }).child(l))))
        .when(fill, (e) => e.child(iconBtn(t, "log-back", ICON("close"), "Back to the team", () => setS("coordLogN", false)))))
      .child(v_flex().id("log").flex_1().min_h(0).overflow_y_scroll().px(6).pb(8).gap(2)
        .children(L.map((e, i) => v_flex().id("le-" + i).py(9).px(10).gap(4).rounded(8).hover((h) => h.bg(t.hover)).cursor_pointer()
          .on_click((_e, cx) => { const m = ms.find((x) => x.name === (e.from === "you" ? e.to : e.from)); if (m) this.select(m.address, cx); })
          .child(h_flex().flex_wrap().gap(6).items_center().text_size(11.5)
            .child(div().font_semibold().text_color(who(e.from)).child(e.from)).child(div().text_color(t.dim).child(e.kind === "start" ? "started" : e.kind === "reuse" ? "gave the next task to" : e.kind === "stop" ? "stopped" : "→"))
            .when(e.route?.choice === "lead" || e.route?.choice === "unsure", (x) => x.child(div().text_color(PURPLE).child("lead →")))
            .child(div().text_color(who(e.to)).child(e.to)).child(div().flex_1()).child(div().font_family(mono).text_color(t.dim).child(hhmm(e.t))))
          .when(Boolean(e.text), (x) => x.child(div().text_size(12.5).line_height(1.45).text_color(t.muted).child(e.kind === "start" ? e.text + " (" + e.model + ", " + e.effort + ")" : e.text)))
          .when(Boolean(e.route && e.route.choice !== "direct" && RL[e.route.choice]), (x) => x.child(div().text_size(11).text_color(t.dim).child("Jev " + RL[e.route.choice] + (e.route.p != null ? " (" + e.route.p + ")" : "") + (e.route.why && e.route.choice !== "unsure" ? ": " + e.route.why : ""))))))
        .when(!L.length, (e) => e.child(div().p(12).text_size(12.5).text_color(t.dim).child(this.filter === "you" ? "Nothing here needs you right now." : "No messages yet."))));
  }

  resizer(id, which) {
    return div().id(id).w(6).mx(-3).h_full().flex_none().cursor_col_resize()
      .on_mouse_down("left", (ev, cx) => { cx.stop_propagation(); this.drag = { which, x0: ev.position.x, w0: which === "chat" ? this.chatW : this.logW }; });
  }

  digestCard(t, ms) {
    const dg = S("digest", null);
    const id = this.teamId();
    if (!dg || dg.team !== id || dg.mode === "closed") return null;
    const seen = S("teamSeen", {})[id] || "";
    const L = this.log.filter((e) => e.t > seen);
    const needs = ms.filter((m) => m.status === "blocked").map((m) => ({ m, text: "needs you: " + (m.task || "a question or permission") }));
    for (const e of L) if (e.to === "you") needs.push({ m: ms.find((x) => x.name === e.from), text: e.text });
    const done = ms.filter((m) => m.status === "done").map((m) => ({ m, text: "finished " + (m.task || "its task") }));
    const prog = ms.filter((m) => m.status === "working").map((m) => ({ m, text: "is working on " + (m.task || "its task") }));
    const big = dg.mode === "big";
    const team = this.teams.find((x) => x.id === id);
    const close = () => { patchS("teamSeen", id, new Date().toISOString()); setS("digest", { ...dg, mode: "closed" }); };
    const chip = (n, l, c) => div().h(22).px(9).rounded_full().bg(c + "26").text_color(c).text_size(11.5).flex().items_center().child(n + " " + l);
    const item = (x, c) => h_flex().gap(10).items_start().child(div().mt(6).size(8).rounded_full().bg(c)).child(v_flex().flex_1().gap(6)
      .child(div().text_size(13).line_height(1.45).text_color(t.muted).child((x.m?.name ? x.m.name + " " : "") + x.text))
      .when(Boolean(x.m), (e) => e.child(h_flex().gap(6).child(btn(t, "dgi-" + (x.m?.address ?? "") + c, "Open chat", (_e, cx) => this.select(x.m.address, cx))))));
    const sum = this.digest?.summary || [needs.length && needs.length + " need you", done.length && done.length + " finished", prog.length && prog.length + " working"].filter(Boolean).join(", ") || "Nothing new.";
    return v_flex().absolute().right(14).bottom(14).w(big ? 420 : 340).max_h(480).p(14).gap(10).rounded(12).border(1).border_color(t.border).bg(t.surface).shadow_lg().overflow_y_scroll()
      .child(h_flex().gap(8).items_center().child(div().text_size(13.5).font_semibold().text_color(t.foreground).child("While you were away")).child(div().flex_1().truncate().text_size(11.5).text_color(t.dim).child(team?.name ?? id))
        .child(iconBtn(t, "tdg-size", ICON(big ? "chevron-down" : "chevron"), big ? "Shrink" : "Expand", () => setS("digest", { ...dg, mode: big ? "small" : "big" }), 24)).child(iconBtn(t, "tdg-x", ICON("close"), "Dismiss", close, 24)))
      .child(h_flex().flex_wrap().gap(6).child(chip(needs.length, "need you", t.blocked)).child(chip(done.length, "finished", t.done)).child(chip(prog.length, "in progress", t.working)))
      .when(!big, (e) => e.child(div().text_size(12.5).line_height(1.45).text_color(t.muted).child(sum))
        .child(h_flex().gap(6).child(btn(t, "tdg-all", "Show all", () => setS("digest", { ...dg, mode: "big" }), "primary"))
          .when(needs.length > 0 && Boolean(needs[0].m), (x) => x.child(btn(t, "tdg-next", "Next that needs you", (_e, cx) => this.select(needs[0].m.address, cx))))))
      .when(big, (e) => e
        .when(needs.length > 0, (x) => x.child(div().text_size(11).text_color(t.blocked).child("NEEDS YOU")).children(needs.map((n) => item(n, t.blocked))))
        .when(done.length > 0, (x) => x.child(div().text_size(11).text_color(t.done).child("FINISHED")).children(done.map((n) => item(n, t.done))))
        .when(prog.length > 0, (x) => x.child(div().text_size(11).text_color(t.working).child("IN PROGRESS")).children(prog.map((n) => item(n, t.working))))
        .child(div().text_size(12).text_color(t.dim).child((this.digest?.jev ? "Jev " + this.digest.jev + " · " : "") + L.length + " updates since you last looked")));
  }

  render(cx) {
    const t = theme();
    const req = S("newTeam", 0);
    if (req !== this.newReq) { this.newReq = req; if (!this.creating) this.creating = true; }
    const id = this.teamId();
    const team = this.teams.find((x) => x.id === id);
    const ms = this.members();
    const sel = S("teamSel", null);
    const selM = ms.find((m) => m.address === sel);
    // Panes give way so the graph keeps room: the log folds first, then the chat narrows.
    const full = this.full ?? 1000;
    // A narrow view shows one thing at a time: a member's chat or the log takes the team's place, with a way back.
    const narrow = full < NARROW;
    const page = !narrow ? null : selM && this.chat && this.chatAddr === selM.address ? "chat" : team && S("coordLogN", false) ? "log" : "team";
    const wantLog = S("coordLog", true) && Boolean(team);
    let chatW = Math.min(this.chatW, Math.round(full * 0.45));
    const graphRoom = (log, cw) => full - (selM ? cw + 6 : 0) - (log ? Math.min(this.logW, Math.round(full * 0.4)) + 6 : 46);
    const logOpen = !narrow && wantLog && graphRoom(true, chatW) >= 420;
    if (selM && graphRoom(logOpen, chatW) < 420) chatW = Math.max(280, full - 420 - (logOpen ? this.logW + 6 : 46) - 6);
    this.effChatW = chatW;
    const toggleForm = (_e, cx) => { this.creating = this.creating ? false : true; cx.notify(); };
    // The card's header belongs to the shown team. With no team there is none: the empty state says what to do.
    const header = !team ? null : h_flex().flex_wrap().py(12).px(16).gap_x(12).gap_y(8).items_center().border_b(1).border_color(t.border)
      .child(v_flex().flex_1().min_w(160).gap(3)
        .child(h_flex().min_w(0).gap(10).items_end().child(div().flex_shrink_1().min_w(0).truncate().text_size(16).font_semibold().text_color(t.foreground).child(team.name ?? id)).child(div().flex_none().text_size(12).text_color(t.dim).child(ms.length + (ms.length === 1 ? " session" : " sessions"))))
        .when(Boolean(team?.goal), (e) => e.child(div().truncate().text_size(12.5).text_color(t.muted).child(team.goal))))
      .when(Boolean(team), (e) => e.child(h_flex().flex_wrap().gap(6)
        // Some members ended (Herdr restarted, or they were stopped with the team): bring them all back at once.
        .when(ms.length > 0 && this.resumable(ms).length > 0, (e) => e.child(div().id("resume-h").tooltip("Back into their own conversations: " + this.resumable(ms).join(", "))
          .child(btn(t, "rs", this.resuming ? "Resuming…" : "Resume " + this.resumable(ms).length + (this.resumable(ms).length === 1 ? " member" : " members"), (_e, cx) => this.resume(cx), "primary"))))
        .child(btn(t, "ck", "Check in", () => { const l = ms.find((m) => m.role === "lead"); if (l) send(l.address, "Check in with every worker and tell me where things stand."); }))
        .child(btn(t, "ng", "New goal", (_e, cx) => { const l = ms.find((m) => m.role === "lead"); if (l) this.select(l.address, cx, true); }))
        .child(btn(t, "ps", "Pause", () => { const l = ms.find((m) => m.role === "lead"); if (l) send(l.address, "Pause the team: ask every worker to stop after its current step and wait."); }))
        .child(btn(t, "am", "Add member", (_e, cx) => { this.adding = this.adding ? false : true; cx.notify(); }))
        .child(div().id("stop-h").tooltip("Ends every session. Resume team brings them back where they left off.").child(btn(t, "sp", "Stop team", () => { for (const m of ms) hc(["kill", m.address]); })))))
      // New team lives on the sidebar's + next to Coordination; with the sidebar folded it's offered here.
      .when(railFolded(), (e) => e.child(iconBtn(t, "nt", ICON("plus"), "New team", toggleForm)));
    const form = this.creating ? v_flex().p(16).gap(10).border_b(1).border_color(t.border)
      .child(div().text_size(13).font_semibold().text_color(t.foreground).child("Start a team"))
      .child(div().text_size(12.5).line_height(1.5).text_color(t.dim).child("A lead session plans the work and starts long-lived workers. Jev picks each one's model and effort when it's set up; otherwise the lead does, or a default by role."))
      .child(h_flex().id("nt-folder").min_w(0).gap(6).items_center().text_size(12).text_color(t.dim).tooltip(this.teamFolder() ?? "Your home folder")
        .child(div().flex_none().child("Works in")).child(div().flex_1().min_w(0).truncate().font_family(mono).text_size(11.5).text_color(t.muted).child((this.teamFolder() ?? "your home folder").replace(/\\/g, "/").replace(/^.*\/(?=[^/]+\/[^/]+$)/, "…/")))
        .child(btn(t, "nt-pick", "Change…", (_e, cx) => cx.spawn(async (cx) => { const f = await pickFolder({ prompt: "Use this folder" }).catch(() => null); if (f) { this.pickedFolder = f; cx.notify(); } }))))
      .child(field(t, Input.new(this.nameIn))).child(field(t, Input.new(this.goalIn)))
      .child(h_flex().gap(8).child(btn(t, "nt-go", this.creating === "starting" ? "Starting…" : "Start the lead", (_e, cx) => this.createTeam(cx), "primary")).child(btn(t, "nt-x", "Cancel", (_e, cx) => { this.creating = false; cx.notify(); })))
      .when(typeof this.creating === "string" && this.creating !== "starting", (e) => e.child(div().text_size(12).text_color(t.blocked).child(this.creating))) : null;

    // Chips for an optional choice: "Auto" leaves it to Jev, or to the default by role without Jev.
    const chips = (key, opts, cur, set) => h_flex().flex_wrap().gap(4).children([[null, "Auto"], ...opts].map(([v, label]) =>
      btn(t, key + (v ?? "auto"), label, (_e, cx) => { set(v); cx.notify(); }, cur === v ? "primary" : "plain")));
    const addForm = team && this.adding ? v_flex().p(16).gap(10).border_b(1).border_color(t.border)
      .child(div().text_size(13).font_semibold().text_color(t.foreground).child("Add a member"))
      .child(div().text_size(12.5).line_height(1.5).text_color(t.dim).child("Starts a long-lived session on this team, attached to the lead: it reports to the lead, and the lead is told it joined."))
      .child(h_flex().gap(8).child(div().flex_1().child(field(t, Input.new(this.mNameIn)))).child(div().flex_1().child(field(t, Input.new(this.mRoleIn)))))
      .child(field(t, Input.new(this.mTaskIn)))
      .child(h_flex().gap(10).items_center().child(div().w(52).text_size(12).text_color(t.dim).child("Model")).child(chips("amm-", [["haiku", "Haiku"], ["sonnet", "Sonnet"], ["opus", "Opus"]], this.addModel, (v) => { this.addModel = v; })))
      .child(h_flex().gap(10).items_center().child(div().w(52).text_size(12).text_color(t.dim).child("Effort")).child(chips("ame-", [["low", "Low"], ["medium", "Medium"], ["high", "High"], ["xhigh", "Xhigh"], ["max", "Max"]], this.addEffort, (v) => { this.addEffort = v; })))
      .child(h_flex().gap(8).child(btn(t, "am-go", this.adding === "starting" ? "Starting…" : "Start member", (_e, cx) => this.addMember(cx), "primary")).child(btn(t, "am-x", "Cancel", (_e, cx) => { this.adding = false; cx.notify(); })))
      .when(typeof this.adding === "string" && this.adding !== "starting", (e) => e.child(div().text_size(12).text_color(t.blocked).child(this.adding))) : null;

    const main = v_flex().flex_1().min_w(280).h_full().rounded(12).border(1).border_color(t.border).bg(t.surface).overflow_hidden()
      .when(Boolean(header), (e) => e.child(header)).when(Boolean(form), (e) => e.child(form)).when(Boolean(addForm), (e) => e.child(addForm))
      .child(div().flex_1().min_h(0).relative().child(team ? this.graph(t, ms) : v_flex().size_full().px(24).items_center().justify_center().gap(10)
        .child(svg(ICON("coord")).size(22).text_color(t.accent))
        .child(div().text_center().text_size(15).text_color(t.foreground).child("No teams yet"))
        .child(div().max_w(380).text_center().text_size(12.5).line_height(1.5).text_color(t.dim).child("A team is a lead session that plans the work and runs long-lived workers. You talk to the lead; the graph here shows who is messaging whom."))
        .when(!this.creating, (e) => e.child(div().pt(4).child(btn(t, "nt-empty", "New team", toggleForm, "primary"))))))
      .when(Boolean(team) && !selM, (e) => e.child(h_flex().py(8).px(12).gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().min_w(0).child(field(t, Input.new(this.msgIn))))
        .child(btn(t, "lead-send", "Send", (_e, cx) => this.sendMsg(cx), "primary"))))
      // The legend is the first thing to go in a short window: the graph needs the height more.
      .when(ms.length > 0 && (this.fullH ?? 900) >= 560, (e) => e.child(div().id("graph-hint").py(8).px(16).border_t(1).border_color(t.border).text_size(11).text_color(t.dim).truncate()
        .tooltip("Click a member for its chat · click a number for those messages · thicker = more messages · teal = direct · dashed purple = via lead")
        .child("Click a member for its chat · click a number for those messages · thicker = more messages · teal = direct · dashed purple = via lead")));

    const chatPane = selM && this.chat && this.chatAddr === selM.address ? v_flex().when(narrow, (e) => e.flex_1().min_w(0)).when(!narrow, (e) => e.w(chatW).flex_none()).h_full().gap(6)
      .child(h_flex().py(8).pl(narrow ? 6 : 12).pr(12).gap(8).items_center().rounded(12).border(1).border_color(t.border).bg(t.surface)
        .when(narrow, (e) => e.child(iconBtn(t, "chat-back", div().text_size(16).child("←"), "Back to the team", (_e, cx) => this.select(selM.address, cx))))
        .child(dot(statusColor(t, selM.status), 8)).child(div().flex_none().text_size(14).font_semibold().text_color(t.foreground).child(selM.name))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(selM.role + " · " + selM.model + " · " + selM.effort + ({ jev: " (Jev)", you: " (set by you)", default: " (default)" }[selM.picked] ?? "")))
        .child(iconBtn(t, "fs", "⤢", "Open full screen chat", () => { setS("cur", selM.address); setS("mode", "convo"); run("layout.select", { stack: "main", child: "convo" }); run("agent.focus", { terminal: selM.address }); }))
        .when(!narrow, (e) => e.child(iconBtn(t, "chat-x", ICON("close"), "Close chat", (_e, cx) => this.select(selM.address, cx)))))
      .child(div().flex_1().min_h(0).child(this.chat)) : null;

    const dg = this.digestCard(t, ms);
    return v_flex().id("coord").size_full().gap(6).pb(6)
      .on_size_change((s, cx) => { const z = Number(settings().zoom) || 1; const w = s.width / z; const hh = s.height / z; if (Math.abs(hh - (this.fullH ?? 0)) > 2) { this.fullH = hh; cx.notify(); } if (Math.abs(w - (this.full ?? 0)) > 2) { this.full = w; if ((w < NARROW) !== S("coordNarrow", false)) setS("coordNarrow", w < NARROW); cx.notify(); } })
      .on_window_mouse_move((ev, cx) => {
        if (!this.drag) return;
        if (ev.pressed_button !== "left") { this.drag = null; return; }
        const z = Number(settings().zoom) || 1;
        const w = Math.round(this.drag.w0 - (ev.position.x - this.drag.x0) / z);
        if (this.drag.which === "chat") this.chatW = Math.max(300, Math.min(620, w)); else this.logW = Math.max(240, Math.min(520, w));
        cx.notify();
      })
      .on_window_mouse_up("left", () => { this.drag = null; })
      .child(h_flex().flex_1().min_h(0).gap(6).relative()
        .when(!narrow || page === "team", (e) => e.child(main))
        .when(Boolean(chatPane) && !narrow, (e) => e.child(this.resizer("rs-chat", "chat")).child(chatPane))
        .when(page === "chat", (e) => e.child(chatPane))
        .when(page === "log", (e) => e.child(this.logPane(t, ms, true)))
        .when(logOpen, (e) => e.child(this.resizer("rs-log", "log")).child(this.logPane(t, ms)))
        .when(!logOpen && Boolean(team) && (!narrow || page === "team"), (e) => e.child(v_flex().id("log-strip").w(40).flex_none().h_full().items_center().gap(10).py(12).rounded(12).border(1).border_color(t.border).bg(t.surface).cursor_pointer()
          .tooltip("Show coordination log").on_click(() => setS(narrow ? "coordLogN" : "coordLog", true))
          .child(svg(ICON("sidebar-right")).size(15).text_color(t.dim)).child(div().text_size(12).text_color(t.muted).child("Log"))
          .when(ms.some((m) => m.status === "blocked"), (x) => x.child(div().min_w(18).h(18).px(4).rounded(9).bg(t.blocked).text_color("#1a1205").text_size(11).font_semibold().flex().items_center().justify_center().child(String(ms.filter((m) => m.status === "blocked").length))))))
        .when(Boolean(dg), (e) => e.child(dg)))
      .child(div().flex_none().child(statusBar(t, selM ? sel : null, selM ? this.status : this.usage, { name: selM?.name, width: full, empty: selM ? null : team ? "Select a member to see its status line" : "A member's status line shows here" })));
  }
}
