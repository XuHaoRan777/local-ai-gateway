$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:18787'
Push-Location "$PSScriptRoot/../../.local/reports"
try {
 $job = & "$PSScriptRoot/../../apps/web/public/client.ps1" -Prompt 'PS upload' -Image 'sample.png' -Base $base
 if ($job[-1].status -ne 'succeeded') { throw 'Client failed' }
 Write-Output 'PASS standalone PowerShell client'
} finally { Pop-Location }
