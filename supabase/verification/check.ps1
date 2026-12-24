param([Parameter(Mandatory)][string]$RunDirectory)
$ErrorActionPreference = 'Stop'
$file = (Resolve-Path -LiteralPath (Join-Path $RunDirectory 'run.json')).Path
$run = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
Write-Host "WRITE tests on staging $($run.stage) | run $($run.run)"
$confirm = Read-Host 'Only after approval, type the staging project reference'
if ($confirm -cne $run.stage -or $confirm -eq $run.live) { throw 'Wrong target' }
$key = Read-Host 'Staging publishable key (sb_publishable_...)'
if ($key -cnotmatch '^sb_publishable_[A-Za-z0-9_-]+$') { throw 'Expected publishable key' }
$secure = Read-Host 'Temporary password for the four fictional accounts' -AsSecureString
try {
  $credential = [System.Management.Automation.PSCredential]::new('fixture', $secure)
  $credential.GetNetworkCredential().Password | node (Join-Path $PSScriptRoot 'check.mjs') $file $confirm $key
  if ($LASTEXITCODE -ne 0) { throw 'Verification failed. Review before cleanup.' }
} finally {
  $credential = $null
  $secure.Dispose()
}
