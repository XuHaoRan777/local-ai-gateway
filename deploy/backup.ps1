# Use with an existing local gateway container. Never stop or copy the shared PostgreSQL instance.
param(
  [Parameter(Mandatory=$true)][ValidateSet('Backup','Restore')][string]$Action,
  [Parameter(Mandatory=$true)][string]$DataDir,
  [Parameter(Mandatory=$true)][string]$KeyDir
)
$ErrorActionPreference='Stop'
$gateway='codexu-ai-gateway'
$client='postgres:18-alpine'
function Invoke-CheckedDocker {
  & docker @args
  if ($LASTEXITCODE -ne 0) { throw 'Docker operation failed. Check the target and partial files before retrying.' }
}

$data=(Resolve-Path -LiteralPath $DataDir).Path
$key=(Resolve-Path -LiteralPath $KeyDir).Path
if ($data -eq $key) { throw 'Keep the key archive separate.' }
$backup=$Action -eq 'Backup'
$files=@((Join-Path $data 'database.dump'),(Join-Path $data 'images.tar'),(Join-Path $key 'keys.tar'))
foreach($file in $files) {
  if ($backup -and (Test-Path -LiteralPath $file)) { throw 'Use an empty backup directory.' }
  if (!$backup -and !(Test-Path -LiteralPath $file -PathType Leaf)) { throw 'Incomplete backup.' }
}
# Use only the five runtime PG settings from the selected container. Do not parse the user's .env.
$info=Invoke-CheckedDocker container inspect --format '{{json .}}' $gateway | ConvertFrom-Json
if ($info.Config.Labels.'com.docker.compose.project' -ne $gateway) { throw 'Unexpected Compose project.' }
$network=@($info.NetworkSettings.Networks.PSObject.Properties.Name)
$localNetwork='codexu-ai-gateway-local'
$directNetwork='codexu-ai-gateway-db'
$direct=$network.Count -eq 2 -and $network -ccontains $directNetwork
if ($network -cnotcontains $localNetwork -or ($network.Count -ne 1 -and !$direct)) {
  throw 'This script only manages the local deployment.'
}
$pgNetwork=if ($direct) { $directNetwork } else { $localNetwork }
foreach ($v in @('images','keys')) {
  if (!($info.Mounts | Where-Object { $_.Name -eq "${gateway}_$v" -and $_.Destination -eq "/$v" })) { throw "Unexpected $v volume." }
}
$start=$info.State.Running
if (!$backup -and $start) { throw 'Restore requires a newly created, never started gateway.' }
$previous=@{}
$pgArgs=@('run','--rm','--network',$pgNetwork)
try {
  foreach($k in @('PGHOST','PGPORT','PGUSER','PGDATABASE','PGPASSWORD')) {
    $entry=@($info.Config.Env | Where-Object { $_.StartsWith("$k=") })
    if ($entry.Count -ne 1) { throw "Missing $k." }
    $previous[$k]=[Environment]::GetEnvironmentVariable($k,'Process')
    [Environment]::SetEnvironmentVariable($k,$entry[0].Substring($k.Length+1),'Process')
    $pgArgs+=@('-e',$k)
  }
  if ($env:PGDATABASE -in @('postgres','template0','template1')) { throw 'Use a dedicated gateway database.' }
  if ($direct -and ($env:PGHOST -cne 'local-pg18' -or $env:PGPORT -ne '5432')) {
    throw 'Unexpected direct database endpoint.'
  }
  if ($backup) {
    if ($start) { Invoke-CheckedDocker stop $gateway | Out-Null }
    $marker=Invoke-CheckedDocker @pgArgs $client psql -XAtw -c 'select fingerprint from public.vault'
    $keyHash=Invoke-CheckedDocker run --rm --network none -v "${gateway}_keys:/keys:ro" $client sha256sum /keys/master
    if (!$marker -or $marker -ne ($keyHash -split ' ')[0]) { throw 'Database/key mismatch.' }
    Invoke-CheckedDocker @pgArgs -v "${data}:/backup" $client pg_dump -w -Fc --no-owner --no-privileges -f /backup/database.dump
  } else {
    $count=Invoke-CheckedDocker @pgArgs $client psql -XAtw -c "select count(*) from pg_tables where schemaname not in ('pg_catalog','information_schema')"
    $existing=Invoke-CheckedDocker run --rm --network none -v "${gateway}_keys:/keys:ro" -v "${gateway}_images:/images:ro" $client find /keys /images -mindepth 1 -print -quit
    if ($count -ne '0' -or $existing) { throw 'Restore only to an empty dedicated database and fresh volumes.' }
    Invoke-CheckedDocker @pgArgs -v "${data}:/backup:ro" $client pg_restore -w --single-transaction --no-owner --no-privileges -d $env:PGDATABASE /backup/database.dump
  }
  foreach ($v in @('images','keys')) {
    $dir=if($v -eq 'keys'){$key}else{$data}
    if($backup) {
      Invoke-CheckedDocker run --rm --network none -v "${gateway}_${v}:/source:ro" -v "${dir}:/archive" $client tar -cf "/archive/$v.tar" -C /source .
    } else {
      Invoke-CheckedDocker run --rm --network none -v "${gateway}_${v}:/target" -v "${dir}:/archive:ro" $client tar -xf "/archive/$v.tar" -C /target
    }
  }
} finally {
  foreach($k in $previous.Keys) { [Environment]::SetEnvironmentVariable($k,$previous[$k],'Process') }
  if ($backup -and $start) { Invoke-CheckedDocker start $gateway | Out-Null }
}
