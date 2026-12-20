// Item 7: the pure waiting/why computation lives in lib/waiting.js so the Coordination card (lib/coord.js) and team.mjs share ONE copy.
// lib/*.js has no package.json "type", so Node would print a module-type warning on every `team` call if this imported it by path;
// it is loaded from its source as a data: module instead (no warning, no second copy, nothing to keep in step).
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const src = readFileSync(fileURLToPath(new URL('../lib/waiting.js', import.meta.url)), 'utf8')
const M = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'))
export const { waitingRows, whyMember, whyTeam, waitingText } = M
