// Notifications for the Chatdeck layout. When an agent needs you, the toast shows its
// question with the same choices the terminal offers, plus a quick reply, so you can answer
// without switching. Other notifications look like Herdr's own: click to go there.
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, closeOverlay, run, theme, agents, hc, checking, setShared, exec, appHome } from "herdr";
import { rawDialog } from "./dialog.mjs"; // a copy of chatdeck/bin/dialog.mjs (a mod cannot import from another): what the terminal shows, when the prompt below can't be read

const DOT = { error: "blocked", warning: "working", success: "done", info: "accent" };

function parseDialog(text) {
  const lines = (text || "").split("\n").map((l) => l.replace(/[│╭╮╰╯]/g, " ").replace(/\s+$/, ""));
  const isSep = (l) => /^\s*[─━]{3,}\s*$/.test(l);
  const num = (l) => /^\s*(?:[❯›]\s*)?(\d)\.\s+(.+?)\s*$/.exec(l);
  // Only the menu with the selector (❯) counts, read from the bottom of the screen: numbered text in the
  // agent's reply above it is never taken for choices.
  let sel = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (/^\s*[❯›]\s*\S/.test(lines[i]) && !/^\s*[❯›]\s*$/.test(lines[i])) { sel = i; break; }
  if (sel < 0) return null;
  const opts = [];
  let first = sel;
  const m0 = num(lines[sel]);
  if (m0) {
    // The numbered block around the selector: consecutive numbers, allowing descriptions and separators between them.
    const found = new Map([[sel, m0]]);
    let want = Number(m0[1]) - 1, gap = 0;
    for (let i = sel - 1; i >= 0 && want >= 1 && gap <= 3; i--) { const m = num(lines[i]); if (m && Number(m[1]) === want) { found.set(i, m); want--; gap = 0; first = i; } else if (m) break; else gap++; }
    want = Number(m0[1]) + 1; gap = 0;
    for (let i = sel + 1; i < lines.length && gap <= 3; i++) { const m = num(lines[i]); if (m && Number(m[1]) === want) { found.set(i, m); want++; gap = 0; } else if (m) break; else if (/^(Enter to|Esc to)/.test(lines[i].trim())) break; else gap++; }
    [...found.keys()].sort((a, b) => a - b).forEach((i) => { const m = found.get(i); opts.push({ key: m[1], label: m[2].trim(), selected: i === sel }); });
  } else {
    // A plain list (one line marked ❯, its neighbours indented the same): answer by moving the marker.
    const indent = lines[sel].search(/[❯›]/);
    const same = (l) => l.trim() && !isSep(l) && l.search(/\S/) >= indent && l.search(/\S/) <= indent + 2;
    let a = sel, b = sel;
    while (a > 0 && same(lines[a - 1])) a--;
    while (b < lines.length - 1 && same(lines[b + 1])) b++;
    first = a;
    for (let i = a; i <= b; i++) opts.push({ key: null, steps: i - sel, label: lines[i].replace(/^\s*[❯›]?\s*/, "").trim(), selected: i === sel });
  }
  if (opts.length < 2) return null;
  const before = lines.slice(Math.max(0, first - 12), first).map((l) => l.trim().replace(/^[☐☒✔✓□■●◯○•·]\s*/, ""))
    .filter((l) => l && !isSep(l) && !/^(Enter to|Esc to|Tab to|←|→)/.test(l) && !/^[✻✽✶✳✢*·⏺◐◓◑◒]?\s*(Working|Thinking|Brewing|Churning|Crunching|Pondering)\b/i.test(l) && !/\(\d+s\b|· \d+s/.test(l));
  const q = [...before].reverse().find((l) => /\?\s*$/.test(l));
  return { question: q ?? before.slice(-2).join(" "), options: opts.slice(0, 6) };
}

export default class ChatdeckToast extends View {
  init(_p, cx) {
    this.p = props() ?? {};
    this.addr = this.p.action?.args?.terminal ?? null;
    this.dialog = null;
    this.done = null;
    this.reply = InputState.new({ placeholder: "Quick reply…" });
    this.reply.on("submit", (_e, cx) => this.sendReply(cx));
    if (checking() || !this.addr) return;
    // The toast can open a moment before the question is drawn: look a few times.
    if (!/needs you/i.test(this.p.title ?? "")) return;
    cx.spawn(async (cx) => {
      let text = "";
      for (let i = 0; i < 6 && !this.dialog; i++) {
        try { text = (await hc(["read", this.addr, "--lines", "0"])).stdout; this.dialog = parseDialog(text); } catch {}
        if (!this.dialog) await cx.sleep(400);
      }
      if (!this.dialog) {
        this.dialog = rawDialog(text); // never just the title: show the terminal's own text
        // and note it for fixing (the log is chatdeck-data/logs/unhandled.jsonl, read with "team unhandled")
        try { exec("node", [appHome().replace(/\\/g, "/") + "/mods/chatdeck/bin/team.mjs", "unhandled", "add", "toast-dialog-unreadable", this.dialog ? String(this.dialog.question).slice(0, 120) : "(empty screen)", JSON.stringify({ lines: text.split("\n").length })]).catch(() => {}); } catch {}
      }
      cx.notify();
    });
  }
  close() { closeOverlay(this.p.overlay); }
  answer(o, cx) {
    const n = Math.abs(o.steps || 0), k = (o.steps || 0) < 0 ? "up" : "down";
    cx.spawn(async () => { if (o.key) await hc(["keys", this.addr, o.key]); else { if (n) await hc(["keys", this.addr, ...Array(n).fill(k)]); await hc(["keys", this.addr, "enter"]); } });
    this.done = o.label; cx.notify();
  }
  sendReply(cx) {
    const text = this.reply.value().trim();
    if (!text) return;
    cx.spawn(async (cx) => { if (this.dialog && !this.dialog.raw) { await hc(["keys", this.addr, "esc"]); await cx.sleep(400); } let r = null; try { r = await hc(["send", this.addr, text]); } catch {} this.done = r && r.code === 0 ? "Reply sent." : "Couldn't send the reply: open the chat to answer."; cx.notify(); });
  }
  render(cx) {
    const t = theme();
    const p = this.p;
    // Going to an agent also leaves Coordination (focusing the agent that was already current changes nothing there otherwise).
    const go = () => {
      if (p.action?.name) run(p.action.name, p.action.args ?? {});
      if (this.addr && agents().some((a) => a.address === this.addr)) { setShared("chatdeck.cur", this.addr); setShared("chatdeck.mode", "convo"); run("layout.select", { stack: "main", child: "convo" }); }
      this.close();
    };
    const head = h_flex().gap(10).items_center()
      .child(p.icon ? image(p.icon).w(18).h(18).flex_none() : div().size(8).rounded(4).flex_none().bg(t[DOT[p.level] ?? "accent"]))
      .child(v_flex().flex_1().min_w(0).child(div().truncate().font_semibold().text_size(13).text_color(t.foreground).child(p.title ?? ""))
        .when(Boolean(p.body), (e) => e.child(div().truncate().text_size(12).text_color(t.muted).child(String(p.body).split("\n")[0]))))
      .child(div().id("tx").size(22).flex().items_center().justify_center().rounded(5).text_color(t.dim).cursor_pointer().hover((h) => h.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); this.close(); }).child("✕"));
    if (!this.dialog && !this.done) return v_flex().id("toast").size_full().px(16).py(12).gap(6).justify_center().bg(t.popover).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(go).child(head);
    return v_flex().id("toast").w_full().px(16).py(12).gap(10).bg(t.popover).child(head)
      .when(Boolean(this.done), (e) => e.child(div().text_size(12.5).text_color(t.done).child(this.done)))
      .when(!this.done && Boolean(this.dialog), (e) => e
        .when(Boolean(this.dialog.question), (x) => x.child(div().text_size(12.5).line_height(1.4).text_color(t.foreground).child(this.dialog.question)))
        .when(Boolean(this.dialog.raw), (x) => x.child(v_flex().max_h(150).overflow_y_scroll().py(6).px(8).rounded(7).border(1).border_color(t.border).bg(t.background).font_family("JetBrains Mono").text_size(11.5).line_height(1.45).text_color(t.muted)
          .children(String(this.dialog.context).split("\n").map((l) => div().min_h(16).child(l || " ")))))
        .child(h_flex().flex_wrap().gap(6).children(this.dialog.options.slice(0, 4).map((o, i) => div().id("o" + (o.key ?? "s" + o.steps)).h(28).px(11).rounded(7).flex().items_center().text_size(12).cursor_pointer()
          .when(i === 0, (y) => y.bg(t.blocked).text_color("#1a1205").font_semibold()).when(i > 0, (y) => y.border(1).border_color(t.border).text_color(t.foreground).hover((h) => h.bg(t.hover)))
          .on_click((_e, cx) => this.answer(o, cx)).child(o.label.length > 34 ? o.label.slice(0, 33) + "…" : o.label)))
          .child(div().id("open").h(28).px(11).rounded(7).border(1).border_color(t.border).flex().items_center().text_size(12).text_color(t.foreground).cursor_pointer().on_click(go).child("Open chat")))
        .child(h_flex().gap(8).items_center().py(4).px(8).rounded(9).border(1).border_color(t.border).bg(t.background).child(div().flex_1().text_size(12.5).child(Input.new(this.reply)))));
  }
}
