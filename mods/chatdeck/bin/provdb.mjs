// The code-history database (D1): chatdeck-data/provenance.db, "who changed what, and why".
// Every node:sqlite call in Chatdeck is in this file, so an API change in Node touches one place. Only the helper
// process writes (bin/provcapture.mjs, in its prov worker); `team why` and the UI only read.
// Ids and relations; free text only for the person's words and the agent's own words (reasons).
// Created on first use, so an install without it keeps working. Versioned: MIGRATIONS is append-only, user_version
// says how many ran.
import { mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { HOME } from './teamkit.mjs'

// node:sqlite prints an ExperimentalWarning when it is first loaded: dropped, only that one.
const emit = process.emitWarning
process.emitWarning = function (w, ...rest) { if (/SQLite/i.test(String((w && w.message) || w))) return; return emit.call(process, w, ...rest) }
let sqlite
try { sqlite = await import('node:sqlite') } catch { sqlite = null } finally { process.emitWarning = emit }

export const available = Boolean(sqlite && sqlite.DatabaseSync)
export const dbPath = (home = HOME) => join(home, 'chatdeck-data', 'provenance.db')

export const MIGRATIONS = [
  `
  CREATE TABLE requests (
    id TEXT PRIMARY KEY,             -- <session>#<n>
    session TEXT NOT NULL, at TEXT NOT NULL, text TEXT NOT NULL,
    origin TEXT NOT NULL CHECK (origin IN ('person','lead','watchdog','member')),
    sender TEXT,                     -- the member a team message came from
    ask TEXT                         -- the board's A<n> (task-tracking A4), when known
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY, team TEXT, member TEXT, model TEXT, effort TEXT,
    worktree TEXT, branch TEXT, transcript TEXT, started TEXT,
    scanned INTEGER NOT NULL DEFAULT 0,  -- how far into the transcript the requests were read (bytes)
    baseline TEXT                        -- git tree of the worktree after the last event (what a shell command is compared to)
  );
  CREATE TABLE tool_calls (
    id TEXT PRIMARY KEY,             -- the tool_use id
    session TEXT NOT NULL, request TEXT, task TEXT, at TEXT NOT NULL, tool TEXT NOT NULL, command TEXT
  );
  CREATE TABLE hunks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tool_call TEXT NOT NULL, file TEXT NOT NULL,
    old_start INTEGER, old_lines INTEGER, new_start INTEGER, new_lines INTEGER,
    old_text TEXT, new_text TEXT,
    fingerprint TEXT                 -- of the whole hunk's added lines
  );
  CREATE TABLE symbols (hunk INTEGER NOT NULL, path TEXT NOT NULL, kind TEXT);
  CREATE TABLE line_fps (            -- one per added line that is not trivial: survives rebase, cherry-pick, squash
    hunk INTEGER NOT NULL, line INTEGER NOT NULL,
    fp TEXT NOT NULL,                -- the line with its neighbours
    lfp TEXT NOT NULL                -- the line alone (for lines whose neighbours changed)
  );
  CREATE TABLE reasons (tool_call TEXT PRIMARY KEY, text TEXT NOT NULL);
  CREATE TABLE commits (sha TEXT PRIMARY KEY, branch TEXT, at TEXT);
  CREATE TABLE hunk_commits (hunk INTEGER NOT NULL, commit_sha TEXT NOT NULL, PRIMARY KEY (hunk, commit_sha));
  CREATE TABLE releases (version TEXT PRIMARY KEY, pr TEXT, squash_sha TEXT, at TEXT);
  CREATE INDEX hunks_file ON hunks(file);
  CREATE INDEX hunks_call ON hunks(tool_call);
  CREATE INDEX symbols_path ON symbols(path);
  CREATE INDEX symbols_hunk ON symbols(hunk);
  CREATE INDEX line_fps_fp ON line_fps(fp);
  CREATE INDEX line_fps_lfp ON line_fps(lfp);
  CREATE INDEX line_fps_hunk ON line_fps(hunk);
  CREATE INDEX tool_calls_task ON tool_calls(task);
  CREATE INDEX tool_calls_session ON tool_calls(session);
  CREATE INDEX tool_calls_request ON tool_calls(request);
  CREATE INDEX requests_session ON requests(session);
  `,
  // D5: what install-dev put in, and which commits each install and each release held.
  `
  CREATE TABLE installs (id INTEGER PRIMARY KEY, commit_sha TEXT NOT NULL, branch TEXT, base TEXT, at TEXT, backup TEXT);
  CREATE TABLE stage_commits (kind TEXT NOT NULL, ref TEXT NOT NULL, commit_sha TEXT NOT NULL, PRIMARY KEY (kind, ref, commit_sha));
  CREATE INDEX stage_commits_sha ON stage_commits(commit_sha);
  `,
]

const open = new Map()

/** The database at <home>/chatdeck-data/provenance.db (created and migrated on first use), or null where node:sqlite isn't there. */
export function openDb(home = HOME, { create = true } = {}) {
  if (!available) return null
  const path = dbPath(home)
  if (open.has(path)) return open.get(path)
  if (create) mkdirSync(dirname(path), { recursive: true })
  const db = new sqlite.DatabaseSync(path, create ? {} : { readOnly: true })
  if (create) {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;')
    migrate(db)
  } else db.exec('PRAGMA busy_timeout = 5000;')
  open.set(path, db)
  return db
}
export function closeDb(home = HOME) {
  const path = dbPath(home)
  const db = open.get(path)
  if (db) { try { db.close() } catch {} open.delete(path) }
}

export function migrate(db) {
  const v = db.prepare('PRAGMA user_version').get().user_version
  for (let i = v; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN IMMEDIATE')
    try {
      // Another process may have migrated while we waited for the lock.
      if (db.prepare('PRAGMA user_version').get().user_version > i) { db.exec('COMMIT'); continue }
      db.exec(MIGRATIONS[i]); db.exec('PRAGMA user_version = ' + (i + 1)); db.exec('COMMIT')
    } catch (e) { try { db.exec('ROLLBACK') } catch {} throw e }
  }
}
export const schemaVersion = (db) => db.prepare('PRAGMA user_version').get().user_version

export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try { const r = fn(); db.exec('COMMIT'); return r } catch (e) { try { db.exec('ROLLBACK') } catch {} throw e }
}
export const all = (db, sql, ...params) => db.prepare(sql).all(...params)
export const get = (db, sql, ...params) => db.prepare(sql).get(...params)
const run = (db, sql, ...params) => db.prepare(sql).run(...params)
const n = (x) => (x == null ? null : x)

// ---- Writers (the helper only) ------------------------------------------------------------------------------------

export function upsertSession(db, s) {
  run(db, `INSERT INTO sessions (id, team, member, model, effort, worktree, branch, transcript, started) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET team = coalesce(excluded.team, team), member = coalesce(excluded.member, member), model = coalesce(excluded.model, model),
      effort = coalesce(excluded.effort, effort), worktree = coalesce(excluded.worktree, worktree), branch = coalesce(excluded.branch, branch),
      transcript = coalesce(excluded.transcript, transcript), started = coalesce(started, excluded.started)`,
  s.id, n(s.team), n(s.member), n(s.model), n(s.effort), n(s.worktree), n(s.branch), n(s.transcript), n(s.started))
}

/** Adds a request; returns its id (<session>#<n>). */
export function addRequest(db, r) {
  const k = get(db, 'SELECT count(*) AS c FROM requests WHERE session = ?', r.session).c + 1
  const id = r.session + '#' + k
  run(db, 'INSERT INTO requests (id, session, at, text, origin, sender, ask) VALUES (?,?,?,?,?,?,?)', id, r.session, r.at, r.text, r.origin, n(r.sender), n(r.ask))
  return id
}
export const setBaseline = (db, session, tree, scanned) => run(db, 'UPDATE sessions SET baseline = coalesce(?, baseline), scanned = coalesce(?, scanned) WHERE id = ?', n(tree), n(scanned), session)
export const lastRequest = (db, session) => (get(db, 'SELECT id FROM requests WHERE session = ? ORDER BY rowid DESC LIMIT 1', session) || {}).id || null
/** The latest request of a session made by the person (what a team message's work ultimately traces to). */
export const lastPersonRequest = (db, session) => (get(db, "SELECT id FROM requests WHERE session = ? AND origin = 'person' ORDER BY rowid DESC LIMIT 1", session) || {}).id || null

export function addToolCall(db, c) {
  run(db, 'INSERT OR IGNORE INTO tool_calls (id, session, request, task, at, tool, command) VALUES (?,?,?,?,?,?,?)', c.id, c.session, n(c.request), n(c.task), c.at, c.tool, n(c.command))
}

/** One hunk with its symbols ([{path, kind}]) and line fingerprints ([{line, fp}]); returns the hunk id. */
export function addHunk(db, h) {
  const r = run(db, 'INSERT INTO hunks (tool_call, file, old_start, old_lines, new_start, new_lines, old_text, new_text, fingerprint) VALUES (?,?,?,?,?,?,?,?,?)',
    h.tool_call, h.file, n(h.old_start), n(h.old_lines), n(h.new_start), n(h.new_lines), n(h.old_text), n(h.new_text), n(h.fingerprint))
  const id = Number(r.lastInsertRowid)
  for (const s of h.symbols || []) run(db, 'INSERT INTO symbols (hunk, path, kind) VALUES (?,?,?)', id, s.path, n(s.kind))
  for (const f of h.fps || []) run(db, 'INSERT INTO line_fps (hunk, line, fp, lfp) VALUES (?,?,?,?)', id, f.line, f.fp, f.lfp)
  return id
}
export function addReason(db, toolCall, text) {
  run(db, 'INSERT INTO reasons (tool_call, text) VALUES (?,?) ON CONFLICT(tool_call) DO UPDATE SET text = excluded.text', toolCall, text)
}
export const hasReason = (db, toolCall) => Boolean(get(db, 'SELECT 1 AS x FROM reasons WHERE tool_call = ?', toolCall))
export function addCommit(db, c) { run(db, 'INSERT OR IGNORE INTO commits (sha, branch, at) VALUES (?,?,?)', c.sha, n(c.branch), n(c.at)) }
export function linkHunkCommit(db, hunk, sha) { run(db, 'INSERT OR IGNORE INTO hunk_commits (hunk, commit_sha) VALUES (?,?)', hunk, sha) }
export function addInstall(db, i) { return Number(run(db, 'INSERT INTO installs (commit_sha, branch, base, at, backup) VALUES (?,?,?,?,?)', i.commit, n(i.branch), n(i.base), n(i.at), n(i.backup)).lastInsertRowid) }
export function addStageCommit(db, kind, ref, sha) { run(db, 'INSERT OR IGNORE INTO stage_commits (kind, ref, commit_sha) VALUES (?,?,?)', kind, String(ref), sha) }
export function addRelease(db, r) { run(db, 'INSERT OR REPLACE INTO releases (version, pr, squash_sha, at) VALUES (?,?,?,?)', r.version, n(r.pr), n(r.squash_sha), n(r.at)) }
