// The hooks the helper (helper.mjs) answers for bin/chatdeck-hook: the task-board gate (taskgate.mjs) and the status
// line (statusline.mjs), run as functions on the helper's main thread instead of a node process per tool call.
// Request: headers x-hook (gate | statusline) and x-args (the script's arguments, space-separated); body: the
// member's environment (KEY=VALUE lines, see MEMBERS), a blank line, then the hook's stdin.
// Answer: 200 = exit 0 with stdout as the body; 202 = exit 2 with stderr as the body; anything else = run it yourself.
import { runGate } from './taskgate.mjs'
import { saveStatus } from './statusline.mjs'

// The member's environment: every HC_*, HERDR_* and CHATDECK_* variable, CLAUDE_CONFIG_DIR and PWD come from it, and
// the helper's own are removed first. The helper runs in its own terminal, and hc knows the calling terminal by these
// (HC_TERMINAL_ID, HC_TERMINAL_SOCKET, HC_SCOPE): a message the gate sends (asking the lead for a task) must come
// from the member, never from the helper.
const MEMBERS = (k) => /^(HC_|HERDR_|CHATDECK_)/.test(k) || k === 'CLAUDE_CONFIG_DIR' || k === 'PWD'

export async function hookRoute(req, body) {
  const kind = String(req.headers['x-hook'] || '')
  const args = String(req.headers['x-args'] || '').split(' ').filter(Boolean)
  const cut = body.indexOf('\n\n')
  const envText = cut >= 0 ? body.slice(0, cut) : ''
  const stdin = cut >= 0 ? body.slice(cut + 2) : body
  const fwd = {}
  for (const l of envText.split('\n')) { const i = l.indexOf('='); if (i > 0) fwd[l.slice(0, i)] = l.slice(i + 1) }
  const env = {}
  for (const [k, v] of Object.entries(process.env)) if (!MEMBERS(k)) env[k] = v
  for (const [k, v] of Object.entries(fwd)) if (MEMBERS(k) && v) env[k] = v
  env.HC_TERMINAL_ID = fwd.HC_TERMINAL_ID || ''
  const cwd = fwd.PWD || process.cwd()
  if (kind === 'statusline') return { name: 'statusline', status: 200, body: saveStatus(stdin, env) }
  if (kind === 'gate') {
    if (args.includes('permission-request')) return { name: 'gate', status: 500, body: 'run it yourself' } // T167: the judge takes seconds; never on the helper's thread
    let input = {}
    try { input = JSON.parse(stdin || '{}') } catch {}
    const r = runGate(args, input, env, cwd)
    if (r.code === 0) return { name: 'gate', status: 200, body: r.out }
    if (r.code === 2) return { name: 'gate', status: 202, body: r.err }
    return { name: 'gate', status: 500, body: 'exit ' + r.code }
  }
  return { name: kind || '?', status: 400, body: 'unknown hook' }
}
