// Profiles for a Night Shift (bin/profiles.mjs, bin/nightdesk.mjs, lib/nightprofiles.js): the rules, keeping them, what a shift gets, and the page.
import { clockIn } from './lib-testenv.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, existsSync, rmSync, mkdirSync } from 'node:fs'
import { join, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { stubUi } from './lib-stubui.mjs'
import { makeSample } from '../mods/chatdeck/bin/nightsample.mjs'
import { desk } from '../mods/chatdeck/bin/nightdesk.mjs'
import { projectHome, nightHome } from '../mods/chatdeck/bin/nightstate.mjs'
import { readJson, writeJson } from '../mods/chatdeck/bin/store.mjs'
import { duration } from '../mods/chatdeck/bin/looks.mjs'
import { FIRST_PROFILES, minutesOf, percentOf, profileTrouble, profileLine, freeName } from '../mods/chatdeck/bin/profiles.mjs'
const END = clockIn(8)
let n = 0; const t = async (name, f) => { try { await f(); n++ } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const root = mkdtempSync(join(tmpdir(), 'nightprofiles-')), file = join(nightHome(), 'profiles.json'), P = FIRST_PROFILES[0], names = async () => (await desk('profiles')).profiles.map((p) => p.name).join()
await t('reading a time and a percent', () => {
  for (const [x, m] of [['3', 180], ['1.5', 90], ['1,5 h', 90], ['3 h', 180], ['45 min', 45], ['1 h 30 min', 90], ['2 hours', 120], ['', null], ['soon', null], ['-1', null]]) assert.equal(minutesOf(x), m, x)
  for (const m of [10, 45, 60, 90, 480]) assert.equal(minutesOf(duration(m)), m); assert.equal(percentOf('15 %'), 15); assert.equal(percentOf(' '), null); assert.ok(Number.isNaN(percentOf('lots'))); assert.ok(Number.isNaN(percentOf('-5')))
})
await t('what is refused, and that the first three are fine', () => {
  for (const p of FIRST_PROFILES) assert.equal(profileTrouble(p, FIRST_PROFILES), null)
  for (const [k, v, re] of [['name', ' ', /a name/], ['name', 'x'.repeat(41), /too long/], ['workers', 5, /1 to 4/], ['minutes', 9, /10 minutes/], ['minutes', 481, /8 hours/], ['minutes', null, /longest/], ['week', 0, /1 to 50/], ['week', 51, /1 to 50/], ['week', null, /1 to 50/], ['week', NaN, /1 to 50/], ['five', 9, /10 to 100/], ['five', NaN, /10 to 100/], ['speakUp', 95, /50 to 90/]]) assert.match(profileTrouble({ ...P, [k]: v }, []), re, k)
  assert.match(profileTrouble({ ...P, id: 'x', name: 'LIGHT' }, FIRST_PROFILES), /already/); assert.equal(freeName('Light', FIRST_PROFILES), 'Light 2'); assert.equal(profileLine(FIRST_PROFILES[2]), '1 worker · up to 1 h · 5% of the weekly limit · 25% of the 5-hour limit')
})
await t('add, change and delete; one always stays', async () => {
  assert.equal(await names(), 'Overnight,After reset,Light'); let r = await desk('profile-save', { profile: { ...P, id: '', name: ' Docs only ', notes: 'Only documentation.' } }); assert.ok(r.ok, r.why); assert.equal(r.profile.name, 'Docs only'); const id = r.profile.id
  assert.match((await desk('profile-save', { profile: { ...P, id: '', name: 'docs ONLY' } })).why, /already/); r = await desk('profile-save', { profile: { ...r.profile, workers: 4 } }); assert.equal(r.profiles.find((p) => p.id === id).workers, 4); assert.equal(await names(), 'Overnight,After reset,Light,Docs only')
  assert.match((await desk('profile-save', { profile: { ...P, id: 'gone', name: 'x' } })).why, /any more/); assert.match((await desk('profile-delete', { id: 'gone' })).why, /any more/)
  for (const p of ['overnight', 'after-reset', 'light']) assert.ok((await desk('profile-delete', { id: p })).ok); assert.match((await desk('profile-delete', { id })).why, /has to stay/); assert.equal(await names(), 'Docs only')
})
await t('a damaged file: the first three again, and what was there is kept', async () => {
  writeFileSync(file, '{ "profiles": [ oops'); assert.equal(await names(), 'Overnight,After reset,Light'); assert.ok((await desk('profile-delete', { id: 'light' })).ok); assert.ok(existsSync(file + '.damaged')); assert.equal(await names(), 'Overnight,After reset')
  writeJson(file, { profiles: [{ ...P, week: 100 }, { ...P, id: 'b', name: 'Good' }, null, 7] }); assert.equal(await names(), 'Good'); rmSync(file)
})
await t('a project from before profiles keeps its own choices, once', async () => {
  const d = makeSample(join(root, 'old')), s = join(projectHome(d), 'settings.json'), look = () => desk('project', { folder: d }); mkdirSync(projectHome(d), { recursive: true })
  assert.equal((await look()).profile, 'overnight'); writeJson(s, { commands: ['npm test'], workers: 2, internet: true, notes: '' }); assert.equal((await look()).profile, 'overnight'); assert.equal(await names(), 'Overnight,After reset,Light')
  writeJson(s, { commands: ['npm test'], workers: 3, internet: false, notes: 'Mind the docs.' }); let p = await look(); const own = p.profiles.find((x) => x.id === p.profile); assert.deepEqual([own.name, own.workers, own.internet, own.notes, own.minutes], [basename(d), 3, false, 'Mind the docs.', 480])
  assert.equal((await look()).profiles.length, 4); await desk('profile-delete', { id: own.id }); p = await look(); assert.equal(p.profile, 'overnight'); assert.equal(p.profiles.length, 3)
})
await t('what the shift gets: the profile, both notes, and the shorter of the two times', async () => {
  const d = makeSample(join(root, 'new')), r0 = await desk('profile-save', { profile: { ...FIRST_PROFILES[2], id: '', name: 'Mine', minutes: 30, notes: 'Only tests.', internet: false } }), f = { folder: d, commands: ['npm test'], until: END, profile: r0.profile.id }
  const at = (m) => { const x = new Date(Date.now() + m * 60000 + 30000); return x.getHours() + ':' + String(x.getMinutes()).padStart(2, '0') }
  let r = await desk('request', { ...f, until: at(200), notes: 'Focus on X.' }); assert.ok(r.ok, r.why); assert.equal(r.minutes, 30); const { project, ...q } = readJson(r.file); assert.deepEqual(q, { minutes: 30, notes: 'Only tests.\n\nFocus on X.', workers: 1, internet: false, week: 5, five: 25, profile: 'Mine' })
  r = await desk('request', { ...f, until: at(20) }); assert.ok(r.minutes <= 21, String(r.minutes)); assert.equal((await desk('project', { folder: d })).profile, f.profile)
  assert.match((await desk('request', { ...f, profile: 'gone' })).why, /Choose another/)
})

// ---- the window ----
const ui = await stubUi(), { Night } = await ui.load('night.js'), inp = (v = '') => ({ v, value() { return this.v }, set_value(x) { this.v = x } }), cx = { notify() {}, sleep: async () => {}, spawn(f) { this.last = f(this); return this.last } }
let sent = []
const host = (answers = {}) => { sent = []; ui.host.set({ shared: { 'chatdeck.night': null }, setShared() {}, appHome: () => '/a', spaces: [{ id: 's1', name: 'Bill', folder: '/p', active: true }], openOverlay: () => 'o', closeOverlay() {}, run: async () => {}, hc: async () => ({ code: 0, stdout: '{}' }), readTextFile: async () => null, exec: async (_n, a) => { const word = a[1], o = a[2] ? JSON.parse(a[2]) : {}; sent.push([word, o]); return { code: 0, stdout: JSON.stringify(typeof answers[word] === 'function' ? await answers[word](o) : answers[word] ?? {}) } } }) }
const view = (o) => Object.assign(Object.create(Night.prototype), { p: { overlay: 'o' }, st: { nights: [] }, msg: null, busy: null, until: inp('7:00'), more: inp(), off: inp(), notes: inp('tonight'), pf: { name: inp(), minutes: inp(), week: inp(), five: inp(), speakUp: inp(), notes: inp() }, mode: 'form', folder: '/p', pr: {}, commands: [], profiles: FIRST_PROFILES, profile: 'overnight', menu: false, edit: null, drop: null }, o)
const see = (v) => { const tree = v.render(), x = ui.texts(tree); assert.equal(x.bad.length, 0); return { tree, text: x.out.join('\n'), on: (id) => Boolean(ui.find(tree, id)), press: async (id) => { ui.calls(ui.find(tree, id), 'on_click')[0][0]({ stop_propagation() {} }, Object.assign(Object.create(cx), { stop_propagation() {}, spawn: (f) => (cx.last = f(cx)) })); await cx.last } } }
await t('the form shows one profile; the menu shows all, and choosing one is what Start sends', async () => {
  host({ request: { ok: false, why: 'x' } }); const v = view(); assert.match(see(v).text, /Overnight[\s\S]*2 workers · up to 8 h/); assert.doesNotMatch(see(v).text, /After reset/); await see(v).press('ni-profile'); assert.match(see(v).text, /After reset/); await see(v).press('ni-prof-light'); assert.ok(!see(v).on('ni-prof-light')); assert.match(see(v).text, /never runs longer than 1 h/)
  await see(v).press('ni-start'); assert.equal(sent.find((x) => x[0] === 'request')[1].profile, 'light')
})
await t('the page: change, copy, delete with a question, and back to what was typed', async () => {
  host({ 'profile-save': (o) => desk('profile-save', o), 'profile-delete': (o) => desk('profile-delete', o) }); rmSync(file, { force: true }); const v = view(); await see(v).press('ni-profiles'); assert.ok(see(v).on('np-light')); await see(v).press('np-change-light'); assert.equal(v.pf.minutes.v, '1 h'); assert.equal(v.pf.five.v, '25')
  v.pf.week.v = '70'; await see(v).press('np-save'); assert.match(see(v).text, /1 to 50/); assert.equal(sent.filter((x) => x[0] !== 'state').length, 0); v.pf.week.v = '8%'; v.pf.five.v = ''; await see(v).press('np-w3'); await see(v).press('np-save'); const l = v.profiles.find((p) => p.id === 'light'); assert.deepEqual([l.week, l.five, l.workers], [8, null, 3]); assert.equal(v.edit, null)
  await see(v).press('np-copy-light'); assert.equal(v.pf.name.v, 'Light copy'); await see(v).press('np-save'); assert.equal(v.profiles.length, 4)
  v.profile = 'light'; await see(v).press('np-delete-light'); assert.equal(sent.filter((x) => x[0] === 'profile-delete').length, 0); await see(v).press('np-no-light'); await see(v).press('np-delete-light'); await see(v).press('np-yes-light'); assert.ok(!v.profiles.some((p) => p.id === 'light')); assert.equal(v.profile, 'overnight')
  await see(v).press('np-new'); await see(v).press('np-cancel'); await see(v).press('np-back'); assert.equal(v.mode, 'form'); assert.equal(v.notes.v, 'tonight'); assert.ok(see(v).on('ni-start')); assert.ok(!see(view({ mode: 'profiles', profiles: [P] })).on('np-delete-overnight'))
})
rmSync(root, { recursive: true, force: true }); console.log('test-nightprofiles: ' + n + ' passed')
