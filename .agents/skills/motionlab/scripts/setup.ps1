$ErrorActionPreference = 'Stop'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Install Node.js 22+ and restart PowerShell.' }
$major = [int]((& node --version).TrimStart('v').Split('.')[0])
if ($major -lt 22) { throw 'Node.js 22+ required.' }
$ff = if ($env:MOTIONLAB_FFMPEG) { $env:MOTIONLAB_FFMPEG } else { 'ffmpeg' }
& $ff -hide_banner -version
if ($LASTEXITCODE -ne 0) { throw 'ffmpeg unavailable. Add ffmpeg to PATH or set MOTIONLAB_FFMPEG.' }
$filters = & $ff -hide_banner -filters 2>&1 | Out-String
if ($LASTEXITCODE -ne 0 -or $filters -notmatch '\bdrawtext\b' -or $filters -notmatch '\btile\b') { throw 'ffmpeg must support drawtext and tile.' }
$encoders = & $ff -hide_banner -encoders 2>&1 | Out-String
if ($LASTEXITCODE -ne 0 -or $encoders -notmatch '\blibx264\b') { throw 'ffmpeg must support libx264.' }
Push-Location $PSScriptRoot
try {
 & node --input-type=module -e "await import('playwright-core')"
 if ($LASTEXITCODE -ne 0) { throw 'Run npm ci --ignore-scripts in the skill scripts directory.' }
 $browser = & node --input-type=module -e "import {browserExecutable} from './lib.mjs'; console.log(browserExecutable());"
 if ($LASTEXITCODE -ne 0) { throw 'MotionLab could not resolve the render browser.' }
} finally { Pop-Location }
Write-Output "Ready. Browser: $browser. No packages or browsers installed by setup."
