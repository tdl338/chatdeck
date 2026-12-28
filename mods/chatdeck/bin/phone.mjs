#!/usr/bin/env node
// The phone page's small web server (specs/phone-page.md). What it can be told: a PIN and "lock",
// for bin/phonelock.mjs; to allow less from now on, or to switch off; and, only when the computer allows that, the answer to a team's question, for
// bin/phoneanswer.mjs, what is to be done to an agent, for bin/phonesend.mjs, to a team or a Night Shift, for bin/phonemanage.mjs, and a file to go with a message, for bin/phonefiles.mjs.
// bin/phonerun.mjs runs it with the person's own data. To see it with made-up data:  node phone.mjs sample [work|over|quiet]
import http from 'node:http'
import { readFileSync } from 'node:fs'
import { pickNow, pickUse, pickShift, pickNights, pickBriefing, pickTalk, pickBetween, pickStep, pickChats, pickState, pickCommands, pickWork, pickForm, pickJobs, told } from './phoneview.mjs'
import { phoneLock, memoryStore } from './phonelock.mjs'
import { RULES, LEVELS, CHATS, allows } from './phonerules.mjs'
import { unsaid } from './phonewarn.mjs'
import { sample, SAMPLES } from './phonesample.mjs'
import { isMain } from './program.mjs'

const JS = 'text/javascript; charset=utf-8'
// Every file that can be asked for. An address is looked up here and never turned into a path.
const FILES = { '/': ['../phone/index.html', 'text/html; charset=utf-8'], '/page.css': ['../phone/page.css', 'text/css; charset=utf-8'], '/page.js': ['../phone/page.js', JS], '/brief.js': ['../phone/brief.js', JS], '/universe.js': ['../phone/universe.js', JS], '/space.js': ['../phone/space.js', JS], '/ring.js': ['../phone/ring.js', JS], '/gauges.js': ['../phone/gauges.js', JS], '/drawer.js': ['../phone/drawer.js', JS], '/answer.js': ['../phone/answer.js', JS], '/home.js': ['../phone/home.js', JS], '/el.js': ['../phone/el.js', JS], '/write.js': ['../phone/write.js', JS], '/files.js': ['../phone/files.js', JS], '/slide.js': ['../phone/slide.js', JS], '/acts.js': ['../phone/acts.js', JS], '/controls.js': ['../phone/controls.js', JS], '/form.js': ['../phone/form.js', JS], '/manage.js': ['../phone/manage.js', JS], '/models.mjs': ['./models.mjs', JS], '/phonerules.mjs': ['./phonerules.mjs', JS], '/slash.mjs': ['./slash.mjs', JS], '/commands.mjs': ['./commands.mjs', JS], '/looks.mjs': ['./looks.mjs', JS], '/teammap.mjs': ['./teammap.mjs', JS] }
// Nothing from elsewhere, nothing kept by the browser, not inside another page.
const SAFE = { 'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin' }
const COOKIE = 'chatdeck-phone', cookie = (key, seconds, safe) => COOKIE + '=' + key + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + seconds + (safe ? '; Secure' : '')
const keyOf = (req) => (new RegExp('(?:^|; )' + COOKIE + '=([0-9a-f]{64})(?:;|$)').exec(req.headers.cookie || '') || [])[1] || ''
const plain = (x) => { try { return decodeURIComponent(x) } catch { return '' } }
/** Whether it is of this type and was sent by the page itself, not by another website. */
const ours = (req, type) => String(req.headers['content-type'] || '').split(';')[0] === type && !(req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)
/** The small JSON a page sends, of at most `most` characters, or null: too long, not JSON, or sent from another website. */
async function sent(req, most = 200) {
  if (!ours(req, 'application/json')) return null
  req.setEncoding('utf8'); let b = ''; for await (const c of req) { b += c; if (b.length > most) return null }
  try { const x = JSON.parse(b); return x && typeof x === 'object' ? x : null } catch { return null }
}

/** The bytes of a file, or null: too big, or sent from another website. */
async function bytes(req) {
  if (!ours(req, 'application/octet-stream') || Number(req.headers['content-length']) > RULES.file) return null
  const l = []; let n = 0; for await (const c of req) { l.push(c); n += c.length; if (n > RULES.file) return null } return Buffer.concat(l)
}

/** source: { data(): { made, now, use, shift, nights }, briefing(id), may(), talk(team, who, have), between(team, a, b, have), chats(), agent(team, who) } (bin/phonedata.mjs), answer(team, question, given) (bin/phoneanswer.mjs),
 * act(team, who, given), state(team, who) and commands(folder) (bin/phonesend.mjs), manage(given), form(place) and jobs() (bin/phonemanage.mjs), work(team), file(name, bytes) (bin/phonefiles.mjs), and less(level, off): writes down a lower level, or 'off' and calls off(). What goes out is picked by bin/phoneview.mjs. lock: bin/phonelock.mjs. hosts: the names it answers to.
 * owner: the Tailscale account that is let in. Tailscale says who asks, and takes away what a visitor claims about that. Without one, only this computer can come (sample). */
export function phoneServer({ source, lock, hosts, owner = null }) {
  return http.createServer({ requestTimeout: RULES.upload }, async (req, res) => {
    const send = (code, type, body, more) => { res.writeHead(code, { ...SAFE, ...more, 'content-type': type, 'content-length': Buffer.byteLength(body) }); res.end(body) }
    const json = (x, more) => send(200, 'application/json; charset=utf-8', JSON.stringify(x), more), no = (code, why) => send(code, 'text/plain; charset=utf-8', why)
    try {
      if (!hosts().includes(req.headers.host)) return no(403, 'Not here.') // another website's name pointed at this computer
      if (owner && req.headers['tailscale-user-login'] !== owner) return no(403, 'This page is someone else\'s.')
      const [path, more] = String(req.url).split('?'), key = keyOf(req), said = new URLSearchParams(more)
      if (req.method === 'POST' && (path === '/pin' || path === '/lock')) {
        const x = await sent(req); if (!x) return no(400, 'Not like that.')
        if (path === '/lock') { lock.leave(key); return json({ ok: true }, { 'set-cookie': cookie('', 0, owner) }) }
        const { key: made, ...answer } = lock.enter(x.pin); return json(answer, made && { 'set-cookie': cookie(made, RULES.longest / 1000, owner) })
      }
      if (req.method === 'POST' && ['/answer', '/do', '/manage', '/less', '/file'].includes(path)) {
        if (!lock.inside(key, true)) return no(401, 'The PIN first.')
        const may = source.may(); if (path !== '/less' && !allows(may, path === '/answer' ? 'answer' : 'full')) return no(403, 'That is off.')
        if (path === '/file') { const b = await bytes(req); if (!b) return no(400, 'Not like that.'); const { ok, id } = source.file(said.get('name'), b); return json({ ok, id }) }
        const x = await sent(req, 8 * RULES.message); if (!x) return no(400, 'Not like that.')
        const less = async () => (x.level !== 'off' && !(LEVELS.includes(x.level) && x.level !== may && allows(may, x.level)) ? { ok: false, why: 'unfit' } : unsaid(['less'], x) ?? source.less(x.level, () => lock.power(false))) // never more: that is chosen at the computer
        const { ok, why, warn, say, later } = await (path === '/less' ? less() : path === '/manage' ? source.manage(x) : path === '/do' ? source.act(String(x.team), String(x.who), x) : source.answer(String(x.team), String(x.q), x)); return json({ ok, why, warn, later, ...(say && { say: told(say) }) })
      }
      if (req.method !== 'GET') return no(405, 'This page only shows.')
      const file = Object.hasOwn(FILES, path) && FILES[path]
      if (file) return send(200, file[1], readFileSync(new URL(file[0], import.meta.url), 'utf8'))
      if (!lock.inside(key, said.has('tapped'))) return no(401, 'The PIN first.') // before anything is read, and the same for every other address
      const may = source.may(), full = allows(may, 'full')
      if (path === '/data') { const d = source.data(); return json({ made: d.made === true, idle: RULES.idle, may, chats: full ? pickChats(source.chats()) : [], now: pickNow(d.now, full), jobs: full ? pickJobs(source.jobs()) : [], use: pickUse(d.use), shift: pickShift(d.shift), nights: pickNights(d.nights) }) }
      const [, what, ...names] = path.split('/').map(plain)
      if (what === 'talk' || what === 'between') {
        if (!allows(may, names[0] === CHATS ? 'full' : 'read')) return no(403, 'Reading is off.') // before anything is read
        const have = Number(said.get('have')) || 0, x = names.length === (what === 'talk' ? 2 : 3) && names.every(Boolean) ? source[what](...names, have) : null
        const out = x && (what === 'talk' ? pickTalk(x.talk, x.who, x.names, full) : pickBetween(x, full)); return out ? json(out) : no(404, 'There is nothing here.')
      }
      if (what === 'step' || what === 'commands' || what === 'state') {
        if (!full) return no(403, 'That is off.')
        const [team, who, id] = names; if (what === 'state') return !who || id || !source.agent(team, who) ? no(404, 'There is nothing here.') : json({ state: pickState(await source.state(team, who)) })
        const x = who && (id ? source.talk(team, who, 0) : source.agent(team, who)), out = x && (what === 'step' ? pickStep(x.talk, id) : !id && pickCommands(await source.commands(x.folder))); return out ? json(out) : no(404, 'There is nothing here.')
      }
      if (what === 'work' || what === 'form') {
        if (!full) return no(403, 'That is off.')
        const x = names.length === 1 && names[0] && (what === 'work' ? pickWork(source.work(names[0])) : await source.form(names[0])); return x ? json(what === 'form' ? pickForm(x) : x) : no(404, 'There is nothing here.')
      }
      const id = (/^\/briefing\/([\w-]{1,80})$/.exec(path) || [])[1], n = id && source.briefing(id)
      return n ? json(pickBriefing(n, full)) : no(404, 'There is nothing here.')
    } catch { return no(500, 'Something went wrong.') } // never the reason: it could name a folder
  })
}
/** Only this computer can reach it. port 0: any free one. */
export const listen = (server, port) => new Promise((ok, bad) => { server.once('error', bad); server.listen(port, '127.0.0.1', () => { server.off('error', bad); ok(server.address().port) }) })

async function main([word, kind = 'work']) {
  if (word !== 'sample' || !SAMPLES.includes(kind)) throw new Error('Usage: node phone.mjs sample [' + SAMPLES.join('|') + ']')
  const PIN = '246810', lock = phoneLock(memoryStore()); lock.choose(PIN) // made up as well, and forgotten when this stops
  let port = 0; const server = phoneServer({ source: sample(kind), lock, hosts: () => ['127.0.0.1:' + port, 'localhost:' + port] })
  port = await listen(server, 4180).catch(() => listen(server, 0))
  console.log('The phone page with made-up data: http://127.0.0.1:' + port + '\nIts PIN: ' + PIN + '\nOnly this computer can open it. Stop it with Ctrl+C.')
}
if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exitCode = 1 })
