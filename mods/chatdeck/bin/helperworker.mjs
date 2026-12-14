// The helper's worker thread: runs the mod's jobs (helperjobs.mjs) one at a time, off the thread that answers the
// hooks and the status line, so a long read never holds up a team member's tool call.
import { parentPort } from 'node:worker_threads'
import { JOBS } from './helperjobs.mjs'

parentPort.on('message', async ({ id, job, args }) => {
  const t0 = Date.now()
  try {
    const f = JOBS[job]
    if (!f) throw new Error('no job ' + job)
    parentPort.postMessage({ id, ok: true, out: await f(args), ms: Date.now() - t0 })
  } catch (e) {
    parentPort.postMessage({ id, ok: false, error: String((e && e.message) || e).slice(0, 300), ms: Date.now() - t0 })
  }
})
