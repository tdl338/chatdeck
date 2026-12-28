# Contributing

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Before you start

For anything bigger than a small fix, open an issue first so we can agree on the approach.

## Making a change

1. Fork the repository and make a branch from `main`.
2. Work on your installed copy in `~/.config/herdr-app/mods/chatdeck`, where Herdr reloads it as you save, then copy your changes into the repository.
3. Check it:
   - `herdr-app check ~/.config/herdr-app/mods/chatdeck` passes (and for `chatdeck-toast` if you changed it).
   - Switch to the layout and try what you changed.
   - If you changed Coordination, try it both with and without Jev (`CHATDECK_JEV=off`).
   - On Windows, don't run `scripts/test-*.mjs`: they refuse, because their stand-in for Herdr doesn't work there and they could reach your own terminals. Use macOS, Linux or WSL.
4. Don't commit the `gpui-kit.d.ts` files that `herdr-app check` generates, anything from `chatdeck-data`, or paths with your own home folder in them. The automated check rejects these.
5. Run the tests: `node scripts/run-tests.mjs` (or some of them: `node scripts/run-tests.mjs coord search`). They use a temporary folder and a stand-in for Herdr, never your own setup.
6. Open a pull request saying what changed and how you tested it. Screenshots help for anything visible.

`main` is protected: every change goes through a pull request, the check must pass, and history stays linear (squash merge).

## Style

- Match the code around you. Mods use Herdr's builder style (`div().gap(8).child(...)`).
- Interface text is short and plain: say what happened and what to do next.
- Keep it working without optional pieces: Jev, Frugal and Coordination teams.

By contributing, you agree that your work is released under the [MIT License](LICENSE).
