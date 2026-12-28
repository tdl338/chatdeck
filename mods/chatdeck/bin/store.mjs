// Chatdeck's own files: where they are, and reading and writing them whole.
import { readFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { writeWhole } from './safefile.mjs'

export const dataHome = (env = process.env) => join(env.HERDR_APP_HOME || join(homedir(), '.config', 'herdr-app'), 'chatdeck-data')
export const readJson = (f, d = null) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return d } }
/** Its folder is made when it isn't there. how: { mode } of a file that is new. */
export function writeJson(f, v, how) { mkdirSync(dirname(f), { recursive: true }); writeWhole(f, JSON.stringify(v, null, 2) + '\n', how?.mode ?? null) }
