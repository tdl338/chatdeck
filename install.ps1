# Installs Chatdeck into Herdr. Never overwrites: anything already there is skipped and reported.
# -Update: replaces Chatdeck's own files (its two mods, its skills and the team command) with this copy, after moving
# the old ones to chatdeck-data\backups\<time>. Your teams, history and settings (chatdeck-data) are left as they are,
# and so are the layout and keys, which you may have changed: a release that changes them says so in its notes.
param([switch]$Update)
$ErrorActionPreference = 'Stop'
$src  = $PSScriptRoot
$app  = if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { Join-Path $HOME '.config\herdr-app' }
$claude = Join-Path $HOME '.claude'
$bin  = Join-Path $HOME '.local\bin'
function Copy-New($from, $to) {
  if (Test-Path $to) { Write-Host "skipped (already there): $to" -ForegroundColor Yellow; return }
  New-Item -ItemType Directory -Force -Path (Split-Path $to) | Out-Null
  Copy-Item -Recurse $from $to; Write-Host "added: $to"
}
Copy-New "$src\layouts\chatdeck.json" "$app\layouts\chatdeck.json"
Copy-New "$src\layouts\chatdeck.svg"  "$app\layouts\chatdeck.svg"
if ($Update) {
  # All of it or nothing: a part that fails puts every part back. The same program as "Update now".
  node "$src\mods\chatdeck\bin\installfiles.mjs" --update "$src"
  exit $LASTEXITCODE
}
Copy-New "$src\mods\chatdeck"         "$app\mods\chatdeck"
Copy-New "$src\mods\chatdeck-toast"   "$app\mods\chatdeck-toast"
Copy-New "$src\claude\skills\chatdeck-team" "$claude\skills\chatdeck-team"
Copy-New "$src\claude\skills\team-digest"   "$claude\skills\team-digest"
Copy-New "$src\claude\skills\design-board" "$claude\skills\design-board"
Copy-New "$src\claude\skills\improvement-round" "$claude\skills\improvement-round"
Copy-New "$src\bin\team"     "$bin\team"
Copy-New "$src\bin\team.cmd" "$bin\team.cmd"
Write-Host ""
Write-Host "In Herdr, switch layouts with ctrl-shift-l until you see Chatdeck. Its setup does the rest. By hand instead (see README.md):"
Write-Host " 1. Add the keys in keys.json to $app\keys.json"
Write-Host " 2. Set Claude Code's status line to Chatdeck's bridge in $claude\settings.json"
Write-Host " 3. Make sure $bin is on PATH, then switch layouts with ctrl-shift-l"
