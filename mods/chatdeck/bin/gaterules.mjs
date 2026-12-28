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

/** R9: the kinds that are open now only because of an "allow <kind> once" decision (the latest word on that kind is a once-allow). The gate closes them after one use. */
export function onceKinds(decisions) {
  const once = new Set()
  for (const d of decisions || []) for (const line of String(d.text || '').split('\n')) {
    const p = parseDecision(line); if (!p) continue
    for (const k of p.kinds) p.verb === 'allow' && p.once ? once.add(k) : once.delete(k)
  }
  return once
}

/**
 * One decision line as { verb: 'allow' | 'forbid', kinds, note }, or null when it is not a permission decision. The verb and the kinds are read at the
 * start of the line ("allow push, pr", "allow all", "forbid install and rm"); whatever follows is a note and does not matter ("allow install (the person said
 * so in chat)", "forbid install -- after install-dev x"). A word that is not a kind right after the verb ("allow installation", "allow nothing") is no decision.
 */
export function parseDecision(line) {
  const [said, after = ''] = String(line || '').split(/\s+--(?:\s|$)/), m = /^\s*(allow|forbid)\s+(.*)$/i.exec(said || '')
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
  // "once CI is green" says when, "once this week" and "once the 0.1.23 release" say how often: only a few openings (the, CI, tests, it's ...) with their verb in the same sentence are a condition. Everything else means one use.
  const ONCE = /^[\s.:;,!(-]*(?:(?:just|only)\s+)?once\b(?!\s+(?:(?:i|we|you|they)'(?:m|re|ve)|(?:it|ci|that|everything)'s|(?:the|it|ci|qa|tests?|checks?|reviews?|that|this|everything|everyone|you|we|i|they|all|prs?|#\d+|t\d+|builds?|lint|main|staging|deploy|both|these|our|your|my)(?:\s+(?!(?:because|since|while|when|as|if|so|but|and|that|which|week|time|month|day|morning|afternoon|evening|sprint)\b)#?[\w'/]+(?:[.-]\w+)*){0,5}?\s+(?:is|are|has|have|pass(?:es|ed)?|lands?|landed|merged?|merges|finish(?:es|ed)?|succeeds?|approves?|approved))\b)/i, once = ONCE.test(rest) || ONCE.test(after)   // R9: "allow push once", "allow push (once)", "allow push -- once": open for exactly one use
  return { verb: m[1].toLowerCase(), kinds: all ? [...KINDS] : KINDS.filter((x) => kinds.has(x)), once: m[1].toLowerCase() === 'allow' && once, note: rest.replace(ONCE, '').replace(/^[\s.:;,!()-]+|[\s)]+$/g, '').trim() }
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
// T167 Tier 0 (a): a heredoc fed to a script interpreter (python3 - <<'E' ... E) is that language's code, not shell. For the rm question only, its body is
// skipped when the delimiter is quoted and the body has no way to run a shell command (SHELL_OUT). Every other rule still reads it as commands.
export const INTERPRETERS = new Set(['python', 'python3', 'node', 'ruby', 'perl', 'deno', 'bun'])
export const SHELL_OUT = /\b(?:os\.system|os\.popen|os\.exec\w*|os\.spawn\w*|subprocess|child_process|execSync|execFileSync|spawnSync|popen|shutil\.rmtree|rmSync|rmdirSync|fs\.rm\b|system\s*\(|exec\s*\(|spawn\s*\(|Deno\.(?:run|Command)|Bun\.(?:spawn|\$)|`)|%x[({\[]|\bIPC::|\bopen3\b/
function heredocConsumerOk(prefix, interp = false) {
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
  if (interp && !stack.length && inner.length && INTERPRETERS.has(inner[0].replace(/^.*\//, ''))) return 'interp'
  if (!inner.length || !DATA_READERS.has(inner[0].replace(/^.*\//, '')) || inner[0] !== inner[0].replace(/^.*\//, '')) return false
  if (!stack.length) return true
  if (stack.length !== 1 || stack[0].type !== '$(') return false
  const outer = (simpleCommands(prefix.slice(segs[0], stack[0].at))[0] || [])
  if (outer[0] !== 'git') return false
  let i = 1; while (i < outer.length && outer[i].startsWith('-')) i += /^-[Cc]$|^--(git-dir|work-tree|namespace)$/.test(outer[i]) ? 2 : 1
  return outer[i] === 'commit' || outer[i] === 'tag'
}
/** What a shell tool call runs, as the readers below take it. PowerShell: its backslash is an ordinary character (a path) and its backtick is the escape, so both are written the way sh would. */
export function shellOf(tool, ti) {
  const s = String((ti && ti.command) || ''); if (tool !== 'PowerShell') return s
  let out = '', q = null
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q === "'") { if (c === "'") q = null; out += c; continue }
    if (c === '`' && i + 1 < s.length) { i++; out += s[i] === '\n' ? ' ' : '\\' + s[i]; continue }
    if (c === '\\') { out += '\\\\'; continue }
    if (c === '"') q = q ? null : c; else if (c === "'" && !q) q = c
    out += c
  }
  return out
}
// A # that begins a word starts a comment: to the end of the line, or (inside `...`) to the backtick that ends the command it is in.
const commentAt = (s, i) => s[i] === '#' && (i === 0 || /[\s;&|()`]/.test(s[i - 1]))
const commentEnd = (s, i, inTick) => { while (i < s.length && s[i] !== '\n' && !(inTick && s[i] === '`')) i++; return i }
/** text with the bodies of heredocs that only feed a data reader taken out (see above). opts.interp: also those fed to a script interpreter (Tier 0 (a)). */
export function stripHeredocs(text, opts = {}) {
  const s = String(text); if (!s.includes('<<')) return s
  let out = '', q = null, lineStart = 0, pending = [], tick = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (q) { if (c === q) q = null; else if (c === '\\' && q === '"') { out += c; i++; if (i < s.length) out += s[i]; continue } ; out += c; continue }
    if (c === '"' || c === "'") { q = c; out += c; continue }
    if (c === '\\') { out += c; i++; if (i < s.length) out += s[i]; continue }
    if (c === '`') tick = !tick
    if (commentAt(s, i)) { const e = commentEnd(s, i, tick); out += s.slice(i, e); i = e - 1; continue }
    if (c === '<' && s[i + 1] === '<' && s[i + 2] !== '<' && s[i - 1] !== '<') {
      const m = /^<<(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|([\w.-]+))/.exec(s.slice(i))
      if (m) {
        const quoted = m[2] != null || m[3] != null
        const restOfLine = s.slice(i + m[0].length).split('\n')[0]
        const okc = heredocConsumerOk(s.slice(lineStart, i), Boolean(opts.interp)), ok = Boolean(okc) && HEREDOC_REST.test(restOfLine)
        pending.push({ delim: m[2] ?? m[3] ?? m[4], dash: m[1] === '-', quoted, ok, interp: okc === 'interp' })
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
        if (h.ok && (h.interp ? h.quoted && !SHELL_OUT.test(body) : h.quoted || !/\$\(|`|\$\{/.test(body))) { i += consumed } else { out += rest.slice(0, consumed); i += consumed }
      }
      pending = []; lineStart = out.length
    }
  }
  return out
}

// One shell command into its simple commands, each as words (quotes removed), separators: ; & | && || newline. bash -c '...' is read too.
// T180 (b): a word's quotes are taken off, so a redirect operator inside quotes ('>20', "a>b") would read as a redirect. quoteAt remembers, per word, the
// index where its first quote or backslash starts (-1: none); redirectAt reads it.
const quoteAt = new WeakMap()
// The end of the $( that starts just before i: the index of its ), past quotes, comments and heredoc bodies in it; -1 when there is none.
function substEnd(s, from, cases = true) {
  let i = from, depth = 1, q = null, docs = [], inCase = 0
  for (; i < s.length; i++) {
    const c = s[i]
    if (q === "'") { if (c === "'") q = null; continue }
    if (c === '\\') { i++; continue }
    if (q && c === '$' && s[i + 1] === '(') { i = substEnd(s, i + 2); if (i < 0) return -1; continue }
    if (c === '"') { q = q ? null : c; continue }
    if (q) continue
    if (c === "'") { q = c; continue }
    if (commentAt(s, i)) { i = commentEnd(s, i, false) - 1; continue }
    // The ) after a pattern of case ... in a) closes nothing.
    if (cases && (c === 'c' || c === 'e') && /(?:^|[;&|(\n]|\b(?:do|then|else|in))\s*$/.test(s.slice(Math.max(from, i - 12), i))) { const m = /^(case\s|esac\b)/.exec(s.slice(i, i + 5)); if (m) { inCase = Math.max(0, inCase + (m[1] === 'esac' ? -1 : 1)); i += 3; continue } }
    if (c === '(') depth++
    if (c === ')' && inCase && depth === 1) continue
    if (c === ')' && !--depth) return i
    if (c === '<' && s[i + 1] === '<' && s[i + 2] !== '<' && s[i - 1] !== '<') {
      const m = /^<<(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|([\w.-]+))/.exec(s.slice(i))
      if (m) { docs.push({ dash: m[1] === '-', delim: m[2] ?? m[3] ?? m[4] }); i += m[0].length - 1 }
    }
    if (c === '\n' && docs.length) { // over the bodies, each up to the line that is its delimiter
      let at = i
      for (const d of docs) for (;;) {
        if (at >= s.length) return -1
        const from = at + 1, e = s.indexOf('\n', from); at = e < 0 ? s.length : e
        const line = s.slice(from, at); if ((d.dash ? line.replace(/^\t+/, '') : line) === d.delim) break
      }
      docs = []; i = at - 1
    }
  }
  return cases && inCase ? substEnd(s, from, false) : -1
}

// Which ( ), $( ), `...` or sh -c a command is in: a list of ids, outermost first. A cd in one moves only what is in it (folderWalk).
const scopeAt = new WeakMap()
// The commands that read what the one before them prints (a | b).
const pipedAt = new WeakSet()
let scopeIds = 0
const scopeOf = (raw) => scopeAt.get(raw) || []
export function simpleCommands(text, depth = 0, opts = {}, scope = []) {
  const cmds = [], inner = []; let words = [], qs = [], cur = '', has = false, q = null, qa = -1, tick = false, test = false, piped = false
  const groups = [scope]
  const endWord = () => { if (has) { if (!words.length && cur === '[[') test = true; else if (cur === ']]') test = false; words.push(cur); qs.push(test && qa < 0 ? 0 : qa) } cur = ''; has = false; qa = -1 } // > in [[ a > b ]] compares
  const endCmd = () => { endWord(); if (words.length) { cmds.push(words); quoteAt.set(words, qs); scopeAt.set(words, groups[groups.length - 1]); if (piped) pipedAt.add(words); piped = false } words = []; qs = []; cmds.push(...inner.splice(0)) }
  const nested = (body, read) => simpleCommands(body, depth, { ...opts, read }, [...groups[groups.length - 1], ++scopeIds])
  const s = opts.read ? text : stripHeredocs(text, opts) // read: its heredocs were looked at with the line it is in
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    // $(...) and "`...`" run what is in them, also inside double quotes: read after the command they are in, and part of its word there.
    if ((q === '"' && c === '`') || (q !== "'" && c === '$' && s[i + 1] === '(' && s[i + 2] !== '(')) {
      let from = i + (c === '`' ? 1 : 2), e = from
      if (c === '`') { while (e < s.length && s[e] !== '`') e += s[e] === '\\' ? 2 : 1; if (e >= s.length) e = -1 } else e = substEnd(s, from)
      if (q || e >= 0) {
      const body = s.slice(from, e < 0 ? s.length : e); inner.push(...nested(c === '`' ? body.replace(/\\([`$\\])/g, '$1') : body, !q))
      if (e >= 0) { if (!q) { if (qa < 0) qa = cur.length; has = true } cur += s.slice(i, e + 1); i = e; continue }
      }
    }
    if (q) { if (c === q) q = null; else if (c === '\\' && q === '"' && i + 1 < s.length) { const n = s[++i]; if (n !== '\n') cur += /[$`"\\]/.test(n) ? n : c + n } else cur += c; continue } // sh takes that backslash off only before these: "C:\x" keeps it
    if (c === '"' || c === "'") { q = c; has = true; if (qa < 0) qa = cur.length; continue }
    if (c === '\\' && (s[i + 1] === '\n' || (s[i + 1] === '\r' && s[i + 2] === '\n'))) { i += s[i + 1] === '\r' ? 2 : 1; continue } // the line goes on
    if (c === '\\' && i + 1 < s.length) { if (qa < 0) qa = cur.length; cur += s[++i]; has = true; continue }
    if (!has && commentAt(s, i)) { i = commentEnd(s, i, tick) - 1; continue }
    // ((n > 5)) and $((5 > 3)) compute: no redirect in them, but a $( ) or `...` in them runs.
    if (c === '(' && s[i + 1] === '(' && (cur.endsWith('$') || !has)) {
      const e = substEnd(s, i + 2)
      if (e > 0 && s[e + 1] === ')') { const body = s.slice(i + 2, e); if (/\$\([^(]|`/.test(body)) inner.push(...simpleCommands('"' + body.replace(/"/g, '') + '"', depth, opts, groups[groups.length - 1]).filter((w) => w[0] !== body.replace(/"/g, ''))); if (qa < 0) qa = 0; cur += s.slice(i, e + 2); has = true; i = e + 1; continue }
    }
    if (c === '`') { endCmd(); tick = !tick; if (tick) groups.push([...groups[groups.length - 1], ++scopeIds]); else if (groups.length > 1) groups.pop(); continue }
    if (c === '(') { endCmd(); groups.push([...groups[groups.length - 1], ++scopeIds]); continue }
    if (c === ')') { endCmd(); if (groups.length > 1) groups.pop(); continue }
    if (c === '|' && s[i - 1] === '>' && qa < 0 && /^\d*>$/.test(cur)) continue // >| is > that also replaces
    if (c === ';' || c === '\n' || c === '|') { if (c === '\n') { endWord(); test = false } endCmd(); if (c === '|') piped = s[i + 1] !== '|' && s[i - 1] !== '|'; continue }
    if (c === '&') { if (s[i + 1] === '>' || s[i - 1] === '>') { if (s[i - 1] !== '>') endWord(); cur += c; has = true } else endCmd(); continue }
    if (/\s/.test(c)) { endWord(); continue }
    if ((c === '>' || c === '<') && has && !(qa < 0 && /^(?:\d+|&>?|\d*[<>]{1,2})$/.test(cur))) endWord() // x>file: the operator ends the word before it
    cur += c; has = true
  }
  endCmd()
  if (depth >= 2) return cmds
  return cmds.flatMap((w) => { const r = scriptIn(w); return r ? [w, ...simpleCommands(r, depth + 1, {}, [...scopeOf(w), ++scopeIds])] : [w] })
}
/** The script a command hands to a shell: sh -c "<script>" with any options around the -c, pwsh -Command ..., eval ...; or null. */
function scriptIn(w) {
  const k = w.findIndex((x) => /^(?:(?:ba|z|da|k)?sh|pwsh|powershell)(?:\.exe)?$/i.test(x.replace(/^.*[\\/]/, '')))
  if (k < 0) return stripWrappers(w)[0] === 'eval' ? w.slice(w.indexOf('eval') + 1).join(' ') || null : null
  let j = k + 1, c = false
  if (/^(pwsh|powershell)/i.test(w[k].replace(/^.*[\\/]/, ''))) { const at = w.findIndex((x, i) => i > k && /^[-/]c(o(m(m(a(n(d)?)?)?)?)?)?$/i.test(x)); return at > 0 ? shellOf('PowerShell', { command: w.slice(at + 1).join(' ') }) || null : null }
  for (; j < w.length && /^[-+]./.test(w[j]); j++) {
    if (w[j] === '--') { j++; break }
    if (w[j].startsWith('--')) { if (/^--(rcfile|init-file)$/.test(w[j])) j++; continue }
    if (/^-[a-zA-Z]*c/.test(w[j])) c = true
    if (/[oO]/.test(w[j])) j++ // -o pipefail, -euo pipefail
  }
  return c && w[j] ? w[j] : null
}
/**
 * Where each command of a line runs. cur: the folder now (null: one we can't tell); enter(raw) before a command is judged; cd(w) moves for cd, pushd, popd and
 * Set-Location and says whether w was one. A cd in ( ), $( ), `...` or sh -c ends with it.
 */
export function folderWalk(start, { home = homedir(), env = {}, sub = (x) => x } = {}) {
  let stack = [{ id: 0, cur: start, prev: null, dirs: [] }]
  const top = () => stack[stack.length - 1]
  return {
    get cur() { return top().cur },
    enter(raw) {
      const sc = scopeOf(raw); let n = 0
      while (n < sc.length && stack[n + 1] && stack[n + 1].id === sc[n]) n++
      stack = stack.slice(0, n + 1)
      for (; n < sc.length; n++) stack.push({ ...top(), dirs: [...top().dirs], id: sc[n] })
    },
    /** p (a -C, a file) as a folder from base; null when it can't be told. */
    dir(base, p) { const e = expand(sub(this.here(p)), home, env); return /\$|`/.test(e) || (!isAbsolute(e) && !base) ? null : resolve(base || '/', e) },
    here(p) { const at = top().cur; return at ? String(p).replace(/^(?:\$\{?PWD\}?|\$\(\s*pwd\s*\)|`\s*pwd\s*`)(?=[\\/]|$)/, () => at) : String(p) },
    cd(w) {
      const name = String(w[0] || '').replace(/^.*\//, ''), f = top(); if (!/^(cd|pushd|popd|set-location)$/i.test(name)) return false
      const d = w.slice(1).find((a, i) => (a === '-' || !a.startsWith('-')) && !redirectAt(w, i + 1)), was = f.cur
      if (name === 'popd') { f.cur = f.dirs.length ? f.dirs.pop() : null; f.prev = was; return true }
      const dd = d === '-' ? f.prev : d ? expand(sub(this.here(d)), home, env) : home
      if (name === 'pushd') f.dirs.push(was)
      f.cur = dd && !/\$|`/.test(dd) && (was || isAbsolute(dd)) ? resolve(was || '/', dd) : null; f.prev = was
      return true
    },
  }
}

/** The redirect that word i of a simple command is (a match: [1] is the target, '' when it is the next word), or null: not an operator, or its > was quoted or escaped. */
export function redirectAt(raw, i) {
  const m = /^(?:\d?>>?|&>>?)(.*)$/.exec(raw[i] || ''); if (!m) return null
  const qa = (quoteAt.get(raw) || [])[i]
  if (qa != null && qa >= 0 && qa < raw[i].length - m[1].length) return null
  return m
}
/**
 * A command's options as it reads them: { opts: [[name, value]], rest }. short: the letters that take a value (such a letter ends a cluster: -sXPOST, -ofile),
 * long: the names that do. --name=value counts for every name. "-" is an argument, not an option.
 */
export function optionsOf(args, short, long) {
  const opts = [], rest = [], names = new Set(long.split(' '))
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--') { rest.push(...args.slice(i + 1)); break }
    if (a.startsWith('--')) { const e = a.indexOf('='); if (e > 0) opts.push([a.slice(2, e), a.slice(e + 1)]); else opts.push([a.slice(2), names.has(a.slice(2)) ? args[++i] ?? '' : null]) }
    else if (a.startsWith('-') && a.length > 1) { for (let k = 1; k < a.length; k++) if (short.includes(a[k])) { opts.push([a[k], k + 1 < a.length ? a.slice(k + 1).replace(/^=/, '') : args[++i] ?? '']); break } else opts.push([a[k], null]) }
    else rest.push(a)
  }
  const all = (...ns) => opts.filter((o) => ns.includes(o[0])).map((o) => o[1])
  return { opts, rest, has: (...ns) => opts.some((o) => ns.includes(o[0])), all, get: (...ns) => all(...ns).pop() }
}
const CURL = ['AbcCdDeEFHKmoPQrtTuUwxXyYz', 'request data data-raw data-binary data-ascii data-urlencode form form-string upload-file json output output-dir url url-query header user user-agent referer cookie cookie-jar config proxy max-time connect-timeout retry retry-delay retry-max-time write-out cacert cert key resolve range limit-rate oauth2-bearer interface dump-header stderr trace trace-ascii']
/** What a curl command does: method, sends (a body goes out), saves: the files it writes (a folder for one named by the address). */
function curlCall(args) {
  const o = optionsOf(args, ...CURL), dir = o.get('output-dir'), at = (x) => (dir && !isAbsolute(x) ? join(dir, x) : x)
  return { method: String(o.get('X', 'request') || '').toUpperCase(), sends: o.has('F', 'form', 'form-string', 'T', 'upload-file', 'json') || (!o.has('G', 'get') && o.opts.some(([n]) => n === 'd' || /^data(-|$)/.test(n))),
    saves: [...o.all('o', 'output').filter((x) => x && x !== '-' && x !== '/dev/null').map(at), ...(o.has('O', 'J', 'remote-name', 'remote-name-all', 'remote-header-name') ? [dir || '.'] : [])] }
}
/** The same for wget, which saves unless told -O -. */
function wgetCall(args) {
  const o = optionsOf(args, 'aeoOPtTwQUiDXIARlB', 'output-document directory-prefix output-file append-output tries timeout wait header user-agent user password post-data post-file body-data body-file method input-file execute'), out = o.get('O', 'output-document'), dir = o.get('P', 'directory-prefix')
  return { sends: o.has('post-data', 'post-file', 'body-data', 'body-file') || /^(POST|PUT|PATCH|DELETE)$/i.test(o.get('method') || ''), saves: o.has('spider') || out === '-' || out === '/dev/null' ? [] : [out || dir || '.'] }
}
/** A GraphQL text in a here-document whose whole text stands in the command, and which changes nothing. */
const readable = (x) => { const m = /^query=\$\(\s*cat\s*<<-?\s*(['"\\]?)/.exec(x); return Boolean(m) && !/\bmutation\b/i.test(x) && (m[1] !== '' || !/[$`]/.test(x.slice(m[0].length))) }
/** What a gh command does: pos (its words), and for gh api whether it writes: 'POST', 'DELETE', ..., 'mutation', or null. */
export function ghCall(args) {
  const o = optionsOf(args, 'RXfFHqtpBbTlmLaMrnsjSuwcCD', 'repo hostname method field raw-field header jq template input cache preview'), pos = o.rest
  if (pos[0] !== 'api') return { pos, writes: null }
  const m = String(o.get('X', 'method') || '').toUpperCase(), fields = o.all('f', 'F', 'field', 'raw-field')
  if (pos[1] === 'graphql' && !m && !o.has('input')) return { pos, writes: fields.some((x) => /\bmutation\b|^query=\s*[@$`]/i.test(x) && !readable(x) || /^query=(?!\s*(?:query\b|\{))[\s\S]*(?:\$\(|\$\{|`)/i.test(x) && !readable(x)) ? 'mutation' : null } // a query is sent as POST, and only reads
  return { pos, writes: m ? (m === 'GET' || m === 'HEAD' ? null : m) : fields.length || o.has('input') ? 'POST' : null }
}
/** Whether sed or perl edits its files in place. */
const inPlace = (cmd, args) => (cmd === 'sed' && args.some((a) => /^-[nErsuzbl]*i/.test(a) || /^--in-place/.test(a))) || (cmd === 'perl' && args.some((a) => /^-[pnlawsWXtTuSU0-7]*(?:C[A-Za-z0-9]*)?i/.test(a)))
/** The files an in-place sed or perl edits: its words after the script, or all of them when the script is in an option (-es/a/b/, --expression=...). */
const inPlaceFiles = (args, words) => {
  const apart = args.filter((_a, i) => i > 0 && /^-[nErsuzblpawWXT0-7]*[ef]$|^--(expression|file)$/.test(args[i - 1])), left = [...words] // -e s/a/b/ -e s/c/d/ f
  for (const x of apart) { const k = left.indexOf(x); if (k >= 0) left.splice(k, 1) }
  return apart.length || args.some((a) => /^-[nErsuzbl]*[ef]./.test(a) || /^--(expression|file)=/.test(a)) ? left : words.slice(1)
}
/** rm -rf dist* is one name in the session's own folder; rm -rf * and a pattern straight under a temp folder would take what is not its own. */
export function wideGlob(abs, own, temps) {
  // */* in the own folder takes as much as * does.
  while (/^[*?]+$/.test(abs.slice(dirname(abs).length + 1)) && /^[*?]+$/.test(dirname(abs).slice(dirname(dirname(abs)).length + 1))) abs = dirname(abs)
  const d = dirname(abs), last = abs.slice(d.length); if (!/[*?[]/.test(last)) return false
  return temps.includes(d) || (d === own && !/\w{2}/.test(last.replace(/\[[^\]]*\]/g, '')))
}
/** A command's words without its redirects and their files. */
const bareWords = (raw) => { const at = (i) => (i < 0 ? null : redirectAt(raw, i) || (/^\d?<(?![<(])/.test(raw[i]) ? [raw[i], raw[i].replace(/^\d?</, '')] : null)); return raw.filter((_x, i) => { const p = at(i - 1); return !at(i) && !(p && !p[1]) }) }
// Commands that run the command after them, each with its options that take a value (short letters, long names).
const WRAPPERS = { sudo: ['ugpCDhRrTtU', 'user group prompt close-from chdir host chroot role type other-user'], doas: ['uC', ''], env: ['uCS', 'unset chdir split-string'], timeout: ['ks', 'kill-after signal'], gtimeout: ['ks', 'kill-after signal'],
  nice: ['n', 'adjustment'], ionice: ['cnpPu', 'class classdata'], stdbuf: ['ioe', 'input output error'], caffeinate: ['tw', ''], exec: ['a', ''], time: ['fo', 'format output'], nohup: ['', ''], setsid: ['', ''], builtin: ['', ''], command: ['', ''] }
export const stripWrappers = (w, keep = '') => { // keep: a wrapper that is looked at itself
  // sudo, env A=1, timeout 60, command, nohup, time, and the shell keyword in front of a command (do rm x; then rm x; { rm x) (T180), xargs-less: the real command and its arguments
  // $(cat .env | xargs) in front may stand for NAME=value or nothing: the command is what comes after it.
  const whole = (x) => (x.startsWith('$(') && substEnd(x, 2) === x.length - 1) || /^`[^`]*`$/.test(x)
  // $(which git) push is git push.
  const named = (x) => (/^(?:\$\(|`)\s*(?:which|command -v|type -p)\s+([\w./-]+)\s*[)`]$/.exec(x) || [])[1]
  let i = 0
  while (i < w.length) {
    if (named(w[i])) { w = [...w]; w[i] = named(w[i]) } // only where a command stands: rm $(which x) removes the file it names
    if (whole(w[i])) { i++; continue }
    if (/^(do|then|else|elif|if|while|until|!|\{)$/.test(w[i]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[i])) { i++; continue }
    const name = w[i].replace(/^.*\//, ''), opt = name !== keep && Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name] : null; if (!opt) break
    i++
    while (i < w.length && /^-./.test(w[i]) && !(name === 'command' && /^-[vV]/.test(w[i]))) { // command -v only asks where a command is
      const o = w[i++]; if (o === '--') break
      if (o.startsWith('--') ? opt[1].split(' ').includes(o.slice(2)) : opt[0].includes(o[1]) && o.length === 2) i++
    }
    if (/^g?timeout$/.test(name) && /^([\d.]+|\$\{?\w+\}?)[smhd]?$/.test(w[i] || '')) i++
  }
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
    return withChecks(simpleCommands(inner.length === 1 ? inner[0] : inner.map((x) => (/^[\w@%+=:,./-]+$/.test(x) ? x : "'" + x.replace(/'/g, "'\\''") + "'")).join(' '), 0, {}, [...scopeOf(raw), ++scopeIds]), depth + 1)
  })
}
export const expand = (p, home, env, win = process.platform === 'win32') => {
  const h = home
  let x = String(p).replace(/^(?:~|\$\{?HOME\}?|\$\{?env:(?:USERPROFILE|HOME)\}?)(?=[\\/]|$)/i, () => h)
  if (env && env.HERDR_APP_HOME) x = x.replace(/^\$\{?(?:env:)?HERDR_APP_HOME\}?(?=[\\/]|$)/i, () => env.HERDR_APP_HOME)
  return win ? x.replace(/^\/([a-zA-Z])(?=\/|$)/, (_m, d) => d.toUpperCase() + ':/') : x // Git Bash writes C:/ as /c/
}
// Variables a command sets itself and temp-folder variables, so that rm -rf "$TMPDIR/x" and D=$(mktemp -d); ...; rm -rf "$D" are read for what they delete.
// Values: NAME=/path, NAME=$(mktemp ...), NAME=`mktemp ...`; $TMPDIR and ${TMPDIR:-/tmp} come from the environment. Anything else stays unresolved.
export function variablesOf(text, tmp, env = {}, home = homedir()) {
  const vars = new Map(), tmpRoot = env.TMPDIR || tmp || tmpdir()
  const sub = (v) => { let x = String(v); for (let i = 0; i < 3 && /\$/.test(x); i++) x = x.replace(/\$\{(\w+)(?::-([^}]*))?\}|\$(\w+)/g, (m, a, d, b) => { const n = a || b; return n === 'TMPDIR' && !vars.has(n) ? tmpRoot : vars.has(n) ? vars.get(n) : d != null ? d : m }); return x }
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
  // T180 (a): for NAME in lit lit lit; do ... : NAME is each of those literal words (no $, glob or quote left in any). subAll gives every reading of a path.
  const loops = new Map()
  for (const m of String(text).matchAll(/(?:^|[\s;&|({])for\s+([A-Za-z_]\w*)\s+in\s+([^;\n]*?)\s*(?:;|\n)\s*do\b/g)) {
    const ws = (simpleCommands(m[2])[0] || [])
    if (!ws.length || ws.length > 20 || ws.some((x) => !/^[\w@%+=:,.\/~-]+$/.test(x))) { loops.set(m[1], null); continue }
    if (loops.get(m[1]) !== null) loops.set(m[1], [...(loops.get(m[1]) || []), ...ws])
  }
  const subAll = (v) => {
    let outs = [sub(v)]
    for (const [n, vals] of loops) {
      if (!vals || vars.has(n)) continue
      const one = new RegExp('\\$\\{' + n + '\\}|\\$' + n + '(?!\\w)', 'g')
      outs = outs.flatMap((o) => (one.test(o) ? vals.map((x) => o.replace(one, () => x)) : [o]))
      if (outs.length > 60) return [sub(v)]
    }
    return outs
  }
  return { vars, sub, subAll }
}
/** Where an archive goes: the folders named, or the one the command runs in. */
const orHere = (l) => (l.some(Boolean) ? l : ['.'])
/** The folder whose files a git command changes (its own, or -C <dir>, clone <url> <dir>). */
function gitWrites(args) {
  let i = 0, dir = '.'; while (i < args.length && args[i].startsWith('-')) { if (args[i] === '-C') dir = args[i + 1]; i += /^-[Cc]$|^--(git-dir|work-tree|namespace)$/.test(args[i]) ? 2 : 1 }
  const sub = args[i], rest = args.slice(i + 1)
  if (sub === 'clone') { const w = optionsOf(rest, 'bocuj', 'branch origin depth config reference upload-pack template jobs filter').rest; return w.length > 1 ? [w[w.length - 1]] : [dir] }
  if (rest.some((a) => /^(--help|-h|--dry-run)$/.test(a)) || (sub === 'clean' && rest.some((a) => /^-[a-zA-Z]*n/.test(a))) || (sub === 'stash' && /^(list|show)$/.test(rest[0] || '')) || (sub === 'apply' && rest.some((a) => /^--(check|stat|numstat|summary)$/.test(a)) && !rest.includes('--apply'))) return []
  return /^(pull|checkout|switch|reset|merge|rebase|cherry-pick|revert|apply|am|restore|clean|stash|rm|mv)$/.test(sub) ? [dir] : []
}
/** T180 (c): names of shell functions that only run the team CLI: t(){ node <...>/team.mjs "$@"; } */
export function teamFunctions(text) {
  const names = new Set()
  for (const m of String(text).matchAll(/(?:^|[\s;&|(])(?:function\s+)?([A-Za-z_]\w*)\s*\(\)\s*\{\s*node\s+["']?[^\s"';&|]*\/team\.mjs["']?\s+"\$@"\s*;?\s*\}/g)) names.add(m[1])
  return names
}
/** The commands with a call of such a function read as `team ...` (so team check, release, decided and the rest are seen through the wrapper). */
export const throughTeamFunctions = (cmds, text) => {
  const fns = teamFunctions(text); if (!fns.size) return cmds
  return cmds.map((raw) => { const w = stripWrappers(raw); if (!w.length || !fns.has(w[0])) return raw; const t = ['team', ...w.slice(1)]; scopeAt.set(t, scopeOf(raw)); return t })
}
const same = process.platform === 'win32' ? (x) => x.toLowerCase() : (x) => x // Windows doesn't mind the case of a path
export const inside = (p, dir) => same(p) === same(dir) || same(p).startsWith(same(dir.endsWith(sep) ? dir : dir + sep))

// ---- T167 (Q27): a command that reads a stored credential is never auto-approved (autoapprove.mjs, never-list "secrets"), and the gate's Tier 0
// carve-outs never make such a command go silent. The gate does not ask for it by itself (no new prompts): it gets what it got before.
// The RAW text is scanned (quotes, $( ), heredoc bodies included), so "$(gh auth token)" inside quotes is seen too.
const CRED_CMDS = [
  [/\bgh\s+auth\s+token\b/, 'gh auth token'],
  [/\bsecurity\s+(?:find-generic-password|find-internet-password|dump-keychain|export)\b/, 'the keychain'],
  [/\baws\s+configure\s+(?:get|export-credentials)\b/, 'aws credentials'],
  [/\bgcloud\s+auth\s+(?:print-access-token|print-identity-token|application-default\s+print-access-token)\b/, 'gcloud token'],
  [/\bop\s+(?:read|item\s+get)\b/, '1Password'],
  [/\bgit\s+credential\s+fill\b|\bgit\s+credential-\w+\s+get\b/, 'git credentials'],
]
const CODE_EXT = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|swift|cs|php|md|html|css|scss|sql|test|spec)$/i
/** A file name (base name) that holds a stored credential: .env (not .env.example/.sample/.template), *.pem, *.key, a private ssh key, .netrc, .pgpass, a credentials file (not source code). */
export function isSecretFile(p) {
  const b = String(p || '').replace(/[\\/]+$/, '').replace(/^.*[\\/]/, '').replace(/^["']|["']$/g, '')
  if (!b) return false
  if (/^\.env(?:\..+)?$/i.test(b)) return !/\.(?:example|sample|template|dist|defaults?)$/i.test(b)
  if (/\.(?:pem|key|p12|pfx|keystore|jks)$/i.test(b)) return true
  if (/^id_(?:rsa|dsa|ecdsa|ed25519)(?:_[\w-]+)?$/.test(b)) return true
  if (/^\.(?:netrc|pgpass)$/.test(b) || b === '_netrc') return true
  if (/credentials/i.test(b) && !CODE_EXT.test(b)) return true
  return false
}
/** What stored credential a tool call reads (a short phrase), or null. Reads: Read/Grep/NotebookRead of a secret file; a shell text that runs a credential command or names a secret file. */
export function credentialRead(tool, ti) {
  if (tool === 'Read' || tool === 'NotebookRead') { const p = ti.file_path || ti.notebook_path; return p && isSecretFile(p) ? 'the file ' + p : null }
  if (tool === 'Grep') { const p = ti.path; return p && isSecretFile(p) ? 'the file ' + p : null }
  const text = tool === 'Bash' || tool === 'PowerShell' ? String(ti.command || '') : tool === 'REPL' ? String(ti.code || '') : ''
  if (!text) return null
  for (const [re, what] of CRED_CMDS) if (re.test(text)) return what
  for (const m of text.matchAll(/[^\s'"`;&|<>()=,]+/g)) { const w = m[0]; if (w.includes('/') || w.startsWith('.') || /\.\w+$/.test(w) || /^id_/.test(w)) { if (isSecretFile(w)) return 'the file ' + w } }
  return null
}

/**
 * { kind, action: 'deny' | 'ask', message } for the first rule this tool call breaks, or null.
 * ctx: { cwd, worktree (the member's own, if it has one), home, env, tmp, allowed: Set of kinds, team (the caller's team id: its specs/ and scout/ folders may be written),
 *        teamCwd (the team's folder), gitIgnored(abs) -> bool (Tier 0 (c)), teamCreated(abs, specsDir) -> bool (Tier 0 (d), from provenance) }
 */
export function checkRules(tool, ti, ctx) {
  return baseRules(tool, ti, ctx)
}
/** The absolute folders a text creates with mkdir (a cd before it moves the base), for Tier 0 (d): a command that re-creates what it deletes. */
function mkdirTargets(text, ctx, sub, home, env) {
  const out = [], F = folderWalk(ctx.cwd || '/', { home, env, sub })
  for (const raw of simpleCommands(text)) {
    F.enter(raw); const w = stripWrappers(raw); if (!w.length || F.cd(w)) continue
    const cur = F.cur
    const cmd = w[0].replace(/^.*\//, ''), args = w.slice(1)
    if (cmd === 'mkdir') for (const a of args) { if (a.startsWith('-')) continue; const e = expand(sub(a), home, env); if (/\$|`|[*?[]/.test(e)) continue; const abs = isAbsolute(e) ? resolve(e) : cur ? resolve(cur, e) : null; if (abs) out.push(abs) }
  }
  return out
}
function baseRules(tool, ti, ctx) {
  const home = ctx.home || homedir(), env = ctx.env || {}, allowed = ctx.allowed || new Set()
  const protectedDirs = [join(env.HERDR_APP_HOME || join(home, '.config', 'herdr-app')), join(home, '.config', 'herdr-app'), join(home, '.local', 'bin')]
  // A team session may write the documents of its own team (chatdeck-data/teams/<its team>/specs and scout), not code and not another team's folder.
  const docDirs = ctx.team && /^[\w.-]+$/.test(ctx.team) && ctx.team !== '.' && ctx.team !== '..' ? protectedDirs.slice(0, 2).flatMap((d) => ['specs', 'scout'].map((x) => join(d, 'chatdeck-data', 'teams', ctx.team, x))) : []
  const isProtected = (p, base) => { if (base === null) return false; const a = resolve(base || ctx.cwd || '/', expand(p, home, env)); return protectedDirs.some((d) => inside(a, d)) && !docDirs.some((d) => inside(a, d)) }
  // A standing policy (bin/policy.mjs, via ctx.policy) can relax install and rm for a target it names; push, pr and release never. ctx.policyUsed logs the use.
  const hit = (kind, action, message, target) => {
    if (allowed.has(kind)) return null
    if (target && (kind === 'install' || kind === 'rm') && typeof ctx.policy === 'function') { const p = ctx.policy({ kind, target, tool, ti }); if (p) { if (typeof ctx.policyUsed === 'function') ctx.policyUsed(p, { kind, target }); return null } }
    return { kind, action, message }
  }
  const targetOf = (p, base) => (base === null || /\$|`|\*\*/.test(String(p)) ? null : resolve(base || ctx.cwd || '/', expand(p, home, env)))
  const how = (kind) => ' If the person wants this, they say so in the conversation and the lead records it: team decided "allow ' + kind + '".'

  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    const p = ti.file_path || ti.notebook_path
    if (p && isProtected(p)) return hit('install', 'deny', 'Not written: ' + p + ' is in the installed Chatdeck / the person\'s own bin folder, which a team session does not change.' + how('install'), targetOf(p))
    return null
  }
  const text = tool === 'Bash' || tool === 'PowerShell' ? shellOf(tool, ti) : tool === 'REPL' ? [...String(ti.code || '').matchAll(/\$`([^`]*)`/g)].map((m) => m[1]).join('\n') : ''
  if (!text) return null
  // The fast way out: nothing in the text that any rule is about.
  if (!/\bpush\b|\bgh\b|\brm\b|\bbranches\b|herdr-app|\.local[\\/]+bin|HERDR_APP_HOME/.test(text) && !(tool === 'PowerShell' && /\b(remove-item|ri|rd|del|erase|rmdir)\b/i.test(text))) return null
  const { sub, subAll } = variablesOf(text, ctx.tmp, env, home)
  // Tier 0 (a): when a heredoc feeds a script interpreter, the rm question reads the text without that body (second pass); every other rule reads it all.
  // Tier 0 relaxes nothing in a command that reads a stored credential (Q27): it is asked exactly as before.
  const tier0 = !credentialRead(tool, ti)
  const split = tier0 && stripHeredocs(text, { interp: true }) !== stripHeredocs(text)
  // T180 (b): a redirect is looked for in the text without such a body too: its > (python3 - <<'E' ... if n>20 ...) is that language's, not the shell's.
  const passes = split ? [{ opts: {}, rm: false, other: true, redir: false }, { opts: { interp: true }, rm: true, other: false, redir: true }] : [{ opts: {}, rm: true, other: true, redir: true }]
  // Tier 0 (d): the team's own specs folder; a work folder at least two levels below it may be deleted when the team made it (provenance) or this command makes it again.
  const specsDirs = docDirs.filter((d) => d.endsWith(sep + 'specs'))
  let made = null
  const ownWork = (abs) => specsDirs.some((d) => {
    if (!inside(abs, d) || abs === d) return false
    const rel = abs.slice(d.length + 1).split(sep).filter(Boolean)
    if (rel.length < 2 || rel.includes('..') || rel.includes('.')) return false
    if (!made) made = mkdirTargets(text, ctx, sub, home, env)
    if (made.includes(abs)) return true
    try { return typeof ctx.teamCreated === 'function' && Boolean(ctx.teamCreated(abs, d)) } catch { return false }
  })
  // Tier 0 (c): git-ignored output inside a git work tree under the team's folder, the member's worktree or its folder (never the root, .git or a tracked path: ctx.gitIgnored checks).
  const regenerable = (abs) => {
    if (abs.split(sep).includes('.git')) return false
    const under = [ctx.teamCwd, ctx.worktree, ctx.cwd].filter(Boolean).map((d) => resolve(d))
    if (!under.some((d) => inside(abs, d) && abs !== d)) return false
    try { return typeof ctx.gitIgnored === 'function' && Boolean(ctx.gitIgnored(abs)) } catch { return false }
  }
  for (const pass of passes) {
  const F = folderWalk(ctx.cwd || '/', { home, env, sub }) // where each command runs: a cd earlier in the same text moves it (null: somewhere we cannot tell)
  for (const raw of withChecks(throughTeamFunctions(simpleCommands(text, 0, pass.opts), text))) {
    F.enter(raw); const w = stripWrappers(raw); if (!w.length || F.cd(w)) continue
    const cur = F.cur
    let cmd = w[0].replace(/^.*\//, ''); const args = w.slice(1)
    if (tool === 'PowerShell') cmd = /^(remove-item|ri|rd|rm|rmdir|del|erase)$/i.test(cmd) ? 'Remove-Item' : /^(copy|cpi)$/i.test(cmd) ? 'Copy-Item' : /^(move|mi)$/i.test(cmd) ? 'Move-Item' : /^ni$/i.test(cmd) ? 'New-Item' : /^(set|add)-content$|^out-file$|^(copy|move|new)-item$|^set-location$/i.test(cmd) ? cmd.toLowerCase().replace(/(^|-)\w/g, (x) => x.toUpperCase()) : cmd // it doesn't mind the case, and has short names
    if (pass.other) {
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
    }
    // (a redirect and its file are not arguments: the loop at the end reads those)
    const at0 = raw.length - args.length, isRedir = args.map((a, i) => redirectAt(raw, at0 + i) || (/^\d?<(?![<(])/.test(a) ? [a, a.replace(/^\d?</, '')] : null))
    const paths = args.filter((a, i) => !a.startsWith('-') && !isRedir[i] && !(i > 0 && isRedir[i - 1] && !isRedir[i - 1][1]))
    if (pass.rm && (cmd === 'rm' || cmd === 'rmdir' || cmd === 'Remove-Item')) {
      const recursive = args.some((a) => /^-[a-zA-Z]*[rR][a-zA-Z]*$/.test(a) || a === '--recursive' || /^-r(e(c(u(r(se?)?)?)?)?)?$/i.test(a))
      const targets = paths
      if (cmd === 'rm' && recursive || cmd === 'Remove-Item' && recursive) {
        for (const t of targets) for (const s1 of subAll(F.here(t))) {
          const e = expand(s1, home, env)
          const unresolved = /\$|`|\*\*/.test(e) || (sep === '/' && /^[A-Za-z]:[\\/]/.test(e))
          const abs = isAbsolute(e) ? resolve(e) : cur ? resolve(cur, e) : null
          const own = ctx.worktree || ctx.cwd ? resolve(ctx.worktree || ctx.cwd) : null, temps = [ctx.tmp || tmpdir(), env.TMPDIR, '/tmp', '/private/tmp'].filter(Boolean).map((d) => resolve(d))
          let safe = abs && [own, ...temps].some((d) => d && inside(abs, d) && abs !== d) && !wideGlob(abs, own, temps)
          if (!safe && tier0 && !unresolved && abs && !/[*?[]/.test(abs)) safe = ownWork(abs) || regenerable(abs)
          if (unresolved || !safe) { const r = hit('rm', 'ask', 'rm -r of ' + t + ' is outside ' + (ctx.worktree ? 'your worktree' : 'your folder') + ' and the temp folder: the person is asked before it runs.', unresolved ? null : abs); if (r) return r }
        }
      }
    }
    if (!pass.other && !pass.redir) continue
    // Writes under the installed Chatdeck or ~/.local/bin: the target of cp/mv/install/ln is the last argument; the others write to every path they get.
    const ti0 = args.findIndex((a) => /^(-t|--target-directory)$/.test(a)), intoDir = args.find((a) => a.startsWith('--target-directory=')), into = ti0 >= 0 ? args[ti0 + 1] : intoDir ? intoDir.slice(19) : null
    const writes = !pass.other ? [] : ['rm', 'rmdir', 'touch', 'mkdir', 'chmod', 'chown', 'tee', 'truncate', 'Set-Content', 'Add-Content', 'Out-File', 'Remove-Item', 'New-Item', 'Move-Item'].includes(cmd) ? paths
      : cmd === 'Copy-Item' ? [((k) => (k >= 0 ? args[k + 1] : args.filter((p, j) => paths.includes(p) && !/^-(ea|ev|wa|ia|ErrorAction|ErrorVariable|WarningAction|InformationAction|Filter|Include|Exclude|Credential|ToSession|FromSession|Path|LiteralPath)$/i.test(args[j - 1] || '')).pop()))(args.findIndex((a) => /^-dest/i.test(a)))]
      : cmd === 'mv' ? [...(into ? [into] : []), ...paths] // what is moved away is gone from there
      : ['cp', 'install', 'ln', 'rsync'].includes(cmd) ? (into && cmd !== 'rsync' ? [into] : paths.slice(-1))
      : inPlace(cmd, args) ? inPlaceFiles(args, paths)
      : cmd === 'curl' ? curlCall(args).saves : cmd === 'wget' ? wgetCall(args).saves
      : cmd === 'dd' ? args.filter((a) => a.startsWith('of=')).map((a) => a.slice(3))
      : cmd === 'tar' && args.some((a, k) => /^-[a-zA-Z]*x/.test(a) || a === '--extract' || a === '--get' || (k === 0 && /^[a-zA-Z]*x[a-zA-Z]*$/.test(a))) && !args.some((a, k) => a === '--to-stdout' || /^-[a-zA-Z]*O/.test(a) || (k === 0 && /^[a-zA-Z]*O[a-zA-Z]*$/.test(a))) ? orHere(args.map((a, k) => (/^(-C|--directory)$/.test(args[k - 1] || '') ? a : (/^(?:-C|--directory=)(.+)$/.exec(a) || [])[1])))
      : cmd === 'unzip' && !args.some((a) => /^-[a-ce-zA-Z]*[lptvzZ]/.test(a)) ? orHere(args.map((a, k) => (args[k - 1] === '-d' ? a : (/^-d(.+)$/.exec(a) || [])[1])))
      : cmd === 'git' ? gitWrites(args)
      : []
    const redirects = []
    for (let i = 0; pass.redir && i < raw.length; i++) { // a redirect names a file it writes; >&2, 2>&1 and >&- only move a file descriptor
      const m = redirectAt(raw, i); if (!m) continue
      let target = m[1]
      if (/^&(?:\d+|-)$/.test(target) && /^\d?>/.test(raw[i])) continue // 2>&1, >&2, 1>&2, >&-
      if (target.startsWith('&') && /^\d?>/.test(raw[i])) target = target.slice(1) // >&file: stdout and stderr to a file
      if (!target) target = (raw[i + 1] || '').replace(/^&(?=\D)/, '')
      if (/^&(?:\d+|-)$/.test(target)) continue // 2> &1 (with a space after the >)
      redirects.push(target)
    }
    for (const p of [...writes, ...redirects].flatMap((x) => (x ? subAll(F.here(x)) : []))) if (p && isProtected(p, cur)) { const r = hit('install', 'deny', 'Not run: this writes to ' + p + ', in the installed Chatdeck / the person\'s own bin folder, which a team session does not change.' + how('install'), targetOf(p, cur)); if (r) return r }
  }
  }
  return null
}

// ---- The lead delegates heavy work (T113). The lead keeps decisions, reviews, spot checks, short reads and team bookkeeping;
// installs, releases, merges, test-suite runs and long builds go to a member or a short helper. A soft refusal with the command to run instead.
export const LEAD_OVERRIDE = /(?:^|[\s;&|(])CHATDECK_LEAD_SELF=(\S+)/
const wbase = (x) => String(x || '').replace(/^.*\//, '')
/** What a lead's shell command runs that should be delegated: { kind, what } or null. A single test file is a spot check and stays allowed. */
export function leadHeavy(text) {
  for (const raw of withChecks(simpleCommands(String(text || '')))) {
    const w = stripWrappers(bareWords(raw)); let b = wbase(w[0]), rest = w.slice(1)
    if (!w.length) continue
    // team install-dev | ship | release (also node .../team.mjs, with an optional --team <id>)
    const j = /^(team|team\.cmd|team\.mjs)$/.test(b) ? 1 : b === 'node' && /(^|\/)team\.mjs$/.test(w[1] || '') ? 2 : 0
    const plain = (l) => l.filter((x) => !x.startsWith('-'))
    if (j) { let k = j; if (w[k] === '--team') k += 2; if (w[k] === 'install-dev' || w[k] === 'ship' || w[k] === 'release') return { kind: w[k], what: 'team ' + w[k] } ; if (w[k] === 'test' && plain(w.slice(k + 1).filter((x, i, l) => l[i - 1] !== '--team')).length > 1) return { kind: 'tests', what: 'team test of several files' } ; continue }
    if (b === 'git') {
      let k = 1; while (k < w.length && w[k].startsWith('-')) k += /^-[Cc]$|^--(git-dir|work-tree|namespace)$/.test(w[k]) ? 2 : 1
      const sub = w[k], args = w.slice(k + 1)
      if ((sub === 'merge' || sub === 'rebase') && !args.some((a) => a === '--abort' || a === '--quit' || a === '-h')) return { kind: 'merge', what: 'git ' + sub }
      continue
    }
    // Run, not read: grep, wc and node --check of that file are a look at it.
    if ((/^selftest\.mjs$/.test(b) || (/^(node|bun|deno|bash|sh|zsh)$/.test(b) && !rest.slice(0, rest.findIndex((x) => /selftest\.mjs$/.test(x))).some((x) => x === '--check' || x === '-c'))) && /^selftest\.mjs$/.test(wbase(w.find((x) => /selftest\.mjs$/.test(x)) || ''))) return { kind: 'tests', what: 'the selftest' }
    if (/^(for|node|bash|sh|zsh|xargs)$/.test(b) && w.some((x) => /test-\*/.test(x))) return { kind: 'tests', what: 'a test-suite loop' }
    if (/^(npm|pnpm|yarn)$/.test(b) && (/^(test|t|tst)$/.test(rest[0] || '') || (rest[0] === 'run' && /^test/.test(rest[1] || '')))) return { kind: 'tests', what: b + ' test' }
    // The suite's own runner, unless it is given one test's name.
    const rt = /^(node|bun|deno)$/.test(b) ? rest.findIndex((x) => /^run-tests\.mjs$/.test(wbase(x))) : -1
    if (rt >= 0 && !rest.slice(0, rt).some((x) => x === '--check' || x === '-c') && plain(rest.slice(rt + 1).filter((x, i, l) => l[i - 1] !== '--jobs')).length !== 1) return { kind: 'tests', what: 'the whole test suite' }
    // Only a --test of node's own, before the first file: after it, it is the script's.
    const takes = /^(-r|-C|--(import|require|loader|experimental-loader|conditions|env-file|test-name-pattern|test-skip-pattern|test-reporter|test-reporter-destination|test-concurrency|test-timeout|test-shard|test-coverage-include|test-coverage-exclude|watch-path))$/
    let k = 0, own = false; if (b === 'node') while (k < rest.length && rest[k] !== '--' && (rest[k].startsWith('-') || (k > 0 && /^--?\w/.test(rest[k - 1]) && !/^(-(e|p|pe)|--(watch(-preserve-output)?|inspect(-brk)?|enable-source-maps|expose-gc|no-[\w-]+|trace-(?!event)[\w-]+|experimental-(?!default-type|config-file)[\w-]+|preserve-symlinks|test|[\w-]+=.*))$/.test(rest[k - 1]) && !/^\.$|[\\/]|\.\w+$/.test(rest[k])))) { if (rest[k] === '--test') own = true; k += takes.test(rest[k]) ? 2 : 1 } // a bare word before it is the value of an option
    if (own) { const one = plain(rest.slice(k).filter((x, i, l) => !takes.test(l[i - 1] || ''))); if (one.length === 1 && /\.\w+$/.test(one[0]) && !/[*?[]/.test(one[0])) continue; return { kind: 'tests', what: 'node --test' } }
    if (/^python[\d.]*$/.test(b) && rest[0] === '-m' && rest[1] === 'pytest') { b = 'pytest'; rest = rest.slice(2) }
    if (b === 'pytest') { const py = rest.filter((a) => /\.py(::.*)?$/.test(a) && !a.startsWith('-')); if (py.length === 1 && !rest.some((a) => !a.startsWith('-') && a !== py[0] && /\/|^tests?$|^\.$/.test(a))) continue } // one file is a spot check
    if (b === 'pytest' || (b === 'cargo' && rest[0] === 'test') || (b === 'go' && rest[0] === 'test')) return { kind: 'tests', what: b + ' test' }
    if (((/^(npm|pnpm|yarn)$/.test(b) && rest[0] === 'run' && /^build/.test(rest[1] || '')) || (b === 'cargo' && rest[0] === 'build') || b === 'xcodebuild' || (b === 'make' && !rest.some((a) => /^-[^-CfIjlOWo]*n|^--(dry-run|just-print|recon|version|help)$/.test(a))))) return { kind: 'build', what: 'a long build' }
  }
  return null
}
/** The refusal text for the lead, with the command to delegate it. */
export function leadDelegateText(h, command) {
  const task = h.kind === 'merge' ? 'Merge <branch> into <branch>' : h.kind === 'tests' ? 'Run the suites and report failures' : h.kind === 'build' ? 'Run the build and report' : 'Run ' + h.what + ' for <branch>'
  return 'Not run by the lead: ' + h.what + ' is heavy work that goes to a member or a short helper, so you stay free for the person. Delegate it: team start <name> "' + task + '" --role implementer --helper short --task "' + task + '" (or add a board task for a member: team task add "' + task + '" --for <member>), then accept its result. If it must be you (an emergency), put CHATDECK_LEAD_SELF=<why> in front of the command; that is logged.'
}

// R1: "approve release A<n>" (the person approved request A<n>, whose work includes a release) opens push, pr and release for ONE `team release` run
// that carries work of that request. "spent release A<n>" (written by that run) closes it. Nothing else opens; it is not an "allow" line.
export const parseReleaseApproval = (line) => { const m = /^\s*(approve|spent)\s+release\s+(A\d+)\b/i.exec(String(line || '')); return m ? { verb: m[1].toLowerCase(), request: m[2].toUpperCase() } : null }
/** Requests with an approval not yet spent (oldest first; a later approval after a spend counts again). */
export function pendingReleaseApprovals(decisions) {
  const on = new Set()
  for (const d of decisions || []) for (const line of String(d.text || '').split('\n')) { const p = parseReleaseApproval(line); if (p) p.verb === 'approve' ? on.add(p.request) : on.delete(p.request) }
  return [...on]
}

// ---- A33 item 1/2: the repo's git author (rules.json, kind git-author). A git commit that would be made as anyone else is refused.
// ctx: { cwd, env, expectFor(dir) -> the rule ({ id, author: { name, email } }) or null, configAuthor(dir) -> { name, email } from git config }.
// What git uses, highest first: --author, then GIT_AUTHOR_NAME/EMAIL (set in front of the command, or in the session), then -c user.*, then the config.
export function commitAuthorRule(tool, ti, ctx) {
  if (tool !== 'Bash' && tool !== 'PowerShell') return null
  const text = shellOf(tool, ti)
  if (!/\bgit\b/.test(text) || !/\bcommit\b/.test(text)) return null
  const home = ctx.home || homedir(), env = ctx.env || {}, F = folderWalk(ctx.cwd || '/', { home, env, sub: variablesOf(text, ctx.tmp, env, home).sub })
  const V = variablesOf(text, ctx.tmp, env, home), exported = [] // each with the ( ) it was made in: it ends there
  const known = (x) => x != null && !/[$`]/.test(x) // "$(git config user.name)": nobody can tell here, so the configured one counts
  for (const raw of withChecks(simpleCommands(text))) {
    const inline = {}, sc = scopeOf(raw); for (const e of exported) if (e.sc.every((x, i) => sc[i] === x)) { if (known(e.v)) inline[e.k] = e.v; else delete inline[e.k] }
    if (raw[0] === 'export') { for (const x of raw.slice(1)) { const m = /^(GIT_AUTHOR_NAME|GIT_AUTHOR_EMAIL)(?:=(.*))?$/.exec(x); if (m) exported.push({ k: m[1], v: m[2] == null ? V.vars.get(m[1]) : V.sub(m[2]), sc }) } continue }
    if (raw[0] === 'unset') { for (const x of raw.slice(1)) exported.push({ k: x, v: null, sc }); continue }
    for (const x of raw) { const m = /^(GIT_AUTHOR_NAME|GIT_AUTHOR_EMAIL)=(.*)$/.exec(x); if (m) { const v = V.sub(m[2]); if (known(v)) inline[m[1]] = v; else delete inline[m[1]] } else if (!/^[A-Za-z_][A-Za-z0-9_]*=/.test(x) && x !== 'env') break }
    F.enter(raw); const w = stripWrappers(raw); if (!w.length || F.cd(w)) continue
    const cmd = w[0].replace(/^.*\//, ''), args = w.slice(1), cur = F.cur
    if (cmd !== 'git') continue
    let i = 0, dir = cur; const cfg = {} // a folder that can't be told: judged as the session's own
    while (i < args.length && args[i].startsWith('-')) {
      if (args[i] === '-C') { dir = F.dir(dir, args[i + 1] || '.'); i += 2; continue }
      if (args[i] === '-c') { const m = /^user\.(name|email)=(.*)$/i.exec(args[i + 1] || ''); if (m) cfg[m[1].toLowerCase()] = m[2]; i += 2; continue }
      i += /^--(git-dir|work-tree|namespace)$/.test(args[i]) ? 2 : 1
    }
    if (args[i] !== 'commit') continue
    if (dir === null) dir = ctx.cwd || '/'
    const rule = ctx.expectFor(dir); if (!rule || !rule.author) continue
    let flagAuthor = null
    for (let k = i + 1; k < args.length; k++) { const m = /^--author=(.*)$/.exec(args[k]); if (m) flagAuthor = m[1]; else if (args[k] === '--author') flagAuthor = args[k + 1] || '' }
    const fa = flagAuthor != null ? parseAuthorText(flagAuthor) : null
    let conf = null; const confOf = () => conf || (conf = ctx.configAuthor(dir) || {})
    const eff = {
      name: (fa && fa.name) || inline.GIT_AUTHOR_NAME || env.GIT_AUTHOR_NAME || cfg.name || confOf().name || '',
      email: (fa && fa.email) || inline.GIT_AUTHOR_EMAIL || env.GIT_AUTHOR_EMAIL || cfg.email || confOf().email || '',
    }
    const want = rule.author
    const bad = (want.email && String(eff.email).toLowerCase() !== String(want.email).toLowerCase()) || (want.name && eff.name !== want.name)
    if (!bad) continue
    const wantText = [want.name, want.email && '<' + want.email + '>'].filter(Boolean).join(' ')
    return { kind: 'author', action: 'deny', message: 'Not run: this commit would be made as ' + ([eff.name, eff.email && '<' + eff.email + '>'].filter(Boolean).join(' ') || 'an unset author') + ', but commits in ' + dir + ' are made as ' + wantText + ' (standing rule ' + rule.id + ', ' + rule.source + '). Set it in your worktree: git config --worktree user.name "' + (want.name || '') + '"' + (want.email ? ' && git config --worktree user.email "' + want.email + '"' : '') + ' (git config extensions.worktreeConfig true first, if git asks), then commit again.' }
  }
  return null
}
const parseAuthorText = (s) => { const m = /^(.*?)\s*<([^<>\s]*)>\s*$/.exec(String(s).trim()); return m ? { name: m[1].trim(), email: m[2] } : /@/.test(s) ? { name: '', email: String(s).trim() } : { name: String(s).trim(), email: '' } }

// ---- A33 item 3: audit/scan teams are read-only toward external systems, and download no files or attachments, unless the person allowed it:
// team decided "allow download" / "allow external". These two are apart from KINDS on purpose: "allow all" never opens them.
export const AUDIT_KINDS = ['download', 'external']
export function auditAllowed(decisions) {
  const on = new Set()
  for (const d of decisions || []) for (const line of String(d.text || '').split('\n')) {
    const m = /^\s*(allow|forbid)\s+(downloads?|external(?:[- ]writes?)?)\b/i.exec(line); if (!m) continue
    const k = /^download/i.test(m[2]) ? 'download' : 'external'
    m[1].toLowerCase() === 'allow' ? on.add(k) : on.delete(k)
  }
  return on
}
const WRITE_VERBS = new Set(['create', 'update', 'delete', 'remove', 'add', 'post', 'send', 'edit', 'set', 'upload', 'write', 'move', 'assign', 'unassign', 'archive', 'close', 'merge', 'comment', 'reply', 'publish', 'patch', 'put', 'insert', 'modify', 'rename', 'invite', 'share', 'submit', 'transition', 'schedule', 'cancel', 'approve', 'reject', 'react', 'mark', 'link', 'attach', 'duplicate', 'restore', 'reopen', 'resolve', 'upsert', 'append', 'replace', 'save', 'push', 'fork', 'trigger', 'execute', 'apply', 'deploy'])
// These change something only as the first word of a name: in performance_start_trace or get_run they do not.
const FIRST_VERBS = new Set(['start', 'stop', 'run', 'complete', 'enable', 'disable', 'pause', 'resume', 'tag'])
const READ_VERBS = new Set(['get', 'list', 'search', 'read', 'fetch', 'find', 'describe', 'query', 'count', 'view', 'show', 'lookup'])
const DOWNLOAD_WORDS = /download|attachment|export/i
const wordsOf = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
const NOUN_TOO = new Set(['link', 'mark', 'comment', 'post', 'share', 'set', 'schedule', 'update', 'merge', 'reply', 'move', 'patch', 'push', 'fork', 'trigger', 'deploy', 'execute', 'apply'])
// run_report and run_query ask for something; run_workflow does something. SQL that only selects reads.
const SQL_BEGINS_WRITE = new RegExp('^\\(*\\s*(?:' + [
  'insert\\s+(?:(?:or\\s+)?\\w+\\s+)?into', 'insert\\s+\\S+\\s+(?:values|select)\\b', 'replace\\s+into', 'delete\\s+from', 'delete\\s+\\S+\\s+where\\b', 'merge\\s+into', 'merge\\s+\\S+\\s+using\\b', 'update\\s+\\S+(?:\\s+(?:as\\s+)?\\w+)?\\s+set', 'truncate\\s+[^(\\s]',
  // What can be created or dropped differs by database, so any word counts: a question that happens to begin like this is asked again in other words, a change is not undone.
  '(?:create|alter|drop)\\s+(?!(?:an?|the|of|in|by|for|from|to|off|rate|date)\\s)\\S',
  'grant\\s[^;]*\\bto\\s', 'revoke\\s[^;]*\\bfrom\\s', 'call\\s+[\\w."]+\\s*\\(', 'vacuum\\b', 'do\\s+x', 'copy\\s+into\\s', 'copy\\s+\\S+\\s+from', 'exec(?:ute)?\\s+(?!(?:summary|team|overview|time)\\b)[\\w\\[]', 'pragma\\s+[\\w.]+\\s*='].join('|') + ')', 'i')
/** Does SQL text change something? Statement by statement, by how each (or a line of it) begins: a question in words may name a table to create. */
const sqlWrites = (q) => [...q.split(';'), ...q.split('\n'), ...q.replace(/^\s*--[^\n]*/gm, '').split(';')].some((s) => SQL_BEGINS_WRITE.test(s.trim()) || (/^\(*\s*(?:with|explain|begin|declare|if\s+(?:\d|not|exists|object_id))\b/i.test(s.trim()) && SQL_WRITES.test(s)))
const ASKS = /^(quer(y|ies)|reports?|search|tests?|checks?|audits?|lint|sql)$/, SQL_READS = /^\s*(?:--[^\n]*\n\s*)*\(*\s*(?:select|with|show|explain|describe|desc|pragma|values)\b/i
const SQL_WRITES = /\b(?:insert\s+into|delete\s+from|merge\s+into|update\s+[\w".]+\s+set|truncate\s|(?<!show\s+)(?:create|alter|drop)\s+\w|grant\s|revoke\s)/i
const sqlOf = (ti) => { const q = ti && (ti.query ?? ti.sql ?? ti.statement ?? ti.sql_query); return typeof q === 'string' ? q.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\$(\w*)\$[\s\S]*?\$\1\$|\/\*[\s\S]*?\*\/|--(?=\s|$)[^\n]*/g, (m) => (/^(\/\*|--)/.test(m) ? ' ' : "x")) : '' } // one pass: a -- in quotes is no comment, a quote in a comment no string
/** Whether an MCP tool's name only reads: a reading verb first, and no changing one after it, except as the thing read (get_link, list_comments, get_merge_status). */
export function mcpReads(name) {
  const ws = wordsOf(name), i = ws.findIndex((w) => READ_VERBS.has(w) || WRITE_VERBS.has(w))
  if (i < 0 || !READ_VERBS.has(ws[i]) || ws.includes('or') || ws.includes('and')) return false
  return !ws.some((w, k) => k > i && WRITE_VERBS.has(w) && !NOUN_TOO.has(w) && ws[k - 1] !== 'to')
}
const GH_ITEM = /^(create|comment|edit|close|reopen|merge|review|delete|lock|unlock|transfer|pin|unpin|set|add|ready|develop|rename|item-(add|edit|delete|create|archive)|field-(create|delete)|copy|link|unlink|update-branch)$/
const GH_CHANGES = { label: /^(create|edit|delete|clone)$/, ...Object.fromEntries(['issue', 'pr', 'gist', 'project', 'secret', 'variable', 'ssh-key', 'gpg-key', 'cache'].map((k) => [k, GH_ITEM])), repo: /^(create|delete|edit|rename|archive|unarchive|fork|sync)$/, workflow: /^(run|enable|disable)$/, run: /^(cancel|rerun|delete)$/, release: /^(create|delete|delete-asset|edit|upload)$/ }
/** The words of an aws or gsutil command without its options, wherever they stand. */
const bucketWords = (cmd, args) => {
  if (cmd === 'gsutil') { // its own options, the verb, then the verb's: -u takes a value before rsync and none after it
    let i = 0; while (i < args.length && args[i].startsWith('-')) i += /^-[hiou]$/.test(args[i]) ? 2 : 1
    return args[i] ? [args[i], ...optionsOf(args.slice(i + 1), args[i] === 'rsync' ? 'xjy' : 'ajzsL', '').rest] : []
  }
  return awsWords(args)
}
const awsWords = (args) => optionsOf(args, '', 'profile region output endpoint-url query color ca-bundle cli-read-timeout cli-connect-timeout acl exclude include storage-class sse sse-kms-key-id content-type cache-control content-encoding metadata metadata-directive expires grants page-size request-payer content-disposition content-language website-redirect expected-size checksum-algorithm copy-props source-region sse-c sse-c-key sse-c-copy-source sse-c-copy-source-key').rest
/** For an audit/scan team: { kind: 'download' | 'external', action: 'deny', message } when the call downloads a file or writes to an external system, or null. */
export function auditRule(tool, ti, allowed = new Set()) {
  const how = (k) => ' This is an audit/scan team: ' + (k === 'download' ? 'files and attachments are not downloaded' : 'external systems are only read') + ' unless the person says so; then the lead records it: team decided "allow ' + k + '".'
  const hit = (k, what) => allowed.has(k) ? null : { kind: k, action: 'deny', message: 'Not run: ' + what + '.' + how(k) }
  if (/^mcp__/.test(tool)) {
    const name = tool.split('__').slice(2).join('__') || tool, ws = wordsOf(name)
    if (DOWNLOAD_WORDS.test(name) || (ws.includes('file') && ws.some((w) => ['get', 'fetch', 'read', 'content', 'contents'].includes(w)))) return hit('download', tool + ' fetches a file or attachment')
    // The first verb says what it does: get_link and list_marks read. "get_or_create" does both.
    const server = wordsOf(tool.split('__')[1] || ''), first = ws.findIndex((w) => !server.includes(w)), lead = ws[first], next = ws[first + 1] || ''
    if (lead === 'execute' || lead === 'run') {
      const q = sqlOf(ti), more = ws.slice(first + 1), sql = more.includes('sql'), writes = sqlWrites(q) || (sql && SQL_WRITES.test(q))
      if (writes && (sql || more.some((x) => /^quer/.test(x)))) return hit('external', tool + ' changes the database')
      // run_accessibility_audit asks; run_delete_query does not. What an execute_sql gets must be seen to read.
      if ((ASKS.test(next) || (ASKS.test(more[more.length - 1] || '') && !more.some((x) => WRITE_VERBS.has(x) && (/^(quer|sql)/.test(more[more.length - 1]) || !NOUN_TOO.has(x))))) && !writes && (!sql || SQL_READS.test(q))) return null
    }
    const verb = ws.find((w) => READ_VERBS.has(w) || WRITE_VERBS.has(w))
    if (verb && mcpReads(name)) return null
    // deploy_status and run_details ask about one; start_trace and resume_session change nothing outside.
    if (ws.length <= Math.max(first, 0) + 2 && /^(run|deploy|trigger|execute|apply)$/.test(ws[ws.length - 2] || '') && /^(status|details?|list|history|logs?|info)$/.test(ws[ws.length - 1])) return null
    if (FIRST_VERBS.has(lead) && /^(trace|tracing|profil\w*|recording|session)$/.test(next) && ws.slice(first + 2).every((x) => /^(recording|session|trace)$/.test(x))) return null
    if (ws.some((w) => WRITE_VERBS.has(w)) || next && FIRST_VERBS.has(lead) || lead === 'log' && /^(time|work|hours)$/.test(next)) return hit('external', tool + ' changes an external system')
    return null
  }
  if (tool !== 'Bash' && tool !== 'PowerShell') return null
  const text = shellOf(tool, ti)
  if (!/\b(curl|wget|gh|aws|gsutil|scp|rsync|http|https|xh)\b/.test(text)) return null
  let fetched = null, at = 0
  for (const raw of withChecks(simpleCommands(text, 0, { interp: true }))) { // the > in a script fed to python or node is that language's
    const w = stripWrappers(raw); if (!w.length) continue
    const cmd = w[0].replace(/^.*\//, ''), args = w.slice(1)
    const redirect = raw.some((x, i) => { const m = redirectAt(raw, i); if (!m) return false; const t = m[1] || raw[i + 1] || ''; return !/^&|^\/dev\/null$/.test(t) })
    // curl ... | tee file saves it as > file does.
    if (cmd === 'tee' && pipedAt.has(raw) && fetched && args.some((a) => !a.startsWith('-') && !/^\/dev\/(null|std\w+|tty|fd\/\d+)$|^>/.test(a))) { const r = hit('download', fetched + ' ... | tee saves a download to a file'); if (r) return r }
    // It goes on through the rest of the pipe (curl | jq | tee f); a command in a $( ) of it is not part of the pipe.
    const deep = scopeOf(raw).length
    if (cmd === 'curl' || cmd === 'wget') { fetched = cmd; at = deep } else if (!pipedAt.has(raw) && deep <= at) fetched = null
    if (cmd === 'wget') {
      const c = wgetCall(args)
      if (c.sends) { const r = hit('external', 'wget sends data to (or changes) an external system'); if (r) return r }
      if (c.saves.length || redirect) { const r = hit('download', 'wget downloads files'); if (r) return r }
    }
    if (cmd === 'curl') {
      const c = curlCall(args)
      if ((c.method && c.method !== 'GET' && c.method !== 'HEAD') || c.sends) { const r = hit('external', 'curl sends data to (or changes) an external system'); if (r) return r }
      if (c.saves.length || redirect) { const r = hit('download', 'curl saves a download to a file'); if (r) return r }
    }
    if ((cmd === 'http' || cmd === 'https' || cmd === 'xh')) {
      if (args.includes('--download') || args.includes('-d')) { const r = hit('download', cmd + ' --download saves a file'); if (r) return r }
      if (/^(POST|PUT|PATCH|DELETE)$/i.test(args.find((a) => !a.startsWith('-')) || '')) { const r = hit('external', cmd + ' sends a change to an external system'); if (r) return r }
    }
    if (cmd === 'gh') {
      const { pos, writes } = ghCall(args)
      if ((pos[0] === 'release' || pos[0] === 'run') && pos[1] === 'download') { const r = hit('download', 'gh ' + pos[0] + ' download saves files'); if (r) return r }
      if (GH_CHANGES[pos[0]] && GH_CHANGES[pos[0]].test(pos[1] || '')) { const r = hit('external', 'gh ' + pos[0] + ' ' + pos[1] + ' changes GitHub'); if (r) return r }
      if (writes) { const r = hit('external', 'gh api ' + writes + ' changes GitHub'); if (r) return r }
    }
    if (cmd === 'aws' || cmd === 'gsutil') {
      const ps = bucketWords(cmd, bareWords(args)), [verb, ...on] = cmd === 'aws' ? (ps[0] === 's3' ? ps.slice(1) : []) : ps, remote = (p) => /^(s3|gs):\/\//.test(p || ''), last = on[on.length - 1]
      if (/^(cp|sync|rsync|mv)$/.test(verb || '')) {
        if (remote(last) && (on.length > 1 || (verb === 'cp' && args.includes('-I')))) { const r = hit('external', cmd + ' writes to the bucket'); if (r) return r }
        if (verb === 'mv' && on.some(remote)) { const r = hit('external', cmd + ' mv takes files out of the bucket'); if (r) return r }
        if (on.slice(0, -1).some(remote) && (last !== '-' || redirect)) { const r = hit('download', cmd + ' copies files down from the bucket'); if (r) return r }
      }
      if (/^(rm|rb|mb)$/.test(verb || '')) { const r = hit('external', cmd + ' ' + verb + ' changes the bucket'); if (r) return r }
    }
    if (cmd === 'scp' || cmd === 'rsync') {
      const ps = args.filter((a) => !a.startsWith('-')), remote = (p) => /^[^/\s]*:/.test(p || '') && !/^(?:[A-Za-z]:\\|[A-Z]:\/)/.test(p)
      if (ps.slice(0, -1).some(remote) && !remote(ps[ps.length - 1])) { const r = hit('download', cmd + ' copies files down from another machine'); if (r) return r }
      if (remote(ps[ps.length - 1])) { const r = hit('external', cmd + ' writes to another machine'); if (r) return r }
    }
  }
  return null
}

// ---- A34 (T185 note): members never reach a remote on their own: git fetch, pull, remote update (push is a fixed rule above). They build on what the
// lead names (installed.json's commit, a pushed branch). The person can open it for a team: team decided "allow fetch". The lead is not held.
export function memberRemoteRule(tool, ti, allowed = false) {
  if (allowed || (tool !== 'Bash' && tool !== 'PowerShell')) return null
  const text = shellOf(tool, ti); if (!/\b(fetch|pull|remote)\b/.test(text)) return null
  for (const raw of withChecks(simpleCommands(text))) {
    const w = stripWrappers(raw); if (w[0] !== 'git' && !/\/git$/.test(w[0] || '')) continue
    const args = w.slice(1); let i = 0
    while (i < args.length && args[i].startsWith('-')) i += /^-[Cc]$|^--(git-dir|work-tree|namespace)$/.test(args[i]) ? 2 : 1
    const sub = args[i], next = args[i + 1]
    if (sub === 'fetch' || sub === 'pull' || (sub === 'remote' && /^(update|prune)$/.test(next || '')) || (sub === 'submodule' && next === 'update' && args.includes('--remote')))
      return { kind: 'fetch', action: 'deny', message: 'Not run: git ' + sub + (sub === 'remote' || sub === 'submodule' ? ' ' + next : '') + '. A member does not fetch or pull: build on the commit or branch your task names (it is already here), or ask the lead. If the person wants it, the lead records team decided "allow fetch".' }
  }
  return null
}
export const fetchAllowed = (decisions) => { let on = false; for (const d of decisions || []) for (const line of String(d.text || '').split('\n')) { const m = /^\s*(allow|forbid)\s+fetch\b/i.exec(line); if (m) on = m[1].toLowerCase() === 'allow' } return on }
// T211 item 3: no team session asks the person through AskUserQuestion: it stops the session until the person is back, outside Coordination's Questions.
export function askUserRule(tool, lead = false) {
  if (tool !== 'AskUserQuestion') return null
  return { kind: 'ask-user', action: 'deny', message: 'Not run: AskUserQuestion stops this session until the person is back, and the question would not show in Coordination. ' + (lead
    ? 'Put it to the person with team ask "<question>" --options "a|b" --default a --reversible yes|no --deadline 2h, and carry on; the answer comes back as a message.'
    : 'Send it to the lead: team report "<question, with the options and what you recommend>" (or team ask ... for a question only the person can answer), and carry on with what you can.') }
}
// T212 (A56): the Anthropic key Chatdeck counts tokens with (CHATDECK_ANTHROPIC_KEY, ANTHROPIC_API_KEY) is for Chatdeck's helper alone. A team session (lead or
// member) is started without it (tokens.mjs stripKeys); this rule closes the other ways to it: naming the variables, contacting api.anthropic.com, dumping the
// environment of Chatdeck's processes (printenv, a bare env/export -p/set/declare -p, ps with the e flag, /proc/<pid>/environ, launchctl getenv/print, a debugger
// attached to a process), and starting a program in a terminal of Chatdeck's own (hc run / hc exec / hc connect: that terminal would have the app's environment).
// Known gap: a command built from pieces at run time (one that spells a name or a program out of parts) is not seen; the key being absent from the
// session's environment and the helper only ever sending it to count_tokens are what hold then.
export const KEY_NAMES = /CHATDECK_ANTHROPIC_KEY|ANTHROPIC_API_KEY/i
export const KEY_HOST = /api\.anthropic\.com/i
const KEY_DUMP_BIN = /^(?:printenv|lldb|gdb|gcore|dtruss|strace|ltrace|vmmap)$/
const PS_ARG_OPTS = /^-(?:[opCuUtGgs]|-(?:pid|format|user|sort))$/
function envDumpIn(w, depth = 0) {
  w = stripWrappers(w, 'env'); const i = 0
  if (!w.length || /^-[vV]/.test(w[0])) return null
  const cmd = w[i].replace(/^.*[\\/]/, ''), rest = w.slice(i + 1)
  if (KEY_DUMP_BIN.test(cmd)) return cmd === 'printenv' ? 'printenv' : cmd
  if (cmd === 'env') {
    let j = 0
    while (j < rest.length && (/^(?:-i|-0|-v|--ignore-environment|--null|--debug|--)$/.test(rest[j]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(rest[j]) || /^--unset=/.test(rest[j]) || (/^-u$/.test(rest[j]) && ++j))) j++
    return j >= rest.length ? 'env with no command (it prints the environment)' : depth < 4 ? envDumpIn(rest.slice(j), depth + 1) : null
  }
  if (cmd === 'export' && (!rest.length || rest.some((a) => /^-[a-z]*p/.test(a)))) return 'export -p'
  if ((cmd === 'declare' || cmd === 'typeset') && (!rest.length || rest.some((a) => /^-[a-zA-Z]*p/.test(a)) || (rest.some((a) => /^-[a-zA-Z]*x/.test(a)) && !rest.some((a) => !/^[-+]/.test(a))))) return cmd + ' -p' // declare -x NAME=1 only sets one
  if (cmd === 'set' && !rest.length) return 'set with no arguments'
  if (cmd === 'compgen' && rest.some((a) => /^-[a-z]*[ev]/.test(a))) return 'compgen -e'
  if (cmd === 'launchctl' && rest.some((a) => /^(?:getenv|export|print|procinfo|dumpstate|print-cache)$/.test(a))) return 'launchctl ' + rest.find((a) => /^[a-z]/.test(a))
  if (cmd === 'ps') {
    for (let k = 0; k < rest.length; k++) {
      const a = rest[k]
      if (PS_ARG_OPTS.test(a)) { k++; continue }
      if (!/^--/.test(a) && !/^-[a-zA-Z]*E/.test(a) && /^-[a-zA-Z]*[opCuUtGgsqO]$/.test(a)) { k++; continue } // -eo etime, -fC name: the next word is its value
      if (/^[a-df-zA-Z]*[oOUpt]$/.test(a)) { k++; continue } // ps axo etime
      if (a === '-E' || a === '--environment' || /^-[a-zA-Z]*E/.test(a)) return 'ps -E'
      if (!a.startsWith('-') && /^[a-zA-Z]*e[a-zA-Z]*$/.test(a)) return 'ps ' + a + ' (the e flag prints each process\'s environment)'
    }
  }
  if (cmd === 'hc') { const sub = rest.find((a) => !a.startsWith('-')); if (sub === 'run' || sub === 'exec' || sub === 'connect') return 'hc ' + sub + ' (it starts a program with the app\'s environment)' }
  return null
}
/** { kind: 'key', action: 'deny', message } when a tool call names the key, contacts the key's host or dumps a Chatdeck process's environment; else null. Lead and members alike. */
export function keyRule(tool, ti) {
  const deny = (what) => ({ kind: 'key', action: 'deny', message: 'Not run: ' + what + '. Chatdeck\'s Anthropic key (used only to count tokens) is Chatdeck\'s own: it is not in a team session\'s environment, and a session does not read it, use it or send anything to Anthropic with it. Task sizes come from team start, which asks Chatdeck\'s helper. Nothing was sent or changed.' })
  if (tool === 'WebFetch' || tool === 'WebSearch') { const u = String(ti.url || ti.query || ''); return KEY_HOST.test(u) ? deny('this contacts api.anthropic.com') : null }
  if (tool === 'Read' || tool === 'NotebookRead' || tool === 'Grep' || tool === 'Glob') { const p = String(ti.file_path || ti.notebook_path || ti.path || ti.pattern || ''); return /\/proc\/[^/]+\/environ\b/.test(p) ? deny('this reads a process\'s environment') : null }
  const text = tool === 'Bash' || tool === 'PowerShell' ? String(ti.command || '') : tool === 'REPL' ? String(ti.code || '') : ''
  if (!text) return null
  if (KEY_NAMES.test(text)) return deny('the command names Chatdeck\'s Anthropic key variable')
  if (KEY_HOST.test(text)) return deny('the command contacts api.anthropic.com')
  if (/\/proc\/[^\s'"`;|&]*\/environ\b|\/proc\/\S*\benviron\b/.test(text)) return deny('the command reads a process\'s environment')
  if (tool === 'REPL') return null
  for (const raw of simpleCommands(shellOf(tool, ti))) { const d = envDumpIn(bareWords(raw)); if (d) return deny('the command would print or reach the environment of Chatdeck\'s processes (' + d + ')') }
  return null
}
// T211 item 4: git log -S/-G (pickaxe) over every branch walks the whole history of every ref; memguard killed two such runs at 4 GB. Refused
// unless a path filter narrows it.
export function pickaxeAllRule(tool, ti) {
  if (tool !== 'Bash' && tool !== 'PowerShell') return null
  const text = shellOf(tool, ti); if (!/\blog\b/.test(text) || !/(^|\s)-[SG]|--pickaxe|--all\b|--branches|--glob|--remotes/.test(text)) return null
  for (const raw of withChecks(simpleCommands(text))) {
    const w = stripWrappers(bareWords(raw)); if (w[0] !== 'git' && !/\/git$/.test(w[0] || '')) continue
    const args = w.slice(1); let i = 0
    while (i < args.length && args[i].startsWith('-')) i += /^-[Cc]$|^--(git-dir|work-tree|namespace)$/.test(args[i]) ? 2 : 1
    if (args[i] !== 'log' && args[i] !== 'whatchanged') continue
    const rest = args.slice(i + 1), dd = rest.indexOf('--')
    const opts = dd >= 0 ? rest.slice(0, dd) : rest, paths = dd >= 0 ? rest.slice(dd + 1) : []
    // A path may also stand without the --: a word with the ending of a file or a slash at its end (v1.2.x and release/2.x are branches), and not the value of an option or a branch.
    if (dd < 0) paths.push(...opts.filter((a, k) => !a.startsWith('-') && !/^(-[SGnL]|--(since|until|after|before|author|committer|grep|format|pretty|glob|branches|remotes|date|max-count|skip|exclude|decorate-refs))$/.test(opts[k - 1] || '') && /(\.[A-Za-z]\w*|\/)$|^\.\.?\//.test(a) && !/(^|[/-])v?\d+(\.(\d+|x))*$/.test(a) && !/\.\./.test(a.replace(/^(\.\.\/)+/, ''))))
    const pick = opts.some((a) => /^-[SG]/.test(a) || /^--pickaxe/.test(a))
    const every = opts.some((a) => /^--(all|branches|remotes|tags|glob)(=|$)/.test(a) || a === '--reflog')
    if (pick && every && !paths.length) return { kind: 'pickaxe', action: 'deny', message: 'Not run: git log -S/-G over every branch (--all/--branches/--glob) with no path filter reads the whole history of every ref; memguard killed two such runs at 4 GB. Search one branch with a path filter (git log -S<text> <branch> -- <path>), or search the files with rg / git grep <text> <branch>.' }
  }
  return null
}
// T211 item 5: a read-only task (team task add --read-only [--output <file>]) changes nothing but its one output file. Allowed: that file, the
// folders in allow (the team's specs and scout, temp folders). Refused: Edit/Write/MultiEdit/NotebookEdit elsewhere, git commands that change
// the tree or the branch, and in-place edits (sed -i, perl -i), and (T217) writes through shell redirection (> f, >> f, &> f, >| f) and tee, except to /dev/null; 2>&1 and >&2 only move a descriptor.
const RO_GIT = new Set(['commit', 'switch', 'checkout', 'stash', 'reset', 'merge', 'rebase', 'cherry-pick', 'revert', 'apply', 'am', 'restore', 'rm', 'mv', 'add', 'clean', 'worktree', 'branch', 'tag', 'push'])
export function readOnlyRule(tool, ti, { output = null, allow = [], cwd = '/', home = homedir(), env = {}, tmp = undefined, task = 'this task' } = {}) {
  const okPath = (p) => { const r = resolve(cwd || '/', expand(String(p), home, env)); return (output && r === resolve(output)) || allow.some((d) => inside(r, resolve(d))) }
  const okAt = (p, base) => { const r = resolve(base, expand(String(p), home, env)); return (output && r === resolve(output)) || allow.some((d) => inside(r, resolve(d))) }
  const deny = (what) => ({ kind: 'read-only', action: 'deny', message: 'Not run: ' + task + ' is read-only' + (output ? ': change nothing except ' + output : ': change nothing') + ' (the team\'s specs and scout folders and temp folders stay writable). ' + what + ' If the task needs a change, say so in your report: team report "<what should change, and where>".' })
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) { const p = ti.file_path || ti.notebook_path; return p && !okPath(p) ? deny(tool + ' of ' + p + ' was refused.') : null }
  if (tool !== 'Bash' && tool !== 'PowerShell') return null
  const text = shellOf(tool, ti)
  const { sub, subAll } = variablesOf(text, tmp, env, home), F = folderWalk(cwd, { home, env, sub }) // T217: cd and pushd move where a relative redirect target lands
  const okTo = (p, at) => subAll(F.here(p)).every((x) => { const e = expand(x, home, env); return !/[$`*?]/.test(e) && (isAbsolute(e) || at !== null) && okAt(e, at || '/') })
  for (const raw of withChecks(simpleCommands(text, 0, { interp: true }))) { // the > in a script fed to python or node is that language's
    F.enter(raw); const w = stripWrappers(raw); if (!w.length || F.cd(w)) continue
    const cmd = w[0].replace(/^.*\//, ''), args = w.slice(1), at = F.cur
    // T217: a redirect writes its file whatever the command is; the same parsing as the install-folder rule (fd moves are not writes).
    for (let i = 0; i < raw.length; i++) {
      const m = redirectAt(raw, i); if (!m) continue
      let target = m[1]
      if (/^&(?:\d+|-)$/.test(target) && /^\d?>/.test(raw[i])) continue // 2>&1, >&2, >&-
      if (target.startsWith('&') && /^\d?>/.test(raw[i])) target = target.slice(1) // >&file
      if (!target) target = (raw[i + 1] || '').replace(/^&(?=\D)/, '')
      if (!target) return deny('A redirect with no file the gate can read (>| splits at the pipe) was refused.') // >| f arrives as ">" then a new command
      if (/^&(?:\d+|-)$/.test(target) || target === '/dev/null') continue
      if (!okTo(target, at)) return deny('A redirect (> ' + target + ') was refused: it writes that file.')
    }
    if (cmd === 'tee') { const files = args.filter((a) => !a.startsWith('-')); const bad = files.find((f) => f !== '/dev/null' && !okTo(f, at)); if (bad) return deny('tee to ' + bad + ' was refused.') }
    if (cmd === 'git') {
      let i = 0; while (i < args.length && args[i].startsWith('-')) i += /^-[Cc]$|^--(git-dir|work-tree|namespace)$/.test(args[i]) ? 2 : 1
      const sub = args[i], rest = args.slice(i + 1).filter((_a, k, all) => !/^--(sort|format|color|column)$/.test(all[k - 1] || ''))
      if (!RO_GIT.has(sub)) continue
      // Only saying what it would do changes nothing (commit -n is another thing: it skips the hooks).
      if (rest.includes('--dry-run') || (/^(add|clean|rm|mv)$/.test(sub) && rest.some((a) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a))) || (sub === 'apply' && rest.some((a) => /^--(check|stat|numstat|summary)$/.test(a)) && !rest.includes('--apply'))) continue
      // Listing: no name given, or one that --list, --contains, --merged and the like take.
      if ((sub === 'branch' || sub === 'tag') && !rest.some((a) => /^-[a-zA-Z]*[dDmMfcCuFs]/.test(a) || /^--(delete|move|force|copy|set-upstream-to|unset-upstream|edit-description|annotate|sign|message|file|create-reflog)\b/.test(a))
        && (!rest.some((a) => !a.startsWith('-')) || rest.some((a) => /^(-l|--list|--contains|--no-contains|--merged|--no-merged|--points-at)(=|$)/.test(a) || (sub === 'tag' && /^-n\d*$/.test(a))))) continue
      if (sub === 'stash' && (rest[0] === 'list' || rest[0] === 'show')) continue
      if (sub === 'worktree' && rest[0] === 'list') continue
      return deny('git ' + sub + ' was refused.')
    }
    if (inPlace(cmd, args)) { const files = inPlaceFiles(args, bareWords(raw).slice(bareWords(raw).length - bareWords(w).length + 1).filter((a) => !a.startsWith('-') && a !== '')); if (!files.length || files.some((f) => !okTo(f, at))) return deny(cmd + ' -i (an in-place edit) was refused.') }
  }
  return null
}
// T211 item 9: the git commit commands in a shell line, with the folder each runs in (cd, pushd and -C followed) and whether -a/--all is given.
// add: what git add names before it in the same line, and the paths the commit names itself (pathspecs): not in the index yet when the gate looks. force: git add -f.
const COMMIT_VALUE = /^(-[a-zA-Z]*[mFCct]|--(message|file|author|date|template|reuse-message|reedit-message|fixup|squash|cleanup|trailer|pathspec-from-file))$/
export function commitCalls(text, cwd = '/', home = homedir(), env = {}) {
  const out = [], added = [], F = folderWalk(cwd, { home, env, sub: variablesOf(String(text || ''), undefined, env, home).sub }); let forced = false
  const spec = (a) => (/[$`]/.test(a) ? ':/' : expand(a, home, env)) // one we can't read: everything
  for (const raw of withChecks(simpleCommands(String(text || '')))) {
    F.enter(raw); const w = stripWrappers(raw); if (!w.length || F.cd(w)) continue
    const cmd = w[0].replace(/^.*\//, ''), args = w.slice(1), cur = F.cur
    if (cmd === 'xargs' && args.some((a, k) => /(^|\/)git$/.test(a) && args.slice(k + 1).some((x) => x === 'add' || x === 'stage'))) added.push({ dir: cur === null ? cwd : cur, p: ':/', tracked: false }) // the names come from another command: everything
    if (cmd !== 'git') continue
    let i = 0, dir = cur
    while (i < args.length && args[i].startsWith('-')) { if (args[i] === '-C') { dir = F.dir(dir, args[i + 1] || '.'); i += 2; continue } i += /^-c$|^--(git-dir|work-tree|namespace)$/.test(args[i]) ? 2 : 1 }
    if (dir === null) dir = cwd // can't be told: the session's own folder
    if (args[i] === 'add' || args[i] === 'stage') {
      const r = args.slice(i + 1), ps = r.filter((a, k) => !a.startsWith('-') && !/^--(chmod|pathspec-from-file)$/.test(r[k - 1] || '')); if (r.some((a) => a === '--force' || /^-[a-zA-Z]*f/.test(a))) forced = true
      for (const p of ps.length ? ps.map(spec) : r.some((a) => /^(-A|-u|--all|--update|--pathspec-from-file.*)$/.test(a)) ? [':/'] : []) added.push({ dir, p, tracked: r.some((a) => a === '--update' || /^-[a-zA-Z]*u/.test(a)) })
      continue
    }
    if (args[i] !== 'commit') continue
    const rest = args.slice(i + 1)
    const files = []
    for (let k = 0; k < rest.length; k++) { // T217: -F <file>, -F<file>, --file <file>, --file=<file> (not - : stdin)
      const a = rest[k]; let f = null
      if (a === '-F' || a === '--file') f = rest[++k]
      else if (a.startsWith('--file=')) f = a.slice(7)
      else if (/^-F./.test(a)) f = a.slice(2)
      else if (/^-[a-zA-Z]*F$/.test(a)) f = rest[++k]
      if (f && f !== '-' && !/[$`]/.test(f)) files.push(resolve(dir || '/', expand(f, home, env)))
    }
    const at = (x) => (x.dir === dir || x.p.startsWith(':') ? x.p : resolve(x.dir, x.p)), add = added.filter((x) => inside(x.dir, dir) || inside(dir, x.dir)); const fresh = add.filter((x) => !x.tracked).map(at), known = add.filter((x) => x.tracked).map(at)
    for (let k = 0, only = false; k < rest.length; k++) { const a = rest[k]; if (a === '--') only = true; else if (!only && COMMIT_VALUE.test(a)) k++; else if ((only || !a.startsWith('-')) && !redirectAt(raw, raw.length - rest.length + k) && !/^\d?<|^&/.test(a) && !((m) => m && !m[1])(k > 0 && redirectAt(raw, raw.length - rest.length + k - 1))) known.push(spec(a)) }
    out.push({ files, dir, ...(fresh.length ? { add: fresh, ...(forced ? { force: true } : {}) } : {}), ...(known.length ? { tracked: known } : {}), all: rest.some((a) => a === '--all' || /^-[a-zA-Z]*a[a-zA-Z]*$/.test(a) && !/^-[a-zA-Z]*[mFC]a/.test(a)) })
  }
  return out
}
