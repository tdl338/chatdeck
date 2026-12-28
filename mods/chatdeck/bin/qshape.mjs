// T223 (A59): a question for the person is a Decision card or Checklist picks, nothing else. Questions stored before that (one block of text,
// plain options) are converted when read: the first sentence, cut to 80 characters, is the headline and the rest waits under Details;
// a multi-select question becomes a checklist, any other a card. Questions that already have a style are returned unchanged.
export const HEADLINE_MAX = 80;

export function asShaped(q) {
  if (!q || q.style === "card" || q.style === "checklist") return q;
  const text = String(q.q || "").replace(/\s+/g, " ").trim();
  const m = text.match(/^(.+?[.?!])(?=\s|$)/);
  let headline = m ? m[1] : text, rest = m ? text.slice(m[1].length).trim() : "";
  if (headline.length > HEADLINE_MAX) {
    const cut = headline.slice(0, HEADLINE_MAX - 1), sp = cut.lastIndexOf(" ");
    headline = (sp > 40 ? cut.slice(0, sp) : cut).replace(/[\s,;:]+$/, "") + "…";
    rest = text;
  }
  const details = [rest, q.details].filter(Boolean).join("\n\n");
  return { ...q, style: q.multi ? "checklist" : "card", q: headline, details: details || undefined, converted: true };
}

// A yes to one of these lets something out, in, or away. "In doubt" counts, so an innocent question with such a word is refused as well.
const POWER = /\b(?:allow|permit|permission|authori[sz]|approv|push|merg|pull request|pr\b|releas|publish|deploy|go(?:ing)? live|install|uninstall|delet|eras|wip(?:e|ing)|overwrit|rm\b|force)/i;
/** Whether a text reads like that. */
export const asksPower = (text) => POWER.test(text);
/** Whether a question may only be answered at the computer: a ship card, or one that reads like a permission. */
export const deskOnly = (q) => Boolean(q?.ship) || asksPower([q?.q, q?.why, q?.details, ...(q?.options || []), ...(q?.notes || [])].filter(Boolean).join("\n"));
