// Passes the phone page on to the person's own Tailscale network (specs/phone-page.md), and nowhere else: "tailscale serve", never "funnel".
// It runs without --bg, so what is shared ends with the program that shares it. Another way in would replace this file alone.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { stopTree, isMain } from './program.mjs'

const PLACES = { win32: ['C:\\Program Files\\Tailscale\\tailscale.exe'], darwin: ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale'] }
/** Herdr may have started before Tailscale was installed, so its usual place is looked at first. */
const tailscale = (env = process.env) => env.CHATDECK_TAILSCALE || (PLACES[process.platform] || []).find((f) => existsSync(f)) || 'tailscale'
/** On a Mac the app and the command are one program, which opens the app's window unless it is told this. */
const asCommand = (env = process.env) => ({ ...env, TAILSCALE_BE_CLI: '1' })
const PORTS = [443, 8443, 10000] // the ones that need no other settings
const ask = (args, env) => { const r = spawnSync(tailscale(env), args, { encoding: 'utf8', timeout: 10000, windowsHide: true, env: asCommand(env) }); let json = null; try { json = JSON.parse(r.stdout) } catch {} return { missing: r.error?.code === 'ENOENT', json } }

/** { state: 'missing' | 'stopped' | 'login' | 'tagged' | 'dns' | 'https' | 'ready', name, owner, phone: 'none' | 'away' | 'here' }. phone: the person's own, in this network. PURE. */
export function readStatus({ missing, json: s }) {
  if (missing) return { state: 'missing' }
  if (!s || s.BackendState !== 'Running') return { state: s?.BackendState === 'NeedsLogin' ? 'login' : 'stopped' }
  const name = String(s.Self?.DNSName || '').replace(/\.$/, '').toLowerCase(), owner = s.User?.[s.Self?.UserID]?.LoginName || ''
  if (s.Self?.Tags?.length || !owner) return { state: 'tagged' } // a computer that belongs to a network, not to a person, can't say who the person is
  const own = Object.values(s.Peer || {}).filter((p) => p.UserID === s.Self.UserID && /^(ios|android)$/i.test(p.OS || '')), phone = own.some((p) => p.Online) ? 'here' : own.length ? 'away' : 'none'
  if (s.CurrentTailnet?.MagicDNSEnabled === false) return { state: 'dns' } // no device can look up this computer's name
  return { state: !name || !(s.CertDomains || []).some((d) => d.toLowerCase() === name) ? 'https' : 'ready', name, owner, phone }
}
export const tailscaleNow = (env) => readStatus(ask(['status', '--json'], env))

/** The page's place under the name the computer has now, or null when that is the same. PURE. */
export const movedTo = (place, ts) => (ts.state === 'ready' && ts.owner === place.owner && ts.name !== place.name ? { ...place, name: ts.name } : null)

/** What is shared on a port already: { busy, public }. s: "serve status --json"; Foreground: what other running programs share. PURE. */
export function portUse(s, port) {
  const all = [s, ...Object.values(s?.Foreground || {})]
  return { busy: all.some((x) => x?.TCP?.[port]), public: all.some((x) => Object.entries(x?.AllowFunnel || {}).some(([k, on]) => on && k.endsWith(':' + port))) }
}
/** What is shared now, or null when Tailscale didn't say. */
export const sharedNow = (env) => { const r = ask(['serve', 'status', '--json'], env); return r.json && typeof r.json === 'object' ? r.json : null }
/** A port nothing else uses. What someone else shares is never changed. */
export const freePort = (s) => (s ? PORTS.find((p) => { const u = portUse(s, p); return !u.busy && !u.public }) || null : null)
export const addressOf = (name, port) => 'https://' + name + (port === 443 ? '' : ':' + port) + '/'
/** What a browser may call the page: 443 is usually left out. */
export const hostsOf = (name, port) => [name + ':' + port, ...(port === 443 ? [name] : [])]

/** Shares http://127.0.0.1:<from> until stop(), or until this program is gone. ended(why): it stopped by itself. */
export function share({ from, port, env = process.env, ended }) {
  const c = spawn(process.execPath, [fileURLToPath(import.meta.url), 'hold', String(port), String(from)], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], detached: true })
  let said = '', over = false; const end = () => { if (!over) { over = true; ended(said.trim().slice(-300)) } }, hear = (d) => { said = (said + d).slice(-2000) }
  c.stdout.on('data', hear); c.stderr.on('data', hear); c.stdin.on('error', () => {}); c.on('error', end); c.on('exit', end)
  return { said: () => said.trim().slice(-300), stop() { over = true; c.stdin.end() } }
}
/** The keeper: a program of its own, so it is still there when the page's program is killed. Its input closes then, and that ends the sharing. */
function hold(port, from) {
  const c = spawn(tailscale(), ['serve', '--yes', '--https=' + port, 'http://127.0.0.1:' + from], { env: asCommand(), windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'], detached: process.platform !== 'win32' })
  const done = () => { stopTree(c); process.exit(0) }; process.stdin.on('end', done).on('error', done).resume()
  c.on('error', (e) => { console.log(e.message); process.exit(1) }); c.on('exit', () => process.exit(1))
}
if (process.argv[2] === 'hold' && isMain(import.meta.url)) hold(Number(process.argv[3]), Number(process.argv[4]))
