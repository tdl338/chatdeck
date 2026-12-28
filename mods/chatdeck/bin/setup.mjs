#!/usr/bin/env node
// Setting Chatdeck up from inside it (lib/setup.js draws the steps). Each change is one file, made only when its button is pressed,
// after a copy of that file goes to chatdeck-data/backups/setup-<time>. A file that can't be read as JSON is never changed.
//   node setup.mjs status             what is there: { node, git, claude, keys, bar, system }
//   node setup.mjs power              whether this computer sleeps while plugged in: { system, gnome, power }
//   node setup.mjs connect [--replace] both of the next two; a status line you already have stays, unless --replace
//   node setup.mjs keys               adds Chatdeck's keys to keys.json; a key you already use for something else stays yours
//   node setup.mjs bar [--replace]    points Claude Code's status line at Chatdeck; one you already have needs --replace
import { existsSync, readFileSync, mkdirSync, copyFileSync, realpathSync } from 'node:fs'
import { join, basename } from 'node:path'
import { homedir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { isMain } from './program.mjs'
import { writeJson } from './store.mjs'

// The same as keys.json in the repository, which isn't installed (scripts/test-setup.mjs keeps them equal).
export const SECTION = 'layout:chatdeck'
export const KEYS = { 'ctrl-shift-k': 'chatdeck.search', 'ctrl-shift-b': 'chatdeck.toggle-rail', 'ctrl-alt-1': 'chatdeck.view-chat', 'ctrl-alt-2': 'chatdeck.view-split', 'ctrl-alt-3': 'chatdeck.view-terminal', 'ctrl-shift-j': 'chatdeck.toggle-panel' }

const slash = (p) => String(p).replace(/\\/g, '/')
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v)

/** Chatdeck's keys missing from a keys.json, and the ones set to something else there. */
export function keysState(json) {
  const have = isObj(json?.[SECTION]) ? json[SECTION] : {}
  const missing = Object.keys(KEYS).filter((k) => !(k in have))
  return { missing, other: Object.keys(KEYS).filter((k) => k in have && have[k] !== KEYS[k]) }
}
export function withKeys(json) {
  const cur = json ?? {}
  return { ...cur, [SECTION]: { ...KEYS, ...(isObj(cur[SECTION]) ? cur[SECTION] : {}) } }
}

/** The status line command for this computer. */
export function barCommand(appHome, platform = process.platform) {
  const bin = slash(appHome) + '/mods/chatdeck/bin'
  return platform === 'win32' ? 'node "' + bin + '/statusline.mjs"' : 'bash "' + bin + '/chatdeck-hook" statusline'
}
/** 'on' (Chatdeck's), 'none', or 'other' (yours, with its command). */
export function barState(json) {
  const s = json?.statusLine
  if (!s) return { bar: 'none' }
  const c = slash(s.command || '')
  return /\/chatdeck\/bin\/(statusline\.mjs|chatdeck-hook)/.test(c) ? { bar: 'on' } : { bar: 'other', command: String(s.command || s.type || 'unknown').slice(0, 200) }
}
export const withBar = (json, command) => ({ ...(json ?? {}), statusLine: { type: 'command', command, padding: 0 } })

/** { json } (null: no file yet), or { error }. */
export function readSettings(path) {
  let text
  try { text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '') } catch (e) { return e.code === 'ENOENT' ? { json: null } : { error: "couldn't be read (" + e.code + ')' } }
  if (!text.trim()) return { json: null }
  try { const json = JSON.parse(text); return isObj(json) ? { json, text } : { error: "isn't a settings file Chatdeck understands" } } catch { return { error: 'has a mistake in it, so nothing was changed' } }
}
function change(path, next, data) {
  let backup = null
  const real = existsSync(path) ? realpathSync(path) : path // a linked settings file stays a link
  if (existsSync(real)) {
    const dir = join(data, 'backups', 'setup-' + new Date().toISOString().replace(/[:.]/g, '-'))
    mkdirSync(dir, { recursive: true }); backup = join(dir, basename(path)); copyFileSync(real, backup)
  }
  writeJson(real, next); return backup
}

export function paths(env = process.env) {
  const app = env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
  return { app, data: join(app, 'chatdeck-data'), keys: join(app, 'keys.json'), settings: join(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json') }
}
// On Windows a program can be a .cmd, which only the shell starts; the names here are fixed words.
const version = (name) => { const r = spawnSync(name, ['--version'], { encoding: 'utf8', timeout: 15000, shell: process.platform === 'win32', windowsHide: true }); return r.status === 0 ? (/\d+(\.\d+)+/.exec(r.stdout || '') || [true])[0] : null }

// The computer's own times while plugged in, in seconds (0: never, null: not told). Nothing is changed.
// Windows: powercfg's words are in the computer's language, so only the numbers are read: the last two are plugged in and on battery.
export const pluggedIn = (out) => { const n = [...String(out ?? '').matchAll(/:\s*0x([0-9a-f]+)\s*$/gim)].map((m) => parseInt(m[1], 16)); return n.length >= 2 ? n[n.length - 2] : null }
const askPower = (group, name) => { const r = spawnSync('powercfg', ['/query', 'SCHEME_CURRENT', group, name], { encoding: 'utf8', timeout: 5000, windowsHide: true }); return r.status === 0 ? r.stdout : null }
/** A Mac: the part of `pmset -g custom` about the power adapter, in minutes. */
export function macPower(out) {
  const part = /^AC Power:[^\n]*\n((?:[ \t]+[^\n]*\n?)*)/m.exec(String(out ?? ''))?.[1]; if (!part) return null
  const of = (k) => { const m = new RegExp('^\\s*' + k + '\\s+(\\d+)', 'm').exec(part); return m ? Number(m[1]) * 60 : null }
  return { sleep: of('sleep'), hibernate: null, screen: of('displaysleep') }
}
/** GNOME: get(schema, key) gives gsettings' answer. Other desktops keep these times elsewhere, so nothing is said about them. */
export function gnomePower(get) {
  const num = (x) => { const m = /(\d+)\s*$/.exec(String(x ?? '').trim()); return m ? Number(m[1]) : null }, type = get('org.gnome.settings-daemon.plugins.power', 'sleep-inactive-ac-type')
  const off = /nothing|blank/.test(type ?? ''), time = num(get('org.gnome.settings-daemon.plugins.power', 'sleep-inactive-ac-timeout'))
  return { sleep: type == null ? null : off ? 0 : /hibernate/.test(type) ? null : time, hibernate: /hibernate/.test(type ?? '') ? time : null, screen: num(get('org.gnome.desktop.session', 'idle-delay')) }
}
const isGnome = (env = process.env) => process.platform === 'linux' && /gnome/i.test(env.XDG_CURRENT_DESKTOP || '')
const says = (name, args) => { const r = spawnSync(name, args, { encoding: 'utf8', timeout: 5000 }); return r.status === 0 ? r.stdout : null }
export const powerNow = () => (process.platform === 'darwin' ? macPower(says('pmset', ['-g', 'custom'])) : isGnome() ? gnomePower((s, k) => says('gsettings', ['get', s, k])) : power())
export const power = (platform = process.platform, query = askPower) => (platform !== 'win32' ? null : { sleep: pluggedIn(query('SUB_SLEEP', 'STANDBYIDLE')), hibernate: pluggedIn(query('SUB_SLEEP', 'HIBERNATEIDLE')), screen: pluggedIn(query('SUB_VIDEO', 'VIDEOIDLE')) })

export function status(p = paths()) {
  const k = readSettings(p.keys), s = readSettings(p.settings)
  return { node: process.versions.node, git: version('git'), claude: version('claude'), system: process.platform, keys: k.error ? { error: k.error } : keysState(k.json), ...(s.error ? { bar: 'error', error: s.error } : barState(s.json)) }
}
export const powerStatus = () => ({ system: process.platform, gnome: isGnome(), power: powerNow() })
export function addKeys(p = paths()) {
  const k = readSettings(p.keys)
  if (k.error) return { ok: false, error: 'keys.json ' + k.error }
  if (!keysState(k.json).missing.length) return { ok: true, same: true }
  return { ok: true, backup: change(p.keys, withKeys(k.json), p.data) }
}
export function connectBar(p = paths(), replace = false, platform = process.platform) {
  const s = readSettings(p.settings)
  if (s.error) return { ok: false, error: "Claude Code's settings.json " + s.error }
  const now = barState(s.json)
  if (now.bar === 'on') return { ok: true, same: true }
  if (now.bar === 'other' && !replace) return { ok: false, other: now.command, error: 'you already have a status line' }
  return { ok: true, backup: change(p.settings, withBar(s.json, barCommand(p.app, platform)), p.data) }
}
/** The keys and the status bar in one go. Each is done whether or not the other can be. */
export function connect(p = paths(), replace = false, platform = process.platform) {
  const k = addKeys(p), s = readSettings(p.settings), mine = !s.error && !replace && barState(s.json).bar === 'other', b = mine ? { ok: true } : connectBar(p, replace, platform), bad = [k, b].filter((x) => !x.ok).map((x) => x.error)
  return { ok: !bad.length, ...(bad.length ? { error: bad.join('; ') } : {}), backup: k.backup || b.backup || null }
}

if (isMain(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2)
  let out
  try { out = cmd === 'status' ? status() : cmd === 'power' ? powerStatus() : cmd === 'keys' ? addKeys() : cmd === 'bar' ? connectBar(paths(), rest.includes('--replace')) : cmd === 'connect' ? connect(paths(), rest.includes('--replace')) : { ok: false, error: 'usage: setup.mjs status | power | connect [--replace] | keys | bar [--replace]' } } catch (e) { out = { ok: false, error: e.message } }
  console.log(JSON.stringify(out))
}
