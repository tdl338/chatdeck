// Fixed, deterministic rules for the task-board gate (taskgate.mjs), for every tool call of every member and the lead: no Jev, no network.
// Unless the person has said otherwise in the conversation (the lead records it with `team decided "allow push"`), these are refused:
//   push      git push
//   pr        gh pr create | merge
//   release   gh release ... (list and view are read-only and pass)
//   install   writes under ~/.config/herdr-app (the installed Chatdeck) or ~/.local/bin; except the caller's own team documents
//             (chatdeck-data/teams/<its team>/specs and scout)
// and this one is put to the person as a question (the tool's own permission prompt) instead of being refused:
//   rm        rm -r / -rf of anything outside the member's worktree (or its folder) and the temp folder; team branches --prune (not --dry)
// A decision is a line "allow <kind>[, <kind>...]" or "allow all" (kinds as above); a later "forbid <kind>" takes it back. Everything else passes.
import { homedir, tmpdir } from 'node:os'
import { resolve, sep, join, dirname, isAbsolute } from 'node:path'

export const KINDS = ['push', 'pr', 'release', 'install', 'rm']

/** The kinds the person allowed, from the team's decisions (oldest first, so a later forbid wins). */
export function allowedKinds(decisions) {
  const on = new Set()
  for (const d of decisions || []) {
    for (const line of String(d.text || '').split('\n')) {
      const p = parseDecision(line)
      if (!p) continue
      for (const k of p.kinds) p.verb === 'allow' ? on.add(k) : on.delete(k)
    }
  }
  return on
}

/**
 * One decision line as { verb: 'allow' | 'forbid', kinds, note }, or null when it is not a permission decision. The verb and the kinds are read at the
 * start of the line ("allow push, pr", "allow all", "forbid install and rm"); whatever follows is a note and does not matter ("allow install (the person said
 * so in chat)", "forbid install -- after install-dev x"). A word that is not a kind right after the verb ("allow installation", "allow nothing") is no decision.
 */
export function parseDecision(line) {
  const m = /^\s*(allow|forbid)\s+(.*)$/i.exec(String(line || '').split(/\s+--(?:\s|$)/)[0] || '')
  if (!m) return null
  const kinds = new Set(); let all = false
  const re = /^(all|push|pr|release|install|rm)\b(?![-\w])\s*/i
  let rest = m[2]
  for (;;) {
    const k = re.exec(rest)
    if (!k) break
    const w = k[1].toLowerCase(); if (w === 'all') all = true; else kinds.add(w)
    rest = rest.slice(k[0].length)
    const sep = /^(?:,|&|\band\b|\+|\/)?\s*/i.exec(rest) // another kind may follow
    if (!re.test(rest.slice(sep[0].length))) break
    rest = rest.slice(sep[0].length)
  }
  if (!all && !kinds.size) return null
  return { verb: m[1].toLowerCase(), kinds: all ? [...KINDS] : KINDS.filter((x) => kinds.has(x)), note: rest.replace(/^[\s.:;,!(-]+|[\s)]+$/g, '').trim() }
}

/**
 * The permissions now, in one line, for the lead: "install: standing P1; push, pr, release: closed". A kind the person allowed is "allowed", a kind
 * a standing authorization covers (install, rm) is "standing P<n>", the rest is "closed" (rm "asks": the person is asked each time).
 * standing: the active policies that apply to the team ({ id, kind }).
 */
export function permissionsText(allowed, standing = []) {
  const groups = new Map()
  for (const k of KINDS) {
    const sp = !allowed.has(k) && standing.find((p) => p.kind === k)
    const state = allowed.has(k) ? 'allowed' : sp ? 'standing ' + sp.id : k === 'rm' ? 'asks' : 'closed'
    if (!groups.has(state)) groups.set(state, [])
    groups.get(state).push(k)
  }
  const order = ['allowed', ...[...groups.keys()].filter((x) => x.startsWith('standing')), 'closed', 'asks']
  return order.filter((x) => groups.has(x)).map((x) => groups.get(x).join(', ') + ': ' + x).join('; ')
}
/** The kinds whose state differs between two sets: [{ kind, now: 'allowed' | 'closed' }] (what a decision actually changed). */
export const changedKinds = (before, after) => KINDS.filter((k) => before.has(k) !== after.has(k)).map((k) => ({ kind: k, now: after.has(k) ? 'allowed' : 'closed' }))

// ---- Heredocs --------------------------------------------------------------------------------------------------
// A heredoc body is text, not commands, but only when what reads it does not run it. An ALLOWLIST: the body is skipped only for cat and tee
// (and for `git commit|tag -m "$(cat <<'EOF' ...)"`), when the heredoc is not piped on to anything, and when the body cannot run anything itself
// (quoted delimiter, or no $( ` ${ in it). Every other reader (sh, bash, env, eval, xargs, awk, python, ssh, an unknown command ...) keeps its body
// read as commands, exactly as before. Where in doubt (no terminator line, an open quote or parenthesis we cannot read) nothing is skipped.
// What may follow the heredoc operator on its line: nothing, plain file redirects (> f, >> f, 2>&1), or the ) (and quote) that closes a git commit -m "$(...".
const HEREDOC_REST = /^\s*(?:(?:\d?>>?\s*[\w.\/~@%+=:,-]+|\d?>&\d)(?:\s+|$))*\)?"?\s*$/
const DATA_READERS = new Set(['cat', 'tee'])
function heredocConsumerOk(prefix) {
  // walk the line up to the "<<": quotes, $( ( and backticks; segs[k] is where the current simple command starts at nesting level k
  const stack = []; let q = null, seg = 0
  const segs = [0]
  for (let i = 0; i < prefix.length; i++) {
    const c = prefix[i]
    if (q === "'") { if (c === "'") q = null; continue }
    if (c === '\\') { i++; continue }
    if (q === '"') { if (c === '"') q = null; else if (c === '$' && prefix[i + 1] === '(') { stack.push({ type: '$(', at: i, q }); q = null; segs.push(i + 2); i++ } else if (c === '`') return false; continue }
    if (c === "'" || c === '"') { q = c; continue }
    if (c === '`') return false
    if (c === '(') { stack.push({ type: '(', at: i, q }); segs.push(i + 1); continue }
    if (c === ')') { const o = stack.pop(); if (!o) return false; segs.pop(); q = o.q; continue }
    if (c === ';' || c === '|' || c === '&') segs[segs.length - 1] = i + 1
  }
  if (q) return false
  const words = (t) => stripWrappers((simpleCommands(t)[0] || []))
  const inner = words(prefix.slice(segs[segs.length - 1]))
  if (!inner.length || !DATA_READERS.has(inner[0].replace(/^.*\//, '')) || inner[0] !== inner[0].replace(/^.*\//, '')) return false
  if (!stack.length) return true
  if (stack.length !== 1 || stack[0].type !== '$(') return false
  const outer = (simpleCommands(prefix.slice(segs[0], stack[0].at))[0] || [])
  if (outer[0] !== 'git') return false
  let i = 1; while (i < outer.length && outer[i].startsWith('-')) i += /^-[Cc]$|^--(git-dir|work-tree|namespace)$/.test(outer[i]) ? 2 : 1
  return outer[i] === 'commit' || outer[i] === 'tag'
}
/** text with the bodies of heredocs that only feed a data reader taken out (see above). */
export function stripHeredocs(text) {
  const s = String(text); if (!s.includes('<<')) return s
  let out = '', q = null, lineStart = 0, pending = []
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q) { if (c === q) q = null; else if (c === '\\' && q === '"') { out += c; i++; if (i < s.length) out += s[i]; continue } ; out += c; continue }
    if (c === '"' || c === "'") { q = c; out += c; continue }
    if (c === '\\') { out += c; i++; if (i < s.length) out += s[i]; continue }
    if (c === '<' && s[i + 1] === '<' && s[i + 2] !== '<' && s[i - 1] !== '<') {
      const m = /^<<(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|([\w.-]+))/.exec(s.slice(i))
      if (m) {
        const quoted = m[2] != null || m[3] != null
        const restOfLine = s.slice(i + m[0].length).split('\n')[0]
        const ok = heredocConsumerOk(s.slice(lineStart, i)) && HEREDOC_REST.test(restOfLine)
        pending.push({ delim: m[2] ?? m[3] ?? m[4], dash: m[1] === '-', quoted, ok })
        out += m[0]; i += m[0].length - 1; continue
      }
    }
    out += c
    if (c === '\n') {
      for (const h of pending) {
        // the body: the lines up to the first line that is exactly the delimiter (<<- ignores leading tabs); none found: nothing is skipped
        const rest = s.slice(i + 1), lines = rest.split('\n'); let n = -1
        for (let k = 0; k < lines.length; k++) if ((h.dash ? lines[k].replace(/^\t+/, '') : lines[k]) === h.delim) { n = k; break }
        if (n < 0) break
        const body = lines.slice(0, n).join('\n'), consumed = lines.slice(0, n + 1).join('\n').length + (n + 1 < lines.length ? 1 : 0)
        if (h.ok && (h.quoted || !/\$\(|`|\$\{/.test(body))) { i += consumed } else { out += rest.slice(0, consumed); i += consumed }
      }
      pending = []; lineStart = out.length
    }
  }
  return out
}

// One shell command into its simple commands, each as words (quotes removed), separators: ; & | && || newline. bash -c '...' is read too.
export function simpleCommands(text, depth = 0) {
  const cmds = []; let words = [], cur = '', has = false, q = null
  const endWord = () => { if (has) words.push(cur); cur = ''; has = false }
  const endCmd = () => { endWord(); if (words.length) cmds.push(words); words = [] }
  const s = stripHeredocs(text)
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q) { if (c === q) q = null; else if (c === '\\' && q === '"' && i + 1 < s.length) { cur += s[++i] } else cur += c; continue }
    if (c === '"' || c === "'") { q = c; has = true; continue }
    if (c === '\\' && i + 1 < s.length) { cur += s[++i]; has = true; continue }
    if (c === ';' || c === '\n' || c === '|' || c === '(' || c === ')' || c === '`') { endCmd(); continue }
    if (c === '&') { if (s[i + 1] === '>' || s[i - 1] === '>' ) { cur += c; has = true } else endCmd(); continue }
    if (/\s/.test(c)) { endWord(); continue }
    cur += c; has = true
  }
  endCmd()
  if (depth < 2) for (const w of cmds.slice()) { // sh -c "<script>" and the like
    const i = w.findIndex((x, k) => /^(ba|z|da|k)?sh$/.test(x.replace(/^.*\//, '')) && /^-[a-z]*c$/.test(w[k + 1] || ''))
    if (i >= 0 && w[i + 2]) cmds.push(...simpleCommands(w[i + 2], depth + 1))
  }
  return cmds
}

const stripWrappers = (w) => { // sudo, env A=1, command, nohup, time, xargs-less: the real command and its arguments
  let i = 0
  while (i < w.length && (/^(sudo|command|nohup|time|exec|nice|builtin)$/.test(w[i]) || w[i] === 'env' || /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[i]) || (w[i - 1] === 'env' && w[i].startsWith('-')))) i++
  return w.slice(i)
}
/** team check [--team <id>] [--] <command...> runs <command> itself: its words, or null when w is not that. */
export function teamCheckInner(w) {
  const base = (x) => String(x || '').replace(/^.*\//, '')
  let j = /^(team|team\.cmd|team\.mjs)$/.test(base(w[0])) ? 1 : w[0] === 'node' && /(^|\/)team\.mjs$/.test(w[1] || '') ? 2 : 0
  if (!j) return null
  if (w[j] === '--team') j += 2
  if (w[j] !== 'check') return null
  j++; if (w[j] === '--team') j += 2; if (w[j] === '--') j++
  return w.slice(j)
}
/** The commands a text runs, with a team check replaced by the command it runs (a one-word argument is a shell line: every command in it). */
export function withChecks(cmds, depth = 0) {
  return cmds.flatMap((raw) => {
    const inner = depth < 4 ? teamCheckInner(stripWrappers(raw)) : null
    if (!inner) return [raw]
    return withChecks(simpleCommands(inner.length === 1 ? inner[0] : inner.map((x) => (/^[\w@%+=:,./-]+$/.test(x) ? x : "'" + x.replace(/'/g, "'\\''") + "'")).join(' ')), depth + 1)
  })
}
const expand = (p, home, env) => {
  const h = home
  let x = String(p).replace(/^~(?=\/|$)/, h).replace(/^\$\{?HOME\}?(?=\/|$)/, h)
  if (env && env.HERDR_APP_HOME) x = x.replace(/^\$\{?HERDR_APP_HOME\}?(?=\/|$)/, env.HERDR_APP_HOME)
  return x
}
// Variables a command sets itself and temp-folder variables, so that rm -rf "$TMPDIR/x" and D=$(mktemp -d); ...; rm -rf "$D" are read for what they delete.
// Values: NAME=/path, NAME=$(mktemp ...), NAME=`mktemp ...`; $TMPDIR and ${TMPDIR:-/tmp} come from the environment. Anything else stays unresolved.
export function variablesOf(text, tmp, env = {}, home = homedir()) {
  const vars = new Map(), tmpRoot = env.TMPDIR || tmp || tmpdir()
  const sub = (v) => { let x = String(v); for (let i = 0; i < 3 && /\$/.test(x); i++) x = x.replace(/\$\{(\w+)(?::-([^}]*))?\}|\$(\w+)/g, (m, a, d, b) => { const n = a || b; return n === 'TMPDIR' ? tmpRoot : vars.has(n) ? vars.get(n) : d != null ? d : m }); return x }
  const re = /(?:^|[\s;&|(])(?:export\s+|local\s+)?([A-Za-z_]\w*)=(\$\(\s*mktemp\b[^)]*\)|`\s*mktemp\b[^`]*`|"[^"]*"|'[^']*'|[^\s;&|()]*)/g
  for (const m of String(text).matchAll(re)) {
    const v = m[2]
    if (/^(\$\(|`)\s*mktemp\b/.test(v)) { // a new file or folder: in -p <dir>, --tmpdir=<dir>, an absolute template's folder, else in the temp folder
      const w = (simpleCommands(v.replace(/^\$\(|\)$|^`|`$/g, ''))[0] || []).slice(1)
      let dir = tmpRoot, tmpl = null
      for (let i = 0; i < w.length; i++) { if (w[i] === '-p' || w[i] === '--tmpdir') { dir = w[i + 1] && !w[i + 1].startsWith('-') ? w[++i] : tmpRoot } else if (w[i].startsWith('--tmpdir=')) dir = w[i].slice(9); else if (!w[i].startsWith('-')) tmpl = w[i] }
      vars.set(m[1], join(tmpl && isAbsolute(sub(tmpl)) ? dirname(sub(tmpl)) : sub(dir), 'mktemp-new'))
    } else vars.set(m[1], sub(v.replace(/^(["'])(.*)\1$/, '$2')))
  }
  return { vars, sub }
}
const inside = (p, dir) => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep)

/**
 * { kind, action: 'deny' | 'ask', message } for the first rule this tool call breaks, or null.
 * ctx: { cwd, worktree (the member's own, if it has one), home, env, tmp, allowed: Set of kinds, team (the caller's team id: its specs/ and scout/ folders may be written) }
 */
export function checkRules(tool, ti, ctx) {
  const home = ctx.home || homedir(), env = ctx.env || {}, allowed = ctx.allowed || new Set()
  const protectedDirs = [join(env.HERDR_APP_HOME || join(home, '.config', 'herdr-app')), join(home, '.config', 'herdr-app'), join(home, '.local', 'bin')]
  // A team session may write the documents of its own team (chatdeck-data/teams/<its team>/specs and scout), not code and not another team's folder.
  const docDirs = ctx.team && /^[\w.-]+$/.test(ctx.team) && ctx.team !== '.' && ctx.team !== '..' ? protectedDirs.slice(0, 2).flatMap((d) => ['specs', 'scout'].map((x) => join(d, 'chatdeck-data', 'teams', ctx.team, x))) : []
  const isProtected = (p, base) => { if (base === null) return false; const a = resolve(base || ctx.cwd || '/', expand(p, home, env)); return protectedDirs.some((d) => inside(a, d)) && !docDirs.some((d) => inside(a, d)) }
  // A standing policy (bin/policy.mjs, via ctx.policy) can relax install and rm for a target it names; push, pr and release never. ctx.policyUsed logs the use.
  const hit = (kind, action, message, target) => {
    if (allowed.has(kind)) return null
    if (target && (kind === 'install' || kind === 'rm') && typeof ctx.policy === 'function') { const p = ctx.policy({ kind, target }); if (p) { if (typeof ctx.policyUsed === 'function') ctx.policyUsed(p, { kind, target }); return null } }
    return { kind, action, message }
  }
  const targetOf = (p, base) => (base === null || /\$|`|\*\*/.test(String(p)) ? null : resolve(base || ctx.cwd || '/', expand(p, home, env)))
  const how = (kind) => ' If the person wants this, they say so in the conversation and the lead records it: team decided "allow ' + kind + '".'

  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    const p = ti.file_path || ti.notebook_path
    if (p && isProtected(p)) return hit('install', 'deny', 'Not written: ' + p + ' is in the installed Chatdeck / the person\'s own bin folder, which a team session does not change.' + how('install'), targetOf(p))
    return null
  }
  const text = tool === 'Bash' || tool === 'PowerShell' ? String(ti.command || '') : tool === 'REPL' ? [...String(ti.code || '').matchAll(/\$`([^`]*)`/g)].map((m) => m[1]).join(' ; ') : ''
  if (!text) return null
  // The fast way out: nothing in the text that any rule is about.
  if (!/\bpush\b|\bgh\b|\brm\b|\bbranches\b|herdr-app|\.local\/bin|HERDR_APP_HOME/.test(text)) return null
  const { sub } = variablesOf(text, ctx.tmp, env, home)
  let cur = ctx.cwd || '/' // where this command runs: a cd earlier in the same text moves it (null: somewhere we cannot tell)
  for (const raw of withChecks(simpleCommands(text))) {
    const w = stripWrappers(raw); if (!w.length) continue
    const cmd = w[0].replace(/^.*\//, ''), args = w.slice(1)
    if (cmd === 'cd' || cmd === 'pushd' || cmd === 'Set-Location') { const d = args.find((a) => !a.startsWith('-')); const dd = d ? expand(sub(d), home, env) : null; cur = dd && !/\$|`/.test(dd) && (cur || isAbsolute(dd)) ? resolve(cur || '/', dd) : null; continue }
    if (cmd === 'git') {
      let i = 0; while (i < args.length && args[i].startsWith('-')) i += /^-[Cc]$|^--(git-dir|work-tree|namespace)$/.test(args[i]) ? 2 : 1
      if (args[i] === 'push' && !args.includes('--dry-run') && !args.includes('-n')) { const r = hit('push', 'deny', 'Not run: git push. A team session never pushes unless the person said so.' + how('push')); if (r) return r }
    }
    if (cmd === 'gh') {
      const sub = args.filter((a, i) => !a.startsWith('-') && !/^(-R|--repo|--hostname)$/.test(args[i - 1] || '')).slice(0, 2)
      if (sub[0] === 'pr' && (sub[1] === 'create' || sub[1] === 'merge')) { const r = hit('pr', 'deny', 'Not run: gh pr ' + sub[1] + '. A team session never opens or merges a pull request unless the person said so.' + how('pr')); if (r) return r }
      if (sub[0] === 'release' && !/^(list|view)$/.test(sub[1] || '')) { const r = hit('release', 'deny', 'Not run: gh release. A team session never releases unless the person said so.' + how('release')); if (r) return r }
    }
    // team branches --prune deletes local branches: asked like rm -r (the person confirms), unless it is only --dry
    if (/^(team|team\.cmd|team\.mjs)$/.test(cmd) || (cmd === 'node' && /(^|\/)team\.mjs$/.test(args[0] || ''))) {
      const k = args.indexOf('branches')
      if (k >= 0 && args.slice(0, k).every((x, j) => x.startsWith('-') || /(^|\/)team\.mjs$/.test(x) || args[j - 1] === '--team') && args.includes('--prune') && !args.includes('--dry') && !args.includes('--dry-run')) { const r = hit('rm', 'ask', 'team branches --prune deletes local git branches: the person is asked before it runs (team branches --prune --dry only lists them).'); if (r) return r }
    }
    if (cmd === 'rm' || cmd === 'rmdir' || cmd === 'Remove-Item') {
      const recursive = args.some((a) => /^-[a-zA-Z]*[rR][a-zA-Z]*$/.test(a) || a === '--recursive' || /^-Recurse$/i.test(a))
      const targets = args.filter((a) => !a.startsWith('-'))
      if (cmd === 'rm' && recursive || cmd === 'Remove-Item' && recursive) {
        for (const t of targets) {
          const e = expand(sub(t), home, env)
          const unresolved = /\$|`|\*\*/.test(e)
          const abs = isAbsolute(e) ? resolve(e) : cur ? resolve(cur, e) : null
          const roots = [ctx.worktree || ctx.cwd, ctx.tmp || tmpdir(), env.TMPDIR, '/tmp', '/private/tmp'].filter(Boolean).map((d) => resolve(d))
          // a glob straight under a temp folder (rm -rf /tmp/*) would take other people's files too: asked
          const safe = abs && roots.some((d) => inside(abs, d) && abs !== d && !(dirname(abs) === d && /[*?[]/.test(abs.slice(d.length))))
          if (unresolved || !safe) { const r = hit('rm', 'ask', 'rm -r of ' + t + ' is outside ' + (ctx.worktree ? 'your worktree' : 'your folder') + ' and the temp folder: the person is asked before it runs.', unresolved ? null : abs); if (r) return r }
        }
      }
    }
    // Writes under the installed Chatdeck or ~/.local/bin: the target of cp/mv/install/ln is the last argument; the others write to every path they get.
    const paths = args.filter((a) => !a.startsWith('-'))
    const writes = ['rm', 'rmdir', 'touch', 'mkdir', 'chmod', 'chown', 'tee', 'truncate', 'Set-Content', 'Add-Content', 'Out-File', 'Remove-Item', 'Copy-Item', 'Move-Item'].includes(cmd) ? paths
      : ['cp', 'mv', 'install', 'ln', 'rsync'].includes(cmd) ? paths.slice(-1)
      : cmd === 'sed' && args.some((a) => /^-[a-zA-Z]*i/.test(a) || a === '--in-place') ? paths.slice(1)
      : []
    const redirects = []
    for (let i = 0; i < raw.length; i++) { // a redirect names a file it writes; >&2, 2>&1 and >&- only move a file descriptor
      const m = /^(?:\d?>>?|&>>?)(.*)$/.exec(raw[i]); if (!m) continue
      let target = m[1]
      if (/^&(?:\d+|-)$/.test(target) && /^\d?>/.test(raw[i])) continue // 2>&1, >&2, 1>&2, >&-
      if (target.startsWith('&') && /^\d?>/.test(raw[i])) target = target.slice(1) // >&file: stdout and stderr to a file
      if (!target) target = (raw[i + 1] || '').replace(/^&(?=\D)/, '')
      if (/^&(?:\d+|-)$/.test(target)) continue // 2> &1 (with a space after the >)
      redirects.push(target)
    }
    for (const p of [...writes, ...redirects]) if (p && isProtected(p, cur)) { const r = hit('install', 'deny', 'Not run: this writes to ' + p + ', in the installed Chatdeck / the person\'s own bin folder, which a team session does not change.' + how('install'), targetOf(p, cur)); if (r) return r }
  }
  return null
}
