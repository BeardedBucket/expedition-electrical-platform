# Private owner handoffs

Before returning work to the owner, create a fresh run under
`review-archive/runs/<run>/`. Put exactly `OWNER_REVIEW.md` and
`OWNER_REVIEW.zip` under that run's `handoff/`. Keep build plans, work files
and receipts elsewhere in the run. Use a distinct run even for a blocker,
decision request or recovery of a previous return. Keep previous runs. Apply the delivery-only exception below.

Start the Markdown title with `# INCOMPLETE ` while any milestone obligation
remains open. A handoff records the current scope and resume state. The
[engineering-first directive](ENGINEERING_INPUT_DEVELOPMENT.md) owns the
single acceptance gate. Continue work before returning if there is an authorized
next step.

## Prepare the inspection inputs

The ZIP is the single ChatGPT upload. It includes the identical Markdown,
`REVIEW_DATA.json`, `MANIFEST.json` and current `evidence/` and `continuation/`
payloads. Put the evidence needed to inspect each material claim inside the ZIP.
Use plain inline Markdown links with relative package paths and `#/<pointer>`
for optional JSON destinations. HTTPS links can identify authoritative sources
or hosted results. Archive locations embedded in original receipts are historical
provenance. Give each relied-on receipt a portable locator. Keep full restricted
source publications in the private project archive under its licensing policy.

Use a JSON build plan in the new run. Set `head` and `tree` to the exact current
checkout. List `checkpoints` with the exact `head` and `tree` of each result,
including the current checkout. Use `status` of `INCOMPLETE` or `COMPLETE` and
`markdown` for the project-relative Markdown input. Each `artifacts` row needs
`path` within the ZIP, project-relative `source`, `kind`, and the producing
`head` and `tree`. Use `recovered` for original bytes, `rerun` for a new
execution and `derived` for an inspection projection or newly authored summary.
Record input identity separately when deriving a projection. Use `sha256` to
pin a known input digest. In `sections`, give each row a unique `id`, a package
`path` and its RFC 6901 `pointer`. Use an empty pointer for the whole artifact.
Include at least `results`, `validation`, `holds`, `resume` and `authority`.

Package the actual execution, source and authority receipts required to inspect
the results. State what each later remediation or rerun validates. Record the
remaining evidence and authorized resume steps in `continuation/`, including
exact checkout and draft identity and boundaries on writes or verification.

For each affected milestone, include the evidence required by
[Architecture Regression Prevention](ENGINEERING_INPUT_DEVELOPMENT.md#architecture-regression-prevention)
inside this same ZIP. Link each changed meaning and its owner to the rationale,
dependency changes, minimum evidence by stage, affected and preserved decision
IDs, unfamiliar examples, permanent tests and validation receipts. Explain
inapplicable checks. Flag any missing proof and carry limitations, holds and
specific retests into `continuation/`. Verify these links and inspect the
coverage before reporting completion. A valid archive alone cannot establish
engineering acceptance.

## Build and independently verify

From the consolidated checkout on Windows, use Python 3 and the existing Node
archive directory validator. Use `python3` on macOS or Linux.

```powershell
python -B scripts/owner_review.py build ../review-archive/runs/<run> ../review-archive/runs/<run>/PLAN.json
python -B scripts/owner_review.py verify ../review-archive/runs/<run>/handoff --head <head> --tree <tree>
```

The builder checks the checkout and archive boundary and the trees of the
recorded commits. It retains portable provenance and verifies the staged pair
before creating the final pair. Run the distinct readback command against the
finished pair. It verifies folder membership, byte-identical Markdown, ZIP CRCs,
all manifest sizes and SHA-256s, and each portable evidence path and JSON Pointer.
The manifest inventories all members except itself. The SHA-256 of the whole
ZIP covers the manifest. Capture the verification output outside `handoff/`.

Return clickable links to both files, their containing folder, byte lengths,
SHA-256 values and verification totals. Repair failed validation in a fresh run
before handing work back. If packaging remains blocked, report the exact blocker
and mark the handoff incomplete.

## Blind qualification handoffs

Seal a separate INCOMPLETE freeze handoff before receiving blind inputs.
Use the exact verified signed checkout and completed builds. In the private
run write workflow settings with version `blind-workflow-settings.v1` and
explicit `acquisition`, `review` and `configuration` descriptions. Set
`automatic_model` and `review_model` to null for stages that use no model.
For model-assisted stages, record the provider, exact identifier, parameters
and SHA-256 of the pinned prompt. Keep credentials and expected answers out
of the package.

```powershell
python -B scripts/owner_review.py freeze ../review-archive/runs/<run> ../review-archive/runs/<run>/BLIND_WORKFLOW_SETTINGS.json --products 24 --scenarios 6
```

Use the agreed population counts for the milestone. The command verifies the
signature and clean checkout and records the tree, inventory hashes, toolchain,
builds and workflow settings. If only handoff or documentation tooling
changed after the runtime builds, pass the full signed producing commit as
`--built-head`; the recorder checks for unchanged runtime inputs and stamps
both checkpoints. Include `BLIND_FREEZE.json` as
`evidence/BLIND_FREEZE.json` with `blind_qualification` set to version
`blind-qualification.v1` and stage `awaiting_inputs` in the build plan.

Keep the frozen receipt and evaluation setup fixed after the owner supplies
inputs. A subsequent `first_pass_sealed` handoff points to a
`blind-first-pass.v1` receipt at `blind_qualification.first_pass`. Bind
the original freeze SHA-256, population counts, input manifest and its
SHA-256, and declare `expected_answers_seen` false. Provide four different
ZIP evidence members in `outputs` for `automatic`, `review_effort`,
`isolated_authority`, and `connected_engineering`. Preserve the first-pass
pair before receiving the owner comparison. A `compared` handoff also
points to a `blind-comparison.v1` receipt with the first-pass SHA-256 and
remaining blind hold count. The builder requires that comparison and zero
blind holds for a newly created COMPLETE handoff. The existing single
acceptance gate and independent authority still govern the milestone.
Earlier sealed packages stay independently verifiable.

## Logical design and installation evidence

For affected products include the logical endpoint inventory by capture, first missing premise, decision IDs and continuation tests for logical design, operational engineering, physical installation and fitted verification. Preserve proposed, executed and authority-held counts separately. Show independent mission results across physical and fitted changes.

For a request-led design include the original requests and project-only controls, all permitted positions and publication alternatives, generated role witnesses, auxiliary endpoints, provisional calculations, unbound obligations and the first missing premise per decision. Keep the owner-specified topology distinct from what construction actually materialized. Report apparent or real losses by ID without crediting a removed row.

## Optional interpretation evidence

When affected, include the deterministic freeze, request identities, paired results, rejection reasons, control ablations, exact source locators, scoped decisions and unchanged IDs. Retain permitted responses privately with replay instructions. Distinguish scripted controls, deterministic additions, unanswered scope questions, live provider results, actual human actions, approval and independent verification. Report entitlement and excerpt checks, caps including retries, provider attempts, measured cost per useful result where available, missing measurements and the recommendation. Exclude credentials, protected originals and owner keys. Carry forward the single open gate and every outstanding retest.

## Signed checkpoint and continuation evidence

For each authorized publication include the exact parent, head, tree, signed commit list, local validation, remote signature verification and hosted run link and status. Compare the checkout, index and unpublished delta against the latest verified remote checkpoint. When publication was blocked identify the attempted action and keep the recoverable delta separate. Inspect relevant exact-commit hosted results both at handoff and on resume. Carry each pending or failing run with affected commit, link and next action. Correct failures as work progresses. Continue development during asynchronous CI and do not wait solely for CI before returning a development package. Successful exact-head CI, full integrated validation and owner approval remain required before merge.

Use [the checkpoint record](ENGINEERING_INPUT_DEVELOPMENT.md#development-checkpoint-record) for minimum evidence by stage and for stable decision comparisons. Keep added conditional conclusions, resolved prior unknowns and remaining strict obligations separately auditable.

Include paired document-transfer controls in each affected checkpoint. Report locators, attribution, withheld statements, conflicting notes, reviewed and separately verified scope, and any difference between diagnostic observations and mandatory holds. When an existing result addresses another comparison, include its exact stable ID, authority, adverse point and withdrawal proof. Carry missed or misassigned evidence into continuation instructions.

## Architecture proof continuity

For affected behavior include the [registered proof scope](ENGINEERING_EVIDENCE_DEPENDENCIES.md#required-architecture-proofs),
independent expectations, actual result IDs, evidence and changed, missing
and unchanged decisions. Distinguish inherited coverage, new proof,
deliberate failures, restored executions, adversarial corrections and
outstanding work. Record the full suite verification receipt, measured
overhead, exclusions and first retest for each open obligation. Carry forward
the exact rule and consumer references. Keep the integrated gate open
while proof is missing.

## Visual work in the same two-file return

Include the original fictional publication, page and region bindings, nomination, corrections, human review and independent replay evidence including any stricter person requirement, comparison IDs, adverse controls and native browser captures. Identify renderer, build, geometry, inspection limits and untested authority. Carry the affected and unchanged decisions and remaining retests into continuation. Keep real restricted material private and separate from public fixtures.

## Approval and recovery evidence

Include the human decision and selected scope, the unverified admission receipt and distinct software comparison evidence. Count successful approvals, failed stale attempts, routine human verification actions and stricter policy actions separately. Do not manufacture a person or infer review time. Carry exact affected and unaffected decision IDs, discrepancies, technical holds, recovery receipts, remaining proof and retests into continuation. Identify fictional and historical controls explicitly.

## Complete publication readiness

Include the frozen A through D arms, exact plan and wire digests, attachment readback, absent assets, input comparisons, costs in integer units, stop conditions, historical prefix rehearsal and separate transfer and transition decisions. Keep restricted publication bytes and unredacted request bodies in the private archive. Give portable manifests, byte counts, locators and a reconstruction recipe. Preserve raw replies and failures before scoring. Report exact coverage, semantic counterexamples and unmatched variations. Offline receipts have no live effectiveness or billing credit. A ready experiment can coexist with an incomplete integrated milestone.

## Independent research handoff

For an explicitly authorized local reference preparation include each original as a separate clean reader ZIP inside the private owner ZIP. This narrow local packaging instruction applies only to the selected publications. Keep the two-file outer folder. Check exact member allowlist, neutral identity, instructions, PDF bytes, page count, signed plan and individual request binding. Keep acquisition failures, previous commitments, permissions, sampling, challenge and owner context outside reader ZIPs. Disclose incomplete stages, access limits and next permissions. Never send the full owner archive to a reader. Keep restricted publications private. External transfer requires separate explicit authority.

Include the current version pin, before and after workload, excluded or disputed interpretations, separate sampling and confirmation totals, absence screen, actual rendered export proof and any proposed reader limits. Mark prior packets historical. Only the current explicitly authorized clean packets can be released.

## Automated independent reference studies

For automated studies include the pinned deployment and schedule, original reader packets, disclosure screen, first score strata, same-product continuation proof, scope and cost controls, raw disposition, exception and sample decisions, and a reproducible fictional operator demonstration. Keep simulated and actual activity separate. Record every unperformed stage and outstanding permission. Keep subscription and discovery proposals historical. Exclude session secrets, browser profiles and live journals.

For v7 supply the planning tariff, request/template hashes, per-request and aggregate reservations, input and output assumptions, cache sensitivity, worst-case stop point, remaining included funding and exact external prerequisites. Keep the historical nano comparison distinct. Demonstrate the built host, Windows guard, ordered same-product replay, coverage resolution and adverse stops. Include all affected and independent proof results. Retain private research custody outside Git.

Record the model input maximum independently of context, the proposed count payload and generation hashes, measured versus simulated counts, consent, unknown challenge inputs, and independent conclusions on affordability of the next request, whole-study coverage and inventory completeness. Carry the frozen scorecard v1 and the scheduled Publication-First Product Family Ingestion and Consolidated Review round into continuation.

For resumable work include the per-request exposure and any financial shortfall separately from completion forecasts. Identify observed credit period, settled prefix, retained liabilities, current and previous authority, hard limits, advisory state and next safe operation. Include the shared-pool contention proof, read-only inspection, stage interruption receipts, count and generation attempts and replayed seals. Carry all remaining holds forward without starting readers or replacing the frozen scorecard.

## Delivery lifecycle

At prompt startup identify the last independently verified pair, its readback receipt and every active dependency. Inspect both the build plan and working scripts for dependencies on earlier deliveries. Replace avoidable references with the retained source and its pinned digest. Retain unique records, active dependencies, frozen evidence and at least one verified resumable pair. The owner has superseded blanket retention only for redundant local delivery pairs. Keep earlier runs and their original inputs, plans, receipts, scripts and results. Never touch cloud copies.

Use the following procedure for authorized PR 91 cleanup. In a fresh validated run provide RETAIN.json as a mapping of protected run names to reasons. The named keeper can be the last verified recovery point for a startup sweep of older redundant pairs. Retire that keeper only in a later sweep after independent verification of its standalone successor. The CLI validates the entire keeper again. Review the exact eligible names, source checks and protected list before applying the pinned inventory. No wildcard deletion or deletion of directories is permitted.

```powershell
python -B scripts/owner_delivery.py ../review-archive/runs/<run> --keep <verified-run> --dependencies ../review-archive/runs/<run>/RETAIN.json
python -B scripts/owner_delivery.py ../review-archive/runs/<run> --apply-reviewed-sha256 <inventory-digest>
```

DELIVERIES.json names only earlier verified pairs with independently retained sources. A change to either hash, an extra file, a missing input, uncertain custody or a redirected path must prevent removal. Preserve the exclusive intent before removing the ZIP and then the Markdown. Rerun only with the same reviewed digest to recover an interruption. Keep RETIRED.json and report file counts, removed file bytes and every exception. Do not preserve redundant ZIP copies. Logical byte recovery on disk does not measure filesystem allocation.

### Compact inspection

The v3 MANIFEST.json lists logical path, uncompressed bytes and SHA-256. To read a row, open the member named by `row.get("stored_as", row["path"])` in this same ZIP and verify both length and hash. There is at most one hop. Inspect REVIEW_DATA.json for the original per-path provenance, head, tree, sections and pointers. Root documents, linked destinations, Markdown and the two clean reader packets stay directly readable. The verifier still accepts v2. Keep the conventional layout if shared storage would lose information. Prefer relevant historical controls and exact comparisons over repeated obsolete runs. Carry no prerequisite delivery archives. Verify once more using only the finished bytes and report logical and stored counts, conventional and compact lengths, all aliases, links and recovery checks.

## Scoped inspection

Apply this alongside the delivery lifecycle and compact storage on every return. Retain complete evidence for every new, changed, failed, disputed or otherwise material current claim. Do not shrink validation scope. For established unchanged evidence use fresh comparison receipts only where sufficient. Record exact baseline revision, hash, length, immutable retrieval location, current match, comparison method and dependencies. Reopen the independent origin. Use `recovery.evidence_scope` for exact matches. For structured comparisons retain hashes of original and comparable forms, identify every ignored field and independently compare the remainder. Keep full evidence whenever loss of context could affect inspection. Repetition and byte size alone do not decide inclusion.

Escalate changes and exceptions to full evidence. Missing or mismatched historical bytes block the comparison until independently recovered. Show the missing reference, current evidence and scope of uncertainty. Never silently substitute a similar record. Keep unrelated history and unique records in protected storage. Record protected delivery dependencies, including missing plans, in private recovery metadata. Verify the current pair in isolation without predecessor delivery packages. Never embed a backup repository, recovery key or credential. A handoff is not a disaster recovery point. Follow [private recovery](PRIVATE_RECOVERY.md).

## Operator release evidence

Carry the [interaction register](OPERATOR_READINESS.md), advance explanation, annotated screens in task order, independent usability status and retest plan. Distinguish automation, real human decisions and outstanding comprehension. Document saved authorization, pending stops, liabilities and exact restart conditions without pairing secrets. Include the effective version, estimates versus measured usage, scope changes and replay controls. Do not package failed research fragments as new study inputs.

### Single-operator evidence and continuation

Include the exact build, scenario and redacted record for each consequential action. Track goal, exposure, prediction, first choice, actual effect, saved state, evidence source, confusion, assistance, recovery and retest. Use PASS, PASS WITH OBSERVATION, CORRECTION REQUIRED or UNVERIFIED under the [independent protocol](OPERATOR_READINESS.md#independent-task-protocol). Label server submissions separately from unseen local choices. Preserve the independent close before any assistance. Include the simulated demonstration and actual evidence separately. Leave absent observations unknown. Keep pairing material, user notes containing private information, browser storage and answer keys out. Supply separate after-attempt training, exact observer launch and resume instructions, open human checks and the private review route. ChatGPT reviews independently. Only the owner decides acceptance.

## Reconciliation and exercise continuity

For changes to current evidence include both original and current decision IDs, retained competing locators, dependency scope, unresolved revisions, unchanged ratings, stale selection and restart evidence. Report display, access deadlines, recovery, observer continuity and human practice readiness separately. Keep the participant briefing free of walkthroughs. Automation cannot supply a participant grade. Retain the frozen discovery comparisons and the subsequent family ingestion commitment.

## Interaction evidence at continuation

Carry the [interaction register](OPERATOR_READINESS.md#interaction-reuse), scope of prior acceptance, changed actions, automated receipts, missing human checks and evidence dependencies into continuation. Distinguish technical stops, quality sampling and actual review. Preserve closed sessions, unknown effort and the limits of first submitted action evidence. Never infer live authority from fictional practice.

## One transfer per assignment

This rule applies to all workers, including Cloud, Windows and independent inspection. Supply one self-contained ZIP for each recipient and assignment. Include PR, date, purpose, short revision and a run identifier or digest in the filename. Do not select a previous delivery by download name or timestamp. Bind predecessor evidence to the manifest by hash or supply a verified equivalent. Separate instructions for the current recipient from historical assignments. Check every required relative reference. Keep sensitive working inputs private under the scoped inspection and licensing rules.

For a standard delivery use the verified internal pair unchanged and run the following from the checkout with the expected full head and tree.

```powershell
python -B scripts/owner_review.py deliver $run --label PR91-20270101-Visual --head $head --tree $tree
python -B scripts/owner_review.py read-transfer $transfer --head $head --tree $tree
```

Use the actual assignment number, date and purpose. The exclusive copy lives beside the private handoff directory. Readback in a fresh empty directory reconstructs the matching Markdown from the copied ZIP and requires no original files. Inspect the pair independently as well. Give the recipient the unique attachment link first and one copyable instruction. The private pair links, exact folder, byte counts, SHA-256 values and verification totals remain the local audit receipt. Do not add another public copy for a second destination of the same assignment.

When multiple independent inputs are necessary, package them under distinct directories in a single verified wrapper outside the pair. Include a start note, authoritative work order, exact content identities, internal manifests and path-safe readback instructions. Retain the complete inbound transfer and both levels of evidence in private storage, check hashes, members, scopes and source revisions before execution, then tell the owner when the download can be discarded. Preserve original failures and active dependencies. Retention or removal requires the existing scoped authority. A transfer grants no new execution, spending or disclosure rights.

## Milestone Completion Reporting

Include this concise balance in the Markdown on every ordinary development return. Build owner-review.v3 with a milestone section at `evidence/MILESTONE.json` and empty pointer. Its milestone.v1 record carries the same status, head and tree. Store its referenced register and every proof in the same ZIP. Use the single verified delivery. Keep prior version readback available. See `scripts/milestone_report.py` for projection and validation and `scripts/test_owner_review.py` for a fictional example.

| Section                              | Required evidence                                                                                                                                                                           |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A · Frozen scope                     | Stable ID and title, prior and current state, evidence links, completed or reopened work and remaining acceptance requirement                                                               |
| B · Engineering dependencies         | Unique opening, new, reopened, resolved and remaining actionable causes. For the first register use null for previously unmeasured opening and report the reconstructed baseline explicitly |
| C · Real progress                    | Before and after tables by fixed case, every changed stable ID with inputs, lost or restored outcomes and causes. Report actionable reduction separately                                    |
| D · Defects                          | Corrected, newly discovered and remaining material software defects with impact and evidence                                                                                                |
| E · External inputs                  | Group the minimum manufacturer, human authority, project, installation and inspection evidence by owner                                                                                     |
| F · Scope control                    | Map each material finding to a frozen ID. Record backlog and change authority                                                                                                               |
| G · Critical path                    | Name the limiting dependency, smallest closure proof and shortest route to the existing owner decision                                                                                      |
| H · Financial and operational status | Actual execution, measured expense, simulations, permission, liabilities, outstanding human activity and live work                                                                          |

A case and decision ID identify one result. List dependencies once with the complete reverse set of affected decisions, including shared causes and independent obligations. Count actionable baseline plus new plus reopened less resolved. Exclude intentional controls from work totals. The verifier rebuilds case counts, joins the links both ways, checks arithmetic, IDs, status and evidence pointers. Reconcile the previous report at resume. For PR #91 use the [twelve frozen obligations](ENGINEERING_MILESTONE_ROADMAP.md#frozen-pr-91-register). Keep 335 decisions in five case groups. Do not substitute regression counts or a percentage for progress. No report can approve the milestone.
