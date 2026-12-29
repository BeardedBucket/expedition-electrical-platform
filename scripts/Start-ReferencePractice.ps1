# The only writable targets are newly generated private fictional runs.
# No path, project, grant, endpoint or credential can be supplied here.
[CmdletBinding()]
param([ValidateSet('practice','browser','active','short','lapse','truncated','uncertain','cancel','expired','changed','pagehold')][string]$Scenario='practice')
$ErrorActionPreference='Stop'
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
  if (-not (Test-Path -LiteralPath 'apps/ingestion-admin/dist/browser/index.html' -PathType Leaf)) { throw 'Build Ingestion Admin before practice.' }
  do {
    $id='practice-'+[Guid]::NewGuid().ToString('N')
    $base='../review-archive/runs/'+$id
    python -B -X utf8 -c "import sys, pathlib;sys.path.insert(0,'scripts');from reference_study import archive;archive(str(pathlib.Path(sys.argv[1]).absolute().resolve()), True)" $base
    if ($LASTEXITCODE) {throw 'Fresh private practice folder unavailable'}
    python -B -X utf8 scripts/reference_fixture.py $base $Scenario
    if ($LASTEXITCODE) {throw 'Fixture creation failed'}
    Write-Output "Fictional folder $id-$Scenario"
    node scripts/reference-browser.mjs $base $Scenario $Scenario
    $code=$LASTEXITCODE
    if ($code -ne 0 -and $code -ne 22) {throw 'Practice stopped. Preserve the fictional folder.'}
  } while ($code -eq 22 -and $Scenario -eq 'practice')
} finally {
  Pop-Location
}
