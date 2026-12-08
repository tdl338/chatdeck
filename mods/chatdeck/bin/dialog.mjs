// When an agent needs you and parseDialog (lib/common.js) can't read its menu, show what the terminal shows instead of nothing.
// A question or permission dialog Chatdeck doesn't recognise (a layout it hasn't seen, more than nine options, a new kind of prompt)
// must never leave you with only "is waiting for you": this returns the screen's last lines, cleaned up, as the card's text.
// No imports: the mod, the toast and the tests all use it.

const BOX = /[│╭╮╰╯┃┏┓┗┛]/g;
const RULE = /^\s*[─━═\-_]{3,}\s*$/;
// Claude Code's own chrome under the dialog: not part of the question.
const CHROME = /^\s*(?:[⏵▶►]{1,2}\s.*|\?\s+for shortcuts.*|ctrl\+[a-z] to .*|\d+(?:\.\d+)?%?\s*(?:context|tokens).*)$/i;

// text: the terminal screen. Returns { question, context, options: [], raw: true } or null when the screen has nothing on it.
export function rawDialog(text, maxLines = 16) {
  const lines = String(text ?? "").split("\n")
    .map((l) => l.replace(BOX, " ").replace(/\s+$/, ""))
    .filter((l) => l.trim() && !RULE.test(l) && !CHROME.test(l))
    .map((l) => (l.length > 200 ? l.slice(0, 199) + "…" : l));
  if (!lines.length) return null;
  const tail = lines.slice(-maxLines);
  const ind = Math.min(...tail.map((l) => l.search(/\S/)));
  const body = tail.map((l) => l.slice(Number.isFinite(ind) ? ind : 0));
  const asks = [...body].reverse().find((l) => /\?\s*$/.test(l.trim()));
  return { question: (asks ?? body[body.length - 1]).trim(), context: body.join("\n"), options: [], raw: true };
}
