[CmdletBinding()]
param(
    [ValidatePattern('^[0-9A-Za-z][0-9A-Za-z._/-]*$')][string]$Ref = 'main',
    [string]$OutputDir
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$commit = git -C $root rev-parse --verify "${Ref}^{commit}"
if ($LASTEXITCODE -ne 0 -or $commit -notmatch '^[a-f0-9]{40,64}$') {
    throw 'The requested Git commit was not found.'
}
$metadata = git -C $root show "${commit}:orchestrator/package.json"
if ($LASTEXITCODE -ne 0) { throw 'The selected commit does not contain JobOps.' }
$version = ($metadata -join "`n" | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$') {
    throw 'Invalid version in orchestrator/package.json.'
}

$roots = @(
    '.env.example', '.gitignore', '.gitattributes', 'LICENSE', 'README.md',
    'WINDOWS-HANDOFF.md', 'biome.json', 'package.json', 'package-lock.json',
    'career-boards', 'docs-site', 'extractors', 'orchestrator', 'scripts',
    'shared', 'visa-sponsor-providers'
)
$paths = @(git -C $root ls-tree -r --name-only $commit -- $roots)
if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect the commit.' }
foreach ($required in @('WINDOWS-HANDOFF.md', 'scripts/Start-JobOps.ps1', 'scripts/Initialize-JobOps.ps1', 'package-lock.json')) {
    if ($required -notin $paths) { throw "Windows setup is not present in the selected commit: $required" }
}
$forbidden = '(?i)(^|/)(node_modules|data|ollama-models|\.ollama|dist|tmp)(/|$)|(^|/)\.env(?:$|\.(?!example(?:$|\.)))|\.(?:gguf|safetensors|db|sqlite|sqlite3|pfx|pem|exe|dll|msi)(?:$|-wal$|-shm$)|(^|/)jobops-[^/]+\.xml$'
if ($paths | Where-Object { $_ -match $forbidden } | Select-Object -First 1) {
    throw 'The selected Git tree contains a forbidden artifact. Do not distribute this archive.'
}
$tree = @(git -C $root ls-tree -r $commit -- $roots)
if ($LASTEXITCODE -ne 0 -or ($tree | Where-Object { $_ -match '^(120000|160000) ' } | Select-Object -First 1)) {
    throw 'The Windows package must not contain links or Git submodules.'
}

if (-not $OutputDir) { $OutputDir = Join-Path $root 'tmp\windows-release' }
$dir = [IO.Path]::GetFullPath($OutputDir)
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$name = "JobOps-Windows-$version-$($commit.Substring(0, 12))"
$zip = Join-Path $dir "$name.zip"
$checksum = "$zip.sha256"
if ((Test-Path -LiteralPath $zip) -or (Test-Path -LiteralPath $checksum)) {
    throw "Output already exists: $name. Choose a different -OutputDir."
}
try {
    git -C $root archive --format=zip "--output=$zip" "--prefix=$name/" $commit -- $roots
    if ($LASTEXITCODE -ne 0) { throw 'Git could not create the ZIP.' }
    $hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
    Set-Content -LiteralPath $checksum -Value "$hash  $name.zip" -Encoding ascii
} catch {
    Remove-Item -LiteralPath $zip, $checksum -ErrorAction SilentlyContinue
    throw
}
Write-Output $zip