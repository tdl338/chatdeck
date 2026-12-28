// Popups from the status bar: details and actions for one piece of it.
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, props, closeOverlay, exec, run, spaces, agents, checking, terminals, hc } from "herdr";
import { S, send, kv, btn, effortName, fmtTokens, BIN, CLAUDE, mono, span, openPath } from "./common.js";
import { loadStatus } from "./status.js";

const LEVELS = ["low", "medium", "high", "xhigh", "max"];
const MODELS = [["fable", "Fable", "most capable"], ["opus", "Opus", "strong, a step below Fable"], ["sonnet", "Sonnet", "faster"], ["haiku", "Haiku", "fastest, cheapest"]];

export class Pop extends View {
  init(_p, cx) {
    this.p = props() ?? {};
    this.data = null;
    this.savings = null;
    this.git = null;
    this.done = null;
    if (checking()) return;
    cx.spawn(async (cx) => {
      this.data = await loadStatus(this.p.addr, cx);
      cx.notify();
      const sid = this.data?.b?.session_id;
      if (this.p.kind === "frugal") {
        try { this.savings = JSON.parse((await exec("node", [BIN() + "/frugal-week.mjs", sid || ""])).stdout); } catch {}
      }
      if (this.p.kind === "branch") {
        const a = agents().find((x) => x.address === this.p.addr);
        const sp = spaces().find((s) => s.id === a?.space);
        const cwd = this.data?.b?.workspace?.current_dir || sp?.folder;
        try {
          const ahead = await exec("git", ["rev-list", "--count", "@{u}..HEAD"], { cwd, on: sp?.machine });
          const dirty = await exec("git", ["status", "--porcelain"], { cwd, on: sp?.machine });
          this.git = { ahead: ahead.code === 0 ? ahead.stdout.trim() : "no upstream", dirty: dirty.stdout.split("\n").filter(Boolean).length, cwd };
        } catch { this.git = { ahead: "?", dirty: "?", cwd }; }
      }
      cx.notify();
    });
  }
  close() { closeOverlay(this.p.overlay); }
  act(text, msg, cx) {
    if (this.done === "Sending…") return; // a double click sends once
    this.done = "Sending…"; cx.notify();
    cx.spawn(async (cx) => { const r = await send(this.p.addr, text); this.done = r.ok ? msg : r.blocked ? "The agent is waiting on a question: answer it first." : "Not sent: " + r.why; cx.notify(); });
  }
  // bin/setmodel.mjs sends /model, answers Claude Code's "Switch model?" prompt and updates a team member's
  // model label. It runs on its own, so a busy agent still switches after this popup closes.
  changeModel(alias, name, cx) {
    const a = this.p.addr;
    if (!a) return;
    const helper = ("model-" + a).replace(/[^a-z0-9_-]/gi, "-").slice(0, 32);
    // A switch still waiting on a busy agent holds the helper's name: end it first, so the latest choice wins.
    hc(["kill", helper]).catch(() => {}).then(() => hc(["run", "--bg", "--name", helper, "--no-parent", "--outlive-parent", "--no-notify", "--json", "--", "node", BIN() + "/setmodel.mjs", a, alias]))
      .then((r) => { if (r.code !== 0) { this.done = "Couldn't switch: " + String(r.stderr || r.stdout).trim().split("\n")[0].slice(0, 120); cx.notify(); } })
      .catch(() => {});
    this.done = "Switching to " + name + ". If the agent is busy it switches when the turn ends.";
    cx.notify();
  }
  // Claude Code's /effort runs even mid-turn. A team member's label follows, so Coordination shows the new level.
  changeEffort(level, cx) {
    const a = this.p.addr;
    this.done = "Setting effort to " + effortName(level) + "…"; cx.notify();
    cx.spawn(async (cx) => {
      const r = await send(a, "/effort " + level);
      if (r.ok) {
        if (terminals().some((x) => x.address === a && x.labels?.["chatdeck.effort"])) await hc(["label", a, "chatdeck.effort=" + level]).catch(() => {});
        this.setEffort = level; this.done = "Effort set to " + effortName(level) + ".";
      } else this.done = r.blocked ? "The agent is waiting on a question: answer it, then set the effort." : "Couldn't set the effort: " + r.why;
      cx.notify();
    });
  }

  render(cx) {
    const t = theme();
    const k = this.p.kind;
    const b = this.data?.b, f = this.data?.f;
    const st = f?.stats || {}, v = f?.verdict || {};
    const head = (title, sub) => v_flex().gap(2).child(div().text_size(14).font_semibold().text_color(t.foreground).child(title)).when(Boolean(sub), (e) => e.child(div().text_size(11.5).text_color(t.dim).child(sub)));
    const hr = () => div().h(1).bg(t.border);
    const note = (s) => div().text_size(11.5).line_height(1.45).text_color(t.dim).child(s);
    const sec = (s, c) => div().text_size(11).text_color(c ?? t.dim).child(s.toUpperCase());
    const meter = (label, pct, sub) => v_flex().gap(6)
      .child(h_flex().justify_between().text_size(12.5).child(div().text_color(t.foreground).child(label)).child(div().font_family(mono).text_size(12).text_color(t.foreground).child(Math.round(pct) + "%")))
      .child(div().h(6).rounded(3).bg(t.raised).overflow_hidden().child(div().h_full().w(Math.round(3.1 * Math.min(100, pct))).bg(pct > 80 ? t.blocked : t.working)))
      .when(Boolean(sub), (e) => e.child(div().text_size(11.5).text_color(t.dim).child(sub)));
    const when = (sec) => { if (!sec) return ""; const d = new Date(sec * 1000); const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]; const today = new Date().toDateString() === d.toDateString(); let h = d.getHours(); const m = String(d.getMinutes()).padStart(2, "0"); const ap = h >= 12 ? "PM" : "AM"; h = h % 12 || 12; return (today ? "today" : day) + " at " + h + ":" + m + " " + ap + " (in " + span((d - Date.now()) / 60000) + ")"; };
    const body = [];
    if (!this.data) body.push(div().text_size(12.5).text_color(t.dim).child("Loading…"));
    else if (k === "frugal") {
      body.push(head("Frugal", f?.off ? "paused for this session" : "this session"));
      // Frugal's own status text is terse ("effort low (0.00, conf 1.00)"): say the same thing in words.
      const line = !f ? "No Frugal status for this session yet" : f.off ? "Paused for this session"
        : [v.effort ? effortName(v.effort) + " effort" : "Default effort", v.score != null ? "score " + Number(v.score).toFixed(2) : null, v.score != null ? "confidence " + Number(v.confidence ?? 0).toFixed(2) : null,
          st.trimmed ? st.trimmed + (st.trimmed === 1 ? " output trimmed" : " outputs trimmed") : null, st.agentsRouted ? st.agentsRouted + (st.agentsRouted === 1 ? " agent routed" : " agents routed") : null].filter(Boolean).join(" · ");
      body.push(div().p(10).rounded(8).bg(t.background).font_family(mono).text_size(12).line_height(1.5).text_color("#5eead4").child(line));
      body.push(v_flex().gap(6).child(kv(t, "Prompts judged by Jev", st.judged ?? 0)).child(kv(t, "Effort changed", (st.applied ?? 0) + " turns")).child(kv(t, "Fell back to default", (st.fallbacks ?? 0) + " (" + (st.timeouts ?? 0) + " timeouts)")).child(kv(t, "Jev cost", "≈ $" + (f?.jevCostUsd ?? 0).toFixed(6))).child(kv(t, "Raised after a correction", st.escalations ?? 0)));
      if (this.savings) {
        const box = (label, s) => v_flex().flex_1().gap(2).p(10).rounded(8).bg(t.background).child(div().text_size(11).text_color(t.dim).child(label)).child(div().font_family(mono).text_size(15).font_semibold().text_color(t.foreground).child("≈ " + fmtTokens(s.saved) + " tokens")).child(div().text_size(11).text_color("#5eead4").child("−" + s.pct + "% vs always high"));
        body.push(hr(), sec("Saved by Frugal", "#5eead4"), h_flex().gap(8).child(box("This session", this.savings.session)).child(box("This week", this.savings.week)), note("An estimate of output not written because turns ran at lower effort: " + this.savings.basis + "."));
      }
      body.push(h_flex().gap(8).child(btn(t, "pause", f?.off ? "Resume Frugal" : "Pause Frugal", (_e, cx) => this.act(f?.off ? "/frugal on" : "/frugal off", "Sent to the agent.", cx))).child(btn(t, "stats", "Full stats", (_e, cx) => this.act("/frugal stats", "Sent: the stats appear in the chat.", cx))));
    } else if (k === "effort" && !f) {
      // No Frugal here: just the session's level, and a way to change it.
      const cur = this.setEffort ?? b?.effort?.level;
      body.push(head("Effort", "this session"));
      body.push(div().text_size(22).font_semibold().text_color(t.foreground).child(cur ? effortName(cur) : "Default"));
      body.push(hr(), sec("Session effort"), h_flex().gap(4).children(LEVELS.map((l) => btn(t, "ef-" + l, effortName(l), (_e, cx) => this.changeEffort(l, cx), l === cur ? "primary" : "plain"))),
        note("Sends /effort to the agent. Every turn uses this level."));
    } else if (k === "effort") {
      body.push(head("Effort", "this turn"));
      body.push(h_flex().gap(10).items_end().child(div().text_size(22).font_semibold().text_color(t.foreground).child(effortName(v.effort))).when(v.score != null, (e) => e.child(div().font_family(mono).text_size(12).text_color(t.muted).child("score " + v.score.toFixed(2) + " · conf " + (v.confidence ?? 0).toFixed(2)))));
      body.push(v_flex().gap(6).child(kv(t, "Set by", { jev: "Jev (judged)", judged: "Jev (judged)", user: "You asked for it", inherited: "Kept from your last prompt", escalated: "Raised after a correction", default: "Default" + (v.note ? " (" + v.note + ")" : "") }[v.source] ?? v.source ?? "Default")).child(kv(t, "Untyped turns capped", st.untypedTurns ?? 0)));
      body.push(hr(), sec("Turns by effort"));
      for (const l of LEVELS) { const x = st.byEffort?.[l]; if (x) body.push(kv(t, effortName(l), x.turns + " turns · " + fmtTokens(x.outputTokens) + " out")); }
      // The session's own level: what a turn runs at when Frugal leaves it alone (Jev unsure, commands, Frugal paused).
      const cur = this.setEffort ?? b?.effort?.level;
      body.push(hr(), sec("Session effort"), h_flex().gap(4).children(LEVELS.map((l) => btn(t, "ef-" + l, effortName(l), (_e, cx) => this.changeEffort(l, cx), l === cur ? "primary" : "plain"))),
        note("Sends /effort to the agent. Frugal still sets each turn when Jev is sure; every other turn uses this."));
    } else if (k === "fagents") {
      body.push(head("Agents routed", "this session"), kv(t, "Subagents routed", st.agentsRouted ?? 0));
      for (const [m, n] of Object.entries(st.routedTo ?? {})) body.push(kv(t, "To " + m, n));
      const ae = Object.entries(st.agentEffort ?? {});
      if (ae.length) { body.push(hr(), sec("Effort set for subagents")); for (const [l, n] of ae) body.push(kv(t, effortName(l), n)); }
      if (st.lastRoutes?.length) { body.push(hr(), sec("Last routed")); body.push(v_flex().gap(4).children(st.lastRoutes.slice(-5).map((r) => div().font_family(mono).text_size(11.5).text_color(t.muted).child(r.type + ' "' + r.task + '" → ' + r.model)))); }
    } else if (k === "outputs") {
      body.push(head("Outputs trimmed", "this session"), kv(t, "Tool outputs trimmed", st.trimmed ?? 0), kv(t, "Characters kept out of context", (st.trimmedChars ?? 0).toLocaleString()));
      body.push(note("Full copies are saved in ~/.claude/frugal/output/" + (b?.session_id ?? "<session>") + "/."));
      body.push(h_flex().child(btn(t, "open-out", "Open saved outputs", () => { openPath(CLAUDE() + "/frugal/output/" + (b?.session_id ?? "")); this.close(); })));
    } else if (k === "model") {
      const cur = (b?.model?.id || "").toLowerCase();
      body.push(head("Model", "for this conversation"));
      body.push(v_flex().gap(2).children(MODELS.map(([alias, name, sub]) => {
        const on = cur.includes(alias);
        return h_flex().id("m-" + alias).h(34).px(10).gap(10).items_center().rounded(7).cursor_pointer().when(on, (e) => e.bg(t.raised)).hover((h) => h.bg(t.hover))
          .on_click((_e, cx) => this.changeModel(alias, name, cx))
          .child(div().w(14).text_color(t.accent).child(on ? "✓" : "")).child(div().flex_1().text_size(13).text_color(t.foreground).child(name)).child(div().text_size(11.5).text_color(t.dim).child(sub));
      })));
      body.push(hr(), note("Switching sends /model to the agent and confirms Claude Code's prompt. Your default for new sessions stays as it is."));
    } else if (k === "context" || k === "compact") {
      const cw = b?.context_window || {};
      const used = cw.used_percentage ?? 0, size = cw.context_window_size;
      body.push(head("Context window", (b?.model?.display_name ?? "") + (size ? " · " + fmtTokens(size) : "")));
      body.push(meter("Used", used, size ? fmtTokens(Math.round((used / 100) * size)) + " of " + fmtTokens(size) + " tokens" : ""));
      body.push(kv(t, "Compactions this session", S("compactions", {})[this.p.addr] ?? 0));
      body.push(h_flex().child(btn(t, "compact", "Compact now", (_e, cx) => this.act("/compact", "Sent /compact.", cx), "primary")));
      body.push(note("Compacting summarizes the conversation to free up context."));
    } else if (k === "branch") {
      const a = agents().find((x) => x.address === this.p.addr);
      const sp = spaces().find((s) => s.id === a?.space);
      const name = sp?.branch || b?.workspace?.git_branch; // a team member has no space: its session knows the branch, as in the bar
      body.push(head(name ?? "branch", this.git?.cwd ?? sp?.folder));
      if (this.git) body.push(kv(t, "Ahead of upstream", this.git.ahead), kv(t, "Uncommitted files", this.git.dirty));
      body.push(h_flex().gap(8).child(btn(t, "copyb", "Copy name", (_e, cx) => { if (name) cx.write_to_clipboard(name); this.done = name ? "Copied." : "No branch is known here."; cx.notify(); })).child(btn(t, "changes", "Open Changes", () => { run("pane.split", { direction: "right", mod: "changes" }); this.close(); })));
    } else if (k === "session" || k === "weekly") {
      const rl = b?.rate_limits || {};
      body.push(head("Usage limits", "your plan"));
      if (rl.five_hour) body.push(meter("5-hour window", rl.five_hour.used_percentage ?? 0, rl.five_hour.resets_at ? "Resets " + when(rl.five_hour.resets_at) : ""));
      if (rl.seven_day) body.push(meter("Week", rl.seven_day.used_percentage ?? 0, rl.seven_day.resets_at ? "Resets " + when(rl.seven_day.resets_at) : ""));
      body.push(note("From Claude Code's rate_limits data. It shows after the first reply in a session."));
    }
    if (this.done) body.push(div().text_size(12).text_color(t.done).child(this.done));
    return v_flex().id("pop").size_full().p(14).gap(12).bg(t.popover ?? t.surface).overflow_y_scroll().children(body);
  }
}
