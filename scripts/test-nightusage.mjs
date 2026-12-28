// Night Shift's 15% limit: the weekly use is measured while the shift runs, from what Claude Code tells at the start of each run. With a stand-in for Claude Code.
import { TEST_APP_HOME } from './lib-testenv.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, utimesSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { shift } from '../mods/chatdeck/bin/nightshift.mjs'
import * as nightstate from '../mods/chatdeck/bin/nightstate.mjs'
import { readJson } from '../mods/chatdeck/bin/store.mjs'
const state = { ...nightstate, readJson }
import { viewOf } from '../mods/chatdeck/bin/nightview.mjs'
import { makeSample } from '../mods/chatdeck/bin/nightsample.mjs'
let n = 0; const t = async (name, f) => { try { await f(); n++ } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const root = mkdtempSync(join(tmpdir(), 'nightusage-')), fake = fileURLToPath(new URL('./lib-nightclaude.mjs', import.meta.url)), sessions = join(TEST_APP_HOME, 'chatdeck-data', 'sessions'), days = (d) => Math.floor(Date.now() / 1000) + d * 86400
let made = 0; const go = (how, more = {}) => shift({ project: makeSample(join(root, 'p' + ++made)), minutes: 20, workers: 1, allow: ['npm test'], claude: [process.execPath, fake, how], say: () => {}, ...more })
/** What the status bar last wrote: this much of the week used, so many hours ago. */
const bar = (percent, hoursOld, resets = days(3)) => { const f = join(sessions, 'bar.json'), at = new Date(Date.now() - hoursOld * 3600000); mkdirSync(sessions, { recursive: true }); writeFileSync(f, JSON.stringify({ at: at.toISOString(), rate_limits: { seven_day: { used_percentage: percent, resets_at: resets } } })); utimesSync(f, at, at) }
const stops = async (x) => { assert.match(x.why, /^usage went up by 15% of your weekly limit/); assert.doesNotMatch(readFileSync(x.docs.briefing, 'utf8'), /wasn't watched/); const u = state.readJson(join(x.dir, 'usage.json')); assert.equal(u.from, 40); assert.ok(u.used >= 15 && u.used < 25, JSON.stringify(u)); assert.equal(viewOf(x.dir).week, 56) }

await t('the reading goes stale just after clock-in: the agents\' own use still ends the shift', async () => { bar(40, 5.999); await stops(await go('week')) })
await t('it was stale before clock-in, as at night', async () => { bar(40, 7); await stops(await go('week')) })
await t('a fresh reading that never moves doesn\'t hide the agents\' use', async () => { bar(40, 0); await stops(await go('week')) })
await t('no reading from Claude Code: the shift runs and warns, in the window and in the briefing', async () => {
  bar(40, 0); let early = null; const x = await go('noweek', { begun: (dir) => { early = state.readJson(join(dir, 'shift.json')).warnings } })
  assert.match(early.join(' '), /15% limit wasn't watched/); assert.match(readFileSync(x.docs.briefing, 'utf8'), /15% limit wasn't watched/); assert.ok(!existsSync(join(x.dir, 'usage.json')))
})
await t('an agent tells it later: the warning goes away', async () => { const x = await go('lateweek'); assert.doesNotMatch(readFileSync(x.docs.briefing, 'utf8'), /wasn't watched/); assert.ok(existsSync(join(x.dir, 'usage.json'))) })
await t('both limits are kept for Night View\'s meters', async () => { const x = await go('five', { five: 20 }), m = viewOf(x.dir).meters; assert.ok(m.five.up >= 20 && m.five.stop - m.five.p <= 0, JSON.stringify(m)); assert.ok(m.week) })
await t('a profile\'s own limits: a smaller share of the week, and a share of the 5-hour limit', async () => {
  let x = await go('week', { week: 5 }); assert.match(x.why, /^usage went up by 5% of your weekly limit/)
  x = await go('five', { five: 20 }); assert.match(x.why, /^usage went up by 20% of your 5-hour limit/); x = await go('five'); assert.doesNotMatch(x.why, /usage/)
  x = await go('noweek', { five: 20 }); assert.match(readFileSync(x.docs.briefing, 'utf8'), /5-hour usage, so the 20% limit wasn't watched/)
  await assert.rejects(go('week', { week: 80 }), /1 to 50%/); await assert.rejects(go('week', { five: 5 }), /10 to 100%/)
})
await t('nearly used up, which only Claude Code\'s own first answer shows', () => assert.rejects(go('nearlyfull'), /nearly used up \(96%\)/))
await t('counting: old figures don\'t lower it, and a new week goes on counting', () => {
  const w = state.limitWatch(), a = days(1), b = days(8), used = (p, resets) => { w.hear({ p, resets }); return w.now().used }
  assert.equal(w.now(), null); assert.equal(used(90, a), 0); assert.equal(used(96, a), 6); assert.equal(used(80, a), 6); assert.equal(used(97, a + 30), 7)
  assert.equal(used(3, b), 10); assert.equal(used(99, a), 10); assert.equal(used(8, b), 15); w.hear(null); assert.equal(w.now().used, 15)
})
await t('what Claude Code tells, in its new and its old form', () => {
  const f = (i) => state.useOf('seven_day', i); assert.deepEqual(f({ rateLimitType: 'five_hour', utilization: 0.9, unifiedWindows: { seven_day: { utilization: 0.33, resetsAt: 7 } } }), { p: 33, resets: 7 }); assert.equal(f({ unifiedWindows: { seven_day: { utilization: 1.02 } } }).p, 102)
  assert.deepEqual(f({ rateLimitType: 'seven_day', utilization: 0.8, resetsAt: 7 }), { p: 80, resets: 7 }); assert.equal(f({ rateLimitType: 'five_hour', utilization: 0.8 }), null); assert.equal(f({}), null)
})
await t('a status bar reading from before the weekly reset says nothing about now', () => { bar(96, 1, days(-0.01)); assert.equal(state.limitsNow().week, null); bar(41, 1); assert.equal(state.limitsNow().week.p, 41) })
await t('an old reading holds until its reset: use only goes up', async () => { bar(96, 20); assert.equal(state.limitsNow().week.p, 96); await assert.rejects(go('week'), (e) => e.how === 'limit' && /nearly used up \(96%\)/.test(e.message)); bar(40, 0) })
await t('why a shift ended is kept apart from its words', async () => { const x = await go('week'); assert.equal(state.standing(state.events(x.dir)).ended.how, 'limit'); assert.equal(viewOf(x.dir).broke, false) })
rmSync(root, { recursive: true, force: true }); console.log('test-nightusage: ' + n + ' passed')
