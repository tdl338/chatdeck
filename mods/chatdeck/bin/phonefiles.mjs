#!/usr/bin/env node
// Files and photos from the phone page (specs/phone-page.md, Full control): kept in a folder of Chatdeck's own, each in a folder with a name nobody chose, and
// deleted after RULES.keep. Chatdeck runs this now and then, also while the page is off:  node phonefiles.mjs sweep
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { PHONE_FILES } from './attach.mjs'
import { RULES } from './phonerules.mjs'
import { dataHome } from './store.mjs'
import { isMain } from './program.mjs'

const ID = /^[0-9a-f]{12}$/, folder = (env) => join(dataHome(env), ...PHONE_FILES)
/** A name that every system takes, without spaces and without a way out of its folder. It keeps its ending. PURE. */
export function safeName(name) {
  const s = String(name ?? '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N}._-]+/gu, '-').replace(/^[.-]+|[.-]+$/g, ''), end = (/\.[A-Za-z0-9]{1,8}$/.exec(s) || [''])[0]
  const short = [...s.slice(0, s.length - end.length)].slice(0, 60).join('') + end || 'file'; return /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(short) ? 'file-' + short : short
}
export const phoneFiles = (env = process.env) => ({
  /** Keeps one: { ok: true, id }. */
  file(name, bytes) { const id = randomBytes(6).toString('hex'), at = join(folder(env), id); mkdirSync(at, { recursive: true, mode: 0o700 }); writeFileSync(join(at, safeName(name)), bytes, { mode: 0o600, flag: 'wx' }); return { ok: true, id } },
  /** The one with this id: { name, path }, or null. */
  kept(id) { if (typeof id !== 'string' || !ID.test(id)) return null; try { const [name] = readdirSync(join(folder(env), id)); return name ? { name, path: join(folder(env), id, name) } : null } catch { return null } },
})
/** Deletes those that are too old. Nothing else in the folder is touched. */
export function sweep(env = process.env, now = Date.now()) {
  let ids = []; try { ids = readdirSync(folder(env)).filter((x) => ID.test(x)) } catch {}
  for (const id of ids) try { const at = join(folder(env), id); if (now - statSync(at).mtimeMs > RULES.keep) rmSync(at, { recursive: true, force: true }) } catch {} // in use: next time
}
if (isMain(import.meta.url) && process.argv[2] === 'sweep') sweep()
