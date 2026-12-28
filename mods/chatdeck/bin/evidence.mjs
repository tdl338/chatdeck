// Evidence for "team task done": what a member's work actually was, collected instead of described. Pure helpers plus a few git calls; team.mjs
// wires them to `team check`, `team task done` and `team verify`. Nothing is sent anywhere: evidence stays in the team's files (the task's
// `evidence` field, checks/<member>.jsonl) and in the report to the lead. It is never part of a task's `result` or `notes`.
//
//   team check [--] <command...>   runs the command, passes its output and exit code through, and records command + exit + tail + the state of the tree
//   task done                      attaches: git head, diffstat against where the task began, files outside the task's --context, the checks run since
//   team verify <T>                re-runs the recorded checks where they ran, prints pass/fail per check and risk flags
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, lstatSync, readlinkSync } from 'node:fs'
import { join, resolve, relative, sep, isAbsolute } from 'node:path'
import { tmpdir } from 'node:os'
import { withLogLock } from './logarchive.mjs'

export const BIG_LINES = 400, BIG_FILES = 15, TAIL_LINES = 12, TAIL_CHARS = 1200
// Paths where a mistake costs more: access control, secrets, data shape, the gate and the self-heal that edits code.
// (An author or a tokenizer is neither.)
export const SENSITIVE = /(^|\/)(\.env[^/]*|[^/]*(secret|credential|password|token(?!i[sz])|auth(?!or(?!i[sz]))|permission|policy|security)[^/]*|[^/]*(migration|schema)[^/]*|gaterules\.mjs|taskgate\.mjs|chatdeck-hook|heal\.mjs|known\.mjs|package-lock\.json|mod\.json)(\/|\.|$)/i
// A test folder, a name that starts with "test" as a word (not testimonials), foo.test.js, foo_test.go, FooTest.java.
export const TEST_FILE = /(^|\/)(([Tt]ests?|__tests__)\/.*|[Tt]ests?([-_.A-Z\d][^/]*)?|[^/]*[._-]([Tt]est|[Ss]pec)s?\.(?!(?:md|txt|rst|adoc)$)\w+|[^/]*[a-z\d](Test|Spec)s?\.\w+)$/
const DOC_FILE = /\.(md|txt)$/i

const git = (cwd, args, opts = {}) => { const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts }); return { code: r.status, out: (r.stdout || '').trim(), raw: r.stdout || '', err: (r.stderr || '').trim() } }
const real = (p) => { try { return realpathSync(p) } catch { return resolve(p) } }
const inside = (p, dir) => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep)

export const stripAnsi = (s) => String(s || '').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g, '')
/** The last lines of some output, without colour codes, capped in lines and characters. */
export function tailOf(text, lines = TAIL_LINES, chars = TAIL_CHARS) {
  const l = stripAnsi(text).replace(/\r/g, '\n').split('\n').map((x) => x.replace(/\s+$/, '')).filter((x) => x.length)
  let t = l.slice(-lines).join('\n')
  if (t.length > chars) t = '…' + t.slice(t.length - chars + 1)
  return t
}
/** A command line as it may be shown and stored on the board: NAME=value prefixes and token-like arguments lose their value. */
export function redact(line) {
  return String(line)
    .replace(/(\b[\w-]*(?:authorization|token|secret|password|api[-_]?key)(?::\s+["']?|["']\s*:\s*["']))(?:(?:bearer|basic|token)\s+)?[^\s"']+/gi, '$1…') // a header or a JSON field: "Authorization: Bearer x"
    .replace(/\b(bearer)\s+[^\s"']+/gi, '$1 …')
    .replace(/(:\/\/)[^\s/@"'[]*:(?!\d{1,5}[/?#])[^\s@"']+@/g, '$1…@').replace(/(:\/\/)(?=[^\s/@]*\d)[^\s/@:"']{8,}@/g, '$1…@') // https://user:password@host, https://token@host
    .replace(/([?&](?:[\w-]*(?:token|secret|password|signature)|(?!(?:sort|order|group|partition|primary|foreign|cache|row|public|site|hot|mon|tur|issue|object|translation)[-_]?key)[\w-]*key|[\w-]*sig)=)[^\s&"'#]+/gi, '$1…')
    .replace(/(^|\s)([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|\S*)/g, (m, sp, k) => sp + k + '=…')
    .replace(/(--?[\w-]*(?:token|secret|password|passwd|key|auth(?!or(?!i[sz])))[\w-]*)[= ]+(\S+)/gi, (m, k) => k + ' …')
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{16,}|xox[abp]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,})/g, '…')
}
const quote = (a) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : "'" + String(a).replace(/'/g, "'\\''") + "'")
/** The command line a check was run as, for display and for the gate's rules: one string stays itself, several words are quoted. */
export const lineOf = (argv) => (argv.length === 1 ? argv[0] : argv.map(quote).join(' '))

// ---- the tree: what a check ran against ------------------------------------------------------------------------------------------------
export const gitTop = (cwd) => { const r = git(cwd, ['rev-parse', '--show-toplevel']); return r.code === 0 ? real(r.out) : null }
export const headOf = (cwd) => { const r = git(cwd, ['rev-parse', 'HEAD']); return r.code === 0 ? r.out : null }
/** A fingerprint of the working tree: every file's name, mode and content, committed or not (so committing what was checked doesn't change it). A check on another fingerprint ran on other code. */
export function treeFingerprint(cwd) {
  const top = gitTop(cwd) || cwd, z = (r) => r.raw.split('\0').filter(Boolean)
  const files = new Map(), changed = []
  const none = !headOf(top) // before the first commit: every file git knows of or would add counts as changed
  const had = none ? { code: 0, raw: '' } : git(top, ['ls-tree', '-r', '-z', 'HEAD']), diff = none ? had : git(top, ['diff', 'HEAD', '--raw', '--no-renames', '--no-ext-diff', '-z']), fresh = git(top, ['ls-files', '--others', '--exclude-standard', '-z'])
  if (had.code !== 0 || diff.code !== 0 || fresh.code !== 0) return oldFingerprint(cwd)
  for (const l of z(had)) { const [meta, p] = l.split('\t'), [mode, , sha] = meta.split(' '); files.set(p, mode + ' ' + sha) }
  const d = z(diff); for (let i = 0; i + 1 < d.length; i += 2) { files.delete(d[i + 1]); if (!/ D$/.test(d[i])) changed.push(d[i + 1]) }
  if (none) changed.push(...z(git(top, ['ls-files', '--cached', '-z'])))
  const plain = []
  for (const p of [...changed, ...z(fresh)]) {
    let st; try { st = lstatSync(join(top, p)) } catch { continue }
    if (st.isSymbolicLink()) { const to = Buffer.from(readlinkSync(join(top, p))); files.set(p, '120000 ' + createHash('sha1').update('blob ' + to.length + '\0').update(to).digest('hex')) }
    else if (st.isFile() && !p.includes('\n')) plain.push([p, st.mode & 0o100 ? '100755' : '100644'])
    else files.set(p, 'other ' + (st.isDirectory() ? headOf(join(top, p)) : st.size + ':' + st.mtimeMs))
  }
  if (plain.length) {
    // With core.autocrlf (or "text=auto" in .gitattributes) git leaves a file whose line ends are in the repository as CRLF alone; hash-object alone doesn't know that, and the same file had another print once it was committed.
    const auto = /^(true|input|yes|on|1)$/i.test(git(top, ['config', 'core.autocrlf']).out), asIs = new Set()
    for (let i = 0; i < changed.length; i += 200) for (const l of z(git(top, ['--literal-pathspecs', 'ls-files', '--eol', '-z', '--', ...changed.slice(i, i + 200)]))) { const [info, p] = l.split('\t'); if (/^i\/(crlf|mixed)\s/.test(info) && (/attr\/text=auto\b/.test(info) || (auto && /attr\/\s*$/.test(info)))) asIs.add(p) }
    for (const [list, conf] of [[plain.filter((x) => !asIs.has(x[0])), []], [plain.filter((x) => asIs.has(x[0])), ['--no-filters']]]) {
      if (!list.length) continue
      const h = git(top, ['hash-object', ...conf, '--stdin-paths'], { input: list.map((x) => x[0]).join('\n') + '\n' }), shas = h.out.split('\n')
      if (h.code !== 0 || shas.length !== list.length) return oldFingerprint(cwd)
      list.forEach(([p, mode], i) => files.set(p, mode + ' ' + shas[i]))
    }
  }
  const h = createHash('sha1'); for (const p of [...files.keys()].sort()) h.update(p + '\0' + files.get(p) + '\0')
  return h.digest('hex').slice(0, 16)
}
// Where git can't list or read a file.
function oldFingerprint(cwd) {
  const h = createHash('sha1'); h.update(headOf(cwd) || 'nohead'); h.update(git(cwd, ['diff', 'HEAD', '--no-ext-diff']).raw)
  for (const f of git(cwd, ['ls-files', '--others', '--exclude-standard']).out.split('\n').filter(Boolean).sort()) { let s = ''; try { s = statSync(join(cwd, f)).size + ':' + createHash('sha1').update(readFileSync(join(cwd, f))).digest('hex') } catch {} h.update(f + '\0' + s + '\0') }
  return h.digest('hex').slice(0, 16)
}

// ---- checks ----------------------------------------------------------------------------------------------------------------------------
export const checksFile = (teamDir, member) => join(teamDir, 'checks', String(member).replace(/[^\w.-]/g, '_') + '.jsonl')
export function readChecks(file) { try { return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) } catch { return [] } }
export function recordCheck(file, rec) {
  mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 })
  return withLogLock(join(file, '..'), () => { // two checks at once: each its own id
    const id = 'C' + (readChecks(file).reduce((m, c) => Math.max(m, Number(String(c.id).slice(1)) || 0), 0) + 1)
    appendFileSync(file, JSON.stringify({ id, ...rec }) + '\n', { mode: 0o600 })
    return id
  })
}
// What makes two records the same check: the command as it was given. The text shown has values taken out (TARGET=…), so two different commands can look alike.
const keyOf = (c) => c.key || c.cmd
const keyFrom = (c) => c.key || (c.line || c.argv ? createHash('sha1').update(c.line || lineOf(c.argv)).digest('hex').slice(0, 12) : undefined)
/**
 * Run a command as a check. One word is a shell line ("npm test && npm run lint"), several words are a command and its arguments.
 * The output is returned whole (up to 64 MB); the caller writes it through. NAME=value words in front become environment.
 */
export function runCheck(argv, cwd, { timeoutMs = 10 * 60000, env = process.env, win = process.platform === 'win32' } = {}) {
  const t0 = Date.now(), shell = argv.length === 1
  const words = shell ? [] : [...argv], extra = {}
  while (words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) { const w = words.shift(), i = w.indexOf('='); extra[w.slice(0, i)] = w.slice(i + 1) }
  if (!shell && !words.length) return { exit: 127, output: 'team check: no command\n', ms: 0, signal: null }
  const o = { cwd, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, env: { ...env, ...extra } }
  let r = shell ? spawnSync(argv[0], { ...o, shell: true }) : spawnSync(words[0], words.slice(1), o)
  // npm and npx are .cmd files on Windows, which only a shell finds.
  if (!shell && win && r.error && r.error.code === 'ENOENT') r = spawnSync(words.map((w) => (/^[\w@+=:,./\\-]+$/.test(w) ? w : '"' + w.replace(/"/g, '""') + '"')).join(' '), { ...o, shell: true })
  const output = (r.stdout || '') + (r.stderr || '') + (r.error && !r.stdout && !r.stderr ? String(r.error.message) + '\n' : '')
  return { exit: r.status == null ? (r.error && r.error.code === 'ENOENT' ? 127 : 124) : r.status, output, ms: Date.now() - t0, signal: r.signal || null }
}

// ---- the task's context, and where the work began ------------------------------------------------------------------------------------------
/** The files a task named as sources: the "- /path (n lines)" lines under "Sources to work from" in its notes. */
export function contextPathsOf(notes) {
  const out = []; let on = false
  for (const l of String(notes || '').split('\n')) {
    if (/Sources to work from/.test(l)) { on = true; continue }
    const m = on && /^- (\/\S.*?|[A-Za-z]:[\\/]\S.*?)(?:, lines? \d+(?:-\d+)?)?(?: \((?:\d+ lines|folder)\))?\s*$/.exec(l)
    if (m) out.push(m[1])
  }
  return out
}
/** A path a task named, as a path in this repository: the installed Chatdeck (<home>/mods/...) is the repo's mods/; null when it names nothing here. */
export function inRepo(p, top, home) {
  const a = real(p), t = real(top)
  if (inside(a, t)) return relative(t, a).split(sep).join('/')
  const installed = real(join(home, 'mods'))
  if (inside(a, installed) && existsSync(join(t, 'mods'))) { const r = relative(installed, a).split(sep).join('/'); return 'mods/' + r }
  return null
}
/** Where a task began: the base recorded when it was taken, else the last commit before its "taken" entry in the history, else null (then no diff is claimed). */
export function baseFor(cwd, { base, takenAt } = {}) {
  if (base && git(cwd, ['cat-file', '-e', base + '^{commit}']).code === 0) {
    if (git(cwd, ['merge-base', '--is-ancestor', base, 'HEAD']).code === 0) return { sha: base, how: 'recorded at take' }
    // The work went on another branch since: from the base itself, the diff would undo what only the first branch has.
    const m = git(cwd, ['merge-base', base, 'HEAD']); if (m.code === 0 && m.out) return { sha: m.out.split('\n')[0], how: 'where this branch and the one the task was taken on part' }
  }
  const ms = takenAt ? Date.parse(takenAt) : NaN
  if (Number.isFinite(ms)) { const r = git(cwd, ['rev-list', '-1', '--before=' + new Date(ms).toISOString(), 'HEAD']); if (r.code === 0 && r.out) return { sha: r.out, how: 'last commit before the task was taken' } }
  return { sha: null, how: 'no base: the task began before this branch, or its start time is unknown' }
}

// ---- the evidence ----------------------------------------------------------------------------------------------------------------------
const countLines = (file) => { try { const s = readFileSync(file, 'utf8'); return s.length ? s.split('\n').length - (s.endsWith('\n') ? 1 : 0) : 0 } catch { return 0 } }
/** Files changed since `base` (committed and not, plus untracked), with added and removed lines. Without a base only the uncommitted ones. */
export function diffOf(cwd, base) {
  const files = new Map()
  const num = (s) => (s === '-' ? 0 : Number(s) || 0)
  const add = (p, a, d, extra = {}) => { const o = files.get(p) || { path: p, add: 0, del: 0 }; o.add += a; o.del += d; Object.assign(o, extra); files.set(p, o) }
  const from = base || (headOf(cwd) ? 'HEAD' : git(cwd, ['hash-object', '-t', 'tree', '--stdin'], { input: '' }).out) // before the first commit: against nothing
  for (const l of git(cwd, ['-c', 'core.quotePath=false', 'diff', '--numstat', '--no-renames', from]).out.split('\n').filter(Boolean)) { const [a, d, ...p] = l.split('\t'); add(p.join('\t'), num(a), num(d)) }
  for (const f of git(cwd, ['-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard']).out.split('\n').filter(Boolean)) add(f, countLines(join(cwd, f)), 0, { untracked: true })
  const list = [...files.values()].sort((x, y) => x.path.localeCompare(y.path))
  return { files: list, add: list.reduce((a, f) => a + f.add, 0), del: list.reduce((a, f) => a + f.del, 0) }
}
/**
 * What the evidence says about the task's work in `cwd`.
 * opts: { notes, base, takenAt, checks (records of this member since the task began), home, name }
 */
export function buildEvidence(cwd, opts = {}) {
  const top = gitTop(cwd)
  if (!top) return { at: new Date().toISOString(), git: false, flags: [{ id: 'no_git', level: 'info', text: 'not in a git repository: no head or diffstat to attach' }], checks: [] }
  const base = baseFor(top, opts), d = diffOf(top, base.sha), tree = treeFingerprint(top)
  const ctx = contextPathsOf(opts.notes).map((p) => inRepo(p, top, opts.home || '')).filter(Boolean)
  const known = contextPathsOf(opts.notes).length > 0
  const inCtx = (f) => ctx.some((c) => f === c || f.startsWith(c.replace(/\/$/, '') + '/'))
  const outside = known && ctx.length ? d.files.map((f) => f.path).filter((f) => !inCtx(f)) : []
  const checks = (opts.checks || []).map((c) => ({ id: c.id, cmd: c.cmd, key: keyFrom(c), exit: c.exit, tail: c.tail, at: c.at, tree: c.tree, cwd: c.cwd, fresh: c.tree === tree }))
  const ev = {
    at: new Date().toISOString(), git: true, cwd: real(cwd), top, head: headOf(top), branch: git(top, ['rev-parse', '--abbrev-ref', 'HEAD']).out || null, tree,
    base: base.sha, baseHow: base.how, files: d.files.slice(0, 40).map((f) => f.path + (f.untracked ? ' (new)' : '') + ' +' + f.add + ' −' + f.del), nfiles: d.files.length, add: d.add, del: d.del,
    context: known ? (ctx.length ? ctx : 'none in this repo') : 'none given', outside, checks,
  }
  ev.flags = riskFlags(ev, d.files.map((f) => f.path))
  ev.paths = d.files.map((f) => f.path).slice(0, 200) // for the flags, again, at verify time
  return ev
}
/** Why a reader should look at the diff: each flag is { id, level: 'high' | 'warn' | 'info', text }. */
export function riskFlags(ev, paths = []) {
  const flags = [], lastBy = new Map()
  for (const c of ev.checks || []) lastBy.set(keyOf(c), c)
  const code = paths.filter((p) => !DOC_FILE.test(p) && !TEST_FILE.test(p)), tests = paths.filter((p) => TEST_FILE.test(p))
  const failing = [...lastBy.values()].filter((c) => c.exit !== 0)
  if (failing.length) flags.push({ id: 'failing_check', level: 'high', text: failing.map((c) => c.cmd + ' exit ' + c.exit).join('; ') + ' (the last run of each)' })
  if (code.length && !(ev.checks || []).length) flags.push({ id: 'no_checks', level: 'high', text: 'code changed (' + code.length + ' file' + (code.length === 1 ? '' : 's') + ') and no check was run: nothing was run with team check' })
  else if ((ev.checks || []).length && !(ev.checks || []).some((c) => c.tree === ev.tree) && paths.length) flags.push({ id: 'stale_checks', level: 'warn', text: 'every check ran on an older state of the files than this one: run them again' })
  if (code.length && !tests.length) flags.push({ id: 'no_test_changes', level: 'info', text: 'code changed and no test file did' })
  if ((ev.outside || []).length) flags.push({ id: 'outside_context', level: 'warn', text: (ev.outside.length) + ' file' + (ev.outside.length === 1 ? '' : 's') + ' outside the task\'s --context: ' + ev.outside.slice(0, 5).join(', ') + (ev.outside.length > 5 ? ', …' : '') })
  const sens = paths.filter((p) => SENSITIVE.test(p))
  if (sens.length) flags.push({ id: 'sensitive_paths', level: 'warn', text: 'touches security, data or gate paths: ' + sens.slice(0, 5).join(', ') + (sens.length > 5 ? ', …' : '') })
  if ((ev.add || 0) + (ev.del || 0) > BIG_LINES || paths.length > BIG_FILES) flags.push({ id: 'big_diff', level: 'warn', text: 'large change: ' + paths.length + ' files, +' + (ev.add || 0) + ' −' + (ev.del || 0) })
  if (ev.base == null) flags.push({ id: 'no_base', level: 'info', text: 'no base: the diff shows only uncommitted changes' })
  if (ev.context === 'none in this repo') flags.push({ id: 'context_elsewhere', level: 'info', text: 'the task\'s context names no files in this repo, so "outside context" was not judged' })
  return flags
}
/** The evidence as the lead reads it: 2 to 4 short lines. */
export function evidenceLines(ev) {
  if (!ev || !ev.git) return ['Evidence: ' + (ev && ev.flags && ev.flags[0] ? ev.flags[0].text : 'none') + '.']
  const lines = ['Evidence: head ' + String(ev.head || '').slice(0, 9) + (ev.branch ? ' on ' + ev.branch : '') + '; ' + ev.nfiles + ' file' + (ev.nfiles === 1 ? '' : 's') + ' +' + ev.add + ' −' + ev.del + (ev.base ? ' since ' + ev.base.slice(0, 9) : ' (uncommitted only, no base)') + '.']
  const last = new Map(); for (const c of ev.checks) last.set(keyOf(c), c)
  lines.push('Checks: ' + (last.size ? [...last.values()].map((c) => (c.exit === 0 ? '✓ ' : '✗ ') + c.cmd.slice(0, 60) + ' (exit ' + c.exit + (c.fresh === false ? ', older files' : '') + ')').join('; ') : 'none run with team check; unverified') + '.')
  const worth = ev.flags.filter((f) => f.level !== 'info')
  if (worth.length) lines.push('Flags: ' + worth.map((f) => f.id.replace(/_/g, ' ')).join(', ') + '. Verify: team verify <T>.')
  else lines.push('No flags. Verify: team verify <T>.')
  return lines
}

// ---- verify ----------------------------------------------------------------------------------------------------------------------------
/**
 * Re-run the checks a task recorded, where they ran, and say pass or fail for each; also work the risk flags out again from the files as they are now.
 * ev: the task's evidence; raw: records from the member's checks file (they hold the command to run); gate(line, cwd): null, or a reason the command is not run
 * (the gate's rules would ask or refuse it). rerun false: flags only.
 */
export function verifyEvidence(ev, raw, { rerun = true, gate = null, timeoutMs, notes = '', home = '', run = runCheck, declared = null } = {}) {
  const result = { checks: [], skipped: [], flags: [], pass: true }
  if (!ev || !ev.git) { if (!declared) { result.pass = false; result.flags.push({ id: 'no_evidence', level: 'high', text: 'the task carries no git evidence: nothing to verify' }) } else result.flags.push({ id: 'no_git', level: 'info', text: 'no git folder: the tests stated at done are the evidence' }); return result }
  const byId = new Map(raw.map((r) => [r.id, r]))
  const seen = new Set()
  for (const c of [...ev.checks].reverse()) {
    if (seen.has(keyOf(c))) continue; seen.add(keyOf(c))
    const r = byId.get(c.id), cwd = c.cwd || ev.cwd
    if (!r) { result.skipped.push({ id: c.id, cmd: c.cmd, why: 'its record is gone, so it could not be run again' }); result.pass = false; continue }
    const line = r.line || lineOf(r.argv || [])
    const held = gate ? gate(line, cwd) : null
    if (held) { result.skipped.push({ id: c.id, cmd: c.cmd, why: 'needs a person: ' + held }); result.pass = false; continue }
    if (!rerun) { result.skipped.push({ id: c.id, cmd: c.cmd, why: 'not re-run (--no-rerun); recorded exit ' + c.exit }); continue }
    if (!existsSync(cwd)) { result.skipped.push({ id: c.id, cmd: c.cmd, why: 'folder is gone: ' + cwd }); result.pass = false; continue }
    const own = r.clean ? realpathSync(mkdtempSync(join(tmpdir(), 'teamtest-'))) : null // team test ran it in an environment of its own
    const x = run(r.argv || [r.line], cwd, { timeoutMs, ...(own ? { env: cleanTestEnv(process.env, own) } : {}) })
    if (own) try { rmSync(own, { recursive: true, force: true }) } catch {}
    const ok = x.exit === 0
    result.checks.push({ id: c.id, cmd: c.cmd, recorded: c.exit, now: x.exit, ok, tail: ok ? '' : tailOf(x.output, 6, 600), ms: x.ms })
    if (!ok) result.pass = false
  }
  // the flags again, on the files as they are now (the member may have changed things after "done")
  const top = ev.top && existsSync(ev.top) ? ev.top : null
  if (top) {
    const now = buildEvidence(top, { notes, base: ev.base, takenAt: null, home, checks: ev.checks })
    result.flags = now.flags; result.changed = now.tree !== ev.tree
    if (result.changed) result.flags.unshift({ id: 'changed_since_done', level: 'warn', text: 'the files changed after the report: head ' + String(now.head || '').slice(0, 9) + ', ' + now.nfiles + ' files +' + now.add + ' −' + now.del })
  } else result.flags = ev.flags
  // A7: tests declared at done (--tests) are the member's checks, so their absence is not a missing-tests alarm.
  if (declared) result.flags = result.flags.filter((f) => f.id !== 'no_checks')
  if (result.flags.some((f) => f.level === 'high')) result.pass = false
  return result
}
export function verifyText(id, title, r) {
  const L = ['verify ' + id + ' "' + String(title).slice(0, 70) + '": ' + (!r.pass ? 'FAIL or flagged' : r.skipped.length && !r.checks.some((c) => !c.declared) ? 'PASS as recorded, nothing was run again' : 'PASS')]
  for (const c of r.checks) if (c.declared) L.push('  stated  ' + c.cmd + '  (given at done with --tests, not re-run)'); else L.push('  ' + (c.ok ? 'pass' : 'FAIL') + '  ' + c.cmd + '  (recorded exit ' + c.recorded + ', now ' + c.now + ', ' + Math.round(c.ms / 100) / 10 + ' s)' + (c.tail ? '\n' + c.tail.split('\n').map((x) => '        ' + x).join('\n') : ''))
  for (const s of r.skipped) L.push('  skip  ' + s.cmd + '  (' + s.why + ')')
  if (!r.checks.length && !r.skipped.length) L.push('  no checks were recorded')
  for (const f of r.flags) L.push('  ' + (f.level === 'high' ? 'HIGH' : f.level === 'warn' ? 'warn' : 'info') + '  ' + f.text)
  return L.join('\n')
}

// T211 item 2: the environment team test runs a test in: PATH, HOME, TMPDIR (and the locale) from the caller, a fresh temp HERDR_APP_HOME,
// ActivityWatch on test mode; nothing else (no CHATDECK_*, HC_*, HERDR_* from the member's session).
export function cleanTestEnv(env, tmp) {
  const keep = {}
  for (const k of ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'USER', 'SHELL']) if (env[k]) keep[k] = env[k]
  return { ...keep, HERDR_APP_HOME: join(tmp, '.config', 'herdr-app'), CHATDECK_AW_TEST: '1' }
}
