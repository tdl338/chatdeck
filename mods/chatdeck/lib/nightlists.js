// Reset Lists in the Night Shift window (specs/reset-shift.md): the card that offers to write one, and the page to look at a list and approve it.
// bin/resetcard.mjs and bin/resetlist.mjs decide; this draws. The conversations write the list themselves, asked by a message the person's press sends.
import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { openOverlay, closeOverlay, terminals, notify, window as win, checking } from "herdr";
import { S, setS, patchS, waiting, fieldBox, statusOf, sendingOf, convos, currentAddress, isPast, listTeams, latestLimits, liveLimits, openConvo } from "./common.js";
import { btn, link, tipOf } from "./nighttips.js";
import { small, heading, card, tickBox, chip } from "./parts.js";
import { ask, oops, openNight, profileMenu, go } from "./nightkit.js";
import { LIMITS, MAX_TASKS } from "../bin/profiles.mjs";
import { some, clock } from "../bin/looks.mjs";

const took = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return s < 60 ? s + " s" : Math.floor(s / 60) + " min " + (s % 60) + " s"; };
export const SAVE = "Please save the work in this project as a commit on the main branch, so a later shift can start from it. Look at what changed first, and leave out passwords, temporary files and anything half done, and tell me what you left out. Don't push anything.";

// The conversations that can write a list: yours, and the leads of your teams. A lead answers for its members.
export async function writers() {
  const live = terminals().filter((x) => x.state === "live"), leads = new Map((await listTeams()).filter((x) => x.lead && !x.system).map((x) => [x.lead, x.name || x.id]));
  const own = convos().filter((c) => c.isClaude && !live.some((x) => x.address === c.address && x.labels?.team)).map((c) => ({ addr: c.address, name: c.task || "a conversation" }));
  return [...own.filter((c) => !leads.has(c.addr)), ...[...leads].filter(([a]) => live.some((x) => x.address === a)).map(([addr, name]) => ({ addr, name: "Team " + name }))];
}
const lookNow = async (auto) => { const a = currentAddress(); return await ask("reset-look", { who: await writers(), view: a && !isPast(a) ? a : null, auto }); };

// A message to a conversation goes into its queue, which the title bar sends. Sent from here, it would be cut off when this window closes.
const tell = (addr, text) => patchS("queue", addr, [...(S("queue", {})[addr] || []), { id: Date.now() + "-" + Math.random().toString(36).slice(2, 7), text }]);

// ---- speaking up ----
// Shared, because each window has its own copy of this file: resetWait: { project: its name } until its list is written; resetShown: the list on screen.
const onList = (repo) => { const x = S("resetShown", null); return x?.repo === repo && Date.now() - x.at < 12000; };
let lookedAt = 0, busy = false;
export function openCard(card = null) {
  openOverlay({ mod: "chatdeck", props: { part: "night", card: true, look: card }, kind: "window", key: "chatdeck-reset-card", width: 480, height: 400 }); // a window doesn't take the keyboard, so typing goes on
}
export async function pollReset() {
  if (checking() || busy) return;
  busy = true;
  try {
    for (const [repo, name] of Object.entries(S("resetWait", {}))) {
      const r = await ask("reset-list", { repo }); if (!r?.ok || r.list.writing.length) continue;
      patchS("resetWait", repo, undefined); if (r.list.tasks.length && !onList(repo)) notify({ title: "Reset List for " + name, body: some(r.list.tasks.length, "task") + " to look at and approve.", action: { name: "chatdeck.reset-lists" } });
    }
    if (Date.now() - lookedAt < 60000) return;
    lookedAt = Date.now();
    const five = liveLimits((await latestLimits())?.rate_limits)?.five_hour;
    if (!(five?.used_percentage >= LIMITS.speakUp[0])) return; // no profile speaks up below that
    const r = await lookNow(true); if (!r?.show) return;
    openCard(r);
    if (win()?.active === false) notify({ title: "You've used " + r.five.p + "% of your 5-hour limit", body: "Prepare tasks for later?", action: { name: "chatdeck.reset-lists" } });
  } finally { busy = false; }
}

// ---- in the window (v: the Night view) ----
export function listInputs(v) { v.mkInput = (p) => InputState.new({ placeholder: p }); v.seen = null; v.picked = new Map(); v.repos = []; v.list = null; v.order = []; v.gone = new Set(); v.answers = {}; v.saving = new Set(); v.unfolded = new Set(); v.afterReset = Boolean(v.p?.after); }
export async function openCards(v, cx) { v.mode = "card"; v.msg = null; v.menu = false; v.seen = v.p.look ?? null; v.p.look = null; cx.notify(); if (!v.seen) await refreshCards(v, cx); }
async function refreshCards(v, cx) { const r = await lookNow(false); if (r) v.seen = r; else if (!v.seen) v.seen = { rows: [], five: null, week: null }; cx.notify(); }
export async function openList(v, repo, cx) {
  if (v.list?.repo !== repo) { v.list = null; v.order = []; v.gone = new Set(); v.answers = {}; v.unfolded = new Set(); v.dirty = false; }
  v.mode = "list"; v.msg = v.p.why ? { bad: true, text: v.p.why } : null; v.p.why = null; v.at = repo; cx.notify(); await refreshList(v, cx);
}
// What was moved, removed or typed here stays when a conversation adds something meanwhile.
function take(v, l) {
  v.list = l; const ids = l.tasks.map((t) => t.id); v.order = [...v.order.filter((x) => ids.includes(x)), ...ids.filter((x) => !v.order.includes(x))];
  for (const q of l.questions) if (!v.answers[q.id]) { v.answers[q.id] = v.mkInput("Your answer"); v.answers[q.id].set_value(q.answer ?? ""); }
}
async function refreshList(v, cx) { const repo = v.at, r = await ask("reset-list", { repo }); if (v.mode !== "list" || v.at !== repo) return; if (r?.ok) take(v, r.list); else v.msg = oops(r, "Couldn't read the list."); cx.notify(); }
// Every 5 seconds while the window is open.
export async function tickLists(v, cx) { if (v.mode === "list") setS("resetShown", { repo: v.at, at: Date.now() }); if (v.mode === "list" && (!v.list || v.list.writing.length)) await refreshList(v, cx); else if (v.mode === "card" && !v.p.card) await refreshCards(v, cx); }

const ready = (r) => !r.branch && (r.approved || (r.who.length > 0 && r.tasks < MAX_TASKS));
export const ticked = (v, r) => ready(r) && (v.picked.get(r.repo) ?? r.inView);
function write(v, cx, after) {
  v.afterReset = after;
  const rows = v.seen.rows.filter((r) => ticked(v, r));
  if (rows.length === 1 && rows[0].approved) { // already approved: on to its start, instead of asking for more, which would undo that
    if (v.p.card) { openNight({ list: rows[0].repo, after }); closeOverlay(v.p.overlay); } else cx.spawn(async (cx) => { await v.form(cx, rows[0].repo, after); });
    return;
  }
  if (rows.length > 1 && rows.every((r) => r.approved)) {
    const many = rows.map((r) => r.repo); if (v.p.card) { openNight({ many, after }); closeOverlay(v.p.overlay); } else cx.spawn(async (cx) => { await v.several(many, after, cx); });
    return;
  }
  v.act("Asking…", cx, async (cx) => {
    const done = [];
    for (const r of rows) {
      if (r.approved) { done.push(r.repo); continue; } // asking for more would undo that
      const x = await ask("reset-ask", { repo: r.repo, who: r.who }); if (!x?.ok) { v.msg = { bad: true, text: r.name + ": " + (x?.why ?? "that didn't work.") }; continue }
      for (const m of x.send) tell(m.addr, m.text); patchS("resetWait", r.repo, r.name); done.push(r.repo);
    }
    const first = done.find((x) => !rows.find((r) => r.repo === x).approved); if (!first) return; // that is the one to look at
    v.repos = rows.filter((r) => done.includes(r.repo)).map((r) => ({ repo: r.repo, name: r.name }));
    if (v.p.card) { openNight({ list: first, repos: v.repos, after }); closeOverlay(v.p.overlay); } else await openList(v, first, cx);
  });
}

// How a shift on this project after a reset runs. It also decides when Chatdeck speaks up.
function profileRow(v, t, r, i, all) {
  const now = all.find((p) => p.id === r.profile); if (!now) return div();
  const open = v.menu === "row" + i;
  return v_flex().gap(4).child(h_flex().id("nl-prof" + i).tooltip(tipOf("nl-prof")).gap(5).items_center().cursor_pointer().on_click((_e, cx) => { v.menu = open ? false : "row" + i; cx.notify(); }).child(div().text_size(12).text_color(t.dim).child("After the reset with the profile")).child(div().text_size(12).text_color(t.foreground).child(now.name + (open ? " ▴" : " ▾"))))
    .when(open, (e) => e.child(profileMenu(t, "nl-prof" + i, all, r.profile, (p, cx) => { v.menu = false; cx.notify(); cx.spawn(async (cx) => { const x = await ask("reset-profile", { repo: r.repo, profile: p.id }); if (x?.ok) r.profile = p.id; else v.msg = oops(x); cx.notify(); }); })));
}
export function drawCard(v, t, body, foot, text, close) {
  const k = v.seen; if (!k) { body.child(waiting(t, "Looking…")); return; }
  const full = Boolean(k.five && k.five.p >= 99);
  if (k.weekFull) body.child(text("Your weekly limit is nearly used up (" + k.week.p + "%), so the reset won't help. There's no list to prepare."));
  else {
    body.child(text(full ? "Your 5-hour limit is used up. Conversations can write a list again after the reset, at " + clock(k.five.resets) + "." : "Prepare tasks for a shift while you're away? The conversations write at most " + MAX_TASKS + " small ones per project. You approve them before anything runs."));
    if (!k.rows.length) body.child(text("No Claude conversation is open in a git project."));
  }
  for (const [i, r] of (k.weekFull ? [] : k.rows).entries()) {
    const on = ticked(v, r), can = ready(r) && (!full || r.approved);
    const links = h_flex().flex_wrap().gap(6).ml(-4);
    if (r.tasks) links.child(link(t, "nl-open" + i, r.approved ? "Open its approved list" : "Open its list", (_e, cx) => { if (v.p.card) { openNight({ list: r.repo }); closeOverlay(v.p.overlay); } else cx.spawn(async (cx) => { v.repos = [{ repo: r.repo, name: r.name }]; await openList(v, r.repo, cx); }); }));
    if (r.files && !r.branch && r.last && !full) links.child(v.saving.has(r.repo) ? div().text_size(12.5).text_color(t.dim).child("Asked to save it") : link(t, "nl-save" + i, "Save first", (_e, cx) => { v.saving.add(r.repo); tell(r.last, SAVE); cx.notify(); }));
    links.child(link(t, "nl-may" + i, r.noAsk ? "Ask for this project again" : "Don't ask for this project", (_e, cx) => { const to = !r.noAsk; cx.spawn(async (cx) => { const x = await ask("reset-may", { repo: r.repo, yes: !to }); if (x?.ok) { r.noAsk = to; if (to) v.picked.set(r.repo, false); } cx.notify(); }); }));
    const note = (x, c) => small(t, x, c);
    body.child(card(t, "nl-row" + i, on && t.accent)
      .child(h_flex().id("nl-tick" + i).gap(9).items_center().when(can, (e) => e.cursor_pointer().on_click((_e, cx) => { v.picked.set(r.repo, !on); cx.notify(); }))
        .child(tickBox(t, on)).child(div().flex_1().min_w(0).truncate().text_size(13.5).font_semibold().text_color(t.foreground).child(r.name)))
      .when(r.tasks > 0, (e) => e.child(note(some(r.tasks, "task") + " on its list" + (r.tasks >= MAX_TASKS ? ", so it's full." : "."))))
      .when(Boolean(r.branch), (e) => e.child(note("The work is on the branch " + r.branch + ". A shift starts from " + r.main + " and wouldn't have it.", t.blocked)))
      .when(r.files > 0 && !r.branch, (e) => e.child(note(some(r.files, "file") + (r.files === 1 ? " isn't" : " aren't") + " saved yet. A shift wouldn't have " + (r.files === 1 ? "it." : "them."), t.blocked)))
      .child(profileRow(v, t, r, i, k.profiles ?? [])).child(links));
  }
  foot.push(null, btn(t, "nl-no", v.p.card ? "Not now" : "Back", (_e, cx) => { if (v.p.card) close(); else cx.spawn(async (cx) => { await v.form(cx); }); }));
  if (!k.weekFull && k.rows.some((r) => ticked(v, r)) && (!full || k.rows.every((r) => !ticked(v, r) || r.approved))) foot.push(btn(t, "nl-tonight", "Tonight", (_e, cx) => write(v, cx, false)), ...(k.five ? [btn(t, "nl-after", "After the reset", (_e, cx) => write(v, cx, true), "primary")] : []));
}
export const cardSub = (v) => { const f = v.seen?.five; return v.seen ? (f ? "You've used " + f.p + "% of your 5-hour limit. It resets at " + clock(f.resets) + "." : "Your 5-hour usage isn't known right now.") : null; };

export function drawList(v, t, body, foot, text) {
  const l = v.list; if (!l) { body.child(waiting(t, "Looking…")); return; }
  const note = (x, c) => small(t, x, c);
  if (v.repos.length > 1) body.child(h_flex().flex_wrap().gap(6).children(v.repos.map((r, i) => chip(t, "nl-p" + i, r.name, r.repo === v.at, go((cx) => openList(v, r.repo, cx))))));
  for (const w of l.writing) {
    const q = S("queue", {})[w.addr] ?? [], held = q.some((x) => x.text.startsWith("This is from Chatdeck.")), st = statusOf(w.addr), age = Date.now() - w.at, live = convos().some((c) => c.address === w.addr);
    const [on, say] = !st && age > 60000 ? [false, " isn't open any more."] : held && q[0].failed ? [false, " didn't get the message."] : st === "blocked" ? [false, " is waiting for your answer."] : held && st === "working" ? [true, " is busy. It's asked as soon as it's done."]
      : held || sendingOf(w.addr) ? [true, " is getting the message…"] : !["idle", "done"].includes(st) || age < 60000 ? [true, " is writing its tasks… " + took(age)] : [false, " stopped without writing tasks."];
    body.child(h_flex().gap(10).items_center().child(on ? waiting(t, w.name + say).flex_1().min_w(0) : div().flex_1().min_w(0).text_size(13).line_height(1.45).text_color(t.blocked).child(w.name + say)).when(live, (e) => e.child(link(t, "nl-go-" + w.addr, "Open it", () => { closeWin(v); openConvo(w.addr); }))));
  }
  if (l.writing.length) body.child(note("This can take a few minutes. It may ask you to allow one command. You can close this; a message tells you when the list is ready."));
  const kept = v.order.filter((x) => !v.gone.has(x)), tasks = v.order.map((id) => l.tasks.find((x) => x.id === id)).filter(Boolean);
  if (!tasks.length && !l.writing.length) body.child(text("There are no tasks on this list."));
  else if (tasks.length) body.child(text(l.approved ? "You approved this list. " + (l.plan ? "It starts by itself at " + clock(l.plan) + "." : "It runs when you start a shift with it, now or after the reset.") : "Take out what you don't want and put the most important first. Nothing runs before you approve it."));
  const move = (id, by, cx) => { const a = v.order, i = a.indexOf(id), j = i + by; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; v.dirty = true; cx.notify(); };
  tasks.forEach((k, i) => {
    const out = v.gone.has(k.id), row = h_flex().gap(6).items_center().child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.dim).child("From " + k.from)).child(link(t, "nl-more-" + k.id, v.unfolded.has(k.id) ? "Less" : "Details", (_e, cx) => { if (v.unfolded.has(k.id)) v.unfolded.delete(k.id); else v.unfolded.add(k.id); cx.notify(); }));
    if (!k.night) { if (!out && i > 0) row.child(link(t, "nl-up-" + k.id, "Up", (_e, cx) => move(k.id, -1, cx))); if (!out && i < tasks.length - 1) row.child(link(t, "nl-down-" + k.id, "Down", (_e, cx) => move(k.id, 1, cx))); row.child(link(t, "nl-out-" + k.id, out ? "Put back" : "Take out", (_e, cx) => { if (out) v.gone.delete(k.id); else v.gone.add(k.id); v.dirty = true; cx.notify(); })); }
    body.child(card(t, "nl-t-" + k.id).when(out || Boolean(k.night), (e) => e.opacity(0.5))
      .child(heading(t, k.title)).child(note("Done when: " + k.done, t.muted)).when(v.unfolded.has(k.id), (e) => e.child(note(k.what)))
      .when(Boolean(k.night), (e) => e.child(note("Done in the night of " + k.night + ", which waits for your review. It won't run again.", t.working))).child(row));
  });
  if (l.questions.length && kept.length) {
    body.child(div().text_size(13).font_semibold().text_color(t.foreground).child("Questions for you")); if (l.approved && !v.dirty) for (const q of l.questions) body.child(v_flex().flex_none().gap(3).child(note(q.text, t.foreground)).child(note(q.answer || "Not answered")));
    else for (const q of l.questions) body.child(v_flex().flex_none().gap(5).child(note(q.text, t.foreground)).child(fieldBox(t, Input.new(v.answers[q.id]))));
    if (!l.approved) body.child(note("Without an answer, the team leaves what depends on it."));
  }
  const ok = l.approved && !v.dirty, run = tasks.filter((k) => !v.gone.has(k.id) && !k.night).length;
  foot.push(btn(t, "nl-back", "Back", go((cx) => openCards(v, cx))));
  if (ok) foot.push(btn(t, "nl-change", "Change it", (_e, cx) => { v.dirty = true; cx.notify(); }));
  foot.push(null);
  if (ok && l.plan) foot.push(btn(t, "nl-plan", "Starts at " + clock(l.plan), (_e, cx) => { v.mode = "plan"; cx.notify(); cx.spawn(async (cx) => { await v.look(cx); }); }, "primary"));
  else if (ok) {
    const go = (after) => (_e, cx) => { cx.spawn(async (cx) => { if (v.repos.length > 1) await v.several(v.repos.map((r) => r.repo), after, cx); else await v.form(cx, l.repo, after); }); }, late = v.afterReset && l.five;
    foot.push(btn(t, "nl-start", "Set up the shift", go(false), late ? "plain" : "primary")); if (l.five) foot.push(btn(t, "nl-after", "After the reset", go(true), late ? "primary" : "plain"));
  }
  else if (tasks.length && (run || v.gone.size)) foot.push(btn(t, "nl-approve", run ? "Approve " + some(run, "task") : kept.length ? "Save" : "Clear the list", (_e, cx) => v.act("Saving…", cx, async () => {
    const r = await ask("reset-approve", { repo: l.repo, key: l.key, order: kept, answers: Object.fromEntries(l.questions.map((q) => [q.id, v.answers[q.id].value()])) });
    if (r?.ok) { v.dirty = false; v.gone = new Set(); v.order = []; } else v.msg = oops(r);
    if (r?.list) take(v, r.list);
  }), "primary"));
}
const closeWin = (v) => closeOverlay(v.p.overlay);
