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
// Did the transcript already take the message? "Sending…" is meant to end when delivery is checked, but whatever kept it
// going (hc send held back, a suggestion in the box read as a draft, a read that never came back), a user message in the
// transcript that came after the send and says what was sent proves it arrived: the chat shows that, not "Sending…".
// turns: the chat's turns ({ user, items }); user messages are { text, ts (ISO) }, clipped, so the start is compared.
export const SENT_SLACK_MS = 2000;
// A path with spaces is sent as @"a b.png"; the transcript keeps it as @a b.png (or the quoted form): compare without the quotes.
const unquote = (s) => s.replace(/@"([^"]*)"/g, "@$1");
export function inTranscript(sending, turns) {
  if (!sending || !sending.text) return false;
  const s = norm(unquote(norm(sending.text))), head = s.slice(0, 200);
  const seen = (u) => {
    if (!u || u.k === "tool") return false;
    const at = Date.parse(u.ts);
    if (!Number.isFinite(at) || at < sending.at - SENT_SLACK_MS) return false;
    const m = norm(unquote(norm(u.text)));
    return Boolean(m) && (m === s || m.startsWith(head) || s.startsWith(m.slice(0, 200)));
  };
  for (let i = (turns || []).length - 1; i >= 0; i--) {
    const t = turns[i];
    if (seen(t.user)) return true;
    for (const it of t.items || []) if (it.k === "user" && seen(it)) return true;
    // older than the send: nothing further back can be it
    const first = Date.parse(t.user && t.user.ts);
    if (Number.isFinite(first) && first < sending.at - 3600000) break;
  }
  return false;
}
