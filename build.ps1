param(
  [string]$OutBinary = "dist/mindmap-local.exe"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "[1/3] Building frontend (Vite + TypeScript)..." -ForegroundColor Cyan
Push-Location (Join-Path $Root "frontend")
npm run build
if ($LASTEXITCODE -ne 0) { throw "Frontend build failed" }
Pop-Location

Write-Host "[2/3] Syncing frontend/dist into backend/internal/web/dist..." -ForegroundColor Cyan
$EmbedDist = Join-Path $Root "backend/internal/web/dist"
if (Test-Path $EmbedDist) {
  Remove-Item -Path $EmbedDist -Recurse -Force
}
Copy-Item -Path (Join-Path $Root "frontend/dist") -Destination $EmbedDist -Recurse

Write-Host "[3/3] Compiling Go single binary with embed.FS..." -ForegroundColor Cyan
$GoBin = Get-Command go -ErrorAction SilentlyContinue
$GoExe = if ($GoBin) { $GoBin.Source } else { "C:\Users\HeWay\go-sdk\go\bin\go.exe" }
$OutPath = Join-Path $Root $OutBinary
$OutDir = Split-Path -Parent $OutPath
if (-not (Test-Path $OutDir)) {
  New-Item -ItemType Directory -Path $OutDir | Out-Null
}

Push-Location (Join-Path $Root "backend")
& $GoExe build -buildvcs=false -ldflags="-s -w" -o $OutPath ./cmd/server
if ($LASTEXITCODE -ne 0) { throw "Go build failed" }
Pop-Location

Write-Host "Done! Single binary built at: $OutPath" -ForegroundColor Green
