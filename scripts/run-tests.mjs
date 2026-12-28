#!/usr/bin/env node
// Runs every scripts/test-*.mjs, a few at a time, and shows the output of those that fail. Used by CI; the same by hand:
//   node scripts/run-tests.mjs [name...] [--jobs n]     (name: "coord" for test-coord.mjs)
import { readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { availableParallelism } from 'node:os'
import { spawn } from 'node:child_process'
const dir = dirname(fileURLToPath(import.meta.url)), args = process.argv.slice(2), at = args.indexOf('--jobs')
const jobs = at >= 0 ? Math.max(1, Number(args.splice(at, 2)[1]) || 1) : Math.min(4, availableParallelism())
const all = readdirSync(dir).filter((f) => /^test-.*\.mjs$/.test(f)), LONG = ['test-nohc.mjs', 'test-subtasks.mjs', 'test-installdev.mjs'] // first, so none is left running alone
const unknown = args.filter((a) => !all.includes('test-' + a + '.mjs')); if (unknown.length) { console.error('no such test: ' + unknown.join(', ')); process.exit(2) }
const queue = (args.length ? args.map((a) => 'test-' + a + '.mjs') : [...LONG.filter((f) => all.includes(f)), ...all.filter((f) => !LONG.includes(f))]), total = queue.length, failed = []
const one = (f) => new Promise((done) => {
  let out = ''; const c = spawn(process.execPath, [join(dir, f)], { cwd: join(dir, '..'), stdio: ['ignore', 'pipe', 'pipe'] }), timer = setTimeout(() => { out += '\nstopped: still running after 5 minutes'; c.kill('SIGKILL') }, 300000)
  c.stdout.on('data', (d) => { out += d }); c.stderr.on('data', (d) => { out += d })
  // What it printed last arrives after it ended; something it left running may hold that open, so 2 seconds at most.
  c.on('exit', async (code, sig) => { await new Promise((r) => { c.on('close', r); setTimeout(r, 2000).unref() }); clearTimeout(timer); console.log((code === 0 ? 'ok      ' : 'FAILED  ') + f); if (code !== 0) failed.push({ f, out: out.trim() + (sig ? '\n(' + sig + ')' : '') }); done() })
})
await Promise.all(Array.from({ length: jobs }, async () => { while (queue.length) await one(queue.shift()) }))
for (const x of failed) console.log('\n===== ' + x.f + '\n' + x.out.slice(-6000))
console.log('\n' + (total - failed.length) + ' of ' + total + ' test files passed'); process.exit(failed.length ? 1 : 0)
