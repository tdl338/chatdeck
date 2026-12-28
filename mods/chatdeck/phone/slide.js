// A slider that has to be pulled to its end, for what a stray tap must not do. Letting go earlier takes it back. With a keyboard: the right arrow, to the end.
import { el } from '/el.js'
export function slider(label, done) {
  const knob = el('i', null, '›'), bar = el('div.slide', { tabIndex: 0, role: 'slider', ariaLabel: label, ariaValueMin: '0', ariaValueMax: '100' }, el('span', null, label), knob)
  let held = null, over = false, at = 0
  const room = () => bar.clientWidth - knob.offsetWidth - 8
  const put = (x) => { at = Math.max(0, Math.min(1, x)); knob.style.transform = 'translateX(' + at * room() + 'px)'; bar.ariaValueNow = String(Math.round(at * 100)) }
  const end = () => { over = true; put(1); bar.classList.add('over'); done() }
  knob.addEventListener('pointerdown', (e) => { if (over) return; held = e.clientX; bar.classList.add('held'); knob.setPointerCapture(e.pointerId) })
  knob.addEventListener('pointermove', (e) => { if (held != null) put((e.clientX - held) / room()) })
  const drop = (e) => { if (held == null) return; held = null; bar.classList.remove('held'); if (e.type === 'pointerup' && at > 0.95) end(); else put(0) }
  knob.addEventListener('pointerup', drop); knob.addEventListener('pointercancel', drop)
  bar.addEventListener('keydown', (e) => { if (over || !['ArrowRight', 'ArrowLeft'].includes(e.key)) return; e.preventDefault(); put(at + (e.key === 'ArrowRight' ? 0.2 : -0.2)); if (at > 0.95 && !e.repeat) end() })
  bar.ariaValueNow = '0'; return bar
}
