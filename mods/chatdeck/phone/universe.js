// The universe: every team at work as a cluster in one space that you turn, zoom and move with your fingers. Who goes where and what a line means is /teammap.mjs, the camera is /space.js; this draws and listens.
// It draws only when something moved or changed. The drawer says the same in words, so a screen reader skips the picture.
import { DARK, statusColor, contextColor, fullness } from '/looks.mjs'
import { LEAD, HELPER, placeUniverse, linksOf, rolesOf, toneColor, clearSpot, along, hits } from '/teammap.mjs'
import { ring } from '/ring.js'
import { project, fit, between, slide, closer } from '/space.js'

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', FLIGHT = 700, SIZE = { lead: 17, worker: 11, helper: 7 }
const STARS = Array.from({ length: 130 }, (_, i) => { const y = 1 - (2 * i + 1) / 130, a = i * 2.4 + (i % 7), r = Math.sqrt(1 - y * y); return { p: [r * Math.cos(a), y, r * Math.sin(a)], big: i % 11 === 0 } })
const rgba = (hex, a) => 'rgba(' + [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',') + ',' + a + ')'
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** canvas: where it is drawn. onTeam(id): a team was tapped. onTalk(...names): in the team that is open, a member was tapped, or the line between two. onOwn(yes): the person moved the camera themselves, or it is back. */
export function universe(canvas, { onTeam, onTalk, onOwn }) {
  const g = canvas.getContext('2d'), fingers = new Map()
  let list = [], focus = null, picked = [], links = [], cam = null, flight = null, spin = null, own = false, room = { top: 0, bottom: 0 }, asked = 0, down = null, seen = []
  const view = () => { const w = canvas.clientWidth, top = room.top, h = Math.max(120, canvas.clientHeight - top - room.bottom); return { w, h, x: w / 2, y: top + h / 2 } }
  const again = () => { asked ||= requestAnimationFrame(frame) }
  const mine = (yes) => { if (own !== yes) { own = yes; onOwn(yes) } }

  /** Where the camera goes by itself: to the team that is open, else to where all are seen. */
  function best() {
    const one = list.find((t) => t.id === focus)
    return one ? fit([...one.place.pos].map(([, at]) => ({ at, r: SIZE.worker })), view(), { edge: { x: 46, y: 34 }, near: cam?.yaw }) : fit(list.map((t) => t.place), view(), { edge: { x: 12, y: 44 }, near: cam?.yaw })
  }
  function aim(jump) {
    spin = null; mine(false); if (!list.length) return again()
    const to = best(); if (!cam || jump || calm()) { cam = to; flight = null } else flight = { from: cam, to, start: performance.now() }
    again()
  }
  function frame(now) {
    asked = 0
    if (flight) { const u = Math.min(1, (now - flight.start) / FLIGHT); cam = between(flight.from, flight.to, Math.max(0, u)); if (u === 1) flight = null; else again() }
    if (spin) { turn(spin.x, spin.y); spin = { x: spin.x * 0.93, y: spin.y * 0.93 }; if (Math.hypot(spin.x, spin.y) < 0.3) spin = null; else again() }
    draw()
  }
  function turn(dx, dy) { cam = { ...cam, yaw: cam.yaw - dx * 0.008, pitch: Math.max(0.12, Math.min(1.5, cam.pitch + dy * 0.006)) } }
  /** x, y: where the fingers are; what is there stays there. */
  function zoom(by, x, y) { const whole = fit(list.map((t) => t.place), view(), { near: cam.yaw }).dist, dist = Math.max(140, Math.min(whole * 2, cam.dist / by)), v = view(); cam = closer(cam, dist, x - v.x, y - v.y) }

  // ---- drawing ----
  function text(say, x, y, { size = 13, weight = 600, color = DARK.foreground } = {}) { g.font = weight + ' ' + size + 'px ' + FONT; g.lineWidth = 4; g.lineJoin = 'round'; g.strokeStyle = rgba(DARK.background, 0.85); g.strokeText(say, x, y); g.fillStyle = color; g.fillText(say, x, y) }
  const wide = (say, size, weight = 600) => { g.font = weight + ' ' + size + 'px ' + FONT; return g.measureText(say).width }
  function glow(p, r, color, a) { const c = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, r); c.addColorStop(0, rgba(color, a)); c.addColorStop(1, rgba(color, 0)); g.fillStyle = c; g.beginPath(); g.arc(p.x, p.y, r, 0, 7); g.fill() }
  function ball(n) {
    const c = statusColor(DARK, n.m.status), { p, r } = n
    if (n.m.status === 'blocked' || n.m.status === 'working') glow(p, r * 2.6, c, n.m.status === 'blocked' ? 0.6 : 0.3)
    const s = g.createRadialGradient(p.x - r * 0.35, p.y - r * 0.4, r * 0.1, p.x, p.y, r); s.addColorStop(0, '#ffffff'); s.addColorStop(0.3, c); s.addColorStop(1, rgba(c, 0.55))
    g.fillStyle = DARK.background; g.beginPath(); g.arc(p.x, p.y, r, 0, 7); g.fill(); g.fillStyle = s; g.fill()
    if (n.on) { g.strokeStyle = DARK.foreground; g.lineWidth = 2; g.beginPath(); g.arc(p.x, p.y, n.out + (n.full ? 4 : 7), 0, 7); g.stroke() }
    if (n.kind !== 'worker') { g.strokeStyle = n.kind === 'lead' ? LEAD : HELPER; g.lineWidth = n.kind === 'lead' ? Math.max(1.5, r * 0.16) : 1; g.beginPath(); g.arc(p.x, p.y, r + Math.max(2, r * 0.25), 0, 7); g.stroke() }
  }
  /** Around an agent of the team that is open: how full its conversation is, and in a chip how often it was compacted. */
  function filled(n, boxes) {
    const { p } = n, much = fullness(n.m.context); ring(g, p.x, p.y, n.out - 2, 4, much, contextColor(DARK, much)); if (!n.m.compacted) return
    const say = '↻' + n.m.compacted, w = wide(say, 11) + 10, chip = { x: p.x + n.out * 0.72 - 4, y: p.y - n.out * 0.72 - 9, w, h: 17 }; boxes.push(chip); pill(chip); g.fillStyle = DARK.foreground; g.fillText(say, chip.x + 5, chip.y + 13)
  }
  function pill(s) { g.fillStyle = DARK.background; g.strokeStyle = DARK.dim; g.lineWidth = 1; g.beginPath(); g.roundRect(s.x, s.y, s.w, s.h, s.h / 2); g.fill(); g.stroke() }
  /** Where a name goes: under its ball, else over or beside it, clear of everything that is there. A team that is open always gets all its names. */
  function name(n, boxes, must) {
    const first = wide(n.m.name, 13), much = n.full && fullness(n.m.context), under = n.full ? much + '%' : '', w = Math.max(first, wide(under, 11)), h = n.full ? 30 : 17, { p } = n, gap = n.out + 5, W = canvas.clientWidth
    const spots = [[-w / 2, gap], [-w / 2, -gap - h], [gap, -h / 2], [-gap - w, -h / 2]].map(([x, y]) => ({ x: Math.max(4, Math.min(W - w - 4, p.x + x)), y: p.y + y, w, h }))
    const spot = spots.find((s) => !boxes.some((q) => hits(s, q, 1))) || (must && spots.sort((a, b) => boxes.filter((q) => hits(a, q, 1)).length - boxes.filter((q) => hits(b, q, 1)).length)[0])
    if (!spot) return; boxes.push(spot); text(n.m.name, spot.x + (w - first) / 2, spot.y + 13, { color: n.m.status === 'blocked' ? DARK.blocked : DARK.foreground })
    if (n.full) text(under, spot.x + (w - wide(under, 11)) / 2, spot.y + 26, { size: 11, color: contextColor(DARK, much) })
  }
  function draw() {
    const W = canvas.clientWidth, H = canvas.clientHeight, k = Math.min(3, devicePixelRatio || 1); if (!W) return
    if (canvas.width !== Math.round(W * k) || canvas.height !== Math.round(H * k)) { canvas.width = Math.round(W * k); canvas.height = Math.round(H * k) }
    g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, W, H); seen = []; links = []
    const v = view(), eye = { yaw: (cam?.yaw ?? 0) * 0.6, pitch: (cam?.pitch ?? 0.9) * 0.6, dist: 2.2, at: [0, 0, 0] }
    for (const s of STARS) { const p = project(s.p.map((x) => x * 100), { ...eye, dist: 220 }, { x: W / 2, y: H / 2 }); if (p) { g.fillStyle = rgba(DARK.foreground, s.big ? 0.5 : 0.22); g.beginPath(); g.arc(p.x, p.y, s.big ? 1.2 : 0.8, 0, 7); g.fill() } }
    if (!list.length || !cam) return
    const teams = list.flatMap((t) => { const p = project(t.place.at, cam, v); return p ? [{ t, p, r: t.place.r * p.s, open: t.id === focus }] : [] }).sort((a, b) => b.p.depth - a.p.depth), ties = []
    const floor = H - room.bottom, boxes = [{ x: 0, y: -999, w: W, h: 999 + room.top }, { x: 0, y: floor, w: W, h: 999 }], here = (p) => p.x > 0 && p.x < W && p.y > room.top && p.y < floor // no names under the bar and the drawer, or of what is out of sight
    for (const o of teams) {
      const { t, p } = o, dim = focus && !o.open ? 0.45 : 1; g.globalAlpha = dim
      glow(p, o.r * (t.needs ? 1.35 : 1.1), t.needs ? DARK.blocked : DARK.accent, t.needs ? 0.34 : 0.1)
      const at = new Map([...t.place.pos].map(([n, q]) => [n, project(q, cam, v)]))
      for (const l of t.lines) {
        const a = at.get(l.a), b = at.get(l.b); if (!a || !b) continue
        const bend = l.curve ? [(a.x + b.x) / 2, (a.y + b.y) / 2 - 42 * p.s] : null
        g.strokeStyle = toneColor(DARK, l.tone); g.lineWidth = Math.max(0.8, l.width * Math.min(1.2, p.s)); g.setLineDash(l.dashed ? [5, 4] : []); g.beginPath(); g.moveTo(a.x, a.y); if (bend) g.quadraticCurveTo(...bend, b.x, b.y); else g.lineTo(b.x, b.y); g.stroke()
        if (o.open && o.r > 90 && l.n > 0) ties.push({ l, a, b, bend })
      }
      g.setLineDash([])
      o.nodes = t.members.flatMap((m) => { const q = at.get(m.name), kind = m === t.roles.lead ? 'lead' : t.roles.helpers.includes(m) ? 'helper' : 'worker'; if (!q) return []; const r = Math.max(2.5, Math.min(30, SIZE[kind] * q.s)), full = Boolean(o.open && o.r > 90 && m.context); return [{ m, kind, p: q, on: o.open && picked.includes(m.name), r, full, out: full ? r * 1.25 + 8 : r }] }).sort((a, b) => b.p.depth - a.p.depth)
      o.nodes.forEach(ball); g.globalAlpha = 1
    }
    seen = teams
    for (const o of teams) if (!focus || o.open || o.r > 60) for (const n of o.nodes) boxes.push({ x: n.p.x - n.out, y: n.p.y - n.out, w: n.out * 2, h: n.out * 2 })
    for (const o of teams) for (const n of o.nodes) if (n.full) filled(n, boxes)
    // The names of teams first: those that need you, then the nearest. Where it is full, only the name, or none until you come closer. The one that is open has its name at the top of the screen.
    const size = focus ? 12 : 15
    for (const o of [...teams].reverse().sort((a, b) => b.t.needs - a.t.needs)) {
      if (o.open || !here(o.p)) continue
      const low = Math.max(...o.nodes.map((n) => n.p.y + n.r)) + 6, high = Math.min(...o.nodes.map((n) => n.p.y - n.r)) - 4, first = wide(o.t.name, size), second = wide(o.t.line, 12, 400)
      const ways = [[Math.max(first, second), size + 19, true], [first, size + 4, false]].flatMap(([w, h, both]) => [low, high - h].map((y) => ({ x: Math.max(4, Math.min(W - w - 4, o.p.x - w / 2)), y, w, h, both })))
      const s = ways.find((q) => !boxes.some((b) => hits(q, b, 2))); if (!s) continue
      boxes.push(s); text(o.t.name, s.x + (s.w - first) / 2, s.y + size, { size, color: focus ? DARK.muted : DARK.foreground })
      if (s.both) text(o.t.line, s.x + (s.w - second) / 2, s.y + size + 15, { size: 12, weight: 400, color: o.t.needs ? DARK.blocked : DARK.muted })
    }
    for (const o of [...teams].reverse()) if (o.open || (!focus && o.r > 110)) for (const n of [...o.nodes].sort((a, b) => (b.m.status === 'blocked') - (a.m.status === 'blocked') || a.p.depth - b.p.depth)) if (here(n.p)) name(n, boxes, o.open && o.r > 90)
    for (const { l, a, b, bend } of ties) {
      const s = clearSpot([a.x, a.y], [b.x, b.y], bend, String(l.n), boxes, 0.85); boxes.push(s)
      links.push({ t: teams.find((o) => o.open).t, who: [l.a, l.b], spots: [[s.x + s.w / 2, s.y + s.h / 2], ...[0.3, 0.4, 0.5, 0.6, 0.7].map((u) => along([a.x, a.y], [b.x, b.y], bend, u))] })
      pill(s); g.font = '600 11px ' + FONT; g.fillStyle = l.toneOfLabel ? toneColor(DARK, l.toneOfLabel) : DARK.muted; g.fillText(String(l.n), s.x + (s.w - g.measureText(String(l.n)).width) / 2, s.y + s.h / 2 + 4)
    }
  }

  // ---- fingers ----
  const two = () => { const [a, b] = [...fingers.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, far: Math.hypot(a.x - b.x, a.y - b.y) } }
  canvas.addEventListener('pointerdown', (e) => { if (!cam) return; canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); spin = null; down = fingers.size === 1 ? { x: e.clientX, y: e.clientY } : null })
  canvas.addEventListener('pointermove', (e) => {
    const was = fingers.get(e.pointerId); if (!was || !cam) return
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8) return // still a tap
    down = null; flight = null; mine(true)
    if (fingers.size === 1) { const dx = e.clientX - was.x, dy = e.clientY - was.y; fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); turn(dx, dy); spin = null; was.last = null; fingers.get(e.pointerId).last = { x: dx, y: dy, at: e.timeStamp } }
    else if (fingers.size === 2) { const a = two(); fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); const b = two(); if (a.far > 0) zoom(b.far / a.far, b.x, b.y); cam = slide(cam, b.x - a.x, b.y - a.y) }
    again()
  })
  const up = (e, tap) => {
    const f = fingers.get(e.pointerId); fingers.delete(e.pointerId); if (!f || !cam) return
    if (tap && down) { const { t, who } = at(e.clientX, e.clientY); if (t && t.id !== focus) onTeam(t.id); else if (who && t.talks) onTalk(...who) } else if (f.last && !fingers.size && !calm() && e.timeStamp - f.last.at < 60) { spin = f.last; again() }
    down = null
  }
  canvas.addEventListener('pointerup', (e) => up(e, true)); canvas.addEventListener('pointercancel', (e) => up(e, false))
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); if (!cam) return; flight = null; mine(true); zoom(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY); again() }, { passive: false }) // on a computer
  /** What is at a place on the screen: { t: the team, who: the member, or the two whose line it is }. A ball first, then a line of the team that is open, then the cluster it is in. */
  function at(x, y) {
    const near = (l, reach) => l.filter((b) => b.far < reach(b)).sort((a, b) => a.far - b.far)[0]
    const ball = near(seen.flatMap((o) => o.nodes.map((n) => ({ t: o.t, who: [n.m.name], far: Math.hypot(n.p.x - x, n.p.y - y), r: n.r }))), (b) => Math.max(24, b.r + 8)); if (ball) return ball
    const link = near(links.map((l) => ({ ...l, far: Math.min(...l.spots.map((p) => Math.hypot(p[0] - x, p[1] - y))) })), () => 20); if (link) return link
    return { t: seen.filter((o) => Math.hypot(o.p.x - x, o.p.y - y) < o.r + 12).sort((a, b) => a.p.depth - b.p.depth)[0]?.t }
  }
  addEventListener('resize', () => { if (list.length) aim(true); else again() })

  return {
    /** teams: from /home.js clusters(). open: the id of the one that is open, or null. who: the members whose conversation is open. */
    show(teams, open, who = []) {
      picked = who
      const places = placeUniverse(teams.map((t) => t.members)), was = list.map((t) => t.id + t.members.map((m) => m.name)).join(), went = open !== focus
      list = teams.map((t, i) => { const roles = rolesOf(t.members); return { ...t, place: places[i], roles, lines: linksOf(t.members, roles, t.ties) } }); focus = open
      const other = list.map((t) => t.id + t.members.map((m) => m.name)).join() !== was
      if (!cam || went || (other && !own)) aim(!cam); else again() // the person's own view stays as it is when somebody comes or goes
    },
    aim: () => aim(),
    /** How much of the screen is covered at the top and by the drawer. */
    room(top, bottom) { if (top === room.top && bottom === room.bottom) return; room = { top, bottom }; if (!own && cam) aim(); else again() },
    /** Nothing of what was shown stays. */
    clear() { list = []; seen = []; links = []; picked = []; focus = null; cam = null; flight = null; spin = null; fingers.clear(); mine(false); canvas.width = canvas.width },
  }
}
