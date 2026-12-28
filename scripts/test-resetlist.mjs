// Reset Lists (bin/resetlist.mjs, bin/resetcard.mjs, lib/nightlists.js): writing one, approving it, what a shift gets and takes off, when Chatdeck
// speaks up, and the window.
import { clockIn } from './lib-testenv.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, mkdirSync, utimesSync, cpSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { stubUi } from './lib-stubui.mjs'
import { g } from './lib-git.mjs'
import { makeSample } from '../mods/chatdeck/bin/nightsample.mjs'
import { desk } from '../mods/chatdeck/bin/nightdesk.mjs'
import { shift } from '../mods/chatdeck/bin/nightshift.mjs'
import { add, readList, approvedList } from '../mods/chatdeck/bin/resetlist.mjs'
import { projectOf } from '../mods/chatdeck/bin/project.mjs'
import { projectHome, nightHome } from '../mods/chatdeck/bin/nightstate.mjs'
import { dataHome, readJson, writeJson } from '../mods/chatdeck/bin/store.mjs'
const END = clockIn(8)
let n = 0; const t = async (name, f) => { try { await f(); n++ } catch (e) { console.error('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }
const root = mkdtempSync(join(tmpdir(), 'resetlist-')), fake = fileURLToPath(new URL('./lib-nightclaude.mjs', import.meta.url)), tool = fileURLToPath(new URL('../mods/chatdeck/bin/resetlist.mjs', import.meta.url))
const task = (title, more = {}) => ({ title, what: 'Do ' + title, done: title + ' works', ...more }), A = { addr: 't1', name: 'Fix the bill' }, B = { addr: 't2', name: 'Docs' }
const ask = async (repo, ...who) => (await desk('reset-ask', { repo, who })).send, idIn = (m) => /add (\S+) <</.exec(m.text)[1], list = async (repo) => (await desk('reset-list', { repo })).list
const yes = async (repo, more = {}) => { const l = await list(repo); return desk('reset-approve', { repo, key: l.key, order: l.tasks.map((x) => x.id), ...more }) }

const p = makeSample(join(root, 'one'))
await t('nothing is written unless the person asked, and once per request', async () => {
  assert.match(add('nope', { tasks: [task('x')] }).say, /Nobody asked/); const [m] = await ask(p, A); assert.match(m.text, /Don't start on any of them/); assert.equal((await list(p)).writing[0].name, 'Fix the bill')
  const r = add(idIn(m), { tasks: [task('One'), task('Two')], questions: ['Which colour?'] }); assert.ok(r.ok, r.say); const l = await list(p); assert.deepEqual(l.tasks.map((x) => [x.id, x.title, x.from]), [['R1', 'One', 'Fix the bill'], ['R2', 'Two', 'Fix the bill']]); assert.equal(l.writing.length, 0); assert.equal(l.approved, false)
  assert.match(add(idIn(m), { tasks: [task('Three')] }).say, /already added/); assert.equal(g(p, 'status', '--porcelain'), '')
})
await t('at most five, the same task once, and all or nothing', async () => {
  const [m] = await ask(p, B); assert.match(m.text, /At most 3 tasks/); assert.match(m.text, /leave these out:\n- One\n- Two/); const id = idIn(m)
  for (const [f, re] of [[{}, /must be a list/], [{ tasks: [{ title: 'x' }] }, /needs "what"/], [{ tasks: [task('x'.repeat(121))] }, /longer than/], [{ tasks: [], questions: [7] }, /short questions/], [{ tasks: ['a', 'b', 'c', 'd'].map((x) => task(x)) }, /room for 3/]]) assert.match(add(id, f).say, re)
  assert.equal((await list(p)).tasks.length, 2); assert.ok(add(id, { tasks: [task('one!'), task('Three'), task('three')] }).ok); assert.deepEqual((await list(p)).tasks.map((x) => x.title), ['One', 'Two', 'Three'])
})
await t('two conversations at the same moment lose nothing', async () => {
  const d = makeSample(join(root, 'both')), ms = await ask(d, ...[1, 2, 3, 4].map((i) => ({ addr: 'w' + i, name: 'c' + i })))
  const rs = await Promise.all(ms.map((m, i) => new Promise((ok) => { const c = spawn(process.execPath, [tool, 'add', idIn(m)], { stdio: ['pipe', 'pipe', 'inherit'] }); let o = ''; c.stdout.on('data', (x) => { o += x }); c.on('close', (code) => ok([code, o])); c.stdin.end(JSON.stringify({ tasks: [task('From ' + i)] })) })))
  assert.ok(rs.every((r) => r[0] === 0 && /Added 1 task\./.test(r[1])), JSON.stringify(rs)); assert.equal((await list(d)).tasks.length, 4); assert.equal(new Set((await list(d)).tasks.map((x) => x.id)).size, 4)
})
await t('the very command in the message works, also with quotes and $ in the text', async () => {
  if (process.platform === 'win32') return
  const d = makeSample(join(root, 'cmd')), [m] = await ask(d, A), cmd = m.text.slice(m.text.indexOf('node "')).split('\nWithout')[0].replace(/\{"tasks".*\}/, JSON.stringify({ tasks: [task('Show "$5" & it\'s `fine`')] }))
  const r = spawnSync('bash', ['-c', cmd], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stdout + r.stderr); assert.equal((await list(d)).tasks[0].title, 'Show "$5" & it\'s `fine`')
  const [m2] = await ask(d, A), f = join(root, 'l.json'); writeFileSync(f, '\uFEFF{"tasks":[]}'); assert.match(spawnSync(process.execPath, [tool, 'add', idIn(m2), f], { encoding: 'utf8' }).stdout, /Added 0/); assert.match(spawnSync(process.execPath, [tool, 'add', 'x'], { input: 'oops', encoding: 'utf8' }).stdout, /isn't JSON/)
})
await t('the command finds the list without knowing where Herdr\'s folder is', async () => {
  const d = makeSample(join(root, 'env')), [m] = await ask(d, A), app = join(dataHome(), '..'), to = join(app, 'mods', 'chatdeck'); cpSync(join(tool, '..'), join(to, 'bin'), { recursive: true }); const env = { ...process.env, HOME: root, USERPROFILE: root }; delete env.HERDR_APP_HOME
  assert.match(spawnSync(process.execPath, [join(to, 'bin', 'resetlist.mjs'), 'add', idIn(m)], { input: JSON.stringify({ tasks: [task('One')] }), encoding: 'utf8', env }).stdout, /Added 1/); assert.equal((await list(d)).tasks.length, 1)
})
await t('the approval is for what was on screen, and any change ends it', async () => {
  let l = await list(p); assert.equal(approvedList(p), null); assert.match((await desk('reset-approve', { repo: p, key: 'old', order: ['R1'] })).why, /changed while/)
  const q = l.questions[0].id, r = await desk('reset-approve', { repo: p, key: l.key, order: ['R2', 'R1'], answers: { [q]: ' Blue ' } }); assert.ok(r.ok, r.why); assert.deepEqual(r.list.tasks.map((x) => x.id), ['R2', 'R1'])
  const a = approvedList(p); assert.match(a.text, /## R2: Two[\s\S]*Done when: Two works[\s\S]*## R1: One[\s\S]*Which colour\?\n  Answer: Blue/); assert.doesNotMatch(a.text, /Three/)
  const [m] = await ask(p, A); assert.ok(approvedList(p)); add(idIn(m), { tasks: [task('Four')] }); assert.equal(approvedList(p), null)
  l = await list(p); await yes(p); assert.match(approvedList(p).text, /Answer|Not answered/); await desk('reset-approve', { repo: p, key: l.key, order: [] }); assert.equal((await list(p)).tasks.length, 0); assert.equal(approvedList(p), null)
})
const f = (d) => ({ folder: d, until: END, profile: 'light', commands: ['npm test'], list: true })
await t('a list that is not approved never reaches a shift', async () => {
  const d = makeSample(join(root, 'no')), [m] = await ask(d, A); add(idIn(m), { tasks: [task('One')] }); assert.match((await desk('request', f(d))).why, /isn't approved/); assert.equal((await desk('project', { folder: d })).list.approved, false)
  await yes(d); const r = await desk('request', f(d)); assert.ok(r.ok, r.why); const q = readJson(r.file); assert.deepEqual(q.list.tasks, ['R1']); assert.equal((await desk('request', { ...f(d), list: false })).ok, true); assert.equal(readJson(r.file).list, undefined)
  const [m2] = await ask(d, A); add(idIn(m2), { tasks: [task('Two')] }); await assert.rejects(shift({ ...q, claude: [process.execPath, fake, 'full'], say() {} }), /changed since/)
})
await t('a shift with a list: only its tasks, the approval is used up, and Keep takes the finished ones off', async () => {
  const d = makeSample(join(root, 'run')), [m] = await ask(d, A); add(idIn(m), { tasks: [task('Fix the split'), task('Fix cents'), task('Never begun')] }); await yes(d); const q = readJson((await desk('request', f(d))).file)
  const r = await shift({ ...q, minutes: 20, workers: 2, claude: [process.execPath, fake, 'list'], say() {} }); const l = await list(d); assert.equal(approvedList(d), null); assert.deepEqual(l.tasks.map((x) => Boolean(x.night)), [true, true, false]); assert.match(readFileSync(join(r.dir, 'prompt.txt'), 'utf8'), /THE LIST, approved by the person[\s\S]*## R1: Fix the split[\s\S]*no fallback work/); assert.doesNotMatch(readFileSync(join(r.dir, 'prompt.txt'), 'utf8'), /chalk|FALLBACK WORK/)
  await yes(d); assert.deepEqual(approvedList(d).tasks, ['R3']); const k = await desk('keep', { dir: r.dir, tasks: ['T1'] }); assert.ok(k.ok, k.why); assert.deepEqual((await list(d)).tasks.map((x) => x.id), ['R2', 'R3']); assert.match(readFileSync(join(d, 'BACKLOG.md'), 'utf8'), /chalk/)
})

// ---- what the card shows ----
const now = Date.now(), sess = (addr, dir, { p5 = 82, w = 40, worked = true, at = now } = {}) => { const s = join(dataHome(), 'sessions'); mkdirSync(s, { recursive: true }); const tr = join(root, addr + '.jsonl'); writeFileSync(tr, ''); const m = (worked ? now : now - 9 * 3600000) / 1000; utimesSync(tr, m, m); writeJson(join(s, addr + '.json'), { at: new Date(at).toISOString(), transcript_path: tr, workspace: { project_dir: dir }, rate_limits: { five_hour: { used_percentage: p5, resets_at: Math.round((now + 3600000) / 1000) }, seven_day: { used_percentage: w, resets_at: Math.round((now + 9e7) / 1000) } } }) }
const x = makeSample(join(root, 'x')), y = makeSample(join(root, 'y')), who = [{ addr: 'a', name: 'A' }, { addr: 'b', name: 'B' }, { addr: 'c', name: 'C' }], look = (more = {}) => desk('reset-look', { who, view: 'b', ...more }), told = join(nightHome(), 'reset.json')
await t('speaking up: at the profile\'s percentage, once per 5 hours, only for projects worked in', async () => {
  sess('a', x, { p5: 70, at: now - 1000 }); sess('b', y, { p5: 79 }); sess('c', root); assert.equal((await look({ auto: true })).show, false); sess('b', y, { p5: 80 }); writeJson(join(nightHome(), 'running.json'), {}); assert.equal((await look({ auto: true })).show, false); rmSync(join(nightHome(), 'running.json'))
  let r = await look({ auto: true }); assert.equal(r.show, true); assert.deepEqual(r.rows.map((z) => [z.name, z.inView, z.who.length]), [['y', true, 1], ['x', false, 1]]); assert.equal((await look({ auto: true })).show, false); rmSync(told)
  sess('a', x, { p5: 85, worked: false }); sess('b', y, { p5: 85, worked: false }); assert.equal((await look({ auto: true })).show, false); assert.ok((await look()).rows.some((z) => z.name === 'x')) // by hand, everything open
  sess('b', y, { p5: 85 }); await desk('reset-may', { repo: y, yes: false }); assert.equal((await look({ auto: true })).show, false); assert.equal((await look()).rows.find((z) => z.name === 'y').noAsk, true); await desk('reset-may', { repo: y, yes: true })
  const pr = (await desk('profiles')).profiles.find((z) => z.id === 'after-reset'); await desk('profile-save', { profile: { ...pr, speakUp: null } }); assert.equal((await look({ auto: true })).show, false); await desk('profile-save', { profile: { ...pr, speakUp: 90 } }); assert.equal((await look({ auto: true })).show, false); await desk('profile-save', { profile: { ...pr, speakUp: 60 } }); assert.equal((await look({ auto: true })).show, true)
})
await t('unsaved files, another branch and a second folder of the project', async () => {
  writeFileSync(join(y, 'new.txt'), 'x'); let r = (await look()).rows.find((z) => z.name === 'y'); assert.deepEqual([r.files, r.branch, r.main], [1, null, 'main']); rmSync(join(y, 'new.txt'))
  g(y, 'checkout', '-q', '-b', 'side'); assert.equal((await look()).rows.find((z) => z.name === 'y').branch, null); writeFileSync(join(y, 'new.txt'), 'x'); g(y, 'add', '-A'); g(y, 'commit', '-qm', 'x'); assert.equal((await look()).rows.find((z) => z.name === 'y').branch, 'side'); g(y, 'checkout', '-q', 'main')
  const w = join(root, 'y-second'); g(y, 'worktree', 'add', '-q', w, 'side'); assert.equal(projectOf(w).repo, projectOf(y).repo); assert.equal((await desk('project', { folder: w })).repo, projectOf(y).repo); sess('b', w); r = (await look()).rows.filter((z) => z.name.startsWith('y')); assert.equal(r.length, 1); assert.equal(r[0].branch, 'side'); sess('b', y)
})
await t('a weekly limit that is nearly full, and figures that are out of date', async () => { sess('b', y, { p5: 85, w: 96, at: now + 1000 }); assert.equal((await look()).weekFull, true); for (const a of ['a', 'b', 'c']) rmSync(join(dataHome(), 'sessions', a + '.json')); const r = await look(); assert.equal(r.five, null); assert.equal((await look({ auto: true })).show, false) })

// ---- the window ----
const ui = await stubUi(), { Night } = await ui.load('night.js'), N = await ui.load('nightlists.js'), inp = (v = '') => ({ v, value() { return this.v }, set_value(z) { this.v = z } })
const cx = { notify() {}, sleep: async () => {}, spawn(f) { this.last = f(this); return this.last } }; let sent, shared, opened, told2
const host = (answers = {}) => { sent = []; opened = []; told2 = []; shared = { 'chatdeck.night': null }; ui.host.set({ shared, setShared(k, v) { shared[k] = v }, appHome: () => '/a', spaces: [], terminals: [], agents: [], panes: [], openOverlay: (o) => { opened.push(o); return 'o2' }, closeOverlay() { sent.push(['closed']) }, notify: (z) => { told2.push(z) }, window: () => ({ active: false }), run: async () => {}, hc: async () => ({ code: 0, stdout: '{}' }), readTextFile: async () => null, exec: async (_n, a) => { const word = a[1], o = a[2] ? JSON.parse(a[2]) : {}; sent.push([word, o]); return { code: 0, stdout: JSON.stringify(typeof answers[word] === 'function' ? await answers[word](o) : answers[word] ?? null) } } }) }
const view = (o) => { const v = Object.assign(Object.create(Night.prototype), { p: { overlay: 'o' }, st: { nights: [] }, msg: null, busy: null, until: inp('7:00'), more: inp(), off: inp(), notes: inp() }); N.listInputs(v); v.mkInput = () => inp(); return Object.assign(v, o) }
const see = (v) => { const tree = v.render(), z = ui.texts(tree); assert.equal(z.bad.length, 0); return { tree, text: z.out.join('\n'), on: (id) => Boolean(ui.find(tree, id)), press: async (id) => { ui.calls(ui.find(tree, id), 'on_click')[0][0]({ stop_propagation() {} }, Object.assign(Object.create(cx), { stop_propagation() {}, spawn: (f) => (cx.last = f(cx)) })); await cx.last } } }
const moving = (tree) => Boolean(ui.has(tree, (z) => ui.calls(z, 'frames').length > 0));
const R = (o) => ({ repo: '/p', name: 'Bill', worked: true, inView: true, who: [{ addr: 't1', name: 'A' }], last: 't1', noAsk: false, main: 'main', files: 0, branch: null, tasks: 0, approved: false, writing: 0, ...o }), five = { p: 82, resets: now + 3600000 }
await t('the card: only the project in view is ticked, and Tonight asks its conversations through the queue', async () => {
  host({ 'reset-ask': { ok: true, send: [{ addr: 't1', text: 'Please' }] } }); const v = view({ mode: 'card', p: { overlay: 'o', card: true }, seen: { five, week: null, rows: [R(), R({ repo: '/q', name: 'Other', inView: false }), R({ repo: '/z', name: 'Side', branch: 'side' })] } }), s = see(v); assert.match(s.text, /used 82% of your 5-hour limit/); assert.match(s.text, /on the branch side/)
  assert.equal(ui.calls(ui.find(s.tree, 'nl-tick2'), 'on_click').length, 0); await s.press('nl-tonight'); assert.deepEqual(sent.filter((z) => z[0] === 'reset-ask').map((z) => z[1].repo), ['/p']); assert.equal(shared['chatdeck.queue'].t1[0].text, 'Please'); assert.deepEqual(shared['chatdeck.resetWait'], { '/p': 'Bill' }); assert.equal(opened[0].props.list, '/p'); assert.ok(sent.some((z) => z[0] === 'closed'))
})
await t('Save first asks the conversation; a used-up or weekly-full limit offers no list', async () => {
  host(); const v = view({ mode: 'card', seen: { five, week: null, rows: [R({ files: 3 })] } }); assert.match(see(v).text, /3 files aren't saved/); await see(v).press('nl-save0'); assert.match(shared['chatdeck.queue'].t1[0].text, /Don't push/); assert.ok(!see(v).on('nl-save0'))
  assert.ok(!see(view({ mode: 'card', seen: { five: { ...five, p: 100 }, week: null, rows: [R()] } })).on('nl-tonight')); const w = see(view({ mode: 'card', seen: { five, week: { p: 96 }, weekFull: true, rows: [R()] } })); assert.ok(!w.on('nl-tonight')); assert.match(w.text, /reset won't help/)
})
const L = (o = {}) => ({ repo: '/p', name: 'Bill', key: 'k', approved: false, writing: [], tasks: ['R1', 'R2', 'R3'].map((id) => ({ id, title: 'Task ' + id, what: 'w', done: 'd', from: 'A', night: null })), questions: [{ id: 'Q4', text: 'Which?', answer: '' }], ...o })
await t('the list: order, take out, answer, approve; then the start form uses it', async () => {
  let now2 = L(); host({ 'reset-list': () => ({ ok: true, list: now2 }), 'reset-approve': (o) => { now2 = L({ approved: true, key: 'k2', tasks: L().tasks.filter((z) => o.order.includes(z.id)) }); return { ok: true, list: now2 } } }); const v = view({}); await N.openList(v, '/p', cx)
  assert.ok(!see(v).text.split('\n').includes('w')); await see(v).press('nl-more-R1'); assert.ok(see(v).text.split('\n').includes('w')); // what the team gets can be read before approving
  await see(v).press('nl-down-R1'); await see(v).press('nl-out-R3'); assert.ok(see(v).on('nl-out-R3')); v.answers.Q4.v = 'Blue'; assert.match(see(v).text, /Approve 2 tasks/); await see(v).press('nl-approve'); const a = sent.find((z) => z[0] === 'reset-approve')[1]; assert.deepEqual([a.key, a.order, a.answers], ['k', ['R2', 'R1'], { Q4: 'Blue' }])
  assert.ok(see(v).on('nl-start')); assert.ok(!see(v).on('nl-approve')); await see(v).press('nl-change'); assert.ok(see(v).on('nl-approve'))
  const form = view({ mode: 'form', folder: '/p', pr: { list: { approved: true, tasks: 2 } }, profiles: [], commands: [], useList: true }); assert.match(see(form).text, /its Reset List, 2 tasks, and nothing else/); assert.ok(see(form).on('ni-lists')); await see(form).press('ni-start'); assert.equal(sent.find((z) => z[0] === 'request')[1].list, true); await see(form).press('ni-list'); assert.equal(form.useList, false)
})
await t('a task done in a night that waits can\'t run again, and what was moved here stays when more is added', async () => {
  let l = L(); host({ 'reset-list': () => ({ ok: true, list: l }) }); const v = view({}); await N.openList(v, '/p', cx); await see(v).press('nl-down-R1'); l = L({ tasks: [...L().tasks, { id: 'R5', title: 'New', what: 'w', done: 'd', from: 'B', night: null }], writing: [{ addr: 'gone', name: 'B', at: now - 400000 }] }); await N.openList(v, '/p', cx); assert.deepEqual(v.order, ['R2', 'R1', 'R3', 'R5']); assert.match(see(v).text, /B isn.t open any more/)
  l = L({ tasks: L().tasks.map((z) => ({ ...z, night: '2030-01-02' })) }); await N.openList(v, '/p', cx); assert.ok(!see(v).on('nl-approve')); assert.ok(!see(v).on('nl-out-R1')); assert.match(see(v).text, /waits for your review/)
})
await t('while a conversation writes, the window shows that something is going on, and says when it waits for you', async () => {
  const say = async (status, { at = now - 200000, queue, sending } = {}) => { host({ 'reset-list': () => ({ ok: true, list: L({ tasks: [], questions: [], writing: [{ addr: 't1', name: 'A', at }] }) }) }); globalThis.__HOST.terminals = [{ address: 't1', state: 'live', status }]; if (queue) shared['chatdeck.queue'] = { t1: queue }; if (sending) shared['chatdeck.sending'] = { t1: { id: '1', at: Date.now() } }; const v = view({}); await N.openList(v, '/p', cx); const s = see(v); return [s.text, moving(s.tree)] }
  const msg = [{ id: '1', text: 'This is from Chatdeck. x' }], is = async (a, re, on) => { const [x2, m] = await a; assert.match(x2, re); assert.equal(m, on, x2) }
  await is(say('working'), /A is writing its tasks… 3 min 2\d s/, true); await is(say('idle', { at: Date.now() - 5000 }), /writing its tasks/, true); await is(say('idle'), /stopped without writing tasks/, false); await is(say('blocked'), /waiting for your answer/, false)
  await is(say('working', { queue: msg }), /busy/, true); await is(say('idle', { queue: msg }), /getting the message/, true); await is(say('idle', { sending: true }), /getting the message/, true); await is(say('idle', { queue: [{ ...msg[0], failed: true }] }), /didn't get the message/, false)
  for (const o of [{ mode: 'wait' }, { mode: 'card' }, { mode: 'list' }, { mode: 'running', st: { running: null } }, { mode: 'card', seen: { five, week: null, rows: [R()] }, busy: 'Asking…' }]) { host(); assert.ok(moving(see(view(o)).tree), JSON.stringify(o.mode)) }
})
await t('the window starts up in each of its ways, with nothing replaced that it needs', async () => {
  const own = Object.getOwnPropertyNames(Night.prototype)
  for (const [p2, mode] of [[{}, 'form'], [{ cards: true }, 'card'], [{ list: '/p' }, 'list']]) {
    host({ state: { running: null, nights: [], outcome: null }, 'reset-look': { five, week: null, rows: [R()] }, 'reset-list': { ok: true, list: L() }, project: { folder: '/p' } }); globalThis.__HOST.props = () => p2; const v = Object.create(Night.prototype), jobs = []
    v.init(null, { ...cx, notify() {}, spawn: (f) => { jobs.push(f(cx)) }, timer: { every() {} } }); await Promise.all(jobs); assert.equal(v.mode, mode); assert.deepEqual(Object.keys(v).filter((k) => own.includes(k)), []); see(v)
  }
})
await t('looking by itself: the card opens without the keyboard, and a message only when it helps', async () => {
  host({ 'reset-look': { show: true, five, rows: [R()] }, 'reset-list': { ok: true, list: L() } }); shared['chatdeck.resetWait'] = { '/p': 'Bill' }; const old = globalThis.__HOST; const e = old.exec; old.exec = async (n2, a) => (a[0] === '-e' ? { stdout: JSON.stringify({ at: 1, rate_limits: { five_hour: { used_percentage: 82, resets_at: now / 1000 + 3600 } } }) } : e(n2, a))
  await N.pollReset(); assert.equal(opened[0]?.kind, 'window'); assert.equal(opened[0].props.card, true); assert.deepEqual(told2.map((z) => z.title), ['Reset List for Bill', "You've used 82% of your 5-hour limit"]); await N.pollReset(); assert.equal(opened.length, 1)
})
rmSync(root, { recursive: true, force: true }); console.log('test-resetlist: ' + n + ' passed')
