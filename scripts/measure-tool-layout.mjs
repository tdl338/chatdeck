#!/usr/bin/env node
// How tall a tool's card comes out, ESTIMATED from the constants in mods/chatdeck/lib/tools.js (sizes, gaps, line heights). Nothing is rendered:
// text wraps by a guessed character width (sans 0.52 of the font size, mono 0.6), so read the numbers as "about", good for before/after.
//   node scripts/measure-tool-layout.mjs [status.json] [tool.json]    defaults: the shipped stats tool and its current status (statstool status --json)
// Exports estimate(view) for the tests: { left, right, hub, popover, popoverFormula, rows } (px; rows = text lines drawn in the hub).
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { view } from '../mods/chatdeck/bin/toolkit.mjs'

const COL = 349, POP = 352 // a wide card's column (758 - 2*16 padding - 28 gap) / 2; the popover's content width (380 - 2*14)
const lines = (s, fs, w, mono = false) => Math.max(1, Math.ceil(String(s || '').length * fs * (mono ? 0.6 : 0.52) / w))
const HEAD = 14, TEXT = (s, w) => lines(s.text, 11.5, w) * 16.7

/** The height of one section as tools.js draws it (width w; popover: only popover_limit rows). */
function section(s, w, popover) {
  const rows = popover && s.plimit ? (s.rows || []).slice(0, s.plimit) : s.rows || []
  const more = (s.more || 0) + ((s.rows || []).length - rows.length) > 0 ? 16 : 0
  if (s.type === 'text') return { h: TEXT(s, w), n: lines(s.text, 11.5, w) }
  if (s.type === 'meter') return { h: 18 + 5 + 6 + (s.note ? 5 + lines(s.note, 11.5, w) * 16 : 0), n: 2 }
  if (s.type === 'chart') {
    const cap = s.caption ? lines(s.caption, 11, w) : 0, parts = [HEAD, s.head ? 42 : 0, s.points.length > 1 ? 48 : 17, cap * 14].filter(Boolean)
    return { h: parts.reduce((a, b) => a + b, 0) + 8 * (parts.length - 1), n: parts.length - 1 + cap }
  }
  let h = s.title ? HEAD : 14, n = 1, gap = s.type === 'rows' ? 6 : 8, k = 0
  const add = (x) => { h += gap + x; k++ }
  if (s.type === 'rows') for (const r of rows) { const l = lines(r.v, 12, w - 12 - r.k.length * 6.5, true); add(Math.max(18, l * 16)); n += l }
  else if (s.type === 'bars') { if (!rows.length) { if (!s.empty) return { h: 0, n: 0 }; add(16) } for (const r of rows) { add(16 + 3 + 4); n++ } }
  else { if (!rows.length) add(16); for (const r of rows) { const first = lines(r.title, 12, w - 8 * 11.5 * 0.6 - (r.value || '').length * 6.9 - 10), d = r.detail ? lines(r.detail, 11.5, w) : 0; add(first * 16 + (d ? 1 + d * 16 : 0)); n += first + d } }
  return { h: h + (more ? 8 + more : 0), n: n + (more ? 1 : 0) }
}
const column = (secs, w, popover, gap) => { const parts = secs.map((s) => section(s, w, popover)).filter((p) => p.h > 0); return { h: parts.reduce((a, p) => a + p.h, 0) + gap * Math.max(0, parts.length - 1), n: parts.reduce((a, p) => a + p.n, 0) } }

export function estimate(v) {
  const left = column(v.sections.filter((s) => s.side !== 'right'), COL, false, 14), right = column(v.sections.filter((s) => s.side === 'right'), COL, false, 14)
  const actions = v.actions.length ? 1 + 12 + Math.ceil(v.actions.length / 3) * 32 : 0 // the rule, then buttons that wrap
  const chrome = 16 + 28 + 12 + 12 + actions + 16 // card padding, title row, gaps
  const pop = column(v.sections.filter((s) => s.popover !== false), POP, true, 12)
  const popover = 14 + 28 + 12 + pop.h + (actions ? 12 + actions : 0) + 14
  const formula = Math.min(560, 150 + v.sections.reduce((a, s) => a + (s.popover === false ? 0 : s.type === 'chart' ? 130 : s.type === 'meter' ? 70 : s.type === 'text' ? 44 : 34 + 30 * (Math.min(s.rows?.length || 1, s.plimit || 99) + (s.more ? 1 : 0))), 0) + (v.actions.length ? 52 : 0))
  return { left: Math.round(left.h), right: Math.round(right.h), hub: Math.round(Math.max(left.h, right.h) + chrome), popover: Math.round(popover), popoverFormula: formula, rows: left.n + right.n }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const here = dirname(fileURLToPath(import.meta.url))
  const status = JSON.parse(readFileSync(process.argv[2] || 0, 'utf8')), manifest = JSON.parse(readFileSync(process.argv[3] || join(here, '..', 'mods', 'chatdeck', 'tools', 'stats', 'tool.json'), 'utf8'))
  console.log(JSON.stringify(estimate(view(manifest, status, status.at)), null, 1))
}
