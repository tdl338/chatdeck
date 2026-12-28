// The files that go with a message: choosing them, a small picture of a photo, and handing one to the computer. A photo in Apple's own format becomes a JPEG,
// because agents can't read the other.
import { el } from '/el.js'
import { RULES } from '/phonerules.mjs'

export const MB = (n) => (n < 1e5 ? Math.max(1, Math.round(n / 1000)) + ' kB' : (n / 1e6).toFixed(1).replace('.0', '') + ' MB'), most = MB(RULES.file)
/** A picture of it, at most `edge` wide or high, or null when it isn't a photo that this phone can read. */
async function drawn(file, edge) {
  let b; try { b = await createImageBitmap(file) } catch { return null }
  const k = Math.min(1, edge / Math.max(b.width, b.height)), c = el('canvas', { width: Math.max(1, Math.round(b.width * k)), height: Math.max(1, Math.round(b.height * k)) }); c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); b.close(); return c
}
const photo = (f) => /^image\//.test(f.type) || /\.hei[cf]$/i.test(f.name)
async function readable(f) {
  if (!/^image\/hei[cf]/.test(f.type) && !/\.hei[cf]$/i.test(f.name)) return f
  const c = await drawn(f, 4000), b = c && await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9)); return b ? new File([b], f.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : f
}
let box = null
/** Lets the person choose. add(list): what was chosen, each { file, name, size, view: its small picture or null }. */
export function choose(add) {
  box?.remove(); const mine = box = el('input', { type: 'file', multiple: true, hidden: true, onchange: async () => add(await Promise.all([...mine.files].map(async (x) => { const file = await readable(x); return { file, name: file.name, size: file.size, view: photo(file) ? await drawn(file, 120) : null } }))) }); document.body.append(box); box.click() // in the page, or an iPhone may forget it
}
/** Hands one to the computer: what it answers, or null when the PIN is needed again. on(percent). */
export const upload = ({ file, name }, on, signal) => new Promise((ok, bad) => {
  const x = new XMLHttpRequest(), stop = () => x.abort(); x.open('POST', '/file?name=' + encodeURIComponent(name)); x.timeout = RULES.upload; x.setRequestHeader('content-type', 'application/octet-stream')
  x.upload.onprogress = (e) => on(Math.floor((100 * e.loaded) / (e.total || 1))); x.onerror = x.ontimeout = x.onabort = () => bad(new Error('not sent'))
  x.onload = () => { try { x.status === 401 ? ok(null) : x.status === 200 ? ok(JSON.parse(x.responseText)) : bad(new Error(String(x.status))) } catch (e) { bad(e) } }
  signal.addEventListener('abort', stop); x.onloadend = () => signal.removeEventListener('abort', stop); x.send(file)
})
