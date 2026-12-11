// team release <version> [--as <gh user>]: the release as steps, each stopping on failure and saying where it stopped.
//   bump mod.json and the CHANGELOG heading, commit, push, open the PR, wait for its checks, squash-merge, tag + release, align the installed version.
// Every outward step (push, PR, merge, release) needs the person's explicit "allow push", "allow pr", "allow release" (team.mjs checks before it starts).
// The account for git and gh comes from `gh auth token --user <name>` for each command (GH_TOKEN); the global gh login is never switched.
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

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

/** The release. opts: as (gh user), run (injected for tests), date, modDir (default mods/chatdeck), waitMin, polls, pollMs.
 *  Returns { ok, steps, stopped, pr, version }. Steps already done stay done: a rerun skips a bump that is committed and a PR that exists. */
export function release(repo, version, opts = {}) {
  const run = opts.run || defaultRun, steps = [], date = opts.date || new Date().toISOString().slice(0, 10)
  const step = (name, ok, detail) => { steps.push({ step: name, ok, detail: scrub(detail, token) }); return ok }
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
  // 2 push
  const push = git('push', '-u', 'origin', br)
  if (!step('push', push.code === 0, 'git push -u origin ' + br + (push.code ? ': ' + tail(push.err, 4) : ''))) return res(false, 'the push failed; the bump is committed locally. Run it again after fixing that')
  // 3 PR (one may exist: a rerun)
  const notes = notesOf(readFileSync(logFile, 'utf8'), version)
  let pr = gh('pr', 'view', br, '--json', 'number,state'), num = null, prj = null
  try { prj = pr.code === 0 ? JSON.parse(pr.out) : null } catch {}
  if (prj && prj.state === 'OPEN' && prj.number) { num = String(prj.number); step('pr', true, 'PR #' + num + ' already open') } else {
    const made = gh('pr', 'create', '--base', 'main', '--head', br, '--title', 'Release v' + version, '--body', notes + '\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)')
    const m = /\/pull\/(\d+)/.exec(made.out); num = m ? m[1] : null
    if (!step('pr', made.code === 0 && Boolean(num), made.code === 0 ? 'opened PR #' + num : tail(made.err, 4))) return res(false, 'the PR could not be opened')
  }
  // 4 checks
  // Checks may not be reported for a few seconds after the PR opens, and can run for a long time: poll for them, then watch with a long limit.
  let w = null
  for (let k = 0; k < (opts.polls ?? 6); k++) { w = run('gh', ['pr', 'checks', num, '--watch', '--interval', '10'], { cwd: repo, env, timeoutMs: (opts.waitMin ?? 30) * 60000 }); if (!/no checks reported/i.test(w.out + w.err)) break; sleepMs(opts.pollMs ?? 10000) }
  const noChecks = /no checks reported/i.test(w.out + w.err)
  if (!step('checks', w.code === 0, w.code === 0 ? 'checks passed on PR #' + num : w.code === 124 ? 'still running after ' + (opts.waitMin ?? 30) + ' min' : noChecks ? 'the PR reports no checks' : tail(w.out + '\n' + w.err, 6))) return res(false, w.code === 124 ? 'the checks did not finish in ' + (opts.waitMin ?? 30) + ' min (--wait <min> gives them longer). PR #' + num + ' is open; run team release again later' : 'the PR\'s checks did not pass' + (noChecks ? ' (none ran)' : '') + '. PR #' + num + ' is open; fix it and run team release again', { pr: num })
  // 5 merge
  const mg = gh('pr', 'merge', num, '--squash', '--delete-branch=false')
  if (!step('merge', mg.code === 0, mg.code === 0 ? 'squash-merged PR #' + num : tail(mg.err, 4))) return res(false, 'the merge failed; PR #' + num + ' stays open', { pr: num })
  // 6 tag + release (on main, as merged)
  const rl = gh('release', 'create', 'v' + version, '--target', 'main', '--title', 'v' + version, '--notes', notes || 'Release v' + version)
  if (!step('release', rl.code === 0, rl.code === 0 ? 'tag and release v' + version : tail(rl.err, 4))) return res(false, 'merged, but the tag and release failed: create them with gh release create v' + version + ' --target main', { pr: num })
  step('installed version', true, 'not changed: the installed files are those of the last install-dev; run team install-dev main from the merged main to install the release')
  return res(true, null, { pr: num })
}

export function releaseText(version, r) {
  const L = ['release ' + version + ': ' + (r.ok ? 'done' : 'STOPPED')]
  for (const s of r.steps) L.push((s.ok ? '  ok    ' : '  FAIL  ') + s.step + ': ' + s.detail.replace(/\n/g, '\n        '))
  if (r.stopped) L.push(r.stopped)
  return L.join('\n')
}
