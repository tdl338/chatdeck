// What was sent from the phone page, for the list in the Phone page window (specs/phone-page.md): one line each, written before it is sent.
//   { t, to: who got it, about?: the question it answers, said }, and { t, failed: true } when it may not have arrived
import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { lines } from './nightstate.mjs'
import { dataHome } from './store.mjs'

const file = (env) => join(dataHome(env), 'phone', 'sent.jsonl')
const add = (env, x) => { mkdirSync(dirname(file(env)), { recursive: true }); appendFileSync(file(env), JSON.stringify(x) + '\n', { mode: 0o600 }) }
/** Writes it down, sends it with run(), and marks it when that didn't say { ok: true }. Gives what run() said. Nothing is sent without its line. */
export async function logged(env, x, run) {
  const t = Date.now(); add(env, { t, ...x })
  let r; try { r = await run() } catch { r = { ok: false, why: 'unsure' } }
  if (!r.ok) add(env, { t, failed: true }); return r
}
/** The newest of them, each with failed: true or false. */
export function sentLately(env = process.env, n = 5) { const all = lines(file(env)), bad = new Set(all.filter((x) => x.failed).map((x) => x.t)); return all.filter((x) => !x.failed).slice(-n).reverse().map((x) => ({ ...x, failed: bad.has(x.t) })) }
