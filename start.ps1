param(
  [int]$Port = 18427,
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Exe = Join-Path $Root "dist\mindmap-local.exe"
$DbPath = Join-Path $Root "data\mindmap.db"
$BackupDir = Join-Path $Root "data\backups"
$Url = "http://127.0.0.1:$Port"

function Test-ServerReady([string]$BaseUrl) {
  try {
    $res = Invoke-RestMethod -Uri "$BaseUrl/api/health" -TimeoutSec 1 -ErrorAction Stop
    return ($res.status -eq "ok")
  } catch {
    return $false
  }
}

# If already running on this port, just open the browser
if (Test-ServerReady $Url) {
  Write-Host "MindMap Local 已在 $Url 运行中，正在打开浏览器..." -ForegroundColor Green
  if (-not $NoBrowser) { Start-Process $Url }
  exit 0
}

# Auto-build binary if missing
if (-not (Test-Path $Exe)) {
  Write-Host "未找到 $Exe，正在自动执行打包..." -ForegroundColor Yellow
  & (Join-Path $Root "build.ps1")
}

Write-Host "正在启动 MindMap Local ($Url)..." -ForegroundColor Cyan
Write-Host "数据文件: $DbPath" -ForegroundColor DarkGray
Write-Host "关闭本窗口或按 Ctrl+C 可安全停止服务并落盘。" -ForegroundColor DarkGray

$proc = Start-Process -FilePath $Exe `
  -ArgumentList "-port", "$Port", "-db", $DbPath, "-backup-dir", $BackupDir `
  -WorkingDirectory $Root `
  -NoNewWindow -PassThru

try {
  for ($i = 0; $i -lt 25; $i++) {
    if ($proc.HasExited) {
      throw "服务启动失败（退出码 $($proc.ExitCode)），请检查端口 $Port 是否被占用。"
    }
    if (Test-ServerReady $Url) {
      Write-Host "服务已就绪: $Url" -ForegroundColor Green
      if (-not $NoBrowser) { Start-Process $Url }
      break
    }
    Start-Sleep -Milliseconds 200
  }
  Wait-Process -Id $proc.Id
} finally {
  if ($proc -and -not $proc.HasExited) {
    Stop-Process -Id $proc.Id -ErrorAction SilentlyContinue
  }
}
