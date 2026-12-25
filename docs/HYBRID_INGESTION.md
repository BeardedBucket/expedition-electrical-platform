# Optional ingestion provider

System design, ingestion, local review and engineering run without network interpretation, proprietary libraries or account setup. The backend package owns provider effects. The deterministic ingestion package owns evidence reconstruction. No UI action, environment key, scheduled task, build, test or configuration file can turn on a provider. Excerpts and replies are data. Keep prior output, addresses, secrets, archives, expected answers and unrelated records out of model inputs.

## Local operation

After the normal build, run `node packages/ingestion-runtime/dist/openai-status.js` on the local Windows backend. The diagnostic checks the file entry and rejects missing, empty or redirected paths. It never imports the XML, validates the token, calls a service or reports a path. `present_unchecked` is a metadata observation. `unavailable` can also indicate that the installed PowerShell host or policy is unsuitable.

Keep the owner's SecureString export in the Windows account's local application data directory under `ExpeditionElectricalPlatform/secrets/openai-ingestion.xml`. [Microsoft documents the Windows account and computer binding](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.utility/export-clixml). The backend requires an installed PowerShell 7 host with .NET 6 or newer under Program Files. It honors execution policy. Do not set execution bypasses. Keep the file and ledger local and protected by account permissions. Never read the secret for diagnosis or put it in arguments, configuration, browser storage, a transcript or a report.

Only the backend's disposable, noninteractive worker imports the SecureString for an explicitly authorized attempt. It checks the existing reservation, expiry and exact request hash and exclusively marks the attempt before decryption. It sends one fixed HTTPS request without redirects, proxy, tools or cookies. The authorization header exists in process memory. Clear the interop buffer and dispose of the credential, request and client. Managed strings cannot be guaranteed erased, so end the worker after one attempt. Do not enable process tracing or dump collection. The status command never authenticates. A rejected or expired key holds the operation. Have the owner replace the account-bound export through their secure workflow and renew the execution grant. No key is cached. Preserve reservations across replacement.

## Backend contract

1. Identify a genuine passage and named engineering question using ordinary offline inputs. Call `planOpenAIInterpretation(preparation, { capture, locators }, outputLimit)` locally. Check the exact model, part, edition, publication bytes, locator text, pinned prompt and request digests. Prepare only a permitted excerpt. A public URL alone does not grant permission. The [Responses data controls](https://developers.openai.com/api/docs/guides/your-data) still matter with storage disabled. Review permitted destination, abuse monitoring and retention before any export.
2. Require an explicit owner execution decision for the exact plan. Confirm the scoped project key, included-only coverage, price schedule, token caps, unused budget and excerpt rights. Record the permission receipt privately. The backend operator supplies a short UTC expiry no later than the earliest authorization or credential expiry. Never derive a balance, renewal, permission or price from file existence. These are trusted local operator attestations. There is no account lookup or grant endpoint.
3. A trusted backend caller may explicitly invoke `proposeOpenAIInterpretation(preparation, target, grant)` only for that approved plan. Omitting the grant is the default. It returns the ordinary review plan and a status. An accepted transport reply yields a compact replay packet for the ordinary read model. Record that packet privately under the applicable rights. Use the original preparation and packet in `productReviewPlan` and the operator read view. The response cannot select a checkbox, save, update a product, override a hold or authorize verification. The ordinary draft service recomputes the evidence. Independently adjudicate authority before any real use.
4. Inspect the local ledger and reconcile incomplete attempts before further expenditure. An unreadable ledger, redirected directory, lock collision, expired grant, unsupported capability, malformed response or provider error retains deterministic operation. A stale lock requires investigation. Never remove a reservation to retry. No refund is assumed after failure.

The following disabled configuration illustrates the budget units. It contains no executable authorization. Use a distinct reviewed permission receipt for each approved plan and keep run ceilings and expiry fixed within a run.

```json
{
  "enabled": false,
  "project": "",
  "run": "",
  "plan_sha256": "",
  "permission_receipt_sha256": "",
  "expires_utc": "",
  "included_only": false,
  "project_key_confirmed": false,
  "pricing_confirmed": false,
  "excerpt_permitted": false,
  "credits_micro_usd": 0,
  "run_micro_usd": 0,
  "product_micro_usd": 0,
  "input_token_budget": 8192,
  "output_token_limit": 1024,
  "retries": 0
}
```

## Independent expenditure controls

The backend uses [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini) snapshot `gpt-5.4-mini-2026-03-17`, standard synchronous text pricing of USD 0.75 per million input and USD 4.50 per million output tokens. Reconfirm availability, pricing and limits before issuing a grant. The provider specification and worker allowlist must change together if the contract changes. The [structured output contract](https://developers.openai.com/api/docs/guides/structured-outputs) uses a closed schema. No retrieval, additional modalities, paid tools or provider fallback. A snapshot mismatch cannot supply an interpretation.

Bound local request size by UTF-8 wire bytes with a 1,024-token framing allowance for these short structured requests. This conservative preflight is an estimate. The server controls tokenization. Reject observed overruns and retain the reservation. The [output limit includes reasoning](https://developers.openai.com/api/docs/guides/reasoning). The supported maximum of 2,048 output tokens bounds this small assertion pilot. An incomplete reply supplies no partial claim. Distinguish observed token counts, estimated uncached cost, actual billing and unknown costs.

Reserve at the full 400,000-token input context price plus the full output limit per attempt, rounded up to integer micro-USD. A 1,024-token output limit reserves 304,608 micro-USD for one attempt. This intentionally double-counts output context for headroom. Permit at most one explicitly budgeted retry on a rate-limit refusal. Never retry an ambiguous dispatch. The second attempt needs its own marker and is reserved in advance.

The private ledger under `review-archive/runs/ingestion-usage-v1` uses exclusive creation and a process lock for the sum and reservation. It binds product, run policy, payload, grant expiry and attempt count by digest or explicit value. An identical publication, model, part, edition and excerpt set cannot be bought again with a different run name or capture timestamp. Product and run ceilings accumulate within the run. Confirmed credit and a separate USD 1 lifetime pilot ceiling apply across runs. This deliberately conservative pilot ceiling requires a reviewed change before expansion. Never rotate, delete or copy ledgers to regain capacity. These controls require one trusted local installation and do not track other account users.

## Reproducible validation

Use `npm.cmd test -- packages/ingestion-runtime/tests/interpretation-provider.test.ts packages/ingestion/tests/hybrid-interpretation.test.ts packages/engineering-core/tests/charging-instructions.test.ts`. Tests use synthetic sources, temporary ledgers and injected workers. No API account is required. Keep fixtures separate from the private paired experiment. Test all fallback paths and compare actual decisions through the existing engineering entry point. A scripted response and an additional review question measure integration only.

## Passage replay and separate decisions

Use the full ordinary preparation as the control. The capture, extraction, product identity and relevant publication witnesses must survive revalidation. The interpretation can identify a passage that has no matching compiled rating. The deterministic reader derives its subject, scope, quantity, value, unit, mode and conditions again from that passage and its neighbours. Keep every other declaration available when inspecting the excerpt. A missing or competing witness withholds the interpretation.

The current independent reader supports model-led ambient intervals, a common environmental section with an independently witnessed list of versions, and paired battery operating ranges. Cite the complete subject and parent section, including every variant in the common list, or both labelled siblings and the exact model and part in the paired table. The parser requires equivalent printed dual scales when both are present. A discharge interval with no measurement point supplies no ambient permission. A supported ambient interval alone supplies no loaded power or fitted observation. These checks use the existing functional property catalog.

The optional backend command `stagePassageReplay(jobId, expectedVersion, packet)` stores a new unreviewed packet on an editable preparation with a newly supported offer. This deliberately narrow path accepts one packet per unchanged preparation before draft selection. Bundle independent nominations for that publication within the excerpt limits. It has no HTTP activation path. Reopen the job with the ordinary operator. The packet stays on the backend. The operator sees source evidence with empty selections. Recompose from retained bytes and exact selections for the authored draft, then use ordinary explicit review, approval and independent verification. A changed preparation makes the old packet inactive. Preserve the original store when testing a different packet. Replaying a packet requires no provider or usage entry.

Measure incremental offers against every automatic rating before any suppression. Report masked restorations separately. Use stable decision IDs to compare new, changed, withdrawn and unchanged results. Report additions to optional checks separately from changes in an existing obligation. A newly grounded offer measures the supported interpretation route. It cannot measure a provider’s ability to discover the passage.

## Scope checks on a proposed system

Keep an unchanged request and record three results when composition also changes. Compare the sealed result to the corrected fully automatic design, then compare the latter to the same design with the additional passage. A corrected composition belongs to the first comparison. Count repeated invocations of the same limit separately from distinct tested values.

A battery is a source in its forward direction. Convert an explicit request to charge to reverse and discharge to forward at proposed use construction, including role operations. Explicit conflicting directions or missing flow leave directional current, thermal and BMS permission unresolved. Keep the logical battery witness and independent bank checks. A discharge range must never contribute evidence to the charging acceptance edge. Preserve installed replay by leaving original requests, legacy omissions and earlier evaluation selectors intact.

A fragmented revision string is comparison evidence. Show each printed fragment with its own location and digest. Resolving a footer still requires its actual layout, product applicability and publisher. An edition on an adjacent manual cannot date an undated product page.
