# Installs the latest tandem desktop release on Windows (x64; ARM runs it under emulation).
#   irm https://raw.githubusercontent.com/mburaksayici/.tandem/main/install.ps1 | iex
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"  # the progress bar makes Invoke-WebRequest very slow

$release = Invoke-RestMethod "https://api.github.com/repos/mburaksayici/.tandem/releases/latest"
$asset = $release.assets | Where-Object { $_.name -like "*_x64-setup.exe" } | Select-Object -First 1
if (-not $asset) { throw "No Windows build in the latest tandem release." }

$file = Join-Path $env:TEMP $asset.name
Write-Host "Downloading $($asset.name)"
Invoke-WebRequest $asset.browser_download_url -OutFile $file
Write-Host "Installing tandem $($release.tag_name)"
Start-Process $file -ArgumentList "/S" -Wait  # silent, per-user install with a Start menu entry
Remove-Item $file
Write-Host "Done. Start tandem from the Start menu."
