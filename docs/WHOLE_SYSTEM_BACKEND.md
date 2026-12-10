# Whole-system backend proof

## Post-transfer reference baseline

Revision `installed-system-proof/1.5.0` was replayed against the 18 permitted
canonical records after the three application-local verification transfers.
The 23 historical Phase 4, 5 and 3 comparisons and seven System C variants
reproduced all 30 projected outcomes and all projected protection-trace
differences. The result was 22 unresolved, eight blocked and zero fully
qualified real installed systems.

The additional block is `source-protection:storage.peer.out` in
`potential_peer_battery_feed`. Verified Epoch port and energy-storage evidence
establish the peer as a source. The declared complete inventory leaves
`successor.switch-to-converter` uncovered from that feed. Eighteen cases changed
protection traces. Twenty-two obligation changes retained an unresolved status
because fitted protection or applicable installation inputs were still missing.

The approved `expedition-rv-dc-branch-protection` draft remains inactive.
Next work will qualify fitted topology, return paths, two-ended circuit demand
and directional fault coverage before treating a system case as satisfied. The
[corpus checkpoint](CANONICAL_CORPUS_POPULATION_WAVE3.md#final-bounded-checkpoint)
records the scope and verification authority.

[Phase 6 recommendation](RECOMMENDATION.md) uses this evaluator through Phase 5's
exact handoff and preserves the complete passport verbatim. Explicit late endpoint
accounting is an additive handoff input. Generic Phase 3 `schedule_provenance`
distinguishes requirement-owned timing from explicit evaluation input; evaluator
and rule revisions starting at `1.3.0` retain that attribution in decisions and calculations.
All inherited blocked/unresolved conditions remain unchanged. Preference never alters
the passport's engineering status, warnings or assertion scope.

Phase 5's post-selection audit adds explicit requirement-owned `project_demands`
and inherited blocked/unresolved `mandatory_conditions`. See
[Product selection](PRODUCT_SELECTION.md) for the handoff and provenance contract.
These optional inputs preserve existing valid-input behavior and passport schema
2.0.0. Project endpoints have no product
instance, canonical evidence or invented idle demand. Their schedules participate
in device-side accounting with separate unresolved contributions. Inherited
unknowns cannot be omitted by the exact selection handoff or supplied as YES.

Phase 3 evaluates an explicitly supplied installed architecture. Its portable
artifact is an **Engineering Passport**. It produces no recommendation, product
selection, voltage preference, builder overlay, UI state or installation safety
certification. `result.status` is qualified by the machine-readable
`assertion_scope: nominal-connectivity-and-device-demand` and
`installation_safety: not_evaluated`.

## E1 fitted reference subproofs

Revision `installed-system-proof/1.5.1` includes two bounded changes. An
instantaneous point with explicitly empty coincident demand and declared power
into the bank's bus can establish a charge-only balance. A missing routed total
with listed loads remains unknown. The equation compares the net power with the
declared battery branch current at its terminal voltage. Charger capacity,
battery acceptance, load-step response and BMS state remain separate checks.

The opt-in PV circuit proof uses the lowest fitted conductor ampacity and
voltage rating only when every conductor supplies a usable rating. Missing
ratings leave the device coordination check unresolved and preserve the
individual conductor decisions. Historical PV inventory bindings keep their
original mandatory connection hold. Passport schema 2.0.0 is unchanged and
the existing codec rejects evaluator revision mismatches.

Revision `installed-system-proof/1.6.0` also evaluates the E1 installed
realization of an abstract wire. The passport retains the abstract wire and
replacement IDs in `fitted_route_realization`; only the concrete edges are
electrically evaluated. The record is input provenance. Phase 3 verifies its
graph and route references, and full selection and recommendation replay
reconstruct the exact abstract owner. Installations without a refinement
keep their original topology and evidence interpretation.

The synthetic 24 V to 12 V fixtures cover integral protection and two
separate externally protected zones. A fitted physical load terminal can
supply its equipment envelope, termination and return identity without
changing the requirement-owned endpoint. A unique exact directed storage
approach can supply the upstream terminal for a route starting at its bus.
Additional feeds are assessed independently by source protection. A breaker
does not protect its line-side conductors, and a verified open isolation
configuration is required to cut a declared alternate feed.

The passport schema remains 2.0.0 and replay rejects incompatible evaluator
revisions. These checks establish bounded fitted predicates with explicit
test inputs. Installation safety remains `not_evaluated`.

## E1 real-product process validation

The [real-product acceptance regressions](../packages/engineering-core/tests/e1-real-product-acceptance.test.ts)
use current canonical records and modeled installation inputs. Each positive
configuration reconstructs the exact Phase 3 passport through direct Phase 5
and Phase 6, including inherited mandatory conditions and record verification.
The cases retain `installation_safety: not_evaluated`. Three modeled cases
remain unresolved, and the adverse C configuration is blocked. The sealed
historical cases are independent regressions.

| Reference                                                                                 | Established in the model                                                                                                                                                                                                                             | Remaining qualification and minimum evidence                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A, BB10012 and EVO-2212 in inversion                                                      | 120 V AC, 60 W at power factor 0.8, 75 W and 6.25 A at the modeled 12 V input and 80% efficiency. Neutral and protective earth are separate. Swapping them blocks the terminal check.                                                                | Fitted conductor thermal and terminal evidence, the return and bonding arrangement for the modeled mode, and source-proximate protection with an applicable fault-current and clearing basis. The installed model supplies the load and operating point.                                                                                                                                     |
| Solar, two NPA200S-12J in series with SCC075015060R and B24100A-C                         | An explicit two-pole series circuit and 48.68 V Voc / 41.48 V Vmp at STC. At the modeled 38 V PV and 26 V battery terminals the running requirement and 96 W of available output pass. A 30 V startup point at the same battery voltage blocks.      | Cold-design voltage, physical mating and termination, and tracker-specific capability where asserted. Supply the exact module coefficient with its applicable range or a source-backed cold-Voc bound, the actual connector and cable qualification, and the controller tracker assignment and limits.                                                                                       |
| C, B24100A-C, 6006 and DDR-120B-12 using KLDR015.TXP in L60030C1C and a separate A9N61506 | Exact independent placements in the two domains. At the modeled 60 W load and 80% efficiency, the 24 V input draws 75 W / 3.125 A and the 12 V load draws 5 A. The Epoch discharge predicate passes. An M9F17116 AC breaker on the DC output blocks. | Prove both conductors and returns, the Blue Sea stud stack, torque and applicable carry rating, and protection on both sources. The input fuse needs clearing data for the exact DC application and source loop. The DC output breaker needs application recognition, applicable fault and clearing evidence at the converter's current-limited output, and terminal/polarity qualification. |

The replayed result digests use SHA-256. The A and Solar tests also exercise
separate negative inputs without changing these baseline cases.

| Fixture           | Passport digest                                                    | Recommendation digest                                              |
| ----------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| A inversion       | `03264ea88b3a661b3f818768261e11e84bc005e0130cc855dc92f65061086953` | `aa5403fafc8b0164b7bbdd9a01f8d13e35c49060a62ad3c5887c402f67a068f0` |
| Solar 2S          | `dc2c320d66847ebc29d77790be0c84a1db6c9b406884aba5ad5d1643786510b1` | `9492dce25659d6e84630daeab95b2571167cde21d1256c4b68da04758a945e16` |
| C with DC breaker | `7720ef5310019e112f259ea431978ceaf05c696ce0df51306174571f001f0cc2` | `b3794116acc54e9368b81e479a02638b85628d713eae7a8151d513af8acd5f86` |
| C with AC breaker | `d51a3578d5d2fc31361932e1ad08832fd4cb26a4aca77118cd82222bd095a379` | `4b06ad606f15403a5a13f62b9463832b706ed2867d9002fb2b04561e8544680e` |

Revision `installed-system-proof/1.6.1` preserves the module arithmetic and
physical series graph when an exact selected conditional PV path lacks the
optional functional tracker profile. It reports `stc-array.controller_profile`
as unresolved. Phase 3 separately applies the SmartSolar publication predicate
at the modeled input and battery terminals. Inventory-only historical PV
bindings retain their original holds. A foreign selection or mismatched path
still rejects.

The historical A cases primarily lacked the fitted operating function and
nominal interface proof that the inversion model supplies. Shore pass-through
with simultaneous charging requires a separate fitted operating point.
Table 3.2 of the exact EVO-2212 manual separates 18 A pass-through and 15 A
charger branch ratings from the 33 A total continuous input. The 30 A factory
source setting is configurable. Sections 3.4 and 5.2 describe the resulting
source-budget behavior. To qualify a fitted shared operating point, review the
source facts separately and supply the actual selected source, setting and
firmware, coincident loads and battery acceptance. A particular response to
DC load removal remains outside the established modeled evidence.
[Samlex EVO manual, pp. 55–56 and 88–89](https://samlexamerica.com/wp-content/uploads/2025/02/11025-EVO-2212-3012-2224-4024-0326-Lrez.pdf)

The exact retained NPA200S-12J datasheet publishes a Voc coefficient of
−0.36%/K. The accepted profile omits that coefficient, and the sheet does
not qualify its cell-temperature validity range or publish a Vmp temperature
coefficient. This is partly a source representation gap and partly an evidence
limit. A neighboring bifacial model cannot establish either fact. The
SmartSolar manual separately supports the running/startup differential and
its exact PV terminal current and voltage limits.
[Newpowa NPA200S-12J datasheet](https://drive.usercontent.google.com/download?id=1yT8sPQbFYYelvBh11GVK-J6JNUusNvak&export=download)
[SmartSolar specifications](https://www.victronenergy.com/media/pg/Manual_SmartSolar_MPPT_75-10_up_to_100-20/en/technical-specifications.html)

The C fixture's input prospective-current range is an explicit sensitivity
input. The holder is separately paired with the exact fuse; an approved
holder pairing supplies neither an interrupting function nor a DC clearing
curve. The retained Littelfuse data publishes a DC interruption rating but
does not establish clearing and let-through for the modeled voltage, current
range and DC time constant. The accepted records retain the protection roles
and nameplate facts. The installed circuit evaluator requires source-owned
application rows to tie voltage, current, interruption and clearing to the
chosen configuration. The unresolved `circuit:*:domain` results for the
DC candidates indicate that missing projection. The same decision blocks
when the verified breaker role excludes DC. A9N61506 is a DC candidate, but its nameplate and
general listing do not establish clearing on the DDR-120B-12. Its protection
mode and short-circuit envelope need source-specific minimum and maximum fault
behavior, including the applicable current-limit mode, stored energy and return
loop. The accepted 6006's published carry rating has a specified conductor and
terminal configuration. Use that applicable configuration or provide a
source-grounded rating for the actual hardware and conductor geometry.
[Littelfuse KLDR data](https://www.littelfuse.com/assetdocs/kldr-datasheet?assetguid=8f8c3052-d0e1-411d-9a86-62bff0e1cf9a)
[Schneider A9N61506](https://eshop.se.com/in/a9n61506.html)
[MEAN WELL DDR-120 specification](https://www.meanwell.com/Upload/PDF/DDR-120/DDR-120-SPEC.PDF)
[Blue Sea 6006 installation instructions](https://d2pyqmyd3fw2i.cloudfront.net/files/resources/instructions/990520240.pdf)

## E5 installed single-phase AC proof

Revision `installed-system-proof/1.11.0` admits the fitted AC subgraph and its
per-passport static state. The existing component-instance register owns every
selected device. Conversion paths bind to the same exact DC ports used by the
common installed power graph. Source-protection discovery retains the qualified
charger DC output as a possible feed while the installed AC proof owns its AC
ports. The exact selection handoff holds qualification when a required
fitted AC system is absent. The AC proof independently checks the applied source premise, continuous
and timed loads, terminal connections, mode contacts, neutral and PE continuity,
and source-specific interruption and total clearing. Within the same process,
a freshly evaluated selection can be reattached after checking its complete
portable digest against the producer's original digest and authority context.
Detached or modified artifacts still replay from their full input. See the
[requirements and data matrix](DC_SYSTEM_DESIGN.md#integrated-single-phase-ac-design).

### E5 continuation

Proof revision `installed-system-proof/1.12.0` interprets AC system v2.
The emitter retains each independently available or potentially energizing
feed on its actual static graph. It qualifies source-specific protection,
exact V/Hz application and residual sensing. Startup adds independently
bounded battery-member and circuit service demand and a separate hypothetical
reserve calculation. The current architecture handoff requires AC system v2. Version 1.11.0
remains replayable for the intermediate portable artifact. See the [continuation data requirements](DC_SYSTEM_DESIGN.md#continuation-data-requirements).

## E6A installed mission dispatch

Proof revision `installed-system-proof/1.14.0` interprets installed DC dispatch
v3 with single-phase AC installation v3. An optional conversion inventory is
bound to the exact architecture. An omitted device has no connection or
operating duty. A connected source with zero dispatched power retains its
applicable fault coverage. The v3 dispatch marker suppresses normal AC
charging or normal supply from the selected external source while preserving
the selected switch states, static feed facts and physical fault duties.

The mission dispatch witness retains the requested and delivered power, the
battery current, and the applicable storage and availability premises. The
installed evaluator independently recomputes the selected member's
continuous discharge bound and checks the power balance. It uses the
existing exact topology, filtered verified evidence, and physical storage
assembly. The complementary chronological result reuses the same evaluation
for projected windows. Capped delivery under unserved demand is identified
as a diagnostic partial supply bound. Proof 1.13.0 with dispatch v2 and
earlier revisions retain their historical interpretations in replay.

## E6C1 fitted operation and chronology

Installed proof 1.17.0 introduces fitted DC dispatch v4 and fitted AC
operating evidence on the exact selected single-phase layout. The
existing chronological storage evaluator invokes a fitted balance at
each applicable operating and SOC boundary. The installed Passport
checks the physical witness for DC resistance, terminals and passive
relationships and independently re-solves the declared radial
operating point. Its AC loss proof consumes the active selected line
and neutral geometry, real resistance, apparent demand, subject
ratings and the explicit occurrence.

The operating result records resource-side power, device-terminal
power, direction, conductor/contact/passive and conversion dissipation,
storage-terminal power, internal storage loss, useful energy and
reserve. A conservative AC bound is identified separately from a
solved DC point. In a supply shortfall, the existing allocation is
a diagnostic model and does not establish appliance behavior.
Installed proof 1.18.0 independently reconciles the effective selected routes, coincident terminal demand, source resource/input power, and storage rail before a fitted operating interval can qualify. The AC proof separately checks source, pass-through, combined and charger boundaries. Historical proof 1.17.0 reconstructs the intermediate portable result.

The E6C1 ledger is documented in the
[fitted operating contract](DC_SYSTEM_DESIGN.md#e6c1-fitted-chronological-operating-accuracy).

## E6B bounded shared-current proof

Installed proof 1.16.0 qualifies a bounded two-leg DC arrangement through
the existing circuit/attachment and source coverage consumers. Separate
Passport decisions record normal per-leg duty and latched interruption
after an open leg, and the combined fault exposure of the installed
contributors. Current flows, contact bounds and per-leg terminal
conditions are scoped to the exact fitted graph and do not change its
physical inventory between projections. See the
[engineering-to-data contract](DC_SYSTEM_DESIGN.md#e6b-bounded-shared-current-equipment-connections)
for the calculation, version and applicability boundaries.

## E6B expanded installed proof

Revision `installed-system-proof/1.15.0` evaluates independent PV portfolios,
radial branch fault returns and exact parallel feeder legs. Each array
uses the same E4 evaluator on its exact controller, named input, source
domain, module instances, protective devices and wiring. The generic
source protection walker skips only the aggregate PV input edge owned by
that array. Every conversion output remains an independent possible feed.

The parallel contract independently allocates each terminal and checks
the full-current and fault envelope of each actual leg through the
existing integral-source and termination consumers. Optional conductor
resistance is calculated using recorded lengths and project premises.
Per-leg fault adequacy and normative applicability remain distinct. The
single-pole radial branch counts its actual negative leg once and reuses
that physical path for the exact associated pre-device exposure.
Historical artifacts retain their original topology and proof revisions.

## Ownership and existing-core composition

Phase 4's [architecture generator](ARCHITECTURE_GENERATION.md) shares the extracted
`nominal-domain-semantics.ts` pure helpers and `portable-json.ts` snapshot encoder.
The nominal DC/PV/AC and capability/path rules are unchanged; valid existing
passport digests retain their encoding. Shared encoding now also rejects array
accessors/hidden properties and sparse arrays with compensating extra keys.
Exact product evidence, installed routes, schedules, switching and battery-bank
permission remain owned by this Phase 3 evaluator. Abstract generation never
creates runtime witness records or weakens its canonical-review boundary.

The Node-only `@expedition/engineering-core/engineering-passport` package entry
point exposes `evaluateInstalledSystem`, `serializeEngineeringPassport`,
`parseEngineeringPassport` and `replayEngineeringPassport`. It is deliberately
absent from the browser index: SHA-256 uses Node crypto, while the existing
browser/calculation entry point remains unchanged. No network or filesystem
access occurs in evaluation; file loading/export belongs to the application or
test boundary. Ingestion captures, jobs, qualified extraction artifacts and
semantic-review internals are not inputs.

`InstalledSystemArchitecture` contains `installation: ReferenceSystem` and
`power_topology: InstalledPowerTopology`. The installation remains the sole
owner of existing component instances, locations, terminal wiring, conductors,
interaction architecture and source references. The additive topology supplies
logical electrical-power semantics over the same instance IDs. It neither
duplicates product definitions nor changes the old reference-system schema.
Legacy terminal/conductor/communication views are preserved and validated with
the existing validator; logical routes do not assert that those views constitute
a complete installation or that a logical wire has suitable ampacity/protection.

The composition has separate modules for validated snapshot/trace ownership,
topology and routes, schedules and banks, and final passport assembly. It reuses
`conversionPowerToCurrent`, `directPowerToCurrent`, `evaluateLoadStateEnergy`,
`deriveBatteryBank` and `evaluateSystem`. It does not replace the recommendation
orchestrator, enumerate alternative battery banks or create a parallel formula
engine. Two legacy result representations are deliberately adapted: device-side
states do not publish the primitive's signed battery observations, and a bank
aggregate does not carry its primitive's `manufacturer` unit-energy label.

## Electrical domains and routes

Domains have stable IDs, explicit `dc`, `pv_dc` or `ac` kind, optional nominal
voltage in V, and optional frequency in Hz. Omitted numeric values are unknown.
PV remains a distinct installed source context even though its logical product
port is DC. Equality compares declared nominal design points exactly: no voltage
tolerance, chemistry equivalence or manufacturer-specific nominal conversion is
invented. An AC domain requires explicit frequency for a resolved match.

Bindings address an instance, canonical logical-port ID and domain ID. A port
cannot be assigned to multiple domains. Binding does not imply a wire. Domains
also serve as shared bus endpoints; two domains with equal voltage remain
distinct until an explicit edge connects them.

Edges are directed `wire`, `power_path` or `conductive`. Bidirectional operation
requires two explicit edges. Wire edges honor input/output port direction and
preserve current type, nominal voltage and AC frequency. A conductive edge
binds a canonical conductive relationship and its port participants; selected
switch configurations must explicitly enable controlled relationships. Absent
switch selection is unresolved; OFF is blocked. A disconnect without controlled
switching evidence remains unresolved: relationship existence cannot establish
closed state. Connection-point-only passive
products remain representable in the existing installation but are unresolved
in this port-only logical view; no logical port is fabricated for them.

Power-path edges must bind exact from/to ports on one instance and match the
canonical directed path and capability. Only explicit DC/DC, solar conversion,
inversion and charging capabilities authorize their respective domain types.
Distribution or passive roles cannot supply voltage conversion. Missing product
paths/port values remain unresolved. Known incompatible direction/domain values
block. Unverified values never supply even a negative engineering assertion.

PV source context is retained when evaluating installed continuity. A wire or
conductive relationship crossing between `pv_dc` and ordinary `dc` is unresolved
even when both nominal voltages match; nominal equality does not establish the
unmodeled source/operating interpretation. Known voltage mismatch still blocks;
missing voltage remains unresolved. A reviewed explicit `solar_energy_conversion`
path can establish the modeled boundary. An ordinary DC conversion capability
alone does not establish PV context. This is neither a universal controller
requirement nor a manufacturer-specific rule. Mapping PV to canonical DC current
type is reserved for port matching and supported point-current arithmetic.

Each supply requirement names an ordered, cycle-free edge sequence. The engine
checks that exact route and never discovers or chooses a replacement. When
power is requested, an output port's declared upper power rating is checked.
For a reviewed single-path DC converter, explicit efficiency propagates demand
backwards and the existing core computes input power/current and checks the
input port's upper current rating. Missing rating/efficiency is unresolved.
Any independent known endpoint/port power or DC current rating also constrains
the requested nominal point; a larger watt rating cannot erase a smaller ampere
limit. These are lower-bound point demands with conductor losses unmodeled, not
claims about delivered power or conductor ampacity. Known AC current limits
require separate power-factor evidence and therefore remain unresolved here.
Product-global efficiency is not attributed to one mode of a multi-path device.
Shared converter use remains unresolved without concurrency context. Internal
isolation facts are preserved but a requested installed isolation assertion
remains unresolved because parallel-route separation is not evaluated.

Product port constraints involving operating context, temperature, PV Voc/Isc,
startup, recovery or relational headroom prevent a complete flat nominal
interpretation. They are preserved and reported unresolved, not discarded to
obtain a pass. This intentionally bounded evaluator does not implement those
additional rule interpreters. Scalar port voltage is a nominal-point comparison,
not a full operating-window proof. Product-global voltage/frequency fields never
populate otherwise unknown ports of multi-function devices.

## Requirements, assumptions, schedules and banks

Input requirements, architecture and explicit user/project assumptions are
copied intact into the passport. Input schemas reject builder/commercial fields.
Environment, autonomy and source-availability inputs are retained, but requested
assertions involving them remain unresolved because the corresponding complete
operating profiles are not implemented here.

Requirement-owned `project_demands` carry direct `requirement_id` and exact source
JSON `pointer` in their provenance, preserved in decision and calculation inputs.
They create no assumptions or manufacturer evidence. Optional `assumption_ids`
must resolve to genuine input assumptions when an actual dependency is declared;
unrelated upstream assumptions remain intact. These requirement locators do not
reference a separate Phase 3 registry: Phase 5 reconstructs the source Phase 4
requirements, while standalone Phase 3 treats them as explicit project input.
Missing W/schedule/duration/horizon stays unknown; explicit zero stays zero. A project
demand can receive power but cannot act as a wire source.

Optional `schedule_provenance` owns timing attribution separately from endpoint
`provenance`. Its closed forms are `{ origin: 'requirement', requirement_id, pointer }`
(locator to the actual requirement schedule), `{ origin: 'evaluation_input' }`
(explicit accounting declaration with no invented external citation), and
`{ origin: 'unknown' }`. Omission also means unknown. The exact input snapshot keeps
omission intact; project-demand decisions and each resolved project-energy
calculation expose an explicit unknown origin rather than infer a source. Declaring
provenance requires a schedule value, but does not supply missing power or duration.
Phase 5 attributes existing schedules to their requirement `/schedule` pointer,
including identical late repetitions, and labels newly supplied timing as
evaluation input. Standalone Phase 3 callers can use the same generic forms.
No assumption or manufacturer evidence is created by any origin label.

The optional field preserves legacy valid inputs and numerical behavior under
schema `2.0.0`. Trace semantics changed, so evaluator and rule revisions move
together from `1.2.0` to `1.3.0`; older revision passports require their matching
implementation and fail current exact-revision replay. Origin participates in input
and passport hashes and reconstruction. Input/trace discrepancies reject even when
rehashed. Coherently evaluated changed inputs are new artifacts: standalone replay
checks live components/rules, not an external requirement document or project-input
registry. A hash or origin label authenticates neither source nor author. Phase 6
additionally reconstructs the handoff from its authoritative selection/input and
external replay compares the original recommendation input identity.

Inherited `mandatory_conditions` preserve only the selected witness's non-YES
gate/assembly reasons and applicable required upstream dependencies. Model aggregate
diagnostics are broader and have no exact trace authority. The role remains the
condition ID, and `subject_id` identifies the selected binding. Generic Phase 3
condition interpretation retains a blocker even if another model witness is eligible.

Each instance needs a full-duration schedule relative to explicit
`evaluation_hours`. States for one instance declare mutually exclusive occupancy
of that horizon; durations must sum exactly to it. No always-on duration, duty,
quantity or idle power default is inserted. This is duration accounting, not an
ordered time-domain/concurrency solver. Overlapping occupancy cannot be certified
by this contract. Missing schedules/durations/horizon withhold total energy.

An active `load` can have an explicit demand requirement tied to a named
assumption; that is a project demand, not a product specification. Installed
device idle/standby/quiescent/off demand requires an applicable reviewed
canonical observation. Qualified consumption is selected by exact assertion ID
and complete qualifier context. Its explicit electrical domain and discrete
supply voltage must match the installed domain (unit voltage for a series bank).
Whole-device state must match; quiescent requires that measurement basis.
Display-off alone cannot establish idle. There is no interpolation, ignored
qualifier, neighboring-product substitution or conversion of ratings to
consumption. An unconditional consumption field is used only for an active
state, never as evidence of idle state.

`result.energy` is independently self-describing. Its
`resolved_subtotal_energy_wh` sums only resolved device-state contributions.
`completeness` is `complete` or `incomplete`; `unresolved_contributions` contains
state power/duration failures, per-instance schedule omissions or unknown/mismatched
coverage, and an evaluation-level entry when no states exist. Missing schedules
are represented here even when no state ID exists. Zero resolved subtotal is
not zero total demand. `total_energy_wh` is required only in the complete branch
and prohibited in the incomplete branch by schema and discriminated TypeScript
types. Complete accounting has an empty unresolved collection; incomplete
accounting requires a nonempty collection. The trace preserves both included and
omitted contributions. The complete total is device-side scheduled energy,
not battery demand or required storage: efficiency losses, reserve and source
trajectories remain separate. Legacy signed battery fields are omitted from
published device-state results. Every calculated Wh or DC nominal current has a
formula, inputs, rule identity and applicable evidence references/assumption IDs.

A selected identical-unit bank supplies explicit series/parallel counts and
domain; one installation instance addresses that aggregate bank, not several
alternative configurations. Manufacturer count permission, unit voltage,
capacity and storage capability must be known and reviewed. Arithmetic alone
cannot establish permission. Permitted series banks derive their aggregate port
nominal voltage from a scalar unit-port voltage; unsupported range interpretation
remains unresolved. Unit baseline demand is multiplied by actual bank unit
count, avoiding undercounted parasitic demand. Aggregate voltage, Ah and Wh are
derived even when unit energy is a canonical assertion. Series balancing,
maintenance, installation wiring and advisory review remain separate warnings.
Heterogeneous banks and automatic alternatives are not implemented.

Physical dimensions remain snapshot product facts. Every instance has a visible
installed-envelope warning: no required orientation, connector/service/bend or
ventilation clearance is invented. Chassis/ground terminal wording is preserved
without becoming a global grounding role. Optional installed bonding contexts
retain domain, terminal, intended role and source-reference IDs; their electrical
meaning remains unresolved. No grounding solver is implemented.

## Provenance and portability

The passport schema version and evaluator revision identify this implemented
contract. The bound rule dataset is the actual project-authored
`data/rules/installed-system-proof.json`, not a manufactured corpus version or
standards table. Its rationale and assumptions describe nominal-point scope.
No standards-derived numeric constants are introduced. Fundamental zero/one
arithmetic boundaries, exact nominal equality and array/count requirements are
mathematical/structural, not safety margins. Future behavior changes require
updating evaluator/rule revision together and the associated boundary tests.
Revision 1.0.1 separates state calculation IDs from system summary IDs and
rejects ambiguous/duplicate trace identities. Earlier draft proof exports remain
on disk but are explicitly unsupported by current replay, rather than silently
reinterpreted. Installed/requirement IDs use the repository's lowercase
alphanumeric/dot/underscore/hyphen vocabulary; colon separates generated trace
namespaces. Human assumption statements remain unrestricted nonempty text.
Revision 1.0.2 additionally enforces independent known endpoint/current ratings
along the supplied nominal route. This changes interpretation, so both rule data
and evaluator revision change; old proof artifacts cannot silently replay as new.

The review corrections use passport schema `2.0.0`, evaluator revision
`installed-system-proof/1.1.0` and rule revision `1.1.0`. Removing the ambiguous
energy/evidence field names is an intentional portable-contract break; old
artifacts are rejected rather than implicitly migrated or relabeled. Inputs and
canonical component/reference-system schemas keep their existing identities.

Rule `status` retains the existing `draft`/`reviewed`/`approved`/`deprecated`
lifecycle vocabulary from `data/schemas/rule.schema.json`. This repository has no
JSON-rule execution/promotion gate. Existing `evaluateEngineeringRules` computes
against profiles marked synthetic/unverified/reviewed and retains profile status
in the trace; `DatasetStatus` is a separate vocabulary, not a rule approval model.
`CONTRIBUTING.md` requires reviewer sign-off for engineering-rule changes but
defines no automatic status transition on merge. The new rule remains `draft`.
Executing it can satisfy the declared numerical/nominal proof without approving
the rule. `result.rule_lifecycle_status` repeats the bound rule status beside the
result; a non-approved rule produces a visible `rule_review_required` warning.
No status is promoted by evaluation, tests or integration. A human-reviewed change
to lifecycle metadata changes rule content/digest and requires replay review.

Selected canonical records are copied in full, sorted by component ID, and
bound to SHA-256 digests of canonical JSON content. The corpus digest hashes the
selected ID/record-digest pairs; unrelated catalog records do not participate.
This is the smallest coherent project-data snapshot, not a raw file-byte digest
or ingestion revision. The existing loader's normalized record, when used, is
the actual supplied evaluation record; replay needs that same representation.

`examined_evidence` identifies component/digest and identity-addressed field or
member path. Each observation has explicit `engineering_use`: `accepted_input`
means its reviewed value was returned to engineering interpretation; `withheld`
with reason `record_not_verified` means the value was examined but not supplied
as an engineering input. Accepted input does not mean applicable, sufficient,
compatible or manufacturer-published: qualifiers and constraints still determine
the resulting decision. No engineering authority follows from collection presence.
Decision/calculation `evidence_refs` link identities with their engineering-use
state inline, including withheld evidence cited to explain unresolved decisions.
They retain canonical value, actual verification status, record-level
source references/locators and any existing `derived_fields` lineage. A whole
port/path assertion can be examined structured evidence. Record references do not
fabricate field-specific source attribution. `canonical_assertion` deliberately
does not mean `manufacturer-published`; absence of derivation metadata never
proves publication. `product_derivation` remains distinguishable from an
assertion and from new system calculations.

Canonical projection/normalized representation is labeled separately from
derived calculations. Source-native text and units are explicitly
`not_retained_in_canonical_record`; engineering never reconstructs them by
reading ingestion artifacts. No second ingestion/unit normalization engine is
introduced. A normalized canonical V/W/mm value does not assert that those were
the manufacturer's original units. Actual manufacturer revision can be supplied
through the additive canonical `manufacturer_revision` field; its passport state
is `recorded` with independent verification status. Missing/null remains
`unknown`. A Git revision, project digest or retrieval date is never substituted.

Unverified/partially verified canonical records are preserved, but cannot satisfy
consumed engineering evidence. Verified canonical data is the existing trusted
product-data input boundary, not a certification created by this evaluator.
The passport preserves every supplied record and does not approve product facts.
Schema validation requires verified entries to be accepted inputs and all other
review states to be withheld. Reconstruction additionally checks exact observation
and reference use states against embedded canonical records; rehashing a relabeled
observation, trace or result cannot authorize it.

Serialization orders object keys by code point and preserves array order, notably
route order. It rejects undefined, nonfinite values, sparse arrays, cycles,
non-JSON objects and hidden/accessor properties rather than silently erasing or
coercing them. Evaluation owns fresh copies; later caller mutation cannot change
an evaluated snapshot. Rule metadata is recursively frozen. No clock, network,
randomness, timestamp or locale ordering enters evaluation.

Loading validates schemas and integrity, then reconstructs the complete passport
from embedded inputs/records with the supported rule/evaluator implementation.
Every result, trace, provenance object and digest must reproduce exactly. A
stronger edited status fails even with a recomputed envelope hash. Replay also
checks external canonical membership/content: missing/duplicate/changed records
or changed rule data/evaluator identity fail explicitly. Hashes provide content
integrity, not cryptographic source authenticity or promotion authorization.

Advisory references remain intact and visible in snapshots/warnings. No advisory
assessment, severity, confidence or reputation becomes a rating, voltage or
capacity. Advisory evaluation is not run by this slice. Builder policy is not
accepted and cannot change compatibility. Later selection/recommendation/UI
consumers must preserve the passport's states, scope, warnings and provenance.

## Acceptance and independent replay

The project-authored complete fixture demonstrates 12 V vehicle source →
explicit 12/24 converter → 24 V house/storage/loads, plus an explicit 24/12
converter and 12 V load. It resolves within the declared nominal scope with
750 Wh of device-side scheduled demand and a derived 2,400 Wh nominal bank.
Those are numerical test fixtures, not an engineering design recommendation.
Additional fixtures prove distinct AC input/output frequencies/voltages on one
inverter/charger, switching, allowed series topology and unknown boundaries.

Production acceptance names the seven tracked canonical records explicitly,
without scanning local-only material. It preserves all seven `unverified`
statuses and demonstrates an incomplete replayable result. Orion paths retain
their directed ports and conditional ratings but lack accepted review/efficiency;
Epoch's unit nominal voltage is not inferred to equal the installation's 24 V
design point; its port voltage is absent. MultiPlus retains separate AC/DC
ports/paths but has no port-specific voltage/frequency facts. SmartSolar's
contextual constraints remain uninterpreted. Blue Sea and SmartShunt retain
their connection-point structures; no logical ports or baseline schedules are
invented. All five modeled idle contributions are unknown; the two additional
instances have unresolved schedule coverage. No total energy is emitted. No
record is repaired, substituted, promoted or changed.
All five unknown states and both unscheduled instances are represented directly
inside `result.energy.unresolved_contributions`. The zero resolved subtotal is
explicitly incomplete. All examined production evidence and its references are
withheld from engineering use.

Opt-in test-boundary exports write passport/input/exact-catalog JSON to a caller
chosen new directory within repository `.tmp`, with exclusive creation to
protect existing files. Ordinary tests write no such artifacts. After building
the core, a fresh Node process can independently load/replay the exports:

```powershell
node scripts/replay-engineering-passport.mjs PATH_TO_PASSPORT.json PATH_TO_CATALOG.json
```

Data validation supports `--tracked-only --include-file
data/rules/installed-system-proof.json` to validate tracked data and this new
named rule while excluding protected local-only corpus material. The default
standalone validator behavior is unchanged. Named schemas are registered before
compilation so the passport schemas reuse canonical boundaries. `electrical:
null` is now admitted by the component schema to match the pre-existing loader
and TypeScript unknown-data contract; it does not become zero/unsupported.
Port-specific frequency is an additive optional field with range validation.

The old orchestrator, configurator, ingestion, advisories and builder overlays
retain their public behavior. Automatic architecture generation, product choice,
ranking, stationary rules, CAD and product promotion remain outside Phase 3.

## Source-derived coverage in revision 1.4.0

Each exact supplying connection contributes a separate protection obligation.
Battery, generation and exact conversion-output bindings supply distinct roots.
An unconfirmed reverse or converter configuration remains a potential feed.
Fault reachability follows same-domain conductors in both directions. An
authoritative open contact interrupts that traversal. A conversion path forms
a boundary between separately supplied electrical zones.

A declared protective circuit remains the owner of its fitted current, holder,
return, fault and clearing checks. Protection coverage also asks whether its
exact directional fault witness covers the source and the conductor and whether
an alternate path bypasses the device. A complete project inventory can show
that a known source has no suitable protection. A partial inventory, an
unqualified device or a source-side exposure with no applicable placement
evidence retains an unresolved duty. The evaluator does not assume a universal
source-to-protector distance.

Reported conductor records outside a fitted zone and records repeated in a
fitted circuit are reconciled by exact wire edge and physical contents.
Terminal compatibility, the maximum published sustained product current and
the conditions for using its full rating are independent. The same applicable
fitted contact rating flows to the edge proof and the protection zone.

Coincident operating demand combines the reverse route walk's loss-inclusive
watts on the same segment. Installed two-ended operating cases and proven
noncoincidence retain separate design authority. The route subtotal contains
neither protection device nameplates nor an assumed generation credit. A
nominal-point result alone does not qualify a complete protection design or
establish prospective fault current.

## Conditional battery charging

The Node engineering entry point can compare a manufacturer's per-unit charge recommendation
with either available source capacity or the actual battery branch current. A source-only
comparison states the consequence if all available current reaches the bank. Current-content
authority and a matching installed publication and operating-envelope witness are required for
the recommendation to participate in installed guidance. A recommendation alone leaves hard
continuous acceptance and usable continuous charge unresolved.

The optional `conditional-battery-charge.v1` witness uses the existing fitted bank identity and
member evidence. A single unit needs no matching or sharing claim. Multiple units must meet the
published assembly conditions. Parallel advice scales by the reciprocal of the declared upper
current fraction in any string. For example, a confirmed fraction of 0.625 gives an 80 A bank
recommendation from 50 A per string. Series increases nominal voltage and leaves current
unchanged. Hypothetical fractions produce diagnostic comparisons.

The Phase 3 dispatch trace uses the same loss-inclusive shared bus and source controls as the
rest of the installed evaluation. It examines actual delivered power, concurrent demand,
charge/discharge direction and the reaction to load or BMS changes. A separately compared load
must match the routed operating point before balance arithmetic reuses its current, because the
branch already deducts the load. The older passport input without the optional witness retains
its existing replay. The fitter still sizes the source, shared feeder and battery branches from
their own envelopes and protection obligations. Phase 4 remains product-independent and Phase 5
continues to qualify product/port selection. Neither asserts actual battery acceptance.

Revision 1.5 requires a charge-specific voltage window for fitted charge
acceptance. A general port window can reject operating voltage outside it.
An exact series string requires member terminal voltages within their own
windows and a sum consistent with the observed bus. The combined-bank witness
lacks string membership, so it leaves fitted combined charging unresolved.
Static overlap across source, battery and protection/control ceilings remains a
capacity bound. Only a qualified routed point can supply accepted power and
energy. A protection ceiling constrains feasibility and supplies no regulation.

PV fault clearing is a separate upper-voltage test. Positive charging requires
the appropriate startup or running headroom, enabled output, a fault-free state
and independently established available input power. The published current
ceiling applies independently. A known absolute ambient or altitude excursion
blocks operation. Between qualified full output and absolute operation, reduced
capacity stays unresolved until a source-supported derating model is available.

## Automatic DC fault proof

`automatic_dc_faults` opts in to `installed-system-proof/1.19.0`. It
contains the applicable project basis and may also carry an expected
receipt digest. The independent installed evaluator discovers the source
inventory, reconstructs conductive continuity and exact return ownership,
solves the required supported fault sites and checks the receipt from
the result. A supplied digest cannot qualify a statement, omit a site or
replace a fitted resistance and still pass reconstruction.

Source discovery and exact external or integral coverage remain in the
installed source-protection consumer. The fault adapter hands each
applicable circuit its prospective interval, voltage, clearing deadline,
dynamic condition and supplying endpoints. The installed circuit consumer
owns interruption, full-range clearing and fitting. The adapter checks
the derived simultaneous withstand duty using the same fitted conductor
and terminal limits. Passive relationships carry explicitly scoped
resistance, duration and energy evidence. Separate accepted explicit
studies retain their established qualification and portable revisions.
See [the E6C2 engineering-to-data matrix](DC_SYSTEM_DESIGN.md#e6c2-engineering-to-data-additions)
for the conditions and bounded cases.

Physical fault-site proof v2 advances the installed evaluator to
`installed-system-proof/1.20.0`. The exact positive and negative locations
and the per-part interruption-state duties travel in the receipt. The
negative lug of a single-pole breaker is admitted from the actual fitted
branch return, its applicable rail spoke, and a project location premise.
A missing lug holds that site. The versioned input can retain explicit
study applicability, and the established circuit consumer reevaluates
lower clearing and upper interruption separately. Earlier proof
`1.19.0` remains available for exact portable reconstruction.

## Broader installed AC proof

Revision 1.21.0 rebuilds the split-phase or single-phase power-assist point
from the selected installed equipment and exact fitted AC wires. The proof
independently matches fixed and permissible load allocations, conductor and
contact identity, selected static source, neutral and PE, source and protection
applicability, and the energy flow submitted to common DC dispatch.

Split-phase points preserve independently rated L1, L2 and neutral paths and
evaluate exact applicable source fault studies with the existing interruption,
clearing and withstand checks. A two-line branch requires the published
common interruption and exact residual sensing where the project requires it.
A supplemental assist point adds the applicable combined-output fault study
to the source-side checks. The input and output circuits remain separately
identifiable even when their exact static bypass contact is active.

Mission and source dependency replay retain the fitted hardware and branch
assignments. Unsupported broader-mode transient service and transfer timing
stay open. The accepted battery-only scheduled service and the earlier AC
and DC verification revisions retain their existing replay contracts. See the
[E6C3 engineering-to-data matrix](DC_SYSTEM_DESIGN.md#e6c3-engineering-to-data-additions).

### Exact pair and synchronous-assist proof

Installed proof 1.22.0 binds ordinary line-to-line operating authority at
each matched physical port and conducting relationship. The evaluator
compares the voltage across the two line terminals with a separately
published operating application. It also retains the independent terminal,
insulation, fault, common interruption and residual sensing checks.

During synchronized assist the installed evaluator reconstructs the input,
bypass, charger, injection and load currents around the same output node.
It uses the measured resistance and declared load behavior to verify the
submitted operating witness. The selected product independently establishes
the injection boundary and input fault-current blocking for the exact two
bypass contacts. The external feed and combined output keep separate
interrupting, clearing and withstand studies. The installed engine reports
open protection when either applicable study or the intervening blocking
authority is missing. Earlier proof 1.21.0 remains available for exact
intermediate replay.


### Automatic AC fault-site proof

Installed proof 1.23.0 uses installed AC v6. It extends existing fitted
architecture, availability, transfer, bond and protection checks with
`automatic-ac-fault-basis.v1` and an independently reconstructed
`automatic-ac-fault-receipt.v1`. The design hands off applicable premises and
actual fitted hardware. Installed evaluation independently admits sites,
routes each live and return conductor, qualifies the existing interruption
and total-clearing application, and assigns withstand to actual connections.
An optional submitted receipt digest is checked against the rebuilt proof.
Portable parsing reruns the same proof and rejects a changed result even
when its envelope hash has been recomputed.

Separate input and output paths are retained through the synchronous bypass.
Automatic input faults must fit the exact applicable input blocking
publication. Joint output proof can use a scoped multi-source study with
distinct exposure bounds on shared and individual paths. The explicit scope
records the exact fault and site, supplying and return paths, selected
source inventory, fitted equipment and conductor stock and lengths. Earlier
proof revisions retain their distinct explicit-study and replay behavior.
See the [E6C4 engineering-to-data matrix](DC_SYSTEM_DESIGN.md#e6c4-engineering-to-data-additions).


### Complete AC fault-site inventory and explicit-study applicability

Installed AC v7 uses proof 1.24.0 and automatic AC basis and receipt v2. The
existing fitted installation supplies expected port conductors independently of
whether a submitted terminal or lead can be resolved. The receipt accounts for
required bolted faults, declared resistive faults, and exact optional taps at
each applicable physical location. It records a confirmed open contact
separately from missing route evidence and from a physically absent conductor
pair. A known unavailable source does not establish electrical isolation.

An applicable explicit study covers its physical site and declares its
independently supported electrical conditions, including authority for its
current and dynamic envelope. The evaluator records commitments to the
observed source and impedance premises separately from the study. It continues
to check live equipment ratings, so a lower withstand limit cannot invalidate
the studied prospective current or escape the separate withstand decision.
The effective AC envelope retains reconciliation with partial and explicit
results. Synchronized-assist input fault blocking consumes the complete
applicable input inventory and checks each effective range or unresolved
requirement against the exact published line and return contact basis.

Versions before installed AC v7 reproduce their original interpretations on
portable replay. See the [completion requirements in the engineering-to-data
matrix](DC_SYSTEM_DESIGN.md#e6c4-completion-and-current-fault-qualification).


### Practical AC proof

Installed proof 1.25.0 retains installed AC v8. The exact charger assignment is
reconstructed from the physical conductor and terminal inventory. Distinct
coordinated inverter roles retain their own measured DC terminal duties,
equipment identity and common-storage contribution. Shared neutral and
synchronous assist are evaluated by the existing fitted operating entry point.
The complete fault evaluator retains both winding identities where the
series-winding response applies and checks the jointly fitted downstream
assist evidence independently. Source transitions have an exact mode and
interruption-tolerance comparison separate from steady source selection.
See the [E6D engineering-to-data matrix](DC_SYSTEM_DESIGN.md#e6d-practical-ac-architectures).

### Completed practical AC proof

Installed proof 1.26.0 uses AC v9. Same-phase qualification binds both physical
inverter loops, the actual communication endpoints and the independently
established joint and individual RMS fault and clearing envelopes. The existing
eligibility, interruption, clearing and withstand checks apply to their exact
owned portions of the network. Normal sharing supplies no fault assumption.

For scheduled service, fitted operating evidence establishes the occurrence and
concurrent receiving duty. Product limits select the exact time and recovery
envelope before a timed alternative replaces a continuous one. The installed
storage proof retains both DC routes in a group and subtracts each route's
measured drop from the common loaded supply. The case's battery and DC
trajectory debits timed energy once. Transfer interruption is a separately
bounded exact operating window, with alternate steady-state protection and
actual undelivered AC demand recorded independently.

See the [completion engineering-to-data matrix](DC_SYSTEM_DESIGN.md#e6d-completion-qualification).

## E9 proposed installation proof

Installed proof 1.30.0 reconstructs the exact proposed equipment placement,
routed conductors, equipment settings, procurement requirements and
commissioning evidence alongside the existing electrical proof. See the
[E9 installation contract](E9_PRACTICAL_INSTALLATION.md).
