// Files that several programs change: written in one step, changed one program at a time, and never saved over when they can't be read.
// No imports from Chatdeck, so every module can use it.
import { readFileSync, writeFileSync, mkdirSync, renameSync, rmSync, realpathSync, statSync, chmodSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

/** Writes a file in one step (a reader never sees half of it), through a link to it and with the permissions it had. The temp name is this process's own: two writers never share one. */
export function writeWhole(path, text, newMode = null) { // newMode: the permissions of a file that isn't there yet
  let to = path, mode = newMode; try { to = realpathSync(path); mode = statSync(to).mode & 0o777 } catch {}
  const tmp = to + '.' + process.pid + '.tmp'
  try { writeFileSync(tmp, text, mode === null ? {} : { mode }); if (mode !== null) try { chmodSync(tmp, mode) } catch {} ; renameSync(tmp, to) } catch (e) { try { rmSync(tmp, { force: true }) } catch {} throw e }
}

const LOCK_STEP_MS = 5, LOCK_GONE_MS = 10000, LOCK_GIVE_UP_MS = 30000
const heldLocks = new Set()
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const lockText = (f) => { try { return readFileSync(f, 'utf8') } catch { return null } }
const holderGone = (text) => { const pid = parseInt(text, 10); if (!(pid > 0)) return false; try { process.kill(pid, 0); return false } catch (e) { return e.code === 'ESRCH' } }
// Takes away a lock whose holder is gone. Only one waiter at a time, and only the lock it looked at: never one that somebody took since.
function breakLock(lock, holder) {
  const guard = lock + '.break'
  try { writeFileSync(guard, '', { flag: 'wx' }) } catch { try { if (Date.now() - statSync(guard).mtimeMs > LOCK_GONE_MS) rmSync(guard, { force: true }) } catch {} return }
  try { if (lockText(lock) === holder) rmSync(lock, { force: true }) } catch {} finally { try { rmSync(guard, { force: true }) } catch {} }
}
/** Runs fn while no other process holds the lock file. busy(): the error when it can't get its turn. */
export function withLock(lock, fn, busy = () => fileError('Another program is changing the same file, so nothing was changed. Try again. If it stays busy, delete ' + lock)) {
  if (heldLocks.has(lock)) return fn()
  const mine = process.pid + ' ' + randomUUID()
  for (let waited = 0, seen = null, since = 0; ; waited += LOCK_STEP_MS) {
    try { writeFileSync(lock, mine, { flag: 'wx' }); break } catch (e) { if (e.code !== 'EEXIST' && !(process.platform === 'win32' && ['EPERM', 'EBUSY'].includes(e.code))) throw e } // Windows: a lock that is just being removed
    const holder = lockText(lock)
    if (holder !== seen) { seen = holder; since = waited }
    if (holder !== null && (holderGone(holder) || waited - since >= LOCK_GONE_MS)) breakLock(lock, holder)
    if (waited >= LOCK_GIVE_UP_MS) throw busy()
    pause(LOCK_STEP_MS)
  }
  heldLocks.add(lock)
  try { return fn() } finally {
    heldLocks.delete(lock)
    for (let i = 0; i < 20 && lockText(lock) === mine; i++) { try { rmSync(lock, { force: true }) } catch { pause(LOCK_STEP_MS) } }
  }
}
// A command that ends in the middle (a refusal exits at once) lets go of the board too.
process.on('exit', () => { for (const l of heldLocks) if (parseInt(lockText(l), 10) === process.pid) { try { rmSync(l, { force: true }) } catch {} } })
const fileError = (m) => Object.assign(new Error(m), { code: 'BOARD' }) // team.mjs and the gate say these as they are, without a stack
/** What is in a JSON file, to change it: `empty` when it isn't there, an error when it is there and can't be read or holds something else. Taken for empty, it would be saved as empty. */
export function readToChange(f, empty = {}) {
  let v
  try { v = JSON.parse(readFileSync(f, 'utf8')) } catch (e) {
    if (e.code === 'ENOENT') return structuredClone(empty)
    throw fileError(f + ' can\'t be read (' + e.message + '), so nothing was changed. Repair it, or move it away to start anew')
  }
  if (!v || typeof v !== 'object' || Array.isArray(v) !== Array.isArray(empty)) throw fileError(f + ' doesn\'t hold what it should, so nothing was changed. Repair it, or move it away to start anew')
  return v
}
const ASCII = (s) => s.replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) // still the same JSON, for the interface's file reader
/** Changes a JSON file under its lock: fn gets what is in it and changes it in place; what it returns is returned, and null means there is nothing to save. */
export function changeFile(f, empty, fn, { ascii = false } = {}) {
  mkdirSync(dirname(f), { recursive: true, mode: 0o700 })
  return withLock(f + '.lock', () => {
    const v = readToChange(f, empty), r = fn(v); if (r === null) return null
    const text = JSON.stringify(v, null, 2) + '\n'; writeWhole(f, ascii ? ASCII(text) : text, 0o600); return r
  })
}
