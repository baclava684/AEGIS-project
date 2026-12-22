<#
  Installe l'installeur construit sans assistant, puis vérifie ce que l'utilisateur voit : raccourci du Bureau, menu Démarrer,
  icône réellement portée par l'exécutable. Avec -Startup : filme le lancement depuis le raccourci et refuse toute image
  blanche. Avec -Launcher : essaie l'ancien lanceur Meridien.bat (application si elle est installée, navigateur sinon).
  Avec -Uninstall : désinstalle et vérifie que les données restent en place.
#>
param([string]$Captures = '', [switch]$Uninstall, [switch]$Startup, [ValidateSet('', 'app', 'browser')][string]$Launcher = '')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'AEGIS.lnk'
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'AEGIS.lnk'
function Target([string]$Link) { (New-Object -ComObject WScript.Shell).CreateShortcut($Link).TargetPath }
# L'icône affichée par Windows est lue dans le fichier lui-même, puis comparée aux couleurs de la marque.
function Test-Icon([string]$File, [string]$Name) {
  Add-Type -AssemblyName System.Drawing
  $icon = [Drawing.Icon]::ExtractAssociatedIcon($File).ToBitmap()
  $green = 0; $light = 0; $dark = 0
  for ($x = 0; $x -lt $icon.Width; $x++) { for ($y = 0; $y -lt $icon.Height; $y++) {
    $p = $icon.GetPixel($x, $y); if ($p.A -lt 128) { continue }
    if ($p.G -gt 110 -and $p.G -gt $p.R + 50) { $green++ } elseif ($p.R -gt 180 -and $p.G -gt 180) { $light++ } elseif ($p.R -lt 40 -and $p.G -lt 40) { $dark++ }
  } }
  Write-Host "Icône ($Name) $($icon.Width)x$($icon.Height) : vert $green, clair $light, sombre $dark pixels"
  if ($green -lt 40 -or $light -lt 80 -or $dark -lt 200) { throw "Ce fichier ne porte pas l'icône AEGIS : $File" }
  if ($Captures) { New-Item -ItemType Directory -Force $Captures | Out-Null; $icon.Save((Join-Path $Captures "icone-$Name.png")) }
}

if ($Launcher) {
  $env:ENABLE_LIVE_FETCH = 'false'; $env:ENABLE_SCHEDULER = 'false'; $env:VAULT_AUTO_RELOCATE = 'false'
  $env:AEGIS_USER_DATA = Join-Path $env:RUNNER_TEMP 'aegis-lanceur'; $env:AEGIS_METRICS = Join-Path $env:RUNNER_TEMP 'lanceur.json'
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $script = Start-Process cmd -ArgumentList '/c', (Join-Path $root 'assets\desktop\Meridien.bat') -PassThru -WindowStyle Minimized
  $ok = $false
  foreach ($i in 1..200) {
    if ($Launcher -eq 'app') { $ok = Test-Path $env:AEGIS_METRICS } else { try { $ok = (Invoke-WebRequest 'http://127.0.0.1:3000/health' -TimeoutSec 2).StatusCode -eq 200 } catch { $ok = $false } }
    if ($ok) { break }; Start-Sleep -Milliseconds 300
  }
  $app = @(Get-Process AEGIS -ErrorAction SilentlyContinue)
  if ($Launcher -eq 'app') { $app | Stop-Process -Force }
  else {
    if ($app.Count) { throw 'Application inattendue : elle devrait être désinstallée.' }
    Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
    if (-not $script.HasExited) { Stop-Process -Id $script.Id -Force -ErrorAction SilentlyContinue }
  }
  if (-not $ok) { throw "Meridien.bat n'a rien ouvert ($Launcher)." }
  "Ancien lanceur ($Launcher) : prêt en $([Math]::Round($clock.Elapsed.TotalSeconds, 1)) s."
  return
}

if ($Startup) {
  Add-Type -AssemblyName System.Drawing, System.Windows.Forms
  # Les machines de contrôle coupent les animations de Windows : les rétablir pour filmer ce que voit un poste ordinaire.
  Add-Type -Namespace Native -Name Ui -MemberDefinition '[DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint action, uint param, IntPtr value, uint flags);'
  [void][Native.Ui]::SystemParametersInfo(0x1043, 0, [IntPtr]1, 3)
  $area = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $env:AEGIS_HOME = Join-Path $env:RUNNER_TEMP 'aegis-lancement'; New-Item -ItemType Directory -Force $env:AEGIS_HOME | Out-Null
  Set-Content (Join-Path $env:AEGIS_HOME '.env') "DEFAULT_ADMIN_API_KEY=$('t' * 40)`nSESSION_SECRET=$('s' * 40)`nENABLE_LIVE_FETCH=false`nENABLE_SCHEDULER=false`nPORT=3218"
  $env:AEGIS_USER_DATA = Join-Path $env:RUNNER_TEMP 'aegis-lancement-profil'; $env:AEGIS_METRICS = Join-Path $env:RUNNER_TEMP 'lancement.json'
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
  "Images où Windows montre son gris par défaut avant AEGIS : $grey"
  "Images : $($frames.Count) ; premier noir AEGIS : $firstDark ms ; images blanches : $white"
  $line -join ' '
  foreach ($i in 1..100) { if (Test-Path $env:AEGIS_METRICS) { break }; Start-Sleep -Milliseconds 200 }
  if (Test-Path $env:AEGIS_METRICS) { "MESURES $((Get-Content $env:AEGIS_METRICS -Raw) -replace '\s+', '')" } else { throw "Le lancement ne s'est pas terminé." }
  if ($Captures) {
    New-Item -ItemType Directory -Force $Captures | Out-Null
    foreach ($f in $frames) { if ($f.Full) { $f.Full.Save((Join-Path $Captures ('lancement-{0:d5}.png' -f [int]$f.At))) } }
    # Vignettes lisibles directement dans le journal.
    foreach ($want in 700, 1400, 2100, 2800, 3500, 4200, 5600) {
      $pick = $frames | Where-Object { $null -ne $_.Full } | Sort-Object -Property @{ Expression = { [Math]::Abs($_.At - $want) } } | Select-Object -First 1
      $thumb = New-Object Drawing.Bitmap 640, 400; $g = [Drawing.Graphics]::FromImage($thumb); $g.DrawImage($pick.Full, 0, 0, 640, 400); $g.Dispose()
      $ms = New-Object IO.MemoryStream; $thumb.Save($ms, [Drawing.Imaging.ImageFormat]::Jpeg); "VIGNETTE $($pick.At) $([Convert]::ToBase64String($ms.ToArray()))"
    }
  }
  # Vue finale : la fenêtre réelle, avec ses boutons Windows.
  $full = New-Object Drawing.Bitmap $area.Width, $area.Height; $g = [Drawing.Graphics]::FromImage($full); $g.CopyFromScreen($area.Location, [Drawing.Point]::Empty, $area.Size); $g.Dispose()
  if ($Captures) { $full.Save((Join-Path $Captures 'interface-windows.png')) }
  $ms = New-Object IO.MemoryStream; $full.Save($ms, [Drawing.Imaging.ImageFormat]::Jpeg); "VIGNETTE 99999 $([Convert]::ToBase64String($ms.ToArray()))"
  Get-Process AEGIS -ErrorAction SilentlyContinue | Stop-Process -Force
  if ($white -gt 0) { throw "$white image(s) blanche(s) au lancement." }
  return
}

if ($Uninstall) {
  $exe = Target $desktop
  $data = Join-Path $env:USERPROFILE 'AEGIS-controle'; New-Item -ItemType Directory -Force $data | Out-Null; Set-Content (Join-Path $data 'temoin.txt') 'conserver'
  $remover = Join-Path (Split-Path $exe) 'Uninstall AEGIS.exe'
  Start-Process $remover -ArgumentList '/S' -Wait
  foreach ($i in 1..60) { if (-not (Test-Path $exe)) { break }; Start-Sleep -Milliseconds 500 }
  if (Test-Path $exe) { throw 'Application toujours présente après désinstallation.' }
  if (Test-Path $desktop) { throw 'Raccourci du Bureau toujours présent.' }
  if (-not (Test-Path (Join-Path $data 'temoin.txt'))) { throw 'Données supprimées par la désinstallation.' }
  'Désinstallation : programme et raccourcis retirés, données conservées.'
  return
}

$setup = Get-ChildItem (Join-Path $root 'dist/desktop') -Filter 'AEGIS Setup *.exe' | Select-Object -First 1
if (-not $setup) { throw 'Installeur introuvable.' }
$clock = [Diagnostics.Stopwatch]::StartNew()
Start-Process $setup.FullName -ArgumentList '/S' -Wait
foreach ($link in @($desktop, $menu)) { if (-not (Test-Path $link)) { throw "Raccourci absent : $link" } }
$exe = Target $desktop
if (-not (Test-Path $exe)) { throw "Le raccourci pointe vers un fichier absent : $exe" }
"Installé en $([int]$clock.Elapsed.TotalSeconds) s : $exe ($([int]($setup.Length / 1MB)) Mo)"

Test-Icon $exe 'installee'
Test-Icon $setup.FullName 'installeur'
$info = (Get-Item $exe).VersionInfo
"Fiche du programme : $($info.ProductName) $($info.ProductVersion) - $($info.FileDescription)"
if ($info.ProductName -ne 'AEGIS') { throw 'Nom de produit inattendu.' }
if ($env:GITHUB_ENV) { "AEGIS_EXE=$exe" | Out-File -FilePath $env:GITHUB_ENV -Append -Encoding utf8 }
