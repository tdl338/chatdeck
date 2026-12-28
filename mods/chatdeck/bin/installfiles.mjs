#!/usr/bin/env node
// Replaces an installed Chatdeck's own files (its two mods, its skills and the team command) with a release's, on any system; install.ps1 -Update runs
// this too. chatdeck-data, the layout and the keys are left alone. "Update now" runs the copy that comes with the release.
//   node installfiles.mjs --update <the release's folder>
// Everything new is first copied next to its place, so a copy that fails has changed nothing. Then each old part is moved to
// chatdeck-data/backups/<time> and the new one takes its place; if any of that fails, all of it is put back.
import { cpSync, existsSync, mkdirSync, renameSync, rmSync, chmodSync, readFileSync, realpathSync, readdirSync, statSync, rmdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

export const partsOf = (src, { app, claude, bin }) => [
  ...['chatdeck', 'chatdeck-toast'].map((m) => ({ name: m, from: join(src, 'mods', m), to: join(app, 'mods', m) })),
  ...['chatdeck-team', 'team-digest', 'design-board', 'improvement-round'].map((x) => ({ name: 'skill-' + x, from: join(src, 'claude', 'skills', x), to: join(claude, 'skills', x) })),
  ...['team', 'team.cmd'].map((x) => ({ name: x, from: join(src, 'bin', x), to: join(bin, x), run: true })),
]
const BUSY = ['EBUSY', 'EPERM', 'EACCES'], pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const isDir = (p) => { try { return statSync(p).isDirectory() } catch { return false } }
/** How a file or folder is moved. Windows refuses to move one that a program has open: it is tried again for `patience` ms, as that is often over in a moment
 *  (Herdr or a virus scanner reading it). A folder that stays in use is left where it is and what is in it is moved, all of it or nothing. rename: for the tests. */
export function mover({ rename = renameSync, patience = 5000 } = {}) {
  const inside = (a, b) => {
    const made = !existsSync(b), done = []; mkdirSync(b, { recursive: true })
    try { for (const n of readdirSync(a)) { move(join(a, n), join(b, n)); done.push(n) } } catch (e) {
      const stuck = done.filter((n) => { try { move(join(b, n), join(a, n)); return false } catch { return true } })
      if (made && !stuck.length) rmSync(b, { recursive: true, force: true })
      throw stuck.length ? Object.assign(e, { message: e.message + '; still in ' + b + ': ' + stuck.join(', ') }) : e
    }
    try { rmdirSync(a) } catch {} // in use: it stays, empty
  }
  const move = (a, b) => {
    if (isDir(a) && isDir(b)) return inside(a, b) // the place is still there because it was in use
    for (const until = Date.now() + patience; ;) try { return rename(a, b) } catch (e) {
      if (e.code === 'EXDEV') { cpSync(a, b, { recursive: true }); return rmSync(a, { recursive: true, force: true }) } // a backup can be on another disk than the file
      if (!BUSY.includes(e.code)) throw e
      if (Date.now() < until) { pause(200); continue }
      if (!isDir(a)) throw e
      return inside(a, b)
    }
  }
  return move
}
const move = mover()
// Takes a part away; a folder that is in use may stay, empty.
const empty = (p) => { try { rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch (e) { if (!isDir(p) || readdirSync(p).length) throw e } }
/** { ok, updated, backup } or { ok: false, error }. swap: how a part is moved (the tests make it fail). */
export function updateFiles(src, dirs, { swap = move, back = move } = {}) {
  const parts = partsOf(src, dirs), missing = parts.filter((p) => !existsSync(p.from))
  if (missing.length) return { ok: false, error: 'the release lacks ' + missing.map((p) => p.name).join(', ') + '; nothing was changed' }
  const backup = join(dirs.app, 'chatdeck-data', 'backups', new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15) + '-' + process.pid), fresh = (p) => p.to + '.new-' + process.pid
  const clean = () => { for (const p of parts) rmSync(fresh(p), { recursive: true, force: true }) }
  try { for (const p of parts) { mkdirSync(dirname(p.to), { recursive: true }); cpSync(p.from, fresh(p), { recursive: true }); if (p.run) chmodSync(fresh(p), 0o755) } } catch (e) { clean(); return { ok: false, error: 'could not copy the new files (' + e.message + '); nothing was changed' } }
  const begun = []
  try {
    for (const p of parts) {
      const x = { p, saved: false, placed: false }; begun.push(x)
      if (existsSync(p.to)) { mkdirSync(backup, { recursive: true }); swap(p.to, join(backup, p.name)); x.saved = true }
      swap(fresh(p), p.to); x.placed = true
    }
  } catch (e) {
    const left = []
    for (const { p, saved, placed } of begun.reverse()) try { if (placed || saved) empty(p.to); if (saved) back(join(backup, p.name), p.to) } catch (e2) { left.push(p.name + ' (' + e2.message + ')') }
    clean()
    return { ok: false, error: 'the update failed (' + e.message + '). ' + (left.length ? 'Put back by hand from ' + backup + ': ' + left.join(', ') : 'The files were put back as they were') }
  }
  // What install-dev recorded is no longer what is installed: with it left there, the next install-dev and every new worktree would start from the old commit.
  const rec = join(dirs.app, 'chatdeck-data', 'installed.json')
  if (existsSync(rec)) try { mkdirSync(backup, { recursive: true }); move(rec, join(backup, 'installed.json')) } catch {}
  return { ok: true, updated: parts.map((p) => p.to), backup: existsSync(backup) ? backup : null }
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const src = process.argv[2] === '--update' && process.argv[3]
  if (!src) { process.stderr.write('usage: node installfiles.mjs --update <folder of the release>\n'); process.exit(2) }
  const r = updateFiles(src, { app: process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app'), claude: join(homedir(), '.claude'), bin: join(homedir(), '.local', 'bin') })
  if (!r.ok) { process.stderr.write(r.error + '\n'); process.exit(1) }
  process.stdout.write(r.updated.map((x) => 'updated: ' + x).join('\n') + '\nChatdeck ' + JSON.parse(readFileSync(join(src, 'mods', 'chatdeck', 'mod.json'), 'utf8')).version + ' installed. Herdr reloads it by itself; running team members pick up the new commands at their next one.\n' + (r.backup ? 'The previous files are in ' + r.backup + '\n' : ''))
}
