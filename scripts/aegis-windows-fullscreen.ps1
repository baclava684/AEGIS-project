[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Url,
  [Parameter(Mandatory = $true)][string]$ProfilePath
)

$ErrorActionPreference = 'Stop'
$supportedBrowsers = @('brave', 'chrome', 'msedge', 'chromium')
$candidates = @()

function Resolve-ChromiumCommand([string]$Command) {
  if ([string]::IsNullOrWhiteSpace($Command)) { return $null }
  if ($Command -match '^\s*"([^"]+\.exe)"') {
    $candidate = $Matches[1]
  } elseif ($Command -match '^\s*([^\s]+\.exe)') {
    $candidate = $Matches[1]
  } else {
    return $null
  }
  $name = [IO.Path]::GetFileNameWithoutExtension($candidate)
  if ($supportedBrowsers -notcontains $name) { return $null }
  if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
  return $null
}

# Respect the user's default browser when it is a supported Chromium browser.
$userChoice = 'HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice'
$progId = (Get-ItemProperty -LiteralPath $userChoice -Name ProgId -ErrorAction SilentlyContinue).ProgId
if ($progId) {
  $commandKey = "Registry::HKEY_CLASSES_ROOT\$progId\shell\open\command"
  $command = (Get-ItemProperty -LiteralPath $commandKey -ErrorAction SilentlyContinue).'(default)'
  $defaultBrowser = Resolve-ChromiumCommand $command
  if ($defaultBrowser) { $candidates += $defaultBrowser }
}

$programFilesX86 = ${env:ProgramFiles(x86)}
$candidates += @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "$programFilesX86\Google\Chrome\Application\chrome.exe",
  "$env:LocalAppData\Google\Chrome\Application\chrome.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$programFilesX86\Microsoft\Edge\Application\msedge.exe",
  "$env:LocalAppData\Microsoft\Edge\Application\msedge.exe",
  "$env:LocalAppData\BraveSoftware\Brave-Browser\Application\brave.exe",
  "$env:ProgramFiles\BraveSoftware\Brave-Browser\Application\brave.exe",
  "$programFilesX86\BraveSoftware\Brave-Browser\Application\brave.exe",
  "$env:ProgramFiles\Chromium\Application\chrome.exe",
  "$env:LocalAppData\Chromium\Application\chrome.exe"
)

$browserPath = $candidates |
  Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } |
  Select-Object -First 1

if (-not $browserPath) {
  foreach ($name in $supportedBrowsers) {
    foreach ($root in @('HKLM:', 'HKCU:')) {
      $appPathKey = "$root\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\${name}.exe"
      $candidate = (Get-ItemProperty -LiteralPath $appPathKey -ErrorAction SilentlyContinue).'(default)'
      if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
        $browserPath = $candidate
        break
      }
    }
    if ($browserPath) { break }
  }
}

if (-not $browserPath) {
  Write-Error 'No supported Chromium browser was found.'
  exit 2
}

New-Item -ItemType Directory -Force -Path $ProfilePath | Out-Null
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName Microsoft.VisualBasic

# Start maximized, then send the native F11 keystroke. Unlike kiosk mode,
# this leaves F11 available to exit and re-enter fullscreen at any time.
$browserArgs = @(
  "--user-data-dir=`"$ProfilePath`"",
  '--no-first-run',
  '--no-default-browser-check',
  '--start-maximized',
  '--new-window',
  "`"$Url`""
)
$process = Start-Process -FilePath $browserPath -ArgumentList $browserArgs -PassThru
$deadline = [DateTime]::UtcNow.AddSeconds(20)

while ([DateTime]::UtcNow -lt $deadline) {
  $process.Refresh()
  if ($process.MainWindowHandle -ne [IntPtr]::Zero) { break }
  if ($process.HasExited) {
    Write-Error 'The browser exited before creating its window.'
    exit 3
  }
  Start-Sleep -Milliseconds 250
}

$process.Refresh()
if ($process.MainWindowHandle -eq [IntPtr]::Zero) {
  Write-Error 'The browser window did not become available in time.'
  exit 3
}

[Microsoft.VisualBasic.Interaction]::AppActivate($process.Id)
Start-Sleep -Milliseconds 300
[System.Windows.Forms.SendKeys]::SendWait('{F11}')
