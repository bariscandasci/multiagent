# BCD Ofis sunucusunu çalıştırır; süreç kapanır veya çökerse 5 saniye sonra yeniden başlatır.
# install_windows_service.ps1 bunu Windows açılışında arka planda başlatır. Elle de çalıştırılabilir.
param([string]$Python = "")

$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$LogDir = Join-Path $Root "logs"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$Log = Join-Path $LogDir "server.log"

if (-not $Python) {
    foreach ($candidate in @(".venv\Scripts\python.exe", "venv\Scripts\python.exe")) {
        $path = Join-Path $Root $candidate
        if (Test-Path $path) { $Python = $path; break }
    }
}
if (-not $Python) {
    $found = Get-Command python -ErrorAction SilentlyContinue
    if ($found) { $Python = $found.Source }
}
if (-not $Python) {
    Add-Content -Encoding UTF8 $Log "$(Get-Date -Format s) HATA: Python bulunamadı. .venv kurun veya -Python ile yol verin."
    exit 1
}

$env:PYTHONUNBUFFERED = "1"
$env:PYTHONIOENCODING = "utf-8"
while ($true) {
    Add-Content -Encoding UTF8 $Log "$(Get-Date -Format s) Sunucu başlatılıyor ($Python)"
    & $Python -m deploy.private_server 2>&1 | ForEach-Object { "$_" } | Out-File -FilePath $Log -Append -Encoding utf8
    $code = $LASTEXITCODE
    Add-Content -Encoding UTF8 $Log "$(Get-Date -Format s) Sunucu kapandı (çıkış kodu $code). 5 saniye sonra yeniden başlatılacak."
    # Log dosyası 20 MB'ı geçerse eskisini sakla.
    if ((Get-Item $Log).Length -gt 20MB) { Move-Item $Log "$Log.1" -Force }
    Start-Sleep -Seconds 5
}
