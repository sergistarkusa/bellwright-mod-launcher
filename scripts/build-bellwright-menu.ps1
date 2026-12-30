Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$metadata = Join-Path $env:WINDIR 'System32\WinMetadata'
$references = @("System.Runtime", "System.Runtime.WindowsRuntime", "System.Runtime.InteropServices.WindowsRuntime") |
  ForEach-Object { "/reference:$framework\$_.dll" }
$references += @("Foundation", "Graphics", "Storage", "System") |
  ForEach-Object { "/reference:$metadata\Windows.$_.winmd" }
& "$framework\csc.exe" /nologo /target:exe /platform:x64 /optimize+ /codepage:65001 /reference:System.Drawing.dll /reference:System.Windows.Forms.dll $references "/out:$root\runtime\BellwrightMenu.exe" "$root\runtime\BellwrightMenu.cs" "$root\runtime\BellwrightLoading.cs" "$root\runtime\BellwrightWindowCapture.cs" "$root\runtime\BellwrightLayout.cs" "$root\runtime\BellwrightMotion.cs"
if ($LASTEXITCODE -ne 0) { throw "Bellwright menu helper build failed." }
