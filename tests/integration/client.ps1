$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:18787'
$model = (Invoke-RestMethod "$base/v1/models" ).models | Where-Object { $_.alias -like 'model-*' } | Select-Object -First 1
Push-Location "$PSScriptRoot/../../.local/reports"
try {
 $job = & "$PSScriptRoot/../../apps/web/public/client.ps1" -Model $model.alias -Prompt 'PS upload' -Image 'sample.png' -Base $base
 if ($job[-1].status -ne 'succeeded') { throw 'Client failed' }
 Write-Output 'PASS standalone PowerShell client'
} finally { Pop-Location }
