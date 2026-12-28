# Hide and clean up (spec, 2026-12-25)

Status: built and tried in Herdr on Linux; not yet tried on Windows (see "Done when").

Goal: the sidebar shows only what you are working on now, without deleting anything.
Words used here (hide, archive, delete, clean up, space, conversation, team) are defined in `CONTEXT.md`.

## Where things stand

- An ended conversation can be archived; it goes behind "Archived (N)" in its space.
- Archiving a running conversation closes its tab, which stops the agent.
- Spaces and teams can only be renamed or deleted.
- Conversations are archived one at a time.

## 1. Hide

**What:** conversations (running or ended), spaces and teams. Hiding stops nothing and moves no files.

1. The right-click menu of each gets **Hide**. If agents are running in it, the menu says how many will keep
   running, since they still use your usage limits (a hidden team's watchdog keeps going too).
2. Hiding a space hides everything in it. Showing the space again shows its conversations, except those
   hidden one by one.
3. Hidden things are listed under one **Hidden (N)** row at the bottom of the sidebar's list. No row when N is 0.
   A hidden space or team counts as one. The row folds open and shut.
4. Clicking a hidden item opens it. Right-click offers **Show in sidebar** in place of Hide.
5. What is hidden survives a restart.

**Coming back**

| What happens | Result |
| --- | --- |
| A hidden agent needs you (`blocked`) | It shows in its normal place, and counts in the badge, until it no longer needs you; then it is hidden again |
| A hidden team has an open question for you (`team ask`) | The team shows until it is answered |
| A hidden agent finishes (`done`) | Stays hidden, not counted in the badge |
| You open a hidden item to read it | Stays hidden |
| You start or resume a conversation in a hidden space | The space is shown again for good |
| You resume a hidden conversation | It, and its space if hidden, are shown again for good |
| You choose Show in sidebar | Shown again for good |

When one agent in a hidden space or team needs you, only that agent's row (under its space's header) or that team's
row comes back, not the space's other conversations.

**Elsewhere**

- Search covers hidden conversations and labels them "hidden".
- Notifications are unchanged.
- Herdr's next/previous agent keys reach hidden agents last.
- The folded sidebar strip leaves out hidden spaces, with the same exception for agents that need you.
- The Dashboard map still shows every team: it is the overview of everything.

## 2. Clean up

Archives several ended conversations at once. Running ones are never listed, and nothing is archived without you
pressing the button.

1. Opened from a button in the **Spaces** header (all spaces), or **Clean up this space…** in a space's menu.
2. Lists ended, unarchived conversations untouched for 7 days or more, grouped by space, all ticked. The age
   can be switched to 1, 7 or 30 days. Hidden conversations are left out: they are "not now", not "done". Those in
   a hidden space are listed only from that space's own menu.
3. **Archive N** archives the ticked ones. With none ticked it is disabled; with none to list, it says so.
4. **Undo** then unarchives exactly that batch.

Archive itself does not change: conversations only, and a running one is stopped after asking.

## 3. Matt Pocock's skills

The installer asked about this plugin at first. It no longer asks: the Skills window suggests it instead
(`specs/skills-window.md`), always the official plugin (`mattpocock-skills@claude-plugins-official`).

## Implementation notes

- State is shared state (`S` / `patchS` in `lib/common.js`), which persists, as `archived` does today. Suggested:
  one `hidden` key holding conversations, spaces and teams.
- Key a conversation by its session id, not its terminal address, so that it stays hidden once it ends. A new
  conversation may have no log yet: hold its address until the session id is known.
- Put the decision of what to show in one pure function (what is hidden + live status in, visible and hidden lists
  out), so it can be tested without Herdr. `Rail.render`, `attention()`, the agent order and the folded strip all use it.
- Entries for spaces and teams are dropped when they are deleted from the menu; ones that no longer exist are ignored.
- The row menu popup is a fixed 250 px high: check that the added item fits.
- No `setTimeout` or `setInterval` in `lib/*.js`; `scripts/test-notimers.mjs` enforces it.
- Update `RECIPE.md`, `README.md` and `CHANGELOG.md` (Unreleased).

## Done when

- Tests cover each row of the "Coming back" table, hiding a space with an individually hidden conversation in it, a
  hidden conversation that ends, and hidden state read back after a restart.
- Tests cover Clean up: the age limit, running and already archived ones left out, unticked ones kept, and Undo
  restoring only its own batch.
- `herdr-app check` passes, and hide, show and clean up have been tried in the real layout. This needs a computer
  with Herdr.
- The installer has been run on Windows: yes, no, `-Update`, and without `claude`.

## Not included

- A focus mode where you pick what to show.
- Archiving or hiding anything automatically.
- Archiving spaces or teams, or stopping a whole team at once.
- Chatdeck's team roles using the skills (such as `tdd` for implementers): a separate follow-up.
