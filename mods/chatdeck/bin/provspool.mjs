#!/usr/bin/env node
// The code-history hook where there is no bash (Windows) or no helper script: writes the hook's input into the spool
// folder (same format as `bash chatdeck-hook prov`, see provcapture.mjs) and returns at once, printing nothing.
// The helper does the rest. Never fails the tool call: every error ends in exit 0.
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
try {
  if (!process.env.CHATDECK_NO_PROV) {
    const home = process.env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app')
    const dir = join(home, 'chatdeck-data', 'prov-spool')
    mkdirSync(dir, { recursive: true })
    if (readdirSync(dir).length > 500) process.exit(0) // see chatdeck-hook
    const input = readFileSync(0, 'utf8')
    writeFileSync(join(dir, process.pid + '-' + Math.floor(Math.random() * 1e6) + '.ev'), process.argv.slice(2).join(' ') + '\n' + input + '\n--chatdeck-end--\n')
  }
} catch {}
process.exit(0)
