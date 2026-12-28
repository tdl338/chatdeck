// A team's log.jsonl and its archive. Entries older than a cutoff move to log-archive-<yyyymm>.jsonl so the log (reread whole by most commands) stays small.
// - Appends and the trim share a lock (log.lock in the team folder), so an entry appended while the trim runs always lands in the log.
// - Kept in the log whatever their age, so the readers that look for "the latest" still find it: per member the last two start/resume entries and the
//   last stop, and the entry with the highest task number.
// - Readers that need history (stats, digest --since, team log --all) use readLogSince/readLogAll, which add the archive files when the window reaches back past the log.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, renameSync, rmSync, openSync, closeSync, readSync, fstatSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const sleep = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } catch {} }
const LOCK_STALE_MS = 15000, LOCK_WAIT_MS = 5000
/** Runs fn with the team's log lock held. A lock older than 15 s is a dead holder's and is taken over; after 5 s of waiting fn runs anyway (an append is never refused). make: false when a folder that is gone must stay gone. */
export function withLogLock(dir, fn, { make = true } = {}) {
  if (make) mkdirSync(dir, { recursive: true })
  const lock = join(dir, 'log.lock'), t0 = Date.now()
  let held = false
  for (;;) {
    try { closeSync(openSync(lock, 'wx')); held = true; break } catch (e) {
      if (e.code !== 'EEXIST') break
      try { if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) { rmSync(lock, { force: true }); continue } } catch {}
      if (Date.now() - t0 > LOCK_WAIT_MS) break
      sleep(5)
    }
  }
  try { return fn() } finally { if (held) rmSync(lock, { force: true }) }
}
// A team that was deleted has no log any more: the entry is dropped, and the folder does not come back.
export function appendLogLine(dir, entry) {
  if (!existsSync(dir)) return
  try { withLogLock(dir, () => { const f = join(dir, 'log.jsonl'); appendFileSync(f, (cutShort(f) ? '\n' : '') + JSON.stringify(entry) + '\n') }, { make: false }) } catch (e) { if (existsSync(dir)) throw e }
}
/**
 * Drops the lines older than days from a file that only grows (one JSON entry per line, its time in t or at), once it is over minBytes. A line without a time stays, a damaged one goes.
 * Other programs append without a lock: what they added while this ran is taken along. Returns how many lines went.
 */
export function trimOld(file, { days, minBytes = 1024 * 1024, nowMs = Date.now() }) {
  let size; try { size = statSync(file).size } catch { return 0 }
  if (size < minBytes) return 0
  const buf = readFileSync(file), end = buf.lastIndexOf(10) + 1, cut = nowMs - days * 24 * 3600 * 1000
  const lines = buf.subarray(0, end).toString('utf8').split('\n').filter(Boolean)
  const kept = lines.filter((l) => { try { const e = JSON.parse(l); return !(Date.parse(e.t || e.at) < cut) } catch { return false } })
  if (kept.length === lines.length) return 0
  const tmp = file + '.' + process.pid + '.tmp', mode = statSync(file).mode & 0o777
  writeFileSync(tmp, kept.length ? kept.join('\n') + '\n' : '', { mode })
  appendFileSync(tmp, readFileSync(file).subarray(end)); renameSync(tmp, file)
  return lines.length - kept.length
}
// The last line was never finished (a power loss, a full disk): the next entry starts on a line of its own, so only that one is lost.
function cutShort(f) {
  let fd; try { fd = openSync(f, 'r') } catch { return false }
  try { const n = fstatSync(fd).size, b = Buffer.alloc(1); return n > 0 && readSync(fd, b, 0, 1, n - 1) === 1 && b[0] !== 10 } catch { return false } finally { closeSync(fd) }
}

const parse = (text) => text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
const readFile = (f) => { try { return readFileSync(f, 'utf8') } catch { return '' } }
export const archiveFiles = (dir) => { try { return readdirSync(dir).filter((f) => /^log-archive-\d{6}\.jsonl$/.test(f)).sort() } catch { return [] } }
/** Entries from `since` (an ISO time) on: the log, plus the archive months that can hold entries that old, only when the log itself starts after `since`. */
export function readLogSince(dir, since) {
  const cur = parse(readFile(join(dir, 'log.jsonl')))
  if (!since) return cur
  // log-trim.json says up to when entries were moved out: a window that starts after that is all in the log (the pinned old entries do not count).
  let cutoff = ''; try { cutoff = JSON.parse(readFileSync(join(dir, 'log-trim.json'), 'utf8')).cutoff || '' } catch {}
  if (!cutoff || since >= cutoff) return cur
  const month = since.slice(0, 4) + since.slice(5, 7), out = []
  for (const f of archiveFiles(dir)) if (f.slice(12, 18) >= month) out.push(...parse(readFile(join(dir, f))).filter((e) => !e.t || e.t >= since))
  const seen = new Set(out.map((e) => JSON.stringify(e)))   // the pinned entries are in both places
  const merged = out.concat(cur.filter((e) => !seen.has(JSON.stringify(e))))
  return merged.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0))
}
export const readLogAll = (dir) => readLogSince(dir, '0000-01-01T00:00:00Z')

export const LOG_TRIM_MIN_BYTES = 200 * 1024
/** Moves entries older than `days` (and not among the last `keep`, not pinned) to the monthly archives. At most once a day (log-trim.json) and only for a log over 200 KB, else nothing is read. */
export function archiveLog(dir, { days = 30, keep = 2000, force = false, nowMs = Date.now() } = {}) {
  const file = join(dir, 'log.jsonl'), mark = join(dir, 'log-trim.json')
  let size; try { size = statSync(file).size } catch { return { skipped: 'no log' } }
  if (!force) {
    if (size < LOG_TRIM_MIN_BYTES) return { skipped: 'small' }
    try { const m = JSON.parse(readFileSync(mark, 'utf8')); if (nowMs - m.at < 24 * 3600 * 1000) return { skipped: 'done today' } } catch {}
  }
  return withLogLock(dir, () => {
    if (!existsSync(file)) return { skipped: 'no log' }
    const text = readFileSync(file, 'utf8'), end = text.lastIndexOf('\n') + 1, rest = text.slice(end) // a half-written last line stays as it is
    const items = text.slice(0, end).split('\n').filter(Boolean).map((l) => { try { return { l, e: JSON.parse(l) } } catch { return { l, e: null } } })
    const cut = new Date(nowMs - days * 24 * 3600 * 1000).toISOString(), pin = new Set(), starts = new Map(), stops = new Map()
    let top = -1, topN = -1
    items.forEach((x, i) => {
      const e = x.e; if (!e) return
      if ((e.kind === 'start' || e.kind === 'resume') && e.to) { const a = starts.get(e.to) || []; a.push(i); starts.set(e.to, a) }
      if (e.kind === 'stop' && e.to) stops.set(e.to, i)
      if (typeof e.task === 'string') { const n = parseInt(e.task.replace(/\D/g, ''), 10); if (n >= topN) { topN = n; top = i } }
    })
    for (const a of starts.values()) for (const i of a.slice(-2)) pin.add(i)
    for (const i of stops.values()) pin.add(i)
    if (top >= 0) pin.add(top)
    const recent = Math.max(0, items.length - keep), kept = [], moved = new Map()
    items.forEach((x, i) => { if (i >= recent || pin.has(i) || !x.e || !x.e.t || x.e.t >= cut) kept.push(x.l); else { const k = x.e.t.slice(0, 4) + x.e.t.slice(5, 7); (moved.get(k) || moved.set(k, []).get(k)).push(x.l) } })
    const n = items.length - kept.length
    if (n > 0) {
      for (const [k, ls] of moved) appendFileSync(join(dir, 'log-archive-' + k + '.jsonl'), ls.join('\n') + '\n') // archive first: a crash loses nothing
      const tmp = file + '.tmp'; writeFileSync(tmp, kept.join('\n') + '\n' + rest); renameSync(tmp, file)
    }
    const m = join(dir, 'log-trim.json'); writeFileSync(m, JSON.stringify({ at: nowMs, moved: n, cutoff: cut }))
    return { moved: n, kept: kept.length }
  }, { make: false })
}
