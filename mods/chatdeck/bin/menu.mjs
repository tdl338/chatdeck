// Whether a menu of Claude Code is open at the bottom of a terminal's screen: a marked, numbered choice with its line about keys under it, and no box to type in after that. PURE.
export function menuOpen(text) {
  const l = String(text ?? '').split('\n').filter((x) => x.trim()).slice(-14), at = l.findLastIndex((x) => /^\s*[│┃]?\s*[❯›]\s*\d\.\s/.test(x))
  return at >= 0 && l.slice(at + 1).some((x) => /\b(?:enter to|esc to (?:cancel|exit|go back))\b/i.test(x)) && !l.slice(at + 1).some((x) => /^\s*[│┃]?\s*[❯›]/.test(x))
}
