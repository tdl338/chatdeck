// The quick start (part "setup"): one screen, written for the system Chatdeck runs on (bin/systems.mjs), with links to the guide for the others.
// It lists what Chatdeck needs, each with a check mark or a cross and how to get it; Start connects the keys and the status bar and opens a first conversation. Everything else (Night Shift, Skills,
// Reports) explains itself when it is opened. bin/setup.mjs makes the changes. It opens by itself once, when something is missing; a row at
// the bottom of the sidebar stays until that is done ("setupLeft"). It is in the palette too.
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, props, closeOverlay, openOverlay, run, spaces, pickFolder, checking, window as win } from "herdr";
import { askNode, S, setS, btn, mono } from "./common.js";
import { say, mark, frame, copyText } from "./parts.js";
import { SYSTEMS, systemOf, installLine, guideFor } from "../bin/systems.mjs";

let openId = null; // one at a time: opening it again replaces it
export const openSetup = () => { if (openId != null) closeOverlay(openId); openId = openOverlay({ mod: "chatdeck", props: { part: "setup" }, kind: "popup", at: "top", offset: 40, width: 540, height: 520 }); };
export const askSetup = (args) => askNode("setup.mjs", args);

// What still needs doing, from setup.mjs status (null: node didn't run). A status line of your own is a choice, not something open.
const oldNode = (s) => Boolean(s?.node) && parseInt(s.node, 10) < 18;
const keysOpen = (s) => Boolean(s?.keys?.missing?.length);
export const need = {
  check: (s) => !s || !s.claude || oldNode(s),
  connect: (s) => Boolean(s && (keysOpen(s) || s.keys?.error || ["none", "error"].includes(s.bar))),
};
const isOpen = (s) => need.check(s) || need.connect(s) || !s.git;
/** The list in the window: [{ id, name, ok, optional, note, get: the page it can also come from }]. ok null: not known without Node.js. PURE. */
export function checklist(s) {
  const none = "Checked once Node.js is there.", keys = s?.keys;
  return [
    { id: "node", name: "Node.js", ok: Boolean(s) && !oldNode(s), note: !s ? "Not found." : oldNode(s) ? s.node + " is too old. Chatdeck needs 18 or newer." : "Installed (" + s.node + ").", get: "nodejs.org" },
    { id: "git", name: "Git", ok: s ? Boolean(s.git) : null, note: !s ? none : s.git ? "Installed" + (s.git === true ? "." : " (" + s.git + ").") : "Not found. Night Shift and updates need it.", get: "git-scm.com" },
    { id: "claude", name: "Claude Code", ok: s ? Boolean(s.claude) : null, note: !s ? none : s.claude ? "Installed" + (s.claude === true ? "." : " (" + s.claude + ").") : "Not found.", get: "code.claude.com" },
    { id: "keys", name: "Keys", ok: s ? !keysOpen(s) && !keys?.error : null, note: !s ? none : keys?.error ? "keys.json " + keys.error + "." : keysOpen(s) ? "Not added yet. Start adds them." : "Added." },
    { id: "bar", name: "Status bar", ok: s ? s.bar === "on" || (s.bar === "other" ? null : false) : null, note: !s ? none : s.bar === "on" ? "Connected." : s.bar === "other" ? "You have your own, and it stays." : s.bar === "error" ? "Claude Code's settings.json " + s.error + "." : "Not connected yet. Start connects it." },
  ];
}
// Once per computer, and only when something is open. Seen is written first, so closing it is an answer.
export async function offerSetup() {
  if (checking() || S("setupSeen", false)) return;
  const s = await askSetup(["status"]);
  if (S("setupSeen", false)) return;
  setS("setupSeen", true); setS("setupLeft", isOpen(s));
  if (isOpen(s)) openSetup();
}

export class Setup extends View {
  init(_p, cx) {
    this.p = props() ?? {};
    this.st = undefined; this.busy = true; this.msg = null; this.tried = false;
    if (!checking()) setS("setupSeen", true);
    cx?.spawn(async (cx) => { await this.check(); cx.notify(); });
  }
  async check() { this.busy = true; this.st = await askSetup(["status"]); this.busy = false; if (!isOpen(this.st)) setS("setupLeft", false); }
  again(cx) { this.busy = true; this.msg = null; cx.notify(); cx.spawn(async (cx) => { await this.check(); cx.notify(); }); }
  // One change, then a fresh look at what's there, so what it says is always what's in the files.
  async change(args) {
    this.busy = true; const r = await askSetup(args); await this.check();
    this.msg = !r ? "That didn't work. Nothing was changed." : r.ok ? null : "Not done: " + r.error + ".";
    return Boolean(r?.ok);
  }
  /** Connects what isn't yet, then opens Claude Code. What can't be connected is said once; the next press starts without it. */
  start(cx) {
    if (this.busy) return;
    cx.spawn(async (cx) => {
      if (need.connect(this.st) && !this.tried) { this.busy = true; cx.notify(); const ok = await this.change(["connect"]); cx.notify(); if (!ok) { this.tried = true; return; } }
      if (!spaces().length) {
        const folder = await pickFolder({ prompt: "Choose a project folder" }).catch(() => null);
        if (!folder) return;
        await run("space.new", { folder });
        await cx.sleep(300);
      }
      const sp = spaces().find((s) => s.active) ?? spaces()[0];
      setS("setupLeft", false);
      await run("tab.new", { ...(sp ? { space: sp.id } : {}), argv: ["claude"], focus: true });
      closeOverlay(this.p.overlay);
    });
  }
  render() {
    const t = theme(), s = this.st, os = systemOf(s?.system ?? win()?.platform), sys = SYSTEMS[os], text = (x) => say(t, x), body = v_flex().id("su-body");
    const code = (x) => div().w_full().min_w(0).px(10).py(8).rounded(7).border(1).border_color(t.border).font_family(mono).text_size(12).text_color(t.foreground).child(x);
    // A command to paste, with its Copy button, or the page to get it from.
    const get = (what, page) => { const id = "su-copy-" + what, line = installLine(os, what); return !line ? text("Get it from " + page + ".") : v_flex().gap(6).child(text("Paste this in " + sys.where + ":")).child(h_flex().gap(8).items_center().child(div().flex_1().min_w(0).child(code(line))).child(copyText(t, this, id, line))); };
    const missing = !this.busy && need.check(s);
    let main = null;
    if (this.busy) body.child(text(s === undefined ? "Looking at what's installed…" : "Working…"));
    else {
      const rows = checklist(s);
      for (const r of rows) { body.child(mark(t, r.ok === true, r.name, r.note, r.ok === null)); if (r.ok === false && r.get) body.child(get(r.id, r.get)); }
      if (rows.some((r) => r.ok === false && r.get)) body.child(text("After installing, close Herdr and open it again."));
      if (missing) main = btn(t, "su-again", "Check again", (_e, cx) => this.again(cx), "primary");
      else {
        if (need.connect(s) && !this.tried) body.child(text("Start adds Chatdeck's keys and status bar to your settings and keeps a copy of each file it changes. " + (spaces().length ? "Then it opens Claude Code in the space you're in." : "Then you pick a project folder, and Claude Code opens in it.")));
        else body.child(text(spaces().length ? "Start opens Claude Code in the space you're in." : "Press Start and pick a project folder. Claude Code opens in it."));
        if (s.bar === "other") body.child(text("To see usage limits at the bottom of Chatdeck, replace your status line:")).child(code(s.command)).child(h_flex().child(btn(t, "su-replace", "Replace it", (_e, cx) => { cx.spawn(async (cx) => { const done = this.change(["bar", "--replace"]); cx.notify(); await done; cx.notify(); }); })));
        body.child(text("If the chat stays empty, choose Terminal at the top right: Claude Code may be asking whether you trust the folder."))
          .child(text("Night Shift, Skills and Reports are in the sidebar for when you want them."));
        main = btn(t, "su-start", this.tried ? "Start anyway" : "Start", (_e, cx) => this.start(cx), "primary");
      }
    }
    if (this.msg) body.child(text(this.msg));
    const link = (id) => div().id("su-guide-" + id).flex_none().text_size(12).text_color(t.accent).cursor_pointer().tooltip("Opens the guide for " + SYSTEMS[id].name + " in your browser.").on_click((_e, cx) => cx.open_url(guideFor(id))).child(SYSTEMS[id].name);
    body.child(h_flex().gap(8).items_center().child(div().text_size(12).text_color(t.dim).child("Set up for " + sys.name + ". Guides for other systems:")).children(Object.keys(SYSTEMS).filter((id) => id !== os).map(link)));
    return frame(t, "setup", "Set up Chatdeck", body, [btn(t, "su-close", "Close", () => closeOverlay(this.p.overlay)), ...(main ? [main] : [])]);
  }
}
