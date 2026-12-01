# Claude Code headersHelper: prints the Authorization header for the job-tracker MCP server.
# Output goes to Claude Code's HTTP client only, never into the conversation.
$ErrorActionPreference = "Stop"
$file = Join-Path $PSScriptRoot "token.dpapi"
if (-not (Test-Path $file)) { Write-Error "No token saved. Run save-token.ps1 first."; exit 1 }
$secure = Get-Content $file | ConvertTo-SecureString
$token = [System.Net.NetworkCredential]::new("", $secure).Password
@{ Authorization = "Bearer $token" } | ConvertTo-Json -Compress
