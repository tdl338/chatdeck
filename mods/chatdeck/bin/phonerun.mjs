#!/usr/bin/env node
// Runs the person's own phone page (specs/phone-page.md): the web server (bin/phone.mjs) with the real data and the lock, shared by
// bin/phoneshare.mjs. Chatdeck starts it (lib/phonenow.js) and it ends with Chatdeck.
import { rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { phoneServer, listen } from './phone.mjs'
import { phoneLock, fileStore } from './phonelock.mjs'
import { phoneData, lockFile, shareFile, runFile, nowFile } from './phonedata.mjs'
import { phoneAnswer } from './phoneanswer.mjs'
import { phoneActs, phoneCommands } from './phonesend.mjs'
import { phoneManage } from './phonemanage.mjs'
import { phoneJobs } from './phonehand.mjs'
import { phoneFiles } from './phonefiles.mjs'
import { share, tailscaleNow, movedTo, sharedNow, portUse, addressOf, hostsOf } from './phoneshare.mjs'
import { logged } from './phonelog.mjs'
import { LEVEL_NAMES } from './phonerules.mjs'
import { desk } from './phonedesk.mjs'
import { alive, isMain } from './program.mjs'
import { readJson, writeJson } from './store.mjs'
import { codeStamp } from './codestamp.mjs'

// All it loads or shows: when one changes, it stops, and Chatdeck starts it again on the new code.
export const FILES = ['phonerun.mjs', 'phone.mjs', 'phoneview.mjs', 'safefile.mjs', 'decisions.mjs', 'teamkit.mjs', 'hcguard.mjs', 'logarchive.mjs', 'phonelock.mjs', 'phonerules.mjs', 'phonedata.mjs', 'phoneshare.mjs', 'phonesample.mjs', 'phoneanswer.mjs', 'phonesend.mjs', 'phonefiles.mjs', 'phonemanage.mjs', 'phonehand.mjs', 'resetplan.mjs', 'profiles.mjs', 'resumable.mjs', 'attach.mjs', 'phonewarn.mjs', 'phonelog.mjs', 'phonedesk.mjs', 'qr.mjs', 'approvals.mjs', 'models.mjs', 'slash.mjs', 'slashio.mjs', 'commands.mjs', 'commandsio.mjs', 'quiet.json', 'qshape.mjs', 'codestamp.mjs', 'nightstate.mjs', 'store.mjs', 'program.mjs', 'limits.mjs', 'usage.mjs', 'context.mjs', 'nightview.mjs', 'nightmorning.mjs', 'nightdocs.mjs', 'nightguard.mjs', 'nightrepo.mjs', 'gaterules.mjs', 'looks.mjs', 'teammap.mjs', 'subtasks.mjs', 'wrapped.mjs', 'hide.mjs', 'transcript.mjs', 'unhandled.mjs', 'known.mjs', '../phone/universe.js', '../phone/space.js', '../phone/ring.js', '../phone/gauges.js', '../phone/drawer.js', '../phone/home.js', '../phone/answer.js', '../phone/el.js', '../phone/write.js', '../phone/files.js', '../phone/slide.js', '../phone/acts.js', '../phone/controls.js', '../phone/form.js', '../phone/manage.js', '../phone/index.html', '../phone/page.css', '../phone/page.js', '../phone/brief.js']
/** Allows less from now on, or switches the page off: from the page itself. More is only chosen in the window. */
export const less = (env) => (level, off) => logged(env, { to: 'the page itself', said: level === 'off' ? 'Switched off' : 'Now: ' + LEVEL_NAMES[level] }, () => (level === 'off' ? off() : desk('may', level, env)))
const BEAT = 5000, GONE = 45000
/** Why a page can't go on, or null. told: when Chatdeck last wrote its counts. use: what Tailscale shares on its port. PURE. */
export const stopFor = ({ lock, told, use, now }) => (lock.why === 'off' ? 'off' : now - told > GONE ? 'closed' : use?.public ? 'public' : null)
export async function run(env = process.env) {
  let place = readJson(shareFile(env)); const lock = phoneLock(fileStore(lockFile(env))), began = Date.now(), code = codeStamp(FILES).stamp, note = (x) => writeJson(runFile(env), { ...x, beat: Date.now() }, { mode: 0o600 })
  const was = readJson(runFile(env)); if (!place?.owner || lock.about().why === 'off' || (was?.pid && Date.now() - was.beat < 3 * BEAT && alive(was.pid))) return
  const moved = () => movedTo(place, tailscaleNow(env)), next = moved(); if (next) { place = next; writeJson(shareFile(env), place, { mode: 0o600 }) }
  const look = () => { const s = sharedNow(env); return s && portUse(s, place.port) }, first = look()
  if (!first || first.busy || first.public) return note({ why: !first ? 'silent' : first.public ? 'public' : 'busy' })
  for (const x of ['waiting.json', 'do']) rmSync(join(dirname(runFile(env)), x), { recursive: true, force: true }) // what an earlier one left
  const names = hostsOf(place.name, place.port), data = { ...phoneData(env), ...phoneFiles(env) }, commands = phoneCommands(), jobs = phoneJobs(), server = phoneServer({ source: { ...data, answer: phoneAnswer(data, env), commands, ...phoneActs(data, commands, env, jobs), ...phoneManage(data, env, jobs), less: less(env) }, lock, hosts: () => names, owner: place.owner }), from = await listen(server, 0)
  let over = false, up = false; const stop = (why, said) => { if (over) return; over = true; shared.stop(); note({ why, said }); process.exit(0) }
  const shared = share({ from, port: place.port, env, ended: (said) => stop('ended', said) })
  for (const x of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(x, () => stop('stopped'))
  // up: Tailscale says it shares the page. Until then it may be waiting for a yes on its website; what it said has the link.
  const beat = () => note({ pid: process.pid, up, said: up ? '' : shared.said() })
  console.log('The phone page: ' + addressOf(place.name, place.port)); beat()
  let n = 0; setInterval(() => {
    const use = !up || ++n % 6 === 0 ? look() : null, told = Math.max(began, readJson(nowFile(env))?.at || 0), why = stopFor({ lock: lock.about(), told, use, now: Date.now() })
    if (why) return stop(why)
    if (use && moved()) return stop('renamed') // Chatdeck starts it again under the new name
    if (codeStamp(FILES).stamp !== code) return stop('updated') // Chatdeck starts it again on the new code
    if (use) up = use.busy; beat()
  }, BEAT)
}
if (isMain(import.meta.url)) run().catch((e) => { console.error(e.message); process.exitCode = 1 })
