# BCD Ofis sunucusunu Windows açılışında, kimse oturum açmadan arka planda başlatır.
# Çökerse run_server.ps1 kendisi yeniden başlatır. Pencere açılmaz; loglar logs\server.log içindedir.
#
# Kurulum (PowerShell'i "Yönetici olarak çalıştır" ile açın, proje klasöründe):
#   powershell -ExecutionPolicy Bypass -File scripts\install_windows_service.ps1
# Kaldırma:
#   powershell -ExecutionPolicy Bypass -File scripts\install_windows_service.ps1 -Uninstall
# Durum:  Get-ScheduledTask -TaskName "BCD Ofis Sunucusu" | Get-ScheduledTaskInfo
param(
    [switch]$Uninstall,
    [string]$Python = "",
    [string]$TaskName = "BCD Ofis Sunucusu"
)

$ErrorActionPreference = "Stop"
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
    Write-Host "Bu scripti 'Yönetici olarak çalıştır' ile açılmış PowerShell'de çalıştırın." -ForegroundColor Red
    exit 1
}

$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existing) {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Eski '$TaskName' görevi kaldırıldı."
}
if ($Uninstall) { exit 0 }

$Root = Split-Path -Parent $PSScriptRoot
$Runner = Join-Path $PSScriptRoot "run_server.ps1"
if (-not (Test-Path (Join-Path $Root ".env"))) {
    Write-Host "UYARI: .env bulunamadı. Sunucu varsayılan ayarlarla açılır; önce .env dosyasını hazırlayın." -ForegroundColor Yellow
}

$arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Runner`""
if ($Python) { $arguments += " -Python `"$Python`"" }
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument $arguments -WorkingDirectory $Root
# Açılışta başlat; ayrıca oturum açılınca (görev durmuşsa) yeniden dene.
$triggers = @((New-ScheduledTaskTrigger -AtStartup), (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME))
# S4U: kullanıcı oturum açmasa da kullanıcının kendi Python'u ve dosyalarıyla çalışır, şifre saklanmaz.
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Principal $principal -Settings $settings `
    -Description "BCD Ofis sunucusu (python -m deploy.private_server). Çökerse kendini yeniden başlatır." | Out-Null
Start-ScheduledTask -TaskName $TaskName
Write-Host "Kuruldu: '$TaskName' her açılışta arka planda başlar ve şimdi çalışıyor." -ForegroundColor Green
Write-Host "Log: $(Join-Path $Root 'logs\server.log')"
Write-Host "Not: Bilgisayar uyku moduna geçerse sunucu da durur. Güç ayarlarında uykuyu kapatın veya bulut kurulumunu kullanın."
