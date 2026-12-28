#!/usr/bin/env node
// What the Phone page window (lib/phone.js) asks for: node phonedesk.mjs look | pad | on <digits> | pin <digits> | may <level> | off. Always one line of JSON.
// The page itself runs in bin/phonerun.mjs, which Chatdeck starts (lib/phonenow.js) while the page is on.
import { rmSync } from 'node:fs'
import { randomInt } from 'node:crypto'
import { readJson, writeJson } from './store.mjs'
import { phoneLock, fileStore } from './phonelock.mjs'
import { RULES, LEVELS, levelOf } from './phonerules.mjs'
import { lockFile, shareFile, runFile, padFile, mayFile } from './phonedata.mjs'
import { sentLately } from './phonelog.mjs'
import { tailscaleNow, sharedNow, freePort, portUse, addressOf } from './phoneshare.mjs'
import { qr } from './qr.mjs'
import { isMain } from './program.mjs'

const PRIVATE = { mode: 0o600 }
export function desk(word, given, env = process.env) {
  const lock = phoneLock(fileStore(lockFile(env))), share = readJson(shareFile(env)), save = (f, x) => writeJson(f, x, PRIVATE)
  if (word === 'look') {
    const about = lock.about(), on = Boolean(share?.owner && about.pin && about.why !== 'off'), url = on ? addressOf(share.name, share.port) : null, { owner, ...ts } = tailscaleNow(env)
    return { ok: true, may: levelOf(readJson(mayFile(env))?.level), tailscale: ts, on, lock: about, url, code: url && qr(url), run: on ? readJson(runFile(env)) : null, sent: sentLately(env) }
  }
  // The PIN comes as an argument, which other programs can see. So the window adds these digits to it first, and they are used once.
  if (word === 'pad') { const pad = Array.from({ length: RULES.digits }, () => randomInt(10)).join(''); save(padFile(env), { pad }); return { ok: true, pad } }
  if (word === 'on' || word === 'pin') {
    const pad = readJson(padFile(env))?.pad; rmSync(padFile(env), { force: true })
    if (!pad || !/^\d+$/.test(given || '')) return { ok: false, why: 'Use ' + RULES.digits + ' digits.' }
    const pin = [...given].map((d, i) => (Number(d) - Number(pad[i] ?? 0) + 10) % 10).join('')
    if (word === 'pin') return lock.choose(pin)
    const ts = tailscaleNow(env); if (ts.state !== 'ready') return { ok: false, why: 'Tailscale isn\'t ready.' }
    const port = freePort(sharedNow(env)); if (!port) return { ok: false, why: 'Tailscale already shares something else on this computer, so there is no free place for the page.' }
    const r = lock.choose(pin); if (!r.ok) return r
    rmSync(runFile(env), { force: true }); save(shareFile(env), { name: ts.name, owner: ts.owner, port }); return { ok: true }
  }
  if (word === 'may') { if (!LEVELS.includes(given)) return { ok: false, why: 'Not known: ' + given }; save(mayFile(env), { level: given }); return { ok: true } }
  if (word === 'off') {
    lock.power(false) // nobody gets in from here on. The page's program sees it within seconds and ends the sharing
    for (let i = 0; i < 24 && share?.port && readJson(runFile(env))?.pid && portUse(sharedNow(env), share.port).busy; i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500)
    return { ok: true }
  }
  return { ok: false, why: 'Not known: ' + word }
}
if (isMain(import.meta.url)) { let r; try { r = desk(...process.argv.slice(2)) } catch { r = { ok: false, why: 'That didn\'t work.' } } console.log(JSON.stringify(r)) }
