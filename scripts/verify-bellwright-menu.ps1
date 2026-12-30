param([switch]$GenerateOnly)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$helper = Join-Path (Split-Path -Parent $PSScriptRoot) "runtime\BellwrightMenu.exe"
if (!$GenerateOnly -and !(Test-Path -LiteralPath $helper -PathType Leaf)) {
  throw "Build the helper first with scripts\build-bellwright-menu.ps1 or specify -GenerateOnly."
}

# All marks are rectangles in a 1200-unit viewport. There are no fonts, localized
# strings, screenshots or game assets in these fixtures. X = 0 is the center.
function Add-Strokes($g, $brush, $x, $y, $width, $height, $stroke = 3, $pitch = 8) {
  $n = [Math]::Max(2, [int]($width / $pitch))
  for ($i = 0; $i -lt $n; $i++) {
    $left = $x - $width / 2 + ($width - $stroke) * $i / ($n - 1)
    $g.FillRectangle($brush, [single]$left, [single]($y - $height / 2), [single]$stroke, [single]$height)
  }
}

function Add-Outline($g, $brush, $x, $top, $halfWidth, $bottom, $thickness = 2) {
  $left = $x - $halfWidth
  $g.FillRectangle($brush, $left, $top, 2 * $halfWidth, $thickness)
  $g.FillRectangle($brush, $left, $bottom - $thickness, 2 * $halfWidth, $thickness)
  $g.FillRectangle($brush, $left, $top, $thickness, $bottom - $top)
  $g.FillRectangle($brush, $x + $halfWidth - $thickness, $top, $thickness, $bottom - $top)
}

function Add-HeaderMarks($g, $brush, $scenario = "") {
  $g.FillRectangle($brush, -5, 60, 10, 200)
  Add-Outline $g $brush 0 100 80 235 10
  $g.FillRectangle($brush, -90, 185, 180, 10)
  $g.FillRectangle($brush, -90, 230, 180, 10)
  $g.FillRectangle($brush, -5, 278, 10, 14)
  if ($scenario -like "welcome-blurred*") {
    if ($scenario -ne "welcome-blurred-no-wordmark") {
      $g.FillRectangle($blurred, -140, 321, 280, 26)
    }
  } else {
    Add-Strokes $g $brush 0 334 290 28 6 17
  }
}

function Add-MenuMarks($g, $scenario) {
  if ($scenario -ne "menu-no-logo") { Add-HeaderMarks $g $white }
  $widths = @(135, 140, 135, 190, 235, 68, 112, 103, 58)
  if ($scenario -eq "menu-short") { $widths = @(34, 68, 72, 102, 118, 34, 35, 51, 34) }
  if ($scenario -eq "menu-extra") { $widths += 96 }
  $x = if ($scenario -eq "menu-shifted") { 135 } else { 0 }
  for ($i = 0; $i -lt $widths.Count; $i++) {
    if ($scenario -eq "menu-missing" -and $i -eq 0) { continue }
    if ($scenario -eq "menu-eight" -and $i -eq 8) { continue }
    if ($scenario -eq "menu-isolated" -and $i -ne 0) { continue }
    $brush = if ($scenario -eq "menu-disabled" -and $i -eq 0) { $disabled } else { $white }
    $y = 474 + $i * (200 / 3)
    Add-Strokes $g $brush $x $y $widths[$i] 16
  }
  if ($scenario -eq "menu-duplicate") { Add-Strokes $g $white 0 507 $widths[0] 16 }
  if ($scenario -eq "menu-popup") {
    $g.FillRectangle([System.Drawing.Brushes]::Black, -250, 442, 500, 300)
    Add-Outline $g $cyan 0 442 250 742
    Add-Strokes $g $white 0 500 160 20
    Add-Outline $g $gold 0 654 83 697
    Add-Strokes $g $white 0 675 45 14
  }
}

function Add-DialogMarks($g, $scenario) {
  if ($scenario -ne "welcome-no-logo") { Add-HeaderMarks $g $dim $scenario }
  if ($scenario -eq "generic") {
    Add-Outline $g $cyan 0 500 333 700
    Add-Strokes $g $white 0 558 172 20
    Add-Outline $g $gold 0 621 83 664
    Add-Strokes $g $white 0 642 28 14
    return
  }
  $shift = if ($scenario -eq "welcome-short") { 17 } else { 0 }
  Add-Outline $g $cyan 0 (395 + $shift) 333 (804 - $shift)
  Add-Strokes $g $white 0 (432 + $shift) 170 22
  if ($scenario -like "welcome-blurred*") {
    # A low-resolution title divider can appear as a thin dark groove.
    $g.FillRectangle($grooveBacking, -120, 447, 240, 20)
    $lineWidth = if ($scenario -eq "welcome-blurred-half-divider") { 120 } else { 240 }
    $g.FillRectangle($groove, [System.Drawing.RectangleF]::new(-120, 455.75, $lineWidth, 2.5))
  } elseif ($scenario -ne "welcome-wrong-divider") {
    $g.FillRectangle($cyan, -130, (456 + $shift), 260, 2)
  }
  $rows = if ($shift) { 3 } else { 4 }
  for ($i = 0; $i -lt $rows; $i++) {
    Add-Strokes $g $white 0 (502 + $shift + $i * 34) 475 15
  }
  Add-Strokes $g $white 0 (672 - $shift) 100 15
  $buttons = switch ($scenario) {
    "welcome-two-buttons" { -96; 96 }
    "welcome-shifted" { 120 }
    default { 0 }
  }
  foreach ($x in $buttons) {
    Add-Outline $g $gold $x (733 - $shift) 83 (776 - $shift)
    Add-Strokes $g $white $x (754 - $shift) 28 14
  }
}

function New-LayoutFixture($file, $scenario, $width, $height) {
  $bitmap = [System.Drawing.Bitmap]::new($width, $height)
  $g = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $g.Clear([System.Drawing.Color]::FromArgb(22, 25, 32))
    $g.TranslateTransform([single]($width / 2), 0)
    $g.ScaleTransform([single]($height / 1200), [single]($height / 1200))
    if ($scenario -like "menu*") {
      Add-MenuMarks $g $scenario
    } else {
      Add-DialogMarks $g $scenario
    }
    $bitmap.Save($file, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally {
    $g.Dispose()
    $bitmap.Dispose()
  }
}

function Test-LayoutResult($file, $locale, $scenario, $width, $height) {
  $lines = @(& $helper --inspect $file $locale)
  $exitCode = $LASTEXITCODE
  $result = $lines -join " | "
  $expected = "no-match"
  $ok = $result -ceq "no-match"
  if ($scenario -in @("menu", "menu-short", "welcome", "welcome-short", "welcome-blurred")) {
    $kind = if ($scenario -like "menu*") { "match" } else { "intro" }
    $y = switch ($scenario) {
      "welcome" { 754 }
      "welcome-blurred" { 754 }
      "welcome-short" { 737 }
      default { 474 }
    }
    $targetY = $height * $y / 1200
    $expected = "$kind near $($width / 2),$([int]$targetY)"
    $ok = $result -cmatch "^$kind (\d+) (\d+)$" -and
      [math]::Abs([int]$Matches[1] - $width / 2) -le ($height / 120) -and
      [math]::Abs([int]$Matches[2] - $targetY) -le ($height / 150)
  }
  if ($exitCode -ne 0 -or $lines.Count -ne 1 -or !$ok) {
    "$([System.IO.Path]::GetFileName($file)) ($locale) expected $expected, got '$result' (exit $exitCode)"
  }
}

$temp = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
$name = "exone-menu-" + [guid]::NewGuid().ToString("N")
$directory = New-Item -ItemType Directory -Path (Join-Path $temp $name)
$white = [System.Drawing.Brushes]::White
$dim = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(136, 136, 136))
$disabled = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(85, 85, 89))
$cyan = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(21, 159, 206))
$gold = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(184, 143, 66))
$blurred = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(83, 83, 83))
$grooveBacking = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(54, 54, 54))
$groove = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(5, 5, 5))
$failures = @()
$count = 0
try {
  foreach ($size in @("1280x720", "1920x1080", "1920x1200", "2560x1440", "3440x1440", "3840x2160")) {
    $width, $height = [int[]]($size -split "x")
    $scenarios = @("menu", "menu-short", "welcome", "welcome-short", "menu-disabled", "generic")
    if ($size -eq "1280x720") {
      $scenarios += @("welcome-blurred", "welcome-blurred-half-divider", "welcome-blurred-no-wordmark")
    }
    if ($size -eq "1920x1200") {
      $scenarios += @("menu-missing", "menu-eight", "menu-extra", "menu-isolated",
        "menu-shifted", "menu-duplicate", "menu-popup", "menu-no-logo",
        "welcome-no-logo", "welcome-wrong-divider", "welcome-two-buttons", "welcome-shifted")
    }
    foreach ($scenario in $scenarios) {
      $file = Join-Path $directory.FullName "$size-$scenario.png"
      New-LayoutFixture $file $scenario $width $height
      if ($GenerateOnly) { continue }
      $locales = @("auto")
      if ($size -eq "1920x1200") { $locales += "zz-Test" }
      foreach ($locale in $locales) {
        $count++
        $failure = Test-LayoutResult $file $locale $scenario $width $height
        if ($failure) { $failures += $failure }
      }
    }
  }
  if ($GenerateOnly) {
    Write-Output $directory.FullName
  } elseif ($failures.Count) {
    throw (($failures + "$($failures.Count) of $count synthetic menu checks failed.") -join [Environment]::NewLine)
  } else {
    Write-Output "All $count synthetic Bellwright menu checks passed."
  }
} finally {
  foreach ($brush in @($dim, $disabled, $cyan, $gold, $blurred, $grooveBacking, $groove)) { $brush.Dispose() }
  if (!$GenerateOnly -and $directory.FullName -eq (Join-Path $temp $name)) {
    Remove-Item -LiteralPath $directory.FullName -Recurse -Force
  }
}
