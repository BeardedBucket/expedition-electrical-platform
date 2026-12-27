# Optional ingestion provider

System design, ingestion, local review and engineering run without network interpretation, proprietary libraries or account setup. The backend package owns provider effects. The deterministic ingestion package owns evidence reconstruction. No UI action, environment key, scheduled task, build, test or configuration file can turn on a provider. Excerpts and replies are data. Keep prior output, addresses, secrets, archives, expected answers and unrelated records out of model inputs.

## Local operation

After the normal build, run `node packages/ingestion-runtime/dist/openai-status.js` on the local Windows backend. The diagnostic checks the file entry and rejects missing, empty or redirected paths. It never imports the XML, validates the token, calls a service or reports a path. `present_unchecked` is a metadata observation. `unavailable` can also indicate that the installed PowerShell host or policy is unsuitable.

Keep the owner's SecureString export in the Windows account's local application data directory under `ExpeditionElectricalPlatform/secrets/openai-ingestion.xml`. [Microsoft documents the Windows account and computer binding](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.utility/export-clixml). The backend requires an installed PowerShell 7 host with .NET 6 or newer under Program Files. It honors execution policy. Do not set execution bypasses. Keep the file and ledger local and protected by account permissions. Never read the secret for diagnosis or put it in arguments, configuration, browser storage, a transcript or a report.

Only the backend's disposable, noninteractive worker imports the SecureString for an explicitly authorized attempt. It checks the existing reservation, expiry and exact request hash and exclusively marks the attempt before decryption. It sends one fixed HTTPS request without redirects, proxy, tools or cookies. The authorization header exists in process memory. Clear the interop buffer and dispose of the credential, request and client. Managed strings cannot be guaranteed erased, so end the worker after one attempt. Do not enable process tracing or dump collection. The status command never authenticates. A rejected or expired key holds the operation. Have the owner replace the account-bound export through their secure workflow and renew the execution grant. No key is cached. Preserve reservations across replacement.

## Independent discovery and held questions

Use a common protocol across products. Keep the claimed engineering target, scoring rubric and expected results out of both instructions and input. Freeze the independent reference and full automatic baseline privately before running. An excerpt selected around a missed passage tests interpretation within that excerpt. It does not measure whole-publication search. Report raw support, citations, missed restrictions, errors, repeated automatic findings, validator rejections, review outcomes and changes in individual engineering decisions separately. A mock acceptance cannot establish discovery, cost or review effort.

Read the publication in extraction order. The duplicate key still uses the historical lexical order, and the original local packet digest still depends on its recorded order. In addition to PDF lines, a heading, paragraph or list item with a unique location can enter a bounded excerpt. A dedicated document edition or revision imprint can support a versioned HTML publication. Competing or unreadable editions stop planning. Brands, URLs, retrieval dates, firmware versions and operating claims cannot supply an edition or establish distribution.

A `source_relationship` nomination cites two statements in one section of an exact single-model HTML publication, followed by its printed identity. An independent role witness, exact part where declared and supported edition are required. The local reader retains the two passages as a pending conflict, restriction or scope question without settling the grammar. No power, duty or permission follows. Withdrawing the packet removes the question alone. An unsupported or duplicate nomination has no effect on ordinary review. A printed identity label directly attached to a witnessed paired-table subject can accompany its mandatory citations. An arbitrary extra qualifier cannot. Keep the exact evidence digest of each nomination. For duplicate detection within a reply, compare its validated capture, model, source row, printed literal and complete meaning. Repeating one claim with more identity labels rejects both copies.

## Backend contract

1. Identify a genuine passage and named engineering question using ordinary offline inputs. Call `planOpenAIInterpretation(preparation, { capture, locators }, outputLimit)` locally. Check the exact model, part, edition, publication bytes, locator text, pinned prompt and request digests. Prepare only a permitted excerpt. A public URL alone does not grant permission. The [Responses data controls](https://developers.openai.com/api/docs/guides/your-data) still matter with storage disabled. Review permitted destination, abuse monitoring and retention before any export.
2. Require an explicit owner execution decision for the exact plan. Confirm the scoped project key, included-only coverage, price schedule, token caps, unused budget and excerpt rights. Record the permission receipt privately. The backend operator supplies a short UTC expiry no later than the earliest authorization or credential expiry. Never derive a balance, renewal, permission or price from file existence. These are trusted local operator attestations. There is no account lookup or grant endpoint.
3. A trusted backend caller may explicitly invoke `proposeOpenAIInterpretation(preparation, target, grant)` only for that approved plan. Omitting the grant is the default. It returns the ordinary review plan and a status. An accepted transport reply yields a compact replay packet for the ordinary read model. Record that packet privately under the applicable rights. Use the original preparation and packet in `productReviewPlan` and the operator read view. The response cannot select a checkbox, save, update a product, override a hold or authorize verification. The ordinary draft service recomputes the evidence. Independently adjudicate authority before any real use.
4. Inspect the local ledger and reconcile incomplete attempts before further expenditure. An unreadable ledger, redirected directory, contended journal, expired grant, unsupported capability, malformed response or provider error retains deterministic operation. Investigate abandoned pre-dispatch reservations. Never remove a reservation to retry. No refund is assumed after failure.

Run `openAIPilotBudgetStatus()` for a read-only inventory. An absent ledger with a valid parent has no reservations. Reconcile every dispatch before considering a subsequent plan. Unfinished, malformed or unaccounted receipts stop additional transfers. Storage failure withholds the full reservation pending reconciliation. Do not delete or edit a ledger to recover budget. A clean status cannot establish an included balance or authorize execution.

The plan exposes the exact UTF-8 payload and fixed destination for private inspection. Supply the backend a private receipt writer on authorized pilot execution. Preserve the successful raw response and payload exclusively before parsing. Never preserve authentication headers or provider error bodies. Keep this evidence outside Git and the browser. Compare independent scoring with the complete ordinary review and report unsupported credit before any expansion. Model access, permitted processing, expiration and included-only pricing require confirmation for the current project at dispatch time.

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
  "request_micro_usd": 0,
  "period_micro_usd": 0,
  "lifetime_micro_usd": 0,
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

Reserve at the full 400,000-token input context price plus the full output limit per attempt, rounded up to integer micro-USD. A 1,024-token output limit reserves 304,608 micro-USD for one attempt. This intentionally double-counts output context for headroom. Allow one attempt with zero retries, including on rate limits. The runtime refuses retry grants and the Windows worker refuses second tickets. Retain historical reservations at their full amount.

### Accounting and recovery

Keep the existing private ledger location. An existing v1 installation is read-only and cannot dispatch. Every historical reservation stays held there, including those with a usage file. Mixed files, stale lock files or damaged histories fail closed. Use an isolated copy of sealed receipts for comparisons. A future transition requires separately approved reconciliation of all outstanding liabilities and preservation of all purchase identities. Never reset, rotate or delete a ledger to regain capacity.

For a fresh journal, the trusted adapter binds the plan, payload, model, destination, rates and enforced output cap. Only an adapter with an enforceable all-in ceiling for this exact wire, including billed framing, may use request-sized input exposure. The current Responses adapter uses the full context fallback above. Keep per-request estimated consumption, cumulative volume reserved, simultaneous holds, and the maximum of prior settled charges plus concurrent holds separate. A modeled average is never an admission limit.

At reservation and again at worker claim the backend checks the request, product across runs, batch (run), UTC calendar month of admission, confirmed credit ceiling and lifetime. Omitted request limit defaults to the exact maximum. Omitted period and lifetime limits use the original USD 1 pilot ceiling, which remains an independent upper bound. Limits stay fixed for their scope. A ticket expires at the earlier of grant expiry and next UTC month. Late settlement belongs to the original period. This is a local policy period. Reconcile any difference with the provider's invoice period separately. A new month, credential or run cannot reopen a purchased excerpt, plan or permission.

A synced temporary file becomes the next hash-linked event by exclusive hard link on one local volume. Losing writers replay the winning prefix. After 32 races fail closed to bound local work. This is a small pilot journal with full replay on append. Require a trusted account, reliable local time and a filesystem supporting exclusive links. Keep backups for storage loss. This protects process interruption and competing workers. It cannot detect privileged deletion of the entire history, track other account activity or guarantee durability across device failure.

Only a pre-dispatch cancellation can free an unclaimed reservation without financial evidence. Once claimed, even a crash before the actual send retains exposure. A missing, ambiguous or misbound receipt requires reconciliation. Never dispatch again for recovery. The Windows worker checks the unique claim and creates an exclusive send marker before decryption. A backend can replay an exact late receipt against the original binding. Count a matching authenticated response once, including an incomplete generation or rejected engineering content. Compute uncached usage from integer nano-USD rates rounded up once per receipt. Hold disputed or excessive consumption at least at the original reservation and block new purchases pending reconciliation.

A trusted backend reconciliation caller must independently authenticate any invoice line. Supply its unique digest, absolute amount and previous line digest for adjustments. No invoice fetch or manual browser settlement is provided. A matched bill supersedes the estimate without deleting it. A release changes monetary headroom only. The operator **Accounting** view shows a read-only snapshot, using zero for remaining reusable execution authority and distinguishing unknown billing from zero charges. Neither a report nor a balance grants execution.

## Reproducible validation

Use `npm.cmd test -- packages/ingestion-runtime/tests/accounting.test.ts apps/ingestion-admin/src/PilotAccounting.test.tsx apps/ingestion-admin/tests/operator-accounting.test.ts packages/ingestion-runtime/tests/interpretation-provider.test.ts packages/ingestion/tests/hybrid-interpretation.test.ts packages/engineering-core/tests/charging-instructions.test.ts`. Tests use synthetic sources, temporary ledgers and injected workers. No API account is required. Keep fixtures separate from the private paired experiment. Test all fallback paths and compare actual decisions through the existing engineering entry point. A scripted response and an additional review question measure integration only.

## Passage replay and separate decisions

Use the full ordinary preparation as the control. The capture, extraction, product identity and relevant publication witnesses must survive revalidation. The interpretation can identify a passage that has no matching compiled rating. The deterministic reader derives its subject, scope, quantity, value, unit, mode and conditions again from that passage and its neighbours. Keep every other declaration available when inspecting the excerpt. A missing or competing witness withholds the interpretation.

The current independent reader supports model-led ambient intervals, a common environmental section with an independently witnessed list of versions, and paired battery operating ranges. Cite the complete subject and parent section, including every variant in the common list, or both labelled siblings and the exact model and part in the paired table. The parser requires equivalent printed dual scales when both are present. A discharge interval with no measurement point supplies no ambient permission. A supported ambient interval alone supplies no loaded power or fitted observation. These checks use the existing functional property catalog.

The optional backend command `stagePassageReplay(jobId, expectedVersion, packet)` stores a new unreviewed packet on an editable preparation with a newly supported offer or a grounded v2 question. Rejected packets cannot be staged. This deliberately narrow path accepts one packet per unchanged preparation before draft selection. Bundle independent nominations for that publication within the excerpt limits. It has no HTTP activation path. Reopen the job with the ordinary operator. The packet stays on the backend. The operator sees source evidence with empty selections. Recompose from retained bytes and exact selections for the authored draft, then use ordinary explicit review, approval and independent verification. A changed preparation makes the old packet inactive. Preserve the original store when testing a different packet. Replaying a packet requires no provider or usage entry.

Measure incremental offers against every automatic rating before any suppression. Report masked restorations separately. Use stable decision IDs to compare new, changed, withdrawn and unchanged results. Report additions to optional checks separately from changes in an existing obligation. A newly grounded offer measures the supported interpretation route. It cannot measure a provider’s ability to discover the passage.

## Versioned interpretation and reconciliation

Keep the original request, raw response, ordering, independent source assessment, ledger and v1 disposition together. A stored `local-replay.v1` packet always uses its original rules. Reprocessing requires a new `local-replay.v2` wrapper. The old response bytes stay unchanged. For a v1 citation that echoed its text, both the complete path and complete literal must match exactly one requested line. Neither a clipped suffix nor a lookalike line in another capture can qualify. A descriptive basis from a suggestion carries no operational authority.

For new **offline** tests, call `prepareInterpretationContract` on a current preparation, capture and explicit list of locators. The application generates a closed schema from the engineering property catalogue, offers an unclassified label, and constrains references to this request's opaque IDs. An interpreter supplies literal readings, conditions and uncertainty. `bindInterpretationReply` binds the returned suggestions to the local request. Use that response with `local-replay.v2`. Neither signature nor transport is implied. The live worker remains on the previously reviewed protocol. This change grants no new transfer, model, grant, attempt or spending authority.

Reconstruct scope from the independent publication envelope and original extraction. Distinguish a supported printed edition, a digest-bound undated source eligible under the same envelope, and an uninterpreted or disputed edition. A model on another page or a family title cannot silently supply column ownership. Compare literal values, alternative scales, units, basis, direction, state, measurement point and restrictions against source evidence. Read beyond the excerpt for competing statements. An unfamiliar description may enter a supported reader. Unknown semantics or a distant unresolved condition can warrant an evidence-linked question only. The numeric catalogue is a vocabulary, not a universal reader. In particular, the new interval reader does not establish arbitrary table semantics, cross-document scope or support for a new duty. Keep references out of operational bindings. Preserve charge, discharge, ambient and storage separately. A missing measurement point stays unknown.

Record which lines the interpreter cited, which the application located, and why each assertion was offered, already present, held or rejected. The operator displays this audit outside the selection. A question never constitutes a fact. Count distinct newly offered facts, reference observations, changed existing obligations and additional comparisons separately. Verify through the ordinary preview and the independently authorized fictional lifecycle. Keep consent and verification bound to actual chosen content.

## Offline discovery preparation

`planDiscoveryWindows` takes a complete extraction before qualification. It accounts for every block and UTF-16 range, including repeated locations, empty nodes and large structured blocks. It links neighbouring fragments for later local reconciliation. It does not construct transmission-ready requests. Preserve full parent tables, page coordinates, cross-page headings, restrictions, competing declarations and capture aliases locally. Serialized layout metadata can dwarf the visible text. Count it separately, and check text-poor pages and images before claiming coverage.

A future experiment needs a fixed full automatic arm, separately measured targeted excerpts, independent discovery without semantic filtering or prior answers, and a local union reconciled against retained bytes. Score sealed replies before validation. Register source and condition identities, false assignments, missed restrictions and adverse withdrawals. A single active packet does not provide document-wide staging. Require a complete local index of windows and conflicts, exact deduplication, atomic review invalidation and independent consent before composing across packets. Do not rotate preparations to avoid duplicate protection. Retain the accounting maximum for every uncertain attempt. A lower reservation requires an enforceable input bound and reconciliation with trustworthy final usage. Observed averages alone cannot release funds.

## Scope checks on a proposed system

Keep an unchanged request and record three results when composition also changes. Compare the sealed result to the corrected fully automatic design, then compare the latter to the same design with the additional passage. A corrected composition belongs to the first comparison. Count repeated invocations of the same limit separately from distinct tested values.

A battery is a source in its forward direction. Convert an explicit request to charge to reverse and discharge to forward at proposed use construction, including role operations. Explicit conflicting directions or missing flow leave directional current, thermal and BMS permission unresolved. Keep the logical battery witness and independent bank checks. A discharge range must never contribute evidence to the charging acceptance edge. Preserve installed replay by leaving original requests, legacy omissions and earlier evaluation selectors intact.

A fragmented revision string is comparison evidence. Show each printed fragment with its own location and digest. Resolving a footer still requires its actual layout, product applicability and publisher. An edition on an adjacent manual cannot date an undated product page.
