// A Morning Briefing as blocks to draw. PURE. It knows only what bin/nightdocs.mjs writes; anything else, HTML included, stays the text it is.
/** Pieces of one line: { t, k }, k: 'b' bold, 'i' italic, 'c' code, null plain. */
export function pieces(line) {
  const out = []; let at = 0
  for (const m of String(line).matchAll(/`([^`]+)`|\*\*(.+?)\*\*|\*([^*\s](?:[^*]*[^*\s])?)\*/g)) {
    if (m.index > at) out.push({ t: line.slice(at, m.index), k: null })
    out.push(m[1] != null ? { t: m[1], k: 'c' } : m[2] != null ? { t: m[2], k: 'b' } : { t: m[3], k: 'i' }); at = m.index + m[0].length
  }
  if (at < line.length) out.push({ t: line.slice(at), k: null })
  return out
}
/** [{ k: 'h1'|'h2'|'h3'|'p'|'code', t }, { k: 'ul'|'ol', items: [{ t, sub: [text] }] }] */
export function blocks(text) {
  const out = []; let code = null
  for (const line of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (code) { if (/^```/.test(line)) code = null; else code.t += (code.t ? '\n' : '') + line; continue }
    if (/^```/.test(line)) { out.push(code = { k: 'code', t: '' }); continue }
    const h = /^(#{1,3}) (.*)/.exec(line), li = /^( *)(-|\d+\.) (.*)/.exec(line), last = out.at(-1)
    if (h) out.push({ k: 'h' + h[1].length, t: h[2] })
    else if (li && li[1] && last?.items) last.items.at(-1).sub.push(li[3])
    else if (li) { const k = li[2] === '-' ? 'ul' : 'ol'; if (last?.k === k) last.items.push({ t: li[3], sub: [] }); else out.push({ k, items: [{ t: li[3], sub: [] }] }) }
    else if (line.trim()) out.push({ k: 'p', t: line })
  }
  return out
}
