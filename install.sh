#!/bin/sh
# Installs Chatdeck into Herdr on a Mac or Linux (Windows: install.ps1, which does the same).
#   sh install.sh            never overwrites: anything already there is skipped and reported
#   sh install.sh --update   replaces Chatdeck's own files (its two mods, its skills and the team command) with this copy, after moving the
#                            old ones to chatdeck-data/backups/<time>. Your teams, history, settings, layout and keys are left as they are.
set -eu
update=
case "${1:-}" in
  '') ;;
  --update) update=1 ;;
  *) echo "usage: sh install.sh [--update]" >&2; exit 2 ;;
esac
case "$(uname -s)" in
  Darwin) mac=1 ;;
  MINGW* | MSYS* | CYGWIN*) echo "On Windows, run this in PowerShell instead: powershell -ExecutionPolicy Bypass -File install.ps1" >&2; exit 1 ;;
  *) mac= ;;
esac
src=$(cd "$(dirname "$0")" && pwd)
app=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
bin=$HOME/.local/bin

copy_new() { # from, to
  if [ -e "$2" ] || [ -L "$2" ]; then echo "skipped (already there): $2"; return; fi
  mkdir -p "$(dirname "$2")"; cp -R "$1" "$2"; echo "added: $2"
}
copy_new "$src/layouts/chatdeck.json" "$app/layouts/chatdeck.json"
copy_new "$src/layouts/chatdeck.svg" "$app/layouts/chatdeck.svg"
if [ -n "$update" ]; then # all of it or nothing: a part that fails puts every part back. The same program as "Update now".
  command -v node >/dev/null 2>&1 || { echo "Not found: node. An update needs it: https://nodejs.org" >&2; exit 1; }
  exec node "$src/mods/chatdeck/bin/installfiles.mjs" --update "$src"
fi
copy_new "$src/mods/chatdeck" "$app/mods/chatdeck"
copy_new "$src/mods/chatdeck-toast" "$app/mods/chatdeck-toast"
for s in chatdeck-team team-digest design-board improvement-round; do copy_new "$src/claude/skills/$s" "$HOME/.claude/skills/$s"; done
copy_new "$src/bin/team" "$bin/team"
[ ! -f "$bin/team" ] || chmod +x "$bin/team" 2>/dev/null || true

echo
# Only said, never fixed: what is missing is yours to install.
for c in node claude herdr-app; do command -v "$c" >/dev/null 2>&1 || echo "Not found yet: $c. The guide says how to install it: docs/GETTING-STARTED.md"; done
if command -v node >/dev/null 2>&1; then
  v=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
  [ "$v" -ge 18 ] || echo "Your Node.js is too old ($(node --version)). Chatdeck needs 18 or newer: https://nodejs.org"
fi
case ":$PATH:" in *":$bin:"*) ;; *) echo "$bin isn't on your PATH. Only Coordination teams need it; the guide says how to add it." ;; esac

if [ -n "$mac" ]; then k='Cmd+Shift+L'; else k='Ctrl+Shift+L'; fi
echo "Now open Herdr and press $k until you see Chatdeck. Its setup does the rest."
