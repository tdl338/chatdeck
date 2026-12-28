// Auto-approval, the parts that touch the world (T167): the on/off switch, the log the person reviews, and the Tier 2 judge.
// The rules themselves are in autoapprove.mjs (pure).
//   chatdeck-data/autoapprove.json   { global: 'on' | 'off', teams: { <id>: 'on' | 'off' }, changed: [{ t, by, what }] }
//     Missing: on for every team (Q25, "all teams on now"). Unreadable or not JSON: OFF (fails closed). Read on every call, never cached.
//     Off turns off Tier 1 and Tier 2 (no approvals at all); it does not turn off the gate's Tier 0 fixes (Q26: a bug fix, no opt-in).
//   chatdeck-data/teams/<id>/auto-approvals.jsonl   one line per verdict, WITH the exact command (2 KB), local only, mode 0600, kept 30 days (Q28)
//   chatdeck-data/approvals.jsonl                   ev 'auto': the class only, as for every other line there
import { changeFile, withLock, writeWhole } from './safefile.mjs'
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, renameSync, openSync, readSync, closeSync, existsSync, chmodSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { commandClass } from './approvals.mjs'
import { judgePrompt, parseJudge, inputText } from './autoapprove.mjs'

export const KEEP_DAYS = 30
export const JUDGE_MODEL = 'claude-haiku-5-5'
export const JUDGE_TIMEOUT_MS = 15000
export const stateFile = (home) => join(home, 'chatdeck-data', 'autoapprove.json')
export const logFile = (home, team) => join(home, 'chatdeck-data', 'teams', team, 'auto-approvals.jsonl')

/** { on, why }: is auto-approval on for this team now? */
export function switchState(home, team) {
  const f = stateFile(home)
  if (!existsSync(f)) return { on: true, why: 'on for all teams (the default)' }
  let j
  try { j = JSON.parse(readFileSync(f, 'utf8')); if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('not an object') } catch { return { on: false, why: 'the switch file cannot be read, so it is off (' + f + ')' } }
  if (j.global === 'off') return { on: false, why: 'off for all teams' }
  const t = j.teams && j.teams[team]
  if (t === 'off') return { on: false, why: 'off for this team' }
  return { on: true, why: t === 'on' ? 'on for this team' : 'on for all teams' }
}
/** Turn it on or off for one team (team) or for all (team null). by: who; a line goes into changed (the last 50). */
export function setSwitch(home, { team = null, on, by = 'unknown', now = Date.now() }) {
  const f = stateFile(home); mkdirSync(dirname(f), { recursive: true })
  return withLock(f + '.lock', () => {
  let j = { global: 'on', teams: {}, changed: [] }
  try { if (existsSync(f)) { const r = JSON.parse(readFileSync(f, 'utf8')); if (r && typeof r === 'object') j = { global: r.global === 'off' ? 'off' : 'on', teams: r.teams || {}, changed: r.changed || [] }; else throw new Error('not an object') } } catch (e) {
    // It counts as off for everyone. Written anew for one team, it would turn the others on.
    if (team) throw new Error('The switch file can\'t be read (' + e.message + '), so auto-approval is off for all teams and stays off. Repair ' + f + ', or write it anew with team autoapprove on --all or off --all')
  }
  if (team) j.teams[team] = on ? 'on' : 'off'
  else { j.global = on ? 'on' : 'off'; if (on) for (const k of Object.keys(j.teams)) if (j.teams[k] === 'off') delete j.teams[k] } // all on: back on everywhere
  j.changed = [...j.changed, { t: new Date(now).toISOString(), by, what: (on ? 'on' : 'off') + ' ' + (team ? 'for ' + team : 'for all teams') }].slice(-50)
  mkdirSync(dirname(f), { recursive: true }); writeWhole(f, JSON.stringify(j, null, 2))
  return j
  })
}

/** A deleted team's own switch goes; what it was. */
export const dropTeamSwitch = (home, team) => existsSync(stateFile(home)) ? changeFile(stateFile(home), {}, (j) => { const was = j.teams && j.teams[team]; if (!was) return null; delete j.teams[team]; return was }) : null

/** Lines older than KEEP_DAYS go: checked on every append from the first line only (cheap), the file rewritten only when it has old lines. */
export function trimLog(file, now = Date.now()) {
  const cut = now - KEEP_DAYS * 86400e3
  let head = ''
  try { const fd = openSync(file, 'r'); const b = Buffer.alloc(200); const n = readSync(fd, b, 0, 200, 0); closeSync(fd); head = b.slice(0, n).toString('utf8') } catch { return 0 }
  const m = /"t":"([^"]+)"/.exec(head)
  if (!m || !(Date.parse(m[1]) < cut)) return 0
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
  const keep = lines.filter((l) => { const x = /"t":"([^"]+)"/.exec(l); return x && Date.parse(x[1]) >= cut })
  writeWhole(file, keep.map((l) => l + '\n').join(''))
  return lines.length - keep.length
}
/** One verdict into the team's log (with the exact input) and approvals.jsonl (the class only). */
export function logVerdict(home, { team, member, tool, ti, d, mode = 'on', via, now = Date.now() }) {
  const t = new Date(now).toISOString()
  const f = logFile(home, team)
  try {
    if (!existsSync(dirname(f))) return // the team was deleted: its folder must not come back
    withLock(f + '.lock', () => { trimLog(f, now)
    const fresh = !existsSync(f)
    appendFileSync(f, JSON.stringify({ t, member, tool, cls: tool === 'Bash' ? commandClass(ti && ti.command) : tool, input: inputText(tool, ti), tier: d.tier, rule: d.rule, reason: d.reason, mode, verdict: d.verdict === 'approve' ? 'approve' : 'person', via }) + '\n', { mode: 0o600 })
    if (fresh) try { chmodSync(f, 0o600) } catch {} })
  } catch {}
  try { appendFileSync(join(home, 'chatdeck-data', 'approvals.jsonl'), JSON.stringify({ t, ev: 'auto', team, member, tool, cls: tool === 'Bash' ? commandClass(ti && ti.command) : tool, verdict: d.verdict === 'approve' ? 'approve' : 'person', tier: d.tier, rule: d.rule }) + '\n') } catch {}
}
/** The team's log lines since a time (ISO or ms), newest last. */
export function readAuto(home, team, since = 0) {
  const s = typeof since === 'number' ? since : Date.parse(since) || 0
  try { return readFileSync(logFile(home, team), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter((x) => x && Date.parse(x.t) >= s) } catch { return [] }
}

/**
 * Tier 2: a fresh, tool-less Claude call (no tools, no MCP, no session saved, the person's user settings only, in the temp folder, none of Chatdeck's
 * or Herdr's variables). Returns { verdict: 'approve' | 'person', reason, ms }. No answer in time, an error or anything unclear: the person.
 * run: injectable for tests (same shape as spawnSync).
 */
export function runJudge(tool, ti, { task, decisions, timeoutMs = JUDGE_TIMEOUT_MS, model = JUDGE_MODEL, run = spawnSync, env = process.env } = {}) {
  const started = Date.now()
  const clean = {}; for (const [k, v] of Object.entries(env)) if (!/^(HC_|HERDR_|CHATDECK_|CLAUDE_CODE_ENTRYPOINT|CLAUDECODE)/.test(k)) clean[k] = v
  clean.CHATDECK_NO_GATE = '1'
  try {
    const r = run('claude', ['-p', '--model', model, '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--setting-sources', 'user', '--disable-slash-commands', '--output-format', 'text'],
      { input: judgePrompt(tool, ti, { task, decisions }), encoding: 'utf8', timeout: timeoutMs, env: clean, cwd: tmpdir(), maxBuffer: 1 << 20 })
    if (!r || r.error || r.status !== 0) return { verdict: 'person', reason: 'the judge did not answer (' + (r && r.error ? r.error.code || r.error.message : 'exit ' + (r && r.status)) + ')', ms: Date.now() - started }
    return { ...parseJudge(r.stdout), ms: Date.now() - started }
  } catch (e) { return { verdict: 'person', reason: 'the judge failed: ' + String(e.message || e).slice(0, 80), ms: Date.now() - started } }
}
