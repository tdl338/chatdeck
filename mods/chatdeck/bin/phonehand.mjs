// How what the phone page asks for gets to Chatdeck (specs/phone-page.md, Full control): it goes into a folder, lib/phonedo.js does it and answers there. What takes long goes on by itself, and the page is told
// how it stands.
import { randomUUID } from 'node:crypto'
import { rmSync, unlinkSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { doFolder } from './phonedata.mjs'
import { RULES } from './phonerules.mjs'
import { readJson, writeJson } from './store.mjs'

/** Gives it to Chatdeck and waits for its answer. When Chatdeck doesn't take it, it is taken back, so it can't be done later. most: how long it may take once it was taken. */
export const handOver = (env) => async (x, wait = RULES.handOver, most = wait) => {
  const name = randomUUID() + '.json', out = join(doFolder(env), name), back = join(doFolder(env), 'done', name), began = Date.now()
  mkdirSync(join(doFolder(env), 'done'), { recursive: true }); writeJson(out, { ...x, at: began }, { mode: 0o600 })
  const answer = () => { const r = readJson(back); if (r) rmSync(back, { force: true }); return r }; let taken = false
  for (;;) {
    const r = answer(), gone = Date.now() - began; if (r) return r
    if (!taken && gone > wait) { try { unlinkSync(out); return { ok: false, why: 'closed' } } catch { taken = true } }
    if (taken && gone > most) return answer() ?? { ok: false, why: 'unsure' }
    await new Promise((ok) => setTimeout(ok, gone > 15000 ? 1000 : 150))
  }
}
const SHOWN = 60000, FAILED = 15 * 60000
/** What takes longer than a page can wait for. */
export function phoneJobs(clock = Date.now, soon = RULES.soon) {
  let all = [], n = 0
  const fresh = () => (all = all.filter((j) => j.state === 'busy' || clock() - j.at < (j.state === 'done' ? SHOWN : FAILED)))
  return {
    /** key: what it is done to; what: in words. do(): does it. Gives its answer when that comes soon, else { ok: true, later: true }: list() then tells how it went. One thing at a time for each key. */
    async run(key, what, run) {
      if (fresh().some((j) => j.key === key && j.state === 'busy')) return { ok: false, why: 'busy' }
      const job = { id: String(++n), key, what, state: 'busy', say: null, at: clock() }; all = [...all.filter((j) => j.key !== key), job]
      const end = Promise.resolve().then(run).catch(() => ({ ok: false, why: 'unsure' })).then((r) => { Object.assign(job, { state: r.ok ? 'done' : 'failed', why: r.ok ? null : r.why, say: r.say ?? null, at: clock() }); return r })
      let timer; const r = await Promise.race([end, new Promise((ok) => { timer = setTimeout(ok, soon) })]); clearTimeout(timer)
      if (r && !r.ok) all = all.filter((j) => j !== job) // the page was told at once
      return r ?? { ok: true, later: true }
    },
    list: () => fresh().slice(-5),
  }
}
