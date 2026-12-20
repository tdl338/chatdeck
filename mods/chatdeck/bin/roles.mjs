// Item 6 (A34): role presets. `team start --role X` gives the member the kit the role needs, from data, not from prompt text.
// The map is chatdeck-data/roles.json ({ "<role>": { "kit": "+skills", "note": "why" } or just "+skills" }); entries there replace
// the defaults below, and an entry with kit "" turns a default off. An explicit --with or --all-tools beats the preset.
// A kit spec is relative ("+x") so it adds to the starter's kit for a helper and to lean for a member. "mcp:<server>" parts the
// machine does not have are dropped and reported, never an error (a preset must not stop a start).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const DEFAULT_ROLES = {
  verifier: { kit: '+skills', note: 'ticket-forensics and other verification skills' },
  designer: { kit: '+artifacts', note: 'publishes design pages' },
  visualizer: { kit: '+artifacts', note: 'publishes charts and pages' },
}
export const rolesFile = (home) => join(home, 'chatdeck-data', 'roles.json')

/** The role map now: defaults with the person's roles.json over them. A broken file is ignored (the defaults stand). */
export function loadRoles(home) {
  let mine = {}
  try { const j = JSON.parse(readFileSync(rolesFile(home), 'utf8')); if (j && typeof j === 'object' && !Array.isArray(j)) mine = j } catch {}
  const out = { ...DEFAULT_ROLES }
  for (const [k, v] of Object.entries(mine)) {
    const kit = typeof v === 'string' ? v : v && typeof v.kit === 'string' ? v.kit : null
    if (kit === null) continue
    const key = k.toLowerCase()
    if (kit.trim() === '') delete out[key]
    else out[key] = { kit: kit.trim(), note: v && v.note ? String(v.note) : '' }
  }
  return out
}

/** { role, kit, note } for the role, or null when the role has no preset. */
export function presetFor(role, home) {
  const r = String(role || '').toLowerCase(), p = loadRoles(home)[r]
  return p && p.kit ? { role: r, kit: p.kit, note: p.note || '' } : null
}

/** Drops the mcp:<server> parts `have(name)` does not know. -> { spec, dropped: [names] } */
export function usablePreset(spec, have) {
  const dropped = [], keep = []
  for (const m of String(spec).matchAll(/([+-]?)(mcp:[^\s,+]+|[A-Za-z]+)/g)) {
    if (m[2].toLowerCase().startsWith('mcp:') && !have(m[2].slice(4))) { dropped.push(m[2].slice(4)); continue }
    keep.push((m[1] || '+') + m[2])
  }
  return { spec: keep.join(''), dropped }
}
