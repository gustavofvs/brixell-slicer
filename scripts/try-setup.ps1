# Tries the Windows setup from beginning to end with a real mouse: installs,
# opens a 3D file, updates over it the way the app does, and removes.
# Pictures go to target/setup-shots. Meant for the CI: it installs for real.
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
$setup = Resolve-Path "target/release/bundle/Brixell-Slicer-Setup.exe"
$nsis = Resolve-Path "target/release/bundle/nsis/*-setup.exe"
$shots = New-Item -ItemType Directory -Force "target/setup-shots"
$dir = Join-Path $env:LOCALAPPDATA "Brixell Slicer"
$key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Brixell Slicer"
$link = Join-Path ([Environment]::GetFolderPath("Desktop")) "Brixell Slicer.lnk"
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class Mouse {
  delegate bool Each(IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint p);
  // The real window: winit also has a visible one without any size, which
  // Get-Process may take for the main one.
  public static IntPtr Big(uint pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((w, l) => {
      uint p; Rect r; GetWindowThreadProcessId(w, out p);
      if (p == pid && IsWindowVisible(w) && GetWindowRect(w, out r) && r.R - r.L > 400) { found = w; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr w, out Rect r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, IntPtr e);
}
"@
[void][Mouse]::SetProcessDPIAware()
function Fail($why) { Write-Host "::error::$why"; exit 1 }
function Shot($name) {
  $b = [Windows.Forms.SystemInformation]::VirtualScreen
  $p = New-Object Drawing.Bitmap $b.Width, $b.Height
  try { [Drawing.Graphics]::FromImage($p).CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size); $p.Save("$shots/windows-$name.png") }
  catch { Write-Host "::warning::no picture of $name`: $_" }
}
# The pictures tell more, but the log is at hand.
function State {
  Get-Process | Where-Object Name -match "brixell" | Select-Object Id, Name, StartTime, MainWindowTitle | Format-Table | Out-String | Write-Host
  Get-ChildItem $dir, $env:TEMP -Filter "*brixell*" -Recurse -ErrorAction Ignore | Select-Object Length, FullName | Format-Table -AutoSize | Out-String -Width 200 | Write-Host
}
function Wait-For($what, [scriptblock]$ready, $seconds = 60) {
  $until = (Get-Date).AddSeconds($seconds)
  while (-not (& $ready)) { if ((Get-Date) -gt $until) { Shot "stuck"; State; Fail "waited too long: $what" }; Start-Sleep -Milliseconds 50 }
}
function Window($name) {
  Wait-For "window of $name" {
    $script:w = [IntPtr]::Zero
    foreach ($p in @(Get-Process $name -ErrorAction Ignore)) { $w = [Mouse]::Big($p.Id); if ($w -ne [IntPtr]::Zero) { $script:w = $w } }
    $script:w -ne [IntPtr]::Zero
  } 30
  $script:w
}
# Clicks a point of the window, which is 880 by 540 before the system's scale.
function Click($w, $x, $y) {
  $r = New-Object Mouse+Rect; [void][Mouse]::GetWindowRect($w, [ref]$r)
  $k = ($r.R - $r.L) / 880
  [void][Mouse]::SetCursorPos($r.L + $x * $k, $r.T + $y * $k); Start-Sleep -Milliseconds 200
  [Mouse]::mouse_event(2, 0, 0, 0, 0); Start-Sleep -Milliseconds 60; [Mouse]::mouse_event(4, 0, 0, 0, 0)
}

Write-Host "Install with one click"
$t = Get-Date
Start-Process $setup
$w = Window "Brixell-Slicer-Setup"
Write-Host ("Window after {0:n1} s" -f ((Get-Date) - $t).TotalSeconds)
Start-Sleep 2; Shot "1-hello"
Click $w 665 356; Start-Sleep 1; Shot "2-options"
$t = Get-Date
Click $w 520 485
Start-Sleep -Milliseconds 700; Shot "3-busy"
Wait-For "the app to open" { Get-Process "brixell-desktop" -ErrorAction Ignore } 120
Write-Host ("App open {0:n1} s after the click" -f ((Get-Date) - $t).TotalSeconds)
Start-Sleep -Milliseconds 700; Shot "4-done"
Wait-For "the setup to leave" { -not (Get-Process "Brixell-Slicer-Setup" -ErrorAction Ignore) } 20
Start-Sleep 5; Shot "5-app"
if (-not (Test-Path $link)) { Fail "no shortcut on the desktop" }
$k = Get-ItemProperty $key
if ($k.UninstallString -notlike "*brixell-uninstall.exe*") { Fail "Windows would open the old uninstaller: $($k.UninstallString)" }

Write-Host "Open a 3D file while the app runs"
$command = (Get-ItemProperty "HKCU:\Software\Classes\Brixell.Model\shell\open\command")."(default)"
if ($command -notlike "*brixell-desktop.exe*%1*") { Fail "3D files open with: $command" }
$part = Join-Path $env:TEMP "peca um.stl"
$n = "facet normal 0 0 0`nouter loop`nvertex {0}`nvertex {1}`nvertex {2}`nendloop`nendfacet"
$v = "0 0 0", "30 0 0", "0 30 0", "0 0 30"
"solid a`n" + (((0, 2, 1), (0, 1, 3), (1, 2, 3), (0, 3, 2) | ForEach-Object { $n -f $v[$_[0]], $v[$_[1]], $v[$_[2]] }) -join "`n") + "`nendsolid a" | Set-Content -Encoding ascii $part
Start-Process (Join-Path $dir "brixell-desktop.exe") "`"$part`""
Start-Sleep 5; Shot "6-file"
if (@(Get-Process "brixell-desktop").Count -ne 1) { Fail "a second app opened" }

Write-Host "The setup waits for the app to close"
Start-Process $setup
$w = Window "Brixell-Slicer-Setup"; Start-Sleep 2; Shot "7-again"
[Windows.Forms.SendKeys]::SendWait("{ENTER}"); Start-Sleep 1; Shot "8-running"
if (-not (Get-Process "brixell-desktop" -ErrorAction Ignore)) { Fail "it closed the app by force" }
Stop-Process -Name "brixell-desktop" -Force
Wait-For "the app to open again" { Get-Process "brixell-desktop" -ErrorAction Ignore } 120
Wait-For "the setup to leave" { -not (Get-Process "Brixell-Slicer-Setup" -ErrorAction Ignore) } 20

Write-Host "Update the way the app does"
Remove-Item $link
Start-Process $nsis -ArgumentList "/P", "/UPDATE" -Wait
if (Test-Path $link) { Fail "the update brought back the shortcut" }
if ((Get-ItemProperty $key).UninstallString -notlike "*brixell-uninstall.exe*") { Fail "the update lost the uninstaller" }
if (Get-Process "brixell-desktop" -ErrorAction Ignore) { Stop-Process -Name "brixell-desktop" -Force; Start-Sleep 1 }

Write-Host "Remove with the window"
$data = New-Item -ItemType Directory -Force (Join-Path $env:APPDATA "com.brixell.slicer")
Start-Process (Get-ItemProperty $key).UninstallString.Trim('"')
$w = Window "brixell-uninstall"; Start-Sleep 2; Shot "9-remove"
Click $w 520 386; Start-Sleep -Milliseconds 700; Shot "10-removing"
Wait-For "the folder to go" { -not (Test-Path $dir) } 60
Start-Sleep 3; Shot "11-removed"
Stop-Process -Name "brixell-uninstall" -Force
if (Test-Path $key) { Fail "still listed in Windows" }
if (Test-Path "HKCU:\Software\Classes\Brixell.Model") { Fail "3D files still point to the app" }
if (-not (Test-Path $data)) { Fail "the settings are gone" }
Write-Host "All good"
