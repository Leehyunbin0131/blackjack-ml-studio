param(
    [switch]$Install,
    [switch]$Build,
    [switch]$Dev,
    [switch]$Pipeline,
    [int]$Port = 8000
)
$ErrorActionPreference = "Stop"
$Root = $PSScriptRoot
$Front = Join-Path $Root "frontend"
Set-Location $Root

function Invoke-Npm([string[]]$NpmArgs) {
    Push-Location $Front
    try { & npm @NpmArgs; if ($LASTEXITCODE -ne 0) { throw "npm $($NpmArgs -join ' ') failed" } }
    finally { Pop-Location }
}

function Ensure-FrontDeps {
    if ((Test-Path (Join-Path $Front "package.json")) -and -not (Test-Path (Join-Path $Front "node_modules"))) {
        Write-Host "frontend/node_modules not found; installing frontend dependencies..."
        if (Test-Path (Join-Path $Front "package-lock.json")) { Invoke-Npm @("ci") } else { Invoke-Npm @("install") }
    }
}

if ($Install) {
    python -m pip install -r requirements.txt
    if ($LASTEXITCODE -ne 0) { throw "pip install failed" }
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    python -m pip install --only-binary=:all: category_encoders 2>$null
    $ceCode = $LASTEXITCODE
    $ErrorActionPreference = $prevEap
    if ($ceCode -ne 0) { Write-Host "category_encoders unavailable; using built-in BinaryEncoder" }
    $global:LASTEXITCODE = 0
    if (Test-Path (Join-Path $Front "package.json")) {
        if (Test-Path (Join-Path $Front "package-lock.json")) { Invoke-Npm @("ci") } else { Invoke-Npm @("install") }
    }
}

if ($Build) { Ensure-FrontDeps; Invoke-Npm @("run", "build") }

if ($Pipeline) {
    python pipeline.py
    if ($LASTEXITCODE -ne 0) { throw "pipeline failed" }
}

if ($Dev) {
    Ensure-FrontDeps
    $env:VITE_BACKEND_PORT = "$Port"  # inherited by the Vite dev server: proxy /api to this backend
    Start-Process powershell -ArgumentList "-NoExit", "-Command",
        "Set-Location '$Root'; python -m uvicorn backend.api:app --host 127.0.0.1 --port $Port --reload --reload-dir backend"
    Invoke-Npm @("run", "dev")
    return
}

if ($Install -or $Build -or $Pipeline) { return }

if (-not (Test-Path (Join-Path $Front "dist\index.html")) -and (Test-Path (Join-Path $Front "package.json"))) {
    Ensure-FrontDeps
    Invoke-Npm @("run", "build")
}
Start-Job -ScriptBlock { param($p) Start-Sleep -Seconds 3; Start-Process "http://127.0.0.1:$p" } -ArgumentList $Port | Out-Null
python -m uvicorn backend.api:app --host 127.0.0.1 --port $Port --workers 1
