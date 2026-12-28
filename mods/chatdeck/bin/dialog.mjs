// parseDialog reads a Claude Code question or permission prompt off the terminal screen (the chat card and the toast use it); when it can't
// read the menu, rawDialog shows what the terminal shows instead of nothing.
// A question or permission dialog Chatdeck doesn't recognise (a layout it hasn't seen, more than nine options, a new kind of prompt)
// must never leave you with only "is waiting for you": this returns the screen's last lines, cleaned up, as the card's text.
// No imports: the mod, the toast and the tests all use it.

const BOX = /[│╭╮╰╯┃┏┓┗┛]/g;
const RULE = /^\s*[─━═\-_]{3,}\s*$/;
// Claude Code's own chrome under the dialog: not part of the question.
const CHROME = /^\s*(?:[⏵▶►]{1,2}\s.*|\?\s+for shortcuts.*|ctrl\+[a-z] to .*|\d+(?:\.\d+)?%?\s*(?:context|tokens).*)$/i;

// text: the terminal screen. Returns { question, context, options: [], raw: true } or null when the screen has nothing on it.
// Does the screen show a prompt that waits for a choice (numbered menu, or an Enter/Esc hint)? An ordinary input box with a notice
// above it (a login message, a plain question in the agent's text) is not one: nothing to fix in the parser then.
export function looksLikeDialog(text) {
  const t = String(text ?? "")
  return /[❯›]\s*\d\.\s/.test(t) || /(Enter to (select|confirm)|Esc to cancel)/.test(t)
}
export function rawDialog(text, maxLines = 16) {
  const lines = String(text ?? "").split("\n")
    .map((l) => l.replace(BOX, " ").replace(/\s+$/, ""))
    .filter((l) => l.trim() && !RULE.test(l) && !CHROME.test(l) && !DIFF_LINE.test(l.trim()))
    .map((l) => (l.length > 200 ? l.slice(0, 199) + "…" : l));
  if (!lines.length) return null;
  const tail = lines.slice(-maxLines);
  const ind = Math.min(...tail.map((l) => l.search(/\S/)));
  const body = tail.map((l) => l.slice(Number.isFinite(ind) ? ind : 0));
  const asks = [...body].reverse().find((l) => /\?\s*$/.test(l.trim()));
  return { question: (asks ?? body[body.length - 1]).trim(), context: body.join("\n"), options: [], raw: true };
}

// ---- the permission prompt itself (the mod's chat card and the toast both use these) -------------------------------------------------
// A diff row of an edit prompt: its line number, then + or - (a changed line), as Claude Code draws it.
const DIFF_LINE = /^\s*\d+\s*[+-](?:\s|$)/;
const SEL = /[❯›]/;
// Claude Code's dotted rule between a prompt's title and its command (not part of what is being approved).
const DOTTED = /^\s*[╌╍┄┅┈┉⋯·.]{5,}\s*$/;
/**
 * On a wide terminal Claude Code draws a permission prompt BESIDE a side-by-side diff, columns separated by │ on the same rows. Reading
 * the rows whole mixes the two ("...from = m.t } Do you want to proceed?"). The prompt's column: the range of character positions
 * between the │ separators on each side of the row holding the selector (❯), or null when there is no separator beside it.
 * raw: the screen's lines with their box characters. Returns { from, to } (exclusive positions; from -1 / to Infinity: the edge).
 */
export function promptColumn(raw) {
  let sel = -1;
  for (let i = raw.length - 1; i >= 0; i--) if (/[❯›]\s*\d\.\s/.test(raw[i])) { sel = i; break; }
  if (sel < 0) for (let i = raw.length - 1; i >= 0; i--) if (/[❯›]\s*\S/.test(raw[i])) { sel = i; break; }
  if (sel < 0) return null;
  const lo = Math.max(0, sel - 25), hi = Math.min(raw.length - 1, sel + 8), seen = new Map();
  for (let i = lo; i <= hi; i++) { const l = raw[i]; for (let k = 0; k < l.length; k++) if (l[k] === "│" || l[k] === "┃") { const e = seen.get(k) || { n: 0, near: false }; e.n++; if (Math.abs(i - sel) <= 3) e.near = true; seen.set(k, e); } }
  // a separator: on at least three rows around the prompt, one of them within three rows of the selector
  const seps = [...seen].filter(([, e]) => e.n >= 3 && e.near).map(([k]) => k).sort((a, b) => a - b);
  if (!seps.length) return null;
  const p = raw[sel].search(SEL);
  const left = seps.filter((k) => k < p).pop(), right = seps.find((k) => k > p);
  return { from: left ?? -1, to: right ?? Infinity };
}
/** "…code } Do you want to proceed?" -> "Do you want to proceed?": a known question phrase at the end of a line is the question, whatever came before it. */
export function cleanQuestion(q) {
  if (!q) return q;
  const m = /(?:^|\s)((?:Do you want|Would you like|Are you sure|Allow|Proceed)\b[^?]*\?)\s*$/i.exec(q);
  return m ? m[1] : q;
}

// A Claude Code question or permission dialog on screen: its question and numbered options.
export function parseDialog(text) {
  const raw = (text || "").split("\n");
  const col = promptColumn(raw); // beside a side-by-side diff: only the prompt's own column
  const lines = raw.map((l) => (col ? l.slice(col.from + 1, col.to) : l).replace(/[│╭╮╰╯]/g, " ").replace(/\s+$/, ""));
  const isSep = (l) => /^\s*[─━]{3,}\s*$/.test(l);
  const num = (l) => /^\s*(?:[❯›]\s*)?(\d)\.\s+(.+?)\s*$/.exec(l);
  // Only the menu with the selector (❯) counts, read from the bottom of the screen: numbered text in the
  // agent's reply above it is never taken for choices.
  let sel = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (/^\s*[❯›]\s*\S/.test(lines[i]) && !/^\s*[❯›]\s*$/.test(lines[i])) { sel = i; break; }
  if (sel < 0) return null;
  const opts = [];
  let first = sel;
  const m0 = num(lines[sel]);
  if (m0) {
    // The numbered block around the selector: consecutive numbers, allowing descriptions and separators between them.
    const found = new Map([[sel, m0]]);
    let want = Number(m0[1]) - 1, gap = 0;
    for (let i = sel - 1; i >= 0 && want >= 1 && gap <= 8; i--) { const m = num(lines[i]); if (m && Number(m[1]) === want) { found.set(i, m); want--; gap = 0; first = i; } else if (m) break; else gap++; }
    want = Number(m0[1]) + 1; gap = 0;
    for (let i = sel + 1; i < lines.length && gap <= 8; i++) { const m = num(lines[i]); if (m && Number(m[1]) === want) { found.set(i, m); want++; gap = 0; } else if (m) break; else if (/^(Enter to|Esc to)/.test(lines[i].trim())) break; else gap++; }
    [...found.keys()].sort((a, b) => a - b).forEach((i) => { const m = found.get(i); opts.push({ key: m[1], label: m[2].trim(), selected: i === sel }); });
  } else {
    // A plain list (one line marked ❯, its neighbours indented the same): answer by moving the marker.
    const indent = lines[sel].search(/[❯›]/);
    const same = (l) => l.trim() && !isSep(l) && l.search(/\S/) >= indent && l.search(/\S/) <= indent + 2;
    let a = sel, b = sel;
    while (a > 0 && same(lines[a - 1])) a--;
    while (b < lines.length - 1 && same(lines[b + 1])) b++;
    first = a;
    for (let i = a; i <= b; i++) opts.push({ key: null, steps: i - sel, label: lines[i].replace(/^\s*[❯›]?\s*/, "").trim(), selected: i === sel });
  }
  if (opts.length < 2) return null;
  const before = lines.slice(Math.max(0, first - 12), first).map((l) => l.trim().replace(/^[☐☒✔✓□■●◯○•·]\s*/, ""))
    .filter((l) => l && !isSep(l) && !DIFF_LINE.test(l) && !/^(Enter to|Esc to|Tab to|←|→)/.test(l) && !/^[✻✽✶✳✢*·⏺◐◓◑◒]?\s*(Working|Thinking|Brewing|Churning|Crunching|Pondering)\b/i.test(l) && !/\(\d+s\b|· \d+s/.test(l));
  const q = cleanQuestion([...before].reverse().find((l) => /\?\s*$/.test(l)));
  // What the dialog is about: everything between its top rule and its question (the tool, the command or file and its
  // description). Without it a permission prompt read only "Do you want to proceed?".
  let context = null;
  let top = first - 1;
  while (top >= 0 && first - top <= 60 && !isSep(lines[top])) top--;
  if (top >= 0 && isSep(lines[top])) {
    const block = lines.slice(top + 1, first).filter((l) => !DIFF_LINE.test(l) && !DOTTED.test(l));
    let qi = -1;
    for (let i = block.length - 1; i >= 0; i--) if (/\?\s*$/.test(block[i])) { qi = i; break; }
    const body = qi >= 0 ? block.slice(0, qi) : block;
    while (body.length && !body[0].trim()) body.shift();
    while (body.length && !body[body.length - 1].trim()) body.pop();
    const ind = Math.min(...body.filter((l) => l.trim()).map((l) => l.search(/\S/)));
    const out = body.map((l) => l.slice(Number.isFinite(ind) ? ind : 0));
    if (out.length) context = (out.length > 14 ? [...out.slice(0, 13), "… " + (out.length - 13) + " more lines in the terminal"] : out).join("\n");
  }
  return { question: q ?? before.slice(-2).join(" "), context, options: opts.slice(0, 6) };
}
/** The option `o` of the prompt that was shown (`shown`), as it is on the screen `text` now: null when another prompt, or none, is there. An answer is for the prompt that was read. */
export function optionNow(shown, o, text) {
  const d = parseDialog(text), key = (x) => JSON.stringify([x.question, x.context || null, x.options.map((y) => [y.key ?? null, y.label])])
  if (!d || !shown || key(d) !== key(shown)) return null
  return d.options[shown.options.findIndex((x) => x === o || ((x.key ?? null) === (o.key ?? null) && x.label === o.label))] || null
}
