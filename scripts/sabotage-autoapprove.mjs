#!/usr/bin/env node
// Sabotage check for auto-approval (T167): for each safety piece, a scratch copy of bin/ with that piece removed must make
// scripts/test-autoapprove.mjs FAIL. A piece whose removal the tests do not notice is reported, and this exits non-zero.
//   node scripts/sabotage-autoapprove.mjs
import { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
const here = dirname(fileURLToPath(import.meta.url)), bin = join(here, '..', 'mods', 'chatdeck', 'bin')
const { NEVER_IDS } = await import(join(bin, 'autoapprove.mjs'))
const LOOP = 'for (const r of NEVER) {'
const sabotages = [
  ...NEVER_IDS.map((id) => ({ name: 'never-list ' + id + ' removed', file: 'autoapprove.mjs', from: LOOP, to: LOOP + " if (r.id === '" + id + "') continue;" })),
  { name: 'Tier 0 keeps credential commands asking: guard removed', file: 'gaterules.mjs', from: 'const tier0 = !credentialRead(tool, ti)', to: 'const tier0 = true' },
  { name: 'Tier 0 (a) shell-out check removed', file: 'gaterules.mjs', from: 'h.interp ? h.quoted && !SHELL_OUT.test(body)', to: 'h.interp ? h.quoted' },
  { name: 'kill switch ignored', file: 'autoapproveio.mjs', from: "if (j.global === 'off') return", to: "if (false) return" },
  { name: 'unreadable switch file fails open', file: 'autoapproveio.mjs', from: "return { on: false, why: 'the switch file cannot be read", to: "return { on: true, why: 'the switch file cannot be read" },
  { name: 'unclear judge answer approves', file: 'autoapprove.mjs', from: "if (!m) return { verdict: 'person', reason: 'the judge gave no clear answer' }", to: "if (!m) return { verdict: 'approve', reason: 'x' }" },
  { name: 'log trim off', file: 'autoapproveio.mjs', from: 'if (!m || !(Date.parse(m[1]) < cut)) return 0', to: 'return 0' },
  // Not listed: gitIgnored's `git ls-files` check. git check-ignore already answers "not ignored" for a folder that holds a tracked file (tested in
  // test-autoapprove.mjs, "a tracked file inside"), so removing ls-files changes no outcome; it stays as a second guard.
  { name: 'git check-ignore not asked', file: 'taskgate.mjs', from: "if (g(['check-ignore', '-q', '--', abs], root).status !== 0) return false", to: '' },
]
let missed = 0
for (const s of sabotages) {
  const d = mkdtempSync(join(tmpdir(), 'sabotage-'))
  cpSync(bin, d, { recursive: true })
  const f = join(d, s.file), src = readFileSync(f, 'utf8')
  if (!src.includes(s.from)) { console.log('NOT APPLIED (text not found): ' + s.name); missed++; rmSync(d, { recursive: true, force: true }); continue }
  writeFileSync(f, src.replace(s.from, s.to))
  const r = spawnSync('node', [join(here, 'test-autoapprove.mjs')], { encoding: 'utf8', env: { ...process.env, AUTOAPPROVE_BIN: d } })
  const fails = (r.stdout.match(/^FAIL .*/gm) || [])
  console.log((r.status !== 0 ? 'caught   ' : 'MISSED   ') + s.name + (r.status !== 0 ? '  (' + fails.length + ' failing: ' + fails[0].slice(5, 90) + ')' : ''))
  if (r.status === 0) missed++
  rmSync(d, { recursive: true, force: true })
}
console.log(sabotages.length - missed + ' of ' + sabotages.length + ' sabotages caught')
process.exitCode = missed ? 1 : 0
