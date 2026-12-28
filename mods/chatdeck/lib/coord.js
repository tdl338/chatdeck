// Coordination: a lead in the middle, its long-lived workers around it, helpers further out.
// Lines get thicker with the messages sent along them; click a count for those messages,
// click a member for its chat on the right. The log on the far right folds away.
import { View, div, svg, PathBuilder } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { resumableOf, TEAM_STOP } from "./resumable.js";
import { asShaped } from "../bin/qshape.mjs";
import { closingOf, keptUntil } from "./keeps.js";
import { artifactsFold, readTeamArtifacts } from "./artifacts.js";
import { waitingRows } from "./waiting.js";
import { theme, terminals, spaces, exec, readTextFile, checking, run, settings, pickFolder } from "herdr";
import { deadlineLeft, unlockText } from "./deadline.js";
import { S, setS, selOf, setSelOf, patchS, readJson, readTail, teamLog, listTeams, isCoord, onScreen, helperJob, currentConvo, BIN, DATA, watchStale, statusColor, statusWord, dot, btn, iconBtn, ICON, send, mono, hhmm, railFolded, span, openConvo, ago } from "./common.js";

// Narrower than this (logical px) and Coordination shows one thing at a time: the team, a member's chat, or the log.
const NARROW = 720;
// How long a pending idle close waits after the lead is told (the watchdog's CLOSE.grace: 30 minutes).
const CLOSE_GRACE_MS = 30 * 60000;
// Whole minutes until an idle member closes by itself (the watchdog's countdown).
const closeLeft = (c) => Math.max(0, Math.ceil((c.at + CLOSE_GRACE_MS - Date.now()) / 60000));
// Who chose a member's model and effort (its chatdeck.picked label; older members have none).
const PICKED = (p) => ({ jev: "picked by Jev", you: "set by you", default: "a default for its role" }[p] ?? "picked at launch");
// A text box with a visible edge.
const field = (t, input) => h_flex().h(34).px(10).rounded(8).border(1).border_color(t.border).bg(t.background).items_center().text_size(13).child(div().flex_1().min_w(0).child(input));
import { Chat } from "./chat.js";
import { statusBar, loadStatus } from "./status.js";

const TEAL = "#5eead4", PURPLE = "#c4b5fd";

// T220: a subtask's parent (its parent field, else the old "T9 part:" title), and every task's children, built in one pass (bin/subtasks.mjs has the same rule).
const PART_RE = /^(T\d+) part:/i;
export const parentId = (x) => (x && x.parent ? String(x.parent).toUpperCase() : (PART_RE.exec(String(x?.title || "")) || [])[1]?.toUpperCase() || null);
export function childMap(tasks) { const m = new Map(); for (const x of tasks || []) { const p = parentId(x); if (!p) continue; if (!m.has(p)) m.set(p, []); m.get(p).push(x); } return m; }
const LOG_ROWS = 200, DONE_CARDS = 40, NEEDS_SHOWN = 20;
// Why a team.mjs command failed, in its own words.
const whyOf = (r) => String(r?.stderr || r?.stdout || "").trim().replace(/^team: /, "").slice(0, 200) || "it gave no reason";
/** The recommended options of a checklist, as numbers from 1. They are stored as their texts joined by " + ", which an option's own text can hold too. */
export function recommendedOf(def, opts) {
  if (!def || def === "none") return [];
  const dead = new Set();
  const from = (s) => { if (dead.has(s)) return null;
    for (let i = 0; i < opts.length; i++) { const o = String(opts[i]); if (s === o) return [i + 1]; if (o && s.startsWith(o + " + ")) { const rest = from(s.slice(o.length + 3)); if (rest) return [i + 1, ...rest]; } }
    dead.add(s); return null; };
  return from(String(def)) ?? String(def).split(" + ").map((d) => opts.indexOf(d) + 1).filter((n) => n > 0);
}
/** The id of a new team from its name: the letters and digits of it, "team" when it has none of a-z and 0-9. Another team that has it already gets out of the way with a number; one of the same name is left for "team new" to refuse. */
export function newTeamId(name, teams) {
  const cut = (n) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-/, "").slice(0, n).replace(/-$/, "") || "team";
  const taken = (id) => (teams || []).some((x) => x.id === id && (x.name ?? x.id) !== name);
  let id = cut(24); for (let i = 2; taken(id); i++) id = cut(23 - String(i).length) + "-" + i;
  return id;
}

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
    // Questions the lead collected for you, held commands, and the permissions review.
    this.board = { tasks: [] }; this.dataTeam = null; this.tab = S("coordTab", "graph"); this.taskFor = null; this.taskOpen = null;
    this.taskIn = InputState.new({ placeholder: "New task, e.g. Review the dose keypad on a small phone" });
    this.taskIn.on("submit", (_e, cx) => { if (cx) this.addTask(cx); });
    this.answerIn = InputState.new({ placeholder: "Your answer…" }); this.answering = null;
    this.answerIn.on("submit", (_e, cx) => { if (cx && this.answering) this.answerQ(this.answering, this.answerIn.value().trim(), cx); });
    this.questions = []; this.holds = []; this.panel = null; this.cardMenu = null; this.resumeModal = null; this.qIns = {}; this.qPick = {}; this.qFold = {}; this.membersMenu = false; this.perms = null; this.permSel = new Set(); this.watched = {};
    this.msgIn.on("submit", (_e, cx) => this.sendMsg(cx));
    // The team's billing project for ActivityWatch (bin/aw.mjs; set here or from the sidebar's team menu): free text, saved by `team aw project set`.
    this.billing = ""; this.billEdit = false; this.autoResume = false; this.autoLog = []; this.autoOn = true;
    this.billIn = InputState.new({ placeholder: "Billing project, e.g. Acme portal" });
    this.billIn.on("submit", (_e, cx) => { if (cx) this.saveBilling(cx); });
    if (checking()) return;
    this.load(cx);
    // Everything Coordination reads is for its screen: while it's behind a chat, or the window is hidden, it waits,
    // and it reads at once when shown again. (Each read used to start node processes every 3 seconds regardless.)
    cx.timer.every(1000, (cx) => {
      if (!isCoord() || !onScreen()) { this.away = true; return; }
      // A team switch is read at once (and what was loaded for the other team is not shown meanwhile), the rest every 3 seconds.
      if (this.teams.length && this.dataTeam !== this.teamId()) this.forgetData();
      if (this.away) this.arrived = true;   // back on the screen: the next read settles the tab (T191)
      if (this.away || this.dataTeam !== this.teamId() || Date.now() - (this.loadedAt || 0) >= 3000) { this.away = false; this.load(cx); }
    });
  }

  // T191: with no question open, the main area is the Graph, never an empty questions panel. Called when a read lands:
  // the open Questions panel closes once its last question is answered, and on arriving at Coordination (first read, or the
  // first after being away) the Graph tab is shown. A tab the person clicks while on the screen is left alone.
  settleView() {
    if (this.questions.length) { this.arrived = false; return; }
    if (this.panel === "questions") { this.panel = null; this.tab = "graph"; setS("coordTab", "graph"); }
    if (this.arrived !== false) { this.arrived = false; if (this.tab !== "graph") { this.tab = "graph"; setS("coordTab", "graph"); } }
  }

  teamId() { const id = S("team", null); return this.teams.find((x) => x.id === id) ? id : this.teams[0]?.id ?? null; }

  // What was read for another team is not shown for this one: emptied when the shown team changes, until the read for it lands.
  forgetData() {
    this.log = []; this.board = { tasks: [] }; this.requests = []; this.questions = []; this.holds = []; this.heldReports = []; this.closing = []; this.kits = {}; this.ctxOf = {}; this.digest = null; this.changed = null; this.resumeModal = null; this.billing = ""; this.billEdit = false;
  }

  // The panels, picks and half-made choices belong to the team they were opened for: a button left standing would act on the team shown now.
  followTeam() {
    const id = this.teamId(); if (this.uiTeam === id) return;
    const was = this.uiTeam; this.uiTeam = id; if (was === undefined) return;
    // What is typed and not sent waits for its own team, as a chat's draft does for its chat.
    this.keepAnswer(was); this.typed ||= {}; this.typed[was] = { msgIn: this.msgIn?.value() ?? "", taskIn: this.taskIn?.value() ?? "" };
    for (const k of ["msgIn", "taskIn"]) this[k]?.set_value(this.typed[id]?.[k] ?? "");
    this.permErr = null;
    this.panel = null; this.actErr = null; this.confirmDel = false; this.perms = null; this.logMore = 0; this.doneAll = false; this.permSel = new Set(); this.links = null; this.panelErr = null; this.boardErr = null;
    this.qPick = {}; this.qFold = {}; this.qIns = {}; this.answering = null; this.answerIn?.set_value(""); this.pair = null; this.taskFor = null; this.taskOpen = null; this.cardMenu = null; this.membersMenu = false; this.resumeModal = null;
    this.adding = this.addFail?.team === id ? this.addFail.text : false; this.addFail = null; this.mNameIn?.set_value(""); this.mRoleIn?.set_value(""); this.mTaskIn?.set_value(""); this.addModel = null; this.addEffort = null;
  }

  // Empties a box once its text is taken: in the box while its team is the one shown, else where it waits.
  clearTyped(team, key, text) {
    if ((this.uiTeam ?? this.teamId()) === team) { if (this[key].value().trim() === text) this[key].set_value(""); }
    else if (this.typed?.[team]?.[key]?.trim() === text) this.typed[team][key] = "";
  }
  // The one answer box is shared by the questions: a text begun for one is put aside while another is written.
  keepAnswer(team = this.teamId()) { if (this.answering && this.answerIn) (this.answerText ||= {})[team + " " + this.answering] = this.answerIn.value(); }

  // The done tasks that left the board (board-archive.jsonl), read only when one of `ids` isn't on the board.
  async archivedOf(id, ids, tasks) {
    if (ids.every((x) => (tasks || []).some((y) => y.id === x))) return null;
    const text = (await readTail(DATA() + "/teams/" + id + "/board-archive.jsonl", Infinity)) || "";
    return new Set(text.split("\n").map((l) => { try { return JSON.parse(l).id; } catch { return null; } }));
  }
  // What went wrong with a button, said in a line under the header of the team it was pressed for, until it is closed or the next thing is done.
  sayErr(team, text) { this.errs ||= {}; if (text) this.errs[team] = text; else delete this.errs[team]; }

  load(cx) {
    if (this.loading) return;
    this.loading = true;
    this.loadedAt = Date.now();
    cx.spawn(async (cx) => {
      let stale = false;
      try {
        this.teams = await listTeams();
        const id = this.teamId(), d = {};   // what this read learned about team `id`: kept only if that team is still the one shown when it ends (T82)
        if (id) {
          d.log = await teamLog(id);
          const rj = async (f, d) => (await readJson(DATA() + "/teams/" + id + "/" + f)) ?? d;
          d.board = await rj("board.json", null);
          // There but unreadable is not an empty board (one being saved right now reads fine a moment later: it is replaced whole).
          d.boardBad = !d.board && Boolean(await readTextFile(DATA() + "/teams/" + id + "/board.json").catch(() => null));
          if (!d.board) d.board = { tasks: [] };
          // What each task changed, from the code history (the helper reads its sqlite file: Herdr has none). Every other
          // refresh; the answer is a handful of lines per task, shown in the card's tooltip.
          this.changeTick = (this.changeTick || 0) + 1;
          d.changed = this.dataTeam === id ? this.changed : null;
          if (this.changeTick % 2 === 1 || !d.changed) {
            try {
              const ids = (d.board?.tasks || []).filter((x) => x.status !== "todo").map((x) => x.id).slice(-30);
              d.changed = ids.length ? JSON.parse((await helperJob("why", { tasks: ids, team: id }, 15000, cx)) ?? "{}") : {};
            } catch { d.changed = d.changed || {}; }
          }
          d.requests = (await rj("requests.json", [])).filter((r) => r.status === "open");
          d.questions = (await rj("questions.json", [])).filter((q) => q.status === "open").map(asShaped); // T223: only cards and checklists
          d.holds = (await rj("holds.json", [])).filter((h) => h.status === "held");
          d.heldReports = await rj("held-reports.json", []);
          // B10: idle members that close when their countdown ends (the watchdog keeps them in watch-state.json closing.pending: name -> ms when the lead was told).
          const ws = await rj("watch-state.json", {});
          // T169: a member kept since (keeps.json, written at once by Keep / team keep) is left out before the watchdog's next round clears it.
          d.closing = closingOf(ws?.closing?.pending, await rj("keeps.json", {}), d.board?.tasks, Date.now(), Object.keys(ws?.closing?.pending || {}).length ? await this.archivedOf(id, keptUntil(await rj("keeps.json", {})), d.board?.tasks) : null);
          // Member cards: each one's tool kit, and its context size from the status-line bridge.
          d.kits = await rj("kits.json", {});
          const awp = await readTextFile(DATA() + "/aw/projects.json").catch(() => null);
          try { d.billing = (awp ? JSON.parse(awp) : {})?.teams?.[id] || ""; } catch { d.billing = ""; }
          // R6: the team's opt-in to resuming members by itself (team.json auto_resume; `team autoresume on|off`).
          { const tj = await readTextFile(DATA() + "/teams/" + id + "/team.json").catch(() => null); try { d.autoResume = JSON.parse(tj)?.auto_resume === true; } catch { d.autoResume = false; } }
          // T167: what auto-approval decided in the last day (teams/<id>/auto-approvals.jsonl, bin/autoapproveio.mjs) and whether it is on (autoapprove.json; missing: on; unreadable: off).
          { const al = await readTail(DATA() + "/teams/" + id + "/auto-approvals.jsonl"); const since = new Date(Date.now() - 86400000).toISOString();
            d.autoLog = String(al || "").split("\n").slice(-400).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((x) => x && x.t >= since);
            const sw = await readTextFile(DATA() + "/autoapprove.json").catch(() => null);
            try { const j = sw == null ? null : JSON.parse(sw); d.autoOn = !j ? sw == null : !(j.global === "off" || j.teams?.[id] === "off"); } catch { d.autoOn = false; } }
          const ctx = {};
          for (const m of this.members()) {
            const s = await readTextFile(DATA() + "/sessions/" + m.address + ".json").catch(() => null);
            try { const u = JSON.parse(s).context_window.current_usage; ctx[m.address] = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0); } catch {}
          }
          d.ctxOf = ctx;
          // T189: what the team made (lib/artifacts.js), for the fold on top of the chat; with the helper away, the last list stays.
          { const a = await readTeamArtifacts(id, cx); d.artifacts = a ?? (this.dataTeam === id ? this.artifacts : []); }
          // The team's watchdog runs while it has live members (it ends by itself once they're gone).
          // Not only once per session (T148): started again when its beat in watch.json is older than 2 minutes, asked at most once a minute.
          if (this.members().length && (!this.watched[id] || (Date.now() - this.watched[id] > 60000 && (await watchStale(DATA()))))) { this.watched[id] = Date.now(); exec("node", [BIN() + "/team.mjs", "watch", "--team", id]).catch(() => {}); }
          const dg = await readTextFile(DATA() + "/teams/" + id + "/digest.json").catch(() => null);
          try { d.digest = dg ? JSON.parse(dg) : null; } catch { d.digest = null; }
          if (this.teamId() === id) { Object.assign(this, d); this.dataTeam = id; this.settleView(); } else stale = true;
        } else { this.log = []; this.dataTeam = null; }
        // Members stuck in one long tool call: checked every other refresh, in one process for all of them.
        const busy = this.members().filter((m) => m.status === "working").map((m) => m.address);
        this.runTick = (this.runTick || 0) + 1;
        if (!busy.length) this.running = {};
        else if (this.runTick % 2 === 1) { try { this.running = JSON.parse((await helperJob("running", busy, 15000, cx)) ?? ((await exec("node", [BIN() + "/running.mjs", ...busy])).stdout || "{}")); } catch {} }
        let sel = selOf(this.teamId());
        // A member that ended is no longer selected: its chat closes and the status bar stops showing its leftovers.
        if (sel && terminals().length && !terminals().some((x) => x.address === sel && x.state === "live")) { setSelOf(this.teamId(), null); sel = null; this.status = null; }
        this.syncChat(cx, sel);
        if (sel) { const s = await loadStatus(sel, cx); if (selOf(this.teamId()) === sel) this.status = s; }
        // No member selected: the account's usage limits alone, the newest any session reported.
        else { const s = await loadStatus(null, cx); this.usage = s?.b?.rate_limits ? { b: { rate_limits: s.b.rate_limits } } : null; }
      } catch {}
      this.loading = false;
      // The team was switched while this read ran: its results were dropped, so read again for the team now shown.
      if (stale) { this.loadedAt = 0; cx.notify(); this.load(cx); return; }
      // Until the first read, "No teams yet" would flash for a moment after every start or reload.
      this.loadedOnce = true;
      cx.notify();
    });
  }

  // A working member that has been in one tool call for a minute or more: messages to it wait until that ends.
  longRun(m) {
    const r = m.status === "working" && this.running?.[m.address];
    if (!r?.since) return null;
    const secs = Math.round((Date.now() - Date.parse(r.since)) / 1000);
    return secs >= 60 ? { ...r, secs, label: "running " + (secs >= 3600 ? Math.floor(secs / 3600) + "h " + Math.floor((secs % 3600) / 60) + "m" : Math.floor(secs / 60) + "m") } : null;
  }
  // Whom an idle member is really waiting on: teammates it asked for an answer (an open request, team send --expect),
  // and for the lead also members that hold a board task in progress. A member that's just busy elsewhere doesn't count.
  waitingOn(m) {
    if (!(m.status === "idle" || m.status === "done")) return [];
    const live = new Set(this.members().map((x) => x.name));
    const names = new Set();
    for (const r of this.requests || []) if (r.from === m.name && live.has(r.to)) names.add(r.to);
    if (m.role === "lead") for (const x of this.board?.tasks || []) if (x.status === "doing" && x.owner && x.owner !== "lead" && live.has(x.owner)) names.add(x.owner);
    return [...names];
  }
  waitingWhy(m) {
    const w = this.waitingOn(m);
    return w.map((n) => { const rs = (this.requests || []).filter((r) => r.from === m.name && r.to === n).map((r) => r.id + " " + String(r.text || "").slice(0, 60)); const ts = m.role !== "lead" ? [] : (this.board?.tasks || []).filter((x) => x.status === "doing" && x.owner === n).map((x) => x.id + " " + x.title.slice(0, 60)); return n + ": " + [...rs, ...ts].join("; "); }).join("\n");
  }
  // What a member card shows besides its status: tool kit, context size, last compaction by the watchdog.
  memberInfo(m) {
    const kit = (this.kits || {})[m.name] || "all";
    const tok = (this.ctxOf || {})[m.address];
    const c = [...(this.log || [])].reverse().find((e) => e.kind === "watch" && e.to === m.name && /^compacted/.test(e.text || ""));
    const ago = c ? Math.round((Date.now() - Date.parse(c.t)) / 60000) : null;
    const agoText = ago == null ? "" : ago < 60 ? ago + "m" : ago < 1440 ? Math.round(ago / 60) + "h" : Math.round(ago / 1440) + "d";
    // On the card: "lean", "lean +2", "all tools"; the tooltip names them in full.
    const extras = kit === "all" ? 0 : kit.split("+").length - 1;
    const kitShort = kit === "all" ? "all tools" : extras ? "lean +" + extras : "lean";
    return { kit, kitShort, tok, ctxText: tok ? Math.round(tok / 1000) + "k" : "", big: (tok || 0) >= 300000, agoText, compacted: agoText ? "compacted " + agoText + " ago" : "" };
  }
  memberTip(m) {
    const i = this.memberInfo(m);
    return "Tool kit: " + i.kit + (i.tok ? " · context " + i.ctxText + " tokens (every step re-reads it)" : "") + (i.compacted ? " · " + i.compacted : "");
  }
  statusText(m) {
    // An idle lead whose members are still working is waiting for their reports, not stuck: say on whom.
    // The names go in a label under the lead's circle (waitingOn), so the circle itself stays short.
    if (this.waitingOn(m).length) return "waiting";
    return this.longRun(m)?.label ?? statusWord(m.status);
  }
  artFold(t, m) {
    const lead = m.role === "lead";
    const items = (this.artifacts || []).filter((x) => lead || (x.kind === "artifact" && x.who === m.name));
    if (!this.artSt || this.artSt.for !== m.address) this.artSt = { for: m.address, more: false };
    return artifactsFold(t, "arts", items, this.artSt, { withWho: lead });
  }
  // Item 7: what waits on something now (lib/waiting.js, the same rows `team waiting` prints). A lead idle while a member works is normal: not counted.
  waitRows() {
    const ms = this.members();
    return waitingRows({ now: Date.now(), roster: ms.map((m) => ({ name: m.name, status: m.status, role: m.role })), requests: this.requests || [], questions: this.questions || [], tasks: this.board?.tasks || [], held: this.heldReports || [], log: [] }).filter((r) => r.kind !== "report");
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
    const cur = selOf(this.teamId());
    const next = cur === addr && !open ? null : addr;
    setSelOf(this.teamId(), next);
    this.pair = null;
    this.syncChat(cx, next);
    if (next) {
      setS("coordLog", false);
      cx.spawn(async (cx) => { const s = await loadStatus(next, cx); if (selOf(this.teamId()) === next) this.status = s; cx.notify(); }); // another member may be picked by now
    }
    cx.notify();
  }

  addMember(cx) {
    const id = this.teamId();
    const name = this.mNameIn.value().trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
    const role = this.mRoleIn.value().trim() || "implementer", task = this.mTaskIn.value().trim();
    if (!id || this.adding === "starting") return;
    if (!name && this.mNameIn.value().trim()) { this.adding = "Give it a name with letters a-z or digits: the team's commands use it."; cx.notify(); return; }
    if (!name || !task) { this.adding = "Give it a name and what it's responsible for."; cx.notify(); return; }
    this.adding = "starting"; cx.notify();
    const args = [BIN() + "/team.mjs", "start", name, task, "--role", role, "--team", id];
    if (this.addModel) args.push("--model", this.addModel);
    if (this.addEffort) args.push("--effort", this.addEffort);
    cx.spawn(async (cx) => {
      const r = await exec("node", args, { timeout: 60000 }).catch((e) => ({ code: 1, stderr: String(e) }));
      const why = "Couldn't start it: " + String(r.stderr || r.stdout || "").trim().replace(/^team: /, "").slice(0, 200);
      if (this.teamId() !== id) { if (r.code !== 0) this.addFail = { team: id, text: why }; return; } // another team is shown: its form is left alone, and a failure is said back there
      if (r.code === 0) {
        this.adding = false; this.mNameIn.set_value(""); this.mRoleIn.set_value(""); this.mTaskIn.set_value(""); this.addModel = null; this.addEffort = null;
        let a = null; try { a = JSON.parse(r.stdout).address; } catch {}
        this.load(cx); if (a) this.select(a, cx);
      } else this.adding = why;
      cx.notify();
    });
  }
  // The task board (Board A): five columns of cards; switched with the graph above the team's main area.
  addTask(cx) {
    const title = this.taskIn.value().trim(); if (!title) return;
    const id = this.teamId(); if (this.taskBusy === id) return; this.taskBusy = id; // the text stays in the box until the task is there
    this.teamCmd(["task", "add", title, ...(this.taskFor ? ["--for", this.taskFor] : [])], cx, (r) => { if (this.taskBusy === id) this.taskBusy = null; if (r.code === 0) this.clearTyped(id, "taskIn", title); const err = r.code === 0 ? null : whyOf(r); if (this.teamId() === id) this.boardErr = err; else if (err) this.sayErr(id, "The task was not added: " + err); });
  }
  boardView(t, ms) {
    const COLS = [["todo", "To do", t.dim], ["doing", "Doing", t.working], ["review", "Review", PURPLE], ["blocked", "Blocked", t.blocked], ["done", "Done", t.done]];
    const all = this.board?.tasks || [];
    // T220: subtasks nest under their parent's card (Group by parent, on by default); off, they are cards of their own with a "↳ T9" chip.
    // The children map is built once per render (not a filter per card), so a large board stays linear.
    const group = S("boardGroup", true), onBoard = new Set(all.map((x) => x.id)), kidsBy = childMap(all);
    const nested = (x) => group && parentId(x) && onBoard.has(parentId(x));
    const tasks = all.filter((x) => !nested(x));
    const roots = all.filter((x) => !parentId(x));
    const doneIds = new Set(all.filter((x) => x.status === "done").map((x) => x.id));
    const byName = Object.fromEntries(ms.map((m) => [m.name, m]));
    const ago = (iso) => iso ? span((Date.now() - Date.parse(iso)) / 60000) : "";
    const meta = (x) => x.status === "todo" && x.not_before && Date.parse(x.not_before) > Date.now() ? unlockText(x.not_before)
      : x.status === "todo" && x.after && onBoard.has(x.after) && !doneIds.has(x.after) ? "after " + x.after
      : x.status === "done" ? (x.result ? x.result : "done " + ago(x.updated) + " ago")
      : x.status === "blocked" ? ((x.history || []).filter((h) => /moved to blocked/.test(h.what)).pop()?.what.replace(/^moved to blocked:?\s*/, "") || "blocked " + ago(x.updated))
      : ago(x.updated);
    const ownerChip = (x) => {
      if (!x.owner) return div().h(20).px(8).rounded(10).border(1).border_dashed().border_color(t.border).flex().items_center().text_size(11.5).text_color(t.dim).child("anyone free");
      const m = byName[x.owner];
      return h_flex().h(20).px(8).gap(5).rounded(10).bg(t.raised).items_center().text_size(11.5).text_color(t.muted)
        .child(dot(m ? statusColor(t, m.status) : t.dim, 6)).child(x.owner);
    };
    const STATUS_COL = { todo: t.dim, doing: t.working, review: PURPLE, blocked: t.blocked, done: t.done };
    // The parent card's subtasks: an "n/m accepted" bar, then one indented mini-row each (status dot, id, owner, title).
    const subRows = (x) => { const ks = kidsBy.get(x.id) || [], acc = ks.filter((k) => k.status === "done").length;
      return v_flex().id("tks-" + x.id).gap(3).pl(8).border_l(2).border_color(t.border)
        .child(h_flex().gap(6).items_center().child(div().h(4).w(60).rounded(2).bg(t.raised).child(div().h(4).w(Math.round(60 * acc / ks.length)).rounded(2).bg(t.done)))
          .child(div().text_size(11).text_color(t.dim).child(acc + "/" + ks.length + " accepted")))
        .children(ks.map((k) => h_flex().id("tksr-" + k.id).gap(6).items_center().text_size(11.5).tooltip(k.id + " · " + k.title + " · " + k.status + (k.owner ? " · " + k.owner : ""))
          .child(dot(STATUS_COL[k.status] || t.dim, 6)).child(div().font_family(mono).text_size(10.5).text_color(t.dim).child(k.id))
          .child(div().text_color(t.muted).child(k.owner || "anyone free")).child(div().flex_1().min_w(0).truncate().text_color(k.status === "done" ? t.dim : t.foreground).child((k.step ? k.step + ". " : "") + k.title)))); };
    const chip = (l) => div().h(20).px(7).rounded(10).bg(t.raised).flex().items_center().text_size(11).text_color(t.muted).child(l);
    const card = (x) => v_flex().id("tk-" + x.id).gap(7).py(10).px(11).rounded(10).border(1).border_color(x.status === "blocked" ? t.blocked : t.border).bg(t.background)
      .when(Boolean(byName[x.owner]), (e) => e.cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_e, cx) => this.select(byName[x.owner].address, cx)))
      .tooltip(x.id + " · " + x.title + (x.notes ? "\n" + x.notes : "") + (this.changed?.[x.id] ? "\n\nChanged (team why --task " + x.id + "):\n" + this.changed[x.id].map((c) => "• " + c.what + (c.reason ? " — " + c.reason : "")).join("\n") : "") + "\nAdded by " + (x.by || "?") + (x.owner && byName[x.owner] ? " · click for " + x.owner + "'s chat" : ""))
      .child(h_flex().gap(6).items_center().child(div().font_family(mono).text_size(11).text_color(t.dim).child(x.id))
        .child(div().id("tkd-" + x.id).cursor_pointer().text_size(11).text_color(t.dim).child(this.taskOpen === x.id ? "hide" : "details").on_click((_e, cx) => { cx.stop_propagation(); this.taskOpen = this.taskOpen === x.id ? null : x.id; cx.notify(); }))
        .child(div().flex_1())
        .child(div().max_w(x.not_before ? 260 : 150).truncate().text_size(11).text_color(x.status === "blocked" ? t.blocked : t.dim).child(meta(x))))
      .child(div().text_size(12.5).line_height(1.4).text_color(x.status === "done" ? t.dim : t.foreground).child(x.title))
      .when(group && (kidsBy.get(x.id) || []).length > 0, (e) => e.child(subRows(x)))
      .child(h_flex().gap(6).flex_wrap().items_center().child(ownerChip(x))
        .when(Boolean(parentId(x) && !nested(x)), (e) => e.child(chip("↳ " + parentId(x))))
        .when(Boolean(x.after && x.status !== "done"), (e) => e.child(chip("after " + x.after)))
        .when(Boolean(x.request), (e) => e.child(chip("ask " + x.request)))
        .when(Boolean(x.stage), (e) => e.child(chip(x.stage))));
    const counts = { done: roots.filter((x) => x.status === "done").length, blocked: roots.filter((x) => x.status === "blocked").length };
    const names = ms.filter((m) => m.role !== "lead").map((m) => m.name);
    return v_flex().size_full()
      .child(h_flex().flex_wrap().py(8).px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().text_size(12).text_color(t.dim).child(roots.length + (roots.length === 1 ? " task" : " tasks") + (all.length > roots.length ? " (+" + (all.length - roots.length) + " sub)" : "") + " · " + counts.done + " done" + (counts.blocked ? " · " + counts.blocked + " blocked" : "")))
        .child(btn(t, "tk-group", group ? "Grouped by parent" : "Group by parent", (_e, cx) => { setS("boardGroup", !group); cx.notify(); }, group ? "primary" : "plain"))
        .child(div().flex_1().min_w(220).child(field(t, Input.new(this.taskIn))))
        .child(h_flex().flex_wrap().gap(4).children([[null, "Anyone"], ...names.map((n) => [n, n])].map(([v, label]) =>
          btn(t, "tf-" + (v ?? "any"), label, (_e, cx) => { this.taskFor = v; cx.notify(); }, this.taskFor === v ? "primary" : "plain"))))
        .child(btn(t, "tk-add", "Add task", (_e, cx) => this.addTask(cx), "primary")))
      .when(Boolean(this.boardBad), (e) => e.child(div().px(14).pt(6).text_size(12).text_color(t.blocked).child("The task board can't be read. Repair or restore board.json in this team's folder (chatdeck-data/teams/" + this.teamId() + ").")))
      .when(Boolean(this.boardErr), (e) => e.child(div().px(14).pt(6).text_size(12).text_color(t.blocked).child(this.boardErr)))
      .when(Boolean(this.taskOpen && tasks.find((x) => x.id === this.taskOpen)), (e) => e.child(this.taskDetails(tasks.find((x) => x.id === this.taskOpen), t)))
      .child(h_flex().id("board-cols").flex_1().min_h(0).gap(10).py(12).px(14).items_start()
        .children(COLS.map(([k, label, c]) => { const list = tasks.filter((x) => x.status === k).sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || (Number(String(a.id).slice(1)) || 0) - (Number(String(b.id).slice(1)) || 0)); return v_flex().id("col-" + k).flex_1().min_w(0).h_full().gap(8)
          .child(h_flex().gap(7).items_center().px(2).pb(2).child(dot(c, 8)).child(div().text_size(12).font_semibold().text_color(t.foreground).child(label)).child(div().font_family(mono).text_size(11).text_color(t.dim).child(String(list.length))))
          .child(v_flex().id("colb-" + k).flex_1().min_h(0).gap(8).overflow_y_scroll().children((k === "done" ? list.slice().reverse().slice(0, this.doneAll ? undefined : DONE_CARDS) : list).map(card))
            .when(k === "done" && !this.doneAll && list.length > DONE_CARDS, (e) => e.child(btn(t, "done-all", "Show all " + list.length, (_e, cx) => { this.doneAll = true; cx.notify(); })))
            .when(!list.length, (e) => e.child(div().py(10).text_center().text_size(11.5).text_color(t.dim).child(k === "todo" ? "Nothing waiting" : "None")))); })));
  }
  // A8: the details of one task: brief, done_when, spec, context, request, after, and the done fields (A6). Old tasks show what they have.
  taskDetails(x, t) {
    const row = (k, v) => h_flex().gap(10).items_start().child(div().w(84).flex_none().text_size(11.5).text_color(t.dim).child(k)).child(div().flex_1().min_w(0).text_size(12).line_height(1.4).text_color(t.foreground).child(String(v)));
    const d = x.done || {};
    const rows = [row("Task", x.id + "  " + x.title)];
    if (x.brief) rows.push(row("Brief", x.brief));
    if (x.done_when && x.done_when.length) rows.push(row("Done when", x.done_when.map((c) => "[ ] " + c).join("\n")));
    if (x.spec) rows.push(row("Spec", x.spec));
    if (x.request) rows.push(row("Ask", x.request));
    if (x.after) rows.push(row("After", x.after + ((this.board?.tasks || []).some((y) => y.id === x.after && y.status !== "done") ? " (not done yet)" : " (done)")));
    if (x.context && x.context.length) rows.push(row("Context", x.context.map((c) => c.path + (c.lines ? ":" + c.lines : "")).join("\n")));
    if (x.notes) rows.push(row("Notes", x.notes));
    if (d.summary || x.result) rows.push(row("Result", d.summary || x.result));
    if (d.commit) rows.push(row("Commit", d.commit));
    if (d.files && d.files.length) rows.push(row("Files", d.files.join(", ")));
    if (d.tests) rows.push(row("Tests", d.tests));
    if (d.unverified) rows.push(row("Unverified", d.unverified));
    if (d.risks) rows.push(row("Risks", d.risks));
    return v_flex().gap(6).px(14).py(10).mx(14).mt(10).rounded(10).border(1).border_color(t.border).bg(t.raised)
      .child(h_flex().items_center().child(div().flex_1().text_size(12).font_semibold().text_color(t.foreground).child("Task details")).child(btn(t, "tkd-close", "Close", (_e, cx) => { this.taskOpen = null; cx.notify(); }, "plain")))
      .children(rows);
  }
  // `after` handles the result, or is the words a failure is said with under the header ("Auto-resume was not changed").
  teamCmd(args, cx, after) {
    const id = this.teamId(); if (!id) return;
    if (typeof after === "string") this.sayErr(id, null);
    cx.spawn(async (cx) => {
      const r = await exec("node", [BIN() + "/team.mjs", ...args, "--team", id], { timeout: 120000 }).catch((e) => ({ code: 1, stderr: String(e) }));
      if (typeof after === "function") after(r, cx, id);
      else if (r.code !== 0) this.sayErr(id, (after || "That did not work") + ": " + whyOf(r));
      this.load(cx); cx.notify();
    });
  }
  // T221: the header's Members button and its menu. Ended members are what needs the person, so the button says so (primary, with the count).
  membersButton(t, ms) {
    const ended = ms.length > 0 ? this.resumable(ms) : [], open = Boolean(this.membersMenu);
    const item = (id, label, tip, on) => div().id(id).px(8).h(26).flex().items_center().rounded(6).cursor_pointer().hover((h) => h.bg(t.hover)).text_size(12).text_color(t.foreground).tooltip(tip).child(label)
      .on_click((_e, cx) => { cx.stop_propagation(); this.membersMenu = false; on(cx); });
    const label = this.resuming ? "Resuming…" : ended.length ? "Members · " + ended.length + " to resume ▾" : "Members ▾";
    return div().id("mb-h").relative()
      .child(btn(t, "mb", label, (_e, cx) => { this.membersMenu = !open; cx.notify(); }, ended.length ? "primary" : "plain"))
      .when(open, (e) => e.child(div().id("mb-menu").absolute().left(0).top(30).w(190).p(4).rounded(8).border(1).border_color(t.border).bg(t.popover ?? t.surface).shadow_lg()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .when(ended.length > 0, (e2) => e2.child(item("rs", "Resume members… (" + ended.length + ")", "Pick which come back into their own conversations: " + ended.join(", "), (cx) => this.openResume(ms, cx))))
        .child(item("am", "Add member", "Start a new long-lived member on this team", (cx) => { this.adding = this.adding ? false : true; cx.notify(); }))));
  }
  // Member card menu (right-click): make a short helper a full member, or a member a helper. team convert does the work; the lead cannot be converted.
  convertMenu(t, m, top) {
    const toMember = m.life === "short", label = toMember ? "Make full member" : "Make helper";
    return div().id("cm-" + m.address).absolute().left(0).top(top).w(150).p(4).rounded(8).border(1).border_color(t.border).bg(t.popover ?? t.surface).shadow_lg()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(div().id("cm-go-" + m.address).px(8).h(26).flex().items_center().rounded(6).cursor_pointer().hover((h) => h.bg(t.hover)).text_size(12).text_color(t.foreground).child(label)
        .on_click((_e, cx) => { cx.stop_propagation(); this.cardMenu = null; this.teamCmd(["convert", m.name, toMember ? "--member" : "--helper"], cx, m.name + (toMember ? " was not made a full member" : " was not made a helper")); }));
  }
  // Billing project: the label ActivityWatch bills this team's focused time to; empty clears it (time then goes to the team's own name).
  saveBilling(cx) {
    const id = this.teamId(); if (!id) return;
    const name = this.billIn.value().trim();
    this.billing = name; this.billEdit = false;
    this.teamCmd(name ? ["aw", "project", "set", "team", id, name] : ["aw", "project", "clear", "team", id], cx, "The billing project was not changed");
  }
  answerQ(qid, text, cx) {
    if (!text || this.answerBusy === qid) return;
    this.answerBusy = qid; const team = this.teamId();
    this.teamCmd(["answer", qid, text], cx, (r) => { this.answerBusy = null; if (r.code === 0 && this.answerText) delete this.answerText[team + " " + qid];
      if (this.teamId() !== team) { if (r.code !== 0) this.sayErr(team, "The answer to " + qid + " was not sent: " + whyOf(r)); return; }
      // What was typed or picked goes only once it is taken.
      if (r.code === 0) { delete this.qPick[qid]; if (this.answering === qid) { this.answering = null; this.answerIn.set_value(""); } }
      this.panelErr = r.code === 0 ? null : whyOf(r); });
  }
  loadPerms(cx) {
    const id = this.teamId(); this.perms = { loading: true }; cx.notify();
    this.teamCmd(["perms"], cx, (r) => { if (this.teamId() !== id) return; try { this.perms = JSON.parse(r.stdout); } catch { this.perms = { error: String(r.stderr || r.stdout || "").replace(/^team: /, "").trim().slice(0, 200) }; } });
  }
  // T213: the teams, and which are linked with this one (team links / teams); Link and Unlink run team link|unlink as you.
  loadLinks(cx) {
    const id = this.teamId(); if (!id) return;
    this.links = { loading: true }; cx.notify();
    cx.spawn(async (cx) => {
      const run = (args) => exec("node", [BIN() + "/team.mjs", ...args], { timeout: 60000 }).catch((e) => ({ code: 1, stderr: String(e) }));
      const [l, all] = [await run(["links", id]), await run(["teams"])];
      if (this.teamId() !== id) return; // another team is shown now
      try { this.links = { linked: JSON.parse(l.stdout).linked || [], teams: JSON.parse(all.stdout).map((x) => ({ id: x.id, name: x.name })) }; }
      catch { this.links = { error: String(l.stderr || all.stderr || "could not read the links").replace(/^team: /, "").trim().slice(0, 200), linked: [], teams: [] }; }
      cx.notify();
    });
  }
  changeLink(verb, other, cx) {
    const id = this.teamId(); if (!id) return;
    cx.spawn(async (cx) => {
      const r = await exec("node", [BIN() + "/team.mjs", verb, id, other], { timeout: 60000 }).catch((e) => ({ code: 1, stderr: String(e) }));
      if (r.code === 0) this.loadLinks(cx);
      else { this.links = { ...(this.links || {}), loading: false, error: String(r.stderr || "").replace(/^team: (refused: )?/, "").trim().split("\n")[0] }; cx.notify(); }
    });
  }
  changePerms(add, remove, cx) {
    if (this.permBusy) return; this.permBusy = true; this.permErr = null;
    // One flag for each rule: a rule can hold a comma.
    this.teamCmd(["perms", ...add.flatMap((x) => ["--apply", x]), ...remove.flatMap((x) => ["--remove", x])], cx, (r, cx, id) => {
      this.permBusy = false;
      const said = (/^team: ([\s\S]+)/m.exec(String(r.stderr || "")) || [])[1]?.trim().slice(0, 400);
      const err = r.code !== 0 ? "Nothing was changed: " + whyOf(r) : said ? "Changed, but: " + said : null; // a member's own folder can refuse where the team's took it
      if (this.teamId() !== id) { if (err) this.sayErr(id, err); return; }
      this.permErr = err; if (r.code === 0) { this.permSel = new Set(); this.loadPerms(cx); } }); // refused: the ticks stay for another try
  }
  // The panel under the header: questions the lead collected for you, or the permission rules to review.
  // What silence means: a reversible question goes ahead with the recommended choice at its deadline; an irreversible one waits. `rec` names the recommendation when its labels are too long to repeat.
  qSilence(t, q, rec = q.default) {
    return div().text_size(11.5).line_height(1.4).text_color(t.dim).child((q.default ? "Recommended: " + rec + " · " : "") + (q.reversible === true ? "can be undone · if you do not answer, " + rec + " goes ahead" + (q.deadline ? (deadlineLeft(q.deadline).past ? " (deadline passed)" : " " + deadlineLeft(q.deadline).text) : "") : "cannot be undone · nothing happens until you answer" + (q.deadline ? " (" + (deadlineLeft(q.deadline).past ? "deadline passed" : "needed " + deadlineLeft(q.deadline).text) + ")" : "")));
  }
  // One answer box, shared: it opens under the question you're writing to.
  qFoot(t, q) {
    return this.answering === q.id
      ? h_flex().gap(8).items_center().child(div().flex_1().child(field(t, Input.new(this.answerIn))))
        .child(btn(t, "qa-" + q.id, "Send answer", (_e, cx) => this.answerQ(q.id, this.answerIn.value().trim(), cx), "primary"))
        .child(btn(t, "qc-" + q.id, "Cancel", (_e, cx) => { this.answering = null; if (this.answerText) delete this.answerText[this.teamId() + " " + q.id]; cx.notify(); }))
      : h_flex().gap(8).items_center()
        .child(btn(t, "qw-" + q.id, "Write an answer", (_e, cx) => { this.keepAnswer(); this.answering = q.id; this.answerIn.set_value(this.answerText?.[this.teamId() + " " + q.id] ?? ""); this.answerIn.focus?.(); cx.notify(); }, (q.options || []).length ? "plain" : "primary"))
        .child(btn(t, "qd-" + q.id, "Dismiss", (_e, cx) => this.teamCmd(["drop-question", q.id], cx, q.id + " was not dismissed")));
  }
  // T218/T223: every question is a Decision card (one choice; each option may say what happens) or Checklist picks (pick any).
  // Headline and why come first; the long text waits under Details. Old stored questions are converted on read (bin/qshape.mjs).
  qStyled(t, q) {
    const opts = q.options || [], notes = q.notes || [], card = q.style === "card", open = Boolean((this.qFold ||= {})[q.id]);
    const recPicks = card ? [] : recommendedOf(q.default, opts);
    const badge = () => div().flex_none().px(5).rounded(4).border(1).border_color(t.accent).text_size(10.5).font_semibold().text_color(t.accent).child("Recommended");
    const top = v_flex().gap(4)
      .child(h_flex().gap(8).items_center().child(div().font_family(mono).text_size(11).text_color(t.accent).child(q.id)).child(div().text_size(11).text_color(t.dim).child("from " + (q.from || "lead") + (q.at ? " · " + hhmm(q.at) : ""))))
      .child(div().text_size(15).font_semibold().line_height(1.35).text_color(t.foreground).child(q.q))
      .when(Boolean(q.why), (e) => e.child(div().text_size(12.5).line_height(1.45).text_color(t.muted).child(q.why)));
    const details = Boolean(q.details) && v_flex().gap(4)
      .child(div().id("qf-" + q.id).cursor_pointer().text_size(12).text_color(t.accent).child((open ? "▾ " : "▸ ") + "Details").on_click((_e, cx) => { this.qFold[q.id] = !open; cx.notify(); }))
      .when(open, (e) => e.child(div().text_size(12.5).line_height(1.5).text_color(t.dim).child(q.details)));
    const box = v_flex().gap(10).p(14).rounded(10).border(1).border_color(t.border).bg(t.background).child(top);
    if (card) {
      box.child(h_flex().gap(8).flex_wrap().children(opts.map((o, i) => { const rec = o === q.default;
        return v_flex().id("qo-" + q.id + "-" + i).flex_1().min_w(opts.length > 4 ? 160 : 0).gap(4).px(12).py(10).rounded(8).border(1).border_color(rec ? t.accent : t.border).bg(rec ? t.raised : t.background).cursor_pointer()
          .on_click((_e, cx) => this.answerQ(q.id, o, cx))
          .child(h_flex().gap(6).items_center().child(div().flex_1().min_w(0).text_size(13.5).font_semibold().text_color(t.foreground).child(o)).when(rec, (e) => e.child(badge())))
          .when(Boolean(notes[i]), (e) => e.child(div().text_size(12).line_height(1.4).text_color(t.muted).child(notes[i]))); })));
      if (details) box.child(details);
      if (q.default || q.deadline) box.child(this.qSilence(t, q));
      return box.child(this.qFoot(t, q));
    }
    const pick = ((this.qPick ||= {})[q.id] ||= new Set());
    box.child(h_flex().gap(6).items_center()
      .child(btn(t, "qm-all-" + q.id, "All " + opts.length, (_e, cx) => { this.qPick[q.id] = new Set(opts.map((_, i) => i + 1)); cx.notify(); }))
      .when(recPicks.length > 0, (e) => e.child(btn(t, "qm-rec-" + q.id, "Recommended (" + recPicks.length + ")", (_e, cx) => { this.qPick[q.id] = new Set(recPicks); cx.notify(); })))
      .child(btn(t, "qm-none-" + q.id, "None", (_e, cx) => { this.qPick[q.id] = new Set(); cx.notify(); }))
      .child(div().flex_1())
      .child(div().text_size(12).text_color(t.muted).child(pick.size + " of " + opts.length + " picked")));
    box.child(v_flex().gap(1).children(opts.map((o, i) => { const on = pick.has(i + 1);
      return h_flex().id("qm-" + q.id + "-" + i).gap(10).items_center().px(8).py(5).rounded(6).bg(on ? t.raised : t.background).cursor_pointer()
        .on_click((_e, cx) => { if (pick.has(i + 1)) pick.delete(i + 1); else pick.add(i + 1); cx.notify(); })
        .child(div().flex_none().size(16).rounded(4).border(1).border_color(on ? t.accent : t.dim).bg(on ? t.accent : t.background).text_size(11).text_color(t.background).items_center().justify_center().child(on ? "✓" : ""))
        .child(div().flex_none().w(18).font_family(mono).text_size(11).text_color(t.dim).child(String(i + 1)))
        .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(o + (notes[i] ? " · " + notes[i] : ""))); })));
    if (details) box.child(details);
    box.child(h_flex().gap(8).items_center()
      .child(btn(t, "qm-send-" + q.id, pick.size ? "Send " + pick.size + " picked" : "Send: none", (_e, cx) => { const txt = pick.size ? [...pick].sort((a, b) => a - b).join(",") : "none"; this.answerQ(q.id, txt, cx); }, "primary")));
    if (q.default || q.deadline) box.child(this.qSilence(t, q, q.default === "none" ? "none" : "the recommended " + recPicks.length));
    return box.child(this.qFoot(t, q));
  }
  panelView(t) {
    const id = this.teamId(); if (!id || !this.panel) return null;
    // Questions take the place of the graph or board (the whole main area); the other panels sit under the header.
    const box = this.panel === "questions" || this.panel === "perms" ? v_flex().id("team-panel").size_full().p(16).gap(10).overflow_y_scroll()
      : v_flex().id("team-panel").p(16).gap(10).border_b(1).border_color(t.border).max_h(420).overflow_y_scroll();
    const head = (title, sub) => v_flex().gap(3).child(h_flex().items_center().gap(8).child(div().flex_1().text_size(13.5).font_semibold().text_color(t.foreground).child(title)).child(iconBtn(t, "panel-x", ICON("close"), "Close", (_e, cx) => { this.panel = null; cx.notify(); }, 24)))
      .child(div().text_size(12).line_height(1.5).text_color(t.dim).child(sub));
    const tag = (label, color) => div().flex_none().h(18).px(7).rounded(9).border(1).border_color(color).flex().items_center().text_size(10.5).text_color(color).child(label);
    if (this.panel === "more") {
      const ms = this.members(), lead = ms.find((m) => m.role === "lead");
      return h_flex().flex_wrap().py(8).px(16).gap(6).items_center().border_b(1).border_color(t.border)
        // T221: Permissions moved here from the header; the panel it opens is unchanged.
        .child(btn(t, "pm", "Permissions", (_e, cx) => { this.panel = "perms"; this.permErr = null; this.loadPerms(cx); }))
        .child(btn(t, "ng", "New goal", (_e, cx) => { this.panel = null; if (lead) this.select(lead.address, cx, true); }))
        .child(btn(t, "ps", "Pause team", (_e, cx) => { this.panel = null; if (!lead) { this.panel = "more"; this.actErr = "No lead is running, so nobody was asked to pause."; cx.notify(); return; } this.actErr = null; cx.notify(); const id = this.teamId();
          cx.spawn(async (cx) => { const r = await send(lead.address, "Pause the team: ask every worker to stop after its current step and wait."); if (!r.ok && this.teamId() === id) { this.panel = "more"; this.actErr = "The lead was not asked to pause: " + r.why; } cx.notify(); }); }))
        .child(div().id("stop-h").tooltip("Ends every session. Resume team brings them back where they left off.").child(btn(t, "sp", "Stop team", (_e, cx) => this.stopTeam(ms, cx), "amber")))
        // Deleting asks once more in place: it stops every session and moves the team's files to chatdeck-data/trash/teams.
        .child(this.confirmDel
          ? h_flex().gap(6).items_center().child(div().text_size(12).text_color(t.blocked).child("Delete this team" + (ms.length ? " and stop its " + ms.length + " sessions" : "") + "?"))
            .child(btn(t, "dt-yes", "Delete", (_e, cx) => { const id = this.teamId(); this.confirmDel = false; this.panel = null; cx.spawn(async (cx) => { const r = await exec("node", [BIN() + "/team.mjs", "delete", "--team", id, "--force"], { timeout: 60000 }).catch((e) => ({ code: 1, stderr: String(e) })); this.actErr = null;
              if (r.code === 0) { if (S("team", null) === id) setS("team", null); } else if (this.teamId() === id) { this.panel = "more"; this.actErr = "The team was not deleted: " + String(r.stderr || r.stdout || "").replace(/^team: /, "").trim().slice(0, 200); } this.load(cx); cx.notify(); }); }, "amber"))
            .child(btn(t, "dt-no", "Cancel", (_e, cx) => { this.confirmDel = false; cx.notify(); }))
          : btn(t, "dt", "Delete team…", (_e, cx) => { this.confirmDel = true; cx.notify(); }))
        // ActivityWatch: the project this team's focused time is billed to (a free label; empty: the team's own name).
        .child(this.billEdit
          ? h_flex().gap(6).items_center().child(div().w(220).py(3).px(8).rounded(7).border(1).border_color(t.border).bg(t.background).text_size(12.5).child(Input.new(this.billIn)))
            .child(btn(t, "bl-save", "Save", (_e, cx) => this.saveBilling(cx), "primary"))
            .child(btn(t, "bl-no", "Cancel", (_e, cx) => { this.billEdit = false; cx.notify(); }))
          : div().id("bill-h").tooltip("ActivityWatch bills your focused time in this team to this project, from now on. Empty: the team's own name.")
            .child(btn(t, "bl", "Billing project: " + (this.billing || "none") + " · Change…", (_e, cx) => { this.billEdit = true; this.billIn.set_value(this.billing || ""); this.billIn.focus?.(); cx.notify(); })))
        // Resuming by itself spends tokens, so it is off until switched on here: after a restart or a usage-limit reset the watchdog resumes members with a Doing task and a checkpoint, one at a time, up to a daily cap (team autoresume cap <n>).
        .child(div().id("ar-h").tooltip("Off by default: resuming spends tokens. On: after a restart or a usage-limit reset the watchdog resumes members that have a Doing task and a checkpoint, one at a time, up to a daily cap.")
          .child(btn(t, "ar", "Auto-resume: " + (this.autoResume ? "on" : "off") + " · " + (this.autoResume ? "Turn off" : "Turn on"), (_e, cx) => { this.autoResume = !this.autoResume; this.teamCmd(["autoresume", this.autoResume ? "on" : "off"], cx, "Auto-resume was not changed"); })))
        .when(Boolean(this.actErr), (e) => e.child(div().text_size(12).text_color(t.blocked).child(this.actErr)))
        .child(div().flex_1()).child(iconBtn(t, "more-x", ICON("close"), "Close", (_e, cx) => { this.panel = null; cx.notify(); }, 24));
    }
    // Idle members closing by themselves: one Keep per member, opened from the one header item when several are closing.
    // T167: auto-approval's day: what it approved and what it sent to the person, with the exact command; and its switch for this team.
    if (this.panel === "auto") {
      const box2 = v_flex().id("team-panel").p(16).gap(8).border_b(1).border_color(t.border).max_h(420).overflow_y_scroll();
      const L = this.autoRecent().slice().reverse();
      box2.child(head("Auto-approval, last 24 hours", "Chatdeck approves a permission prompt on its own only when fixed rules say it is safe, or a fresh Claude call with no tools agrees and no rule forbids it. Pushes, deletes outside the team's folders, credentials, client systems and anything you said must ask always come to you. Full list: team approvals --auto."))
        .child(h_flex().gap(8).items_center().child(div().text_size(12.5).text_color(this.autoOn ? t.foreground : t.blocked).child(this.autoOn ? "On for this team." : "Off for this team: every prompt comes to you."))
          .child(btn(t, "aa-sw", this.autoOn ? "Turn off" : "Turn on", (_e, cx) => { this.autoOn = !this.autoOn; this.teamCmd(["autoapprove", this.autoOn ? "on" : "off"], cx, "Auto-approval was not changed"); }, this.autoOn ? "amber" : "primary")));
      if (!L.length) box2.child(div().text_size(12.5).text_color(t.muted).child("Nothing in the last 24 hours."));
      // T214: two sections, counted the same way as the button: approved on its own, and passed to the person.
      const row = (x, i, k) => v_flex().id("aa-" + k + i).gap(2).py(4).border_b(1).border_color(t.border)
        .child(h_flex().gap(8).items_center()
          .child(tag(x.verdict === "approve" ? "approved" : "to you", x.verdict === "approve" ? t.accent : t.dim))
          .child(div().flex_none().text_size(11.5).text_color(t.dim).child(hhmm(x.t) + " · " + (x.member || "") + " · " + (x.tool || "")))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child((x.tier === 2 ? "judge: " : "") + String(x.reason || ""))))
        .child(div().truncate().font_family(mono).text_size(11.5).text_color(t.foreground).child(String(x.input || "").replace(/\s+/g, " ").slice(0, 300)));
      const apr = L.filter((x) => x.verdict === "approve"), pas = L.filter((x) => x.verdict !== "approve");
      for (const [k, title, rows] of [["a", "Approved on its own (" + apr.length + ")", apr], ["p", "Passed to you (" + pas.length + ")", pas]]) {
        if (!L.length) break;
        box2.child(div().text_size(12.5).text_color(t.foreground).pt(6).child(title));
        if (!rows.length) box2.child(div().text_size(12).text_color(t.muted).child("None."));
        for (const [i, x] of rows.slice(0, 60).entries()) box2.child(row(x, i, k));
      }
      return box2;
    }
    if (this.panel === "waiting") {
      const rows = this.waitRows();
      box.child(head("Waiting", "Everything that waits on something now, from the same data as team waiting. Questions for you are answered under their own card; team why <member> says more."));
      if (!rows.length) box.child(div().text_size(12.5).text_color(t.muted).child("Nothing is waiting on anything."));
      rows.forEach((r, i) => box.child(v_flex().id("wt-" + i).gap(3).p(10).rounded(10).border(1).border_color(t.border).bg(t.background)
        .child(h_flex().gap(8).items_center().child(div().font_family(mono).text_size(11).text_color(r.on === "you" ? t.blocked : t.accent).child(r.kind))
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(r.who + " → " + r.on + (r.id ? " (" + r.id + ")" : "")))
          .when(r.ageMin != null, (e) => e.child(div().flex_none().text_size(11).text_color(t.dim).child(r.ageMin < 60 ? r.ageMin + "m" : Math.round(r.ageMin / 60) + "h"))))
        .child(div().text_size(12).line_height(1.4).text_color(t.muted).child(r.text))));
      return box;
    }
    if (this.panel === "closing") {
      box.child(head("Closing when idle", "These members are idle and close by themselves when the countdown ends. Their work is saved, and team resume brings each back. Keep stops that for one member."));
      if (!(this.closing || []).length) box.child(div().text_size(12.5).text_color(t.muted).child("Nothing is closing now."));
      for (const c of this.closing || []) box.child(h_flex().id("clp-" + c.name).gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(c.name))
        .child(div().flex_none().text_size(12).text_color(t.blocked).child("closes in " + closeLeft(c) + " min"))
        .child(btn(t, "keepp-" + c.name, "Keep", (_e, cx) => this.keep(cx, c.name))));
      return box;
    }
    if (this.panel === "questions") {
      box.child(head("Questions for you", "The lead collected these because only you can answer them. The team carries on meanwhile; your answer goes back to the lead."));
      if (!this.questions.length) box.child(div().text_size(12.5).text_color(t.muted).child("No open questions."));
      for (const q of this.questions) box.child(this.qStyled(t, asShaped(q)));
      if (this.panelErr) box.child(div().text_size(12).text_color(t.blocked).child(this.panelErr));
      return box;
    }
    // T213: Linked teams. Only you link teams (a team session cannot): two linked teams' leads may message each other (held, it wakes
    // nobody) and read each other's board, decisions, specs and requests. Teams are often different clients, so nothing crosses unlinked.
    if (this.panel === "links") {
      const L = this.links;
      box.child(head("Linked teams", "Link this team with another and their two leads can message each other (held for the lead's next turn) and read each other's board, decisions, specs and requests, never write. Only you link teams; nothing crosses between teams that are not linked."));
      if (!L || L.loading) return box.child(div().text_size(12.5).text_color(t.muted).child("Reading links…"));
      if (L.error) box.child(div().text_size(12).text_color(t.blocked).child(L.error));
      const id = this.teamId(), linked = new Set(L.linked || []);
      const row = (x, on) => h_flex().id("lk-" + x.id).min_w(0).h(32).px(10).gap(8).items_center().rounded(8).border(1).border_color(on ? t.accent : t.border).bg(t.background)
        .child(div().w(16).flex_none().text_size(13).text_color(on ? t.done : t.dim).child(on ? "✓" : "○"))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(x.name && x.name !== x.id ? x.name + "  (" + x.id + ")" : x.id))
        .child(btn(t, (on ? "lk-un-" : "lk-do-") + x.id, on ? "Unlink" : "Link", (_e, cx) => this.changeLink(on ? "unlink" : "link", x.id, cx), on ? "plain" : "primary"));
      const others = (L.teams || []).filter((x) => x.id !== id);
      if (linked.size) box.child(div().pt(4).text_size(11).text_color(t.dim).child("LINKED")).children(others.filter((x) => linked.has(x.id)).map((x) => row(x, true)));
      box.child(div().pt(4).text_size(11).text_color(t.dim).child(others.some((x) => !linked.has(x.id)) ? "OTHER TEAMS" : "No other teams.")).children(others.filter((x) => !linked.has(x.id)).map((x) => row(x, false)));
      return box;
    }
    // Permissions
    const p = this.perms;
    box.child(head("Permissions for this team's folder", "Commands your team ran, offered as rules. An allowed command runs without asking. Nothing changes until you allow it, and you can remove a rule any time."));
    if (!p || p.loading) return box.child(div().text_size(12.5).text_color(t.muted).child("Reading what the team ran…"));
    if (p.error) return box.child(div().text_size(12.5).text_color(t.blocked).child(this.permErr || p.error));
    box.child(div().truncate().font_family(mono).text_size(11).text_color(t.dim).child("Rules file: " + p.file));
    if (this.permErr) box.child(div().id("pm-err").text_size(12).line_height(1.4).text_color(t.blocked).child(this.permErr));
    const sel = this.permSel;
    const pending = p.proposals.filter((r) => !r.applied);
    box.child(h_flex().flex_wrap().gap(6).items_center()
      .child(btn(t, "pm-apply", "Allow selected (" + sel.size + ")", (_e, cx) => { if (sel.size) this.changePerms([...sel], [], cx); }, sel.size ? "primary" : "plain"))
      .child(btn(t, "pm-low", "Select low-risk", (_e, cx) => { for (const r of pending) if (r.risk === "low") sel.add(r.rule); cx.notify(); }))
      .child(btn(t, "pm-none", "Clear", (_e, cx) => { sel.clear(); cx.notify(); }))
      .child(div().flex_1()).child(div().text_size(11.5).text_color(t.dim).child(p.applied.length + " allowed now")));
    const riskColor = { low: t.done, medium: t.muted, high: t.blocked };
    const row = (r, applied) => h_flex().id("pm-" + r.rule).min_w(0).h(32).px(10).gap(8).items_center().rounded(8).border(1)
      .border_color(sel.has(r.rule) ? t.accent : t.border).bg(sel.has(r.rule) ? t.raised : t.background).cursor_pointer()
      .tooltip(applied ? "Allowed. Click Remove to ask again for this command." : "Ran " + r.count + " times" + (r.denied ? ", refused " + r.denied : "") + ". For example: " + r.examples.join("  ·  "))
      .on_click((_e, cx) => { if (applied) return; if (sel.has(r.rule)) sel.delete(r.rule); else sel.add(r.rule); cx.notify(); })
      .child(div().w(16).flex_none().text_size(13).text_color(applied ? t.done : sel.has(r.rule) ? t.accent : t.dim).child(applied ? "✓" : sel.has(r.rule) ? "●" : "○"))
      .child(div().flex_1().min_w(0).truncate().font_family(mono).text_size(12).text_color(t.foreground).child(r.rule))
      .when(Boolean(r.count), (e) => e.child(div().flex_none().font_family(mono).text_size(11).text_color(t.dim).child(r.count + "×")))
      .when(Boolean(r.denied), (e) => e.child(tag("refused " + r.denied, t.blocked)))
      .when(Boolean(r.risk), (e) => e.child(tag(r.risk + " risk", riskColor[r.risk] || t.muted)))
      .when(applied, (e) => e.child(btn(t, "pm-rm-" + r.rule, "Remove", (_e, cx) => this.changePerms([], [r.rule], cx))));
    if (p.applied.length) box.child(div().pt(4).text_size(11).text_color(t.dim).child("ALLOWED")).children(p.applied.map((rule) => row(p.proposals.find((x) => x.rule === rule) || { rule }, true)));
    box.child(div().pt(4).text_size(11).text_color(t.dim).child("PROPOSED, MOST RUN FIRST")).children(pending.map((r) => row(r, false)));
    if (p.rarelyRun) box.child(div().text_size(11.5).text_color(t.dim).child(p.rarelyRun + " more commands ran only once or twice and aren't listed."));
    return box;
  }
  // Members who ended (Herdr restarted, or Stop team) and can come back into their own conversations; short helpers stay ended.
  // Ones that ended on their own come first; ones stopped with "team stop" are listed too, marked stopped (see lib/resumable.js).
  // Only for the team the log was read for: right after a team switch the log is still the other team's (T82).
  resumable(ms) { return this.dataTeam !== this.teamId() ? [] : resumableOf(this.log, ms.map((m) => m.name)).sort((a, b) => a.stopped - b.stopped).map((x) => x.name); }
  stoppedNames(ms) { return this.dataTeam !== this.teamId() ? new Set() : new Set(resumableOf(this.log, ms.map((m) => m.name)).filter((x) => x.stopped).map((x) => x.name)); }
  // Resume opens a modal: the ended members; those that ended on their own are ticked, stopped ones are not; only the ticked ones come back.
  openResume(ms, cx) {
    if (this.resuming) return;
    const names = this.resumable(ms), stopped = this.stoppedNames(ms);
    this.resumeModal = { team: this.teamId(), names, stopped, sel: new Set(names.filter((n) => !stopped.has(n))), info: this.resumeInfo(names) }; cx.notify();
  }
  // Per ended member, computed once when the modal opens from the log and board already loaded: role and model
  // (its last start), what it was for (its board task, else the start text), when it was last in the log, and the state of that task.
  resumeInfo(names) {
    const want = new Set(names), start = new Map(), seen = new Map(), tasks = this.board?.tasks || [];
    for (const e of this.log) {
      const t = Date.parse(e.t) || 0;
      if ((e.kind === "start" || e.kind === "resume") && want.has(e.to) && e.address) start.set(e.to, { ...(start.get(e.to) || {}), ...e });
      for (const n of [e.from, e.to]) if (want.has(n) && t > (seen.get(n) || 0)) seen.set(n, t);
    }
    const info = new Map();
    for (const n of names) {
      const st = start.get(n) || {}, mine = tasks.filter((x) => x.owner === n);
      const bt = mine.find((x) => x.status === "doing") || mine.filter((x) => x.status !== "todo").sort((a, b) => (Date.parse(b.updated) || 0) - (Date.parse(a.updated) || 0))[0] || (st.task && tasks.find((x) => x.id === st.task));
      const what = bt ? bt.id + " " + bt.title : String(st.text || "").replace(/\s+/g, " ");
      const when = Math.max(seen.get(n) || 0, bt ? Date.parse(bt.updated) || 0 : 0);
      const state = bt ? ({ doing: "was working on it", done: "last task done", review: "in review", blocked: "blocked" }[bt.status] || bt.status) : "";
      info.set(n, { line1: [st.role && st.role !== "worker" ? st.role : "", String(st.model || "").replace(/^claude-/, ""), when ? ago(when) + " ago" : ""].filter(Boolean).join(" · "), line2: [state, what].filter(Boolean).join(": ").slice(0, 140) });
    }
    return info;
  }
  // T203: the one window (last 24 hours, rolling) the Auto-approval button and its list both use.
  autoLabel() { const L = this.autoRecent(), n = L.filter((x) => x.verdict === "approve").length, m = L.length - n; return "Auto-approved 24 h: " + n + (m > 0 ? " · asked you " + m : ""); }
  autoRecent() { const since = Date.now() - 86400000; return (this.autoLog || []).filter((x) => x && Date.parse(x.t) >= since); }
  resumeModalView(t) {
    const m = this.resumeModal; if (!m) return null;
    const n = m.sel.size, row = (name) => h_flex().id("rm-" + name).min_w(0).min_h(32).py(5).px(10).gap(8).items_center().rounded(8).border(1)
      .border_color(m.sel.has(name) ? t.accent : t.border).bg(m.sel.has(name) ? t.raised : t.background).cursor_pointer()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); if (m.sel.has(name)) m.sel.delete(name); else m.sel.add(name); cx.notify(); })
      .child(div().w(16).flex_none().text_size(13).text_color(m.sel.has(name) ? t.accent : t.dim).child(m.sel.has(name) ? "☑" : "☐"))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(h_flex().min_w(0).gap(8).items_center().child(div().truncate().text_size(12.5).text_color(t.foreground).child(name)).when(m.stopped?.has(name), (e) => e.child(div().flex_none().text_size(10.5).text_color(t.dim).child("stopped"))).child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(m.info?.get(name)?.line1 || "")))
        .when(Boolean(m.info?.get(name)?.line2), (e) => e.child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(m.info.get(name).line2))));
    return div().id("rm-scrim").absolute().top(0).left(0).size_full().bg("#00000099").flex().items_center().justify_center()
      .on_click((_e, cx) => { this.resumeModal = null; cx.notify(); })
      .child(v_flex().id("rm-box").w(440).max_h(480).p(16).gap(10).rounded(12).border(1).border_color(t.border).bg(t.surface).shadow_lg().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => cx.stop_propagation())
        .child(div().text_size(13.5).font_semibold().text_color(t.foreground).child("Resume members"))
        .child(div().text_size(12).line_height(1.5).text_color(t.dim).child("Pick who comes back into their own conversation."))
        .child(h_flex().gap(6)
          .child(btn(t, "rm-all", "Select all", (_e, cx) => { for (const x of m.names) m.sel.add(x); cx.notify(); }))
          .child(btn(t, "rm-none", "Select none", (_e, cx) => { m.sel.clear(); cx.notify(); })))
        .child(v_flex().id("rm-list").gap(4).max_h(260).overflow_y_scroll().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => cx.stop_propagation()).children(m.names.map(row)))
        .child(h_flex().gap(8).justify_end()
          .child(btn(t, "rm-cancel", "Cancel", (_e, cx) => { this.resumeModal = null; cx.notify(); }))
          .child(btn(t, "rm-go", "Resume selected (" + n + ")", (_e, cx) => { if (!n) return; const names = m.names.filter((x) => m.sel.has(x)); this.resumeModal = null; this.resume(cx, names, m.team); }, n ? "primary" : "plain"))));
  }
  resume(cx, names = [], team = null) {
    const id = team || this.teamId();
    if (!id || this.resuming) return;
    this.resuming = true; this.sayErr(id, null); cx.notify();
    cx.spawn(async (cx) => {
      const r = await exec("node", [BIN() + "/team.mjs", "resume", ...names, "--team", id], { timeout: 300000 }).catch((e) => ({ code: 1, stderr: String(e) }));
      this.resuming = false;
      // It exits 1 when somebody named is not back, and still says who is.
      let j = null; try { j = JSON.parse(r.stdout); } catch {}
      const left = (j?.skipped || []).filter((s) => !/^already running/.test(s.why));
      if (left.length) this.sayErr(id, "Not resumed: " + left.map((s) => s.name + " (" + s.why + ")").join(", "));
      else if (r.code !== 0) this.sayErr(id, "Couldn't resume: " + whyOf(r));
      this.load(cx); cx.notify();
    });
  }
  // Keep: the same as "team keep <name>" (a lead keep with no end), so the watchdog does not close it.
  keep(cx, name) {
    const id = this.teamId(); if (!id) return;
    this.closing = (this.closing || []).filter((c) => c.name !== name); cx.notify();
    this.teamCmd(["keep", name, "kept from Coordination"], cx, name + " is not kept");
  }
  // Every session is ended with "team stop", as the lead would: the work not committed is saved, and the end is on record as meant, not as a crash.
  // The lead goes last. TEAM_STOP in the log is what lets Resume team offer them all again, ticked (lib/resumable.js).
  stopTeam(ms, cx) {
    const id = this.teamId(); if (!id || this.stopping === id) return;
    if (this.stopping) { this.sayErr(id, "Another team is still being stopped. Try again in a moment."); cx.notify(); return; }
    this.stopping = id; this.panel = null; this.actErr = null; this.sayErr(id, null); cx.notify();
    cx.spawn(async (cx) => {
      const on = [];
      for (const m of [...ms].sort((a, b) => (a.role === "lead") - (b.role === "lead"))) {
        const r = await exec("node", [BIN() + "/team.mjs", "stop", m.address, "--reason", TEAM_STOP, "--team", id], { timeout: 120000 }).catch((e) => ({ code: 1, stderr: String(e) }));
        if (r.code !== 0 && terminals().some((x) => x.address === m.address && x.state === "live")) on.push(m.name + " (" + whyOf(r) + ")");
      }
      this.stopping = null;
      if (on.length) { const text = "Still running: " + on.join(", ") + ". Try again, or end them in the terminal."; if (this.teamId() === id) { this.panel = "more"; this.actErr = text; } else this.sayErr(id, text); }
      this.load(cx); cx.notify();
    });
  }
  relead(cx) {
    const id = this.teamId();
    if (!id || this.releading) return;
    this.releading = true; this.sayErr(id, null); cx.notify();
    cx.spawn(async (cx) => {
      const r = await exec("node", [BIN() + "/team.mjs", "relead", "--team", id], { timeout: 60000 }).catch((e) => ({ code: 1, stderr: String(e) }));
      this.releading = false;
      if (r.code !== 0) this.sayErr(id, "Couldn't start the lead: " + whyOf(r));
      this.load(cx); cx.notify();
    });
  }
  sendMsg(cx) {
    const text = this.msgIn.value().trim();
    if (!text) return;
    const id = this.teamId();
    if (this.sending === id) return;
    this.sending = id; this.sendErr = null; cx.notify();
    cx.spawn(async (cx) => {
      const r = await exec("node", [BIN() + "/team.mjs", "send", "lead", text, "--team", id]).catch((e) => ({ code: 1, stderr: String(e) }));
      if (this.sending === id) this.sending = false;
      // The text stays in the box until it is sent; what was typed meanwhile is kept too.
      if (r.code === 0) this.clearTyped(id, "msgIn", text);
      else this.sendErr = { team: id, text: "Not sent: " + (String(r.stderr || "").replace(/^team: /, "").trim().slice(0, 200) || "the lead could not be reached") + " Your text is still in the box." };
      this.load(cx); cx.notify();
    });
  }

  createTeam(cx) {
    if (this.creating === "starting") return;
    const name = this.nameIn.value().trim(), goal = this.goalIn.value().trim();
    // No default folder: a team started in the wrong place is hard to notice, so the folder is always chosen.
    if (!this.pickedFolder) { this.creating = "Choose the folder the team works in first."; cx.notify(); return; }
    if (!name || !goal) { this.creating = "Give the team a name and a goal."; cx.notify(); return; }
    const id = newTeamId(name, this.teams);
    this.creating = "starting";
    cx.notify();
    cx.spawn(async (cx) => {
      const folder = this.pickedFolder;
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
      if (e.from === e.to) continue; // a member messaging itself is no line and no count (older logs have such entries)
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
    const sel = selOf(this.teamId());
    const layers = [], chips = [];
    // Lines: lead to every worker, worker to its helpers, then any pair that messaged directly.
    const lines = [];
    for (const w of workers) if (lead) lines.push({ a: lead.name, b: w.name });
    for (const h of helpers) { const p = ms.find((m) => m.address === h.parent); if (p) lines.push({ a: p.name, b: h.name, helper: true }); }
    // T220: an open subtask links its parent's owner to the child's owner: that edge carries the child's id (and plan step), even with no messages yet.
    const btasks = this.board?.tasks || [], bById = new Map(btasks.map((x) => [x.id, x])), subOf = new Map(), kidsBy = childMap(btasks);
    for (const k of btasks) { const p = bById.get(parentId(k)); if (!p || !p.owner || !k.owner || p.owner === k.owner || k.status === "done" || !pos.has(p.owner) || !pos.has(k.owner)) continue;
      const key = p.owner + "|" + k.owner; subOf.set(key, [...(subOf.get(key) || []), k.id + (k.step ? " · step " + k.step : "")]); }
    const subLabel = (a, b) => (subOf.get(a + "|" + b) || subOf.get(b + "|" + a) || []).join(", ");
    for (const key of subOf.keys()) { const [a, b] = key.split("|"); if (!lines.some((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a))) lines.push({ a, b, curve: true, sub: true }); }
    for (const c of counts) if (!lines.some((l) => (l.a === c.a && l.b === c.b) || (l.a === c.b && l.b === c.a)) && pos.has(c.a) && pos.has(c.b)) lines.push({ a: c.a, b: c.b, curve: true });
    // Under a member's name: its task with subtasks and how many are accepted ("T9 · 2/3").
    const splitText = (name) => { const p = btasks.find((x) => x.owner === name && x.status !== "done" && (kidsBy.get(x.id) || []).length); if (!p) return ""; const ks = kidsBy.get(p.id); return p.id + " · " + ks.filter((k) => k.status === "done").length + "/" + ks.length; };
    const W2 = Math.round(W), H2 = Math.round(H);
    for (const l of lines) {
      const p1 = pos.get(l.a), p2 = pos.get(l.b);
      if (!p1 || !p2) continue;
      const c = counts.find((x) => (x.a === l.a && x.b === l.b) || (x.a === l.b && x.b === l.a));
      const n = c?.n ?? 0;
      const color = l.helper || l.sub ? "#4a4f57" : c?.via && !c?.direct && l.curve ? PURPLE : l.curve ? TEAL : c?.recent ? t.accent : "#4a5058";
      let pb = PathBuilder.stroke(l.helper || l.sub ? 1 : 1 + Math.min(6, n * 0.45));
      if (l.helper || l.sub || (l.curve && c?.via && !c?.direct)) pb = pb.dash_array([5, 4]);
      pb = pb.move_to(p1[0], p1[1]);
      const mx = (p1[0] + p2[0]) / 2, my = (p1[1] + p2[1]) / 2 - (l.curve ? 60 : 0);
      pb = l.curve ? pb.curve_to(p2[0], p2[1], mx, my) : pb.line_to(p2[0], p2[1]);
      layers.push(div().absolute().top(0).left(0).w(W2).h(H2).child(globalThis.window.paint_path(pb.build(), color)));
      const sl = subLabel(l.a, l.b);
      if (n > 0 || sl) {
        const on = this.pair && this.pair.join() === [l.a, l.b].join();
        const label = (n > 0 ? (c.direct && l.curve && !l.sub ? c.direct + " direct" : c.via && l.curve && !l.sub ? c.via + " via lead" : String(n)) : "") + (sl ? (n > 0 ? " · " : "") + sl : "");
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
          .font_family(mono).text_size(11).text_color(l.curve && c && !l.sub ? (c.direct ? TEAL : PURPLE) : t.muted).flex().items_center().justify_center().cursor_pointer()
          .tooltip((sl ? "Subtask " + sl + " (" + l.b + " works it for " + l.a + ")\n" : "") + "Show the messages between " + l.a + " and " + l.b)
          .on_click((_e, cx) => { this.pair = on ? null : [l.a, l.b]; setS(S("coordNarrow", false) ? "coordLogN" : "coordLog", true); cx.notify(); }).child(label));
      }
    }
    const node = (m) => {
      const [x, y] = pos.get(m.name) ?? [cx0, cy0];
      const on = sel === m.address, col = statusColor(t, m.status);
      if (m.role === "lead") return v_flex().id("n-" + m.address).absolute().left(Math.round(x - L / 2)).top(Math.round(y - L / 2)).size(L).rounded_full().border(2).border_color(on ? t.accent : "#4c3f7a").bg(on ? t.raised : t.background)
        .items_center().justify_center().gap(2).cursor_pointer().on_click((_e, cx) => this.select(m.address, cx))
        .child(dot(col, 9)).child(div().text_size(compact ? 13 : 15).font_semibold().text_color(t.foreground).child("lead")).when(!compact, (e) => e.child(div().max_w(L - 24).truncate().font_family(mono).text_size(10.5).text_color(t.dim).child(m.model + " · " + m.effort))).child(div().text_size(11).text_color(col).child(this.statusText(m)))
        .when(!compact && Boolean(this.memberInfo(m).ctxText), (e) => e.child(div().font_family(mono).text_size(10).text_color(this.memberInfo(m).big ? t.blocked : t.dim).child(this.memberInfo(m).ctxText + " ctx"))).tooltip(this.memberTip(m));
      if (compact && !helpers.includes(m)) return h_flex().id("n-" + m.address).absolute().left(Math.round(x - 56)).top(Math.round(y - 15)).w(112).h(30).px(10).gap(6).items_center().rounded_full().border(1).border_color(on ? t.accent : t.border).bg(on ? t.raised : t.background).cursor_pointer()
        .tooltip(m.name + " · " + this.statusText(m) + (this.longRun(m) ? ": " + this.longRun(m).what : "") + " · " + m.model + " · " + m.effort + "\n" + this.memberTip(m)).on_click((_e, cx) => this.select(m.address, cx)).on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.cardMenu = this.cardMenu === m.name ? null : m.name; cx.notify(); })
        .when(this.cardMenu === m.name, (e) => e.child(this.convertMenu(t, m, 32)))
        .child(dot(col, 8)).child(div().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(m.name));
      if (helpers.includes(m)) return h_flex().id("n-" + m.address).absolute().left(Math.round(x - 60)).top(Math.round(y - 14)).h(28).px(10).gap(6).items_center().rounded_full().border(1).border_dashed().border_color("#4a4f57").bg(t.background).cursor_pointer()
        .tooltip(m.name + ": helper · " + m.model + " · " + m.effort).on_click((_e, cx) => this.select(m.address, cx)).on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.cardMenu = this.cardMenu === m.name ? null : m.name; cx.notify(); })
        .when(this.cardMenu === m.name, (e) => e.child(this.convertMenu(t, m, 30)))
        .child(dot(col, 6)).child(div().text_size(11.5).text_color(t.muted).child(m.name)).child(div().text_size(11).text_color(t.dim).child(m.life === "short" ? "short-lived" : "long-lived"));
      return v_flex().id("n-" + m.address).absolute().left(Math.round(x - 80)).top(Math.round(y - 22)).w(160).py(6).px(10).rounded(14).border(1).border_color(on ? t.accent : t.border).bg(on ? t.raised : t.background).shadow_lg().cursor_pointer()
        .tooltip(m.name + " · " + m.role + (this.longRun(m) ? " · " + this.longRun(m).label + ": " + this.longRun(m).what + " (messages to it wait until this ends)" : "") + (m.task ? " · " + m.task : "") + " · model and effort " + PICKED(m.picked) + "\n" + this.memberTip(m))
        .on_click((_e, cx) => this.select(m.address, cx)).on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.cardMenu = this.cardMenu === m.name ? null : m.name; cx.notify(); })
        .when(this.cardMenu === m.name, (e) => e.child(this.convertMenu(t, m, 66)))
        .child(h_flex().gap(7).items_center().child(dot(col, 9)).child(div().text_size(13).font_semibold().text_color(t.foreground).child(m.name)).child(div().flex_1().truncate().text_size(11).text_color(col).child(this.statusText(m))))
        .child(div().pl(16).truncate().font_family(mono).text_size(10.5).text_color(t.dim).child(m.model + " · " + m.effort + (splitText(m.name) ? " · " + splitText(m.name) : "")))
        .child((() => { const i = this.memberInfo(m);
          return h_flex().w_full().min_w(0).pl(16).gap(4).items_center().font_family(mono).text_size(10.5).text_color(t.dim)
            .when(Boolean(i.ctxText), (e) => e.child(div().flex_none().text_color(i.big ? t.blocked : t.dim).child(i.ctxText)).child(div().flex_none().child("·")))
            .child(div().min_w(0).truncate().child(i.kitShort))
            .when(Boolean(i.agoText), (e) => e.child(div().flex_none().child("·")).child(div().flex_none().child("↻" + i.agoText))); })());
    };
    // Ended members on offer: any of them, and whether some ended on their own (then Resume team is the main action).
    const any = this.resumable(ms).length > 0, own = this.resumable(ms).length > this.stoppedNames(ms).size;
    return div().id("graph").size_full().relative().overflow_hidden()
      .on_size_change((s, cx) => { const z = Number(settings().zoom) || 1; const w = s.width / z, h = s.height / z; if (Math.abs(w - this.size.width) > 2 || Math.abs(h - this.size.height) > 2) { this.size = { width: w, height: h }; cx.notify(); } })
      // Counts are drawn last so a node never hides one, even where a small panel leaves them no clear spot.
      .children(layers).children(ms.map(node)).children(chips)
      // Under an idle member: who it is waiting on, as a label outside the circle (the circle only says "waiting").
      .children(ms.filter((m) => this.waitingOn(m).length).map((m) => { const [x, y] = pos.get(m.name) ?? [cx0, cy0]; const w = this.waitingOn(m);
        return h_flex().id("wait-" + m.address).absolute().left(Math.round(x - 160)).top(Math.round(y + L / 2 + 8)).w(320).justify_center()
          .child(h_flex().id("wait-p-" + m.address).max_w(320).h(22).px(10).gap(6).items_center().rounded_full().border(1).border_color(t.border).bg(t.surface)
            .tooltip((m.role === "lead" ? "The lead is waiting for answers or finished tasks from:\n" : m.name + " is waiting for answers from:\n") + this.waitingWhy(m))
            .child(div().flex_none().text_size(11).text_color(t.dim).child("waiting on"))
            .child(div().min_w(0).truncate().text_size(11).font_semibold().text_color(t.foreground).child(w.length > 3 ? w.slice(0, 3).join(", ") + " +" + (w.length - 3) : w.join(", ")))); }))
      .when(!ms.length, (e) => e.child(v_flex().size_full().px(24).items_center().justify_center().gap(6).child(div().text_center().text_size(14).text_color(t.foreground).child("This team has no live sessions"))
        .child(div().max_w(420).text_center().text_size(12.5).line_height(1.5).text_color(t.dim).child(own ? "Herdr restarted or the team was stopped. Resume brings every member back into its own conversation, where it left off." : any ? "Everyone was stopped on purpose. Pick who comes back, or start a fresh lead; the team's log stays." : "Its lead has ended. Start it again to pick the team back up; the team's log stays."))
        .child(h_flex().pt(6).gap(8)
          .when(any, (e) => e.child(btn(t, "resume-all", this.resuming ? "Resuming…" : own ? "Resume team" : "Resume members…", (_e, cx) => this.openResume(ms, cx), own ? "primary" : "plain")))
          .child(btn(t, "relead", this.releading ? "Starting the lead…" : any ? "Start a fresh lead" : "Restart lead", (_e, cx) => this.relead(cx), own ? "plain" : "primary")))));
  }

  logPane(t, ms, fill = false) {
    const sel = selOf(this.teamId());
    const selName = ms.find((m) => m.address === sel)?.name;
    let L = this.log.slice().reverse();
    if (this.pair) L = L.filter((e) => this.pair.includes(e.from) && this.pair.includes(e.to));
    else if (selName) L = L.filter((e) => e.from === selName || e.to === selName);
    if (this.filter === "you") L = L.filter((e) => this.asksYou(e) || ms.some((m) => m.status === "blocked" && m.name === e.from));
    // Only the newest are drawn: a long log is thousands of rows, laid out again at every change.
    const total = L.length; L = L.slice(0, LOG_ROWS + (this.logMore || 0));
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
            .child(div().font_semibold().text_color(who(e.from)).child(e.from)).child(div().text_color(t.dim).child({ start: "started", reuse: "gave the next task to", stop: "stopped", resume: "resumed", watch: "→", task: "· board ·", ask: "asked", answer: "answered", hold: "held for after the reset ·", request: "closed a request ·", fyi: "FYI →", perms: "changed permissions ·", decision: "recorded a decision for", tools: "changed the tool kit of" }[e.kind] ?? "→"))
            .when(e.route?.choice === "lead" || e.route?.choice === "unsure", (x) => x.child(div().text_color(PURPLE).child("lead →")))
            .child(div().text_color(who(e.to)).child(e.to)).child(div().flex_1()).child(div().font_family(mono).text_color(t.dim).child(hhmm(e.t))))
          .when(Boolean(e.text), (x) => x.child(div().text_size(12.5).line_height(1.45).text_color(t.muted).child(e.kind === "start" ? e.text + " (" + e.model + ", " + e.effort + ")" : e.text)))
          .when(Boolean(e.route && e.route.choice !== "direct" && RL[e.route.choice]), (x) => x.child(div().text_size(11).text_color(t.dim).child("Jev " + RL[e.route.choice] + (e.route.p != null ? " (" + e.route.p + ")" : "") + (e.route.why && e.route.choice !== "unsure" ? ": " + e.route.why : ""))))))
        .when(total > L.length, (e) => e.child(btn(t, "log-more", "Show earlier (" + (total - L.length) + ")", (_e, cx) => { this.logMore = (this.logMore || 0) + LOG_ROWS; cx.notify(); })))
        .when(!L.length, (e) => e.child(div().p(12).text_size(12.5).text_color(t.dim).child(this.filter === "you" ? "Nothing here needs you right now." : "No messages yet."))));
  }

  resizer(id, which) {
    return div().id(id).w(6).mx(-3).h_full().flex_none().cursor_col_resize()
      .on_mouse_down("left", (ev, cx) => { cx.stop_propagation(); this.drag = { which, x0: ev.position.x, w0: which === "chat" ? this.chatW : this.logW }; });
  }

  // An entry for you still needs you while its question is open: not one that was answered, dismissed or taken back.
  asksYou(e) { return e.to === "you" && !e.withdrawn && (!e.question || (this.questions || []).some((q) => q.id === e.question)); }
  digestCard(t, ms) {
    const dg = S("digest", null);
    const id = this.teamId();
    if (!dg || dg.team !== id || dg.mode === "closed") return null;
    const seen = S("teamSeen", {})[id] || "";
    const L = this.log.filter((e) => e.t > seen);
    const needs = ms.filter((m) => m.status === "blocked").map((m) => ({ m, text: "needs you: " + (m.task || "a question or permission") }));
    for (const e of L) if (this.asksYou(e)) needs.push({ m: ms.find((x) => x.name === e.from), text: e.text });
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
        .when(needs.length > 0, (x) => x.child(div().text_size(11).text_color(t.blocked).child("NEEDS YOU")).children(needs.slice(0, NEEDS_SHOWN).map((n) => item(n, t.blocked))).when(needs.length > NEEDS_SHOWN, (y) => y.child(div().text_size(12).text_color(t.dim).child("and " + (needs.length - NEEDS_SHOWN) + " more, in the log on the right"))))
        .when(done.length > 0, (x) => x.child(div().text_size(11).text_color(t.done).child("FINISHED")).children(done.map((n) => item(n, t.done))))
        .when(prog.length > 0, (x) => x.child(div().text_size(11).text_color(t.working).child("IN PROGRESS")).children(prog.map((n) => item(n, t.working))))
        .child(div().text_size(12).text_color(t.dim).child((this.digest?.jev ? "Jev " + this.digest.jev + " · " : "") + (this.digest?.auto ? this.digest.auto[0].toUpperCase() + this.digest.auto.slice(1) + " · " : "") + L.length + " updates since you last looked")));
  }

  render(cx) {
    const t = theme();
    const req = S("newTeam", 0);
    if (req !== this.newReq) { this.newReq = req; if (!this.creating) this.creating = true; }
    this.followTeam();
    const id = this.teamId();
    const team = this.teams.find((x) => x.id === id);
    const ms = this.members();
    const sel = selOf(this.teamId());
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
    const closingNow = this.closing || [];
    const waitNow = this.waitRows();
    const header = !team ? null : h_flex().flex_wrap().py(12).px(16).gap_x(12).gap_y(8).items_center().border_b(1).border_color(t.border)
      .child(v_flex().flex_1().min_w(160).gap(3)
        .child(h_flex().min_w(0).gap(10).items_end().child(div().flex_shrink_1().min_w(0).truncate().text_size(16).font_semibold().text_color(t.foreground).child(team.name ?? id)).child(div().flex_none().text_size(12).text_color(t.dim).child(ms.length + (ms.length === 1 ? " session" : " sessions")))
          .when(Boolean(this.billing), (e) => e.child(div().id("bill-tag").flex_none().text_size(12).text_color(t.dim).tooltip("Billing project (ActivityWatch): change it under ⋯").child("Billing: " + this.billing)))
          .when(this.holds.length > 0, (e) => e.child(div().id("held-n").flex_none().text_size(12).text_color(t.blocked).tooltip("Held until the 5-hour usage limit resets, then sent by the watchdog: " + this.holds.map((h) => h.id + " " + h.cmd + " " + (h.args[0] || "")).join(", ")).child("· " + this.holds.length + " held until the limit resets"))))
          // One line whatever the number closing: one member keeps its own text and Keep; several are one item that opens the list.
          .when(closingNow.length === 1, (e) => { const c = closingNow[0]; return e.child(h_flex().id("cl-" + c.name).flex_none().gap(6).items_center().text_size(12).text_color(t.blocked).tooltip(c.name + " is idle and closes by itself when the countdown ends; its work is saved and team resume brings it back. Keep stops that.")
            .child(div().child("· " + c.name + " closes in " + closeLeft(c) + " min"))
            .child(btn(t, "keep-" + c.name, "Keep", (_e, cx) => this.keep(cx, c.name)))); })
          .when(closingNow.length > 1, (e) => { const soon = Math.min(...closingNow.map(closeLeft)); return e.child(div().id("cl-many").flex_none().text_size(12).text_color(t.blocked).cursor_pointer()
            .tooltip(closingNow.map((c) => c.name + " closes in " + closeLeft(c) + " min").join("; ") + ". Click to see each and Keep it.")
            .on_click((_e, cx) => { this.panel = this.panel === "closing" ? null : "closing"; cx.notify(); })
            .child("· " + closingNow.length + " closing, next in " + soon + " min")); })
          // Item 7: one chip for everything that waits (requests, questions for you, blocked tasks, queued reports); a click lists it. It replaces the separate "reports queued" chip.
          .when(waitNow.length > 0, (e) => e.child(div().id("waiting-n").flex_none().text_size(12).text_color(waitNow.some((r) => r.on === "you") ? t.blocked : t.dim).cursor_pointer()
            .tooltip("Waiting now: " + waitNow.slice(0, 6).map((r) => r.who + " → " + r.on + (r.id ? " (" + r.id + ")" : "")).join("; ") + (waitNow.length > 6 ? "…" : "") + ". Click to see each.")
            .on_click((_e, cx) => { this.panel = this.panel === "waiting" ? null : "waiting"; cx.notify(); })
            .child("· " + waitNow.length + " waiting")))
        .when(Boolean(team?.goal), (e) => e.child(div().truncate().text_size(12.5).text_color(t.muted).child(team.goal))))
      .when(Boolean(team), (e) => e.child(h_flex().flex_wrap().gap(6)
        // T221: one Members button with a menu: Resume members (only when some ended; the button then turns primary and says how many) and Add member.
        .child(this.membersButton(t, ms))
        // Members but no lead (a team made without one, like Chatdeck's own): start one. A lead that only ended is brought back by Resume.
        .when(ms.length > 0 && !ms.some((m) => m.role === "lead") && !this.resumable(ms).includes("lead"), (e) => e.child(btn(t, "sl", this.releading ? "Starting the lead…" : "Start lead", (_e, cx) => this.relead(cx), "primary")))
        .when(this.questions.length > 0, (e) => e.child(btn(t, "qs", "Questions (" + this.questions.length + ")", (_e, cx) => { this.panel = this.panel === "questions" ? null : "questions"; cx.notify(); }, "amber")))
        .child(btn(t, "lk", "Linked teams", (_e, cx) => { if (this.panel === "links") { this.panel = null; cx.notify(); } else { this.panel = "links"; this.loadLinks(cx); } }))
        // T167: auto-approval's count for today (local midnight); click for the list and the switch. No pings: this is the only notice besides the digest.
        .child(div().id("aa-h").tooltip("Permission prompts Chatdeck approved on its own in the last 24 hours. Click for the list, the exact commands, and the on/off switch.")
          .child(btn(t, "aa", (this.autoOn ? this.autoLabel() : "Auto-approval: off"), (_e, cx) => { this.panel = this.panel === "auto" ? null : "auto"; cx.notify(); })))
        // Less used: New goal, Pause and Stop team open from here as a row under the header.
        .child(iconBtn(t, "more", div().text_size(15).child("⋯"), "More: permissions, new goal, pause, stop team", (_e, cx) => { this.panel = this.panel === "more" ? null : "more"; cx.notify(); }))))
      // New team lives on the sidebar's + next to Coordination; with the sidebar folded it's offered here.
      .when(railFolded(), (e) => e.child(iconBtn(t, "nt", ICON("plus"), "New team", toggleForm)));
    const formInner = this.creating ? v_flex().w_full().max_w(560).gap(12)
      .child(div().text_size(16).font_semibold().text_color(t.foreground).child("Start a team"))
      .child(div().text_size(12.5).line_height(1.5).text_color(t.dim).child("A lead session plans the work and starts long-lived workers. Jev picks each one's model and effort when it's set up; otherwise the lead does, or a default by role."))
      // The folder is always chosen: no default. The current one is offered as a button, never used unasked.
      .child((() => {
        const short = (p) => String(p).replace(/\\/g, "/").replace(/^.*\/(?=[^/]+\/[^/]+$)/, "…/");
        const pick = btn(t, "nt-pick", this.pickedFolder ? "Change…" : "Choose folder…", (_e, cx) => cx.spawn(async (cx) => { const f = await pickFolder({ prompt: "Use this folder" }).catch(() => null); if (f) { this.pickedFolder = f; if (this.creating === "Choose the folder the team works in first.") this.creating = true; cx.notify(); } }), this.pickedFolder ? "plain" : "primary");
        const here = this.teamFolder();
        return v_flex().gap(6)
          .child(h_flex().id("nt-folder").min_w(0).gap(6).items_center().text_size(12).text_color(t.dim).tooltip(this.pickedFolder || "No folder chosen yet")
            .child(div().flex_none().child("Works in"))
            .child(div().flex_1().min_w(0).truncate().font_family(mono).text_size(11.5).text_color(this.pickedFolder ? t.foreground : t.blocked).child(this.pickedFolder ? short(this.pickedFolder) : "no folder chosen"))
            .child(pick))
          .when(!this.pickedFolder && Boolean(here), (e) => e.child(h_flex().gap(6).items_center().text_size(11.5).text_color(t.dim)
            .child(div().flex_none().child("or"))
            .child(btn(t, "nt-here", "Use " + short(here), (_e, cx) => { this.pickedFolder = here; if (this.creating === "Choose the folder the team works in first.") this.creating = true; cx.notify(); }))));
      })())
      .child(field(t, Input.new(this.nameIn))).child(field(t, Input.new(this.goalIn)))
      .child(h_flex().gap(8).child(btn(t, "nt-go", this.creating === "starting" ? "Starting…" : "Start the lead", (_e, cx) => this.createTeam(cx), "primary")).child(btn(t, "nt-x", "Cancel", (_e, cx) => { this.creating = false; cx.notify(); })))
      .when(typeof this.creating === "string" && this.creating !== "starting", (e) => e.child(div().text_size(12).text_color(t.blocked).child(this.creating))) : null;
    // Its own page, like Board and Graph: nothing below it moves.
    const form = formInner ? v_flex().id("nt-page").size_full().overflow_y_scroll().items_center().px(24).py(28).child(formInner) : null;

    // Chips for an optional choice: "Auto" leaves it to Jev, or to the default by role without Jev.
    const chips = (key, opts, cur, set) => h_flex().flex_wrap().gap(4).children([[null, "Auto"], ...opts].map(([v, label]) =>
      btn(t, key + (v ?? "auto"), label, (_e, cx) => { set(v); cx.notify(); }, cur === v ? "primary" : "plain")));
    const addInner = team && this.adding ? v_flex().w_full().max_w(560).gap(12)
      .child(div().text_size(16).font_semibold().text_color(t.foreground).child("Add a member"))
      .child(div().text_size(12.5).line_height(1.5).text_color(t.dim).child("Starts a long-lived session on this team, attached to the lead: it reports to the lead, and the lead is told it joined."))
      .child(h_flex().gap(8).child(div().flex_1().child(field(t, Input.new(this.mNameIn)))).child(div().flex_1().child(field(t, Input.new(this.mRoleIn)))))
      .child(field(t, Input.new(this.mTaskIn)))
      .child(h_flex().gap(10).items_center().child(div().w(52).text_size(12).text_color(t.dim).child("Model")).child(chips("amm-", [["haiku", "Haiku"], ["sonnet", "Sonnet"], ["opus", "Opus"]], this.addModel, (v) => { this.addModel = v; })))
      .child(h_flex().gap(10).items_center().child(div().w(52).text_size(12).text_color(t.dim).child("Effort")).child(chips("ame-", [["low", "Low"], ["medium", "Medium"], ["high", "High"], ["xhigh", "Xhigh"], ["max", "Max"]], this.addEffort, (v) => { this.addEffort = v; })))
      .child(h_flex().gap(8).child(btn(t, "am-go", this.adding === "starting" ? "Starting…" : "Start member", (_e, cx) => this.addMember(cx), "primary")).child(btn(t, "am-x", "Cancel", (_e, cx) => { this.adding = false; cx.notify(); })))
      .when(typeof this.adding === "string" && this.adding !== "starting", (e) => e.child(div().text_size(12).text_color(t.blocked).child(this.adding))) : null;
    const addForm = addInner ? v_flex().id("am-page").size_full().overflow_y_scroll().items_center().px(24).py(28).child(addInner) : null;

    const main = v_flex().flex_1().min_w(280).h_full().rounded(12).border(1).border_color(t.border).bg(t.surface).overflow_hidden()
      // Starting a team: its own page, in place of everything else here.
      .when(Boolean(form), (e) => e.child(form))
      .when(Boolean(header) && !form, (e) => e.child(header))
      .when(Boolean(team) && !form && this.stopping === id, (e) => e.child(div().id("stopping").py(8).px(16).border_b(1).border_color(t.border).text_size(12.5).text_color(t.muted).child("Stopping the team, one session at a time. Work that is not committed is saved first.")))
      .when(Boolean(team) && !form && Boolean(this.errs?.[id]), (e) => e.child(h_flex().id("team-err").py(8).px(16).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).text_size(12.5).line_height(1.4).text_color(t.blocked).child(this.errs[id])).child(iconBtn(t, "team-err-x", ICON("close"), "Dismiss", (_e, cx) => { this.sayErr(id, null); cx.notify(); }, 24))))
      .when(Boolean(team && !form && !addForm && this.panel && this.panel !== "questions" && this.panel !== "perms"), (e) => e.child(this.panelView(t)))
      // Graph or Board: the team's main area switches between the two; the log stays in the right sidebar.
      .when(Boolean(team) && !form && !addForm, (e) => e.child(h_flex().py(6).px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(h_flex().p(2).gap(2).rounded(8).border(1).border_color(t.border).bg(t.background)
          .children([["graph", "Graph"], ["board", "Board" + ((this.board?.tasks || []).filter((x) => x.status !== "done" && !parentId(x)).length ? " (" + (this.board.tasks.filter((x) => x.status !== "done" && !parentId(x)).length) + ")" : "")]].map(([k, label]) =>
            div().id("tab-" + k).h(24).px(12).rounded(6).flex().items_center().text_size(12).cursor_pointer()
              .when(this.tab === k, (x) => x.bg(t.raised).font_semibold().text_color(t.foreground)).when(this.tab !== k, (x) => x.text_color(t.dim).hover((h) => h.text_color(t.foreground)))
              .on_click((_e, cx) => { this.tab = k; setS("coordTab", k); if (this.panel === "questions" || this.panel === "perms") this.panel = null; cx.notify(); }).child(label))))))
      .when(!form, (e) => e.child(div().flex_1().min_h(0).relative().child(addForm ? addForm : team && (this.panel === "questions" || this.panel === "perms") ? this.panelView(t) : team && this.tab === "board" ? this.boardView(t, ms) : team ? this.graph(t, ms) : !this.loadedOnce ? div() : v_flex().size_full().px(24).items_center().justify_center().gap(10)
        .child(svg(ICON("coord")).size(22).text_color(t.accent))
        .child(div().text_center().text_size(15).text_color(t.foreground).child("No teams yet"))
        .child(div().max_w(380).text_center().text_size(12.5).line_height(1.5).text_color(t.dim).child("A team is a lead session that plans the work and runs long-lived workers. You talk to the lead; the graph here shows who is messaging whom."))
        .when(!this.creating, (e) => e.child(div().pt(4).child(btn(t, "nt-empty", "New team", toggleForm, "primary")))))))
      .when(Boolean(team) && !selM && !form && !addForm && Boolean(this.sendErr) && this.sendErr.team === this.teamId(), (e) => e.child(div().id("lead-send-err").pt(8).px(14).text_size(12).text_color(t.blocked).child(this.sendErr.text)))
      .when(Boolean(team) && !selM && !form && !addForm, (e) => e.child(h_flex().py(8).px(12).gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().min_w(0).child(field(t, Input.new(this.msgIn))))
        .child(btn(t, "lead-send", this.sending === id ? "Sending…" : "Send", (_e, cx) => this.sendMsg(cx), "primary"))))
      // The legend is the first thing to go in a short window: the graph needs the height more.
      .when(ms.length > 0 && !form && !addForm && (this.fullH ?? 900) >= 560, (e) => e.child(div().id("graph-hint").py(8).px(16).border_t(1).border_color(t.border).text_size(11).text_color(t.dim).truncate()
        .tooltip("Click a member for its chat · click a number for those messages · thicker = more messages · teal = direct · dashed purple = via lead")
        .child("Click a member for its chat · click a number for those messages · thicker = more messages · teal = direct · dashed purple = via lead")))
      .when(Boolean(this.resumeModal), (e) => e.child(this.resumeModalView(t)));

    const fold = selM ? this.artFold(t, selM) : null;
    const chatPane = selM && this.chat && this.chatAddr === selM.address ? v_flex().when(narrow, (e) => e.flex_1().min_w(0)).when(!narrow, (e) => e.w(chatW).flex_none()).h_full().gap(6)
      .child(h_flex().py(8).pl(narrow ? 6 : 12).pr(12).gap(8).items_center().rounded(12).border(1).border_color(t.border).bg(t.surface)
        .when(narrow, (e) => e.child(iconBtn(t, "chat-back", div().text_size(16).child("←"), "Back to the team", (_e, cx) => this.select(selM.address, cx))))
        .child(dot(statusColor(t, selM.status), 8)).child(div().flex_none().text_size(14).font_semibold().text_color(t.foreground).child(selM.name))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(selM.role + " · " + selM.model + " · " + selM.effort + ({ jev: " (Jev)", you: " (set by you)", default: " (default)" }[selM.picked] ?? "")))
        .child(iconBtn(t, "fs", "⤢", "Open full screen chat", () => openConvo(selM.address)))
        .when(!narrow, (e) => e.child(iconBtn(t, "chat-x", ICON("close"), "Close chat", (_e, cx) => this.select(selM.address, cx)))))
      // T189 (A35): what was made, folded on top of the chat. The lead's is the team's (who made each, and the spec files); a member's is its own.
      .when(Boolean(fold), (e) => e.child(fold))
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
