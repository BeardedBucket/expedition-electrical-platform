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
| Functional declarations and product role | `product_role`, `capabilities`, `engineering_profile.functional_model`, `engineering_profile.property_bindings` | `functional-engineering-evaluation.ts` and the installed power evaluator qualify exact functions, modes and interfaces before using any numeric member. Multiple functions share one component identity. | Ordinary qualification supplies selected properties. Source-grounded review separately supports functional properties. Generic composition of a complete multi-function profile from ordinary retained facts still requires verification across supported roles. |
| Exact electrical interfaces and directed paths | `ports`, `capabilities`, `power_paths` | `installed-power-evaluation.ts` checks exact instance, endpoint direction, domain and applicable mode. The installation owns edges and operating direction. | Ordinary composition and field approval bind the path to ports from the same publication. Compatible variants or unnamed unrelated ports cannot fill a missing endpoint. |
| Native battery data and permitted banks | `battery`, `electrical.nominal_voltage_v`, `conditional_engineering` | `canonical-battery-charge.ts`, `installed-storage-assembly.ts` and `battery-power.ts` consume per-unit V, Ah, Wh, charge acceptance and explicit limits by placement. Series or parallel operation depends on the applicable exact installed units. | Ordinary paths support exact role-owned nominal data, a continuous ceiling and separate bank permissions. A recommendation, usable energy and a protection trip all have separate meanings. |
| Battery discharge, BMS and heating | `battery_discharge_service`, `engineering_profile.battery_operating` | `mission-storage.ts`, `installed-energy-evaluation.ts` and `installed-operating-bridge.ts` use named terminations, V, A, s, repeat interval, sensed °C, state of charge and documented prerequisite. | Source-backed current, thermal range and static BMS evidence have functional review paths. Heater activation and BMS recovery transitions lack an executable model. A cutoff temperature alone cannot exercise either behavior. |
| DC regulation and reverse paths | `power_paths[].dc_conversion`, `ports[].reverse_input_blocking`, `engineering_profile.functional_model` | `directional-dc-conversion.ts` and `installed-power-evaluation.ts` distinguish rated V/A/W, fixed conversion efficiency, direction and actual project mode. | Ordinary source composition binds complete directional envelopes and unconditional published reverse blocking. The input-voltage axis for output-power derating is new engineering behavior. Rule-specific off-state and source interactions require a source-to-consumer proof. |
| PV reference, trackers, current and fault limits | `engineering_profile.pv`, `engineering_profile.trackers`, `engineering_profile.pv_controller_limits`, `ports[].pv_input_limits`, `preterminated_dc_cable` | `engineering-envelope.ts`, `installed-pv-array.ts` and `installed-pv-circuit.ts` require reference W/m², spectrum, measured cells, exact slots, source and return paths, and applicable absolute, operating and fault bounds. | Brook exercises the separate 30 VDC port limit, tracker duties, aggregate power, clipping and the directed DC solar conversion. The fitted Fable module test exercises a 12 A reverse exposure against the published 8 A continuous limit, the clearing envelope and the product's 1 A²s withstand. Shortening the project clearing window blocks that predicate without changing the interruption scope. |
| AC source and conversion duty | `ac_equipment`, `ports`, `power_paths`, `physical_connection_model` | `ac-design-fitting.ts`, `ac-fitted-operation.ts` and `installed-ac-system.ts` use VAC, Hz, A RMS, W and VA with separate source, bypass, charger, inverter and synchronized injection boundaries. | The ordinary path exercises measured bypass, assistance, charging and normal coordinated operation. Two separate Rowan publications establish the 60/40 shares. The fitted consumer independently measures the routes, applies each share and rejects incompatible firmware or unavailable communication. Timed output, battery input and contact duty have independent composition and still need a fully fitted chronological proof. |
| AC conductor identity and transitions | `connection_points`, `physical_connection_model`, `conductive_relationships`, `switching`, `ac_equipment.mode_configurations`, `ac_equipment.transition_service`, `ac_equipment.bond_relationship_id` | `installed-ac-system.ts` reconstructs the selected line and neutral paths, a separately reachable PE path, active bonds, source isolation and state transition evidence. | Cove exercises a reachable shore bond, a miswired PE lead, a switched neutral and static source isolation. Its scheduled 18 ms transfer satisfies a 30 ms tolerance, blocks a 10 ms tolerance and holds without the independent project premise. Its automatic transfer establishes the all-open interval and records interrupted demand. The independently authorized 20 ms interval satisfies a 30 ms load tolerance, blocks at 19 ms and holds without project authority. The Meadow split-phase case exercises both live poles, the shared trip and one measured downstream line-to-line loop. |
| Switching and distribution | `ports`, `connection_points`, `conductive_relationships`, `switching`, `conditional_engineering` and `operating_exclusion_controls` | `installed-power-evaluation.ts` tests actual named positions. `installed-circuit.ts` and `circuit-demand-evidence.ts` require applicable carrying conditions and exact installed control witnesses before reducing duty. | Reviewed contact carry retains gauge, conductor count, stack, torque and mounting applicability. The routed 300 A predicate compares each of those premises and withholds the rating for a different fitted gauge or count. The captive-key and electrical controller proofs exercise installed sizing with separately authorized states. The electrical proof uses admitted port loads and reconstructs 38 A from 68 A of connected load. Missing project authority or verification withholds the reduction. |
| Interrupting and coordination data | `integral_source_protection`, `circuit_protection`, `tested_dc_protection_combinations` | `installed-circuit.ts`, `installed-ac-faults.ts`, `installed-dc-selectivity.ts` and `tested-dc-protection-combination.ts` distinguish continuous current, interruption V/A and dynamics, clearing s, I²t, peak let-through and exact constituent arrangement. | Integral envelopes, scoped fuse curves and published breaker applications have ordinary compositions. An ordinary verified Q7 publication supplies the upstream breaker and its paired test arrangement. The installed predicate withholds credit before separately reviewing the association to the exact publication and two fault studies. With the association it accepts backup interruption while preserving the failed standalone rating. Unverified product evidence withholds credit. Historical V1 combinations keep their original fitted digest. |
| Conductors, connectors and installation fit | `connection_points`, `physical_connection_model`, `physical_connectors`, `physical_connector_associations`, `preterminated_dc_cable`, `installation_requirements.terminations` | `installed-circuit.ts`, `physical-connections.ts`, `pv-mating-assembly.ts` and `installation-connections.ts` require named points, conductor construction, area, material, arrangement and independent measured routing or fastening. | Source-admitted exact mating, preterminated leads, approved construction and torque have production comparisons. Connector associations, multiplicity and published fault duty require separate composition and execution. |
| Monitoring, measurement and control | `measurement`, `interaction_endpoints`, `qualified_values`, `engineering_profile.instrumentation` and `engineering_profile.assembly` | `installed-energy-evaluation.ts` consumes an exact supply/state schedule. `installed-operating-bridge.ts` binds instrument magnitude, accuracy basis and shunt applicability. The installed interaction and communication evaluators bind reviewed relationships to configured endpoints. The catalog validates the separate measurement-target inventory; no installed predicate reads the measurement instances as live sensing or control input. | A connected/disconnected fictional information link and model-scoped accessory requirements execute through ordinary product review. Published logical endpoints, physical mating, firmware applicability, exact control action and source measurement scope stay separate. Using the measurement-target inventory to drive installed control or to execute failed-link transitions requires additional engineering behavior. |
| Body geometry, installation settings and procurement | `dimensions_mm`, `weight_kg`, `installation_requirements` | `practical-installation.ts`, `installation-placement.ts`, `installation-purchasing.ts` and configuration consumers reconcile actual locations, clearances, settings, fit, quantities and separately supplied project quotes. | Ordinary review reaches measured clearances, exact kit use and purchasing. Harbor exercises a bypass setting's dependent installed fan choice, an independently configured range value and project cooling capacity. The thermal consumer compares actual dispatch to the published 150 W limit at the applicable ambient. Reconciled dispatch satisfies at 120 W and blocks at 170 W. A mismatched declared point withholds the thermal comparison. |

Project loads, schedules, selected settings, wiring and routes, environmental
observations, assembly witness digests, actual commissioned behavior and
adopted rules remain separately owned. Their absence may hold a fitted result
without removing an independently supported product observation.

## Structural source review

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
| `ac_equipment` split-phase timed inverter output, short duty, and simultaneous battery input | `ordinary-fitted-timed-inversion` uses separately verified Kestrel terminals and continuous and peak phase ratings to evaluate the 1,020 W fitted event. The battery reception predicate reconstructs project timing and rate from the independent DC route. Unverified product content withholds qualification. | Execute the independent pass-through short duty on its fitted route. |
| `ac_equipment.split_phase.passthrough`, `charging` and `power_assist` phase, timed and isolation contracts | `ordinary-fitted-timed-assist` exercises an independently authored project occurrence with the ordinary admitted Larch converter in the exact fitted instance. Separate L1, L2 and neutral ratings, charger waveform and connection, physical bypass isolation and timed assist data survive source review and verification. The actual fitted energy and split-phase transient decisions satisfy the scheduled occurrence. Pre-verification content withholds the fitted result. | Independently exercise the source-owned input and output fault isolation envelopes with widened fitted exposure and the pass-through-only physical separation. |
| `ac_equipment` split-phase residual pickup and time, conductor sensing and contact topology | Meadow compares the published 25 mA line-to-line pickup against 30 mA and 20 mA thresholds. The fitted line-to-neutral routes use their own sensed line and neutral cut. At a 27 mA project threshold, line 1 satisfies its 26 mA pickup and line 2 blocks at 28 mA. Line 2 satisfies a 30 mA requirement. Removing common trip blocks the separate line-to-line fault decision. | Verify corresponding source-side fault limits for equipment with other switching and supply arrangements. |
| `circuit_protection` exact Q7 breaker overload and startup non-operation | `ordinary-fitted-tested-dc` accepts the reviewed 0.1 s overload envelope against the separate 0.2 s project requirement. It blocks a 0.09 s requirement. The published non-operation window qualifies 110 A for 0.05 s and yields an unresolved decision at 121 A outside the published 95–120 A range. | Establish ordinary source handling and fitted proof for service curves, recurring intervals, and the equivalent AC breaker analysis. |
| `circuit_protection` passive fuse-holder assembly | `ordinary-fitted-fuse-holder` and `ordinary-fitted-ac-fuse-holder` use the exact fuse manufacturer and part, form factor, mounting, number of occupied poles, scoped SCCR and both terminations. The AC case uses source-owned frequency and RMS power-factor conditions. Both branches accept one occupied pole, block two and withhold the decision before separate engineering verification. | Match additional documented fuse sizes and mounting layouts through the same contract when the publication owns each exact assembly. |
| `qualified_values` monitor supply and whole-device operating footprint | The Bracken schedule uses separate active, standby and quiescent claims at the published voltage, yielding 12 Wh, 6 Wh and 3 Wh. A display-only state cannot establish whole-device standby. A differing supply leaves the comparison unresolved. | Reconcile the existing operating schedule consumers for their other instrument and controller duties. |
| `engineering_profile.instrumentation` exact current measurement, denominator, range, ambient, measurement circuit and fitted shunt | `ordinary-fitted-monitor-shunt` reviews each native Birch specification row, admits the composed profile and verifies it separately. The installed consumer qualifies 0.05% of reading and 260 A on the published 250 A/75 mV shunt. It blocks 261 A and withholds the ratings when the shunt changes. | Audit the corresponding voltage accuracy and direct-current measurement members. Calibration state has no existing executable model. |
| Functional profile exact firmware, timed recovery, altitude and continuous thermal curves | `ordinary-functional-firmware` evaluates exact forward applicability. `ordinary-functional-environment` supplies 144 W against the verified 150 W/5 s maximum, with 30 s at half-load required. The verified 120 W base and exact 50 °C/100% and 70 °C/50% anchors qualify 90 W at 60 °C effective ambient and block 91 W. | Verify current records for the other supported functional roles and distinguish each shared predicate from its role-specific power route. |
