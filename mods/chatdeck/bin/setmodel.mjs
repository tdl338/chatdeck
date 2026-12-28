// Switches one Claude Code conversation to another model and sees it through. The model popup starts it
// with "hc run --bg", so it keeps going after the popup closes.
//   node setmodel.mjs <terminal> <haiku|sonnet|opus|fable>
// Sending "/model x" alone isn't enough: a busy agent takes it when its turn ends, and a conversation with
// history asks "Switch model?" first (the prompt cache is lost), which nothing would answer. Once Claude Code
// says "Set model to …", a team member's chatdeck.model label is updated, so Coordination shows the new
// model and "team resume" starts it with that model. Claude Code also saves the choice as the default for new
// sessions; the popup switches only this conversation, so the default is put back as it was.
import { hcSpawn, terminalNow } from './hcguard.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { hc, labelsOf, writeWhole, SESSIONS } from './teamkit.mjs'
import { MODELS } from './models.mjs'

const [addr, alias] = process.argv.slice(2)
const NAMES = MODELS.map(([x]) => x)
if (!addr || !NAMES.includes(alias)) { console.error('usage: setmodel.mjs <terminal> <' + NAMES.join('|') + '>'); process.exit(2) }

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const SETTINGS = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json')
const readSettings = () => { try { return JSON.parse(readFileSync(SETTINGS, 'utf8')) } catch (e) { return e.code === 'ENOENT' ? {} : null } } // no file yet: no default either
// The screen and some history: "Set model to …" may scroll off the screen if the agent keeps working.
const read = () => hc(['read', addr, '--lines', '200']).stdout
const switched = (s) => (s.match(/Set model to /g) || []).length
// The surest sign: the status-line bridge, rewritten by Claude Code's status line, names the model now in use. Only a
// write after /model was sent counts. The screen count above is a second sign, for a session without the bridge.
const bridgeModel = (since) => { try { const j = JSON.parse(readFileSync(join(SESSIONS, addr + '.json'), 'utf8')); return Date.parse(j.at) > since && j.model ? String(j.model.id || '') : '' } catch { return '' } }

const before = readSettings()
const hadModel = before && Object.prototype.hasOwnProperty.call(before, 'model')
// Without knowing how many switches the screen shows already, an old one would be taken for this one: then only the bridge counts.
const count = () => { for (let i = 0; i < 5; i++) { if (i) sleep(500); const r = hc(['read', addr, '--lines', '200']); if (r.code === 0) return switched(r.stdout) } return Infinity }
const doneBefore = count()
const sentAt = Date.now()

// Claude Code saves the choice as the default for new sessions; put the default back however this ends (switched,
// gave up, or the terminal went away): only the model key, and only if it holds what this switch wrote. A default the person set meanwhile stays.
function restoreDefault() {
  const after = readSettings()
  if (!before || !after || after.model === before.model || (after.model && !String(after.model).includes(alias))) return
  if (hadModel) after.model = before.model
  else delete after.model
  writeWhole(SETTINGS, JSON.stringify(after, null, 2) + '\n') // keeps its permissions, and a link to it stays a link
}

// Sent as from no terminal, like the popup's own sends: from inside one (this runs in an hc terminal) hc wraps
// the text in an <hc from=…> tag, and Claude Code would take "/model" as a chat message, not a command.
const env = { ...process.env }; delete env.HC_TERMINAL_ID
const sent = hcSpawn(['send', addr, '/model ' + alias], { env })
if (sent.status !== 0) { console.error('could not send /model: ' + String(sent.stderr || sent.stdout).trim()); process.exit(1) }

// A busy agent can take a long turn before it reads /model; give up after 30 minutes.
let ok = false, silent = 0
for (const end = Date.now() + 30 * 60000; Date.now() < end; sleep(1000)) {
  // No answer says nothing about the terminal, and /model is still waiting there: only a minute of it ends this.
  const t = terminalNow(addr)
  if (t === undefined) { if (++silent >= 60) break; continue }
  silent = 0
  if (!t || t.state !== 'live') break
  if (bridgeModel(sentAt).includes(alias)) { ok = true; break }
  // A count that only grew: an older line scrolling out while the new one appears doesn't make it fall short for good,
  // because the bridge check above still sees the switch.
  if (switched(read()) > doneBefore) { ok = true; break }
  const screen = hc(['read', addr]).stdout
  if (/Switch model\?/.test(screen)) {
    const yes = /^\s*(?:[❯›]\s*)?(\d)\.\s+Yes, switch\b/m.exec(screen)
    if (yes) {
      hc(['keys', addr, yes[1]])
      sleep(400)
      if (/Switch model\?/.test(hc(['read', addr]).stdout)) hc(['keys', addr, 'enter'])
    }
  }
}
// Claude Code writes settings.json as it switches; give it a moment before putting the default back.
sleep(1500)
restoreDefault()
if (!ok) { console.error('the switch to ' + alias + ' did not finish'); process.exit(1) }

const t = terminalNow(addr)
if (labelsOf(t).team) hc(['label', addr, 'chatdeck.model=' + alias, 'chatdeck.picked=you'])

console.log('switched ' + addr + ' to ' + alias)
