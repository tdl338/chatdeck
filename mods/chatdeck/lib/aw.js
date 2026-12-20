// ActivityWatch feed, the mod's side (bin/aw.mjs is the daemon; spec: activitywatch.md). Two jobs, both off until `team aw on`:
//  1. the window title carries team, space, branch and the billing project, so AW's own window watcher can bill per project;
//  2. aw/focus.json says what has the focus, so the daemon can send it to AW while this window is in front.
// Nothing here touches the network. The UI thread does string work only: the files are read and written asynchronously, on the
// polls the header already runs, and nothing is written at all while the feed is off.
import * as fs from "fs/promises";
import { spaces, terminals, panes, window, checking, readTextFile, writeTextFile } from "herdr";
import { S, DATA, isCoord, isPast, pastOf, currentAddress, currentConvo, readJson, listTeams, logUnhandled } from "./common.js";
import { resolveProject, windowTitle, titleParts, normalizeConfig, titleOn } from "../bin/awpure.mjs";

const st = { cfg: normalizeConfig(null), projects: { teams: {}, spaces: {}, convos: {} }, sessions: new Map(), teamNames: new Map(), teamIds: [], lastKey: null, title: null, lastWrite: 0, writing: false, polled: false };
const BEAT_MS = 15000;

// Called by the header every couple of seconds (async): the config, the billing projects, and the session / team name of what has the focus.
// Returns true when something the title shows changed, so the header redraws.
export async function awPoll() {
  if (checking()) return false;
  const before = JSON.stringify([st.cfg, st.projects, [...st.teamNames]]);
  st.cfg = normalizeConfig(await readJson(DATA() + "/aw/config.json"));
  st.polled = true;
  if (!st.cfg.enabled && !titleOn(st.cfg)) return before !== JSON.stringify([st.cfg, st.projects, [...st.teamNames]]);
  const p = await readJson(DATA() + "/aw/projects.json");
  st.projects = { teams: p?.teams || {}, spaces: p?.spaces || {}, convos: p?.convos || {} };
  const addr = currentAddress();
  if (addr && !isPast(addr)) { const b = await readJson(DATA() + "/sessions/" + addr + ".json"); st.sessions.set(addr, typeof b?.session_id === "string" ? b.session_id : null); }
  // Coordination shows the chosen team, or the first one when none is chosen (Coord.teamId): that is the team to bill, so read the same list.
  if (isCoord()) { const ts = await listTeams(); st.teamIds = ts.map((x) => x.id); for (const x of ts) st.teamNames.set(x.id, typeof x.name === "string" ? x.name : x.id); }
  const team = isCoord() ? shownTeam() : terminals().find((x) => x.address === addr)?.labels?.team;
  if (team && !st.teamNames.has(team)) { const j = await readJson(DATA() + "/teams/" + String(team).replace(/[^A-Za-z0-9_-]/g, "") + "/team.json"); st.teamNames.set(team, typeof j?.name === "string" ? j.name : team); }
  return before !== JSON.stringify([st.cfg, st.projects, [...st.teamNames]]);
}

// The team Coordination shows: the chosen one if it exists, else the first (the same rule as Coord.teamId() in coord.js).
const shownTeam = () => { const id = S("team", null); return st.teamIds.includes(id) ? id : st.teamIds[0] ?? null; };

// What has the focus. The shown tab and its space say which project; the conversation (and its team) is added only when the shown tab
// is that conversation's own tab, or a team member is open full screen: currentAddress() alone would bill time in a plain shell tab of
// one space to the conversation picked earlier, or to whichever is listed first.
export function focusState() {
  const w = window();
  // Is Herdr in front? Only a host that says so (a boolean false) counts as "not": when the host cannot tell (no window object, no field)
  // Herdr is taken as in front, and the AFK watcher decides about away time. Hidden (minimized, covered, another Space) is also the host's word.
  const out = { active: w?.active !== false, visible: w?.visible !== false, kind: "none", address: null, spaceId: null, space: null, folder: null, branch: null, team: null, teamName: null, member: null, session: null, conversation: null };
  const sp = spaces().find((s) => s.active), tab = sp?.tabs.find((t) => t.active);
  const paneOf = (pred) => panes().find((p) => p.terminal && pred(p));
  const inSpace = (spc, pn) => { out.spaceId = spc?.id ?? null; out.space = spc?.name ?? null; out.folder = pn?.cwd || spc?.folder || null; out.branch = pn?.branch ?? spc?.branch ?? null; };
  const sessionOf = (a) => st.sessions.get(a) ?? null;
  const cur = S("cur", null);
  if (isCoord()) {
    out.kind = "coord"; out.team = shownTeam(); out.teamName = out.team ? st.teamNames.get(out.team) ?? null : null;
    return out;
  }
  const past = isPast(cur) ? pastOf(cur) : null;
  if (past) {
    const psp = spaces().find((s) => s.id === past.space);
    out.kind = "past"; out.session = past.session; out.conversation = past.title || null; out.folder = past.cwd || psp?.folder || null; out.spaceId = psp?.id ?? null; out.space = psp?.name ?? null;
    return out;
  }
  const cv = currentConvo();
  if (cv?.member) {
    const tm = terminals().find((x) => x.address === cv.address);
    out.kind = "member"; out.address = cv.address; out.team = cv.member.team; out.teamName = st.teamNames.get(cv.member.team) ?? null; out.member = cv.member.role || null;
    out.session = sessionOf(cv.address); out.conversation = cv.task; out.folder = tm?.foreground?.cwd || tm?.cwd || null;
    return out;
  }
  if (cv && tab && cv.tab === tab.id) {
    const pn = paneOf((p) => p.terminal === cv.address), tm = terminals().find((x) => x.address === cv.address), team = tm?.labels?.team || null;
    out.kind = "convo"; out.address = cv.address; out.team = team; out.teamName = team ? st.teamNames.get(team) ?? null : null; out.session = sessionOf(cv.address); out.conversation = cv.task;
    inSpace(sp, pn);
    return out;
  }
  if (tab) { out.kind = "tab"; inSpace(sp, paneOf((p) => p.tab === tab.id && p.focused) || paneOf((p) => p.tab === tab.id)); return out; }
  return out;
}

const resolveFor = (f) => resolveProject({ kind: f.kind, session: f.session, team: f.team, teamName: f.teamName, spaceId: f.spaceId, spaceName: f.space, folder: f.folder }, st.projects);

// The window title, or null when the feed's title setting is off (the header then keeps its own title).
export function awTitle() {
  if (!titleOn(st.cfg)) return null;
  const f = focusState();
  return windowTitle(titleParts(f, resolveFor(f)));
}

// Every second, from the header's timer: redraw the header when its title would change (a tab switch moves no address, so nothing
// else would), and write aw/focus.json when the focus changed and every 15 s as a heartbeat of this window.
// Off (or the config not read yet): one comparison and out.
export function awTick(cx) {
  try { tick(cx); } catch (e) { logUnhandled("aw-feed", String(e?.message || e).slice(0, 80), { stack: String(e?.stack || "").slice(0, 600) }); }
}
// The focus file: the host's own atomic write first (the file may only be replaced if it is still what we read), plain fs as the fallback.
// A failure is logged (team unhandled), not swallowed: a feed that silently writes nothing looks like "Herdr is not in front".
async function writeFocus(body) {
  const file = DATA() + "/aw/focus.json";
  try { const cur = await readTextFile(file).catch(() => null); await writeTextFile(file, body, cur ?? null); return; } catch (e) { st.hostWriteError = String(e?.message || e).slice(0, 120); }
  await fs.mkdir(DATA() + "/aw", { recursive: true });
  await fs.writeFile(file, body);
}
// A small trace of every change of active / visible / kind (with the host's raw window() answer), newest last, 150 lines at most, in
// aw/trace.jsonl: it shows what the host says and when (T150). It is read back on the first change after a start and appended to, so a
// restart keeps the history; the first line after a start is marked "start" (it is when this part began looking, not a change).
// Written only while the feed is on. A gap of 3 s or more between two ticks is a line of its own ("gap"): a throttled timer would show here.
const trace = [];
let traceLoaded = false, lastTickAt = 0;
function traceAdd(o) {
  trace.push(JSON.stringify({ t: new Date().toISOString(), ...o }));
  if (trace.length > 150) trace.splice(0, trace.length - 150);
  if (st.tracing) { st.traceAgain = true; return; }
  st.tracing = true;
  const go = () => { st.traceAgain = false; return fs.mkdir(DATA() + "/aw", { recursive: true }).then(() => fs.writeFile(DATA() + "/aw/trace.jsonl", trace.join("\n") + "\n")).catch(() => {}).then(() => { if (st.traceAgain) return go(); st.tracing = false; }); };
  go();
}
function traceFocus(f) {
  const nowMs = Date.now(), gap = lastTickAt ? nowMs - lastTickAt : 0; lastTickAt = nowMs;
  if (!traceLoaded) {
    traceLoaded = true; // read the old lines once (async); changes seen meanwhile are queued behind them
    st.traceLoading = fs.readFile(DATA() + "/aw/trace.jsonl", "utf8").then((x) => { const old = x.split("\n").filter(Boolean).slice(-100); trace.unshift(...old); }).catch(() => {}).finally(() => { st.traceLoading = null; });
  }
  const w = window(); const raw = w && typeof w === "object" ? JSON.stringify(w).slice(0, 160) : String(w);
  const k = f.active + "|" + f.visible + "|" + f.kind;
  const first = st.traceKey === undefined;
  if (gap >= 3000) (st.traceLoading || Promise.resolve()).then(() => traceAdd({ ev: "gap", ms: gap }));
  if (k === st.traceKey) return;
  st.traceKey = k;
  (st.traceLoading || Promise.resolve()).then(() => traceAdd({ ev: first ? "start" : "change", active: f.active, visible: f.visible, kind: f.kind, cur: S("cur", null), raw }));
}
function tick(cx) {
  const titled = titleOn(st.cfg);
  if ((!st.cfg.enabled && !titled) || checking()) return;
  const f = focusState();
  if (titled) { const t = windowTitle(titleParts(f, resolveFor(f))); if (t !== st.title) { st.title = t; cx?.notify(); } }
  if (!st.cfg.enabled) return;
  traceFocus(f);
  const now = Date.now();
  if (st.writing && now - st.lastWrite < 10000) return; // a write that never ends must not stop the feed for good
  // wait (at most 5 ticks) for the session id so a conversation's own project is right; never for ever
  if ((f.kind === "convo" || f.kind === "member") && f.address && !st.sessions.has(f.address)) { if ((st.waits = (st.waits || 0) + 1) <= 5) return; }
  else st.waits = 0;
  const rec = { ...f, conversation: st.cfg.titles ? f.conversation : null };
  const key = JSON.stringify(rec);
  if (key === st.lastKey && now - st.lastWrite < BEAT_MS) return;
  st.lastKey = key; st.lastWrite = now; st.writing = true;
  const body = JSON.stringify({ ...rec, at: Math.floor(now / 1000), beat: Math.floor(now / 1000) }).replace(/[\u0080-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  writeFocus(body).catch((e) => { st.lastKey = null; logUnhandled("aw-feed", "focus.json: " + String(e?.message || e).slice(0, 80), { host: st.hostWriteError || null }); }).finally(() => { st.writing = false; });
}
