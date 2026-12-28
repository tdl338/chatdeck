# Chatdeck

A chat-first layout for Claude Code in Herdr. Each conversation reads like a chat app:
- your messages sit in bubbles on the right
- the agent's replies render as Markdown
- tool calls are one line each
- a finished turn folds into a single "Read 4, edited 2, ran 3" summary

A sidebar lists every space with its running and past conversations. The title bar switches each conversation between Chat, Split (chat beside the live terminal) and Terminal. A status bar under the chat shows model, context and usage. A Coordination view runs teams of agents: a lead plus long-lived workers.

![Chatdeck](preview.png)

## What you see

The window has no system title bar (`titlebar: none`, traffic lights at 14,12 on macOS) and uses the theme's canvas background. Top to bottom:

- **Header, 37px, full width, draggable.**
  - Left: the sidebar toggle.
  - Centre: a 26px-tall search box, "Search all chats  Ctrl+Shift+K", VS Code style.
  - Right: on Windows and Linux, minimise / maximise / close buttons the full header height. Close hovers `#c42b1c` with white glyphs.
  - When the window isn't maximised, the header's content moves down 2 logical px, because the window frame hides the top row.
- **Body: a row.**
  - **Sidebar (rail): 280px wide by default, 52–420px.**
    - Background: the theme's `chrome`.
    - Width: below 120px it folds into a 52px icon strip. Below a 900px window width it folds itself, and comes back when there's room.
    - Top to bottom:
      - **Dashboard.** The first row, the same 40px header row as Coordination: a grid icon and "Dashboard". When something needs you, a `blocked` pill with `#1a1205` text shows the count; clicking the pill goes to the next one (its tooltip names it), clicking the rest of the row opens the Dashboard page. The folded strip shows the icon and the pill.
      - **Coordination.** An icon and title, a "+" for a new team, and "N need you" in `blocked` when team members are blocked. Its teams are listed under it.
      - **Spaces.** A "Rearrange" / "Done" toggle, a broom (Clean up) and a "+".
        - Each space is a folding section: name, shortened folder and git branch in mono, a "+" to start a conversation there, and coloured dots for agents not shown.
        - **Live conversation rows, 44px:** a status dot, the conversation's name, then "claude · <status>" and an age ("1m", "2h", "2d"). They also show an unread count, and "· Draft" in italic `#c9a96e` when there's unsent text.
        - **Ended conversations:** listed after the live ones with a hollow dot and their age. The first 5 show, then "Show N more", then "Archived (N)".
        - "No agents yet" when a space is empty, "Everything here is hidden" when all of it is.
      - **Hidden (N)**, last in the list and only when something is hidden: the hidden spaces (each unfolds to its conversations), teams and conversations. What needs you is shown in its normal place meanwhile.
      - **Commands,** above Settings, opens Herdr's command palette and shows its key.
      - **Settings,** pinned at the bottom under a padded 1px separator (opens Herdr's settings). The folded strip shows a gear.
  - **Work column.**
    - **Top bar, 44px.**
      - Left: the conversation's title, then "Claude Code · <space>" in muted text.
      - Right: a segmented **Chat / Split / Terminal** switch with icons. Below 560px it shows icons only; below 440px the subtitle goes too.
    - **Main area: a stack** of two children.
      - **Convo** (the default), a column:
        - **The chat**, at least 320px wide. Content is centred, with a 720px reading width for text and 28px side padding (14px below 520px).
        - In Split, the **terminal** sits on the right: 460px wide by default, at least 280px. It is the active tab's pane, with radius 12, a 1px `border`-colour edge, an `accent` border when focused, and padding 12,10.
        - **A 64px status bar** below the chat. Line 1 is Frugal, when that plugin is installed: title, effort, agents, outputs. Line 2 shows the model (`#93c5fd`), context % with a small meter, compactions ("↻ 4"), git branch (`#d8b4fe`) and, on the right, "5h 3% · resets 3h 15m · week 6%". Frugal's own text is `#5eead4`.
      - **Coord:** the Coordination view.

**The chat itself:**
- **Your messages:** right-aligned bubbles with the time under them, plus Frugal's verdict for that message ("Frugal · Medium · 1.11 · conf 0.88") when Frugal is installed.
  - Hovering shows Rewind, Edit and Fork.
  - Messages relayed by Herdr or a teammate (`<hc from=…>`, `<team-message from=…>`) show the sender's name instead of the tags.
- **Agent text:** selectable Markdown at 14px, line height 1.6.
- **Tool calls:** one 10px-radius card per call: an icon (edit in `working`, run in `done`, an error in `blocked`), a verb, the target in mono, "+12 −3" for edits, "failed" when it failed, and "Show" to open its detail and result (max 360px tall, scrolling).
- **Folded turns:** a turn with two or more steps folds into one card: a chevron, "Read 11, edited 6, ran 29, 1 checkpoint", "+1243 −0" in `done`, "N failed", and "Show steps". The last reply stays visible under it. While the turn runs, the card shows a spinner and "· <current step>".
- **Checkpoints:** a divider with a rewind icon, "Checkpoint · 3:25 PM" and a Restore button. One only shows where edits follow it.
- **Compactions:** one divider line with a centred 24px pill: "Conversation compacted · automatic · 435k → 18k tokens · 3:25 PM ›". Clicking it opens Claude Code's summary underneath, in a scrolling card up to 420px tall.
- **Working:** "Working…" with a spinner at the end while the agent runs.
- **The composer:** a 10px-radius box at the bottom.
  - Contents: an attach (paperclip) button, a single-line input centred vertically that grows with text, and Send, which becomes "Queue ↑" while the agent works. While working, a Stop icon button sits to its right.
  - Typing "/" lists commands with descriptions.
  - When Claude Code suggests a next prompt, it appears as a chip above the box. Clicking the chip sends it; Tab in the empty box fills it in.
  - Queued messages show as cards above the composer. One that couldn't be sent gets a red border and "Couldn't send: <why>".
- **Empty states:** "Loading the conversation…" and "No messages yet. Say what you want done below." sit 56px down, centred.
- **Ended conversations:** a Resume bar replaces the composer, and the status line reads "Ended conversation · read-only until you resume it".

**While you were away:** a card at the bottom right of the conversation (a floating frameless window over the terminal in Split) summarising what happened while the window was inactive, with Expand and close.

**Coordination:**
- The team as a graph: the lead in the middle, workers around it, helpers further out. Lines get thicker with the messages sent along them.
- A member's chat on the right, and a team message log on the far right that folds away.
- Below 720px it shows one of those at a time.
- A "New team" form (name, goal, "Works in <folder>" with **Change…**).

**Notifications** use the `chatdeck-toast` mod. When an agent needs you, the toast shows the question with the terminal's own choices as buttons: the first is `blocked`-filled with `#1a1205` text. It also has "Open chat" and a "Quick reply…" box. Other notifications look like Herdr's own; click to go there.

## How it behaves

- **Agent status:** working → `working` colour, "working"; blocked → `blocked`, "needs you"; done → `done`, "done"; idle → `dim`, "idle". The same words are used everywhere.
  - A blocked or done conversation counts in the Dashboard row's pill; clicking the pill goes to the next one.
  - Replies that land in a conversation you're not looking at raise its unread count. Opening it clears the count.
- **Sidebar:**
  - Clicking a row opens that conversation in the work column and selects its tab.
  - Right-click opens a 250px menu:
    - Open
    - Resume (ended chats only)
    - Rename…
    - a separator
    - Hide ("Hide · 2 agents keep running"), or Show in sidebar for something hidden; also for spaces and teams
    - Archive, or Archive… for a running chat
    - Delete… in `blocked`
  - Archiving or deleting a running chat asks first, closes its tab (ending the agent) and then archives it, or moves its log to `chatdeck-data/trash`.
  - Rename works inline. A running chat's tab is renamed; an ended chat keeps the name in Chatdeck's state. An unchanged name does nothing.
  - Cancel closes the menu.
  - Within a space, rows are ordered newest update first. Herdr's next/previous agent keys follow the sidebar order.
  - Ended conversations come from Claude Code's logs for each space's folder and stay until archived or deleted.
- **Views:** each conversation remembers Chat, Split or Terminal. Split shows the terminal block; Terminal hides the chat. Non-Claude terminals open in Terminal. Coordination swaps the main stack to `coord`; coming back scrolls the chat to the bottom.
- **The chat follows the log live:** it watches the session's log folder and redraws within a moment of each write. It sticks to the bottom unless you scroll up, and shows a jump-to-bottom button then. Turns, tools and compactions all fold and open with a click.
- **Sending:** sent through `hc send`, which waits for the terminal to be quiet.
  - A "Sending…" bubble shows until the message lands.
  - Messages sent while the agent works are queued and sent one at a time when it's free. A failed send goes back to the front of the queue, marked as failed.
  - Stop interrupts the agent; Send with the agent working queues.
  - When Claude Code shows a choice dialog, the chat shows it as buttons.
- **Message actions:**
  - **Rewind** drives Claude Code's `/rewind`, letting you restore the chat, the code or both.
  - **Edit** rewinds the chat and puts the text back in the box.
  - **Fork** opens a new tab running `claude --resume <session> --fork-session`.
- **Search:** Ctrl+Shift+K or a click opens a popup that searches every conversation's log, with the match highlighted. Clicking a result opens that conversation.
- **Status bar:** every piece opens a popup with more and actions: model switch, effort, compact, Frugal stats and pause, saved outputs.
- **Away:** if the window was inactive for 10+ minutes, the "While you were away" card shows on return.
- **Keys:**
  - ctrl-shift-k: search
  - ctrl-shift-b: toggle the sidebar
  - ctrl-alt-1/2/3: Chat, Split, Terminal
  - ctrl-shift-j: toggle the panel

## Built from

**Layout (`layouts/chatdeck.json`):**
- `root` column, `toast: "chatdeck-toast"`, `resizable: false`
  - `header` block, 37px, `window_drag`
  - `body` row, transparent 1px divider
    - `rail` block, 280px, min 52, max 420, background `chrome`
    - `work` column
      - `top` block, 44px
      - `main` stack, `active: convo`, padding 0,6
        - `convo` column, gap 6
          - `convo-body` row: `chat` block (weight 1, min 320) and `term` block (`tab: "active"`, `lone` pane, hidden by default, 460px, min 280)
          - `status` block, 64px
        - `coord` block

**Mods:**
- **`chatdeck`** is one mod whose `main.js` picks a part from `props.part`:
  - `header` and `top` (lib/top.js)
  - `rail` (lib/rail.js)
  - `chat` (lib/chat.js); also `digest`, the floating card
  - `status` (lib/status.js)
  - the list that opens on "/" in a message box: lib/slash.js for `chat` and `coord` alike, with bin/slash.mjs (what matches) and bin/slashio.mjs (asks Claude Code what there is).
  - `coord` (lib/coord.js); its graph and Night View (lib/nightview.js) draw with the same parts, lib/map.js; where they go is worked out in bin/teammap.mjs, which the phone page's team map (phone/universe.js) uses too; Night View and the phone page (phone/, bin/phone.mjs; its window is lib/phone.js, specs/phone-page.md) share their words and colours, bin/looks.mjs
  - overlays: `search` (lib/search.js), `pop` (status popups, lib/pop.js), `rowmenu` (lib/rowmenu.js), `copy` (the Copy menu, lib/copy.js), `setup` (the quick start, lib/setup.js with bin/setup.mjs), `awake` (keeping the computer awake, lib/awake.js) and `night` (the Night Shift window, lib/night.js with bin/nightdesk.mjs) and `nightview` (Night View, lib/nightview.js with bin/nightview.mjs, specs/night-view.md) and `skills` (the Skills window, lib/skills.js with bin/skills.mjs, specs/skills-window.md)
  - Night Shift (specs/night-shift.md): `bin/nightshift.mjs` runs a shift, started by the window or from a terminal; `nightmorning` keeps or sets aside its work; `nightguard`, `nightrepo`, `nightlead`, `nightstate`, `nightdocs`, `nightsample` and `nightdemo` beside it

  Parts share state through `setShared` keys prefixed `chatdeck.`: current address, mode, view per conversation, unread, queue, archived, hidden, names and so on. Its `mod.json` is `place: none`, with palette entries for search, the three views and the sidebar toggle.
- **`chatdeck-toast`** is the notification toast.

**`herdr` functions:**
- reading state: `agents`, `spaces`, `terminals`, `panes`, `window`, `settings`, `theme`, `layout`
- shared state: `shared` / `setShared`
- overlays: `openOverlay` (popups and a frameless window), `closeOverlay`
- programs: `exec`, `hc`
- files: `readTextFile`, `writeTextFile`, `watchFolder`, `pickFiles`, `pickFolder`
- other: `setAgentOrder`, `setWindowTitle`, `notify`, `home`, `appHome`

**Commands:**
- `layout.select`, `layout.show`, `layout.hide`, `layout.resize`
- `tab.new`, `tab.close`, `tab.rename`
- `agent.focus`
- `space.new`, `space.move`
- `pane.split`
- `app.settings`

**Programs:**
- `hc`: send, read, keys, wait, get.
- `node`, running the scripts in `mods/chatdeck/bin`:
  - `transcript.mjs`: a session JSONL turned into chat items. It is incremental and caches in `chatdeck-data/cache`.
  - `history.mjs`: past conversations per project folder. It reads only each log's head and tail, cached by size and modification time.
  - `search.mjs`
  - `statusline.mjs`: Claude Code's status line command. It saves the status JSON per terminal and per session into `chatdeck-data/sessions`, and prints nothing.
  - `helper.mjs`: one long-running node process (terminal `chatdeck-helper`, on 127.0.0.1 with a token in `chatdeck-data/helper.json`). The mod's reads (`transcript.mjs`, `history.mjs`, `running.mjs`, usage limits) and the hooks go to it instead of starting node each time, and fall back to the scripts whenever it isn't there. `transcript.mjs` through it sends only what changed since the chat's copy.
  - `chatdeck-hook` (bash): what Claude Code runs for the task-board gate and the status line on macOS and Linux. It talks to the helper with the shell's own `/dev/tcp`, starting no program, and runs `taskgate.mjs` or `statusline.mjs` itself when the helper can't answer.
  - `watchdog.mjs --all`: one watchdog for every team (terminal `chatdeck-watch`).
  - `team.mjs`: the `team` command for Coordination, with `jev.mjs`. It calls the Jev API only when `TYPESAFE_API_KEY` is set and `CHATDECK_JEV` isn't `off`. Without Jev, models and effort come from `--model`/`--effort` or a default by role (lead opus·high, implementer sonnet·medium, reviewer sonnet·high, others haiku·medium), messages between workers go through the lead, and idle workers aren't reused automatically. Each member gets a `chatdeck.picked` label: `jev`, `you` or `default`.
  - `frugal-week.mjs`
- Five Claude Code skills ship alongside it: `chatdeck-team` and `team-digest`, plus `design-board` and `improvement-round`, which load on demand (design work, a lead's improvement round).

**Art:** 29 single-colour 24×24 stroke SVG icons in `mods/chatdeck/icons`, and `layouts/chatdeck.svg` as the picker preview.

## Watch out

- **Live updates:**
  - Claude Code writes the session log only after the first message, so a new chat has no log yet. Treat a missing file as "No messages yet", not as an error.
  - `watchFolder` paths come back prefixed `\\?\` on Windows. Normalise them before comparing.
  - Hot reload keeps view instances, so key long-running loops by code version or the old loop keeps running.
  - The mod runtime has no `setTimeout`: use `cx.sleep` or `cx.timer`.
- **Sending:**
  - `hc send` can wait up to 60s, for example for a draft typed in the terminal. Call it with a long timeout (150s) and check the result, or messages are dropped silently.
  - Send one message at a time.
- **Startup:**
  - Kept terminals come back as bare shells after a reboot. Don't show those as conversations.
  - Load history after spaces have arrived.
  - Rate limits appear in the status JSON only after a reply: fall back to the newest saved ones and drop windows that have reset.
- **Suggested prompts:**
  - Claude Code's suggestion is read from the screen, in the input box between the two bottom rules.
  - `Try "…"` is the empty-box placeholder, not a suggestion.
- **The floating digest card:**
  - It must be a separate frameless window placed in window pixels; a popup can only cover the chat half in Split.
  - Report its size only after its data loads.
- **Windows:**
  - The window frame hides the top pixel row, so offset the header 2 logical px when not maximised.
  - Zoom (`settings().zoom`) scales everything: divide measured sizes by it.
- **Assumptions:**
  - Claude Code's statusLine must point at `bin/chatdeck-hook statusline` (or `bin/statusline.mjs` on Windows), or the status bar stays empty. That replaces any other status line.
  - Frugal is optional; without it, the first status line shows just the session's effort, which opens a level picker.
  - Jev is optional (see team.mjs above).
  - Coordination needs `team` on PATH.
- **Not in the views:**
  - The layout has no file tree or editor.
  - Non-Claude agents show only as terminals.

## Done when

- `herdr-app check` passes for both mods, and switching to the layout shows the header, sidebar, chat and status bar with no errors in `herdr-app status`.
- The sidebar lists each space with its live conversations (dot, name, status, age) and its ended ones under them.
- Right-click → Rename renames a running chat's tab, Archive hides an ended one under "Archived (N)", and Cancel closes the menu.
- A message typed in the composer reaches the agent's terminal. The reply appears in the chat within about a second of the terminal showing it.
- While the agent works, Send reads "Queue", Stop is to its right, and a queued message is sent when the agent finishes.
- A turn with several tool calls folds into one summary card that opens with "Show steps".
- A compacted conversation shows one "Conversation compacted" pill that opens the summary.
- Chat / Split / Terminal switch per conversation; Split shows the live terminal at the right.
- After a reply, the status bar shows the model, context % and the 5-hour and weekly usage.
- Ctrl+Shift+K opens search, and a result opens its conversation.
- When an agent asks a question, the toast shows its choices, and clicking one answers in the terminal.
