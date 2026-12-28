// Shared by every Chatdeck part: state, data loaders and small UI pieces.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { keys, agents, spaces, terminals, panes, shared, setShared, exec, hc, home, appHome, run, layout, theme, readTextFile, window, checking, openOverlay } from "herdr";
import { hide, show, wake } from "./hiding.js";
import * as fs from "fs/promises";
import { rawDialog, looksLikeDialog, parseDialog, optionNow } from "../bin/dialog.mjs";
import { tracker } from "../bin/approvals.mjs";
import { deliver, isDuplicate, overlaps, inTranscript } from "./sendguard.js";
export { overlaps };
import net from "net";

export const MOD = "mods/chatdeck";
export const BIN = () => appHome().replace(/\\/g, "/") + "/" + MOD + "/bin";
export const DATA = () => appHome().replace(/\\/g, "/") + "/chatdeck-data";
export const CLAUDE = () => home().replace(/\\/g, "/") + "/.claude";
export const mono = "JetBrains Mono";

/** The command that opens a folder, or (reveal) shows a file in its folder: macOS, Windows, or a Linux desktop, whose file managers share no way to select the file. */
export function openCommand(path, reveal = false, platform = window()?.platform) {
  const p = String(path).replace(/\\/g, "/");
  if (platform === "macos") return ["open", reveal ? ["-R", p] : [p]];
  if (platform === "windows") { const w = p.replace(/\//g, "\\"); return ["explorer", [reveal ? "/select," + w : w]]; }
  return ["xdg-open", [reveal ? p.replace(/\/[^/]*$/, "") || "/" : p]];
}
export const openPath = (path, reveal) => exec(...openCommand(path, reveal)).catch(() => {});

// ---------- shared state (persisted, every part re-renders on change) ----------
export const S = (k, d) => { const v = shared("chatdeck." + k); return v === undefined || v === null ? d : v; };
export const setS = (k, v) => setShared("chatdeck." + k, v);
// The selected member is remembered per team: teamSels maps team id -> member address.
export const selOf = (team) => (S("teamSels", null) ?? {})[team] ?? null;
export const setSelOf = (team, addr) => { const m = { ...(S("teamSels", null) ?? {}) }; if (addr) m[team] = addr; else delete m[team]; setS("teamSels", m); };
export const patchS = (k, key, v) => { const o = { ...(S(k, {}) || {}) }; if (v === undefined) delete o[key]; else o[key] = v; setS(k, o); };

// ---------- status colors ----------
export { statusColor, statusWord } from "../bin/looks.mjs";
export const dot = (c, s = 8) => div().size(s).rounded_full().flex_none().bg(c);

export function ago(ms) {
  if (!ms) return "";
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 45) return "now";
  const m = Math.round(s / 60);
  if (m < 60) return m + "m";
  const h = Math.round(m / 60);
  if (h < 24) return h + "h";
  return Math.round(h / 24) + "d";
}

// ---------- conversations: one per agent terminal ----------
export function clean(s) { return (s ?? "").replace(/^(?:\[ [!.] \] |[^\p{L}\p{N}\p{Ps}\p{Pi}~/])+/u, "").trim(); }
// Every pane running an agent program (Claude Code, Codex…), reporting a status or not.
export function convos() {
  const sp = spaces();
  const tabs = new Map();
  for (const s of sp) for (const t of s.tabs) tabs.set(t.id, { s, t });
  const ag = new Map(agents().map((a) => [a.address, a]));
  const terms = new Map(terminals().map((x) => [x.address, x]));
  const out = [];
  for (const p of panes()) {
    if (!p.terminal) continue;
    const a = ag.get(p.terminal);
    const tm = terms.get(p.terminal);
    const fg = (tm?.foreground?.name || "").toLowerCase();
    const isAgent = !!a || p.program?.agent || /claude|codex|aider|gemini/.test(fg);
    if (!isAgent) continue;
    const where = tabs.get(p.tab);
    if (!where) continue;
    const prog = a?.program ?? p.program;
    const title = clean(a?.title ?? p.title);
    const task = p.name || a?.pane_name || (where.t.named ? where.t.name : "") || (title && title !== prog?.name && !/^[A-Za-z]:\\|^[~/]/.test(title) ? title : "") || (tm?.title && tm.title !== prog?.name && !/^claude$/i.test(tm.title) ? tm.title : "") || (where.t.named ? where.t.name : "") || "New conversation";
    const word = a?.status ?? p.status ?? (typeof tm?.status === "string" ? tm.status : tm?.status?.state) ?? "idle";
    noteStatus(word);
    const status = word === "error" ? "blocked" : ["working", "blocked", "done", "idle"].includes(word) ? word : "idle";
    const isClaude = (a?.app || p.app || "").startsWith("claude") || prog?.key === "claude" || fg.includes("claude");
    out.push({ address: p.terminal, app: isClaude ? "claude" : (prog?.key || "agent"), appName: prog?.name ?? "Agent", status, space: where.s.id, tab: p.tab, task,
      changed: where.t.changed_at ?? tm?.status_ms ?? 0, seq: a?.seq ?? 0, isClaude });
  }
  return out;
}
// ---------- past conversations (ended sessions, listed in the sidebar) ----------
// One is opened as the address "past:<session>", read-only, with Resume. It stays current until another
// conversation is picked, or the shown tab changes (the header watches for that).
export const isPast = (a) => typeof a === "string" && a.startsWith("past:");
export const pastOf = (a) => { const p = S("past", null); return isPast(a) && p?.id === a ? p : null; };
export const activeTab = () => spaces().find((s) => s.active)?.tabs.find((t) => t.active)?.id ?? null;
// The tools hub and the Dashboard cover the whole right side (the "right" stack); picking a conversation, a past one or Coordination leaves them.
export function leaveHub() { const a = findNode(layout(), "right")?.active; if (a === "hub" || a === "dash") run("layout.select", { stack: "right", child: "work" }); }
// The Dashboard: one page over every team, space and the system (specs/dashboard.md). A layout from before it has no page: a big popup.
export const isDash = () => findNode(layout(), "right")?.active === "dash";
export function openDash() {
  if (findNode(layout(), "dash")) { setS("mode", "dash"); run("layout.select", { stack: "right", child: "dash" }); }
  else openOverlay({ mod: "chatdeck", props: { part: "dash" }, kind: "popup", at: "top", offset: 40, width: 1000, height: 680 });
}
export function openPast(item) {
  const id = "past:" + item.session;
  setS("past", { id, session: item.session, path: item.path, cwd: item.cwd, space: item.space, title: item.title, mtime: item.mtime, tab: activeTab() });
  setS("cur", id);
  setS("mode", "convo");
  leaveHub();
  run("layout.select", { stack: "main", child: "convo" });
  applyView("chat");
}
// Picks it up again with claude --resume, in a new tab of its space, in the folder it ran in.
export function resumePast(p) {
  if (!p) return;
  wakeItem({ session: p.session, space: p.space });
  run("tab.new", { space: p.space, folder: p.cwd || undefined, argv: ["claude", "--resume", p.session], focus: true });
  setS("past", null); setS("cur", null);
}
// Archiving or deleting something hidden also ends its hiding: it is done, not "not now".
export const archivePast = (session, on) => { patchS("archived", session, on ? true : undefined); if (on) showItem({ kind: "convo", session }); };
// Hidden conversations, spaces and teams (lib/hiding.js). setHidden writes only a real change: every part re-renders on it.
export const hiddenNow = () => S("hidden", {});
export const setHidden = (h) => { if (JSON.stringify(h) !== JSON.stringify(hiddenNow())) setS("hidden", h); };
export const hideItem = (what) => setHidden(hide(hiddenNow(), what));
export const showItem = (what) => { if (S("hidden", null)) setHidden(show(hiddenNow(), what)); };
export const wakeItem = (what) => { if (S("hidden", null)) setHidden(wake(hiddenNow(), what)); };
// Deleting moves the log (and its folder of attachments, if any) to chatdeck-data/trash, so it can be brought back by hand.
export async function deletePast(item) {
  const js = "const fs=require('fs'),p=require('path');const [f,t]=process.argv.slice(1);fs.mkdirSync(t,{recursive:true});fs.renameSync(f,p.join(t,p.basename(f)));const d=f.replace(/\\.jsonl$/,'');if(fs.existsSync(d))fs.renameSync(d,p.join(t,p.basename(d)));";
  try { const r = await exec("node", ["-e", js, item.path, DATA() + "/trash/" + item.session]); if (r.code !== 0) return false; } catch { return false; }
  archivePast(item.session, false); showItem({ kind: "convo", session: item.session });
  if (S("cur", null) === "past:" + item.session) { setS("past", null); setS("cur", null); }
  return true;
}

export function currentAddress() {
  const cur0 = S("cur", null);
  if (isPast(cur0) && pastOf(cur0)) return cur0;
  const list = convos();
  // The picked conversation while its tab is the one on screen; when focus moves elsewhere
  // (a key, a notification, another client), follow the tab that's shown.
  const sp = spaces().find((s) => s.active);
  const tab = sp?.tabs.find((t) => t.active);
  const cur = S("cur", null);
  const picked = list.find((a) => a.address === cur);
  if (picked && (!tab || picked.tab === tab.id || !list.some((a) => a.tab === tab.id))) return cur;
  // A team member has no tab: it stays current (opened full screen from Coordination) until another is picked.
  if (!picked && cur && terminals().some((x) => x.address === cur && x.state === "live" && x.labels?.team)) return cur;
  const here = list.find((a) => a.tab === tab?.id) ?? list[0];
  return here?.address ?? null;
}
export function currentConvo() { const a = currentAddress(); return convos().find((c) => c.address === a) ?? memberConvo(a); }
// A team member's conversation: it runs in a terminal of its own, not in a tab, so convos() (tabs only) doesn't list it.
// Opened full screen from Coordination it still gets a title, its team, and the Chat / Split / Terminal views.
export function memberConvo(addr) {
  const tm = addr ? terminals().find((x) => x.address === addr && x.state === "live" && x.labels?.team && x.labels?.["chatdeck.name"]) : null;
  if (!tm) return null;
  const L = tm.labels;
  const word = typeof tm.status === "string" ? tm.status : tm.status?.state;
  noteStatus(word);
  return {
    address: addr, task: L["chatdeck.name"], appName: "Claude Code", isClaude: true, space: null, tab: null,
    status: word === "error" ? "blocked" : ["working", "blocked", "done", "idle"].includes(word) ? word : "idle",
    member: { team: L.team, role: L.role || "", model: L["chatdeck.model"] || "", effort: L["chatdeck.effort"] || "" },
  };
}

// ---------- the main area: conversation (chat/split/terminal) or coordination ----------
export function findNode(node, id) {
  if (node?.id === id) return node;
  for (const c of node?.children ?? []) { const f = findNode(c, id); if (f) return f; }
  return null;
}
// Coordination is showing: the stack's own state wins (a key or command can switch it too).
export const isCoord = () => { const m = findNode(layout(), "main"); return m?.active ? m.active === "coord" : S("mode", "convo") === "coord"; };
export const viewOf = (addr) => (S("views", {})[addr]) || "chat";
// Room for the side terminal in Split: what the window leaves after the sidebar and the chat's minimum width.
// The header reports the window's width (winW, logical px); before it has, anything fits.
export function splitRoom() {
  const w = S("winW", 0);
  if (!w) return 9999;
  // The sidebar's width as it is about to be: its layout width lags a fold or unfold by a moment.
  const px = findNode(layout(), "rail")?.size?.px;
  const rail = railFolded() ? 52 : px && px >= 160 ? px : Math.max(200, S("railW", 280));
  return Math.floor(w - rail - 320 - 26);
}
export const canSplit = () => splitRoom() >= 280;
// With the terminal on screen (Split or Terminal view) the "While you were away" card floats over the bottom
// right of the whole conversation area; in Chat view it sits in the chat's own corner.
export const digestFloats = (addr) => { const v = viewOf(addr); return v === "terminal" || (v === "split" && canSplit()); };
export function applyView(view) {
  // The terminal beside the chat belongs to a running agent. With none (nothing open yet, an ended chat, or an
  // agent that didn't come back after a restart) the tab on screen may be a bare shell: show the chat alone.
  const cur = currentAddress();
  if (view !== "chat" && !(cur && (convos().some((c) => c.address === cur) || memberConvo(cur)))) view = "chat";
  // A team member's terminal has no tab: the terminal panel shows it for now (terminal.show), and goes back to its own
  // when another conversation, or Coordination, is shown.
  if (memberConvo(cur) && view !== "chat") { if (S("shownTerm", null) !== cur) { run("terminal.show", { terminal: cur }); setS("shownTerm", cur); } }
  else if (S("shownTerm", null)) { run("terminal.show", {}); setS("shownTerm", null); }
  const lay = layout();
  const term = findNode(lay, "term");
  const room = splitRoom();
  // Remember a width the person dragged to, not one narrowed here to fit the window.
  const px = term?.size?.px;
  if (view !== "terminal" && px && px !== S("termFit", null) && px !== S("termPx", 460)) setS("termPx", px);
  const split = view === "split" && room >= 280;
  // Split in a window too narrow for two panes shows the chat alone until there's room again.
  if (view === "chat" || (view === "split" && !split)) { run("layout.show", { id: "chat" }); run("layout.hide", { id: "term" }); }
  if (split) {
    const fit = Math.max(280, Math.min(S("termPx", 460), room));
    if (S("termFit", null) !== fit) setS("termFit", fit);
    run("layout.show", { id: "chat" }); run("layout.show", { id: "term" }); run("layout.resize", { id: "term", px: fit });
  }
  if (view === "terminal") { run("layout.hide", { id: "chat" }); run("layout.show", { id: "term" }); run("layout.resize", { id: "term", weight: 1 }); }
}
export function setView(addr, view) { if (addr) patchS("views", addr, view); applyView(view); }
export function openConvo(addr) {
  if (!addr) return;
  setS("cur", addr);
  setS("mode", "convo");
  leaveHub();
  run("layout.select", { stack: "main", child: "convo" });
  run("agent.focus", { terminal: addr });
  applyView(viewOf(addr));
}
export function openCoord(team) {
  if (S("shownTerm", null)) { run("terminal.show", {}); setS("shownTerm", null); }
  setS("mode", "coord");
  if (team) setS("team", team);
  leaveHub();
  run("layout.select", { stack: "main", child: "coord" });
}
// Folding keeps its own flag (every part re-renders on it); the width alone can lag behind a resize.
export function toggleRail() { if (S("railAuto", false)) setS("railAuto", false); setRailFolded(!railFolded()); }
export function setRailFolded(fold) {
  if (fold) {
    const w = findNode(layout(), "rail")?.size?.px ?? 280;
    if (w >= 160) setS("railW", w);
    setS("railFold", true);
    run("layout.resize", { id: "rail", px: 52 });
  } else {
    setS("railFold", false);
    run("layout.resize", { id: "rail", px: Math.max(200, S("railW", 280)) });
  }
}
export const railFolded = () => S("railFold", false) === true;

// ---------- sessions: the status bridge's files and Claude Code's logs ----------
const cache = new Map();
export async function readJson(path) {
  try { const t = await readTextFile(path); return t ? JSON.parse(t) : null; } catch {}
  // Over 1 MiB readTextFile doesn't give the whole file (see readTail).
  try { const t = await readTail(path, Infinity); return t ? JSON.parse(t) : null; } catch { return null; }
}
// The shared watchdog beats into watch.json every 20 s: no beat for BEAT_STALE_MS (the same 2 minutes as teamkit.mjs) means it died or hangs.
export const BEAT_STALE_MS = 120000;
export async function watchStale(data) {
  const w = await readJson(data + "/watch.json");
  const b = w && w.beat ? Date.parse(w.beat) : NaN;
  return !Number.isFinite(b) || Date.now() - b > BEAT_STALE_MS;
}
// Usage limits are the account's, not one conversation's, but Claude Code only reports them once a conversation
// has had a reply. Until then (a new or just-resumed chat, right after a restart) use the newest report any
// conversation saved, leaving out windows that have reset since.
let limitsCache = { at: 0, v: null };
export async function latestLimits(cx = null) {
  if (Date.now() - limitsCache.at < 20000) return limitsCache.v;
  let v = null;
  try {
    // Each window (5-hour, weekly) from the newest session that reported it: a session may report only some of them.
    const js = "const fs=require('fs'),p=require('path');const d=process.argv[1];const w={};let at=null;for(const n of fs.readdirSync(d)){if(!n.endsWith('.json'))continue;try{const j=JSON.parse(fs.readFileSync(p.join(d,n),'utf8'));if(!j.rate_limits||!j.at)continue;for(const[k,v]of Object.entries(j.rate_limits)){if(v&&(!w[k]||j.at>w[k].at))w[k]={at:j.at,v}}if(!at||j.at>at)at=j.at}catch{}}const rl={};for(const k in w)rl[k]=w[k].v;process.stdout.write(JSON.stringify(at?{at,rate_limits:rl}:null))";
    const raw = await helperJob("limits", null, 15000, cx);
    v = JSON.parse(raw ?? ((await exec("node", ["-e", js, DATA() + "/sessions"])).stdout || "null"));
  } catch {}
  limitsCache = { at: Date.now(), v };
  return v;
}
export function liveLimits(rl) {
  if (!rl) return null;
  const now = Date.now() / 1000, out = {};
  for (const [k, w] of Object.entries(rl)) if (w && (!w.resets_at || w.resets_at > now)) out[k] = w;
  return Object.keys(out).length ? out : null;
}
export async function bridge(addr) { return addr ? await readJson(DATA() + "/sessions/" + addr + ".json") : null; }
export const encodeCwd = (cwd) => (cwd || "").replace(/[^A-Za-z0-9]/g, "-");
// Whether a terminal runs Claude Code, with a pane or not (team members have none).
export function isClaudeTerm(addr) {
  if (isPast(addr)) return true;
  const c = convos().find((x) => x.address === addr);
  if (c) return c.isClaude;
  const tm = terminals().find((x) => x.address === addr);
  if (!tm) return false;
  const isC = (s) => /(^|[\\/])claude(\.\w+)?$/i.test(String(s ?? ""));
  const app = String(tm.agent || tm.app || tm.report?.app || tm.status?.app || "");
  return app.startsWith("claude") || tm.program?.key === "claude" || isC(tm.foreground?.name) || isC(tm.foreground?.argv?.[0]) || (tm.argv || []).some(isC);
}
// The session log for an agent: from the status bridge. Before the bridge has written anything, the
// newest log in its folder, but never one that belongs to another live conversation or that was last
// written before this terminal started (several conversations often share a folder).
/** The folder a conversation works in, or null. */
const termOf = (addr) => terminals().find((x) => x.address === addr);
export const folderOf = (addr) => { const t = termOf(addr); return t?.foreground?.cwd || t?.cwd || null; };
export async function transcriptPath(addr) {
  if (isPast(addr)) return pastOf(addr)?.path ?? null;
  const b = await bridge(addr);
  if (b?.transcript_path) return b.transcript_path;
  if (!isClaudeTerm(addr)) return null;
  const t = termOf(addr), cwd = folderOf(addr);
  if (!cwd) return null;
  const k = "tp:" + addr;
  if (cache.has(k) && Date.now() - cache.get(k).at < 15000) return cache.get(k).v;
  let v = null;
  try {
    const norm = (p) => String(p).replace(/\\/g, "/").toLowerCase();
    const taken = new Set();
    for (const o of terminals()) {
      if (o.address === addr || o.state !== "live") continue;
      const ob = await bridge(o.address);
      if (ob?.transcript_path) taken.add(norm(ob.transcript_path));
    }
    const r = await exec("node", ["-e", "const fs=require('fs'),p=require('path');const d=process.argv[1];try{const f=fs.readdirSync(d).filter(n=>n.endsWith('.jsonl')).map(n=>({p:p.join(d,n),m:fs.statSync(p.join(d,n)).mtimeMs})).sort((a,b)=>b.m-a.m).slice(0,20);process.stdout.write(JSON.stringify(f))}catch{process.stdout.write('[]')}", CLAUDE() + "/projects/" + encodeCwd(cwd)]);
    const since = (t?.created_ms || 0) - 5000;
    v = JSON.parse(r.stdout || "[]").find((f) => !taken.has(norm(f.p)) && f.m >= since)?.p ?? null;
  } catch {}
  cache.set(k, { at: Date.now(), v });
  return v;
}
// ---------- the helper (bin/helper.mjs) ----------
// One node process that stays running: the reads below go to it instead of starting node each time. Whenever it
// isn't there (not started yet, restarting on new code, or failing), the caller runs the script itself, and the
// helper is asked to start (at most once a minute).
const helper = { info: null, at: 0, downUntil: 0, askedAt: 0, ok: 0, fell: {}, last: null, savedAt: 0 };
// Why calls fell back, kept in chatdeck-data/helper-client.json (per part of Chatdeck), for checking the helper is used.
function noteHelper(job, why) {
  if (why) { helper.fell[why] = (helper.fell[why] || 0) + 1; helper.last = { job, why, at: new Date().toISOString() }; } else helper.ok++;
  if (Date.now() - helper.savedAt < 5000) return;
  helper.savedAt = Date.now();
  const part = (globalThis.__chatdeckPart ||= Math.random().toString(36).slice(2, 7));
  (async () => {
    const f = DATA() + "/helper-client.json";
    let all = {};
    try { all = JSON.parse((await readTextFile(f)) || "{}"); } catch {}
    all[part] = { ok: helper.ok, fell: helper.fell, last: helper.last, at: new Date().toISOString() };
    for (const k of Object.keys(all)) if (Date.now() - Date.parse(all[k].at || 0) > 3600000) delete all[k];
    try { await fs.writeFile(f, JSON.stringify(all, null, 1)); } catch {}
  })();
}
// JSON in plain ASCII, so its length is its length in bytes.
const asciiJson = (o) => JSON.stringify(o).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
async function helperInfo(fresh) {
  if (!fresh && helper.info && Date.now() - helper.at < 30000) return helper.info;
  try { helper.info = JSON.parse(await readTextFile(DATA() + "/helper.json")); } catch { helper.info = null; }
  helper.at = Date.now();
  return helper.info;
}
function askForHelper() {
  if (Date.now() - helper.askedAt < 60000) return;
  helper.askedAt = Date.now();
  exec("node", [BIN() + "/team.mjs", "helper"]).catch(() => {});
}
// The wait is cx.sleep (the caller's task context): Herdr has no setTimeout. Without a cx there is no time limit.
async function httpPost(h, path, body, timeoutMs, cx) {
  let sock = null;
  const work = (async () => {
    sock = await net.connect("127.0.0.1", h.port);
    await sock.write("POST " + path + " HTTP/1.0\r\nHost: 127.0.0.1\r\nx-chatdeck-token: " + h.token + "\r\nContent-Type: application/json\r\nContent-Length: " + body.length + "\r\n\r\n" + body);
    const parts = [];
    for (;;) { const c = await sock.read(1 << 20); if (!c) break; parts.push(Buffer.from(c)); }
    try { sock.close(); } catch {}
    sock = null;
    const text = Buffer.concat(parts).toString("utf8");
    const he = text.indexOf("\r\n\r\n");
    return { status: Number((/^HTTP\/\d\.\d (\d+)/.exec(text) || [])[1] || 0), body: he >= 0 ? text.slice(he + 4) : "" };
  })();
  const late = cx && typeof cx.sleep === "function" ? cx.sleep(timeoutMs).then(() => { throw new Error("timeout"); }) : null;
  try { return await (late ? Promise.race([work, late]) : work); }
  finally { if (sock) { try { sock.close(); } catch {} } }
}
// A job's answer (the script's JSON text), or null: then run the script yourself.
export async function helperJob(job, args, timeoutMs = 15000, cx = null) {
  if (checking()) return null;
  if (Date.now() < helper.downUntil) { noteHelper(job, "waiting"); return null; }
  let why = "no helper.json";
  for (let attempt = 0; attempt < 2; attempt++) {
    const h = await helperInfo(attempt > 0);
    if (!h?.port || !h?.token) { why = "no helper.json"; break; }
    let r = null;
    try { r = await httpPost(h, "/job", asciiJson({ job, args }), timeoutMs, cx); } catch (e) { why = "error: " + String(e?.message ?? e).slice(0, 80); r = null; }
    if (r && r.status === 200) { noteHelper(job, null); return r.body; }
    // Starting again on new code, or the job failed: run it here this time.
    if (r && (r.status === 503 || r.status === 500)) { if (r.status === 503) helper.downUntil = Date.now() + 3000; noteHelper(job, "answered " + r.status); return null; }
    if (r) why = "answered " + r.status;
    // Refused (stopped, or restarted on another port with another token): read its address again once.
  }
  noteHelper(job, why);
  askForHelper();
  helper.downUntil = Date.now() + 10000;
  return null;
}

// Applies a changes-only answer of transcript.mjs to the copy it was asked about; null when it doesn't fit.
export function applyDelta(prev, d) {
  if (!d || !d.delta) return d;
  if (!prev || !Array.isArray(prev.items) || prev.epoch !== d.epoch) return null;
  const byIdx = new Map(d.changed.map(([i, it]) => [i, it]));
  const items = new Array(d.count);
  for (let i = 0; i < d.count; i++) {
    if (byIdx.has(i)) { items[i] = byIdx.get(i); continue; }
    const old = prev.items[d.first + i - prev.first];
    if (!old) return null;
    items[i] = old;
  }
  const { delta, changed, count, ...meta } = d;
  return { ...meta, items };
}

// The reader keeps a cache (chatdeck-data/cache) and only reads what the log gained since last time. When nothing was
// added it says so, and the copy from last time is handed back as it is. Through the helper, an update brings only
// the items added or changed since our copy (a few KB instead of the whole window), merged here.
const lastRead = new Map();
export async function transcript(path, turns = 40, cx = null) {
  if (!path) return null;
  const k = path + "|" + turns, had = lastRead.get(k);
  try {
    const base = [path, "--turns", String(turns), "--cache", DATA() + "/cache"];
    const args = had ? [...base, "--have", String(had.size)] : base;
    let d = null;
    let raw = await helperJob("transcript", had && had.epoch && had.first != null ? [...args, "--since", String(had.ver), "--epoch", had.epoch, "--first", String(had.first), "--count", String(had.items.length)] : args, 15000, cx);
    if (raw != null) {
      d = JSON.parse(raw);
      if (d?.delta) {
        const nothingNew = had && !d.changed.length && d.first === had.first && d.count === had.items.length;
        // Nothing to show changed: keep our copy (the same object, so the chat has nothing to redo).
        if (nothingNew) { Object.assign(had, { size: d.size, ver: d.ver, updated: d.updated, total: d.total, earlier: d.earlier }); return had; }
        d = applyDelta(had, d);
        if (!d) { raw = await helperJob("transcript", base, 15000, cx); d = raw != null ? JSON.parse(raw) : null; }
      }
    }
    if (d == null) d = JSON.parse((await exec("node", [BIN() + "/transcript.mjs", ...args], { timeout: 20000 })).stdout);
    if (d?.same) { if (had) return had; lastRead.delete(k); return transcript(path, turns, cx); }
    if (d && !d.error && d.size) { lastRead.delete(k); lastRead.set(k, d); if (lastRead.size > 8) lastRead.delete(lastRead.keys().next().value); }
    return d;
  } catch (e) { return { error: String(e) }; }
}
// Frugal's per-session status (status, verdict, stats) and its per-prompt verdict history.
export async function frugal(session) {
  if (!session) return null;
  return await readJson(CLAUDE() + "/frugal/status/" + session + ".json");
}
export async function verdicts(session) {
  if (!session) return [];
  try {
    const t = await readTail(CLAUDE() + "/frugal/status/" + session + ".verdicts.jsonl");
    return (t || "").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

// ---------- talking to agents ----------
// Typing a message into an agent's terminal. hc waits for a quiet moment first (and for an unsent draft typed
// in the terminal itself, up to a minute), so it gets far longer than hc()'s default 30 s: cut short, the
// message was lost. Resolves { ok, why, blocked } and never throws.
export async function send(addr, text) {
  if (!addr) return { ok: false, why: "no conversation" };
  let r = null;
  try { r = await exec("hc", ["send", "--json", addr, text], { timeout: 150000 }); }
  catch { try { r = await hc(["send", "--json", addr, text]); } catch (e) { return { ok: false, why: String(e?.message ?? e) }; } }
  if (r && r.code === 0) { let res = null; try { res = JSON.parse(r.stdout); } catch {} return { ok: true, res }; }
  let why = String(r?.stderr || r?.stdout || "hc didn't answer").trim();
  try { const j = JSON.parse(why); why = j?.error?.message || j?.error?.kind || why; } catch {}
  why = why.split("\n")[0].slice(0, 160);
  return { ok: false, why, blocked: /blocked/i.test(why) };
}

// A message you sent from the chat: while it's on its way it shows as "Sending…"; one that doesn't get there
// goes back to the front of the queue, marked, so it's never lost silently. One at a time per conversation.
const SEND_STALE = 180000;
export const sendingOf = (addr) => { const s = S("sending", {})[addr]; return s && Date.now() - s.at < SEND_STALE ? s : null; };
const lastSent = {}; // addr -> { text, at }: the last message handed to the terminal (a double send is refused, a click on what is already typed there only presses Enter)
// The send has shown up in the transcript: end "Sending…" (it holds the queue behind it) whatever kept it going.
export const clearSending = (addr, id) => { if (S("sending", {})[addr]?.id === id) patchS("sending", addr, undefined); };
export { inTranscript };
export const lastSentOf = (addr) => lastSent[addr] || null;
// Herdr has no setTimeout: a wait is cx.sleep. A click's or key's cx ends with that call and can't be kept for the send flow; a task's can.
let napCx = null;
export const useCx = (cx) => { if (!napCx) cx?.spawn?.(async (task) => { napCx = task; }); };
const napFor = (ms) => (napCx ? napCx.sleep(ms) : Promise.resolve());
export function sendMessage(addr, text, opts = {}) {
  if (!addr || !text) return;
  if (!opts.retry && !opts.queued && isDuplicate(lastSent[addr], text)) return;
  lastSent[addr] = { text, at: Date.now() }; // also for one that is only queued: a double click must not queue it twice. queued: it comes from the queue, so it is that one, not a second
  if (sendingOf(addr) && !opts.force) { patchS("queue", addr, [...(S("queue", {})[addr] || []), { id: String(Date.now()), text }]); return; }
  const id = opts.id ?? String(Date.now());
  patchS("sending", addr, { id, text, at: Date.now() });
  (async () => {
    // Stop the turn first, then let it settle (hc wait returns once it stops working).
    if (opts.interrupt) { try { await interrupt(addr); await exec("hc", ["wait", addr, "--timeout", "5"], { timeout: 10000 }); } catch {} }
    // "Sending" lasts until the terminal has taken it: the input box is read back and Enter pressed again if the text is still there.
    const r = opts.typed ? await deliver({ send: async () => { await keysTo(addr, "enter"); return { ok: true }; }, box: async (a) => parseSuggestion(await screen(a)), keys: keysTo, sleep: napFor }, addr, text)
      : await deliver({ send, box: async (a) => parseSuggestion(await screen(a)), keys: keysTo, sleep: napFor }, addr, text);
    clearSending(addr, id);
    if (!r.ok) {
      const q = S("queue", {})[addr] || [];
      patchS("queue", addr, [{ id, text, typed: r.typed || undefined, failed: r.blocked ? "the agent is waiting on a question" : r.why }, ...q.filter((x) => x.id !== id)]);
    }
  })();
}
/** What you typed for a conversation: sent now, or kept for when its turn ends. true when it was sent. */
export function sendOrQueue(addr, text) {
  if (!["working", "blocked"].includes(statusOf(addr))) { sendMessage(addr, text); return true; }
  patchS("queue", addr, [...(S("queue", {})[addr] || []), { id: String(Date.now()), text }]); return false;
}
/** What you do with a message that waits: op is now, up, remove or edit (it leaves the queue to be typed anew), or all (every one now, as one message). Gives the text, or null when it isn't there any more. */
export function queueOp(addr, op, id) {
  const q = [...(S("queue", {})[addr] || [])], i = op === "all" ? 0 : q.findIndex((x) => x.id === id), item = q[i], keep = (l) => patchS("queue", addr, l.length ? l : undefined);
  if (!item) return null;
  const send = (text, more) => sendMessage(addr, text, { force: true, queued: true, interrupt: statusOf(addr) === "working", ...more });
  if (op === "all") { // One that is typed in the terminal already only needs Enter: it goes by itself, the others right after it, as one message.
    const typed = q.find((x) => x.typed), rest = q.filter((x) => x !== typed), text = rest.map((x) => x.text).join("\n\n");
    keep(typed && rest.length ? [{ id: rest[0].id, text }] : []); if (typed) send(typed.text, { id: typed.id, typed: true }); else send(text); return text;
  }
  if (op === "up") { if (i > 0) [q[i - 1], q[i]] = [q[i], q[i - 1]]; } else q.splice(i, 1);
  if (op === "now") send(item.text, { id: item.id, typed: item.typed, retry: item.typed }); // typed: already in the terminal, only Enter is needed
  keep(q); return item.text;
}
/** The key the person has for a command, as words ("Ctrl+Shift+P"), or null. */
export const shortcutOf = (action) => { const k = (keys() ?? []).find((x) => x.section === "global" && x.action === action)?.keys; return k ? k.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join("+") : null; };
/** Runs a node program of Chatdeck's in a terminal of its own, which stays when this window closes. args: the script and what it gets. */
export const runNode = (name, args, cwd) => hc(["run", "--bg", "--name", name, ...(cwd ? ["--cwd", cwd] : []), "--no-parent", "--outlive-parent", "--no-notify", "--json", "--", "node", ...args]);
/** Asks one of Chatdeck's programs in bin; it answers with a line of JSON. null when it didn't. */
export const askNode = async (file, args, timeout = 60000) => { try { return JSON.parse((await exec("node", [BIN() + "/" + file, ...args], { timeout })).stdout); } catch { return null; } };
/** The same for a program that takes a word and an object with it. */
export const askWord = (file, ms) => (word, o, timeout = ms) => askNode(file, [word, ...(o ? [JSON.stringify(o)] : [])], timeout);
/** Puts a text into a box to go on typing after it: a box of several lines leaves the cursor at the start by itself. */
export function putText(input, text) { input.set_value(text); input.set_selected_range?.({ start: text.length, end: text.length }); input.focus(); }
/** The frame around a text field. */
export const fieldBox = (t, el, w) => (w ? div().w(w) : div().w_full()).px(9).py(5).rounded(7).border(1).border_color(t.border).bg(t.background).text_size(13).child(el);
export const keysTo = (addr, ...k) => hc(["keys", addr, ...k]);
export const interrupt = (addr) => hc(["interrupt", addr]);
// Claude Code's live activity line while it works, e.g. "✽ Wandering… (4m 10s · ↓ 25.4k tokens · deep in thought)":
// { verb, parts } read from the bottom of the screen, or null.
export function parseActivity(text) {
  const lines = (text || "").split("\n");
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 25); i--) {
    const m = /^\s*\S\s+([A-Z][^()…]{0,40}…)\s*(?:\((.*)\))?\s*$/.exec(lines[i]);
    if (m) return { verb: m[1], parts: (m[2] || "").split(" · ").map((s) => s.trim()).filter((s) => s && !/esc to interrupt/i.test(s)) };
  }
  return null;
}
export { parseRelay } from "../bin/wrapped.mjs";
export async function screen(addr) { try { const r = await hc(["read", addr, "--lines", "0"]); return r.stdout; } catch { return ""; } }
// What sits in Claude Code's input box (between the two rules at the bottom of its screen): after a reply it's
// usually Claude Code's suggested next prompt, the grey text Tab accepts. Text alone can't tell that apart from
// something typed into the terminal and not sent; either way it's what Enter would send there.
export function parseSuggestion(text) {
  const lines = (text || "").split("\n");
  const isRule = (l) => /^\s*─{8,}\s*$/.test(l);
  let b = -1;
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 30); i--) if (isRule(lines[i])) { b = i; break; }
  if (b < 0) return null;
  let a = -1;
  for (let i = b - 1; i >= Math.max(0, b - 12); i--) if (isRule(lines[i])) { a = i; break; }
  if (a < 0 || !/^\s*❯/.test(lines[a + 1] || "")) return null;
  const s = lines.slice(a + 1, b).map((l, i) => (i === 0 ? l.replace(/^\s*❯\s?/, "") : l).trim()).filter(Boolean).join(" ").trim();
  // An empty box shows Claude Code's placeholder hint (Try "…"): that's not a suggestion.
  if (/^Try ".*"$/.test(s)) return null;
  return s || null;
}
// Things Chatdeck met and didn't recognise or handle: logged to chatdeck-data/logs/unhandled.jsonl (bin/unhandled.mjs, read with
// "team unhandled") so a gap can be found and fixed. Each distinct thing is sent at most once per 10 minutes from here.
const sentUnhandled = new Map();
export function logUnhandled(kind, key, detail) {
  const id = kind + "\0" + key, now = Date.now();
  if (now - (sentUnhandled.get(id) || 0) < 600000) return;
  sentUnhandled.set(id, now);
  if (sentUnhandled.size > 500) sentUnhandled.clear();
  exec("node", [BIN() + "/team.mjs", "unhandled", "add", kind, String(key).slice(0, 120), JSON.stringify(detail ?? {}).slice(0, 1500)]).catch(() => {});
}
// An agent status word Chatdeck doesn't know (it treats it as idle): note it, whatever the caller then does.
const STATUS_WORDS = new Set(["working", "blocked", "done", "idle", "error"]);
export function noteStatus(word) { if (word && typeof word === "string" && !STATUS_WORDS.has(word)) logUnhandled("agent-status", word, {}); }
// When parseDialog can't read a prompt, the card shows the terminal's own text instead of nothing (bin/dialog.mjs).
export { rawDialog, looksLikeDialog };
// The screens parseDialog couldn't read, kept (the last ten, in chatdeck-data/dialog-misses) so the parser can be fixed from a real one.
export async function recordDialogMiss(addr, text, question) {
  try {
    const dir = DATA() + "/dialog-misses";
    await fs.mkdir(dir, { recursive: true });
    const name = Date.now() + "-" + String(addr).replace(/[^A-Za-z0-9_-]/g, "") + ".txt";
    await fs.writeFile(dir + "/" + name, text ?? "");
    logUnhandled("dialog-unreadable", question || "(no question found)", { file: name, lines: String(text ?? "").split("\n").length });
    const all = (await fs.readdir(dir)).filter((n) => n.endsWith(".txt")).sort();
    for (const n of all.slice(0, Math.max(0, all.length - 10))) await fs.unlink(dir + "/" + n);
  } catch {}
}
// A Claude Code question or permission dialog on screen: its question and numbered options (bin/dialog.mjs).
export { parseDialog };
// Picks an option from parseDialog: its number, or arrow keys then Enter.
// Permission prompts are tracked (bin/approvals.mjs): when one is first seen, and how it ended (which option the person picked, or that it was resolved
// elsewhere) with the class of what it asked about (never the command itself, a path or contents) and how long it waited. Logged to chatdeck-data/approvals.jsonl.
function approvalWho(addr) {
  const tm = terminals().find((x) => x.address === addr);
  return { team: tm?.labels?.team || null, member: tm?.labels?.["chatdeck.name"] || tm?.name || null };
}
export function recordApproval(entry) {
  fs.mkdir(DATA(), { recursive: true }).then(() => fs.appendFile(DATA() + "/approvals.jsonl", JSON.stringify({ t: new Date().toISOString(), ...entry }) + "\n")).catch(() => {});
}
const approvals = tracker((addr, e) => recordApproval({ ...e, ...approvalWho(addr) }));
export const noteDialog = (addr, d) => approvals.note(addr, d);          // a dialog is on screen for this terminal
export const resolvedElsewhere = (addr) => approvals.gone(addr);         // it went away without one of our buttons: answered in the terminal, or by auto mode
const missed = new Map(); // address -> the prompt that couldn't be read, so it is saved once
/** What the agent asks on its screen now: parseDialog's prompt, or the terminal's own text when that can't be read (never just "waiting for you"; it is saved once, for fixing the parser). */
export async function readDialog(addr) {
  const text = await screen(addr); let d = parseDialog(text);
  if (!d) { d = rawDialog(text); const k = d ? d.question : ""; if (d && looksLikeDialog(text) && missed.get(addr) !== k) { missed.set(addr, k); recordDialogMiss(addr, text, d.question); } }
  noteDialog(addr, d); return d;
}
// `shown` is the prompt the button belongs to: the screen is read again first, and nothing is pressed (false) when it asks something else by now.
// True: answered. "failed": the terminal didn't take the key. Null: an answer is already on its way.
const answeringNow = new Set();
export async function answerDialog(addr, picked, shown) {
  if (answeringNow.has(addr)) return null; // a double click answers once: the first one says how it went
  answeringNow.add(addr);
  try { const o = optionNow(shown, picked, await screen(addr)); if (!o) return false; return (await pressOption(addr, o)) || "failed"; }
  catch { return "failed"; } finally { answeringNow.delete(addr); }
}
// True once the terminal took every key.
const took = async (addr, ...k) => (await keysTo(addr, ...k))?.code === 0;
async function pressOption(addr, o) {
  approvals.hold(addr, true);
  try { const ok = await pressKeys(addr, o); if (ok) approvals.answered(addr, o); return ok; } // recorded only once the terminal took it
  finally { approvals.hold(addr, false); }
}
async function pressKeys(addr, o) {
  if (o.key) return took(addr, o.key);
  const n = Math.abs(o.steps || 0);
  const k = (o.steps || 0) < 0 ? "up" : "down";
  if (n && !(await took(addr, ...Array(n).fill(k)))) return false; // Enter now would take another choice
  return took(addr, "enter");
}
// The same for a prompt that is shown as the terminal's text: a key goes in only while the terminal shows that text. Claude Code's activity line, whose clock runs on, is left out.
const sameText = (d) => String(d?.context ?? "").split("\n").filter((l) => !/^\s*\S\s+[A-Z][^()…]{0,40}…\s*(?:\(.*\))?\s*$/.test(l)).map((l) => l.trim()).join("\n");
export async function pressRaw(addr, key, shown) {
  if (answeringNow.has(addr)) return null;
  answeringNow.add(addr);
  try { const text = await screen(addr); if (!text) return "failed"; const now = rawDialog(text); if (!now || sameText(now) !== sameText(shown)) return false; return (await took(addr, key)) || "failed"; }
  catch { return "failed"; } finally { answeringNow.delete(addr); }
}

// ---------- small widgets ----------
// Something is going on: three dots that take turns, and what it is. Drawn by Herdr itself and only while on screen (3 small redraws a second; spin and loop redraw 30 times).
export function waiting(t, text, c) {
  const dots = div().flex_none().w(40).text_size(10).text_color(c ?? t.accent);
  return h_flex().gap(8).items_center().child(typeof dots.frames === "function" ? dots.frames(["●○○", "○●○", "○○●"], 350) : dots.child("●●●")).child(div().flex_1().min_w(0).text_size(13).line_height(1.45).text_color(t.muted).child(text));
}
export function btn(t, id, label, onClick, kind = "plain") {
  const primary = kind === "primary", amber = kind === "amber";
  return div().id(id).flex_none().h(28).px(11).rounded(7).flex().items_center().justify_center().text_size(12.5).cursor_pointer()
    .when(primary, (e) => e.bg(t.solid ?? t.accent).text_color(t.solid_foreground ?? "#ffffff").hover((s) => s.opacity(0.9)))
    .when(amber, (e) => e.bg(t.blocked).text_color("#1a1205").font_semibold())
    .when(!primary && !amber, (e) => e.border(1).border_color(t.border).text_color(t.foreground).hover((s) => s.bg(t.hover)))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((e, cx) => { cx.stop_propagation(); onClick(e, cx); })
    .child(label);
}
export function iconBtn(t, id, icon, tip, onClick, size = 28) {
  return div().id(id).size(size).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((e, cx) => { cx.stop_propagation(); onClick(e, cx); })
    .child(typeof icon === "string" && icon.endsWith(".svg") ? svg(icon).size(15) : icon);
}
export const ICON = (n) => MOD + "/icons/" + n + ".svg";
/** How full something is: a track of w by h, filled up to pct. */
export const meterBar = (w, h, pct, track, fill) => div().w(w).h(h).rounded(h / 2).bg(track).overflow_hidden().child(div().h_full().w(Math.round((w * Math.max(0, Math.min(100, pct))) / 100)).bg(fill));
export function pill(t, text, fg, bg) { return div().flex_none().h(22).px(9).rounded_full().flex().items_center().text_size(11.5).text_color(fg).bg(bg).child(text); }
export function sectionLabel(t, text, color) { return div().text_size(11).text_color(color ?? t.dim).child(text.toUpperCase()); }
export function kv(t, k, v) { return h_flex().justify_between().gap(12).text_size(12.5).child(div().text_color(t.muted).child(k)).child(div().font_family(mono).text_size(12).text_color(t.foreground).child(String(v))); }
export { effortName } from "../bin/models.mjs";
export function fmtTokens(n) { if (n == null) return "?"; if (n >= 1e6) return (n / 1e6).toFixed(1) + "M"; if (n >= 1e3) return Math.round(n / 1e3) + "k"; return String(n); }

// A wait in minutes as "45m", "3h 2m" or "6d 23h".
export function span(mins) {
  const m = Math.max(0, Math.round(mins));
  if (m < 60) return m + "m";
  if (m < 48 * 60) return Math.floor(m / 60) + "h " + (m % 60) + "m";
  return Math.floor(m / 1440) + "d " + Math.floor((m % 1440) / 60) + "h";
}
// What to call a terminal: its conversation's name, its team name, else its address.
export function nameOf(addr) {
  const c = convos().find((x) => x.address === addr);
  if (c) return c.task;
  const tm = terminals().find((x) => x.address === addr);
  return tm?.labels?.["chatdeck.name"] || tm?.name || addr;
}
// "5:13 PM" today, "Yesterday 5:13 PM", else "Nov 24" (with the year when it isn't this one).
export function when(ts) {
  const d = new Date(ts);
  if (isNaN(d)) return "";
  const now = new Date();
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return hhmm(ts);
  if (diff === 1) return "Yesterday " + hhmm(ts);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()];
  return mon + " " + d.getDate() + (d.getFullYear() !== now.getFullYear() ? ", " + d.getFullYear() : "");
}
export function hhmm(ts) { const d = new Date(ts); if (isNaN(d)) return ""; let h = d.getHours(); const m = String(d.getMinutes()).padStart(2, "0"); const ap = h >= 12 ? "PM" : "AM"; h = h % 12 || 12; return h + ":" + m + " " + ap; }

// The end of a text file of any size (readTextFile stops at 1 MiB): whole lines, at most maxBytes (counted in
// characters). Read by Herdr itself, off the UI thread: no node process for each read.
export async function readTail(path, maxBytes = 768 * 1024) {
  try {
    const t = await fs.readFile(path, "utf8");
    return t.length <= maxBytes ? t : t.slice(t.indexOf("\n", t.length - maxBytes) + 1);
  } catch { return null; }
}

// Whether anyone can see the window: polling that only feeds the screen waits while it's hidden or minimized.
export const onScreen = () => window()?.visible !== false;

// The teams (chatdeck-data/teams/<id>/team.json), as "team.mjs teams" lists them, read here instead of by a node process.
export async function listTeams() {
  const root = DATA() + "/teams";
  let ents = [];
  try { ents = await fs.readdir(root, { withFileTypes: true }); } catch { return []; }
  const ids = ents.filter((e) => e.isDirectory()).map((e) => e.name).sort();
  const out = [];
  for (const id of ids) {
    let info = null;
    try { const t = await readTextFile(root + "/" + id + "/team.json"); info = t ? JSON.parse(t) : null; } catch {}
    out.push({ id, name: id, ...(info || {}) });
  }
  return out;
}

/** How many questions of a team wait for the person. */
export const openAsks = async (id) => (await openQuestions(id)).length;
export async function openQuestions(id) { const q = await readJson(DATA() + "/teams/" + id + "/questions.json"); return (Array.isArray(q) ? q : []).filter((x) => x?.status === "open"); }
/** The live members of every team. */
export const liveMembers = () => terminals().filter((x) => x.state === "live" && x.labels?.team).map((x) => ({
  team: x.labels.team, address: x.address, name: x.labels["chatdeck.name"] || x.name || x.address, role: x.labels.role || "worker", life: x.labels.life || "worker",
  model: x.labels["chatdeck.model"] || "", effort: x.labels["chatdeck.effort"] || "", picked: x.labels["chatdeck.picked"] || "", task: x.labels["chatdeck.task"] || "", status: x.status, parent: x.parent }));

// A team's log (log.jsonl), kept per team and read again only for the lines added since: the log only grows, and
// parsing all of it every few seconds (one team's is hundreds of KB) was steady work on Herdr's UI thread. Coordination
// and the sidebar share it. The last 5000 entries are kept.
const teamLogs = new Map();
export async function teamLog(id) {
  if (!id) return [];
  const path = DATA() + "/teams/" + id + "/log.jsonl";
  let text = null;
  try { text = await fs.readFile(path, "utf8"); } catch { text = null; }
  if (text == null) { teamLogs.delete(id); return []; }
  let c = teamLogs.get(id);
  // Rewritten rather than added to (shorter, or the part already read changed): read it all again.
  if (!c || text.length < c.len || text.slice(Math.max(0, c.len - 64), c.len) !== c.edge) c = { len: 0, edge: "", entries: [] };
  // Only whole lines: a line still being written is read next time.
  const upto = text.lastIndexOf("\n") + 1;
  if (upto > c.len) {
    const add = [];
    for (const l of text.slice(c.len, upto).split("\n")) { if (!l) continue; try { add.push(JSON.parse(l)); } catch {} }
    const entries = add.length ? c.entries.concat(add) : c.entries;
    c = { len: upto, edge: text.slice(Math.max(0, upto - 64), upto), entries: entries.length > 5000 ? entries.slice(-5000) : entries };
  }
  teamLogs.set(id, c);
  return c.entries;
}
// Status word for any terminal, with a pane or not (team members have none).
export function statusOf(addr) {
  const c = convos().find((x) => x.address === addr);
  if (c) return c.status;
  const tm = terminals().find((x) => x.address === addr && x.state === "live");
  const w = typeof tm?.status === "string" ? tm.status : tm?.status?.state;
  noteStatus(w);
  return w === "error" ? "blocked" : ["working", "blocked", "done", "idle"].includes(w) ? w : null;
}
// Queued messages, for every conversation (shown or not): the next one goes out when its agent stops working.
const dispatching = new Set();
export function dispatchQueues() {
  const all = S("queue", {});
  for (const [addr, q] of Object.entries(all)) {
    if (!q?.length || dispatching.has(addr) || sendingOf(addr)) continue;
    const st = statusOf(addr);
    if (!st) continue; // its terminal is gone (or not reported yet): keep the messages, the chat shows them
    if (st === "working" || st === "blocked") continue;
    const [first, ...rest] = q;
    if (first.failed) continue; // waits for you: Send now, edit or remove
    dispatching.add(addr);
    patchS("queue", addr, rest.length ? rest : undefined);
    sendMessage(addr, first.text, { id: first.id, force: true, queued: true }); // marks it "sending" at once, which holds the rest
    dispatching.delete(addr);
  }
}
