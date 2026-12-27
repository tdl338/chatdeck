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
$backup = Join-Path $app ('chatdeck-data\backups\' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
function Copy-New($from, $to) {
  if (Test-Path $to) { Write-Host "skipped (already there): $to" -ForegroundColor Yellow; return }
  New-Item -ItemType Directory -Force -Path (Split-Path $to) | Out-Null
  Copy-Item -Recurse $from $to; Write-Host "added: $to"
}
function Copy-Replace($from, $to, $name) {
  if (-not $Update) { Copy-New $from $to; return }
  if (Test-Path $to) {
    New-Item -ItemType Directory -Force -Path $backup | Out-Null
    Move-Item $to (Join-Path $backup $name)
  }
  New-Item -ItemType Directory -Force -Path (Split-Path $to) | Out-Null
  try { Copy-Item -Recurse $from $to } catch {
    # Never leave the part missing: the old one goes back.
    if (Test-Path $to) { Remove-Item -Recurse -Force $to }
    if (Test-Path (Join-Path $backup $name)) { Move-Item (Join-Path $backup $name) $to }
    throw
  }
  Write-Host "updated: $to"
}
Copy-New "$src\layouts\chatdeck.json" "$app\layouts\chatdeck.json"
Copy-New "$src\layouts\chatdeck.svg"  "$app\layouts\chatdeck.svg"
Copy-Replace "$src\mods\chatdeck"         "$app\mods\chatdeck"         'chatdeck'
Copy-Replace "$src\mods\chatdeck-toast"   "$app\mods\chatdeck-toast"   'chatdeck-toast'
Copy-Replace "$src\claude\skills\chatdeck-team" "$claude\skills\chatdeck-team" 'skill-chatdeck-team'
Copy-Replace "$src\claude\skills\team-digest"   "$claude\skills\team-digest"   'skill-team-digest'
Copy-Replace "$src\claude\skills\design-board" "$claude\skills\design-board" 'skill-design-board'
Copy-Replace "$src\claude\skills\improvement-round" "$claude\skills\improvement-round" 'skill-improvement-round'
Copy-Replace "$src\bin\team"     "$bin\team"     'team'
Copy-Replace "$src\bin\team.cmd" "$bin\team.cmd" 'team.cmd'
Write-Host ""
if ($Update) {
  $v = (Get-Content -Raw "$src\mods\chatdeck\mod.json" | ConvertFrom-Json).version
  Write-Host "Chatdeck $v installed. Herdr reloads it by itself; running team members pick up the new commands at their next one."
  if (Test-Path $backup) { Write-Host "The previous files are in $backup" }
  return
}
Write-Host "Still to do by hand (see README.md):"
Write-Host " 1. Add the keys in keys.json to $app\keys.json"
Write-Host " 2. Set Claude Code's status line to Chatdeck's bridge in $claude\settings.json"
Write-Host " 3. Make sure $bin is on PATH, then switch layouts with ctrl-shift-l"
