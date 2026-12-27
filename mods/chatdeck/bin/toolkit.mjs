// The tool registry's logic: reads nothing and draws nothing (no imports), so the mod (lib/tools.js), the team command and the tests all use it.
// A tool is a status file plus a manifest (tools/README.md). This turns the two into what Chatdeck shows: a chip, a card, actions.

export const STATES = ["bad", "stale", "warn", "dry-run", "ok", "off"]; // worst first
export const severity = (s) => { const i = STATES.indexOf(s); return i < 0 ? STATES.length : STATES.length - 1 - i; };
export const worst = (tools) => tools.reduce((w, t) => (severity(t.state) > severity(w) ? t.state : w), "off");

const ID = /^[a-z0-9-]{1,23}$/; // the terminal is named chatdeck-<id>, and a terminal name is at most 32 characters
const PLACEHOLDER = /\{(mod|tool)\}/g;

// ---------- paths: a manifest may only point inside its roots ----------
export const safeRel = (p) => typeof p === "string" && p.length > 0 && p.length < 300 && !p.startsWith("/") && !/(^|[\\/])\.\.([\\/]|$)/.test(p) && !p.includes("\0") && !/^[A-Za-z]:/.test(p);

// ---------- expressions ----------
// numbers, true/false/null, "strings", paths (a.b[0].c), ! - * / + - < <= > >= == != && || and parentheses. No calls, no assignment.
function tokenize(src) {
  const out = [];
  const re = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*|\[\d+\])*)|(&&|\|\||==|!=|<=|>=|[-+*/<>!()]))/y;
  let i = 0;
  while (i < src.length) {
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) { if (/^\s*$/.test(src.slice(i))) break; throw new Error("unexpected '" + src.slice(i, i + 8).trim() + "'"); }
    i = re.lastIndex;
    if (m[1] !== undefined) out.push({ t: "num", v: Number(m[1]) });
    else if (m[2] !== undefined) out.push({ t: "str", v: m[2].slice(1, -1).replace(/\\(.)/g, "$1") });
    else if (m[3] !== undefined) out.push({ t: "path", v: m[3] });
    else out.push({ t: "op", v: m[4] });
  }
  return out;
}
export function getPath(scope, path) {
  let cur = scope;
  for (const part of path.match(/[A-Za-z_]\w*|\[\d+\]/g) ?? []) {
    if (cur == null || typeof cur !== "object") return null;
    cur = part[0] === "[" ? cur[Number(part.slice(1, -1))] : Object.prototype.hasOwnProperty.call(cur, part) ? cur[part] : null;
  }
  return cur === undefined ? null : cur;
}
const BIN = [["||"], ["&&"], ["==", "!="], ["<", "<=", ">", ">="], ["+", "-"], ["*", "/"]];
export function evalExpr(src, scope) {
  if (typeof src !== "string" || src.length > 300) throw new Error("expression too long");
  const toks = tokenize(src);
  let pos = 0;
  const peek = () => toks[pos];
  const num = (x) => (typeof x === "number" ? x : null);
  const apply = (op, a, b) => {
    if (op === "||") return a || b;
    if (op === "&&") return a && b;
    if (op === "==") return a === b;
    if (op === "!=") return a !== b;
    if (a == null || b == null) return op === "+" && typeof a === "string" ? a + b : ["<", "<=", ">", ">="].includes(op) ? false : null;
    if (op === "<") return a < b;
    if (op === "<=") return a <= b;
    if (op === ">") return a > b;
    if (op === ">=") return a >= b;
    if (op === "+") return typeof a === "string" || typeof b === "string" ? String(a) + String(b) : num(a) == null || num(b) == null ? null : a + b;
    if (num(a) == null || num(b) == null) return null;
    if (op === "-") return a - b;
    if (op === "*") return a * b;
    if (op === "/") return b === 0 ? null : a / b;
    return null;
  };
  const primary = (depth) => {
    if (depth > 30) throw new Error("expression too deep");
    const k = peek();
    if (!k) throw new Error("expression ends early");
    pos++;
    if (k.t === "num" || k.t === "str") return k.v;
    if (k.t === "path") return k.v === "true" ? true : k.v === "false" ? false : k.v === "null" ? null : getPath(scope, k.v);
    if (k.v === "(") { const v = level(0, depth + 1); if (peek()?.v !== ")") throw new Error("missing )"); pos++; return v; }
    if (k.v === "!") return !primary(depth + 1);
    if (k.v === "-") { const v = primary(depth + 1); return num(v) == null ? null : -v; }
    throw new Error("unexpected '" + k.v + "'");
  };
  const level = (i, depth) => {
    if (i >= BIN.length) return primary(depth);
    let left = level(i + 1, depth);
    while (peek()?.t === "op" && BIN[i].includes(peek().v)) { const op = toks[pos++].v; left = apply(op, left, level(i + 1, depth)); }
    return left;
  };
  const v = level(0, 0);
  if (pos < toks.length) throw new Error("unexpected '" + toks[pos].v + "'");
  return v;
}
// Never throws: a broken expression in a manifest must not take the bar down. Returns undefined when it can't be evaluated.
export const tryEval = (src, scope) => { try { return evalExpr(src, scope); } catch { return undefined; } };
export const truthy = (src, scope) => src == null ? true : Boolean(tryEval(src, scope));

const show = (v) => (v == null ? "" : typeof v === "number" ? String(Math.round(v * 100) / 100) : String(v));
// "{name} · {pid}": each {path} becomes the value at that path (a missing one becomes nothing).
export const template = (str, scope) => (typeof str === "string" ? str.replace(/\{([A-Za-z_][\w.[\]]*)\}/g, (_m, p) => show(getPath(scope, p))) : "");

// ---------- manifests ----------
export function validateManifest(m, source = "tool.json") {
  const errors = [];
  const bad = (msg) => errors.push(source + ": " + msg);
  if (!m || typeof m !== "object" || Array.isArray(m)) return { ok: false, errors: [source + ": not an object"] };
  if (!ID.test(m.id ?? "")) bad("id must be a-z, 0-9 and - (1 to 23 characters)");
  if (typeof m.title !== "string" || !m.title.trim()) bad("title is required");
  if (!safeRel(m.status)) bad("status must be a relative path without ..");
  if (m.run != null && (!Array.isArray(m.run) || !m.run.length || m.run.some((x) => typeof x !== "string"))) bad("run must be a list of strings");
  if (m.terminal != null && !/^[a-z0-9_-]{1,32}$/.test(m.terminal)) bad("terminal must be 1 to 32 characters of a-z, 0-9, - and _");
  if (m.code_file != null && typeof m.code_file !== "string") bad("code_file must be a string");
  if (m.developer != null && typeof m.developer !== "boolean") bad("developer must be true or false");
  if (m.platforms != null && (!Array.isArray(m.platforms) || m.platforms.some((x) => typeof x !== "string"))) bad("platforms must be a list of strings");
  for (const k of ["state", "actions", "sections"]) if (m[k] != null && !Array.isArray(m[k])) bad(k + " must be a list");
  const list = (v) => (Array.isArray(v) ? v : []);
  for (const r of list(m.state)) { if (typeof r?.when !== "string" || !STATES.includes(r?.is)) bad("state rules need a when expression and one of " + STATES.join(", ")); else if (tryEval(r.when, {}) === undefined) bad("state rule does not parse: " + r.when); }
  for (const a of list(m.actions)) { if (typeof a?.label !== "string" || !Array.isArray(a?.run) || !a.run.length || a.run.some((x) => typeof x !== "string")) bad("an action needs a label and a run list"); }
  for (const s of list(m.sections)) { if (!["meter", "bars", "events", "rows", "text", "chart"].includes(s?.type)) bad("unknown section type " + JSON.stringify(s?.type)); }
  return { ok: errors.length === 0, errors };
}
// {mod} and {tool} only. Nothing from a status file ever reaches a command.
export const expand = (str, vars) => String(str).replace(PLACEHOLDER, (_m, k) => vars[k] ?? "");
export const expandRun = (run, vars) => run.map((x) => expand(x, vars));
// A tool marked "developer": true is for people who work on Chatdeck: it is absent unless developer mode is on (bin/devmode.mjs).
export const shownFor = (m, developer) => !m.developer || Boolean(developer);
export const supportedHere = (m, platform) => !m.platforms || m.platforms.includes(platform);

// ---------- what to show ----------
// view(manifest, status, now): the model the bar, popover and hub draw. `status` is the parsed status file, or null when there is none.
export function view(m, status, now = Date.now() / 1000) {
  const base = { id: m.id, title: m.title, wide: Boolean(m.wide), sections: [], actions: [], chip: null };
  if (!status || typeof status !== "object") return { ...base, state: "off", age: null, note: "Not running" };
  const age = typeof status.at === "number" ? Math.max(0, now - status.at) : Infinity;
  const stale = age > (m.stale_after_s ?? 15);
  let state = "ok";
  for (const r of m.state ?? []) if (truthy(r.when, status)) { state = r.is; break; }
  if (stale) state = "stale";
  const c = m.chip ?? {};
  let v = c.value ? tryEval(c.value, status) : null;
  if (typeof v === "number" && c.round) v = Math.round(v / c.round) * c.round;
  const chip = { label: c.label ?? m.title, value: stale ? "stopped" : v == null ? "n/a" : template(c.format ?? "{value}", { value: v }) };
  const sections = [];
  for (const s of m.sections ?? []) {
    if (!truthy(s.when, status)) continue;
    const before = sections.length;
    if (s.type === "meter") {
      const pct = tryEval(s.value, status);
      sections.push({ type: "meter", label: s.label ?? "", pct: typeof pct === "number" ? Math.max(0, Math.min(100, pct)) : null, note: s.note ? template(s.note, status) : "" });
    } else if (s.type === "bars") {
      let list = getPath(status, s.list ?? "");
      list = Array.isArray(list) ? list : [];
      const rows = list.filter((it) => it && typeof it === "object" && truthy(s.where, it)).map((it) => {
        const val = tryEval(s.value, it), max = s.max ? tryEval(s.max, it) : null;
        return { name: template(s.name ?? "{name}", it), value: typeof val === "number" ? val : 0, max: typeof max === "number" ? max : null,
          pct: typeof val === "number" && typeof max === "number" && max > 0 ? Math.min(100, (100 * val) / max) : null, text: template(s.format ?? "{value}", { ...it, value: val, max }) };
      }).sort((a, b) => b.value - a.value);
      sections.push({ type: "bars", title: s.title ?? "", rows: rows.slice(0, s.limit ?? 8), more: Math.max(0, rows.length - (s.limit ?? 8)), plimit: s.popover_limit ?? null, empty: template(s.empty ?? "", status) });
    } else if (s.type === "events") {
      let list = getPath(status, s.list ?? "");
      list = Array.isArray(list) ? list.slice().reverse() : [];
      const all = list.filter((it) => it && typeof it === "object");
      const rows = all.slice(0, s.limit ?? 6).map((it) => {
        const dry = s.dry ? Boolean(tryEval(s.dry, it)) : false;
        const t = s.time ? getPath(it, s.time) : null;
        return { title: template(dry && s.title_dry ? s.title_dry : s.title_text ?? "{title}", it), detail: template(s.detail ?? "", it), value: template(s.value ?? "", it), time: typeof t === "number" ? t : null, dry, tone: s.tone ? String(getPath(it, s.tone) ?? "") : "" };
      });
      sections.push({ type: "events", title: s.title ?? "", rows, more: Math.max(0, all.length - (s.limit ?? 6)), plimit: s.popover_limit ?? null, empty: template(s.empty ?? "Nothing yet.", status) });
    } else if (s.type === "rows") {
      sections.push({ type: "rows", title: s.title ?? "", rows: (s.rows ?? []).map((r) => ({ k: String(r.k ?? ""), v: template(r.v ?? "", status) })) });
    } else if (s.type === "text") sections.push({ type: "text", text: template(s.text ?? "", status) });
    else if (s.type === "chart") {
      let pts = getPath(status, s.history ?? "");
      pts = Array.isArray(pts) ? pts.filter((n) => typeof n === "number" && Number.isFinite(n)).slice(-200) : [];
      const bands = (s.bands ?? []).map((b) => ({ at: tryEval(b.at, status), state: b.state })).filter((b) => typeof b.at === "number").sort((a, b) => a.at - b.at);
      const hv = s.headline?.value ? tryEval(s.headline.value, status) : null;
      sections.push({ type: "chart", title: s.title ?? "", points: pts, min: typeof s.min === "number" ? s.min : 0, max: typeof s.max === "number" ? s.max : 100, bands,
        head: hv == null ? null : { text: template(s.headline.format ?? "{value}", { value: hv }), label: s.headline.label ?? "" }, caption: s.caption ? template(s.caption, status) : "" });
    }
    if (sections.length > before) { const last = sections[sections.length - 1]; last.side = s.side === "right" ? "right" : "left"; last.popover = s.popover !== false; } // popover:false keeps a section out of the small card // a wide card puts "right" sections in its second column
  }
  const actions = (m.actions ?? []).map((a, i) => ({ i, label: a.label, confirm: a.confirm !== false, show: truthy(a.when, status) })).filter((a) => a.show).map(({ i, label, confirm }) => ({ i, label, confirm }));
  return { ...base, state, age: Number.isFinite(age) ? age : null, chip, sections, actions, note: stale ? "Stopped" : "" };
}
// What a redraw should compare: everything shown except how old the heartbeat is.
export const keyOf = (v) => JSON.stringify({ ...v, age: undefined });
// Worst state first, then by title, so trouble moves left in the bar.
export const sortTools = (list) => list.slice().sort((a, b) => severity(b.state) - severity(a.state) || a.title.localeCompare(b.title));
// Chips shown in the bar: not the tools that are off, and only `max` of the rest (the others fold into "+N").
export function barPlan(list, max) {
  const live = sortTools(list.filter((t) => t.state !== "off"));
  return { shown: live.slice(0, max), more: Math.max(0, live.length - max) };
}
