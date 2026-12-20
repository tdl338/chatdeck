#!/usr/bin/env node
// T108: questions for the person go through team ask. Members may ask (3 open at most, labelled); task done refuses a report or a spec file with unfiled questions (--no-questions overrides, logged); the lead's Stop check blocks once on unfiled questions from a delivered report.
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, symlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
const watch = (w) => spawnSync('node', [join(BIN, 'watchdog.mjs'), '--team', w.teamId, '--once'], { encoding: 'utf8', cwd: w.home, env: w.env })
import { makeWorld, BIN } from './lib-fakeherdr.mjs'
import { questionSignals, isFiled, unfiledQuestions } from '../mods/chatdeck/bin/questions.mjs'
let passed = 0
const t = async (name, fn) => { try { await fn(); passed++ } catch (e) { console.log('FAIL ' + name + '\n' + (e.stack || e)); process.exitCode = 1 } }

await t('signals: an Open questions section and addressed lines count; plain "?" lines, code fences and a "None" section do not', () => {
  const s = questionSignals('Done.\n\n## Open questions\n- Should the cap be 3 or 5?\n- Keep the old flag\n\n## Notes\nWhy does this fail?\n')
  assert.deepEqual(s.map((x) => x.why), ['section', 'section']); assert.match(s[0].line, /cap be 3 or 5/)
  assert.equal(questionSignals('Why does the build take so long?\nHow is this wired?').length, 0)
  assert.equal(questionSignals('Do you want the flag on by default?')[0].why, 'addressed')
  assert.equal(questionSignals('Q1: which name?')[0].why, 'addressed')
  assert.equal(questionSignals('```\n## Open questions\n- x\n```').length, 0)
  assert.equal(questionSignals('## Open questions\nNone\n').length, 0)
  assert.equal(questionSignals('**Questions for the person:**\n1. Ship it now?').length, 1)
})
await t('filed: a line that shares most of its words with a filed question is covered', () => {
  assert.ok(isFiled('Should the cap be 3 or 5?', ['Cap on open questions: should the cap be 3 or 5?'])); assert.ok(!isFiled('Should the cap be 3 or 5?', ['Install feat/x?']))
  assert.equal(unfiledQuestions([{ from: 'r', text: 'Do you want it on by default?' }], ['Turn it on by default? do you want']).length, 0)
})

const w = makeWorld()
if (!existsSync(join(w.app, 'mods', 'chatdeck', 'bin', 'team.mjs'))) { mkdirSync(join(w.app, 'mods'), { recursive: true }); symlinkSync(join(BIN, '..'), join(w.app, 'mods', 'chatdeck')) }
const lead = w.addMember('lead', { role: 'lead' }), dev = w.addMember('dev', { role: 'implementer' })
const ASK = ['--options', 'Yes|No', '--default', 'Yes', '--reversible', 'yes', '--deadline', '4h']
const fresh = (title) => { const r = w.as(dev, 'task', 'add', title); assert.equal(r.status, 0, r.stderr); const id = JSON.parse(r.stdout).id; const k = w.as(dev, 'task', 'take', id); assert.equal(k.status, 0, k.stderr); return id }

await t('a member can team ask (labelled with the asker), at most 3 open', () => {
  for (let i = 1; i <= 3; i++) { const r = w.as(dev, 'ask', 'Question number ' + i + ' for the person?', ...ASK); assert.equal(r.status, 0, r.stderr + r.stdout) }
  const four = w.as(dev, 'ask', 'A fourth one?', ...ASK); assert.notEqual(four.status, 0); assert.match(four.stderr, /already have 3 open questions/)
  const qs = JSON.parse(w.as(lead, 'questions').stdout); assert.equal(qs.length, 3); assert.ok(qs.every((q) => q.from === 'dev' && q.by === 'dev'))
  assert.equal(JSON.parse(w.as(lead, 'ask', 'Lead question?', ...ASK).stdout).asked.startsWith('Q'), true, 'the lead is not capped by the member count')
  for (const q of qs) w.as(lead, 'ask', 'withdraw', q.id, 'test cleanup')
})
await t('task done refuses an Open questions section in the report, naming it; the task stays in Doing', () => {
  const id = fresh('report with questions')
  const r = w.as(dev, 'task', 'done', id, 'Built it.\n## Open questions\n- Should the cap be 3 or 5?'); assert.notEqual(r.status, 0); assert.match(r.stderr, /Not done: 1 question for the person/); assert.match(r.stderr, /cap be 3 or 5/); assert.match(r.stderr, /--no-questions/)
  assert.match(w.as(dev, 'task', 'show', id).stdout, /doing/i)
})
await t('filing the question with team ask lets done through; so does --no-questions, which is logged', () => {
  const id = fresh('filed'); assert.equal(w.as(dev, 'ask', 'Should the cap be 3 or 5 open questions?', ...ASK).status, 0)
  const r = w.as(dev, 'task', 'done', id, 'Built it.\n## Open questions\n- Should the cap be 3 or 5?'); assert.equal(r.status, 0, r.stderr)
  const id2 = fresh('override'); const o = w.as(dev, 'task', 'done', id2, 'Done.\n- Do you want the flag renamed?', '--no-questions'); assert.equal(o.status, 0, o.stderr)
  assert.match(readFileSync(join(w.dir, 'log.jsonl'), 'utf8').length ? readFileSync(join(w.dir, 'log.jsonl'), 'utf8') : '', /done with --no-questions: 1 possible question/)
})
await t('a plain done, and a report with an ordinary "?" that is not addressed to the person, is not refused', () => {
  const id = fresh('plain'); assert.equal(w.as(dev, 'task', 'done', id, 'Done. Why was it slow? The cache was cold.').status, 0)
})
await t('task done refuses a spec/design file the task wrote with an Open questions section', () => {
  const id = fresh('spec'); const f = join(w.dir, 'design.md'); writeFileSync(f, '# Design\n\n## Questions for the person\n- Which storage do you prefer?\n')
  const r = w.as(dev, 'task', 'done', id, 'Design written.', '--files', f); assert.notEqual(r.status, 0); assert.match(r.stderr, /Which storage do you prefer/); assert.match(r.stderr, /design\.md/)
})

await t('lead Stop check: a delivered report with a question and no team ask after it blocks once, with the list', () => {
  const tp = join(w.dir, 'lead.jsonl'), user = (text) => JSON.stringify({ type: 'user', message: { role: 'user', content: text } })
  writeFileSync(tp, user('<team-message from="dev">T9 done.\n## Open questions\n- Ship it today or tomorrow?</team-message>') + '\n')
  const stop = () => spawnSync('node', [join(BIN, 'taskgate.mjs'), '--team', w.teamId, '--name', 'lead', '--reads-only', '--event', 'stop'], { input: JSON.stringify({ transcript_path: tp, cwd: w.dir }), encoding: 'utf8', env: w.env })
  const a = stop(); assert.match(a.stdout, /"decision":"block"/); assert.match(a.stdout, /Ship it today or tomorrow/)
  assert.equal(stop().stdout.includes('block'), false, 'once only')
})
await t('lead Stop check: no block when a team ask follows in the same turn, or when the report holds no question', () => {
  const tp = join(w.dir, 'lead2.jsonl'), user = (text) => JSON.stringify({ type: 'user', message: { role: 'user', content: text } })
  const asked = JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'team ask "Ship it today or tomorrow?" --options a|b' } }] } })
  writeFileSync(tp, user('<team-message from="dev">T10 done.\n## Open questions\n- Which colour do you want for the badge?</team-message>') + '\n' + asked + '\n')
  const stop = () => spawnSync('node', [join(BIN, 'taskgate.mjs'), '--team', w.teamId, '--name', 'lead', '--reads-only', '--event', 'stop'], { input: JSON.stringify({ transcript_path: tp, cwd: w.dir }), encoding: 'utf8', env: w.env })
  assert.equal(stop().stdout.includes('block'), false)
  writeFileSync(tp, user('<team-message from="dev">T11 done. All green.</team-message>') + '\n'); assert.equal(stop().stdout.includes('block'), false)
})

await t('an answer to a member\'s own question goes straight to that member, batched per asker; the lead gets an FYI, not a message', () => {
  const ago = (sec) => new Date(Date.now() - sec * 1000).toISOString(), f = join(w.dir, 'questions.json')
  const q = (id, from, extra = {}) => ({ id, q: 'Which colour for badge ' + id + '?', status: 'answered', answer: 'Blue', answeredAt: ago(40), delivered: false, options: ['Blue', 'Red'], default: 'Blue', reversible: true, from, by: from, at: ago(900), ...extra })
  writeFileSync(f, JSON.stringify([q('Q71', 'dev'), q('Q72', 'dev', { answer: 'Red' }), q('Q73', 'lead'), q('Q74', 'carol', { answeredAt: ago(5) }), q('Q75', 'carol', { status: 'open', answer: undefined, answeredAt: undefined, delivered: undefined })])) // carol still has Q75 open, so her fresh Q74 keeps the debounce (T190)
  const n = w.callArgs().length; watch(w)
  const sent = w.callArgs().slice(n).filter((c) => c[0] === 'send')
  const toDev = sent.filter((c) => c[1] === dev), toLead = sent.filter((c) => c[1] === lead)
  assert.equal(toDev.length, 1, JSON.stringify(sent)); assert.match(toDev[0][2], /2 answers from the person/); assert.ok(toDev[0][2].includes('Q71') && toDev[0][2].includes('Q72') && !toDev[0][2].includes('Q74') && !/asked by/.test(toDev[0][2]), 'dev gets its own two answers, not a fresh one from another asker')
  assert.equal(toLead.length, 1, 'the lead gets only its own question'); assert.match(toLead[0][2], /Answer to Q73/); assert.ok(!toLead[0][2].includes('Q71'))
  const qs = JSON.parse(readFileSync(f, 'utf8')); assert.deepEqual(qs.map((x) => [x.id, x.delivered]), [['Q71', true], ['Q72', true], ['Q73', true], ['Q74', false], ['Q75', undefined]])
  const fy = JSON.parse(readFileSync(join(w.dir, 'fyi.json'), 'utf8')); assert.ok(fy.some((x) => x.to === 'lead' && /Q71 answered "Blue", sent to dev/.test(x.text) && /Q72/.test(x.text)), JSON.stringify(fy))
  watch(w); assert.equal(w.callArgs().slice(n).filter((c) => c[0] === 'send' && c[1] === dev).length, 1, 'not repeated')
})
await t('an answer to a member that is not running falls back to the lead, with who asked', () => {
  const f = join(w.dir, 'questions.json'), ago = (sec) => new Date(Date.now() - sec * 1000).toISOString()
  writeFileSync(f, JSON.stringify([{ id: 'Q80', q: 'Ship it?', status: 'answered', answer: 'Yes', answeredAt: ago(60), delivered: false, from: 'ghost', by: 'ghost', at: ago(900) }]))
  const n = w.callArgs().length; watch(w); const toLead = w.callArgs().slice(n).filter((c) => c[0] === 'send' && c[1] === lead)
  assert.equal(toLead.length, 1); assert.match(toLead[0][2], /Q80.*asked by ghost: Yes/)
})
await t('lead Stop check reads mid-turn reports: a team-message beside a tool result, a text block after one, and an attachment all count', () => {
  const stop = (tp) => spawnSync('node', [join(BIN, 'taskgate.mjs'), '--team', w.teamId, '--name', 'lead', '--reads-only', '--event', 'stop'], { input: JSON.stringify({ transcript_path: tp, cwd: w.dir }), encoding: 'utf8', env: w.env })
  const U = (content, extra = {}) => JSON.stringify({ type: 'user', message: { role: 'user', content }, ...extra }), A = (command) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash', input: { command } }] } })
  const result = { type: 'tool_result', tool_use_id: 'x', content: 'ok' }, mid = (n, q) => '<hc from="t1 dev"><team-message from="dev">T' + n + ' done.\n## Open questions\n- ' + q + '</team-message></hc>'
  const run = (name, lines) => { const tp = join(w.dir, name + '.jsonl'); writeFileSync(tp, lines.join('\n') + '\n'); return stop(tp) }
  const a = run('m1', [U('please look at the board'), A('team board'), U([result, { type: 'text', text: mid(1, 'Do you want the flag on by default?') }])])
  assert.match(a.stdout, /"decision":"block"/); assert.match(a.stdout, /flag on by default/)
  const b = run('m2', [U('go'), A('team board'), U([result]), A('git log'), U([{ type: 'text', text: mid(2, 'Should the colour be red or blue?') }, result])])
  assert.match(b.stdout, /red or blue/)
  const c = run('m3', [U('go'), A('team board'), JSON.stringify({ type: 'attachment', attachment: { type: 'queued_command', prompt: mid(3, 'Would you like a second badge style?') } })])
  assert.match(c.stdout, /second badge style/)
})
await t('lead Stop check: a mid-turn report is covered by a team ask after it, but not by one before it; a plain "?" in a tool result is ignored', () => {
  const stop = (tp) => spawnSync('node', [join(BIN, 'taskgate.mjs'), '--team', w.teamId, '--name', 'lead', '--reads-only', '--event', 'stop'], { input: JSON.stringify({ transcript_path: tp, cwd: w.dir }), encoding: 'utf8', env: w.env })
  const U = (content) => JSON.stringify({ type: 'user', message: { role: 'user', content } }), A = (command) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash', input: { command } }] } })
  const result = { type: 'tool_result', tool_use_id: 'x', content: 'Do you want this? (a grep hit)' }, mid = (q) => '<team-message from="dev">T4 done.\n## Open questions\n- ' + q + '</team-message>'
  const run = (name, lines) => { const tp = join(w.dir, name + '.jsonl'); writeFileSync(tp, lines.join('\n') + '\n'); return stop(tp) }
  assert.equal(run('n1', [U('go'), A('team ask "Which storage should we use?" --options a|b'), U([result, { type: 'text', text: mid('Which storage should we use here?') }])]).stdout.includes('block'), true, 'ask came before the report')
  assert.equal(run('n2', [U('go'), U([result, { type: 'text', text: mid('Do you want dark mode as well?') }]), A('team ask "Dark mode as well?" --options a|b')]).stdout.includes('block'), false, 'ask came after')
  assert.equal(run('n3', [U('go'), A('grep x'), U([result])]).stdout.includes('block'), false)
})
await t('T218: team ask --style card stores the headline, why, options and what each does; the asker picks the style', () => {
  const r = w.as(lead, 'ask', '--style', 'card', '--headline', 'Let linked teams talk?', '--why', 'Teams cannot reach each other today.', '--option', 'Yes :: leads message each other', '--option', 'No :: nothing changes', '--default', 'Yes', '--reversible', 'yes', '--deadline', '2h')
  assert.equal(r.status, 0, r.stderr + r.stdout); const j = JSON.parse(r.stdout); assert.equal(j.style, 'card')
  const q = JSON.parse(w.as(lead, 'questions').stdout).find((x) => x.id === j.asked)
  assert.equal(q.q, 'Let linked teams talk?'); assert.equal(q.style, 'card'); assert.equal(q.why, 'Teams cannot reach each other today.'); assert.deepEqual(q.options, ['Yes', 'No']); assert.deepEqual(q.notes, ['leads message each other', 'nothing changes']); assert.equal(q.default, 'Yes'); assert.ok(!q.multi)
  w.as(lead, 'ask', 'withdraw', q.id, 'test cleanup')
})
await t('T218: the headline, why, item lengths and the option count are enforced; an ask that does not fit its style is refused and nothing is filed', () => {
  const before = JSON.parse(w.as(lead, 'questions').stdout).length
  const go = (...a) => w.as(lead, 'ask', ...a, '--default', '1', '--reversible', 'yes', '--deadline', '2h')
  let r = go('--style', 'card', '--headline', 'x'.repeat(81), '--option', 'Yes :: a', '--option', 'No :: b'); assert.notEqual(r.status, 0); assert.match(r.stderr, /headline is 81 characters; at most 80/)
  r = go('--style', 'card', '--headline', 'Go?', '--why', 'y'.repeat(201), '--option', 'Yes :: a', '--option', 'No :: b'); assert.match(r.stderr, /--why is 201 characters; at most 200/)
  r = go('--style', 'card', '--headline', 'Go?', '--option', 'Yes', '--option', 'No :: b'); assert.match(r.stderr, /option 1 does not say what happens/)
  r = go('--style', 'card', '--headline', 'Go?', ...['a', 'b', 'c', 'd', 'e'].flatMap((x) => ['--option', x + ' :: n'])); assert.match(r.stderr, /a card has 2-4 options; this has 5 \(more choices: --style checklist/)
  r = go('--style', 'card', '--multi', '--headline', 'Go?', '--option', 'Yes :: a', '--option', 'No :: b'); assert.match(r.stderr, /a card is one choice/)
  r = go('--style', 'checklist', '--headline', 'Pick', '--option', 'a', '--option', 'b'); assert.match(r.stderr, /a checklist has 3-12 items; this has 2/)
  r = go('--style', 'checklist', '--headline', 'Pick', '--option', 'z'.repeat(71), '--option', 'b', '--option', 'c'); assert.match(r.stderr, /item 1 label is 71 characters; at most 70/)
  r = go('--style', 'table', '--headline', 'Pick', '--option', 'a :: 1', '--option', 'b :: 2'); assert.match(r.stderr, /--style is card .* or checklist/)
  assert.equal(JSON.parse(w.as(lead, 'questions').stdout).length, before, 'nothing filed')
})
await t('T218: a checklist is multi-select, takes a range as its recommendation, keeps the long text under details, and is answered with picks', () => {
  const det = join(w.dir, 'q-details.md'); writeFileSync(det, 'Spec: specs/enforce.md')
  const r = w.as(lead, 'ask', 'The long original text of the question.', '--style', 'checklist', '--headline', 'Which rules should code enforce?', '--details', det, ...['Worktrees from installed :: not origin/main', 'team test', 'Block AskUserQuestion', 'Set git author'].flatMap((x) => ['--option', x]), '--default', '1-3', '--reversible', 'yes', '--deadline', '2h')
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const q = JSON.parse(w.as(lead, 'questions').stdout).find((x) => x.id === JSON.parse(r.stdout).asked)
  assert.equal(q.style, 'checklist'); assert.equal(q.multi, true); assert.equal(q.default, 'Worktrees from installed + team test + Block AskUserQuestion'); assert.equal(q.details, 'The long original text of the question.\n\nSpec: specs/enforce.md')
  const a = w.as(lead, 'answer', q.id, '1,4'); assert.equal(a.status, 0, a.stderr + a.stdout)
  const after = JSON.parse(readFileSync(join(w.dir, 'questions.json'), 'utf8')).find((x) => x.id === q.id); assert.equal(after.status, 'answered'); assert.match(String(after.answer), /Worktrees from installed/); assert.match(String(after.answer), /Set git author/)
})
await t('T218/T223: without --style a single choice is a card and --multi a checklist; a plain --options ask is shaped too', () => {
  const r = w.as(lead, 'ask', '--headline', 'Ship it?', '--option', 'Yes :: it ships', '--option', 'No :: it waits', '--default', 'Yes', '--reversible', 'yes', '--deadline', '2h'); assert.equal(r.status, 0, r.stderr)
  const j = JSON.parse(r.stdout); assert.equal(j.style, 'card'); assert.match(j.note, /Shown as a card \(from a single choice; --style picks another\)/)
  const m = w.as(lead, 'ask', '--headline', 'Pick any', '--multi', '--option', 'a', '--option', 'b', '--option', 'c', '--default', 'all', '--reversible', 'yes', '--deadline', '2h'); assert.equal(JSON.parse(m.stdout).style, 'checklist')
  const o = w.as(lead, 'ask', 'Plain old question?', ...ASK); assert.equal(o.status, 0, o.stderr); const oq = JSON.parse(w.as(lead, 'questions').stdout).find((x) => x.id === JSON.parse(o.stdout).asked)
  assert.equal(oq.style, 'card'); assert.equal(oq.q, 'Plain old question?'); assert.deepEqual(oq.options, ['Yes', 'No']); assert.equal(oq.notes, undefined)
  for (const id of [j.asked, JSON.parse(m.stdout).asked, oq.id]) w.as(lead, 'ask', 'withdraw', id, 'test cleanup')
})
await t('T223: a long question without --headline is refused with its length and a --headline/--why example; with --headline it files', () => {
  const long = 'Should the watchdog wait for every member to go idle before it sends the lead one combined answer message?'
  const r = w.as(lead, 'ask', long, ...ASK); assert.notEqual(r.status, 0); assert.match(r.stderr, new RegExp('the question is ' + long.length + ' characters; a headline is at most 80')); assert.match(r.stderr, /--headline/); assert.match(r.stderr, /--why/)
  assert.ok(!JSON.parse(w.as(lead, 'questions').stdout).some((x) => x.q === long), 'nothing filed')
  const ok = w.as(lead, 'ask', long, '--headline', 'Wait for idle before sending answers?', ...ASK); assert.equal(ok.status, 0, ok.stderr)
  const q = JSON.parse(w.as(lead, 'questions').stdout).find((x) => x.id === JSON.parse(ok.stdout).asked); assert.equal(q.style, 'card'); assert.equal(q.q, 'Wait for idle before sending answers?'); assert.equal(q.details, long)
  const m = w.as(lead, 'ask', 'Which two?', '--multi', '--options', 'a|b', '--default', 'all', '--reversible', 'yes', '--deadline', '2h'); assert.equal(m.status, 0, m.stderr); assert.equal(JSON.parse(m.stdout).style, 'checklist')
  for (const id of [q.id, JSON.parse(m.stdout).asked]) w.as(lead, 'ask', 'withdraw', id, 'test cleanup')
})
await t('T223: task done --ask with plain --options is shaped as a card', () => {
  const id = fresh('t223')
  const r = w.as(dev, 'task', 'done', id, 'Built it.', '--ask', 'Rename the flag?', ...ASK); assert.equal(r.status, 0, r.stderr + r.stdout)
  const q = JSON.parse(w.as(lead, 'questions').stdout).find((x) => x.q === 'Rename the flag?'); assert.ok(q, 'filed'); assert.equal(q.style, 'card'); assert.deepEqual(q.options, ['Yes', 'No'])
  w.as(lead, 'ask', 'withdraw', q.id, 'test cleanup')
})
await t('T226: team questions prints an old stored question as its headline with the rest under details', () => {
  const qf = join(w.dir, 'questions.json'), all = JSON.parse(readFileSync(qf, 'utf8'))
  const long = 'Shipped feat/x and installed it (abc1234; all suites passed). Release it? Release pushes and opens the PR.'
  writeFileSync(qf, JSON.stringify([...all, { id: 'Q900', status: 'open', q: long, options: ['Release', 'Not yet'], default: 'Not yet', reversible: false, from: 'lead' }]))
  const q = JSON.parse(w.as(lead, 'questions').stdout).find((x) => x.id === 'Q900'); assert.equal(q.style, 'card'); assert.equal(q.q, 'Shipped feat/x and installed it (abc1234; all suites passed).'); assert.equal(q.details, 'Release it? Release pushes and opens the PR.'); assert.equal(q.converted, undefined)
  writeFileSync(qf, JSON.stringify(all))
})
await t('T218: team report --ask passes the structured fields on to team ask', () => {
  const r = w.as(dev, 'report', 'status so far', '--ask', 'Keep the old flag?', '--style', 'card', '--option', 'Keep :: nothing changes', '--option', 'Drop :: removed next release', '--default', 'Keep', '--reversible', 'yes', '--deadline', '2h')
  assert.equal(r.status, 0, r.stderr + r.stdout)
  const q = JSON.parse(w.as(lead, 'questions').stdout).find((x) => x.q === 'Keep the old flag?'); assert.ok(q, 'filed'); assert.equal(q.style, 'card'); assert.deepEqual(q.notes, ['nothing changes', 'removed next release'])
  w.as(lead, 'ask', 'withdraw', q.id, 'test cleanup')
})
await t('lead Stop check with the real shapes: reports wrapped in pasted_content (turn start as a string, mid-turn as an attachment queued_command) do not end the walk-back', () => {
  const stop = (tp) => spawnSync('node', [join(BIN, 'taskgate.mjs'), '--team', w.teamId, '--name', 'lead', '--reads-only', '--event', 'stop'], { input: JSON.stringify({ transcript_path: tp, cwd: w.dir }), encoding: 'utf8', env: w.env })
  const U = (content) => JSON.stringify({ type: 'user', message: { role: 'user', content } }), A = (command) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash', input: { command } }] } })
  const wrap = (from, body) => '\n<pasted_content id="3ecb">\n<hc from="t1f0 ' + from + '"><team-message from="' + from + '">' + body + '</team-message></hc>\n</pasted_content id="3ecb">', att = (prompt) => JSON.stringify({ type: 'attachment', attachment: { type: 'queued_command', prompt } })
  const run = (name, lines) => { const tp = join(w.dir, name + '.jsonl'); writeFileSync(tp, lines.join('\n') + '\n'); return stop(tp) }
  const withQ = wrap('dev', 'T20 done.\n## Open questions\n- Do you want the badge in blue?'), withQ2 = wrap('dev', 'T20 done.\n## Open questions\n- Do you want the icon in green?'), plain = wrap('dev', 'T21 done. All green.')
  const a = run('p1', [U('earlier real message'), U(withQ), A('team board'), U(plain)])
  assert.match(a.stdout, /badge in blue/, 'a wrapped string report after the first one must not hide it')
  const b = run('p2', [U('earlier real message'), U(withQ2), A('team board'), att(plain), A('git log'), att(wrap('dev', 'T22 done.'))])
  assert.match(b.stdout, /icon in green/, 'wrapped attachment reports after it')
  const c = run('p3', [U('real'), A('team board'), att(wrap('dev', 'T23 done.\n- Should we ship it today?'))]); assert.match(c.stdout, /ship it today/)
  assert.equal(run('p4', [U('earlier real message'), U(plain), A('team board'), att(plain)]).stdout.includes('block'), false, 'wrapped reports without questions do not block')
})
console.log('questions: ' + passed + ' tests passed')
