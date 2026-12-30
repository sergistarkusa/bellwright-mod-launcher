Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Load the built helper without running its entry point or locking its file.
# Never show the form, create its HWND, start a message loop or send OS input.
$path = Join-Path (Split-Path -Parent $PSScriptRoot) "runtime\BellwrightMenu.exe"
if (!(Test-Path -LiteralPath $path -PathType Leaf)) {
  throw "Build the helper first with scripts\build-bellwright-menu.ps1."
}
$assembly = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes($path))
$type = $assembly.GetType("BellwrightMenu+LoadingForm", $true)
$flags = [Reflection.BindingFlags]"NonPublic, Instance, DeclaredOnly"
$handler = $type.GetMethod("WndProc", $flags)
if (!$handler) { throw "The loading cover must handle mouse input itself." }

function Test-CoverMessage($name, $id, $keys, $point, $expected) {
  $message = [System.Windows.Forms.Message]::Create(
    [IntPtr]::Zero, $id, [IntPtr]$keys, [IntPtr]$point)
  # Reflection writes the modified ref Message back into this argument array.
  $arguments = [object[]]@($message)
  $handler.Invoke($cover, $arguments)
  if ($arguments[0].Result.ToInt64() -ne $expected) {
    throw "$name did not return the expected result $expected."
  }
  if ($cover.IsDisposed -or $cover.Disposing -or $cover.IsHandleCreated -or
      $cover.Visible -or $unexpected.Count) {
    throw "$name dismissed, activated or passed input through the loading cover."
  }
}

$image = [System.Drawing.Bitmap]::new(96, 64)
$cover = $null
try {
  $bounds = [System.Drawing.Rectangle]::new(0, 0, $image.Width, $image.Height)
  $cover = [Activator]::CreateInstance($type, [object[]]@($bounds, $image, [IntPtr]::Zero))
  $unexpected = [System.Collections.Generic.List[string]]::new()
  $cover.add_Activated({ $unexpected.Add("Activated") })
  $cover.add_FormClosing({ $unexpected.Add("FormClosing") })
  $cover.add_FormClosed({ $unexpected.Add("FormClosed") })
  $cover.add_MouseDown({ $unexpected.Add("MouseDown") })
  $cover.add_MouseUp({ $unexpected.Add("MouseUp") })
  $cover.add_MouseDoubleClick({ $unexpected.Add("MouseDoubleClick") })
  $cover.add_MouseWheel({ $unexpected.Add("MouseWheel") })

  # Realistic button state masks. For X buttons the high word selects X1/X2.
  $buttons = @(
    @{ Name = "Left";   Down = 0x0201; Mask = 1;    Extra = 0 }
    @{ Name = "Right";  Down = 0x0204; Mask = 2;    Extra = 0 }
    @{ Name = "Middle"; Down = 0x0207; Mask = 0x10; Extra = 0 }
    @{ Name = "X1";     Down = 0x020B; Mask = 0x20; Extra = 0x10000 }
    @{ Name = "X2";     Down = 0x020B; Mask = 0x40; Extra = 0x20000 }
  )
  $point = (32 -shl 16) -bor 48
  $count = 0
  # Reuse the same object to exercise input after the first diagnostic.
  foreach ($pass in 1..2) {
    # WM_MOUSEACTIVATE with HTCLIENT and WM_LBUTTONDOWN must return MA_NOACTIVATE.
    Test-CoverMessage "MouseActivate" 0x0021 0 ((0x0201 -shl 16) -bor 1) 3
    $count++
    foreach ($button in $buttons) {
      $pressed = $button.Extra -bor $button.Mask
      Test-CoverMessage "$($button.Name)Down" $button.Down $pressed $point 1
      Test-CoverMessage "$($button.Name)Up" ($button.Down + 1) $button.Extra $point 1
      Test-CoverMessage "$($button.Name)DoubleClick" ($button.Down + 2) $pressed $point 1
      $count += 3
    }
    foreach ($delta in @(-120, 120)) {
      Test-CoverMessage "VerticalWheel $delta" 0x020A ($delta -shl 16) $point 1
      Test-CoverMessage "HorizontalWheel $delta" 0x020E ($delta -shl 16) $point 1
      $count += 2
    }
  }
  Write-Output "All $count offline loading cover checks passed."
} finally {
  if ($cover) { $cover.Dispose() }
  $image.Dispose()
}
