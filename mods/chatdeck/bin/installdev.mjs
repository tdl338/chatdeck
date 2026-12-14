// team install-dev <branch>: put a tested branch into the local install, safely. All of it is steps that return data; team.mjs prints it.
//   1 tests in a copy of the branch (git archive: nothing is checked out anywhere)   2 each changed file against the install: new / same / clean / differs
//   3 a dry run in a scratch app home with `herdr-app check`   4 a backup of every file about to be replaced   5 the copy (new folders included)
//   6 `herdr-app check` on the real install   7 any failure puts the backup back and says so.
// The installed copy is only ever written in steps 5 and 7, after the first four passed. Needs the person's "allow install" (team.mjs checks).
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, cpSync, readdirSync, rmdirSync, chmodSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'

const git = (repo, args, opts = {}) => { const r = spawnSync('git', ['-C', repo, ...args], { encoding: opts.buffer ? 'buffer' : 'utf8', maxBuffer: 256 * 1024 * 1024 }); return { code: r.status ?? 1, out: opts.buffer ? r.stdout : String(r.stdout || '').trim(), err: String(r.stderr || '').trim() } }
const tail = (s, n = 12) => String(s || '').replace(/\u001b\[[0-9;]*m/g, '').trim().split('\n').slice(-n).join('\n').slice(-1200)
const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')

/** The app to check a mod with: $HERDR_APP_BIN, else herdr-app. */
export const checkBin = () => process.env.HERDR_APP_BIN || 'herdr-app'
export function checkMod(dir, env = process.env) {
  const r = spawnSync(checkBin(), ['check', dir], { encoding: 'utf8', env, timeout: 120000, maxBuffer: 16 * 1024 * 1024 })
  return { ok: r.status === 0, out: tail((r.stdout || '') + (r.stderr || '')) }
}

/** Files under mods/ the branch changed since base: [{ status: 'A'|'M'|'D', path }]. */
export function changedFiles(repo, base, branch) {
  const r = git(repo, ['diff', '--name-status', '--no-renames', base, branch, '--', 'mods'])
  if (r.code) throw new Error('git diff failed: ' + r.err)
  return r.out.split('\n').filter(Boolean).map((l) => { const [s, ...p] = l.split('\t'); return { status: s[0], path: p.join('\t') } })
}
/** A file's mode in the branch (100755 → executable). */
const modeOf = (repo, branch, path) => { const r = git(repo, ['ls-tree', branch, '--', path]); return r.out.split(/\s/)[0] || '100644' }
const blob = (repo, ref, path) => { const r = git(repo, ['show', ref + ':' + path], { buffer: true }); return r.code ? null : r.out }

/** Each changed file against the installed one. new: not installed. same: already the branch's. clean: the install still has the base's version, so the copy replaces nothing of its own.
 *  differs: the install has something else (a hand edit, or another branch): refused unless --force. removed: gone in the branch (listed, left alone). */
export function classify(repo, base, branch, home, files = changedFiles(repo, base, branch)) {
  return files.map((f) => {
    if (f.status === 'D') return { ...f, kind: 'removed' }
    const target = join(home, f.path), mine = blob(repo, branch, f.path)
    if (!existsSync(target)) return { ...f, kind: 'new', exec: modeOf(repo, branch, f.path) === '100755' }
    const inst = readFileSync(target), orig = blob(repo, base, f.path)
    const kind = inst.equals(mine) ? 'same' : orig && inst.equals(orig) ? 'clean' : 'differs'
    return { ...f, kind, exec: modeOf(repo, branch, f.path) === '100755' }
  })
}

/** The branch's tree in a new folder: nothing is checked out in any worktree. */
export function exportTree(repo, ref, dest) {
  mkdirSync(dest, { recursive: true })
  const tarFile = join(dest, '..', 'tree-' + process.pid + '.tar')
  const a = spawnSync('git', ['-C', repo, 'archive', '--format=tar', '-o', tarFile, ref], { encoding: 'utf8' })
  if (a.status) throw new Error('git archive failed: ' + tail(a.stderr))
  const x = spawnSync('tar', ['-xf', tarFile, '-C', dest], { encoding: 'utf8' }); rmSync(tarFile, { force: true })
  if (x.status) throw new Error('tar failed: ' + tail(x.stderr))
}

/** Every scripts/test-*.mjs of the exported tree: [{ name, ok, tail }]. Each runs in its own app home, so none touches the install. */
export function runTests(tree, { timeoutMs = 300000 } = {}) {
  const dir = join(tree, 'scripts'); if (!existsSync(dir)) return []
  return readdirSync(dir).filter((n) => /^test-.*\.mjs$/.test(n)).sort().map((name) => {
    const home = mkdtempSync(join(tmpdir(), 'idev-home-'))
    const r = spawnSync('node', [join(dir, name)], { cwd: tree, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, HERDR_APP_HOME: home, CHATDECK_JEV: 'off', TYPESAFE_API_KEY: '' } })
    rmSync(home, { recursive: true, force: true })
    return { name, ok: r.status === 0, tail: r.status === 0 ? tail(r.stdout, 1) : tail((r.stdout || '') + (r.stderr || ''), 8) }
  })
}

/** The mods a file list touches: mods/<name>/... */
export const modsOf = (files) => [...new Set(files.filter((f) => f.kind !== 'removed').map((f) => f.path.split('/')[1]).filter(Boolean))]

/** A scratch app home holding the installed mods the branch touches with the branch's files on top, checked with herdr-app: what the install would be. */
export function dryRun(repo, branch, home, files) {
  const scratch = mkdtempSync(join(tmpdir(), 'idev-stage-')), res = []
  try {
    for (const m of modsOf(files)) {
      const live = join(home, 'mods', m); if (existsSync(live)) cpSync(live, join(scratch, 'mods', m), { recursive: true })
    }
    for (const f of files) {
      if (f.kind === 'removed') continue
      const to = join(scratch, f.path); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, blob(repo, branch, f.path)); if (f.exec) chmodSync(to, 0o755)
    }
    for (const m of modsOf(files)) { const dir = join(scratch, 'mods', m); if (existsSync(join(dir, 'mod.json'))) res.push({ mod: m, ...checkMod(dir, { ...process.env, HERDR_APP_HOME: scratch }) }) }
  } finally { rmSync(scratch, { recursive: true, force: true }) }
  return res
}

/** The backup of what is about to change: every file replaced, plus a manifest listing what is created, so a rollback can undo both. */
export function backup(home, files, meta, label) {
  const dir = join(home, 'chatdeck-data', 'backups', stamp() + '-' + label.replace(/[^\w.-]+/g, '-'))
  mkdirSync(join(dir, 'files'), { recursive: true })
  const created = [], replaced = []
  for (const f of files) {
    if (f.kind === 'removed' || f.kind === 'same') continue
    const target = join(home, f.path)
    if (existsSync(target)) { const to = join(dir, 'files', f.path); mkdirSync(dirname(to), { recursive: true }); cpSync(target, to); replaced.push(f.path) } else created.push(f.path)
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...meta, at: new Date().toISOString(), replaced, created }, null, 2))
  return { dir, replaced, created }
}

/** The copy. Returns the folders that did not exist (for a rollback). */
export function apply(repo, branch, home, files) {
  const newDirs = []
  for (const f of files) {
    if (f.kind === 'removed' || f.kind === 'same') continue
    const to = join(home, f.path)
    let d = dirname(to); const missing = []
    while (!existsSync(d) && d.startsWith(home) && d !== home) { missing.push(d); d = dirname(d) }
    mkdirSync(dirname(to), { recursive: true }); newDirs.push(...missing)
    writeFileSync(to, blob(repo, branch, f.path)); if (f.exec) chmodSync(to, 0o755)
  }
  return newDirs
}

/** Put the backup back: replaced files return, created files and the folders made for them go. */
export function rollback(home, bak, newDirs = []) {
  for (const p of bak.replaced) { cpSync(join(bak.dir, 'files', p), join(home, p)) }
  for (const p of bak.created) rmSync(join(home, p), { force: true })
  for (const d of [...new Set(newDirs)].sort((a, b) => b.length - a.length)) { try { if (!readdirSync(d).length) rmdirSync(d) } catch {} }
}

/** The whole thing. Options: base (ref), force, dryOnly, skipTests. Returns { ok, steps: [{ step, ok, detail }], backup, stopped }.
 *  It never throws for a failed step: the failed step is the last one in `steps`, and `stopped` says what to do. */
export function installDev(repo, branch, home, opts = {}) {
  // B8: a finished step is journaled (opts.journal, bin/journal.mjs); a rerun of the same work continues after the last finished step.
  const J = opts.journal || null
  const steps = [], step = (name, ok, detail, extra) => { steps.push({ step: name, ok, detail }); if (J) J.record(name, ok, detail, extra); return ok }
  const skip = (name, why) => { steps.push({ step: name, ok: true, detail: 'done in the earlier run' + (why ? ' (' + why + ')' : '') + ': skipped' }); return true }
  const res = (ok, stopped, extra = {}) => ({ ok, steps, stopped, ...extra })
  const ref = git(repo, ['rev-parse', '--verify', '--quiet', branch + '^{commit}'])
  if (ref.code) return res(false, 'no branch or commit "' + branch + '" in this repository')
  const baseRef = opts.base || (git(repo, ['merge-base', 'main', branch]).out)
  if (!baseRef) return res(false, 'no base to compare with: there is no main here; name one with --base <ref>')
  const head = ref.out.slice(0, 9)
  let files; try { files = changedFiles(repo, baseRef, branch) } catch (e) { return res(false, String(e.message)) }
  if (!files.length) return res(false, branch + ' changes nothing under mods/ since ' + baseRef.slice(0, 9) + ': nothing to install')
  // 1 tests
  const resumedPast = (name) => J && J.done(name)
  let tests = [], bad = []
  if (!resumedPast('tests')) {
    const tree = mkdtempSync(join(tmpdir(), 'idev-tree-'))
    try {
      exportTree(repo, branch, join(tree, 'src'))
      tests = opts.skipTests ? [] : runTests(join(tree, 'src'))
    } catch (e) { rmSync(tree, { recursive: true, force: true }); return res(false, String(e.message)) }
    rmSync(tree, { recursive: true, force: true })
    bad = tests.filter((t) => !t.ok)
  }
  if (resumedPast('tests')) skip('tests', 'tests passed')
  else if (!step('tests', !bad.length, opts.skipTests ? 'skipped (--skip-tests)' : tests.length - bad.length + ' of ' + tests.length + ' suites passed' + (bad.length ? '; failed: ' + bad.map((t) => t.name + '\n' + t.tail).join('\n') : ''))) return res(false, 'the branch\'s tests fail; nothing was touched', { tests })
  // 2 files against the install
  const kinds = classify(repo, baseRef, branch, home, files), differ = kinds.filter((k) => k.kind === 'differs')
  const count = (k) => kinds.filter((x) => x.kind === k).length
  const resumedFiles = resumedPast('files')
  if (resumedFiles) skip('files'); else step('files', !differ.length || Boolean(opts.force), kinds.length + ' files: ' + ['new', 'clean', 'same', 'differs', 'removed'].map((k) => count(k) + ' ' + k).join(', ') + (differ.length ? '; differs: ' + differ.map((d) => d.path).join(', ') + (opts.force ? ' (--force: replaced)' : '') : ''))
  if (differ.length && !opts.force && !resumedFiles) return res(false, 'the install has changes the branch does not start from (' + differ.length + ' file' + (differ.length === 1 ? '' : 's') + '). Name the branch the install came from with --base <ref>, or replace them anyway with --force; nothing was touched', { files: kinds })
  const todo = kinds.filter((k) => k.kind !== 'same' && k.kind !== 'removed')
  if (!todo.length && !resumedPast('backup')) return res(true, null, { files: kinds, nothing: true, note: 'the install already has every file of the branch' })
  // 3 dry run
  const resumedDry = resumedPast('dry run')
  const dry = resumedDry ? [] : dryRun(repo, branch, home, kinds), dryBad = dry.filter((d) => !d.ok)
  if (resumedDry) skip('dry run'); else if (!step('dry run', !dryBad.length, 'herdr-app check on a scratch copy: ' + (dry.map((d) => d.mod + (d.ok ? ' ok' : ' FAILED\n' + d.out)).join('; ') || 'no mod to check'))) return res(false, 'the dry run fails; nothing was touched', { files: kinds })
  if (opts.dryOnly) return res(true, null, { files: kinds, dryOnly: true })
  // 4 backup, 5 copy, 6 check, 7 rollback
  let bak, newDirs = []
  try {
    if (resumedPast('backup') && J.data.backup && existsSync(J.data.backup.dir)) { bak = J.data.backup; skip('backup', bak.dir) }
    else { bak = backup(home, kinds, { branch, head, base: baseRef.slice(0, 9) }, branch); step('backup', true, bak.dir + ' (' + bak.replaced.length + ' replaced, ' + bak.created.length + ' new)', { backup: bak }) }
    if (resumedPast('copy')) skip('copy')
    else { newDirs = apply(repo, branch, home, kinds); step('copy', true, todo.length + ' files copied' + (newDirs.length ? ', ' + newDirs.length + ' new folders' : '')) }
    // After a resumed run the folders made by the interrupted copy are the parents of the files it created.
    if (!newDirs.length) newDirs = bak.created.map((c) => dirname(join(home, c)))
    const real = modsOf(kinds).map((m) => ({ mod: m, ...(existsSync(join(home, 'mods', m, 'mod.json')) ? checkMod(join(home, 'mods', m), { ...process.env, HERDR_APP_HOME: home }) : { ok: true, out: 'no mod.json' }) })), realBad = real.filter((r) => !r.ok)
    if (step('check', !realBad.length, 'herdr-app check on the install: ' + real.map((r) => r.mod + (r.ok ? ' ok' : ' FAILED\n' + r.out)).join('; '))) return res(true, null, { files: kinds, backup: bak.dir, head })
    throw new Error('herdr-app check failed on the install')
  } catch (e) {
    if (!bak) return res(false, 'could not back up (' + String(e.message).slice(0, 160) + '); nothing was touched')
    let back = null; try { rollback(home, bak, newDirs); back = modsOf(kinds).map((m) => ({ mod: m, ...(existsSync(join(home, 'mods', m, 'mod.json')) ? checkMod(join(home, 'mods', m), { ...process.env, HERDR_APP_HOME: home }) : { ok: true, out: '' }) })) } catch (e2) { step('rollback', false, String(e2.message).slice(0, 200)); return res(false, 'FAILED and the rollback failed: restore by hand from ' + bak.dir, { files: kinds, backup: bak.dir }) }
    if (J) J.forget('backup', 'copy', 'check')   // the install is back as it was: a rerun backs up and copies again
    step('rollback', back.every((b) => b.ok), 'restored from ' + bak.dir + '; herdr-app check afterwards: ' + back.map((b) => b.mod + (b.ok ? ' ok' : ' FAILED')).join(', '))
    return res(false, String(e.message).slice(0, 200) + '. The install was put back from the backup', { files: kinds, backup: bak.dir, rolledBack: true })
  }
}

export function installText(branch, r) {
  const L = ['install-dev ' + branch + ': ' + (r.ok ? (r.dryOnly ? 'dry run passed, nothing installed' : r.nothing ? 'nothing to do' : 'installed') : 'NOT installed')]
  for (const s of r.steps) L.push((s.ok ? '  ok    ' : '  FAIL  ') + s.step + ': ' + s.detail.replace(/\n/g, '\n        '))
  if (r.note) L.push('  ' + r.note)
  if (r.stopped) L.push(r.stopped)
  if (r.ok && r.backup && !r.dryOnly) L.push('Restart Chatdeck to load it. Back to the old version: copy ' + r.backup + '/files back over the install (the manifest.json beside it lists the files).')
  return L.join('\n')
}
