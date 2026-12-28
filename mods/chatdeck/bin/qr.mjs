// A QR code for a short address. PURE. Bytes, error correction L, versions 1 to 5 (up to 106 characters), always mask 0: every reader takes any mask.
const DATA = [19, 34, 55, 80, 108], FIX = [7, 10, 15, 20, 26]
const EXP = [], LOG = []; for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = x * 2 ^ (x > 127 ? 0x11d : 0) }
const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0)
/** The Reed-Solomon bytes for data. */
function fix(data, n) {
  let g = [1]; for (let i = 0; i < n; i++) { const h = [...g, 0]; g.forEach((c, k) => { h[k + 1] ^= mul(c, EXP[i]) }); g = h }
  const r = [...data, ...Array(n).fill(0)]; for (let i = 0; i < data.length; i++) { const c = r[i]; if (c) g.forEach((x, k) => { r[i + k] ^= mul(x, c) }) }
  return r.slice(data.length)
}
/** Rows of true (dark) and false, without the light edge it needs around it; null when the text is too long. */
export function qr(text) {
  const bytes = [...new TextEncoder().encode(text)], v = DATA.findIndex((d) => bytes.length <= d - 2); if (v < 0) return null
  const bits = [], put = (x, n) => { for (let i = n - 1; i >= 0; i--) bits.push((x >> i) & 1) }
  put(4, 4); put(bytes.length, 8); bytes.forEach((b) => put(b, 8)); put(0, Math.min(4, DATA[v] * 8 - bits.length)); while (bits.length % 8) bits.push(0)
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2)); for (let i = 0; data.length < DATA[v]; i++) data.push(i % 2 ? 0x11 : 0xec)
  const all = [...data, ...fix(data, FIX[v])].flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (b >> i) & 1))
  const n = 21 + v * 4, m = Array.from({ length: n }, () => Array(n).fill(null)), set = (r, c, x) => { if (r >= 0 && c >= 0 && r < n && c < n) m[r][c] = Boolean(x) }
  for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]]) for (let r = -1; r < 8; r++) for (let c = -1; c < 8; c++) { const d = Math.max(Math.abs(r - 3), Math.abs(c - 3)); set(r0 + r, c0 + c, d !== 2 && d < 4) }
  if (v) for (let r = -2; r < 3; r++) for (let c = -2; c < 3; c++) set(n - 7 + r, n - 7 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1)
  for (let i = 8; i < n - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0) }
  let f = 0b01000 << 10; for (let i = 14; i > 9; i--) if (f >> i & 1) f ^= 0x537 << (i - 10); f = (0b01000 << 10 | f) ^ 0x5412 // L, mask 0
  for (let i = 0; i < 15; i++) { const b = f >> i & 1; if (i < 6) set(i, 8, b); else if (i < 8) set(i + 1, 8, b); else set(n - 15 + i, 8, b); if (i < 8) set(8, n - 1 - i, b); else if (i < 9) set(8, 7, b); else set(8, 14 - i, b) }
  set(n - 8, 8, 1)
  let k = 0, up = true; for (let c = n - 1; c > 0; c -= 2) { if (c === 6) c--; for (let i = 0; i < n; i++) { const r = up ? n - 1 - i : i; for (const x of [c, c - 1]) if (m[r][x] === null) m[r][x] = Boolean((all[k++] || 0) ^ ((r + x) % 2 === 0 ? 1 : 0)) } up = !up }
  return m
}
