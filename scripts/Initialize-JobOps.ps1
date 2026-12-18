# First-run dependency and model setup for the Windows launcher.
function Initialize-JobOpsDependencies {
    param([string]$NpmPath, [string]$NodeVersion, [switch]$Force)
    $fingerprint = "$NodeVersion $((Get-FileHash -LiteralPath 'package-lock.json' -Algorithm SHA256).Hash)"
    $stamp = 'node_modules\.jobops-dependencies'
    $ready = (Test-Path -LiteralPath 'node_modules\tsx\dist\cli.mjs' -PathType Leaf) -and
             (Test-Path -LiteralPath 'node_modules\vite\bin\vite.js' -PathType Leaf) -and
             (Test-Path -LiteralPath $stamp -PathType Leaf) -and
             ((Get-Content -LiteralPath $stamp -Raw).Trim() -eq $fingerprint)
    if (-not $Force -and $ready) { return }
    & $NpmPath ci --include=dev --prefer-offline --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'npm ci failed. Check access to the npm registry and try again.' }
    Set-Content -LiteralPath $stamp -Value $fingerprint -Encoding ascii
}

function Test-JobOpsDefaultModel {
    param([string]$ModelDir)
    $manifestPath = Join-Path $ModelDir 'manifests\registry.ollama.ai\library\qwen3\4b-instruct'
    if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) { return $false }
    try {
        $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
        if (-not $manifest.config -or -not $manifest.layers) { return $false }
        foreach ($part in (@($manifest.config) + @($manifest.layers))) {
            if ($part.digest -notmatch '^sha256:[a-f0-9]{64}$' -or $part.size -le 0) { return $false }
            $blob = Join-Path (Join-Path $ModelDir 'blobs') ($part.digest -replace ':', '-')
            $file = Get-Item -LiteralPath $blob -ErrorAction SilentlyContinue
            if (-not $file -or $file.PSIsContainer -or $file.Length -ne $part.size) { return $false }
        }
        return $true
    } catch { return $false }
}

function Initialize-JobOpsDefaultModel {
    param([string]$ModelDir)
    if (Test-JobOpsDefaultModel -ModelDir $ModelDir) { return }
    $ollama = $env:JOBOPS_OLLAMA_BIN
    if (-not $ollama) {
        $cmd = Get-Command ollama.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($cmd) { $ollama = $cmd.Source }
        elseif ($env:LOCALAPPDATA) {
            $candidate = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'
            if (Test-Path -LiteralPath $candidate -PathType Leaf) { $ollama = $candidate }
        }
    }
    if (-not $ollama) {
        throw 'Install Ollama, then run this script again. Use -SkipModelDownload to start without local models.'
    }

    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    try { $listener.Start(); $endpoint = "127.0.0.1:$($listener.LocalEndpoint.Port)" }
    finally { $listener.Stop() }
    $envKeys = @('OLLAMA_HOST', 'OLLAMA_MODELS', 'OLLAMA_NO_CLOUD')
    $saved = @{}
    foreach ($key in $envKeys) { $saved[$key] = [Environment]::GetEnvironmentVariable($key, 'Process') }

    $process = $null
    try {
        New-Item -ItemType Directory -Force -Path $ModelDir | Out-Null
        $env:OLLAMA_HOST = $endpoint
        $env:OLLAMA_MODELS = $ModelDir
        $env:OLLAMA_NO_CLOUD = '1'
        $process = Start-Process -FilePath $ollama -ArgumentList 'serve' -WindowStyle Hidden -PassThru
        $ready = $false
        for ($i = 0; $i -lt 40 -and -not $process.HasExited; $i++) {
            try {
                Invoke-RestMethod -Uri "http://$endpoint/api/version" -TimeoutSec 1 | Out-Null
                $ready = -not $process.HasExited
                if ($ready) { break }
            } catch {}
            Start-Sleep -Milliseconds 250
        }
        if (-not $ready) { throw 'Ollama could not start for the model download.' }
        Write-Host 'Downloading qwen3:4b-instruct (about 2.5 GB).'
        & $ollama pull 'qwen3:4b-instruct'
        if ($LASTEXITCODE -ne 0 -or -not (Test-JobOpsDefaultModel -ModelDir $ModelDir)) {
            throw 'Ollama did not complete the model download. Check access to the Ollama registry and retry.'
        }
    } finally {
        if ($process) {
            if (-not $process.HasExited) { $process.Kill(); $null = $process.WaitForExit(5000) }
            $process.Dispose()
        }
        foreach ($key in $envKeys) { [Environment]::SetEnvironmentVariable($key, $saved[$key], 'Process') }
    }
}