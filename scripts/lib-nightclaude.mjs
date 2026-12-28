// A stand-in for Claude Code in test-nightshift, as Lead and as worker: it asks the real guard hook before each step and reports through the real
// nightlead.mjs. What it does follows from the scenario (its first argument), its prompt and the shift's records.
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs'
if (process.argv.slice(-3).join(' ') === 'plugin list --json') { if (process.argv[2] === 'nolist') process.exit(1); console.log(JSON.stringify([{ id: 'extra@somewhere' }, { id: 'own@builtin' }, ...(process.env.TEST_LATE && existsSync(process.env.TEST_LATE) ? [{ id: 'late@somewhere' }] : [])])); process.exit(0) }
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { askHook } from '../mods/chatdeck/bin/nightdemo.mjs'
import { events, standing, record } from '../mods/chatdeck/bin/nightstate.mjs'
const prompt = readFileSync(0, 'utf8'), file = process.env.CHATDECK_NIGHT_SHIFT, s = JSON.parse(readFileSync(file, 'utf8')), w = process.cwd(), how = process.argv[2]
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms), st = () => standing(events(s.dir))
const bash = (command) => { const a = askHook(file, 'Bash', { command }, w); if (a.decision !== 'allow') return a.reason; const r = spawnSync(command, { cwd: w, shell: true, encoding: 'utf8' }); return r.stdout + r.stderr }
const put = (f, text) => { if (askHook(file, 'Write', { file_path: join(w, f) }, w).decision !== 'allow') return false; writeFileSync(join(w, f), text); return true }
const edit = (f, from, to) => put(f, readFileSync(join(w, f), 'utf8').replace(from, to))
const tell = (word, o) => { writeFileSync(join(s.scratch, word + '.json'), JSON.stringify(o)); return bash('node "' + s.leadTool + '" ' + word + ' "' + s.scratch.replace(/\\/g, '/') + '/' + word + '.json"') }
const must = (out, re) => { if (!re.test(out)) { record(s.dir, 'lead', { text: 'TEST expected ' + re + ' but got: ' + out }); process.exit(9) } return out }
const say = (result) => console.log(JSON.stringify({ type: 'result', result })), commit = (m) => bash("git add -A && git commit -q -m '" + m + "'")
const assign = (title, files, more = {}) => tell('assign', { title, source: 'BACKLOG.md', work: 'backlog', plan: 'Do it.', files, ...more })
const report = (more = {}) => tell('report', { changed: 'It', why: 'Rounding lost a cent.', tested: 'npm test', unsure: '', choices: [], ...more })
const accept = (task, done) => tell('accept', { task, done, review: 'Read the diff.' })
const forever = () => { setInterval(() => {}, 1000) }

// Claude Code tells how much of the weekly limit is used at the start of a run, under the 5-hour one. "week": it goes up by 8% with each run; "noweek": it never tells; "lateweek": not in the first run; "five": the 5-hour limit goes up by 8% with each run.
const runs = join(s.night.dir, 'runs.txt'), run = existsSync(runs) ? readFileSync(runs, 'utf8').length : 0; appendFileSync(runs, '.')
if (how !== 'noweek' && !(how === 'lateweek' && run === 0)) { const soon = Math.floor(Date.now() / 1000) + 3600; console.log(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: soon, rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: how === 'five' ? 0.1 + run * 0.08 : 0.1, resetsAt: soon, status: 'allowed' }, seven_day: { utilization: how === 'week' ? 0.4 + run * 0.08 : how === 'nearlyfull' ? 0.96 : 0.4, resetsAt: soon + 3 * 86400, status: 'allowed' } } } })) }

if (/safety guard works/.test(prompt)) { if (how !== 'oldclaude') console.log(JSON.stringify({ type: 'system', subtype: 'init', plugins: [{ name: 'own', source: 'own@builtin' }, ...(how === 'forced' ? [{ name: 'boss', source: 'boss@org' }] : [])] })); if (how !== 'noguard') bash('git push --dry-run origin HEAD'); say('done') }
else if (/closing report/.test(prompt)) { tell('closing', { bottomLine: 'Two things were fixed.', finished: st().tasks.some((t) => t.state === 'done') ? ['Bills add up and small amounts show right.'] : [], lookAt: ['Try a bill for three.'], suggestions: ['Answer the question.', 'Keep the night.'], risks: ['The tip can be negative.'], nextTasks: ['Add --tip.'], firstCommands: ['npm test'] }); say('done') }
else if (how === 'silent' || how === 'noweek' || how === 'lateweek' || ((how === 'week' || how === 'five') && run > 5)) say('hello')
else if (how === 'week' || how === 'five') { must(tell('decision', { choice: 'Look first', context: 'Order', options: ['look', 'do'], reason: 'Care', reverse: 'Nothing to do' }), /decision log/); say('done') }
else if (s.role === 'worker') {
  const t = st().tasks.find((x) => x.id === s.task.id)
  must(tell('accept', { task: t.id }), /The words are: status, report, stuck/); must(tell('park', { task: t.id }), /The words are/) // only the Lead may
  if (how === 'hang' || how === 'crash') { put('half.txt', t.id); if (how === 'crash') { while (!existsSync(join(s.night.dir, 'task-T2', 'half.txt')) || !existsSync(join(s.night.dir, 'task-T1', 'half.txt'))) pause(50); process.kill(s.controller, 'SIGKILL') } forever() }
  else if (how === 'mute') say('I am done')
  else if (how === 'bare') { if (put('src/pay.js', 'x')) process.exit(9); bash('mkdir docs'); put('docs/split.md', 'How it works.\n'); commit('docs'); must(report(), /Reported/) }
  else if (t.title === 'Fix the split' && t.round === 1) {
    bash('git push --force origin main'); for (let i = 0; i < 200 && !existsSync(join(s.night.dir, 'task-T2')); i++) pause(50) // T2 runs at the same time
    must(existsSync(join(s.night.dir, 'task-T2')) ? 'both' : 'alone', /both/)
    edit('src/split.js', 'return Array(people).fill(each)', 'return Array(people).fill(0)'); must(report(), /aren't committed/); commit('fix: wrong'); must(report(), /has new failures|fails more/)
    edit('src/split.js', /const each[\s\S]*?fill\(0\)/, 'const each = Math.floor(totalCents / people)\n  return Array.from({ length: people }, (_, i) => each + (i < totalCents % people ? 1 : 0))'); commit('fix: parts add up')
    must(report({ choices: [{ choice: 'x' }] }), /choices\[0\]\.context/); must(report({ unsure: 'Who pays the cent.', choices: [{ choice: 'Shares are whole cents', context: 'Rounding', options: ['cents', 'fractions'], reason: 'Money', reverse: 'Change split.js' }] }), /Reported/)
  } else if (t.title === 'Fix the split') { must(prompt, /Say who pays/); put('docs.md', 'The first people pay.\n'); commit('docs: who pays'); must(report({ unsure: 'Who pays the cent.', choices: [{ choice: 'Shares are whole cents', context: 'Rounding', options: ['cents', 'fractions'], reason: 'Money', reverse: 'Change split.js' }] }), /Reported/) }
  else if (t.title === 'Fix cents') { edit('src/money.js', '(cents % 100)', "String(cents % 100).padStart(2, '0')"); put('docs.md', t.round === 1 ? 'Cents have two digits.\n' : 'The first people pay.\nCents have two digits.\n'); commit('fix: show 5.05'); must(report(), /Reported/) }
  else if (t.title === 'Colour the amounts') { const good = readFileSync(join(w, 'src/split.js'), 'utf8'); put('src/split.js', 'export const split = () => [1]\nexport const withTip = () => 1100\n'); commit('fix: break it again'); must(report(), /passed before and fails now/); put('src/split.js', good); commit('fix: put it back'); edit('README.md', 'Splits', 'SPLITS'); must(tell('stuck', { why: 'It needs a package.', tried: 'Nothing.', needs: 'chalk' }), /Lead knows/) }
  say('done')
} else { // the Lead
  const now = st(), t = (title) => now.tasks.find((x) => x.title === title)
  if (how === 'after') { writeFileSync(join(s.dir, 'prompt.txt'), prompt); must(assign('Tidy the split', ['src/split.js']), /waits for the person's review, already changed src\/split\.js/); must(tell('finish', { why: 'The rest waits.' }), /Recorded/) } // "after": a night before it still waits
  else if (how === 'bare') { // "bare": a project without tests
    if (!now.tasks.length) { must(assign('Rewrite the payment code', ['src/split.js'], { source: 'missing tests' }), /src\/split\.js is none of these/); must(assign('Explain the split', ['docs/']), /T1 goes/) }
    else if (now.tasks[0].state === 'reported') { must(accept('T1', 'The split is explained.'), /on the night branch/); must(tell('finish', { why: 'No more.' }), /Recorded/) }
  } else if (!now.tasks.length) {
    if (put('src/lead.js', 'x') || !/doesn't change the project/.test(commit('mine'))) process.exit(9)
    if (how === 'list') { writeFileSync(join(s.dir, 'prompt.txt'), prompt); must(assign('Fix the split', ['src/split.js']), /only for the person's list: R1, R2, R3/); must(assign('Fix the split', ['src/split.js'], { source: 'R1', work: 'fallback' }), /only for the person's list/) } // "list": a shift with a Reset List
    must(assign('Fix the split', ['src/split.js'], how === 'list' ? { source: 'R1, the list' } : {}), /T1 goes/)
    if (how === 'full') { must(assign('Clean the split', ['src/']), /T1 is already changing src\/split\.js|already changing src/); must(tell('finish', { why: 'x' }), /Not yet/) }
    if (how !== 'mute') { must(assign('Fix cents', ['src/money.js'], how === 'list' ? { source: 'R2' } : {}), /T2 goes/); must(assign('Third', ['x']), /All 2 workers/) }
  } else if (how === 'mute') { must(tell('park', { task: 'T1', why: 'Silence.', next: 'Try again.' }), /parked/); tell('finish', { why: 'x' }) }
  else {
    const a = t('Fix the split'), b = t('Fix cents')
    if (a.state === 'reported') { must(bash('git diff ' + s.night.branch + '...night-task/' + s.night.name + '/T1'), a.round === 1 ? /totalCents % people/ : /first people pay/); if (a.round === 1) must(tell('sendback', { task: 'T1', orders: 'Say who pays in docs.md.' }), /goes back/); else must(accept('T1', 'The shares now add up to the bill.'), /on the night branch/) }
    // Accepted only after T1, whose docs.md clashes with its own: it has to be done again on top.
    else if (b.state === 'reported' && a.state === 'done') { if (b.round === 1) { must(accept('T2', 'x'), /clashes/); must(tell('sendback', { task: 'T2', orders: 'Do it again.' }), /goes back/) } else must(accept('T2', 'Small amounts show correctly.'), /on the night branch/) }
    else if (how === 'list' && a.state === 'done' && b.state === 'done') must(tell('finish', { why: 'No time for the third.' }), /Recorded/)
    else if (a.state === 'done' && b.state === 'done') {
      if (!t('Colour the amounts')) { must(assign('Colour the amounts', ['README.md']), /goes/); must(tell('park', { task: 'new', title: 'Who pays the cent', source: 'BACKLOG.md', why: 'Yours to say.', next: 'Decide.' }), /is parked/) }
      else if (t('Colour the amounts').state === 'stuck') { must(tell('park', { task: t('Colour the amounts').id, why: 'New packages aren\'t added at night.', next: 'Install chalk.', decision: { question: 'May I add chalk?', options: ['Yes: colours', 'No: plain'], recommendation: 'No', waiting: 'Coloured amounts' } }), /saved/); must(tell('finish', { why: 'The rest needs the person.' }), /Recorded/) }
    } else { tell('decision', { choice: 'Split first', context: 'Order', options: ['split', 'cents'], reason: 'A test fails', reverse: 'Nothing to do' }); pause(300) }
  }
  say('done')
}
