// Git for the tests: runs it in a folder and gives what it says; anything but success fails the test.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
export const g = (d, ...a) => { const r = spawnSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.invalid', ...a], { cwd: d, encoding: 'utf8' }); assert.equal(r.status, 0, 'git ' + a.join(' ') + ': ' + r.stderr); return r.stdout.trim() }
