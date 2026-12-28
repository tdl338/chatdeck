#!/usr/bin/env node
// Replaces an installed Chatdeck's own files (its two mods, its skills and the team command) with a release's, on any system; install.ps1 -Update runs
// this too. chatdeck-data, the layout and the keys are left alone. "Update now" runs the copy that comes with the release.
//   node installfiles.mjs --update <the release's folder>
// Everything new is first copied next to its place, so a copy that fails has changed nothing. Then each old part is moved to
// chatdeck-data/backups/<time> and the new one takes its place; if any of that fails, all of it is put back.
import { cpSync, existsSync, mkdirSync, renameSync, rmSync, chmodSync, readFileSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

export const partsOf = (src, { app, claude, bin }) => [
  ...['chatdeck', 'chatdeck-toast'].map((m) => ({ name: m, from: join(src, 'mods', m), to: join(app, 'mods', m) })),
  ...['chatdeck-team', 'team-digest', 'design-board', 'improvement-round'].map((x) => ({ name: 'skill-' + x, from: join(src, 'claude', 'skills', x), to: join(claude, 'skills', x) })),
  ...['team', 'team.cmd'].map((x) => ({ name: x, from: join(src, 'bin', x), to: join(bin, x), run: true })),
]
// A backup can be on another disk than the file: then it is copied.
const move = (a, b) => { try { renameSync(a, b) } catch (e) { if (e.code !== 'EXDEV') throw e; cpSync(a, b, { recursive: true }); rmSync(a, { recursive: true, force: true }) } }
/** { ok, updated, backup } or { ok: false, error }. swap: how a part is moved (the tests make it fail). */
export function updateFiles(src, dirs, { swap = move } = {}) {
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
    for (const { p, saved, placed } of begun.reverse()) try { if (placed || saved) rmSync(p.to, { recursive: true, force: true }); if (saved) move(join(backup, p.name), p.to) } catch (e2) { left.push(p.name + ' (' + e2.message + ')') }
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
