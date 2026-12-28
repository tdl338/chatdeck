#!/usr/bin/env node
// Publishes the version in mods/chatdeck/mod.json as a tagged GitHub release, with its CHANGELOG section as the notes.
//   node scripts/release.mjs [--dry]
// Before: move the Unreleased notes under "## <version> (<date>)", set "version" in mods/chatdeck/mod.json, merge to main.
import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dry = process.argv.includes('--dry')
const run = (cmd, args) => { const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8' }); return { code: r.status, out: (r.stdout || '') + (r.stderr || '') } }
const fail = (m) => { process.stderr.write('release: ' + m + '\n'); process.exit(1) }

const version = JSON.parse(readFileSync(join(root, 'mods', 'chatdeck', 'mod.json'), 'utf8')).version
if (!/^\d+\.\d+\.\d+$/.test(version || '')) fail('mods/chatdeck/mod.json has no version like 0.2.0')
const log = readFileSync(join(root, 'CHANGELOG.md'), 'utf8').split('\n')
const start = log.findIndex((l) => l.startsWith('## ' + version + ' ') || l === '## ' + version)
if (start < 0) fail('CHANGELOG.md has no "## ' + version + '" section')
const end = log.findIndex((l, i) => i > start && l.startsWith('## '))
const notes = log.slice(start + 1, end < 0 ? undefined : end).join('\n').trim()
if (!notes) fail('the ' + version + ' section in CHANGELOG.md is empty')
if (run('git', ['status', '--porcelain']).out.trim()) fail('the working tree has uncommitted changes')
if (run('git', ['rev-parse', '--abbrev-ref', 'HEAD']).out.trim() !== 'main') fail('release from main')
run('git', ['fetch', 'origin', 'main', '--tags'])
const head = run('git', ['rev-parse', 'HEAD']).out.trim()
if (head !== run('git', ['rev-parse', 'origin/main']).out.trim()) fail('main is not the same as origin/main: pull first')
if (run('git', ['rev-parse', '-q', '--verify', 'refs/tags/v' + version]).code === 0) fail('v' + version + ' is already released')
const file = join(tmpdir(), 'chatdeck-release-' + version + '.md')
writeFileSync(file, notes + '\n')
if (dry) { process.stdout.write('Would release v' + version + ' with these notes:\n\n' + notes + '\n'); process.exit(0) }
const r = run('gh', ['release', 'create', 'v' + version, '--title', 'Chatdeck ' + version, '--notes-file', file, '--target', head] /* the commit just checked, not whatever main is by then */)
if (r.code !== 0) fail(r.out.trim())
process.stdout.write(r.out)
