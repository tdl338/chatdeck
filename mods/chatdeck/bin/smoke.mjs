#!/usr/bin/env node
// `team smoke`: loads the mod from a scratch copy (a scratch HERDR_APP_HOME: your own is never touched), runs `herdr-app check` on it, and renders
// every part of it (rail, top, chat, coord, search, pop, hub, dev ...) with the fixture data of scripts/fixtures, reporting errors and what each drew.
//   node smoke.mjs [--mod <folder>] [--part rail,chat] [--spec <dir>] [--json]
// How a part is chosen: `herdr-app check` renders the mod's default view only, so each run uses a copy whose props() answers { part } (the same as
// a window that opens that part). The element description (`check --print-spec`) is the structure that would be drawn: the tests assert on it.
// What it cannot do: real pixels (only `herdr-app shot` of a running window shows those, and that window runs the INSTALLED mod), clicks, timers,
// live data (a check's shared state starts empty: agents(), spaces() and terminals() are empty), and anything after the first frame.
import { mkdtempSync, mkdirSync, cpSync, readFileSync, writeFileSync, readdirSync, rmSync, existsSync, realpathSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const PART_RE = /const PARTS = \{([^}]*)\}/
/** The parts a main.js offers: the keys of its PARTS table. */
export const partsOf = (mainSrc) => { const m = PART_RE.exec(mainSrc); return m ? m[1].split(',').map((s) => s.split(':')[0].trim()).filter(Boolean) : [] }
/** The source with every props() read answering a fixed part (and a fake overlay id), or the same source when it never reads props(). */
export function withPart(src, part) {
  if (!/\bprops\(\)/.test(src)) return src
  return src.replace(/\bprops\(\)/g, '__props()').replace(/\nconst __props = .*\n?$/, '\n') + '\nconst __props = () => ({ part: ' + JSON.stringify(part) + ', overlay: "smoke" });\n'
}
/** What a spec printout drew: lines, deepest nesting, and its text strings. */
export function readSpec(out) {
  const lines = String(out).split('\n').filter((l) => /^\s*(\S+)( \.|$| )/.test(l) && !/^check (passed|failed)/.test(l.trim()) && l.trim())
  const texts = [...String(out).matchAll(/^\s*text "(.*)"$/gm)].map((m) => m[1])
  const depth = Math.max(0, ...lines.map((l) => (l.length - l.trimStart().length) / 2))
  return { lines: lines.length, depth, texts }
}
function copyMod(src, dest) { cpSync(src, dest, { recursive: true, filter: (p) => !/(^|\/)(node_modules|\.git|gpui-kit\.d\.ts)$/.test(p) }) }
function jsFiles(dir) { const o = []; for (const f of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, f.name); if (f.isDirectory()) { if (f.name !== 'fonts' && f.name !== 'bin') o.push(...jsFiles(p)) } else if (f.name.endsWith('.js')) o.push(p) } return o }

export function smoke({ mod = resolve(HERE, '..'), parts = null, keep = false, run = (dir, home) => spawnSync('herdr-app', ['check', dir, '--print-spec'], { encoding: 'utf8', timeout: 90000, env: { ...process.env, HERDR_APP_HOME: home, CHATDECK_DEVELOPER: '1' } }) } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'chatdeck-smoke-')), home = join(root, 'home'), copy = join(root, 'mods', 'chatdeck')
  mkdirSync(home, { recursive: true }); mkdirSync(dirname(copy), { recursive: true }); copyMod(mod, copy)
  const files = jsFiles(copy), orig = new Map(files.map((f) => [f, readFileSync(f, 'utf8')]))
  const all = partsOf(orig.get(join(copy, 'main.js')) || ''), want = parts && parts.length ? parts : all, results = []
  for (const part of want) {
    if (!all.includes(part)) { results.push({ part, ok: false, error: 'no such part (' + all.join(', ') + ')' }); continue }
    for (const [f, src] of orig) writeFileSync(f, withPart(src, part))
    const r = run(copy, home), out = String(r.stdout || '') + String(r.stderr || '')
    const ok = r.status === 0 && /check passed/.test(out), spec = readSpec(out)
    results.push({ part, ok, ...spec, error: ok ? null : out.split('\n').filter((l) => l.trim() && !/^\s*(\S+ \.|text ")/.test(l)).slice(0, 4).join(' | ').slice(0, 400) || 'no output' })
  }
  if (!keep) rmSync(root, { recursive: true, force: true })
  return { mod, parts: results, ok: results.every((p) => p.ok), scratch: keep ? root : null }
}
export function report(r) {
  return r.parts.map((p) => (p.ok ? 'ok   ' : 'FAIL ') + p.part.padEnd(8) + (p.ok ? p.lines + ' elements, depth ' + p.depth + (p.texts.length ? ', text: ' + p.texts.slice(0, 3).map((t) => '"' + t.slice(0, 40) + '"').join(', ') : ', no text') : p.error)).join('\n') + '\n' + (r.ok ? 'every part rendered' : 'some parts did not render')
}
if (process.argv[1] && (() => { try { return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) } catch { return false } })()) {
  const a = process.argv.slice(2), flag = (n) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : null }
  const r = smoke({ mod: flag('--mod') ? resolve(flag('--mod')) : undefined, parts: flag('--part') ? flag('--part').split(',') : null })
  process.stdout.write(a.includes('--json') ? JSON.stringify(r) + '\n' : report(r) + '\n'); if (!r.ok) process.exitCode = 1
}
