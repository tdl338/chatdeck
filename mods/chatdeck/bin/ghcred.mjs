// Git reaches a private repository as the repository's configured gh account, without switching the global gh login.
//   chatdeck-data/config.json:  { "gh_user": "name", "repos": { "/abs/path/to/repo": { "gh_user": "other" } } }   (per repository first, else the top-level one)
// A member's process gets git's own environment config (GIT_CONFIG_COUNT/KEY/VALUE): a credential helper that is this file. Git calls it as
//   node ghcred.mjs <user> get      (credentials request on stdin) and it answers with that account's token from `gh auth token --user <user>`,
// for github.com only, and only when asked. The token is never in an environment variable, a file or a log; only the account NAME is in the environment.
import { readFileSync, realpathSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const okUser = (u) => /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(String(u || ''))
/** The account for a repository: its own entry in config.repos (matching any of the paths given), else config.gh_user, else null. */
export function ghUserFor(config, paths = []) {
  const c = config && typeof config === 'object' ? config : {}
  const norm = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '')
  for (const [repo, v] of Object.entries(c.repos && typeof c.repos === 'object' ? c.repos : {})) if (v && okUser(v.gh_user) && paths.some((p) => norm(p) === norm(repo))) return v.gh_user
  return okUser(c.gh_user) ? c.gh_user : null
}
/** The `NAME=value` pairs to put in front of a member's program (env NAME=value … program), or [] with no account. */
export function ghEnv(user, helper) {
  if (!okUser(user)) return []
  const q = (s) => '"' + String(s).replace(/(["\\$`])/g, '\\$1') + '"'
  return ['GIT_CONFIG_COUNT=2', 'GIT_CONFIG_KEY_0=credential.helper', 'GIT_CONFIG_VALUE_0=', 'GIT_CONFIG_KEY_1=credential.helper', 'GIT_CONFIG_VALUE_1=!node ' + q(helper) + ' ' + user, 'GIT_TERMINAL_PROMPT=0']
}
/** What the helper prints for a credentials request (text on stdin), or null to say nothing (not github.com, or no token). */
export function credentialFor(input, user, token) {
  const host = (/^host=(.*)$/m.exec(String(input)) || [])[1]
  if (!okUser(user) || host !== 'github.com' || !token) return null
  return 'username=' + user + '\npassword=' + token + '\n'
}
if (process.argv[1] && (() => { try { return fileURLToPath(import.meta.url) === realpathSync(resolve(process.argv[1])) } catch { return false } })()) {
  const [user, op] = process.argv.slice(2)
  if (op === 'get' && okUser(user)) {
    let input = ''; try { input = readFileSync(0, 'utf8') } catch {}
    if (/^host=github\.com$/m.test(input)) {
      const r = spawnSync('gh', ['auth', 'token', '--user', user, '--hostname', 'github.com'], { encoding: 'utf8' }), token = (r.stdout || '').trim()
      const out = r.status === 0 ? credentialFor(input, user, token) : null
      if (!out) { process.stderr.write('ghcred: no token for the gh account "' + user + '" (log it in once with: gh auth login). The global login is not switched.\n'); process.exit(1) }
      process.stdout.write(out)
    }
  }
}
