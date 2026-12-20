// ActivityWatch integration, the part with no side effects (no imports: the mod, bin/aw.mjs and the tests all use it).
// Spec: the team's activitywatch.md. What is billed: time you spend focused in Herdr, per "billing project" (a free-text label).

export const DEFAULT_PROJECT = "Unassigned";
export const SOURCES = ["conversation", "team", "space", "default"];

const clean = (v, n = 120) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n) : "");

// The billing project of whatever has the focus. First match wins:
//   a conversation with an override (key: session id)  -> the override                       source "conversation"
//   a team (conversation, member, Coordination)        -> the team's setting                  source "team"
//   a space (conversation or plain tab)                -> the space's setting                 source "space"
//   nothing set                                        -> the team's name, the space's name, or "Unassigned"   source "default"
// ctx: { kind, session, team, teamName, spaceId, spaceName, folder }. projects: the content of aw/projects.json.
export function resolveProject(ctx = {}, projects = {}) {
  const convos = projects.convos || {}, teams = projects.teams || {}, spaces = projects.spaces || {};
  const own = (o, k) => (k && Object.prototype.hasOwnProperty.call(o, k) ? clean(o[k]) : "");
  const s = own(convos, ctx.session);
  if (s) return { project: s, source: "conversation" };
  if (ctx.team) {
    const t = own(teams, ctx.team);
    if (t) return { project: t, source: "team" };
    return { project: clean(ctx.teamName) || clean(ctx.team), source: "default" };
  }
  const sp = spaceEntry(spaces, ctx);
  const p = clean(sp?.project);
  if (p) return { project: p, source: "space" };
  // an ended conversation has no space on screen: its space's setting if there is one, else Unassigned (never the space's name)
  const n = ctx.kind === "past" ? "" : clean(ctx.spaceName);
  return { project: n || DEFAULT_PROJECT, source: "default" };
}
// A space is found by its id; when the id did not survive a restart, by the folder it was saved with.
export function spaceEntry(spaces = {}, ctx = {}) {
  if (ctx.spaceId && Object.prototype.hasOwnProperty.call(spaces, ctx.spaceId)) return spaces[ctx.spaceId];
  if (ctx.folder) for (const v of Object.values(spaces)) if (v && v.folder && v.folder === ctx.folder && v.name === ctx.spaceName) return v;
  return null;
}

// Window title (phase 0). parts: the things worth showing, in order; repeats (the space and the project are often the same word) are
// shown once. Ends with "Herdr", which is what the app is called in AW.
export function windowTitle(parts, max = 140) {
  const seen = new Set(), out = [];
  for (const p of parts) {
    const c = clean(p, 60);
    if (!c || seen.has(c.toLowerCase())) continue;
    seen.add(c.toLowerCase()); out.push(c);
  }
  let t = [...out, "Herdr"].join(" · ");
  if (t.length > max) t = t.slice(0, max - 1) + "…";
  return t;
}

// The title for a focus (see lib/aw.js focusState): conversation or "Coordination", team, space, branch, billing project.
export function titleParts(f, res) {
  const first = f.kind === "coord" ? "Coordination" : f.kind === "past" ? f.conversation || "Ended conversation" : f.kind === "none" ? "" : f.conversation || "";
  return [first, f.teamName || f.team, f.space, f.branch, res?.project];
}

// What the focus event carries (docs: stable between beats: no counters, no timestamps, no status text). "conversation" only when titles are on.
export function eventData(f, res, cfg = {}, extra = {}) {
  const d = {
    kind: f.kind, project: res.project, project_source: res.source,
    repo: extra.repo || null, folder: f.folder || null, branch: extra.branch ?? f.branch ?? null, space: f.space || null,
    team: f.team || null, member: f.member || null, app: f.kind === "convo" || f.kind === "member" ? "claude-code" : null,
  };
  if (cfg.titles && f.conversation) d.conversation = clean(f.conversation, 200);
  return d;
}

// Is this focus file fresh enough to bill from? The mod writes it on every change and every ~15 s.
export const BEAT_FRESH_S = 45;
export function focusLive(f, nowS) {
  if (!f || typeof f !== "object") return false;
  if (f.active !== true || f.visible !== true || f.kind === "none") return false;
  const beat = Number(f.beat);
  return Number.isFinite(beat) && nowS - beat >= -5 && nowS - beat < BEAT_FRESH_S;
}

// The AW server must be on this computer unless someone allowed otherwise by hand.
export function isLoopback(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const h = u.hostname.replace(/^\[|\]$/g, "");
    return h === "localhost" || h === "::1" || /^127(\.\d{1,3}){3}$/.test(h);
  } catch { return false; }
}

export const DEFAULTS = {
  enabled: false,        // off until the person turns it on (team aw on)
  url: "http://127.0.0.1:5600",
  host: null,            // null: the host of the live aw-watcher-window bucket, else this computer's name
  title: null,           // the window title carries team/space/branch/project: null follows "enabled", true/false overrides
  titles: false,         // conversation names (free text) go into the events and are kept in the focus file
  allow_remote: false,   // a URL that is not on this computer is refused unless this is set by hand
};
export function normalizeConfig(c) {
  const out = { ...DEFAULTS };
  if (!c || typeof c !== "object") return out;
  for (const k of Object.keys(DEFAULTS)) {
    const v = c[k];
    if (v === undefined) continue;
    if (k === "host" || k === "title") { if (v === null || (k === "host" && typeof v === "string" && v) || (k === "title" && typeof v === "boolean")) out[k] = v; }
    else if (typeof v === typeof DEFAULTS[k]) out[k] = v;
  }
  return out;
}
export const titleOn = (cfg) => (cfg.title === null ? cfg.enabled === true : cfg.title === true);

export const BUCKET_TYPE = "app.herdr.focus";
export const CLIENT = "aw-watcher-herdr";
export const bucketId = (host) => "aw-watcher-herdr-focus_" + host;
