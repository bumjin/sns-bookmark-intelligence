# Helpers for driving the phone UI over adb. Dot-source: . scripts/android/ui.ps1
$script:UiDump = Join-Path $PSScriptRoot "..\..\test-results\android\ui.xml"
New-Item -ItemType Directory -Force (Split-Path $script:UiDump) | Out-Null

function Get-UiNodes {
  adb shell uiautomator dump /sdcard/ui.xml | Out-Null
  adb pull /sdcard/ui.xml $script:UiDump | Out-Null
  [xml]$x = Get-Content $script:UiDump -Encoding UTF8
  $x.SelectNodes('//node')
}

function Find-Ui([string]$pattern) {
  Get-UiNodes | Where-Object { $_.text -match $pattern -or $_.'content-desc' -match $pattern }
}

function Tap-Node($node) {
  if ($node.bounds -match '\[(\d+),(\d+)\]\[(\d+),(\d+)\]') {
    $x = ([int]$Matches[1] + [int]$Matches[3]) / 2
    $y = ([int]$Matches[2] + [int]$Matches[4]) / 2
    adb shell input tap $x $y
  }
}

function Tap-Ui([string]$pattern) {
  $n = Find-Ui $pattern | Select-Object -First 1
  if (-not $n) { throw "UI element not found: $pattern" }
  Tap-Node $n
  return "$($n.text)$($n.'content-desc')"
}

function Save-Screen([string]$name) {
  $path = Join-Path (Split-Path $script:UiDump) "$name.png"
  cmd /c "adb exec-out screencap -p > `"$path`""
  return $path
}
