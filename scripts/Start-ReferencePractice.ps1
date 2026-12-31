# The only writable targets are newly generated private fictional runs.
# No path, project, grant, endpoint or credential can be supplied here.
[CmdletBinding()]
param([ValidateSet('guided','drill','desktop','navigation','practice','browser','active','short','lapse','truncated','uncertain','refused','recover','cancel','expired','changed','pagehold','unattended')][string]$Scenario='guided',
 [ValidatePattern('^practice-[0-9a-f]{32}-(guided|drill|desktop)$')][string]$Reopen,
 [switch]$Administration)
$ErrorActionPreference='Stop'
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
  if (-not (Test-Path -LiteralPath 'apps/ingestion-admin/dist/browser/index.html' -PathType Leaf)) { throw 'Build Ingestion Admin before practice.' }
  if($Reopen -and -not $Reopen.EndsWith('-'+$Scenario)){throw 'Wrong practice type'}
  do {
    if ($Reopen) {
      $id=$Reopen.Substring(0,41)
      $base='../review-archive/runs/'+$id
      $folder=$base+'-'+$Scenario
      python -B -X utf8 -c "import sys,pathlib;sys.path.insert(0,'scripts');from reference_study import archive;from recovery import direct;folder=direct(pathlib.Path.cwd().parent/'review-archive'/'runs'/sys.argv[1]);archive(str(folder))" $Reopen
      if ($LASTEXITCODE) {throw 'Saved practice unavailable'}
      $instance=Get-ChildItem -LiteralPath $folder -Filter 'instance-*.json' -File
      if(!$instance){throw 'Saved host record missing'}
      $held=Get-Content -LiteralPath "$folder/instance-$($instance.Count).json" -Raw|ConvertFrom-Json
      if(Get-Process -Id $held.pid -ErrorAction SilentlyContinue){throw 'Existing practice may still be running. Check status first.'}
    }else{
    $id='practice-'+[Guid]::NewGuid().ToString('N')
    $base='../review-archive/runs/'+$id
    python -B -X utf8 -c "import sys, pathlib;sys.path.insert(0,'scripts');from reference_study import archive;archive(str(pathlib.Path(sys.argv[1]).absolute().resolve()), True)" $base
    if ($LASTEXITCODE) {throw 'Fresh private practice folder unavailable'}
    python -B -X utf8 scripts/reference_fixture.py $base $Scenario
    if ($LASTEXITCODE) {throw 'Fixture creation failed'}
    }
    if($Scenario -in @('guided','drill','desktop')){
      $session=$id+'-'+$Scenario
      $folder=$base+'-'+$Scenario
      $n=@(Get-ChildItem -LiteralPath $folder -Filter 'instance-*.json' -File).Count+1
      $launch=@('scripts/reference-browser.mjs',$base,$Scenario,$Scenario)
      if($Reopen){$launch+='reopen'}
      if($Administration){$launch+='administration'}
      # The supervised worker owns the simulation across Codex turns.
      # Only a person can request their display. The separate "desktop"
      # regression uses an isolated, never-activated Windows desktop.
      Write-Output "Intercepted practice $session"
      $worker=Start-Process -FilePath (Get-Command node.exe).Source -WorkingDirectory (Get-Location).Path -WindowStyle Hidden -ArgumentList $launch -PassThru
      # Two minutes is a local readiness diagnostic for a slow process
      # launch and integrity scan. Pairing does not start here.
      for($i=0;$i -lt 240;$i++){
        if($worker.HasExited){throw 'Practice refused. Preserve the existing receipts.'}
        if(Test-Path -LiteralPath "$folder/instance-$n.json"){
          node scripts/reference-observer.mjs $session status
          if($LASTEXITCODE){throw 'Check observer status before proceeding'}
          # Keep the supervisor inside this managed Codex command. A
          # detached child can be reaped when its parent returns on Windows.
          $worker.WaitForExit()
          if($worker.ExitCode){throw 'Worker stopped. Preserve the session.'}
          return
        }
        Start-Sleep -Milliseconds 500
      }
      throw 'Host startup unconfirmed. Check status before doing anything else.'
    }
    Write-Output "Fictional folder $id-$Scenario"
    node scripts/reference-browser.mjs $base $Scenario $Scenario
    $code=$LASTEXITCODE
    if ($code -ne 0 -and $code -ne 22) {throw 'Practice stopped. Preserve the fictional folder.'}
  } while ($code -eq 22 -and $Scenario -eq 'practice')
} finally {
  Pop-Location
}
