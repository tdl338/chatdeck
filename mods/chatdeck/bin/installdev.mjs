// team install-dev <branch>: put a tested branch into the local install, safely. All of it is steps that return data; team.mjs prints it.
// Files: the branch's changes under mods/ and layouts/ (T168), each written to the same path under the app home.
//   1 tests in a copy of the branch (git archive: nothing is checked out anywhere)   2 each changed file against the install: new / same / clean / differs
//   3 a dry run in a scratch app home with `herdr-app check`   4 a backup of every file about to be replaced   5 the copy (new folders included)
//   6 `herdr-app check` on the real install, then a smoke render of every part (failed parts go to self-heal as render-error)   7 any failure puts the backup back and says so.
// The installed copy is only ever written in steps 5 and 7, after the first four passed. Needs the person's "allow install" (team.mjs checks).
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, cpSync, readdirSync, rmdirSync, chmodSync, statSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { openSync, closeSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { smoke } from './smoke.mjs'
import { unhandled } from './unhandled.mjs'

const git = (repo, args, opts = {}) => { const r = spawnSync('git', ['-C', repo, ...args], { encoding: opts.buffer ? 'buffer' : 'utf8', maxBuffer: 256 * 1024 * 1024 }); return { code: r.status ?? 1, out: opts.buffer ? r.stdout : String(r.stdout || '').trim(), err: String(r.stderr || '').trim() } }
const tail = (s, n = 12) => String(s || '').replace(/\u001b\[[0-9;]*m/g, '').trim().split('\n').slice(-n).join('\n').slice(-1200)
const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')

/** The app to check a mod with: $HERDR_APP_BIN, else herdr-app. */
export const checkBin = () => process.env.HERDR_APP_BIN || 'herdr-app'
export function checkMod(dir, env = process.env) {
  const r = spawnSync(checkBin(), ['check', dir], { encoding: 'utf8', env, timeout: 120000, maxBuffer: 16 * 1024 * 1024 })
  return { ok: r.status === 0, out: tail((r.stdout || '') + (r.stderr || '')) }
}

/** Files under mods/ and layouts/ (T168: Herdr reads <home>/layouts/<name>.json) the branch changed since base: [{ status: 'A'|'M'|'D', path }]. */
export function changedFiles(repo, base, branch) {
  const r = git(repo, ['-c', 'core.quotePath=false', 'diff', '--name-status', '--no-renames', base, branch, '--', 'mods', 'layouts'])
  if (r.code) throw new Error('git diff failed: ' + r.err)
  return r.out.split('\n').filter(Boolean).map((l) => { const [s, ...p] = l.split('\t'); return { status: s[0], path: p.join('\t') } })
}
/** A file's mode in the branch (100755 → executable). */
const modeOf = (repo, branch, path) => { const r = git(repo, ['ls-tree', branch, '--', path]); return r.out.split(/\s/)[0] || '100644' }
const blob = (repo, ref, path) => { const r = git(repo, ['show', ref + ':' + path], { buffer: true }); return r.code ? null : r.out }

// Windows keeps no such mark on a file.
const execAsIs = (file, exec) => process.platform === 'win32' || Boolean(statSync(file).mode & 0o100) === exec
const setExec = (file, exec) => { if (!execAsIs(file, exec)) chmodSync(file, exec ? 0o755 : statSync(file).mode & 0o666) }
/** Each changed file against the installed one. new: not installed. same: already the branch's. clean: the install still has the base's version, so the copy replaces nothing of its own.
 *  differs: the install has something else (a hand edit, or another branch): refused unless --force.
 *  T227: removed: deleted in the branch and the install still has the base's copy: deleted from the install (backed up first). gone: deleted and not installed.
 *  A deleted file whose install copy was edited by hand is differs (deleted too with --force). del marks every file the install will lose. */
export function classify(repo, base, branch, home, files = changedFiles(repo, base, branch)) {
  return files.map((f) => {
    const target = join(home, f.path)
    if (f.status === 'D') {
      if (!existsSync(target)) return { ...f, kind: 'gone' }
      const orig = blob(repo, base, f.path)
      return { ...f, kind: orig && readFileSync(target).equals(orig) ? 'removed' : 'differs', del: true }
    }
    const mine = blob(repo, branch, f.path), exec = modeOf(repo, branch, f.path) === '100755'
    if (!existsSync(target)) return { ...f, kind: 'new', exec }
    const inst = readFileSync(target), orig = blob(repo, base, f.path)
    const kind = inst.equals(mine) ? (execAsIs(target, exec) ? 'same' : 'clean') : orig && inst.equals(orig) ? 'clean' : 'differs' // only made executable (or no longer): installed too
    return { ...f, kind, exec }
  })
}

/** T227: files an older install left behind: under a mod or layouts folder the branch has, installed, not in the branch's tree, not in `files`,
 *  and byte-for-byte a version git once tracked at that path (so a generated or hand-made file is never touched). kind 'stale', deleted like removed. */
export function staleFiles(repo, branch, home, files = []) {
  const tree = git(repo, ['-c', 'core.quotePath=false', 'ls-tree', '-r', '--name-only', branch, '--', 'mods', 'layouts']).out.split('\n').filter(Boolean)
  const inTree = new Set(tree), listed = new Set(files.map((f) => f.path))
  const roots = [...new Set(tree.map((p) => p.startsWith('mods/') ? p.split('/').slice(0, 2).join('/') : 'layouts'))]
  const out = []
  const walk = (rel) => { const abs = join(home, rel); let ents; try { ents = readdirSync(abs, { withFileTypes: true }) } catch { return }
    for (const e of ents) { const r = rel + '/' + e.name; if (e.isDirectory()) walk(r); else if (e.isFile() && !inTree.has(r) && !listed.has(r)) {
      const h = spawnSync('git', ['-C', repo, 'hash-object', '--', abs + '/' + e.name], { encoding: 'utf8' }).stdout.trim()
      if (h && git(repo, ['log', '--all', '-1', '--format=%H', '--find-object=' + h, '--', r]).out) out.push({ status: 'D', path: r, kind: 'stale', del: true })
    } } }
  for (const r of roots) walk(r)
  return out
}

/** The branch's tree in a new folder: nothing is checked out in any worktree. */
export function exportTree(repo, ref, dest) {
  mkdirSync(dest, { recursive: true })
  const tarFile = join(dest, '..', 'tree-' + process.pid + '.tar')
  const a = spawnSync('git', ['-C', repo, 'archive', '--format=tar', '-o', tarFile, ref], { encoding: 'utf8' })
  if (a.status !== 0) throw new Error('git archive failed: ' + tail(a.stderr || String(a.error || 'it was stopped')))
  // Named from inside the folder: a GNU tar takes the C: of a full Windows path for a host.
  const x = spawnSync('tar', ['-xf', '../' + basename(tarFile)], { cwd: dest, encoding: 'utf8' }); rmSync(tarFile, { force: true })
  if (x.status !== 0) throw new Error('tar failed: ' + tail(x.stderr || String(x.error || 'it was stopped'))) // null: it never ran, or was killed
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
export const modsOf = (files) => [...new Set(files.filter((f) => f.kind !== 'gone' && f.path.startsWith('mods/')).map((f) => f.path.split('/')[1]).filter(Boolean))]
/** The layout files a file list touches (layouts/...), as in the report: "chatdeck.json (clean)". */
export const layoutsOf = (files) => files.filter((f) => f.path.startsWith('layouts/'))
const layoutNote = (files) => { const l = layoutsOf(files); return l.length ? '; layouts: ' + l.map((f) => f.path.slice(8) + ' (' + f.kind + ')').join(', ') : '' }

/** A scratch app home holding the installed mods the branch touches with the branch's files on top, checked with herdr-app: what the install would be. */
export function dryRun(repo, branch, home, files) {
  const scratch = mkdtempSync(join(tmpdir(), 'idev-stage-')), res = []
  try {
    for (const m of modsOf(files)) {
      const live = join(home, 'mods', m); if (existsSync(live)) cpSync(live, join(scratch, 'mods', m), { recursive: true })
    }
    for (const f of files) {
      if (f.kind === 'gone') continue
      if (f.del) { rmSync(join(scratch, f.path), { force: true }); continue }
      const to = join(scratch, f.path); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, blob(repo, branch, f.path)); setExec(to, f.exec)
    }
    for (const m of modsOf(files)) { const dir = join(scratch, 'mods', m); if (existsSync(join(dir, 'mod.json'))) res.push({ mod: m, ...checkMod(dir, { ...process.env, HERDR_APP_HOME: scratch }) }) }
    // A layout Herdr cannot parse would leave the window empty: every changed layout .json must at least be JSON.
    for (const f of layoutsOf(files)) {
      if (f.del || f.kind === 'gone' || !f.path.endsWith('.json')) continue
      try { JSON.parse(readFileSync(join(scratch, f.path), 'utf8')); res.push({ mod: f.path, ok: true, out: '' }) } catch (e) { res.push({ mod: f.path, ok: false, out: 'not valid JSON: ' + String(e.message).slice(0, 160) }) }
    }
  } finally { rmSync(scratch, { recursive: true, force: true }) }
  return res
}

/** The backup of what is about to change: every file replaced, plus a manifest listing what is created, so a rollback can undo both. */
export function backup(home, files, meta, label) {
  const dir = join(home, 'chatdeck-data', 'backups', stamp() + '-' + label.replace(/[^\w.-]+/g, '-'))
  mkdirSync(join(dir, 'files'), { recursive: true })
  const created = [], replaced = [], deleted = []
  for (const f of files) {
    if (f.kind === 'same' || f.kind === 'gone') continue
    if (f.del && existsSync(join(home, f.path))) deleted.push(f.path)
    const target = join(home, f.path)
    if (existsSync(target)) { const to = join(dir, 'files', f.path); mkdirSync(dirname(to), { recursive: true }); cpSync(target, to); replaced.push(f.path) } else created.push(f.path)
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...meta, at: new Date().toISOString(), replaced, created, deleted }, null, 2))
  return { dir, replaced, created, deleted }
}

/** The copy. Returns the folders that did not exist (for a rollback). */
export function apply(repo, branch, home, files) {
  const newDirs = []
  for (const f of files) {
    if (f.kind === 'same' || f.kind === 'gone') continue
    const to = join(home, f.path)
    if (f.del) { // T227: the branch deleted it: delete it, and the folders it leaves empty (never the mod's own folder)
      rmSync(to, { force: true })
      const stop = join(home, f.path.startsWith('mods/') ? f.path.split('/').slice(0, 2).join('/') : 'layouts')
      for (let d = dirname(to); d.startsWith(stop + '/'); d = dirname(d)) { try { if (readdirSync(d).length) break; rmdirSync(d) } catch { break } }
      continue
    }
    let d = dirname(to); const missing = []
    while (!existsSync(d) && d.startsWith(home) && d !== home) { missing.push(d); d = dirname(d) }
    mkdirSync(dirname(to), { recursive: true }); newDirs.push(...missing)
    writeFileSync(to, blob(repo, branch, f.path)); setExec(to, f.exec)
  }
  return newDirs
}

/** Is the install still what an interrupted run left: each file still to do is as it was backed up, not made yet, or cut off halfway through the copy? */
export function asBackedUp(repo, branch, home, todo, bak) {
  const read = (p) => { try { return readFileSync(p) } catch { return null } }
  return todo.every((f) => {
    const now = read(join(home, f.path)), old = bak.replaced.includes(f.path) ? read(join(bak.dir, 'files', f.path)) : bak.created.includes(f.path) ? null : undefined
    if (old === undefined) return false
    if (now === null || old === null ? now === old : now.equals(old)) return true
    const mine = f.del || now === null ? null : blob(repo, branch, f.path)
    return Boolean(mine) && now.length < mine.length && mine.subarray(0, now.length).equals(now)
  })
}
/** Put the backup back: replaced files return, created files and the folders made for them go. */
export function rollback(home, bak, newDirs = []) {
  for (const p of bak.replaced) { mkdirSync(dirname(join(home, p)), { recursive: true }); cpSync(join(bak.dir, 'files', p), join(home, p)) }
  for (const p of bak.created) rmSync(join(home, p), { force: true })
  for (const d of [...new Set(newDirs)].sort((a, b) => b.length - a.length)) { try { if (!readdirSync(d).length) rmdirSync(d) } catch {} }
}

/** The real smoke on an installed mod folder: one retry of the failed parts before they count (a flaky render must not undo a good install). */
export const defaultSmoke = (dir) => {
  const run = (d, h) => spawnSync(checkBin(), ['check', d, '--print-spec'], { encoding: 'utf8', timeout: 90000, env: { ...process.env, HERDR_APP_HOME: h, CHATDECK_DEVELOPER: '1' } })
  let r = smoke({ mod: dir, run }); const bad = r.parts.filter((p) => !p.ok).map((p) => p.part)
  if (bad.length) { const again = smoke({ mod: dir, parts: bad, run }); r = { parts: r.parts.map((p) => again.parts.find((a) => a.part === p.part) || p) } }
  return r.parts
}
/** Smoke each installed mod that has a main.js; a smoke that itself crashes counts as a failure of part "smoke". */
export function smokeInstalled(home, kinds, fn) {
  const out = []
  for (const m of modsOf(kinds)) {
    const dir = join(home, 'mods', m); if (!existsSync(join(dir, 'mod.json')) || !existsSync(join(dir, 'main.js'))) continue
    try { for (const p of fn(dir)) out.push({ mod: m, part: p.part, ok: p.ok, error: p.error || '' }) } catch (e) { out.push({ mod: m, part: 'smoke', ok: false, error: String(e.message).slice(0, 300) }) }
  }
  return out
}

/** The installed commit when the branch does not contain it (installing would drop that work); null when it is an ancestor, or not in this repository. */
export function droppedWork(repo, installed, branch) {
  if (git(repo, ['cat-file', '-e', installed + '^{commit}']).code) return null
  return git(repo, ['merge-base', '--is-ancestor', installed, branch + '^{commit}']).code === 0 ? null : installed
}

/** The whole thing. Options: installed (commit), replace, base (ref), force, dryOnly, skipTests. Returns { ok, steps: [{ step, ok, detail }], backup, stopped }.
 *  It never throws for a failed step: the failed step is the last one in `steps`, and `stopped` says what to do. */
export function installDev(repo, branch, home, opts = {}) {
  // B8: a finished step is journaled (opts.journal, bin/journal.mjs); a rerun of the same work continues after the last finished step.
  const J = opts.journal || null
  const steps = [], step = (name, ok, detail, extra) => { steps.push({ step: name, ok, detail }); if (J) J.record(name, ok, detail, extra); return ok }
  const skip = (name, why) => { steps.push({ step: name, ok: true, detail: 'done in the earlier run' + (why ? ' (' + why + ')' : '') + ': skipped' }); return true }
  let sha = null
  const res = (ok, stopped, extra = {}) => ({ ok, steps, stopped, ...(sha ? { commit: sha } : {}), ...extra })
  const ref = git(repo, ['rev-parse', '--verify', '--quiet', branch + '^{commit}'])
  if (ref.code) return res(false, 'no branch or commit "' + branch + '" in this repository')
  // The commit, from here on: the branch may move while its tests run, and only what was tested is installed.
  sha = ref.out
  const baseRef = opts.base || (git(repo, ['merge-base', 'main', sha]).out)
  if (!baseRef) return res(false, 'no base to compare with: there is no main here; name one with --base <ref>')
  const head = ref.out.slice(0, 9)
  // A34: never drop installed work. opts.installed is installed.json's commit; the branch must contain it (opts.replace opts out).
  const inst = opts.installed && !opts.replace ? droppedWork(repo, opts.installed, sha) : null
  if (inst) return res(false, 'would drop installed work: ' + inst.slice(0, 9) + ' ' + branch + '; merge it first (or --replace to install anyway); nothing was touched')
  let files; try { files = changedFiles(repo, baseRef, sha) } catch (e) { return res(false, String(e.message)) }
  if (!files.length) return res(false, branch + ' changes nothing under mods/ since ' + baseRef.slice(0, 9) + ': nothing to install')
  // 1 tests
  const resumedPast = (name) => J && J.done(name)
  let tests = [], bad = []
  if (!resumedPast('tests')) {
    const tree = mkdtempSync(join(tmpdir(), 'idev-tree-'))
    try {
      exportTree(repo, sha, join(tree, 'src'))
      tests = opts.skipTests ? [] : runTests(join(tree, 'src'))
    } catch (e) { rmSync(tree, { recursive: true, force: true }); return res(false, String(e.message)) }
    rmSync(tree, { recursive: true, force: true })
    bad = tests.filter((t) => !t.ok)
  }
  if (resumedPast('tests')) skip('tests', 'tests passed')
  else if (opts.skipTests) steps.push({ step: 'tests', ok: true, detail: 'skipped (--skip-tests)' }) // not in the journal: a rerun without the flag runs them
  else if (!step('tests', !bad.length, tests.length - bad.length + ' of ' + tests.length + ' suites passed' + (bad.length ? '; failed: ' + bad.map((t) => t.name + '\n' + t.tail).join('\n') : ''))) return res(false, 'the branch\'s tests fail; nothing was touched', { tests })
  // 2 files against the install
  const kinds0 = classify(repo, baseRef, sha, home, files), kinds = [...kinds0, ...staleFiles(repo, sha, home, kinds0)], differ = kinds.filter((k) => k.kind === 'differs')
  const count = (k) => kinds.filter((x) => x.kind === k).length
  const todo = kinds.filter((k) => k.kind !== 'same' && k.kind !== 'gone')
  // Since that run somebody may have changed the files, or put the old ones back: then this looks, backs up and copies as if anew.
  if (resumedPast('backup') && !(J.data.backup && existsSync(J.data.backup.dir) && asBackedUp(repo, sha, home, todo, J.data.backup))) J.forget('files', 'dry run', 'backup', 'copy', 'check')
  // Skipped only once the backup of this run exists (it was stopped halfway through the copy). Before that, the install may have been changed since.
  const resumedFiles = resumedPast('files') && resumedPast('backup')
  if (resumedFiles) skip('files'); else step('files', !differ.length || Boolean(opts.force), kinds.length + ' files: ' + ['new', 'clean', 'same', 'differs', 'removed'].map((k) => count(k) + ' ' + k).concat(['stale', 'gone'].filter(count).map((k) => count(k) + ' ' + (k === 'stale' ? 'left by an older install (removed)' : 'already gone'))).join(', ') + layoutNote(kinds) + (differ.length ? '; differs: ' + differ.map((d) => d.path).join(', ') + (opts.force ? ' (--force: replaced)' : '') : ''))
  if (differ.length && !opts.force && !resumedFiles) return res(false, 'the install has changes the branch does not start from (' + differ.length + ' file' + (differ.length === 1 ? '' : 's') + '). Name the branch the install came from with --base <ref>, or replace them anyway with --force; nothing was touched', { files: kinds })
  if (!todo.length && !resumedPast('backup')) return res(true, null, { files: kinds, nothing: true, note: 'the install already has every file of the branch' })
  // 3 dry run
  const resumedDry = resumedPast('dry run') && resumedFiles
  const dry = resumedDry ? [] : dryRun(repo, sha, home, kinds), dryBad = dry.filter((d) => !d.ok)
  if (resumedDry) skip('dry run'); else if (!step('dry run', !dryBad.length, 'herdr-app check on a scratch copy: ' + (dry.map((d) => d.mod + (d.ok ? ' ok' : ' FAILED\n' + d.out)).join('; ') || 'no mod to check'))) return res(false, 'the dry run fails; nothing was touched', { files: kinds })
  if (opts.dryOnly) return res(true, null, { files: kinds, dryOnly: true })
  // 4 backup, 5 copy, 6 check, 7 rollback
  let bak, newDirs = []
  try {
    if (resumedPast('backup') && J.data.backup && existsSync(J.data.backup.dir)) { bak = J.data.backup; skip('backup', bak.dir) }
    else { bak = backup(home, kinds, { branch, head, base: baseRef.slice(0, 9) }, branch); step('backup', true, bak.dir + ' (' + bak.replaced.length + ' replaced, ' + bak.created.length + ' new)', { backup: bak }) }
    if (resumedPast('copy') && !todo.length) skip('copy')
    else { newDirs = apply(repo, sha, home, kinds); const left = todo.filter((f) => f.del && existsSync(join(home, f.path))); if (!step('copy', !left.length, todo.filter((f) => !f.del).length + ' files copied' + (todo.some((f) => f.del) ? ', ' + todo.filter((f) => f.del && !existsSync(join(home, f.path))).length + ' of ' + todo.filter((f) => f.del).length + ' removed' : '') + (newDirs.length ? ', ' + newDirs.length + ' new folders' : '') + (left.length ? '; still there: ' + left.map((f) => f.path).join(', ') : ''))) throw new Error('could not remove ' + left.map((f) => f.path).join(', ')) }
    // After a resumed run the folders made by the interrupted copy are the parents of the files it created.
    if (!newDirs.length) newDirs = bak.created.map((c) => dirname(join(home, c)))
    const real = modsOf(kinds).map((m) => ({ mod: m, ...(existsSync(join(home, 'mods', m, 'mod.json')) ? checkMod(join(home, 'mods', m), { ...process.env, HERDR_APP_HOME: home }) : { ok: true, out: 'no mod.json' }) })), realBad = real.filter((r) => !r.ok)
    if (!step('check', !realBad.length, 'herdr-app check on the install: ' + real.map((r) => r.mod + (r.ok ? ' ok' : ' FAILED\n' + r.out)).join('; '))) throw new Error('herdr-app check failed on the install')
    // R2: render every part of the installed copy; a part that throws puts the backup back and goes to self-heal.
    const sm = smokeInstalled(home, kinds, opts.smoke || defaultSmoke), smBad = sm.filter((p) => !p.ok)
    if (!step('smoke', !smBad.length, 'every part rendered on the install: ' + (sm.map((p) => p.mod + '/' + p.part + (p.ok ? ' ok' : ' FAILED: ' + p.error)).join('; ') || 'no parts to render'))) {
      for (const p of smBad) unhandled('render-error', p.mod + '/' + p.part, { part: p.part, mod: p.mod, error: p.error, head, branch, where: 'install-dev smoke' })
      throw new Error('smoke failed on the install: ' + smBad.map((p) => p.mod + '/' + p.part).join(', '))
    }
    return res(true, null, { files: kinds, backup: bak.dir, head })
  } catch (e) {
    if (!bak) return res(false, 'could not back up (' + String(e.message).slice(0, 160) + '); nothing was touched')
    if (J) J.forget('files', 'dry run', 'backup', 'copy', 'check')   // from here on the install is not the branch's: a rerun looks at it, backs up and copies again
    let back = null; try { rollback(home, bak, newDirs); back = modsOf(kinds).map((m) => ({ mod: m, ...(existsSync(join(home, 'mods', m, 'mod.json')) ? checkMod(join(home, 'mods', m), { ...process.env, HERDR_APP_HOME: home }) : { ok: true, out: '' }) })) } catch (e2) { step('rollback', false, String(e2.message).slice(0, 200)); return res(false, 'FAILED and the rollback failed: restore by hand from ' + bak.dir, { files: kinds, backup: bak.dir }) }
    step('rollback', back.every((b) => b.ok), 'restored from ' + bak.dir + '; herdr-app check afterwards: ' + back.map((b) => b.mod + (b.ok ? ' ok' : ' FAILED')).join(', '))
    return res(false, String(e.message).slice(0, 200) + '. The install was put back from the backup', { files: kinds, backup: bak.dir, rolledBack: true })
  }
}

export function installText(branch, r) {
  const L = [(/^ship /.test(branch) ? '' : 'install-dev ') + branch + ': ' + (r.ok ? (r.dryOnly ? 'dry run passed, nothing installed' : r.nothing ? 'nothing to do' : 'installed') : 'NOT installed')]
  for (const s of r.steps) L.push((s.ok ? '  ok    ' : '  FAIL  ') + s.step + ': ' + s.detail.replace(/\n/g, '\n        '))
  if (r.note) L.push('  ' + r.note)
  if (r.stopped) L.push(r.stopped)
  if (r.ok && r.backup && !r.dryOnly) L.push('Restart Chatdeck to load it. Back to the old version: copy ' + r.backup + '/files back over the install (the manifest.json beside it lists the files).')
  return L.join('\n')
}

const pidAlive = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
/** T208: one install-dev at a time. An O_EXCL lock file (pid + start time) in `home`; stale once its pid is gone.
 *  Returns { ok: true, release } or { ok: false, holder, text }. Hold it around the whole read-check-copy-write. */
export function acquireLock(home, { pid = process.pid } = {}) {
  const file = join(home, '.install-dev.lock')
  mkdirSync(home, { recursive: true })
  for (let i = 0; i < 3; i++) {
    try {
      const fd = openSync(file, 'wx'); writeFileSync(fd, JSON.stringify({ pid, at: new Date().toISOString() })); closeSync(fd)
      let done = false
      return { ok: true, file, release: () => { if (done) return; done = true; try { if (JSON.parse(readFileSync(file, 'utf8')).pid === pid) unlinkSync(file) } catch {} } }
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
      let h = null; try { h = JSON.parse(readFileSync(file, 'utf8')) } catch {}
      if (h && h.pid && pidAlive(h.pid)) return { ok: false, holder: h, text: 'another install-dev is running (pid ' + h.pid + ', started ' + h.at + '). Rerun after it finishes.' }
      try { unlinkSync(file) } catch {}   // stale: its pid is gone (or the file is unreadable)
    }
  }
  return { ok: false, holder: null, text: 'could not take the install-dev lock ' + file + '. Rerun in a moment.' }
}
