#!/usr/bin/env node
// Data for the Developer modal (lib/dev.js), as JSON: what Chatdeck handles, what it met and did not, self-heal, Jev, stats, the gate, the system.
//   node devinfo.mjs <section> [--team <id>]     sections: handled | unhandled | heal | jev | stats | gate | system
// Developer mode only (team dev on): with it off this prints {"error":...} and exits 1. Read-only: the actions of the modal call heal.mjs.
// Counts, ids and paths only. The Jev key, the helper's token and the content of any conversation are never read into the answer.
// The mod cannot import this (it runs in Herdr, not node), so it is a command; the pure functions are exported for scripts/test-devinfo.mjs.
import { readFileSync, readdirSync, existsSync, statSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { developerOn } from './devmode.mjs'
import { KNOWN_RECORDS, KNOWN_BLOCKS, KNOWN_TOOLS } from './known.mjs'
import { readLogSince } from './logarchive.mjs'
import { entries as unhandledEntries, summarize, logFile as unhandledFile } from './unhandled.mjs'
import { KINDS, allowedKinds } from './gaterules.mjs'
import { decisionsOf } from './decisions.mjs'
import { statsOf, jevOn, reworkWarnings } from './jev.mjs'
import { approvalsOf } from './stats.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const MOD = join(HERE, '..')
const home = () => process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
const data = () => join(home(), 'chatdeck-data')
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return d } }
export const SECTIONS = ['handled', 'unhandled', 'heal', 'jev', 'stats', 'gate', 'system']
export const DEFAULT_TEAM = 'chatdeck'

// ---- 1. handled
/** Every record type, block type and tool known, with the counts the unhandled log holds for it (when it was still unknown) and where it came from. */
export function handledRows(entries, origins = {}) {
  const counts = new Map()
  for (const r of summarize(entries)) counts.set(r.kind + '\0' + r.key, r)
  const rows = []
  const add = (type, kind, keys) => { for (const k of [...keys].sort()) { const c = counts.get(kind + '\0' + k); rows.push({ type, key: k, seen: c ? c.count : 0, last: c ? c.last : null, added: origins[k] || null }) } }
  add('record', 'transcript-record', KNOWN_RECORDS); add('block', 'transcript-block', KNOWN_BLOCKS); add('tool', 'tool-unknown', KNOWN_TOOLS)
  return rows
}
/** From `git log -p` of the known lists (oldest commit first): the first commit that added each quoted key. -> { key: { version | 'self-heal', subject } } */
export function originsFromLog(text, keys) {
  const out = {}, want = new Set(keys)
  const commits = String(text).split('\x02').map((c) => c.trim()).filter(Boolean).reverse()
  for (const [ci, c] of commits.entries()) {
    const [, subject = '', body = '', ...rest] = c.split('\x01')
    const patch = rest.join('\x01'), added = patch.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).join('\n')
    const heal = /\bheal\//i.test(subject + '\n' + body)
    const ver = /^Chatdeck (\d+\.\d+\.\d+)/.exec(subject)
    for (const k of want) {
      if (out[k]) continue
      if (added.includes("'" + k + "'")) out[k] = { added: heal ? 'self-heal' : ver ? ver[1] : ci === 0 ? 'first release' : subject.slice(0, 60), subject: subject.slice(0, 80) }
    }
  }
  return out
}
function gitOrigins(repo, keys) {
  if (!repo) return {}
  const r = spawnSync('git', ['-C', repo, 'log', '-p', '--no-color', '--format=%x02%H%x01%s%x01%b%x01', '--', 'mods/chatdeck/bin/known.mjs', 'mods/chatdeck/bin/transcript.mjs'], { encoding: 'utf8', timeout: 20000, maxBuffer: 32 * 1024 * 1024 })
  if (r.status !== 0) return {}
  const o = originsFromLog(r.stdout, keys), flat = {}
  for (const [k, v] of Object.entries(o)) flat[k] = v.added
  return flat
}
async function repoOf() { try { const H = await import('./heal.mjs'); return H.repoInfo(H.loadConfig()).repo || null } catch { return null } }
async function handled() {
  const keys = [...KNOWN_RECORDS, ...KNOWN_BLOCKS, ...KNOWN_TOOLS], repo = await repoOf()
  const rows = handledRows(unhandledEntries(), gitOrigins(repo, keys))
  return { rows, repo: Boolean(repo), note: 'Counts are from the unhandled log, so they only cover what was still unknown when it was seen. "added" comes from the git history of bin/known.mjs and bin/transcript.mjs' + (repo ? '.' : ' (no Chatdeck repository found here, so it is unknown).') }
}

// ---- 2. unhandled
/** The unhandled log joined with the status self-heal gives each item. */
export function unhandledRows(entries, healItems = {}) {
  return summarize(entries).map((r) => {
    const it = healItems[r.kind + '|' + r.key]
    return { id: r.kind + '|' + r.key, kind: r.kind, key: String(r.key), count: r.count, last: r.last, versions: r.versions, status: it ? it.status : 'new', handled_in: it && it.handled_in ? it.handled_in : null }
  })
}
const healDir = () => process.env.CHATDECK_HEAL_DIR || join(data(), 'heal')
const unhandled = () => ({ rows: unhandledRows(unhandledEntries(), readJson(join(healDir(), 'state.json'), {}).items || {}), file: unhandledFile() })

// ---- 3. self-heal
async function heal() {
  const H = await import('./heal.mjs'), cfg = H.loadConfig(), runs = H.listRuns()
  const st = readJson(join(healDir(), 'state.json'), {}), items = Object.values(st.items || {})
  const tally = {}; for (const i of items) tally[i.status || '?'] = (tally[i.status || '?'] || 0) + 1
  const runList = runs.slice(-12).reverse().map((r) => ({ id: r.id, branch: r.branch, state: r.state, key: r.key, tests: r.tests || null, at: r.started || r.at || null }))
  const info = H.repoInfo(cfg)
  const per = ['auto', 'base', 'max_per_day', 'max_live', 'min_count', 'batch_size', 'model', 'effort', 'min_free_pct', 'notify', 'tier_merge', 'tier_install']
  let o = {}; try { o = H.cycle({ act: false, refresh: true }).out || {} } catch {} // what `heal status --json` prints: no fix is started
  const branches = (o.branches || []).slice(-12).reverse().map((b) => ({ name: b.name, value: b.value, tier: b.tier || null, detail: String(b.detail || '').slice(0, 100) }))
  return { status: { chip: o.chip || null, mode_line: o.mode_line || null, running: o.running ? o.running.name || true : null, live_sessions: o.live_sessions ?? null, runs_24h: o.runs_24h ?? null, max_per_day: o.max_per_day ?? cfg.max_per_day, open: o.open ?? null, review: o.review ?? null }, branches, auto: cfg.auto, config: Object.fromEntries(per.map((k) => [k, cfg[k]])), repo: info.repo, base: info.base, base_ok: info.baseOk, items: tally, runs: runList, runs_total: runs.length }
}

// ---- 4. Jev
export function jevInfo(team) {
  const log = readLogOf(team), board = readJson(join(data(), 'teams', team, 'board.json'), { tasks: [] })
  let archived = []; try { archived = readFileSync(join(data(), 'teams', team, 'board-archive.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch {}
  const S = statsOf(log, [...(board.tasks || []), ...archived])
  const last = log.filter((e) => e.kind === 'start' || e.kind === 'reuse').slice(-8).reverse().map((e) => ({ t: e.t, kind: e.kind, member: e.name || e.to || null, model: e.model || null, effort: e.effort || null, by: e.route?.by || null, why: String(e.route?.why || '').slice(0, 80) }))
  return { team, warnings: reworkWarnings(S).map((w) => w.text), on: jevOn(), key_present: Boolean(process.env.TYPESAFE_API_KEY), off_by_env: /^(0|off|false|no)$/i.test(process.env.CHATDECK_JEV || ''), stats: S, fallback_rate: S.jev_picks ? Math.round(100 * S.fallbacks / S.jev_picks) : null, last }
}
function readLogOf(team) { try { return readLogSince(join(data(), 'teams', team), '0000-01-01T00:00:00Z') } catch { return [] } }

// ---- 5. stats
async function stats(team) {
  const S = await import('./stats.mjs')
  const r = S.collect(team, { by: 'week', git: false }), w = r.windows[r.windows.length - 1] || null
  const flat = {}
  if (w) for (const [k, v] of Object.entries(w)) if (typeof v === 'number' || typeof v === 'string' || v === null) flat[k] = v
  return { team, lead_model: r.lead_model, window: flat, windows: r.windows.length, note: r.note }
}

// ---- 6. gate and decisions
export function gateInfo(team) {
  const decisions = readJson(join(data(), 'teams', team, 'decisions.json'), [])
  const allowed = allowedKinds(decisionsOf(team))
  return { team, kinds: KINDS.map((k) => ({ kind: k, state: k === 'rm' ? (allowed.has(k) ? 'allowed' : 'asks you') : allowed.has(k) ? 'allowed' : 'refused' })), decisions: (Array.isArray(decisions) ? decisions : []).slice(-12).reverse().map((d) => ({ id: d.id, at: d.at, text: String(d.text || '').split('\n')[0].slice(0, 120) })), approvals: approvalsInfo(team) }
}
// Permission prompts and gate outcomes of the last 7 days (bin/approvals.mjs): counts and normalised classes only. Suggestions only; nothing is added to any rule here.
function approvalsInfo(team) {
  try { const r = approvalsOf(team, { days: 7 }); return { days: 7, prompts: r.prompts, by_person: r.answered_by_person, elsewhere: r.resolved_elsewhere, approval_rate_pct: r.approval_rate_pct, median_wait_s: r.median_wait_s, per_task: r.prompts_per_task, gate: r.gate, candidates: r.candidates, ever_denied: r.ever_denied, note: r.note } } catch { return null }
}

// ---- 7. system
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
function dirCount(d) { try { return readdirSync(d).length } catch { return 0 } }
export function systemInfo() {
  const d = data(), mod = readJson(join(MOD, 'mod.json'), {})
  const h = readJson(join(d, 'helper.json'), null) // holds a token: only the pid and the beat are taken from it
  const hs = readJson(join(d, 'helper-stats.json'), null)
  const mg = readJson(join(d, 'memguard', 'status.json'), null)
  const teamsDir = join(d, 'teams')
  let teams = []; try { teams = readdirSync(teamsDir).filter((n) => { try { return statSync(join(teamsDir, n)).isDirectory() } catch { return false } }).map((n) => ({ id: n, path: join(teamsDir, n), files: dirCount(join(teamsDir, n)) })) } catch {}
  const logs = [unhandledFile(), join(healDir(), 'heal.log'), join(d, 'memguard', 'memguard.log')].map((p) => ({ path: p, exists: existsSync(p), bytes: existsSync(p) ? statSync(p).size : 0 }))
  const started = hs && hs.started ? Date.parse(hs.started) : null
  return {
    version: mod.version || '?', install: MOD, data: d, node: process.version,
    helper: h ? { pid: h.pid || null, alive: h.pid ? alive(h.pid) : false, uptime_s: started && !Number.isNaN(started) ? Math.max(0, Math.round((Date.now() - started) / 1000)) : null, beat: h.beat || null } : null,
    helper_stats: hs ? { jobs: Object.fromEntries(Object.entries(hs.jobs || {}).map(([k, v]) => [k, { n: v.n, failed: v.failed, ms: v.ms, maxMs: v.maxMs }])), hooks: Object.fromEntries(Object.entries(hs.hooks || {}).map(([k, v]) => [k, { n: v.n, failed: v.failed }])) } : null,
    memguard: mg ? { level: mg.level, pid: mg.pid || null, dry_run: Boolean(mg.dry_run), total_gb: mg.total_gb, kills: Array.isArray(mg.kills) ? mg.kills.length : 0, age_s: mg.at ? Math.max(0, Math.round(Date.now() / 1000 - mg.at)) : null, pressure: mg.pressure || null } : null,
    teams, logs,
  }
}

// ---- the command
export async function gather(section, team = DEFAULT_TEAM) {
  if (!developerOn()) return { error: 'The Developer panel is for people who work on Chatdeck itself, and developer mode is off. Turn it on with: team dev on' }
  if (!SECTIONS.includes(section)) return { error: 'unknown section: ' + section + ' (' + SECTIONS.join(', ') + ')' }
  try {
    if (section === 'handled') return await handled()
    if (section === 'unhandled') return unhandled()
    if (section === 'heal') return await heal()
    if (section === 'jev') return jevInfo(team)
    if (section === 'stats') return await stats(team)
    if (section === 'gate') return gateInfo(team)
    return systemInfo()
  } catch (e) { return { error: String(e && e.message || e).slice(0, 240) } }
}
async function main(argv) {
  const ti = argv.indexOf('--team'), team = ti >= 0 && argv[ti + 1] ? argv[ti + 1] : DEFAULT_TEAM
  const r = await gather(argv[0] || 'system', team)
  // ASCII only (non-ASCII as \uXXXX: still the same JSON): the mod's reader is not safe with multi-byte text
  process.stdout.write(JSON.stringify(r).replace(/[\u0080-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n')
  if (r.error) process.exitCode = 1
}
if (process.argv[1] && (() => { try { return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url) } catch { return false } })()) main(process.argv.slice(2))
