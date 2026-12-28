// Every test loads this before anything else (through lib-testenv.mjs or lib-fakeherdr.mjs). The tests swap Herdr's `hc` for a stand-in that
// Windows can't start (a script without .exe, on a PATH joined with ":"), so there they could reach the real hc and the person's own terminals.
if (process.platform === 'win32') {
  console.error('Not run: Chatdeck\'s tests don\'t work on Windows yet, and could reach your own Herdr terminals. Run them on macOS, Linux or WSL.')
  process.exit(1)
}
