#!/usr/bin/env node
// The Chatdeck helper: one node process that stays running, so the mod and Claude Code's hooks don't start a new
// node process for every small job (each start costs about 40-50 ms of CPU, many times a minute).
//   node helper.mjs            supervisor: runs the helper (--child) and starts it again when Chatdeck's code changes
//   node helper.mjs --child    the helper itself
// It listens on 127.0.0.1 only, on a free port, and answers only requests that carry its token. Both are in
// chatdeck-data/helper.json (readable by you alone). Every caller falls back to running the script itself when the
// helper is not there, answers "stale" (Chatdeck changed since it started) or fails, so nothing depends on it.
//   POST /job   {"job": "transcript"|"history"|"running"|"limits"|"ping", "args": …}   the mod's reads, in a worker thread
//   POST /hook  the task-board gate and the status line, for bin/chatdeck-hook (helperhooks.mjs)
import http from 'node:http'
import { Worker } from 'node:worker_threads'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { writeFileSync, renameSync, mkdirSync, watch } from 'node:fs'
import { join, dirname } from 'node:path'
import { HOME, helperCode, readJson } from './teamkit.mjs'

const argv = process.argv.slice(2)
const CHILD = argv.includes('--child'), RESTART = 75
const INFO = join(HOME, 'chatdeck-data', 'helper.json')
const STATS = join(HOME, 'chatdeck-data', 'helper-stats.json')
const IDLE = 60 * 60000

const writeSecret = (path, obj) => {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = path + '.' + process.pid + '.tmp'
  writeFileSync(tmp, JSON.stringify(obj, null, 1), { mode: 0o600 })
  renameSync(tmp, path)
}

if (!CHILD) {
  // The supervisor: starts the helper again when it exits because Chatdeck's code changed. A helper that fails at
  // once (an update still being written) is tried again a few times. Closing the terminal ends both.
  process.stdout.write('Chatdeck helper. Ctrl+C stops it.\n')
  let child = null, startedAt = 0, quickFails = 0
  const run = () => {
    startedAt = Date.now()
    child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...argv, '--child'], { stdio: 'inherit' })
    child.on('exit', (code) => {
      if (code === RESTART) { quickFails = 0; process.stdout.write(new Date().toLocaleTimeString() + '  Chatdeck changed: started again on the new code\n'); return run() }
      if (code !== 0 && Date.now() - startedAt < 30000 && ++quickFails <= 5) return setTimeout(run, 5000)
      process.exit(code ?? 1)
    })
  }
  for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(sig, () => { if (child) child.kill('SIGTERM'); process.exit(0) })
  run()
} else {
  const CODE = helperCode().stamp, PARENT = process.ppid
  // One helper: a second one started at the same moment leaves at once.
  const g = readJson(INFO, {})
  let other = false
  try { other = Boolean(g.pid && g.pid !== process.pid && Date.now() - Date.parse(g.beat || 0) < 60000 && process.kill(g.pid, 0)) } catch {}
  if (other) { process.stdout.write('Another helper (pid ' + g.pid + ') is running.\n'); process.exit(0) }

  const token = randomBytes(24).toString('hex')
  const stats = { started: new Date().toISOString(), jobs: {}, hooks: {} }
  const count = (kind, name, ms, ok) => { const b = (stats[kind][name] ||= { n: 0, failed: 0, ms: 0, maxMs: 0 }); b.n++; if (!ok) b.failed++; b.ms += ms; b.maxMs = Math.max(b.maxMs, ms) }

  // The worker thread for the mod's jobs; started again if it ever stops.
  let worker = null, nextId = 1
  const pending = new Map()
  const startWorker = () => {
    worker = new Worker(new URL('./helperworker.mjs', import.meta.url))
    worker.on('message', (m) => { const p = pending.get(m.id); if (p) { pending.delete(m.id); p(m) } })
    worker.on('error', (e) => process.stdout.write('worker error: ' + ((e && e.stack) || e) + '\n'))
    worker.on('exit', () => { for (const p of pending.values()) p({ ok: false, error: 'worker stopped' }); pending.clear(); worker = null })
  }
  const runJob = (job, args) => new Promise((res) => { if (!worker) startWorker(); const id = nextId++; pending.set(id, res); worker.postMessage({ id, job, args }) })

  // The code-history spool (provcapture.mjs): the hooks write events into a folder; this worker thread turns them into
  // rows. Started when something is there (a watch on the folder, and a look every few seconds as a backup).
  let prov = null, provBusy = false, provAgain = false
  const provDir = join(HOME, 'chatdeck-data', 'prov-spool')
  const provRun = () => {
    if (process.env.CHATDECK_NO_PROV) return
    if (provBusy) { provAgain = true; return }
    if (!prov) {
      prov = new Worker(new URL('./provworker.mjs', import.meta.url))
      prov.on('error', (e) => process.stdout.write('prov worker error: ' + ((e && e.stack) || e) + '\n'))
      prov.on('exit', () => { prov = null; provBusy = false })
      prov.on('message', (m) => { provBusy = false; if (m.ok === false) process.stdout.write('prov: ' + m.error + '\n'); if (provAgain) { provAgain = false; provRun() } })
    }
    provBusy = true
    prov.postMessage('drain')
  }
  try { mkdirSync(provDir, { recursive: true }); watch(provDir, () => provRun()).on('error', () => {}) } catch {}
  provRun()

  let hookRoute = null
  try { hookRoute = (await import('./helperhooks.mjs')).hookRoute } catch {}

  let lastReq = Date.now()
  const stale = () => helperCode().stamp !== CODE
  let restarting = false
  const restart = () => { if (restarting) return; restarting = true; setTimeout(() => process.exit(RESTART), 200) }

  const server = http.createServer(async (req, res) => {
    lastReq = Date.now()
    const send = (code, body, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body), connection: 'close', ...headers }); res.end(body) }
    if (req.headers['x-chatdeck-token'] !== token) return send(403, '{"error":"token"}')
    const chunks = []
    res.on('error', () => {})
    try { for await (const c of req) chunks.push(c) } catch { return } // the caller went away before it had asked everything
    const body = Buffer.concat(chunks).toString('utf8')
    // Chatdeck changed since this started: the caller runs the new code itself, and this starts again on it.
    // (Answered after reading the request, so the caller always gets the answer, not a reset connection.)
    if (stale()) { send(503, '{"error":"stale"}'); restart(); return }
    const t0 = Date.now()
    if (req.method === 'POST' && req.url === '/job') {
      let q = {}
      try { q = JSON.parse(body || '{}') } catch { return send(400, '{"error":"bad json"}') }
      const r = await runJob(String(q.job || ''), q.args)
      count('jobs', String(q.job || '?'), Date.now() - t0, r.ok)
      return r.ok ? send(200, r.out) : send(500, JSON.stringify({ error: r.error }))
    }
    if (req.method === 'POST' && req.url.startsWith('/hook') && hookRoute) {
      let r
      try { r = await hookRoute(req, body) } catch (e) { r = { status: 500, body: String((e && e.message) || e) } }
      count('hooks', String(r.name || '?'), Date.now() - t0, r.status < 500)
      return send(r.status, r.body || '', { 'content-type': 'text/plain; charset=utf-8' })
    }
    send(404, '{"error":"not found"}')
  })

  server.listen(0, '127.0.0.1', () => {
    const port = server.address().port
    const info = () => ({ port, token, pid: process.pid, code: CODE, beat: new Date().toISOString() })
    writeSecret(INFO, info())
    process.stdout.write('Listening on 127.0.0.1:' + port + '\n')
    let n = 0
    setInterval(() => {
      // The supervisor is gone (its terminal was closed or killed): so is this.
      if (process.ppid !== PARENT) process.exit(0)
      if (stale()) return restart()
      // Unused for an hour (Herdr closed): stop. Whoever needs it next starts it again.
      if (Date.now() - lastReq > IDLE) { process.stdout.write('Idle for an hour: stopped.\n'); process.exit(0) }
      provRun()
      if (++n % 6 === 0) {
        writeSecret(INFO, info())
        try { writeFileSync(STATS, JSON.stringify(stats, null, 1)) } catch {}
      }
    }, 5000)
  })
}
