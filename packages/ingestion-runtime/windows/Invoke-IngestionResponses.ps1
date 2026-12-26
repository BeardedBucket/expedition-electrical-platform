# Windows-only ingestion backend worker. No HTTP listener, profile, credential
# argument, environment key or persistence. Only sanitized results go to stdout.
param([Parameter(Mandatory=$true)][ValidateSet('Status','Execute')][string]$Action)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$WarningPreference='SilentlyContinue'
$VerbosePreference='SilentlyContinue'
$DebugPreference='SilentlyContinue'
$InformationPreference='SilentlyContinue'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
function Invoke-IngestionWorker {
 $local=[Environment]::GetFolderPath('LocalApplicationData')
 if (-not $local) {return 'unavailable'}
 $folder=Join-Path $local 'ExpeditionElectricalPlatform'
 $secrets=Join-Path $folder 'secrets'
 $source=Join-Path $secrets 'openai-ingestion.xml'
 foreach($path in @($local,$folder,$secrets,$source)){
  $entry=Get-Item -Force -LiteralPath $path
  if (($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {return 'unavailable'}
 }
 if ($entry.PSIsContainer -or $entry.Length -eq 0) {return 'unavailable'}
 if ($Action -eq 'Status') {return 'present_unchecked'}

 # Only the explicitly authorized backend path can reach Import-Clixml.
 $packet=ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd())
 if ($packet.intent -cne 'reserved.responses.v1' -or
     [long]$packet.expires -le [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) {return 'unavailable'}
 $wire=ConvertFrom-Json -InputObject $packet.payload
 if ($wire.model -cne 'gpt-5.4-mini-2026-03-17' -or $wire.store -ne $false -or
     $wire.tools -or $wire.max_output_tokens -gt 2048 -or $wire.max_output_tokens -lt 1) {return 'unsupported'}
 # Bind this one use to an existing durable backend reservation. A direct
 # invocation, replay or stale worker cannot decrypt just by supplying a body.
 $key=[string]$packet.ticket.key
 $attempt=[int]$packet.ticket.attempt
 if ($key -cnotmatch '^[0-9a-f]{64}$' -or $attempt -notin 0,1) {return 'unavailable'}
 $ledger=$folder
 foreach($name in 'review-archive','runs','ingestion-usage-v1'){
  $ledger=Join-Path $ledger $name
  if (((Get-Item -LiteralPath $ledger -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {return 'unavailable'}
 }
 $reservation=Join-Path $ledger ($key+'.reserve')
 if (((Get-Item -LiteralPath $reservation -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {return 'unavailable'}
 $entry=ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($reservation))
 $hash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($packet.payload))).ToLowerInvariant()
 if ($entry.key -cne $key -or $entry.payload_sha256 -cne $hash -or
     $entry.permission -cnotmatch '^[0-9a-f]{64}$' -or $entry.expires -ne $packet.expires -or
     $attempt -ge $entry.attempts -or (Test-Path -LiteralPath (Join-Path $ledger ($key+'.usage')))) {return 'unavailable'}
 $sent=Join-Path $ledger ($key+'.'+$attempt+'.sent')
 [IO.File]::Open($sent,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None).Dispose()
 Add-Type -AssemblyName System.Net.Http
 $handler=[Net.Http.HttpClientHandler]::new()
 $handler.AllowAutoRedirect=$false
 $handler.UseDefaultCredentials=$false
 $handler.UseProxy=$false
 $handler.UseCookies=$false
 $client=[Net.Http.HttpClient]::new($handler)
 # One small structured completion. A stalled or oversized response leaves
 # the full reservation in place. No automatic redispatch after uncertainty.
 $client.Timeout=[TimeSpan]::FromSeconds(60)
 $client.MaxResponseContentBufferSize=1048576
 $request=[Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::Post,'https://api.openai.com/v1/responses')
 $request.Content=[Net.Http.StringContent]::new([string]$packet.payload,[Text.Encoding]::UTF8,'application/json')
 $value=$null
 $pointer=[IntPtr]::Zero
 $reply=$null
 $plain=$null
 try {
  $value=Microsoft.PowerShell.Utility\Import-Clixml -LiteralPath $source
  if ($value -isnot [Security.SecureString] -or $value.Length -eq 0) {return 'unavailable'}
  $pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($value)
  $plain=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
  $request.Headers.Authorization=[Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer',$plain)
  if ([long]$packet.expires -le [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) {return 'unavailable'}
  $reply=$client.SendAsync($request).GetAwaiter().GetResult()
  $status=[int]$reply.StatusCode
  if ($status -in 401,403) {return 'credential_rejected'}
  if ($status -eq 429) {return 'rate_limited'}
  if ($status -in 400,404,422) {return 'unsupported'}
  if ($status -ne 200) {return 'transport_failed'}
  $raw=$reply.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  if ($raw.Contains($plain)) {return 'transport_failed'}
  # A successful body is still untrusted. Validate model, status, text and
  # token counters in the provider. Error bodies never cross this boundary.
  return $raw
 } finally {
  if ($pointer -ne [IntPtr]::Zero) {[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)}
  if ($value -is [Security.SecureString]) {$value.Dispose()}
  $plain=$null
  if ($reply) {$reply.Dispose()}
  $request.Dispose()
  $client.Dispose()
 }
}
try { [Console]::Out.Write((Invoke-IngestionWorker)) }
catch { [Console]::Out.Write('unavailable') }
