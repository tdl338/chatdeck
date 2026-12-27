#!/usr/bin/env node
// Chatdeck updates: only tagged GitHub releases count. Checked at most once a day, never installed by itself.
//   node update.mjs check [--force]   {current, latest, newer, notes, url, skipped, off} (cached in chatdeck-data/update.json)
//   node update.mjs skip <version>    don't suggest this version again
//   node update.mjs off | on          stop or resume checking
//   node update.mjs apply [<version>] download that release (default: the latest) and put its files in place (installfiles.mjs)
// The check is one unauthenticated request to GitHub's public API; it sends nothing about you or your work.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir, homedir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const REPO = 'tdl338/chatdeck'
const HERE = dirname(fileURLToPath(import.meta.url))
const HOME = process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
const STATE = join(HOME, 'chatdeck-data', 'update.json')
const DAY = 24 * 3600 * 1000
const readJson = (p, d) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return d } }
const save = (s) => { mkdirSync(dirname(STATE), { recursive: true }); writeFileSync(STATE, JSON.stringify(s, null, 2)) }
const current = () => readJson(join(HERE, '..', 'mod.json'), {}).version || '0.0.0'
const parse = (v) => String(v || '').replace(/^v/, '').split(/[.-]/).slice(0, 3).map((x) => parseInt(x, 10) || 0)
const newer = (a, b) => { const x = parse(a), y = parse(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false }
const out = (x) => process.stdout.write(JSON.stringify(x) + '\n')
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

const [cmd, arg] = process.argv.slice(2)
const s = readJson(STATE, {})
if (cmd === 'off' || cmd === 'on') { s.off = cmd === 'off'; save(s); out(view(s)) }
else if (cmd === 'skip') { s.skipped = String(arg || (s.latest && s.latest.version) || '').replace(/^v/, ''); save(s); out(view(s)) }
else if (cmd === 'check') {
  // --force: a check you asked for; it runs even with the daily check off (and leaves it off).
  const force = process.argv.includes('--force')
  const due = force || !s.checkedAt || Date.now() - Date.parse(s.checkedAt) > DAY
  if (due && (!s.off || force)) {
    try { s.latest = await latest(); s.error = null } catch (e) { s.error = String(e.message || e).slice(0, 200) }
    s.checkedAt = new Date().toISOString(); save(s)
  }
  out(view(s))
}
else if (cmd === 'apply') {
  const want = String(arg || (s.latest && s.latest.version) || '').replace(/^v/, '')
  if (!want) { out({ ok: false, error: 'no release to install: run "node update.mjs check --force" first' }); process.exit(1) }
  const work = join(tmpdir(), 'chatdeck-update-' + Date.now())
  mkdirSync(work, { recursive: true })
  // Windows gets the zip (PowerShell's Expand-Archive; a GNU tar from Git on PATH reads C:\\… as a remote host). Elsewhere: tar, whose GNU version reads no zip.
  const win = process.platform === 'win32', file = join(work, win ? 'chatdeck.zip' : 'chatdeck.tar.gz')
  const r = await fetch('https://codeload.github.com/' + REPO + (win ? '/zip' : '/tar.gz') + '/refs/tags/v' + want, { headers })
  if (!r.ok) { out({ ok: false, error: 'download of v' + want + ' failed: ' + r.status }); process.exit(1) }
  writeFileSync(file, Buffer.from(await r.arrayBuffer()))
  const x = win
    ? spawnSync('powershell', ['-NoProfile', '-Command', 'Expand-Archive -LiteralPath $env:CD_ZIP -DestinationPath $env:CD_DIR -Force'], { encoding: 'utf8', env: { ...process.env, CD_ZIP: file, CD_DIR: work } })
    : spawnSync('tar', ['-xzf', file, '-C', work], { encoding: 'utf8' })
  if (x.status !== 0) { out({ ok: false, error: 'could not unpack the release: ' + String(x.stderr || x.stdout || x.error || '').trim().slice(0, 200) }); process.exit(1) }
  const dir = readdirSync(work).map((d) => join(work, d)).find((d) => existsSync(join(d, 'mods', 'chatdeck', 'mod.json')))
  if (!dir) { out({ ok: false, error: 'the download holds no Chatdeck' }); process.exit(1) }
  // The release's own installer knows its files; one from before there was such an installer gets this one's.
  const own = join(dir, 'mods', 'chatdeck', 'bin', 'installfiles.mjs')
  const inst = spawnSync(process.execPath, [existsSync(own) ? own : join(HERE, 'installfiles.mjs'), '--update', dir], { encoding: 'utf8' })
  const log = (inst.stdout || '') + (inst.stderr || '')
  if (inst.status !== 0) { out({ ok: false, error: (inst.stderr || '').trim().split('\n').pop().slice(0, 400) || 'the installer failed', log: log.slice(-2000) }); process.exit(1) }
  s.installed = want; s.installedAt = new Date().toISOString(); save(s)
  out({ ok: true, installed: want, log: log.slice(-2000) })
}
else { process.stderr.write('usage: node update.mjs check [--force] | skip <version> | off | on | apply [<version>]\n'); process.exit(2) }
