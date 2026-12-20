// T189 (A35): the fold on top of the chat that lists what a session or a team has made: published artifacts
// (from the session logs, bin/artifacts.mjs through the helper) — only published artifacts, never plain files (A39). The three newest show;
// "N more" opens the rest; the header folds it away (remembered for every chat).
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { terminals, readTextFile } from "herdr";
import { S, setS, ICON, ago, helperJob, DATA } from "./common.js";

export const FOLD_SHOWN = 3;

// A published artifact: an https link (the only kind listed).
export const isArtifact = (it) => it?.kind === "artifact" && /^https:\/\/[^\s]+$/i.test(String(it.url));

// Links open in the system browser.
export function openItem(it, cx) {
  if (isArtifact(it)) cx.open_url(String(it.url));
}

// What one row says on its right: who made it (team list) and when; versions for an artifact republished.
export function metaOf(it, withWho) {
  const at = it.at ? Date.parse(it.at) : 0;
  const parts = [];
  if (withWho && it.who) parts.push(it.who);
  else if (it.kind === "artifact" && it.versions > 1) parts.push("v" + it.versions);
  if (at) parts.push(ago(at));
  return parts.join(" · ");
}

// The artifacts for a list of logs ({ who, path }); null when the helper is away.
// ended: closed members ({ who, session, cwd }, from ended.json), whose logs the helper finds.
export async function readArtifacts(logs, cx, ended = []) {
  const raw = await helperJob("artifacts", { logs, ended, limit: 60 }, 15000, cx);
  if (raw == null) return null;
  try { const a = JSON.parse(raw); return Array.isArray(a) ? a.filter(isArtifact) : null; } catch { return null; }
}
const readJ = async (f, d) => { const s = await readTextFile(f).catch(() => null); try { return s ? JSON.parse(s) : d; } catch { return d; } };

// A team's list: every live member's log (its status bridge names it), the members closed since (ended.json: session id
// and folder, whose logs the helper finds). The same for Coordination and the lead's own chat.
export async function readTeamArtifacts(id, cx) {
  if (!id) return null;
  const logs = [];
  for (const x of terminals().filter((x) => x.state === "live" && x.labels?.team === id)) {
    const b = await readJ(DATA() + "/sessions/" + x.address + ".json", null);
    if (typeof b?.transcript_path === "string") logs.push({ who: x.labels["chatdeck.name"] || x.name || x.address, path: b.transcript_path });
  }
  const live = new Set(logs.map((l) => l.who));
  const en = await readJ(DATA() + "/teams/" + id + "/ended.json", {});
  const ended = Object.values(en && typeof en === "object" ? en : {}).filter((e) => e && e.session && !live.has(e.name)).map((e) => ({ who: e.name, session: e.session, cwd: e.cwd || null }));
  return readArtifacts(logs, cx, ended);
}

// st: the view's own { more } (whether the rest is open). key: a stable id prefix for this fold.
export function artifactsFold(t, key, items, st, { withWho = false } = {}) {
  items = Array.isArray(items) ? items.filter(isArtifact) : [];
  if (!items.length) return null;
  const folded = S("artifactsFolded", false) === true;
  const rest = Math.max(0, items.length - FOLD_SHOWN);
  const shown = st.more ? items : items.slice(0, FOLD_SHOWN);
  const row = (it, i) => h_flex().id(key + "-r" + i).h(26).px(8).gap(8).items_center().rounded(6).cursor_pointer()
    .hover((h) => h.bg(t.hover)).tooltip(it.title + "\n" + it.url)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); openItem(it, cx); })
    .child(svg(ICON("globe")).size(13).flex_none().text_color(t.accent))
    .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(it.title))
    .child(div().flex_none().text_size(11).text_color(t.dim).child(metaOf(it, withWho)));
  const list = v_flex().id(key + "-list").w_full().gap(1).when(Boolean(st.more), (e) => e.max_h(230).overflow_y_scroll()).children(shown.map(row));
  return v_flex().id(key).flex_none().w_full().px(4).py(4).rounded(12).border(1).border_color(t.border).bg(t.surface)
    .child(h_flex().id(key + "-h").h(24).px(8).gap(6).items_center().cursor_pointer().rounded(6).hover((h) => h.bg(t.hover))
      .tooltip(folded ? "Show what was made here" : "Fold away")
      .on_click((_e, cx) => { setS("artifactsFolded", !folded); cx.notify(); })
      .child(svg(ICON(folded ? "chevron" : "chevron-down")).size(12).flex_none().text_color(t.dim))
      .child(div().flex_none().text_size(11).font_semibold().text_color(t.muted).child("ARTIFACTS"))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(String(items.length)))
      .child(div().flex_1())
      .when(folded, (e) => e.child(div().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(items[0].title))))
    .when(!folded, (e) => e.child(list)
      .when(rest > 0, (e) => e.child(div().id(key + "-more").h(22).px(8).flex().items_center().rounded(6).cursor_pointer()
        .text_size(11.5).text_color(t.accent).hover((h) => h.bg(t.hover))
        .on_click((_e, cx) => { st.more = !st.more; cx.notify(); })
        .child(st.more ? "Show less" : rest + " more"))));
}
