# Security

Chatdeck runs on your machine inside Herdr, with your account's rights.

**What it reads and writes.** It reads Claude Code's logs in `~/.claude/projects` and keeps its own state in `~/.config/herdr-app/chatdeck-data`. Set up Chatdeck can add its keys to Herdr's `keys.json` and its status bar to Claude Code's `settings.json`, each only when you press its button and after a copy is kept. Teams and Night Shift work in your projects through git.

**Programs it runs.** `node`, `hc` and `git`. Also, when you use the part that needs them:

- `claude`: conversations, teams and Night Shift, and `claude plugin` to list, install and remove plugins in the Skills window. When you type `/` in a message box, Claude Code is started for a moment to ask which commands the conversation has: without a message, hooks or connections. A plugin is other people's code: install only what you trust.
- `gh`: Night Shift reads the project's open issues labelled `night-shift` once, when it starts. Teams can use the GitHub account you name for a project.
- `tailscale`: the phone page.
- Your system's own tools: to read the sleep settings, and to unpack and install an update.

**What it sends over the network itself.**

- To GitHub, at most once a day: which release is the newest. Nothing about you or your work is in that request, and the update note can switch it off. An update is downloaded only when you press the button.
- To Anthropic, only when `CHATDECK_ANTHROPIC_KEY` or `ANTHROPIC_API_KEY` is set: a team task's text and the files given with it, to count their tokens. `CHATDECK_COUNT_TOKENS=off` stops it.
- To Jev, only when `TYPESAFE_API_KEY` is set: see [Running without Jev](README.md#running-without-jev). `CHATDECK_JEV=off` stops it.
- To ActivityWatch, only when you switch that on: what you work on, to the ActivityWatch on this computer unless you allow another address.

The programs above use the network too. Claude Code sends your conversations to Anthropic, and `git` and `gh` talk to GitHub.

**Night Shift** runs agents while you're away. A guard refuses every command that isn't on its list, and they work in copies of the project, on branches of their own. It is a check on what they ask to do, not a sandbox: the project's own tests run with your account's rights. See `specs/night-shift.md`.

The phone page is off until you switch it on. It then runs a web server on 127.0.0.1, which Tailscale Serve shares with your own Tailscale account, behind a PIN. Team members' conversations are on it only if you choose Read in the Phone page window; code and command output are left out and common kinds of passwords and keys are hidden, not every kind. If you choose Read and answer, it can also answer a team's open questions; it refuses what reads like a permission, which it tells by words. If you choose Full control, it can send a message to any agent, send it files (kept in `chatdeck-data/phone/files` for 7 days, readable by your account only), stop it, answer its permission prompts and a team's permission questions, and change its model and effort. It can also start, stop and delete teams, start and stop Night Shifts, merge a night's work into your project (keep) or set it aside, and run Chatdeck's Install and Release where their permissions are given. It shows code, command output and ordinary conversations too. Agents can run commands, so whoever has the unlocked phone and the PIN then has your account's rights on that computer. Giving a permission, a message that reads like one, and stopping, deleting, keeping, discarding or releasing need a slider; that guards against a slip, not against someone else. From the phone the page can only be allowed less or switched off, never more. See `specs/phone-page.md`.

## Reporting a problem

Please don't open a public issue for a security problem. Report it privately through GitHub: the **Security** tab → **Report a vulnerability**.

Say what's affected, how to reproduce it, and what someone could do with it. You'll get a reply within a week.

## Supported versions

Only the latest commit on `main` is supported.
