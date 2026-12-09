// Developer mode: the parts of Chatdeck that are for people who work on Chatdeck itself (self-heal, the System area of the sidebar, the
// Chatdeck team) are off unless this is on. Everyone else never sees them.
//   on:  "developer": true in chatdeck-data/config.json (team dev on), or CHATDECK_DEVELOPER=1 in the environment (it wins; =0 forces off)
// No imports from Chatdeck: the mod reads the same file (lib/common.js devOn), team.mjs, heal.mjs and the tests use this.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'

export const configFile = () => join(process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app'), 'chatdeck-data', 'config.json')
const readConfig = () => { try { const c = JSON.parse(readFileSync(configFile(), 'utf8')); return c && typeof c === 'object' && !Array.isArray(c) ? c : {} } catch { return {} } }
export function developerOn() {
  const e = String(process.env.CHATDECK_DEVELOPER || '').toLowerCase()
  if (['1', 'on', 'true'].includes(e)) return true
  if (['0', 'off', 'false'].includes(e)) return false
  return readConfig().developer === true
}
export function setDeveloper(on) {
  const c = readConfig(), f = configFile()
  c.developer = Boolean(on)
  mkdirSync(dirname(f), { recursive: true, mode: 0o700 })
  const t = f + '.' + process.pid + '.tmp'
  writeFileSync(t, JSON.stringify(c, null, 2) + '\n', { mode: 0o600 })
  renameSync(t, f)
  return c.developer
}
