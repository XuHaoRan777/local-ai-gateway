# Run from gate.py in its own PowerShell process. No deployment configuration or shared tags.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)

function Invoke-GatewayQaCommand {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program $Arguments exited with $LASTEXITCODE" }
}

$run = [guid]::NewGuid().ToString('N').Substring(0,12)
$project = "codexu-ai-gateway-qa-$run"
$image = "codexu-ai-gateway-qa:$run"
$env:COMPOSE_DISABLE_ENV_FILE = '1'
$env:COMPOSE_ENV_FILES = $null
$env:COMPOSE_PROJECT_NAME = $project
$env:QA_PG_PASSWORD = [guid]::NewGuid().ToString('N')
$compose = @('compose', '-p', $project, '-f', 'tests/compose.yaml')
# Override both services in memory. The default compose file stays usable for manual QA.
$override = @{services=@{app=@{image=$image}; mock=@{image=$image}}} | ConvertTo-Json -Depth 4 -Compress

Write-Output "QA project $project, ports 18787 and 19090"
Invoke-GatewayQaCommand docker @('build', '-f', 'apps/api/Dockerfile', '-t', $image, '.')
try {
    $override | docker @compose -f - up -d --wait --wait-timeout 120
    if ($LASTEXITCODE -ne 0) { throw 'QA startup failed. Check Docker and local ports.' }

    Invoke-GatewayQaCommand pnpm.cmd @('exec', 'tsx', 'tests/e2e/empty.ts', '--qa')
    Invoke-GatewayQaCommand pnpm.cmd @('integration')
    Invoke-GatewayQaCommand pnpm.cmd @('browser')
    Invoke-GatewayQaCommand pnpm.cmd @('exec', 'tsx', 'tests/integration/client.ts')
    # Python can pass a PowerShell 7 module path into Windows PowerShell 5.1.
    # Only use this host's built-in modules for the standalone client test.
    $env:PSModulePath = Join-Path $PSHOME 'Modules'
    Invoke-GatewayQaCommand powershell.exe @('-NoProfile', '-File', 'tests/integration/client.ps1')
    Invoke-GatewayQaCommand pnpm.cmd @('exec', 'tsx', 'tests/integration/sdk.ts')
} finally {
    # Scope cleanup to the generated project and image, even after a failed test.
    Invoke-GatewayQaCommand docker ($compose + @('down', '--volumes'))
    Invoke-GatewayQaCommand docker @('image', 'rm', $image)
}
