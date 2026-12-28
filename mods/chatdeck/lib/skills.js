// The Skills window (part "skills", specs/skills-window.md): the plugins Claude Code has, with on/off, Update and Remove, and the single skills
// on this computer; a few suggestions and a search of the official list to add more. bin/skills.mjs does the work; this draws it.
import { View, div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { theme, props, closeOverlay, openOverlay } from "herdr";
import { askWord, fieldBox, btn, mono } from "./common.js";
import { say, card, frame } from "./parts.js";
import { some, comma } from "../bin/looks.mjs";

const ask = askWord("skills.mjs", 300000);
export const openSkills = () => openOverlay({ mod: "chatdeck", props: { part: "skills" }, kind: "dialog", modal: true, width: 640, height: 640 });

/** What is in a plugin, in plain words, and whether that asks for care. */
export function insideWords(x) {
  if (!x) return { text: "Couldn't read what's inside.", care: true };
  const starts = x.hooks + x.helpers, parts = [[x.skills && some(x.skills, "skill"), x.agents && some(x.agents, "agent")].filter(Boolean).join(", ") || "No skills"];
  // A connection is opened with each conversation, often by a small program: then "nothing starts by itself" would be wrong.
  if (starts || !x.servers) parts.push(starts ? some(starts, "program") + (starts === 1 ? " starts by itself" : " start by themselves") : "Nothing starts by itself");
  parts.push(x.servers ? some(x.servers, "connection") + " to other tools or services, opened with every conversation" : "No connections");
  return { text: parts.join(". ") + ".", care: Boolean(starts || x.servers) };
}
export const costWords = (p) => (!p.on ? "Off: adds nothing to your conversations." : p.inside?.tokens == null ? null : p.inside.tokens < 50 ? "Adds next to nothing until it's used." : "Adds " + (p.inside.tokens <= 2500 ? "a little" : p.inside.tokens <= 8000 ? "some" : "a lot") + " to every conversation.");
export const fromWords = (p) => ({ account: "From your Claude account", managed: "Set by your organization", project: "Only for one project" }[p.kind] ?? (p.from === "claude-plugins-official" ? "Official list" : "From " + p.from));

export class Skills extends View {
  init(_p, cx) {
    this.p = props() ?? {}; this.st = null; this.busy = null; this.msg = null; this.sure = null; this.fresh = null; this.hits = null;
    this.q = InputState.new({ placeholder: "What should it help with? For example: testing" }); this.q.on("submit", (_e, cx) => { if (cx) this.find(cx); });
    cx?.spawn(async (cx) => { await this.look(cx); });
  }
  async look(cx) { this.st = (await ask("list", null, 120000)) ?? { why: "Couldn't look. Check under Set up Chatdeck that Node.js is installed.", plugins: [], singles: [] }; cx.notify(); }
  find(cx) {
    const q = this.q.value().trim(); if (!q || this.finding) return;
    this.finding = true; this.hits = null; cx.notify();
    cx.spawn(async (cx) => { const r = await ask("search", { q }); this.hits = r?.ok ? { ...r, q } : { why: r?.why ?? "That didn't work. Try again." }; this.finding = false; cx.notify(); });
  }
  add(x, cx) {
    if (this.busy) return;
    this.busy = { id: x.id, text: "Installing, switched off…" }; this.msg = null; this.sure = null; cx.notify();
    cx.spawn(async (cx) => {
      const r = await ask("add", { id: x.id }, 900000);
      if (r?.ok) { this.fresh = x.id; this.top = (this.top ?? 0) + 1; } // a new body id: the window starts at the top again, where the new plugin is
      this.msg = r?.ok ? { text: x.name + " is installed, but still off. See what's inside, then turn it on or remove it." + (r.also.length ? " It brought along: " + r.also.join(", ") + ", off as well." : "") } : { bad: true, text: x.name + " wasn't installed. " + (r?.why ?? "That didn't work. Try again.") };
      await this.look(cx); this.busy = null; cx.notify();
    });
  }
  act(word, p, cx) {
    if (this.busy) return;
    this.busy = { id: p.id, text: { on: "Turning on…", off: "Turning off…", update: "Updating…", remove: "Removing…" }[word] }; this.msg = null; this.sure = null; cx.notify();
    cx.spawn(async (cx) => {
      const r = await ask(word, { id: p.id });
      const twin = r?.twin ? " But the copy from another place, such as your Claude account, is used now. Turn that one off too if you don't want it." : "";
      const text = !r ? "That didn't work. Try again." : !r.ok ? r.why : word === "on" ? p.name + " is on. New conversations will have it." : word === "off" ? p.name + " is off for new conversations." + twin : word === "remove" ? p.name + " is removed." + twin : r.same ? p.name + " is already the newest version." : p.name + " is updated. New conversations use the new version." + (r.more ? " Look at what's inside: this version starts more by itself, or connects to more." : "");
      if (r?.ok && this.fresh === p.id && word !== "update") this.fresh = null;
      this.msg = { bad: !r?.ok || Boolean(r.more || r.twin), text }; await this.look(cx); this.busy = null; cx.notify();
    });
  }
  render() {
    const t = theme(), st = this.st, close = () => closeOverlay(this.p.overlay), text = (s, color, size = 12.5) => say(t, s, color, size);
    const head = (s) => div().flex_none().pt(6).text_size(11.5).font_semibold().text_color(t.dim).child(s);
    const body = v_flex().id("sk-body-" + (this.top ?? 0));
    if (!st) body.child(text("Looking…"));
    else {
      if (st.night) body.child(text("A Night Shift is running, so nothing can be changed now. Its agents don't use plugins.", t.working));
      if (st.why) body.child(text(st.why, t.blocked));
      else if (!st.plugins.length) body.child(text("No plugins yet. A plugin is a package of skills: instructions Claude can follow for one kind of work."));
      else body.child(head("PLUGINS")).children([...st.plugins].sort((a, b) => (b.id === this.fresh) - (a.id === this.fresh)).map((p) => this.row(t, p, st.plugins.indexOf(p), st.night, text)));
      if (!st.why) this.more(t, body, st, text, head);
      if (st.singles.length) body.child(head("SINGLE SKILLS ON THIS COMPUTER")).children(st.singles.map((s) => v_flex().flex_none().gap(1)
        .child(h_flex().gap(8).items_center().child(div().text_size(13).text_color(t.foreground).child(s.name)).when(s.own, (e) => e.child(div().text_size(11.5).text_color(t.dim).child("Chatdeck's own"))))
        .when(Boolean(s.what), (e) => e.child(div().w_full().truncate().text_size(12).text_color(t.dim).child(s.what)))));
    }
    const top = this.msg && div().id("sk-msg").flex_none().px(18).pt(10).pb(8).child(text(this.msg.text, this.msg.bad ? t.blocked : t.done));
    return frame(t, "skills", "Skills", body, [btn(t, "sk-close", "Close", close)], { gap: 12, top, sub: "What Claude can do extra in your conversations. Changes count from the next new conversation." });
  }
  // Suggested, and the search of the official list.
  more(t, body, st, text, head) {
    const have = (x) => st.plugins.some((p) => p.id === x.id);
    const offer = (id, x) => card(t, id)
      .child(h_flex().gap(8).items_center().child(div().min_w(0).truncate().text_size(13.5).font_semibold().text_color(t.foreground).child(x.name)).child(div().flex_1())
        .child(div().flex_none().text_size(11.5).text_color(t.dim).child(x.by + (x.count ? " · " + comma(x.count) + " installs" : "")))
        .when(this.busy?.id === x.id, (e) => e.child(text(this.busy?.text ?? "", t.working))).when(have(x), (e) => e.child(text("You have it", t.dim, 12)))
        .when(!have(x) && !this.busy && !st.night, (e) => e.child(btn(t, id + "-add", "Install", (_e, cx) => this.add(x, cx)))))
      .when(Boolean(x.what), (e) => e.child(text(x.what)));
    if (st.suggested?.length) body.child(head("SUGGESTED")).children(st.suggested.map((x, i) => offer("sg-" + i, x)));
    body.child(head("SEARCH THE OFFICIAL LIST")).child(h_flex().flex_none().gap(8).items_center().child(div().flex_1().child(fieldBox(t, Input.new(this.q)))).child(btn(t, "sk-find", this.finding ? "Searching…" : "Search", (_e, cx) => this.find(cx))));
    body.child(text("Anthropic keeps this list, but most plugins on it are made by others. Being on it doesn't prove that a plugin is safe.", t.dim, 12));
    const h = this.hits; if (!h) return;
    if (h.why) body.child(text(h.why, t.blocked)); else if (!h.total) body.child(text("Nothing found for “" + h.q + "” among the " + h.of + " plugins on the list. Try one other word, in English."));
    else body.children(h.hits.map((x, i) => offer("hit-" + i, x))).when(h.total > h.hits.length, (e) => e.child(text("The first " + h.hits.length + " of " + h.total + ". Add a word to narrow it down.", t.dim, 12)));
  }
  row(t, p, i, night, text) {
    if (p.unused) return h_flex().id("sk-" + i).flex_none().gap(8).items_center().px(12).py(8).rounded(9).border(1).border_color(t.border).child(text(p.name, t.dim, 13)).child(div().flex_1().min_w(0).child(text("Not used: you have it from another place too.", t.dim, 12))).child(text(fromWords(p), t.dim, 11.5));
    const what = insideWords(p.inside), cost = costWords(p), mine = p.kind === "yours", can = !night && (mine || p.kind === "account"), busy = this.busy?.id === p.id, id = "sk-" + i;
    const toggle = div().id(id + "-on").flex_none().w(34).h(20).rounded_full().p(2).bg(p.on ? t.accent : t.border).flex().items_center().when(p.on, (e) => e.justify_end())
      .when(can, (e) => e.cursor_pointer().tooltip(p.on ? "Turn off" : "Turn on").on_click((_e, cx) => this.act(p.on ? "off" : "on", p, cx))).when(!can, (e) => e.opacity(0.45)).child(div().size(16).rounded_full().bg("#ffffff"));
    const foot = h_flex().gap(8).items_center().pt(4);
    if (busy) foot.child(text(this.busy.text, t.working));
    else if (this.fresh === p.id && !p.on && can) return this.plugin(t, p, toggle, what, cost, text, id).when(what.care, (e) => e.child(text("Programs run on your computer with the same access you have, and connections can pass on what Claude works on. Turn this on only if you trust its maker.", t.foreground)))
      .child(foot.child(btn(t, id + "-start", "Turn on", (_e, cx) => this.act("on", p, cx), "primary")).child(btn(t, id + "-drop", "Remove", (_e, cx) => this.act("remove", p, cx))));
    else if (this.sure === p.id) foot.child(div().flex_1().min_w(0).child(text("Remove " + p.name + "?" + (p.name === "frugal" ? " Chatdeck's status bar shows what it saves." : " You can install it again later."), t.foreground)))
      .child(btn(t, id + "-no", "Cancel", (_e, cx) => { this.sure = null; cx.notify(); })).child(btn(t, id + "-yes", "Remove", (_e, cx) => this.act("remove", p, cx), "amber"));
    else if (mine && can) foot.child(btn(t, id + "-up", "Update", (_e, cx) => this.act("update", p, cx))).child(btn(t, id + "-rm", "Remove", (_e, cx) => { if (this.busy) return; this.sure = p.id; cx.notify(); }));
    else return this.plugin(t, p, toggle, what, cost, text, id);
    return this.plugin(t, p, toggle, what, cost, text, id).child(foot);
  }
  plugin(t, p, toggle, what, cost, text, id) {
    return card(t, id)
      .child(h_flex().gap(8).items_center().child(div().min_w(0).truncate().text_size(13.5).font_semibold().text_color(t.foreground).child(p.name)).child(div().flex_none().font_family(mono).text_size(11).text_color(t.dim).child(/^\d/.test(p.version) ? p.version : ""))
        .child(div().flex_1()).child(div().flex_none().text_size(11.5).text_color(t.dim).child(fromWords(p))).child(toggle))
      .when(Boolean(p.inside?.what), (e) => e.child(text(p.inside?.what.length > 220 ? p.inside.what.slice(0, 217).trimEnd() + "…" : p.inside?.what ?? "")))
      .child(text(what.text, what.care ? t.blocked : t.muted))
      .when(Boolean(p.needs), (e) => e.child(text("It may need some settings first: type /plugin in a conversation.", t.dim, 12)))
      .when(p.broken, (e) => e.child(text("Claude Code reports a problem with this plugin.", t.blocked)))
      .when(Boolean(cost), (e) => e.child(div().id(id + "-cost").when(p.on && p.inside?.tokens != null, (x) => x.tooltip("About " + comma(p.inside.tokens) + " tokens in each conversation")).child(text(cost ?? "", t.dim, 12))));
  }
}
