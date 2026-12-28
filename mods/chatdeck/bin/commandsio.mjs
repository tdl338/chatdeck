#!/usr/bin/env node
// Chat commands on disk and the team ones run (bin/commands.mjs has the pure part).
//   node commandsio.mjs list                       all commands (built-ins and yours) as JSON
//   node commandsio.mjs save '<json>'              write chatdeck-data/commands/<id>.json  (a built-in id replaces the built-in)
//   node commandsio.mjs delete <id>                remove yours (a built-in it replaced comes back)
//   node commandsio.mjs run <id> --team T --cwd C  a team command: refused unless its gate kind was allowed by a decision, else run as shown
import { readFileSync, readdirSync, writeFileSync, mkdirSync, unlinkSync, renameSync, existsSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { BUILTINS, merge, validate, resolveArgv, commandLine, gatesOf } from './commands.mjs'
import { allowedKinds } from './gaterules.mjs'

const home = () => process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
export const dir = () => join(home(), 'chatdeck-data', 'commands')
export function userCommands() {
  try { return readdirSync(dir()).filter((f) => f.endsWith('.json')).sort().map((f) => { try { return JSON.parse(readFileSync(join(dir(), f), 'utf8')) } catch { return null } }).filter(Boolean) } catch { return [] }
}
export const listAll = () => merge(userCommands())
export function save(c) {
  const bad = validate(c); if (bad) throw new Error(bad)
  mkdirSync(dir(), { recursive: true, mode: 0o700 })
  const f = join(dir(), c.id + '.json'), t = f + '.tmp'
  const { builtin, ...clean } = c
  writeFileSync(t, JSON.stringify(clean, null, 2) + '\n', { mode: 0o600 }); renameSync(t, f)
}
export function remove(id) { const f = join(dir(), String(id).replace(/[^a-z0-9-]/g, '') + '.json'); if (!existsSync(f)) return false; unlinkSync(f); return true }
/** The decisions of the team, as `team decisions` has them. */
const decisionsOf = (team) => { try { return JSON.parse(readFileSync(join(home(), 'chatdeck-data', 'teams', team, 'decisions.json'), 'utf8')) } catch { return [] } }
/** Decide whether a team command may run, and what it would run: { ok, line, argv } or { ok: false, why }. Pure given the decisions. */
export function plan(c, vars, decisions) {
  if (c.kind !== 'team') return { ok: false, why: 'not a team command' }
  const { argv, missing } = resolveArgv(c, vars)
  if (missing.length) return { ok: false, why: 'needs ' + missing.map((m) => '{' + m + '}').join(', ') }
  const no = gatesOf(c).filter((g) => !allowedKinds(decisions).has(g))
  if (no.length) return { ok: false, refused: true, line: commandLine(argv), why: 'Refused: ' + no.join(', ') + ' not allowed. Tell the lead: ' + no.map((g) => 'team decided "allow ' + g + '"').join('; ') }
  return { ok: true, line: commandLine(argv), argv }
}
const git = (cwd, a) => { try { return spawnSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }).stdout.trim() } catch { return '' } }
/** {branch} = the branch checked out in cwd; {version} = the next patch of mod.json there (release bumps it; shown in the confirm dialog). */
export function defaults(cwd) {
  let version = ''
  try { const v = JSON.parse(readFileSync(join(cwd, 'mods', 'chatdeck', 'mod.json'), 'utf8')).version, m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v); if (m) version = m[1] + '.' + m[2] + '.' + (+m[3] + 1) } catch {}
  return { branch: cwd ? git(cwd, ['branch', '--show-current']) : '', version }
}
const TEAM_JS = join(dirname(fileURLToPath(import.meta.url)), 'team.mjs')
/** A `team` command is for the team of the chat it is run from, unless it names one. */
export const withTeam = (argv, team) => (argv[0] === 'team' && team && !argv.includes('--team') ? ['team', '--team', team, ...argv.slice(1)] : argv)
/** `team ...` runs this install's team.mjs (the mod has no PATH guarantee). */
export const spawnArgv = (argv) => (argv[0] === 'team' ? ['node', TEAM_JS, ...argv.slice(1)] : argv)
function main(argv) {
  const [cmd, a] = argv, flag = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null }
  const out = (o) => { if (o.ok === false && cmd !== 'plan') process.exitCode = 1; process.stdout.write(JSON.stringify(o).replace(/[\u0080-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n') }
  try {
    if (cmd === 'list' || !cmd) return out(listAll())
    if (cmd === 'save') { save(JSON.parse(a)); return out({ ok: true }) }
    if (cmd === 'delete') return out({ ok: remove(a) })
    if (cmd === 'run' || cmd === 'plan') {
      const c = listAll().find((x) => x.id === a); if (!c) return out({ ok: false, why: 'no such command' })
      const cwd = flag('--cwd') || '', p = plan(c.kind === 'team' ? { ...c, argv: withTeam(c.argv, flag('--team')) } : c, { cwd: flag('--cwd'), home: home(), ...defaults(flag('--cwd') || ''), ...(flag('--branch') ? { branch: flag('--branch') } : {}), ...(flag('--version') ? { version: flag('--version') } : {}) }, decisionsOf(flag('--team') || 'chatdeck'))
      if (cmd === 'plan' || !p.ok) return out(p)
      const sa = spawnArgv(p.argv), r = spawnSync(sa[0], sa.slice(1), { ...(cwd && existsSync(cwd) ? { cwd } : {}), encoding: 'utf8', timeout: 2000000 })
      return out({ ok: r.status === 0, line: p.line, code: r.status, output: String((r.stdout || '') + (r.stderr || '')).slice(-600) })
    }
    out({ ok: false, why: 'list | save <json> | delete <id> | run <id> | plan <id>' })
  } catch (e) { out({ ok: false, why: String(e.message || e) }); process.exitCode = 1 }
}
if (process.argv[1] && (() => { try { return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) } catch { return false } })()) main(process.argv.slice(2))
