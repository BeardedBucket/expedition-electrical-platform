# Agent Guide

## Project context

This repository is an engineering configurator for mobile and off-grid electrical systems. Read `PROJECT_CHARTER.md` and `docs/ARCHITECTURE.md` before changing architecture or engineering behavior. Consult `docs/RATING_AND_ADVISORY_POLICY.md` and `docs/LICENSE_POLICY.md` when work touches their subjects. Keep the platform voltage agnostic and manufacturer neutral: a reference build, product, vehicle, or builder must not become a general default. Preserve the boundary between the deterministic engineering core, product data, advisories, builder overlays, and UI presentation.

## Repository workflow

Work in the provided branch and worktree. Do not autonomously create or switch branches. Do not stage, commit, push, merge, create a pull request, or change repository permissions unless the user explicitly requests that action. Preserve pre-existing local and untracked files unless the task explicitly authorizes modifying them. Keep changes within the requested scope and inspect the diff before handing off.

On Windows PowerShell, invoke npm as `npm.cmd`. Run npm validation commands sequentially, never concurrently. Use focused validation for the code, rules, or data changed. For full, release, or pull-request validation, follow `CONTRIBUTING.md` and the repository scripts rather than maintaining a command list here. Do not run broad write-mode formatters across unrelated files.

## Protect workstation responsiveness

Treat the owner's computer as a shared, interactive workstation. Before each resource-intensive build, test suite, browser run or document batch, check available physical memory, system commit headroom, CPU and disk pressure, and any workers left from previous runs. Leave capacity for the operating system and the owner's applications. If headroom is uncertain, defer heavy work and use lightweight checks. Record the baseline and any limits chosen for the run.

Run one heavy workload at a time, including across shells and background processes. Start with the smallest useful scope and bound internal parallelism. During a supervised operator exercise, keep only the necessary exercise services and lightweight observation running. Defer builds, automated browser runs and unrelated intensive work until the exercise is at rest.

Monitor resource trends and responsiveness during long runs and between batches. On severe memory pressure, sustained paging, unexplained stalls or reported loss of responsiveness, stop launching work immediately. Pause or safely cancel agent-owned intensive jobs, preserve receipts and check for surviving children. Never terminate unrelated applications or discard saved work. Do not stack retries or extend timeouts to push through resource pressure.

Alert the owner, record symptoms and measurements separately from suspected causes, and confirm responsiveness and headroom have recovered before resuming at reduced load. Verify that previous workers have exited or are accounted for. Keep interrupted checks open until rerun successfully. A forced restart alone does not establish the cause of a freeze.

## Standing development and acceptance instructions

Apply [Architecture Regression Prevention](docs/ENGINEERING_INPUT_DEVELOPMENT.md#architecture-regression-prevention) before changing engineering behavior. Record the owning rule, decision IDs, families, definitions, consumers and minimum evidence at each affected stage. Reproduce defects, retain permanent tests and check that ordinary validation discovers them. Carry affected and unchanged decisions, open proof and retests into each checkpoint and continuation. Include the evidence in the existing owner handoff.

Accepted requirements and intended capabilities govern the architecture. Existing implementation, prior tests and prior acceptance provide evidence about an implementation. Correct, consolidate, replace or remove it when a demonstrated deficiency warrants the change. Prefer coherent generic mechanisms over accumulating adapters, special cases and competing implementations. Preserve historical evidence, authority decisions and exact reproducibility through the recorded contracts and replay inputs.

An authorized milestone includes investigation, implementation, integration testing and correction within its scope. Plan ingestion, schema, review, product selection, system construction and engineering validation as one milestone. Continue independently through correctable findings. Use signed checkpoints as internal development records when authorized. Request one owner review after the integrated requirements are demonstrated with zero remaining holds. A schema, extraction, isolated predicate, regression run or checkpoint alone does not establish completion.

Blind product qualification is part of the single milestone acceptance gate. Finish independently achievable work and seal the signed checkout, builds, data, rules, schemas, extraction, mapping, prompts, models and configuration before the owner reveals independently selected inputs. Do not select, look up or request the blind identities before the freeze. Keep expected answers private through the first-pass seal. Separate automatic output, ordinary review effort, isolated admission and verification, and connected outcomes. Keep the frozen implementation during evaluation. Move exposed cases to regression, retain first-pass failures, correct generically and use fresh unseen inputs after a new freeze. Scale future blind coverage to the milestone scope. Follow the [blind qualification protocol](docs/ENGINEERING_INPUT_DEVELOPMENT.md#blind-product-qualification).

The sole possible exception at owner review is a demonstrated dependency requiring development in another system. Complete independent work first. Identify the system, missing capability, affected decisions, proof, downstream work and retest, and obtain the owner's decision on the exception. Missing source evidence, missing project inputs, pending review decisions and failing tests remain open work. When an actual constraint prevents further progress, report incomplete status with the evidence and remaining work. Development authorization leaves integration or merge, real canonical approval or amendment, real engineering verification, protection-policy activation, installation safety and new milestones under their established owner-controlled authority. Follow the [engineering-first development directive](docs/ENGINEERING_INPUT_DEVELOPMENT.md) and the [integrated milestone roadmap](docs/ENGINEERING_MILESTONE_ROADMAP.md).

## Validated development checkpoints

When publication is authorized, publish coherent locally validated signed checkpoints throughout development. Follow the signing and branch rules below. Run hosted CI asynchronously and continue independent work. At handoff and resume inspect CI for the exact commits, recording the links, pending or failed jobs and required actions. Correct failures during development. Do not hold a development handoff solely for hosted CI or accumulate unpublished work to avoid CI latency. Final acceptance requires integrated validation and successful exact-head CI. Merge still requires explicit owner approval.

Start with the smallest supported contribution to the requested design. Identify which conclusion would be unsound without each prerequisite and require it at that decision only. Keep scoped review, preliminary function evidence, logical construction, operation, physical installation and fitted verification separate. Use the decision stages and checkpoint record in the [development directive](docs/ENGINEERING_INPUT_DEVELOPMENT.md).

## Commit signing in the consolidated Windows checkout

When an assignment authorizes committing, run the private project signing preflight before the first development commit. From the checkout, use `pwsh -File ../review-archive/runs/git-signing-automatic-availability-pr87/Assert-EepCommitSigning.ps1 -Phase BeforeCommit` in the native Windows Codex shell. The preflight confirms effective repository-local SSH signing, the Windows agent, the registered key fingerprint and disposable signing with local verification. It can start the existing `ssh-agent` service when permitted.

Keep signing enabled on authorized development commits. Before publication, freeze the outgoing commit IDs and exact head. Run the preflight with `-Phase BeforePublication -Commit` and every full outgoing commit ID. Publish that verified head. Afterward, run `-Phase AfterPublication -Commit` for the same IDs to confirm GitHub reports each signature as verified and valid.

Stop publication if configuration, agent access, the signing key or local verification fails. Stop further publication if GitHub verification is missing or unsuccessful. Report the specific failing prerequisite or commit and keep credentials in the owner's existing secure workflow. A signing failure grants no authority for an unsigned fallback, branch-protection bypass or history rewrite.

An assignment can explicitly authorize ordinary fast-forward feature publication using the account's existing role-based permission. GitHub may report its automatic use of that permission. Keep signature verification, linear history, exact-head validation and owner integration approval in force. Stop on an actual rejection or unmet requirement. Changes to repository settings, alternative branch workarounds and integration require their own authorization.

## Consolidated project storage

Use the sole checkout in the `repository` child of the consolidated project root.
Keep all intentionally retained project files inside that root. Put private
ingestion, engineering, inspection, preservation, and handoff deliverables
under the existing `review-archive/runs` tree outside Git. Use a distinct run
directory and record input provenance, byte lengths, and SHA-256 digests. Keep
local absolute paths in private configuration or run receipts. Application caches
and automatic UI copies are outside the project archive. Link the authoritative
project copies in handoffs and identify the containing folder, exact filenames,
sizes, and hashes for each portable inspection package.

Every return of work to the owner, including incomplete work, blockers,
decision requests and final reviews, requires a fresh private
`review-archive/runs/<run>/handoff/` containing exactly `OWNER_REVIEW.md` and
`OWNER_REVIEW.zip`. Keep work files outside that folder. Apply the
[handoff guide](docs/OWNER_HANDOFF.md), reopen and verify the pair independently,
and include both links, folder, sizes, SHA-256 digests and readback totals in the
return. Keep the single milestone acceptance gate. Package when returning work
and continue through correctable findings without pausing for checkpoints.

Validate the physical checkout and archive relationship before writing private
reports. Reject escaping paths and redirected output directories. Use exclusive
writes for immutable artifacts. Preserve original evidence and keep prior work in separate
runs. Test fixtures may use temporary data that the test disposes of. See
`docs/ARCHITECTURE.md` for the archive boundary and path validation.

## Engineering and product facts

Keep engineering functions deterministic and separate from UI presentation. The same inputs with the same rule and data versions must produce the same results. Use explicit units, assumptions, and conversions; make calculations reproducible and explainable. Declare relevant electrical and physical assumptions at their boundaries. Put standards-derived values in versioned, source-attributed data rather than burying them in code. Add tests for calculation and engineering-rule boundaries, including positive and negative cases.

Treat serviceability and installation constraints, including access, ventilation, disconnect placement, and cable routing, as engineering inputs where applicable. Keep rules human-readable and versioned, with their source or project rationale available for review. Expose the assumptions and evidence behind an output so a reviewer can reproduce the decision and identify where a human judgment is still required.

Never fabricate manufacturer specifications, standards values, evidence, safety findings, or missing data. Unless a governing contract explicitly defines otherwise, absent or missing data means unknown, unmodeled, or not asserted; do not silently convert it to false, zero, empty, unsupported, nonexistent, or incompatible. Keep manufacturer or source facts distinguishable from derived and calculated values. Preserve source locators and provenance for factual product data. Prefer official sources for components, and keep machine- or AI-extracted claims as provisional, unverified evidence until the applicable review process establishes their reviewed status. An extracted claim is a reviewable proposal, not a verified fact.

Engineering compatibility and safety constraints precede builder inventory, vendor, commercial, and preference filtering. Those later filters can narrow eligible choices but cannot make an unsafe or incompatible product eligible. Preserve a clear explanation of recommendations, warnings, and unresolved fit. Keep advisories distinct from ratings and recommendation scores; an active advisory must remain visible, and required human review cannot be replaced by an automated confidence or ranking result.

## Implementation documentation

Follow [the engineering-first development directive](docs/ENGINEERING_INPUT_DEVELOPMENT.md). Start with the intended engineering decisions and accepted capabilities. Reconcile them with the actual production consumers, then establish generic inputs and their ordinary production connection. Existing decision counts and schemas are audit baselines. Record any omissions in the established scope, and keep manufacturer coverage, ingestion effectiveness and engineering execution measurements separate.

For whole-product or category reconciliation, retain applicable official publications and establish exact model, order-code, edition and revision. Give material descriptive, advisory, historical, conflicting and unresolved claims a disposition, including information without a current consumer. Include the discovery and interpretation required by the agreed engineering decisions in the integrated milestone. Review proposals alongside richer canonical content and identify any proposed amendment explicitly. An authorized human approves the exact scope once. Guard the write separately. Software independently verifies content after admission. Retain stricter independent-person policies.

For new and corrected contracts, account for canonical representation, source semantics, generic interpretation or guarded source-grounded composition, ordinary admission, exact authority and production binding together. Preserve material conditions and historical replay. Exercise the ordinary publication-to-consumer lifecycle in the milestone using manufacturer-neutral fictional publications where appropriate. Synthetic direct fixtures remain useful as independent engineering comparisons. Keep project premises, installed observations, engineering calculations, policy and manufacturer assertions independently owned. Use the guarded authored route when a publication format still requires an adapter.

Qualify progressively for the exact requested role, direction, port and operating point. Keep reviewed product facts and the narrow decisions they can execute visible while unrelated or downstream obligations remain held. Preserve mandatory decision identities and their precise missing premises on withdrawal. Before requiring a check, establish its obligation from the intended operation or an explicit project requirement. Distinguish design assumptions and proposed settings from installed observations. A scoped result does not satisfy the integrated acceptance gate.

Document non-obvious engineering and implementation decisions close enough to the implementation that a future maintainer can recover the reason without reconstructing repository history. Prefer clear names, types, and functions first; use comments for context the code cannot communicate cleanly. Comments should explain why behavior exists, the invariant being protected, the assumptions relied on, the failure or safety concern being controlled, and why an approach was selected over an obvious alternative. Avoid comments that merely restate straightforward code.

Require rationale for important non-obvious constants, including byte limits, timeouts, retry limits, attempt budgets, page/item/text/table limits, voltage/current/power thresholds, tolerances, safety margins, scoring/ranking thresholds where used, and concurrency/resource bounds. Where applicable, document exact units and scope; whether the value is a safety boundary, performance bound, protocol or manufacturer requirement, empirical operating choice, or conservative default; its evidence/source/rationale and supporting assumptions; and what future change would justify reconsidering it. If another layer uses the same value, explain whether the values are independently owned or intentionally coupled. Never invent a rationale: identify unknown rationale honestly, and say when a deliberately conservative choice lacks stronger evidence.

Document ownership and sequencing when correctness depends on them, including cleanup/finally ownership, abort/cancellation behavior, ordering requirements, stale/replay guards, atomicity, failure isolation, deterministic ordering, resource and source/evidence ownership, intentional copies or transfers, and async race handling.

Explain architectural boundaries where similar concepts are intentionally distinct: transport limits versus parser input limits; endpoint existence versus protocol compatibility; source evidence versus engineering interpretation; missing data versus false/zero/unsupported; and capture success versus extraction, qualification, or semantic mapping success. Do not rely on maintainers inferring these distinctions.

When behavior or a constant is based on manufacturer documentation, a standard, measured production evidence, an external-library constraint, or repository history, record enough context to identify that basis without reproducing excessive source material. Put longer rationale in the appropriate architecture or domain documentation and add a short nearby code comment or reference where needed. When implementation changes invalidate assumptions or rationale, update the comments and documentation in the same change and remove stale explanations; do not retain historically true but currently false comments.

Implementation handoffs must mention documentation/comment work when a slice introduces or changes non-obvious limits, defaults, safety rules, failure semantics, ownership, or architectural assumptions. Review must flag unexplained magic numbers, missing rationale, misleading or stale comments, and complex safety behavior that requires repository archaeology to understand.

Before v1/stabilization, perform a repository-wide documentation/comment audit
of pre-existing code so older non-obvious limits, assumptions, safety boundaries,
ownership rules, and architectural decisions are brought to this standard.
Keep that audit behavior-preserving unless implementation changes are separately
scoped and reviewed.

## Third-party material

Respect `docs/LICENSE_POLICY.md`. Link third-party CAD, drawings, datasheets, and other restricted assets rather than copying them into the repository unless redistribution rights are documented. Record the required source and license metadata for any permitted import. Do not reproduce copyrighted standards material without confirming its allowed use.

## Product evidence and scoped execution

Use the [engineering evidence dependencies](docs/ENGINEERING_EVIDENCE_DEPENDENCIES.md)
when adding a source meaning or engineering gate. Preserve observations before
deciding whether they have a supported consumer. Keep attribution, edition,
applicability, logical roles, physical groups and fitted state independent.
Prefer a shared production interpretation over another parser in review or
projection. Exercise equivalent representations, competing evidence and one
withdrawal per independently supported member. Preserve exact content hashes
and explicit historical selectors. Run authority-dependent tests on isolated
fictional data unless the owner expressly authorizes the real action.

## Logical design and installation evidence

Count logical design, operational engineering, physical installation and fitted verification separately. Require a physical premise only when it can change the specific decision. Carry the four stages into acceptance evidence and continuation.

## Optional interpretation

Apply [the optional interpretation boundary](docs/ARCHITECTURE.md#optional-interpretation) to any assisted ingestion. Preserve provider-free design, deterministic fallback, exact evidence, independent human authority and private paired replay. Default to disabled. Require a named consumer, approved project, permitted excerpts and a hard inclusive credit reservation before any external attempt. A missing prerequisite means zero calls. Never send an archive, expected answers, credentials or previous results.

Keep provider credentials inside the [backend worker](docs/HYBRID_INGESTION.md). Check only file availability unless explicitly authorized for a live execution. Never print, copy, inspect or archive a credential. Do not change host authentication or execution policy. Test with offline providers and isolated accounting. A configured key, available credit or passing test grants no permission to send an excerpt.

Require independent passage evidence for new interpretations. Measure recovery against the complete unsuppressed ordinary preparation. Prove deterministic reopening, withdrawal, restoration and unchanged decisions through the [passage replay protocol](docs/HYBRID_INGESTION.md#passage-replay-and-separate-decisions). A comparison disposition for exact bytes cannot supply a missing release, publisher or engineering authority.

For every new publication reader prove transfer from bytes with independently
authored layouts and identifiers. Vary one presentational or administrative
detail at a time. Compare exact statement owners, locators, holds and dependent
decisions through the ordinary operator before and after admission. Require
positive scope evidence for a section break. Preserve unrelated facts on
withdrawal and account for any change in the evidence retained after review.

For every behavior changed in this and subsequent milestones, update the
[required architecture proofs](docs/ENGINEERING_EVIDENCE_DEPENDENCIES.md#required-architecture-proofs).
Use independent fixture expectations and actual consumer evidence in the
ordinary test. Verify failure on missing or incorrect proof and restoration
on the unfiltered run. Carry uncovered obligations through continuation.

## Visual source evidence

Maintain an ordinary human path from a retained publication to an independently verified engineering fact even when text extraction cannot reproduce the reading. Treat pixels, location, source authority, technical interpretation, applicability and installation as separate claims. Keep the complete original, all revisions and corrections. Require an attributable inspection and distinct content-bound verification. No coordinate, transcription, confidence or model result establishes authority. Follow the visual controls in the architecture, review guide and dependency register.

## Single human review and automated content-bound verification

Apply this standing owner directive to new admissions. An authorized person inspects the original evidence, corrects, rejects or holds individual findings and explicitly approves only the selected scope once. Never automate that judgment. Keep admission separately authorized and auditable. Software must reopen the durable job and record and independently reconcile the approved scope, source, meaning, restrictions, exclusions, conditions and consumer interpretation. Refuse omissions and additions even with consistent storage hashes. Never invent a verifier identity. Preserve stricter independent-person policy and historical authority.

Keep technical recovery idempotent under unchanged consent. Identify differences and send only changed or disputed judgments back for review. Reproduce the automatic and stricter paths, failure recovery, withdrawal, restoration and unaffected decisions in the built operator using fictional evidence. Carry these receipts in the two-file handoff. This directive supersedes older routine second-person instructions. It grants no real approval, activation, write or verification authority.

## Complete publication comparisons

Keep the ordinary reader independent and provider-free. Branch optional discovery at retained original bytes. Never send nomination lists, expected outcomes, scoring material or prior responses. Bind every request and asset, freeze the four comparison arms and protect the separate assessment. Keep source findings visible even when engineering cannot consume them. Before attributing a difference, compare the full frozen project, operating inputs, topology and ordered equipment. Stop attribution on any mismatch. Label intentional variations explicitly. Include the matched retest and independent semantic witnesses in the same owner handoff.

Follow the [complete publication contract](docs/HYBRID_INGESTION.md#complete-publication-execution). Require distinct historical transition and exact execution decisions, included-only funding and a bound price and scope. Preserve original failures. No automatic grant, retry, spending limit change, product approval or blind credit.

## Independent reference research

When preparing comparison inventories follow [independent reference preparation](docs/REFERENCE_PREPARATION.md). Keep QA outside ingestion, product authority and engineering. Freeze the sampling plan and scoring before first reads. Use only clean original publications and neutral instructions in isolated contexts. Seal first reads independently before challenge and adjudication. A conversation exposed to results cannot serve as a reader. Never infer reader independence from matching hashes, or customer approval from AI agreement.

Preserve human-confirmed, independently corroborated, unavailable and unresolved strata, original disagreements, per-reader cost and actual inspection effort. Retain prior grants as history. Changed reference or scoring content requires a fresh commitment and explicit authorization. Research packets stay private, and their existence grants no transmission or execution rights.

Use one versioned research assertion identity throughout reconciliation and scoring. Preserve raw evidence, technical distinctions and competing readings. Sample only routine corroborated evidence under the pinned risk rules. Resolve exceptions explicitly. Screen complete page coverage and explained absences before disclosure. Re-pin any changed preparation in a fresh private run and reject prior authority.

## Automated independent reference studies

Automated Independent Reference Study Orchestration is permanent. Preserve the optional Ingestion Admin workflow of one bounded authorization, consolidated review and explicit research acceptance. Require all original first seals and a clean visual coverage screen before any disclosure. Carry content-bound B history, financial reconciliation, ownership and denominator proofs into checkpoints. Uncertainty about custody, permission or financial exposure stops disclosure or expenditure. Preserve historical grants without reusing them.

Under [v11](docs/REFERENCE_PREPARATION.md) run eligible AI work unattended within the authorized funding and time limits. Keep monitoring optional. Separate task progress, local connectivity and usage. Verify all independent seals, source integrity and page accounting before disclosure. Carry bounded negative readings, unresolved interpretations and conflicting findings into the ordinary review after processing. Do not require a person to keep the grant alive or adjudicate a reported gap mid-run. A spending deadline limits new AI requests. It does not expire saved judgments or impose a deadline on local review. Never infer a human decision or renew spending on reconnection.

For v7 reference research require the [separate offline research contract](docs/REFERENCE_PREPARATION.md). Never inherit a pilot or discovery grant, model or balance. Prove ordered reasoning replay, matched publication, complete coverage, scoped page exceptions, unique applicability, charge rounding and safe refusal before any successor request. Keep the single milestone gate open.

Publication-First Product Family Ingestion and Consolidated Review is a permanent architecture requirement. Implement it in the next development round immediately after independent discovery is sealed and scored. Preserve frozen scorecard v1, current inputs and comparison arms until then. Treat count-only consent as separate from generation, and preserve independent input, output and context guards.

## Incremental financial admission and continuation

Use the [shared spending contract](docs/ARCHITECTURE.md#incremental-admission-and-resumable-work) for independent reference research, discovery, targeted assistance, AI-assisted ingestion, product families and future bulk catalog work. Whole-work forecasts are advisory by default. Admit the next defensible maximum before disclosure and recheck it atomically at reservation and dispatch. Keep independent hard limits, actual eligible credit periods, scope, approvals and financial liabilities distinct. Persist pauses and recover saved work before any new attempt. Never retry an uncertain operation or treat renewed funds as renewed permission. Current research remains offline with zero live authority.

## Delivery and financial evidence

At the start of every development prompt identify the latest independently verified handoff, its working inputs, protected records and active delivery dependencies. Follow the [delivery lifecycle](docs/OWNER_HANDOFF.md#delivery-lifecycle). Owner authorization to retire redundant delivery pairs applies only to the two named, verified files in an eligible local handoff. Keep run roots, original evidence and a recoverable anchor. Never depend on an older owner ZIP to inspect the current one.

Distinguish provider enforcement, explicitly accepted provider-counted risk and strict fallback in all assisted ingestion and research. Preserve strict terms unless the owner expressly accepts the exact counted scope and count disclosures. Treat a count as an observation. Record full usage and suspend discrepancies. Measure the advisory on run commitments, including active holds once. Keep current authority at zero.

## Private evidence recovery and scoped returns

Follow [private evidence recovery](docs/PRIVATE_RECOVERY.md) before relying on a research, authority or spending history. Preserve consistent linked recovery points, independent history, disconnected protection and verified inactive restores. Report protection status separately from development. Never restore permission from an older copy. Follow [scoped inspection](docs/OWNER_HANDOFF.md#scoped-inspection) on every return. Keep backup storage and secrets outside owner deliveries.

## Current development priorities

Private Evidence Backup, Disaster Recovery and Restoration Verification remains permanent and runs separately. Backup provider choice, deployment, authentication and further recovery exercises do not gate application development or reference execution. Preserve existing protected records, provider independence, encryption, disconnected recovery and future Backblaze B2 migration. For the initial approach, prefer a once-daily incremental export of small stable files or encrypted packages into a dedicated folder synchronized by the existing OneDrive desktop application. Keep active stores out of sync. Defer advanced deduplication, additional account isolation, Azure registration and Graph integration. Implementation and activation require separate direction.

Follow [Windows research execution](docs/REFERENCE_PREPARATION.md#explicit-windows-execution). Keep default and intercepted runs incapable of provider access. Require an explicit signed implementation check, exact scoped owner authorization, protected account, independent funding evidence and blocked paid overflow. Exercise the native worker and ordinary built browser on isolated fictional documents and intercepted replies. Preserve every grant and liability across interruptions. No research rights follow from test results.

## Permanent operator release discipline

Apply [operator readiness](docs/OPERATOR_READINESS.md) project-wide before first live use and after material changes. Include read-only, local, administrative, configuration, authentication, error, monitoring and recovery paths. Inventory trigger, display, choices, effects, funding, disclosure, authority, unattended behavior, justified time bounds and recovery. Explain each route to the owner in advance. Verify the built workflow offline, record independent task-based human evidence separately and keep unproven paths offline. Reuse unchanged evidence. One authenticated exact decision suffices across reconnection. No chat inference, self-authorization or routine duplicate consent.

Use reference v8 only for isolated development until cleared. Keep previous research and its liabilities immutable. A stopped, expired or incomplete attempt never supplies a reader or new authority.

## AI interpretation and deterministic construction

Follow [AI interpretation and discovery with deterministic record construction](docs/OBSERVATION_CONSTRUCTION.md) across every assisted path. Ask readers for contextual observations and discovery. Construct reliable metadata, citations, expansions, deduplication and projections in deterministic code. Keep originals, explicit uncertainty, unrestricted concepts and conflicts. A partial response never establishes coverage. Audit operator behavior inside existing pages as well as new routes. Require the independent operator exercise before first use or after a material change. Keep rehearsal evidence distinct from release and expenditure authority.

## Self-explanatory review and single-operator acceptance

Use the [contextual help pattern](docs/OPERATOR_READINESS.md#contextual-help) for new and revised tooltips across the platform. Place a small circled question mark next to the relevant label or locked value. Show a compact, anchored explanation on hover, keyboard focus, click or tap. Help must leave choices, text, drafts and permissions untouched. Keep essential warnings and consequences visible without opening help.

Apply [operator readiness](docs/OPERATOR_READINESS.md) to product and research review. Present exact part, variant, proposed interpretation, value, units, direction, conditions, dependencies and consequences beside the legible, highlighted original with context, alternatives and full-page access. Support Confirm, Correct, Reject and Unable to determine. Require a structured reason for Reject and Unable to determine on new research findings. Further explanation is optional. Keep optional clarification separate. Record reasons on the selected evidence revision for later analysis without sharing them automatically or granting any authority. Preserve extraction, history, other statements and saved work. Fail closed on unavailable, substituted or stale evidence. Keep accounting, exports, implementation fields and console tasks outside volunteer review. Never turn a research disposition into product authority.

One owner operates the browser and makes every judgment. Codex prepares isolated practice, controls intercepted events separately and observes without coaching. ChatGPT independently reviews the private results and the owner decides acceptance. Use a neutral briefing, fresh equivalent examples, one goal at a time, predictions before consequential actions and unassisted closure before help. Keep pairing private. Preserve redacted per-action evidence, self-report and uncertainty. Explain every affected intervention after independent trials and verify it before live use. Reuse unchanged evidence. No countdown, surprise launch, extra account or routine second human. Preserve stricter configured policy, single scoped product approval and automatic content-bound verification.

## Reconcile before selecting evidence

Use the [current publication evidence contract](docs/ARCHITECTURE.md#current-publication-evidence) before selection, consent, admission, verification and current engineering use. Keep the expected publication inventory, mandatory dependencies, omissions, restrictions and competing observations independent of the selected subset and optional readers. Reload related product evidence at each current boundary, including after restart or when opening a saved component. Preserve the original snapshot for historical replay. Require adverse and unaffected installed decisions in the same proof.

Before guided exercises follow [operator readiness](docs/OPERATOR_READINESS.md). Separate fictional exercise validity from access windows. Bind a grade to the actual unassisted attempt and preserve uncertainty. Keep automated rehearsal, independent human observation and release distinct.

## Risk-Based Acceptance, Reusable Interaction Verification and Resource Efficiency

Apply the [operator contract](docs/OPERATOR_READINESS.md#interaction-reuse) before changing any intervention. Inspect changed surfaces and classify changes to decisions, interaction, consequences, recovery and authority. Reuse accepted unchanged interactions after automated regression. Require targeted human assessment of new, materially changed or consequential unverified choices before live use. Preserve prior sessions without regrading. Never require repeated narration, run concurrent heavy workloads or turn setup, incidents and waiting into review effort.

Enforce Related Evidence Consistency and Meaningful Evidence Review and Automated Empty-Region Disposition as defined in [the architecture](docs/ARCHITECTURE.md#review-integrity). Explain restrictions before input and offer only edits that survive validation. Preserve the outlined circular help control, neutral compact popover and contrast between publication and background. No help action may select or submit a decision.

## Visual evidence integrity and unified reconciliation

Apply the [rendered support contract](docs/ARCHITECTURE.md#rendered-support-and-shared-premises) at discovery, scoped review, admission, reopening, verification and current use. Preserve the original bytes, competing readings and decisions. Separate a source observation, a supported interpretation, a live authority and an executed decision. Test content hidden by drawing operations, displaced headers, blank and unavailable cells, remote exceptions and local and shared disputes in both orders. Keep technical recovery with software. Never assign a volunteer a verified blank, silently credit uncertain text or turn a restriction into an approved replacement rating.

Use the [offline benchmark](docs/BENCHMARK.md) for exposed rehearsal. Freeze requests and scoring separately, seal responses before evaluation, preserve unmeasured quantities and protect the independent research and blind arms. No model ranking or spending permission follows from a simulation.

Every worker must [deliver one transfer](docs/OWNER_HANDOFF.md#one-transfer-per-assignment) for each recipient and assignment. Verify and retain incoming dependencies inside the private project archive. Keep the two-file private handoff and confirm a uniquely named standalone transfer from an empty location. Never require the owner to archive, rename or match predecessor downloads.

## Observation boundaries and visual dependencies

Use [source observations](docs/ARCHITECTURE.md#source-observations) for every optional reader, challenge, discovery, nomination and benchmark change. Keep the versioned definition, generated instructions and strict forms, examples, vocabulary, validator and scoring mappings together. Inspect the serialized wire body in tests. Keep targets, reference materials and repository instructions out of candidate input. Treat every publication and prior observation as untrusted evidence. Preserve novel or unsupported findings outside technical use.

Require the original, exact model, operating point and every applicable supporting premise. Check remote instructions on the original sheet and contradictions outside the chosen crop. Shared evidence is valid only for the meanings it proves. Preserve exact historical receipts and recheck current use independently. Compare literal, technical, citation, coverage and ordinary engineering outcomes separately. Add equivalent, adverse, withheld, duplicate and restoration proofs before changing a contract or its scoring. A matching benchmark response gives no authority.

## Language-Independent Engineering Representation

Accept original evidence in any language. Preserve original script, notation, language when known, document identity, location, scope and limitations. Keep machine identities, en-US technical meaning and localized display separate. Unit systems, standards and jurisdiction remain independent. Follow the [interpretation boundary](docs/ARCHITECTURE.md#language-independent-engineering-representation). A translation or reader agreement cannot establish authority. Account for material surrounding statements before crediting a positive extract. Keep unfamiliar or ambiguous content reviewable with its original.

## Milestone Completion Reporting

Use the [owner-frozen PR 91 register](docs/ENGINEERING_MILESTONE_ROADMAP.md#frozen-pr-91-register). Only the owner can add, remove or materially change scope. Link each material finding to an existing obligation and record discretionary work in the backlog. Preserve the closed participant record. Continue independently through material corrections. Keep one acceptance decision and separate explicit merge authority.

Every checkpoint, continuation and ordinary handoff must carry the [milestone balance](docs/OWNER_HANDOFF.md#milestone-completion-reporting). Recompute distinct causes, links and fixed decisions from evidence. Reopen failed validation. Give the shortest remaining path and state permission independently of simulated cost. Enforce report integrity in the existing single transfer.
