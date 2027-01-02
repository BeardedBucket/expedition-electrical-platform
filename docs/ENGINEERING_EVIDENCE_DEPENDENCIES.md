# Engineering evidence dependencies

This index starts with a single independent comparison in each family. Each
column adds to the preceding scope. A product can retain a literal even when
the family, variant or physical port is still a question. Capture the document
digest, printed wording, units as supplied, locator, observed model scope,
edition evidence and conditions with each observation. No claimed association
survives contradictory identity evidence without resolution.

Capability means a supported function with a source witness. Preliminary
selection here means screening a possible match. Actual selection additionally
requires the applicable verified content and an exact witness for every
mandatory requested role under `product-selection.ts`. A partial observation
or an operator draft grants no such permission. Each connected predicate needs
the exact model, applicable basis, units, binding, operating point and required
conditions. Other predicates can remain unresolved. Fitted results require
independent observations and preserve mandatory adverse results. An inspection
or policy decision cannot be supplied by this table.

The last column identifies a production entry or related consumer in
`packages/engineering-core/src`. The table is an audit index, never a second
definition of a numerical rule. The property catalog, versioned schemas and
consumer code own executable semantics. Some evaluations require additional
premises for a complete system result.

| Family                              | Example retained fact                                   | Capability                                  | Preliminary screen                                     | Connected comparison                                                              | Additional fitted evidence                                                      | Consumer                                  |
| ----------------------------------- | ------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------- |
| conversion.dc-binding               | directed endpoint or isolation claim                    | conversion direction in the named domain    | requested input and output classes                     | one witnessed directed path and compatible endpoints                              | fitted paths, conductor continuity and isolation                                | `product-binding-evaluation.ts`           |
| conversion.dc-duty                  | one V, A, W or efficiency point                         | named side and operating mode               | one applicable side and duty                           | compare that side with its own demand, conversion needs independent loss evidence | temperature, concurrent duty, actual delivery and return loss                   | `operating-power-envelope.ts`             |
| conversion.dc-shared-capacity       | aggregate or branch ceiling with scope                  | declared shared resource                    | common converter and allowed simultaneous use          | aggregate concurrent demand once at its actual side                               | binding identity, fitted occupancy and limiter state                            | `installed-power-evaluation.ts`           |
| conversion.vehicle-dispatch         | source output or reverse limit                          | vehicle feed and conversion mode            | supply class and charging request                      | vehicle availability, battery window and active path                              | running state, isolation, alternator budget and backfeed prevention             | `charging-control.ts`                     |
| conversion.radial-receiving         | terminal drop or efficiency point                       | directed distribution                       | source and receiving domains                           | input, receiving demand and applicable loss law                                   | actual cable, terminations, return and measured length                          | `fitted-operating-losses.ts`              |
| ac.source-and-continuous            | one V RMS, frequency, W, VA or A rating                 | AC source with output mode                  | matching service and phase                             | compare each dimension separately at the configured point                         | frequency setting, phase, ambient and actual AC circuit                         | `installed-ac-system.ts`                  |
| ac.split-phase                      | leg or neutral rating                                   | opposed leg operation                       | requested service and number of legs                   | per-leg demand and witnessed relationship for combined service                    | neutral loading, phase relationship, PE and topology                            | `installed-ac-system.ts`                  |
| ac.mode-transfer                    | switching rule, transition time or neutral statement    | two supported supplies or transfer function | bypass mode and conductor roles                        | states and transition demand for the selected pair                                | switched conductors, interlock, bond and observed transitions                   | `ac-fitted-operation.ts`                  |
| ac.startup-and-recovery             | surge dimension with time basis                         | surge or restart capability                 | event and peak duty                                    | applicable event envelope and duration, then recovery interval                    | real upstream service, storage state and repeated events                        | `installed-ac-startup.ts`                 |
| ac.supplementation                  | injection or bypass rating                              | assist mode                                 | source and assisted output                             | simultaneous demand, limits and independent conversion path                       | operating settings, synchronization and fault isolation                         | `ac-power-assist.ts`                      |
| ac.coordination                     | peer designation or sharing restriction                 | supported pairing                           | model pair and link type                               | peer revision, mode and allowed sharing                                           | actual firmware, topology, state and measured link                              | `installed-interaction-evaluation.ts`     |
| pv.reference-module-temperature     | one module measurement and declared test point          | PV generation                               | module reference for requested axis                    | same reference point or applicable coefficient for this axis                      | cell temperature, irradiance, spectrum and array assignment                     | `source-draft-pv.ts`                      |
| pv.tracker-and-start                | one tracker threshold or window                         | controller input and tracker                | input class and rating direction                       | observed string membership, applicable string measurement and threshold           | fitted ownership, start state, sharing for multiple strings and cold conditions | `installed-pv-array.ts`                   |
| pv.dispatch-and-clipping            | one class-specific limit or explicit clipping rule      | solar charging output                       | battery class and charging direction                   | output demand by class, array power and separate clipping permission where needed | actual tracker availability, efficiency and battery acceptance                  | `pv-controller-operating.ts`              |
| pv.physical-and-reverse             | connector identity, reverse current or energy withstand | polarity and mating family                  | requested connection or protective duty                | exact pair or fault exposure against its own bound                                | string layout, installed disconnects and real protection                        | `installed-pv-circuit.ts`                 |
| distribution.contact-and-ways       | one carry rating, contact or way count                  | specified switched or distribution path     | required state, domain or ways                         | per-path duty and count, shared limit separately                                  | fitted branch allocation, terminations and switching state                      | `installed-circuit.ts`                    |
| distribution.feeder-demand          | branch limit or control relationship                    | upstream supply role                        | feeder and load set                                    | coincident branch demand under allowed states                                     | actual wiring, shared ways, upstream limits and control state                   | `distribution-upstream-protection.ts`     |
| protection.source-inventory         | source contribution or isolation statement              | supply, storage or backfeed                 | affected source and declared fault site                | reachable contributing paths and blocking states                                  | verified topology and actual isolation                                          | `source-protection-coverage.ts`           |
| protection.dc-interruption-clearing | nominal marking or DC interruption bound                | DC protective application and poles         | correct device class and DC voltage                    | fault current at application voltage and time constant, clearing separately       | actual fault path, withstand and validated clearing basis                       | `installed-dc-fault.ts`                   |
| protection.ac-interruption-clearing | AC rating with RMS or peak basis                        | AC protective application                   | voltage, pole arrangement and frequency                | prospective fault and applicable interruption or clearing bound                   | line and neutral paths with real thermal and peak withstand                     | `installed-ac-faults.ts`                  |
| protection.tested-combination       | one cited device combination                            | published tested arrangement                | exact constituent identities                           | tested range, voltage and arrangement                                             | installed order, fault contribution and application conditions                  | `tested-dc-protection-combination.ts`     |
| protection.selectivity-residual     | curve, time band or residual device rule                | coordination or residual function           | correct pair and fault type                            | applicable curve overlap or independent residual limit                            | actual path, settings, residual characteristics and trip evidence               | `installed-dc-selectivity.ts`             |
| physical.terminal-and-cable         | one terminal, size, mate or torque statement            | physical connection family                  | required termination and domain                        | named terminal compared with conductor or mating properties                       | actual material, conductor count, size, tooling and torque                      | `physical-connections.ts`                 |
| physical.return-and-pe              | bond, contact or PE declaration                         | return or protective function               | required source and switch state                       | trace each required return and bond in that state                                 | installed path, jumper and continuity evidence                                  | `installed-return-path.ts`                |
| physical.ampacity                   | conductor base rating or terminal constraint            | cable duty and insulation type              | proposed material, size and current                    | effective allowable current against known load                                    | bundle, ambient, routing, terminal limits and applicable policy                 | `conductor-ampacity.ts`                   |
| loads.coincident                    | one state demand                                        | load and operating state                    | requested supply class                                 | concurrent state set and each independent draw                                    | actual operating overlap, control exclusions and supply path                    | `load-demand.ts`                          |
| loads.timed-and-usage               | per-state consumption or timing                         | timed use or cycling                        | profile and duty                                       | time-weighted energy by interval, startup separate                                | actual repetition, recovery and schedule                                        | `load-state-energy.ts`                    |
| monitor.supply-and-sense            | supply interval, transfer point or accuracy             | identified supply or sense function         | specific variant and measured quantity                 | supply voltage or calibration comparison on its own channel                       | installed shunt, sense orientation, calibration and actual range                | `engineering-functions.ts`                |
| control.exact-peers                 | protocol, pin or peer identifier                        | control endpoint                            | compatible link type                                   | exact peers, firmware and protocol evidence                                       | intermediate hardware, addressing and tested link                               | `installed-communication-requirements.ts` |
| control.installed-state             | command or state dependency                             | supported control action                    | intended relationship                                  | command, path and prerequisite state                                              | actual configuration, feedback and interlock state                              | `installed-interactions.ts`               |
| fit.geometry-and-thermal            | one dimension, orientation or temperature point         | mounting or thermal application             | one proposed envelope or condition                     | each supported axis against clearance or stated thermal domain                    | as-built geometry, access, airflow and loaded dissipation                       | `thermal-rating-curve.ts`                 |
| fit.config-and-inspection           | setting or installation instruction                     | configurable function                       | requested operating mode                               | proposed setting against allowable range                                          | readback, inspection and independently confirmed states                         | `installed-operational-adequacy.ts`       |
| fit.procurement                     | accessory, mass or kit statement                        | compatible constituent                      | required part, option or quantity                      | exact option and count against design demand                                      | received revision, installed accessories and actual mass                        | `fitted-selection-evidence.ts`            |
| system.mission                      | tested capacity, energy or service limit                | storage or dispatch function                | service, energy basis and reserve target               | time trajectory, applicable service limits and charge acceptance                  | actual sources, BMS, capacity basis, loss, fitted duty and reserve              | `dc-design-mission.ts`                    |
| system.recommendation               | cited evidence for a candidate                          | requested design role                       | candidate remains provisional through technical checks | eligible complete design and mandatory evaluations                                | verified installation, active advisories and permitted ranking                  | `installation-recommendation.ts`          |
| system.eligibility-integrity        | immutable provenance or review event                    | specific content and scope                  | current authority for proposed use                     | exact digest, release scope, selected witness and verification                    | replay current installed snapshot and recheck withdrawals                       | `evaluation-authority.ts`                 |

## Conversion losses and DC input

For positive delivered power, functional decision obligations v2 and installed
proof 1.41 separate the efficiency premise from the input voltage. An applicable
loss assumption permits a power budget. The DC input current still requires a
positive input voltage. Withdrawing voltage leaves the efficiency question,
the output comparison and any independently supported power budget intact.
Explicit v1 passports keep the coupled 1.40 calculation for replay.

### Terminal declarations and partial operation

For charging and auxiliary DC supply, the publication owns the model, function,
direction, named group and rating basis. The optional auxiliary output requires
its own positive terminal witness. A generic figure and a contrary model
exception must travel together to review. Resolve the subject of the exception
before applying it to a group. Preserve the PV input and charging output when
only Load is disputed. The scope reader supplies both the operator inventory
and the composition guard. Selection still needs a verified function and
construction needs an actual compatible connection. A request for
`functional:aux.rated_discharge_current` additionally needs the bound load group,
its own applicable rating and demand. The charging current and class-specific
power checks use their separate premises. Recheck one-group removal and
restoration, contradictory variants, stale selections and independent groups.
The source never establishes fitted routing, conductor size or an observation.

### Scoped DC draw, battery nameplate and array current

A project condition named `load_draw_budget_a` in A requests
`<use>.load_draw_budget`. It survives removal of the measured point. The
`load.dc_draw_a` property requires an input direction, DC, positive measured
current, a named speed and an exact supply voltage. Authoring keeps each pair
from its own labelled model row. Qualified terms are compared by the functional
evaluator at that speed and voltage only. No terminal, continuous current,
startup demand, duty cycle or operating interval follows from the point.

For storage, retain a printed cell count with nominal pack voltage. Neither
nominal voltage nor nominal Ah establishes discharge current or an operating
interval. For photovoltaic sources, a complete shared test note and the
selected column can establish `pv_isc` for `array.whole_input_isc` independently
of `pv_imp`. A bare nameplate stays source-only. Whole-input permission
additionally requires complete strings, grouping, independent upper factors
and a controller ceiling. The independent string Voc check retains its ID.

In capture, a verification message in a non-executable JSON configuration can
coexist with a complete public model table. Check the whole page within the
existing authentication parser budget. Hold visible prompts, uncertain
ownership and executable gates. Preserve the original classification under
earlier preparation selectors.

### Selection and proposal evidence

Follow `product-binding-evaluation.ts`, `system-option-construction.ts` and `proposed-design.ts` for the shared capability, direction and path predicates. The ordinary proposal may expose a single exact witness for an unresolved role. It never changes the recorded selection truth. Test an unrelated fixed role, duplicate alternative, missing directed path, unassigned tracker, missing source current factor, withdrawal of a single series member's power, and independent series measurements with no controller. `prepared-module.test.ts` exercises those boundaries through proposed construction. The distribution total, PV open-circuit point and rated charger current use separate comparisons in `engineering-functions.ts`. Keep their branch, ambient, output identity and thermal restrictions distinct.

## Charging instructions and optional nominations

| Use               | Source and capability                                                                                            | Requested comparison                                                                                                                            | Independent obligations                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Cycle charging    | Exact battery, charging mode, monobloc class, temperature, voltage interval and separately stated strict divisor | Initial phase with matching reference and proposed voltage. Current additionally needs charge-specific C from the same publication and a demand | No conversion of discharge capacity, float voltage or ambient into a fitted cell condition                             |
| Starter control   | Charger input, applicable variant or supported family, alternator class, threshold and ignition requirement      | Applied source and voltage. Start additionally needs the published dwell and proposed duration. Require the ignition state where specified      | A threshold does not establish latch state, derating or delivered power. A starter type needs its own column ownership |
| Program selection | Exact controller and named alternative, including equalization conditions                                        | Proposed jumper state selects a published program. A requested profile may be compared independently                                            | No assumed setting, installed jumper or approval for a given chemistry                                                 |
| Loaded charging   | Retain conflicting endpoints separately from rated output                                                        | An explicit charge operating envelope request preserves the unresolved decision on withdrawal                                                   | A nameplate or unloaded ambient point cannot resolve thermal performance                                               |

Apply [optional interpretation](ARCHITECTURE.md#optional-interpretation) only at discovery. Keep the same roles, logical endpoints, terminal, authority and fitted requirements in either arm. An uncertain table heading belongs in the held evidence view. Scope authorization cannot be inferred from co-occurrence.

## Minimum contributions to proposed designs

The model list and function declaration in one retained publication can establish a descriptive review scope. An exact capture, responsible publisher and unambiguous local model witness prevent attribution to another product. A declared function alone cannot prove shared terminals, directed paths, transfer behavior, ratings or simultaneous use.

For the storage and regulated charging families, proposed design uses the following dependencies. Each row consumes existing exact functional checks or compares explicit project premises. A missing input withholds its dependent comparison. A contradiction remains visible.

| Proposed conclusion                | Minimum premises and unsound inference prevented                                                                                                                                                                                        |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `logical_charge`                   | Exact adjacent interfaces, domain, direction, active regulated path and receiving charge operation. A bidirectional battery may instead be discharging.                                                                                 |
| `charge_boundary`                  | Logical pair plus agreeing declared voltages, including consistency on a common battery port. A nominal class cannot supply an actual setpoint.                                                                                         |
| `charge_request`                   | Boundary and independently declared equal currents. A branch, bank or intervening device can change a current.                                                                                                                          |
| `rated_charge_request`             | Requested rated comparison at that boundary and its applicable source rating. Nameplate compliance cannot prove continuous service.                                                                                                     |
| `receiver_limits`                  | Agreed request and applicable receiver voltage and current comparisons, including any separate ceiling, peak-duration or terminal-point check. These limits do not establish temperature, BMS state, battery configuration or delivery. |
| Strict acceptance and installation | Preserve all receiver obligations and the independent installed edge. Neither a successful partial comparison nor an unbound fuse, switch or other position can complete a route.                                                       |

The [checkpoint record](ENGINEERING_INPUT_DEVELOPMENT.md#development-checkpoint-record) governs change evidence. Preserve earlier passport selectors and strict decision IDs.

## Protected conversion from a storage bank

For one radial service, `proposeElectricalDesign` takes the required storage class, one load and a permitted position inventory. The project specifies protection functions on the input and output boundaries, isolation state, circuit budgets, operating assumptions and proposed cable sections through `radial_service`. It cannot supply witnesses there. Multiple possible devices, ambiguous orientation, unbound positions or a missing holder require resolution. A proposed closed state has no observational authority.

- **Eligibility and structure.** Preserve the original selection gates. For a declared battery bank of the exact model with only the energy storage capability and one bidirectional DC port, that port is a unique structural candidate. Missing assignment authority remains open in `inherited:storage`. Preserve distinct directions on the conversion function. Require a single owned path. Passive devices need domain, participants and relationships. A switch also needs a unique configuration for the requested state. A fuse holder has two disjoint contact pairs. It cannot bypass the fuse. Decide `input-protection`, `input-holder`, `disconnect` and `output-protection` before handing the refined route to the ordinary binding and evaluation contracts.
- **Operation.** The project owns the load, voltage, duty, ambient point, orientation, altitude and efficiency assumption. A typical efficiency cannot supply loaded efficiency. Use the shared power/current calculations for the modeled operating point and compare `input.budget` and `output.budget` independently of reachability. Retain the original voltage envelope when examining a sensitivity point. Re-evaluate `real_power` and `current` using the applicable source conditions. A calculation may survive an open contact while the corresponding edge blocks delivery.
- **Endurance.** Duration times modeled conversion input power gives a demand in Wh. Nominal energy is an eligibility floor. Keep `mission.endurance` open without usable initial energy, operating trajectory, reserves, losses and cutoffs.
- **Installation.** The topology records proposed cable sections in order within each protection zone, with separate source tails. Require a witness for every downstream wire, including the final domain-to-demand link. No implicit return or repeated section. Keep physical terminal knowledge, holder seating, temperature limits, contact duty, protective application and clearing, fitted evidence and safety distinct. An unresolved circuit or unverified product cannot establish an installed success.

The current preparation can recover exact order rows from completed catalogue pages before a later truncation. The claim is local to the order code and printed current. Retain the partial document status, other variants and locators. A contact rating retains its cable restrictions, and converter nameplate watts and adjustment do not establish continuous watts. Keep protection role interpretation and independent verification separate from accepting a marking. Publication evidence on a second extraction of the same capture must be bound to its own assertion and must agree with the other publication proofs.

Regression coverage lives in `proposed-radial.test.ts`, `radial-projection.test.ts` and `protection-nameplate.test.ts`. Preserve the earlier selection and fitted passports as separate comparisons. Record changes by decision ID, including withdrawn and unaffected checks, without treating absence as a pass.

### Partial conditional evidence

A bank profile retains the declared class independently of continuous and timed discharge, charge recommendations and each stacking permission. Inter-unit authority is needed only on a populated axis. A single member on an axis uses the native count for arithmetic and supplies no stacking permission. Unknown limits cannot qualify the requested duty. An applicable exceeded ceiling still blocks even if duration is missing. Keep combined-operation prohibitions and conflicting rows visible.

A contact profile retains the published current ceiling when installation details are missing. A matching wire, count, torque, ordered stack and mounting remain necessary for full carry. Missing values on both sides cannot establish equality. A published ceiling can still reject a higher demand. A timed publication is independent of the continuous duty. Current partial compositions use `production-independent-conditions.v1` and the same admission checks as complete records. Preserve complete composition provenance and earlier replay selectors. The conditional engineering and PDF production path suites exercise partial evidence under fictional authority.

An exact single-circuit DC ON/OFF declaration can propose a controlled pair and two alternative configurations. A generic disconnect function, shared contact rating or pair of endpoints cannot. Logical state selection does not assert an observed position, physical pinout or ability to interrupt under load. Withdraw the declaration to remove the configurations while preserving independently supported product evidence.
A dense 312-page catalogue stopped at 50,000 items on page 203 with about 459,000 text code units. In a separate isolated PDF preparation the operator can request `pdf_item_budget: 'catalogue'`. This doubles the item budget to 100,000. The observed capture needed 69,881 blocks. The higher cap allows additional metadata and allocation, so it is opt-in and is independent of the unchanged byte, text, page and table limits. Preserve both runs and record the option with the request. Check the remaining extraction diagnostics and publisher evidence separately. Never retry silently or infer completeness from the larger budget.

For a generated radial discharge the selected storage witness owns proposed
series and parallel counts. Use that geometry for the functional checks and
the bound bank. A single native battery with one bidirectional DC interface
has one modeled terminal voltage at that instant. A contrary declaration
still blocks terminal consistency. This establishes no installed voltage,
charge setting, stacking permission, sensor reading or usable capacity.
Keep independent explicit contexts and historical inputs unchanged.

### Provisional contacts and inventory alternatives

The order qualifier owns the exact SKU, ampere cell and surrounding row.
For a column-major declaration require the positioned order, description
and complete ratings legend on one baseline under aligned headings. An
explicit `pdf_item_budget` of `order_pages` scans at most the existing dense
catalogue work budget. It charges even omitted text and retains only complete
matching pages within the ordinary item cap. Page and table omissions stay
visible. This mode cannot establish document completeness or release unrelated
table interpretations. Keep the default and older catalogue replays distinct.

- **Recognition and review.** An ampere token is a source observation.
  Preserve original model, capture, qualifiers and exact locators on additional
  proposals. No adjacent order, family withstand, time-delay wording or
  self-certified marking establishes fitted interruption. Keep repeated
  folio revision text distinct from an authenticated publisher. Explicit
  `inspect_pending` allows read-only comparison of retained, unconflicted
  captures with missing attribution. The operator shows these proposals
  disabled. The import and verification boundaries reject pending sources.
- **Logical design.** The shared contact projector owns the shapes. An
  independently supported single class fuse link, single-pole breaker or
  single-position passive block and explicit applicable domain can provisionally
  satisfy a logical witness. The two sides are structural, with no permission
  for reverse operation, polarity or series wiring. Multiple domains describe
  the same pole. The block never bridges the fuse. `input.holder_association`
  compares proposed class and recommended family independently of seating,
  tested combinations and primary duty. A class disagreement blocks that pair.
- **Operating limits.** Compare each available voltage marking with the maximum
  project voltage and nominal current with circuit budget in separate
  `*.marking.*` rows. These comparisons cannot satisfy `*.application`,
  a fault, clearing, coordination, thermal, attachment or safety decision.
  Retain model-specific exclusions, fitted evidence and mission requirements.
- **Authority.** After exact source reviews the operator can propose a separate
  primary, supplemental or passive revision from accepted evidence. The service
  rebuilds the selected revision, source inventory and review snapshot.
  Neither viewing nor preparing that draft records an interpretation decision,
  approval, canonical change or independent verification.
- **Alternatives.** By default every listed position remains mandatory.
  Explicit `inventory_mode: competing` enumerates the single-position radial
  role pools using the ordinary selector and evaluator. Retain fixed choices,
  partial alternatives and incompatible results. Unknown roles stay mandatory.
  Reject duplicate identities, repeated ambiguous protection functions and
  expansion above the existing option bound before enumeration. Never select
  a winner by input order.

Exercise the contact review, protection nameplate, large PDF, prepared
consumer UI and proposed radial suites. Repeat permutation, contradiction,
withdrawal and restoration checks whenever a premise changes. Record exact
decision changes separately for proposed and verified records.

A mapped storage interface contains a separate operating interval even
when there is no scalar proposal. Rebuild the exact composition before
showing the voltage question. Bind the type, both service directions,
all agreeing interval witnesses and capture identity to the same proposal.
Use the interval for `storage.voltage` only at the requested terminal point.
Its withdrawal cannot erase independent current or energy evidence.
Capacity, charging settings, temperature, cutoffs and fitted service remain
independent. Keep the historical selectors and test conflicting intervals,
changed projection, absent ownership and out-of-range operation.

For a single-circuit switch, retain each owned DC contact service separately.
Only a scoped switch function plus an explicit DC service witness can propose
the switched pair. Use the same duration parser in mapping and review.
Timed carry and cranking retain duty, seconds, the printed qualifier and
the cable basis. Neither establishes continuous use, interruption, recovery
time, switching under load or actual position. Withdraw one use without
dropping another, and withdraw the DC route when all owned services go.
Repeat the positioned PDF, contact review and radial regressions.

For `disconnect.marking.max_contact_voltage`, the isolator belongs to the
input circuit. Compare its explicit working maximum against one applicable
absolute, bidirectional DC marking on the proposed switch. Use the ordinary
qualified-property contract. Keep the result provisional. Without that
marking, retain requested continuity and withhold just this comparison.
Test equal, exceeded and withdrawn ceilings, a different output voltage,
AC labels, sibling models, adjacent continuation text and restoration.

At product entry test the same bytes without catalogue support, pending
inspection, eligible catalogue, excluded matching answers and independent
reviewed profiles. Check each capture and exact extraction, profile
withdrawal before writes, conflicting labels and complete publication text
independently from local table ownership. Retest the fictional first admission
and separate verification with an empty catalogue. Record the required
human decisions separately from draft controls and elapsed test time.

## Minimum radial evidence and markings

Measure minimum data by removing source rows before extraction as well as by withdrawing prepared decisions. An individually scoped declaration needs exact model, separately identified order when different, and explicit function. Bind labelled HTML rows or aligned PDF cells independently. Other document context can travel with the extraction. A nested sibling needs a separate ownership boundary. Keep unknown continuations and competing values on the affected quantities until resolved. Bind the direction and DC domain from the function or an exact supply row. A logical supply is sufficient to compare its own range. It cannot establish sensor channels or an accessory output. A generating module point requires its own model and the printed irradiance, cell temperature and spectrum. Preserve the projected measurement and its source locator together.

A DC storage role, DC conversion role and explicit single-circuit DC ON/OFF function supply independent logical interfaces. When the same function heading is independently bound to the retained edition, expose an explicit function-only review even on a richer plate. Withdrawing all optional rows must retain the same logical scope as omitting them before extraction. Withdrawing the function itself removes that basis. A draft, a logical preview and a separately approved function each have distinct authority. Reconcile each role, relationship and configuration in admission and reverify changed content. Physical terminals and observed switch position remain unknown. Device type, applicable DC domain, pole identity and fuse class or geometry still govern passive contact construction. Series association needs separate evidence. Storage energy and duty, mission adequacy and installation remain independent.

`disconnect.marking.max_contact_voltage` compares the input circuit maximum to one unconditioned contact maximum. Keep unresolved continuations visible as ambiguous evidence, regardless of case. A numeric contact marking requires neither a carry rating nor a fitted observation. `conversion.marking` compares the requested DC input and output points with the published input and adjustment intervals and the output demand with rated amperes and watts. The structured `marking_only` restriction excludes operational use. A match leaves setting, loaded performance, orientation, thermal and altitude derating and duty open. Removing a marking withholds its own comparison. Ambiguous choice of device must not select a convenient marking. Test each boundary, the exact approved topology, stale consent, withdrawal and restored scope in the sparse-system, contact-schedule, competing-publications and proposed-radial regressions.

For the radial converter, compare the four published markings separately. If there is no separate marking, a single admitted and applied operating predicate for the same component, value, unit, basis and requested point can address that design question. Keep the literal marking unknown. The optional `covered_by` field names the operative result and retains its truth, including NO. The four pairs are input range with `dc_conversion.input_voltage`, output interval with `dc_conversion.output_voltage`, output amperes with `dc_conversion.current` and watts with `dc_conversion.real_power`. A provisional bank, an ambiguous source, a missing setting or an uncovered condition cannot supply that authority. An explicit marking remains independently comparable. Preserve logical construction, installation obligations and fitted state separately.

The transfer fixtures exercise storage discharge and energy, DC conversion, switching, protection and fuse association. Check identity, function, domain, direction and printed property at review. Check loading and the stated Vin separately in operation. Retain distribution, publisher and role decisions with the exact publication. For installation require applicable wiring, terminal identity and protection evidence. Fitted state needs its own observations. Run `specification-transfer`, `contact-schedule-review` and `sparse-system` in ordinary regression and repeat the operator lifecycle on the built server.

## Required architecture proofs

Each @ row extends the named family rows above. They own the staged
prerequisites. The two symbols are the production rule entry and downstream
consumer. The test title carries the corresponding [tag]. Each tag names
one independent fixture contract in `scripts/architecture-proof.ts`.
The coverage claim is limited to those scenarios and IDs. Unlinked families
and additional predicates remain outside this automated proof, even when
other regression tests exercise them.

| Proof                          | Families                                                                                               | Rule                                                                                              | Consumer                                                                                      | Ordinary test                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| @transfer                      | conversion.dc-duty, distribution.contact-and-ways, protection.dc-interruption-clearing, system.mission | packages/ingestion/src/compact-specification.ts#compactSpecification                              | packages/ingestion/src/prepared-design-preview.ts#previewPreparedDesign                       | packages/ingestion/tests/specification-transfer.test.ts               |
| @equality                      | conversion.dc-binding                                                                                  | packages/engineering-core/src/source-grounded-draft.ts#parseSourceGroundedDraft                   | packages/engineering-core/src/qualified-engineering-properties.ts#compareEngineeringProperty  | packages/engineering-core/tests/engineering-value-equivalence.test.ts |
| @restrictions                  | conversion.dc-duty                                                                                     | packages/ingestion/src/compact-specification.ts#compactSpecification                              | packages/engineering-core/src/engineering-functions.ts#evaluateFunctionalDiagnostic           | apps/ingestion-admin/tests/sparse-system.test.ts                      |
| @lifecycle                     | conversion.dc-binding, conversion.dc-duty                                                              | packages/engineering-core/src/proposed-radial.ts#planRadialService                                | packages/engineering-core/src/proposed-design.ts#proposeElectricalDesign                      | apps/ingestion-admin/tests/sparse-system.test.ts                      |
| @reference                     | pv.reference-module-temperature, pv.dispatch-and-clipping                                              | packages/engineering-core/src/functional-engineering-evaluation.ts#currentFunctionalRatingContext | packages/engineering-core/src/engineering-functions.ts#evaluateFunctionalDiagnostic           | packages/engineering-core/tests/engineering-functions.test.ts         |
| @visual                        | pv.dispatch-and-clipping, conversion.dc-duty                                                           | packages/ingestion/src/visual-evidence.ts#resolveVisual                                           | packages/engineering-core/src/proposed-design.ts#proposeElectricalDesign                      | apps/ingestion-admin/tests/prepared-controller-lifecycle.test.ts      |
| @publication                   | pv.dispatch-and-clipping, conversion.dc-duty                                                           | packages/ingestion-runtime/src/publication-provider.ts#planPublication                            | packages/ingestion-runtime/src/publication-dispatch.ts#runPublicationDiscovery                | packages/ingestion-runtime/tests/publication-discovery.test.ts        |
| @study                         | pv.dispatch-and-clipping, conversion.dc-duty                                                           | packages/ingestion-runtime/src/reference-plan.ts#referenceSchedule                                | packages/ingestion-runtime/src/reference-coordinator.ts#createStudy                           | packages/ingestion-runtime/tests/reference-study.test.ts              |
| @dependencies                  | conversion.dc-duty                                                                                     | packages/ingestion/src/authored-fact-review.ts#relatedAssertions                                  | packages/ingestion/src/authored-admission.ts#reconcileAuthoredEngineeringScope                | packages/ingestion-runtime/tests/source-grounded-authoring.test.ts    |
| @witnesses                     | pv.dispatch-and-clipping                                                                               | packages/ingestion-runtime/src/job-store.ts#publicationWitnesses                                  | packages/ingestion-runtime/src/job-store.ts#intakeScope                                       | packages/ingestion-runtime/tests/job-store.test.ts                    |
| @intake                        | conversion.dc-duty                                                                                     | packages/ingestion/src/production-contracts.ts#validateProductIntake                              | packages/ingestion-runtime/src/job-store.ts#intakeScope                                       | apps/ingestion-admin/tests/ingestion-research.test.ts                 |
| @maintainer                    | pv.dispatch-and-clipping, conversion.dc-duty                                                           | packages/ingestion-runtime/src/reference-coordinator.ts#referenceDraftChange                      | packages/ingestion-runtime/src/reference-coordinator.ts#createStudy                           | apps/ingestion-admin/tests/reference-observer.test.ts                 |
| @applicability                 | pv.dispatch-and-clipping                                                                               | packages/engineering-core/src/applicability.ts#covers                                             | packages/ingestion/src/evidence-reconciliation.ts#reconcilePublications                       | packages/ingestion/tests/evidence-reconciliation.test.ts              |
| @companion                     | pv.dispatch-and-clipping                                                                               | packages/ingestion/src/evidence-reconciliation.ts#publicationInventory                            | packages/ingestion/src/prepared-consumer-review.ts#productReviewPlan                          | packages/ingestion/tests/evidence-reconciliation.test.ts              |
| @observations                  | pv.dispatch-and-clipping, pv.reference-module-temperature                                              | packages/ingestion/src/observation-contract.ts#observationForm                                    | packages/ingestion-runtime/src/reference-plan.ts#referenceWire                                | packages/ingestion-runtime/tests/observation-contract.test.ts         |
| @solar-path                    | pv.dispatch-and-clipping, pv.tracker-and-start                                                         | packages/engineering-core/src/functional-engineering-evaluation.ts#evaluateFunctionalEngineering  | packages/engineering-core/src/installed-pv-bridge.ts#evaluateInstalledPv                      | packages/engineering-core/tests/engineering-functions.test.ts         |
| @battery-point                 | conversion.dc-binding, system.mission                                                                  | packages/engineering-core/src/functional-engineering-evaluation.ts#evaluateFunctionalEngineering  | packages/engineering-core/src/installed-operating-bridge.ts#evaluateInstalledOperating        | packages/engineering-core/tests/proposed-radial.test.ts               |
| @language                      | conversion.dc-duty, fit.geometry-and-thermal                                                           | packages/ingestion/src/interpreted-observation.ts#interpretedOperand                              | packages/ingestion/src/reconcile-evidence-packet.ts#reconcileEvidencePacket                   | packages/ingestion/tests/language-reading.test.ts                     |
| @benchmark                     | system.eligibility-integrity                                                                           | packages/ingestion-runtime/src/benchmark-policy.ts#benchmarkCapability                            | packages/ingestion-runtime/src/reference-count.ts#verifyBenchmarkCount                        | packages/ingestion-runtime/tests/benchmark.test.ts                    |
| @context                       | pv.dispatch-and-clipping                                                                               | packages/ingestion/src/rendered-dependencies.ts#restrictionFailure                                | packages/ingestion/src/visual-evidence.ts#corroborateTable                                    | packages/ingestion/tests/visual-evidence.test.ts                      |
| @dependency                    | pv.dispatch-and-clipping                                                                               | packages/ingestion/src/rendered-dependencies.ts#restrictionFailure                                | packages/ingestion/src/visual-evidence.ts#corroborateTable                                    | packages/ingestion/tests/visual-evidence.test.ts                      |
| @renderedsupport               | pv.dispatch-and-clipping, pv.reference-module-temperature                                              | packages/ingestion/src/rendered-text.ts#hiddenRuns                                                | packages/ingestion/src/visual-evidence.ts#corroborateTable                                    | packages/ingestion/tests/visual-evidence.test.ts                      |
| @visual-premise-reconciliation | pv.dispatch-and-clipping                                                                               | packages/ingestion/src/evidence-reconciliation.ts#publicationInventory                            | packages/ingestion/src/prepared-consumer-review.ts#productReviewPlan                          | packages/ingestion/tests/evidence-premises.test.ts                    |
| @scopeproof                    | pv.reference-module-temperature, pv.dispatch-and-clipping                                              | packages/ingestion/src/battery-class-scope.ts#deterministicRestrictions                           | packages/ingestion/src/prepared-consumer-review.ts#productReviewPlan                          | packages/ingestion/tests/independent-observations.test.ts             |
| @reconciliation                | pv.dispatch-and-clipping, conversion.dc-duty                                                           | packages/ingestion/src/evidence-reconciliation.ts#reconcilePublications                           | packages/ingestion-runtime/src/job-service.ts#currentEngineeringRecord                        | apps/ingestion-admin/tests/prepared-controller-lifecycle.test.ts      |
| @research                      | pv.dispatch-and-clipping, conversion.dc-duty                                                           | packages/ingestion-runtime/src/reference-policy.ts#researchCost                                   | packages/ingestion-runtime/src/reference-plan.ts#readStudyOutput                              | packages/ingestion-runtime/tests/reference-study.test.ts              |
| @recovery                      | pv.dispatch-and-clipping, conversion.dc-duty                                                           | packages/ingestion-runtime/src/accounting.ts#totals                                               | packages/ingestion-runtime/src/reference-coordinator.ts#blockedStudy                          | packages/ingestion-runtime/tests/reference-study.test.ts              |
| @transport                     | pv.dispatch-and-clipping, conversion.dc-duty                                                           | packages/ingestion-runtime/src/reference-execution.ts#allocationBalance                           | packages/ingestion-runtime/src/reference-count.ts#verifyCount                                 | packages/ingestion-runtime/tests/reference-study.test.ts              |
| @bus                           | pv.dispatch-and-clipping, conversion.dc-duty                                                           | packages/engineering-core/src/functional-engineering-evaluation.ts#currentFunctionalRatingContext | packages/engineering-core/src/functional-port-evaluation.ts#evaluateFunctionalPortRequirement | packages/engineering-core/tests/engineering-functions.test.ts         |
| @contact                       | distribution.contact-and-ways, physical.terminal-and-cable                                             | packages/engineering-core/src/installed-power-evaluation.ts#evaluateInstalledPowerTopology        | packages/engineering-core/src/whole-system-evaluator.ts#evaluateInstalledSystem               | packages/engineering-core/tests/conditional-engineering.test.ts       |
| @pole                          | protection.dc-interruption-clearing, protection.ac-interruption-clearing                               | packages/engineering-core/src/authored-protection.ts#protectionPublicationObservations            | packages/engineering-core/src/installed-circuit.ts#evaluateInstalledCircuits                  | packages/engineering-core/tests/installed-circuit.test.ts             |
| @incremental                   | pv.dispatch-and-clipping, conversion.dc-duty                                                           | packages/ingestion-runtime/src/incremental-budget.ts#financialPosition                            | packages/ingestion-runtime/src/accounting-journal.ts#fileResearchLedger                       | packages/ingestion-runtime/tests/incremental-budget.test.ts           |
| @counting                      | pv.dispatch-and-clipping, conversion.dc-duty                                                           | packages/ingestion-runtime/src/reference-count.ts#countProjection                                 | packages/ingestion-runtime/src/reference-policy.ts#fitsWindow                                 | packages/ingestion-runtime/tests/reference-study.test.ts              |
| @assetgap                      | pv.dispatch-and-clipping, conversion.dc-duty                                                           | packages/ingestion-runtime/src/publication-provider.ts#withinDeclaredCoverage                     | packages/ingestion-runtime/src/publication-dispatch.ts#runPublicationDiscovery                | packages/ingestion-runtime/tests/publication-discovery.test.ts        |
| @automatic                     | pv.dispatch-and-clipping, conversion.dc-duty                                                           | packages/ingestion/src/engineering-verification.ts#verifyApprovedAdmission                        | packages/engineering-core/src/proposed-design.ts#proposeElectricalDesign                      | apps/ingestion-admin/tests/prepared-controller-lifecycle.test.ts      |
| @documents                     | pv.dispatch-and-clipping, conversion.dc-duty                                                           | packages/ingestion/src/document-reconciliation.ts#reconcileDocuments                              | packages/engineering-core/src/proposed-design.ts#proposeElectricalDesign                      | apps/ingestion-admin/tests/prepared-controller-lifecycle.test.ts      |
| @accounting                    | conversion.dc-duty                                                                                     | packages/ingestion-runtime/src/accounting.ts#exposure                                             | packages/ingestion-runtime/src/interpretation-provider.ts#interpretWithProvider               | packages/ingestion-runtime/tests/interpretation-provider.test.ts      |
| @contract                      | conversion.dc-duty                                                                                     | packages/ingestion/src/interpretation-replay.ts#prepareInterpretationContract                     | packages/ingestion/src/reconcile-evidence-packet.ts#reconcileEvidencePacket                   | packages/ingestion/tests/evidence-packet.test.ts                      |
| @pilot                         | conversion.dc-duty                                                                                     | packages/ingestion/src/interpretation-replay.ts#prepareInterpretationRequest                      | packages/ingestion/src/interpretation-replay.ts#reconcileInterpretation                       | packages/ingestion/tests/pilot-relationship.test.ts                   |
| @witness                       | distribution.contact-and-ways                                                                          | packages/ingestion/src/prepared-design-preview.ts#previewPreparedDesign                           | packages/engineering-core/src/proposed-design.ts#proposeElectricalDesign                      | apps/ingestion-admin/tests/sparse-system.test.ts                      |

The transfer contract covers exact model and order ownership, per-property
source evidence, typed review and unverified preview only. The voltage
comparison tests schema grounding and independent truth versus permission.
The converter requires separate witnesses for input range, output range,
current and power. Continuous points bind the stated input voltage. Requested
watts at the regulated voltage determine demand, without inferring input
losses or fitted wiring. A missing or disputed rating does not remove a
separately witnessed conversion function. The switch schedule needs a DC
witness for logical construction. When its last support is removed, identify
lost predicates explicitly. No fixture statement count is a selection rule.

### Scope of the operating proofs

Read prerequisites as a relation between a constrained quantity and an
operating point. The order of the nouns alone cannot establish ownership.
Preserve the literal note and ask which property it constrains when the
relation cannot be scoped. A supply point required for output watts does
not replace a published input interval.

The single-string reference proof checks two independent budgets on an
explicit solar charging path. Every member needs bound Pmax at the same
reference conditions. Series members also need common Imp. A nominal
limit needs its own applicable battery class. Modeled input demand needs
the requested watts and stated conversion efficiency. Neither arithmetic
result establishes tracker permission, current bounds, a clipping decision,
field production or fitted delivery. Historical v1 and v2 obligations keep
the recorded grouping behavior. Fresh controller arrays use v3, recorded
as installed proof 1.42.0. Multiple strings still require the complete
grouping and sharing proof.

The switch witness distinguishes the continuous DC marking from timed
contact duty. The input budget compares only to a separately retained
marking with explicit comparison scope. Cable reduction, contact stack
and installation remain open. Earlier unsupported-use dispositions remain
excluded. Confirming a new marking changes the content under review.
Radial demand uses loaded efficiency for watts and duration for watt-hours.
Only current needs voltage. None of these quantities establishes endurance.

## Visual dependency details

For the registered visual proof, retain the original capture, model, edition, page, figure and normalized region before interpretation. Resolve the adjacent model column and nominal battery condition with the full page and final notes. A qualified DC battery-output rating in charging mode can feed the existing controller current or class-specific power comparison. The 48 V power comparison depends on the selected class and supported watts. The independent charging current and 24 V class must survive its withdrawal. Reference observations, example fuses, estimated curve readings and ambiguous junctions cannot supply an exact electrical operand. Fitted wiring, thermal performance and protection retain their own prerequisites.

## Approval and interpretation survival

The automatic proof uses the ordinary controller and battery path. The human selection binds the published class, current, power and qualifying evidence. The persisted technical comparison must include every approved member and no extra assertions. Require a current v3 selection, content and interpretation match before relying on that receipt. Preserve the other authority versions and stricter independent-person controls. A lost 48 V class or withdrawn rating withholds the class-specific power check. Charging current has a separate dependency. The 24 V comparison and partial nonvisual selection remain independent of physical fitting. Exercise interruption, collision, stale consent, evidence substitution and condition loss under isolated stores.

## Discovery and comparison proof

The publication proof follows native bytes through a high-detail attachment, a sealed local reply, ordinary reconciliation, a held unfamiliar concept and a separately recovered conditioned rating. A valid citation may be human-reviewable without matching an automatic rating. Without a scoped model, role, quantity, operating condition and applicable authority, a suggestion has no verified engineering use. The automatic proof independently checks the printed 12, 24 and 48 V meanings and the separate charging output. It reproduces 19 changes caused by current across five conditions. Preserve functional:charger.rated_charging_power, functional:charger.rated_charging_current, functional:bank.voltage, functional:charge-link.acceptance, inherited:charging.sun and inherited:storage. Physical attachment and fitted observations stay independent.

## Research and coverage preservation

Reference inputs are outside the 36 family contracts. No new model facts, interface, installation observations or operating premises follow from them. The ordinary archive test command executes ReferenceInventoryTest for the source and review seals. The asset proof separates withdrawal of an available item from a repeated declared exclusion. For example, retain array.whole_input_isc and charger.rated_charging_power as independently conditioned controls. Neither a reader agreement nor a reported image replaces their minimum decision evidence.

For research v2 use reference.coverage before disclosure, reference.identity and reference.risk for the exception queue, and reference.denominator for scoring. The coordinating record needs inspected pages or explicit absence, separate seals and version pins. Comparison needs the exact technical tuple and original regions. Review needs a single evidenced interpretation or a hold. Scoring needs the resolved unique assertion and an attributable stage assessment. ReferenceInventoryTest exercises the three 24-row regressions, sampling, divergent meanings, corrections, coverage and score withdrawal in ordinary archive validation. No production definition, engineering decision ID, rule family or authority changes. Repeat the published UI and archive checks after changing any of the pinned files.

## Automated independent reference studies

Reference v10 changes automatic screening and question ownership only. Require the Python unattended screen test, first-pair and absence tests, the registered reference study and observer tests, and the isolated built-browser runs in CONTRIBUTING. Prove four independent seals then two matching challenges without any in-flight operator decision. Verify delivery of the whole original page, one grouped question, saved unresolved outcome, unchanged assertion denominators, cold readback and expired-permission review. Require a visibly marked source, an empty scan and a conflicting observation. A missing or changed source or permission must still block the dependent operation. Carry the actual affected study slots and saved revisions into the owner handoff. No family, product approval or calculation obtains engineering authority from a page inspection.

The study proof registers the isolation and continuation contract. ReferenceInventoryTest covers technical identity, printed ownership, independent quantities on the same line, sampling, counterexamples, challenge and corrected denominators. A two-reader agreement cannot change array.whole_input_isc, charger.rated_charging_power or required evidence in any family. Require the same evidence for selection, logical construction, operational comparison, terminal fit and actual installation after this research step.

## Financial and delivery proofs

The counting and incremental proofs cover strict fallback, padded input, cost tier selection, run commitments and pending quotes. The accounting book retains disputed metered costs even inside padding. Test an unchanged unrelated scope and changed count or rate before replay. The owner handoff tests verify independent payload and permission evidence recovery. These operational changes leave all 36 engineering families, evidence requirements and authority boundaries unchanged.

### Recovery proof scope

The journal proof covers resumed research across the PV and conversion workloads. No engineering property, topology or acceptance rule depends on the backup destination. The reducer owns net and hold. The coordinator owns task identity and terminal presentation. Use an exact reservation, dispatch, usage and accounting prefix to prove disputed, uncertain, held and unrelated states. Recheck signed-head fixed decision IDs, partial approval, withdrawal and unaffected work with the [recovery procedure](PRIVATE_RECOVERY.md). Require the owner archive gate to detect missing content, false link witnesses, bad history and stale health.

## Research and interface proofs

The transport proof checks mutually exclusive receipt origins, fresh credit and exact count replay. Require the intercepted Windows exercise with a complete fictional six-operation built operator run. Research affects no product property or family authority. The bus proof checks the controller battery domain independently of its charge profile. Retain the switch and primary pole controls in conditional-engineering and installed-circuit. Terminal installation, voltage envelopes, sustained carry and fault interruption retain separate evidence.

Use both E1 breaker variants to compare the complete direct passport with the ordinary recommendation and both reopened artifacts. Require the two primary pole domain decisions alongside unresolved clearing and the blocked AC alternative. Preserve explicit legacy combined-power requests in the built controller lifecycle, including the 1.40 revision and original obligation set. Recheck the full decisions and original inputs of the adverse overload. The voltage of either endpoint cannot stand in for contact carry.

## Permanent operator and compact inventory proofs

Require the [operator register](OPERATOR_READINESS.md) for every surface, including configurator and inspection. The study proof requires two distinct ordered readings of a variant row, a restriction on another page, both cap checks and malformed-reference refusal. The native browser exercise adds stale stop, interrupted settlement, changed authority, expired permission, cancellation, uncertain dispatch and truncated response under pause. Verification automation cannot establish human understanding. No engineering family, product, fitted observation or scoring denominator gains authority from transport.

## Reference v9 construction proof

The [construction contract](OBSERVATION_CONSTRUCTION.md) governs the upstream QA boundary for all 36 families. Reference evidence changes no installed decision. The study proof in `reference-study.test.ts` requires actual reconstructed observations, two distinct model owners, unfamiliar unit retention, remote notes and unchanged historical v8 limits. Negative witnesses remove a note, change the printed subject, drop a sign, replace a unit and supply stale readiness evidence. Partition tests require complete page inspection, disjoint primary ownership and full distant references. Operator proofs require exact currency, local clock handling, expired sessions, actual active closure, receipt reconstruction, unchanged and changed permission, holds, corrupted judgments, charge disagreement and independent acceptance. Retest when any dependency changes.

### Maintainer decisions and observation

Study display is an operator preference. It supplies no premise for any of the 36 families. The built shell owns the colors and applies them only to its own review document. The original document and its rendered page, selection, annotations, drafts, consent and verification remain independently owned. `study-appearance.test.ts` covers the actual shell and review markup, a late frame, a refused document, unrelated content, unavailable storage and untouched edits. Repeat the visual checks on an isolated build. Preserve the original release and all evidence during a break. No setting can move a grant to the next build.

All 36 families inherit this review boundary. No change to a physical fit, operating or mission decision follows from research. The scoped judgment belongs to the authenticated operator. Persist one changed finding with its original, check matching pages and preserve unrelated members. The maintainer proof exercises that same production change check, interrupted observation, redaction and absence of authority. The ordinary visual, authored and automatic lifecycle proofs retain the separate product approval and content readback boundaries. Python tests exercise the actual denominator. Native Edge tests must hit the rendered controls and verify saved bytes. Repeat changed cases, including adjacent owners, note withdrawal and stale recovery, before live use.

Bind the observer to the authenticated coverage, resolution or acceptance record itself. A published coverage copy can arrive later. A reference can exist before acceptance. Neither establishes the person's decision. Match stops and amendments to the persisted transition from the submitted revision. The maintainer proof requires the coverage receipt before publication, no attribution of it on refusal and no backfilling a closed attempt with a later submission. Missing receipts, misunderstood outcomes and submissions outside the goal remain unverified.

### Reference administration and recovery evidence

Regression obligations apply across all 36 families with zero new product or installation authority. The request owns the target model. The source supplies the original printed owner. The operator may change an interpretation within that target or explicitly reject a foreign reading. Check the built review for no editable subject, neutral help that leaves both untouched and edited decisions unchanged, an independently entered rejection reason, a saved correction within scope, and unchanged adjudication counts after reopening.

In the two-tab exercise require an isolated operator route, instructor-only simulated events, exact stop revision and grant, refusal of early resume, restoration without dispatch, and one settled result per request. Verify navigation at rest and the running restriction, label edits without request changes, cancelled deletion, confirmed retirement, inaccessible stale addresses, cleared queue and unchanged original receipts. A clean queue never erases evidence. Keep the interrupted run and its status separate from a simulated uncertain provider reply.

For intercepted practice keep the launcher-generated source, exercise choice, study proposal, authorization and saved findings distinct. Test the exercise list with four situations in one paired session, edits before consent, cross-study digest rejection, a refused count and an uncertain charge alongside a saved review. Back and Forward must never perform a mutation. Require explicit fresh permission only for a new scope. Protect edits on exit. Reopen the original decisions and check evidence, grants and charges separately. This is an operator requirement with no change to electrical selection, wiring or fitted obligations.

The administrator sets up one pinned pair in the intercepted host. The coordinator owns the proposal, grant and financial stop. Reproduce a saved positive funding shortfall after a completed task with a zero shortfall. Compare the original pause with restored limits, a later observation, unchanged dispatch count, and explicit resume. Preserve later settlement for a manual stop in flight. Refuse stale setup, different sources, excessive bounds and any implicit authorization. Test both a failed count and an uncertain generation. The Python adjudicator owns distinct specification identity. Trace decisions and corrections to their original pages through the built dashboard before and after acceptance. The research dashboard cannot change selection, electrical comparisons, installation verification or product authority.

### Rendered support and shared scope

The renderedsupport and visual-premise-reconciliation entries bind visual observation and technical use separately. A charge comparison needs the actual rated output, model and class. Its current limit remains independent unless the shared column itself is contested. The PV string and tracker checks require correctly owned Voc. Check Isc as an independent numeric input even if both candidates fall below the receiver threshold. Preserve installation and fitted requirements independently. Test corruption, missing proof, sibling headers, partial clips, hidden text, contradictory limits, current requalification and selective restoration.

Research recovery proofs live in scripts/test_reference_review.py and scripts/test_reference_inventory.py. Check local errors, common premises, multiple cited pages, marked and unmarked gaps, explicit coverage losses, receipt substitution and independent technical recovery. scripts/test_benchmark.py owns the exposed scoring mutations, alternate references and spend refusal. These have no product authority. Replay the sealed vectors and individual installed engineering cases separately.

### Portable visible evidence

The rendered support proof exercises two independent boundaries. A PDF's
encoded layout supplies the model, row, class and publication imprint. The
visible contribution of the same runs is checked in a separate local view
with the locked PDF.js Standard 14 assets. Mixing the substitute font metrics
into source geometry can change row grouping. Compare the operation sequence
before filtering. Changed operations, missing ink, clips and masks still
withhold the affected reading. Keep all three paint passes and thresholds.

For raster originals, build both reference weights from the packaged
Liberation Sans faces. A disconnected midline dash under an overhang can be
segmented independently. Each component still has to match without a model
dictionary. No character is supplied from the proposed answer. Exercise the
same standard-font schedules, genuine raster, wrong column and blank cells
on Windows and hosted Linux. Repeat with system font loading disabled. Record
text visibility, preparation and rendered support separately. A passing
platform cannot certify another host's fallback behavior.

### Required page and observation proofs

The dependency proof exercises the complete displayed source, model, row, operand, referred note, further conditions and conflicting ownership. The affected decision is `functional:charger.rated_charging_power` at the specified nominal class. A positive technical rating can supply a rated comparison only. Voltage classes, current, project settings, continuous duty and fitted terminals are separate premises. Full-page instructions can require a remote restriction. Repeated, tightly cropped and overlapping regions neither grant nor deny support on geometry alone. Check actual use after withdrawal, restart and restoration.

The observations proof reads the generated research, challenge, publication and targeted request envelopes and verifies literal and unit interpretation. It covers the shared evidence boundary across all 36 families. No new engineering consumer is authorized by the protocol. Compare the complete unmasked preparation, crop-based referral and public-schema replay on isolated records. Preserve wrong-owner and clipped PV adversaries alongside positive module current and voltage checks. Recheck the proof index, negative controls, matched decisions and the inert financial journal whenever representation changes.

## Scope and interpretation proofs

The language proof starts with independently authored original evidence and scoped interpretations. A normalized value needs compatible dimensions and attribution. A proposal still needs a reviewed role. Temperature comparisons require the operating measurement point. Unknown meanings and incomplete conditions retain evidence without a usable rating. Test distinct source identities and equivalent normalized results. The benchmark financial proof governs confidential research preparation only. It cannot contribute engineering eligibility.

The context proof applies to a battery-class power limit, its full source context and current interpretation. Cover supplementary affirmative, ambiguous, contradictory, transferred and unrelated lines on the directed sheet. Keep explicit confirmation distinct from an incomplete positive prefix. Require the correct class and model for the independent rating. Remove disputed support from current use even when an archived approval remains internally consistent.

The battery-point proof permits a single active native battery terminal only when direction, mode and exact use establish that point. No implied loaded loss, setting or physical fit follows. The solar-path proof joins separately evidenced input, conversion and battery output. Retain the exact array and reference operating factors. A path cannot confer sharing permission, input capacity or protection adequacy. Preserve previous interpretation selectors for replay. Exercise both new paths against competing and withdrawn witnesses and unchanged downstream results.
