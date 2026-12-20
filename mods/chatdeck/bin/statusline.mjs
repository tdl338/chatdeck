#!/usr/bin/env node
// Claude Code status line bridge for the Chatdeck layout.
// Claude Code runs this with its status JSON on stdin. It saves that JSON for
// Herdr's status bar (by terminal address and by session id) and prints nothing,
// so the in-terminal status line stays empty and Herdr's bar shows it instead.
// Set CHATDECK_STATUSLINE_TEXT=1 to also print a one-line summary.
// Also callable: saveStatus(inputText, env) returns what to print (the helper, helper.mjs, runs it this way).
import { readFileSync, writeFileSync, mkdirSync, renameSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { memberContext, tierStatus } from './tokens.mjs'

export function saveStatus(input, env = process.env) {
  let data
  try { data = JSON.parse(input) } catch { return '' }
  if (!data || typeof data !== 'object') return ''
  const home = env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
  const dir = join(home, 'chatdeck-data', 'sessions')
  try { mkdirSync(dir, { recursive: true }) } catch {}
  const terminal = env.HC_TERMINAL_ID || null
  const record = JSON.stringify({ at: new Date().toISOString(), terminal, ...data })
  const save = (name) => {
    if (!/^[\w.-]+$/.test(name)) return
    const p = join(dir, name + '.json')
    // A temporary name of its own: the helper and a script started at the same moment never share one.
    const tmp = p + '.' + process.pid + '.' + Math.random().toString(36).slice(2, 8) + '.tmp'
    try { writeFileSync(tmp, record); renameSync(tmp, p) } catch {}
  }
  if (terminal) save(terminal)
  if (typeof data.session_id === 'string') save('session-' + data.session_id)
  if (env.CHATDECK_STATUSLINE_TEXT === '1') {
    const m = data.model && data.model.display_name
    const ctx = data.context_window && data.context_window.used_percentage
    const mc = memberContext(data), ts = mc ? tierStatus(data.model && (data.model.id || data.model.display_name), mc.tokens) : null // a model priced by prompt length: say where it stands (T212)
    return [m, ctx != null ? 'ctx ' + Math.round(ctx) + '%' : null, ts && (ts.over || ts.near) ? (ts.over ? 'OVER ' : 'near ') + Math.round(ts.line / 1000) + 'k line (' + ts.factor + 'x)' : null].filter(Boolean).join(' · ')
  }
  return ''
}

if (process.argv[1] && (() => { try { return fileURLToPath(import.meta.url) === realpathSync(resolve(process.argv[1])) } catch { return false } })()) {
  let input = ''
  try { input = readFileSync(0, 'utf8') } catch {}
  const text = saveStatus(input)
  if (text) process.stdout.write(text)
}
