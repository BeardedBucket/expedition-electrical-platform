# Contributing

## General workflow

1. Open an issue describing the data, rule, advisory, code, or CAD change.
2. Work on a branch.
3. Add or update tests where the change affects engineering behavior.
4. Include provenance for factual product data.
5. Do not add third-party CAD/drawings unless redistribution permission is documented.
6. Submit a pull request and identify which files contain human-verified engineering changes.

## Local pre-PR validation

Run the complete validation sequence before opening a pull request. In Windows PowerShell:

```powershell
npm.cmd run lint
npm.cmd run format:check
npm.cmd run validate:data
python -B -m unittest discover -s scripts -p test_owner_review.py
npm.cmd run build
npm.cmd run build:embed
npm.cmd test -- --run
```

On macOS or Linux, use `npm` and `python3` in the equivalent commands.
Build commands generate local output under ignored `dist/` directories; do not commit that output.

Integrated milestone acceptance also requires the evidence defined by the
[engineering-first development directive](docs/ENGINEERING_INPUT_DEVELOPMENT.md).
Use the original requirements and actual production entry points to validate
the requested functionality. When available, trace retained real evidence
through current preparation and into executed decisions. Continue through
correctable in-scope findings. Sign authorized checkpoints for development.
The [integrated roadmap](docs/ENGINEERING_MILESTONE_ROADMAP.md) governs the
single owner review after the milestone meets its completion requirements.
Every owner handoff also follows the private package and independent readback
instructions in the [handoff guide](docs/OWNER_HANDOFF.md).

Before the owner supplies blind products or scenarios, finish the independent
contributor checks and freeze the exact signed head, source and builds using
the [blind qualification protocol](docs/ENGINEERING_INPUT_DEVELOPMENT.md#blind-product-qualification).
Run the frozen ordinary workflow with unchanged implementation. Seal the
first-pass outputs before comparing against the owner's expected answers.
Preserve the exposed cases as regressions. Any generic correction needs a
new freeze and fresh unseen coverage for its blind proof.

## Engineering-rule changes

A rule PR should include:

- purpose
- assumptions
- units
- source or project rationale
- boundary cases
- at least one positive and negative test
- reviewer sign-off

## Product advisories

Use `data/templates/advisory.yaml`. Do not elevate a product concern based on a single unsourced forum post.

## Regression evidence for product and engineering changes

Follow [Architecture Regression Prevention](docs/ENGINEERING_INPUT_DEVELOPMENT.md#architecture-regression-prevention)
before implementation and during review. Map the intended decision, owning
rule and affected IDs to each applicable permanent test. Reproduce a defect
before correcting it. Set expected results for new behavior from requirements.
Explain exclusions and report outstanding proof in the pull request and
verified handoff.

Check [Vitest discovery](vitest.config.ts) and the [CI workflow](.github/workflows/ci.yml).
The normal suite discovers `packages/**/*.test.ts`, `apps/**/*.test.ts` and
`apps/**/*.test.tsx`. CI also runs the handoff packaging tests by Python
unittest discovery in `scripts/test_owner_review.py`. Keep required regression
tests in the normal suite. A private replay or an opt-in suite alone leaves
the applicable regression requirement open.

Consult the [dependency index](docs/ENGINEERING_EVIDENCE_DEPENDENCIES.md)
and identify the exact consumer before imposing an entry requirement.
Use fictional publications with unfamiliar layouts and deliberate sibling
variants. Vary punctuation, JSON object key order and irrelevant administrative
prose. Preserve meaningful array order and exact evidence identities.
Change the value, condition, mode, edition or source owner independently.
Show held and unaffected comparisons through the operator and replay.
Preserve original snapshots and run full validation on the integrated result.

## Optional interpretation checks

Keep ordinary design and automated validation offline and provider-independent. Follow [the optional interpretation boundary](docs/ARCHITECTURE.md#optional-interpretation) before introducing any assisted input. Add permanent paired tests with fictional excerpts for stale responses, wrong variants, changed conditions, absent evidence, retained conflicts and selective withdrawal. Verify disabled fallback and unchanged authority. Count an ablation as an integration control only. Never use test execution to authorize an external request or paid fallback.

Include the prepared controller lifecycle, publication ownership and publication review regressions when changing the [passage replay contract](docs/HYBRID_INGESTION.md#passage-replay-and-separate-decisions). Keep all automated interpretation tests offline. Preserve the unsuppressed control and measure reviewable offers separately from executed checks.

## Development checkpoints and continuation

Within explicit branch and publication authorization, publish meaningful locally validated signed checkpoints as work progresses. Screen each outgoing diff, follow the signing preflights and verify the remote commit, tree and signature. Keep working while hosted CI runs. Inspect exact-commit results at handoff and resume, fix failures when possible and carry unresolved jobs with commit, link and next action. Avoid accumulating unpublished changes or delaying a development handoff solely for CI. Final acceptance still needs complete integrated validation and successful exact-head CI, with explicit owner approval before merge.

In each checkpoint name the minimum facts that support an actual design decision. Explain what becomes unsound when each required fact is withdrawn. Keep a missing physical or fitted premise local to the decisions that depend on it. Follow the [checkpoint record](docs/ENGINEERING_INPUT_DEVELOPMENT.md#development-checkpoint-record).

### Register and run architecture proofs

Follow the [registration procedure](docs/ENGINEERING_INPUT_DEVELOPMENT.md#register-the-decision-proof).
Extend a fixture contract when the same test already owns the behavior.
Use the standard unfiltered test command above. Check for the
`[architecture] full` receipt and a successful exit, including in hosted CI.
A missing line, skipped proof or omitted decision requires investigation.
Focused file runs are for iteration. Include all proof cases for the files
you select. Avoid reporter overrides or test-name filters for validation.
Measure the extra work in this same suite and record any excluded scope.

## Changes affecting visual evidence

Exercise the visual evidence and prepared controller lifecycle tests, including the registered visual proof. For operator changes use the production build in a native browser on isolated fictional jobs. Inspect screenshots at multiple scales, the unmarked page, nearby variants, navigation, keyboard focus, labels and saved history. Include the actual pixels and the versioned decision trail privately. DOM or HTTP success alone is insufficient. Keep restricted assets out of Git. A pixel-only assertion must remain reviewable without an AI provider or a duplicate text extraction.

## Approval and replay changes

Use the [single review contract](docs/ARCHITECTURE.md#single-human-review-and-automated-content-bound-verification). Run the prepared controller lifecycle, engineering verification, job service and operator UI tests. Build dependency packages before exercising their exports. After the full build set `EEP_TEST_BUILT_OPERATOR=1` and rerun the complete prepared controller lifecycle with the registered proofs. Check one successful approval and zero routine manual verification requests per new fictional scope. Retain explicit stricter policy tests. Include persistence faults, a coherent rehash, replay without renewed approval and a changed leaf with the same bytes. Inspect native operator rendering. Use isolated stores and fictional roles exclusively.

### Reader and comparison regressions

Run the publication discovery, document reader, provider and accounting suites together, then the full built operator lifecycle. The publication test uses a local transport, a real attachment and an isolated journal. Run it without provider credentials. Check the working UI for explicit unresolved evidence acknowledgments, the separate consent and the retained verification receipt. The registered current crossover detects false attribution. Verify that a changed condition fails a separately authored semantic check even if approval and verification agree. Include the request manifests and coverage gaps in private continuation records.

## Independent reference controls

Run the ordinary Python archive test command above. It discovers the fictional research lifecycle through test_owner_review.load_tests. Run the publication-discovery Vitest file without name filters for the registered catalogued-asset and commitment controls. Use [the offline research procedure](docs/REFERENCE_PREPARATION.md) for any comparative inventory. Preserve independent first reads, strictly limited packet contents, raw positions and sample selection. Never import study output into a product. Keep optional Poppler rendering in the research workflow outside ordinary builds and deterministic design.

For research changes exercise the full reconciliation, rendered choices, export and final scoring. A workload test must include routine agreements, equivalent wordings, material exceptions and unaccounted pages. Inspect the v2 coverage screen before disclosure. Preserve both original seals and demonstrate stale scope rejection.

## Automated independent reference studies

Exercise the registered study proof with `npm.cmd test -- --run packages/ingestion-runtime/tests/reference-study.test.ts` and the Python archive suite. For orchestration changes also run a built operator simulation with short and long fictional publications, isolated journal, restored owner actions, incomplete coverage and interrupted settlement. Keep all external readers disabled during ordinary validation. Retain a replayable fictional demonstration in the private handoff.

For v10 run the offline Windows practice launcher with separate unattended, pagehold and browser scenarios. Prove closed-monitor processing, mechanical exclusion of a corroborated empty scan, a visible scope question, stale receipt rejection, review after spending expiry and unchanged accounting on reopen. Retain earlier adverse spending controls. Automated fictional actions confer no human grade.

For v7 also run `python -B -m unittest discover -s scripts -p test_reference_inventory.py` and the registered research and counting proofs in that same Vitest file. Use Windows with a separate synthetic `research-v3` journal. Exercise default refusal, trusted installation, funding refusal, the native simulation guard, four sealed reads, the historical coverage pause, two continuations and durable review. Never supply a credential or real ledger for these tests.

Exercise the three model limits, counting projection, stale scope, unsupported fields, simulated usage drift and one-shot recovery. Count-only terms confer no generation rights. Preserve the frozen independent discovery scorecard v1 and the publication-first sequence in the roadmap.

Run the incremental budget, accounting, reference study, publication discovery and interpretation provider tests. For changes to admission, reprise the Windows operator simulation with competing roots, exact fit and one microdollar over, a non-calendar credit renewal, a smaller initial allowance followed by explicit successor approval, advisory crossing, deferral and recovery at each interruption boundary. Reconcile prior usage separately from active holds. An affordable next request must remain possible with an unaffordable aggregate forecast. Keep real ledgers, documents and credentials out of these fixtures.

Test conventional and compact standalone handoffs using the owner review suite. Exercise shared bytes, direct links, alias corruption, missing predecessors, independent successor verification, interruption and refusal of unsafe cleanup. Inspect the previous delivery dependencies before starting work. Report physical and logical counts, savings, retirement receipts and exceptions.

Exercise strict and counted schedules independently. Prove tier crossing after padding, exact quote versus active liability, nonblocking warnings, contention, disputed full usage, restart and no implicit conversion of strict permission. Use only fictional offline funding and dispatch.

## Recovery regressions

Run the owner-review unittest discovery including recovery, the journal and recovery-boundary tests, the blocked-study architecture proof and built operator inspection. Exercise a same-byte copy and real link, reopened dispute, uncertain dispatch, stale snapshot and failed migration without real funding or restored approval. Follow the [private procedure](docs/PRIVATE_RECOVERY.md) and retain scoped inspection receipts.

Run the transport and bus proofs with the complete reference-study, engineering-functions, installed-circuit and conditional-engineering tests. Verify the built research host in a separate Windows interception pool. Use only fictional data and intercepted HTTP results. Refuse mismatched grants, channels, sources and usage. Keep deployment of private backups independent of contributor validation.

## Operator changes

Apply [operator readiness](docs/OPERATOR_READINESS.md) to all interfaces. Record all consequential states before live use. Run the focused reference proof, operator register test and built fictional browser matrix after material changes. Validate an unchanged scope across reconnection, the four-seal coverage gate, stops during count and generation, terminal failures and exactly-once settlement. Collect independent human task evidence separately. Keep uncovered workflows offline.

## Assisted readers and operator interventions

Follow [observation construction](docs/OBSERVATION_CONSTRUCTION.md) and [operator readiness](docs/OPERATOR_READINESS.md). Exercise the built operator on fresh fictional fixtures. Review behavior changes before updating the LF-normalized surface manifest. Never treat a matching file hash as a human acceptance result. Preserve strict offline gates, historical cases, original receipts and independent authority.

### Maintainer review regression

Follow [operator readiness](docs/OPERATOR_READINESS.md). Update the screen and implementation inventories. Include the maintainer architecture proof and Python reference tests. Run the built native Edge rehearsal on isolated fictional stores, including withheld evidence and an interrupted save. Volunteer work requires no console, bookkeeping or exports. Separate technical rehearsal from independent owner practice and human acceptance. Never attach private practice outputs to a public PR.

For new or revised tooltips follow the [contextual help pattern](docs/OPERATOR_READINESS.md#contextual-help). Exercise the visible control with an empty form and a draft. Verify opening and dismissing help leaves the operator’s choices, reasons and saved state unchanged.

For changes to study administration run the study administration and reference study tests with one worker. On Windows use the offline practice launcher with `navigation`, `browser`, `short`, `recover`, `refused` and `uncertain` in separate runs. Verify scenario creation, naming, active monitoring, interruption and restoration, a refused premature resume, retirement and reset with preserved history, the integrated navigation and review theme on subsequent requests, the fixed review target and its optional help without a change of decision, reason or draft, the separate scenario and operator tabs, the originating request and PDF links, the revision history, Back and Forward, independent outcomes and the preserved draft after reconnecting. Cover setup without authorization, a recoverable connection stop, funding restoration, a rejected first count, a generation hold and the final decision dashboard. Recheck the operator inventory. Keep these scripted exercises separate from the human session. Never run them while the owner is participating.

## Assess changes to operator decisions

Follow [Risk-Based Acceptance, Reusable Interaction Verification and Resource Efficiency](docs/OPERATOR_READINESS.md#interaction-reuse) and [review integrity](docs/ARCHITECTURE.md#review-integrity). Update the interaction contract and screen ownership register before regenerating reviewed surface hashes. Keep the accepted snapshot separate from the proposed behavior. Reuse unchanged evidence only after regression. Record material changes and their targeted verification without reenacting the entire workflow.

Exercise both orders of a shared dispute, a local transcription problem, a separate source, withdrawal, restoration and refusal of a stale version. Test thin raster marks, blank and failed evidence, the complete fictional ingestion return and scoring boundary. Run `python -B -m unittest discover -s scripts -p "test_reference*.py"` and the registered proofs. Use the intercepted native browser and navigation scenarios sequentially, at rest, within the AGENTS workstation limits. Never introduce a participant, live transport or automatic human decisions in a rehearsal.

## Visual and benchmark changes

Follow [rendered support and shared premises](docs/ARCHITECTURE.md#rendered-support-and-shared-premises). Run the visual evidence, premise, prepared module, lifecycle and research tests with independent positive, adverse and retraction witnesses. The ordinary archive discovery command includes the portable [offline benchmark](docs/BENCHMARK.md) tests. Preserve scoped verification, installed inputs and the authority at each stage. Check the administration view using only offline fixtures. Use [one transfer per assignment](docs/OWNER_HANDOFF.md#one-transfer-per-assignment), verified without producer directories. No prior download may be required for inspection.

### Portable evidence and observation contracts

Use the ordinary full suite plus the registered dependency, observations and rendered-support tests. Exercise the same PDF layout, authority and operator paths with system font loading disabled in an isolated test process. Keep the lockfile, operator inventory and shared definitions synchronized. Run the Python observation and benchmark tests through owner-review discovery. Inspect the actual inert outbound envelopes and the built application with intercepted local fixtures. Preserve the negative controls and compare original and current receipts in the same handoff. No provider access is needed for these checks.

## Engineering language and milestone evidence

Apply [Language-Independent Engineering Representation](docs/ARCHITECTURE.md#language-independent-engineering-representation) to ingestion, schema, review and engineering. Retain the original, separate en-US meaning and presentation, test equivalent readings through the actual consumer and change one material premise at a time. Include a genuine unsupported observation and a scoped uncertainty. Inspect emitted requests, including continuations, against the same vocabulary and independently verified scoring. Never infer authority from translation or model agreement.

Within the [frozen scope](docs/ENGINEERING_MILESTONE_ROADMAP.md#frozen-pr-91-register), cite an obligation ID, evidence, decision impact and regression proof for each material change. Carry the [A–H report](docs/OWNER_HANDOFF.md#milestone-completion-reporting) through checkpoints, continuation and delivery. Run the owner review tests including stale links, shared dependencies and arithmetic mutations. Preserve the accepted supplied-request exercise and rehearse changed interactions only. Only the owner can alter the acceptance scope.
