// The drawer at the bottom of the phone page: low (only its handle), half or high. Drag the handle, or tap it. What is in it is not its business.
/** box: the drawer; grip: its handle, a button. top(): how many pixels at the top of the screen stay free. onSize(px): how much of the screen it takes, or half when it is high. */
export function drawer(box, grip, { top, onSize }) {
  let size = 'low', held = null, dragged = false
  // What is free above the keyboard of the phone, unless the page is zoomed in.
  const eye = globalThis.visualViewport, zoomed = () => eye && eye.scale > 1.01, seen = () => (eye && !zoomed() ? eye.height : innerHeight)
  const px = (s) => ({ low: grip.offsetHeight + 1, half: Math.round(Math.min(innerHeight * 0.5, seen())), high: Math.max(seen() - top(), 160) })[s]
  function set(s = size) { size = s; box.style.height = px(s) + 'px'; box.dataset.size = s; grip.ariaExpanded = String(s !== 'low'); onSize(px(s === 'high' ? 'half' : s)) }
  grip.addEventListener('pointerdown', (e) => { dragged = false; held = { y: e.clientY, h: box.offsetHeight, last: e.clientY, at: e.timeStamp, speed: 0 }; grip.setPointerCapture(e.pointerId) })
  grip.addEventListener('pointermove', (e) => {
    if (!held || (!dragged && Math.abs(e.clientY - held.y) < 6)) return
    dragged = true; box.classList.add('held'); held.speed = (held.last - e.clientY) / Math.max(1, e.timeStamp - held.at); held.last = e.clientY; held.at = e.timeStamp
    box.style.height = Math.max(px('low'), Math.min(px('high'), held.h + held.y - e.clientY)) + 'px'
  })
  const drop = () => {
    if (!held) return; const h = box.offsetHeight, { speed } = held, all = ['low', 'half', 'high']; held = null; box.classList.remove('held'); if (!dragged) return
    const near = [...all].sort((a, b) => Math.abs(px(a) - h) - Math.abs(px(b) - h))[0], next = speed > 0.4 ? all.find((s) => px(s) > h) : speed < -0.4 ? [...all].reverse().find((s) => px(s) < h) : null // a flick goes on to the next stop
    set(next || near)
  }
  grip.addEventListener('pointerup', drop); grip.addEventListener('pointercancel', drop)
  grip.addEventListener('click', () => { if (dragged) { dragged = false; return } set(size === 'low' ? 'half' : 'low') })
  const fit = () => { if (!box.dataset.size || zoomed()) return; box.style.bottom = eye ? Math.max(0, innerHeight - eye.height - eye.offsetTop) + 'px' : ''; set() }
  addEventListener('resize', fit); eye?.addEventListener('resize', fit); eye?.addEventListener('scroll', fit)
  return { set, size: () => size, /** The page isn't a drawer now. */ off(low) { if (low) size = 'low'; box.style.height = box.style.bottom = ''; delete box.dataset.size } }
}
