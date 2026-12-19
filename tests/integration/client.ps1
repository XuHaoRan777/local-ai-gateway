$ErrorActionPreference = 'Stop'
$base = 'http://127.0.0.1:18787'
$h = @{'X-Studio'='1';'Sec-Fetch-Site'='same-origin'}
$token = (Invoke-RestMethod "$base/studio/tokens" -Headers $h -Method Post -Body '{"name":"PS"}' -ContentType 'application/json').secret
$model = (Invoke-RestMethod "$base/v1/models" -Headers @{Authorization="Bearer $token"}).models | Where-Object { $_.alias -like 'model-*' } | Select-Object -First 1
Push-Location "$PSScriptRoot/../../.local/reports"
try {
 $p = ConvertTo-SecureString $token -AsPlainText -Force
 $job = & "$PSScriptRoot/../../apps/web/public/client.ps1" -ProjectToken $p -Model $model.alias -Prompt 'PS upload' -Image 'sample.png' -Base $base
 if ($job[-1].status -ne 'succeeded') { throw 'Client failed' }
 Write-Output 'PASS standalone PowerShell client'
} finally { Pop-Location }
