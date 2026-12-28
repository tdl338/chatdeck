// Files that go with a message: how they are written into it, for the chat on the computer and the phone page alike. PURE.
/** The message as Claude Code reads it: the text, and @ with the path of each file. */
export const withFiles = (text, paths) => [text, ...paths.map((p) => '@' + (/\s/.test(p) ? '"' + p + '"' : p))].filter(Boolean).join(' ')
/** Where the files from the phone are, in Chatdeck's data (bin/phonefiles.mjs). */
export const PHONE_FILES = ['phone', 'files']
const SENT = new RegExp('@"?[^"\\n@]*[\\\\/]' + PHONE_FILES.join('[\\\\/]') + '[\\\\/][0-9a-f]{12}[\\\\/]([^\\s"]+)"?', 'g')
/** A message with only the names of the files that came from the phone: their folder says nothing there. */
export const namesOnly = (text) => text.replace(SENT, '[file: $1]')
