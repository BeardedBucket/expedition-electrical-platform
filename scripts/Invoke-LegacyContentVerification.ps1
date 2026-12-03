param(
    [Parameter(Mandatory)][ValidateSet('preview','confirm','readback')][string]$Mode,
    [Parameter(Mandatory)][ValidatePattern('^[a-z0-9][a-z0-9._-]+$')][string]$Identity,
    [ValidatePattern('^sha256:[a-f0-9]{64}$')][string]$PreviewDigest,
    [ValidateNotNullOrEmpty()][string]$ReceiptPath
)

$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT' -or [Console]::IsInputRedirected -or [Console]::IsOutputRedirected) {
    throw 'An interactive Windows owner console is required.'
}
$ownerSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$trustedWriters = @($ownerSid, 'S-1-5-18', 'S-1-5-32-544')
$mutationRights = [Security.AccessControl.FileSystemRights](
    [Security.AccessControl.FileSystemRights]::Write -bor
    [Security.AccessControl.FileSystemRights]::Delete -bor
    [Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor
    [Security.AccessControl.FileSystemRights]::ChangePermissions -bor
    [Security.AccessControl.FileSystemRights]::TakeOwnership
)
function Test-OwnerPath([string]$Path, [bool]$RequireOwner = $false) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Owner path is redirected.' }
    $acl = Get-Acl -LiteralPath $Path
    $sid = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
    if ($sid -notin $trustedWriters -or ($RequireOwner -and $sid -ne $ownerSid)) {
        throw 'Unexpected filesystem owner.'
    }
    foreach ($ace in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
        if ($ace.AccessControlType -eq 'Allow' -and ($ace.FileSystemRights -band $mutationRights) -and
            $ace.IdentityReference.Value -notin $trustedWriters) {
            throw 'Filesystem permits a principal outside the owner boundary to change verification inputs.'
        }
    }
}

$config = Join-Path $env:LOCALAPPDATA 'ExpeditionElectricalPlatform\legacy-verification.json'
Test-OwnerPath (Split-Path -Parent $config) $true
Test-OwnerPath $config $true
$settings = Get-Content -Raw -LiteralPath $config -Encoding utf8 | ConvertFrom-Json -AsHashtable
if ($Identity -cnotin $settings.products.Keys -or $Identity -cnotmatch '^[a-z0-9][a-z0-9._-]+$' -or $Identity.EndsWith('.') -or
    $Identity -match '^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)') {
    throw 'Identity is outside the owner allowlist.'
}
foreach ($key in @('canonicalRoot','ledgerRoot','assessmentRoot','snapshotRoot')) {
    if (![IO.Path]::IsPathFullyQualified($settings[$key])) { throw 'Owner roots must be absolute.' }
    Test-OwnerPath $settings[$key]
}
Test-OwnerPath (Join-Path $settings.canonicalRoot "$Identity.yaml")
$ledger = Join-Path $settings.ledgerRoot "$Identity.json"
if (Test-Path -LiteralPath $ledger) { Test-OwnerPath $ledger }
$pin = $settings.products[$Identity]
if ($null -ne $pin) {
    if ($pin -cnotmatch '^sha256:[a-f0-9]{64}$') { throw 'Invalid deployment assessment pin.' }
    $assessment = Join-Path $settings.assessmentRoot ($pin.Substring(7) + '.json')
    if (Test-Path -LiteralPath $assessment) {
        Test-OwnerPath $assessment
        $hash = (Get-FileHash -LiteralPath $assessment -Algorithm SHA256).Hash.ToLowerInvariant()
        if ("sha256:$hash" -cne $pin) { throw 'Assessment bytes differ from owner configuration.' }
        $packet = Get-Content -Raw -LiteralPath $assessment -Encoding utf8 | ConvertFrom-Json -AsHashtable
        $algorithmRoot = Join-Path $settings.snapshotRoot 'sha256'
        if (Test-Path -LiteralPath $algorithmRoot) { Test-OwnerPath $algorithmRoot }
        foreach ($source in $packet.captures) {
            $digest = $source.artifact.content_digest
            if ($digest -cnotmatch '^sha256:[a-f0-9]{64}$') { throw 'Invalid pinned capture digest.' }
            $folder = Join-Path $algorithmRoot $digest.Substring(7, 2)
            if (Test-Path -LiteralPath $folder) { Test-OwnerPath $folder }
            $snapshot = Join-Path $folder ($digest.Substring(7) + '.bin')
            if (Test-Path -LiteralPath $snapshot) { Test-OwnerPath $snapshot }
        }
    }
}
if ($Mode -eq 'confirm' -and !$PreviewDigest) { throw 'Supply the independently reviewed preview digest.' }
if ($Mode -ne 'confirm' -and $PreviewDigest) { throw 'Only confirmation accepts a preview digest.' }

$entry = Join-Path $PSScriptRoot '../packages/ingestion-runtime/dist/legacy-verification-cli.js'
$previous = $env:EXPEDITION_LEGACY_OWNER_CONFIG
try {
    $env:EXPEDITION_LEGACY_OWNER_CONFIG = $config
    $nodeArguments = @($entry, $Mode.ToLowerInvariant(), $Identity)
    if ($Mode -eq 'confirm') { $nodeArguments += $PreviewDigest }
    if ($PSBoundParameters.ContainsKey('ReceiptPath')) { $nodeArguments += @('--receipt', $ReceiptPath) }
    & node @nodeArguments
    if ($LASTEXITCODE -ne 0) { throw 'Legacy verification command stopped.' }
} finally { $env:EXPEDITION_LEGACY_OWNER_CONFIG = $previous }
