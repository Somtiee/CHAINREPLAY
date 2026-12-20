# Generates one WAV per narration line with the Windows built-in speech engine (System.Speech, offline, free).
# Usage (PowerShell):  powershell -NoProfile -File submission\tools\tts.ps1
param(
  [string]$Narration = "$PSScriptRoot\narration.json",
  [string]$OutDir = "$PSScriptRoot\work\audio"
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$n = Get-Content -Raw -Encoding UTF8 $Narration | ConvertFrom-Json
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.SelectVoice($n.voice)
$synth.Rate = [int]$n.rate
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(48000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
foreach ($scene in $n.scenes) {
  foreach ($line in $scene.lines) {
    $file = Join-Path $OutDir ($line.m + ".wav")
    $synth.SetOutputToWaveFile($file, $format)
    $synth.Speak($line.say)
    $synth.SetOutputToNull()
    $bytes = (Get-Item $file).Length
    "{0} {1:N2}s" -f $line.m, (($bytes - 44) / 96000)
  }
}
$synth.Dispose()
