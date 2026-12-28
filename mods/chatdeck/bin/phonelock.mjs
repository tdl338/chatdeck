// The lock of the phone page (specs/phone-page.md): the PIN, what happens after wrong ones, and who is signed in. It knows nothing about what is
// behind it. store: { load(), save(x) }, where the PIN's hash and the wrong tries are kept, so a restart doesn't forgive anything.
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { readJson, writeJson } from './store.mjs'
import { RULES } from './phonerules.mjs'

const DAY = 1440 * 60000
/** In a file only this account can read. One that is missing or broken means: no PIN, so nobody gets in. */
export const fileStore = (file) => ({ load: () => readJson(file), save: (x) => writeJson(file, x, { mode: 0o600 }) })
/** Gone when the program ends: for the made-up page and for tests. */
export const memoryStore = () => { let s = null; return { load: () => s && JSON.parse(s), save: (x) => { s = JSON.stringify(x) } } }

const hash = (pin, salt) => scryptSync(pin, Buffer.from(salt, 'hex'), 32)
/** Why a PIN can't be used, or null. */
export function badPin(pin) {
  if (typeof pin !== 'string' || !new RegExp('^\\d{' + RULES.digits + '}$').test(pin)) return 'Use ' + RULES.digits + ' digits.'
  const steps = [...pin].slice(1).map((d, i) => d - pin[i]); return [0, 1, -1].some((x) => steps.every((s) => s === x)) ? 'That one is too easy to guess.' : null
}

export function phoneLock(store, clock = Date.now) {
  const signed = new Map() // key: { pin: the PIN it was let in with (its salt), since, tapped }
  const get = () => { const x = store.load(); return x && typeof x.salt === 'string' && /^[0-9a-f]{64}$/.test(x.hash) && Array.isArray(x.wrong) ? x : null }
  const closed = (x, now) => (!x || x.off ? { why: 'off' } : x.until > now ? { why: 'wait', ms: x.until - now } : null)
  return {
    /** On the computer only: a new PIN. It signs everyone out and switches the page on again. */
    choose(pin) { const why = badPin(pin); if (why) return { ok: false, why }; const salt = randomBytes(16).toString('hex'); store.save({ salt, hash: hash(pin, salt).toString('hex'), row: 0, wrong: [], until: 0, off: false }); signed.clear(); return { ok: true } },
    /** On the computer only: off, or on again with the same PIN. Off signs everyone out. */
    power(on) { const x = get(); if (!x) return { ok: false, why: 'Choose a PIN first.' }; store.save(on ? { ...x, off: false, row: 0, wrong: [], until: 0 } : { ...x, off: true }); if (!on) signed.clear(); return { ok: true } },
    /** What the window on the computer says about it. */
    about() { const now = clock(), x = get(); return { pin: Boolean(x), ...(closed(x, now) || { why: null }), wrong: x ? x.wrong.filter((t) => now - t < DAY).length : 0, last: x?.last || null } },
    /** A try from the page: { ok, key } or { ok: false, why: 'wrong' (left: tries before it locks) | 'wait' (ms) | 'off' }. */
    enter(pin) {
      const now = clock(), x = get(), shut = closed(x, now); if (shut) return { ok: false, ...shut }
      const wrong = [...x.wrong.filter((t) => now - t < DAY), now], row = x.row + 1, next = { ...x, wrong, row }
      if (wrong.length >= RULES.perDay) next.off = true
      if (row >= RULES.inRow) { next.until = now + RULES.wait; next.row = 0 }
      store.save(next) // counted before it is checked, so stopping the program halfway never gives a free try
      const right = typeof pin === 'string' && pin.length === RULES.digits && timingSafeEqual(hash(pin, x.salt), Buffer.from(x.hash, 'hex'))
      if (!right) return { ok: false, ...(closed(next, now) || { why: 'wrong', left: Math.min(RULES.inRow - row, RULES.perDay - wrong.length) }) }
      const y = get(); if (!y || y.salt !== x.salt || Boolean(y.off) !== Boolean(next.off)) return { ok: false, why: 'off' } // changed at the computer meanwhile
      store.save({ ...x, wrong: wrong.slice(0, -1), row: 0, until: 0, last: now })
      for (const k of signed.keys()) if (!this.inside(k)) signed.delete(k)
      const key = randomBytes(32).toString('hex'); signed.set(key, { pin: x.salt, since: now, tapped: now }); return { ok: true, key }
    },
    /** Whether this key is signed in. tapped: the person touched the page; its own refreshing doesn't count. */
    inside(key, tapped = false) {
      const s = signed.get(key), now = clock(), x = s && get(); if (!x) return false
      if (x.off || x.salt !== s.pin || now - s.since >= RULES.longest || now - s.tapped >= RULES.idle) { signed.delete(key); return false }
      if (tapped) s.tapped = now; return true
    },
    leave(key) { signed.delete(key) },
  }
}
