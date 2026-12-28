// Chat commands in the reply box: a button next to the paperclip opens the list (built-ins and your own, chatdeck-data/commands/<id>.json);
// typing "/" shows them too, after Claude Code's (lib/slash.js). Picking a prompt puts it into the reply box, "Summarise since I left" opens the digest card, a team
// command is checked against the task-board gate first and shows the exact command before it runs. Add / edit / delete in the form modal.
// The pure parts are bin/commands.mjs; reading, writing and running is bin/commandsio.mjs (through exec).
import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, Textarea, TextareaState } from "gpui-base";
import { exec, terminals } from "herdr";
import { S, setS, BIN, btn, mono, putText } from "./common.js";
import { merge, fill, slashName, commandLine, splitLine, GATES } from "../bin/commands.mjs";

// As long as commandsio.mjs itself lets a command run, and a little more.
const io = async (args) => { try { return JSON.parse((await exec("node", [BIN() + "/commandsio.mjs", ...args], { timeout: 2010000 })).stdout || "null") ?? { ok: false, why: "no answer" }; } catch { return { ok: false, why: "could not run it" }; } };

// Read the list once (when the chat opens, and after a change), never while drawing.
export function loadCmds(v, cx) {
  if (v.cmdBusy) return; v.cmdBusy = true;
  io(["list"]).then((r) => { v.cmds = Array.isArray(r) ? r : merge([]); v.cmdBusy = false; cx.notify(); });
}
const cwdOf = (v) => v.data?.cwd || "";
// The team this chat belongs to: its terminal's label (the chat page itself is not told a team).
const teamOf = (v) => terminals().find((x) => x.address === v.addr)?.labels?.team || v.p?.team || "chatdeck";

export function runCmd(v, c, cx) {
  v.cmdMenu = false;
  if (/^\/cd\S*$/.test(v.input.value().trim())) v.input.set_value(""); // what was typed to find the command
  if (c.kind === "prompt") {
    const text = fill(c.text, { cwd: cwdOf(v), file: v.chips[0] || "" }), cur = v.input.value();
    putText(v.input, cur ? cur + "\n" + text : text); cx.notify(); return;
  }
  if (c.kind === "action") { setS("digest", { addr: v.addr, mode: "big", at: Date.now() }); cx.notify(); return; }
  // A team command: ask the gate first (nothing runs here), then the confirm dialog shows exactly what will run.
  // It belongs to the chat it was picked in, also when another one is shown by the time Run is pressed.
  const at = { addr: v.addr, team: teamOf(v), cwd: cwdOf(v) }, m = v.cmdModal = { kind: "wait", c, at }; cx.notify();
  io(["plan", c.id, "--team", at.team, "--cwd", at.cwd]).then((p) => {
    if (v.cmdModal !== m) return; // closed, or another chat is shown: nothing runs
    if (!p.ok) { v.cmdModal = null; v.notice = { kind: "fail", text: c.name + ": " + (p.why || "could not run") + (p.line ? " (" + p.line + ")" : "") }; cx.notify(); return; }
    v.cmdModal = c.needs_confirm === false ? null : { kind: "confirm", c, line: p.line, at };
    if (!v.cmdModal) doRun(v, c, at, cx); else cx.notify();
  });
}
/** Runs a team command that was checked and confirmed: { ok, why }. */
export async function runTeamCommand(id, team, cwd) {
  const r = await io(["run", id, "--team", team || "chatdeck", "--cwd", cwd]);
  return { ok: r.ok, why: r.ok ? null : (r.why || "failed (" + r.code + ")") + " " + (r.output || "").slice(-200) };
}
// How a command goes, for the chat it was run in: shown there also when another chat was looked at meanwhile.
const late = new Map();
export const lateNotice = (addr) => { const n = late.get(addr) || null; if (n && !n.running) late.delete(addr); return n; };
function doRun(v, c, at, cx) {
  const run = { kind: "info", text: c.name + ": running…", running: true }; late.set(at.addr, run);
  v.cmdModal = null; if (v.addr === at.addr) v.notice = run; cx.notify();
  runTeamCommand(c.id, at.team, at.cwd).then((r) => { const n = { kind: r.ok ? "info" : "fail", text: c.name + ": " + (r.ok ? "done." : r.why) }; if (v.addr === at.addr) { late.delete(at.addr); v.notice = n; } else late.set(at.addr, n); cx.notify(); });
}

// ---- lists above a message box: Commands (the button) and "/" (lib/slash.js)
export const menuBox = (t) => v_flex().absolute().left(0).right(0).max_w(520).bottom("100%").mb(8).p(6).gap(2).rounded(12).border(1).border_color(t.border).bg(t.popover ?? t.surface).shadow_lg()
  .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => cx.stop_propagation());
/** list: { id, name, what, side }. pick(i, cx) on a click; sel: the row the arrow keys are on. */
export const menuRows = (t, list, pick, sel = -1) => list.map((r, i) => h_flex().id("cm-" + r.id).flex_none().py(7).px(10).gap(12).items_center().rounded(8).cursor_pointer().hover((h) => h.bg(t.hover)).when(i === sel, (e) => e.bg(t.raised))
  .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
  .on_click((_e, cx) => { cx.stop_propagation(); pick(i, cx); })
  .child(v_flex().flex_1().min_w(0).gap(1).child(div().truncate().text_size(12.5).text_color(t.foreground).child(r.name)).child(div().truncate().text_size(11).text_color(t.dim).child(r.what || "")))
  .when(Boolean(r.side), (e) => e.child(div().flex_none().max_w("35%").truncate().font_family(mono).text_size(11).text_color(t.dim).child(r.side))));
export function cmdMenu(t, v) {
  const list = v.cmds || merge([]);
  return menuBox(t)
    .child(v_flex().id("cm-list").gap(2).max_h(290).overflow_y_scroll().children(menuRows(t, list.map((c) => ({ id: c.id, name: c.name, what: c.description || (c.kind === "prompt" ? c.text : ""), side: slashName(c) })), (i, cx) => runCmd(v, list[i], cx))))
    .child(h_flex().gap(6).pt(4).child(btn(t, "cm-new", "New command", (_e, cx) => { v.cmdMenu = false; openForm(v, null, cx); }))
      .child(btn(t, "cm-manage", "Manage", (_e, cx) => { v.cmdMenu = false; v.cmdModal = { kind: "manage" }; cx.notify(); })));
}

// ---- the form (add / edit) and the manage list
function openForm(v, c, cx) {
  const f = { listGate: c && Array.isArray(c.gate) ? [...c.gate] : null, c: c ? { ...c } : { id: "", name: "", description: "", kind: "prompt", text: "", gate: null, needs_confirm: true }, err: "" };
  f.name = InputState.new({ placeholder: "Name" }); f.name.set_value(f.c.name || "");
  f.desc = InputState.new({ placeholder: "What it does" }); f.desc.set_value(f.c.description || "");
  f.text = TextareaState.new({ placeholder: "Text to put in the reply box, or the command's words (team)" }); f.text.set_value(f.c.kind === "team" ? commandLine(f.c.argv || []) : f.c.text || "");
  v.cmdModal = { kind: "form", f }; cx.notify();
}
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40).replace(/-+$/, "");
function saveForm(v, cx) {
  const f = v.cmdModal.f, c = { ...f.c, name: f.name.value().trim(), description: f.desc.value().trim() };
  const txt = f.text.value().trim();
  if (c.kind === "team") { c.argv = splitLine(txt); delete c.text; if (!c.argv) { f.err = "a quote is not closed"; cx.notify(); return; } } else { c.text = txt; delete c.argv; }
  delete c.builtin; if (!c.gate) delete c.gate;
  if (f.saving) return; f.saving = true;
  // A new command gets an id nobody has: two names can come down to the same letters, or to none.
  const named = c.id ? Promise.resolve() : io(["list"]).then((all) => { const ids = new Set((Array.isArray(all) ? all : v.cmds || merge([])).map((x) => x.id)), base = slug(c.name) || "command"; c.id = base; for (let i = 2; ids.has(c.id); i++) c.id = base.slice(0, 36).replace(/-+$/, "") + "-" + i; });
  named.then(() => io(["save", JSON.stringify(c)])).then((r) => { f.saving = false; if (!r.ok) { f.err = r.why || "could not save"; cx.notify(); return; } v.cmdModal = { kind: "manage" }; v.cmdBusy = false; loadCmds(v, cx); });
}

export function cmdModalView(t, v) {
  const m = v.cmdModal; if (!m) return null;
  const close = (_e, cx) => { v.cmdModal = null; cx.notify(); };
  const stop = (e) => e.on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => cx.stop_propagation());
  const box = (id, w) => stop(v_flex().id(id).w(w).max_h(520).p(16).gap(10).rounded(12).border(1).border_color(t.border).bg(t.surface).shadow_lg());
  const scrim = (kids) => div().id("cmd-scrim").absolute().top(0).left(0).size_full().bg("#00000099").flex().items_center().justify_center().on_click(close).child(kids);
  const title = (s) => div().text_size(13.5).font_semibold().text_color(t.foreground).child(s);
  if (m.kind === "wait") return scrim(box("cmd-box", 300).child(title(m.c.name)).child(div().text_size(12).text_color(t.dim).child("Checking the gate…")));
  if (m.kind === "confirm") return scrim(box("cmd-box", 520).child(title(m.c.name))
    .child(div().text_size(12).text_color(t.dim).child("This will run exactly:"))
    .child(div().p(10).rounded(8).bg(t.background).border(1).border_color(t.border).font_family(mono).text_size(12).text_color(t.foreground).child(m.line))
    .child(h_flex().gap(8).justify_end().child(btn(t, "cmd-no", "Cancel", close)).child(btn(t, "cmd-yes", "Run", (_e, cx) => doRun(v, m.c, m.at, cx), "primary"))));
  if (m.kind === "form") {
    const f = m.f, c = f.c, cycle = (arr, cur) => arr[(arr.indexOf(cur) + 1) % arr.length];
    const field = (label, el) => v_flex().gap(3).child(div().text_size(11).text_color(t.dim).child(label)).child(el);
    return scrim(box("cmd-box", 520).child(title(f.c.id ? "Edit command" : "New command"))
      .child(field("Name", div().text_size(13).child(Input.new(f.name)))).child(field("Description", div().text_size(13).child(Input.new(f.desc))))
      .child(h_flex().gap(8).items_center().child(btn(t, "cf-kind", "Kind: " + c.kind, (_e, cx) => { c.kind = cycle(["prompt", "team"], c.kind); cx.notify(); }))
        .when(c.kind === "team", (e) => e.child(btn(t, "cf-gate", "Gate: " + (Array.isArray(c.gate) ? c.gate.join("+") : c.gate || "none"), (_e, cx) => { const opts = [null, ...GATES, ...(f.listGate ? [f.listGate] : [])], i = opts.findIndex((o) => JSON.stringify(o) === JSON.stringify(c.gate ?? null)); c.gate = opts[(i + 1) % opts.length]; cx.notify(); })))
        .when(c.kind === "team", (e) => e.child(btn(t, "cf-conf", c.needs_confirm === false ? "No confirm" : "Confirm first", (_e, cx) => { c.needs_confirm = c.needs_confirm === false; cx.notify(); }))))
      .child(field(c.kind === "team" ? "Command (placeholders {cwd} {home} {branch})" : "Text (placeholders {cwd} {file})", div().text_size(13).child(Textarea.new(f.text))))
      .when(Boolean(f.err), (e) => e.child(div().text_size(12).text_color(t.blocked).child(f.err)))
      .child(h_flex().gap(8).justify_end().child(btn(t, "cf-cancel", "Cancel", (_e, cx) => { v.cmdModal = { kind: "manage" }; cx.notify(); })).child(btn(t, "cf-save", "Save", (_e, cx) => saveForm(v, cx), "primary"))));
  }
  // manage
  const list = v.cmds || merge([]);
  return scrim(box("cmd-box", 560).child(title("Commands"))
    .child(v_flex().id("cmd-manage").gap(4).max_h(320).overflow_y_scroll().children(list.map((c) => h_flex().id("mg-" + c.id).min_h(32).px(10).gap(8).items_center().rounded(8).border(1).border_color(t.border)
      .child(v_flex().flex_1().min_w(0).child(div().truncate().text_size(12.5).text_color(t.foreground).child(c.name)).child(div().truncate().text_size(11).text_color(t.dim).child(c.kind + (c.gate ? ", gate " + c.gate : "") + (c.builtin ? ", built in" : ""))))
      .child(btn(t, "mge-" + c.id, "Edit", (_e, cx) => openForm(v, c, cx)))
      .when(!c.builtin, (e) => e.child(btn(t, "mgd-" + c.id, "Delete", (_e, cx) => { m.err = null; io(["delete", c.id]).then((r) => { if (!r.ok) m.err = c.name + " was not deleted" + (r.why ? ": " + r.why : "."); v.cmdBusy = false; loadCmds(v, cx); }); }))))))
    .when(Boolean(m.err), (e) => e.child(div().text_size(12).text_color(t.blocked).child(m.err)))
    .child(h_flex().gap(8).justify_end().child(btn(t, "mg-new", "New command", (_e, cx) => openForm(v, null, cx))).child(btn(t, "mg-close", "Close", close, "primary"))));
}
