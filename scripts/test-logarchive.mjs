#!/usr/bin/env node
// Log archiving (bin/logarchive.mjs): old entries move to log-archive-<yyyymm>.jsonl; the latest start/resume/stop per member and the highest task
// number stay in log.jsonl; appends during a trim are never lost (shared lock, tested with concurrent writer processes); stats, digest --since and
// log --all still see entries that were archived (they read the archive months when the window reaches back past the trim).
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn, spawnSync } from 'node:child_process'
for (const k of Object.keys(process.env)) if (/^(CHATDECK|HC|HERDR)_/.test(k)) delete process.env[k]
const home = realpathSync(mkdtempSync(join(tmpdir(), 'logarch-'))), app = join(home, '.config', 'herdr-app'), dir = join(app, 'chatdeck-data', 'teams', 'tt')
;(await import('./lib-fakeherdr.mjs')).useFakeHc(join(home, 'fake')); process.env.HERDR_APP_HOME = app; process.env.CHATDECK_NO_WATCHDOG = '1'; mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, 'team.json'), JSON.stringify({ id: 'tt', name: 'tt', goal: 'g', cwd: home, started: '2026-01-01T00:00:00Z' }))
const kit = await import('../mods/chatdeck/bin/teamkit.mjs'), la = await import('../mods/chatdeck/bin/logarchive.mjs'), stats = await import('../mods/chatdeck/bin/stats.mjs')
const BIN = join(process.cwd(), 'mods', 'chatdeck', 'bin')
const NOW = Date.parse('2026-12-14T12:00:00Z'), day = (n) => new Date(NOW - n * 86400000).toISOString()
// A conversation whose start is long gone from the log: its transcript must still be found by stats through the archive.
mkdirSync(join(app, 'chatdeck-data', 'sessions'), { recursive: true }); writeFileSync(join(home, 'old.jsonl'), ''); writeFileSync(join(app, 'chatdeck-data', 'sessions', 't0.json'), JSON.stringify({ transcript_path: join(home, 'old.jsonl') }))
const E = []
E.push({ t: day(200), kind: 'start', from: 'lead', to: 'ancient', role: 'implementer', address: 't0' }); E.push({ t: day(199), kind: 'start', from: 'lead', to: 'ancient', role: 'implementer', address: 't0b' })
E.push({ t: day(198), kind: 'start', from: 'lead', to: 'ancient', role: 'implementer', address: 't0c' })   // three starts: the first falls out of the pinned two
E.push({ t: day(200), kind: 'start', from: 'lead', to: 'old', role: 'implementer', address: 't1' })
E.push({ t: day(199), kind: 'start', from: 'lead', to: 'gone', role: 'implementer', address: 't2' }); E.push({ t: day(198), kind: 'stop', from: 'lead', to: 'gone' })
E.push({ t: day(197), kind: 'task', from: 'a', to: 'b', text: 'T88 taken', task: 'T88' })
for (let i = 0; i < 300; i++) E.push({ t: day(190 - i / 10), kind: 'msg', from: 'a', to: 'b', text: 'old chatter ' + i })   // days 190..160
E.push({ t: day(5), kind: 'msg', from: 'a', to: 'b', text: 'recent' })
writeFileSync(join(dir, 'log.jsonl'), E.map((e) => JSON.stringify(e)).join('\n') + '\n')
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const team = (...a) => spawnSync('node', [join(BIN, 'team.mjs'), ...a, '--team', 'tt'], { encoding: 'utf8', env: { ...process.env, HC_TERMINAL_ID: '' }, cwd: home })

await t('a small log is left alone and not read (size gate)', () => { assert.equal(kit.archiveLog('tt', { nowMs: NOW, keep: 10 }).skipped, 'small'); assert.equal(kit.readLog('tt').length, E.length) })
const r = kit.archiveLog('tt', { nowMs: NOW, keep: 10, force: true })
await t('old entries move to the monthly archive, the rest stays', () => {
  assert.ok(r.moved >= 290, JSON.stringify(r)); const log = kit.readLog('tt')
  assert.equal(log.length, E.length - r.moved); assert.ok(log.some((e) => e.text === 'recent'))
  const arch = la.archiveFiles(dir); assert.ok(arch.length >= 1, 'archive files: ' + arch)
  assert.equal(arch.reduce((n, f) => n + readFileSync(join(dir, f), 'utf8').trim().split('\n').length, 0), r.moved)
})
await t('the latest start and stop per member, and the highest task number, are still in the log', () => {
  const log = kit.readLog('tt')
  assert.ok(log.some((e) => e.kind === 'start' && e.to === 'old' && e.address === 't1'), 'old member start')
  assert.ok(log.some((e) => e.kind === 'stop' && e.to === 'gone') && log.some((e) => e.kind === 'start' && e.to === 'gone'), 'stopped member')
  assert.equal(kit.highestTaskNumber('tt'), 88)
  const order = log.map((e) => e.kind + ':' + e.to); assert.ok(order.indexOf('start:gone') < order.indexOf('stop:gone'), 'order kept')
})
await t('readers of history see archived entries: readLogSince, log --all, digest --since', () => {
  assert.equal(la.readLogSince(dir, day(1)).length, kit.readLog('tt').length, 'a recent window does not read the archive')
  const all = la.readLogAll(dir); assert.equal(all.length, E.length, 'every entry once'); assert.ok(all.every((e, i) => i === 0 || all[i - 1].t <= e.t), 'in time order')
  const week = la.readLogSince(dir, day(185)).filter((e) => e.t < day(178)); assert.ok(week.length > 50 && week.every((e) => e.text?.startsWith('old chatter') || e.kind), 'an archived week')
  assert.equal(JSON.parse(team('log', '--all', '--json').stdout).length, E.length); assert.ok(JSON.parse(team('log', '--json').stdout).length < E.length)
  const d = team('digest', '--since', day(185)); assert.equal(d.status, 0, d.stderr)
})
await t('stats finds the conversation of a member whose start was archived', () => {
  const c = stats.conversationsOf('tt'); assert.ok(c.convs.some((x) => x.member === 'ancient' && x.path.endsWith('old.jsonl')), JSON.stringify(c.convs)); assert.ok(c.entries.length === E.length)
})
await t('appends racing a trim all land: concurrent writer processes while the log is trimmed repeatedly', async () => {
  const W = 4, N = 150, kitUrl = new URL('../mods/chatdeck/bin/logarchive.mjs', import.meta.url).href
  const code = `import(${JSON.stringify(kitUrl)}).then(({appendLogLine})=>{for(let i=0;i<${N};i++)appendLogLine(${JSON.stringify(dir)},{t:new Date().toISOString(),kind:'msg',from:'w'+process.argv[1],to:'b',text:'race '+i})})`
  const ps = Array.from({ length: W }, (_, w) => new Promise((res) => spawn('node', ['-e', code, String(w)], { stdio: 'ignore' }).on('exit', res)))
  let trims = 0, alive = true; Promise.all(ps).then(() => { alive = false })
  while (alive) { la.archiveLog(dir, { force: true, keep: 5, days: 0, nowMs: Date.now() + 1000 }); trims++; await new Promise((r2) => setTimeout(r2, 2)) }
  await Promise.all(ps); la.archiveLog(dir, { force: true, keep: 5, days: 0, nowMs: Date.now() + 1000 })
  const got = la.readLogAll(dir).filter((e) => e.text?.startsWith('race ')), per = {}; for (const e of got) per[e.from] = (per[e.from] || 0) + 1
  assert.ok(trims > 3, 'trimmed ' + trims + ' times'); assert.deepEqual(per, { w0: N, w1: N, w2: N, w3: N }, 'no line lost or duplicated')
  assert.ok(!existsSync(join(dir, 'log.lock')), 'lock released')
})
console.log('log archive: ' + passed + ' tests passed')
