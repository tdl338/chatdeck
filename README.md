# Chatdeck

A chat-first layout for [Herdr](https://herdr.dev). Claude Code conversations read like a chat app instead of a terminal:

- **Sidebar:** your spaces and conversations, including ended ones, which you can resume, rename, archive or delete from the right-click menu.
- **Views:** Chat, Split (chat beside the terminal) or Terminal.
- **Chat:** finished turns fold into one-line summaries, and compactions show as a single line you can open.
- **Status bar:** model, context and usage limits.
- **Coordination:** teams of agents (a lead plus workers), with a "While you were away" digest. Members work from a shared task board, the lead collects questions only you can answer, and a watchdog keeps the team moving through idle stretches and usage limits.

![A Chatdeck team in Coordination: the lead in the middle, workers around it, and the messages between them](preview.png)

## What it needs

- Herdr (herdr-app with herdr-core, `hc`, on PATH)
- Claude Code
- Node.js 18+ on PATH: the mod runs its helper scripts in `mods/chatdeck/bin` with `node`.
- Optional:
  - Jev (`TYPESAFE_API_KEY` in the environment), for teams. See [Running without Jev](#running-without-jev): everything works without it.
  - The [Frugal](https://github.com/tdl338/frugal) Claude Code plugin, for the Frugal readout in the status bar (`/plugin install frugal --marketplace tdl338/frugal`). Without it, that part stays empty.

What it touches:
- It runs programs: `node` and `hc`.
- It reads Claude Code's logs in `~/.claude/projects`.
- It keeps its own state in `~/.config/herdr-app/chatdeck-data`.
- Deleting a conversation moves its log to `chatdeck-data/trash` rather than erasing it.
- The only network use is the optional Jev call above, and none when Jev is off.

## Install

On Windows, run `install.ps1` from this folder (`powershell -ExecutionPolicy Bypass -File install.ps1`). It copies everything below and never overwrites existing files. Then do steps 4–6.

To install by hand:

1. Copy `layouts/chatdeck.json` and `layouts/chatdeck.svg` to `~/.config/herdr-app/layouts/`.
2. Copy `mods/chatdeck` and `mods/chatdeck-toast` to `~/.config/herdr-app/mods/`.
3. Copy `claude/skills/*` to `~/.claude/skills/`, and `bin/team` and `bin/team.cmd` to a folder on PATH (for example `~/.local/bin`). These are only needed for Coordination teams.
4. Merge `keys.json` into `~/.config/herdr-app/keys.json`, adding the `layout:chatdeck` section.
5. Point Claude Code's status line at Chatdeck's bridge in `~/.claude/settings.json`, replacing any status line you already have. On macOS and Linux:
   ```json
   "statusLine": { "type": "command", "command": "bash \"~/.config/herdr-app/mods/chatdeck/bin/chatdeck-hook\" statusline", "padding": 0 }
   ```
   `chatdeck-hook` hands the status to Chatdeck's helper, which is already running, instead of starting node each time; it runs the script itself when the helper isn't there. On Windows:
   ```json
   "statusLine": { "type": "command", "command": "node \"~/.config/herdr-app/mods/chatdeck/bin/statusline.mjs\"", "padding": 0 }
   ```
   Use the full path to your home folder in place of `~`, for example `/Users/you/...` or `C:/Users/you/...`.

   The bridge prints nothing, so the status moves to Chatdeck's bar. Set `CHATDECK_STATUSLINE_TEXT=1` to keep a short line in the terminal too.
6. Run `herdr-app check ~/.config/herdr-app/mods/chatdeck`, then switch to the layout with **ctrl-shift-l** (or `herdr-app do layout.switch --name chatdeck`).

## pi

If [pi](https://github.com/earendil-works/pi) is installed, a π button beside each space's + starts a pi conversation that the chat view can read (it loads `pi/chatdeck-bridge.ts` with `-e`; a pi started any other way shows only its terminal). pi conversations are not part of search, past conversations or teams. pi runs commands without asking first.

## Running without Jev

Jev is an optional judge that Coordination teams use to pick each member's model and effort and to route messages. Chatdeck uses it only when `TYPESAFE_API_KEY` is set. To turn it off while a key is set, set `CHATDECK_JEV=off` before starting Herdr.

Without Jev:

- **Models and effort:** the lead chooses them for each worker with `--model` and `--effort` (its prompt tells it to). Otherwise a default by role applies:

  | Role | Model | Effort |
  | --- | --- | --- |
  | lead | opus | high |
  | implementer | sonnet | medium |
  | reviewer | sonnet | high |
  | tester, writer, helper | haiku | medium |

  In the Add member form, pick Model and Effort yourself, or leave them on **Auto** for that default. A member's chat header says where its settings came from: (Jev), (set by you) or (default).
- **Messages between workers** go through the lead, which relays them. `team send <name> "..." --direct` sends a plain fact straight to the member.
- **Idle workers** aren't reused automatically. The lead is told to check `team ls` and hand new work to a free worker itself.
- **Status bar:** without the Frugal plugin, the first line shows the session's effort. Click it to change the level.

No request leaves your machine when Jev is off.

## Keys

| Key | Action |
| --- | --- |
| ctrl-shift-k | search all chats |
| ctrl-alt-1 / 2 / 3 | Chat, Split or Terminal view |
| ctrl-shift-b | toggle the sidebar |
| ctrl-shift-j | toggle the panel |

## Install from GitHub

```powershell
git clone https://github.com/tdl338/chatdeck
cd chatdeck
powershell -ExecutionPolicy Bypass -File install.ps1
```

Then follow steps 4–6 above.

## Micro tools

A row under the title shows small tools that watch something, one chip each; a chip opens its card, and **Go to hub** opens a page of
all of them in place of the chat (**Back to chat** returns). Chatdeck ships the memory guard (macOS, needs python3), which stops a
runaway agent command before it freezes the machine. Write your own with a status file and a `tool.json`: see
`mods/chatdeck/tools/README.md`. The bar and the hub need the newer `layouts/chatdeck.json` (copy it again; updates never replace
your layout). With an older layout the worst tool shows in the status bar and the hub opens as a popup.

The **Dashboard** is the first row in the sidebar: one page with a health bar (watchdog, tools, usage limits), a map of which teams wait on you and for what, and a box at the bottom: type to filter the map, or press Enter to ask in a new chat that starts with your question and what the page shows. Its badge counts what needs you; click the badge to go to the next one. It needs the newer `layouts/chatdeck.json` too; with an older layout it opens as a popup.

**Self-heal** is the second tool, for people who work on Chatdeck itself: it and the **System** sidebar area are hidden unless developer mode is on (`team dev on`). Chatdeck logs what it doesn't recognise (`team unhandled`); self-heal turns that into fixes. Its card
shows what was caught, what is being fixed, and the `heal/*` branches waiting for review. A fix is an interactive Claude Code session (a member of the Chatdeck team, under **System** in the sidebar) in a git worktree on its
own branch: you can watch it, answer it and ask for changes. It tests, and stops there: it never pushes, merges or touches your checkout or the installed Chatdeck. Automatic fixes are
limited (up to 3 sessions a day, one working at a time, cool-down after a failure, not under memory pressure). A session takes up to 10 open items of the same kind together, so a backlog (say, 17 unknown record types) is one branch to review, not a fix a day. Pause automatic fixes from the card or `team heal pause`. Settings:
`team heal set max_per_day=2`, `team heal set batch_size=5` (see `DEFAULTS` in `mods/chatdeck/bin/heal.mjs`).

## Updates

Chatdeck has a version, and each version is a tagged release on GitHub. Once a day it checks for a newer release; when there is one, **Update to x.y.z** appears at the bottom of the sidebar. Click it to see what changed, then choose **Update now**, **Later** or **Skip this version**. Nothing is installed without your click.

- **Update now** runs that release's `install.ps1 -Update`. It replaces Chatdeck's own files and keeps the old ones in `chatdeck-data/backups`. Your teams, history, settings, layout and keys stay as they are.
- From a terminal: `node ~/.config/herdr-app/mods/chatdeck/bin/update.mjs check --force`, then `... apply`.
- **Don't check for updates** in the same box turns the check off; `update.mjs on` turns it back on. The check is one request to GitHub's public API and sends nothing about you or your work.

Releasing (maintainers): move the Unreleased notes in CHANGELOG.md under `## x.y.z (date)`, set `version` in `mods/chatdeck/mod.json`, merge to main, then run `node scripts/release.mjs`.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). Please report security problems privately, as [SECURITY.md](SECURITY.md) describes.

## Fonts

Chatdeck ships Geist SemiBold and Bold (`mods/chatdeck/fonts`) so that semibold and bold text render: the Geist Herdr bundles has one weight. They are © The Geist Project Authors, under the SIL Open Font License 1.1 (`mods/chatdeck/fonts/OFL.txt`).

## Remove

Delete the files you copied: the layout and both mods, the skills and the `team` shims. Undo the status line change, and optionally delete `~/.config/herdr-app/chatdeck-data`.
