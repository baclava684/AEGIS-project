<#
  Silently installs the built installer, then checks what the user sees: Desktop shortcut, Start menu,
  icon actually carried by the executable. With -Startup: films the launch from the shortcut and rejects any white
  frame. With -Launcher: tries the old AEGIS.bat launcher (application if installed, browser otherwise).
  With -Uninstall: uninstalls and checks that the data stays in place.
#>
param([string]$Captures = '', [switch]$Uninstall, [switch]$Startup, [ValidateSet('', 'app', 'browser')][string]$Launcher = '')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'AEGIS.lnk'
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'AEGIS.lnk'
function Target([string]$Link) { (New-Object -ComObject WScript.Shell).CreateShortcut($Link).TargetPath }
# The icon Windows displays is read from the file itself, then compared with the brand colors.
function Test-Icon([string]$File, [string]$Name) {
  Add-Type -AssemblyName System.Drawing
  $icon = [Drawing.Icon]::ExtractAssociatedIcon($File).ToBitmap()
  $green = 0; $light = 0; $dark = 0
  for ($x = 0; $x -lt $icon.Width; $x++) { for ($y = 0; $y -lt $icon.Height; $y++) {
    $p = $icon.GetPixel($x, $y); if ($p.A -lt 128) { continue }
    if ($p.G -gt 110 -and $p.G -gt $p.R + 50) { $green++ } elseif ($p.R -gt 180 -and $p.G -gt 180) { $light++ } elseif ($p.R -lt 40 -and $p.G -lt 40) { $dark++ }
  } }
  Write-Host "Icon ($Name) $($icon.Width)x$($icon.Height): green $green, light $light, dark $dark pixels"
  if ($green -lt 40 -or $light -lt 80 -or $dark -lt 200) { throw "This file does not carry the AEGIS icon: $File" }
  if ($Captures) { New-Item -ItemType Directory -Force $Captures | Out-Null; $icon.Save((Join-Path $Captures "icone-$Name.png")) }
}

if ($Launcher) {
  $env:ENABLE_LIVE_FETCH = 'false'; $env:ENABLE_SCHEDULER = 'false'; $env:VAULT_AUTO_RELOCATE = 'false'
  $env:AEGIS_USER_DATA = Join-Path $env:RUNNER_TEMP 'aegis-lanceur'; $env:AEGIS_METRICS = Join-Path $env:RUNNER_TEMP 'lanceur.json'
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $script = Start-Process cmd -ArgumentList '/c', (Join-Path $root 'assets\desktop\AEGIS.bat') -PassThru -WindowStyle Minimized
  $ok = $false
  foreach ($i in 1..200) {
    if ($Launcher -eq 'app') { $ok = Test-Path $env:AEGIS_METRICS } else { try { $ok = (Invoke-WebRequest 'http://127.0.0.1:3000/health' -TimeoutSec 2).StatusCode -eq 200 } catch { $ok = $false } }
    if ($ok) { break }; Start-Sleep -Milliseconds 300
  }
  $app = @(Get-Process AEGIS -ErrorAction SilentlyContinue)
  if ($Launcher -eq 'app') { $app | Stop-Process -Force }
  else {
    if ($app.Count) { throw 'Unexpected application: it should be uninstalled.' }
    Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
    if (-not $script.HasExited) { Stop-Process -Id $script.Id -Force -ErrorAction SilentlyContinue }
  }
  if (-not $ok) { throw "AEGIS.bat opened nothing ($Launcher)." }
  "Old launcher ($Launcher): ready in $([Math]::Round($clock.Elapsed.TotalSeconds, 1)) s."
  return
}

if ($Startup) {
  Add-Type -AssemblyName System.Drawing, System.Windows.Forms
  # Check machines turn off Windows animations: restore them to film what an ordinary computer shows.
  Add-Type -Namespace Native -Name Ui -MemberDefinition '[DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint action, uint param, IntPtr value, uint flags);'
  [void][Native.Ui]::SystemParametersInfo(0x1043, 0, [IntPtr]1, 3)
  $area = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $env:AEGIS_HOME = Join-Path $env:RUNNER_TEMP 'aegis-lancement'; New-Item -ItemType Directory -Force $env:AEGIS_HOME | Out-Null
  Set-Content (Join-Path $env:AEGIS_HOME '.env') "DEFAULT_ADMIN_API_KEY=$('t' * 40)`nSESSION_SECRET=$('s' * 40)`nENABLE_LIVE_FETCH=false`nENABLE_SCHEDULER=false`nPORT=3218"
  $env:AEGIS_USER_DATA = Join-Path $env:RUNNER_TEMP 'aegis-lancement-profil'; $env:AEGIS_METRICS = Join-Path $env:RUNNER_TEMP 'lancement.json'
  # Two shortcuts made by hand before the application existed, with another icon: one whose script is gone, one of another project.
  $folder = Split-Path $desktop; $exe = Target $desktop; $com = New-Object -ComObject WScript.Shell
  $dead = Join-Path $folder 'Former launcher.lnk'; $other = Join-Path $folder 'Second launcher.lnk'; $renamed = Join-Path $folder 'AEGIS - other-project.lnk'
  foreach ($case in @(@($dead, 'gone-project'), @($other, 'other-project'))) {
    $bat = Join-Path $env:RUNNER_TEMP "$($case[1])\assets\desktop\Launcher.bat"; New-Item -ItemType File -Force $bat | Out-Null
    $link = $com.CreateShortcut($case[0]); $link.TargetPath = $bat; $link.IconLocation = "$env:SystemRoot\System32\shell32.dll,3"; $link.Save()
    if ($case[1] -eq 'gone-project') { Remove-Item $bat }
  }
  $frames = New-Object Collections.ArrayList; $clock = [Diagnostics.Stopwatch]::StartNew()
  Start-Process $desktop
  while ($clock.ElapsedMilliseconds -lt 9000) {
    $shot = New-Object Drawing.Bitmap 160, 100
    $full = New-Object Drawing.Bitmap $area.Width, $area.Height
    $g = [Drawing.Graphics]::FromImage($full); $g.CopyFromScreen($area.Location, [Drawing.Point]::Empty, $area.Size); $g.Dispose()
    $g = [Drawing.Graphics]::FromImage($shot); $g.DrawImage($full, 0, 0, 160, 100); $g.Dispose()
    [void]$frames.Add(@{ At = $clock.ElapsedMilliseconds; Small = $shot; Full = $full })
    if ($frames.Count -gt 6) { $old = $frames[$frames.Count - 7]; if ($old.At % 700 -gt 60) { $old.Full.Dispose(); $old.Full = $null } }
  }
  $white = 0; $grey = 0; $firstDark = $null; $line = @()
  foreach ($f in $frames) {
    $sum = 0; for ($x = 8; $x -lt 160; $x += 12) { for ($y = 14; $y -lt 92; $y += 10) { $sum += $f.Small.GetPixel($x, $y).GetBrightness() } }
    $mean = [Math]::Round($sum / 104, 3); $line += "$($f.At):$mean"
    if ($mean -lt 0.06 -and $null -eq $firstDark) { $firstDark = $f.At }
    if ($mean -gt 0.75) { $white++ }
    $c = $f.Small.GetPixel(80, 30); if ($c.R -eq 32 -and $c.G -eq 32 -and $c.B -eq 32) { $grey++ }
  }
  "Frames where Windows shows its default grey before AEGIS: $grey"
  "Frames: $($frames.Count); first AEGIS black: $firstDark ms; white frames: $white"
  $line -join ' '
  foreach ($i in 1..100) { if (Test-Path $env:AEGIS_METRICS) { break }; Start-Sleep -Milliseconds 200 }
  if (Test-Path $env:AEGIS_METRICS) { "METRICS $((Get-Content $env:AEGIS_METRICS -Raw) -replace '\s+', '')" } else { throw "The launch did not complete." }
  if ($Captures) {
    New-Item -ItemType Directory -Force $Captures | Out-Null
    foreach ($f in $frames) { if ($f.Full) { $f.Full.Save((Join-Path $Captures ('lancement-{0:d5}.png' -f [int]$f.At))) } }
    # Thumbnails readable directly in the log.
    foreach ($want in 700, 1400, 2100, 2800, 3500, 4200, 5600) {
      $pick = $frames | Where-Object { $null -ne $_.Full } | Sort-Object -Property @{ Expression = { [Math]::Abs($_.At - $want) } } | Select-Object -First 1
      $thumb = New-Object Drawing.Bitmap 640, 400; $g = [Drawing.Graphics]::FromImage($thumb); $g.DrawImage($pick.Full, 0, 0, 640, 400); $g.Dispose()
      $ms = New-Object IO.MemoryStream; $thumb.Save($ms, [Drawing.Imaging.ImageFormat]::Jpeg); "THUMBNAIL $($pick.At) $([Convert]::ToBase64String($ms.ToArray()))"
    }
  }
  # Final view: the real window, with its Windows buttons.
  $full = New-Object Drawing.Bitmap $area.Width, $area.Height; $g = [Drawing.Graphics]::FromImage($full); $g.CopyFromScreen($area.Location, [Drawing.Point]::Empty, $area.Size); $g.Dispose()
  if ($Captures) { $full.Save((Join-Path $Captures 'interface-windows.png')) }
  $ms = New-Object IO.MemoryStream; $full.Save($ms, [Drawing.Imaging.ImageFormat]::Jpeg); "THUMBNAIL 99999 $([Convert]::ToBase64String($ms.ToArray()))"
  # Taskbar: across the middle of the symbol, each pixel must have one of its three colors. A blurred edge mixes two of them.
  $want = New-Object Drawing.Bitmap (Join-Path $root 'desktop\build\icons\24x24.png'); $best = 999
  $bar = New-Object Drawing.Bitmap $area.Width, 48; $g = [Drawing.Graphics]::FromImage($bar); $g.DrawImage($full, 0, - ($area.Height - 48), $area.Width, $area.Height); $g.Dispose()
  $ms = New-Object IO.MemoryStream; $bar.Save($ms, [Drawing.Imaging.ImageFormat]::Png); "TASKBAR $([Convert]::ToBase64String($ms.ToArray()))"
  $mark = $want.GetPixel(12, 12)
  for ($y = 0; $y -le 24; $y++) { for ($x = 0; $x -le $area.Width - 24; $x++) {
    $c = $bar.GetPixel($x + 12, $y + 12); if ([Math]::Abs($c.G - $mark.G) + [Math]::Abs($c.R - $mark.R) -gt 24) { continue }
    $off = 0
    for ($i = 1; $i -lt 23 -and $off -lt $best; $i++) { for ($j = 10; $j -lt 14; $j++) { $a = $want.GetPixel($i, $j); $b = $bar.GetPixel($x + $i, $y + $j); if ([Math]::Max([Math]::Max([Math]::Abs($a.R - $b.R), [Math]::Abs($a.G - $b.G)), [Math]::Abs($a.B - $b.B)) -gt 48) { $off++ } } }
    if ($off -lt $best) { $best = $off }
  } }
  "Taskbar icon: $best blurred pixels of 88"
  foreach ($i in 1..50) { if (-not (Test-Path $dead) -and (Test-Path $renamed)) { break }; Start-Sleep -Milliseconds 200 }
  "Former shortcuts: duplicate removed $(-not (Test-Path $dead)), other project renamed $(Test-Path $renamed)"
  Get-Process AEGIS -ErrorAction SilentlyContinue | Stop-Process -Force
  if ((Test-Path $dead) -or (Test-Path $other) -or -not (Test-Path $renamed)) { throw 'A former shortcut was not repaired.' }
  if (-not $com.CreateShortcut($renamed).IconLocation.StartsWith($exe)) { throw "Wrong icon: $($com.CreateShortcut($renamed).IconLocation)" }
  if (-not (Test-Path $desktop)) { throw 'The shortcut of the application disappeared.' }
  Remove-Item $renamed
  if ($best -gt 0) { throw 'The taskbar icon is blurred.' }
  if ($white -gt 0) { throw "$white white frame(s) at launch." }
  return
}

if ($Uninstall) {
  $exe = Target $desktop
  $data = Join-Path $env:USERPROFILE 'AEGIS-controle'; New-Item -ItemType Directory -Force $data | Out-Null; Set-Content (Join-Path $data 'temoin.txt') 'keep'
  $remover = Join-Path (Split-Path $exe) 'Uninstall AEGIS.exe'
  Start-Process $remover -ArgumentList '/S' -Wait
  foreach ($i in 1..60) { if (-not (Test-Path $exe)) { break }; Start-Sleep -Milliseconds 500 }
  if (Test-Path $exe) { throw 'Application still present after uninstall.' }
  if (Test-Path $desktop) { throw 'Desktop shortcut still present.' }
  if (-not (Test-Path (Join-Path $data 'temoin.txt'))) { throw 'Data deleted by the uninstall.' }
  'Uninstall: program and shortcuts removed, data preserved.'
  return
}

$setup = Get-ChildItem (Join-Path $root 'dist/desktop') -Filter 'AEGIS Setup *.exe' | Select-Object -First 1
if (-not $setup) { throw 'Installer not found.' }
$clock = [Diagnostics.Stopwatch]::StartNew()
Start-Process $setup.FullName -ArgumentList '/S' -Wait
foreach ($link in @($desktop, $menu)) { if (-not (Test-Path $link)) { throw "Missing shortcut: $link" } }
$exe = Target $desktop
if (-not (Test-Path $exe)) { throw "The shortcut points to a missing file: $exe" }
"Installed in $([int]$clock.Elapsed.TotalSeconds) s: $exe ($([int]($setup.Length / 1MB)) MB)"

Test-Icon $exe 'installee'
Test-Icon $setup.FullName 'installeur'
$info = (Get-Item $exe).VersionInfo
"Program details: $($info.ProductName) $($info.ProductVersion) - $($info.FileDescription)"
if ($info.ProductName -ne 'AEGIS') { throw 'Unexpected product name.' }
if ($env:GITHUB_ENV) { "AEGIS_EXE=$exe" | Out-File -FilePath $env:GITHUB_ENV -Append -Encoding utf8 }
