// Takes what looks like a password or a key out of a text before it is shown somewhere else. PURE. It knows the common kinds, not every one: a password without a word like "password" near it stays.
export const HIDDEN = '[hidden]'
/** Keys that give themselves away by how they begin: GitHub, GitLab, Anthropic and OpenAI, Slack, Stripe, AWS, Google, npm, Hugging Face, SendGrid, Tailscale, and signed tokens. */
export const TOKEN = /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[\w-]{16,}|sk-[A-Za-z0-9_-]{16,}|(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9]{16,}|xox[abeoprs]-[A-Za-z0-9-]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{30,}|ya29\.[\w.-]{20,}|npm_[A-Za-z0-9]{30,}|hf_[A-Za-z0-9]{20,}|SG\.[\w-]{16,}\.[\w-]{16,}|tskey-[\w-]{12,}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]*)?)/g
const BLOCK = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g
const LOGIN = /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@:]*:[^\s/@]+@/gi, HEADER = /\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/g
// password: x, API_KEY=x, "secret" -> "x". After "is" only what doesn't look like an ordinary word: "the password is wrong" stays.
const WORD = '[\\w-]*(?:passwords?|passwd|passwort|passphrase|passcode|pwd|secret|token(?!s\\b)|api[ _-]?key|access[ _-]?key|private[ _-]?key|client[ _-]?secret|credentials?)[\\w-]*|\\bpin(?: code)?'
const VALUE = '("[^"\\n]+"|\'[^\'\\n]+\'|`[^`\\n]+`|[^\\s"\'`,;)]+)', SET = new RegExp('(' + WORD + ')(["\'`*]*\\s*(?::|=>?|->|→)\\s*\\**)' + VALUE, 'gi'), IS = new RegExp('(' + WORD + ')(["\'`*]*\\s+(?:is|was|to|=)\\s+)' + VALUE, 'gi'), NEXT = new RegExp('\\b(' + WORD + ')(\\s+)' + VALUE, 'gi')
const odd = (v) => /^["'`]/.test(v) || (/\d/.test(v) && !/^[TQDR]\d+\b/.test(v)) || /[^\w.!?:'’-]/.test(v.replace(/[.!?:]+$/, ''))
/** Long runs of letters and digits mixed as no word is. A commit's name (40 of 0-9 and a-f) stays. */
const RUN = /(?<![\w/.-])[A-Za-z0-9+_-]{32,}={0,2}(?![\w/])/g, keyLike = (x) => !/^[0-9a-f]{40}$/.test(x) && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x) && /\d/.test(x) && /[A-Za-z]/.test(x) && (/^[0-9a-f]+$/i.test(x) || (/[a-z]/.test(x) && /[A-Z]/.test(x)))
export function hide(text) {
  return String(text ?? '').replace(BLOCK, HIDDEN).replace(LOGIN, '$1' + HIDDEN + '@').replace(HEADER, '$1 ' + HIDDEN).replace(TOKEN, HIDDEN)
    .replace(SET, (_m, w, by) => w + by + HIDDEN).replace(IS, (m, w, by, v) => (odd(v) ? w + by + HIDDEN : m)).replace(NEXT, (m, w, by, v) => (/^["'`]|\d/.test(v) && !v.startsWith('[') && odd(v) ? w + by + HIDDEN : m))
    .replace(RUN, (x) => (keyLike(x) ? HIDDEN : x))
}
