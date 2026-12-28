// The one place Chatdeck code starts `hc` (Herdr's CLI). `hc ls` is shared by every Herdr home, so a run with a different
// HERDR_APP_HOME (a test, a self-test) that reaches the real hc can find, kill or message the real team (T148: a test run killed
// the real watchdog; T153). When the app home is not the real one, hc is only called if a fake is in use (the shared fake sets
// FAKE_HERDR_STATE; a test with its own fake sets CHATDECK_FAKE_HC=1); otherwise the call is refused with code 1 and a message, and nothing reaches Herdr.
import { spawnSync } from 'node:child_process'
import { realpathSync, appendFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'

const real = (p) => { try { return realpathSync(p) } catch { return resolve(String(p)) } }
const osHome = () => { try { return userInfo().homedir } catch { return homedir() } }
/** Why an hc call must not go out, or '' when it may. */
export function hcRefusal(env = process.env) {
  const app = env.HERDR_APP_HOME
  if (!app) return ''
  if (real(app) === real(join(osHome(), '.config', 'herdr-app'))) return ''
  if (env.FAKE_HERDR_STATE || env.CHATDECK_FAKE_HC) return ''
  return 'refused: HERDR_APP_HOME (' + app + ') is not the real Chatdeck folder and no fake hc is in use (FAKE_HERDR_STATE not set), so the call would reach the real Herdr. Tests: use scripts/lib-fakeherdr.mjs.'
}
/**
 * A terminal as Herdr knows it now: its row (state, status, labels), null when it is gone, undefined when Herdr gave no answer. No answer says nothing
 * about the terminal: whoever would end, remove or give away something because it is gone waits for null.
 */
export function terminalNow(address) {
  const ask = (a) => { const r = hcSpawn([...a, '--json'], { timeout: 30000, killSignal: 'SIGKILL' }); if (r.status !== 0) return null; try { return JSON.parse(r.stdout) } catch { return null } }
  const g = ask(['get', address]), row = g && (g.terminal || g); if (row && row.state) return row
  const ls = ask(['ls']); if (!ls || !Array.isArray(ls.terminals)) return undefined
  return ls.terminals.find((t) => t.address === address) || null
}
export function hcSpawn(args, opts = {}) {
  const why = hcRefusal(opts.env || process.env)
  if (why) { try { if (process.env.NOHC_TRIPWIRE) appendFileSync(process.env.NOHC_TRIPWIRE, 'refused ' + args.join(' ') + '\n') } catch {} }
  if (why) return { status: 1, stdout: '', stderr: 'hc ' + why + '\n', signal: null, error: new Error(why) }
  return spawnSync('hc', args, { encoding: 'utf8', ...opts })
}
