// Which error texts of Claude Code mean that the usage limit was reached.
// A server that asks for fewer requests for a moment (RATE) is an API error like any other, tried again within minutes. Only with the usage limit nearly used up is it that limit.
const LIMIT = /\b(?:hit|reached|exceeded?)\b[^.]{0,60}\blimit\b|\blimit (?:reached|exceeded)|\b(?:usage|5-hour|weekly|session) limit\b|\blimit will reset\b|\bout of (?:extra )?usage\b/i
export const NOT_LIMIT = /usage policy|context (?:limit|window)|max_tokens|prompt is too long/i
export const RATE = /not your usage limit|temporarily limiting|\b429\b|rate.?limit|overloaded/i
// A text can hold both (a 429 that says the usage limit was reached): the usage limit named as such decides.
const USAGE = /\b(?:usage|5-hour|weekly|session) limit\b|\bhit your limit\b|\blimit will reset\b|\bresets? (?:at )?\d|\bout of (?:extra )?usage\b/i
export const isLimit = (x) => LIMIT.test(x) && !NOT_LIMIT.test(x) && (!RATE.test(x) || (USAGE.test(x) && !/not your usage limit|temporarily limiting/i.test(x)))
