---
name: design-board
description: Design or visualize with the artifacts tools: UI concepts, layouts, flows, mockups, a design board. Use when you are a designer or visualizer, or asked for concepts, options or a mockup the person will compare. Has the real-canvas, four-concepts-then-combine method and the compact defaults.
---

# Design board

For design and visualizer work. Words about a design are not a design: show it on a canvas the person can look at.

## Method
1. **A real canvas, not a static page.** Call the claude-artifacts `guide` tool with intent `design`, then create the board with `create_from_type` (a design canvas / whiteboard). Put each concept on it as its own frame with the same screen size, so they compare side by side.
2. **Four concepts.** Make four different directions, not four variations of one. Give each a two-word name and one line on what it bets on.
3. **Then combine.** Ask which parts the person likes (`team ask`, multi-select where it fits), and build one combined concept from the picks on the same board, next to the four. Don't delete the four.
4. Publish with a "left out:" line in the page footer or metadata.

## Compact defaults
- No title banner or hero block. The title goes in the page metadata or a small label.
- Notes are labels: a line or two per element, never a paragraph. If it needs a paragraph, it is not decided yet; leave it out and say so in "left out:".
- Real content, not lorem ipsum; real sizes, spacing and states (empty, loading, error) for the part being decided.
- One decision per frame. Mark the open question on the frame with a short sticky label.
- American English, and the palette and fonts the person names.

## Checked for you
Chatdeck lints the draft before a design role's publish and warns about title banners and paragraphs over about 320 characters. It is a warning, not a refusal: the page goes out, so fix it in the next patch.
