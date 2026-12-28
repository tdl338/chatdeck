// The camera of the universe: where a point in space lands on the screen, and from where a group of teams is seen best. Only arithmetic: it draws nothing.
// cam: { yaw, pitch, dist, at: [x, y, z] }: how far it is turned, how far from above it looks, how far away it is and what it looks at. view: { w, h, x, y }: the size of the room to draw in, and its middle.
const LENS = 900
/** { x, y, s, depth } on the screen, or null behind the camera. s: how big one step in space is there. */
export function project(p, cam, view) {
  const [x, y, z] = p.map((v, i) => v - cam.at[i]), cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch)
  const across = x * cy - z * sy, away = x * sy + z * cy, depth = cam.dist - (away * cp + y * sp), s = LENS / depth
  return depth < 20 ? null : { x: view.x + across * s, y: view.y + (away * sp - y * cp) * s, s, depth }
}
const middle = (l) => [0, 1, 2].map((i) => { const v = l.map((t) => t.at[i]); return (Math.min(...v) + Math.max(...v)) / 2 })
/** The camera that has all of them on the screen, as big as they go. list: [{ at, r }]; edge: { x, y }: room to leave for names. near: turn no further from this than it helps. */
export function fit(list, view, { pitch = 0.95, edge = { x: 20, y: 40 }, near = 0 } = {}) {
  const at = middle(list), inside = (cam) => list.every((t) => { const p = project(t.at, cam, view); return p && Math.abs(p.x - view.x) + t.r * p.s <= view.w / 2 - edge.x && Math.abs(p.y - view.y) + t.r * p.s <= view.h / 2 - edge.y })
  const from = (yaw) => { let lo = 60, hi = 60000; for (let i = 0; i < 28; i++) { const dist = Math.sqrt(lo * hi); if (inside({ yaw, pitch, dist, at })) hi = dist; else lo = dist } return hi }
  let best = { yaw: near, pitch, dist: from(near), at }
  for (let i = 1; i <= 6; i++) for (const side of [1, -1]) { const yaw = near + side * i * Math.PI / 6, dist = from(yaw); if (dist < best.dist * 0.93) best = { yaw, pitch, dist, at } }
  return best
}
/** On the way from one camera to another, u from 0 to 1, the short way round. */
export function between(a, b, u) {
  const e = u * u * (3 - 2 * u), mix = (p, q) => p + (q - p) * e, turn = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw))
  return { yaw: a.yaw + turn * e, pitch: mix(a.pitch, b.pitch), dist: Math.exp(mix(Math.log(a.dist), Math.log(b.dist))), at: a.at.map((v, i) => mix(v, b.at[i])) }
}
/** Moves what the camera looks at, so that everything shifts by dx and dy on the screen. */
export function slide(cam, dx, dy) {
  const k = cam.dist / LENS, cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch)
  return { ...cam, at: [cam.at[0] - (dx * cy + dy * sp * sy) * k, cam.at[1] + dy * cp * k, cam.at[2] + (dx * sy - dy * sp * cy) * k] }
}
/** Goes to another distance while what is at dx, dy from the middle of the screen stays there. */
export function closer(cam, dist, dx, dy) { const k = 1 - cam.dist / dist; return slide({ ...cam, dist }, dx * k, dy * k) }
