#!/usr/bin/env node
// Chatdeck updates: only tagged GitHub releases count. Checked at most once a day, never installed by itself.
//   node update.mjs check [--force]   {current, latest, newer, notes, url, skipped, off} (cached in chatdeck-data/update.json)
//   node update.mjs skip <version>    don't suggest this version again
//   node update.mjs off | on          stop or resume checking
//   node update.mjs apply [<version>] download that release (default: the latest) and put its files in place (installfiles.mjs)
// The check is one unauthenticated request to GitHub's public API; it sends nothing about you or your work.
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir, homedir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { withLock, writeWhole } from './safefile.mjs'
import { REPO } from './systems.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const HOME = process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
const STATE = join(HOME, 'chatdeck-data', 'update.json')
const DAY = 24 * 3600 * 1000
const readJson = (p, d) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return d } }
// Read again right before it is written: a check waits for GitHub, and "off" or "skip" may be said meanwhile. A damaged file is only a cache: made anew.
const change = (set) => { mkdirSync(dirname(STATE), { recursive: true }); return withLock(STATE + '.lock', () => { const s = { ...readJson(STATE, {}), ...set }; writeWhole(STATE, JSON.stringify(s, null, 2)); return s }) }
const current = () => readJson(join(HERE, '..', 'mod.json'), {}).version || '0.0.0'
const parse = (v) => String(v || '').replace(/^v/, '').split(/[.-]/).slice(0, 3).map((x) => parseInt(x, 10) || 0)
const newer = (a, b) => { const x = parse(a), y = parse(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false }
const out = (x) => process.stdout.write(JSON.stringify(x) + '\n')
// fetch itself only says "fetch failed"; why is in its cause.
const reasonOf = (e) => String((e && e.cause && (e.cause.code || e.cause.message)) || (e && e.message) || e).slice(0, 200)
const headers = { 'User-Agent': 'chatdeck-update-check', Accept: 'application/vnd.github+json' }

async function latest() {
  const r = await fetch('https://api.github.com/repos/' + REPO + '/releases/latest', { headers })
  if (r.status === 404) return null
  if (!r.ok) throw new Error('GitHub answered ' + r.status)
  const j = await r.json()
  return { version: String(j.tag_name || '').replace(/^v/, ''), tag: j.tag_name, notes: String(j.body || '').slice(0, 4000), url: j.html_url, published: j.published_at }
}
function view(s) {
  const cur = current()
  const l = s.latest
  // available: a newer release exists, whatever was skipped or turned off (a check you asked for says so).
  return { current: cur, latest: l ? l.version : null, available: !!(l && newer(l.version, cur)), newer: !!(l && newer(l.version, cur) && s.skipped !== l.version && !s.off), notes: l ? l.notes : '', url: l ? l.url : null, skipped: s.skipped || null, off: !!s.off, checkedAt: s.checkedAt || null, error: s.error || null }
}

const VERSION = /^\d+\.\d+\.\d+(-[\w.]+)?$/ // as in a release's tag, v0.1.21
const [cmd, ...rest] = process.argv.slice(2), arg = rest.find((x) => !x.startsWith('--'))
const refuse = (error) => { out({ ok: false, error }); process.exitCode = 1 }
const s = readJson(STATE, {})
// The version named, or the latest one known: { want } or { error }.
function versionOf(none) {
  const want = String(arg || (s.latest && s.latest.version) || '').replace(/^v/, '')
  return !want ? { error: none } : VERSION.test(want) ? { want } : { error: '"' + want + '" is not a version like 0.1.21' }
}
async function apply(want) {
  const work = mkdtempSync(join(tmpdir(), 'chatdeck-update-'))
  try {
    // Windows gets the zip (PowerShell's Expand-Archive; a GNU tar from Git on PATH reads C:\\… as a remote host). Elsewhere: tar, whose GNU version reads no zip.
    const win = process.platform === 'win32', file = join(work, win ? 'chatdeck.zip' : 'chatdeck.tar.gz')
    let r; try { r = await fetch('https://codeload.github.com/' + REPO + (win ? '/zip' : '/tar.gz') + '/refs/tags/v' + want, { headers }) } catch (e) { return { ok: false, error: 'GitHub could not be reached (' + reasonOf(e) + '). Nothing was changed' } }
    if (!r.ok) return { ok: false, error: 'download of v' + want + ' failed: ' + r.status }
    writeFileSync(file, Buffer.from(await r.arrayBuffer()))
    const x = win
      ? spawnSync('powershell', ['-NoProfile', '-Command', 'Expand-Archive -LiteralPath $env:CD_ZIP -DestinationPath $env:CD_DIR -Force'], { encoding: 'utf8', env: { ...process.env, CD_ZIP: file, CD_DIR: work } })
      : spawnSync('tar', ['-xzf', file, '-C', work], { encoding: 'utf8' })
    if (x.status !== 0) return { ok: false, error: 'could not unpack the release: ' + String(x.stderr || x.stdout || x.error || '').trim().slice(0, 200) }
    const dir = readdirSync(work).map((d) => join(work, d)).find((d) => existsSync(join(d, 'mods', 'chatdeck', 'mod.json')))
    if (!dir) return { ok: false, error: 'the download holds no Chatdeck' }
    // The release's own installer knows its files; one from before there was such an installer gets this one's.
    const own = join(dir, 'mods', 'chatdeck', 'bin', 'installfiles.mjs')
    const inst = spawnSync(process.execPath, [existsSync(own) ? own : join(HERE, 'installfiles.mjs'), '--update', dir], { encoding: 'utf8' })
    const log = (inst.stdout || '') + (inst.stderr || '')
    if (inst.status !== 0) return { ok: false, error: (inst.stderr || '').trim().split('\n').pop().slice(0, 400) || 'the installer failed', log: log.slice(-2000) }
    try { change({ installed: want, installedAt: new Date().toISOString() }) } catch {} // it is installed all the same
    return { ok: true, installed: want, log: log.slice(-2000) }
  } catch (e) { return { ok: false, error: reasonOf(e) } } finally { try { rmSync(work, { recursive: true, force: true }) } catch {} }
}
if (cmd === 'off' || cmd === 'on') out(view(change({ off: cmd === 'off' })))
else if (cmd === 'skip') { const v = versionOf('no release to skip: run "node update.mjs check --force" first'); if (v.error) refuse(v.error); else out(view(change({ skipped: v.want }))) }
else if (cmd === 'check') {
  // --force: a check you asked for; it runs even with the daily check off (and leaves it off).
  const force = rest.includes('--force')
  const due = force || !s.checkedAt || Date.now() - Date.parse(s.checkedAt) > DAY
  let now = s
  if (due && (!s.off || force)) {
    let found; try { found = { latest: await latest(), error: null } } catch (e) { found = { error: reasonOf(e) } }
    found.checkedAt = new Date().toISOString()
    try { now = change(found) } catch { now = { ...s, ...found } }
  }
  out(view(now))
}
else if (cmd === 'apply') {
  const v = versionOf('no release to install: run "node update.mjs check --force" first')
  if (v.error) refuse(v.error)
  // The latest one known may be older than what is here (a development version, or an old check). An older one is installed only by name.
  else if (!arg && !newer(v.want, current())) refuse('v' + v.want + ' is not newer than the installed ' + current() + '. To install it anyway, name it: node update.mjs apply ' + v.want)
  else { const r = await apply(v.want); out(r); if (!r.ok) process.exitCode = 1 }
}
else { process.stderr.write('usage: node update.mjs check [--force] | skip <version> | off | on | apply [<version>]\n'); process.exitCode = 2 }
