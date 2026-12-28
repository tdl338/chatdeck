// The chat: Claude Code's session drawn as a conversation. Tool calls are one line each,
// finished turns fold into a summary, and everything the terminal can do is a click.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, TextareaState, Textarea, ScrollHandle, TextView } from "gpui-base";
import { theme, props, agents, spaces, terminals, hc, run, checking, pickFiles, window, notify, settings, closeOverlay, watchFolder } from "herdr";
import { loadCmds, cmdMenu, cmdRows, cmdModalView, lateNotice } from "./cmds.js";
import { artifactsFold, readArtifacts, readTeamArtifacts } from "./artifacts.js";
import { filterCmds, merge as mergeCmds } from "../bin/commands.mjs";
import { useCx, sendMessage, sendingOf, clearSending, inTranscript, lastSentOf, overlaps, isPast, pastOf, resumePast, parseSuggestion, parseActivity, parseRelay } from "./common.js";
import { S, setS, patchS, currentAddress, convos, isCoord, viewOf, transcriptPath, transcript, bridge, verdicts, send, keysTo, interrupt, screen, parseDialog, rawDialog, looksLikeDialog, recordDialogMiss, noteStatus, answerDialog, pressRaw, noteDialog, resolvedElsewhere, setView, openConvo,
  statusColor, statusWord, btn, iconBtn, ICON, effortName, mono, hhmm, isClaudeTerm, nameOf, digestFloats, dot, onScreen } from "./common.js";

// Markdown drops anything shaped like an HTML tag, so placeholders such as "<answer>" or "<title>" in agents' and team
// messages vanished ("team send reviewer \"\" --re R4"). Escape "<" outside code (fenced blocks, inline code spans),
// where it already shows as written.
// Bare web addresses become Markdown links so they can be clicked (trailing punctuation stays outside the link).
// An address may hold brackets of its own, in pairs: https://en.wikipedia.org/wiki/Foo_(bar).
const URL_RE = "https?:\\/\\/(?:[^\\s<>()\\[\\]`]|\\([^\\s<>()\\[\\]`]*\\))+";
const MD_RE = new RegExp("```[\\s\\S]*?(?:```|$)|`[^`\\n]*`|\\[[^\\]\\n]*\\]\\([^)\\n]*\\)|<https?:\\/\\/[^\\s>]+>|" + URL_RE + "|<", "g");
const URL_SPLIT = new RegExp("(" + URL_RE + ")");
const asLink = (u) => { const m = u.match(/[.,;:!?'"*_]+$/); const tail = m ? m[0] : ""; const url = tail ? u.slice(0, -tail.length) : u; return url ? "[" + url.replace(/[\\\[\]]/g, "\\$&") + "](" + url + ")" + tail : u; };
const keepAngles = (md) => String(md ?? "").replace(MD_RE,
  (m) => (m === "<" ? "\\<" : /^https?:/.test(m) ? asLink(m) : m));

// Herdr stops a render that runs longer than about 50 ms and shows "This view could not be rendered". Long team
// chats parsed and escaped every message on every frame, so text work is kept by its text (a reload of the log
// brings new objects but mostly the same messages), and per-turn work by its turn.
const memo = new WeakMap();
const once = (obj, key, f) => { let o = memo.get(obj); if (!o) memo.set(obj, (o = {})); return key in o ? o[key] : (o[key] = f()); };
const byText = new Map();
const cached = (kind, text, f) => {
  const k = kind + "\u0000" + (text ?? "");
  let v = byText.get(k);
  if (v === undefined) { if (byText.size > 3000) byText.clear(); v = f(text); byText.set(k, v); }
  return v;
};

// Your own words as Markdown with every formatting character escaped: shown exactly as typed, each line break kept.
const escMd = (t) => t.replace(/([\\`*_{}\[\]()#+\-.!|<>~&])/g, "\\$1");
const plainMd = (text) => String(text ?? "").replace(/\r\n?/g, "\n").split(URL_SPLIT).map((p, i) => {
  if (i % 2 === 0) return escMd(p);
  const m = p.match(/[.,;:!?'"*_]+$/); const tail = m ? m[0] : ""; const url = tail ? p.slice(0, -tail.length) : p;
  return url ? "[" + escMd(url) + "](" + url + ")" + escMd(tail) : escMd(p);
}).join("").replace(/([^\n])\n(?!\n)/g, "$1  \n");

// Links open in the system browser. open_url takes only absolute http(s) addresses, so anything else is ignored.
const openLink = (url, cx) => { if (/^https?:\/\/[^\s]+$/i.test(String(url))) cx.open_url(String(url)); };

const SLASH = [
  ["/rewind", "Pick a point in this chat to go back to"], ["/compact", "Summarize the chat to free up context"], ["/model", "Switch the model for this conversation"],
  ["/frugal stats", "Frugal's numbers for this session"], ["/frugal off", "Pause Frugal for this session"], ["/clear", "Start a fresh conversation here"],
  ["/cost", "What this session has cost"], ["/review", "Review the current changes"], ["/init", "Write a CLAUDE.md for this project"],
];
const GEN = String(Math.random()).slice(2, 10);
// The chat draws its latest turns; "Show earlier" adds more. Each one drawn costs render time, and Herdr stops a
// render that runs past its limit (long team chats did, more often on a busy machine).
const TURNS_SHOWN = 12;
const ICON_OF = { read: "◇", edit: "✎", run: "▶", agent: "◆", plan: "☰", ask: "?", tool: "•" };

// What a message is recognised by in Claude Code's rewind list, which shows the start of its first line.
const rewindKey = (text) => (text || "").trim().split("\n")[0].trim().slice(0, 28).toLowerCase();

// A text put back into the reply box goes before what is typed there.
const joinDraft = (text, had) => (had && had.trim() ? text + "\n" + had : text);

// Files attached to a message that isn't sent yet, per conversation, as its text is (kept while Herdr runs).
const chipsBy = new Map();
// One rewind at a time per conversation: two would press keys into the same list.
const rewinding = new Map(); // terminal -> since when: one that never ended must not block Rewind for good

export class Chat extends View {
  // Mounted by a layout (props from Herdr) or inside Coordination (props from cx.new).
  init(p0, cx) {
    this.p = p0 && p0.addr ? { ...p0 } : (props() ?? {});
    // As the floating "While you were away" card (part "digest") this copy only reads the conversation and draws the card.
    this.float = this.p.part === "digest";
    this.addr = null;
    this.data = null;
    this.verdicts = [];
    this.dialog = null;
    this.openTools = new Set();
    this.openTurns = new Set();
    this.rewindFor = null;
    this.rewindMode = "both";
    this.notice = null;
    this.cmds = null; this.cmdMenu = false; this.cmdModal = null; // chat commands (lib/cmds.js), read once here
    if (!checking() && this.p.part !== "digest") loadCmds(this, cx);
    this.chips = [];
    this.hover = null;
    this.scroll = ScrollHandle.new();
    this.stick = true;
    this.atEnd = true;
    this.toBottom = 0;
    this.wheelAt = 0;
    this.count = 0;
    // Wraps and grows up to 8 rows. Enter sends; Shift+Enter starts a new line.
    this.input = TextareaState.new({ placeholder: "Reply…", rows: 1 });
    this.input.set_auto_grow(1, 8);
    this.input.set_soft_wrap(true);
    this.input.on("change", (_e, cx) => { this.changed(); cx.notify(); });
    this.input.on("submit", (e, cx) => {
      if (e?.shift) return;
      // A multi-line box puts the newline in before telling us: take it back out.
      const v = this.input.value();
      const r = this.input.selected_range?.();
      const at = r ? r.start : v.length;
      if (at > 0 && v[at - 1] === "\n") this.input.set_value(v.slice(0, at - 1) + v.slice(at));
      else if (v.endsWith("\n")) this.input.set_value(v.replace(/\n$/, ""));
      this.submit(cx);
    });
    if (checking()) return;
    this.away = null;
    this.tick(cx, true);
    cx.timer.every(1500, (cx) => this.tick(cx, false));
    cx.timer.every(200, (cx) => this.measure(cx));
  }

  // Follow new entries only while you're at the bottom. Scrolling up (wheel or scrollbar) stops it; coming
  // back resumes it. While following, anything that moves the end away (new entries, a resize, a zoom,
  // Markdown laid out late) is answered by going back to the end.
  measure(cx) {
    if (this.addrNow() === this.addr) this.boxWas = this.input.value();
    // Hidden behind Coordination the list has no size to measure; coming back shows the end again.
    if (!this.p.addr && !this.float) {
      const hidden = isCoord();
      if (hidden) { this.wasHidden = true; return; }
      if (this.wasHidden) { this.wasHidden = false; this.stick = true; this.atEnd = true; this.showJump = false; this.wheelAt = 0; this.lastScroll = null; this.toBottom = 4; cx.notify(); return; }
    }
    try {
      const o = this.scroll.offset(), vs = this.scroll.viewport_size(), cs = this.scroll.content_size();
      const atEnd = cs.height <= vs.height + 1 || o.y + vs.height >= cs.height - 48;
      const was = this.lastScroll;
      this.lastScroll = { y: o.y, h: cs.height, vh: vs.height };
      if (atEnd) this.stick = true;
      else if (Date.now() - this.wheelAt < 4000) this.stick = false;
      else if (was && this.toBottom === 0 && Math.abs(cs.height - was.h) < 1 && Math.abs(vs.height - was.vh) < 1 && o.y < was.y - 8) this.stick = false; // dragged up by the scrollbar
      if (!atEnd && this.stick && this.toBottom === 0) this.toBottom = 2;
      const show = !atEnd && !this.stick;
      if (atEnd !== this.atEnd || show !== this.showJump) { this.atEnd = atEnd; this.showJump = show; cx.notify(); }
    } catch {}
    if (this.toBottom > 0) cx.notify();
  }

  update(p) { this.p = { ...this.p, ...(p ?? {}) }; }

  // The floating card tells the header its size (once the conversation is read), so it can sit in the corner.
  noteSize() {
    const f = this.fsz;
    if (!f || !this.data || (S("digest", null)?.mode === "big" ? "big" : "small") !== f.m) return;
    const o = S("digestSize", {})[f.m];
    if (!o || Math.abs(o.w - f.w) > 2 || Math.abs(o.h - f.h) > 2) patchS("digestSize", f.m, { w: f.w, h: f.h });
  }

  addrNow() { return this.p.addr ?? currentAddress(); }
  status() {
    const c = convos().find((x) => x.address === this.addr);
    if (c) return c.status;
    const tm = terminals().find((x) => x.address === this.addr && x.state === "live");
    const w = typeof tm?.status === "string" ? tm.status : tm?.status?.state;
    noteStatus(w);
    return w === "error" ? "blocked" : ["working", "blocked", "done", "idle"].includes(w) ? w : null;
  }

  // What is typed after another chat was picked, before this view follows (up to 1.5 s): only the new part is for that chat, after the draft it has.
  // The text that stood here stays the draft of the chat it was typed for. Enter's own new line is no text.
  changed() {
    if (this.setting) return;
    const now = this.addrNow(), v = this.input.value();
    if (now === this.addr) { this.typedFor = now; this.boxWas = v; this.saveDraft(); return; }
    if (this.typedFor === now) return;
    const was = this.boxWas ?? "", set = (x) => { this.setting = true; try { this.input.set_value(x); } finally { this.setting = false; } };
    let a = 0; while (a < was.length && was[a] === v[a]) a++;
    let z = 0; while (z < was.length - a && z < v.length - a && was[was.length - 1 - z] === v[v.length - 1 - z]) z++;
    const added = v.slice(a, v.length - z);
    set(was); this.saveDraft();
    if (!added.trim()) return;
    let had = ""; try { had = localStorage.getItem("draft:" + now) ?? ""; } catch {}
    set(had + added); this.typedFor = now;
  }

  setChips(addr, list) {
    if (list.length) chipsBy.set(addr, list); else chipsBy.delete(addr);
    if (addr === this.addr) this.chips = list;
  }
  attach(addr, files) {
    const had = addr === this.addr ? this.chips : chipsBy.get(addr) ?? [];
    this.setChips(addr, [...had, ...files.filter((x, i) => !had.includes(x) && files.indexOf(x) === i)]);
  }

  saveDraft() {
    if (!this.addr) return;
    const v = this.input.value();
    try { if (v) localStorage.setItem("draft:" + this.addr, v); else localStorage.removeItem("draft:" + this.addr); } catch {}
    const has = !!S("draftFlags", {})[this.addr];
    if (has !== !!v) patchS("draftFlags", this.addr, v ? true : undefined);
  }

  tick(cx, force) {
    useCx(cx);
    const addr = this.addrNow();
    const changed = addr !== this.addr;
    if (this.float) {
      // The header opened this card and closes it; a copy it no longer knows about (a reload) closes itself.
      if (S("digestWin", null) !== this.p.overlay) { closeOverlay(this.p.overlay); return; }
      if (changed) { this.addr = addr; this.data = null; this.dialog = null; this.lastLoad = 0; }
      this.noteSize();
    } else if (changed) {
      // Typed after the other chat was picked, a moment before this look: it is meant for that one.
      const typed = this.typedFor === addr ? this.input.value() : null; this.typedFor = null;
      if (this.addr && typed === null) this.saveDraft();
      if (this.cmdModal?.at) this.cmdModal = null;
      this.addr = addr; this.data = null; this.verdicts = []; this.dialog = null; this.rewindFor = null; this.notice = lateNotice(addr); this.chips = chipsBy.get(addr) ?? []; this.stick = true; this.toBottom = 3; this.showJump = false; this.lastScroll = null;
      this.openTurns = new Set(); this.openTools = new Set(); this.suggest = null; this.sugAt = 0; this.shown = TURNS_SHOWN;
      let d = ""; try { d = localStorage.getItem("draft:" + addr) ?? ""; } catch {}
      this.input.set_value(typed ?? d); this.boxWas = typed ?? d;
      this.lastLoad = 0;
    }
    // While you're away (window not active) note when it started; coming back after 10+ minutes shows the digest.
    const active = window()?.active !== false;
    if (!active && !this.away) this.away = Date.now();
    if (active && this.away) { if (Date.now() - this.away > 10 * 60000 && this.addr && !this.p.addr && !this.float) setS("digest", { addr: this.addr, mode: "small", at: Date.now() }); this.away = null; }
    // Nothing to read for a chat nobody sees: the window hidden, the main chat behind Coordination, or a member's chat in
    // Coordination while a conversation is shown. It reads again the moment it's seen.
    if (!this.seenNow()) { this.lastLoad = 0; return; }
    const st = this.status();
    // Reading a finished conversation here counts as seeing it: tell Herdr (its "seen" label), so the
    // agent turns from done to idle everywhere, even though its terminal is hidden in Chat view.
    if (st === "done" && !this.float && window()?.visible !== false && addr && !this.p.addr && !isCoord() && viewOf(addr) !== "terminal") {
      const tm = terminals().find((x) => x.address === addr);
      const turn = tm?.turn;
      if (turn != null && String(tm?.labels?.["herdr.seen"] ?? "") !== String(turn) && this.seenSent !== addr + ":" + turn) {
        this.seenSent = addr + ":" + turn;
        hc(["label", addr, "herdr.seen=" + turn]).catch(() => {});
      }
    }
    const due = force || changed || Date.now() - (this.lastLoad || 0) > (st === "working" ? 2500 : 8000);
    if (due && !this.loading && addr) this.load(cx, addr);
    // Waiting for you: read Claude Code's suggested next prompt off its input box (it appears a moment after a reply).
    const idle = (st === "done" || st === "idle") && addr && !isPast(addr) && isClaudeTerm(addr) && !this.float && (this.p.addr || !isCoord());
    if (!idle) { if (this.suggest) { this.suggest = null; cx.notify(); } }
    else if (!this.readingSug && Date.now() - (this.sugAt || 0) > 2500) {
      this.readingSug = true; this.sugAt = Date.now();
      cx.spawn(async (cx) => { const s = parseSuggestion(await screen(addr)); this.readingSug = false; if (addr === this.addr && s !== this.suggest) { this.suggest = s; cx.notify(); } });
    }
    // Working: Claude Code's own activity line (time, tokens, thinking), so a long think doesn't look stuck.
    if (st === "working" && addr && isClaudeTerm(addr) && !this.float && !this.readingAct && Date.now() - (this.actAt || 0) > 2000) {
      this.readingAct = true; this.actAt = Date.now();
      cx.spawn(async (cx) => { const a = parseActivity(await screen(addr)); this.readingAct = false; if (addr === this.addr && JSON.stringify(a) !== JSON.stringify(this.activity)) { this.activity = a; cx.notify(); } });
    } else if (st !== "working" && this.activity) { this.activity = null; cx.notify(); }
    if (st === "blocked" && !this.readingScreen && Date.now() - (this.dlgAt || 0) > 800) {
      this.readingScreen = true; this.dlgAt = Date.now();
      cx.spawn(async (cx) => {
        const text = await screen(addr);
        let d = parseDialog(text);
        // A prompt the parser can't read still shows the terminal's text (never just "waiting for you"), and is saved once for fixing the parser.
        if (!d) { d = rawDialog(text); const k = addr + ":" + (d ? d.question : ""); if (d && looksLikeDialog(text) && this.missKey !== k) { this.missKey = k; recordDialogMiss(addr, text, d.question); } }
        this.readingScreen = false;
        noteDialog(addr, d);
        if (addr === this.addr && JSON.stringify(d) !== JSON.stringify(this.dialog)) { this.dialog = d; cx.notify(); }
      });
    } else if (st !== "blocked") { resolvedElsewhere(addr); if (this.dialog) { this.dialog = null; cx.notify(); } }
  }

  load(cx, addr) {
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const path = await transcriptPath(addr);
        // Only the turns on screen (and a couple more): a long chat's 40 turns were 2 MB that Herdr parsed on its UI
        // thread at every reload while the agent worked. "Show earlier" asks for more.
        let d = path ? await transcript(path, (this.shown || TURNS_SHOWN) + 2, cx) : null;
        // A new conversation has no log until its first message: that's "no messages yet", not an error.
        if (d?.error && /ENOENT|no such file/i.test(d.error)) d = null;
        if (addr !== this.addr) return;
        const grew = !this.data || (d && d.total !== this.data.total);
        this.data = d ?? { none: true };
        this.path = path;
        if (path && !this.float) this.watchLog(cx, path);
        if (d?.session) this.verdicts = await verdicts(d.session);
        // T189 (A35): what this session published, in the fold on top of the chat (in Coordination the team's list is drawn there instead).
        if (!this.p.addr && !this.float && path && (this.arts?.addr !== addr || this.arts.upd !== d?.updated)) {
          // A team's lead shows the team's list here too (where the person talks to it in full screen); any other session its own.
          const lb = terminals().find((x) => x.address === addr)?.labels || {};
          const team = lb.role === "lead" && lb.team ? lb.team : null;
          const a = team ? await readTeamArtifacts(team, cx) : await readArtifacts([{ path }], cx);
          if (addr === this.addr && a) this.arts = { addr, upd: d?.updated, items: a, team: Boolean(team), more: this.arts?.addr === addr ? this.arts.more : false };
        }
        if (d && d.compactions != null && S("compactions", {})[addr] !== d.compactions) patchS("compactions", addr, d.compactions);
        if (grew && this.stick) this.toBottom = Math.max(this.toBottom, 2);
        // Seen: the latest item, while the chat is on screen in an active window.
        const dgOpen = (() => { const dg = S("digest", null); return dg && dg.addr === addr && dg.mode !== "closed"; })();
        if (d?.updated && window()?.active !== false && !this.p.addr && !isCoord() && !dgOpen) { try { localStorage.setItem("seen:" + addr, d.updated); } catch {} }
      } finally { this.loading = false; if (this.again && addr === this.addr) { this.again = false; this.load(cx, addr); return; } if (addr === this.addr) this.lastLoad = Date.now(); else { this.lastLoad = 0; if (this.addr) this.load(cx, this.addr); } this.prepareSoon(cx); cx.notify(); }
    });
  }

  // The first draw after a reload would group the turns and escape the new messages itself: do that now, in a task
  // of its own, so the draw finds it done (and if this ever stopped part way, the draw does the rest).
  prepareSoon(cx) {
    const d = this.data;
    if (!d?.items || this.preparedFor === d) return;
    this.preparedFor = d;
    cx.spawn(async () => {
      if (this.data !== d) return;
      const all = this.turns();
      for (const turn of all.slice(-(this.shown || TURNS_SHOWN))) {
        if (turn.compact) { if (turn.compact.summary) cached("ka", turn.compact.summary, keepAngles); continue; }
        this.summary(turn);
        if (turn.user) {
          const segs = cached("relay", turn.user.text, parseRelay);
          for (const sg of segs || []) cached(sg.kind === "text" ? "plain" : "ka", sg.body, sg.kind === "text" ? plainMd : keepAngles);
          if (!segs) this.userText(turn.user);
        }
        for (const it of turn.items) if (it.k === "text") cached("ka", it.text, keepAngles);
      }
    });
  }

  // Claude Code writes each message to its log the moment it's complete: watch the log's folder and read
  // it again right away, instead of waiting for the next timer tick (which stays as a fallback).
  watchLog(cx, path) {
    // Keyed by this copy of the code too: after the mod reloads, a loop left by the old code stops and a new one starts.
    const key = path + "#" + GEN;
    if (this.watchPath === key) return;
    this.watch?.cancel();
    this.watchPath = key;
    // Windows reports long-path names (\\?\C:\...): compare without that prefix.
    const norm = (p) => String(p).replace(/^[\\/]{2}[?.][\\/]/, "").replace(/\\/g, "/").toLowerCase();
    const dir = path.replace(/\\/g, "/").replace(/\/[^/]+$/, "");
    const me = norm(path), root = norm(dir);
    cx.spawn(async (cx) => {
      while (this.watchPath === key) {
        const w = watchFolder(dir);
        this.watch = w;
        let got = null;
        try { got = await w; } catch { got = null; }
        if (this.watchPath !== key) break;
        if (got === null) { await cx.sleep(3000); continue; } // couldn't watch: the timer keeps it fresh
        // [] means the watch was released (reclaimed when idle): read once, since changes may have been missed.
        if (!got.length || got.some((p) => { const n = norm(p); return n === me || n === root; })) this.kick(cx);
        if (!got.length) await cx.sleep(500);
      }
    });
  }
  seenNow() { return this.float || (onScreen() && (this.p.addr ? isCoord() : !isCoord())); }
  kick(cx) {
    if (!this.addr) return;
    if (!this.seenNow()) { this.lastLoad = 0; return; }
    if (this.loading) { this.again = true; return; }
    this.load(cx, this.addr);
  }

  // The prompt's own buttons: the card goes once the answer is given, and shows what is asked now when that changed.
  pickOption(o, shown, cx) {
    const addr = this.addr;
    cx.spawn(async (cx) => {
      const ok = await answerDialog(addr, o, shown);
      if (this.addr !== addr || ok === null) return;
      this.afterPress(shown, ok, "Not answered", cx);
    });
  }
  // Enter or Esc for a prompt shown as the terminal's text: pressed only while the terminal still shows that text.
  pressShown(key, shown, cx) {
    const addr = this.addr;
    cx.spawn(async (cx) => {
      const ok = await pressRaw(addr, key, shown);
      if (this.addr !== addr || ok === null) return;
      this.afterPress(shown, ok, "Not pressed", cx);
    });
  }
  afterPress(shown, ok, not, cx) {
    if (this.dialog === shown) this.dialog = null;
    this.dlgAt = 0; if (ok !== true) this.notice = { kind: "fail", text: not + (ok === false ? ": the agent asks something else now. Look again." : ": the terminal didn't take the key. Try again, or open the terminal.") };
    cx.notify();
  }

  submit(cx) {
    useCx(cx);
    // Another chat was picked since the last look: what is in the box goes to the one it was typed for, or stays there as its draft.
    if (this.addrNow() !== this.addr) { const mine = this.typedFor === this.addrNow(); this.tick(cx, false); if (!mine) { cx.notify(); return; } }
    const text = this.input.value().trim();
    const files = this.chips.map((c) => (/\s/.test(c) ? '"' + c + '"' : c));
    if (!text && !files.length) return;
    const msg = [text, ...files.map((f) => "@" + f)].filter(Boolean).join(" ");
    this.input.set_value("");
    this.setChips(this.addr, []);
    this.saveDraft();
    const st = this.status();
    if (st === "working" || st === "blocked") {
      const q = [...(S("queue", {})[this.addr] || []), { id: String(Date.now()), text: msg }];
      patchS("queue", this.addr, q);
    } else {
      sendMessage(this.addr, msg);
      this.stick = true;
      this.toBottom = 3;
    }
    cx.notify();
  }

  queueOp(op, id, cx) {
    const q = [...(S("queue", {})[this.addr] || [])];
    const i = q.findIndex((x) => x.id === id);
    if (i < 0) return;
    if (op === "remove") q.splice(i, 1);
    if (op === "up" && i > 0) [q[i - 1], q[i]] = [q[i], q[i - 1]];
    if (op === "edit") { this.input.set_value(joinDraft(q[i].text, this.input.value())); q.splice(i, 1); this.input.focus(); }
    if (op === "now") {
      const [item] = q.splice(i, 1);
      const st = this.status();
      sendMessage(this.addr, item.text, { id: item.id, force: true, interrupt: st === "working", typed: item.typed, retry: item.typed, queued: true }); // typed: already in the terminal, only Enter is needed
    }
    patchS("queue", this.addr, q.length ? q : undefined);
    cx.notify();
  }

  // Drives Claude Code's own /rewind: picks the message, then the kind of restore.
  rewind(item, mode, then, cx) {
    const addr = this.addr;
    if (Date.now() - (rewinding.get(addr) || 0) < 120000 || isPast(addr)) return; // an ended conversation has no terminal to rewind in
    this.rewindFor = null;
    if (this.status() === "blocked") { this.notice = { kind: "fail", text: "The agent is waiting for an answer. Answer it first, then rewind." }; cx.notify(); return; }
    this.notice = { kind: "busy", text: "Rewinding…" };
    cx.notify();
    const want = rewindKey(item.text);
    // Claude Code's list starts at the newest message: messages after this one that begin the same way are passed over first.
    const items = this.data?.items ?? [], at = items.findIndex((x) => x === item || (item.id && x.id === item.id));
    if (at < 0) { this.notice = { kind: "fail", text: "The chat changed in the meantime, so nothing was rewound. Try again." }; cx.notify(); return; }
    let skip = want ? items.slice(at + 1).filter((x) => x.k === "user" && rewindKey(x.text).startsWith(want)).length : 0;
    const pick = { both: (l) => /code/i.test(l) && /conversation/i.test(l), chat: (l) => /conversation/i.test(l) && !/code/i.test(l), code: (l) => /code/i.test(l) && !/conversation/i.test(l) }[mode];
    const since = Date.now(); rewinding.set(addr, since);
    cx.spawn(async (cx) => {
      const here = () => this.addr === addr; // another chat may be shown by the time it ends
      const fail = (why) => { if (here()) this.notice = { kind: "fail", text: why + " Finish it in the terminal (shown on the right)." }; if (here()) setView(addr, "split"); else patchS("views", addr, "split"); cx.notify(); };
      try {
        if (this.status() === "working") { await interrupt(addr); await cx.sleep(800); }
        const was = await screen(addr);
        const sent = await send(addr, "/rewind");
        // Nothing was typed, so no list is open: any key now would go to something else.
        if (!sent.ok) { if (here()) this.notice = { kind: "fail", text: sent.blocked ? "Not rewound: the agent is waiting for an answer. Answer it first." : "Not rewound: " + sent.why }; cx.notify(); return; }
        await cx.sleep(1100);
        for (let i = 0; i < 20 && (await screen(addr)) === was; i++) await cx.sleep(250); // a slow start: the list isn't there yet
        let found = false, before = null, still = 0;
        for (let i = 0; i < 60 + skip; i++) {
          const scr = await screen(addr);
          if (scr === before) { if (++still > 6) break; i--; await cx.sleep(250); continue; } // not drawn yet; when it stays so, the marker is at the top of the list
          before = scr; still = 0;
          const sel = scr.split("\n").findLast((l) => /^\s*[❯›]\s*\S/.test(l)) ?? "";
          if (want && sel.replace(/^\s*[❯›]\s*/, "").toLowerCase().startsWith(want) && skip-- === 0) { found = true; break; }
          await keysTo(addr, "up");
          await cx.sleep(120);
        }
        if (!found) { await keysTo(addr, "esc"); return fail("Couldn't find that message in Claude Code's rewind list."); }
        await keysTo(addr, "enter");
        await cx.sleep(700);
        const scr = await screen(addr);
        const d = parseDialog(scr);
        const opt = d?.options.find((o) => pick(o.label));
        if (!opt) return fail("Claude Code didn't offer that kind of rewind here.");
        await keysTo(addr, opt.key);
        await cx.sleep(300);
        if (parseDialog(await screen(addr))?.options.find((o) => o.key === opt.key)) await keysTo(addr, "enter");
        if (here()) this.notice = { kind: "ok", text: "Rewound to before “" + want + "” (" + ({ both: "chat and code", chat: "chat only", code: "code only" }[mode]) + ")." };
        if (then) then(here());
        this.lastLoad = 0;
      } catch (e) { fail("The rewind didn't finish."); }
      finally { if (rewinding.get(addr) === since) rewinding.delete(addr); }
      cx.notify();
    });
  }

  fork(item) {
    const a = agents().find((x) => x.address === this.addr);
    if (!this.data?.session) return;
    run("tab.new", { space: a?.space, folder: this.data.cwd || undefined, name: "Fork", argv: ["claude", "--resume", this.data.session, "--fork-session"] });
  }

  verdictFor(item) {
    if (!this.verdicts.length) return null;
    const head = (item.text || "").slice(0, 120);
    const ts = Date.parse(item.ts || "") || 0;
    let best = null;
    for (const v of this.verdicts) {
      if (!v.text || !head.startsWith(v.text.slice(0, Math.min(60, head.length)))) continue;
      const d = Math.abs((Date.parse(v.t) || 0) - ts);
      if (!best || d < best.d) best = { v, d };
    }
    return best && best.d < 10 * 60000 ? best.v : null;
  }

  turns() {
    if (this.data && this.turnsOf === this.data) return this.turnsMemo;
    this.turnsOf = this.data;
    return (this.turnsMemo = this.buildTurns());
  }
  buildTurns() {
    // A checkpoint only matters where edits follow it in the same turn.
    // Kept when the next thing after it in its turn is an edit, not another checkpoint. One pass from the end.
    const raw = this.data?.items ?? [];
    const keep = new Array(raw.length);
    let next = null;
    for (let i = raw.length - 1; i >= 0; i--) {
      const it = raw[i];
      if (it.k === "user") next = null;
      else if (it.k === "checkpoint") { keep[i] = next === "edit"; next = "checkpoint"; }
      else if (it.k === "tool" && it.icon === "edit") next = "edit";
    }
    const items = raw.filter((it, i) => it.k !== "checkpoint" || keep[i]);
    const out = [];
    let cur = null;
    for (const it of items) {
      if (it.k === "user") { cur = { id: it.id || String(out.length), user: it, items: [] }; out.push(cur); continue; }
      // A compaction stands on its own: what follows it is a new stretch of the chat.
      if (it.k === "compact") { out.push({ id: "cmp-" + (it.id || out.length), user: null, compact: it, items: [] }); cur = null; continue; }
      // Steps before any message (the log's start, or after a compaction): an id of their own, since a team member's
      // chat has one of these after every compaction and they all opened and closed together.
      if (!cur) { cur = { id: "start-" + (it.id || out.length), user: null, items: [] }; out.push(cur); }
      cur.items.push(it);
    }
    return out;
  }

  summary(turn) { return once(turn, "sum", () => this.buildSummary(turn)); }
  buildSummary(turn) {
    const tools = turn.items.filter((i) => i.k === "tool");
    const n = (f) => tools.filter(f).length;
    const reads = n((x) => x.icon === "read"), edits = new Set(tools.filter((x) => x.icon === "edit").map((x) => x.what)).size, runs = n((x) => x.icon === "run"), ag = n((x) => x.icon === "agent");
    const add = tools.reduce((a, x) => a + (x.add || 0), 0), del = tools.reduce((a, x) => a + (x.del || 0), 0);
    const cps = turn.items.filter((i) => i.k === "checkpoint").length;
    const asks = n((x) => x.icon === "ask");
    const other = tools.length - reads - tools.filter((x) => x.icon === "edit").length - runs - ag - asks;
    const parts = [reads && "Read " + reads, edits && "edited " + edits, runs && "ran " + runs, asks && "asked you " + asks + " question" + (asks > 1 ? "s" : ""), ag && ag + " agents", other > 0 && other + " other step" + (other > 1 ? "s" : ""), cps && cps + " checkpoint" + (cps > 1 ? "s" : "")].filter(Boolean);
    const failed = n((x) => x.error);
    const txt = parts.join(", ") || tools.length + " steps";
    return { text: txt[0].toUpperCase() + txt.slice(1), add, del, failed, count: tools.length };
  }

  // ---------- pieces ----------
  // A compaction: one quiet divider line; the summary opens beneath it on a click.
  compactCard(t, it, id) {
    const open = this.openTurns.has(id);
    const k = (n) => n >= 1000 ? Math.round(n / 1000) + "k" : String(n);
    const meta = [it.trigger === "auto" ? "automatic" : it.trigger === "manual" ? "/compact" : null, it.pre && it.post ? k(it.pre) + " → " + k(it.post) + " tokens" : null, it.ts ? hhmm(it.ts) : null].filter(Boolean).join(" · ");
    const row = h_flex().id("cmpr-" + id).w_full().min_w(0).gap(10).items_center().text_size(11.5).text_color(t.dim)
      .child(div().flex_1().h(1).bg(t.border))
      .child(h_flex().flex_none().gap(7).items_center().px(10).h(24).rounded(12).border(1).border_color(t.border).bg(t.surface)
        .when(Boolean(it.summary), (e) => e.cursor_pointer().hover((h) => h.bg(t.hover))
          .on_click((_e, cx) => { open ? this.openTurns.delete(id) : this.openTurns.add(id); this.stick = false; this.wheelAt = Date.now(); cx.notify(); }))
        .child(svg(ICON("compact")).size(11).flex_none())
        .child(div().text_color(t.muted).child("Conversation compacted"))
        .when(Boolean(meta), (e) => e.child(div().child("· " + meta)))
        .when(Boolean(it.summary), (e) => e.child(svg(ICON(open ? "chevron-down" : "chevron")).size(10).flex_none())))
      .child(div().flex_1().h(1).bg(t.border));
    if (!open || !it.summary) return row;
    return v_flex().w_full().min_w(0).gap(8).child(row)
      .child(div().id("cmps-" + id).w_full().min_w(0).max_h(420).overflow_y_scroll().rounded(10).border(1).border_color(t.border).bg(t.surface).py(12).px(16)
        .text_size(12.5).line_height(1.55).text_color(t.muted).child(TextView.markdown("cmpm-" + id, cached("ka", it.summary, keepAngles)).selectable(true).on_link_click(openLink)));
  }

  toolLine(t, it) {
    const open = this.openTools.has(it.id);
    return v_flex().w_full().min_w(0).rounded(10).border(1).border_color(t.border).bg(t.surface).overflow_hidden()
      .child(h_flex().id("tl-" + it.id).w_full().min_w(0).py(11).px(16).gap(10).items_center().cursor_pointer().hover((h) => h.bg(t.hover))
        .on_click((_e, cx) => { open ? this.openTools.delete(it.id) : this.openTools.add(it.id); this.stick = false; this.wheelAt = Date.now(); cx.notify(); })
        .child(div().font_family(mono).text_color(it.error ? t.blocked : it.icon === "edit" ? t.working : it.icon === "run" ? t.done : t.dim).child(ICON_OF[it.icon] ?? "•"))
        .child(div().flex_shrink_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(it.verb))
        .child(div().flex_1().min_w(0).truncate().font_family(mono).text_size(12).text_color(t.dim).child(it.what || ""))
        .when(it.add != null && (it.add || it.del), (e) => e.child(div().flex_none().font_family(mono).text_size(12).text_color(t.dim).child("+" + it.add + " −" + it.del)))
        .when(it.error, (e) => e.child(div().flex_none().text_size(11.5).text_color(t.blocked).child("failed")))
        .child(div().flex_none().text_size(12).text_color(t.dim).child(open ? "Hide" : "Show")))
      .when(open, (e) => e.child(div().id("td-" + it.id).w_full().min_w(0).max_h(360).overflow_y_scroll().border_t(1).border_color(t.border).py(10).px(16).font_family(mono).text_size(12).line_height(1.55).text_color(t.muted)
        .child(div().whitespace_normal().child(it.detail || "")).when(Boolean(it.result), (x) => x.child(div().mt(8).pt(8).border_t(1).border_color(t.border).text_color(it.error ? t.blocked : t.muted).child(it.result)))));
  }

  // A relayed team message as its own card: "Clinical → Verifier", flags, the message, and what it asks of this member.
  relayCards(t, it, segs) {
    const who = (s) => { if (!s) return null; const [a] = s.split(/\s+/); const n = /^t[0-9a-z]+$/i.test(a) ? nameOf(a) : s; return n === "herdr" ? "Herdr" : n === "you" ? "You" : n.charAt(0).toUpperCase() + n.slice(1); };
    const me = who(terminals().find((x) => x.address === this.addr)?.labels?.["chatdeck.name"] || "you");
    const tag = (label, color) => div().flex_none().h(18).px(7).rounded(9).border(1).border_color(color).flex().items_center().text_size(10.5).text_color(color).child(label);
    return v_flex().w_full().gap(8).children(segs.map((s, i) => {
      if (s.kind === "text") return div().self_end().max_w("78%").rounded(14).rounded_br(4).bg(t.raised).py(10).px(14).text_size(14).line_height(1.5).text_color(t.foreground).child(this.plainText("rct-" + it.id + "-" + i, s.body));
      const from = who(s.from) || "Herdr", to = s.kind === "team" ? who(s.to) || me : me;
      const relay = s.kind === "team" && s.to && who(s.to) !== me;
      return v_flex().id("rc-" + it.id + "-" + i).w_full().max_w(720).min_w(0).rounded(10).border(1).border_color(s.urgent ? t.blocked : t.border).bg(t.surface).overflow_hidden()
        .child(h_flex().px(14).py(8).gap(8).items_center().border_b(1).border_color(t.border)
          .child(svg(ICON(s.kind === "hc" ? "terminal" : "coord")).size(13).flex_none().text_color(t.muted))
          .child(div().flex_shrink_1().min_w(0).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(s.kind === "fyi" ? "FYI for " + me : from + " → " + to))
          .when(s.kind === "fyi", (e) => e.child(tag("no reply needed", t.dim)))
          .when(relay, (e) => e.child(tag("via you", t.accent)))
          .when(Boolean(s.urgent), (e) => e.child(tag("urgent", t.blocked)))
          .when(Boolean(s.request), (e) => e.child(tag("needs a reply · " + s.request, t.accent)))
          .when(Boolean(s.re), (e) => e.child(tag("answers " + s.re, t.done)))
          .child(div().flex_1())
          .child(div().flex_none().font_family(mono).text_size(11).text_color(t.dim).child(it.ts ? hhmm(it.ts) : "")))
        .child(div().px(14).py(10).min_w(0).text_size(13.5).line_height(1.55).text_color(t.foreground).child(TextView.markdown("rcm-" + it.id + "-" + i, cached("ka", s.body, keepAngles)).selectable(true).on_link_click(openLink)))
        .when(Boolean(s.note), (e) => e.child(div().px(14).pb(10).text_size(12).italic().text_color(t.dim).child(s.note)));
    }));
  }

  // Your own words, shown exactly as typed (no Markdown) but selectable like the agent's replies.
  plainText(id, text) {
    return TextView.markdown(id, cached("plain", text, plainMd)).selectable(true).on_link_click(openLink);
  }

  // A message relayed by Herdr or a teammate arrives wrapped: who sent it, and the words inside.
  userText(it) {
    const w = cached("wrap", it.text, () => { const m = /^<(hc|team-message)\s+from="([^"]+)"[^>]*>([\s\S]*?)<\/\1>\s*([\s\S]*)$/.exec(it.text.trim()); return m ? { addr: m[2], text: (m[3] + (m[4] ? "\n\n" + m[4] : "")).trim() } : { addr: null, text: it.text }; });
    cached("plain", w.text, plainMd);
    return w;
  }

  userBubble(t, it, last) {
    const segs = cached("relay", it.text, parseRelay);
    if (segs) return this.relayCards(t, it, segs);
    const v = this.verdictFor(it);
    // Messages relayed by Herdr or a teammate arrive wrapped: show who sent them instead of the tags.
    const w = this.userText(it);
    // A terminal address becomes the conversation's (or team member's) name.
    const from = w.addr ? nameOf(w.addr) : null, text = w.text;
    const showActs = this.hover === it.id || this.rewindFor?.id === it.id;
    // The row under the bubble is as tall as the actions, so showing them on hover moves nothing. Narrow chats get icons only.
    const tight = (this.w || 800) < 520, past = isPast(this.addr);
    const act = (id, icon, label, f, tip) => h_flex().id(id + it.id + (tight ? "i" : "")).h(22).px(tight ? 7 : 8).gap(5).items_center().rounded(6).text_size(12).text_color(t.muted).cursor_pointer().hover((h) => h.bg(t.hover).text_color(t.foreground))
      .when(Boolean(tip) || tight, (e) => e.tooltip(tip ?? label))
      .on_click((e, cx) => f(e, cx)).child(svg(ICON(icon)).size(13)).when(!tight, (e) => e.child(label));
    return v_flex().id("ub-" + it.id).self_end().max_w("78%").items_end().gap(4)
      .on_hover((on, cx) => { this.hover = on ? it.id : (this.hover === it.id ? null : this.hover); cx.notify(); })
      .when(Boolean(from), (e) => e.child(div().max_w_full().truncate().text_size(11).text_color(t.dim).child("from " + from)))
      .child(div().max_w_full().min_w(0).overflow_hidden().rounded_tl(14).rounded_tr(14).rounded_bl(14).rounded_br(4).bg(t.raised).py(10).px(14).text_size(14).line_height(1.5).text_color(t.foreground).child(this.plainText("ubt-" + it.id, text)))
      .child(h_flex().flex_wrap().justify_end().gap(6).items_center().min_h(28)
        .when(showActs, (e) => e.child(h_flex().p(2).gap(0).rounded(8).border(1).border_color(t.border).bg(t.surface)
          .when(!past, (e2) => e2.child(act("rw-", "rewind", "Rewind", (_e, cx) => { this.rewindFor = { id: it.id, item: it }; cx.notify(); }))
          .child(act("ed-", "edit", "Edit", (_e, cx) => { const to = this.addr; this.rewind(it, "chat", (here) => { if (here) { this.input.set_value(joinDraft(it.text, this.input.value())); this.input.focus(); } else try { localStorage.setItem("draft:" + to, joinDraft(it.text, localStorage.getItem("draft:" + to))); } catch {} }, cx); })))
          .child(act("fk-", "fork", "Fork", () => this.fork(it), "Fork: a new tab that continues this whole conversation from its latest point"))
          .child(act("cp-", "copy", "Copy", (_e, cx) => { cx.write_to_clipboard(it.text); }))))
        // Frugal's verdict for this message: effort, score and confidence, kept per message.
        // The actions take the verdict's place while they show: the row stays one line at any width, so nothing moves.
        .when(Boolean(v) && !showActs, (e) => e.child(div().text_size(11).font_family(mono).text_color(t.dim)
          .child("Frugal · " + (v.effort ? effortName(v.effort) : "Default") + (v.score != null ? " · " + Number(v.score).toFixed(2) + " · conf " + Number(v.confidence ?? 0).toFixed(2) : "") + (v.source === "inherited" ? " · kept" : v.source === "escalated" ? " · raised" : ""))))
        .child(div().text_size(11).font_family(mono).text_color(t.dim).child(it.ts ? (v && !showActs ? "· " : "") + hhmm(it.ts) : "")));
  }

  rewindCard(t) {
    const r = this.rewindFor;
    const opt = (k, label, sub) => h_flex().id("ro-" + k).p(10).gap(10).items_start().rounded(8).border(1).border_color(this.rewindMode === k ? t.accent : t.border).cursor_pointer()
      .on_click((_e, cx) => { this.rewindMode = k; cx.notify(); })
      .child(div().mt(2).size(14).rounded_full().border(1).border_color(this.rewindMode === k ? t.accent : t.dim).flex().items_center().justify_center().child(this.rewindMode === k ? div().size(7).rounded_full().bg(t.accent) : div()))
      .child(v_flex().gap(2).child(div().text_size(13).text_color(t.foreground).child(label)).child(div().text_size(11.5).text_color(t.dim).child(sub)));
    return v_flex().self_end().w(420).max_w("100%").p(14).gap(10).rounded(12).border(1).border_color(t.accent).bg(t.surface)
      .child(h_flex().gap(8).items_center().child(svg(ICON("rewind")).size(14).text_color(t.foreground)).child(div().text_size(14).font_semibold().text_color(t.foreground).child("Rewind to before this message?")))
      .child(div().text_size(12.5).text_color(t.muted).child("Everything after it goes away. Claude Code keeps checkpoints of the files it edited."))
      .child(opt("both", "Chat and code", "Also undo the file edits made after it")).child(opt("chat", "Chat only", "Keep the code as it is now")).child(opt("code", "Code only", "Keep the chat, undo the file edits"))
      .child(h_flex().gap(8).justify_end().child(btn(t, "rw-cancel", "Cancel", (_e, cx) => { this.rewindFor = null; cx.notify(); })).child(btn(t, "rw-go", "Rewind", (_e, cx) => this.rewind(r.item, this.rewindMode, null, cx), "primary")));
  }

  // An answer button of the approval card: as wide as the card and its label wraps (a long "Yes, and don't ask again for ..." never runs past the edge).
  dialogOpt(t, id, label, onClick, amber) {
    return div().id(id).w_full().min_w_0().min_h(30).px(11).py(6).rounded(7).flex().items_center().text_size(12.5).line_height(1.35).cursor_pointer()
      .when(amber, (e) => e.bg(t.blocked).text_color("#1a1205").font_semibold())
      .when(!amber, (e) => e.border(1).border_color(t.border).text_color(t.foreground).hover((s) => s.bg(t.hover)))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((e, cx) => { cx.stop_propagation(); onClick(e, cx); })
      .child(div().min_w_0().child(label));
  }
  dialogCard(t) {
    const d = this.dialog;
    return v_flex().w_full().min_w_0().p(14).gap(10).rounded(12).border(1).border_color(t.blocked).bg(t.blocked + "14")
      .child(h_flex().gap(8).items_center().child(div().size(9).rounded_full().bg(t.blocked)).child(div().text_size(13.5).font_semibold().text_color(t.blocked).child("The agent needs you")))
      .when(Boolean(d.question), (e) => e.child(div().min_w_0().text_size(13).line_height(1.5).text_color(t.foreground).child(d.question)))
      // What it asks about: the command, file or tool, as the terminal shows it above the question.
      .when(Boolean(d.context), (e) => e.child(v_flex().id("dlg-ctx").w_full().min_w_0().max_h(260).overflow_y_scroll().py(8).px(10).rounded(8).border(1).border_color(t.border).bg(t.background)
        .font_family(mono).text_size(12).line_height(1.5).text_color(t.muted)
        .children(String(d.context).split("\n").map((l) => div().flex_none().min_h(18).child(l || " ")))))
      .when(Boolean(d.raw), (e) => e.child(div().text_size(11.5).text_color(t.dim).child("Chatdeck couldn't read this prompt, so this is the terminal's text.")))
      .child(d.raw
        ? h_flex().flex_wrap().gap(8).children([
          btn(t, "dlg-term", "Open terminal", () => setView(this.addr, "terminal"), "amber"),
          btn(t, "dlg-enter", "Enter", (_e, cx) => this.pressShown("enter", d, cx)),
          btn(t, "dlg-esc", "Esc", (_e, cx) => this.pressShown("esc", d, cx))])
        : v_flex().w_full().min_w_0().gap(6).children(d.options.map((o, i) => this.dialogOpt(t, "dlg-" + (o.key ?? "s" + o.steps), o.label, (_e, cx) => this.pickOption(o, d, cx), i === 0))));
  }

  digestCard(t) {
    const dg = S("digest", null);
    if (!dg || dg.addr !== this.addr || dg.mode === "closed" || this.p.addr) return null;
    const fl = this.float;
    if (!fl && digestFloats(this.addr)) return null; // the floating copy shows it
    let seen = ""; try { seen = localStorage.getItem("seen:" + this.addr) ?? ""; } catch {}
    const items = (this.data?.items ?? []).filter((i) => !seen || (i.ts || "") > seen);
    const tools = items.filter((i) => i.k === "tool");
    const edits = new Set(tools.filter((i) => i.icon === "edit").map((i) => i.what));
    const texts = items.filter((i) => i.k === "text");
    const st = this.status();
    const needs = st === "blocked" ? [{ text: this.dialog?.question || "is waiting for you." }] : [];
    const done = [edits.size && "edited " + [...edits].slice(0, 3).join(", ") + (edits.size > 3 ? " and " + (edits.size - 3) + " more" : ""), tools.filter((i) => i.icon === "run").length && "ran " + tools.filter((i) => i.icon === "run").length + " commands"].filter(Boolean);
    const prog = st === "working" ? [(tools.at(-1)?.verb ?? "Working") + " " + (tools.at(-1)?.what ?? "")] : [];
    let last = texts.at(-1)?.text?.split(/(?<=[.!?])\s/)[0] ?? "Nothing new since you left.";
    // Floating, the card keeps one height while the agent works (it's placed by its size): three lines of text at most.
    if (fl && dg.mode !== "big" && last.length > 132) last = last.slice(0, 130).trimEnd() + "…";
    const big = dg.mode === "big";
    const chip = (n, label, c) => div().h(22).px(9).rounded_full().bg(c + "26").text_color(c).text_size(11.5).flex().items_center().child(n + " " + label);
    const z = Number(settings().zoom) || 1;
    const base = fl
      ? v_flex().id("dg-float").w(big ? 420 : 340).max_h(460)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()) // pinned to its corner, not dragged
        .on_size_change((s) => { this.fsz = { m: big ? "big" : "small", w: Math.round(s.width / z), h: Math.round(s.height / z) }; this.noteSize(); })
      : v_flex().absolute().right(14).bottom(14).w(big ? 420 : 340).max_h(460);
    return base.p(14).gap(10).rounded(12).border(1).border_color(t.border).bg(t.surface).shadow_lg().overflow_y_scroll()
      .child(h_flex().gap(8).items_center().child(div().text_size(13.5).font_semibold().text_color(t.foreground).child("While you were away")).child(div().flex_1().truncate().text_size(11.5).text_color(t.dim).child(convos().find((c) => c.address === this.addr)?.task ?? ""))
        .child(iconBtn(t, "dg-size", ICON(big ? "chevron-down" : "chevron"), big ? "Shrink" : "Expand", () => setS("digest", { ...dg, mode: big ? "small" : "big" }), 24))
        .child(iconBtn(t, "dg-close", ICON("close"), "Dismiss", () => { try { localStorage.setItem("seen:" + this.addr, this.data?.updated ?? ""); } catch {} setS("digest", { ...dg, mode: "closed" }); }, 24)))
      .child(h_flex().flex_wrap().gap(6).child(chip(needs.length, "need you", t.blocked)).child(chip(done.length ? tools.length : 0, "steps finished", t.done)).child(chip(prog.length, "in progress", t.working)))
      .when(!big, (e) => e.child(div().text_size(12.5).line_height(1.45).text_color(t.muted).when(fl, (x) => x.h(55).overflow_hidden()).child(last))
        .child(h_flex().gap(6).child(btn(t, "dg-all", "Show all", () => setS("digest", { ...dg, mode: "big" }), "primary"))
          .when(needs.length > 0, (x) => x.child(btn(t, "dg-next", "Answer it", (_e, cx) => { if (fl) { setS("digest", { ...dg, mode: "big" }); return; } this.stick = true; this.toBottom = 3; cx.notify(); })))))
      .when(big, (e) => e
        .when(needs.length > 0, (x) => x.child(div().text_size(11).text_color(t.blocked).child("NEEDS YOU")).children(needs.map((n) => div().text_size(13).text_color(t.foreground).child(n.text)))
          .when(Boolean(this.dialog), (y) => y.child(v_flex().w_full().min_w_0().gap(6).children(this.dialog.options.slice(0, 3).map((o, i) => this.dialogOpt(t, "dgo-" + (o.key ?? "s" + o.steps), o.label, (_e, cx) => this.pickOption(o, this.dialog, cx), i === 0))))))
        .when(done.length > 0, (x) => x.child(div().text_size(11).text_color(t.done).child("FINISHED")).children(done.map((s) => div().text_size(13).text_color(t.foreground).child(s))))
        .when(prog.length > 0, (x) => x.child(div().text_size(11).text_color(t.working).child("IN PROGRESS")).children(prog.map((s) => div().text_size(13).text_color(t.foreground).child(s))))
        .child(div().text_size(11).text_color(t.dim).child("LAST REPLY")).child(div().text_size(12.5).line_height(1.45).text_color(t.muted).child(last)));
  }

  composer(t) {
    // An ended conversation is read-only: pick it up again in a new tab.
    const past = pastOf(this.addr);
    if (past) return h_flex().w_full().gap(10).items_center().py(10).px(14).rounded(12).border(1).border_color(t.border).bg(t.background)
      .child(div().flex_1().min_w(0).text_size(13).text_color(t.muted).child("This conversation has ended. Resume it to keep going: Claude Code picks it up in a new tab."))
      .child(btn(t, "resume", "Resume", () => resumePast(past), "primary"));
    const val = this.input.value();
    const sug = !val && this.suggest && this.suggest.length < 400 ? this.suggest : null;
    const slash = val.startsWith("/") && !val.includes(" ") ? SLASH.filter(([c]) => c.startsWith(val)) : [];
    const ours = val.startsWith("/cd") && !val.includes(" ") ? filterCmds(this.cmds || mergeCmds([]), val) : []; // our own: /cd-<id>, never Claude Code's
    const st = this.status();
    const busy = st === "working" || st === "blocked";
    return v_flex().relative().w_full()
      .when(ours.length > 0, (e) => e.child(v_flex().id("cd-slash").absolute().left(0).bottom(64).w(420).max_h(300).overflow_y_scroll().p(6).rounded(12).border(1).border_color(t.border).bg(t.popover ?? t.surface).shadow_lg().children(cmdRows(t, this, ours))))
      .when(this.cmdMenu, (e) => e.child(cmdMenu(t, this)))
      .when(slash.length > 0, (e) => e.child(v_flex().absolute().left(0).bottom(64).w(380).p(6).rounded(12).border(1).border_color(t.border).bg(t.popover ?? t.surface).shadow_lg()
        .children(slash.map(([c, d]) => h_flex().id("sl-" + c).py(8).px(10).gap(12).rounded(8).cursor_pointer().hover((h) => h.bg(t.hover))
          .on_click((_e, cx) => { this.input.set_value(c + " "); this.input.focus(); cx.notify(); })
          .child(div().w(110).flex_none().font_family(mono).text_size(12.5).text_color(t.foreground).child(c)).child(div().text_size(12).text_color(t.dim).child(d))))))
      // Claude Code's suggested next prompt: click to send it; Tab in the empty box puts it there to edit first.
      .when(Boolean(sug), (e) => e.child(h_flex().w_full().pb(8).gap(6).items_center()
        .child(h_flex().id("sug").flex_shrink_1().min_w(0).h(28).pl(10).pr(4).gap(8).items_center().rounded(14).border(1).border_color(t.border).bg(t.surface).cursor_pointer()
          .hover((h) => h.bg(t.hover)).tooltip("Claude Code's suggestion: click to send it (Tab in the empty box puts it there to edit)")
          .on_click((_e, cx) => { this.suggest = null; const ls = lastSentOf(this.addr); if (ls && Date.now() - ls.at < 600000 && overlaps(sug, ls.text)) sendMessage(this.addr, ls.text, { force: true, typed: true, retry: true }); else sendMessage(this.addr, sug); // what we sent is still typed there: Enter only, never the text again
           this.stick = true; this.toBottom = 3; cx.notify(); })
          .child(div().flex_none().text_size(11).text_color(t.dim).child("Suggested"))
          .child(div().flex_shrink_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(sug))
          .child(div().flex_none().size(22).flex().items_center().justify_center().text_color(t.muted).child(svg(ICON("send")).size(12))))))
      .child(v_flex().id("composer").gap(8).py(8).px(12).rounded(12).border(1).border_color(t.border).bg(t.background)
        .on_key_down((ev, cx) => { if (ev.key === "tab" && !this.input.value() && this.suggest) { this.input.set_value(this.suggest); cx.stop_propagation(); cx.notify(); } })
        .on_drop((ev, cx) => { this.attach(this.addrNow(), ev.paths ?? []); cx.notify(); })
        .when(this.chips.length > 0, (e) => e.child(h_flex().flex_wrap().gap(6).children(this.chips.map((c) => h_flex().id("chip-" + c).h(24).px(8).gap(6).items_center().rounded(6).bg(t.raised).font_family(mono).text_size(12).text_color(t.muted)
          .child(c.replace(/\\/g, "/").split("/").pop()).child(div().id("chipx-" + c).text_color(t.dim).cursor_pointer().on_click((_e, cx) => { this.setChips(this.addr, this.chips.filter((x) => x !== c)); cx.notify(); }).child("✕"))))))
        .child(h_flex().gap(8).items_end()
          .child(iconBtn(t, "cmds", ICON("terminal"), "Commands", (_e, cx) => { this.cmdMenu = !this.cmdMenu; if (this.cmdMenu && !this.cmds) loadCmds(this, cx); cx.notify(); }))
          .child(iconBtn(t, "attach", ICON("attach"), "Attach files", (_e, cx) => { const to = this.addrNow(); cx.spawn(async (cx) => { const f = await pickFiles({ multiple: true }).catch(() => null); if (f) this.attach(to, f); cx.notify(); }); }))
          // One line sits centered beside the buttons; more lines grow upward and the buttons stay at the bottom.
          .child(v_flex().flex_1().min_w(0).min_h(28).justify_center().text_size(14).child(Textarea.new(this.input)))
          .child(div().id("send").flex_none().h(28).px(11).rounded(8).bg(t.solid ?? t.accent).text_color(t.solid_foreground ?? "#ffffff").text_size(12.5).flex().items_center().gap(6).cursor_pointer()
            .tooltip(busy ? "The agent is busy: this waits in the queue" : "Send").on_click((_e, cx) => this.submit(cx))
            .child(busy ? "Queue" : "Send").child(svg(ICON("send")).size(13)))
          .when(st === "working", (e) => e.child(div().id("stop").flex_none().size(28).rounded(7).border(1).border_color(t.border).text_color(t.foreground).flex().items_center().justify_center().cursor_pointer()
            .hover((h) => h.bg(t.hover)).tooltip("Stop the agent").on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => interrupt(this.addr))
            .child(svg(ICON("stop")).size(14))))));
  }

  render(cx) {
    const t = theme();
    if (this.float) return this.digestCard(t) ?? div();
    const addr = this.addr;
    const cv = convos().find((c) => c.address === addr);
    const st = this.status();
    const narrow = (this.w || 800) < 560;
    const pad = this.p.compact || (this.w || 800) < 520 ? 14 : 28;
    if (!addr) return v_flex().size_full().items_center().justify_center().gap(10).bg(t.surface).rounded(12).border(1).border_color(t.border)
      .child(div().text_size(15).text_color(t.foreground).child("No conversations yet")).child(div().text_size(12.5).text_color(t.dim).child("Start an agent with + next to a space in the sidebar."));
    if (cv && !cv.isClaude) return v_flex().size_full().items_center().justify_center().gap(10).bg(t.surface).rounded(12).border(1).border_color(t.border)
      .child(div().text_size(15).text_color(t.foreground).child(cv.appName + " doesn't keep a log the chat can read"))
      .child(btn(t, "to-term", "Show its terminal", () => setView(addr, "terminal"), "primary"));
    const all = this.turns();
    const earlier = Math.max(0, all.length - (this.shown || TURNS_SHOWN));
    const turns = earlier ? all.slice(earlier) : all;
    // Older turns than the ones read: the log has more (only the ones on screen are read).
    const more = earlier > 0 || Boolean(this.data?.earlier);
    const q = S("queue", {})[addr] || [];
    const body = [];
    // The empty and loading states sit well below the top, centered, rather than against the edge.
    if (!this.data) body.push(div().pt(56).w_full().text_center().text_size(13).text_color(t.dim).child("Loading the conversation…"));
    else if (this.data.none || this.data.error) body.push(div().pt(56).w_full().text_center().text_size(13).line_height(1.5).text_color(t.dim).child(this.data.error ? "Couldn't read the session log: " + this.data.error
      : !isClaudeTerm(addr) ? nameOf(addr) + " isn't running Claude Code, so there's no chat to show. What you send below still goes to its terminal."
      : "No messages yet. Say what you want done below."));
    if (more) body.push(h_flex().id("earlier").self_center().h(28).px(12).gap(6).items_center().rounded(14).border(1).border_color(t.border).cursor_pointer()
      .text_size(12).text_color(t.muted).hover((h) => h.bg(t.hover))
      .on_click((_e, cx) => { this.shown = (this.shown || TURNS_SHOWN) + TURNS_SHOWN; this.stick = false; this.wheelAt = Date.now(); if (all.length < this.shown) this.kick(cx); cx.notify(); })
      .child(earlier ? "Show " + Math.min(earlier, TURNS_SHOWN) + " earlier turns" : "Show earlier turns"));
    turns.forEach((turn, ti) => {
      const lastTurn = ti === turns.length - 1;
      if (turn.compact) { body.push(this.compactCard(t, turn.compact, turn.id)); return; }
      if (turn.user) {
        body.push(this.userBubble(t, turn.user, lastTurn));
        if (this.rewindFor?.id === turn.user.id) body.push(this.rewindCard(t));
      }
      const finished = !lastTurn || st !== "working";
      const s = this.summary(turn);
      // One step is shown as itself; two or more fold into a summary, live turns too.
      const folded = s.count > 1 && !this.openTurns.has(turn.id);
      const live = !finished;
      const lastTool = live ? turn.items.filter((i) => i.k === "tool").at(-1) : null;
      const showLive = Boolean(lastTool) && !narrow;
      const texts = turn.items.filter((i) => i.k === "text");
      if (folded) {
        // The reply stays; the steps fold into one line.
        const lastText = texts.at(-1);
        body.push(h_flex().id("sum-" + turn.id).w_full().min_w(0).py(11).px(16).gap(10).items_center().rounded(10).border(1).border_color(t.border).bg(t.surface).cursor_pointer().hover((h) => h.bg(t.hover))
          .on_click((_e, cx) => { this.openTurns.add(turn.id); this.stick = false; this.wheelAt = Date.now(); cx.notify(); })
          .when(!live, (e) => e.child(svg(ICON("chevron")).size(12).flex_none().text_color(t.dim)))
          // A still dot, not a spinner: any animation redraws the whole Herdr window about 30 times a second.
          .when(live, (e) => e.child(div().size(12).flex_none().flex().items_center().justify_center().child(dot(t.working, 8))))
          // The counts give way first (they truncate); the numbers and "Show steps" never leave the card.
          // The step in progress only shows where there's room for it.
          .child(div().when(showLive, (e) => e.flex_none().max_w("55%")).when(!showLive, (e) => e.flex_shrink_1().min_w(0)).truncate().text_size(13).text_color(t.foreground).child(s.text))
          .when(s.add + s.del > 0, (e) => e.child(div().flex_none().font_family(mono).text_size(12).text_color(t.done).child("+" + s.add + " −" + s.del)))
          .when(s.failed > 0, (e) => e.child(div().flex_none().text_size(11.5).text_color(t.blocked).child(s.failed + " failed")))
          .when(showLive, (e) => e.child(div().flex_1().w(0).min_w(0).truncate().text_size(12.5).text_color(t.dim).child("· " + [lastTool.verb, lastTool.what].filter(Boolean).join(" "))))
          .when(!showLive, (e) => e.child(div().flex_1()))
          .child(div().flex_none().text_size(12).text_color(t.dim).child(narrow ? "Show" : "Show steps")));
        if (lastText) body.push(div().w_full().max_w(720).min_w(0).overflow_hidden().text_size(14).line_height(1.6).text_color(t.foreground).child(TextView.markdown("md-" + lastText.id + turn.id, cached("ka", lastText.text, keepAngles)).selectable(true).on_link_click(openLink)));
      } else {
        if (s.count > 1 && this.openTurns.has(turn.id)) body.push(h_flex().id("hide-" + turn.id).gap(6).items_center().cursor_pointer().text_size(12).text_color(t.dim).on_click((_e, cx) => { this.openTurns.delete(turn.id); cx.notify(); }).child(svg(ICON("chevron-down")).size(12)).child("Hide steps"));
        turn.items.forEach((it, ii) => {
          if (it.k === "text") body.push(div().w_full().max_w(720).min_w(0).overflow_hidden().text_size(14).line_height(1.6).text_color(t.foreground).child(TextView.markdown("md-" + turn.id + "-" + ii, cached("ka", it.text, keepAngles)).selectable(true).on_link_click(openLink)));
          else if (it.k === "tool") body.push(this.toolLine(t, it));
          else if (it.k === "checkpoint") body.push(h_flex().gap(10).items_center().text_size(11.5).text_color(t.dim)
            .child(div().flex_1().h(1).bg(t.border)).child(svg(ICON("rewind")).size(12)).child("Checkpoint" + (it.ts ? " · " + hhmm(it.ts) : ""))
            .when(Boolean(turn.user) && !isPast(this.addr), (e) => e.child(div().id("cpr-" + turn.id + ii).h(22).px(8).rounded(6).border(1).border_color(t.border).flex().items_center().text_color(t.muted).cursor_pointer().hover((h) => h.bg(t.hover))
              .on_click((_e, cx) => this.rewind(turn.user, "code", null, cx)).child("Restore")))
            .child(div().flex_1().h(1).bg(t.border)));
          else if (it.k === "system") body.push(div().self_center().text_size(11.5).text_color(t.dim).child(it.text));
        });
      }
    });
    if (this.dialog) body.push(this.dialogCard(t));
    if (st === "working") body.push(h_flex().gap(10).items_center()
      .child(div().size(13).flex_none().flex().items_center().justify_center().child(dot(t.working, 8)))
      .child(div().flex_none().text_size(13.5).text_color(t.muted).child(this.activity?.verb || "Working…"))
      .when(Boolean(this.activity?.parts?.length), (e) => e.child(div().flex_1().min_w(0).truncate().font_family(mono).text_size(12).text_color(t.dim).child(this.activity.parts.join(" · "))))
      .when(!this.activity?.parts?.length, (e) => e.child(div().flex_1())));
    if (this.notice) body.push(h_flex().py(10).px(14).gap(10).items_center().rounded(10).border(1).border_color(this.notice.kind === "fail" ? t.blocked : t.border).bg(t.surface)
      .child(div().flex_1().text_size(12.5).text_color(t.foreground).child(this.notice.text)).child(iconBtn(t, "nt-x", ICON("close"), "Dismiss", (_e, cx) => { this.notice = null; cx.notify(); }, 24)));
    // On its way: hc types it once the terminal is quiet (and holds it while a draft is typed in the terminal itself).
    let sending = sendingOf(addr);
    // Already in the transcript: delivered. Don't show "Sending…" for it, and let the queue behind it go.
    if (sending && inTranscript(sending, this.turns())) { const sid = sending.id; sending = null; cx.timer.after(0, () => clearSending(addr, sid)); }
    if (sending) body.push(v_flex().self_end().max_w("72%").items_end().gap(4)
      .child(div().rounded_tl(14).rounded_tr(14).rounded_bl(14).rounded_br(4).bg(t.raised).py(10).px(14).text_size(14).text_color(t.muted).child(sending.text))
      .child(h_flex().gap(6).items_center().child(dot(t.dim, 6))
        .child(div().text_size(11).text_color(t.dim).child(Date.now() - sending.at > 6000 ? "Sending… waiting for the terminal (an unsent draft typed there holds it)" : "Sending…"))));
    if (q.length) {
      const failedN = q.filter((x) => x.failed).length;
      body.push(h_flex().self_end().gap(10).items_center().text_size(12).text_color(t.dim).child(q.length + " queued · " + (failedN ? "one didn't send" : "sends when this turn ends"))
        .child(btn(t, "q-all", "Send all now", (_e, cx) => { // One that is typed in the terminal already only needs Enter: it goes by itself, the others right after it, as one message.
          const typed = q.find((x) => x.typed), rest = q.filter((x) => x !== typed), all = rest.map((x) => x.text).join("\n\n"), interrupt = this.status() === "working";
          patchS("queue", addr, typed && rest.length ? [{ id: rest[0].id, text: all }] : undefined);
          if (typed) sendMessage(addr, typed.text, { id: typed.id, force: true, queued: true, interrupt, typed: true }); else sendMessage(addr, all, { force: true, queued: true, interrupt }); })));
      q.forEach((m, i) => body.push(v_flex().self_end().max_w("72%").items_end().gap(4)
        .child(div().rounded_tl(14).rounded_tr(14).rounded_bl(14).rounded_br(4).border(1).border_dashed().border_color(m.failed ? t.blocked : t.dim).py(10).px(14).text_size(14).text_color(t.muted).child(m.text))
        .child(h_flex().gap(4).items_center().child(div().text_size(11).text_color(m.failed ? t.blocked : t.dim).child(m.failed ? "Couldn't send: " + m.failed : "Queued " + (i + 1) + " of " + q.length))
          .child(btn(t, "qn-" + m.id, "Send now", (_e, cx) => this.queueOp("now", m.id, cx), "primary"))
          .when(i > 0, (e) => e.child(iconBtn(t, "qu-" + m.id, "↑", "Move up", (_e, cx) => this.queueOp("up", m.id, cx), 24)))
          .child(iconBtn(t, "qe-" + m.id, ICON("edit"), "Edit", (_e, cx) => this.queueOp("edit", m.id, cx), 24))
          .child(iconBtn(t, "qr-" + m.id, ICON("close"), "Remove", (_e, cx) => this.queueOp("remove", m.id, cx), 24)))));
    }
    const rows = body.map((el, i) => v_flex().w_full().min_w(0).max_w(820).mx_auto().px(pad).child(el));
    if (rows.length !== this.count) { if (this.stick && rows.length > this.count) this.toBottom = Math.max(this.toBottom, 2); this.count = rows.length; }
    // A request is used once, after layout; repeat it over a few frames so late layout (Markdown) doesn't leave it short.
    // Nothing to scroll to yet (no messages, or a notice): leave the list at the top, or the padding scrolls away and cuts the text.
    if (this.toBottom > 0 && rows.length && !turns.length) { this.scroll.scroll_to_item(0); this.toBottom = 0; }
    if (this.toBottom > 0 && rows.length) { this.scroll.scroll_to_item(rows.length); this.toBottom--; }
    const dg = this.digestCard(t);
    const fold = this.arts?.addr === addr ? artifactsFold(t, "arts", this.arts.items, this.arts, { withWho: this.arts.team }) : null;
    return v_flex().id("chat").size_full().relative().bg(t.surface).rounded(12).border(1).border_color(t.border).overflow_hidden()
      .on_size_change((s, cx) => { const z = Number(settings().zoom) || 1; const w = Math.round(s.width / z); if (Math.abs(w - (this.w ?? 0)) > 2) { this.w = w; if (this.stick) this.toBottom = Math.max(this.toBottom, 3); cx.notify(); } })
      .when(Boolean(fold), (e) => e.child(div().flex_none().w_full().max_w(760).self_center().px(pad).pt(10).child(fold)))
      .child(v_flex().id("chat-scroll").flex_1().min_h(0).w_full().overflow_y_scroll().track_scroll(this.scroll).pt(24).pb(8).gap(14)
        .on_scroll_wheel(() => { this.wheelAt = Date.now(); })
        .children(rows)
        .child(div().h(1).w_full()))
      // "Jump to bottom" sits centered just above the reply box, inside the chat's column: clear of the Stop
      // button, and only while you've scrolled away (never while the chat is following along).
      .child(div().relative().w_full().max_w(820).mx_auto().px(pad).pt(10).pb(14)
        .when(Boolean(this.showJump), (e) => e.child(h_flex().absolute().left(0).right(0).top(-30).justify_center()
          .child(h_flex().id("jump").h(30).px(12).gap(6).items_center().rounded_full().border(1).border_color(t.border).bg(t.raised).shadow_lg()
            .text_size(12.5).text_color(t.foreground).cursor_pointer().hover((h) => h.bg(t.hover))
            .on_click((_e, cx) => { this.stick = true; this.wheelAt = 0; this.toBottom = 3; this.atEnd = true; this.showJump = false; cx.notify(); })
            .child(svg(ICON("chevron-down")).size(13)).child(st === "working" ? "Jump to latest" : "Jump to bottom"))))
        .child(this.composer(t)))
      .when(Boolean(dg), (e) => e.child(dg))
      .when(Boolean(this.cmdModal), (e) => e.child(cmdModalView(t, this)));
  }
}
