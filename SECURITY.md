# Security

Chatdeck runs on your machine inside Herdr. It runs `node` and `hc`, reads Claude Code's logs in `~/.claude/projects`, and keeps its own state in `~/.config/herdr-app/chatdeck-data`. It makes three kinds of network request: the optional Jev call, only when `TYPESAFE_API_KEY` is set; a check for updates once a day, one request to GitHub that sends nothing about you or your work and can be turned off (`update.mjs off`); and counting a task's tokens with Anthropic's `count_tokens`, which sends the task's text and its `--context` files, only when `CHATDECK_ANTHROPIC_KEY` or `ANTHROPIC_API_KEY` is set.

## Reporting a problem

Please don't open a public issue for a security problem. Report it privately through GitHub: the **Security** tab → **Report a vulnerability**.

Say what's affected, how to reproduce it, and what someone could do with it. You'll get a reply within a week.

## Supported versions

Only the latest commit on `main` is supported.
