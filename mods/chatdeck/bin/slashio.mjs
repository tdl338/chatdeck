#!/usr/bin/env node
// Asks Claude Code which commands and skills a conversation in a folder has: its own, the person's, the project's and the plugins' that are on.
//   node slashio.mjs list '{"cwd":"/a/folder"}'   ->  { ok, rows } or { ok: false, why }
// Claude Code is started without a message, so nothing goes to the model and no allowance is used, and without hooks (quiet.json) and
// connections, so nothing else starts either. It answers and is stopped.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { stopTree, quoted, isMain, answer, WIN } from './program.mjs'
import { rowsOf } from './slash.mjs'

const QUIET = fileURLToPath(new URL('./quiet.json', import.meta.url))
export function list(cwd, env = process.env, claude = ['claude'], ms = 20000) {
  return new Promise((done) => {
    let buf = '', over = false
    const c = spawn(quoted(claude[0]), [...claude.slice(1), '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--strict-mcp-config', '--settings', QUIET].map(quoted), { cwd, env, shell: WIN, detached: !WIN, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    const end = (r) => { if (over) return; over = true; clearTimeout(late); stopTree(c); done(r) }
    const late = setTimeout(() => end({ ok: false, why: 'Claude Code took too long to answer.' }), ms)
    c.on('error', () => end({ ok: false, why: 'Claude Code couldn\'t be started.' })); c.on('close', () => end({ ok: false, why: 'Claude Code didn\'t say which commands it has.' }))
    c.stdout.on('data', (d) => {
      buf += d; const lines = buf.split('\n'); buf = lines.pop()
      for (const l of lines) { let x; try { x = JSON.parse(l) } catch { continue } const got = x.type === 'control_response' && x.response?.response?.commands; if (got) return end({ ok: true, rows: rowsOf(got) }) }
    })
    c.stdin.on('error', () => {}); c.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'list', request: { subtype: 'initialize' } }) + '\n')
  })
}
if (isMain(import.meta.url)) answer((_w, o) => list(o.cwd))
