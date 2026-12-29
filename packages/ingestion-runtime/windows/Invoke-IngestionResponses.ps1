# Windows-only ingestion backend worker. No HTTP listener, profile, credential
# argument, environment key or persistence. Only sanitized results go to stdout.
param([Parameter(Mandatory=$true)][ValidateSet('Status','Execute','RehearseResearch')][string]$Action)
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
function Test-InactiveRecovery([string]$location){
 $directory=[IO.DirectoryInfo]::new($location)
 while ($null -ne $directory){
  if (Test-Path -LiteralPath (Join-Path $directory.FullName '.expedition-recovery-inactive') -ErrorAction Stop){return $true}
  $directory=$directory.Parent
 }
 return $false
}
function Confirm-AccountingTicket($ledger,$packet){
 if (Test-InactiveRecovery $ledger){return $false}
 $wire=ConvertFrom-Json -InputObject $packet.payload
 $key=[string]$packet.ticket.key
 $attempt=[int]$packet.ticket.attempt
 if ($key -cnotmatch '^[0-9a-f]{64}$' -or $attempt -ne 0 -or
     $packet.intent -cnotin @('reserved.responses.v2','reserved.publication.v1','simulation.research.v3') -or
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
     ($packet.intent -cne 'simulation.research.v3' -and ($entry.basis -cne 'context_fallback' -or $entry.period -cne [DateTime]::UtcNow.ToString('yyyy-MM',[Globalization.CultureInfo]::InvariantCulture)))) {return $false}
 if($packet.intent -ceq 'reserved.publication.v1'){
   # The new path requires the exact successor seal, pricing and plan.
   # It cannot consume an excerpt claim or an unmigrated installation.
   $prefix=Join-Path $ledger 'reconciled'
   if ($entry.input_rate -ne 200 -or $entry.output_rate -ne 1250 -or $entry.input_limit -ne 400000 -or
       $entry.plan -cne $packet.plan -or $packet.seal -cnotmatch '^[0-9a-f]{64}$' -or
       ((Get-Item -Force -LiteralPath $prefix).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
       (Get-FileHash -LiteralPath $prefix -Algorithm SHA256).Hash.ToLowerInvariant() -cne $packet.seal){return $false}
 }
 if($packet.intent -ceq 'simulation.research.v3'){
   # A grant is not a funding observation. Require both admissions, and
   # enforce the fresh dispatch period instead of using the UTC month.
   $now=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
   if ($entry.incremental -ne $true -or $null -eq $reservation.funding -or $null -eq $claim.funding) {return $false}
   foreach($event in @($reservation,$claim)){
     $e=$event.funding
     $f=$e.funds
     if($e.receipt -cnotmatch '^[a-f0-9]{64}$' -or $f.reflected -cnotmatch '^[a-f0-9]{64}$' -or
        $e.authorization -gt $entry.limits.batch -or $entry.limits.batch -gt 25000000 -or
        $e.authorization -lt $entry.amount -or $f.available -lt $entry.amount -or
        [string]::IsNullOrWhiteSpace($f.period) -or $f.starts -gt $f.asOf -or $f.asOf -gt $event.time -or
        $event.time -ge $f.expires -or $f.expires -gt $f.ends -or $event.time -ge $e.until -or $e.until -gt $entry.expires){return $false}
   }
   if($now -ge $claim.funding.until -or $now -ge $claim.funding.funds.expires){return $false}
   # Recompute the risk price independently. The original model limit,
   # payload and long-tier fallback remain bound even in counted mode.
   $expectedBasis='model_input_maximum'
   $expectedAmount=[Math]::Ceiling(($entry.input_limit * [long]$entry.input_rate + $entry.output_limit * [long]$entry.output_rate)/1000)
   if($null -ne $entry.research.PSObject.Properties['risk']){
     # The ticket binds every receipt field, including the tariff and
     # generation-only settings. Hash the original JSON token, not a
     # PowerShell reserialization that can change escaping and number types.
     $recordPath=Join-Path $ledger ($ticket.reservation.ToString()+'.event')
     $parsed=[System.Text.Json.JsonDocument]::Parse([IO.File]::ReadAllText($recordPath),[System.Text.Json.JsonDocumentOptions]::new())
     try {
       $serialized=$parsed.RootElement.GetProperty('event').GetProperty('entry').GetRawText()
       $bound=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($serialized))).ToLowerInvariant()
       if($bound -cne $ticket.transaction){return $false}
     } finally {$parsed.Dispose()}
     $risk=$entry.research.risk
     $rc=$risk.receipt
     if ($risk.policy -cne 'provider-counted.30m.v1' -or $risk.percent -isnot [long] -or $risk.percent -lt 0 -or
         $rc.scope.task -cne $entry.plan -or $rc.scope.expires -ne $entry.expires -or
         $rc.at -lt $rc.scope.start -or $rc.at -gt $reservation.time -or $rc.simulation -ne $true -or
         $rc.binding.generation_sha256 -cne $hash -or $rc.binding.model -cne $wire.model -or
         $rc.binding.output -ne $wire.max_output_tokens -or $rc.binding.policy -cne $entry.research.version -or
         $rc.input -ne $entry.research.count.input -or $rc.digest -cne $entry.research.count.digest -or
         $risk.fallback -ne $expectedAmount -or $risk.maximum -ne 922000){return $false}
     $padded=[Math]::Min([decimal]922000,[Math]::Ceiling([decimal]$rc.input*(100+[decimal]$risk.percent)/100))
     if($padded -ne $risk.tokens){return $false}
     $expectedBasis='provider_counted_risk'
     $write=2500;$outRate=10000
     if($wire.model -ceq 'gpt-6.3-astra'){$write=10000;$outRate=40000}
     if($padded -gt 272000){$write*=2;$outRate=$outRate*3/2}
     $expectedAmount=[Math]::Ceiling(($padded*$write + $entry.output_limit*$outRate)/1000)
     if($expectedAmount -ne $risk.selected){return $false}
   }
   # This additional defense accepts only the pinned research contract.
   # The two established production intents still require their own rates.
   if ($Action -cne 'RehearseResearch' -or $entry.plan -cne $packet.plan -or
     $entry.research.version -cne 'research.standard.2026-12-28.v2' -or
     $entry.research.model -cne $wire.model -or $entry.basis -cne $expectedBasis -or
     # Mirror the versioned capability table independently at the process boundary.
     $entry.input_limit -ne 922000 -or $entry.input_budget -ne $entry.input_limit -or
     ($null -ne $entry.research.PSObject.Properties['count'] -and (
       $entry.research.count.digest -cnotmatch '^[0-9a-f]{64}$' -or
       $entry.research.count.input -isnot [long] -or $entry.research.count.input -lt 1 -or
       $entry.research.count.input -gt $entry.input_limit -or
       ($entry.research.count.input + $wire.max_output_tokens) -gt 1050000)) -or
     ($entry.input_limit + $entry.output_limit) -gt 1050000 -or
     $entry.amount -ne $expectedAmount -or
     $entry.limits.lifetime -ne 25000000 -or $entry.amount -gt 25000000 -or
     $wire.model -cnotin @('gpt-6.2-sol','gpt-6.3-astra') -or
     $wire.reasoning.effort -cne 'high' -or $wire.reasoning.context -cne 'all_turns' -or
     $wire.prompt_cache_options.ttl -cne '30m' -or $wire.prompt_cache_options.mode -cne 'implicit' -or
     $wire.service_tier -cne 'default' -or $wire.store -ne $false -or $wire.stream -ne $false -or
     $wire.input[0].content[1].detail -cne 'high' -or $wire.input[0].content[1].type -cne 'input_file' -or
     $wire.truncation -cne 'disabled' -or $wire.tools -or $wire.previous_response_id -or $wire.conversation -or
     $wire.text.format.name -cne 'publication_inventory' -or $wire.text.format.strict -ne $true -or
     $wire.max_output_tokens -isnot [long] -or $wire.max_output_tokens -lt 1 -or $wire.max_output_tokens -gt 128000 -or
     [Text.Encoding]::UTF8.GetByteCount($packet.payload) -gt 33554432){return $false}
   if ($wire.model -ceq 'gpt-6.2-sol'){
     if($entry.input_rate -ne 5000 -or $entry.output_rate -ne 15000){return $false}
   } elseif ($entry.input_rate -ne 20000 -or $entry.output_rate -ne 60000){return $false}
   if($wire.input.Count -gt 1){
     $change=$wire.input[-2]
     if ($wire.model -cne 'gpt-6.3-astra' -or $wire.input.Count -lt 5 -or
       $wire.input[-3].phase -cne 'final_answer' -or $change.type -cne 'configuration_update' -or
       $change.reasoning.effort -cne 'xhigh' -or $change.text.format.strict -ne $true -or
       $wire.input[-1].role -cne 'user'){return $false}
   }
 }
 $sent=Join-Path $ledger ($key+'.'+$attempt+'.sent')
 try {
  [IO.File]::Open($sent,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None).Dispose()
 } catch [IO.IOException] {return $false}
 return $true
}
function Invoke-ResearchRehearsal {
 # Only an isolated run directly below the consolidated archive can be used.
 # Return the bound payload digest to the simulated transport. Never initialize
 # a client or even resolve the credential path during rehearsal.
 $packet=ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd()) -Depth 100
 if ($packet.intent -cne 'simulation.research.v3'){return 'unsupported'}
 $project=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..\..'))
 $archive=Join-Path $project 'review-archive'
 $runs=Join-Path $archive 'runs'
 $run=[IO.Path]::GetFullPath($packet.root)
 if ([IO.Path]::GetDirectoryName($run) -cne $runs -or
     [IO.Path]::GetFileName($run) -cnotmatch '^[a-zA-Z0-9][a-zA-Z0-9_-]+$'){return 'unsupported'}
 $ledger=Join-Path $run 'research-v3'
 foreach($item in @($project,$archive,$runs,$run,$ledger)){
  if (((Get-Item -LiteralPath $item -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0){return 'unsupported'}
 }
 if (-not (Confirm-AccountingTicket $ledger $packet)){return 'unsupported'}
 return [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($packet.payload))).ToLowerInvariant()
}
function Invoke-IngestionWorker {
 $local=[Environment]::GetFolderPath('LocalApplicationData')
 if (-not $local) {return 'unavailable'}
 $folder=Join-Path $local 'ExpeditionElectricalPlatform'
 if ((Test-InactiveRecovery $PSScriptRoot) -or (Test-InactiveRecovery $folder)){return 'unavailable'}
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
try {
 if ($Action -ceq 'RehearseResearch'){[Console]::Out.Write((Invoke-ResearchRehearsal))}
 else {[Console]::Out.Write((Invoke-IngestionWorker))}
}
catch { [Console]::Out.Write('unavailable') }
