// T211 item 2: imported FIRST by every scripts/test-*.mjs (ES modules evaluate imports in order, so this runs before any Chatdeck module
// reads HERDR_APP_HOME). A test never acts on the real team folder through an inherited environment: CHATDECK_*, HC_* and HERDR_ variables
// from the member's session are dropped, HERDR_APP_HOME points at a fresh temp folder unless the caller already set a non-real one
// (install-dev's scratch home), and ActivityWatch stays on test mode (aw.mjs refuses the real port 5600).
import './lib-nowindows.mjs' // first: on Windows nothing after this runs
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join, resolve } from 'node:path'
// On Linux the temp folder is /tmp itself, which the gate lets a read-only task write to and which holds Claude's own scratch folder: the tests' "repositories" go elsewhere.
if (tmpdir() === '/tmp') { try { const d = process.env.TMPDIR = mkdtempSync('/var/tmp/chatdeck-test-'); process.on('exit', () => { try { rmSync(d, { recursive: true, force: true }) } catch {} }) } catch {} }
const real = resolve(join(homedir(), '.config', 'herdr-app'))
const keep = process.env.HERDR_APP_HOME && resolve(process.env.HERDR_APP_HOME) !== real ? process.env.HERDR_APP_HOME : null
for (const k of Object.keys(process.env)) if (/^(CHATDECK|HC|HERDR)_/.test(k)) delete process.env[k]
process.env.HERDR_APP_HOME = keep || join(realpathSync(mkdtempSync(join(tmpdir(), 'testenv-'))), '.config', 'herdr-app')
process.env.CHATDECK_AW_TEST = '1'
export const TEST_APP_HOME = process.env.HERDR_APP_HOME
/** The time of day some hours from now, as the forms take it ("7:05"): a fixed one would be too soon at some time of day. */
export const clockIn = (hours) => { const d = new Date(Date.now() + hours * 3600000); return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0') }
