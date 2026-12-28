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
# Only consumes a previously claimed one-shot ticket. The backend supplies
# the ledger location, never the packet. This guard has no credential access.
function Confirm-AccountingTicket($ledger,$packet){
 $wire=ConvertFrom-Json -InputObject $packet.payload
 $key=[string]$packet.ticket.key
 $attempt=[int]$packet.ticket.attempt
 if ($key -cnotmatch '^[0-9a-f]{64}$' -or $attempt -ne 0 -or
     $packet.intent -cnotin @('reserved.responses.v2','reserved.publication.v1') -or
     [long]$packet.expires -le [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) {return $false}
 $ticket=$packet.ticket
 if ($ticket.reservation -notmatch '^[1-9][0-9]*$' -or $ticket.dispatch -notmatch '^[1-9][0-9]*$' -or
     [long]$ticket.dispatch -le [long]$ticket.reservation -or $ticket.nonce -cnotmatch '^[a-f0-9]{64}$') {return $false}
 function Read-AccountingEvent([long]$sequence){
   $file=Join-Path $ledger ($sequence.ToString()+'.event')
   if (((Get-Item -LiteralPath $file -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {throw 'Unsafe reservation'}
   return (ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($file))).event
 }
 $reservation=Read-AccountingEvent $ticket.reservation
 $entry=$reservation.entry
 $claim=Read-AccountingEvent $ticket.dispatch
 $hash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($packet.payload))).ToLowerInvariant()
 $nonceHash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($ticket.nonce))).ToLowerInvariant()
 if ($reservation.kind -cne 'reserve' -or $claim.kind -cne 'dispatch' -or $entry.key -cne $key -or
     $claim.key -cne $key -or $claim.transaction -cne $ticket.transaction -or $claim.nonce_sha256 -cne $nonceHash -or
     $claim.plan -cne $entry.plan -or $claim.pricing -cne $entry.pricing -or $entry.permission -cnotmatch '^[0-9a-f]{64}$' -or
     $entry.payload_sha256 -cne $hash -or $claim.payload_sha256 -cne $hash -or $claim.attempt -ne 0 -or $entry.attempt -ne 0 -or
     $entry.expires -ne $packet.expires -or $entry.output_limit -ne $wire.max_output_tokens -or
     $entry.basis -cne 'context_fallback' -or $entry.period -cne [DateTime]::UtcNow.ToString('yyyy-MM',[Globalization.CultureInfo]::InvariantCulture)) {return $false}
 if($packet.intent -ceq 'reserved.publication.v1'){
   # The new path requires the exact successor seal, pricing and plan.
   # It cannot consume an excerpt claim or an unmigrated installation.
   $prefix=Join-Path $ledger 'reconciled'
   if ($entry.input_rate -ne 200 -or $entry.output_rate -ne 1250 -or $entry.input_limit -ne 400000 -or
       $entry.plan -cne $packet.plan -or $packet.seal -cnotmatch '^[0-9a-f]{64}$' -or
       ((Get-Item -Force -LiteralPath $prefix).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
       (Get-FileHash -LiteralPath $prefix -Algorithm SHA256).Hash.ToLowerInvariant() -cne $packet.seal){return $false}
 }
 $sent=Join-Path $ledger ($key+'.'+$attempt+'.sent')
 try {
  [IO.File]::Open($sent,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None).Dispose()
 } catch [IO.IOException] {return $false}
 return $true
}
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
 if ($packet.intent -cnotin @('reserved.responses.v2','reserved.publication.v1') -or
     [long]$packet.expires -le [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) {return 'unavailable'}
 $wire=ConvertFrom-Json -InputObject $packet.payload
 $document=$packet.intent -ceq 'reserved.publication.v1'
 if ($wire.store -ne $false -or $wire.tools) {return 'unsupported'}
 if ($document) {
   if ($wire.model -cne 'gpt-5.4-nano-2026-03-17' -or $wire.service_tier -cne 'default' -or
       $wire.stream -ne $false -or $wire.truncation -cne 'disabled' -or
       $wire.text.format.name -cne 'publication_inventory' -or $wire.text.format.strict -ne $true -or
       $wire.max_output_tokens -lt 4096 -or $wire.max_output_tokens -gt 49152 -or
       [Text.Encoding]::UTF8.GetByteCount($packet.payload) -gt 33554432) {return 'unsupported'}
 } elseif ($wire.model -cne 'gpt-5.4-mini-2026-03-17' -or $wire.max_output_tokens -gt 2048 -or $wire.max_output_tokens -lt 1) {return 'unsupported'}
 # Bind this one use to an existing durable backend reservation. A direct
 # invocation, replay or stale worker cannot decrypt just by supplying a body.
 $key=[string]$packet.ticket.key
 $attempt=[int]$packet.ticket.attempt
 if ($key -cnotmatch '^[0-9a-f]{64}$' -or $attempt -ne 0) {return 'unavailable'}
 $ledger=$folder
 foreach($name in 'review-archive','runs','ingestion-usage-v1'){
  $ledger=Join-Path $ledger $name
  if (((Get-Item -LiteralPath $ledger -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {return 'unavailable'}
 }
 if (-not (Confirm-AccountingTicket $ledger $packet)) {return 'unavailable'}
 Add-Type -AssemblyName System.Net.Http
 $handler=[Net.Http.HttpClientHandler]::new()
 $handler.AllowAutoRedirect=$false
 $handler.UseDefaultCredentials=$false
 $handler.UseProxy=$false
 $handler.UseCookies=$false
 $client=[Net.Http.HttpClient]::new($handler)
 # Excerpts use the original small buffer. A stalled or oversized response leaves
 # the full reservation in place. No automatic redispatch after uncertainty.
 $client.Timeout=[TimeSpan]::FromSeconds(60)
 $client.MaxResponseContentBufferSize=1048576
 # Dense publications can generate 49,152 output tokens. Bound the buffered
 # UTF-8 JSON including escapes and allow 15 minutes for this one attempt.
 if ($document) {
  $client.Timeout=[TimeSpan]::FromSeconds(900)
  $client.MaxResponseContentBufferSize=16777216
 }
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
