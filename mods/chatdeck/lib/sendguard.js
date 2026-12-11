// Sending a message into Claude Code's terminal, and making sure it was submitted (pure: no Herdr imports, so scripts/test-sendguard.mjs runs it).
// `hc send` pastes the text and presses Enter. With an "@path" at the end, Claude Code's file menu is open and swallows that Enter: the text
// stays typed in the input box, where Chatdeck then reads it back as a "suggestion". So after a send, the input box is read: if our text is
// still in it, Enter is pressed again (up to twice); if it still will not go, the message is reported as typed-but-not-submitted.
export const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
// Is what sits in the input box this message (or the start of it, or a chip standing for its attachment)?
export function overlaps(box, sent) {
  const b = norm(box), s = norm(sent);
  if (!b || !s) return false;
  if (s.startsWith(b) || b.startsWith(s) || b.includes(s.slice(0, 24))) return true;
  return /\[(Image|Pasted text|File)[^\]]*\]/.test(b) && /(^|\s)@\S/.test(s);
}
// The same text again within a few seconds is a double send (a second click, a retry of what is already typed).
export const DUP_MS = 5000;
export function isDuplicate(last, text, now = Date.now()) { return Boolean(last) && norm(last.text) === norm(text) && now - last.at < DUP_MS; }
// A message that ends in an attachment gets a trailing space, which closes Claude Code's @-menu before Enter.
export const closeMenu = (text) => (/@\S+$/.test(text) ? text + " " : text);
// deps: { send(addr, text) -> {ok, why, blocked}, box(addr) -> text in the input box, keys(addr, "enter"), sleep(ms) }
// -> { ok: true, enters } delivered; { ok: false, why, blocked } not sent at all; { ok: false, typed: true, why } typed but not submitted.
export async function deliver(deps, addr, text, { settle = 700, tries = 2 } = {}) {
  const r = await deps.send(addr, closeMenu(text));
  if (!r.ok) return r;
  let enters = 0;
  for (let i = 0; i <= tries; i++) {
    await deps.sleep(settle);
    let box = ""; try { box = await deps.box(addr); } catch {}
    if (!overlaps(box, text)) return { ok: true, enters };
    if (i === tries) break;
    await deps.keys(addr, "enter"); enters++;
  }
  return { ok: false, typed: true, why: "it is typed in the terminal but was not submitted" };
}
