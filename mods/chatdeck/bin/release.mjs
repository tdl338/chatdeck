// team release <version> [--as <gh user>]: the release as steps, each stopping on failure and saying where it stopped.
//   bump mod.json and the CHANGELOG heading, commit, push, open the PR, wait for its checks, squash-merge, tag + release, align the installed version.
// Every outward step (push, PR, merge, release) needs the person's explicit "allow push", "allow pr", "allow release" (team.mjs checks before it starts).
// The account for git and gh comes from `gh auth token --user <name>` for each command (GH_TOKEN); the global gh login is never switched.
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const tail = (s, n = 6) => String(s || '').replace(/\u001b\[[0-9;]*m/g, '').trim().split('\n').slice(-n).join('\n').slice(-600)
/** Replace anything that looks like a token in text we show. */
const scrub = (s, secret) => { let t = String(s || ''); if (secret) t = t.split(secret).join('…'); return t.replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '…') }
export const defaultRun = (cmd, args, opts = {}) => { const r = spawnSync(cmd, args, { encoding: 'utf8', cwd: opts.cwd, env: opts.env || process.env, timeout: opts.timeoutMs || 120000, maxBuffer: 16 * 1024 * 1024 }); const timedOut = r.error && r.error.code === 'ETIMEDOUT'; return { code: timedOut ? 124 : (r.status ?? 1), out: String(r.stdout || '').trim(), err: timedOut ? 'timed out after ' + Math.round((opts.timeoutMs || 120000) / 1000) + ' s' : String(r.stderr || '').trim() } }
const sleepMs = (ms) => { if (ms > 0) spawnSync('sleep', [String(ms / 1000)]) }

export const KINDS_NEEDED = ['push', 'pr', 'release']
export const validVersion = (v) => /^\d+\.\d+\.\d+$/.test(v)
const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0 }

/** The CHANGELOG with the Unreleased entries moved under "## <version> (<date>)" and a fresh empty Unreleased on top. */
export function bumpChangelog(text, version, date) {
  const i = text.search(/^## Unreleased\s*$/m)
  if (i < 0) throw new Error('CHANGELOG.md has no "## Unreleased" heading')
  const rest = text.slice(i).replace(/^## Unreleased\s*$/m, '')
  const next = rest.search(/^## /m), body = (next < 0 ? rest : rest.slice(0, next)).trim()
  if (!body) throw new Error('the Unreleased section of CHANGELOG.md is empty: nothing to release')
  return text.slice(0, i) + '## Unreleased\n\n## ' + version + ' (' + date + ')\n\n' + body + '\n\n' + (next < 0 ? '' : rest.slice(next))
}
export const notesOf = (text, version) => { const m = new RegExp('^## ' + version.replace(/\./g, '\\.') + ' \\(.*\\)\\s*$', 'm').exec(text); if (!m) return ''; const rest = text.slice(m.index + m[0].length), n = rest.search(/^## /m); return (n < 0 ? rest : rest.slice(0, n)).trim() }

// ---- What a release must not publish (T71) ---------------------------------------------------------------------
// The public repository must never contain the words it guards against, so they live outside it, in the installed data folder:
//   chatdeck-data/release-denylist.txt   one case-insensitive regular expression per line (blank lines and # comments are skipped)
//   chatdeck-data/config.json            { "release_authors": ["name@example.com", ...] }  the emails commits may be authored and committed by
// Before anything is pushed: the commit messages, the added lines and file names of the diff, the tag and title and the release notes are matched
// against every denylist line, and every commit's author and committer email must be a listed author. Missing files: refused, with how to make them.
// A refusal names the denylist LINE NUMBER and where it matched, never the matched text (this output ends up in logs).
const dataDirOf = (opts = {}) => opts.dataDir || join(process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app'), 'chatdeck-data')
// The denylist alone (T211 item 9: the commit check needs no release_authors). { patterns } or { error }.
export function loadDenylist(dataDir) {
  const deny = join(dataDir, 'release-denylist.txt')
  if (!existsSync(deny)) return { error: 'no release denylist: create ' + deny + ' with one case-insensitive regular expression per line (client or person names that must never reach the public repository). The file stays outside the repository on purpose.' }
  const patterns = []
  const lines = readFileSync(deny, 'utf8').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim(); if (!l || l.startsWith('#')) continue
    try { patterns.push({ line: i + 1, re: new RegExp(l, 'i') }) } catch { return { error: deny + ' line ' + (i + 1) + ' is not a valid regular expression' } }
  }
  if (!patterns.length) return { error: deny + ' has no patterns: an empty denylist guards nothing. Add one regular expression per line.' }
  return { patterns }
}
export function loadGuard(dataDir) {
  const cfg = join(dataDir, 'config.json')
  const dl = loadDenylist(dataDir); if (dl.error) return dl
  const patterns = dl.patterns
  let authors = null
  try { const c = JSON.parse(readFileSync(cfg, 'utf8')); if (Array.isArray(c.release_authors) && c.release_authors.length) authors = c.release_authors.map((x) => String(x).trim().toLowerCase()).filter(Boolean) } catch {}
  if (!authors || !authors.length) return { error: 'no allowed release authors: add "release_authors": ["you@example.com"] to ' + cfg + ' (the emails the release commits may be authored and committed with)' }
  return { patterns, authors }
}
/** null when the release may go out, else the reason. git(...) runs git in the repository; notes/title/tag are what the release will publish. */
export function releaseGuard(git, guard, { tag, title, notes }) {
  const baseRef = ['origin/main', 'main'].find((r) => git('rev-parse', '--verify', '-q', r + '^{commit}').code === 0)
  if (!baseRef) return 'cannot check the release: neither origin/main nor main exists to compare against'
  const range = baseRef + '..HEAD'
  const hits = []
  const scan = (where, text) => { for (const p of guard.patterns) if (p.re.test(text)) hits.push('denylist line ' + p.line + ' matches in ' + where) }
  const log = git('log', '--format=%H%x1f%an%x1f%ae%x1f%cn%x1f%ce%x1f%B%x1e', range)
  if (log.code !== 0) return 'cannot check the release: git log ' + range + ' failed'
  const bad = []
  for (const rec of log.out.split('\x1e')) {
    const f = rec.replace(/^\n/, '').split('\x1f'); if (f.length < 6) continue
    const sha = f[0].slice(0, 9)
    scan('the message of commit ' + sha, f[5]); scan('the author name of commit ' + sha, f[1]); scan('the committer name of commit ' + sha, f[3]); scan('an author email of commit ' + sha, f[2] + ' ' + f[4])
    for (const e of [f[2], f[4]]) if (!guard.authors.includes(e.trim().toLowerCase())) bad.push(sha + ' (' + (e.trim() ? 'an email that is not in release_authors' : 'no email') + ')')
  }
  const diff = git('diff', '--no-color', ...PLAIN, '-U0', baseRef + '...HEAD')
  if (diff.code !== 0) return 'cannot check the release: git diff ' + baseRef + '...HEAD failed'
  let nfile = 0
  for (const l of diff.out.split('\n')) {
    if (l.startsWith('+++ ')) nfile++; else if (l.startsWith('--- ')) continue
    else if (l.startsWith('+')) scan('an added line in file number ' + nfile + ' of the diff (git diff --stat lists them)', l.slice(1))
  }
  // Every commit is published, not only the end result: text one commit adds and a later one takes out is there too.
  const each = git('log', '-p', '--no-color', ...PLAIN, '-U0', '--format=%x1e%H', range)
  if (each.code !== 0) return 'cannot check the release: git log -p ' + range + ' failed'
  let sha = ''
  for (const l of each.out.split('\n')) { if (l[0] === '\x1e') sha = l.slice(1, 10); else if (l.startsWith('+') && !l.startsWith('+++ ')) scan('an added line of commit ' + sha, l.slice(1)) }
  const eachName = git('log', '--name-only', '--no-renames', '--diff-filter=d', '--format=', '-z', range)
  if (eachName.code !== 0) return 'cannot check the release: git log --name-only ' + range + ' failed'
  for (const f of eachName.out.split('\0')) scan('a file name in one of the commits', f)
  const names = git(...NAMES, baseRef + '...HEAD'); if (names.code !== 0) return 'cannot check the release: git diff --name-only ' + baseRef + '...HEAD failed'
  for (const f of names.out.split('\0')) scan('a file name in the diff', f)
  scan('the tag name', tag); scan('the release title', title); scan('the release notes', notes || '')
  const seen = [...new Set(hits)]
  if (!seen.length && !bad.length) return null
  return 'release refused before anything was pushed. ' + (seen.length ? 'Denylisted text (' + seen.length + ' places; the words are not repeated here): ' + seen.slice(0, 8).join('; ') + (seen.length > 8 ? '; ...' : '') + '. ' : '') +
    (bad.length ? 'Commits with an author or committer email that is not a listed release author: ' + bad.slice(0, 8).join(', ') + '. ' : '') + 'Fix the history (the work goes into a fresh scrubbed commit) and run it again.'
}

// Every file name a diff brings in: a binary, renamed or empty file has no +++ line, and git quotes other names there.
// Git's own diff, whatever tool or filter the person has set for reading one.
const PLAIN = ['--no-ext-diff', '--no-textconv']
const NAMES = ['diff', '--name-only', '--no-renames', '--diff-filter=d', '-z']
/** The release. opts: as (gh user), dataDir (where release-denylist.txt and config.json live), run (injected for tests), date, modDir (default mods/chatdeck), waitMin, polls, pollMs.
 *  Returns { ok, steps, stopped, pr, version }. Steps already done stay done: a rerun skips a bump that is committed and a PR that exists. */
export function release(repo, version, opts = {}) {
  const run = opts.run || defaultRun, steps = [], date = opts.date || new Date().toISOString().slice(0, 10)
  const J = opts.journal || null   // B8: a finished step is journaled; a rerun continues after the last finished one
  const step = (name, ok, detail, extra) => { steps.push({ step: name, ok, detail: scrub(detail, token) }); if (J) J.record(name, ok, scrub(detail, token), extra); return ok }
  const skip = (name, why) => { steps.push({ step: name, ok: true, detail: 'done in the earlier run (' + why + '): skipped' }); return true }
  const res = (ok, stopped, extra = {}) => ({ ok, steps, stopped, version, ...extra })
  let token = null
  if (!validVersion(version)) return res(false, 'the version must look like 1.2.3')
  const modFile = join(repo, opts.modDir || 'mods/chatdeck', 'mod.json'), logFile = join(repo, 'CHANGELOG.md')
  if (!existsSync(modFile) || !existsSync(logFile)) return res(false, 'no ' + modFile.replace(repo + '/', '') + ' or CHANGELOG.md in ' + repo)
  const mod = JSON.parse(readFileSync(modFile, 'utf8'))
  // the account: a token for this command only
  if (opts.as) {
    const t = run('gh', ['auth', 'token', '--user', opts.as]); token = t.code === 0 ? t.out : null
    if (!token) return res(false, 'no token for the gh account "' + opts.as + '" (gh auth token --user ' + opts.as + ' failed: ' + tail(t.err, 2) + '). Log it in once with gh auth login; the global login is not switched')
  }
  const env = { ...process.env, ...(token ? { GH_TOKEN: token } : {}), GIT_TERMINAL_PROMPT: '0' }
  const git = (...a) => run('git', ['-C', repo, ...(token ? ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential'] : []), ...a], { env })
  const gh = (...a) => run('gh', a, { cwd: repo, env, timeoutMs: opts.timeoutMs })
  // preconditions
  const br = git('rev-parse', '--abbrev-ref', 'HEAD').out
  if (!br || br === 'HEAD' || br === 'main') return res(false, 'release from a branch that is not main (now: ' + (br || 'detached') + '): the work to release goes through a PR')
  if (git('status', '--porcelain').out) return res(false, 'the working tree has uncommitted changes: commit or set them aside first')
  const current = mod.version
  const already = current === version
  if (!already && cmp(version, current) <= 0) return res(false, version + ' is not newer than the current ' + current)
  // 1 bump
  if (already && !new RegExp('^## ' + version.replace(/\./g, '\\.') + ' ', 'm').test(readFileSync(logFile, 'utf8'))) return res(false, 'mod.json says ' + version + ' but the CHANGELOG has no section for it: fix it by hand')
  if (!already) {
    let log; try { log = bumpChangelog(readFileSync(logFile, 'utf8'), version, date) } catch (e) { return res(false, e.message) }
    writeFileSync(modFile, readFileSync(modFile, 'utf8').replace(/("version"\s*:\s*")[^"]+(")/, '$1' + version + '$2')); writeFileSync(logFile, log)
    const add = git('add', modFile, logFile), c = git('commit', '-q', '-m', 'Release v' + version)
    if (!step('bump', add.code === 0 && c.code === 0, 'mod.json ' + current + ' → ' + version + ', CHANGELOG heading, committed' + (c.code ? ': ' + tail(c.err + c.out, 3) : ''))) return res(false, 'the commit failed; mod.json and CHANGELOG.md are changed in the working tree')
  } else step('bump', true, 'already at ' + version + ' (a rerun): skipped')
  // 1b what must not be published: checked on everything the release will publish, before the push (and again on every rerun)
  const guard = loadGuard(dataDirOf(opts))
  if (guard.error) return res(false, guard.error)
  const gerr = releaseGuard((...a) => git(...a), guard, { tag: 'v' + version, title: 'v' + version, notes: notesOf(readFileSync(logFile, 'utf8'), version) })
  if (!step('guard', !gerr, gerr || 'no denylisted text, all authors listed')) return res(false, gerr)
  // 2 push
  const headSha = git('rev-parse', 'HEAD').out
  if (J && J.done('push') && J.data.pushedSha === headSha) skip('push', 'pushed ' + String(headSha).slice(0, 9))
  else {
    const push = git('push', '-u', 'origin', br)
    if (!step('push', push.code === 0, 'git push -u origin ' + br + (push.code ? ': ' + tail(push.err, 4) : ''), push.code === 0 ? { pushedSha: headSha } : undefined)) return res(false, 'the push failed; the bump is committed locally. Run it again after fixing that')
  }
  // 3 PR (one may exist: a rerun)
  const notes = notesOf(readFileSync(logFile, 'utf8'), version)
  let pr = null, num = null, prj = null
  if (J && J.done('pr') && J.data.pr) { num = String(J.data.pr); skip('pr', 'PR #' + num) } else {
  pr = gh('pr', 'view', br, '--json', 'number,state')
  try { prj = pr.code === 0 ? JSON.parse(pr.out) : null } catch {}
  if (prj && prj.state === 'OPEN' && prj.number) { num = String(prj.number); step('pr', true, 'PR #' + num + ' already open', { pr: num }) } else {
    const made = gh('pr', 'create', '--base', 'main', '--head', br, '--title', 'Release v' + version, '--body', notes + '\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)')
    const m = /\/pull\/(\d+)/.exec(made.out); num = m ? m[1] : null
    if (!step('pr', made.code === 0 && Boolean(num), made.code === 0 ? 'opened PR #' + num : tail(made.err, 4), num ? { pr: num } : undefined)) return res(false, 'the PR could not be opened')
  }
  }
  // 4 checks
  // Checks may not be reported for a few seconds after the PR opens, and can run for a long time: poll for them, then watch with a long limit.
  let w = null
  if (J && J.done('merge')) skip('checks', 'merged')
  else if (J && J.done('checks') && J.data.checkedSha === headSha) skip('checks', 'passed on PR #' + num) // of this commit: one made since then has not been checked
  else {
  for (let k = 0; k < (opts.polls ?? 6); k++) { w = run('gh', ['pr', 'checks', num, '--watch', '--interval', '10'], { cwd: repo, env, timeoutMs: (opts.waitMin ?? 30) * 60000 }); if (!/no checks reported/i.test(w.out + w.err)) break; sleepMs(opts.pollMs ?? 10000) }
  const noChecks = /no checks reported/i.test(w.out + w.err)
  if (!step('checks', w.code === 0, w.code === 0 ? 'checks passed on PR #' + num : w.code === 124 ? 'still running after ' + (opts.waitMin ?? 30) + ' min' : noChecks ? 'the PR reports no checks' : tail(w.out + '\n' + w.err, 6), w.code === 0 ? { checkedSha: headSha } : undefined)) return res(false, w.code === 124 ? 'the checks did not finish in ' + (opts.waitMin ?? 30) + ' min (--wait <min> gives them longer). PR #' + num + ' is open; run team release again later' : 'the PR\'s checks did not pass' + (noChecks ? ' (none ran)' : '') + '. PR #' + num + ' is open; fix it and run team release again', { pr: num })
  }
  // 5 merge
  if (J && J.done('merge')) skip('merge', 'squash-merged PR #' + num)
  else {
    const mg = gh('pr', 'merge', num, '--squash', '--delete-branch=false', '--match-head-commit', headSha)
    if (!step('merge', mg.code === 0, mg.code === 0 ? 'squash-merged PR #' + num : tail(mg.err, 4))) return res(false, 'the merge failed; PR #' + num + ' stays open', { pr: num })
  }
  // 6 tag + release (on main, as merged)
  const rl = gh('release', 'create', 'v' + version, '--target', 'main', '--title', 'v' + version, '--notes', notes || 'Release v' + version)
  if (!step('release', rl.code === 0, rl.code === 0 ? 'tag and release v' + version : tail(rl.err, 4))) return res(false, 'merged, but the tag and release failed: create them with gh release create v' + version + ' --target main', { pr: num })
  step('installed version', true, 'not changed: the installed files are those of the last install-dev; run team install-dev main from the merged main to install the release')
  return res(true, null, { pr: num })
}

export function releaseText(version, r) {
  const L = ['release ' + version + ': ' + (r.ok ? 'done' : 'STOPPED')]
  for (const s of r.steps) L.push((s.ok ? '  ok    ' : '  FAIL  ') + s.step + ': ' + s.detail.replace(/\n/g, '\n        '))
  if (r.note) L.push(r.note)
  if (r.stopped) L.push(r.stopped)
  return L.join('\n')
}

// T211 item 9: the release denylist checked at commit time, in Chatdeck's own (public) repository. git(...) runs git in the repository;
// text is the whole command (it holds the message); all: git commit -a (tracked changes against HEAD, not just the index).
// Returns the places that match (never the words), or [].
export function commitDenyHits(git, patterns, { text = '', all = false, messageFiles = [], add = [], tracked = [], force = false, dir = '.' } = {}) {
  const hits = []
  const scan = (where, t) => { for (const p of patterns) if (p.re.test(t)) hits.push('denylist line ' + p.line + ' matches in ' + where) }
  scan('the commit command (its message)', text)
  // T217: git commit -F <file>: the message file's text (a file over 1 MB is not read; a missing one is git's error to give)
  let nm = 0
  for (const f of messageFiles) { nm++; try { if (statSync(f).size <= 1048576) scan('message file number ' + nm + ' (git commit -F)', readFileSync(f, 'utf8')) } catch {} }
  // What this same command adds first (git add x && git commit), or the commit names itself: not staged yet, so read from the folder.
  if (add.length || tracked.length) {
    const list = (r) => (r.code === 0 ? r.out.split('\0').filter(Boolean) : [])
    list(git(...NAMES, 'HEAD', '--', ...add, ...tracked)).forEach((f, i) => scan('a file name (changed file number ' + (i + 1) + ' of what is added)', f))
    const d = git('diff', '--no-color', ...PLAIN, '-U0', 'HEAD', '--', ...add, ...tracked); let n = 0
    if (d.code === 0) for (const l of d.out.split('\n')) { if (l.startsWith('+++ ')) n++; else if (l.startsWith('+')) scan('an added line in changed file number ' + n + ' of what is added', l.slice(1)) }
    if (add.length) list(git('ls-files', '--others', ...(force ? [] : ['--exclude-standard']), '-z', '--', ...add)).forEach((f, i) => { scan('the name of new file number ' + (i + 1), f); try { const p = join(dir, f); if (statSync(p).size <= 1048576) scan('new file number ' + (i + 1), readFileSync(p, 'utf8')) } catch {} })
  }
  const names = git(...NAMES, all ? 'HEAD' : '--cached')
  if (names.code === 0) names.out.split('\0').forEach((f, i) => scan('a file name (file number ' + (i + 1) + ' of git diff ' + (all ? 'HEAD' : '--cached') + ' --stat)', f))
  const diff = git('diff', '--no-color', ...PLAIN, '-U0', ...(all ? ['HEAD'] : ['--cached']))
  if (diff.code === 0) {
    let nfile = 0
    for (const l of diff.out.split('\n')) {
      if (l.startsWith('+++ ')) nfile++
      else if (l.startsWith('--- ')) continue
      else if (l.startsWith('+')) scan('an added line in file number ' + nfile + ' of git diff ' + (all ? 'HEAD' : '--cached') + ' --stat', l.slice(1))
    }
  }
  return [...new Set(hits)]
}
