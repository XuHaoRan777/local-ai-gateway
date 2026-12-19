param(
  [Parameter(Mandatory=$true)][ValidateSet("Backup","Restore")][string]$Action,
  [Parameter(Mandatory=$true)][string]$DataDir,
  [Parameter(Mandatory=$true)][string]$KeyDir,
  [ValidatePattern('^[a-z0-9][a-z0-9-]+$')][string]$Project = 'ai-image-gateway'
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Invoke-CheckedDocker {
  & docker @args
  if ($LASTEXITCODE -ne 0) { throw "Docker operation failed. Destination must be checked before use." }
}

$data = (Resolve-Path -LiteralPath $DataDir).Path
$key = (Resolve-Path -LiteralPath $KeyDir).Path
if ($data -eq $key) { throw 'Store the master key separately.' }
$volumes = @('pg','bootstrap','images','keys')
$existing = @(Invoke-CheckedDocker volume ls --format '{{.Name}}')
$backup = $Action -eq 'Backup'
foreach ($v in $volumes) {
  $dir = if ($v -eq 'keys') { $key } else { $data }
  $file = Join-Path $dir "$v.tar"
  if ($backup) {
    if ($existing -notcontains "$($Project)_$v" -or (Test-Path -LiteralPath $file)) { throw "Missing volume or archive already exists for $v" }
  } else {
    if ($existing -contains "$($Project)_$v" -or !(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Use a fresh project name and complete backup for $v" }
  }
}

if ($backup) {
  $running = @(Invoke-CheckedDocker compose -p $Project ps --services --status running)
  Invoke-CheckedDocker compose -p $Project stop app db
} else {
  # Only create empty containers and volumes. Do not run a recovered queue automatically.
  Invoke-CheckedDocker compose -p $Project create --no-build db
  Invoke-CheckedDocker volume create --label "com.docker.compose.project=$Project" --label "com.docker.compose.volume=images" "$($Project)_images"
  Invoke-CheckedDocker volume create --label "com.docker.compose.project=$Project" --label "com.docker.compose.volume=keys" "$($Project)_keys"
}
try {
  foreach ($v in $volumes) {
    $dir = if ($v -eq 'keys') { $key } else { $data }
    $name = "$($Project)_$v"
    if ($backup) {
      Invoke-CheckedDocker run --rm --network none -v "$($name):/source:ro" -v "$($dir):/archive" postgres:17-alpine tar -cf "/archive/$v.tar" -C /source .
    } else {
      Invoke-CheckedDocker run --rm --network none -v "$($name):/target" -v "$($dir):/archive:ro" postgres:17-alpine tar -xf "/archive/$v.tar" -C /target
    }
  }
} finally {
  if ($backup -and $running -contains 'db') { Invoke-CheckedDocker compose -p $Project start db }
  if ($backup -and $running -contains 'app') { Invoke-CheckedDocker compose -p $Project start app }
}
