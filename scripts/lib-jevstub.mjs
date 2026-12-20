// Loaded with NODE_OPTIONS=--import in tests: answers Jev's requests from JEV_STUB_ANSWER (the "pick" answer, JSON) and records each request body in JEV_STUB_LOG. Never touches the network.
import { appendFileSync } from 'node:fs'
const real = globalThis.fetch
globalThis.fetch = async (url, init) => {
  if (!String(url).includes('typesafe.ai')) return real(url, init)
  appendFileSync(process.env.JEV_STUB_LOG, JSON.stringify(JSON.parse(init.body)) + '\n')
  return new Response(JSON.stringify({ answers: { pick: JSON.parse(process.env.JEV_STUB_ANSWER || '{}') } }), { status: 200, headers: { 'content-type': 'application/json' } })
}
