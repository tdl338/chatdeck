# Security

Chatdeck runs on your machine inside Herdr. It runs `node` and `hc`, reads Claude Code's logs in `~/.claude/projects`, and keeps its own state in `~/.config/herdr-app/chatdeck-data`. Its only network request is the optional Jev call, made only when `TYPESAFE_API_KEY` is set.

## Reporting a problem

Please don't open a public issue for a security problem. Report it privately through GitHub: the **Security** tab → **Report a vulnerability**.

Say what's affected, how to reproduce it, and what someone could do with it. You'll get a reply within a week.

## Supported versions

Only the latest commit on `main` is supported.
