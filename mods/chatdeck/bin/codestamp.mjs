// Whether a program that keeps running still has the code that is on disk: compare the stamp from its start with a new one. at: when the newest changed.
import { statSync } from 'node:fs'

export function codeStamp(files) {
  let at = 0
  const stamp = files.map((f) => { try { const s = statSync(new URL(f, import.meta.url)); at = Math.max(at, s.mtimeMs); return s.size + '@' + Math.round(s.mtimeMs) } catch { return '-' } }).join(' ')
  return { stamp, at }
}
