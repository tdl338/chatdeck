#!/usr/bin/env node
// Tests for the fallback that shows the terminal's text when a dialog can't be parsed (mods/chatdeck/bin/dialog.mjs).
import './lib-testenv.mjs' // T211: first, before any Chatdeck module reads the environment
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { looksLikeDialog, rawDialog, parseDialog, promptColumn, cleanQuestion } from '../mods/chatdeck/bin/dialog.mjs'

let passed = 0
const t = (name, fn) => { try { fn(); passed++ } catch (e) { process.stderr.write('FAIL ' + name + '\n' + (e.stack || e) + '\n'); process.exitCode = 1 } }

const permission = `
 ╭──────────────────────────────────────────────╮
 │ Bash command                                 │
 │                                              │
 │   mvn -q test -Dtest=UserSummaryControllerTest │
 │   Run the focused controller tests           │
 │                                              │
 │ Do you want to proceed?                      │
 │   Yes, and don't ask again for mvn commands  │
 │   No, and tell Claude what to do differently │
 ╰──────────────────────────────────────────────╯
 ⏵⏵ accept edits on (shift+tab to cycle)
`
t('nothing on screen gives nothing', () => { for (const x of ['', '   \n\n  ', null, undefined, '────────\n────']) assert.equal(rawDialog(x), null, JSON.stringify(x)) })
t('a dialog the parser would miss still shows its question and what it is about', () => {
  const d = rawDialog(permission)
  assert.equal(d.raw, true); assert.deepEqual(d.options, [])
  assert.equal(d.question, 'Do you want to proceed?')
  assert.match(d.context, /mvn -q test -Dtest=UserSummaryControllerTest/); assert.match(d.context, /Yes, and don't ask again/)
})
t('box drawing, rules and Claude Code\'s footer are removed', () => {
  const d = rawDialog(permission)
  assert.ok(!/[│╭╮╰╯─]/.test(d.context)); assert.ok(!/accept edits|shortcuts/.test(d.context))
})
t('indentation is trimmed to the least indented line, relative indentation kept', () => {
  const d = rawDialog('      Question here?\n        detail line\n')
  assert.deepEqual(d.context.split('\n'), ['Question here?', '  detail line'])
})
t('only the last lines of a long screen are kept (the dialog is at the bottom)', () => {
  const screen = Array.from({ length: 80 }, (_, i) => 'old output line ' + i).join('\n') + '\nShould I delete the branch?\n  1) yes\n  2) no\n'
  const d = rawDialog(screen)
  assert.equal(d.context.split('\n').length, 16); assert.equal(d.question, 'Should I delete the branch?'); assert.ok(!d.context.includes('old output line 10\n'))
  assert.equal(rawDialog(screen, 4).context.split('\n').length, 4)
})
t('without a question mark the last line stands in for the question', () => {
  assert.equal(rawDialog('Enter the file name\nname: _').question, 'name: _')
})
t('a very long line is cut, a screen of only chrome gives nothing', () => {
  assert.ok(rawDialog('x'.repeat(500) + '?').context.length <= 200)
  assert.equal(rawDialog('⏵⏵ accept edits on\n? for shortcuts\n'), null)
})

// ---- parseDialog: a permission prompt beside a side-by-side diff (two columns separated by │) ----
const row = (a, b, w = 64) => ' │ ' + a.padEnd(w) + ' │ ' + b
const prompt = ['Edit file', 'mods/chatdeck/bin/stats.mjs', '', 'Do you want to make this edit?', '❯ 1. Yes', "  2. Yes, allow all edits during this session (shift+tab)", '  3. No, and tell Claude what to do differently']
const diff = ["241 -  const lead = convs.find((c) => c.lead), leadModel = lead && (() => { const k = {", '241 +  const { entries, info } = gather(team, now)', "248 +  x.label).join(', ') || 'none')); from = m.t }", '249 +  const wins = windowsOf({ from, to: now })', '', '', '']
const lead = 'Some earlier agent text.\n\n ' + '─'.repeat(90) + '\n'
const promptLeft = lead + prompt.map((p, i) => row(p, diff[i])).join('\n') + '\n'
const promptRight = lead + prompt.map((p, i) => row(diff[i].slice(0, 64), p)).join('\n') + '\n'
for (const [name, screen] of [['the diff on the right', promptLeft], ['the diff on the left', promptRight]]) {
  t('two columns, ' + name + ': only the prompt column is read, with a clean question, context and whole options', () => {
    const d = parseDialog(screen)
    assert.equal(d.question, 'Do you want to make this edit?')
    assert.deepEqual(d.options.map((o) => o.key + ':' + o.label), ['1:Yes', '2:Yes, allow all edits during this session (shift+tab)', '3:No, and tell Claude what to do differently'])
    assert.equal(d.options[0].selected, true)
    assert.match(d.context, /mods\/chatdeck\/bin\/stats\.mjs/); assert.ok(!/from = m\.t|const lead|gather\(team|windowsOf|\b24\d [+-]/.test(d.context + d.question + d.options.map((o) => o.label).join(' ')), d.context)
  })
}
t('the prompt column is found from the separators next to the selector; none beside it means no column', () => {
  const raw = promptLeft.split('\n'), c = promptColumn(raw)
  assert.deepEqual(c, { from: 1, to: 68 })
  assert.equal(promptColumn(['Do you want to proceed?', '❯ 1. Yes', '  2. No']), null); assert.equal(promptColumn(['nothing here']), null)
  // a table in the agent's reply well above the prompt is not taken for a column, and a long option stays whole
  const table = ['│ a │ b │', '│ c │ d │', '│ e │ f │', '│ g │ h │', '', '', '', '', '', 'Do you want to proceed?', "❯ 1. Yes, and don't ask again for commands starting with a very long prefix here", '  2. No']
  assert.equal(promptColumn(table), null); assert.equal(parseDialog(table.join('\n')).options[0].label, "Yes, and don't ask again for commands starting with a very long prefix here")
})
t('a question line that picked up diff text keeps only the question; diff rows (number, + or -) are left out of the context', () => {
  assert.equal(cleanQuestion("x.label).join(', ') || 'none')); from = m.t } Do you want to proceed?"), 'Do you want to proceed?')
  assert.equal(cleanQuestion('Which file should I edit?'), 'Which file should I edit?'); assert.equal(cleanQuestion(null), null)
  const merged = ['Bash command', '', '248 + x = 1', '241 -  const lead = a', "  x.label).join(', ') || 'none')); from = m.t } Do you want to proceed?", '❯ 1. Yes', '  2. No'].join('\n')
  const d = parseDialog(merged)
  assert.equal(d.question, 'Do you want to proceed?'); assert.deepEqual(d.options.map((o) => o.label), ['Yes', 'No'])
  assert.ok(!/const lead/.test(d.context || ''))
})
t('a plain one-column prompt reads as before', () => {
  const d = parseDialog(permission.replace('│   Yes, and', '│ ❯ 1. Yes, and').replace('│   No, and', '│   2. No, and'))
  assert.equal(d.question, 'Do you want to proceed?'); assert.equal(d.options.length, 2); assert.match(d.context, /mvn -q test/)
})

t('a long multi-line command keeps every line, whole, in order, without the dotted rule', () => {
  const cmd = ['cd $HOME/Projects/chatdeck && S=/private/tmp/claude-501/s/987471404670/scratchpad && APP=$HOME/.config/herdr-app', 'echo "$S" > $S/out.txt; cp -R $APP/mods/chatdeck $S/backup-$(date +%s) && git status --short', 'for f in mods/chatdeck/bin/*.mjs; do node --check "$f" || exit 1; done', 'git stash list && git log --oneline | head -3']
  const screen = [' ' + '─'.repeat(110), ' Bash command', '', '   Verify branch tip, install changes, restore install backup', ' ' + '╌'.repeat(108), ...cmd.map((c) => '   ' + c), ' ' + '╌'.repeat(108), '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No'].join('\n')
  const d = parseDialog(screen), rows = d.context.split('\n').map((r) => r.trim())
  assert.equal(d.question, 'Do you want to proceed?')
  for (const c of cmd) assert.ok(rows.includes(c), c)
  assert.ok(!rows.some((r) => /^[╌.·\s]+$/.test(r) && r.trim()), 'no dotted rule'); assert.ok(rows.indexOf(cmd[0]) < rows.indexOf(cmd[3]))
  assert.match(rows[0], /Bash command/)
  const dots = parseDialog(screen.replace(/╌+/g, (m) => '.'.repeat(m.length))); assert.ok(!dots.context.split('\n').some((r) => /^\.+$/.test(r.trim())))
})

t('a numbered menu whose options have long descriptions still reads (self-heal miss)', () => {
  const desc = ['       a description line'].concat(Array(6).fill('       more description'))
  const scr = ['────────────', '  What should live here?', '  ❯ 1. First', ...desc, '    2. Second', ...desc, '    3. Type something else', '', '  Enter to select · Esc to cancel'].join('\n')
  const d = parseDialog(scr)
  assert.equal(d.options.length, 3); assert.equal(d.question, 'What should live here?')
})

t('an input box with a notice is not a dialog; a menu is', () => {
  assert.equal(looksLikeDialog('❯ Install\n\n∷ Login reached its time limit\n────\n❯ Once fixed, resend your message\n────\n  ⏵⏵ auto mode on'), false)
  assert.equal(looksLikeDialog('  ❯ 1. Yes\n    2. No'), true)
  assert.equal(looksLikeDialog('  Enter to select · Esc to cancel'), true)
})

t('the toast carries an identical copy (a mod cannot import from another)', () => {
  assert.equal(readFileSync(new URL('../mods/chatdeck-toast/dialog.mjs', import.meta.url), 'utf8'), readFileSync(new URL('../mods/chatdeck/bin/dialog.mjs', import.meta.url), 'utf8'))
})

process.stdout.write(passed + ' tests passed' + (process.exitCode ? ', some FAILED' : '') + '\n')
