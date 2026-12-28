// Over the universe: how much of the two usage limits is used and when they start again, and an odometer of tokens: this week's, or those of the team that is open. The figures come from /data; what they are called and their colours: /looks.mjs.
import { METERS, comma, left, clock, limitColor, DARK } from '/looks.mjs'
import { ring } from '/ring.js'
import { el } from '/el.js'

const DIGITS = 9, SIZE = 62, DAY = 24 * 3600e3
/** When a limit starts again, in two parts: ['resets in', '2 h 14 min'] or ['resets', 'Wed 09:00']. PURE. */
export const resetWords = (resets, now) => (resets - now < DAY ? ['resets in', left(resets - now)] : ['resets', ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(resets).getDay()] + ' ' + clock(resets)])
/** A limit as it stands now: { name, p, gone, words }. p: percent used, or null: not known, or it has started again since. gone: how much of its time has passed, in percent. PURE. */
export function limitNow([id, name, long], use, now) {
  const m = use?.[id], ok = m && m.resets > now
  return { name: name.replace(' limit', ''), p: ok ? m.p : null, gone: ok ? Math.max(0, 100 - ((m.resets - now) / long) * 100) : null, words: ok ? resetWords(m.resets, now) : ['not known yet', ''] }
}
/** The digits of the odometer, zeros in front included. PURE. */
export const digits = (n) => String(Math.round(n)).padStart(DIGITS, '0')

/** box: the place for them. show(use, { n, words }) draws what changed, with that many tokens on the odometer, or none (n: null); clear(): nothing of what was shown stays. */
export function gauges(box) {
  const rings = METERS.map(() => { const face = el('canvas'), p = el('b'), first = el('span'), second = el('span'); face.ariaHidden = 'true'; return { face, p, first, second, was: '' } })
  const wheels = el('span.odo'), since = el('span'), count = el('div.count', null, wheels, el('span.quiet', null, 'tokens', el('br'), since)); wheels.ariaHidden = 'true'; let strips = [], was = null
  const holders = METERS.map(([, name], i) => el('div.gauge', { role: 'group' }, el('div.face', null, rings[i].face, rings[i].p), el('div', null, el('b', null, name.replace(' limit', '')), rings[i].first, rings[i].second)))
  box.append(el('div.gauges', null, holders), count)
  function draw(r, x) {
    const k = Math.min(3, devicePixelRatio || 1), key = JSON.stringify([x, k]); if (key === r.was) return; r.was = key
    r.face.width = r.face.height = SIZE * k; const g = r.face.getContext('2d'); g.scale(k, k); ring(g, SIZE / 2, SIZE / 2, 26, 6, x.p ?? 0, limitColor(DARK, x.p), x.gone)
    r.p.textContent = x.p == null ? '–' : x.p + '%'; [r.first.textContent, r.second.textContent] = x.words
  }
  function roll(n, words) {
    since.textContent = words; if (n === was) return; was = n; const d = digits(n), first = d.search(/[1-9]/)
    if (strips.length !== d.length) {
      strips = [...d].map(() => el('span.strip', null, [...'0123456789'].map((x) => el('i', null, x))))
      wheels.replaceChildren(...strips.flatMap((s, i) => [i > 0 && (d.length - i) % 3 === 0 && el('span.comma', null, ','), el('span.wheel', null, s)]).filter(Boolean)); wheels.getBoundingClientRect() // so that the first figure rolls in as well
    }
    strips.forEach((s, i) => { s.style.transform = 'translateY(-' + d[i] * 10 + '%)'; s.parentNode.classList.toggle('front', first < 0 || i < first) })
    count.role = 'img'; count.ariaLabel = comma(d.replace(/^0+(?=.)/, '')) + ' tokens ' + words
  }
  return { show(use, { n = null, words = '' } = {}, now = Date.now()) { METERS.forEach((m, i) => draw(rings[i], limitNow(m, use, now))); count.hidden = n == null; if (n != null) roll(n, words) },
    clear() { this.show(null); was = null; strips = []; wheels.replaceChildren(); count.ariaLabel = '' } }
}
