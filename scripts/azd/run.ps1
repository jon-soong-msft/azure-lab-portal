# Runs an azd hook script with Git Bash on Windows (bash.exe on PATH may be WSL instead).
param([Parameter(Mandatory)][string]$Hook)
$ErrorActionPreference = 'Stop'

$candidates = @()
$git = Get-Command git -ErrorAction SilentlyContinue
if ($git) { $candidates += Join-Path (Split-Path (Split-Path $git.Source)) 'bin\bash.exe' }
$candidates += Join-Path $env:ProgramFiles 'Git\bin\bash.exe'
$bash = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $bash) { throw 'Git Bash is required on Windows: https://git-scm.com/download/win' }

& $bash (Join-Path $PSScriptRoot "$Hook.sh").Replace('\', '/')
exit $LASTEXITCODE
