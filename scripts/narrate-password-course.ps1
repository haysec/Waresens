param([string]$ProjectRoot = (Split-Path -Parent $PSScriptRoot))
# Offline Windows speech synthesis. Writes WAV files; never plays audio.
Add-Type -AssemblyName System.Speech
$scriptData = Get-Content -LiteralPath (Join-Path $ProjectRoot 'content/password_management_video_script.json') -Raw | ConvertFrom-Json
$audioDirectory = Join-Path $ProjectRoot '.demo/password-media-audio'
New-Item -Path $audioDirectory -ItemType Directory -Force | Out-Null
foreach ($language in @('fr','en')) {
  $voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $voice.SelectVoice($(if ($language -eq 'fr') {'Microsoft Hortense Desktop'} else {'Microsoft Zira Desktop'}))
  $voice.Rate = 0
  try {
    $index = 0
    foreach ($scene in $scriptData.$language) {
      $target = Join-Path $audioDirectory ("$language-$index.wav")
      $voice.SetOutputToWaveFile($target)
      $voice.Speak($scene.narration)
      $voice.SetOutputToNull()
      $index++
    }
  } finally { $voice.Dispose() }
}
Write-Output 'French and English narration WAV files generated locally.'
