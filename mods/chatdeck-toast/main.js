// Notifications for the Chatdeck layout. When an agent needs you, the toast shows its
// question with the same choices the terminal offers, plus a quick reply, so you can answer
// without switching. Other notifications look like Herdr's own: click to go there.
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, closeOverlay, run, theme, agents, terminals, hc, checking, setShared, exec, appHome, layout } from "herdr";
import { rawDialog, looksLikeDialog, parseDialog, optionNow } from "./dialog.mjs"; // a copy of chatdeck/bin/dialog.mjs (a mod cannot import from another): what the terminal shows, when the prompt below can't be read

const findNode = (n, id) => { if (n?.id === id) return n; for (const c of n?.children ?? []) { const f = findNode(c, id); if (f) return f; } return null; };
const DOT = { error: "blocked", warning: "working", success: "done", info: "accent" };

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
        try { if (looksLikeDialog(text)) exec("node", [appHome().replace(/\\/g, "/") + "/mods/chatdeck/bin/team.mjs", "unhandled", "add", "toast-dialog-unreadable", this.dialog ? String(this.dialog.question).slice(0, 120) : "(empty screen)", JSON.stringify({ lines: text.split("\n").length })]).catch(() => {}); } catch {}
      }
      cx.notify();
    });
  }
  close() { closeOverlay(this.p.overlay); }
  async screenNow() { try { return (await hc(["read", this.addr, "--lines", "0"])).stdout || ""; } catch { return ""; } }
  answer(picked, cx) {
    if (this.busy) return; this.busy = true; this.err = null;
    cx.spawn(async (cx) => {
      // The toast may have been up for a while: the answer is for the question it shows, not for one that came after it.
      const o = optionNow(this.dialog, picked, await this.screenNow());
      if (!o) { this.busy = false; this.done = "Not answered: the agent asks something else now. Open the chat."; cx.notify(); return; }
      const n = Math.abs(o.steps || 0), k = (o.steps || 0) < 0 ? "up" : "down";
      const press = async (...x) => { try { return (await hc(["keys", this.addr, ...x]))?.code === 0; } catch { return false; } };
      const ok = o.key ? await press(o.key) : (!n || (await press(...Array(n).fill(k)))) && (await press("enter"));
      this.busy = false;
      if (ok) this.done = o.label; else this.err = "Not answered: the terminal didn't take the key. Try again, or open the chat."; // the buttons stay
      cx.notify();
    });
  }
  sendReply(cx) {
    const text = this.reply.value().trim();
    if (!text || this.busy) return; this.busy = true; this.err = null;
    cx.spawn(async (cx) => {
      let r = null;
      try {
        // Esc only for the prompt this toast shows: one that came after it is not dismissed unseen.
        const now = this.dialog && !this.dialog.raw ? parseDialog(await this.screenNow()) : null;
        if (now && !optionNow(this.dialog, this.dialog.options[0], await this.screenNow())) { this.busy = false; this.err = "Not sent: the agent asks something else now. Open the chat."; cx.notify(); return; }
        if (now) { await hc(["keys", this.addr, "esc"]); await cx.sleep(400); }
        r = await hc(["send", this.addr, text]);
      } catch {}
      this.busy = false;
      if (r && r.code === 0) this.done = "Reply sent."; else this.err = "Couldn't send the reply: try again, or open the chat to answer."; // the text stays in the box
      cx.notify();
    });
  }
  render(cx) {
    const t = theme();
    const p = this.p;
    // Going to an agent also leaves Coordination (focusing the agent that was already current changes nothing there otherwise).
    const go = () => {
      if (p.action?.name) run(p.action.name, p.action.args ?? {});
      if (this.addr && (agents().some((a) => a.address === this.addr) || (terminals() ?? []).some((x) => x.address === this.addr && x.state === "live" && x.labels?.team))) { // a team member has no tab, so it is among the terminals only
        setShared("chatdeck.cur", this.addr); setShared("chatdeck.mode", "convo"); if (["hub", "dash"].includes(findNode(layout(), "right")?.active)) run("layout.select", { stack: "right", child: "work" }); run("layout.select", { stack: "main", child: "convo" }); }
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
        .child(h_flex().gap(8).items_center().py(4).px(8).rounded(9).border(1).border_color(t.border).bg(t.background).child(div().flex_1().text_size(12.5).child(Input.new(this.reply))))
        .when(Boolean(this.err), (x) => x.child(div().text_size(12).text_color(t.blocked).child(this.err))));
  }
}
