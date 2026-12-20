#!/usr/bin/env node
// Herdr's runtime has no setTimeout / setInterval (use cx.timer.after / cx.timer.every / cx.sleep); node has them, so other tests never notice.
// Fails when a mod file that runs inside Herdr (lib/*.js, main) calls one. bin/*.mjs run under node and may use them.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const mod = join(dirname(fileURLToPath(import.meta.url)), '..', 'mods', 'chatdeck')
const bad = []
for (const d of [join(mod, 'lib'), mod]) for (const f of readdirSync(d).filter((x) => x.endsWith('.js'))) {
  readFileSync(join(d, f), 'utf8').split('\n').forEach((line, i) => {
    if (/^\s*\/\//.test(line)) return
    if (/(^|[^.\w])(setTimeout|setInterval)\s*\(/.test(line)) bad.push(`${f}:${i + 1}: ${line.trim().slice(0, 100)}`)
  })
}
assert.deepEqual(bad, [], 'Herdr has no setTimeout/setInterval; use cx.timer.after/every or cx.sleep:\n' + bad.join('\n'))
console.log('ok: no setTimeout/setInterval in the mod files that run in Herdr')
