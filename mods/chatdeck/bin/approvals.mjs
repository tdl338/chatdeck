// Tracking approvals and denials. Pure: no imports (the mod, the gate, `team stats` and the tests all use it).
// What is recorded (chatdeck-data/approvals.jsonl, one JSON line each): a NORMALISED command class (never the command, its arguments, a path or file contents),
// the outcome, who decided, the team and member, and for a permission prompt how long it waited.
//   { t, ev: 'answer', team, member, tool, cls, outcome: allow | allow-always | deny | other | resolved, by: person | terminal, waitMs }   a permission prompt in a chat card
//   { t, ev: 'gate',   team, member, tool, cls, rule: push|pr|release|install|rm, outcome: deny | ask | allow, by: rule | policy | decision }  the task-board gate's fixed rules
//   { t, ev: 'seen',    team, member, kind, tool }   the watchdog first saw a member stopped on a prompt in its terminal (any terminal, not only one open in the chat view)
//   { t, ev: 'blocked', team, member, kind, tool, waitMs, by: 'terminal' }   that stop ended (answered there, or by auto mode; who is not visible to the watchdog)
//   kind: permission | startup (trust or MCP prompt before the first turn) | question | other. tool: the tool word of the prompt text, never its command or folder.
// Rollups (rollup) and suggestions (candidates) only ever SUGGEST: nothing is added to anyone's rules.

export const CANDIDATE_MIN = 5 // approvals of a class, none ever denied, before it is suggested
// Classes too broad to suggest as an allow rule, whatever the count: they run whatever they are given.
export const BROAD = new Set(['node', 'python', 'python3', 'bash', 'sh', 'zsh', 'ruby', 'perl', 'eval', 'sudo', 'rm', 'rmdir', 'chmod', 'chown', 'dd', 'curl', 'wget', 'ssh', 'xargs', 'env', 'exec', 'npx', 'make', 'unknown'])
const WITH_SUB = new Set(['git', 'gh', 'npm', 'pnpm', 'yarn', 'docker', 'kubectl', 'cargo', 'go', 'brew', 'pip', 'pip3', 'hc', 'team', 'herdr-app', 'systemctl', 'launchctl'])
const WRAPPERS = new Set(['sudo', 'command', 'nohup', 'time', 'exec', 'nice', 'builtin'])

// Split into simple commands at && || ; | and newline that are OUTSIDE quotes, each as its words (quotes removed). An unclosed quote swallows the rest of its command.
function simpleCommands(text) {
  const cmds = []; let cur = [], w = '', has = false, q = null, drop = false // drop: this word is where a redirect goes, not part of the command
  const endWord = () => { if (has) { if (!drop) cur.push(w); drop = false } w = ''; has = false }
  const endCmd = () => { endWord(); drop = false; if (cur.length) cmds.push(cur); cur = [] }
  const s = String(text)
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q) { if (c === q) q = null; else w += c; continue }
    if (c === '"' || c === "'") { q = c; has = true; continue }
    if (c === '\\') { i++; if (i < s.length) { w += s[i]; has = true } continue }
    if (c === '>' || c === '<' || (c === '&' && s[i + 1] === '>')) { // > file, 2>&1, &> file
      if (/^\d+$/.test(w)) { w = ''; has = false } endWord(); drop = true
      while (i + 1 < s.length && /[<>&|]/.test(s[i + 1])) i++
      continue
    }
    if (c === '&' || c === '|' || c === ';' || c === '\n') { endCmd(); if ((c === '&' || c === '|') && s[i + 1] === c) i++; continue }
    if (/\s/.test(c)) { endWord(); continue }
    w += c; has = true
  }
  endCmd(); return cmds
}
// A word that goes into a class must look like a program or subcommand name, whatever it was quoted as.
const safeWord = (x) => (/^[a-z0-9][a-z0-9._+-]{0,29}$/i.test(String(x || '')) ? String(x).toLowerCase() : null)

/** One simple command (words) -> its class: "git push", "npm test", "ls", "node <script>". No paths, no values. */
function oneClass(w) {
  let i = 0
  while (i < w.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w[i]) || WRAPPERS.has(w[i]) || w[i] === 'env')) i++
  const sudo = w.slice(0, i).includes('sudo')
  const base = safeWord(String(w[i] || '').replace(/^.*[\\/]/, ''))
  if (!base) return 'unknown'
  const rest = w.slice(i + 1)
  let cls = base
  if (WITH_SUB.has(base)) {
    let j = 0
    while (j < rest.length && rest[j].startsWith('-')) j += /^-[Cc]$|^--(git-dir|work-tree|namespace|repo|hostname)$|^-R$/.test(rest[j]) ? 2 : 1
    if (/^[a-z][a-z0-9:-]*$/i.test(rest[j] || '') && safeWord(rest[j])) cls = base + ' ' + rest[j].toLowerCase()
    if (base === 'gh' && /^(pr|issue|release|repo|run|workflow|api)$/.test(rest[j] || '') && /^[a-z]+$/.test(rest[j + 1] || '')) cls = 'gh ' + rest[j] + ' ' + rest[j + 1]
  } else if (/^(node|python3?|ruby|perl|bash|sh|zsh)$/.test(base)) {
    const arg = rest.find((a) => !a.startsWith('-'))
    cls = rest.some((a) => /^-[a-z]*[ec]$/.test(a)) ? base + ' -e' : arg ? base + ' <script>' : base
  }
  return (sudo ? 'sudo ' : '') + cls
}
/** A shell command -> class of its first one or two simple commands, joined with " | " (a pipeline or && chain). Compound: more than two are marked "+". */
export function commandClass(command) {
  const text = String(command || '')
  const parts = simpleCommands(text)
  if (!parts.length) return 'unknown'
  const cls = [...new Set(parts.slice(0, 2).map((p) => oneClass(p)))]
  return cls.join(' | ') + (parts.length > 2 ? ' +' : '')
}
/** A permission dialog (bin/dialog.mjs parseDialog's context, its first line the tool) -> { tool, cls }. */
export function dialogClass(context) {
  const lines = String(context || '').split('\n').map((l) => l.trim()).filter(Boolean)
  const title = (lines[0] || '').toLowerCase()
  if (/^bash\b|^command\b|^shell\b/.test(title)) return { tool: 'Bash', cls: commandClass(lines[1] || '') }
  const m = /^(edit|update|create|write|read|fetch|search|web|notebook|glob|grep|task|mcp)\b/.exec(title)
  const tool = !m ? (title.split(/\s+/)[0] || 'unknown').replace(/[^a-z0-9_-]/g, '').slice(0, 20) || 'unknown' : ({ edit: 'Edit', update: 'Edit', create: 'Write', write: 'Write', read: 'Read', fetch: 'WebFetch', web: 'WebFetch', search: 'WebSearch', notebook: 'NotebookEdit', glob: 'Glob', grep: 'Grep', task: 'Task', mcp: 'MCP' })[m[1]]
  return { tool, cls: tool }
}
/** What an option of a permission dialog means. */
export function answerKind(label) {
  const l = String(label || '').trim()
  if (/^(no|deny|reject|cancel|don'?t)\b/i.test(l)) return 'deny'
  if (/don'?t ask again|always allow|allow all|for (this|the rest of the) session|during this session|\bevery time\b/i.test(l)) return 'allow-always'
  if (/^(yes|allow|proceed|approve|ok)\b/i.test(l)) return 'allow'
  return 'other'
}
/** True when the dialog is a permission prompt (a yes and a no among its options), not a question to the person. */
export const isPermission = (d) => Boolean(d && Array.isArray(d.options) && d.options.some((o) => answerKind(o.label) === 'deny') && d.options.some((o) => /^allow|allow-always$/.test(answerKind(o.label))))
export const ruleClass = (kind, text) => ({ push: 'git push', pr: 'gh pr', release: 'gh release', install: 'write to the installed Chatdeck', rm: 'rm -r' })[kind] || commandClass(text)

/** The lifecycle of the permission prompt a chat card shows, per terminal. `log(entry)` is called with each finished prompt (without time or who: the caller adds them).
 *  note(addr, dialog): the dialog is on screen (a different permission prompt than the one noted before ends that one as resolved elsewhere).
 *  answered(addr, option): the person pressed an option.   gone(addr): the dialog is no longer on screen and no button of ours was used. */
export function tracker(log, now = Date.now) {
  const shown = new Map()
  const done = (addr, outcome, by) => { const c = shown.get(addr); if (!c) return; shown.delete(addr); log(addr, { ev: 'answer', tool: c.tool, cls: c.cls, outcome, by, waitMs: now() - c.at }) }
  return {
    /** A button's key is on its way: until it is known how that went, the prompt going away is not somebody else's answer. */
    hold(addr, on) { const c = shown.get(addr); if (c) c.held = on },
    note(addr, d) {
      if (!isPermission(d) || (shown.get(addr) || {}).held) return
      const key = (d.context || '') + '\0' + d.question, c = shown.get(addr)
      if (c && c.key === key) return
      if (c) done(addr, 'resolved', 'terminal')
      shown.set(addr, { key, at: now(), ...dialogClass(d.context) })
    },
    answered(addr, o) { done(addr, answerKind(o && o.label), 'person') },
    gone(addr) { if (!(shown.get(addr) || {}).held) done(addr, 'resolved', 'terminal') },
    open: () => shown.size,
  }
}

const med = (xs) => { const s = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b); if (!s.length) return null; const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2 }

/** The rollup over entries. opts: from, to (ms; window), team (one team or null for all), tasks (completed in the window, for "per task"), min (candidate threshold). */
export function rollup(entries, opts = {}) {
  const from = opts.from ?? 0, to = opts.to ?? Infinity, min = opts.min ?? CANDIDATE_MIN
  const mine = entries.filter((e) => !opts.team || e.team === opts.team)
  const inWin = (e) => { const t = Date.parse(e.t); return t >= from && t < to }
  const win = mine.filter(inWin)
  const answers = win.filter((e) => e.ev === 'answer'), person = answers.filter((e) => ['allow', 'allow-always', 'deny', 'other'].includes(e.outcome)), gate = win.filter((e) => e.ev === 'gate')
  const yes = person.filter((e) => e.outcome === 'allow' || e.outcome === 'allow-always').length, no = person.filter((e) => e.outcome === 'deny').length
  // classes over everything recorded (a denial long ago still counts)
  const byClass = {}
  for (const e of mine) {
    if (e.ev !== 'answer' || !['allow', 'allow-always', 'deny'].includes(e.outcome)) continue
    const c = (byClass[e.cls] = byClass[e.cls] || { cls: e.cls, tool: e.tool, approved: 0, denied: 0 })
    e.outcome === 'deny' ? c.denied++ : c.approved++
  }
  const classes = Object.values(byClass).sort((a, b) => b.approved + b.denied - (a.approved + a.denied))
  const always = classes.filter((c) => c.approved >= min && c.denied === 0)
  const sug = (c) => !BROAD.has(String(c.cls).split(' ')[0]) && !/ \+$| \| /.test(c.cls) && c.cls !== 'unknown'
  const gateBy = {}; for (const e of gate) { const k = e.rule + ':' + e.outcome + (e.by && e.by !== 'rule' ? ' (' + e.by + ')' : ''); gateBy[k] = (gateBy[k] || 0) + 1 }
  return {
    team: opts.team || 'all', from, to, prompts: answers.length, answered_by_person: person.length, resolved_elsewhere: answers.length - person.length,
    approval_rate_pct: yes + no ? Math.round(100 * yes / (yes + no)) : null, approved: yes, denied: no,
    median_wait_s: (() => { const m = med(person.map((e) => e.waitMs)); return m == null ? null : Math.round(m / 100) / 10 })(),
    prompts_per_task: opts.tasks ? Math.round(10 * answers.length / opts.tasks) / 10 : null, tasks: opts.tasks ?? null,
    gate: gateBy, gate_total: gate.length,
    classes: classes.slice(0, 30), always_approved: always.map((c) => c.cls),
    candidates: always.filter(sug).map((c) => ({ cls: c.cls, approved: c.approved })), ever_denied: classes.filter((c) => c.denied > 0).map((c) => ({ cls: c.cls, denied: c.denied, approved: c.approved })),
    note: 'Suggestions only: nothing is added to anyone\'s rules. A class is a candidate after ' + min + ' approvals with no denial; broad classes (interpreters, rm, sudo, ...) and anything ever denied are never suggested.',
  }
}

export function rollupText(r, { days = 7 } = {}) {
  if (!r.prompts && !r.gate_total) return 'Approvals (' + days + ' days, ' + r.team + '): nothing recorded yet. Permission prompts answered in a Chatdeck chat card and the gate\'s rule hits are logged from now on.'
  const L = ['Approvals (' + days + ' days, ' + r.team + '): ' + r.prompts + ' permission prompt' + (r.prompts === 1 ? '' : 's') + (r.prompts_per_task != null ? ', ' + r.prompts_per_task + ' per task' : '') + '; ' + r.answered_by_person + ' answered by the person' + (r.resolved_elsewhere ? ', ' + r.resolved_elsewhere + ' resolved in the terminal' : '')
    + (r.approval_rate_pct != null ? '; ' + r.approval_rate_pct + '% approved (' + r.approved + ' yes, ' + r.denied + ' no)' : '') + (r.median_wait_s != null ? '; median wait ' + r.median_wait_s + ' s' : '')]
  if (r.gate_total) L.push('  Gate: ' + Object.entries(r.gate).map(([k, n]) => n + ' ' + k).join(', '))
  if (r.candidates.length) L.push('  Candidates for allow rules (approved ' + CANDIDATE_MIN + '+ times, never denied): ' + r.candidates.map((c) => c.cls + ' (' + c.approved + ')').join(', '))
  const broad = r.always_approved.filter((c) => !r.candidates.some((x) => x.cls === c)); if (broad.length) L.push('  Always approved but too broad to suggest: ' + broad.join(', '))
  if (r.ever_denied.length) L.push('  Ever denied (never suggested): ' + r.ever_denied.map((c) => c.cls + ' (' + c.denied + ' no, ' + c.approved + ' yes)').join(', '))
  L.push('  ' + r.note)
  return L.join('\n')
}
export const parseLines = (text) => String(text || '').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)

/** What kind of stop a watchdog status is. */
export const blockKind = (kind) => /startup/i.test(kind || '') ? 'startup' : /permission/i.test(kind || '') ? 'permission' : /question|ask/i.test(kind || '') ? 'question' : 'other'
/** The tool word of a status message such as "Claude needs your permission to use Bash": just that word, never a command or a path. */
export const blockTool = (msg) => { const m = /\buse\s+([A-Za-z_][\w-]{0,19})/.exec(String(msg || '')); return m ? m[1] : 'unknown' }
/** Blocked-member tracker for the watchdog: seen() each tick a member is stopped, clear() each tick it is not. log(entry) gets `seen` once per stop and `blocked` (with waitMs) when it ends. */
export function blockTracker(log, now = Date.now) {
  const open = new Map()
  return {
    seen(member, kind, msg) { if (open.has(member)) return; const e = { kind: blockKind(kind), tool: blockTool(msg) }; open.set(member, { ...e, at: now() }); log({ ev: 'seen', member: member.split('/').pop(), ...e }) },
    clear(member) { const c = open.get(member); if (!c) return; open.delete(member); log({ ev: 'blocked', member: member.split('/').pop(), kind: c.kind, tool: c.tool, waitMs: now() - c.at, by: 'terminal' }) },
    open: () => open.size,
  }
}
/** Summary of seen/blocked entries: per kind and tool: count, median and max wait; and the share of stops the person could not have skipped (all of them: only they answer). */
export function promptsRollup(entries, { from = 0, team = null } = {}) {
  const win = entries.filter((e) => (e.ev === 'seen' || e.ev === 'blocked') && (!team || e.team === team) && Date.parse(e.t) >= from)
  const ended = win.filter((e) => e.ev === 'blocked'), by = {}
  for (const e of ended) { const k = e.kind + (e.tool && e.tool !== 'unknown' ? ':' + e.tool : ''); (by[k] = by[k] || []).push(e.waitMs) }
  const rows = Object.entries(by).map(([k, w]) => ({ what: k, n: w.length, median_s: Math.round(med(w) / 100) / 10, max_s: Math.round(Math.max(...w.filter((x) => typeof x === 'number'), 0) / 100) / 10 })).sort((a, b) => b.n - a.n)
  const members = {}; for (const e of win.filter((x) => x.ev === 'seen')) members[e.member] = (members[e.member] || 0) + 1
  return { seen: win.filter((e) => e.ev === 'seen').length, ended: ended.length, still_open: Math.max(0, win.filter((e) => e.ev === 'seen').length - ended.length), rows, members }
}
export function promptsText(r, label) {
  if (!r.seen) return 'Prompts (' + label + '): none recorded yet. The watchdog logs every stop of a member on a prompt from now on.'
  return ['Prompts (' + label + '): ' + r.seen + ' stops (' + r.ended + ' ended, ' + r.still_open + ' open)', ...r.rows.map((x) => '  ' + x.what + ': ' + x.n + ', median wait ' + x.median_s + ' s, longest ' + x.max_s + ' s'), '  by member: ' + (Object.entries(r.members).map(([m, n]) => m + ' ' + n).join(', ') || 'none'), '  Wait is measured at the watchdog\'s 20 s tick; who answered is not visible there (the person in the terminal, or auto mode).'].join('\n')
}
