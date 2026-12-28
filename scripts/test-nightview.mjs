// Night View (specs/night-view.md): what it shows (bin/nightview.mjs) and how it draws it (lib/nightview.js).
import './lib-testenv.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { stubUi } from './lib-stubui.mjs'
import { stepWords, stepKeeper, seats, look, meters } from '../mods/chatdeck/bin/nightview.mjs'
import { readJson } from '../mods/chatdeck/bin/store.mjs'
import { shift } from '../mods/chatdeck/bin/nightshift.mjs'
import { makeSample } from '../mods/chatdeck/bin/nightsample.mjs'
import { desk } from '../mods/chatdeck/bin/nightdesk.mjs'
let n = 0; const t = async (name, f) => { try { await f(); n++ } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const root = mkdtempSync(join(tmpdir(), 'nightview-')), S = { commands: ['npm test', 'npm run lint'], scratch: 'C:\\n\\notes', workers: 2, dir: '/d', end: 1e12 }
const ev = (kind, id, more = {}, at = 0) => ({ at: new Date(at).toISOString(), kind, id, title: 'Task ' + id, ...more })

await t('steps in plain words, without code or file names', () => {
  const b = (command) => stepWords('Bash', { command }, S)
  assert.equal(b('npm test -- --run'), 'Running the tests'); assert.equal(b('npm run lint'), 'Running a check'); assert.equal(b('git add -A && git commit -m "secret name"'), 'Saving its work'); assert.equal(b('git diff'), 'Looking at the changes'); assert.equal(b('ls src'), 'Looking around the project')
  assert.equal(b('node "/x/nightlead.mjs" assign "/n/assign.json"'), 'Handing out a task'); assert.equal(b('node "/x/nightlead.mjs" report "/n/r.json"'), 'Reporting to the Lead')
  assert.equal(stepWords('Edit', { file_path: '/p/src/private.js' }, S), 'Editing a file'); assert.equal(stepWords('Write', { file_path: 'c:/n/notes/a.json' }, S), 'Writing notes'); assert.equal(stepWords('Grep'), 'Reading the project'); assert.equal(stepWords('WebFetch'), 'Reading on the internet'); assert.equal(stepWords('New'), 'Working')
})
await t('the step of each running agent is kept, and goes when it ends', () => {
  const k = stepKeeper(root), now = () => readJson(join(root, 'now.json')), use = (name, input) => ({ type: 'assistant', message: { content: [{ type: 'text', text: 'x' }, { type: 'tool_use', name, input }] } })
  k.begin('T1'); assert.deepEqual(now(), { T1: 'Thinking' }); k.hear('T1', S)(use('Read', {})); k.hear('T1', S)({ type: 'user' }); k.hear('T1', S)({ type: 'assistant', message: {} }); assert.deepEqual(now(), { T1: 'Reading the project' }); k.end('T1'); assert.deepEqual(now(), {})
  const bad = stepKeeper(join(root, 'nowhere')); bad.begin('T1') // trouble writing it never reaches the shift
})
await t('a worker keeps its place, and the next task takes the free one', () => {
  const e = [ev('assign', 'T1', {}, 1), ev('assign', 'T2', {}, 2), ev('park', 'T3', {}, 3), ev('report', 'T1', {}, 4), ev('accept', 'T1', {}, 5), ev('assign', 'T4', {}, 6), ev('sendback', 'T2', {}, 7)]
  assert.deepEqual(seats(e, 2), [{ task: 'T4', passes: 4, last: 6 }, { task: 'T2', passes: 2, last: 7 }]); assert.deepEqual(seats([], 1), [{ task: null, passes: 0, last: 0 }])
})
await t('the picture from the records', () => {
  const e = [ev('checks', undefined, { when: 'start', results: [] }), ev('assign', 'T1'), ev('assign', 'T2'), ev('park', 'T3', { why: 'x' }), ev('report', 'T1', { report: {} })]
  const v = look(S, e, { lead: 'Testing finished work', T2: 'Editing a file' }, 41.6); assert.deepEqual([v.phase, v.done, v.working, v.parked, v.week], ['work', 0, 2, 1, 42]); assert.deepEqual(v.workers.map((w) => [w.state, w.step]), [['review', 'Waiting for the lead'], ['working', 'Editing a file']]); assert.deepEqual(v.ticker.map((x) => x.kind), ['now', 'now', 'parked'])
  const o = look(S, [...e, ev('end', undefined, { why: 'you stopped it' })], { lead: 'x' }); assert.equal(o.phase, 'over'); assert.equal(o.lead.busy, false); assert.equal(o.workers[0].title, null); assert.equal(look(S, []).phase, 'starting')
})
await t('the meters: how full, how much more since the start, and where the shift stops', () => {
  const s = { cap: { week: 15, five: 25 } }; assert.deepEqual(meters(s, { p: 48, used: 8, five: { p: 30.4, used: 10.2 } }), { five: { p: 30, up: 10, stop: 45 }, week: { p: 48, up: 8, stop: 55 } }); assert.deepEqual(meters({ ...s, after: true }, { five: { p: 30, used: 10 } }, 41), { five: { p: 30, up: 10, stop: 25 }, week: { p: 41, up: null, stop: null } })
  assert.equal(meters({ cap: { week: 15, five: null } }, { p: 1, used: 0, five: { p: 90, used: 0 } }).five.stop, null); assert.equal(meters(s, { five: { p: 95, used: 0 } }).five.stop, 100); assert.deepEqual(meters({}, null), { five: null, week: null })
})
await t('a whole shift, asked for the way the window does', async () => {
  const p = makeSample(join(root, 'bill')); let live = null
  assert.equal((await desk('view')).phase, 'none')
  const going = shift({ project: p, minutes: 20, allow: ['npm test'], claude: [process.execPath, fileURLToPath(new URL('./lib-nightclaude.mjs', import.meta.url)), 'full'], say() {} }); let over = false; going.finally(() => { over = true }).catch(() => {})
  while (!over) { const v = await desk('view'); if (v.working) live = v; await new Promise((r) => setTimeout(r, 100)) }
  const r = await going; assert.ok(live && live.workers.some((w) => w.title)); assert.equal(live.workers[0].model, 'sonnet'); assert.ok(existsSync(join(r.dir, 'now.json'))); const v = await desk('view', { dir: r.dir }); assert.equal(v.phase, 'over'); assert.equal(v.done, 2); await assert.rejects(desk('view', { dir: root }), /isn't a Night Shift/)
})

// ---- the window ----
const ui = await stubUi(), { NightView, shade, drift, places, scale, tick, MIN, asleep, sleepAfter } = await ui.load('nightview.js'), { pollNight } = await ui.load('night.js')
await t('the slider never hides everything', () => { const a = (v) => parseInt(shade(v).slice(7), 16); assert.equal(a(100), 0); assert.ok(a(MIN) < 200 && a(MIN) > 180); assert.equal(a(1), a(MIN)); assert.equal(shade(undefined), '#00000000'); for (let i = 0; i < 9; i++) assert.ok(drift(i * 120000).every((x) => Math.abs(x) <= 12)) })
await t('one to four workers fit, clear of each other and of the Lead, on small and big windows', () => {
  for (const [W, H] of [[900, 600], [1280, 820], [1920, 1080], [2560, 1300], [3840, 2100]]) for (const m of [1, 2, 3, 4]) {
    const k = scale(W, H), h = H - 168 * k, p = places(m, W, h, k), where = [W, H, m].join('x'); assert.equal(p.at.length, m)
    const boxes = p.at.map(([x, y]) => [x - p.box.w / 2, y - p.box.h / 2, x + p.box.w / 2, y + p.box.h / 2]); for (const b of boxes) assert.ok(b[0] >= 0 && b[1] >= 0 && b[2] <= W && b[3] <= h, where + ' outside')
    const lead = [p.cx - p.L / 2, p.cy - p.L / 2, p.cx + p.L / 2, p.cy + p.L / 2], hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]; boxes.forEach((b, i) => { assert.ok(!hit(b, lead), where + ' on the Lead'); boxes.slice(i + 1).forEach((c) => assert.ok(!hit(b, c), where + ' on another')) })
  }
})
await t('the map has one set of parts, used by Coordination and Night View', async () => {
  const lib = new URL('../mods/chatdeck/lib/', import.meta.url); for (const f of readdirSync(lib)) if (f.endsWith('.js') && f !== 'map.js') assert.ok(!/PathBuilder|Math\.(cos|sin|atan2)/.test(readFileSync(new URL(f, lib), 'utf8')), f + ' draws lines of its own')
  const { boxAt, clearSpot, hits } = await ui.load('map.js'), a = [0, 0], b = [400, 0], node = boxAt([200, 0], 40, 20); assert.equal(clearSpot(a, b, null, '3', []).x, 188); assert.ok(!hits(clearSpot(a, b, null, '3', [node]), node, 0)); assert.ok(clearSpot(a, b, null, '3', [boxAt([200, 0], 400, 40)]), 'a spot even when none is clear')
})
await t('the ticker goes round', () => { assert.equal(tick([], 0), null); assert.deepEqual([0, 6000, 12000].map((x) => tick(['a', 'b'], x)), ['a', 'b', 'a']) })
const sent = []; ui.host.set({ shared: { 'chatdeck.nightViewAt': 0 }, setShared() {}, settings: {}, appHome: () => '/a', openOverlay: (o) => { sent.push(o.props); return 'o' }, closeOverlay: () => { sent.push('closed') } })
globalThis.window = { paint_path: () => 'path' }
const v0 = look(S, [ev('checks', undefined, { when: 'start', results: [] }), ev('assign', 'T1'), ev('report', 'T1', { report: {} }), ev('accept', 'T1', { done: 'x' }), ev('assign', 'T2')], { T2: 'Running the tests' }, 12, { p: 12, used: 2, five: { p: 40, used: 5 } })
const see = (v, o = {}) => { const tree = Object.assign(Object.create(NightView.prototype), { p: { overlay: 'o' }, v, size: { width: 1280, height: 820 }, shown: false, moved: 0, dim: { value: () => 70 } }, o).render(), x = ui.texts(tree); return { tree, text: x.out.join('\n'), on: (id) => Boolean(ui.find(tree, id)) } }
await t('what is on screen, and that only the mouse brings up the controls', () => {
  const a = see(v0); assert.match(a.text, /worker 1[\s\S]*Task T2[\s\S]*Running the tests/); assert.match(a.text, /5-hour limit\n40%\nup 5% since the start\nWeekly limit\n12%/); assert.match(see({ ...v0, meters: null }).text, /not known yet/); assert.ok(!a.on('nv-controls')); const b = see(v0, { shown: true }); assert.ok(b.on('nv-dim') && b.on('nv-close') && !b.on('nv-brief')); assert.ok(!/\bStop\b/.test(b.text))
  for (const v of [null, { phase: 'starting' }, { phase: 'none' }]) see(v); assert.match(see({ phase: 'none', outcome: { why: 'Nope.' } }).text, /didn't start: Nope/)
})
await t('the screen goes black by itself, and a real move of the mouse brings it back', () => {
  assert.deepEqual([sleepAfter(undefined), sleepAfter(5), sleepAfter(0), sleepAfter(999)], [2, 5, 2, 2]); assert.ok(!asleep(0, 2, 119999) && asleep(0, 2, 120000) && !asleep(0, 5, 120000))
  for (const x of [v0, { ...v0, phase: 'over' }, null]) { const b = see(x, { black: true, shown: true }); assert.equal(b.text, ''); assert.ok(!b.on('nv-controls') && !b.on('nv-stats') && !b.on('nv-lead')) }
  const n = Object.assign(Object.create(NightView.prototype), { black: true, shown: false, moved: 0, at: { x: 10, y: 10 } }); let drawn = 0; const cx = { notify() { drawn++ } }
  n.move({ x: 11, y: 11 }, cx); assert.ok(n.black && !drawn && n.moved === 0); n.move({ x: 30, y: 10 }, cx); assert.ok(!n.black && n.shown && drawn === 1 && Date.now() - n.moved < 1000)
  const c = see(v0, { shown: true }); assert.match(c.text, /Black after\n1\n2\n5\n10\nmin/); assert.ok(c.on('nv-sleep-5'))
})
await t('the end: said quietly, with Open briefing', () => {
  const o = { ...v0, phase: 'over', why: 'the time was up', dir: '/d' }, a = see(o); assert.match(a.text, /Shift finished: 1 done, 0 parked/); assert.ok(a.on('nv-brief') && a.on('nv-close')); assert.match(see({ ...o, broke: true }).text, /broke off early/)
  ui.calls(ui.find(a.tree, 'nv-brief'), 'on_click')[0][0]({}, { stop_propagation() {} }); assert.deepEqual(sent.at(-1), { part: 'night', dir: '/d' }); assert.ok(sent.includes('closed'))
})
await t('the briefing stays closed while Night View is open, and opens by itself otherwise', async () => {
  const st = { running: null, nights: [], outcome: { state: 'done', at: 5, dir: '/d' } }, open = async (at) => { sent.length = 0; ui.host.set({ shared: { 'chatdeck.nightViewAt': at }, setShared() {}, checking: false, appHome: () => '/a', readTextFile: async () => '{}', openOverlay: (o) => { sent.push(o.props); return 'o' }, closeOverlay() {}, exec: async () => ({ stdout: JSON.stringify(st) }) }); await pollNight(true); return sent.length }
  assert.equal(await open(Date.now()), 0); assert.equal(await open(0), 1)
})
rmSync(root, { recursive: true, force: true }); console.log('test-nightview: ' + n + ' passed')
