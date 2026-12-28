#!/usr/bin/env node
// Chatdeck's ActivityWatch feed: tells ActivityWatch (AW, activitywatch.net) which project your focused Herdr time went to.
//
//   aw.mjs daemon                 run the watcher (Chatdeck starts it as the terminal "chatdeck-aw", see tools/aw/tool.json)
//   aw.mjs on | off               start or stop sending (off by default; the daemon keeps running and does nothing while off)
//   aw.mjs status [--json]        what it is doing: on or off, which AW, which bucket, the project now, the last error
//   aw.mjs set key=value          change config.json: url, host (or "auto"), title (on|off|auto), titles (on|off), allow_remote (on|off)
//   aw.mjs project list           the billing projects you set (teams, spaces, conversations)
//   aw.mjs project set team|space|convo <id> <name> [--space-name N] [--folder F]   label what the time goes to (empty name = clear)
//   aw.mjs project clear team|space|convo <id>
//
// How it works. The mod (lib/aw.js) writes aw/focus.json whenever what has the focus changes and every ~15 s: which team, space,
// conversation and folder you are looking at, and whether Herdr is the active window. This daemon turns that into one heartbeat every
// 5 s to the bucket "aw-watcher-herdr-focus_<host>" of an AW server on this computer, and nothing else: no agent time, no prompts, no
// transcript text, no status messages. A stale or missing focus file sends nothing (the event just ends), AW being down drops the
// beats (a late beat would bill time you did not spend). Billing projects live in aw/projects.json (set from the sidebar or `team aw project`).
// CHATDECK_AW_DIR moves the files (tests). With CHATDECK_AW_TEST=1 the daemon refuses AW's real port (5600).
// T211: test runs are also recognised by a HERDR_APP_HOME that is not the real one (awTestRun).
import { changeFile } from './safefile.mjs'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, statSync, appendFileSync, realpathSync } from 'node:fs'
import { join, dirname, basename, resolve } from 'node:path'
import { homedir, hostname as osHostname, userInfo } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolveProject, eventData, focusLive, isLoopback, normalizeConfig, DEFAULTS, bucketId, BUCKET_TYPE, CLIENT, DEFAULT_PROJECT, spaceEntry } from './awpure.mjs'

const SELF = fileURLToPath(import.meta.url)
const appHome = () => process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
export const dataDir = () => join(appHome(), 'chatdeck-data')
export const dir = () => process.env.CHATDECK_AW_DIR || join(dataDir(), 'aw')
const CODE = (() => { try { return statSync(SELF).mtimeMs } catch { return 0 } })()

// ---- files (ASCII only: non-ASCII as \uXXXX escapes, still the same JSON; the mod's file reader is not safe with multi-byte text)
const readJson = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return d } }
export function writeJson(f, o) {
  mkdirSync(dirname(f), { recursive: true, mode: 0o700 })
  const t = f + '.' + process.pid + '.tmp'
  writeFileSync(t, JSON.stringify(o).replace(/[\u0080-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')), { mode: 0o600 })
  renameSync(t, f)
}
export const files = () => ({ config: join(dir(), 'config.json'), projects: join(dir(), 'projects.json'), focus: join(dir(), 'focus.json'), status: join(dir(), 'status.json'), log: join(dir(), 'aw.log') })
export const loadConfig = () => normalizeConfig(readJson(files().config, {}))
export function saveConfig(patch) {
  return changeFile(files().config, {}, (c) => normalizeConfig(Object.assign(c, patch)), { ascii: true })
}

// ---- billing projects: {teams: {<team id>: name}, spaces: {<space id>: {project, name, folder}}, convos: {<session id>: name}}
export const loadProjects = () => { const p = readJson(files().projects, {}); return { teams: p.teams || {}, spaces: p.spaces || {}, convos: p.convos || {} } }
const KINDS = { team: 'teams', space: 'spaces', convo: 'convos' }
export function setProject(kind, id, name, meta = {}) {
  const slot = KINDS[kind]
  if (!slot) throw new Error('kind is team, space or convo')
  id = String(id || '').trim()
  if (!id || id.length > 200) throw new Error('say which ' + kind + ' (its id)')
  name = String(name ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
  return changeFile(files().projects, {}, (p) => {
  p[slot] ??= {}
  if (!name) { const had = p[slot][id]; if (had === undefined) return { cleared: false }; delete p[slot][id]; return { cleared: true, was: had } }
  if (kind === 'space') p.spaces[id] = { project: name, name: String(meta.name || p.spaces[id]?.name || '').slice(0, 120), folder: String(meta.folder || p.spaces[id]?.folder || '').slice(0, 300) }
  else p[slot][id] = name
  return { project: name }
  }, { ascii: true })
}

// T211 item 8: a test run never reaches the person's real ActivityWatch (port 5600, their billing time): CHATDECK_AW_TEST is set, or
// HERDR_APP_HOME is set and is not the real Chatdeck folder (the same test hcguard.mjs uses for hc).
export function awTestRun(env = process.env) {
  if (env.CHATDECK_AW_TEST) return true
  const app = env.HERDR_APP_HOME; if (!app) return false
  const real = (p) => { try { return realpathSync(p) } catch { return resolve(String(p)) } }
  let home; try { home = userInfo().homedir } catch { home = homedir() }
  return real(app) !== real(join(home, '.config', 'herdr-app'))
}
// ---- talking to AW (raw REST, no dependencies; the URL is checked before every call)
async function aw(cfg, method, path, body, timeoutMs = 4000) {
  if (!cfg.allow_remote && !isLoopback(cfg.url)) throw new Error('the AW address is not on this computer')
  if (/:5600(\/|$)/.test(cfg.url) && awTestRun()) throw new Error('tests never talk to the real AW port')
  const r = await fetch(cfg.url.replace(/\/+$/, '') + '/api/0' + path, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) })
  const text = await r.text()
  if (!(r.status >= 200 && r.status < 300) && r.status !== 304) throw new Error('AW answered ' + r.status + (text ? ': ' + text.slice(0, 80) : ''))
  try { return text ? JSON.parse(text) : null } catch { return null }
}
// The host the window watcher's live bucket uses (its newest last_updated), else this computer's name: the name in a bucket id drifts with the network.
export async function resolveHost(cfg) {
  if (cfg.host) return cfg.host
  try {
    const bs = await aw(cfg, 'GET', '/buckets/')
    const win = Object.values(bs || {}).filter((b) => b && String(b.id).startsWith('aw-watcher-window_') && b.hostname)
    win.sort((a, b) => String(b.last_updated || '').localeCompare(String(a.last_updated || '')))
    if (win[0]) return String(win[0].hostname)
  } catch (e) { if (!/answered|fetch|abort|timeout|connect|refused|reach/i.test(String(e.message || e))) throw e }
  return osHostname()
}

// ---- the watcher
const WAIT = {
  missing: 'On, but Herdr has not written its focus yet (aw/focus.json is missing): the Chatdeck part inside Herdr is not feeding it. See team unhandled for aw-feed.',
  quiet: 'On. Herdr\'s focus file has gone quiet (older than 45 s): the Chatdeck part inside Herdr stopped updating it.',
  hidden: 'On. Waiting: Herdr is hidden or minimized.',
  none: 'On. Waiting: nothing is shown in Herdr.',
  away: 'On. Waiting for Herdr to be in front.',
}
const gitBranch = (folder) => new Promise((res) => {
  execFile('git', ['-C', folder, 'rev-parse', '--abbrev-ref', 'HEAD'], { timeout: 3000 }, (err, out) => { const b = String(out || '').trim(); res(err || !b || b === 'HEAD' ? null : b) })
})
// deps: now() in ms, branchOf(folder), so tests can steer them. The whole daemon is tick(): it reads, decides, posts at most one beat.
export function createDaemon(deps = {}) {
  const now = deps.now || Date.now
  const branchOf = deps.branchOf || gitBranch
  const st = { host: null, bucket: null, ready: false, lastData: null, lastBeatMs: 0, lastTryMs: 0, error: null, beats: 0, drops: 0, current: null, recent: [], statusAt: 0 }
  const memo = new Map() // folder/address -> { at, v }: the branch and the repo name change rarely, a call each beat would be wasteful
  const cached = async (key, ttl, fn) => { const m = memo.get(key); if (m && now() - m.at < ttl) return m.v; const v = await fn(); memo.set(key, { at: now(), v }); if (memo.size > 200) memo.clear(); return v }
  const repoOf = (f) => {
    const b = f.address ? readJson(join(dataDir(), 'sessions', f.address + '.json'), null) : null
    const r = b?.workspace?.repo?.name, pd = b?.workspace?.project_dir
    return typeof r === 'string' && r ? r : typeof pd === 'string' && pd ? basename(pd) : f.folder ? basename(f.folder) : null
  }
  async function ensureBucket(cfg) {
    const host = await resolveHost(cfg)
    const id = bucketId(host)
    await aw(cfg, 'POST', '/buckets/' + encodeURIComponent(id), { client: CLIENT, type: BUCKET_TYPE, hostname: host }) // 304 when it exists: fine
    st.host = host; st.bucket = id; st.ready = true
  }
  async function tick() {
    const cfg = loadConfig(), t = now(), tS = t / 1000
    let sent = null
    if (!cfg.enabled) { st.ready = false; st.lastData = null; st.error = null; st.current = null; st.wait = null }
    else if (!cfg.allow_remote && !isLoopback(cfg.url)) st.error = 'The AW address is not on this computer (set allow_remote by hand to allow it).'
    else {
      const focus = readJson(files().focus, null)
      if (focusLive(focus, tS)) {
        st.wait = null // T149: a reason to wait is only true while waiting
        const projects = loadProjects()
        const spaceEnt = spaceEntry(projects.spaces, { spaceId: focus.spaceId, folder: focus.folder, spaceName: focus.space })
        const res = resolveProject({ kind: focus.kind, session: focus.session, team: focus.team, teamName: focus.teamName, spaceId: focus.spaceId, spaceName: focus.space, folder: focus.folder }, projects)
        const branch = focus.folder && existsSync(focus.folder) ? await cached('b:' + focus.folder, 30000, () => branchOf(focus.folder)) : null
        const data = eventData(focus, res, cfg, { repo: repoOf(focus), branch: branch ?? focus.branch ?? null })
        const key = JSON.stringify(data)
        st.current = { project: data.project, source: data.project_source, kind: data.kind, space: data.space, team: data.team, branch: data.branch, space_set: Boolean(spaceEnt) }
        // a beat when the thing in focus changed, else every 5 s
        if (key !== st.lastData || t - st.lastBeatMs >= 5000) {
          if (st.error && !st.ready && t - st.lastTryMs < 10000) { /* AW was down a moment ago: ask again in a few seconds */ }
          else {
            try {
              st.lastTryMs = t
              if (!st.ready) await ensureBucket(cfg)
              await aw(cfg, 'POST', '/buckets/' + encodeURIComponent(st.bucket) + '/heartbeat?pulsetime=12', { timestamp: new Date(t).toISOString(), duration: 0, data })
              st.lastData = key; st.lastBeatMs = t; st.beats++; st.error = null; sent = data
              st.recent.push(t); st.recent = st.recent.filter((x) => t - x < 60000)
            } catch (e) { st.ready = false; st.drops++; st.error = 'AW is not reachable (' + String(e.message || e).slice(0, 80) + ')' } // dropped, not queued: a stale beat would bill time you did not spend
          }
        }
      } else {
        st.current = null; st.lastData = null
        // why nothing is sent, so a missing file is not mistaken for "Herdr is not in front"
        st.wait = !focus ? 'missing' : Number.isFinite(Number(focus.beat)) && tS - Number(focus.beat) >= 45 ? 'quiet' : focus.visible === false ? 'hidden' : focus.active === false ? 'away' : focus.kind === 'none' ? 'none' : 'away'
      }
    }
    const chipNow = !cfg.enabled ? 'off' : st.error ? 'AW unreachable' : st.current ? st.current.project : 'idle'
    if (t - st.statusAt >= 2000 || sent || chipNow !== st.chipAt) { st.chipAt = chipNow; writeStatus(cfg, tS); st.statusAt = t }
    return { sent, cfg }
  }
  function writeStatus(cfg, tS) {
    const c = st.current
    const on = cfg.enabled
    const chip = !on ? 'off' : st.error ? 'AW unreachable' : c ? c.project : 'idle'
    writeJson(files().status, {
      at: Math.floor(tS), code: Math.round(CODE), enabled: on, reachable: on ? !st.error : null, error: st.error, host: st.host, bucket: st.bucket, url: cfg.url,
      title: cfg.title === null ? on : cfg.title, titles: cfg.titles,
      wait: st.wait || null, project: c?.project || null, project_source: c?.source || null, kind: c?.kind || null, space: c?.space || null, team: c?.team || null, branch: c?.branch || null,
      beats: st.beats, dropped: st.drops, per_min: st.recent.length,
      chip, mode_line: !on ? 'Off. Nothing is sent to ActivityWatch. Turn it on to bill your focused time to a project.' : st.error ? st.error : c ? 'Billing ' + c.project + (c.source === 'default' ? ' (nothing set for it yet)' : '') : WAIT[st.wait] || WAIT.away,
      host_line: st.host ? 'Bucket ' + st.bucket : 'No bucket yet',
    })
  }
  return { tick, state: st }
}

const say = (x) => process.stdout.write((typeof x === 'string' ? x : JSON.stringify(x, null, 2)) + '\n')
const fail = (m) => { process.stderr.write(m + '\n'); process.exitCode = 1 }
const parseOnOff = (v) => (/^(on|true|yes|1)$/i.test(v) ? true : /^(off|false|no|0)$/i.test(v) ? false : null)
function human(s, cfg) {
  const l = [cfg.enabled ? 'ActivityWatch feed: on' : 'ActivityWatch feed: off']
  l.push('AW address: ' + cfg.url + (isLoopback(cfg.url) ? '' : '  (not on this computer' + (cfg.allow_remote ? ', allowed' : ', refused') + ')'))
  l.push('Host: ' + (cfg.host || 'follows the window watcher') + (s?.bucket ? '  bucket: ' + s.bucket : ''))
  l.push('Window title: ' + ((cfg.title === null ? cfg.enabled : cfg.title) ? 'shows team, space, branch and project' : 'unchanged') + (cfg.titles ? '; conversation names are included' : ''))
  if (!s) l.push('The watcher is not running (Chatdeck starts it as the tool "AW"), so there is no live status.')
  else {
    const age = Math.round(Date.now() / 1000 - s.at)
    l.push(age > 30 ? 'Watcher: stopped ' + age + ' s ago' : 'Watcher: running')
    if (cfg.enabled) { l.push(s.error ? 'Problem: ' + s.error : 'Reachable: yes'); l.push('Now: ' + (s.project ? s.project + ' (' + s.project_source + ')' : 'nothing in focus') + ';  beats ' + s.beats + ', ' + s.per_min + '/min, dropped ' + s.dropped) }
  }
  const p = loadProjects(), n = Object.keys(p.teams).length + Object.keys(p.spaces).length + Object.keys(p.convos).length
  l.push('Billing projects set: ' + n + (n ? ' (aw.mjs project list)' : ''))
  return l.join('\n')
}
async function main(argv) {
  const [cmd, ...rest] = argv
  if (cmd === 'daemon') {
    mkdirSync(dir(), { recursive: true, mode: 0o700 })
    process.on('SIGTERM', () => process.exit(0)); process.on('SIGINT', () => process.exit(0))
    const d = createDaemon()
    for (;;) {
      try { await d.tick() } catch (e) { try { appendFileSync(files().log, new Date().toISOString() + ' ' + (e.stack || e) + '\n') } catch {} }
      await new Promise((r) => setTimeout(r, 1000))
    }
  }
  if (cmd === 'on' || cmd === 'off') { try { saveConfig({}) } catch (e) { return fail(e.message) } saveConfig({ enabled: cmd === 'on' }); say(cmd === 'on' ? 'On. Your focused Herdr time goes to the AW at ' + loadConfig().url + ' within a few seconds (Chatdeck starts the watcher by itself).' : 'Off. Nothing more is sent. What AW already has stays.'); return }
  if (cmd === 'status' || cmd === undefined) {
    const s = readJson(files().status, null), cfg = loadConfig()
    say(rest.includes('--json') ? { config: cfg, status: s } : human(s, cfg)); return
  }
  if (cmd === 'set') {
    const [k, v] = String(rest[0] || '').split(/=(.*)/s)
    const keys = ['url', 'host', 'title', 'titles', 'allow_remote']
    if (!keys.includes(k)) return fail('settings: ' + keys.join(', '))
    let val
    if (k === 'url') { try { new URL(v) } catch { return fail('that is not a web address') } val = v }
    else if (k === 'host') val = !v || v === 'auto' ? null : v
    else if (k === 'title' && v === 'auto') val = null
    else { val = parseOnOff(v); if (val === null) return fail(k + ' takes on, off' + (k === 'title' ? ' or auto' : '')) }
    try { saveConfig({ [k]: val }) } catch (e) { return fail(e.message) } say('Set ' + k + '.'); return
  }
  if (cmd === 'project') {
    const [sub, kind, id, ...nameParts] = rest
    if (sub === 'list') {
      const p = loadProjects()
      if (rest.includes('--json')) { say(p); return }
      const rows = [...Object.entries(p.teams).map(([k, v]) => 'team   ' + k + '  ->  ' + v), ...Object.entries(p.spaces).map(([k, v]) => 'space  ' + k + '  ->  ' + v.project + (v.name ? '   (' + v.name + ')' : '')), ...Object.entries(p.convos).map(([k, v]) => 'convo  ' + k + '  ->  ' + v)]
      say(rows.length ? rows.join('\n') : 'No billing project set. Time goes to the team\'s or space\'s own name, else "' + DEFAULT_PROJECT + '".'); return
    }
    if (sub !== 'set' && sub !== 'clear') return fail('aw.mjs project list | set team|space|convo <id> <name> | clear team|space|convo <id>')
    // flags (--space-name, --folder, and a --team <id> that team commands add) are not part of the name
    const meta = {}, words = []
    for (let i = 0; i < nameParts.length; i++) {
      if (nameParts[i] === '--space-name') meta.name = nameParts[++i]
      else if (nameParts[i] === '--folder') meta.folder = nameParts[++i]
      else if (nameParts[i] === '--team') i++
      else words.push(nameParts[i])
    }
    if (sub === 'set' && !words.join('').trim()) return fail('give the project\'s name: project set ' + (kind || 'team') + ' ' + (id || '<id>') + ' <name> (project clear takes it away)')
    try { const r = setProject(kind, id, sub === 'clear' ? '' : words.join(' '), meta); say(r.cleared === false ? 'There was no billing project for ' + kind + ' ' + id + '.' : r.cleared ? 'Cleared.' : 'Billing project for ' + kind + ' ' + id + ': ' + r.project + '. It applies to time from now on.') } catch (e) { fail(String(e.message || e)) }
    return
  }
  fail('aw.mjs daemon | on | off | status [--json] | set key=value | project list|set|clear')
}
const isMain = (() => { try { return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href } catch { return false } })()
if (isMain) main(process.argv.slice(2))
