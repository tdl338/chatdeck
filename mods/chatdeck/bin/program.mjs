// Running as a program, and running others.
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

export const WIN = process.platform === 'win32'
/** Whether the file with this import.meta.url was started itself, not imported. */
export const isMain = (url) => { try { return Boolean(process.argv[1]) && realpathSync(fileURLToPath(url)) === realpathSync(resolve(process.argv[1])) } catch { return false } }
/** For a program a window asks: prints what f gives as one line of JSON. f gets the word and the object that came with it. */
export const answer = (f) => Promise.resolve().then(() => f(process.argv[2], process.argv[3] ? JSON.parse(process.argv[3]) : {})).catch((e) => ({ ok: false, why: e.message })).then((r) => console.log(JSON.stringify(r)))
export const alive = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
/** An argument for a program that needs a shell on Windows. */
export const quoted = (a) => (WIN && /[\s,"&|<>^()]/.test(a) ? '"' + a.replace(/"/g, '\\"') + '"' : a)
/** Stops a program and everything it started. */
export function stopTree(child) {
  if (!child?.pid || child.exitCode != null) return
  if (WIN) spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true })
  else { try { process.kill(-child.pid, 'SIGKILL') } catch { try { child.kill('SIGKILL') } catch {} } }
}
