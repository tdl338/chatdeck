// A ring that fills, drawn on a canvas: how much of a limit is used (/gauges.js) and how full an agent's conversation is (/universe.js).
import { DARK } from '/looks.mjs'

/** g: the canvas's context. p: percent. color: of what is filled. mark: a small white line at that percent, or null. */
export function ring(g, x, y, r, width, p, color, mark = null) {
  const at = (q) => (Math.max(0, Math.min(100, q)) / 50 - 0.5) * Math.PI
  g.save(); g.lineWidth = width; g.lineCap = 'round'; g.setLineDash([])
  g.strokeStyle = DARK.border; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke()
  if (p > 0) { g.strokeStyle = color; g.beginPath(); g.arc(x, y, r, at(0), at(p)); g.stroke() }
  if (mark != null) { const a = at(mark), to = (q) => [x + q * Math.cos(a), y + q * Math.sin(a)]; g.lineCap = 'butt'; g.lineWidth = 2; g.strokeStyle = DARK.foreground; g.beginPath(); g.moveTo(...to(r - width / 2 - 2)); g.lineTo(...to(r + width / 2 + 2)); g.stroke() }
  g.restore()
}
