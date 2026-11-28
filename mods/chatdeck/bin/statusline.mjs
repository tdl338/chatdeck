#!/usr/bin/env node
// Claude Code status line bridge for the Chatdeck layout.
// Claude Code runs this with its status JSON on stdin. It saves that JSON for
// Herdr's status bar (by terminal address and by session id) and prints nothing,
// so the in-terminal status line stays empty and Herdr's bar shows it instead.
// Set CHATDECK_STATUSLINE_TEXT=1 to also print a one-line summary.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

let input = ''
try { input = readFileSync(0, 'utf8') } catch {}
let data
try { data = JSON.parse(input) } catch { process.exit(0) }
const home = process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
const dir = join(home, 'chatdeck-data', 'sessions')
try { mkdirSync(dir, { recursive: true }) } catch {}
const terminal = process.env.HC_TERMINAL_ID || null
const record = JSON.stringify({ at: new Date().toISOString(), terminal, ...data })
const save = (name) => {
  if (!/^[\w.-]+$/.test(name)) return
  const p = join(dir, name + '.json')
  try { writeFileSync(p + '.tmp', record); renameSync(p + '.tmp', p) } catch {}
}
if (terminal) save(terminal)
if (typeof data.session_id === 'string') save('session-' + data.session_id)
if (process.env.CHATDECK_STATUSLINE_TEXT === '1') {
  const m = data.model && data.model.display_name
  const ctx = data.context_window && data.context_window.used_percentage
  process.stdout.write([m, ctx != null ? 'ctx ' + Math.round(ctx) + '%' : null].filter(Boolean).join(' · '))
}
