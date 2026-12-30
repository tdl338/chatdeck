// Token sizes, in one place (T212). Used by the model pick, the reuse check, the usage hold, the watchdog and the stats.
//
// Where a number comes from, best first:
//   1. a member's own context: Claude Code's status JSON (the bridge file) carries the real prompt size of its last request and the
//      window size. That is what Haiku 5.5's 100k line is measured on (input + cache reads + cache writes). No call, no estimate.
//   2. count_tokens: Anthropic's free endpoint for a task's text and its --context files. It needs an Anthropic key (CHATDECK_ANTHROPIC_KEY, then ANTHROPIC_API_KEY; never
//      Jev's), held only by Chatdeck's helper process, and runs automatically when one is set (CHATDECK_COUNT_TOKENS=off stops it); the text is sent to Anthropic then. Free; 5,000/10,000/20,000 requests a minute by tier,
//      separate from message limits; the count is itself an estimate and depends on the model's tokenizer (see prices.json "token_counting").
//   3. a size estimate (characters / 3), always available. Every figure says which source it has: 'counted', 'estimate' or 'member'.
// Counts are cached per model and file hash, so an unchanged file is counted once.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { PRICE_DATA, tierOf } from './prices.mjs'

export const CHARS_PER_TOKEN = 3          // the newer tokenizer gives about 30% more tokens than 3.5 characters each: this errs high on purpose
export const COUNT_URL = 'https://api.anthropic.com/v1/messages/count_tokens'
export const COUNT_MODEL = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-5', opus: 'claude-opus-5-5' }
export const MAX_FILE_BYTES = 2 * 1024 * 1024
export const TIER_NEAR = 0.8              // "near" a model's price line or context window: this share of it
export const BIG_TASK_TOKENS = 40000      // a task this big counts as big for the usage hold ("start only small or urgent tasks now")
export const DEFAULT_WINDOW = 200000      // only when the status JSON gives no window size

const home = (env) => env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
export const cacheFile = (env = process.env) => join(home(env), 'chatdeck-data', 'cache', 'tokens.json')
export const estimateTokens = (text) => Math.ceil(String(text || '').length / CHARS_PER_TOKEN)
// T212 key rules (the person's, A56): the key can only ever reach POST COUNT_URL; agents never see it.
//   - COUNT_URL is a constant. No function takes a URL, and the one place that sends the key (countWithKey) uses it as written.
//   - The key is read in ONE place, the Chatdeck helper's own process (helperjobs.mjs "count" job), never in a member's or the lead's shell:
//     members and the lead are started without it (KEY_VARS are removed from their environment, see stripKeys), and the agent-side
//     countText below ignores both variables and asks the helper for a number instead.
//   - CHATDECK_COUNT_TOKENS=off stops counting (the helper then answers with the estimate). Jev's key is never used.
export const KEY_VARS = ['CHATDECK_ANTHROPIC_KEY', 'ANTHROPIC_API_KEY']
/** The key counting uses: CHATDECK_ANTHROPIC_KEY first (a key meant for Chatdeck only), then ANTHROPIC_API_KEY. Used by the helper only. */
export const countKey = (env = process.env) => env.CHATDECK_ANTHROPIC_KEY || env.ANTHROPIC_API_KEY || ''
export const countingOn = (env = process.env) => Boolean(countKey(env)) && !/^(0|off|false|no)$/i.test(env.CHATDECK_COUNT_TOKENS || '')
/** The words that go in front of a member's program so it starts without the keys: env -u A -u B [its own env words] program. */
// Windows has no env(1) on hc's PATH ("cannot start env"): there a small node wrapper does the same (leading NAME= drops a variable, NAME=value sets one, then the program). Its code has no quotes or shell characters so it survives PowerShell.
const WIN_WRAP = 'const e=Object.assign({},process.env);let a=process.argv.slice(1);const q=String.fromCharCode(61);while(a.length&&a[0].indexOf(q)>0&&/^[A-Za-z_]/.test(a[0])){const i=a[0].indexOf(q);const v=a[0].slice(i+1);if(v)e[a[0].slice(0,i)]=v;else delete e[a[0].slice(0,i)];a.shift()}const r=require(String.fromCharCode(99,104,105,108,100,95,112,114,111,99,101,115,115)).spawnSync(a[0],a.slice(1),{stdio:String.fromCharCode(105,110,104,101,114,105,116),env:e});process.exit(r.status==null?1:r.status)'
export const stripKeys = (prefix = [], platform = process.platform) => platform === 'win32'
  ? ['node', '-e', WIN_WRAP, ...KEY_VARS.map((k) => k + '='), ...(prefix[0] === 'env' ? prefix.slice(1) : prefix)]
  : ['env', ...KEY_VARS.flatMap((k) => ['-u', k]), ...(prefix[0] === 'env' ? prefix.slice(1) : prefix)]
const hashOf = (text) => createHash('sha256').update(text).digest('hex').slice(0, 24)

function readCache(file) { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return {} } }
function writeCache(file, c) {
  try {
    const keys = Object.keys(c); if (keys.length > 4000) for (const k of keys.slice(0, keys.length - 3000)) delete c[k] // keep it small
    mkdirSync(dirname(file), { recursive: true }); const tmp = file + '.' + process.pid + '.tmp'; writeFileSync(tmp, JSON.stringify(c)); renameSync(tmp, file)
  } catch {}
}

/** THE ONLY CODE THAT SENDS THE KEY (it runs in the helper's process, from the "count" job). One text's size: { tokens, source: 'counted'|'estimate', cached? }. Never throws.
 *  A cached count is used whatever the switch says (it is already ours); a text is sent only when counting is on (a key is set), to COUNT_URL and nowhere else.
 *  A failed call falls back to the estimate and is not cached as a count. */
export async function countWithKey(text, { model = 'sonnet', env = process.env, fetchImpl = globalThis.fetch, file = cacheFile(env), timeoutMs = 5000 } = {}) {
  text = String(text || ''); if (!text) return { tokens: 0, source: 'estimate' }
  const id = COUNT_MODEL[model] || model, key = id + ':' + hashOf(text), cache = readCache(file)
  if (cache[key] != null) return { tokens: cache[key], source: 'counted', cached: true }
  if (!countingOn(env) || typeof fetchImpl !== 'function') return { tokens: estimateTokens(text), source: 'estimate' }
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const res = await fetchImpl(COUNT_URL, { method: 'POST', signal: ctl.signal, headers: { 'x-api-key': countKey(env), 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: id, messages: [{ role: 'user', content: text }] }) })
    if (!res.ok) return { tokens: estimateTokens(text), source: 'estimate', failed: 'HTTP ' + res.status }
    const n = (await res.json()).input_tokens
    if (!Number.isFinite(n)) return { tokens: estimateTokens(text), source: 'estimate', failed: 'no count' }
    cache[key] = n; writeCache(file, cache)
    return { tokens: n, source: 'counted' }
  } catch (e) {
    return { tokens: estimateTokens(text), source: 'estimate', failed: e && e.name === 'AbortError' ? 'timeout' : 'network error' }
  } finally { clearTimeout(timer) }
}

const helperInfo = (env) => { try { const j = JSON.parse(readFileSync(join(home(env), 'chatdeck-data', 'helper.json'), 'utf8')); return j && j.port && j.token ? j : null } catch { return null } }
/** Ask Chatdeck's helper (a process of Chatdeck's own, which holds the key) for the size of a text. Only to 127.0.0.1; null when it is not there or does not answer. */
export async function askHelper(text, model, { env = process.env, fetchImpl = globalThis.fetch, timeoutMs = 7000 } = {}) {
  const h = helperInfo(env); if (!h || typeof fetchImpl !== 'function') return null
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const res = await fetchImpl('http://127.0.0.1:' + Number(h.port) + '/job', { method: 'POST', signal: ctl.signal, headers: { 'x-chatdeck-token': h.token, 'content-type': 'application/json' }, body: JSON.stringify({ job: 'count', args: { text, model } }) })
    if (!res.ok) return null
    const j = await res.json(); return j && Number.isFinite(j.tokens) ? j : null
  } catch { return null } finally { clearTimeout(timer) }
}
/** One text's size, as a member or the lead sees it: the cache first, then the helper (which counts with the key when there is one), then the estimate.
 *  This code never reads a key variable and never contacts Anthropic. { tokens, source: 'counted'|'estimate', cached?, failed? }. Never throws. */
export async function countText(text, { model = 'sonnet', env = process.env, file = cacheFile(env), helperImpl = askHelper } = {}) {
  text = String(text || ''); if (!text) return { tokens: 0, source: 'estimate' }
  const id = COUNT_MODEL[model] || model, cached = readCache(file)[id + ':' + hashOf(text)]
  if (cached != null) return { tokens: cached, source: 'counted', cached: true }
  let r = null; try { r = await helperImpl(text, model, { env }) } catch {}
  return r && Number.isFinite(r.tokens) ? { tokens: r.tokens, source: r.source === 'counted' ? 'counted' : 'estimate', ...(r.failed ? { failed: r.failed } : {}) } : { tokens: estimateTokens(text), source: 'estimate' }
}

/** What a task will put in a member's context: its text plus the --context files (files: [{ path, from?, to? }]; with a line hint only those lines, a folder is skipped).
 *  { tokens, source, files, skipped }; source is 'counted' only when every part was counted. */
export async function taskTokens({ text, files = [] }, opts = {}) {
  const parts = [await countText(text, opts)]; let skipped = 0
  for (const f of files) {
    let body = null
    try { if (existsSync(f.path) && statSync(f.path).isFile() && statSync(f.path).size <= MAX_FILE_BYTES) body = readFileSync(f.path, 'utf8') } catch {}
    if (body == null) { skipped++; continue }
    if (f.from != null) body = body.split('\n').slice(Math.max(0, f.from - 1), f.to || undefined).join('\n')
    parts.push(await countText(body, opts))
  }
  const counted = parts.every((p) => p.source === 'counted')
  return { tokens: parts.reduce((a, p) => a + p.tokens, 0), source: counted ? 'counted' : 'estimate', files: parts.length - 1, skipped }
}

/** A member's real context from its status JSON: { tokens, window, source: 'member' } or null. tokens = input + cache reads + cache writes of the last request. */
export function memberContext(bridge) {
  const cw = bridge && bridge.context_window, u = cw && cw.current_usage
  if (!u) return null
  const tokens = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0)
  const window = Number(cw.context_window_size) > 0 ? Number(cw.context_window_size) : DEFAULT_WINDOW
  return { tokens, window, source: 'member' }
}

/** Where a prompt of `tokens` stands against a model's price line: null when the model has none (Haiku 4.5, Sonnet, Opus: flat).
 *  { line, over, near, factor, text }; factor is how many times dearer a request over the line is (5 for Haiku 5.5). */
export function tierStatus(model, tokens) {
  const t = tierOf(model); if (!t || tokens == null) return null
  const over = tokens > t.tokens, near = !over && tokens >= t.tokens * TIER_NEAR, base = Object.values(PRICE_DATA.models).find((m) => m.over === t)
  const factor = base ? Math.round((t.in / base.in) * 10) / 10 : null, k = Math.round(t.tokens / 1000)
  return { line: t.tokens, over, near, factor, text: over ? 'over the ' + k + 'k price line (' + Math.round(tokens / 1000) + 'k): every request costs ' + factor + 'x' : near ? 'near the ' + k + 'k price line (' + Math.round(tokens / 1000) + 'k): over it every request costs ' + factor + 'x' : null }
}

/** Reuse of a member for a task: its context now plus the task. { total, tierJump, windowNear, text } (text empty when nothing needs saying). */
export function reuseFit({ model, memberTokens, taskTokens: add = 0, window = DEFAULT_WINDOW, budget = null }) {
  if (memberTokens == null) return { total: null, tierJump: false, windowNear: false, text: '' }
  const total = memberTokens + add, was = tierStatus(model, memberTokens), now = tierStatus(model, total)
  const tierJump = Boolean(now && now.over && !(was && was.over)), windowNear = budget ? total >= budget : total >= window * TIER_NEAR
  const bits = []
  if (tierJump) bits.push('the task would take it from ' + Math.round(memberTokens / 1000) + 'k to ' + Math.round(total / 1000) + 'k: over the ' + Math.round(now.line / 1000) + 'k price line, every request ' + now.factor + 'x (a new member starts under it)')
  else if (now && now.over) bits.push('already over the ' + Math.round(now.line / 1000) + 'k price line, every request ' + now.factor + 'x: a new member or a compaction first costs less')
  if (windowNear) bits.push(budget ? 'context plus task would be ' + Math.round(total / 1000) + 'k, over the team\'s ' + Math.round(budget / 1000) + 'k compaction budget: it would be asked to checkpoint and compacted soon, so prefer a new member or a handover summary' : 'context plus task would be ' + Math.round(100 * total / window) + '% of its ' + Math.round(window / 1000) + 'k window: prefer a new member or a handover summary')
  return { total, tierJump, windowNear, text: bits.join('; ') }
}

const cheaperThanSonnet = (model) => { const t = tierOf(model), s = PRICE_DATA.models['sonnet-5-5']; return Boolean(t && s && t.in < s.in && t.out < s.out) }
/** The pick's note about a task's size for a model (model-pick reasons). A pick over a price line is still allowed: Haiku above 100k stays cheaper than Sonnet,
 *  so the trade is only against splitting the task or starting it small. Empty when nothing needs saying. */
export function pickNote(model, task) {
  if (!task || task.tokens == null) return ''
  const s = tierStatus(model, task.tokens), k = Math.round(task.tokens / 1000) + 'k tokens (' + task.source + ')'
  if (!s || (!s.over && !s.near)) return ''
  return 'its context starts at about ' + k + ': ' + (s.over ? 'over' : 'near') + ' the ' + Math.round(s.line / 1000) + 'k price line, where ' + model + ' costs ' + s.factor + 'x per request. Splitting the task keeps each part under it' + (cheaperThanSonnet(model) ? '; over the line it still costs less than sonnet' : '')
}

/** Is this task big for the usage hold? */
export const bigTask = (tokens) => tokens != null && tokens >= BIG_TASK_TOKENS

/** The usage hold's use of a task's size (T212): `advice` is usage().advice ('ok', 'careful', 'hold'). Usage is a percentage, not tokens, so the size only decides what counts as
 *  big under 'careful' ("start only small or urgent tasks now; hold big ones"). Returns { hold: boolean, text } ('' when usage is fine or unknown). */
export function holdAdvice(advice, tokens, source, resetsIn) {
  const k = tokens == null ? null : Math.round(tokens / 1000) + 'k tokens (' + source + ')', when = resetsIn ? ' (the limit resets in ' + resetsIn + ')' : ''
  if (advice === 'hold') return { hold: true, text: 'Usage is near the 5-hour limit: hold this task' + (k ? ' (about ' + k + ')' : '') + ' with --after-reset' + when + ' unless it is urgent.' }
  if (advice === 'careful') return bigTask(tokens)
    ? { hold: true, text: 'Usage is getting close to the 5-hour limit and this task is big (about ' + k + ', from ' + Math.round(BIG_TASK_TOKENS / 1000) + 'k): hold it with --after-reset' + when + ' unless it is urgent.' }
    : { hold: false, text: k ? 'Usage is getting close to the 5-hour limit; this task is small (about ' + k + '): fine to start now.' : '' }
  return { hold: false, text: '' }
}
