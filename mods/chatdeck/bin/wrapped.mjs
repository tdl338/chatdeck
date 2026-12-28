// The messages inside a message: read by the chat (lib/chat.js) and the phone page (bin/phoneview.mjs). PURE.
// Messages Herdr or a teammate typed into a session arrive wrapped: <hc from="t2d team-docs">…</hc> (Herdr's own notes,
// sometimes with no sender) around <team-message from="clinical" to="verifier" urgent="true">…</team-message>, often
// followed by an instruction ("Relay it to verifier…"). Returns the pieces, or null for a plain message.
export function parseRelay(text) {
  const attrs = (s) => { const o = {}; for (const m of (s || "").matchAll(/([\w-]+)="([^"]*)"/g)) o[m[1]] = m[2]; return o; };
  const out = [];
  const addText = (s, viaFrom) => {
    s = s.trim(); if (!s) return;
    const prev = out.at(-1);
    // A short line right after a relayed message is its instruction, not a separate message.
    if (prev && prev.kind === "team" && !prev.note && s.length < 400) prev.note = s;
    else out.push(viaFrom ? { kind: "hc", from: viaFrom, body: s } : { kind: "text", body: s });
  };
  const re = /<(hc|team-message|team-fyi)((?:\s+[\w-]+="[^"]*")*)\s*>([\s\S]*?)<\/\1>/g;
  const walk = (s, viaFrom) => {
    let last = 0, m;
    re.lastIndex = 0;
    const found = [...s.matchAll(re)];
    for (m of found) {
      addText(s.slice(last, m.index), viaFrom);
      const a = attrs(m[2]);
      if (m[1] === "team-fyi") out.push({ kind: "fyi", from: null, body: m[3].replace(/^For your information, no reply needed:\s*/, "").trim() });
      else if (m[1] === "team-message") out.push({ kind: "team", from: a.from || viaFrom || null, to: a.to || null, urgent: a.urgent === "true", request: a.request || null, re: a.re || null, body: m[3].trim() });
      else if (/<team-message\b/.test(m[3])) walk(m[3], a.from || "herdr");
      else out.push({ kind: "hc", from: a.from || null, body: m[3].trim() });
      last = m.index + m[0].length;
    }
    addText(s.slice(last), viaFrom);
  };
  walk(text || "", null);
  return out.some((x) => x.kind !== "text") ? out : null;
}
