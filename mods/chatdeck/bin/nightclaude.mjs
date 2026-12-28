// Runs Claude Code for a Night Shift, without a window, and says what came of it. It knows nothing about shifts or tasks.
import { spawn, spawnSync } from 'node:child_process'
import { pluginIds } from './nightguard.mjs'
import { useOf } from './nightstate.mjs'
import { stopTree, quoted, WIN } from './program.mjs'

/** The plugins that are installed, for a night to switch off; null when Claude Code can't say. */
export function plugins(claude, cwd, env) { const r = spawnSync(quoted(claude[0]), [...claude.slice(1), 'plugin', 'list', '--json'].map(quoted), { cwd, env, shell: WIN, input: '', encoding: 'utf8', timeout: 60000, windowsHide: true, maxBuffer: 1 << 26 }); return r.status === 0 ? pluginIds(r.stdout) : null }
/** One run of Claude Code without a window. The words go in through stdin. { code, text, limited: ms|null } */
export function runClaude(claude, { args, prompt, cwd, env, until = () => null, every = 1000, hear = null }) {
  return new Promise((done) => {
    const c = spawn(quoted(claude[0]), [...claude.slice(1), '-p', '--output-format', 'stream-json', '--verbose', ...args].map(quoted), { cwd, env, shell: WIN, detached: !WIN, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let buf = '', err = '', text = '', limited = null, week = null, five = null, stopped = null
    c.stdin.on('error', () => {}); c.stdin.end(prompt)
    c.stdout.on('data', (d) => {
      buf += d; const l = buf.split('\n'); buf = l.pop()
      for (const x of l) { let e; try { e = JSON.parse(x) } catch { continue } if (hear) { try { hear(e) } catch {} } if (e.type === 'result') text = String(e.result || ''); if (e.type === 'rate_limit_event') { const i = e.rate_limit_info || {}; if (i.status === 'rejected') limited = Number(i.resetsAt) * 1000 || Infinity; week = useOf('seven_day', i) || week; five = useOf('five_hour', i) || five } }
    })
    c.stderr.on('data', (d) => { err = (err + d).slice(-4000) })
    const timer = setInterval(() => { stopped = until({ week, five }); if (stopped) { clearInterval(timer); stopTree(c) } }, every)
    const end = (code) => { clearInterval(timer); done({ code, text, err, limited, week, five, stopped }) }
    c.on('error', (e) => { err += e.message; end(-1) }); c.on('close', end)
  })
}
