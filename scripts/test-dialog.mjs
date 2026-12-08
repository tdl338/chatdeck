#!/usr/bin/env node
// Tests for the fallback that shows the terminal's text when a dialog can't be parsed (mods/chatdeck/bin/dialog.mjs).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { rawDialog } from '../mods/chatdeck/bin/dialog.mjs'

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

t('the toast carries an identical copy (a mod cannot import from another)', () => {
  assert.equal(readFileSync(new URL('../mods/chatdeck-toast/dialog.mjs', import.meta.url), 'utf8'), readFileSync(new URL('../mods/chatdeck/bin/dialog.mjs', import.meta.url), 'utf8'))
})

process.stdout.write(passed + ' tests passed' + (process.exitCode ? ', some FAILED' : '') + '\n')
