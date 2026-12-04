#!/usr/bin/env node
// Where a conversation's tokens and (estimated) money go, from its Claude Code transcript.
//   node costreport.mjs [--since <iso>] [--json] <label>=<transcript.jsonl> ...
// Every step re-reads the whole context, so the report counts context reads per step and splits them by what is in the
// context: thinking (estimated from output tokens, since transcripts don't keep its text), scripts the agent wrote,
// what tools returned, the fixed part (system prompt, tool definitions), reminders, messages. Costs are estimates at
// API list prices; a subscription is not billed per token.
import { createReadStream, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

// $ per million tokens: input, output, cache read. Cache writes: 1.25x input (5-minute cache), 2x input (1-hour).
const PRICES = {
  'opus-5-5': [4, 20, 0.2], 'opus-5': [5, 25, 0.5], 'opus-4': [5, 25, 0.5],
  'sonnet-5-5': [2, 10, 0.1], 'sonnet-5': [2, 10, 0.2], 'sonnet-4': [3, 15, 0.3],
  'haiku-5-5': [0.1, 0.5, 0.01], 'haiku-4': [1, 5, 0.1],
  'fable-5-2': [8, 40, 0.2], 'fable-5': [10, 50, 1],
}
const priceOf = (model) => {
  const m = String(model || '').replace(/^claude-/, '')
  const key = Object.keys(PRICES).sort((a, b) => b.length - a.length).find((k) => m.startsWith(k))
  return key ? PRICES[key] : null
}
const T = (s) => (s ? String(s).length : 0) / 3.5
function userKind(t) {
  t = String(t).replace(/<\/?pasted_content[^>]*>/g, '').trim()
  if (/^<(team-message|hc |hc>|team-fyi)/.test(t) || /^(Herdr|Chatdeck) restarted|^You are (the lead|")/.test(t)) return 'team messages'
  if (/^<(command-name|local-command|command-message|task-notification|system-reminder)/.test(t)) return 'reminders & notices'
  return 'your messages'
}

async function analyze(path, since) {
  const live = {}, carried = {}, money = { input: 0, output: 0, cacheWrite: 0 }
  const add = (k, n) => { if (n > 0) live[k] = (live[k] || 0) + n }
  const msgs = new Map(), toolName = {}
  let cur = null, calls = 0, ctxRead = 0, out = 0, cw = 0, base = null, model = null, first = null, last = null, unpriced = 0
  // Why the cache was written: new content (the normal cost of a growing conversation), a start or resume, or
  // context written again after a pause (the cache expired), a compaction or another cache miss.
  const writes = {}, wAdd = (k, c) => { if (c > 0) writes[k] = (writes[k] || 0) + c }
  let prevCtx = null, prevT = null, compacted = false
  const closeMsg = () => { if (cur) { const m = msgs.get(cur); add('thinking (estimated)', Math.max(0, m.out - m.vis)); cur = null } }
  const rl = createInterface({ input: createReadStream(path), crlfDelay: Infinity })
  for await (const l of rl) {
    if (!l) continue
    let j; try { j = JSON.parse(l) } catch { continue }
    if (j.isSidechain) continue
    if (j.type === 'system' && j.subtype === 'compact_boundary') { closeMsg(); for (const k of Object.keys(live)) delete live[k]; compacted = true; continue }
    if (j.type === 'assistant' && j.message) {
      const mid = String(j.message.id || ''); if (!mid.startsWith('msg')) continue
      const u = j.message.usage || {}
      if (!msgs.has(mid)) {
        closeMsg()
        msgs.set(mid, { out: 0, vis: 0, counted: false }); cur = mid
        const inside = !since || (j.timestamp && j.timestamp >= since)
        const ctx = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0)
        const sum = Object.values(live).reduce((a, b) => a + b, 0)
        if (base === null && ctx > 0) base = Math.max(0, ctx - sum)
        if (inside && ctx > 0) {
          calls++; ctxRead += ctx; model = j.message.model || model
          first = first || j.timestamp; last = j.timestamp || last
          const p = priceOf(j.message.model)
          const cc = u.cache_creation || {}
          const w5 = cc.ephemeral_5m_input_tokens ?? (cc.ephemeral_1h_input_tokens == null ? (u.cache_creation_input_tokens || 0) : 0), w1h = cc.ephemeral_1h_input_tokens || 0
          cw += (u.cache_creation_input_tokens || 0)
          let inCost = 0
          if (p) {
            inCost = ((u.input_tokens || 0) * p[0] + (u.cache_read_input_tokens || 0) * p[2] + w5 * p[0] * 1.25 + w1h * p[0] * 2) / 1e6
            money.input += ((u.input_tokens || 0) * p[0] + (u.cache_read_input_tokens || 0) * p[2]) / 1e6
            const wc = (w5 * p[0] * 1.25 + w1h * p[0] * 2) / 1e6
            money.cacheWrite += wc
            const cwTok = u.cache_creation_input_tokens || 0
            if (cwTok) {
              const per = wc / cwTok
              const t = Date.parse(j.timestamp), gap = prevT ? (t - prevT) / 60000 : 0
              const lost = prevCtx === null ? cwTok : Math.min(cwTok, Math.max(0, prevCtx - (u.cache_read_input_tokens || 0)))
              const why = prevCtx === null ? 'start or resume' : compacted ? 'after a compaction' : gap > (w1h ? 60 : 5) ? 'after a pause (cache expired)' : 'other cache misses'
              wAdd(why, (lost > 2000 || prevCtx === null ? lost : 0) * per)
              wAdd('new content', (cwTok - (lost > 2000 || prevCtx === null ? lost : 0)) * per)
            }
          } else unpriced++
          // Split this step's context (and its input cost) by what the context holds; what the model doesn't
          // explain (estimation error) goes to "other".
          const parts = { 'fixed (system prompt, tools)': base || 0, ...live }
          const modeled = Object.values(parts).reduce((a, b) => a + b, 0)
          const scale = modeled > ctx ? ctx / modeled : 1
          let used = 0
          for (const [k, v] of Object.entries(parts)) { const tok = v * scale; used += tok; const c = carried[k] || (carried[k] = { tokens: 0, cost: 0 }); c.tokens += tok; c.cost += ctx ? inCost * tok / ctx : 0 }
          const rest = Math.max(0, ctx - used); const c = carried.other || (carried.other = { tokens: 0, cost: 0 }); c.tokens += rest; c.cost += ctx ? inCost * rest / ctx : 0
        }
        if (ctx > 0) { prevCtx = ctx; prevT = Date.parse(j.timestamp) || prevT; compacted = false }
        msgs.get(mid).inside = inside
      }
      const m = msgs.get(mid)
      const o = u.output_tokens || 0
      if (o > m.out) { if (m.inside) { out += o - m.out; const p = priceOf(j.message.model); if (p) money.output += (o - m.out) * p[1] / 1e6 } m.out = o }
      for (const c of j.message.content || []) {
        if (c.type === 'text') { const t = T(c.text); m.vis += t; add('replies & notes', t) }
        else if (c.type === 'tool_use') { toolName[c.id] = c.name; const t = T(JSON.stringify(c.input || {})); m.vis += t; add(c.name === 'REPL' ? 'scripts the agent wrote' : 'other tool calls', t) }
      }
      continue
    }
    if (j.type === 'user' && j.message) {
      closeMsg()
      const c = j.message.content
      if (j.isCompactSummary) { add('compaction summaries', T(typeof c === 'string' ? c : JSON.stringify(c))); continue }
      if (typeof c === 'string') { add(j.isMeta ? 'reminders & notices' : userKind(c), T(c)); continue }
      for (const p of c || []) {
        if (p.type === 'tool_result') {
          const parts = typeof p.content === 'string' ? [{ type: 'text', text: p.content }] : (p.content || [])
          const n = toolName[p.tool_use_id]
          add(n === 'REPL' || n === 'Poll' ? 'script results' : 'other tool results', T(parts.filter((x) => x.type === 'text').map((x) => x.text).join('')))
          add('images', parts.filter((x) => x.type === 'image').length * 1500)
        } else if (p.type === 'text') add(j.isMeta ? 'reminders & notices' : userKind(p.text), T(p.text))
        else if (p.type === 'image') add('images', 1500)
      }
      continue
    }
    if (j.type === 'attachment' && j.attachment) {
      const a = j.attachment
      if (a.type === 'prompt_snapshot' || a.type === 'poll_events') continue
      if (a.type === 'queued_command') { const t = typeof a.prompt === 'string' ? a.prompt : JSON.stringify(a.prompt); add(userKind(t), T(t)) }
      else add('reminders & notices', T(JSON.stringify(a)))
    }
  }
  return { calls, model, first, last, contextRead: ctxRead, output: out, cacheWrite: cw, fixedPerCall: base || 0, cost: money, costTotal: money.input + money.output + money.cacheWrite, byCategory: carried, writes, unpriced }
}

const argv = process.argv.slice(2)
const since = argv.includes('--since') ? argv[argv.indexOf('--since') + 1] : null
const asJson = argv.includes('--json')
const inputs = argv.filter((a, i) => a.includes('=') && argv[i - 1] !== '--since')
const rows = []
for (const spec of inputs) {
  const [label, ...rest] = spec.split('='); const path = rest.join('=')
  try { rows.push({ label, path, ...(await analyze(path, since)) }) } catch (e) { rows.push({ label, path, error: String(e.message || e).slice(0, 200) }) }
}
// Merge rows with the same label (a member resumed into several conversations).
const merged = new Map()
for (const r of rows) {
  if (r.error) { merged.set(r.label + ' (' + r.path + ')', r); continue }
  const m = merged.get(r.label)
  if (!m) { merged.set(r.label, { ...r, byCategory: { ...r.byCategory }, cost: { ...r.cost }, writes: { ...r.writes } }); continue }
  for (const [k, v] of Object.entries(r.writes || {})) m.writes[k] = (m.writes[k] || 0) + v
  for (const k of ['calls', 'contextRead', 'output', 'cacheWrite', 'costTotal', 'unpriced']) m[k] += r[k]
  for (const k of ['input', 'output', 'cacheWrite']) m.cost[k] += r.cost[k]
  for (const [k, v] of Object.entries(r.byCategory)) { const c = m.byCategory[k] || (m.byCategory[k] = { tokens: 0, cost: 0 }); c.tokens += v.tokens; c.cost += v.cost }
  m.model = r.model || m.model; m.first = [m.first, r.first].filter(Boolean).sort()[0]; m.last = [m.last, r.last].filter(Boolean).sort().pop()
}
const list = [...merged.values()].filter((r) => r.error || r.calls > 0).sort((a, b) => (b.costTotal || 0) - (a.costTotal || 0))
const totals = { calls: 0, contextRead: 0, output: 0, costTotal: 0, cost: { input: 0, output: 0, cacheWrite: 0 }, byCategory: {}, writes: {} }
for (const r of list) {
  if (r.error) continue
  totals.calls += r.calls; totals.contextRead += r.contextRead; totals.output += r.output; totals.costTotal += r.costTotal
  for (const k of ['input', 'output', 'cacheWrite']) totals.cost[k] += r.cost[k]
  for (const [k, v] of Object.entries(r.writes || {})) totals.writes[k] = (totals.writes[k] || 0) + v
  for (const [k, v] of Object.entries(r.byCategory)) { const c = totals.byCategory[k] || (totals.byCategory[k] = { tokens: 0, cost: 0 }); c.tokens += v.tokens; c.cost += v.cost }
}
if (asJson) { process.stdout.write(JSON.stringify({ since, rows: list.map(({ path, ...r }) => r), totals }, null, 2) + '\n'); process.exit(0) }

const M = (n) => n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.round(n / 1e3) + 'k'
const $ = (n) => '$' + (n >= 100 ? Math.round(n) : n.toFixed(2))
const pad = (s, n, right) => { s = String(s); return right ? s.padStart(n) : s.padEnd(n) }
const short = (m) => String(m || '?').replace(/^claude-/, '')
const lines = []
lines.push('Estimated at API list prices' + (since ? ', since ' + since : '') + '. A subscription is not billed per token; use the shares to compare.')
lines.push('')
lines.push(pad('', 16) + pad('model', 12) + pad('steps', 7, true) + pad('context read', 14, true) + pad('output', 9, true) + pad('est. cost', 11, true) + '   biggest part of its context')
for (const r of list) {
  if (r.error) { lines.push(pad(r.label, 16) + 'could not read: ' + r.error); continue }
  const top = Object.entries(r.byCategory).sort((a, b) => b[1].tokens - a[1].tokens)[0]
  lines.push(pad(r.label.slice(0, 15), 16) + pad(short(r.model), 12) + pad(r.calls, 7, true) + pad(M(r.contextRead), 14, true) + pad(M(r.output), 9, true) + pad($(r.costTotal), 11, true) + '   ' + (top ? top[0] + ' ' + Math.round(100 * top[1].tokens / r.contextRead) + '%' : ''))
}
if (list.length > 1) lines.push(pad('all', 16) + pad('', 12) + pad(totals.calls, 7, true) + pad(M(totals.contextRead), 14, true) + pad(M(totals.output), 9, true) + pad($(totals.costTotal), 11, true))
lines.push('')
lines.push('Cost by kind: context reads ' + $(totals.cost.input) + ' · output ' + $(totals.cost.output) + ' · cache writes ' + $(totals.cost.cacheWrite))
const wr = Object.entries(totals.writes).filter(([, v]) => v >= 0.005).sort((a, b) => b[1] - a[1])
if (wr.length) lines.push('Cache writes by cause: ' + wr.map(([k, v]) => k + ' ' + $(v)).join(' · ') + (wr.length === 1 && wr[0][0] === 'new content' ? ' (no context was written twice)' : ''))
lines.push('')
lines.push('What the context held (share of context read, and of its cost):')
for (const [k, v] of Object.entries(totals.byCategory).sort((a, b) => b[1].tokens - a[1].tokens)) lines.push('  ' + pad(k, 30) + pad(Math.round(100 * v.tokens / (totals.contextRead || 1)) + '%', 5, true) + pad($(v.cost), 10, true))
if (list.some((r) => r.unpriced)) lines.push('(Some steps used a model with no known price and count as $0.)')
process.stdout.write(lines.join('\n') + '\n')
