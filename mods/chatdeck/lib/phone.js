// The Phone page window (part "phone", specs/phone-page.md): switches the page on with a PIN, shows its address and code, and says why it doesn't
// work. bin/phonedesk.mjs does what the buttons ask; lib/phonenow.js starts the page itself. Nothing here can be reached from the phone.
import { div, View } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { theme, props, closeOverlay, openOverlay } from "herdr";
import { askNode, btn, ago, mono, fieldBox } from "./common.js";
import { say, small, heading, chip, mark, frame, copyText } from "./parts.js";
import { tellPhone } from "./phonenow.js";
import { RULES, LEVELS, LEVEL_NAMES } from "../bin/phonerules.mjs";

export const openPhone = () => openOverlay({ mod: "chatdeck", props: { part: "phone" }, kind: "dialog", modal: true, width: 560, height: 690 });
const ask = (...args) => askNode("phonedesk.mjs", args);
const GET = "https://tailscale.com/download", HTTPS = "https://login.tailscale.com/admin/dns";

/** What Tailscale still needs: { ok, note, link: [label, address] }. PURE. */
export const tailscaleRow = (state) => ({
  missing: { note: "Not found on this computer. Install it, sign in, and come back here.", link: ["Get Tailscale", GET] },
  login: { note: "Installed, but not signed in. Open Tailscale and sign in." },
  stopped: { note: "Installed, but switched off. Open Tailscale and connect." },
  tagged: { note: "This computer is signed in for a network, not for a person, so the page can't tell who is asking. Sign in with your own account." },
  dns: { note: "Connected, but MagicDNS is off, so your phone can't find this computer by name. Switch it on on the DNS page.", link: ["Open the DNS page", HTTPS] },
  https: { note: "Connected, but HTTPS is off. At the bottom of the DNS page, choose Enable HTTPS. This puts this computer's Tailscale name in a public list; others still can't open the page.", link: ["Open the DNS page", HTTPS] },
  ready: { ok: true, note: "Connected." },
}[state] ?? { note: "Tailscale didn't answer." });
/** How the page is doing while it is on: { ok, note, link }. PURE. */
export function pageRow({ run, tailscale }, now) {
  if (tailscale?.state !== "ready") return { note: "Waiting for Tailscale." };
  const link = (/https:\/\/login\.tailscale\.com\/[^\s"']+/.exec(run?.said || "") || [])[0], fresh = run && now - run.beat < 20000;
  if (link) return { note: "Tailscale wants your yes once, on its website.", link: ["Open Tailscale", link] };
  if (run?.pid && fresh) return !run.up ? { note: "Starting…" } : { here: { ok: true, note: "On, and your phone is connected to Tailscale." }, away: { note: "On, but your phone isn't connected. Open Tailscale on the phone and switch it on." } }[tailscale.phone]
    ?? { note: "On, but no phone of yours is in this Tailscale network. Sign in on the phone with the same account as here." };
  return { note: { public: "Tailscale's Funnel makes this address public, so the page stays off. Switch Funnel off first.", busy: "Something else uses the page's place in Tailscale. Switch the page off and on again.", silent: "Tailscale didn't answer. Chatdeck tries again.",
    ended: "Tailscale stopped sharing it" + (run?.said ? ": " + run.said.slice(-160) : ".") + " Chatdeck tries again." }[run?.why] ?? "Starting…" };
}
/** Each digit moved by the one-time digit from phonedesk.mjs, which takes that off again. PURE. */
export const covered = (pin, pad) => [...pin].map((d, i) => (Number(d) + Number(pad[i] ?? 0)) % 10).join("");

/** The code, light around it, as a scanner wants. */
export function qrView(rows, px = 5) {
  const n = rows.length, box = div().relative().flex_none().size((n + 8) * px).rounded(8).bg("#ffffff");
  rows.forEach((r, y) => { for (let x = 0; x < n; x++) if (r[x]) { let w = 1; while (r[x + w]) w++; box.child(div().absolute().left((x + 4) * px).top((y + 4) * px).w(w * px).h(px).bg("#000000")); x += w; } });
  return box;
}

/** What each level means. */
const MAY = { status: "Names, states, task titles, a team's questions and the briefings. No conversations.",
  read: "Also what team members say, in their conversations and to each other. Files, commands and their output are left out, and so is what looks like a password or key: the common kinds, not every one. Your ordinary conversations stay on this computer.",
  answer: "Also answer a team's questions. Anything that looks like a permission stays here: to push, merge, release, install or delete. So do ordinary conversations and new instructions.",
  full: "Also write to any agent, skills with / included, stop it, answer what it asks, permissions included, and read all that the chat here shows: code, commands and ordinary conversations. Agents can run commands, so whoever has your phone and the PIN can do what you can do on this computer." };
export class Phone extends View {
  init(_p, cx) {
    this.p = props() ?? {}; this.st = undefined; this.busy = false; this.msg = null; this.edit = false;
    this.pin = InputState.new({ placeholder: RULES.digits + " digits" }); this.again = InputState.new({ placeholder: "The same again" });
    for (const f of [this.pin, this.again]) { f.set_masked?.(true); f.on?.("submit", (_e, cx) => { if (cx) this.send(cx); }); }
    cx?.spawn(async (cx) => { await this.look(); cx.notify(); });
    cx?.timer?.every?.(4000, (cx) => { if (!this.busy) cx.spawn(async (cx) => { await this.look(); cx.notify(); }); });
  }
  async look() { const s = await ask("look"); if (s?.ok) this.st = s; else this.st ??= null; }
  act(cx, f) { if (this.busy) return; this.busy = true; this.msg = null; cx.notify(); cx.spawn(async (cx) => { try { await f(); await tellPhone(true); } catch {} await this.look(); this.busy = false; cx.notify(); }); }
  send(cx) {
    const pin = this.pin.value().trim(); if (!/^\d+$/.test(pin) || pin.length !== RULES.digits) { this.msg = "Use " + RULES.digits + " digits."; return cx.notify(); }
    if (pin !== this.again.value().trim()) { this.msg = "Those two aren't the same."; return cx.notify(); }
    this.act(cx, async () => {
      const pad = await ask("pad"), r = pad?.ok ? await ask(this.st?.on ? "pin" : "on", covered(pin, pad.pad)) : null;
      if (!r?.ok) { this.msg = r?.why ?? "That didn't work."; return; }
      this.pin.set_value(""); this.again.set_value(""); if (this.edit) this.msg = "The PIN is changed. Every phone has to give the new one."; this.edit = false;
    });
  }
  render() {
    const t = theme(), s = this.st, body = v_flex().id("ph-body"), text = (x) => say(t, x), close = btn(t, "ph-close", "Close", () => closeOverlay(this.p.overlay));
    const row = (name, r) => { body.child(mark(t, Boolean(r.ok), name, r.note)); if (r.link) body.child(h_flex().pl(136).child(btn(t, "ph-link-" + name.toLowerCase(), r.link[0], (_e, cx) => cx.open_url(r.link[1])))); };
    body.child(text("A page for your phone that shows what is working, what needs you and how the Night Shift goes, with the Morning Briefings. What else it may do, you choose here."));
    if (!s) { body.child(text(s === undefined ? "Looking…" : "Chatdeck couldn't check this. Is Node.js installed?")); return frame(t, "phone", "Phone page", body, [close]); }
    row("Tailscale", tailscaleRow(s.tailscale.state));
    if (this.msg) body.child(div().text_size(13).text_color(t.foreground).child(this.msg));
    const form = this.edit || (!s.on && s.tailscale.state === "ready"), buttons = [close];
    if (s.on) {
      row("Page", pageRow(s, Date.now()));
      if (s.lock.why === "wait") body.child(text("Locked after " + RULES.inRow + " wrong PINs. It opens again by itself in " + Math.max(1, Math.ceil(s.lock.ms / 60000)) + " min."));
      if (!this.edit) {
        body.child(h_flex().gap(18).items_center().child(qrView(s.code ?? [])).child(v_flex().flex_1().min_w(0).gap(8)
          .child(text("1. Install Tailscale on your phone and sign in with the same account.")).child(text("2. Point the phone's camera at the code.")).child(text("3. Enter your PIN, and add the page to your home screen."))))
          .child(h_flex().gap(8).items_center().child(div().flex_1().min_w(0).truncate().font_family(mono).text_size(12).text_color(t.foreground).child(s.url)).child(copyText(t, this, "ph-copy", s.url)));
        body.child(heading(t, "What the phone may do")).child(h_flex().gap(8).children(LEVELS.map((x) => chip(t, "ph-may-" + x, LEVEL_NAMES[x], s.may === x, (_e, cx) => this.act(cx, async () => { const r = await ask("may", x); if (!r?.ok) this.msg = "That didn't work. Nothing is changed."; }))))).child(small(t, MAY[s.may] ?? ""));
      }
      body.child(text("Last opened: " + (!s.lock.last ? "not yet" : ago(s.lock.last) === "now" ? "just now" : ago(s.lock.last) + " ago") + ". Wrong PINs in the last day: " + s.lock.wrong + "."))
        .child(text("It works while this computer is awake and Chatdeck is open."));
      if (s.sent?.length && !this.edit) body.child(heading(t, "Sent from the phone")).children(s.sent.map((x) => small(t, (ago(x.t) === "now" ? "Just now" : ago(x.t) + " ago") + ", " + x.to + (x.about ? ", " + x.about + " → " : ": ") + (x.said.length > 160 ? x.said.slice(0, 160) + "…" : x.said) + (x.failed ? " (may not have arrived)" : ""))));
      buttons.push(btn(t, "ph-off", "Switch off", (_e, cx) => this.act(cx, async () => { this.edit = false; const r = await ask("off"); if (!r?.ok) this.msg = "That didn't work. The page is still on."; })));
      if (!this.edit) buttons.push(btn(t, "ph-edit", "Change PIN", (_e, cx) => { this.edit = true; this.msg = null; cx.notify(); }));
    } else if (s.lock.why === "off" && s.lock.wrong >= RULES.perDay) body.child(text("The page switched itself off after " + RULES.perDay + " wrong PINs in a day. If that wasn't you, look at which devices are in your Tailscale network. A new PIN switches it on again."));
    if (form) {
      body.child(text(s.on ? "Choose the new PIN:" : "Choose a PIN for the page:")).child(h_flex().gap(8).child(fieldBox(t, Input.new(this.pin), 150)).child(fieldBox(t, Input.new(this.again), 150)));
      buttons.push(btn(t, "ph-send", this.busy ? "Working…" : s.on ? "Save PIN" : "Switch on", (_e, cx) => this.send(cx), "primary"));
    }
    return frame(t, "phone", "Phone page", body, buttons);
  }
}
