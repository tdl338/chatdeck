// The phone page (specs/phone-page.md): what may be on it (bin/phoneview.mjs), its server (bin/phone.mjs) and how a briefing is read (phone/brief.js).
import './lib-testenv.mjs'
import assert from 'node:assert/strict'
import http from 'node:http'
import { readFileSync, readdirSync, mkdtempSync, writeFileSync, statSync, rmSync, mkdirSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { pickNow, pickUse, pickShift, pickNights, pickBriefing, shownTitle, pickTalk, pickBetween, pickStep } from '../mods/chatdeck/bin/phoneview.mjs'
import { phoneServer, listen } from '../mods/chatdeck/bin/phone.mjs'
import { phoneLock, memoryStore, fileStore, badPin } from '../mods/chatdeck/bin/phonelock.mjs'
import { RULES } from '../mods/chatdeck/bin/phonerules.mjs'
import { sample, SAMPLES } from '../mods/chatdeck/bin/phonesample.mjs'
import { spawnSync } from 'node:child_process'
import { hide, HIDDEN } from '../mods/chatdeck/bin/hide.mjs'
import { answering } from '../mods/chatdeck/phone/answer.js'
import { phoneAnswer, answerOf } from '../mods/chatdeck/bin/phoneanswer.mjs'
import { deskOnly } from '../mods/chatdeck/bin/qshape.mjs'
import { phoneData, nowFile } from '../mods/chatdeck/bin/phonedata.mjs'
import { stubUi } from './lib-stubui.mjs'
import { createHash } from 'node:crypto'
import { readStatus, movedTo, sharedNow, portUse, freePort, addressOf, hostsOf } from '../mods/chatdeck/bin/phoneshare.mjs'
import { stopFor, FILES } from '../mods/chatdeck/bin/phonerun.mjs'
import { desk } from '../mods/chatdeck/bin/phonedesk.mjs'
import { qr } from '../mods/chatdeck/bin/qr.mjs'
import { placeUniverse, countMessages } from '../mods/chatdeck/bin/teammap.mjs'
import { liveUsage } from '../mods/chatdeck/bin/usage.mjs'
import { weekEnd, WEEK } from '../mods/chatdeck/bin/limits.mjs'
import * as looks from '../mods/chatdeck/bin/looks.mjs'
import { blocks, pieces } from '../mods/chatdeck/phone/brief.js'
let n = 0; const t = async (name, f) => { try { await f(); n++ } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const S = 'SECRET'
// A secret in every place that isn't named in the spec, next to what is.
const spy = (o) => ({ ...o, title: S, message: S, question: S, cwd: S, path: S, address: S })
const all = { made: false, dir: S, now: spy({ at: 5, spaces: [spy({ name: 'Bill', counts: { working: 1, [S]: 3, idle: S }, conversations: [{ title: S }] })], teams: [spy({ id: 't', name: 'Team', counts: { blocked: 1 }, lead: S, log: [S], questions: [{ id: 'Q1', q: 'Which?', details: S, options: [{ name: 'A', [S]: S }], answer: S }], members: [{ ...spy({ name: 'api', role: 'worker', life: 'worker', parent: 'lead', status: 'working', model: S, task: S }), title: 'Round' }, { status: S }], ties: [spy({ a: 'lead', b: 'api', n: 2, recent: 1, last: S })] })] }),
  shift: spy({ dir: S, phase: 'work', end: 9, done: 1, working: 1, parked: 0, why: null, ticker: [{ title: S }], meters: { five: spy({ p: 4, up: 1, stop: 8 }), other: S }, lead: spy({ model: 'opus', busy: true, step: 'Testing' }), workers: [{ ...spy({}), name: 'worker 1', model: 'sonnet', state: 'working', title: 'Round', step: 'Reading', last: S }] }),
  nights: Array.from({ length: 14 }, (_, i) => spy({ id: 'n' + i, project: 'Bill', name: 'x', done: 1, parked: 0, state: 'kept', undo: S, repo: S, kept: [S], text: '# Briefing ' + i })) }
await t('only what is named gets on the page', () => {
  const out = JSON.stringify([pickNow(all.now), pickShift(all.shift), pickNights(all.nights), pickBriefing(all.nights[0])]); assert.ok(!out.includes(S), out)
  assert.deepEqual(pickNow(all.now).spaces, [{ name: 'Bill', counts: { blocked: 0, working: 1, done: 0, idle: 0 } }]); assert.equal(pickShift(all.shift).workers[0].title, 'Round'); assert.equal(pickNights(all.nights).length, 14)
  for (const x of [undefined, null, {}, { spaces: 'x' }]) assert.deepEqual(pickNow(x).spaces, []); assert.equal(pickShift(null), null); assert.deepEqual(pickNights(null), []); assert.deepEqual(pickShift({ phase: 'refused', outcome: { why: S } }), { phase: 'refused' }); const bad = pickShift({ ...all.shift, broke: true, why: 'something went wrong (' + S + ')' }); assert.equal(bad.broke, true); assert.ok(!JSON.stringify(bad).includes(S))
})
// ---- the main page ----
const page = (f, more = (x) => x) => import('data:text/javascript,' + encodeURIComponent(more(readFileSync(new URL('../mods/chatdeck/phone/' + f, import.meta.url), 'utf8')).replace(/'\/(looks|phonerules)\.mjs'/g, (_x, f) => "'" + new URL('../mods/chatdeck/bin/' + f + '.mjs', import.meta.url) + "'")))
const home = await page('home.js'), gauges = await page('gauges.js', (x) => x.replace(/^import .*'\/(ring|el)\.js'\n/gm, ''))
const space = await import('../mods/chatdeck/phone/space.js')
const shown = (d) => ({ now: pickNow(d.now), shift: pickShift(d.shift), nights: pickNights(d.nights) })
await t('what needs you comes first, and leads to where it is', () => {
  const need = (kind) => home.needs(shown(sample(kind).data()))
  assert.deepEqual(need('work'), [{ name: 'Checkout redesign', what: '2 questions for you', go: 'team/checkout' }, { name: 'Everything at once', what: '1 question for you', go: 'team/big' }, { name: 'Bill splitter', what: '1 conversation needs you', go: null }, { name: 'Bill splitter', what: 'Morning Briefing to review', go: 'briefing-n1' }])
  assert.deepEqual(need('quiet'), []); const d = shown(sample('work').data()); d.now.teams = []; d.now.spaces[0].counts.blocked = 2; d.nights[1].state = 'waiting'; d.shift = { phase: 'cut' }
  assert.deepEqual(home.needs(d).map((x) => [x.what, x.go]), [['2 conversations need you', null], [looks.noShift({ phase: 'cut' }), null], ['2 to review', 'open-nights']])
})
await t('a closed section says in one line how it is', () => {
  const at = Date.now(), line = (kind) => home.glance(shown(sample(kind, at).data()), at)
  assert.deepEqual(line('work'), { now: '1 needs you, 2 working, 1 done', teams: '1 needs you, 6 working, 4 done', shift: '2 h 36 min left, 3 done, 1 parked', nights: '1 to review' })
  assert.deepEqual(line('quiet'), { now: '1 done', teams: 'nobody at work', shift: 'not running', nights: 'none yet' }); assert.equal(line('over').shift, 'Shift finished: 5 done, 1 parked')
  assert.equal(home.glance({ now: { at: null, spaces: [], teams: [] }, shift: null, nights: [] }, at).now, 'not known yet')
})
// ---- the lock ----
const PIN = '481516', MIN = 60000
await t('five wrong PINs in a row lock it for 15 minutes, also after a restart, and also for the right one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'phone-')), file = join(dir, 'x', 'lock.json'); let now = 1e12; const make = () => phoneLock(fileStore(file), () => now), l = make()
  assert.equal(l.enter(PIN).why, 'off'); assert.ok(l.choose(PIN).ok); const raw = readFileSync(file, 'utf8'); assert.ok(!raw.includes(PIN)); assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.deepEqual([1, 2, 3, 4].map(() => l.enter('000001').left), [4, 3, 2, 1]); assert.deepEqual(make().enter('000001'), { ok: false, why: 'wait', ms: RULES.wait }); assert.equal(make().enter(PIN).why, 'wait')
  now += RULES.wait - 1; assert.equal(make().enter(PIN).why, 'wait'); now += 1; assert.ok(make().enter(PIN).ok); assert.equal(l.enter('1').left, 4) // a right one starts the row again
  for (const x of [undefined, null, 481516, [PIN], PIN + ' ', '٤٨١٥١٦', {}]) { const q = phoneLock(memoryStore()); q.choose(PIN); assert.equal(q.enter(x).ok, false) }
  writeFileSync(file, '{"salt":'); assert.equal(make().enter(PIN).why, 'off'); writeFileSync(file, '{"salt":"00","hash":"","wrong":[]}'); assert.equal(make().enter('').why, 'off'); rmSync(dir, { recursive: true })
})
await t('fifteen in a day switch it off until the computer says otherwise', () => {
  let now = 1e12; const s = memoryStore(), l = phoneLock(s, () => now); l.choose(PIN); const key = l.enter(PIN).key; let last; for (let i = 0; i < 15; i++) { last = l.enter('000001'); now += 0; if (last.why === 'wait') now += RULES.wait }
  assert.equal(last.why, 'off'); assert.ok(!l.inside(key)); now += 48 * 60 * MIN; assert.equal(phoneLock(s, () => now).enter(PIN).why, 'off'); assert.equal(l.about().why, 'off'); l.power(true); assert.ok(l.enter(PIN).ok)
  const slow = phoneLock(memoryStore(), () => now); slow.choose(PIN); for (let i = 0; i < 40; i++) { assert.equal(slow.enter('000001').why, 'wrong'); now += 7 * 3600e3; slow.enter(PIN) }
})
await t('a try counts even when saving is all that happens, and one that can\'t be counted is refused', () => { const s = memoryStore(), l = phoneLock(s); l.choose(PIN); s.save = () => { throw new Error('disk full') }; assert.throws(() => l.enter(PIN)) })
await t('it asks again after 15 minutes without a tap and after 12 hours, and a new PIN or off signs out', () => {
  let now = 1e12; const l = phoneLock(memoryStore(), () => now); l.choose(PIN); let k = l.enter(PIN).key; now += 14 * MIN; assert.ok(l.inside(k)); now += MIN; assert.ok(!l.inside(k, true)); assert.ok(!l.inside('')); assert.ok(!l.inside(undefined))
  k = l.enter(PIN).key; for (let i = 0; i < 71; i++) { now += 10 * MIN; assert.ok(l.inside(k, true), String(i)) } now += 10 * MIN; assert.ok(!l.inside(k, true))
  k = l.enter(PIN).key; const k2 = l.enter(PIN).key; l.leave(k); assert.ok(!l.inside(k) && l.inside(k2)); l.choose('902134'); assert.ok(!l.inside(k2)); k = l.enter('902134').key; l.power(false); assert.ok(!l.inside(k)); l.power(true); assert.ok(!l.inside(k))
  const s = memoryStore(), page = phoneLock(s), other = phoneLock(s); other.choose(PIN); k = page.enter(PIN).key; assert.ok(page.inside(k)); other.choose('902134'); assert.ok(!page.inside(k), 'changed by another program')
  assert.ok(['12345', '1234567', 'abcdef', '111111', '123456', '987654', 123456, null].every(badPin)); assert.equal(badPin(PIN), null)
})
// ---- the server ----
let port, reads = 0, data = all, level = 'status'; const got = [], talks = { jobs: () => [{ id: '1', key: 'team-t', what: 'Checkout: pause\npassword: ' + S, state: 'busy', path: S }], manage: async (x) => { got.push(['manage', x]); return { ok: false, why: 'told', say: 'It said password: ' + S, secret: S } }, work: (id) => (id === 't' ? { tasks: [{ id: 'T1', title: 'A task', status: 'todo', owner: null, note: S }], done: 2, back: [{ name: 'api', stopped: true, session: S }] } : null), form: (p) => (p === 's' ? Promise.resolve({ ok: true, name: 'Bill', folder: S, dirty: true, until: '7:00', off: '', list: { approved: true, tasks: 3, file: S }, resets: 5, profile: 'a', after: 'b', rules: 'R', commands: [{ line: 'npm test', on: true, x: S }], profiles: [{ id: 'a', name: 'A', line: 'L', x: S }] }) : null), file: (name, b) => { got.push(['file', name, b.length]); return { ok: true, id: 'f1', path: S } }, may: () => level, answer: async (...a) => { got.push(a); return { ok: true, secret: S } }, act: async (...a) => { got.push(['do', ...a]); return got.filter((g) => g[0] === 'do').length > 1 ? { ok: false, why: 'warn', warn: ['power'], secret: S } : { ok: true, secret: S } }, chats: () => [{ id: 'c1', name: 'A talk', space: 'Bill', status: S, path: S, folder: S, addr: S }], agent: (id, who) => (id === 't' && who === 'api' ? { folder: S, addr: S } : null), less: async (x, off) => { got.push(['less', x]); if (x === 'off') off(); else level = x; return { ok: true, secret: S } }, state: async () => ({ status: 'odd', queue: [{ text: 'Later', id: 'q1', secret: S }, { text: 'password: ' + S, id: 'q2', failed: 'busy' }], prompt: { id: 'p', question: 'Go?', context: 'token = ' + S, options: [{ key: S, label: 'Yes' }], secret: S }, model: { id: 'claude-opus-5-6', display_name: 'Opus 5.6', secret: S }, effort: 'high', auto: true, picked: 'jev', secret: S }), commands: async (folder) => ({ ok: folder === S, rows: [{ name: '/x', what: 'X', also: ['y'], secret: S }] }), talk: (id, who, have) => { reads++; return id === 't' && who === 'api' ? { talk: have === 7 ? { same: true } : { size: 7, cwd: S, title: S, items: [{ k: 'text', text: 'Hello' }, ...(level === 'full' ? [{ k: 'tool', id: 's1', verb: 'Ran', what: 'npm test', detail: 'npm test', result: 'password: ' + S, error: true, name: S }] : [])] }, who: { name: 'api', role: 'worker' }, names: ['api'] } : null }, between: (id, a, b) => { reads++; return id === 't' && a === 'lead' && b === 'a/b' ? { size: 3, items: [{ from: 'lead', text: 'Hi', route: { why: S } }] } : null } }; const lock = phoneLock(memoryStore()); lock.choose(PIN); let jar = 'chatdeck-phone=' + lock.enter(PIN).key; const server = phoneServer({ source: { ...talks, data: () => { reads++; if (data instanceof Error) throw data; return data }, briefing: (id) => { reads++; return data.nights.slice(0, 12).find((x) => x.id === id) } }, lock, hosts: () => ['127.0.0.1:' + port] }); port = await listen(server, 0)
const ask = (path, { method = 'GET', host = '127.0.0.1:' + port, body, as = jar, head = {} } = {}) => new Promise((ok, bad) => { const r = http.request({ host: '127.0.0.1', port, path, method, headers: { host, cookie: as, ...(body ? { 'content-type': 'application/json' } : {}), ...head } }, (res) => { let b = ''; res.on('data', (c) => { b += c }); res.on('end', () => ok({ code: res.statusCode, head: res.headers, body: b })) }); r.on('error', bad); r.end(body) })
await t('the server gives the page and the picked data, to this computer only', async () => {
  assert.equal(server.address().address, '127.0.0.1')
  for (const f of ['/', '/page.css', '/page.js', '/brief.js', '/universe.js', '/space.js', '/drawer.js', '/ring.js', '/gauges.js', '/home.js', '/el.js', '/write.js', '/files.js', '/slide.js', '/acts.js', '/controls.js', '/form.js', '/manage.js', '/models.mjs', '/phonerules.mjs', '/slash.mjs', '/commands.mjs', '/looks.mjs', '/teammap.mjs', '/data', '/briefing/n3']) { const r = await ask(f); assert.equal(r.code, 200, f); assert.match(r.head['content-security-policy'], /default-src 'none'/); assert.equal(r.head['cache-control'], 'no-store'); assert.ok(!r.body.includes(S), f) }
  assert.equal(JSON.parse((await ask('/briefing/n3')).body).text, '# Briefing 3')
})
await t('without the PIN there is only an empty page', async () => {
  const was = reads; for (const f of ['/data', '/data?tapped', '/briefing/n3', '/briefing/n99', '/nothing']) for (const as of ['', 'chatdeck-phone=' + '0'.repeat(64), 'chatdeck-phone=']) { const r = await ask(f, { as }); assert.equal(r.code, 401, f); assert.equal(r.body, 'The PIN first.') }
  assert.equal(reads, was, 'nothing is read before the PIN'); assert.ok(!/Bill|Team/.test((await ask('/', { as: '' })).body))
  const pin = (p, more) => ask('/pin', { method: 'POST', as: '', body: JSON.stringify({ pin: p }), ...more }); let r = await pin('000001'); assert.deepEqual(JSON.parse(r.body), { ok: false, why: 'wrong', left: 4 }); assert.equal(r.head['set-cookie'], undefined)
  r = await pin(PIN); assert.deepEqual(JSON.parse(r.body), { ok: true }); const c = r.head['set-cookie'][0]; assert.match(c, /; HttpOnly; SameSite=Strict/); const as = c.split(';')[0]; assert.equal((await ask('/data', { as })).code, 200)
  await ask('/lock', { method: 'POST', as, body: '{}' }); assert.equal((await ask('/data', { as })).code, 401)
  const tries = lock.about().wrong; for (const more of [{ head: { origin: 'https://evil.example' } }, { head: { 'content-type': 'text/plain' } }, { body: 'x'.repeat(500) }, { body: '7' }, { host: 'evil.example' }]) assert.ok((await pin('000001', more)).code >= 400); assert.equal(lock.about().wrong, tries, 'another website can\'t use up the tries')
})
await t('a conversation is read only with the PIN and only when the computer allows it', async () => {
  let was = reads; for (const f of ['/talk/t/api', '/between/t/lead/a%2Fb']) { assert.equal((await ask(f, { as: '' })).code, 401); assert.equal((await ask(f)).code, 403); assert.equal((await ask(f, { method: 'POST', body: '{}' })).code, 405) } assert.equal(reads, was, 'nothing is read while it is off'); assert.equal(JSON.parse((await ask('/data')).body).may, 'status')
  level = 'read'; const r = await ask('/talk/t/api?have=1&tapped'); assert.equal(r.code, 200); assert.deepEqual(JSON.parse(r.body), { mark: 7, earlier: false, items: [{ from: 'api', at: null, text: 'Hello' }] }); assert.deepEqual(JSON.parse((await ask('/talk/t/api?have=7')).body), { same: true })
  assert.deepEqual(JSON.parse((await ask('/between/t/lead/a%2Fb')).body), { mark: 3, earlier: false, items: [{ from: 'lead', at: null, text: 'Hi' }] })
  was = reads; for (const f of ['/talk', '/talk/t', '/talk/t/', '/talk/t/api/x', '/between/t/lead', '/talk/%E0/api']) assert.equal((await ask(f)).code, 404, f); assert.equal(reads, was); for (const f of ['/talk/t/__proto__', '/talk/..%2f..%2fx/api']) assert.equal((await ask(f)).code, 404, f); level = 'status'
})
await t('anything else is refused, and an error says nothing', async () => {
  for (const f of ['/briefing/n13', '/briefing/..%2f..%2fshift.json', '/briefing/', '/../bin/phone.mjs', '/phone.mjs', '/constructor', '/__proto__', '/index.html', '/%00']) assert.equal((await ask(f)).code, 404, f)
  const was = reads; for (const method of ['POST', 'PUT', 'DELETE']) assert.equal((await ask('/data', { method })).code, 405); for (const host of ['evil.example', 'evil.example:' + port]) assert.equal((await ask('/data', { host })).code, 403); assert.equal(reads, was)
  data = new Error('C:\\Users\\' + S); const r = await ask('/data'); assert.equal(r.code, 500); assert.ok(!r.body.includes(S)); data = all
})
await t('the server and the page have no way to change anything', () => {
  const at = (f) => readFileSync(new URL('../mods/chatdeck/' + f, import.meta.url), 'utf8'); for (const f of ['bin/phone.mjs', 'bin/phoneview.mjs', 'bin/phonelock.mjs', 'bin/phonedata.mjs', 'bin/looks.mjs', 'bin/teammap.mjs', 'bin/phonesample.mjs']) assert.ok(!/child_process|writeFile|appendFile|rmSync|unlink|from '\.\/(nightdesk|nightshift)|writeJson.*nightmorning|\b(keep|discard|bringBack|sweep|recover)\(/.test(at(f)), f)
  for (const f of readdirSync(new URL('../mods/chatdeck/phone/', import.meta.url))) assert.ok(!/innerHTML|outerHTML|insertAdjacent|document\.write|eval\(|https?:|\bon\w+=|<style|style=/.test(at('phone/' + f)), f)
})
await t('a briefing is read as blocks, and HTML in it stays text', () => {
  for (const x of sample('work').data().nights) { const b = blocks(x.text); assert.equal(b[0].k, 'h1'); assert.ok(b.filter((y) => y.k === 'h2').length >= 6); assert.ok(!b.some((y) => y.k === 'p' && /^(#|\s*- |\d+\. |```)/.test(y.t)), JSON.stringify(b)) }
  const q = blocks(sample('work').data().nights[0].text).find((x) => x.k === 'ol'); assert.equal(q.items.length, 1); assert.equal(q.items[0].sub.length, 3)
  assert.deepEqual(pieces('a **b** `c*d*` *e* 2 * 3'), [{ t: 'a ', k: null }, { t: 'b', k: 'b' }, { t: ' ', k: null }, { t: 'c*d*', k: 'c' }, { t: ' ', k: null }, { t: 'e', k: 'i' }, { t: ' 2 * 3', k: null }]); assert.deepEqual(blocks('<img src=x onerror=alert(1)>'), [{ k: 'p', t: '<img src=x onerror=alert(1)>' }]); assert.deepEqual(blocks('```bash\na\n# b\n```\n'), [{ k: 'code', t: 'a\n# b' }]); assert.deepEqual(blocks(null), [])
})
await t('a team has its members and message counts, and nothing that was said', () => {
  const x = pickNow(all.now).teams[0]; assert.deepEqual(x.members, [{ name: 'api', role: 'worker', life: 'worker', parent: 'lead', status: 'working', title: 'Round', context: null, compacted: null }, { name: 'No name', role: null, life: null, parent: null, status: 'idle', title: null, context: null, compacted: null }]); assert.deepEqual(x.ties, [{ a: 'lead', b: 'api', n: 2, direct: 0, via: 0, recent: 1 }])
  assert.deepEqual(pickNow({ teams: [{ name: 'Old' }] }).teams[0].members, []) // counts written by an older Chatdeck: no map
})
await t('in the universe nobody is on top of another, and all of it fits on every phone', () => {
  for (const kind of ['work', 'many']) {
    const teams = home.clusters(shown(sample(kind).data())), all = placeUniverse(teams.map((x) => x.members)), far = (a, b) => Math.hypot(...a.map((v, i) => v - b[i])); assert.equal(teams.at(-1).name, 'Night Shift')
    all.forEach((a, i) => { assert.equal(a.pos.size, teams[i].members.length); all.slice(i + 1).forEach((b) => assert.ok(far(a.at, b.at) > a.r + b.r, kind + ' ' + i)); const p = [...a.pos.values()]; p.forEach((q, k) => { assert.ok(far(q, a.at) < a.r); p.slice(k + 1).forEach((r) => assert.ok(far(q, r) > 28, kind + ' ' + teams[i].name)) }) })
    for (const [w, h] of [[320, 380], [390, 660], [750, 220]]) { const view = { w, h, x: w / 2, y: h / 2 + 60 }, cam = space.fit(all, view); for (const a of all) { const p = space.project(a.at, cam, view); assert.ok(p.x - a.r * p.s >= 0 && p.x + a.r * p.s <= w && p.y - a.r * p.s >= 60 && p.y + a.r * p.s <= h + 60, [kind, w].join()) } }
  }
  const [a, b] = [sample('work'), sample('many')].map((s) => placeUniverse(home.clusters(shown(s.data())).slice(0, 2).map((x) => x.members))); assert.deepEqual(a, b); assert.deepEqual(placeUniverse([]), [])
})
await t('the camera: a finger holds what it touches, and a flight ends where it should', () => {
  const cam = { yaw: 0.7, pitch: 0.9, dist: 900, at: [10, 5, -20] }, view = { w: 390, h: 600, x: 195, y: 300 }, p = space.project(cam.at, cam, view), near = (x, y) => assert.ok(Math.abs(x - y) < 1e-6, x + ' ' + y); near(p.x, 195); near(p.y, 300)
  const moved = space.project(cam.at, space.slide(cam, 30, -12), view); assert.ok(Math.abs(moved.x - 225) < 3 && Math.abs(moved.y - 288) < 3, JSON.stringify(moved))
  const held = space.slide(cam, -80, -50).at, was = space.project(held, cam, view), is = space.project(held, space.closer(cam, 600, was.x - 195, was.y - 300), view); assert.ok(Math.hypot(is.x - was.x, is.y - was.y) < 8 && is.s > was.s, JSON.stringify([was, is]))
  const to = { yaw: 6.5, pitch: 0.4, dist: 300, at: [0, 0, 0] }, end = space.between(cam, to, 1); near(Math.sin(end.yaw), Math.sin(6.5)); near(end.dist, 300); assert.equal(space.between(cam, to, 0).dist.toFixed(6), '900.000000'); assert.equal(space.project([0, 0, 0], { yaw: 0, pitch: 0, dist: 10, at: [0, 0, 0] }, view), null)
})
await t('a team in the universe says what it wants, and a shift that ended is not there', () => {
  const at = (kind) => home.clusters(shown(sample(kind).data())).map((x) => [x.id, x.needs, x.line]); assert.deepEqual(at('work').slice(0, 2), [['team/checkout', true, '2 questions for you'], ['team/big', true, '1 question for you']]); assert.equal(at('work')[2][0], 'shift'); assert.equal(at('over').length, 2); assert.deepEqual(at('quiet'), [])
})
await t('an answer, and what is done to an agent, need their level and the PIN, and go no further than that', async () => {
  const post = (f, b, more) => ask(f, { method: 'POST', body: JSON.stringify(b), ...more }), said = async (...a) => JSON.parse((await post(...a)).body), Q = { team: 't', q: 'Q1', picks: [1] }, M = { team: 't', who: 'api', do: 'send', text: 'Hi', seen: ['worker'] }
  for (const [l, a, m] of [['status', 403, 403], ['read', 403, 403], ['answer', 200, 403], ['full', 200, 200]]) { level = l; assert.equal((await post('/answer', Q)).code, a, l); assert.equal((await post('/do', M)).code, m, l) }
  assert.deepEqual(got, [['t', 'Q1', Q], ['t', 'Q1', Q], ['do', 't', 'api', M]]); assert.deepEqual(await said('/do', M), { ok: false, why: 'warn', warn: ['power'] })
  for (const f of ['/answer', '/do', '/less']) { assert.equal((await post(f, {}, { as: '' })).code, 401); assert.equal((await ask(f)).code, 404); assert.equal((await post(f, { text: 'x'.repeat(9 * RULES.message) })).code, 400); assert.equal((await post(f, M, { head: { origin: 'https://evil.example' } })).code, 400) } assert.equal((await post('/again', { pin: PIN })).code, 405); level = 'status'
})
await t('a file needs Full control and the PIN, comes from the page itself, and has a limit', async () => {
  const put = (body, more = {}) => ask('/file?name=a%20b.png', { method: 'POST', body, ...more, head: { 'content-type': 'application/octet-stream', ...more.head } }), n = got.length
  for (const l of ['status', 'read', 'answer']) { level = l; assert.equal((await put('x')).code, 403, l) } level = 'full'; assert.equal((await put('x', { as: '' })).code, 401); for (const head of [{ origin: 'https://evil.example' }, { 'content-type': 'text/plain' }, { 'content-type': 'application/json' }]) assert.equal((await put('x', { head })).code, 400); assert.equal(got.length, n)
  const r = await put('abc'); assert.equal(r.code, 200); assert.deepEqual(JSON.parse(r.body), { ok: true, id: 'f1' }); assert.deepEqual(got.at(-1), ['file', 'a b.png', 3]); const was = RULES.file; RULES.file = 5; try { assert.equal((await put('123456')).code, 400); assert.equal((await put('12345')).code, 200) } finally { RULES.file = was } got.length = n; level = 'status'
})
await t('from the phone the page can be allowed less, never more, and be switched off', async () => {
  const less = async (x) => JSON.parse((await ask('/less', { method: 'POST', body: JSON.stringify(x) })).body), seen = ['less'], n = got.length; level = 'answer'
  for (const x of ['full', 'answer', 'control', undefined, '__proto__']) assert.deepEqual(await less({ level: x, seen }), { ok: false, why: 'unfit' }, x); assert.deepEqual(await less({ level: 'read' }), { ok: false, why: 'warn', warn: ['less'] }); assert.equal(got.length, n); assert.equal(level, 'answer')
  assert.deepEqual(await less({ level: 'read', seen }), { ok: true }); assert.equal(level, 'read'); const key = jar; assert.deepEqual(await less({ level: 'off', seen }), { ok: true }); assert.equal((await ask('/data')).code, 401); assert.equal(lock.enter(PIN).why, 'off'); lock.power(true); assert.equal((await ask('/data', { as: key })).code, 401, 'signed out'); jar = 'chatdeck-phone=' + lock.enter(PIN).key; level = 'status'
})
await t('commands, steps and ordinary conversations are only there with Full control', async () => {
  const was = reads; for (const l of ['status', 'read', 'answer']) { level = l; for (const f of ['/talk/~/c1', '/step/t/api/s1', '/commands/t/api', '/state/t/api']) assert.equal((await ask(f)).code, 403, l + f); assert.deepEqual(JSON.parse((await ask('/data')).body).chats, []) } assert.equal(reads, was + 3); for (const f of ['/talk/~/c1', '/step/t/api/s1', '/commands/t/api', '/state/t/api']) assert.equal((await ask(f, { as: '' })).code, 401)
  level = 'full'; const at = async (f) => { const r = await ask(f); assert.ok(!r.body.includes(S), f + r.body); return r.code === 200 ? JSON.parse(r.body) : r.code }
  assert.deepEqual((await at('/data')).chats, [{ id: 'c1', name: 'A talk', app: null, space: 'Bill', status: 'idle' }]); assert.deepEqual((await at('/state/t/api')).state, { status: 'idle', sending: null, queue: [{ id: 'q1', text: 'Later', same: true, failed: null }, { id: 'q2', text: 'password: ' + HIDDEN, same: false, failed: 'busy' }], prompt: { id: 'p', question: 'Go?', context: 'token = ' + HIDDEN, raw: false, options: ['Yes'] }, model: { name: 'Opus 5.6', key: 'opus' }, effort: 'high', auto: true, jev: true }); assert.deepEqual(await at('/step/t/api/s1'), { detail: 'npm test', result: 'password: ' + HIDDEN, bad: true })
  assert.deepEqual(await at('/commands/t/api'), { ok: true, rows: [{ name: '/x', what: 'X', hint: null, also: ['y'], text: null }] }); for (const f of ['/step/t/api/s2', '/step/t/api', '/step/t/nobody/s1', '/commands/t/nobody', '/commands/t', '/commands/t/api/x', '/state/t/nobody', '/state/t', '/state/t/api/x']) assert.equal(await at(f), 404, f); level = 'status'
})
await t('teams and shifts need Full control, and only what is meant for the page comes back', async () => {
  const x = { do: 'team-stop', team: 't' }, n = got.length; for (const l of ['status', 'read', 'answer']) { level = l; assert.equal((await ask('/manage', { method: 'POST', body: JSON.stringify(x) })).code, 403); for (const f of ['/work/t', '/form/s']) assert.equal((await ask(f)).code, 403, l + f); const d = JSON.parse((await ask('/data')).body); assert.deepEqual([d.jobs, d.now.resting, d.now.spaces.some((s) => 'id' in s)], [[], undefined, false]) } assert.equal(got.length, n)
  level = 'full'; const at = async (f, more) => { const r = await ask(f, more); assert.ok(!r.body.includes(S), f + r.body); return r.code === 200 ? JSON.parse(r.body) : r.code }
  assert.deepEqual(await at('/manage', { method: 'POST', body: JSON.stringify(x) }), { ok: false, why: 'told', say: 'It said password: ' + HIDDEN }); assert.deepEqual(got.at(-1), ['manage', x]); for (const f of ['/work/t', '/form/s', '/data']) assert.equal((await ask(f, { as: '' })).code, 401)
  assert.deepEqual(await at('/work/t'), { tasks: [{ id: 'T1', title: 'A task', status: 'todo', owner: null }], done: 2, back: [{ name: 'api', stopped: true }] }); assert.deepEqual(await at('/form/s'), { ok: true, name: 'Bill', bad: null, dirty: true, until: '7:00', off: '', list: 3, resets: 5, profile: 'a', after: 'b', sleep: null, rules: 'R', commands: [{ line: 'npm test', on: true, fresh: false }], profiles: [{ id: 'a', name: 'A', line: 'L' }] })
  for (const f of ['/work/nobody', '/work', '/work/t/api', '/form/x', '/form']) assert.equal(await at(f), 404, f); assert.equal((await at('/data')).jobs[0].state, 'busy'); got.length = n; level = 'status'
})
await t('what reads like a permission is only answered at the computer', () => {
  for (const q of ['May I push the work?', 'Merge it into main?', 'Release 1.2?', 'Install feat/x?', 'Delete the old files?', 'Allow standing permission?', 'Shall I open a PR?', 'Do you approve?', 'Go live tonight?']) assert.ok(deskOnly({ q }), q)
  assert.ok(deskOnly({ q: 'Go ahead?', options: ['Yes', 'Yes, and publish it'] })); assert.ok(deskOnly({ q: 'Go ahead?', details: 'Then I run git push.' })); assert.ok(deskOnly({ q: 'Which?', ship: {} }))
  for (const q of ['Where should the total go?', 'Which cards do you want?', 'Blue or green?', 'Print the prices?']) assert.ok(!deskOnly({ q }), q)
})
await t('an answer fits its question, and is given once', async () => {
  const card = { style: 'card', options: ['A', 'B, or c'] }, list = { style: 'checklist', options: ['A', 'B', 'C'] }
  assert.deepEqual(answerOf(card, { picks: [2] }), { say: 'B, or c', words: 'B, or c' }); assert.deepEqual(answerOf(list, { picks: [3, 1, 3] }), { say: '1,3', words: 'A; C' }); assert.equal(answerOf(list, { picks: [] }).say, 'none'); assert.equal(answerOf(card, { text: ' a\x00b\r\nc ' }).say, 'a b\nc')
  for (const x of [{ picks: [] }, { picks: [1, 2] }, { picks: [0] }, { picks: [3] }, { picks: ['1'] }, { text: ' ' }, { text: 'x'.repeat(1001) }, { text: 5 }, {}, null]) assert.equal(answerOf(card, x), null, JSON.stringify(x)); assert.equal(answerOf(list, { text: 'A' }), null)
})
await t('answering in the page: choose, look again, send', async () => {
  const q = { id: 'Q1', options: [{ name: 'A' }, { name: 'B' }], many: false }, out = []; let next = { ok: true }, drawn = 0
  const make = (q) => answering(q, { mayType: !q.many, send: async (x) => { out.push(x); return next }, changed: () => drawn++ })
  let a = make(q); a.check(); assert.equal(a.now().step, 'pick'); a.pick(1); a.pick(2); a.check(); assert.deepEqual([a.now().step, a.now().words], ['check', ['B']]); await a.send(); assert.equal(a.now().step, 'sent'); assert.deepEqual(out, [{ picks: [2], seen: [] }]); await a.send(); assert.equal(out.length, 1); a.gone(); assert.equal(a.now().step, 'sent')
  a = make(q); a.write(); const n = drawn; assert.equal(a.type('  '), false); assert.equal(a.type(' My own '), true); assert.equal(drawn, n); next = { ok: false, why: 'desk' }; a.check(); await a.send(); assert.deepEqual([a.now().step, a.now().text], ['pick', ' My own ']); assert.deepEqual(out.at(-1), { text: 'My own', seen: [] }); a.gone(); assert.equal(a.now().step, 'over')
  a = make({ ...q, many: true }); a.pick(1); a.pick(2); a.pick(1); a.check(); assert.deepEqual(a.now().words, ['B']); a.back(); a.pick(2); a.check(); assert.deepEqual(a.now().words, ['None of them']); next = { ok: false, why: 'unsure' }; await a.send(); assert.equal(a.now().step, 'over')
  a = make(q); a.write(); a.type('Push it'); a.check(); next = { ok: false, why: 'warn', warn: ['power'] }; await a.send(); assert.deepEqual([a.now().step, a.now().warn], ['check', ['power']]); next = { ok: true }; await a.send(); assert.deepEqual(out.at(-1).seen, ['power']); assert.equal(a.now().step, 'sent')
  a = make({ ...q, desk: true }); a.pick(1); a.check(); assert.deepEqual(a.now().warn, ['power'], 'a permission is warned of before it is asked')
})
await t('of a conversation only what was written gets out: no code, no commands, no output, no passwords', () => {
  const F = '```', tool = (icon) => ({ k: 'tool', icon, verb: S, what: S, detail: S, result: S, name: S }), u = (text) => ({ k: 'user', ts: '2026-12-27T10:00:00Z', text }), a = (text) => ({ k: 'text', text, id: S }), who = { name: 'api', role: 'worker' }
  const items = [u('Do it <system-reminder>' + S + '</system-reminder>now'), u('<hc from="t2d lead"><team-message from="lead" to="api" request="' + S + '">Take the total</team-message></hc>\n\nReply with ' + S), tool('read'), tool('read'), tool('run'), tool(S), { k: 'compact', summary: S }, { k: 'system', text: S }, { k: 'checkpoint', id: S },
    a('Look:\n' + F + 'js\n' + S + '\n' + F + '\nand\n  ~~~\n' + S + '\n' + F + '\n' + S + '\n  ~~~\ndone'), a('Cut off\n' + F + '\n' + S), a('Four\n' + F + '`md\n' + F + '\n' + S + '\n' + F + '\n' + F + '`\nend'), a('Nothing after\n' + F), a('password: ' + S + ' and key="' + S + '" token = ' + S), a(F + '\n' + S + '\n' + F)]
  const out = pickTalk({ size: 9, earlier: true, cwd: S, title: S, session: S, items }, who, ['lead', 'api']), raw = JSON.stringify(out).replace(/key=\\"SECRET\\"/, ''); assert.ok(!raw.includes(S), raw)
  assert.deepEqual(out.items.map((x) => x.step ? x.step + ' ' + x.n : x.from), ['Instructions', 'lead', 'Read or looked something up 2', 'Ran a command 1', 'Used a tool 1', 'Summed up what came before, to make room 1', 'api', 'api', 'api', 'api', 'api', 'api']); assert.equal(out.items[0].text, 'Do it now'); assert.match(out.items[6].text, /^Look:\n.*not shown.*\nand\n.*not shown.*\ndone$/); assert.match(out.items[8].text, /end$/); assert.equal(out.mark, 9)
  assert.equal(pickTalk({ size: 1, items: [u('Hi')] }, { name: 'lead', role: 'lead' }).items[0].from, 'You'); for (const x of [null, {}, { error: S }, { items: S }]) assert.equal(pickTalk(x, who), null); assert.deepEqual(pickTalk({ same: true, cwd: S }, who), { same: true })
  assert.deepEqual(pickBetween({ size: 2, items: [{ from: 'a', text: 'My password is hunter2', task: S }, { from: 'b' }] }), { mark: 2, earlier: false, items: [{ from: 'a', at: null, text: 'My password is ' + HIDDEN }] })
})
await t('what looks like a password or a key is hidden, and ordinary words stay', () => {
  const x = 'q7Zk2Lm9'; for (const s of ['password: ' + x, '**Password**: ' + x, 'the password is ' + x + '.', 'DB_PASSWORD=' + x, '"api_key": "' + x + '"', "secret => '" + x + "'", 'password `' + x + '`', 'postgres://bob:' + x + '@host/db', 'Authorization: Bearer ' + x + x, 'ghp_' + x.repeat(3), 'github_pat_' + x.repeat(4), 'sk-ant-' + x.repeat(3), 'AKIA' + 'ABCDEFGH12345678', '-----BEGIN RSA PRIVATE KEY-----\n' + x + '\n-----END RSA PRIVATE KEY-----', '-----BEGIN PRIVATE KEY-----\n' + x, 'key ' + x.repeat(5), '0123456789abcdef0123456789abcdef']) { const y = hide(s); assert.ok(y.includes(HIDDEN) && !y.includes(x) && !/ABCDEFGH1|0123456789/.test(y), s + ' → ' + y) }
  assert.equal(hide('PIN 481516, or the PIN is 481516'), 'PIN ' + HIDDEN + ', or the PIN is ' + HIDDEN)
  for (const s of ['The password is wrong', 'The password reset page works', 'tokens: 3400', 'The token expired', 'the pin is short', 'commit ' + 'a1'.repeat(20), 'T12 waits for T9', 'a-really-long-file-name-with-many-words-in-it.js', 'See https://example.com/a/b?c=d']) assert.equal(hide(s), s)
})
await t('messages are counted per pair, without you and without talking to oneself', () => {
  const e = (from, to, more) => ({ kind: 'msg', from, to, t: new Date(0).toISOString(), ...more }); const [a, b, ...none] = countMessages([e('lead', 'x'), e('x', 'lead', { t: new Date(9e5).toISOString() }), e('you', 'x'), e('x', 'x'), { ...e('x', 'y'), kind: 'note' }, e('x', 'y', { route: { choice: 'direct' } })], 1e6)
  assert.deepEqual([a, b, none], [{ a: 'lead', b: 'x', n: 2, direct: 0, via: 0, recent: 1 }, { a: 'x', b: 'y', n: 1, direct: 1, via: 0, recent: 0 }, []])
})
await t('the words are said for every kind of made-up data', () => {
  for (const k of SAMPLES) { const v = pickShift(sample(k).data().shift); if (v.lead) { assert.ok(looks.shiftNumbers(v, Date.now()).every((x) => x.name && x.n != null)); assert.ok(v.workers.every((w) => looks.workerLook(w, false).word)) } else assert.equal(looks.noShift(v), 'No Night Shift is running.') }
  for (const s of ['waiting', 'empty', 'kept', 'some', 'aside', 'undone']) assert.ok(looks.nightWord(s), s); assert.equal(looks.meterLook({ p: 76, up: 1, stop: 80 }).near, true); assert.equal(looks.meterLook(null).note, 'not known yet')
})
server.close()
// ---- the real data ----
const top = realpathSync(mkdtempSync(join(tmpdir(), 'phonedata-'))), env = { ...process.env, HERDR_APP_HOME: top, CLAUDE_CONFIG_DIR: join(top, 'claude') }, H = join(top, 'chatdeck-data', 'night-shift'), put = (f, x) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, typeof x === 'string' ? x : JSON.stringify(x)) }
const repo = join(top, 'Bill'), git = (...a) => { const r = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgSign=false', ...a], { cwd: repo, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim() }
mkdirSync(repo); git('init', '-q', '-b', 'main'); put(join(repo, 'a.txt'), 'a'); git('add', '-A'); git('commit', '-q', '-m', 'a'); const first = git('rev-parse', 'HEAD'); git('switch', '-q', '-c', 'night-shift/x'); put(join(repo, 'a.txt'), 'b'); git('commit', '-qam', 'b'); git('switch', '-q', 'main')
let T = Date.parse('2026-12-27T08:00:00Z'); const iso = (x) => new Date(x).toISOString()
/** A shift that ended `ago` hours before T (null: not ended). */
function night(name, ago, more = {}) {
  const home = join(H, 'bill-1'), dir = join(home, 'shifts', name), start0 = T - ((ago ?? 0) + 5) * 3600e3
  put(join(dir, 'shift.json'), { repo, home, start0, end: start0 + 6 * 3600e3, workers: 2, commands: [], night: { name, branch: 'night-shift/x', main: 'main', start: first, tag: 't' }, ...more })
  put(join(dir, 'events.jsonl'), [{ kind: 'checks', when: 'start', results: [] }, { kind: 'assign', id: 'T1', title: 'Round to cents' }, ...(ago == null ? [] : [{ kind: 'end', why: 'the time was up' }])].map((e, i) => JSON.stringify({ at: iso(i === 2 ? T - ago * 3600e3 : start0 + i), ...e })).join('\n') + '\n')
  put(join(home, 'briefings', name + '-morning-briefing.md'), '# Briefing of ' + name); return dir
}
const tree = (d) => readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const f = join(e.parentPath, e.name); return f + ' ' + statSync(f).mtimeMs + ' ' + readFileSync(f, 'base64') }).sort().join('\n')
const fresh = () => phoneData(env, () => T)
await t('the real data: nothing yet, a shift that runs, one that just ended, one that was refused', () => {
  const { use, ...rest } = fresh().data(); assert.deepEqual([use.five, use.week], [null, null]); assert.deepEqual(rest, { now: null, shift: { phase: 'none' }, nights: [] }); assert.equal(looks.noShift(pickShift(fresh().data().shift)), 'No Night Shift is running.')
  const dir = night('n1', null); put(join(H, 'running.json'), { pid: process.pid, project: 'Bill', dir }); let d = fresh().data(); assert.equal(d.shift.phase, 'work'); assert.equal(pickShift(d.shift).workers[0].title, 'Round to cents'); assert.deepEqual(d.nights, [], 'one that runs has no briefing yet')
  put(join(H, 'running.json'), { pid: process.pid, project: 'Bill' }); assert.equal(fresh().data().shift.phase, 'starting'); rmSync(join(H, 'running.json')); rmSync(dir, { recursive: true })
  night('n2', 2); d = fresh().data(); assert.equal(d.shift.phase, 'over'); assert.deepEqual(pickNights(d.nights).map((x) => [x.project, x.name, x.done, x.parked, x.state]), [['Bill', 'n2', 0, 0, 'waiting']])
  put(join(H, 'outcome.json'), { state: 'refused', why: S, at: T - 1000 }); assert.deepEqual(pickShift(fresh().data().shift), { phase: 'refused' }); put(join(H, 'outcome.json'), { state: 'refused', why: S, at: T - 3 * 3600e3 }); assert.equal(fresh().data().shift.phase, 'over'); T += 24 * 3600e3; assert.equal(fresh().data().shift.phase, 'none')
})
await t('a briefing is opened only from the list, and the list is the newest twelve', () => {
  for (let i = 10; i < 24; i++) night('m' + i, i); const p = fresh(), l = p.data().nights; assert.equal(l.length, 12); assert.equal(l[0].name, 'm10'); assert.equal(p.briefing(l[0].id).text, '# Briefing of m10'); assert.equal(new Set(l.map((x) => x.id)).size, 12); assert.ok(!JSON.stringify(l).includes(top))
  for (const x of ['', 'm10', '../x', '0'.repeat(16), undefined]) assert.equal(p.briefing(x), null); assert.equal(fresh().briefing(l[3].id).text, '# Briefing of m13', 'also when it is the first thing asked')
})
await t('looking changes nothing, not even next to a shift that was cut off', () => {
  const dir = night('cut', null), dead = spawnSync(process.execPath, ['-e', '']).pid; put(join(H, 'running.json'), { pid: dead, project: 'Bill', dir }); put(nowFile(env), { at: T, spaces: [], teams: [] })
  const was = tree(top), p = fresh(), d = p.data(); assert.equal(d.shift.phase, 'cut'); assert.match(looks.noShift(pickShift(d.shift)), /cut off/); p.briefing(d.nights[0].id); assert.equal(tree(top), was)
  writeFileSync(nowFile(env), '{"at": 1, "spa'); assert.equal(p.data().now.at, T, 'half a file: the last whole one'); assert.equal(fresh().data().now, null)
})
await t('the odometer counts as Reports does, keeps up, and starts again with the week', async () => {
  const log = join(top, 'claude', 'projects', 'p', 's-1.jsonl'), now = Date.parse('2026-12-28T12:00:00Z'), msg = (id, ago, n, more) => JSON.stringify({ type: 'assistant', cwd: '/x', timestamp: iso(now - ago), message: { id, model: 'claude-sonnet-5-6', usage: { input_tokens: n, output_tokens: 1, cache_read_input_tokens: 10, cache_creation_input_tokens: 5 }, ...more } }) + '\n'
  let clock = now; const u = liveUsage(env, () => clock), add = (x) => writeFileSync(log, readFileSync(log, 'utf8') + x), look = async () => { clock += 20000; await u.look() }
  put(log, msg('a', 9 * 86400e3, 1000) + msg('b', 3 * 86400e3, 100) + msg('c', 1000, 20) + msg('c', 900, 20) + JSON.stringify({ type: 'system', subtype: 'compact_boundary', timestamp: iso(now) }) + '\n'); put(join(dirname(log), 's-1', 'subagents', 'agent-x.jsonl'), msg('h', 500, 1)); const { utimesSync } = await import('node:fs'); utimesSync(log, new Date(now), new Date(now)); utimesSync(join(dirname(log), 's-1', 'subagents', 'agent-x.jsonl'), new Date(now), new Date(now))
  assert.equal(u.since(0), null, 'not known before the first look'); await look(); assert.equal(u.since(now - WEEK), 116 + 36 + 17, 'a message on two lines counts once, a helper counts too'); assert.equal(u.since(now - 86400e3), 36 + 17); assert.equal(u.compactions('s-1'), 1); assert.equal(u.compactions('other'), null)
  const half = msg('d', 0, 4); add(half.slice(0, 50)); await look(); assert.equal(u.since(now - WEEK), 169, 'half a line waits'); add(half.slice(50)); await look(); assert.equal(u.since(now - WEEK), 189); clock -= 1; add(msg('e', 0, 4)); await u.look(); assert.equal(u.since(now - WEEK), 189, 'not at every look'); await look(); assert.equal(u.since(now - WEEK), 209)
  const { look: report } = await import('../mods/chatdeck/bin/report.mjs'), sessions = join(top, 'chatdeck-data', 'sessions'), resets = now + 2 * 86400e3; put(join(sessions, 'session-s-1.json'), { at: iso(now), rate_limits: { five_hour: { used_percentage: 44.4, resets_at: (now + 3600e3) / 1000 }, seven_day: { used_percentage: 23, resets_at: resets / 1000 } }, context_window: { context_window_size: 1e6, current_usage: { input_tokens: 5, cache_read_input_tokens: 90000 } } })
  const week = (await report(env, now)).weeks.at(-1), all = Object.values(week.projects).reduce((n, p) => n + p.day.tokens + p.night.tokens, 0); assert.equal(week.from, weekEnd(resets, now) - WEEK); assert.equal(u.since(week.from), all)
  put(nowFile(env), { at: now, teams: [{ id: 't', name: 'T', members: [{ name: 'lead', role: 'lead', session: 's-1' }, { name: 'new', session: null }, { name: 'odd', session: '../../x' }] }] }); const d = phoneData(env, () => now, u).data(); assert.deepEqual(pickUse(d.use), { five: { p: 44, resets: now + 3600e3 }, week: { p: 23, resets }, tokens: all })
  assert.deepEqual(pickNow(d.now).teams[0].members.map((m) => [m.name, m.context, m.compacted]), [['lead', { tokens: 90005, window: 1e6 }, 1], ['new', null, null], ['odd', null, null]]); assert.ok(!JSON.stringify(pickNow(d.now)).includes('s-1'), 'no id of a conversation on the page')
  assert.equal(weekEnd(resets, resets + 1), resets + WEEK); assert.equal(new Date(weekEnd(undefined, now)).getDay(), 1); assert.deepEqual(pickUse(null), { five: null, week: null, tokens: null }); assert.ok(!JSON.stringify(pickUse(spy({ five: spy({ p: 1, resets: 2 }), week: S, tokens: S }))).includes(S))
})
await t('the gauges say how much is used and when it starts again', () => {
  const now = new Date(2026, 11, 28, 12, 0).getTime(), H = 3600e3, [five, week] = looks.METERS, use = { five: { p: 44, resets: now + 2.25 * H }, week: { p: 23, resets: new Date(2026, 11, 30, 9, 0).getTime() } }
  assert.deepEqual(gauges.limitNow(five, use, now), { name: '5-hour', p: 44, gone: 55, words: ['resets in', '2 h 15 min'] }); assert.deepEqual(gauges.limitNow(week, use, now).words, ['resets', 'Wed 09:00'])
  for (const x of [null, { five: null }, { five: { p: 90, resets: now - 1 } }]) assert.deepEqual(gauges.limitNow(five, x, now), { name: '5-hour', p: null, gone: null, words: ['not known yet', ''] }, 'not the old figure after a reset')
  assert.equal(gauges.digits(59214880), '059214880'); assert.equal(gauges.digits(1234567890), '1234567890'); const c = looks.DARK; assert.equal(looks.limitColor(c, 74), c.accent); assert.notEqual(looks.limitColor(c, 75), c.accent); assert.equal(looks.limitColor(c, 95), c.blocked); assert.notEqual(looks.contextColor(c, 99), c.blocked, 'red is for an agent that needs you'); assert.equal(looks.fullness({ tokens: 3e5, window: 2e5 }), 100)
})
rmSync(top, { recursive: true, force: true })
const ui = await stubUi(); ui.host.set({ shared: {}, appHome: () => '/a', home: () => '/a' }); const { tailscaleRow, pageRow, covered } = await ui.load('phone.js')
// ---- Tailscale ----
await t('what Tailscale says about itself, and that only a person\'s computer with HTTPS will do', () => {
  const j = { BackendState: 'Running', Self: { DNSName: 'My-PC.tail1.ts.net.', UserID: 7 }, User: { 7: { LoginName: 'me@example.invalid' }, 8: { LoginName: 'other@example.invalid' } }, CertDomains: ['my-pc.tail1.ts.net'] }, st = (x) => readStatus({ json: x }).state
  assert.deepEqual(readStatus({ json: j }), { state: 'ready', name: 'my-pc.tail1.ts.net', owner: 'me@example.invalid', phone: 'none' })
  const phone = (...p) => readStatus({ json: { ...j, Peer: Object.fromEntries(p.map(([UserID, OS, Online], i) => [i, { UserID, OS, Online }])) } }).phone; assert.equal(phone([7, 'iOS', true]), 'here'); assert.equal(phone([7, 'android', false]), 'away'); assert.equal(phone([8, 'iOS', true], [7, 'windows', true]), 'none', 'not someone else\'s, and not a computer')
  assert.equal(st({ ...j, CurrentTailnet: { MagicDNSEnabled: false } }), 'dns'); assert.equal(st({ ...j, CurrentTailnet: { MagicDNSEnabled: true } }), 'ready')
  const place = { name: 'old.ts.net', owner: 'me', port: 8443 }; assert.deepEqual(movedTo(place, { state: 'ready', owner: 'me', name: 'new.ts.net' }), { ...place, name: 'new.ts.net' }); for (const x of [{ state: 'ready', owner: 'me', name: 'old.ts.net' }, { state: 'ready', owner: 'other', name: 'new.ts.net' }, { state: 'stopped' }]) assert.equal(movedTo(place, x), null)
  assert.equal(readStatus({ missing: true, json: null }).state, 'missing'); assert.equal(st(null), 'stopped'); assert.equal(st({ BackendState: 'Stopped' }), 'stopped'); assert.equal(st({ BackendState: 'NeedsLogin' }), 'login')
  assert.equal(st({ ...j, Self: { ...j.Self, Tags: ['tag:x'] } }), 'tagged'); assert.equal(st({ ...j, User: {} }), 'tagged'); assert.equal(st({ ...j, CertDomains: null }), 'https')
})
await t('Tailscale is asked as a command, so a Mac doesn\'t open its window', () => {
  const d = mkdtempSync(join(tmpdir(), 'phonets-')), f = join(d, 'ts.mjs'); writeFileSync(f, '#!' + process.execPath + '\nconsole.log(JSON.stringify({ cli: process.env.TAILSCALE_BE_CLI }))', { mode: 0o755 })
  assert.deepEqual(sharedNow({ ...process.env, CHATDECK_TAILSCALE: f }), { cli: '1' }); rmSync(d, { recursive: true, force: true })
})
await t('it takes a place nobody uses, and never one that is public', () => {
  const mine = { TCP: { 443: { HTTPS: true } } }, inFront = { Foreground: { a: { TCP: { 443: { HTTPS: true } } } } }, open = { TCP: {}, AllowFunnel: { 'my-pc.tail1.ts.net:443': true } }
  assert.equal(freePort({}), 443); assert.equal(freePort(mine), 8443); assert.equal(freePort(inFront), 8443); assert.equal(freePort(open), 8443); assert.equal(freePort({ TCP: { 443: {}, 8443: {}, 10000: {} } }), null); assert.equal(freePort(null), null, 'no answer is not a free place')
  assert.deepEqual(portUse({ Foreground: { a: { AllowFunnel: { 'x:443': true } } } }, 443), { busy: false, public: true }); assert.equal(addressOf('a.ts.net', 443), 'https://a.ts.net/'); assert.equal(addressOf('a.ts.net', 8443), 'https://a.ts.net:8443/'); assert.deepEqual(hostsOf('a.ts.net', 8443), ['a.ts.net:8443'])
  assert.ok(!/['"]funnel['"]|--bg/.test(readFileSync(new URL('../mods/chatdeck/bin/phoneshare.mjs', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '')))
})
await t('the page stops when it is off, public, or Chatdeck is gone', () => {
  const ok = { lock: { why: null }, told: 1000, use: { busy: true, public: false }, now: 5000 }; assert.equal(stopFor(ok), null); assert.equal(stopFor({ ...ok, lock: { why: 'wait' } }), null, 'locked is not off'); assert.equal(stopFor({ ...ok, lock: { why: 'off' } }), 'off')
  assert.equal(stopFor({ ...ok, use: { busy: true, public: true } }), 'public'); assert.equal(stopFor({ ...ok, now: 60000 }), 'closed'); assert.equal(stopFor({ ...ok, use: null }), null)
})
await t('the page starts again when any file it loads has changed', () => {
  const at = new URL('../mods/chatdeck/bin/', import.meta.url), seen = new Set(), go = (f) => { if (seen.has(f)) return; seen.add(f); for (const m of readFileSync(new URL(f, at), 'utf8').matchAll(/from '\.\/([\w.]+)'/g)) go(m[1]) }; go('phonerun.mjs')
  assert.deepEqual([...seen].filter((f) => !FILES.includes(f)), []); for (const [, f] of readFileSync(new URL('phone.mjs', at), 'utf8').matchAll(/\['(\.\.\/phone\/[\w.]+)', /g)) assert.ok(FILES.includes(f), f); for (const f of FILES) assert.ok(statSync(new URL(f, at)).isFile())
})
await t('only the owner\'s account gets in, before the PIN and with it', async () => {
  const lock = phoneLock(memoryStore()); lock.choose('481516'); let asked = 0; const srv = phoneServer({ source: { ...talks, data: () => { asked++; return sample('work').data() }, briefing: () => null }, lock, hosts: () => ['pc'], owner: 'me@example.invalid' }), port = await listen(srv, 0)
  const go = (who, path, body, cookie) => new Promise((ok) => { const q = http.request({ port, host: '127.0.0.1', path, method: body ? 'POST' : 'GET', headers: { host: 'pc', ...(who && { 'tailscale-user-login': who }), ...(body && { 'content-type': 'application/json' }), ...(cookie && { cookie }) } }, (r) => { r.resume(); ok(r) }); q.end(body && JSON.stringify(body)) })
  for (const who of [null, 'other@example.invalid', 'me@example.invalid, other@example.invalid']) for (const [p, b] of [['/'], ['/data'], ['/pin', { pin: '481516' }]]) assert.equal((await go(who, p, b)).statusCode, 403)
  assert.equal(lock.about().wrong, 0); const r = await go('me@example.invalid', '/pin', { pin: '481516' }), set = r.headers['set-cookie'][0]; assert.match(set, /HttpOnly; SameSite=Strict; Max-Age=\d+; Secure$/); const c = set.split(';')[0]
  assert.equal((await go('other@example.invalid', '/data', null, c)).statusCode, 403); assert.equal(asked, 0); assert.equal((await go('me@example.invalid', '/data', null, c)).statusCode, 200); srv.close()
})
// ---- the window ----
await t('the window\'s helper: a PIN that is covered on the way, on, changed and off', () => {
  const home = mkdtempSync(join(tmpdir(), 'phonedesk-')), e = { ...process.env, HERDR_APP_HOME: home }, fake = join(home, 'ts.mjs'); let state = 'Running'
  const say = () => writeFileSync(fake, '#!' + process.execPath + '\nconsole.log(JSON.stringify(process.argv[2] === "status" ? ' + JSON.stringify({ BackendState: state, Self: { DNSName: 'pc.t.ts.net.', UserID: 1 }, User: { 1: { LoginName: 'me@example.invalid' } }, CertDomains: ['pc.t.ts.net'] }) + ' : {}))', { mode: 0o755 }); say(); e.CHATDECK_TAILSCALE = fake
  const give = (word, pin) => { const { pad } = desk('pad', null, e); return desk(word, covered(pin, pad), e) }
  assert.equal(desk('look', null, e).on, false); assert.equal(desk('on', '481516', e).ok, false, 'not without its one-time digits'); assert.match(give('on', '111111').why, /easy/); assert.equal(give('on', '48151').ok, false); assert.equal(desk('look', null, e).on, false)
  assert.equal(give('on', '481516').ok, true); const l = desk('look', null, e); assert.equal(l.on, true); assert.equal(l.url, 'https://pc.t.ts.net/'); assert.equal(l.code.length, 25); assert.ok(!JSON.stringify(l).includes('example.invalid'))
  assert.equal(l.may, 'status'); assert.equal(desk('may', 'control', e).ok, false); assert.equal(desk('may', 'read', e).ok, true); assert.equal(desk('look', null, e).may, 'read'); assert.deepEqual(desk('look', null, e).sent, [])
  const real = () => phoneLock(fileStore(join(home, 'chatdeck-data', 'phone', 'lock.json'))); assert.equal(real().enter('481516').ok, true); const { pad } = desk('pad', null, e); assert.equal(desk('pin', covered('604218', pad), e).ok, true); assert.equal(desk('pin', covered('604218', pad), e).ok, false, 'used once'); assert.equal(real().enter('481516').ok, false); assert.equal(real().enter('604218').ok, true)
  assert.equal(desk('off', null, e).ok, true); assert.equal(desk('look', null, e).on, false); assert.equal(real().enter('604218').why, 'off'); state = 'Stopped'; say(); assert.match(give('on', '481516').why, /Tailscale/)
  for (const f of ['lock.json', 'share.json']) assert.equal(statSync(join(home, 'chatdeck-data', 'phone', f)).mode & 0o77, 0); rmSync(home, { recursive: true, force: true })
})
await t('switching off while a PIN is being checked wins', () => {
  const m = memoryStore(); let n = 0; const lock = phoneLock({ load: () => { const x = m.load(); return ++n === 2 && x ? { ...x, off: true } : x }, save: m.save }); lock.choose('481516'); n = 0; assert.equal(lock.enter('481516').ok, false)
})
await t('the code: its size, its three corners, and what is too long', () => {
  for (const [n, size] of [[17, 21], [32, 25], [53, 29], [78, 33], [106, 37]]) { const q = qr('x'.repeat(n)); assert.equal(q.length, size); for (const [r, c] of [[0, 0], [0, size - 7], [size - 7, 0]]) assert.deepEqual([q[r + 3][c + 3], q[r][c], q[r + 1][c + 1]], [true, true, false]) } assert.equal(qr('x'.repeat(107)), null)
  assert.equal(createHash('sha256').update(JSON.stringify(qr('https://pc.tail1234.ts.net/').map((r) => r.map(Number).join('')))).digest('hex').slice(0, 16), 'c714137f80e36907', 'as read by a separate scanner program')
})
await t('the window says what is wrong and what to do', async () => {
  for (const s of ['missing', 'login', 'stopped', 'tagged', 'dns', 'https', 'unknown']) { const r = tailscaleRow(s); assert.ok(!r.ok && r.note) } assert.equal(tailscaleRow('ready').ok, true)
  const at = (run, state = 'ready', phone = 'here') => pageRow({ run, tailscale: { state, phone } }, 100000); assert.equal(at({ pid: 1, up: true, beat: 99000 }).ok, true); for (const [p, w] of [['away', /Open Tailscale on the phone/], ['none', /same account/]]) { const r = at({ pid: 1, up: true, beat: 99000 }, 'ready', p); assert.ok(!r.ok); assert.match(r.note, w) } assert.ok(!at({ pid: 1, up: true, beat: 1 }).ok, 'an old sign of life is none'); assert.ok(!at({ pid: 1, up: true, beat: 99000 }, 'stopped').ok); assert.match(at({ why: 'public', beat: 1 }).note, /Funnel/); assert.match(at(null).note, /Starting/)
  assert.deepEqual(at({ pid: 1, up: false, beat: 99000, said: 'To enable, visit:\n https://login.tailscale.com/f/serve?node=abc\n' }).link, ['Open Tailscale', 'https://login.tailscale.com/f/serve?node=abc'])
})
await t('Chatdeck counts what the sidebar shows, and no title gets into the file', async () => {
  const { countUp } = await ui.load('phonenow.js')
  const c = (space, status, address) => ({ space, status, address, task: S, title: S }), o = { now: 7, spaces: [{ id: 's1', name: 'Bill', folder: '/bill' }, { id: 's2', name: 'Away', folder: '/far', machine: 'm' }, { id: 's3', name: 'Empty' }], live: [c('s1', 'working', 'a'), c('s1', 'blocked', 'b'), c('s1', 'strange', 'c'), c('s2', 'working', 'd')],
    teams: [{ id: 't1', name: 'Team' }, { id: 't2', name: 'Nobody there' }, { id: 't3', name: 'System', system: true }, { id: 'selftest-1', name: 'x' }], members: [{ team: 't1', status: 'error' }, { team: 't1', status: 'done' }, { team: 't3', status: 'working' }, { team: 'selftest-1', status: 'working' }], hidden: { spaces: { s2: true }, convos: {}, teams: {} } }
  const x = countUp(o); assert.deepEqual(x, { at: 7, spaces: [{ name: 'Bill', id: 's1', counts: { blocked: 1, working: 1, done: 0, idle: 1 } }, { name: 'Empty', id: null, counts: { blocked: 0, working: 0, done: 0, idle: 0 } }], teams: [{ id: 't1', name: 'Team', counts: { blocked: 1, working: 0, done: 1, idle: 0 }, members: [{ parent: null, status: 'blocked', title: null }, { parent: null, status: 'done', title: null }].map((m) => ({ session: null, name: undefined, role: undefined, life: undefined, ...m })), questions: [], ties: [] }], resting: [{ id: 't2', name: 'Nobody there' }], homes: [{ id: 's1', name: 'Bill' }] }); assert.ok(!JSON.stringify(x).includes(S))
  o.live[3].status = 'blocked'; assert.deepEqual(countUp(o).spaces[1], { name: 'Away', id: null, counts: { blocked: 1, working: 0, done: 0, idle: 0 } })
})
await t('a real team gets to the page: names, states, titles and counts, and not a word of what was said', async () => {
  const { tellPhone } = await ui.load('phonenow.js'), root = realpathSync(mkdtempSync(join(tmpdir(), 'phoneteam-'))), at = (f) => join(root, 'chatdeck-data', f), e = (from, to, more) => JSON.stringify({ t: new Date().toISOString(), kind: 'msg', from, to, text: S, ...more })
  put(at('phone/lock.json'), { hash: 'x' }); put(at('phone/share.json'), { owner: 'o' }); put(at('phone/run.json'), { pid: 1, beat: Date.now() }); put(at('teams/t1/team.json'), { id: 't1', name: 'Shop', cwd: '/' + S })
  put(at('teams/t1/log.jsonl'), [e('lead', 'api'), e('api', 'lead'), e('you', 'api'), e('gone', 'api'), e('lead', 'web', { kind: 'note' })].join('\n') + '\n')
  put(at('teams/t1/board.json'), { tasks: [{ id: 'T1', title: 'Round to whole cents', owner: 'api', status: 'doing', brief: S, notes: S }, { id: 'T2', title: 'From you: ' + S, notes: S, owner: 'web', status: 'doing' }, { id: 'T3', title: 'T1 part: ' + S, parent: 'T1', owner: 'aid', status: 'doing' }, { id: 'T4', title: 'Not started ' + S, owner: 'lead', status: 'todo' }] })
  const m = (address, name, status, more) => ({ address, name, status, state: 'live', parent: '@1', labels: { team: 't1', 'chatdeck.name': name, role: 'worker', life: 'worker', 'chatdeck.task': S, ...more } })
  ui.host.set({ home: () => root, appHome: () => root, shared: { 'chatdeck.phoneOn': true }, setShared() {}, spaces: () => [], readTextFile: async (p) => readFileSync(p, 'utf8'), terminals: () => [{ ...m('@1', 'lead', 'idle', { role: 'lead' }), parent: null }, m('@2', 'api', 'working'), m('@3', 'web', 'error'), { ...m('@4', 'aid', 'done', { role: 'helper', life: 'short' }), parent: '@2' }, { ...m('@5', 'over', 'idle'), state: 'ended' }] })
  put(at('teams/t1/questions.json'), [{ id: 'Q1', status: 'open', from: 'lead', q: 'Cents or euros?', style: 'card', why: 'Both work.', details: S, options: ['Cents', 'Euros'], notes: ['Exact'], default: 'Cents' }, { id: 'Q2', status: 'answered', q: S }, { id: 'Q3', status: 'open', from: 'gone', q: 'Which?', multi: true, options: ['A', 'B', 'C'], default: 'A + C' }])
  const real = phoneData({ ...process.env, HERDR_APP_HOME: root, CLAUDE_CONFIG_DIR: join(root, 'claude') }), there = (f) => { try { return JSON.parse(readFileSync(at(f), 'utf8')) } catch { return null } }; assert.equal(real.may(), 'status'); put(at('phone/may.json'), { level: 'everything' }); assert.equal(real.may(), 'status')
  const say = (type, content) => JSON.stringify({ type, timestamp: new Date().toISOString(), uuid: 'u' + content, message: { content: type === 'user' ? content : [{ type: 'text', text: content }] } }) + '\n', log = join(root, 'api.jsonl'); put(log, say('user', 'Begin') + say('assistant', 'On it')); put(at('sessions/@2.json'), { transcript_path: log, session_id: 'talk-2' }); put(at('sessions/session-talk-2.json'), { context_window: { context_window_size: 200000, current_usage: { input_tokens: 50000 } } })
  await tellPhone(); assert.equal(there('phone/talk.json'), null, 'no list of conversations while reading is off'); put(at('phone/may.json'), { level: 'read' }); await tellPhone(); assert.deepEqual(there('phone/talk.json').t1, { api: { path: log } }); assert.equal(real.may(), 'read')
  const got = real.talk('t1', 'api'); assert.deepEqual(pickTalk(got.talk, got.who, got.names).items.map((y) => [y.from, y.text]), [['Instructions', 'Begin'], ['api', 'On it']]); assert.equal(real.talk('t1', 'api', got.talk.size).talk.same, true)
  put(log, readFileSync(log, 'utf8') + say('assistant', 'Done')); assert.equal(real.talk('t1', 'api', got.talk.size).talk.items.length, 3); for (const q of [['t1', 'over'], ['t1', 'nobody'], ['t2', 'api'], ['__proto__', 'api'], ['t1', 'constructor']]) assert.equal(real.talk(...q), null, q.join())
  put(at('phone/talk.json'), { t1: { api: { path: join(root, 'not-yet.jsonl') } } }); assert.deepEqual(pickTalk(real.talk('t1', 'api').talk, { name: 'api' }), { mark: 0, earlier: false, items: [] })
  const both = real.between('t1', 'lead', 'api'); assert.deepEqual(both.items.map((y) => y.from), ['lead', 'api']); assert.deepEqual(real.between('t1', 'api', 'lead', both.size), { same: true }); assert.equal(real.between('t1', 'you', 'api'), null); assert.equal(real.between('../t1', 'lead', 'api'), null)
  put(at('phone/may.json'), { level: 'status' }); await tellPhone(); assert.equal(there('phone/talk.json'), null)
  put(at('phone/may.json'), { level: 'full' }); await tellPhone(); assert.deepEqual(there('phone/talk.json').t1.api, { path: log, addr: '@2', folder: null }); assert.deepEqual(there('phone/talk.json')['~'], {}); assert.deepEqual(real.agent('t1', 'api'), { addr: '@2', folder: null, team: 't1', to: 'api in Shop', worker: true }); assert.equal(real.agent('t1', 'lead').worker, false); for (const q of [['t1', 'over'], ['~', 'x'], ['~', '__proto__'], ['t2', 'api']]) assert.equal(real.agent(...q), null)
  const raw = readFileSync(at('phone/now.json'), 'utf8'); assert.ok(!raw.includes(S), raw); assert.ok(!/@\d/.test(raw))
  const [x] = pickNow(phoneData({ ...process.env, HERDR_APP_HOME: root, CLAUDE_CONFIG_DIR: join(root, 'claude') }).data().now).teams; assert.deepEqual([x.id, x.name, x.counts], ['t1', 'Shop', { blocked: 2, working: 1, done: 1, idle: 0 }]); assert.deepEqual(x.ties, [{ a: 'lead', b: 'api', n: 2, direct: 0, via: 0, recent: 2 }])
  assert.deepEqual(x.members.map((y) => y.context?.tokens ?? null), [null, 50000, null, null])
  assert.deepEqual(x.members.map((y) => [y.name, y.role, y.parent, y.status, y.title]), [['lead', 'lead', null, 'blocked', null], ['api', 'worker', 'lead', 'working', 'Round to whole cents'], ['web', 'worker', 'lead', 'blocked', 'A message from you'], ['aid', 'helper', 'api', 'done', 'Part of: Round to whole cents']])
  assert.deepEqual(x.questions.map((q) => [q.id, q.from, q.q, q.why, q.many, q.more, q.options.map((o) => [o.name, o.note, o.best])]), [['Q1', 'lead', 'Cents or euros?', 'Both work.', false, true, [['Cents', 'Exact', true], ['Euros', null, false]]], ['Q3', 'gone', 'Which?', null, true, false, [['A', null, true], ['B', null, false], ['C', null, true]]]])
  rmSync(root, { recursive: true })
})
await t('a title never carries a message, code or a file name', () => {
  const T = [{ id: 'T9', title: 'Fix the total' }, { id: 'T1', title: 'From you: ' + S }], is = (x, y) => assert.equal(shownTitle({ title: x }, T), y, x)
  is('From lead: ' + S, 'A message from lead'); is('T9 part: ' + S, 'Part of: Fix the total'); is('T1 part: ' + S, 'Part of: A message from you'); is('T8 part: ' + S, 'Part of another task'); is('Fix src/pay/card.js and .env', 'Fix a file and a file'); is('Run `rm -rf x` again', 'Run some code again')
  for (const x of ['C:\\Users\\me\\app', '/home/me/app', '~/notes/x', 'README.md']) is('Open ' + x, 'Open a file'); for (const x of ['Show and/or 1/2 of the total', 'Upgrade to Node.js 22, v1.2', 'Say this. Then that']) is(x, x); assert.equal(shownTitle(null), null)
})
console.log('test-phone: ' + n + ' passed')
