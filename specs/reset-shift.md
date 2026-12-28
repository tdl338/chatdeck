# Reset Shift and profiles (spec)

When the person is close to their usage limit during the day, Chatdeck offers to write down what could be done next. After the limit
resets, a small team works through it, behind the same guard as a Night Shift, and the person chooses what to keep. Profiles hold the
choices for how a shift runs, so none of the numbers here are fixed in code. Agreed 2026-12-26. All four phases are built (section 5).

Words: Reset Shift, Reset List and Profile are in `CONTEXT.md`. Everything not said here is as in `specs/night-shift.md`.

## 1. The card

- **When:** the 5-hour limit reaches the percentage in the profile (80% to begin with), once per 5-hour period, and only if the
  person worked in a project during it. It can also be opened by hand from the Night Shift window at any time.
- **Only the 5-hour limit.** If the weekly limit is nearly used up, the card says so and offers no list, because the reset wouldn't help.
- **What it shows:** how much is used, when it resets, and one row per project worked in during this period. Only the project in view
  is ticked. Each row has the profile's name with a menu, and "Don't ask for this project".
- **Unsaved work:** a shift starts from the last commit on the project's main branch. A row says how many files aren't saved, with
  **Save first**, which asks the conversation to commit them. When the work is on another branch the row says so and isn't ticked.
  Chatdeck never merges it.
- **Buttons:** After the reset, Tonight, Not now.
- **Telling the person:** the card in Chatdeck, and a Herdr notification when its window isn't in front.

## 2. The Reset List

- **One per project.** The conversations and teams that worked in it add to it. Each task says where it came from; the same task isn't
  added twice.
- **Written by the conversation itself,** after the person presses After the reset or Tonight. Nothing is written without that.
- **At most 5 small tasks per project,** in order, each saying what "done" looks like. Questions only the person can answer are kept
  apart, to be answered while approving.
- **Kept in Chatdeck's own folder,** not in the project. `BACKLOG.md` isn't changed.
- **Approval:** the person sees the list, can remove tasks, change their order and answer the questions, then approves it. A list that
  isn't approved is kept and never runs. The approved text is what the shift gets; changing it afterwards needs a new approval.
- **Unfinished tasks stay on the list** for the next card. A kept night takes its finished tasks off.

## 3. The shift

- **It is a Night Shift** with the Reset List as its tasks: separate copy, guard, Morning Briefing, Keep or Discard.
- **Tonight** opens the usual start form, filled in, with the list as its tasks.
- **After the reset** it starts by itself:
  - The notice comes when the limit resets, and the shift starts 5 minutes later. It has Start now, Wait an hour and Cancel. No answer means
    it starts.
  - It starts even if the person is working. Their own use counts too: the cap is on the whole new 5-hour limit, whoever used it.
  - It waits in a terminal of its own, so Herdr's window can be closed.
  - If the computer was asleep, it starts on waking, up to 2 hours after the reset. After that, or after a restart, the list is kept and
    Chatdeck asks again.
- **It ends** at the first of: the profile's longest time, its share of the 5-hour limit, its weekly limit, no work left, or Stop. It
  never goes on into another 5-hour period.
- **If the 5-hour figure can't be read** from the agents, the shift says so, as with the weekly one, and the longest time still ends it.
- **Several projects** run one after another in the person's order, sharing the same caps, each with its own briefing. When a cap is
  reached, the rest don't start and their lists are kept.

## 4. Profiles

- **A profile holds:** when Chatdeck speaks up, the share of the 5-hour limit, the share of the weekly limit, workers, longest time,
  internet on or off, and standing notes.
- **The project keeps** the commands it may run and what to leave alone. A profile never carries an approval from one project to another.
- **To begin with,** all can be renamed, changed, copied or deleted, but one always stays:

| Profile | Workers | Longest | 5-hour limit | Weekly limit |
| --- | --- | --- | --- | --- |
| Overnight | 2 | 8 hours | no cap | 15% |
| After reset | 2 | 3 hours | 50% | 15% |
| Light | 1 | 1 hour | 25% | 5% |

- **When Chatdeck speaks up** is taken from the profile the project last used for a reset, or After reset.
- **Each project remembers** the profile it used last, one for resets and one for nights.
- **Where:** a small Profiles button in the Night Shift window opens the page. The start form and the card show only the profile's name
  and a menu. Nothing new in the sidebar.
- **What was there before:** a project's own workers, notes and internet choice are offered as a profile named after the project, so
  nothing the person chose is lost.
- **Limits:** weekly 1 to 50%, 5-hour 10 to 100%, workers 1 to 4, longest time 10 minutes to 8 hours, speaking up 50 to 90% or never.

**Never a setting:** the guard, approving each list, Keep or Discard, and the 8-hour maximum.

## 5. Phases

Each phase is shown working to the person before the next begins.

1. **Profiles:** the page, and choosing one in the start form.
2. **Reset Lists:** the card, writing and approving a list, and Tonight.
3. **Reset Shift:** starting after the reset. First, one real shift on the person's Windows computer must have shown the usage figures.
4. **Several projects,** one after another.

It is offered to Chatdeck's owner only after the person has used it for a while.

**Built (phase 1):** the rules are in `bin/profiles.mjs`, keeping them in `bin/nightdesk.mjs` (`chatdeck-data/night-shift/profiles.json`), the page in `lib/nightprofiles.js`. A shift gets its limits in its request.

**Built (phase 2):** the list, asking for it and its approval are in `bin/resetlist.mjs`, what the card shows in `bin/resetcard.mjs`, the card and the list page in `lib/nightlists.js`. How it turned out:

- A shift with a list does no fallback work and leaves `BACKLOG.md` alone. An approval is good for one shift.
- A task done in a night that waits for review stays on the list, marked, and can't be approved again.
- When the 5-hour limit is used up, the card says so and offers no list: the conversations couldn't write one.
- No project has used a profile for a reset yet, so After reset decides for all of them when Chatdeck speaks up.

**Built (phase 4):** the plan holds the projects in order (`bin/resetplan.mjs`), `runAll` in `bin/resetshift.mjs` works through them, the pages are in `lib/nightmany.js`. How it turned out:

- It works for Tonight as well as After the reset. Each project is a complete shift of its own, with its own copy, guard check, tests and briefing.
- The projects share one profile: its longest time (or the end time), and its limits. A later project gets what the earlier ones left.
- Commands, what to leave alone and notes are shown and confirmed for each project on one page. Only projects with an approved list are in it.
- A project that can't start (its list changed, its guard check failed) is skipped with its reason, and the next one goes on. When a limit, the time or Stop is the reason, nothing after it starts.
- "Stop after this one" lets the running project finish and leaves the rest.
- No briefing opens in between. At the end one page says how each project went.
- After a restart nothing goes on by itself: what ran is kept, and the rest is said not to have started.

## 6. Not in this version

Starting without approval, running several projects at once, following a weekly reset, and carrying on into another 5-hour period.

**Built (phase 3):** what waits is in `bin/resetplan.mjs`, the program that waits and starts it in `bin/resetshift.mjs`, the waiting page and the notice in `lib/nightreset.js`, the hover notes in `lib/nighttips.js`. How it turned out:

- "Start now" can't start a shift in the old, nearly used-up period, because the notice comes at the reset and not before it.
- After the reset opens the start form's choices once (profile, commands, notes, what to leave alone), so nothing runs that wasn't approved for the project.
- One shift waits at a time. If another shift is running at its time, it starts when that one is done, up to 2 hours later.
- Wait an hour can be pressed until the start would come more than 3 hours after the reset. The shift always ends 5 minutes before the next one.
- What runs is the list as it is approved when the shift starts. A list that changed meanwhile and wasn't approved again doesn't run.
- If more of the new 5-hour limit is already used than the profile allows, the shift doesn't start and says so.
- On the card, a project whose list is already approved goes straight to its start instead of asking for more tasks.
