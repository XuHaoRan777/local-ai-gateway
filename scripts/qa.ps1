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
function Start-GatewayQaStack {
    $override | docker @compose -f - up -d --wait --wait-timeout 120
    if ($LASTEXITCODE -ne 0) { throw 'QA startup failed. Check Docker and local ports.' }
}

try {
    # Keep seeded legacy owners and simulated access changes out of the fresh-install checks.
    Start-GatewayQaStack
    Invoke-GatewayQaCommand pnpm.cmd @('exec', 'tsx', 'tests/integration/shared-access.ts')
    Invoke-GatewayQaCommand docker ($compose + @('down', '--volumes'))

    Start-GatewayQaStack
    Invoke-GatewayQaCommand pnpm.cmd @('exec', 'tsx', 'tests/e2e/empty.ts', '--qa')
    Invoke-GatewayQaCommand pnpm.cmd @('integration')
    Invoke-GatewayQaCommand pnpm.cmd @('browser')
    Invoke-GatewayQaCommand pnpm.cmd @('exec', 'tsx', 'tests/integration/public-api.ts')
} finally {
    # Scope cleanup to the generated project and image, even after a failed test.
    Invoke-GatewayQaCommand docker ($compose + @('down', '--volumes'))
    Invoke-GatewayQaCommand docker @('image', 'rm', $image)
}
