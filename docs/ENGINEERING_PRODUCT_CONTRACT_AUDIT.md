# Engineering product contract audit

The product contract starts at the production consumer. A stored quantity is
ready for engineering use when its meaning, units, owner, source applicability,
approval and verification all match that consumer's expectations. A fitted
result also needs independent project evidence. The checks below identify the
live code that owns those decisions. The retained manufacturer cohort exercises
the contract after it has been established.

## Product-owned input families

The canonical paths are rooted in `data/schemas/component.schema.json`. A source
profile is part of the canonical record. Applicable installed ratings still
depend on the production consumer's authority and scope checks.

| Existing capability | Canonical root or member | Production consumer and required input | Ordinary source path or open binding |
| --- | --- | --- | --- |
| Functional declarations and product role | `product_role`, `capabilities`, `engineering_profile.functional_model`, `engineering_profile.source_specification.facts[].conditions`, `engineering_profile.property_bindings` | `functional-engineering-evaluation.ts` and the installed power evaluator qualify exact functions, modes and interfaces before using any numeric member. Multiple independently supported functions share one component identity. | The authored approval selects the separately reviewed auxiliary function assertion and the properties that apply to each function. Twinway binds its distribution strip and measuring head to one product and a shared supply group, then checks their distinct published temperature limits in one installed evaluation. |
| Explicit capability exclusions and named companion inventories | `unsupported_capabilities`, `required_accessories`, `required_converters`, `interfaces` | `product-binding-evaluation.ts` distinguishes an explicit source-backed NO from an unknown capability. `component-library.ts` compares the exact installation inventory, and `installation-purchasing.ts` accounts for required accessories. | Moor passes its exact interface and companion checks, blocks a different converter, and holds when the installed accessory list is missing. Its explicit conversion exclusion blocks the selected Phase 5 predicate only after verification. |
| Exact electrical interfaces and directed paths | `ports`, `capabilities`, `power_paths` | `installed-power-evaluation.ts` checks exact instance, endpoint direction, domain and applicable mode. The installation owns edges and operating direction. | Ordinary composition and field approval bind the path to ports from the same publication. Compatible variants or unnamed unrelated ports cannot fill a missing endpoint. |
| Native battery data and permitted banks | `battery`, `electrical.nominal_voltage_v`, `capabilities`, `conditional_engineering` | `canonical-battery-charge.ts`, `installed-storage-assembly.ts`, `installed-operational-adequacy.ts` and `battery-power.ts` consume per-unit V, Ah, Wh, charge acceptance and explicit limits by placement. Series or parallel operation depends on the applicable exact installed units. | An exact source declaration binds energy storage to its named bidirectional port. The fitted bank computes energy from the verified voltage and capacity. The Heather dispatch compares actual routed charge to source guidance and the hard ceiling while the charger uses independently supplied project settings. |
| Battery discharge, BMS and heating | `battery_discharge_service`, `engineering_profile.battery_operating` | `mission-storage.ts`, `installed-energy-evaluation.ts` and `installed-operating-bridge.ts` use named terminations, V, A, s, repeat interval, sensed °C, state of charge and documented prerequisite. | Source-backed current, thermal range and static BMS evidence have functional review paths. Heater activation and BMS recovery transitions lack an executable model. A cutoff temperature alone cannot exercise either behavior. |
| DC regulation and reverse paths | `power_paths[].dc_conversion`, `efficiency_fraction`, `ports[].reverse_input_blocking`, `engineering_profile.functional_model` | `directional-dc-conversion.ts` and `installed-power-evaluation.ts` distinguish rated V/A/W, fixed conversion efficiency, direction and actual project mode. | Ordinary composition binds complete directional envelopes and unconditional published reverse blocking. The fitted Loon consumer takes 75 W at 24 V for the independent 60 W load using its fixed 80% conversion rating. Typical-only evidence remains unresolved as a fixed rating. Wren and Sedge exercise reciprocal paths, the disabled charge direction and bounded reverse voltage. The input-voltage axis for output-power derating needs new engineering behavior. |
| PV reference, trackers, current and fault limits | `engineering_profile.pv`, `engineering_profile.trackers`, `engineering_profile.pv_controller_limits`, `ports[].pv_input_limits`, `preterminated_dc_cable` | `engineering-envelope.ts`, `installed-pv-array.ts` and `installed-pv-circuit.ts` require reference W/m², spectrum, measured cells, exact slots, source and return paths, and applicable absolute, operating and fault bounds. | Brook exercises the separate 30 VDC port limit, tracker duties, aggregate power, clipping and the directed DC solar conversion. The fitted Fable module test exercises a 12 A reverse exposure against the published 8 A continuous limit, the clearing envelope and the product's 1 A²s withstand. Shortening the project clearing window blocks that predicate without changing the interruption scope. |
| AC source and conversion duty | `ac_equipment`, `ports`, `power_paths`, `physical_connection_model` | `ac-design-fitting.ts`, `ac-fitted-operation.ts` and `installed-ac-system.ts` use VAC, Hz, A RMS, W and VA with separate source, bypass, charger, inverter and synchronized injection boundaries. | Rowan exercises normal same-phase operation with two separately published shares, firmware compatibility and a confirmed link. Linden and Kestrel exercise chronological timed inversion and actual battery receipt. Larch exercises timed synchronized assistance and independent bypass source isolation. Cove exercises timed single-phase bypass and the separately required recovery interval. |
| AC conductor identity and transitions | `connection_points`, `physical_connection_model`, `conductive_relationships`, `switching`, `ac_equipment.mode_configurations`, `ac_equipment.transition_service`, `ac_equipment.bond_relationship_id` | `installed-ac-system.ts` reconstructs the selected line and neutral paths, a separately reachable PE path, active bonds, source isolation and state transition evidence. | Cove exercises a reachable shore bond, a miswired PE lead, a switched neutral and static source isolation. Its scheduled 18 ms transfer satisfies a 30 ms tolerance, blocks a 10 ms tolerance and holds without the independent project premise. Its automatic transfer establishes the all-open interval and records interrupted demand. The independently authorized 20 ms interval satisfies a 30 ms load tolerance, blocks at 19 ms and holds without project authority. The Meadow split-phase case exercises both live poles, the shared trip and one measured downstream line-to-line loop. |
| Switching and distribution | `ports`, `connection_points`, `conductive_relationships`, `switching`, `conditional_engineering`, `operating_exclusion_controls` and the functional branch count | `installed-power-evaluation.ts` tests actual named positions. `installed-circuit.ts` and `circuit-demand-evidence.ts` require applicable carrying conditions and exact installed control witnesses before reducing duty. `engineering-functions.ts` compares the independently fitted outgoing circuits against the published count. | Reviewed contact carry retains gauge, conductor count, stack, torque and mounting applicability. The routed 300 A predicate compares each of those premises and withholds the rating for a different fitted gauge or count. The captive-key and electrical controller proofs exercise installed sizing with separately authorized states. The electrical proof reconstructs 38 A from 68 A of connected load. Twinway exercises simultaneous branch demand and separate fitted protection on each declared circuit. |
| Interrupting and coordination data | `integral_source_protection`, `circuit_protection`, `tested_dc_protection_combinations` | `installed-circuit.ts`, `installed-ac-faults.ts`, `installed-dc-selectivity.ts` and `tested-dc-protection-combination.ts` distinguish continuous current, interruption V/A and dynamics, clearing s, I²t, peak let-through and exact constituent arrangement. | Integral envelopes, scoped fuse curves and published breaker applications have ordinary compositions. An ordinary verified Q7 publication supplies the upstream breaker and its paired test arrangement. The installed predicate withholds credit before separately reviewing the association to the exact publication and two fault studies. With the association it accepts backup interruption while preserving the failed standalone rating. Unverified product evidence withholds credit. Historical V1 combinations keep their original fitted digest. |
| Conductors, connectors and installation fit | `connection_points`, `physical_connection_model`, `physical_connectors`, `physical_connector_associations`, `preterminated_dc_cable`, `installation_requirements.terminations` | `installed-circuit.ts`, `installed-parallel-conductors.ts`, `physical-connections.ts`, `pv-mating-assembly.ts` and `installation-connections.ts` require named points, conductor construction, area, material, arrangement and independent measured routing or fastening. | Hawthorn exercises inventory and installed mating. Briar exercises exact paired positions, the relationship's continuous carry, the terminal timed duty, and the published fault and open-leg-response scopes. Preterminated leads, approved construction and torque retain their independent comparisons. |
| Monitoring, measurement and control | `measurement`, `interaction_endpoints`, `qualified_values`, `engineering_profile.instrumentation` and `engineering_profile.assembly` | `installed-energy-evaluation.ts` consumes an exact supply/state schedule. `installed-operating-bridge.ts` binds instrument magnitude, accuracy basis and shunt applicability. The installed interaction and communication evaluators bind reviewed relationships to configured endpoints. The catalog validates the separate measurement-target inventory; no installed predicate reads the measurement instances as live sensing or control input. | A connected/disconnected fictional information link and model-scoped accessory requirements execute through ordinary product review. Published logical endpoints, physical mating, firmware applicability, exact control action and source measurement scope stay separate. Using the measurement-target inventory to drive installed control or to execute failed-link transitions requires additional engineering behavior. |
| Body geometry, installation settings and procurement | `dimensions_mm`, `weight_kg`, `installation_requirements` | `practical-installation.ts`, `installation-placement.ts`, `installation-purchasing.ts` and configuration consumers reconcile actual locations, clearances, settings, fit, quantities and separately supplied project quotes. | Ordinary review reaches measured clearances, exact kit use and purchasing. Harbor exercises a bypass setting's dependent installed fan choice, an independently configured range value and project cooling capacity. The thermal consumer compares actual dispatch to the published 150 W limit at the applicable ambient. Reconciled dispatch satisfies at 120 W and blocks at 170 W. A mismatched declared point withholds the thermal comparison. |

Project loads, schedules, selected settings, wiring and routes, environmental
observations, assembly witness digests, actual commissioned behavior and
adopted rules remain separately owned. Their absence may hold a fitted result
without removing an independently supported product observation.

## Structural source review

Preparation V5 adds exact storage port declarations, connector inventory and
attachments, and parallel DC terminal evidence. It records the preparation
revision so human review replays the same interpretation. Explicit V4
preparations retain their prior proposal grammar.

A reviewer chooses the composition label and cites the whole source assertion.
The value stays as published, including its units and any modeled conditions.
The source validator checks the original text and model relationship before the
composer sees an interpreted label. Phrases containing separate or ambiguous
conditions need a composition rule that preserves those conditions. For example,
a manual heading can own a statement about incoming supply lugs, while the
reviewer identifies it as a DC input port. The publication controls the voltage
envelope. The named port controls which path can use it. The fictional Bridge Wren
lifecycle covers rejected cropped evidence, saved-source replay, field admission
and separate engineering verification.

The AC composer groups each named transfer event separately. A published timing
bound applies to its exact source pair, contact sequence and switch positions.
Automatic fallback also needs the named all-open position, inverter path,
readiness and restoration behavior. A neutral-to-PE bond points to two
conductor-identified terminals on the named relationship. Project lead
continuity, source grounding and load tolerance remain independent premises.

The breaker composer groups AC or DC ratings by their published application.
A clearing envelope carries its own fault conditions and is independent of
continuous carry and interrupting limits. A tested combination requires a test
designation, exact constituents, tested installation conditions and documented
electrical envelopes. The project supplies a separately committed association
against each condition. The production consumer still checks the exact contacts,
source paths, time constant, voltage, current, clearing and assembly exposure.

The split-phase breaker associates a published one-pole application with its
explicit reference pole. The other overcurrent contact and the common-trip
relationship have separate source evidence. The fitted Meadow proof traces
both live conductors to the load and qualifies interruption and withstand for
its exact line-to-line fault site. The matched parts without shared-trip
evidence block that fault decision. The scoped proof leaves other fault sites
and system-wide fault inventory subject to their own installation evidence.

Residual protection follows the fitted conductor pair. The split line-to-line
contract declares both sensed live conductors. Each line-to-neutral contract
declares its distinct line and neutral contacts. The installed consumer
reconstructs the neutral route and checks for a downstream bond or an
unseparated protective-earth path. Published waveform, test-current window,
pickup and time travel with the applicable contact pair. Other electrical duty
and the independently selected project thresholds remain separate.

A passive fuse-holder assembly owns the exact fuse identity it was tested with,
its physical form, mount, occupied poles and the two assembly terminations.
An SCCR marking and a scoped short-circuit test have separate inputs. An
incomplete test leaves the passive assembly and valid terminal ratings
reviewable, while the installed SCCR comparison stays unresolved until its
fault dynamics and voltage window are available.

The exact external DC source needs a published generating capability bound to
its named output port. Its fitted source alias defines one bus boundary without
adding a conductive edge. A separately reviewed non-sinking limit applies to
that source while the project selects reciprocal charge and supply paths and
commits their mutually exclusive availability. The Wren and Sedge comparison
satisfies 24 V, blocks a disabled charging direction and blocks 25.5 V against
the published 25 V limit. A publication held before engineering verification
leaves the reverse-current decision unresolved.

A product-wide fixed conversion efficiency can qualify the published single
DC path. The exact source must separately identify that path and bound the
efficiency across its stated operating range. A typical measurement remains
reviewable without establishing a fixed loss model. Path-owned efficiency
takes precedence when the consumer has a complete directional rating.

An energy-storage declaration identifies the exact bidirectional DC port and
its stored-energy function. A nominal voltage, nominal capacity or port alone
does not establish that function. The production dispatch uses the approved
and separately verified capability to calculate bank energy. Actual regulated
current is evaluated after route loading and project control. The Heather
source publishes an 8 A continuous ceiling and 6 A recommendation. A separate
charger publication owns the 20 A source rating. A 400 W source resource, 80%
loaded efficiency and 80 W coincident load independently establish the
dispatch. The fitted acceptance passes at 6 A, reaches the hard ceiling with
an advisory at 8 A, and blocks 10 A. Source protection and discharge coverage
continue to require their own fitted evidence.

The authored Heather profile uses the same prepared publication and exact
identity as the separately composed charging limits and matched-bank
declaration. The operator selects each additional field for the combined
approval. The admission service replays the original field evidence. The
fitted charge case satisfies the cell temperature limit at 20 °C and blocks
4 °C. The low-voltage reconnect prerequisite blocks at the published 22 V and
satisfies at 22.1 V. A second independently specified resource level supplies
16 A and the published 14 A overcurrent threshold blocks that point. The 8 A sustained ceiling
retains its separate decision and rating.

The compatibility readers treat an admitted companion or interface list as
complete. The publisher must explicitly assert completeness before the
composer supplies that list. A block attributable to an explicit capability
exclusion requires exact, current source authority.

Two groups with the same electrical direction can have distinct functions.
An authored publication can bind a group to its explicit functional role with
a reviewed group-owned fact. The preparer and replay validator use that claim
to distinguish monitor supply from sense and the two bidirectional sides of a
disconnect. The grouping does not supply a pinout, physical mating, or circuit
protection. Product-scoped author fact IDs keep the installed evidence trace
unambiguous between the two separately reviewed products.

In an authored multifunction product, the catalog role remains a property of
the whole product. The admission request separately selects exact auxiliary
function assertions already accepted in source review. Numeric and descriptive
engineering properties carry the published function as a text
`function_scope` condition when admitted alongside those functions. The
canonical value preserves that condition, and the functional evaluator consumes
it against the selected canonical function before evaluating project
conditions. A project-supplied label cannot select a different source scope.
Two functions can share one declared terminal group when they agree on its
domain and direction. A common port omits a general voltage rating when the
individual function envelopes differ. Physical joints and simultaneous
capacity still depend on their own evidence and installed consumers.

Parallel DC terminal permission binds two published same-pole positions to
their named common relationship. A scoped fault claim supplies VDC, A²s, s and
the maximum DC time constant in ms together. A separate open-leg response
needs a permitted pair on that port and its own maximum current and response
time. A complete topology remains available when an optional fault test is
incomplete. Current sharing, leg impairment and fault exposure come from the
installed project. A physical connector family and panel marking remain
available when an attachment lacks an exact published target. Attachment
evidence does not establish a fitted mate, pinout or protocol.

Circuit service rows bind draw, supplied capacity and maximum acceptance
independently to the exact named port. A directed conversion load also needs
an exact path and its named output envelope. A scheduled state does not
establish noncoincidence. The reviewed controller must declare every energized
state and the installation must witness its connections to the fitted loads.

The ordinary authored admission service now accepts the core's existing
functional preparation alongside separately reviewed supporting fact IDs.
This connects conditional modes, peak duty, ambient curves and altitude
relationships to the same admission snapshot as the selected function. The
runtime tests admit and verify exact firmware, peak, recovery, altitude and
thermal-curve evidence from a fictional converter application sheet. The
forward-mode consumer resolves firmware 1.15, 1.9 and an unknown version
independently. The continuous-power consumer interpolates a published segment
at the corrected ambient. The timed consumer compares the separately published
peak and recovery. The directional-mode and generic peak/curve branches are
separate in the existing model. Evaluating both in one operating point requires
defined planned-duty scope, evidence precedence and joint evaluation semantics.

The controller-wide PV envelope and each physical port can retain independent
limits. Aggregate operating current, aggregate short-circuit current, shared
power, clipping, battery backfeed and tracker isolation have separate source
owners. Without published isolation, the reverse-exposure calculation keeps all
potential contributing trackers in its upper bound. The fitted control path
needs shared power and clipping evidence before allocating regulated output.

## Completion evidence

Each row needs traceable source, schema and consumer evidence. The V4 member
ledger records the narrower predicates already exercised. A fixture is counted
as fitted only for the decisions reached with independently supplied installation
inputs. A verified field or an isolated arithmetic comparison is evidence for
its own layer. The audit remains open while any existing consumer input lacks
generic admission or its required execution evidence.

### Fitted evidence added after the V4 ledger

| Product member and canonical ownership | Ordinary verification and actual decision | Remaining existing integration check |
| --- | --- | --- |
| `ac_equipment` timed inverter output, short duty, bypass and simultaneous battery input | `ordinary-fitted-timed-inversion` qualifies the Kestrel 1,020 W event and the measured battery route. `ordinary-fitted-timed-opposed-inverters` uses two admitted Linden profiles with a separate timing-link publication, proving both fitted battery routes and withholding qualification before the secondary is verified. Cove supplies its timed bypass rating separately. Recovery passes at 90 s and blocks at 30 s. The fitted branch carries about 5.26 A. Its 7 A transient qualifies the 1 s event, and its 4 A continuous limit blocks the 1.75 s event after the published 1.5 s allowance expires. | Existing timed split-phase support includes inversion and qualified assist. Split-phase timed bypass and same-phase coordinated timed inversion need separate phase/contact, group and source-recovery models. |
| `ac_equipment.split_phase.passthrough`, `charging` and `power_assist` phase, timed and isolation contracts | `ordinary-fitted-timed-assist` exercises an independently authored project occurrence with the ordinary admitted Larch converter in the exact fitted instance. The actual fitted energy and split-phase transient decisions satisfy the scheduled occurrence. The fault-isolation comparison holds before the exact study association and satisfies with it. Widening the independently studied input exposure to 1,050 A blocks the published 1,000 A scope. Pre-verification content withholds the fitted result. The separately fitted shore bypass passes when the verified product publishes physical inverter separation and blocks with an independently verified variant that omits it. | Source protection and project fault coverage remain separately evaluated. |
| `ac_equipment` split-phase residual pickup and time, conductor sensing and contact topology | Meadow compares the published 25 mA line-to-line pickup against 30 mA and 20 mA thresholds. The fitted line-to-neutral routes use their own sensed line and neutral cut. At a 27 mA project threshold, line 1 satisfies its 26 mA pickup and line 2 blocks at 28 mA. Line 2 satisfies a 30 mA requirement. Removing common trip blocks the separate line-to-line fault decision. | Verify corresponding source-side fault limits for equipment with other switching and supply arrangements. |
| `circuit_protection` exact Q7 breaker overload, service ride-through and coordination curves | Q7 accepts its 0.1 s overload envelope against 0.2 s and blocks 0.09 s. Its startup non-operation window qualifies 110 A for 0.05 s and leaves 121 A unresolved. Alder qualifies the recurring 14 A event at a 0.6 s interval and holds at 0.4 s against the published 0.5 s minimum. Meadow applies admitted feeder and branch curves and an independent V2 selection. Line-to-line selectivity is full on both selected poles with common trip. It is unresolved where the product lacks common trip. Both line-to-neutral cases use their own exposure and curve. | Standalone pre-arcing and peak let-through have canonical validation and source scopes. The current standalone protector consumers use interruption and total clearing. The exact tested-combination consumer reads its own peak and I²t fields. |
| `physical_connection_model.parallel_dc_connections`, `parallel_dc_shutdown` and exact contact and terminal ratings | `ordinary-fitted-parallel-conductors` uses separately verified Briar ratings in the installed shared pair. The consumer reconstructs 50 A after opening one leg and applies a 0.1 s latch-off bound. The unverified publication withholds the pair's authority. | Match further port and fault arrangements only where the source and project each establish their scope. |
| `physical_connectors` and `physical_connector_associations` | `ordinary-fitted-connector-inventory` binds Hawthorn's published terminal assembly to a declared port, preserves the reserve marking while its family and competing attachments are held, and exercises satisfied, unresolved and reversed-polarity installed mates. | Installed mating, pinout and any protocol require independent evidence. |
| `circuit_protection` passive fuse-holder assembly | `ordinary-fitted-fuse-holder` and `ordinary-fitted-ac-fuse-holder` use the exact fuse manufacturer and part, form factor, mounting, number of occupied poles, scoped SCCR and both terminations. The AC case uses source-owned frequency and RMS power-factor conditions. Both branches accept one occupied pole, block two and withhold the decision before separate engineering verification. | Match additional documented fuse sizes and mounting layouts through the same contract when the publication owns each exact assembly. |
| `qualified_values` monitor supply and whole-device operating footprint | The Bracken schedule uses separate active, standby and quiescent claims at the published voltage, yielding 12 Wh, 6 Wh and 3 Wh. A display-only state cannot establish whole-device standby. A differing supply leaves the comparison unresolved. | Reconcile the existing operating schedule consumers for their other instrument and controller duties. |
| `engineering_profile.instrumentation` exact measurement quantities, denominator, range, ambient, measurement circuit and fitted shunt | `ordinary-fitted-monitor-shunt` reviews each native Birch specification row, admits the composed profile and verifies it separately. The installed consumer qualifies 0.05% of reading and 260 A on the published 250 A/75 mV shunt. It blocks 261 A and withholds those ratings when the shunt changes. A separately reviewed 0.2%-of-full-scale voltage accuracy satisfies a 0.25% requirement and blocks 0.15%. A reading-based requirement and an out-of-range measured point leave applicability unresolved. `ordinary-fitted-monitor-direct-current` separately exercises Juniper's 0.08%-of-reading accuracy on a direct DC path. | Automatic calibration behavior requires a new model. The current functional checks evaluate independently reported zero calibration, reference shunt settings and the exact sense relationship. |
| `engineering_profile.functional_model` exact monitor supply and sense and disconnect contact roles | `ordinary-fitted-functional-terminal-roles` uses separately reviewed Narrows products in the installed project. The fitted monitor checks its 200 A/50 mV reference, zero calibration, measured magnitude and sense connection. The disconnect checks the published 20 V threshold after 5 s. The 4 s point leaves the prior state unresolved. The 5 s point satisfies the expected open-state comparison and rejects a reported closed state. Unverified publications withhold the product-owned decisions. | Automatic switching evidence checks the reported state and published triggering prerequisite. Simulating controller state transitions across independent unobserved intervals would require a new behavior contract. |
| Functional profile exact firmware, timed recovery, altitude and continuous thermal curves | `ordinary-functional-firmware` evaluates exact forward applicability. `ordinary-functional-environment` supplies 144 W against the verified 150 W/5 s maximum, with 30 s at half-load required. The verified 120 W base and exact 50 °C/100% and 70 °C/50% anchors qualify 90 W at 60 °C effective ambient and block 91 W. | Functional source applicability and environmental predicates use common evaluation code. The timed conversion, inverter output, transfer contact and synchronized assist routes have separate role-specific evidence. Combining conditional mode selection and thermal or timed derating in one operating point requires a joint behavior contract. |
| `engineering_profile.functional_model` combined inverter, charger and AC transfer paths | `ordinary-fitted-functional-shore-budget` reviews ShoreMate's programmable 85–136 V AC span and separately supplies a 105–130 V project window, a 192 W charge point and 5 A coincident bypass load. Actual input reconciles to 7 A. An 8 A shore budget satisfies and 6 A blocks. A window outside the published span and a point below the selected window block their own comparisons. The source-specific neutral relay admits an open bond on shore supply, blocks a second bond and accepts the closed inverter bond. | This functional receipt compares configuration, duty and reported bond state. Cove and Larch separately exercise physical AC conductor paths, protective earth, timed transfer and source isolation. |
| `engineering_profile.functional_model` on one distribution and monitoring product | `ordinary-fitted-distribution-ways` verifies two independently protected 24 V branches and an explicit 5 A budget. It blocks three declared ways, excess simultaneous load and an over-limit fitted branch fault. A missing branch circuit remains unresolved. At 40 °C the fitted distribution strip satisfies its own range and the measuring head blocks on its own range, even when the project supplies a different scope label. Both functions share the reviewed FEED terminal group. | The 30 A recommendation ceiling is retained under `distribution.maximum_upstream_protection_a`. The current functional consumer compares branch count and fitted protection and conductor witnesses. It has no installed decision applying that separate published ceiling to a selected upstream device. Such a decision needs exact feeder-device association and a defined coordination predicate. |
| Reviewed interaction control claim, exact firmware and installed prerequisites | Fenwick's three source publications identify a controller command, receiver firmware, an armed setting and a required shared-network relay. The relationship is separately approved and read back from an isolated write after the endpoint records are independently verified. The actual control requirement passes with matching installed firmware, setting and intermediary. Different firmware, missing intermediary evidence and a disarmed setting withhold control availability for distinct causes. | Firmware negotiation and transitions after link failure require new behavior. A partial intermediary inventory leaves completeness unresolved. |
