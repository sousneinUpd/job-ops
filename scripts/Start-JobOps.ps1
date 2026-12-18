[CmdletBinding()]
param(
    [ValidateRange(1, 65535)][int]$Port = 3005,
    [string]$DataDir,
    [switch]$Install,
    [switch]$NoBuild,
    [switch]$SkipModelDownload
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'Initialize-JobOps.ps1')
$node = Get-Command node.exe -CommandType Application | Select-Object -First 1
$npm = Get-Command npm.cmd -CommandType Application | Select-Object -First 1
$version = & $node.Source --version
if ($LASTEXITCODE -ne 0 -or $version -notmatch '^v22\.(\d+)\.' -or [int]$Matches[1] -lt 22) {
    throw 'Install Node.js 22.22.1 (or a newer Node 22 release) and reopen PowerShell.'
}
if (-not $DataDir) { $DataDir = Join-Path $root 'data' }
$env:DATA_DIR = [IO.Path]::GetFullPath($DataDir)
$env:JOBOPS_APP_MODE = 'local'
$env:JOBOPS_BIND_HOST = '127.0.0.1'
$env:JOBOPS_DISABLE_ANALYTICS = 'true'
$env:PORT = [string]$Port
$env:NODE_ENV = 'production'

if (-not $env:JOBOPS_OLLAMA_MODELS_DIR -and $env:USERPROFILE) {
    $sharedModels = Join-Path $env:USERPROFILE '.ollama\models'
    $privateModels = Join-Path $env:DATA_DIR 'ollama-models'
    if ((Test-Path -LiteralPath $sharedModels -PathType Container) -and
        -not (Test-Path -LiteralPath $privateModels -PathType Container)) {
        $env:JOBOPS_OLLAMA_MODELS_DIR = $sharedModels
    }
}
if (-not $env:CODEX_APP_SERVER_BIN) {
    $codex = Get-Command codex.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($codex) { $env:CODEX_APP_SERVER_BIN = $codex.Source }
}

Push-Location -LiteralPath $root
try {
    Initialize-JobOpsDependencies -NpmPath $npm.Source -NodeVersion $version -Force:$Install
    if (-not $SkipModelDownload) {
        $modelDir = $env:JOBOPS_OLLAMA_MODELS_DIR
        if (-not $modelDir) { $modelDir = Join-Path $env:DATA_DIR 'ollama-models' }
        $env:JOBOPS_OLLAMA_MODELS_DIR = [IO.Path]::GetFullPath($modelDir)
        Initialize-JobOpsDefaultModel -ModelDir $env:JOBOPS_OLLAMA_MODELS_DIR
    }
    if (-not $NoBuild) {
        & $npm.Source --workspace job-ops-orchestrator run build:client
        if ($LASTEXITCODE -ne 0) { throw 'Client build failed.' }
    }
    if (-not (Test-Path -LiteralPath 'orchestrator\dist\client\index.html' -PathType Leaf)) {
        throw 'The client is not built. Run without -NoBuild.'
    }
    Set-Location -LiteralPath (Join-Path $root 'orchestrator')
    & $npm.Source run db:migrate:prod
    if ($LASTEXITCODE -ne 0) { throw 'Database migration failed.' }
    Write-Host "JobOps: http://127.0.0.1:$Port"
    & $npm.Source run start
    if ($LASTEXITCODE -ne 0) { throw "JobOps exited with code $LASTEXITCODE." }
} finally {
    Pop-Location
}