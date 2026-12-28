// D6: `team why`: who changed this, and why. Reads the code-history database (provdb.mjs); never writes.
//   team why <file>[:line[-line]]        the changes behind those lines (the whole file without a line)
//   team why <file>#<Symbol.path>        the changes inside a function, method or class (Chat.render, or Chat for all of it)
//   team why --task T<n> | --session <id> | --request <id>
// Per change: the member, session, model, time, the task and its title, the request in the person's (or teammate's)
// words, the reason (the assistant's words before the call), and the commit, PR and release where known.
// A line is found by its fingerprint first (so it still points at the right change after lines moved above it), then by
// where the change was. Lines with no record fall back to git blame, and the answer says so.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve, isAbsolute, dirname, basename } from 'node:path'
import { spawnSync } from 'node:child_process'
import { HOME, boardOf, readArchive } from './teamkit.mjs'
import * as P from './provdb.mjs'
import { fileKey, realFile } from './provcapture.mjs'
import { fingerprints } from './provsym.mjs'

const git = (cwd, args) => { const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }); return { code: r.status, out: r.stdout || '' } }

/** The database for reading, or null (no history yet: old install, or nothing recorded). */
function readDb() {
  if (!P.available || !existsSync(P.dbPath(HOME))) return null
  try { return P.openDb(HOME, { create: false }) } catch { return null }
}

/** "chat.js:5-9", "chat.js#Chat.render" or "chat.js" -> { file, from, to, symbol } */
export function parseTarget(spec, isFile = () => false) {
  if (isFile(spec)) return { file: spec } // a "#" can be part of the name
  for (let i = spec.indexOf('#'); i > 0; i = spec.indexOf('#', i + 1)) if (isFile(spec.slice(0, i)) && spec.length > i + 1) return { file: spec.slice(0, i), symbol: spec.slice(i + 1) } // a heading may hold a slash
  const lines = /^(.*?):(\d+)(?:-(\d+))?$/.exec(spec), m = lines && isFile(lines[1]) ? null : /^(.*?)#([^\\/]+)$/.exec(spec) // no symbol has a slash: in src/C#/Foo.cs the # is the folder's
  if (m) return { file: m[1], symbol: m[2] }
  if (!lines) return { file: spec }
  const a = +lines[2], b = lines[3] ? +lines[3] : a
  return { file: lines[1], from: Math.min(a, b), to: Math.max(a, b) }
}

const SELECT = `SELECT h.id AS hunk, h.file, h.old_start, h.old_lines, h.new_start, h.new_lines, h.old_text, h.new_text,
    t.id AS call, t.tool, t.command, t.at, t.task, t.session, t.request AS request_id,
    s.team, s.member, s.model, s.branch, s.worktree,
    r.text AS request_text, r.origin AS request_origin, r.sender AS request_sender, r.ask AS request_ask,
    rs.text AS reason
  FROM hunks h JOIN tool_calls t ON t.id = h.tool_call
  LEFT JOIN sessions s ON s.id = t.session
  LEFT JOIN requests r ON r.id = t.request
  LEFT JOIN reasons rs ON rs.tool_call = t.id`

function titleOf(team, task) {
  if (!team || !task) return null
  try { const x = boardOf(team).tasks.find((y) => y.id === task); return x ? x.title : null } catch { return null }
}

/** Raw rows -> change records, with symbols, commits and releases. Newest first. */
function records(db, rows) {
  const out = []
  for (const r of rows) {
    const syms = P.all(db, 'SELECT path, kind FROM symbols WHERE hunk = ?', r.hunk).map((x) => x.path.replace(/^.*? › /, ''))
    const commits = P.all(db, 'SELECT c.sha, c.branch FROM hunk_commits hc JOIN commits c ON c.sha = hc.commit_sha WHERE hc.hunk = ?', r.hunk).map((x) => ({ ...x }))
    const shas = commits.map((c) => c.sha), qs = shas.map(() => '?').join(',')
    // a release holds the commit (the release branch) or is the squash commit that carries the same lines; an install held the commit
    let releases = [], installs = [] // an older database has no installs yet
    try { if (shas.length) releases = P.all(db, 'SELECT DISTINCT r.version, r.pr, r.squash_sha FROM releases r WHERE r.squash_sha IN (' + qs + ') OR r.version IN (SELECT ref FROM stage_commits WHERE kind = \'release\' AND commit_sha IN (' + qs + '))', ...shas, ...shas).map((x) => ({ ...x })); if (shas.length) installs = P.all(db, 'SELECT DISTINCT i.id, i.branch, i.commit_sha, i.at FROM installs i WHERE CAST(i.id AS TEXT) IN (SELECT ref FROM stage_commits WHERE kind = \'install\' AND commit_sha IN (' + qs + '))', ...shas).map((x) => ({ ...x })) } catch {}
    out.push({
      hunk: r.hunk, call: r.call, file: r.file, lines: r.new_start == null ? null : [r.new_start, r.new_start + Math.max(r.new_lines, 1) - 1], symbols: syms,
      tool: r.tool, command: r.command, at: r.at, session: r.session, member: r.member, model: r.model, branch: r.branch, team: r.team,
      task: r.task, title: titleOf(r.team, r.task),
      request: r.request_id ? { id: r.request_id, origin: r.request_origin, sender: r.request_sender, ask: r.request_ask, text: r.request_text } : null,
      reason: r.reason || null, commits, installs, releases, old_text: r.old_text, new_text: r.new_text,
    })
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.hunk - a.hunk))
}

/** The file as the database keys it (its path in the worktree), and where it is on disk. */
function keyOf(spec, cwd) {
  const abs = isAbsolute(spec) ? spec : resolve(cwd, spec)
  const dir = existsSync(abs) ? dirname(abs) : dirname(dirname(abs)) // the file may be gone: its folder is enough, or its parent
  const top = git(existsSync(dir) ? dir : cwd, ['rev-parse', '--show-toplevel'])
  const root = top.code === 0 ? top.out.trim() : null
  // A path that is already relative to the worktree and not found from here is taken as the key.
  if (!existsSync(abs) && !isAbsolute(spec)) return { key: spec.replace(/^\.\//, ''), abs, root }
  return { key: fileKey(root, abs), abs, root }
}

/** git blame as a fallback: [{ line, sha, author, date, summary }] */
function blame(abs, root, from, to) {
  if (!root || !existsSync(abs)) return []
  const args = ['blame', '--porcelain', ...(from ? ['-L', from + ',' + to] : []), '--', abs]
  const r = git(root, args)
  if (r.code !== 0) return []
  const out = [], seen = new Map()
  let cur = null
  for (const l of r.out.split('\n')) {
    const h = /^([0-9a-f]{40}) \d+ (\d+)/.exec(l)
    if (h) { cur = seen.get(h[1]) || { sha: h[1] }; seen.set(h[1], cur); cur = { ...cur, line: +h[2] }; out.push(cur); continue }
    if (!cur) continue
    const base = seen.get(cur.sha)
    if (l.startsWith('author ')) base.author = l.slice(7)
    else if (l.startsWith('author-time ')) base.date = new Date(+l.slice(12) * 1000).toISOString()
    else if (l.startsWith('summary ')) base.summary = l.slice(8)
  }
  return out.map((x) => ({ ...x, ...seen.get(x.sha), line: x.line }))
}

/** The changes behind a file, a line range or a symbol. */
export function whyFile(spec, cwd = process.cwd(), limit = 20) {
  const db = readDb()
  const t = parseTarget(spec, (f) => { try { return statSync(resolve(cwd, f)).isFile() } catch { return false } })
  const { key, abs, root } = keyOf(t.file, cwd)
  const res = whyIn(db, t, spec, key, abs, root, limit)
  // A name that is nowhere: neither on disk nor in the history. Not the same as a file nobody has changed.
  if (!res.changes.length && !res.blame.length && !existsSync(abs)) { res.missing = true; res.note = 'No ' + (/[\\/.]/.test(t.file) ? '' : 'member or ') + 'file named ' + t.file + ' here' + (db ? ', and none in the code history.' : '.') }
  return res
}
function whyIn(db, t, spec, key, abs, root, limit) {
  const res = { kind: t.symbol ? 'symbol' : t.from ? 'lines' : 'file', target: spec, file: key, changes: [], blame: [], note: null }
  if (db && t.symbol) {
    const base = basename(key), p = base + ' › ' + t.symbol
    const rows = P.all(db, SELECT + ' WHERE h.file = ? AND h.id IN (SELECT hunk FROM symbols WHERE path = ? OR path LIKE ?) ORDER BY t.at DESC LIMIT ?', key, p, p + '.%', limit)
    res.changes = records(db, rows)
    if (!res.changes.length) res.note = 'No recorded change inside ' + t.symbol + ' in ' + key + '.'
    return res
  }
  if (db && !t.from) {
    res.changes = records(db, P.all(db, SELECT + ' WHERE h.file = ? ORDER BY t.at DESC, h.id DESC LIMIT ?', key, limit))
    if (!res.changes.length) {
      // Nothing recorded for this file: who last touched it, by git blame (one row per commit, newest first).
      const per = new Map()
      for (const b of blame(abs, root, 0, 0)) { const x = per.get(b.sha) || { ...b, lines: 0 }; x.lines++; per.set(b.sha, x) }
      res.blame = [...per.values()].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 8)
      res.note = 'No change to ' + key + ' in the code history' + (res.blame.length ? ': git blame instead.' : ' (and git blame has nothing: not tracked?).')
    }
    return res
  }
  if (!t.from) { res.note = 'No code history yet (nothing recorded on this install).'; return res }

  // Lines: by fingerprint of the line as it is now, else by where the change was.
  let current = null
  try { current = existsSync(abs) ? readFileSync(abs, 'utf8').split('\n') : null } catch {}
  const wanted = []
  for (let n = t.from; n <= t.to; n++) wanted.push(n)
  const found = new Map() // hunk id -> how it was found
  const unmatched = []
  if (db) {
    const fps = current ? fingerprints(current.map((x) => ({ text: x, added: true })), 1) : []
    for (const n of wanted) {
      const fp = fps.find((f) => f.line === n)
      let hit = null
      if (fp) {
        const q = (col, v) => P.all(db, 'SELECT l.hunk FROM line_fps l JOIN hunks h ON h.id = l.hunk JOIN tool_calls t ON t.id = h.tool_call WHERE l.' + col + ' = ? AND h.file = ? ORDER BY t.at DESC LIMIT 1', v, key)
        hit = q('fp', fp.fp)[0] || q('lfp', fp.lfp)[0] || null
        if (hit) found.set(hit.hunk, found.get(hit.hunk) || 'the line itself')
      }
      if (!hit) {
        const pos = P.all(db, 'SELECT h.id FROM hunks h JOIN tool_calls t ON t.id = h.tool_call WHERE h.file = ? AND h.new_start IS NOT NULL AND h.new_start <= ? AND h.new_start + max(h.new_lines, 1) - 1 >= ? ORDER BY t.at DESC LIMIT 1', key, n, n)[0]
        if (pos) found.set(pos.id, found.get(pos.id) || 'its position when it was changed (the lines may have moved since)')
        else unmatched.push(n)
      }
    }
  } else unmatched.push(...wanted)
  if (found.size) {
    const ids = [...found.keys()]
    res.changes = records(db, P.all(db, SELECT + ' WHERE h.id IN (' + ids.map(() => '?').join(',') + ')', ...ids)).slice(0, limit).map((c) => ({ ...c, matched: found.get(c.hunk) }))
  }
  if (unmatched.length) {
    res.blame = blame(abs, root, Math.min(...unmatched), Math.max(...unmatched)).filter((b) => unmatched.includes(b.line))
    res.unrecorded = unmatched
    res.note = (res.changes.length ? 'Lines ' + rangeText(unmatched) + ' have no record in the code history: ' : 'No record in the code history for these lines: ') + (res.blame.length ? 'git blame instead.' : 'and git blame has nothing (file not tracked?).')
  }
  return res
}
const rangeText = (ns) => { const s = [...ns].sort((a, b) => a - b), out = []; let a = s[0], p = s[0]; for (const n of [...s.slice(1), Infinity]) { if (n !== p + 1) { out.push(a === p ? '' + a : a + '-' + p); a = n } p = n } return out.join(', ') }

/** The changes of a task, a session or a request (a request id, or the board's ask id). */
export function whyBy(kind, id, { team = null, limit = 50 } = {}) {
  const db = readDb()
  const res = { kind, target: id, changes: [], note: null }
  if (!db) { res.note = 'No code history yet (nothing recorded on this install).'; return res }
  // A person's request on the board (A3): the work of the tasks filed for it. The history itself knows only the chat message (<session>#<n>).
  const forAsk = kind === 'request' && team && /^a\d+$/i.test(id) ? [...boardOf(team).tasks, ...readArchive(team)].filter((t) => String(t.request || '').toUpperCase() === id.toUpperCase()).map((t) => t.id) : []
  const where = kind === 'task' ? 't.task = ?' + (team ? ' AND s.team = ?' : '') : kind === 'session' ? 't.session = ?' : '(t.request = ? OR r.ask = ?' + (forAsk.length ? ' OR (s.team = ? AND t.task IN (' + forAsk.map(() => '?').join(',') + '))' : '') + ')'
  const args = kind === 'task' ? (team ? [id.toUpperCase(), team] : [id.toUpperCase()]) : kind === 'session' ? [id] : [id, id, ...(forAsk.length ? [team, ...forAsk] : [])]
  res.changes = records(db, P.all(db, SELECT + ' WHERE ' + where + ' ORDER BY t.at DESC, h.id DESC LIMIT ?', ...args, limit))
  if (!res.changes.length) res.note = 'Nothing recorded for ' + kind + ' ' + id + '.'
  return res
}

/** What each task changed, for Coordination: { T5: [{ what: "Chat.render", file, reason }] }, a handful per task. */
export function whatTasksChanged(tasks, { team = null, per = 6 } = {}) {
  const db = readDb(), out = {}
  if (!db) return out
  for (const id of tasks) {
    const rows = P.all(db, SELECT + ' WHERE t.task = ?' + (team ? ' AND s.team = ?' : '') + ' ORDER BY t.at DESC, h.id DESC LIMIT 60', ...(team ? [id, team] : [id]))
    const seen = new Set(), list = []
    for (const c of records(db, rows)) {
      const what = c.symbols.length ? c.symbols.join(', ') : c.file
      if (seen.has(what + c.file)) continue
      seen.add(what + c.file)
      list.push({ what, file: c.file, reason: c.reason ? c.reason.replace(/\s+/g, ' ').slice(0, 140) : null })
      if (list.length >= per) break
    }
    if (list.length) out[id] = list
  }
  return out
}

const clip1 = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }
/** The answer as text. */
export function format(res) {
  const L = []
  const loc = (c) => c.file + (c.lines ? ':' + (c.lines[0] === c.lines[1] ? c.lines[0] : c.lines[0] + '-' + c.lines[1]) : '')
  if (res.kind === 'symbol') L.push('Why ' + res.target + (res.changes.length ? ' (' + res.changes.length + ' change' + (res.changes.length > 1 ? 's' : '') + ', newest first)' : ''))
  for (const c of res.changes) {
    L.push('')
    L.push(loc(c) + (c.symbols.length ? '  in ' + c.symbols.join(', ') : '') + '  ' + (c.tool === 'shell' ? 'shell command' : c.tool) + '  ' + (c.at || '').replace('T', ' ').replace(/\.\d+Z$/, 'Z'))
    L.push('  by ' + (c.member || '?') + ' · session ' + (c.session || '?') + (c.model ? ' · ' + c.model : '') + (c.branch ? ' · branch ' + c.branch : ''))
    if (c.task) L.push('  task ' + c.task + (c.title ? ' "' + c.title + '"' : ''))
    if (c.request) L.push('  request (' + c.request.origin + (c.request.sender ? ' ' + c.request.sender : '') + (c.request.ask ? ', ask ' + c.request.ask : '') + ', ' + c.request.id + '): ' + c.request.text.replace(/\n+/g, '\n    '))
    if (c.command) L.push('  command: ' + clip1(c.command, 300))
    L.push('  why: ' + (c.reason ? c.reason.replace(/\n+/g, '\n       ') : '(no reason recorded)'))
    if (c.commits.length) L.push('  commit ' + c.commits.map((x) => x.sha.slice(0, 8) + (x.branch ? ' on ' + x.branch : '')).join(', ') + (c.installs && c.installs.length ? ' · installed ' + c.installs.map((i) => (i.branch || '?') + ' ' + String(i.at || '').slice(0, 10)).join(', ') : '') + (c.releases.length ? ' · ' + c.releases.map((r) => (r.pr ? 'PR ' + r.pr + ' · ' : '') + 'release ' + r.version).join(', ') : ''))
    if (c.matched) L.push('  found by: ' + c.matched)
  }
  if (res.blame && res.blame.length) {
    L.push('', 'git blame (not the code history):')
    for (const b of res.blame) L.push('  ' + res.file + (b.lines ? '  (' + b.lines + ' lines)' : ':' + b.line) + '  ' + b.sha.slice(0, 8) + '  ' + (b.author || '?') + '  ' + (b.date || '').slice(0, 10) + '  ' + (b.summary || ''))
  }
  if (res.note) L.push('', res.note)
  return L.join('\n').trim() + '\n'
}

/** `team why ...`: argv without the command. Returns { code, text, data }. */
export function runWhy(argv, { cwd = process.cwd(), team = null } = {}) {
  const a = [...argv]
  const take = (k) => { const i = a.indexOf(k); if (i < 0) return undefined; const v = a[i + 1]; a.splice(i, 2); return v }
  const has = (k) => { const i = a.indexOf(k); if (i < 0) return false; a.splice(i, 1); return true }
  const json = has('--json')
  const limit = Number(take('--limit')) || undefined
  const by = [['task', take('--task')], ['session', take('--session')], ['request', take('--request')]].filter((x) => x[1])
  const bad = a.find((x) => x.startsWith('--'))
  if (bad) return { code: 1, text: 'team why: unknown flag ' + bad + '\n' + USAGE, data: null }
  let res
  if (by.length > 1 || (by.length && a.length)) return { code: 1, text: 'team why: one of a file, --task, --session or --request\n' + USAGE, data: null }
  if (by.length) res = whyBy(by[0][0], by[0][1], { team: by[0][0] === 'session' ? null : team, ...(limit ? { limit } : {}) })
  else if (a.length === 1) res = whyFile(a[0], cwd, limit)
  else return { code: 1, text: 'team why needs a file or one of --task, --session, --request\n' + USAGE, data: null }
  if (res.missing && !json) return { code: 1, text: res.note + '\n', data: res }
  return { code: 0, text: json ? JSON.stringify(res, null, 1) + '\n' : format(res), data: res }
}
export const USAGE = 'Usage: team why <file>[:line[-line]] | <file>#<Symbol.path> | --task T<n> | --session <id> | --request <id>   [--json] [--limit n]\n'
