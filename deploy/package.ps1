<#
.SYNOPSIS
构建并导出 codexu-ai-gateway 镜像，工作台与 API 共用 gateway 服务。
.EXAMPLE
.\deploy\package.ps1 gateway
.EXAMPLE
.\deploy\package.ps1 -SkipBuild
.EXAMPLE
.\deploy\package.ps1 -Mirror
#>
[CmdletBinding()]
param(
  [Parameter(Position=0, ValueFromRemainingArguments=$true)]
  [ValidateSet('gateway')][string[]]$Targets=@('gateway'),
  [switch]$SkipBuild,
  [switch]$Mirror
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$repo=Split-Path -Parent $PSScriptRoot
$image='codexu-ai-gateway:latest'
$archive=Join-Path $PSScriptRoot 'codexu-ai-gateway.tar'

function Invoke-GatewayDocker {
  param([string[]]$Arguments)
  # Docker 的进度通过 stderr 发送，Windows PowerShell 5.1 下按原生命令退出码判断。
  $previous=$ErrorActionPreference
  $ErrorActionPreference='Continue'
  $lines=[Collections.Generic.List[string]]::new()
  try {
    & docker @Arguments 2>&1 | ForEach-Object {
      if ([string]$_ -eq 'System.Management.Automation.RemoteException') { return }
      $lines.Add([string]$_)
      Write-Host ([string]$_)
    }
    return @{Code=$LASTEXITCODE;Output=($lines -join [Environment]::NewLine)}
  } finally { $ErrorActionPreference=$previous }
}

function Invoke-GatewayBuild([bool]$UseMirror) {
  $base='node:24-alpine'
  if ($UseMirror) { $base='docker.m.daocloud.io/library/'+$base }
  Write-Host "构建 $image，基础镜像 $base" -ForegroundColor Cyan
  $dockerfile=Join-Path $repo 'apps/api/Dockerfile'
  return Invoke-GatewayDocker -Arguments @('build','--file',$dockerfile,'--build-arg',"NODE_IMAGE=$base",'-t',$image,$repo)
}

function Export-GatewayImage {
  $temp=$archive+'.'+[Guid]::NewGuid().ToString('N')+'.partial'
  try {
    $result=Invoke-GatewayDocker -Arguments @('image','save','--output',$temp,$image)
    if ($result.Code -ne 0 -or !(Test-Path -LiteralPath $temp -PathType Leaf) -or (Get-Item -LiteralPath $temp).Length -le 0) {
      throw '镜像导出失败，请确认镜像存在。原有镜像包未更改。'
    }
    if ([IO.File]::Exists($archive)) {
      $saved=$temp+'.previous'
      [IO.File]::Replace($temp,$archive,$saved)
      Remove-Item -LiteralPath $saved -Force
    }
    else { [IO.File]::Move($temp,$archive) }
    $size=[Math]::Round((Get-Item -LiteralPath $archive).Length/1MB,1)
    Write-Host "已导出 $archive（$size MB）" -ForegroundColor Green
  } finally {
    if (Test-Path -LiteralPath $temp -PathType Leaf) { Remove-Item -LiteralPath $temp -Force }
  }
}

if (!(Get-Command docker -ErrorAction SilentlyContinue)) { throw '请安装 Docker Desktop。' }
$check=Invoke-GatewayDocker -Arguments @('version','--format','{{.Server.Version}}')
if ($check.Code -ne 0) { throw '无法连接 Docker 引擎。' }
foreach ($target in ($Targets | Select-Object -Unique)) {
  Write-Host "打包服务 $target" -ForegroundColor Cyan
  if (!$SkipBuild) {
    $result=Invoke-GatewayBuild $Mirror.IsPresent
    if ($result.Code -ne 0 -and !$Mirror -and $result.Output -match 'failed to resolve source metadata|failed to resolve reference|failed to do request|i/o timeout|TLS handshake timeout|toomanyrequests|registry-1\.docker\.io|auth\.docker\.io|failed to fetch anonymous token') {
      Write-Warning 'Docker Hub 拉取失败，切换镜像源重试一次。'
      $result=Invoke-GatewayBuild $true
    }
    if ($result.Code -ne 0) { throw '构建失败，原有镜像包未更改。' }
  }
  Export-GatewayImage
}
