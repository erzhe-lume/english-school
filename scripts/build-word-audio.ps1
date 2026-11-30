param(
  [string]$ListPath = "data/audio/words.txt",
  [string]$OutDir = "data/audio/words",
  [string]$VoiceName = "Microsoft Zira Desktop",
  [int]$Limit = 0,
  [switch]$Force
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech

$ffmpeg = (Get-Command ffmpeg -ErrorAction Stop).Source
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir -Force | Out-Null }

$words = Get-Content -Path $ListPath -Encoding UTF8 | Where-Object { $_.Trim() -ne "" } | ForEach-Object { $_.Trim() } | Select-Object -Unique
if ($Limit -gt 0) { $words = $words | Select-Object -First $Limit }
Write-Host ("词条 " + $words.Count + " 个 → " + $OutDir)

$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice = $synth.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Name -eq $VoiceName } | Select-Object -First 1
if (-not $voice) {
  $voice = $synth.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like "en-*" } | Select-Object -First 1
}
if (-not $voice) { throw "没有可用的英文语音（需要 Microsoft Zira / David 之类的 en-US 声音）" }
$synth.SelectVoice($voice.VoiceInfo.Name)
$synth.Rate = -1
Write-Host ("语音：" + $voice.VoiceInfo.Name + " / " + $voice.VoiceInfo.Culture)

$wav = Join-Path ([System.IO.Path]::GetTempPath()) ("word-" + [guid]::NewGuid().ToString("N") + ".wav")
$done = 0
$skipped = 0
$failed = @()
$started = Get-Date

foreach ($word in $words) {
  $slug = ($word.ToLower() -replace "[^a-z0-9']", "_")
  $mp3 = Join-Path $OutDir ($slug + ".mp3")
  if ((-not $Force) -and (Test-Path $mp3) -and ((Get-Item $mp3).Length -gt 800)) { $skipped++; continue }

  try {
    $synth.SetOutputToWaveFile($wav)
    $synth.Speak($word)
    $synth.SetOutputToNull()

    & $ffmpeg -y -loglevel error -i $wav -ac 1 -ar 16000 -b:a 24k -map_metadata -1 $mp3
    if ($LASTEXITCODE -ne 0) { throw "ffmpeg 退出码 $LASTEXITCODE" }
    $done++
  } catch {
    $failed += ("{0}: {1}" -f $word, $_.Exception.Message)
  } finally {
    if (Test-Path $wav) { Remove-Item $wav -Force -ErrorAction SilentlyContinue }
  }

  if ($done % 200 -eq 0 -and $done -gt 0) {
    $elapsed = ((Get-Date) - $started).TotalSeconds
    Write-Host ("  已生成 " + $done + "（" + [math]::Round($elapsed, 0) + "s）")
  }
}

$synth.Dispose()
$files = @(Get-ChildItem $OutDir -Filter *.mp3 -ErrorAction SilentlyContinue)
$bytes = ($files | Measure-Object -Property Length -Sum).Sum
Write-Host ("完成：新生成 " + $done + "，跳过 " + $skipped + "，失败 " + $failed.Count)
Write-Host ("目录共 " + $files.Count + " 个 mp3，" + [math]::Round($bytes / 1MB, 1) + " MB")
if ($failed.Count -gt 0) { $failed | Select-Object -First 10 | ForEach-Object { Write-Host ("  ! " + $_) } }
