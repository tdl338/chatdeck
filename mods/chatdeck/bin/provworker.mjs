// The helper's prov worker thread: drains the spool of hook events into the code-history database (provcapture.mjs).
// Its own thread, so SQLite, git and the WebAssembly parser never run on the thread that answers the gate.
import { parentPort } from 'node:worker_threads'
import { drain } from './provcapture.mjs'

parentPort.on('message', async () => {
  try { parentPort.postMessage({ ok: true, ...(await drain()) }) } catch (e) { parentPort.postMessage({ ok: false, error: String((e && e.message) || e).slice(0, 300) }) }
})
