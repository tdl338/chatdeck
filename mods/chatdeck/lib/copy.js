// Copying out of a conversation: the code blocks in a reply, whole replies, tool steps, the whole chat and the terminal's text.
// The rules (what a code block is, what a step's code is) take plain values and are tested in scripts/test-copy.mjs. The Copy menu
// (part "copy") is the button beside Chat / Split / Terminal: it reaches the same things from a terminal, where nothing can be clicked.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, props, closeOverlay, openOverlay, hc, exec } from "herdr";
import { BIN, ICON, btn, mono, isPast, convos, helperJob, transcript, transcriptPath, screen } from "./common.js";

// A reply as its pieces, in order: { k: "md", text } and { k: "code", lang, code }. The code is exactly what was written between the
// fences, less the indent the fence itself has (a block inside a numbered list). A block with no closing fence runs to the end.
export function splitBlocks(md) {
  const lines = String(md ?? "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let prose = [], strip = 0;
  const flush = () => { if (prose.some((l) => l.trim())) out.push({ k: "md", text: prose.join("\n").replace(/^(?:[ \t]*\n)+|\s+$/g, "") }); prose = []; };
  const dedent = (l, n) => { let i = 0; while (i < n && l[i] === " ") i++; return l.slice(i); };
  for (let i = 0; i < lines.length; i++) {
    const m = /^( *)(`{3,}|~{3,})(.*)$/.exec(lines[i]);
    if (!m || (m[2][0] === "`" && m[3].includes("`"))) {
      // Text after a block in a list keeps the list's indent, and on its own that would read as code. Where the list goes on
      // ("2. …") it needs an empty line before it: a list that doesn't start at 1 can't start in the middle of a paragraph.
      if (strip && lines[i].trim() && !lines[i].startsWith(" ".repeat(strip))) { strip = 0; if (prose.at(-1)?.trim()) prose.push(""); }
      prose.push(dedent(lines[i], strip));
      continue;
    }
    flush();
    const indent = m[1].length, end = new RegExp("^ *" + m[2][0] + "{" + m[2].length + ",}[ \\t]*$");
    const code = [];
    for (i++; i < lines.length && !end.test(lines[i]); i++) code.push(dedent(lines[i], indent));
    out.push({ k: "code", lang: m[3].trim().split(/[\s{]/)[0] || "", code: code.join("\n") });
    strip = indent;
  }
  flush();
  return out;
}
export const codeBlocks = (md) => splitBlocks(md).filter((b) => b.k === "code");
// The block as Markdown again, fenced with more ticks than it holds. No language: Herdr would write it in the block, and the frame has it.
export const fenced = (b) => { const n = Math.max(2, ...[...b.code.matchAll(/`+/g)].map((m) => m[0].length)) + 1; const f = "`".repeat(n); return f + "\n" + b.code + "\n" + f; };

// The log reader cuts long text for the chat and ends it with "…". Those are read again in full before copying.
export const maybeCut = (s) => String(s ?? "").endsWith("…");

// What you'd want from a step: the file it wrote, the new text of an edit, the command it ran; else everything it was given.
export function stepCode(name, input, detail) {
  const i = input || {};
  const str = (v) => (typeof v === "string" ? v : null);
  if (name === "Write") return str(i.content) ?? detail;
  if (name === "Edit") return str(i.new_string) ?? detail;
  if (name === "MultiEdit" && Array.isArray(i.edits)) return i.edits.map((e) => str(e?.new_string) ?? "").join("\n\n");
  if (name === "NotebookEdit") return str(i.new_source) ?? detail;
  return detail;
}
export const isFileStep = (name) => ["Write", "Edit", "MultiEdit", "NotebookEdit"].includes(name);
export const stepLabel = (it) => (it.name === "Write" ? "Copy file" : isFileStep(it.name) ? "Copy new text" : it.icon === "run" ? "Copy command" : "Copy");

// A terminal pads its lines and leaves empty rows under the prompt.
export const tidyScreen = (s) => String(s ?? "").replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/\s+$/, "")).join("\n").replace(/^\n+|\n+$/g, "");

// The rows of the Copy menu: every code block in the replies, the newest first.
export function codeRows(items, max = 40) {
  const rows = [];
  for (let i = (items ?? []).length - 1; i >= 0 && rows.length < max; i--) {
    if (items[i].k !== "text") continue;
    const bs = codeBlocks(items[i].text);
    for (let n = bs.length - 1; n >= 0 && rows.length < max; n--) {
      if (!bs[n].code.trim()) continue;
      const lines = bs[n].code.split("\n"), more = n === bs.length - 1 && maybeCut(items[i].text) ? "+" : ""; // cut in the chat: there is more of it
      rows.push({ item: items[i], n, code: bs[n].code, first: lines.find((l) => l.trim()).trim(), meta: [bs[n].lang, lines.length + more + (lines.length === 1 && !more ? " line" : " lines")].filter(Boolean).join(" · ") });
    }
  }
  return rows;
}

// Runs the log reader for text in full: one item (by id), or with no id the whole conversation as text. Null when it can't be read.
async function readFull(path, id, cx) {
  if (!path) return null;
  const args = [path, "--full", id ?? "all"];
  try {
    const raw = (await helperJob("transcript", args, 20000, cx)) ?? (await exec("node", [BIN() + "/transcript.mjs", ...args], { timeout: 30000 })).stdout;
    const d = JSON.parse(raw);
    return d?.full && Array.isArray(d.items) ? d : null;
  } catch { return null; }
}
// A message in full. Several can share an id, so the one that starts with what the chat has is the one.
export async function fullText(path, it, cx) {
  if (!maybeCut(it.text)) return { text: it.text };
  const start = it.text.slice(0, -1);
  const f = (await readFull(path, it.id, cx))?.items.find((x) => x.k === it.k && x.text.startsWith(start));
  return f ? { text: f.text } : { text: it.text, part: true };
}
export async function fullBlock(path, it, n, cx) {
  const shown = codeBlocks(it.text)[n]?.code ?? "";
  if (!maybeCut(it.text)) return { text: shown };
  const f = await fullText(path, it, cx);
  return { text: codeBlocks(f.text)[n]?.code ?? shown, part: f.part };
}
export async function fullStep(path, it, what, cx) {
  const shown = what === "result" ? it.result : it.detail;
  if (!maybeCut(shown) && !(what === "code" && isFileStep(it.name))) return { text: shown ?? "" };
  const f = (await readFull(path, it.id, cx))?.items.find((x) => x.k === "tool");
  if (!f) return { text: shown ?? "", part: true };
  return { text: (what === "result" ? f.result : stepCode(f.name, f.input, f.detail)) ?? "" };
}
export async function fullChat(path, cx) {
  const d = await readFull(path, null, cx);
  return d ? { text: d.items.map((x) => (x.k === "user" ? "You:\n" : "Claude:\n") + x.text).join("\n\n") } : null;
}
async function terminalText(addr, lines) {
  if (!lines) return tidyScreen(await screen(addr));
  try { return tidyScreen((await hc(["read", addr, "--lines", String(lines)])).stdout); } catch { return ""; }
}

// Copies what get() answers ({ text, part }) and shows it for a moment on the button that was pressed (view.copied = { key, word }).
export function copyWith(view, key, get, cx) {
  cx.spawn(async (cx) => {
    let r = null;
    try { r = await get(cx); } catch {}
    const ok = Boolean(r && r.text);
    if (ok) cx.write_to_clipboard(r.text);
    const mark = (view.copied = { key, word: !ok ? "Nothing to copy" : r.part ? "Copied the part shown" : "Copied" });
    cx.notify();
    await cx.sleep(ok && !r.part ? 1500 : 4000);
    if (view.copied === mark) { view.copied = null; cx.notify(); }
  });
}
export function copyBtn(t, view, key, label, get) {
  const done = view.copied?.key === key ? view.copied.word : null;
  return h_flex().id(key).flex_none().h(22).px(7).gap(5).items_center().rounded(6).text_size(11.5).text_color(done ? t.foreground : t.dim).cursor_pointer().hover((h) => h.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); copyWith(view, key, get, cx); })
    .child(svg(ICON("copy")).size(12).flex_none()).child(done ?? label);
}

export const openCopy = (addr) => openOverlay({ mod: "chatdeck", props: { part: "copy", addr }, kind: "popup", at: "top", offset: 40, width: 480, height: 460 });

const HISTORY = 2000; // lines above the screen for "with history"

export class CopyMenu extends View {
  init(_p, cx) {
    this.p = props() ?? {};
    this.copied = null;
    this.rows = null; // code blocks, once the conversation is read
    this.last = null;
    const cv = convos().find((c) => c.address === this.p.addr);
    this.term = !isPast(this.p.addr);
    this.chat = !cv || cv.isClaude;
    if (this.chat) cx?.spawn(async (cx) => { await this.load(cx); cx.notify(); });
    else this.rows = [];
  }
  async load(cx) {
    try {
      this.path = await transcriptPath(this.p.addr);
      const d = await transcript(this.path, 40, cx);
      this.last = d?.items?.findLast((i) => i.k === "text") ?? null;
      this.rows = codeRows(d?.items);
      this.chat = Boolean(d?.items?.length);
    } catch { this.rows = []; this.chat = false; }
  }
  render() {
    const t = theme(), addr = this.p.addr;
    const row = (key, main, meta, get, code) => {
      const done = this.copied?.key === key ? this.copied.word : null;
      return h_flex().id(key).flex_none().h(32).px(14).gap(10).items_center().cursor_pointer().hover((h) => h.bg(t.hover))
        .on_click((_e, cx) => copyWith(this, key, get, cx))
        .child(svg(ICON("copy")).size(13).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().text_size(code ? 12 : 13).when(Boolean(code), (e) => e.font_family(mono)).text_color(t.foreground).child(main))
        .child(div().flex_none().text_size(11.5).text_color(done ? t.foreground : t.dim).child(done ?? meta));
    };
    const head = (text) => div().flex_none().px(14).pt(10).pb(2).text_size(11.5).font_semibold().text_color(t.dim).child(text);
    const note = (text) => div().flex_none().px(14).py(6).text_size(12.5).line_height(1.45).text_color(t.muted).child(text);
    const list = v_flex().id("cp-list").flex_1().min_h(0).pb(8).overflow_y_scroll();
    if (this.chat) {
      list.child(head("Chat"))
        .when(Boolean(this.last), (e) => e.child(row("cp-last", "Last reply", "", (cx) => fullText(this.path, this.last, cx))))
        .child(row("cp-chat", "Whole conversation", "", (cx) => fullChat(this.path, cx)));
    }
    if (this.term) {
      list.child(head("Terminal"))
        .child(row("cp-screen", "What's on screen", "", async () => ({ text: await terminalText(addr, 0) })))
        .child(row("cp-history", "Screen and history", "up to " + HISTORY + " lines", async () => ({ text: await terminalText(addr, HISTORY) })));
    }
    if (this.chat) {
      list.child(head("Code, newest first"));
      if (!this.rows) list.child(note("Loading…"));
      else if (!this.rows.length) list.child(note("No code blocks in the recent replies."));
      else list.children(this.rows.map((r, i) => row("cp-code-" + i, r.first, r.meta, (cx) => fullBlock(this.path, r.item, r.n, cx), true)));
    }
    return v_flex().id("copy").size_full().bg(t.popover ?? t.surface)
      .child(div().flex_none().px(14).pt(14).pb(4).text_size(14).font_semibold().text_color(t.foreground).child("Copy"))
      .child(list)
      .child(h_flex().flex_none().px(14).py(10).gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().flex_1().min_w(0).text_size(11.5).line_height(1.4).text_color(t.dim).child(this.term ? "To copy part of a terminal, hold Shift and drag over it." : ""))
        .child(btn(t, "cp-close", "Done", () => closeOverlay(this.p.overlay), "primary")));
  }
}
