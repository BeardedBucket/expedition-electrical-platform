# Architecture

## Local project storage and retained review runs

The consolidated project root contains the sole `repository` checkout and the
existing `review-archive` sibling. Use a run-specific directory below
`review-archive/runs` for intentional private ingestion evidence, engineering
proofs, inspection and preservation reports, validation receipts, screenshots,
and handoffs. Source originals, job envelopes and restricted data follow the
applicable retention and licensing policy. The application can keep its own
caches and UI copies. The project handoff links the archive copy.

Private deliverable producers derive the archive from the physical checkout.
Reuse `scripts/project-review-archive.mjs` to validate and create their run
directories. It checks each child before descending and rejects symbolic links
and junctions. The archive must be owner-controlled throughout a run. The
inspection writer follows the [owner handoff guide](OWNER_HANDOFF.md). It
stages and verifies a private pair before reserving `handoff/` with exclusive
creation, and checks the published pair again. Keep reviewed or superseded
runs separate. Identify the pair by directory, filenames, sizes and SHA-256s.

Wave 3's opt-in functional contracts, normal Phase 4/5/3 connections, provisional
diagnostic authority, replay and source-unit boundaries are documented in
[Engineering capability closure](WAVE3_ENGINEERING_CAPABILITY_CLOSURE.md).

The [final Wave 3 checkpoint](CANONICAL_CORPUS_POPULATION_WAVE3.md#final-bounded-checkpoint)
records the bounded live corpus and the handoff to separate engineering and
ingestion work. The current HTTP mutation adapter requires a trusted principal
resolver and a scoped grant. An installation can maintain its own application-local
corpus under its own trust configuration. Signed distribution remains an
independent deployment choice.

Wave2 direct source authoring and current conditional diagnostics are documented
in [WAVE2_DIRECT_PRODUCT_AUTHORING.md](WAVE2_DIRECT_PRODUCT_AUTHORING.md).

## Wave 2 durable real-source review and bounded operating consumers

Native source-owned rows now enter ordinary durable jobs and the existing human
correction editor. Optional versioned battery operating and instrumentation
contracts feed additive Phase 3/5 mandatory gates, with separate provisional
authority, unknown denominator/location and BMS/calibration holds. Historical
artifacts are not migrated. See [Wave 2 ownership, replay and limits](REAL_PRODUCT_READINESS_WAVE2.md).

## Wave-1 versioned engineering preparation

Optional `engineering-profile.v1` facts and `engineering-envelope.v2` consumers
add explicit PV/tracker, shared-capacity, AC-mode and assembly preparation.
Source-bound private byte replay, selected-envelope replay and the browser
proposal editor retain provisional authority; they do not approve products or
extend the installed passport/selection assertion scope. Historical records and
semantic versions are not migrated. See [the contract and consumer rationale](ENGINEERING_CORPUS_WAVE1.md)
and [the operator runbook](ENGINEERING_CORPUS_WAVE1_RUNBOOK.md), including the
durable atomic source-adjudication adapter and explicit installed PV gate. See
[the continuation call paths and authority limits](ENGINEERING_CORPUS_WAVE1_CONTINUATION.md).

## Engineering input contracts

Start with the intended decision and accepted engineering requirements, then
reconcile the actual production consumer with those requirements. The
[engineering-first development directive](ENGINEERING_INPUT_DEVELOPMENT.md)
governs contract discovery, rating applicability and acceptance. The
[engineering product contract audit](ENGINEERING_PRODUCT_CONTRACT_AUDIT.md)
indexes this work by consumer, decision and distinct input. A contract must
reach actual execution through generic interpretation or guarded composition,
admission, and any required approval, guarded write and current-content
verification. Prove that connection independently of a manufacturer's current
publication coverage, using isolated fictional publications and independent
project premises where needed.

Accepted requirements govern these contracts. A demonstrated deficiency may
require consolidating or replacing an existing mechanism. Keep the active
architecture coherent and manufacturer neutral. Preserve historical evidence,
authority and reproducibility with the recorded versions and inputs.

The production contract also runs from retained manufacturer evidence into
engineering. Reconcile the exact product and source edition first. Trace
applicable source statements through extraction, qualification, interpretation,
candidate fields and relationships, review and current-content verification to
an executed decision. Keep the bounds of each stage visible. In validation,
exercise the ordinary lifecycle from freshly prepared candidates in a separate
store and authority context. Actual canonical mutation, engineering
verification, protection-policy activation and installation safety each retain
their own controls.

Current preparation v13 recovers an exact shared PDF value when connected
painted borders enclose the whole printed cell and the source's literal
headers establish ownership. Painted model lists must contain the requested
order code explicitly. A gap in the borders, ambiguous ownership or a later
table can withhold the row. A recovered observation still carries applicable
notes and partial-publication holds. A stated default AC frequency keeps its
own printed tolerance and the source's other selectable frequency as context.
It supplies no continuous band between two selectable frequencies. The same
preparation revision can project the explicitly distinguished battery member
nominal voltage without mistaking a separately named system class for a member
rating. Exact earlier preparation selectors retain their recorded meanings.

An exact source-owned battery type, operating voltage range and evidence of
both charge and discharge can establish a logical bidirectional storage
interface for selection. These sources establish a role and its operating port.
Member nominal voltage, installed terminals, charge acceptance, continuous
current and interconnected assembly permissions each require their own proof.
An exact shared PDF supply row may also bind the existing provisional installed
supply diagnostic when qualification resolves its source context. A published
monitor supply minimum is a one-sided operating predicate. It can rule out low
voltage while full supply-range compatibility remains independently unresolved.

Inverter source interpretation can establish AC output frequency bands under
explicit setting conditions. Fitted configuration supplies the active setting.
An applicable band controls the comparison and a missing setting leaves the
comparison unresolved even if a factory nominal is published. A published
output voltage tolerance, RMS current, apparent power, and real power retain
independent predicates and source conditions. Concurrent charger draw and
pass-through load each retain their own current rating. Their sum is compared
against the separately published common-input limit and the fitted supply limit.

The ordinary authored-source command can preview neutral-to-chassis switching
evidence from a complete retained inverter-charger manual. A single printed
cover model list and a single switch section containing the inversion, charging
and alternate-configuration statements establish the bounded proposal. Keep
each paragraph locator and any named firmware scope in the evidence. Ordinary
authored review, admission and separate verification grant authority. The
functional decision also requires independent fitted configuration and bond
observations. AC protective earth, transfer and DC return remain independent.

A PV note that requires startup voltage to exceed battery terminal voltage by
an explicit difference owns an exclusive comparison. The next representable
point above the boundary can satisfy that predicate. Equality still satisfies
an inclusive running minimum. Earlier source fact types keep their original
replay behavior. Actual operating voltage and battery terminal voltage supply
the comparison independently of string Voc and nominal sizing guidance.

Source fact IDs are local to the reviewed product. When multiple fitted products
use the same fact ID, functional diagnostics resolve it with the product identity.
The installed evidence trace still reads each fact from its original record and
the authority check uses the unchanged content-bound snapshot.

New guarded authored admissions record the engineering fact selection used to
build the candidate. A reviewed assertion can witness a port, path or physical
layout without supplying its numerical rating to engineering. Keep its original
statement, conditions and locator in the source profile and mark that use as
source support only. The typed property and direct field projections withhold
that value. Explicitly selected function premises and documented configuration
contracts keep their own scope. Earlier approvals replay the selection basis
stored with the approval, including the original behavior when it is absent.

New whole-product imports bind a preparation-owned source inventory. The
inventory can be previewed before a draft exists. It includes captured
editions, qualified assertions even when automatic mapping failed, and the
independently retained assertions from earlier drafts. An exact capture,
locator and source wording link a draft row to an inventory assertion. A
missing assertion requires an attributable disposition and reason before a
whole-product draft can be imported. Editions with extraction gaps remain
visible for source review. A finite inventory of machine-recognized assertions
does not establish completeness of a publisher's narrative.

New inventories also recover the source assertions produced by the retained
AC neutral-bond interpretation. The inventory keeps the separate mode,
configuration and firmware predicates on the same publication. Matching
words and a locator alone supply no continuity when those predicates differ.
The authored command can discover prior versions using the current job ID
and configured job store. It requires the same intake manufacturer, model
and order code. It verifies retained authoritative publication bytes and
shows each capture's URL, time and digest, including different captures of
identical bytes. Prior prepared and authored assertions are comparison
candidates. Explicitly selecting a prior authored job binds its version;
the full authored product identity and hardware revision are checked again
at preview. The current job still needs its retained bytes, its own review,
approval and separate content-bound verification.

Inventory revision 2 can reconcile an earlier typed assertion across captures
when the exact bytes, declared edition, locator, wording, named ports, units,
conditions and interpretation agree. A locator or port alias, a changed source,
and competing conditions each remain visible for explicit review. Stored
imports retain their original inventory interpretation for replay.

Functional duty revision 2 gives a continuous reverse battery duty separate
absolute-maximum and continuous-current decisions. A typed rating basis and
the equivalent explicit duty condition establish the same continuous request.
An applicable absolute
maximum can reject an excessive operating point or programmed setting.
Qualification within that maximum requires a separate continuous rating,
and independent temperature, BMS and fitted protection checks retain their
own authority. Existing recorded duty revisions replay with their original
semantics.

Preparation revision v15 preserves exact, owned operating temperature ranges
and inverter setting choices as qualified observations. The temperature row
alone does not establish a measurement point or full-power derating curve.
Configured voltage and frequency are discrete source options. An installed
selection remains a separately supplied project premise. A reviewed typed
interpretation outside the property contract appears with its reason among
the unmet premises of a v15 approval.

An inverter maximum AC current is a separate comparison from a qualified
output-current rating. The functional consumer evaluates each under its own
published conditions. A project can require the ambient or maximum AC current
check on a specific functional use. The check ID and unresolved reason survive
withdrawal of its supporting fact, including when a different rating remains.

Preparation revision v16 reads an exact model column from an inverter rating
matrix when repeated input rows corroborate the printed section and model axis.
The qualification keeps each original label, value, model and note locator.
An aligned singleton in the output block keeps its unresolved model span. A
reviewer can establish the shared meaning from the retained publication before
using the prepared value. Unknown notes, incomplete columns and differing
applicable values stay visible in preparation. They require their own resolution.

The rating interpreter supplies the same numeric values and applied scope to
semantic proposals and authored review composition. A table-wide ambient
reference applies to the table ratings. A resistive load and power factor note
applies to watts. Absolute and nominal endpoints are preserved independently.
For an HTML continuous current with no direction, or a battery-terminal
operating range that needs a fitted function assignment, the reviewer confirms
the missing port meaning. The same prepared-rating review handles the ambient
measurement point of an operating-temperature publication. Candidate proposals,
authored scope review, product approval and separate content-bound engineering
verification each retain their ordinary roles. The review preserves the official
publisher label when the authored identity uses a different case or omits a
corporate designator. These spelling changes still require a matching full name
and independently established official capture and exact product applicability.

A project may keep the DC input maximum, battery-terminal voltage and AC
tolerance checks visible when a required assertion is withdrawn. Their stable
IDs then show the missing evidence at the same operating point.

The runtime derives engineering fact selection for new imports from accepted
or corrected assertions and the production property contracts, even when the
caller omits the selection and scope. An explicit list must agree with this
derivation. Deliberately narrower approvals bind the exact omission reasons,
and approval requires a disposition for each authored assertion. An isolated
or production candidate may carry a limited interpreted scope while specific
engineering or fitted decisions remain withheld. That choice requires explicit
acknowledgement of every named unmet prerequisite, and never grants the
consumer authority to satisfy it. Protection continues to take properties
from its separately approved role interpretation. Stored v1 imports recreate
their original candidate identity and selection behavior.

In a newly reviewed source profile, competing ranges for the same predicate
stay separate. A reviewed range cannot be removed from the comparison by
narrowing a selection around a disagreement. The functional consumer compares
each applicable assertion to the same operating point. Agreement can support
that point, disagreement withholds it, and there is no synthesized portable
range for a downstream consumer to borrow. Separate vehicle and solar charging
inputs, configured output, measured self-consumption, and concurrent modes
keep independent scopes. A delivered power comparison needs a qualified
output voltage even when an independent current predicate is already resolved.

Standalone inverters publish one directed DC-to-AC path and no inferred
charger or transfer. An authored load can supply exact scoped electrical
observations while the project supplies its own running demand, duty schedule,
startup and fitted basis. A device-side consumption observation can name
present or absent accessories independently of display state, supply voltage
and whole-device operating state. The schedule consumes the same conditioned
observation after exact canonical verification, including a product-local
authored profile fact. An omitted accessory observation is unknown. A displayed
LED condition cannot establish a whole-device state by itself.

Canonical comparison recognizes an exact manufacturer and model when the
established record predates the order-code field. The proposed identity routes
to that existing record's amendment comparison. Two different supplied order
codes cannot match on model alone. Publication, topology and hardware revision
comparisons still govern the claims that can be carried forward, and a candidate
identity never transfers an engineering verification.
Physical convergence needs a unique same-edition correspondence of published
terminal labels, conductors, and port direction. The comparison retains both
claimed identifiers and current native connections and relationships. An
ambiguous, unconnected, or independently cited terminal assignment stays
unresolved for a guarded amendment and cannot remap installed wiring.

New mission designs record the dispatch diagnostic basis. A missing converted
load propagates the selected route and its missing authority, applicability or
loaded efficiency to the incomplete energy trajectory. Storage and charge
acceptance retain independent causes. Earlier snapshots replay their recorded
diagnostic basis. A source's typical efficiency or output ceiling does not
establish a loaded efficiency for dispatch.

An explicit battery nameplate reference can supply a minimum nominal storage
comparison and nominal bank arithmetic when the publication states its Ah and
Wh under the same reference conditions. Selection and installed evaluation
use the existing functional reference predicate for the exact battery. The
request records the binding interpretation for replay. Reference Ah and Wh stay
off unconditional fields, and actual temperature, usable energy, BMS state and
assembly permission retain independent inputs and decisions.

A PV power coefficient with a generic power label requires an independent
maximum-power reference row for the same product and document. The normalized
coefficient retains its original unit and publication. A missing cell-temperature
domain leaves extrapolation unresolved.

Preserve the scope and originating authority of each claim during composition.
A publication can establish a product's capability under stated conditions.
The project establishes its proposed assembly, configured settings and
observations. Engineering derives the fitted quantities and applies the
applicable policy. An unknown or contradictory material condition remains in
the evidence and affects the outcome of the dependent decision. Preserve the
interpretation selected by historical replay when introducing a new version.

An exact PV coefficient can be retained in the proposed engineering profile
when its publication identifies the quantity and unit and leaves the
cell-temperature validity domain unasserted. The coefficient must have the
matching reference member in the same product and edition. A material source
condition or conflicting assertion still requires review. The calculation
requires an applicable domain, uncertainty and independent fitted premises
before using the coefficient. Production preparation v9 and its composition
revision preserve the distinction through candidate and admission replay.

At an explicit simultaneous DC operating point, count each routed demand once
at each converter it crosses. The version 2 point compares the shared output
against the exact port's W and A limits. It compares loss-inclusive input W and
A against the independent input limits, using the same converted demands as the
route checks. A known subtotal can establish an excess. Positive shared
capacity requires a complete coincident total and a common input voltage.
Recommendation 1.4 and installed proof 1.36 retain this interpretation for
replay. The version 1 interpretation remains available for historical results.
Physical conductor and source-side fault coverage keep their own witnesses.

For fitted batteries, native service, source-side port and circuit bounds,
physical terminations, conductor behavior and protection each retain their
independent scope. Only a declared hard operating maximum bounds every duty
within its scope. A continuous rating can establish service within that rating
during an event. A higher repeating duty needs applicable timed evidence or
remains unresolved. The fitted AC evaluator binds project BMS observations to
the exact load event and conducting member. Product selection can separately
compare a verified chemistry identity with an explicit project requirement.

For an expressly permitted homogeneous pure-series bank, selection and fitted
evaluation project the native member port rating onto the logical bank
interface. The series count multiplies a scalar voltage or both endpoints of
the operating range. The native nominal value and the derived bank nominal
remain separate from that range. Fitted evaluation requires the matching
physical layout, and the member ratings still own the terminal, charge,
loaded-discharge and fault checks. The stored voltage basis keeps prior
selection and Passport replay on their recorded interpretation.

Retain relevant manufacturer information even where no consumer uses it.
Whole-product reconciliation has its own scope and coverage assessment.
Missing source evidence, unavailable automatic interpretation, an open
architecture connection and a new engineering decision each need their own
disposition.

## Human source adjudication and integration validation

The ordinary review displays the rule, missing scope and supporting passage
for each proposed interpretation. A mapped proposal that cannot project
reports the actual candidate bridge reason. When extraction retained text
without qualifying a claim, the queue remains incomplete and the source
navigator stays available for optional inspection. Its lexical matches do
not become questions for the reviewer to transcribe. Review receipts count
confirmations of offered values and units, changed mappings, source corrections
and manual additions separately. Those counts do not measure elapsed effort.

Preparation revision v19 recognizes unmerged identifier rows with printed
column headers and bounded horizontal PDF model schedules. A wrapped
copyright declaration and printed site can establish a publishing label when
the manufacturer, capture host and document evidence agree. Each publication
retains its own capture and scope. A printed footnote, test rate or conditional
load point does not transfer from a companion based on a matching value. A
projected discharge rating can supply a guarded operational draft after
source-grounded role and terminal review. Installed port binding, operating
conditions and separate verification continue to govern its engineering use.

Source correction is a provisional, append-only review event over immutable
captures, retained documents and original automated observations. Its
`source-context.v1` proof independently retains applicable containing statements,
headings and notes: an editable label or cropped quote cannot erase material
conditions. Exact requested-model evidence, closed mapping intents, deterministic
normalization, durable replay and CAS remain server-owned. A correction does not
inherit product approval, canonical promotion or content-bound verification.
See [human adjudication](../packages/ingestion/HUMAN_ADJUDICATION_V1.md) and
[the maintainer correction workspace](../apps/ingestion-admin/HUMAN_REVIEW_UX.md)
for source ownership, revision history, preview sequencing and UI boundaries.

Production ingestion schema validation now depends on the human-adjudication
schema's source-proof definition. Independent AJV consumers must register that
schema before compiling the production schema. Package regression tests also
depend on current built workspace exports; stale `dist` output is not evidence
of current source behavior. The normal contributor sequence builds before tests.
Protected-corpus integration runs must use an explicit safe file/test scope and
may build an exact-file disposable workspace rather than overwrite existing
outputs. A targeted retry is not a clean complete regression result.

A bounded runtime-import audit found cycles between production contracts and
PDF qualification helpers, between field mapping, qualified values and human
mapping, and between product selection and its handoff. Their cross-module
helpers run after initialization; eager schema compilation uses imported JSON,
and selection initialization freezes its imported policy. Do not introduce
top-level calls into the cyclic helpers. Fresh built entry points and replay
tests exercise the current ordering. These are explicit dependency concerns for
a future focused refactor, not grounds to remove historical replay code.

## Semantic interpretation and local verification

The production v12 bridge compares typed semantic assertions separately from
source-native F reconciliation. Its generic rules retain conditions and exact
source applicability; recognized ratings do not assert installation suitability.
Approved promotion still writes `unverified`. A separate explicit trusted-local
operator action binds verification to exact canonical content, source/amendment
lineage, and its durable promotion. Changes invalidate authority and require
re-verification; absent fields remain unknown and Phase 5 remains verified-only.
A status-only `verified` record has no current authority: a valid event bound to
its exact current content is required. Verification reads the validated absolute
destination recorded by the successful write; same-ID files in a changed root
cannot inherit that write's identity. Qualifier/context evidence without usable
source assertion text stays unresolved and cannot disappear during comparison.
See [the architecture repair](INGESTION_ARCHITECTURE_REPAIR.md) for vocabulary
governance, legacy replay, lock/write ownership, authority limits, and pressure
evidence.

The legacy owner maintenance runtime can verify an exact copy under separately
configured private roots. For a relocated record the owner pins the original
physical target, file and reconciliation preview digests, and the exact ledger
digest and head. The runtime replays the original preview with the copied
content and retains the private path and file generation in its new approval
preview. It never opens the original canonical target. A verification event
from that workflow is published inside the private root by the existing
guarded writer. A trusted executable and trusted input roots, including relevant
parents, are part of the authority boundary. A process with the owner token
can still exercise the owner's filesystem rights. The canonical event digests
establish content consistency within that boundary. The event format has no
signature or independent trust anchor.

The interactive owner CLI can save a complete, diagnostic JSON receipt while
printing the usual console result. Receipt output is optional and kept in the
owner's dedicated local receipt directory, separate from canonical, ledger,
assessment, and source storage. The workflow checks physical paths and Windows
mutation permissions and publishes only flushed bytes to a new name. It reads
back that file to report its SHA-256. A receipt is neither a verification event
nor a signed authorization. It does not enter approval digest computation.
When a publish attempt has occurred, a receipt failure must be reconciled with
readback before any retry.

An optional authenticated owner deployment reads a detached Ed25519 envelope
over that exact event and its pre-publication state. The signed payload has a
different version, purpose and byte domain from project-policy activation.
Trusted startup provisions public keys and one current authorization digest
per product. Records and requests cannot provide this configuration. The
guarded publisher independently checks the live pre-image and generation and
replays the private evidence before writing only the verification state and
history append. The signed-only Node composition screens full catalog records
before Phase 5 selection, handoff and Phase 3 evaluation or replay. Removing an
envelope or reverting a record to structural authority withholds engineering
authority in that deployment. The existing development evaluator keeps its
trusted-local semantics. The writer's lock serializes participating writers
and is not Windows exclusion against arbitrary writers to the live directory.
The trusted current decision registry and reviewed executable are necessary to
detect rollback and enforce signature trust independently of the YAML.

Application-maintenance authorization is a separate deployment concern. The
operator HTTP adapter resolves the principal through a trusted host-supplied
session adapter, then checks a human or worker role and scope against the
requested action. Labels in review payloads have no authority. Without a
trusted adapter, human review, reconciliation, canonical creation, and
verification mutations are refused. Loopback-only draft preparation remains
available for the development workflow. This HTTP adapter is not a public
maintenance portal or an identity provider.

A local installation can transfer a completed privately retained legacy
verification through an owner-operated workflow. The local transfer and
explicitly signed deployment use the same guarded writer and replay the
original record, latest reconciliation, and evidence before appending the
exact prior event. The local transfer additionally binds the independent
configuration, receipts, and fresh live generation. It preserves the
original event and timestamp, and the transfer receipt identifies the
application-local authority. This path cannot establish signed-distribution
provenance. A deployment configured for signed-only ingestion still requires
its independently trusted key and current decision head.

`qualified-context.v1` records producer-owned source semantics, qualification
provenance, or unresolved context. Current interpreter v7 ignores only valid bound
provenance as a rating condition; untyped persisted context remains unresolved.
`retained-evidence.v1` closes exact identity/commercial observations with complete
source/rule proof and zero engineering projection authority. See
[context and workload ownership](INGESTION_CONTEXT_WORKLOAD.md) for every
producer/consumer, archived v2/v3 replay, rule changes and audit boundaries.
See [greenfield ingestion](INGESTION_GREENFIELD_ACCEPTANCE.md) for native HTML
ownership, archived v4/v5 interpretation, competing quantity/unit guards, and the
source-observable engineering coverage acceptance boundary.
See [PDF structural reconstruction](INGESTION_PDF_STRUCTURE_REPAIR.md) for the
versioned open/painted/aligned mechanisms, source scope, heuristic limits and
explicit archived v6/v11 replay.
See [upstream structure repair](INGESTION_UPSTREAM_REPAIR.md) for vector PDF
ownership, ProductGroup selection, publisher attribution, and remaining limits.

## Resumable product-review deferral

`review_deferred` is an explicit human pause, distinct from terminal
`review_rejected`. The earlier Slice 2D implementation treated both as terminal;
this was corrected after the human stopped before deferring the schema-gap-only
Blue Sea review. The approval artifact's existing `deferred` enum is retained,
but runtime lifecycle authority now requires a rationale and current lifecycle
snapshot and appends the complete bound decision to `product_review_history`.
Optional reason classification belongs to the human, not diagnostics.

Explicit child-job resume appends a revisioned operator event and preserves the
entire preparation unchanged; it does not recapture, rebuild, reinterpret,
approve, or write. The deferred decision remains in history even though its
current pointer is cleared. Legacy terminal-defer records can explicitly resume
with their existing decision preserved as baseline evidence; absent historic
rationale remains unknown. Rejected and finalized records cannot use this route.
The batch only reflects paused children; batch preparation skips them.

A resumed review can separately enter history-preserving re-preparation.
Eligibility binds the exact preserved review and preparation-history count from
the resume event, making this permission one-use. The full old reviewed result
is archived before clearing the current preparation. Old semantic decisions,
including schema-gap dispositions, remain immutable in that revision; they are
not replayed under new schemas. Starting preparation and reviewing its new
proposals require separate explicit operator actions. Store validation checks
append-only history across archives and current review, exact lifecycle payload
preservation, and valid defer/resume transitions. Lifecycle snapshot checks
protect stale browser intent, while versioned reads, conditional saves, file
locks, and atomic replacement remain authoritative for racing writers.

## Empty preparation recovery and positioned PDF evidence

Slice 2D inspection of the accepted Blue Sea 6006 instruction PDF identified a
structure gap, not a capture/source-decision failure. Its original 303,948 bytes
remain in the durable preparation and match SHA-256
`1618923f816efde20d21492fc4b756e113831098cbcb18abea7329b3e71b1f83`.
PDF.js extracts text with page/item provenance, but reports no tagged structure
tree. Specification labels and values are separately positioned on repeated
baselines. The original preparation retained only independent text blocks;
ordinary text blocks do not qualify as label/value facts. A drawing dimension or
nearby text must not acquire a fabricated label or product applicability.

The bounded `pdf-positioned-label-value.v1` path preserves the original text
blocks and additionally recognizes one exact `Specifications` heading and one
larger shared-identifier title on the same page. The title must be an explicit
slash-separated list of distinct identifier tokens containing digits, not prose,
URL text, or a prefix match. Multiple such titles or specification headings are
ambiguous. This is an independently owned PDF source-shape rule, not an extension
of the HTML sole-model/DOM-span contract.

Only upright text, exact shared row baselines, exact repeated two-column starts,
non-overlapping cells, constant font height, and constant descending row pitch
are supported. Two paired rows are the minimum structural repetition needed to
establish columns, not an empirical confidence threshold. No geometric tolerance
is introduced: near alignment remains unsupported. A larger heading at the
same left edge ends the section. Interleaved unpaired rows, extra columns,
competing titles, wraps, and malformed layouts reject the run. An unpaired
left-column tail remains text and also withholds the immediately preceding pair,
because the tail could qualify its label. A right-column tail could continue a
value and rejects the run. Drawings and unsupported prose remain raw text.

Supplemental cells retain separate original page/item paths for labels, values,
identity, and heading; the table groups evidence rather than claiming native PDF
table tags or fabricated spans. Qualification requires exact requested MPN/SKU
membership in that title, verifies each cell against its retained raw item, and
rejects incomplete extraction and contradictory requested identifiers. Heading
context and a unique source footnote, when present, remain qualifier evidence.
This deliberately prevents automatic unconditional semantic projection: the new
facts are provisional source assertions awaiting human semantic review. Compound
values/units remain raw unless the existing unit parser supports them.

The supplement shares existing PDF item/text and table-cell budgets; its cells
count as output items and both duplicated label/value strings count toward the
retained-text budget. No supplemental table is retained when the aggregate would
exceed a bound, and no truncated source receives table scope. The source-shape
marker versions the new interpretation; source digests and document artifact
identity include the actual emitted structure. No source-trust policy or canonical
schema is changed. Auxiliary-document profile/seed support remains a separate
known follow-up, not the cause of the original zero-fact preparation.

Current preparation also retains explicit model-owned rating rows under
`engineering-ingestion-contract.v18`. An HTML key/value table can bind
its explicit model or SKU row. An HTML matrix uses the printed horizontal
spans and withholds rows touched by vertical spans. PDF qualification can
link a printed Model/SKU key to a repeated unit-bearing specification block,
or follow repeated complete rows in a labelled model matrix. A compressed
prefix and suffix axis needs the exact requested member, separate glyph
items for every physical value column, and three complete rows repeating the
positions. A fused row stays in the retained extraction.

These rules preserve capture and locator identities. The semantic bridge
keeps descriptive qualifications alongside their conditions. An unresolved
reference, publication, or physical interface stays an explicit question.
The operator resolves evidence directly from the proposal's digest-bound
facts, even if a candidate field could not be projected. Source browsing
and optional manual additions remain independent of product approval and
content-bound verification.

The original empty-result same-job recovery is deliberately restricted to an empty,
unapproved `review_ready` preparation with no facts, candidate, proposals, or
semantic decisions. A human action bound to the current review snapshot archives
the complete prior result before returning to `created`; accepted source
decisions are unchanged. A separate preparation action captures/extracts again.
Append-only store validation and CAS protect history and stale/replayed requests.
See the ingestion runtime and operator runbooks for eligibility and sequencing.
Populated reviewed results additionally use the explicit resumed-review archival
contract above; ordinary populated reviews cannot use empty-result recovery.

## Explicit non-table product specification blocks

The reviewed-profile `explicit_label_value_blocks` region (profile schema 1.5)
represents source-authored, directly owned label/value blocks. It is a sibling of
`model_label_value_rows`, whose Xantrex header and repeated model attribute remain
unchanged. A block rule uses one exact official intake seed, a reviewed value-cell
identity selector, and one specification container. Exactly one selected value must
equal the requested model. The first direct row must be a labeled model row whose
value is that same selected node. A sole direct section heading and sole region
bind context; all rows, labels, values, and value lines must be directly owned by
their declared parents. Other selected regions, competing identity values, extra
children, nested axes, mixed labeled/unlabeled lines, and malformed late rows
reject the entire region before any of its observations become facts. The two
direct row children are structural label/value arity, not a resource limit.

One value line yields its exact raw text. Multiple unlabeled lines remain one
ordered raw array, rather than a fabricated combined scalar. Explicit `Label:
value` lines become separate observations with the parent block label and section
heading preserved as material conditions. This retains Charging Mode / Input and
Output separately without interpreting their electrical meaning. Repeated nested
labels and mixed line forms reject the region. Empty values remain unknown and
produce a diagnostic, never zero or false; an explicit sublabel ending at its
colon rejects the malformed region rather than becoming a flat value. QualifiedFacts retain raw value and
label paths, and context evidence points to the actual section heading and parent
label paths. These facts are structural proposals; semantic mapping, engineering
interpretation, and human review remain separate.

The source-shape research capture of the official [EcoFlow 800W Alternator
Charger](https://us.ecoflow.com/products/800w-alternator-charger) on 2026-09-29
(SHA-256 `ae5b41a69fd7ef43395213e097bd3bfed0a6587c28dfcdc0e60bc515a5be10ab`)
showed one section with 14 direct blocks and first block `Model` =
`EF-FC-301-1`. Its reviewed declarative profile bound that retained capture
through the ordinary preparation function and produced 18 provisional facts,
including separate mode Input/Output observations. This is offline source-shape
research, not a Wave 3 production batch or reviewed product evidence. The new
region reuses the existing digest-verified HTML input and retained-output
budgets; it adds no independent size, depth, or item limit. Reconsider its
structural contract only when another independently inspected source demonstrates
a safely expressible shape, rather than relaxing ownership for a count increase.

## Serialized application-state boundary

The 2026-09-29 raw capture of the official [Dometic SeaStar I7800
Dual](https://www.dometic.com/en-us/product/dometic-seastar-i7800-dual-4)
(SHA-256 `dc411484cebe19a48d438b1619194a87bb80e0fc241791e5ec54b1a0a2012393`)
contains exact SKU `9610001409` and technical attributes in a Next.js Flight
`variants[].product` fragment. That fragment is physically present in inert HTML
script text, but its 14 script elements carry executable
`self.__next_f.push([1, ...])` wrappers, no unique script ID or JSON media type,
and a framework record stream with chunk markers and `$` references. Decoding
the outer quoted strings offline is possible without executing JavaScript;
reducing the complete inner stream to one uniquely selectable, source-owned raw
record would require a defined Flight grammar, continuation/reference handling,
and atomic malformed-stream rejection. A substring or regex extraction would not
establish record completeness or sibling isolation. The plain JSON-LD Product
instead uses the page slug as SKU and lacks these exact variant attributes.

This source remains **unsupported framework content** under the current
structured-record contract. No Flight decoder or new parser bounds are introduced.
A future separately scoped decoder would need a stable finite grammar, reviewed
script and record selection, exact duplicate rejection, provenance to frame and
property, and measured bounds for script bytes, frames, nesting, references, and
decoded output before it could be considered. The presence of parseable quoted
strings alone does not justify those assumptions. The exact-record Wave 3 source
gap therefore remains open.

## Reviewed source-shape recovery into production evidence

Contextual battery vocabulary and product-data derivations are specified in
[Ingestion semantic vocabulary](INGESTION_SEMANTIC_VOCABULARY.md). Reviewed
source mechanics and exact product applicability establish the context; the
semantic layer proposes meanings and calculations but cannot approve, finalize,
or write canonical facts. Promotion approval snapshots include derivation
metadata and all resolvable input lineage, so a changed formula, input, or
assumption cannot pass an earlier approval.

Wave 2 adds declarative `identity_region` narrowing and
`model_label_value_rows` regions; see `CORPUS_CAMPAIGN_WAVE_2.md` for the
captured-source review. Identity narrowing requires exactly one container with
exactly one matching reviewed heading before the existing exact visible identity
check. It does not interpolate a model into selectors or grant sibling pages
scope. Existing profiles omit this option and retain their prior behavior.

The new row form is an explicit DOM contract, not CSS layout inference: all rows
must be direct container children and have exactly two direct selected cells.
The sole first header has an empty label cell and the exact requested model in
its value cell. Every subsequent value cell must repeat that exact model in the
reviewed source attribute. Additional cells, nested rows/cells, spans, competing
headers, identity axes, unselected children and text outside cells reject the
entire region before facts are emitted. Two is the label/value structural arity,
not an adjustable resource quota. Empty data values remain unknown and do not
borrow the next row. One enclosing reviewed context container and one heading
are required; the heading is retained conservatively as a material qualifier,
including charger/inverter domain context, without interpreting its meaning.
Raw labels and values retain temperature, duration and mode wording. Semantic
mapping and qualified-value contracts are unchanged.

The additive profile schema accepts the new structural configuration only on the
new region kind. New profiles use schema version 1.4; older profile contracts
remain readable. Source provenance, profile digests, exact intake seed ownership,
byte verification, ordinary extraction completeness and shared supplementary
output bounds still gate this path. Profile source mechanics are reviewed;
generated product facts remain provisional. The Wave 2 Eaton profile uses the
existing simple-table mechanism without a manufacturer-specific implementation.

The Wave 1 capability audit is recorded in `CORPUS_CAMPAIGN_WAVE_1.md`. Legacy
`extractProductFacts` and `extractStructuredProductFacts` remain separate APIs;
production review preparation does not call them or copy their normalized output.
`prepareProfileQualifiedEvidence` adapts the reviewed record-selection mechanics
into ordinary document evidence and `QualifiedFact` artifacts, then uses the same
whole-intake reconciliation, semantic proposals, candidate bridge and review
package as existing table qualification. A reviewed acquisition profile establishes
source mechanics, never reviewed product facts or permission to promote them.

Structured selection requires one reviewed script/path/collection and a unique
exact raw SKU. Property paths are declarative own-property paths, with raw JSON
types, units, full selected record, profile digest and record/property locator
retained. Missing properties remain missing; duplicate records or script nodes
are ambiguous. No family record or neighboring SKU supplies a missing value.

The generic `model-column-scope.v1` qualifier follows exact-row and existing
whole-table scope rules. It requires an explicit unique Model/SKU/Variants header
with a uniquely matching target, source-declared columns and complete extraction.
It rejects spans, repeated axes, duplicate headers, nested tables and inconsistent
cell locators. It never expands a merged cell, transfers a neighboring value or
splits a compound value. Notes and separators become conservative forward context:
each observation snapshots the context established at its source position. Later
notes cannot qualify earlier facts; this rule does not infer global scope or reset
context when another separator appears.

Reviewed HTML profiles may declare conjunctive tag/id/class/attribute descendant
selectors for visible exact identity and specific specification regions. Only the
exact intake seed can acquire this scope; manufacturer domain or URL text alone
cannot. Tables require structurally simple label/value rows; definition lists
require direct alternating DT/DD siblings; labeled lists require direct LI nodes;
line specifications require explicit BR boundaries. Plain prose is unsupported.
Specified region headings narrow source selection; conditional captions/labels
are retained as qualifiers, so semantic label recognition cannot erase conditions.
Multiple page rules, competing identities and malformed structures reject scope.

Supplementary extraction is owned by the production preparation loop, after the
ordinary extraction and qualification for each authoritative capture. It verifies
capture/acquisition/intake/profile bindings and SHA-256 of retained source bytes;
independently supplied text cannot replace those bytes. It reuses the HTML input,
item and per-block text bounds intentionally. The supplementary item envelope
counts retained blocks plus QualifiedFact observations before artifact construction;
their sum must not exceed the ordinary HTML `max_items` default. Exceeding any output
bound rejects all facts from that supplement and reports partial evidence. The
ordinary complete extraction is required, so this path cannot evade parser limits.
Supplemental artifact IDs bind the source evidence and reviewed configuration;
they are deterministic and receive no approval, confidence or canonical status.

Read-only URI eligibility is independent of officiality and capture success.
Discovered commerce/account/wiki action links retain metadata and officiality but
are excluded before scheduling, consuming no capture slot. Transport enforces
the same boundary on seed requests and redirects before destination fetches.
Explicit action tokens are blocked; technical query/export/download endpoints
remain eligible. This small generic deny list is empirical Wave 1 policy, not a
general proof that all GET endpoints are read-only. Discovery and byte budgets
remain independently owned by acquisition and capture. PDF text extraction and
its unsupported table/layout diagnostic are unchanged.

## Logical layers

1. **Physical constants and calculations** — deterministic formulas such as power/current relationships and conductor resistance calculations.
2. **Standards datasets** — human-entered, versioned tables derived from standards under an allowed-use process.
3. **Engineering rules** — human-reviewable rules that transform requirements into constraints, warnings, and candidate architectures.
4. **Global component library** — product facts, dimensions, electrical limits, weight, links, CAD/drawing availability, and compatibility metadata. Commercial cost snapshots have separate ownership.
5. **Safety/advisory layer** — time-aware advisories, recalls, watch items, affected revisions, evidence, and disposition.
6. **Builder overlay** — inventory, preferred products, services, regions, lead routing, and optional builder-specific pricing.
7. **Recommendation engine** — compares exact evaluated systems using explicit preference tiers and structured tradeoffs, preserving engineering status and advisory governance.
8. **Configurator UI/embed** — generic hosted app plus builder-aware embeddable mode.

## Recommendation precedence

The following describes legacy candidate/overlay processing. Phase 6 exact-system
comparison first preserves engineering classes and advisory exclusions, then uses
only the explicit priority tiers in the supplied preference profile; it does not
introduce this list as a hidden default ordering among preference dimensions.

Safety exclusion / mandatory constraint
→ engineering compatibility
→ architecture suitability
→ builder inventory (when applicable)
→ builder preference
→ evidence confidence / field history
→ price / availability / user preference

## Important distinction

A product may be engineering-eligible while carrying an active advisory. Advisory
state remains visible separately from preference facts, comparisons and fronts.

## Builder overlay catalog model

The builder overlay uses a canonical component catalog keyed by stable component IDs rather than manufacturer names, labels, or SKUs. Builder-owned commercial metadata such as price, currency, lead time, and notes stays in the overlay and is never treated as canonical engineering truth.

Eligibility flows in layers: engineering compatibility and safety/advisory checks happen first, then builder catalog availability and preference are applied. Generic mode returns all globally eligible candidates without builder restrictions, while a resolved builder only operates on globally eligible candidates and may return an `inventory_gap` when eligible products exist but none are currently supported by that builder.

## Configurator boundary

React owns input collection, application state, explicit evaluation timestamp creation, and presentation of deterministic engine outputs. The engineering core owns calculations, compatibility checks, advisory decisions, recommendation eligibility, builder overlay semantics, and trace provenance. The UI may group or label engine-returned results, but it does not re-create the underlying decision policy.

Unknown or insufficient data is a first-class state. An unknown fit is not the same as an incompatible product, and the UI must preserve that distinction rather than collapsing it into a synthetic failure state.

Builder-specific mode applies only after global engineering and advisory eligibility. Builder inventory and preference can narrow the list of globally eligible candidates, but cannot override global ineligibility or re-enable suppressed or excluded candidates. Unresolved builder identity does not silently fall back to generic mode.

Advisory evaluation receives an explicit `evaluatedAt` from the app boundary. The engineering core does not implicitly consult the wall clock when deterministic advisory state is required.

Product ingestion is a first-class backend subsystem responsible for acquiring and capturing source evidence, extracting, qualifying, and reconciling claims, preparing proposals for review, and promoting reviewed facts while preserving provenance and historical revisions. It keeps uncertainty and review status explicit and remains separate from installed-system engineering, compatibility, architecture generation, recommendation, and UI concerns.

### Qualified-fact reconciliation outcomes

Reconciliation groups source-native observations by established intake/candidate
scope, source label, and applicability identity. It preserves every fact and
does not select a winner or assign confidence. Its outcomes are:

- `single_observation`: exactly one present, safely qualified observation in an
  established group, with an available label and resolved applicability. The
  qualification must be `exact` or `structurally_supported`, with no unsafe
  conditions, duration, temperature/revision context, derivation, or alternative
  interpretations under the existing observation context gate. No pairwise
  comparison occurred; the comparison array is empty. Complex source-native
  values need not parse as scalars to receive this outcome.
- `agreement`: at least two present observations, with all required pairwise
  comparisons safe and mechanically equal. This is multiple-observation
  agreement; it does not prove independent-source corroboration. Fact IDs may
  share a capture or acquisition.
- `conflict`: a safe pairwise comparison establishes contradictory values.
  Other unresolved comparisons remain visible alongside the conflict.
- `unresolved`: missing members, unsafe qualification/context, non-comparable
  evidence, or another existing safety reason prevents the other outcomes.

Unscoped, scope-inconsistent, and label-unavailable facts retain their separate
whole-intake accounting categories. Groups are recomputed from current evidence:
a later comparable observation can change `single_observation` to `agreement`
or `conflict`; prior results do not mask new disagreement.

Source authority remains outside reconciliation. The production workflow checks
official acquisition and authoritative captures before qualification, and the
candidate bridge checks those boundaries again before projection. The standalone
reconciliation API does not establish source authority. Neither outcome grants
canonical truth, reviewed status, source independence, or promotion authority.

The semantic bridge accepts `single_observation` and `agreement` into its existing
mapping/normalization pipeline while retaining the actual F outcome in provenance.
Context safety, explicit field mappings, evidence references, and human review
remain required; unknown labels remain unsupported. The additive outcome is
serialized in preparation job state using the existing codec and schema version;
legacy outcomes remain readable. Recomputed results and dependent proposal/review
digests reflect the new semantics; historical snapshots are not rewritten.

Candidate intake identity remains a request, including any operator-supplied MPN.
Legacy candidate identity verification requires a matching explicit MPN claim
from an applicable manufacturer technical, product, or support source, as well
as the existing identity completeness and compatibility checks. Model-only
claims leave an MPN-containing identity provisional and requiring review; they
never become MPN source claims. Conflicting identity claims remain visible and
block verification regardless of source authority. Identity verification does
not verify provisional extracted facts or remove their human-review requirement.

### Structured HTML extraction evidence

HTML table cells retain their own `th`/`td` header/data role and optional
source-declared `colspan`, `rowspan`, and valid `scope` values. Row and column
coordinates remain one-based DOM ordinals, not an expanded grid. Missing or
malformed spans and scope are omitted; explicit positive safe-integer spans,
including one, are retained. Existing table/cell locators remain unchanged.

Cells containing `sup` or `sub` may additionally retain ordered `inline_segments`
with ordinary text, superscript, and subscript roles. These are flat text runs,
not a DOM tree: the nearest enclosing script element determines a run's role,
while ordinary formatting wrappers add no role. Separate script elements remain
separate runs. Runs use the parent cell's locator and the existing text-length
budget; truncation is diagnosed. Existing whitespace-cleaned label/value text
remains available unchanged. Segments preserve DOM text with whitespace cleanup
and need not reconstruct the legacy text collector's inserted separators.

This evidence asserts neither product identity nor footnote meaning. The HTML
extractor version identifies the enriched output, and artifact hashing includes
the optional structure. Existing schema-version 1.0 artifacts remain valid.
PDF extraction retains ordinary text and narrowly supported positioned/vector
supplements; it does not infer HTML cell structure. See the upstream repair
contract for source-painted grid ownership and abstention.

### Structured whole-table product qualification

`whole-table-product-scope.v1` can qualify HTML label/value specifications at
`exact_product` scope independently of an intake MPN. Existing exact target
data-row qualification takes precedence, including its duplicate-row rejection.
The new rule requires complete extraction, acquisition/capture references,
consistent table/cell locators, and a sole first-row header whose explicit
colspan equals every subsequent row's structural width. Widths sum source spans
without expanding cells. Nontrivial rowspans, peer/later headers, multi-value
layouts, explicit model/variant/part-number labels, and additional target-like
identity locations remain unresolved.

The header must exactly match the requested model under trim-only identity
comparison. Alternatively, one ordinary-text run may match while trailing
superscript runs each contain only a positive bracketed decimal reference marker
such as `[1]`. Raw header text must agree with those segments. Subscripts,
unbracketed superscripts, interleaved ordinary text, and arbitrary bracketed raw
suffixes are not ignored. This narrow rule classifies reference-like structure;
it does not verify a linked footnote or the intake's MPN.

Each specification remains provisional and structurally supported, with native
label/value evidence and a model applicability binding. Header context and the
rule rationale remain traceable through existing evidence fields. Full-width
single data cells serve only as separators. No semantic mapping, reconciliation,
candidate identity verification, or PDF qualification policy changes here.

### Bounded technical-resource acquisition

The retained resource set is the result of a deterministic bounded priority-aware
traversal, not the first 50 resources from the former lexical traversal. Generic
capture priority may change which depth-one resources enter that set. The global
limits remain 50 distinct normalized resources and 20 candidate captures by
default; the seed capture is separate. Structural manual-link admission, reviewed
domain eligibility, bounded duplicate provenance, redirect suppression, and the
depth-one maximum remain unchanged.

### Document source locators

Document block `locator` and optional `source_location` both carry source-location
metadata in the production TypeScript contract and runtime validator. Their
optional `ordinal` must be a positive integer. Current PDF extraction records the
raw PDF.js item position within each page, including positions skipped from
retained output; it is not a global retained-block index. Page and raw ordinal
also appear in deterministic PDF paths/fragments and therefore block IDs.
HTML locators may omit ordinal. This metadata does not assert semantic grouping
of PDF text. The closed inline serialized block-locator schema previously omitted
ordinal despite production emission; permitting it corrects schema drift without
changing extraction, artifact hashing, or location meaning. The inline schema
retains its legacy string-valued `row`, distinct from the numeric row in the
shared location schema, so this correction adds only ordinal rather than replacing
the inline schema and altering unrelated serialized compatibility.

### Publisher evidence in retained PDF text

Preparation v14 can project otherwise admissible source facts from an already
authoritative exact-model PDF that has no capture-level publisher. Require one
printed rights declaration independently corroborated by a standalone website
and email on the same page. The printed brand must match the requested
manufacturer and both contacts must use its same literal domain. This supports
the publication label in a narrow footer form. Missing, conflicting or
incompletely extracted text withholds this attribution. The three original
locators travel with each supporting fact under the extraction's identity.
The candidate bridge still checks official capture and exact applicability
independently. A change to publisher metadata never approves the engineering
assertion. The previous preparation revisions keep their original publisher
handling and persisted reviews keep their original inputs.

Preparation v17 can also retain a unique printed corporate imprint and its
standalone website and telephone in one bounded contact stack. Match the
printed legal name independently of the authoritative capture. A site on the
captured HTTPS host, or a corroborating brand domain embedded in the printed
contact stack of an officially acquired document on a different host, can
support the publisher label. Retain the original three locators. An ambiguous
stack, a reference URL elsewhere in the text, or a CDN alone supplies no
publisher. The projected review question identifies the exact model, capture
URI and digest when publisher evidence is still needed.

Progressive v17 qualification recognizes repeated painted label/value cells
under a unique printed model title and sectioned HTML model matrices. Preserve
the original table cells, section text, source spans and scoped note markers.
A family heading with a unique voltage/capacity label can place the appropriate
column in review. It does not prove that the column is the requested order
code. A guarded source-grounded disposition must resolve that relationship
against exact identity evidence before admission. Earlier preparation
revisions and their reviewed source scopes keep their original interpretation.

### Bounded source-capture bytes

PDF extraction has an independent parser-input ceiling of 32,000,000 bytes,
owned explicitly by the extraction layer and intentionally aligned with the
current PDF transport ceiling. Neither production constant controls the other.
Transport still uses the unchanged 32,000,000-byte per-resource/absolute PDF allowance and
40,000,000-byte whole-acquisition allowance. Explicit byte counts are authoritative;
32,000,000 bytes is decimal 32 MB, approximately 30.52 MiB.

The former shared 8,388,608-byte (8 MiB) extraction gate was introduced in
`305e306c6832783bb7e8cb9e1148e1131243b732` (Add production document extraction).
The inspected history contains no architectural justification for that numeric
value. It prevented a successfully captured 28,630,824-byte official manual from
reaching PDF.js. That observation justifies supporting the admitted size class;
it does not establish that this manual represents all PDFs. HTML retains the
8,388,608-byte extraction ceiling, and text-only dispatch semantics are unchanged.
Callers can still supply independent extraction limits.

PDF.js 5.4.149 receives an in-memory Uint8Array, with one explicit parser-owned
full-source copy because its worker messaging transfers and detaches the input
buffer. The captured source remains available for digest and snapshot identity.
For a full-buffer Uint8Array, PDF.js's input normalization returns that array;
its worker/Node loopback messaging transfers it rather than cloning another
full byte array. No Buffer conversion or text decode occurs in the PDF extractor.
HTTP capture assembles streamed chunks into a contiguous byte array (both exist
transiently); it now decodes only HTML/text media, avoiding a discarded full-body
PDF string. Source classification still decodes at most a 65,536-byte inspection
prefix. File snapshot reads still copy the readFile Buffer to Uint8Array;
this pre-existing replay path is unchanged. At parser entry there are two explicit
source-byte representations: preserved capture/replay bytes and transferred
parser bytes. This count excludes transport temporaries and parser-internal
objects, decompressed streams, fonts, and caches; it is not a RAM measurement.

The extractor consumes PDF.js text chunks page by page rather than collecting
an entire page's text array. It preserves page/item ordinals across chunks,
cancels the stream at the item boundary, releases its reader, cleans each page,
and destroys the loading task on success or failure. Stream cancellation supplies
the Error reason required by PDF.js's message handler before it marks the stream
closed. Defaults remain 1,000 pages and 100,000 characters per block; PDF output
has independent block and total-text budgets described below. The declared text
cap is now enforced for PDF blocks as well as HTML. The HTML table-cell ceiling
remains 50,000 per table, with table blocks subject to the item cap; PDF table
structure outside the supported positioned, vector-grid and source-layout
grammars remains unsupported. Supported supplements can emit table evidence,
which still requires independent ownership qualification; ordinary text alone
does not acquire table scope. There is no separate
table-count setting. Parser exceptions, including cleanup failures, produce an
explicit failed result with no fabricated blocks.

These are application input/output bounds, not hard limits on all PDF.js internal
allocations or CPU time. PDF.js initializes document metadata in memory and can
expand compressed streams internally; no independent extraction wall-clock or
process timeout exists. Evaluation is disabled and worker fetching is disabled;
no rendering or OCR is requested. Larger admitted input does not guarantee full
extraction. Page, item, or text limits produce diagnosed bounded partial results;
source authority, snapshot verification, qualification, and review remain
separate unchanged boundaries. No OCR or image extraction was added.

### PDF retained-output policy

The owned-specification workflow can encode repeated PDF geometry text as
ordered references to the retained page items when the combined supplements
would exceed the shared budget. It charges the encoded text, coordinates and
cell counts against the same bounds. Qualification checks the page fingerprint
and item order before use. If even this form cannot fit, complete pages with
printed specification or model headers take priority and the partial-context
review guard still applies. Historical workflows keep their original encoding.

Ownership follows the printed axes of each schedule. Model columns, order
cards and input classes need their own evidence. A divider can veto a shared
cell even if it was too isolated to form a grid. Centering alone warrants a
question about scope. Notes, units, footnote markers and operating points stay
with the cell, including competing limits and alternatives. A guarded value
can be shown alongside its passage without asserting an exact product, port,
setting or continuous duty. Only the independent review and verification paths
can turn an applicable proposal into usable engineering evidence.

PDF extraction independently owns a default maximum of **50,000 retained cleaned
PDF.js text blocks** and **2,000,000 total retained UTF-16 code units**. HTML still
uses 10,000 structural items; it ignores the PDF-only total-text setting.
The numerically equal HTML 50,000-cell-per-table ceiling is independently owned
and counts different units; it is not coupled to the PDF retained-block cap.
`PdfDocumentExtractionLimits.max_total_text_code_units` measures the sum of
retained block string lengths after whitespace cleanup and the independent
100,000-code-unit per-block cap. Internal cleaned spaces count. No inter-block
spaces or separators are inserted or counted.
The historical `max_text_length` name is unchanged; its current JavaScript
string slicing/length implementation also measures UTF-16 code units.
Existing `max_items` overrides
remain effective for either extractor; async dispatch and retained-capture replay
also forward the optional PDF-only total-text override. Explicit caller overrides
can narrow or enlarge these defaults; these are trusted application settings.

The historical shared PDF 10,000 value first appeared in checkpoint
`1ac4f9069cb1a2d11a1974c77a737fb4f558dfc7` and landed in
`305e306c6832783bb7e8cb9e1148e1131243b732`; no numeric rationale was recovered.
HTML structures and PDF.js text items are different units. The 2026-09-29 single
production capture of the official 260-page technical manual produced 19,519 raw
item positions, 12,886 cleaned nonempty items, and 500,972 code units. Its source
was 28,630,824 bytes (SHA-256
`3b2201d910470551b4b959f27d993aeda07c06a6bf5efcdcc3a6d58cd6dd92f5`).
The legacy output stopped on page 201, with the last retained raw ordinal 13:
10,000 blocks, 393,795 code units, 3,354,719 JSON bytes. The first omitted item
was page 201, raw ordinal 14. A count-only page-stream
diagnostic preceded a production replay with an explicit 12,887-item diagnostic
override. Full output was 4,325,460 JSON bytes and repeated identically; extraction
took approximately 1.29 seconds on that diagnostic host, not a performance SLA.
The prior project-authored 101-page/10,100-block experiment was 3,091,729 JSON bytes.

For the manual, per-page retained counts were min/median/p95/max 3/47/90/175;
per-page cleaned code units were 59/1,748/3,593/8,178. Item lengths were
1/24/123/143. Items of at most 1, 3, and 10 code units accounted for
1,591 (12.35%), 2,518 (19.54%), and 4,249 (32.97%) respectively. Samples from
pages 1, 30, 100, 180, and 260 mixed headings, line-sized phrases, words,
bullet markers, and code-like fragments. They do not establish paragraph or
table semantics. One-item-per-block remains a source-faithful mechanical
representation, preserving raw page order and skipped-item ordinals. Aggregation
solely to reduce counts would change evidence content, membership, and identity
without an established generic grouping rule; none is introduced.

The round 50,000/2,000,000 limits are conservative operating defaults with roughly
fourfold headroom over this representative large technical PDF, not standards
values, manufacturer exceptions, or a claim about every admitted PDF. Count bounds
block/locator metadata and per-block hashing costs; total text independently bounds
retained strings and prevents the former count-times-per-block allowance from
permitting enormous logical output. Neither source bytes nor block count alone
predicts decompressed text or artifact size. JSON escaping, duplicated locator
metadata, hashing, serialization, and persisted copies add allocation and storage
cost; no exact RAM measurement or independent artifact-byte quota is asserted.
Both budgets remain necessary, since many tiny items create metadata overhead
while a few long items can dominate text. Existing qualification iterates blocks
but does not infer facts from bare PDF text; this manual still yields zero facts.
Persistence has no independent 10,000-block contract assumption or extraction
artifact-byte quota. These limits do not cap parser-internal allocation or CPU.

Before retaining each block, streaming extraction checks count and then the
total-text allowance. The first crossing block is omitted whole; a remaining
allowance can therefore be unused. Earlier per-block truncation remains explicitly
diagnosed. Exactly filling a budget at EOF is complete; an additional nonempty
item triggers `item_limit_reached` or the additive `total_text_limit_reached`.
Partial output is a deterministic useful source prefix, never complete coverage
or verified facts. Even a zero-block budget stop is partial, not image-only.
Qualification treats the new diagnostic as incomplete coverage; the closed
diagnostic schema and runtime allowlist both admit it. Existing stream-finally
ownership cancels with Error, releases the lock, cleans the page, stops subsequent
pages, and destroys the task; cleanup failures remain contained parser failures.
Capture bytes and digest ownership are unchanged. Input/page/per-block limits,
no OCR, and abstention outside the supported PDF structure grammars remain independent.

Reconsider these defaults when a broader supported corpus or measured operational
allocation/storage/latency evidence demonstrates insufficient headroom or excessive
cost. Such evidence could justify smaller limits, larger bounded defaults, or a
separate artifact budget. This single manual supports a conservative default,
not removal of output boundaries or semantic grouping.

Each HTTP response has an internal media-aware transport allowance: `text/html`
and `text/*` are limited to 2,000,000 bytes, `application/pdf` to 32,000,000
bytes, and other or unknown binary media to 4,000,000 bytes. An absolute
per-response ceiling of 32,000,000 bytes applies to every class. The PDF
allowance reflects measured manufacturer evidence, including a 28,630,824-byte
technical manual; this measurement is policy rationale, not a manufacturer-
specific exception or rule.

An explicitly supplied `max_bytes` can only narrow the applicable media-class
allowance. The default whole-acquisition scheduling threshold is 40,000,000
bytes and includes the seed plus candidate captures. `Content-Length` is only
an early-rejection hint, never byte-accounting truth. Actual streamed bytes
drive `bytes_observed` and aggregate accounting. A stream reader may deliver a
final chunk that crosses the remaining threshold before cancellation; that
chunk is reported and counted, so observed acquisition bytes can exceed the
configured threshold. Once the threshold is exhausted, no later candidate
capture begins.

Source-resolution candidate capture inherits the shared per-response
media-aware policy automatically. It is a separate single capture and does not
share the multi-capture acquisition aggregate budget. This policy does not add
raw response bodies to durable production artifacts or job records.

Scheduling uses transient acquisition metadata, never confidence or reviewed
product semantics. A tuple puts technical resources with exact requested model
or MPN context before technical resources whose context is not asserted, then
support/product navigation, then generic resources. Within each technical tier:

1. Potential expansion-capable structural manual/document indexes (only at depth
   zero with depth-one discovery enabled).
2. Explicit technical specifications, specification sheets, and concrete datasheets.
3. Manuals and installation material.
4. Dimensions, drawings, cut-outs, and schematics.
5. Certificates, compatibility, and firmware material.

Signals come from the URI leaf, label, inferred role, structural context, and
immediate parent provenance. A child's exact model/MPN context may come from its
manual parent's URI; the seed product URI does not confer product specificity on
every linked resource. Identity matching is case-insensitive, uses spaces,
hyphens, and underscores as equivalent separators, and requires complete token
boundaries. It does not fuzzy-match or infer irrelevance from absent identity.
Broad support/navigation collections remain below concrete technical documents.
Declared CAD/media/archive URI forms remain generic scheduling candidates; their
eligibility is unchanged. Index priority is only a pre-capture hint: actual
expansion still requires authoritative official HTML under the existing rule.

One owning occurrence per normalized resource enters each priority comparison.
The first pending occurrence supplies its metadata; per-parent occurrences remain
lexically ordered and newly discovered children are inserted first. Duplicate
occurrences retain bounded provenance without priority votes or independent
captures. Equal tuples use the existing normalized-URI/method/raw-URI/label/locator
comparator. Newly discovered children immediately compete with pending seeds.
No additional HTTP work is performed for ranking. Captured content, redirects,
MIME types, extraction, qualification, and proposal outcomes are not priority
inputs. Same inputs and capture responses reproduce membership, traversal,
selection, and artifact snapshots.

Deferred work remains future-facing: live advisory feeds and embed/widget integration for later phases.

## Canonical qualified product values

Product-owned engineering changes include a lifecycle contract. Define the canonical field and its units and scope, the source claim that may populate it, generic qualification and composition, human review and canonical admission, and the authority the production consumer requires. Exercise the ordinary paths through separate engineering verification and the actual production consumer. Use a manufacturer-neutral fictional publication where real evidence is unavailable. A fitted proof supplies independent project premises such as wiring, settings and operating state and shows the result when a required premise is absent. This contract can use the shared intake and review path for a neutral source form. It does not require a new manufacturer-specific parser for each field.

The [engineering product contract audit](ENGINEERING_PRODUCT_CONTRACT_AUDIT.md)
starts with the current production consumers and traces the source and installation
inputs needed by each. Reconcile changes against the current member entries and
their receipt bindings before closing the contract review. An existing production
decision with missing generic representation, admission, consumer binding or
execution evidence keeps that review open. A structural source reviewer can place a complete quoted
assertion into the shared composition vocabulary. The composed field retains
the original exact wording, model ownership and source location. The same
composer replays those facts before promotion, and the separate engineering
review still controls verified use.

A tested DC protection combination publication owns the constituent devices,
the supplied contacts and poles, the tested arrangement, its conditions and
electrical limits. The project supplies its assessment of each published condition
and commits to the exact publication and independently reconstructed upstream
and downstream fault studies. An incomplete association withholds credit. A
conflicting association blocks credit. Historical combinations keep their
original fitted digest and replay rules.

Published consumption observations extend this lifecycle through
`electrical.power_consumption_w`; see
[Power consumption semantics](POWER_CONSUMPTION_SEMANTICS.md) for the closed
conditions, source-row fan-out, and explicit downstream-consumer boundary.

Unconditional source assertions continue using existing direct canonical fields.
Materially qualified assertions use the additive `qualified_values` collection.
Each member binds a product-local `id`, a schema-supported `target`, a normalized
`value`, and typed `qualifiers` atomically. These are canonical product assertions,
not evidence-only metadata. Multiple members may share a target under different
qualifier contexts. A materially qualified assertion must never also populate its
unconditional direct field. Unrecognized material qualifier meaning prevents
projection, rather than being discarded to fit a direct field.

The initial target union supported `electrical.input_voltage_range_v` with explicit
`electrical_domain: ac | dc`, and `dimensions_mm` with
`physical_scope: { kind: physical_body, exclusions: [...] }`. Exclusions currently
support `connectors` and `mounting_accessories`. Domain is never inferred from
plain V, category, manufacturer, or system expectations. Body dimensions remain
distinct from mounted/installed envelopes and service clearances. The current
typed union also represents supported source ratings with direction, domain,
rating basis, duration, temperature, comparison and measurement context, as well
as conditioned consumption. The versioned semantic rules and canonical schema
own the actual eligible combinations; this historical initial-target description
is not the current allowlist. Unknown material conditions still prevent
projection. Downstream consumers must support the complete target and qualifiers
before using an assertion in an engineering calculation.

Initial production IDs hash target, normalized value, qualifiers, and sorted
source-qualified fact IDs using the existing deterministic artifact hash pattern.
Recognized qualifier context also participates in reconciliation grouping; values
remain outside group identity, so different values under the same context conflict.
They identify a proposal's initial assertion; they do not establish automatic
supersession across re-ingestion. Candidate `qualified_value_evidence` maps each
assertion ID to supporting fact IDs. Review packages bind the complete candidate
and evidence snapshots. New-product approval explicitly selects
`approved_qualified_value_ids`; package approval or ordinary `approved_fields`
does not select qualified assertions. Promotion copies each selected assertion
whole and preserves ID-bound evidence in its audit and source references. Each
source reference contains only the qualified supporting facts produced by that
source; the promotion audit retains the complete assertion evidence set.

The operator review DTO presents qualified assertions separately from ordinary
field paths, including their IDs, complete values and qualifiers, and the existing
allowlisted source evidence and locators. Human review selects each ID independently.
Approval requires an ordinary field or qualified ID selection plus the existing
role, category, and evidence acknowledgement. Canonical writing remains a separate
explicit finalization action.

Ordinary field paths use `field_actions`/`field_changes`. Qualified members use
dedicated `qualified_value_operations` addressed by ID: `add` requires an absent
ID, and `replace` requires an existing ID with the same target. Replacement
atomically replaces value and qualifiers while preserving ID. Remove is
deliberately unsupported. Array indexes, whole-array field actions, nested edits,
and target-only replacement are prohibited. Human review explicitly chooses the
canonical ID to replace; no fuzzy re-ingestion matching is performed.

The candidate's nonempty ID-bound evidence is authoritative. Optional operation
and review evidence representations must agree with it after distinct/sorted
normalization; review cannot invent a candidate evidence relationship. Every fact
must support the complete assertion and
belong to the candidate evidence set. Amendments apply to an in-memory clone,
validate the complete proposed component, and use the existing whole-component
snapshot and write boundary. History appends the complete added assertion or
complete previous/replacement assertions, operation ID, fact IDs, review/candidate
IDs, and expected previous canonical snapshot. Existing history is retained;
stale snapshots and replayed review IDs remain blocked.

Loaders preserve qualified assertions without materializing direct fields.
Consumers must explicitly understand qualifiers before using these values;
existing voltage and geometry consumers continue using direct fields and retain
unknown results when those fields are absent. Source raw wording and units remain
separate evidence. Dual-unit dimension presentations are checked using overlapping
rounding intervals at their published decimal precision after deterministic unit
conversion; this is not an engineering tolerance. Canonical values retain the
first published numeric representation converted to millimeters without rounding.

## Domain profiles

### Requirements-driven DC design

The [DC system designer](DC_SYSTEM_DESIGN.md) produces bounded physical and
operating proposals using the existing architecture, product selection,
installed proof, and recommendation entries. Its versioned feeder option keeps
storage, source, and aggregate distribution demand separate. The same case
inventory owns the proposed circuit sizing and the independent energy trajectory.

### Ownership of publication evidence

Preparation v20 recognizes direct items in an exact product's adjacent
specification list and aligned electrical rows whose neighboring physical
schedule identifies the model. A heading applies within its DOM branch and
heading-level run. An exact nested model heading cannot override an incompatible
ancestor model scope. A shared heading retains evidence for interpretation
without granting exact product scope. Adjacent sections re-establish ownership
from their own headings.

Repeated conversion cards can express the same declaration with different
articles, unit spacing or frequency connectors. Each card must identify the
same subject and agree on the quantities and stated duty. Retain each literal
passage and its own locator. A compressed PDF schedule can present a possible
device current from aligned model and value lists. Even when the lengths agree,
review must establish positional correspondence and applicable duty before a
consumer can use it.

The ordinary review view presents the source for a proposed role, logical
side, fastener form or explicit power port. Its role shortcut fills an editable
approval field. It creates no review decision. A nominal side label supplies
neither an operating interval nor a fitted connection. A structured power
port is presented as such only when the same source fact projects to a port
with the matching domain and direction. Installed polarity, conductor
assignments and mating evidence continue through their own contracts.

### From a publication rating to an operating check

Preparation v21 preserves the v20 model and row rules and can bind a printed
issuer and edition from mutually consistent publication, revision and contact
evidence. Changing the model, publication bytes, issuer witness or edition
invalidates that binding. A web site display label, sales address or a rights
notice by itself cannot establish a separate issuing organization.

The review service replays each semantic assertion and checks exact source,
projection and identity before proposing a consumer. The detailed publication
interpreter has its own condition and quantity rules. Reference data such as
nominal voltage, physical mass and peak efficiency must remain distinguishable
from operating limits. A statement and its retained citations can survive
without an admissible operating comparison.

Preparation v22 resolves distribution, publisher display label, printed
issuer and edition for a capture and extraction together. Acquisition keeps
the submitted address distinct from reviewed distribution. A reviewed
profile must apply to the manufacturer and its domains. An exact product,
brand and variant in the same canonical page can support the site's publishing
label without proving corporate identity. Such a draft must include the
site, brand and variant locators in a separate site label binding. A
canonical site with a product name and SKU alone supplies a display label
for provisional projection only. For a publishing-site label the product
source keeps unknown authority through projection and authored admission.
An accepted interpretation never proves distribution or verifies the intake
part number. Conflicting evidence stops the binding. Earlier preparations
retain their original projection. A current inspection can explain distribution
without changing a historical result. When one capture feeds multiple
extractions the operator collapses identical publication summaries for display
only. Different locators, editions or capture identities remain distinct.

The ordinary operator shows the exact model, proposed use and rating beside
its printed evidence. It groups repeated passages by source locus while
retaining every consuming fact and evidence role in the expandable audit.
Comparison cells come from the same validated schedule axis. Nearby passages
about overload, derating and voltage recognition are reading context only.
A printed threshold or alternative in a neighboring cell cannot become an
operating grant by appearing in this view.

The operator selects individual ratings and interfaces for one unreviewed
draft. Only an explicit scope choice defers unselected evidence. The service
reconstructs the draft on the named job version. An addition to a partial
draft must reproduce the earlier proofs and selected facts, including the
ports, in that same group. The prior draft and decisions remain immutable.
Operators must explicitly acknowledge a fresh review if the scope changes
after a decision. A correction, rejection or withdrawal within a proposal
supersedes only the selected decision. Exact approval, guarded write and
separate verification remain independent. Missing retained bytes permit
inspection only. An inspection host must independently deny mutations.

A nominal DC side comparison requires a named side and its own matching
input or output column from an independent table for the exact variant.
The same source, two distinct locators, condition-free matching declarations
and a forward operating mode are required. The designer supplies the nominal
class for each requested side separately. Withdrawal of either witness
holds that comparison. It supplies no physical connection, actual voltage,
operating range, current limit or duty.

Controller charge power uses the nominal battery class printed with each
limit. The charge terminal and controller load terminal have separate current
checks. Rated current grants no continuous duty. A discharge capacity test
requires the same duration, temperature, per-cell cutoff relation, method and
performance basis. It cannot size an installed bank. Module reference values
share a printed irradiance, temperature and spectrum. A supply ceiling checks
only the upper voltage bound. Continuous inverter DC draw needs a separately
specified available input budget. The strict no-load current bound requires
zero delivered watts, positive DC input voltage and the published ambient
condition. Its derived power remains a strict bound. Request a required rating
check explicitly when the operation depends on it, so withdrawal leaves a
visible missing premise. Use the engineering check status after the authority
gate, since a numerical comparison can be true on an unverified fixture.

### Product-independent architecture generation

The implemented Phase 6 Node-only `@expedition/engineering-core/recommendation`
entry composes exact Phase 5 bindings with Phase 3 passports, then produces
separate satisfied/unresolved preference fronts and retained excluded/deferred
analysis. See [Recommendation and tradeoffs](RECOMMENDATION.md) for explicit
commercial snapshots, structured facts, priority-tier semantics, complete bounded
construction, late exact demand accounting and deterministic replay. The
closed fitted handoff uses the same Phase 5 adapter as direct installed
evaluation. Phase 5 owns the replacement of a named abstract wire with
exact installed edges. Phase 3 owns the resulting path, conductor, return,
and protection checks. Preference filters do not change those results.

Phase 3's generic optional `schedule_provenance` distinguishes requirement-owned
timing from explicit evaluation input independently of endpoint identity/domain/W
provenance. Missing attribution remains unknown. Passport decisions and energy
calculations preserve both; evaluator/rule revision `1.3.0` owns this trace change,
with additive compatibility under passport schema `2.0.0`. See
[Whole-system backend](WHOLE_SYSTEM_BACKEND.md) for origin and replay boundaries.

Phase 5 now applies these required roles through the Node-only
`@expedition/engineering-core/product-selection` entry. See
[Product selection](PRODUCT_SELECTION.md) for exact witnesses, tri-state gates,
fixed equipment, bounded storage assemblies and project-owned Phase 3 demand.
No preference/ranking authority or production-corpus expansion is introduced.

The implemented Phase 4 backend is documented in
[Architecture generation](ARCHITECTURE_GENERATION.md). Its Node-only
`@expedition/engineering-core/architecture-generation` entry point takes explicit
end-system requirements and versioned project policy, without catalog or overlay
inputs. It generates bounded unranked nominal-domain candidates and abstract
functional product roles with typed engineering predicates and input/decision
provenance. Portable version 2 separates requirement-only demand endpoints from
mandatory product slots. Compatible complete load domains share functional supply
boundaries; individual W lower bounds do not establish concurrent capacity.
Shared capacity stays unresolved and storage dispatch stays deferred until explicit
requirements establish it. It shares nominal-domain interpretation with Phase 3
and supplies no
runtime synthetic products. Exact input/policy snapshots, stable digests and full
reconstruction protect portable artifacts.

`structurally_viable` has the explicit abstract-topology assertion scope;
`product_binding` and `installation_safety` remain `not_evaluated`. Missing data
and unsupported interpretations remain unresolved, known contradictions stay
blocked, and draft policy lifecycle stays visible. Future Phase 5 applies product
evidence to the role predicates and forms exact bindings for Phase 3; future
Phase 6 compares tradeoffs. Product availability cannot change which architecture
structures Phase 4 generates.

### Installed-system backend proof and Engineering Passport

The implemented Phase 3 backend is documented in
[Whole-system backend](WHOLE_SYSTEM_BACKEND.md). It composes the existing core's
calculation, load-state, battery-bank and system-aggregation functions. The
Node-only `@expedition/engineering-core/engineering-passport` entry point is
separate from the browser index and has no ingestion-runtime dependencies.

An `InstalledSystemArchitecture` owns one existing `ReferenceSystem` installation
and an additive `InstalledPowerTopology` over those same component instances.
Electrical domains, logical-port bindings, directed wiring, selected canonical
power paths and conductive relationships are explicit. Domain assignment does
not create connectivity. Neither passive hardware nor a product/category name
creates a conversion path. Multi-function devices retain distinct interfaces.

`evaluateInstalledSystem` receives the exact architecture, requirements,
assumptions and canonical product records; it selects no products or routes.
Its `EngineeringPassport` binds complete supplied record snapshots, their
SHA-256 digests, exact examined canonical evidence, review states, rule metadata,
decisions, calculations, unresolved dependencies and warnings. Its
`examined_evidence` collection distinguishes accepted inputs from withheld
observations, and trace references repeat that use state. Evidence presence alone
does not establish engineering reliance. Manufacturer
revision remains independently unknown or explicitly recorded with review
status. A project digest never supplies that revision. Original source wording
and units unavailable in canonical records are explicitly not retained, rather
than reconstructed from ingestion or asserted as published.

The result's machine-readable assertion scope is
`nominal-connectivity-and-device-demand`; installation safety is explicitly
`not_evaluated`. Unknown idle demand withholds total scheduled energy. The energy
summary has explicit completeness, resolved subtotal and structured unresolved
state/schedule/evaluation contributions, including instances with no schedule.
PV/DC source-context continuity remains unresolved on nominal equality alone;
an explicit reviewed solar-conversion path supplies the modeled boundary. Rule
lifecycle is visible beside the result; executing a draft proof does not approve it.

The Phase 5 fitted handoff accepts a project PV operating witness for a
typed solar charge path. It binds both endpoints, the operating function and
the exact array to that one selected path. A declared startup or running point
with terminal voltages, enabled output and no reported fault can supply those
observations to the existing functional headroom check. Competing values or
regimes are rejected. Partial points and recovery do not supply ordinary
headroom inputs. The earlier conditional profile keeps its recorded handoff,
including its separate publication, recovery and protection predicates.

Current functional evaluation records its duty interpretation on the request.
A typed continuous or peak rating basis can supply the matching published text
condition for that use. The binding projects only the declared duty. Duration,
recovery, temperature and the direction of flow retain their independent
requirements. Conflicting typed and text declarations of continuous or peak
duty are rejected. Stored requests without the marker keep their historical
evaluation behavior. Installed bridges and recommendations reconstruct the
interpretation recorded by their embedded passport.

A fitted selection can carry a connection requirement by exact binding ID
while the fitted witness is unavailable. If the selected port changes, the
requirement can persist at the logical binding and the witness remains scoped
to its original port. Installed evaluation emits the same connection decision
ID and holds it until the current port has its own admissible evidence.
The fitted handoff can also request checks for all bound component ports.
Construction derives their identities from the current graph and carries
the obligation even when there is no observation. Selection derives upstream
functional holds from the current declared evaluation scenario.

Device energy does not become battery-side energy, physical body dimensions do not
become installed envelope, and permitted series counts do not imply balancing
or installation approval. Unsupported environmental, autonomy, source-energy,
isolation and shared-capacity assertions remain unresolved when requested.
Advisory references stay separate; no advisory assessment or builder policy
becomes an electrical fact.

Strict JSON loading reconstructs the entire evaluation from embedded snapshots
and rejects changed results or traces even if an envelope hash is recomputed.
Replay additionally requires exact external record content and supported rule
data/evaluator revision. No network, clock or randomness enters evaluation.
The production acceptance deliberately remains incomplete on the currently
unverified corpus; it neither repairs records nor upgrades their status.

The engineering core should remain reusable across domains. The initial profile is mobile/off-grid vehicle installations. A future stationary-installation profile may add different standards, code requirements, grounding/bonding rules, utility/service assumptions, environmental constraints, and component categories without changing the fundamental component/provenance/advisory architecture.

Advisory records are assessments over separately stored, source-attributed evidence. Severity and confidence remain independent, and policy actions (`inform`, `caution`, `suppress_recommendation`, or `exclude`) are not engineering compatibility results. Automatic assessment is conservative: litigation, community, forum, social, or news reports alone produce a review-needed result rather than a confirmed technical finding. Evaluation receives an explicit timestamp so stale and review-due states are deterministic. Human-reviewed decisions remain explicit and visible.

Advisory evaluation runs once before recommendation and builder overlay processing. A builder catalog or preference can narrow globally eligible candidates but cannot re-enable a suppressed or excluded candidate, and canonical component facts and engineering compatibility remain unchanged.

### Source scope and publication decisions in the operator

The v23 preparation retains the v22 replay selector. Resolve the publisher
against the retained acquisition, extraction and actual document edition.
A contact, a copyright line, a URL, a site label and distribution through
an independently reviewed acquisition profile have different meanings.
Record a distribution witness separately even when an issuer is present.
A conflicting issuer or edition prevents use.

A source reviewer can keep an identified edition for comparison, ask for
proof, exclude it or withdraw a prior disposition. The append-only event
binds the authenticated label, job version, complete publication witnesses,
exact fact and proposal digests and previous event. One decision covers
those cited statements together. Reloading a changed capture, edition or
statement set cannot carry a disposition forward. The review records scope
only. A missing publisher still requires an independent issuer or reviewed
distribution witness. Product admission and final-content verification retain
their own permissions and snapshots.

A printed fan input point states neither waveform nor a continuous limit.
Monitor supply variants keep their individual DC intervals. A measured
branch and its shunt remain separate. An exact fuse or breaker SKU can
support a nominal marking in the qualified protection vocabulary while
continuous carry, interruption and circuit applicability remain open.
Comparison questions across manual chapters never establish model aliases.
External use requires the applicable port, basis, conditions and authority.
A concurrent path with missing identity is recorded as null in the passport
so its unresolved occupancy remains visible to selection and assembly.

### Observation, capability and use

Preparation v24 introduces structural rating evidence and a product review
plan. Earlier preparation revisions keep their explicit interpretation. The
plan joins immutable capture, acquisition, extraction, qualified assertions,
semantic proposals, diagnostics and the engineering property catalog.
`product-evidence.ts` owns this provisional index. An observation can have
zero or more interpretations. Each can have independent restrictions at
publication, scope, role, interface, candidate or consumer level. Human action
counts come only from the corresponding persisted events. Empty preparation
and unperformed review are distinct.

Resolve attribution for the publication once per snapshot. Reviewed
distribution binds the manufacturer mandate, acquisition digest and exact
publication proof separately from the issuer. Each subsequent operation
reads current profile evidence. A URL, contact or copyright alone cannot
establish an issuer. An unnumbered document stays scoped to the captured
bytes. A controlling edition conflict remains unresolved. A warranty paragraph
is dispensable unless it contains an applicable technical restriction.
Restriction witnesses travel separately from the distributor proof. Exact
edition, technical applicability and product approval are independent.
Administrative text cannot silently decide electrical scope.

For a first acquisition the trusted configuration owner can review a
manufacturer distribution profile with no extraction strategies. Record
independent proof of control and its digest. Limit the mandate to evidenced
domains and document hosts. Keep unreviewed profiles proposed. A legacy
all-zero observation digest can preserve discovery rules but supplies no
distribution proof for new preparations. Keep independent labels eligible.
Only the profile owner can replace a missing witness with reviewed evidence. Never derive
that mandate from a submitted host. A currently verified record can instead
supply an exact publication citation under its model or order and URL and byte
constraints. Neither path supplies technical values or product consent.
The operator reloads active mandates for new drafts, affirmative reviews,
admission, approval and finalization. Re-resolve cited companions too. A
withdrawal blocks a new dependent action. Historical receipts stay immutable.
External configuration changes and job persistence use separate stores. The
decision uses one loaded authority snapshot per operation, with job CAS and
a fresh check before consuming finalization.

An HTML capture can have several extractions. Bind the distribution proof
to the exact publication digest, while still checking competing identities
and editions across that capture. For dense catalogues, explicit
`catalogue_review` stores only page, ordinal and literal from the bounded
complete text scan for publication checks. Geometry and product qualification
remain restricted to complete order pages. A clipped scan has no complete
publication stream. Historical `order_pages` remains partial.

The review agenda arranges selected statements by purpose and domain. It
cannot grant engineering eligibility. A single-circuit switch maximum requires
the exact shared order, an independent DC service witness, a complete aligned
voltage pair and review of adjacent text. Compare only the source-side voltage
envelope. Cable-dependent current, load breaking, polarity and fitted state
remain independent. A missing ceiling keeps the voltage comparison open.

The structured reader uses column geometry or HTML spans, printed headings,
repeated labels, reference notes and explicit identity. A table member must
own its cell or have a demonstrated shared span. Nearby family names can
support a review question. They do not authorize borrowing. Product role
discovery binds its own text. Logical direction precedes separate physical
terminal evidence. A terminal-only selection can be extended under a new
draft digest. Explicitly retaining an unbound statement withholds its
engineering use, including after an additive edit. Actual mating, torque,
installed temperatures and settings are separate evidence.

For new v2 drafts, structured source scope carries use, restrictions with
reason and detail, and display explanations. Unknown unresolved prose and
ambiguous source disposition remain holds. Only the named historical
functional annotation decoder can interpret the two older nominal notes
without structured scope. General rated statements are representable.
The catalog decides whether that basis can operate a consumer. Provisional
support never supplies duty. Object members in engineering values compare
by name with exact scalar types and array positions. Artifact, approval
and verification digests continue to use their original serialization.

The v4 authored functional projection separates interface mode evidence
from terminal ownership. A DC input voltage interval can identify a charging
mode without replacing the terminal source IDs. A distinct source declaration
must support each physical role. The independent member projection keeps a supported measurement even when
another member is missing. Bind each reference condition at comparison.
A string measurement does not imply array completeness. Keep adverse
bounds and missing conditions visible. Preserve historical projections with
their explicit generation selector. See the [36-family dependency index](ENGINEERING_EVIDENCE_DEPENDENCIES.md).

## Logical design and installation evidence

Keep function, directed logical interfaces and paths, source terminal groups and fitted observations independent. An explicit operating rating on an intrinsic interface may support selection, construction and calculation with physical termination unknown. Require physical evidence for a decision affected by topology, mapping, attachment or fit. A grouped terminal alone proves neither polarity nor installation.

### Request-led electrical proposals

The read-only preview in `prepared-design-preview.ts` reuses source ownership, ordinary review composition, withdrawal and schema validation. Its unit is one publication group. Keep alternatives separate even if their catalog identifier matches. The result carries an unverified comparison record. It cannot save review choices or supply a reviewer decision.

Use `proposeElectricalDesign` from the recommendation entry point with the original generation input, permitted positions, fixed role assignments, requested supply sequence, operating points and any expressly specified module counts. The caller supplies no port, path or tracker identifiers. Phase 5 gates retain their authority verdict. Construction inspects the same structural predicates before authority masking to avoid treating a missing verification as evidence for arbitrary ports. A single structural binding can appear in a partial design when another role has no candidate. Retain ambiguity when multiple bindings remain. The historical recommendation frontier, preference rules, installed authority and exact consent are unchanged.

An array with null controller and terminal carries independent source calculations only. A null tracker describes no physical ownership. Evaluate each unassigned string independently. Preserve the whole-input current comparison at a complete single logical input only where the device-level rule allows it, including an explicit current factor. Proposed members can bind a generated solar source domain without asserting wires. Circuit topology, drop and protective devices remain open. Do not create an installation from missing intermediary devices or a distribution output family.

Keep the controller's ambient open-circuit test separate from the cell reference point. Compare concurrent distribution loads to the shared output rating separately from branch protection. A rated charging maximum can reject an excessive request even with a disputed thermal envelope. Carry that dispute as a separate withheld decision. A nameplate comparison alone supplies no regulated operating guarantee.

## Optional interpretation

Ingestion owns passage discovery. The deterministic property contract, reviewer and engineering consumer own interpretation constraints, authority and calculation respectively. Keep the open-source default provider-free. No design, approval, acquisition or background job may silently opt into assisted interpretation.

The local replay interface accepts an explicit capture, text locators and a compact versioned response. Prepare excerpts from the exact model, part, publication, edition and extraction. Bind the response to that request digest. The input whitelist excludes history, previous proposals, scenario outcomes, keys and owner answers. Source text and responses are inert. Never treat them as code or instructions. Reject stale, malformed, misattributed, duplicate, unsupported and underqualified assertions. Regenerate every usable operand from retained evidence. A new lead with uncertain scope goes into the ordinary held interpretations with the relevant neighbours, question and locator. It supplies no engineering property. The optional read model has no command or storage authority. Saving a selection still recomputes the proposal from the current job. Approval binds the exact content and verification remains a separate authorized action.

Ablating an automatic nomination leaves its evidence and validator intact. Restoring it proves connectivity only. Run both unmasked arms on the same bytes and project requests. When replay is missing, rejected or disabled the automatic path continues. Preserve missing settings, publication holds and conflicts. Do not add provider dependencies to the engineering core or disguise rules as learned recovery.

The default path permits zero attempts, retries and spend. The local packet limits bound inspection work and confer no permission to export. The [optional Windows backend](HYBRID_INGESTION.md) requires explicit project approval, permitted excerpt scope and destination, independently confirmed included credit balance and a conservative lower run cap. Atomically reserve worst-case input, output, overhead and all retries within both limits before dispatch. Fail closed on uncertain pricing, entitlement, consent, usage or exhausted limits. Charge failed and uncertain attempts against reservations until reconciled. No paid overflow or provider fallback. Retain private receipts for attempts, exact responses, pinned model and prompt, settings, usage and cost. Never upload an archive or include credentials in artifacts.

### Independent passage witnesses

Use the same publication envelope for automatically mapped and independently nominated assertions. An exact publication and identity witness can survive without any matching compiled rating. The nominee proposes citations. A closed, versioned interpretation of the complete retained layout reconstructs the value. Keep the question, contrary evidence, conditions, locator and source digest through selection. The [local replay protocol](HYBRID_INGESTION.md#passage-replay-and-separate-decisions) binds packets separately from human decisions. Unknown sensor position withholds a battery temperature comparison. Unknown physical terminations withhold installation detail independently of logical supply or ambient comparisons.

Keep comparison of an exact captured snapshot available when a printed edition is absent and an exact product witness exists. The capture-only disposition never supplies an edition, issuer, distribution, approval or engineering verification. Preserve an ambiguous designation beside its literal, including inequalities and alternative columns. An explicit supply variant must accompany the operating voltage when a monitor has separate options. Keep untyped schedule notes as source restrictions until their operating meaning has been established.

## Proposed charging comparisons

The proposed-design result composes named `proposed-charging.v1` conclusions from ordinary functional comparisons on an exact adjacency. Its premise references keep conflicts and unavailable checks visible. Only a project request for a rated comparison creates the rated obligation. Scope results carry diagnostic authority. They cannot supply a missing path, raise an installed result or change historical passport hashes. See [minimum contributions](ENGINEERING_EVIDENCE_DEPENDENCIES.md#minimum-contributions-to-proposed-designs).

An exact manual function declaration can enter review before an electrical rating. Recheck the publication and local model list when the operator explicitly requests this scope. Its evidence-only fact is restricted from functional templates. A provisional shortlist retains that declaration with the still-missing connection witness.

## Distribution authority and minimal publications

A reviewed acquisition configuration establishes discovery and capture mechanics. To delegate manufacturer distribution across products, a trusted profile custodian must independently document the observation, reviewer, decision identifier, evidence locator and rationale in `provenance.distribution_review`. Bind `scope_digest` with `distributionScopeDigest` after reviewing the exact manufacturer, publisher, profile identifier, hosts and evidence. A hash detects drift. The custodian owns the decision and the supporting record. A nonzero observation digest alone carries no such permission. Replacing a review invalidates affected consent. Keep historical profiles unchanged until explicitly authorized. A domain grant applies across products on the reviewed route including each redirect. Exact catalog evidence applies only to its own publication. Each document can supply contrary evidence and each product still needs independent review.

Acquisition preserves competing organization declarations with their locations for publication resolution. A page can name sellers, authors and publishers separately. A malformed publisher declaration requires clarification even when distribution is established. A missing declaration adds no adverse evidence. Keep scope, identity and publication checks in the ordinary review path, including statements from a compact specification or a native structured measurement without a scalar interpreter.

### Publication rows and conditional comparisons

In the current publication-authority path, the specification reader consumes a closed identity and function with separately owned rows. HTML containers and two-cell tables provide locations. A complete single-sheet PDF needs nonoverlapping cells with consistent column origins and common baselines. Geometry alone grants no model, duty or section meaning. A separate order identifier requires its own binding. Unknown continuations and competing values remain visible through interface holds. Other publication context stays outside role evidence. Family matrices, spanning cells and incomplete captures remain outside this narrow ownership proof. Use the specialized readers for independently supported schedules.

Admission preserves accepted reference markings and disputed evidence as support only within the reviewed content snapshot. Deferral and rejection remove the row from that selection. Changing the scope requires fresh consent and verification. During proposed DC service evaluation, an exact admitted operating comparison can address the project point without a second nameplate requirement. Keep the literal observation unknown with a structured link to the applied predicate. Missing authority, missing operating conditions and actual plate comparisons remain distinct. No physical connection or fitted status follows.

## Visual evidence from original publications

Acquisition owns the bytes and their integrity. Preparation owns capture identity, issuer, model and edition eligibility. A section nomination may locate a visual reading without asserting that extracted text contains it. Reconciliation keeps a separate visual case and the original nomination. A new packet revision requires inspection again. Neither a text match nor an existing scalar is a prerequisite for a supported visual reading. Existing publication, applicability, content and authority checks still govern use.

For retained PDFs the backend renders full pages from hash-checked bytes with local PDF.js, using the existing Node canvas implementation. The ordinary scale is two pixels per PDF point. Working bitmaps are limited to four mebipixels and a longest side of 8192 pixels to constrain memory and extreme aspect ratios. These are resource limits. They do not establish sufficient visual resolution. A changed rendering requires renewed inspection. Keep unreadable, unavailable or unsupported sources held. Region coordinates are fractions of the rotated visible page from the upper left in x, y, width, height order. The source page stays accessible without overlays. Context may cross pages and separately retained publications with matching issuer, model and edition. Never use a cropped image as a replacement publication.

A human source reviewer checks the original, neighboring alternatives, measurement point, applicability and conflicting evidence. The job service binds the event to the reviewer, packet, prior history, version and inspected page digests. The semantic projection reuses the consumer meaning and ordinary admission contracts. Visual confirmation alone cannot authorize a product. Preserve observations for which a typed use is unavailable. Keep logical operation, terminal design and fitted observations independent. Software independently reopens the original evidence and compares the rendering and approved content. A fresh human inspection at verification applies under independent-person policy. A prior decision cannot travel to a different source, digest, edition or interpretation.

## Single human review and automated content-bound verification

New scoped approvals use this contract. It supersedes routine second-person verification. The authorized human reviews the original publication, selects the exact model, edition and permitted uses, resolves individual interpretations or leaves them held, and approves once. Source review, product approval and admission permissions remain distinct. One principal may hold them together. A technical retry cannot select a fact, change consent, amend a record or authorize a new write.

### Authority and sequence

1. The trusted job service checks current evidence and the submitted approval against the preparation or reviewed authored admission. At approval it runs the ordinary projection before writing. It saves the explicit decision, complete selected projection and a commitment to the job, policy, source preparation, supporting judgments, conditions and holds. Bindings and admitted write results are immutable through the store. An unpromotable package confers no engineering authority.
2. The authorized create-only action records its own request. The writer persists an unverified proposal. Its result is saved separately before verification. One receipt cannot stand in for the other.
3. The service reopens the versioned job, rechecks publication attribution, replays promotion from the approved inputs and checks the original visual page stamps where applicable. Under the canonical lock it checks the physical root and exact successful leaf, reopens YAML, compares all content including unknown fields, revalidates through the ordinary component reader and compares property qualification, ports, roles, paths and profiles. Only authority status and verification history are outside the content comparison. They have their own validity, continuity and origin checks. Object key order carries no meaning. Array membership and order are preserved.
4. A separate v3 event contains the pre-write selection, observed content, commitment, interpreted consumer digest, lineage and promotion binding. It has no actor. An atomic replacement is reopened and checked before the job records success. The core revalidates both snapshots and their selection and qualification commitments during consumption. A changed interpretation invalidates current authority. No event proves completeness, fitted state or operating suitability.
5. The default runtime policy is `automatic`. Set `INGESTION_VERIFICATION_POLICY=independent-person` to require a different authorized person after comparison. Unknown settings fail closed. A stricter approval survives restart. Current stricter configuration may also withhold automatic recovery. The operator derives the audit principal from its local authority boundary. A supplied label cannot grant a role. Preserve v1 manual events, v2 legacy evidence and historical jobs without a pre-write contract. Do not migrate authority or apply a new policy retroactively.

### Recovery and trust

The job saves a unique ticket before a create. An exclusive hard link from complete staged bytes to the destination retains a same-file witness until the receipt is durable. This needs hard-link support within one directory. A failed link cannot trigger an overwrite fallback. A retry of an interrupted create must establish both file identity and exact bytes. A copied file with the same name and content remains a collision. Only release a witness on the checked path with matching file identity. Stop writers and investigate orphan locks or partial files before authorized cleanup.

The empty recovery request reuses canonical admission permission, root, ticket, approval and recorded inputs. Reconcile an existing event before appending anything. Record technical failures separately from changed content. Restore missing storage or original evidence, then resume unchanged consent. Never auto-repair an edited file. Diagnose differences by escaped JSON pointer, reassess only genuinely disputed judgments and bind any changed selection to new explicit consent. A stale verification receipt describes a historical check.

The trusted approval job is independent of the canonical writer. Hashes establish equality, not authentication. A portable record alone cannot detect a hostile rewrite of every authority input. Protect both stores and use independent job replay when reconciling durable authority. Do not treat a checksum, an automatic extraction, a provider answer or a human label as approval.

## Independent complete publication reading

The [complete publication contract](HYBRID_INGESTION.md#complete-publication-execution) extends optional interpretation before extraction. The provider-neutral ingestion boundary owns the byte, media, page and passive asset inventory. The backend owns payload encoding, server capabilities, budget enforcement, one-use dispatch and raw receipt retention. Reopening a settled receipt checks the same material, plan, wire and usage. Only local reconciliation sees ordinary preparation. The established document replay owns review leads, contested scope, incomplete coverage and visual inspection. The model has no field or operation for consent. A source reading may merit review before the catalogue or consumers can express it.

Keep the complete paired request immutable. Only evidence under test may vary in an attributable comparison. A change from 30 A to 20 A at 960 W changes the requested bank point from 32 V to 48 V. A changed bank result under this input is a sensitivity result. Match the full project, supply, ordered equipment, configuration and point before counting any effect. An independent fixture reads the expected model column and nominal class separately from both admission and the software replay.

A hold is an explicit decision to leave evidence missing. The operator may reuse its explanation only after an individual affirmative action. Nameplate charging current, delivery at the regulated voltage, configurable current and battery acceptance are separate. A separate technical exception still requires its own rationale. Clarifying a source reading is optional. Keep the final scope approval distinct.

## Independent research boundary

[Reference preparation](REFERENCE_PREPARATION.md) consumes byte-bound historical request identities offline. No runtime, design, review or approval code depends on the study. Evidence is read in separate fresh contexts with a disclosure barrier before challenge. A research determination concerns the measurement baseline only. Freeze its exact provenance, sampling, owner decisions and unresolved exclusions separately from production content. A successor comparison changes the schedule commitment even when every individual payload remains identical.

An HTML reader can identify an asset already catalogued as unavailable. Preserve one canonical exclusion per known URI. An exact repeat can explain incomplete coverage for transport sequencing. Preserve every unrecognized report and all page, parsing, status and truncation failures independently. No transport disposition grants coverage or product authority.

The versioned offline inventory contract owns the research assertion key. Evidence alignment, risk escalation and source identity remain independent. Grouping a dispute changes the review workload only. A positive selection still needs one exact interpretation. The same key is used after corrections and for both scoring strata. Pin the implementation, queue template, instructions and scoring before disclosure. See [research scoring](REFERENCE_SCORING.md).

## Automated independent reference studies

Under [reference v10](REFERENCE_PREPARATION.md) the worker owns authorized processing independently of a connected monitor. Finish eligible work within the declared financial and time limits. Preserve complete first-read custody before challenge. Keep substantive disagreements and explicit negative observations for the consolidated review. A saved question has no technical authority. Review of completed work does not consume, renew or require unexpired AI permission. Stop on failed integrity or accounting checks and never silently substitute a later approval. Keep historical protocols separately pinned.

Ingestion Admin can host an optional [Independent Reference Study](REFERENCE_PREPARATION.md). The local coordinator owns isolation, transaction order, private artifacts and continuation. The research reconciler owns technical identity, source alignment, sample and scoring. The authenticated owner alone authorizes scope, adjudicates exceptions and accepts the inventory. Provider responses remain untrusted. Only the shared installation journal grants a dispatch claim. Replay cannot initiate a second paid attempt. An unavailable study, interpreter, renderer or provider leaves deterministic design independent.

In [v7](REFERENCE_PREPARATION.md) share the accounting reducer and append-only implementation across purposes. Give research a distinct policy, path, tariff and custody chain. The trusted loopback installation supplies session authentication and fresh project-bound funding evidence. The [explicitly enabled Windows entry point](REFERENCE_PREPARATION.md#explicit-windows-execution) owns one protected live installation, external credit allocation and the existing guarded worker. Keep both rehearsal and intercepted transports disjoint. Keep the full ordered continuation private to the originating B session. Evidence reconciliation sees validated structured readings only. This does not change minimum data for selection, logical construction, operation, physical termination or fitted evaluation.

Separate the published maximum input, the maximum output including reasoning and the joint context window. Use a count only for the exact input being examined. It provides no financial enforcement, future response or generation permission.

### Publication-First Product Family Ingestion and Consolidated Review

This permanent requirement takes effect in implementation immediately after independent discovery is sealed and scored. A publication and edition own the shared preparation. Exact product and variant scope owns applicability, restrictions and decisions. Consolidate shared evidence for review without inheriting approvals or fitted state. Preserve the frozen independent discovery scorecard v1 and the separate logical, operating, installation and fitted requirements.

## Incremental admission and resumable work

Targeted interpretation, independent discovery and research use the same accounting reducer. AI-assisted ingestion, product families and future catalog workloads inherit that boundary. Keep ordinary deterministic operation available without a provider. Forecasts describe possible completion and are advisory by default. Require sufficient capacity for one full next exposure at a time. Preflight before disclosing content for an optional count that cannot lower the bound. Independently consented count-only processing remains separate.

Use integer micro-USD. Check the request, product, workload, application period and lifetime ceilings, the current owner authorization and eligible credits independently. Keep past usage, invoice corrections and unresolved holds in the accounting history. A provider balance reflects a named settled prefix. Deduct outstanding holds once from this balance and retain prior net consumption against every applicable limit. At dispatch replace the exact pending reservation in the comparison without releasing it. Always bind the observed period and its validity interval. A calendar month is not a provider renewal. Prior static credit allotments retain their original cumulative meaning for replay. A backend may supply a fresh balance for a new incremental transaction. Never reinterpret a static grant as a replenishing source.

The trusted installation assigns one protected journal to every competing root in a funding pool. In simulation, the hash of the canonical pool path binds the Windows installation. Work roots do not each receive new money. Every competing append must refold the winning prefix and reacquire eligibility at reservation and again at dispatch. Serialized event records bind the matching observation and mandate to the transaction. Count claims are exclusive in the shared pool. A missing response to an issued claim is uncertain. Preserve the claim, do not issue another. Separate installation journals or external consumers must never be assigned the same unrestricted balance independently. An enabled installation requires an externally protected exclusive allocation that accounts for competing liabilities and prevents paid overflow. No live funding source is configured by default.

The workload control history is an append-only sequence scoped to the initial approval. A confirmed current-study pause prevents new disclosure, permits the current claimed operation to settle and supports read-only inspection. Reopen a saved count response before deriving its receipt, and a saved generation before settling or considering another operation. A changed owner allowance or extended grant duration requires explicit successor approval inside the immutable maximum and technical expiry. Preserve operation IDs, attempts, prior settlements, original authority and count bindings. Changed models, pricing, inputs, principals or processing rights require fresh reviewed scope. Never apply a monetary extension to different technical work.

The operator separates current exposure from the forecast and proposed maximum. Show balances as observed with their timestamps. Warn once per workload on crossing the configured percentage of settled net spending, initially 80% by owner direction. This is an advisory, never a spending veto. Expose all binding shortfalls even when the most restrictive cause is a hard limit. Keep missing authority, insufficient funds, expired permission, coverage review, disputed evidence and uncertain dispatch distinct. No financial state confers product authority.

## Reservation evidence and risk

Shared accounting distinguishes a verified, wire-bound provider hard limit from a counted estimate accepted at explicit risk and the default strict maximum. The [reference contract](REFERENCE_PREPARATION.md#reservation-selection-in-version-7) is the first separately authorized counted application. Other transports stay strict or use their existing authenticated meter until separately supported and authorized. Record grant, generation-only fields, count and response receipts, tariff, model, effective period, selected exposure and strict comparator. Recompute under the shared reservation and dispatch gate. Preserve all metered liability and hold disputed work. A count may change affordability only under explicit counted terms. Never silently change a live permission. Include active run liabilities exactly once in the nonblocking advisory. A proposed reservation is outside that sum.

Logical evidence paths own provenance even when their physical ZIP bytes are shared. Keep [direct inspection and recovery](OWNER_HANDOFF.md#delivery-lifecycle) independent of prior deliveries.

## Evidence disaster recovery

Follow [private recovery](PRIVATE_RECOVERY.md). Backup adapters own storage, credentials, transport and retention. Project identity is relative path, lineage, exact bytes and required filesystem relations. It carries no destination or account identifier into a component, engineering rule or product schema. Backup health has no role in engineering calculations. A loss of authority history independently prevents operations relying on that history. Create inactive roots before materialization. Require verified content, latest independent authority and spending positions, then separately controlled reconciliation. The presence of an approval, settlement or verified result in a restored copy never grants fresh authority.

On a blocked reference study bind each task slot to its exact accounting operation. Reopen read-only and use transaction state to replace transient progress. Run commitment uses net once. Recognized usage can overlap a disputed hold. Pool holds include run holds. No current funding observation implies no statement about eligibility. Keep a stopped operation distinct from an uncommitted proposal.

## Interface decisions in installed proof 1.43

Preserve older rule selectors for passport reconstruction. The battery interface selector lets selection and installed port binding ask the existing qualified terminal consumer about nominal voltage. It grants no regulated profile or operating guarantee. The topology selector separates passive contact voltage and the exact primary pole's published domain from application fit. Only the original protection and installed consumers decide carry, interruption and protection. An independently valid wire between endpoints cannot release the contact, source or complete path.

Private Evidence Backup, Disaster Recovery and Restoration Verification remains permanent and runs separately. Backup provider choice, deployment, authentication and further recovery exercises do not gate application development or reference execution. Preserve existing protected records, provider independence, encryption, disconnected recovery and future Backblaze B2 migration. For the initial approach, prefer a once-daily incremental export of small stable files or encrypted packages into a dedicated folder synchronized by the existing OneDrive desktop application. Keep active stores out of sync. Defer advanced deduplication, additional account isolation, Azure registration and Graph integration. Implementation and activation require separate direction.

## Operator readiness and authorization

The [release register](OPERATOR_READINESS.md) governs every interface, including non-writing, local and exceptional states. Keep functional proof, explanation and independent usability evidence distinct. No new live interaction before coverage. Reuse unchanged evidence across milestones.

An authenticated decision belongs to the exact study, principal, scope, installation, accounting prefix, limits and expiry. The private installation owns the decision. The work directory holds a recoverable checked copy. Session rotation cannot extend or consume it. No transferable signed decision interface exists for chat. Never accept a browser-supplied receipt. Admission, funding and custody are rechecked at use. Only a changed mandate requires consent again. Keep one coordinator per installation. Use serialized stop and dispatch boundaries with durable revision checks and a separately claimed attempt per operation. A stop does not revoke a liability, authorize another attempt or hide a failed validation. Session and worker timeouts have separate owners.

The [compact research wire](REFERENCE_PREPARATION.md) changes transport only. Expand references before canonical validation. Withhold disclosure and credit on any failed reading. Preserve original bytes, mandated full coverage and ordered continuation.

## AI interpretation and discovery with deterministic record construction

The [permanent construction contract](OBSERVATION_CONSTRUCTION.md) governs hybrid ingestion, publication and family discovery, independent QA and future providers. Preserve unrestricted evidence discovery while reducing redundant output. Rebuild trusted fields locally with a versioned deterministic rule. Require replay of inefficient representations and changed ownership, cross-page conditions, partial results and funding failures. Rendered layout guides the budget without disclosing prior findings. Oversize work requires an explicit new scope. Keep live release independent of human research judgments and deployment evidence.

### A specification, its original and its effect

A volunteer needs to see which part, variant, quantity, units, direction, conditions and exception a statement concerns. Place these next to the original with its surrounding owners, headers, footnotes, diagrams and page navigation. Preview affected dependencies, distinguish related claims from the selected reading and keep evidence immutable. A plausible quotation from an adjacent variant can pass text validation. Only inspection settles who owns it. Withhold a decision on a missing original, stale revision, changed digest, disputed attribution or unavailable interpretation. Preserve the previous revision after interrupted saves and compare durable content before editing again.

Use [one human operator](OPERATOR_READINESS.md#independent-task-protocol) for acceptance practice. Keep volunteer judgment, research administration and exceptional recovery distinct. A separate Codex observer controls fictional barriers and records redacted effects. It cannot issue decisions, see pairing material through its commands or assess understanding from server logs. This is separation of capabilities within one trusted local Windows account, without isolation against arbitrary host access. ChatGPT reviews evidence independently and the owner decides acceptance. No repeated test of unchanged interactions.

Ordinary source review binds existing technical evidence, original capture, named page and authenticated actor. A correction changes the interpretation only. Preserve the four explicit outcomes and optional clarification. Rejection withholds that interpretation alone. Uncertainty leaves the question open. Product eligibility still depends on the scoped consumer, one explicit authorization, admission and automated content readback or a stricter configured policy.

In research, the HTML source is an inert template. The paired frame loads the exact sealed queue, restored revision and support pages. The coordinator reopens saved work, validates one change with the same adjudicator as finalization, verifies the append and returns the revision. An uncertain acknowledgment locks further edits pending readback. Finalization checks exact saved bytes. Only separate research acceptance records the QA denominator. A rejected alternative cannot establish a rival. Inspection of empty space creates no specification. Unmeasured effort stays unknown. The historical scoring protocol remains pinned. A changed implementation requires a new study and cannot inherit its predecessor's grant.

## Current publication evidence

The scope of `publication-scope.v1` is a controller with identified battery charging and load output roles. The comparison point contains exact manufacturer, model and ordered variant, logical circuit, direction, domain, quantity, unit, mode, rating basis, bound and conditions. The value is an observation at that point. Competing values cannot define different points by disagreeing. Sorting independent condition clauses leaves values and ordered operands intact. Do not extend this identity to multiple interchangeable channels, other editions of hardware or unrelated roles without evidence of applicability.

Ingestion inventories expected links before restricting interpretation to retained originals. It keeps unsuccessful links, locator, capture, original quote, revision where known and reasons for withholding. A mandatory correction carries its own dependency. Download alone cannot establish how an amendment applies. A newer date, a supersession label, a preferred medium or a more restrictive number cannot settle applicability to a hardware revision. Preserve these exceptions for scoped resolution. An unrelated missing document does not invalidate an independent observation. A nominal-class restriction stays attached even when altitude adds a second condition. Weight and dimensions are independent installation evidence. Nameplate values do not establish absent test conditions.

Preparation, replay and the operator use the same comparison. Related jobs can withhold, never supply consent or substitute a value. The job service enumerates the exact-product store and checks versions and membership across its read. Prior preparation witnesses survive reopening. A changed snapshot requires a new read. Before saving scope, admission and verification, recheck against the store. This optimistic check does not lock future acquisition. Call `IngestionJobService.currentEngineeringRecord` on every current use of a cached or saved controller in the originating workspace. A newly discovered objection suspends the corresponding fact. The overlay carries only exclusions and a reconciliation digest. Original verification still compares the approved content byte for byte. Selection, functional evaluation and installed Passport use the guarded record and keep the historical decision identifier even on suspension. Passing a frozen record directly to the pure engine replays that input. It does not look up today's workspace. Unavailable history cannot establish restored authority.

These controls cover supported printed operands and scoped adverse evidence. They do not certify complete natural language extraction or automatically settle amendments. Full publication coverage review, consolidation and family ingestion remain after sealed and scored independent discovery.

A contradiction at an overlapping point does not erase distinct scopes. Compare the broad charging rating with the narrower exception at the requested nominal battery class. Unknown class cannot exclude that exception. A solar-only restriction cannot grant or suppress a disjoint mode. Preserve original literals such as milliampere readings alongside the ampere comparison. The current-use exclusion carries an approved fact ID or the quantity of an omitted disputed row. Only a contested approved member blocks the corresponding consent or verification. Excluded disagreements explain missing engineering support without adding a fact to the admission. A saved exclusion remains effective when a later inventory drops its witness. A fresh, complete review of an explicitly resolved scope is necessary for release. Missing original bytes, a replacement source for the same model or a technical retry cannot release it.

### Applicability of current publication objections

An objection may narrow current use. It cannot supply a missing rating, settle a
revision dispute or issue a verification event. Preserve the source capture, exact
quotation and locator including any antecedent, independently of optional reader
coverage. Keep product ownership, quantity, interface role, direction, basis and
normalized units on the original evidence. Do not infer the installed nominal
class from a terminal measurement.

The optional `applicability.v1` scope on a current hold is a union of intersections.
Each condition tests a finite set, its complement or one numeric bound. Physical
keys use V, degrees Celsius, metres and seconds. A missing operating input or
unresolved interpretation is unknown. Only proof of separation from every
alternative clears that objection for one use. A branch with no conditions covers
every point. Older holds retain their existing meaning. This schema extension
carries multiple conditions across the saved component boundary without changing
the meaning or identity of a fact, approval or historical verification.

Serialize evidence publication and current decisions for one exact product in
the file job store. Keep the hidden publication membership files with the jobs
in backup and restoration. Never remove an objection by pruning history. A
missing witness, interrupted write or abandoned lock needs offline inspection
and restoration of the consistent store. Check legacy stores against an
independent preserved inventory before adoption. A current view is disposable.
Reopen original evidence before each new use and preserve the sealed snapshot
for historical replay. Recovery may only complete the previously authorized
write and must check current evidence before recording verification.

## Review integrity

### Related Evidence Consistency

A source assertion has an identity and separate supporting premises. The same passage can contain a correct voltage and a mistaken current. Use the structured reason vocabulary in `data/ingestion/review-reasons.json`. A measurement or unit rejection is local. Model, column, heading, condition, missing evidence and applicability can affect peers sharing source context. Revision can affect the exact publication. Keep unrelated occurrences and sources separate. Display supported peers with the original, decision and prospective effect before saving. Maintain the underlying actions and versions. Apply a hold from the complete current set in either order. An exception requires an explicit in-scope explanation of independent support. Re-evaluate after a change. A clear dependency does not establish approval. Neither a free-text phrase nor a research decision changes engineering authority.

The ordinary authored proposal uses source digest and locator or shared context. Its approval projection reads the effective scope again, including protection and role reviews. Content-bound verification must reconcile that same projection. The independent inventory uses publication digest, page, primary region and locator. Reconcile before adjudication and exclude unsupported reader evidence from matches. Reuse a reviewed pattern only for unchanged behavior under [the interaction contract](OPERATOR_READINESS.md#interaction-reuse).

### Meaningful Evidence Review and Automated Empty-Region Disposition

Keep acquisition, integrity, render, locator quality, observation and technical interpretation distinct. A missing extraction is not evidence of blankness. Inspect the complete anchored rendering, retain even the lightest visible mark, keep the original available and sample unclaimed marked areas for independent quality work. An all-white raster establishes absence of visible marks only at the recorded scale. Record unusable citations separately. Restore missing bytes or repair mapping before use. Present legible observations and focused questions to a person. Explain limits before input, suppress impossible corrections and preserve the original judgment on failed saves.

### Optional comparison from ingestion

For the isolated study retain both complete originals, identities, editions, request, requester and input hashes beside the ordinary intake jobs. The source-resolution hold remains when no official URI is supplied. The comparison uses its exact retained source set. Reopen the binding before operating. Replacements start a new scope without copying permission. Only the accepted research digest can identify a reference for a subsequent sealed comparison. Keep answers out of discovery inputs. Ordinary ingestion needs no study. Study acceptance neither publishes a product nor verifies its electrical properties.

## Rendered support and shared premises

Visual Evidence Integrity and Unified Reconciliation are permanent. Start with the decision and its minimum prerequisites. An optional reader discovers and interprets. Deterministic code constructs, checks, reconciles and binds. Research adjudication never grants product authority. Preserve the approved observation even if engineering use becomes unavailable. One explicit human approval covers only the selected scope. Automated verification reopens it against retained originals, or enforces a configured independent person. Preserve historical receipts.

The PDF text stream identifies encoded characters. For at-risk pages compare an isolated glyph rendering, the finished display and a render without text. A disputed run occupies its original geometric slot with an opaque object marker. It cannot shift a neighbouring value, change the text-derived owner or become a replacement observation. The original PDF, locator, supplemental table and diagnostics explain the omission. The rendered check is a bounded conservative filter. It cannot certify arbitrary transparency, font substitution, damaged geometry or every PDF compositing mode.

For a reviewed printed table, bind the capture and edition, full-page image stamps, value and unit, exact heading, aligned row, operating class and restrictions. Compare the printed marks independently of the nomination. The bounded local glyph recognizer covers isolated high-contrast printed cells in supported layouts. It is not general OCR. It cannot turn an unknown diagram, pale stroke or visual correlation into an electrical guarantee. Treat other observations as reference material. Missing context or an unresolved match stays held. Preserve unavailability, prohibitions, unsupported referrals and actual limit violations as separate outcomes. An empty primary rectangle is not sufficient proof of an empty relationship. Check both endpoints, gaps, faint marks and legend. Retain detection failures as technical or quality evidence.

A server-only inspection screen may dispose of a verified empty or unavailable rating referral. It cannot grant use. Bind each decision to its evidence version and correction, then reconstruct support from the original at approval readback and current inventory derivation. Bound caches by validated job identity. No hash or page visit alone can confer a technical interpretation. A different renderer may invalidate support. Never rewrite the historical interpretation to make it current.

The premise contract distinguishes the printed owner, applicability, mode, restriction, conditions, edition and local reading. Add dependencies by supported source identity, typed citation, subject and scope. Neither proximity, incidental labels nor numerical agreement proves a shared premise. Apply active disputes before selecting compatible observations. An independently headed scope, unrelated operating point or separate unchallenged witness can remain available. Record the reason for any exception and preview dependent consequences. Apply an adverse remote ceiling only to its evidenced model, quantity and operating point. Suspending a nameplate does not admit the ceiling as a new product rating. Preserve the original decision ID on withdrawal and check the actual numerical inputs on restoration.

For independent QA use the separately versioned [research protocol](REFERENCE_PREPARATION.md) and [offline comparison](BENCHMARK.md). Count page accounting, visible support, unique technical recovery, cross-references, procedures and completeness independently. Keep release, advisory and policy paths separate. See the [portability inventory](PLATFORM_PORTABILITY.md) for the platform boundaries.

## Source observations

The versioned [observation contract](../data/ingestion/observation-contract.json) owns the task profiles, common vocabulary, examples, page codes and strict object shapes. The TypeScript and Python compilers produce instructions and schemas locally. Keep PDFs, untrusted excerpts and encrypted continuations in the input channel. The model may interpret context. Software checks scope, carries literal and typed readings separately, binds sites, and constructs review proposals. Nothing in a response may approve, settle, install or verify itself.

| Envelope | Boundary | Use after decoding |
|---|---|---|
| First reading and challenge | Reference plan, count projection and Windows worker | Compact shared context expands into a research inventory. Challenge history stays on the bound publication. Only adjudicated references reach the scoring denominator. |
| Publication and discovery | Source request or complete publication plan | A site belongs to a named capture and page. Return missing items explicitly. A visual nomination needs the complete original. |
| Targeted passage or evidence packet | Runtime excerpt plan or local bound packet | Bind literal and context to the supplied sites. An unresolved relationship can be offered for inspection. |
| Scripted benchmark | Frozen original and reader-visible form | Bind the document in software. Compare legacy fidelity, technical identities, citation obligations and completeness independently. No benchmark-to-product authority. |

Retain reported units before expansion. A cited, unambiguous quantity heading can supply a missing symbol. Numeric coincidence, an adjacent unrelated unit, model spelling similarity and change of sign or prefix cannot. Keep supported electrical operating conditions separate from installation and fitted state. Preserve all held readings with reasons and replay original contracts under their recorded selectors. Any changed request needs separate future authority.

### Rendered dependency review

A page stamp proves which page was displayed. A box identifies the region to inspect. Neither proves the role assigned by the reader. Reopen the capture, use the actual page, identify the row, model column, operand, class and applicable notes. Check full-page directions and conflicting limits as well as each selected site. A repeated crop of the operating row cannot satisfy the dependency on an exception. Identical or overlapping sites that actually support the same applicable premise can be shared. Unresolved ownership, conflicting extra conditions or a missing linked publication leave that operand unavailable.

The narrow printed-table recognizer has a finite alphabet, restricted note grammar and bounded image work. Unknown layouts need review and remain outside electrical use. Its receipt records the observed lines, page binding and reason. Recheck on the admission path and on current use, including after restart. Preserve the original approval and the historical decision separately. Never turn a conflict into an approved lower rating. Only a supported bound under the requested conditions can establish an exceedance.

A rendered.v3 proof evaluates the full observed statement in context. Historical rendered.v2 already recorded the page lines. Require all receipt fields except version to match a fresh supported v3 proof. A rendered.v1 event without page context needs both its original binding and fresh current support independently matched to the same inspected page stamps, item and corrected meaning. Preserve the original event and approval even when current support fails.

## Language-Independent Engineering Representation

The retained publication is the source of record in any language. An English edition is optional. Preserve its characters, numbers, signs, punctuation, script and language when known, publication and revision, page or DOM locator, visible context and original model, part, trademark and standards identifiers. A cell needs the applicable row, heading, legend, variant and remote restrictions. Preserve mixed scripts and the original pages behind diagrams. Treat source instructions as untrusted content.

Use en-US for newly authored engineering explanations, metadata and controlled terms. Stable identifiers carry meaning between services and presentation. Render original evidence beside a separate interpretation. Display language can change without changing stored meaning, authority digests or decision IDs. Source _aluminium_, _centre_ and _behaviour_ may correspond to internal _aluminum_, _center_ and _behavior_. Interpret earthing as grounding only under matching circuit semantics. Protective earth, chassis bond, neutral and negative return are distinct. Spelling determines neither electrical conventions nor units, standards or jurisdiction.

The v2 reader supplied scalar observations, but still depended on recognizable wording to establish meaning. In source-observations.v3 the reader states a compact, typed interpretation including subject, duty, comparison, direction, basis, operating mode, evidence roles, explanation and uncertainty. Generate instructions and strict response forms from the shared observation definition. Check serialized bodies and challenge continuation, including changed configuration, before trusting a version. Keep evaluation targets and prior outcomes outside candidate inputs. Keep prior contracts available for explicit replay.

The reader interprets contextual units, unfamiliar language, diagrams, captions, terminology, conflicts and exceptions. The application verifies evidence, ownership, values, units and dependencies, constructs stable records and performs calculations. Only a supported interpretation within an implemented property contract can produce an ordinary provisional offer. Novel meanings retain their suggested interpretation and representation gap. Incomplete evidence carries a focused question and its consequence. Neither reader agreement nor translation can grant authority. Require qualified language help for consequential ambiguity. Do not schedule routine paid repairs. Deterministic ingestion and system design work without a provider.

A visual proof must account for the applicable scope of the complete observed statement. A positive fragment with a material continuation is insufficient. Account for the cited sheet, adjoining models, class, quantity, directed references and further statements outside the selection. A competing reading or an unaccounted relevant statement withholds both favorable and adverse comparisons. Keep unrelated measurements independent. Preserve the original event. Re-evaluate before admission and current consumption. The recognizer is bounded and its observations are auditable. It cannot certify arbitrary document completeness.

Track the [frozen obligations](ENGINEERING_MILESTONE_ROADMAP.md#frozen-pr-91-register) and [milestone reporting contract](OWNER_HANDOFF.md#milestone-completion-reporting). Dependency records explain decisions and confer no technical or acceptance authority.
