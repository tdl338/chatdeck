// What a conversation can be switched to while it runs. PURE.
/** [what /model takes, its name, what it is good for] */
export const MODELS = [['fable', 'Fable', 'most capable'], ['opus', 'Opus', 'strong, a step below Fable'], ['sonnet', 'Sonnet', 'faster'], ['haiku', 'Haiku', 'fastest, cheapest']]
/** What /effort takes, lowest first. */
export const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']
export const effortName = (e) => (e ? e[0].toUpperCase() + e.slice(1) : 'Default')
