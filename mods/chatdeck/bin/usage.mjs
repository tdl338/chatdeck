// What Claude Code used on this computer, read from its own conversation files: which files there are, how a message is counted, and a total that keeps up while work goes on. Reports (bin/report.mjs) and the phone page
// (bin/phonedata.mjs) count the same way. It only reads, and keeps numbers and ids, no text.
import { createReadStream, readdirSync, statSync } from 'node:fs'
import { join, basename } from 'node:path'
import { homedir } from 'node:os'

const ls = (d) => { try { return readdirSync(d, { withFileTypes: true }) } catch { return [] } }
/** Every conversation file, the ones of helpers inside a conversation included. */
export function transcripts(env = process.env) {
  const out = [], walk = (d, deep) => { for (const e of ls(d)) { const p = join(d, e.name); if (e.isDirectory()) { if (deep < 6) walk(p, deep + 1) } else if (e.name.endsWith('.jsonl')) out.push(p) } }
  walk(join(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects'), 0); return out
}
/** Counts a line of a conversation file. by: Map of message id -> [id, time, model, input, output, cache read, cache write 5m, cache write 1h]. Claude Code writes a message on several lines with the same id; it counts once. Gives how many tokens it added. */
export function addUse(by, j) {
  const u = j.type === 'assistant' ? j.message?.usage : null, id = j.message?.id, t = Date.parse(j.timestamp); if (!u || !id || !t || j.message.model === '<synthetic>') return 0
  const c = u.cache_creation || {}, h = c.ephemeral_1h_input_tokens || 0, n = [u.input_tokens || 0, u.output_tokens || 0, u.cache_read_input_tokens || 0, c.ephemeral_5m_input_tokens ?? Math.max(0, (u.cache_creation_input_tokens || 0) - h), h]
  const r = by.get(id), was = r ? tokensOf(r) : 0, now = r ?? [id, t, j.message.model || '', ...n]; if (r) n.forEach((x, i) => { r[i + 3] = Math.max(r[i + 3], x) }); else by.set(id, now)
  return tokensOf(now) - was
}
/** All tokens of a message, the conversation that was read again included. */
export const tokensOf = (r) => r[3] + r[4] + r[5] + r[6] + r[7]
/** Whether a line says that the conversation was compacted. */
export const isCompaction = (j) => j.type === 'system' && /compact/i.test(j.subtype || '')

/** The conversation a file belongs to: a helper inside one has its file in that conversation's folder. */
const sessionOf = (p) => { const l = p.split(/[\\/]/), i = l.lastIndexOf('projects'); return basename(l[i + 2] ?? p, '.jsonl') }

const GAP = 15000, DAY = 86400000, KEEP = 8 * DAY
/** A total that keeps up: every file is read once, then only what was added to it.
 *  look(): brings it up to date, at most every few seconds. Nothing is read while nobody asks. since(t): the tokens since then, or null before the first look is done. compactions(session): how often that conversation was compacted, or null. whole(session): { tokens, from }: all of that conversation, its helpers' included, and when it began; or null. */
export function liveUsage(env = process.env, clock = Date.now) {
  const by = new Map(), files = new Map(), packed = new Map(), spent = new Map(); let ready = false, at = -Infinity, busy = null
  async function more(p) {
    let size, mtime; try { ({ size, mtimeMs: mtime } = statSync(p)) } catch { return }
    let f = files.get(p); if (!f && clock() - mtime > KEEP) return
    if (!f || size < f.read) files.set(p, f = { read: 0, packed: 0 }) // new, or written again from the start
    if (size === f.read) return
    const own = sessionOf(p), sum = spent.get(own) ?? { tokens: 0, from: Infinity }; spent.set(own, sum)
    let rest = null
    for await (const c of createReadStream(p, { start: f.read, end: size - 1, highWaterMark: 1 << 20 })) {
      const b = rest ? Buffer.concat([rest, c]) : c, end = b.lastIndexOf(10) + 1; rest = b.subarray(end); f.read += end // a line that is still being written waits for the next look
      for (const l of b.toString('utf8', 0, end).split('\n')) { if (!l.includes('"usage"') && !l.includes('"system"')) continue; let j; try { j = JSON.parse(l) } catch { continue } const n = addUse(by, j); if (n) { sum.tokens += n; sum.from = Math.min(sum.from, Date.parse(j.timestamp)) } if (isCompaction(j)) f.packed++ }
    }
    packed.set(basename(p, '.jsonl'), f.packed)
  }
  async function all() {
    for (const p of transcripts(env)) try { await more(p) } catch {} // one that can't be read now is read later
    for (const [id, r] of by) if (clock() - r[1] > KEEP) by.delete(id)
    ready = true
  }
  return {
    look() { if (!busy && clock() - at >= GAP) { at = clock(); busy = all().finally(() => { busy = null }) } return busy },
    since: (t) => { if (!ready) return null; let n = 0; for (const r of by.values()) if (r[1] >= t) n += tokensOf(r); return n },
    whole: (session) => spent.get(session) ?? null,
    compactions: (session) => packed.get(session) ?? null,
  }
}
