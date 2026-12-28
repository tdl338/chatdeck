// The list above a message box while its text is the first word of a command ("/gri"): the skills and commands the conversation has. One for
// every box a message to a conversation is typed in (lib/chat.js: ordinary conversations, a lead's and a member's; lib/coord.js: the bar under
// the map). Arrow keys and Enter, or a click, put the command into the box; it is sent like any other text.
import { div } from "gpui-kit";
import { v_flex, ScrollHandle } from "gpui-base";
import { askWord, putText } from "./common.js";
import { menuBox, menuRows } from "./cmds.js";
import { matching, typing } from "../bin/slash.mjs";

const ask = askWord("slashio.mjs", 30000);
const FRESH = 60000; // a plugin switched on or off shows up within a minute
const known = new Map(); // folder -> { at, rows, why, busy }: what Claude Code answered, shared by all boxes
function look(folder, cx) {
  const k = known.get(folder) ?? {}; known.set(folder, k);
  if (k.busy || (k.at && Date.now() - k.at < FRESH)) return;
  k.busy = true;
  cx.spawn(async (cx) => {
    const r = await ask("list", { cwd: folder });
    k.busy = false; k.at = Date.now(); k.why = r?.ok ? null : r?.why ?? "Couldn't ask Claude Code for its commands.";
    if (r?.ok) k.rows = r.rows;
    cx.notify();
  });
}
// The keys go to the list only while it is open: the box then sits in this context, and these win over the box's own.
const KEYS = { up: "up", down: "down", enter: "pick", tab: "pick", escape: "shut" };
let bound = false;

export class SlashList {
  /** input: the box. folder(): where its conversation works, or null (then there is no list). more(): rows of Chatdeck's own; own(cmd, cx) runs one. */
  constructor(input, { folder, more = () => [], own }) { Object.assign(this, { input, folder, more, own, sel: 0, shut: false, scroll: ScrollHandle.new() }); }
  /** The box's text changed. */
  changed(cx) {
    const v = this.input.value(); this.sel = 0; this.shut = false; this.scroll.scroll_to_item(0);
    if (!typing(v) || !this.folder()) return;
    if (!bound) { cx.bind_keys(Object.entries(KEYS).map(([keystroke, a]) => ({ keystroke, action: "slash-" + a, context: "SlashList > Input" }))); bound = true; }
    look(this.folder(), cx);
  }
  /** { rows, note } while it is open, else null. */
  open() {
    const v = this.input.value(), folder = !this.shut && typing(v) && this.folder(); if (!folder) return null;
    const k = known.get(folder), rows = matching([...(k?.rows ?? []), ...this.more()], v), note = k?.rows ? null : k?.why ?? "Asking Claude Code for its commands…";
    return rows.length || note ? { rows, note } : null;
  }
  move(by, cx) { const n = this.open()?.rows.length; if (!n) return; this.sel = (this.sel + by + n) % n; this.scroll.scroll_to_item(this.sel); cx.notify(); }
  pick(i, cx) {
    const r = this.open()?.rows[i]; if (!r) return;
    if (r.own) { this.input.set_value(""); this.own(r.own, cx); } else putText(this.input, r.name + " ");
    cx.notify();
  }
  /** The box (el) with the list above it. */
  around(t, el) {
    const o = this.open(), act = { up: (cx) => this.move(-1, cx), down: (cx) => this.move(1, cx), pick: (cx) => this.pick(this.sel, cx), shut: (cx) => { this.shut = true; cx.notify(); } };
    let box = v_flex().relative().w_full();
    if (!o) return box.child(el);
    // Without a row there is nothing to pick: Enter then sends, as always.
    if (o.rows.length) { box = box.key_context("SlashList"); for (const [a, f] of Object.entries(act)) box = box.on_action("slash-" + a, (_e, cx) => f(cx)); }
    return box.child(menuBox(t).child(v_flex().id("slash-rows").gap(2).max_h(300).overflow_y_scroll().track_scroll(this.scroll)
      .children(menuRows(t, o.rows.map((r) => ({ id: r.name, name: r.name, what: r.what, side: r.hint })), (i, cx) => this.pick(i, cx), this.sel))
      .when(Boolean(o.note), (e) => e.child(div().py(7).px(10).text_size(12).text_color(t.dim).child(o.note))))).child(el);
  }
}
