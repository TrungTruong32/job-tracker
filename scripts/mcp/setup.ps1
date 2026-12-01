# Connects Claude Code to Job Tracker's MCP endpoint from the CURRENT folder only.
#  1. Asks for the token in a hidden prompt (never on screen, never in shell history).
#  2. Stores it encrypted with Windows DPAPI: only this Windows user on this machine can read it.
#  3. Registers the "job-tracker" MCP server in local scope (this folder, this machine; not
#     tied to the Claude account), using get-header.ps1 as headersHelper.
# Install once: copy this folder's .ps1 files to %USERPROFILE%\.job-tracker\
# Run from the project folder you use with Claude Code:
#   powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.job-tracker\setup.ps1" -Url https://<domain>/api/mcp
param([Parameter(Mandatory = $true)][string]$Url)
$ErrorActionPreference = "Stop"

$helper = Join-Path $PSScriptRoot "get-header.ps1"
if (-not (Test-Path $helper)) { Write-Host "Missing $helper. Copy scripts/mcp/*.ps1 here first." -ForegroundColor Red; exit 1 }

# 1-2. token
$secure = Read-Host -AsSecureString "Paste the Job Tracker token (hidden), then press Enter"
$token = [System.Net.NetworkCredential]::new("", $secure).Password.Trim()
if ($token -notmatch '^jt_[A-Za-z0-9_-]{43}$') {
  Write-Host "That is not a Job Tracker token (expected jt_ + 43 chars, got $($token.Length) chars). Nothing saved." -ForegroundColor Red
  exit 1
}
$file = Join-Path $PSScriptRoot "token.dpapi"
ConvertTo-SecureString $token -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -Path $file -Encoding ascii
icacls $file /inheritance:r /grant:r "$($env:USERNAME):(R,W)" | Out-Null
Set-Clipboard -Value " "
Write-Host "Saved token $($token.Substring(0, 8))... (encrypted). Clipboard cleared." -ForegroundColor Green

# 3. register (skipped when this folder already has it)
$claude = (Get-Command claude -ErrorAction SilentlyContinue).Source
if (-not $claude) { Write-Host "Claude Code CLI not found; token saved, register later." -ForegroundColor Yellow; exit 0 }
function Invoke-Claude([string]$arguments) {
  # Process.Start, not PowerShell's native-arg passing: Windows PowerShell 5.1 drops the JSON quotes.
  $psi = New-Object System.Diagnostics.ProcessStartInfo $claude, $arguments
  $psi.UseShellExecute = $false
  $psi.WorkingDirectory = (Get-Location).Path
  $p = [System.Diagnostics.Process]::Start($psi)
  $p.WaitForExit()
  return $p.ExitCode
}
if ((Invoke-Claude "mcp get job-tracker") -eq 0) {
  Write-Host "job-tracker is already registered for $((Get-Location).Path). Restart Claude Code." -ForegroundColor Green
  exit 0
}
$config = @{
  type          = "http"
  url           = $Url
  headersHelper = "powershell -NoProfile -ExecutionPolicy Bypass -File " + $helper.Replace([char]92, [char]47)  # backslash -> forward slash
} | ConvertTo-Json -Compress
$quoted = '"' + $config.Replace('"', '\"') + '"'
if ((Invoke-Claude "mcp add-json --scope local job-tracker $quoted") -ne 0) { exit 1 }
Write-Host "Registered job-tracker for $((Get-Location).Path) (local scope). Restart Claude Code." -ForegroundColor Green
