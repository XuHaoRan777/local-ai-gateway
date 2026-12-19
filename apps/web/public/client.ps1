param(
 [Parameter(Mandatory=$true)][string]$Model,
 [Parameter(Mandatory=$true)][string]$Prompt,
 [string]$Image,
 [string]$Base = 'http://127.0.0.1:8787'
)
$ErrorActionPreference = 'Stop'
$models = (Invoke-RestMethod "$Base/v1/models").models
if ($models.alias -notcontains $Model) { throw 'Unknown model' }
$ids = @()
if ($Image) {
  $resolved = (Resolve-Path -LiteralPath $Image).Path
  Add-Type -AssemblyName System.Net.Http
  $client = [System.Net.Http.HttpClient]::new()
  $form = [System.Net.Http.MultipartFormDataContent]::new()
  try {
    $form.Add([System.Net.Http.StreamContent]::new([IO.File]::OpenRead($resolved)),'file','upload.png')
    $response = $client.PostAsync("$Base/v1/assets",$form).GetAwaiter().GetResult()
    $null = $response.EnsureSuccessStatusCode()
    $raw = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  } finally {
    $form.Dispose()
    $client.Dispose()
  }
  $ids += ($raw | ConvertFrom-Json).assetId
}
$payload = @{model=$Model;prompt=$Prompt;referenceAssetIds=$ids} | ConvertTo-Json -Compress
$headers = @{'Idempotency-Key' = [guid]::NewGuid().ToString()}
$id = (Invoke-RestMethod "$Base/v1/images/generations" -Method Post -Headers $headers -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($payload))).jobId
Write-Output $id
do {
  Start-Sleep -Seconds 1
  $job = Invoke-RestMethod "$Base/v1/jobs/$id"
} while ($job.status -in 'queued','submitting','running')
foreach ($asset in $job.results) {
  $response = Invoke-WebRequest "$Base/v1/assets/$asset/content" -UseBasicParsing -OutFile "$asset.image" -PassThru
  $ext = ([string]$response.Headers['Content-Type']).Split('/')[1]
  Rename-Item -LiteralPath "$asset.image" -NewName "$asset.$ext"
}
$job | Select-Object status,elapsed,error
