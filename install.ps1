# Installs Chatdeck into Herdr. Never overwrites: anything already there is skipped and reported.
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
Copy-New "$src\mods\chatdeck"         "$app\mods\chatdeck"
Copy-New "$src\mods\chatdeck-toast"   "$app\mods\chatdeck-toast"
Copy-New "$src\claude\skills\chatdeck-team" "$claude\skills\chatdeck-team"
Copy-New "$src\claude\skills\team-digest"   "$claude\skills\team-digest"
Copy-New "$src\bin\team"     "$bin\team"
Copy-New "$src\bin\team.cmd" "$bin\team.cmd"
Write-Host ""
Write-Host "Still to do by hand (see README.md):"
Write-Host " 1. Add the keys in keys.json to $app\keys.json"
Write-Host " 2. Set Claude Code's status line to Chatdeck's bridge in $claude\settings.json"
Write-Host " 3. Make sure $bin is on PATH, then switch layouts with ctrl-shift-l"
