# Requirements-driven DC system design

The Node engineering entry is `@expedition/engineering-core/dc-system-design`.
The caller supplies a finite set of candidate house voltages, load voltages
and running watts, their ordered operating cases, source limits, a storage
and reserve objective, routing lengths, and available equipment and cables.
The caller can fix equipment where its documented interfaces serve the
required role. Output describes a proposed design. Installation safety remains
`not_evaluated`.

The design result separates electrical qualification from the retained
installation and normative status of the exact recommendation passport. An
unspecified normative plan is reported by its existing decision ID and does
not supply any rating or engineering assumption. Binding, routing, conductor,
return, and protection failures do affect physical qualification. The final
applicable standards and physical installation remain owner review tasks.

## Search, equipment, and the common physical configuration

For each voltage the producer tries alternatives in deterministic order.
Role eligibility and discrete protection screening order the options before
the fitted evaluator checks each complete proposal. Eight combinations per
voltage are evaluated by default and callers may choose one to sixteen.
These are workload bounds for replaying full passports across every case.
The result records a qualified proposal, exhausted supported alternatives,
or a pending frontier. Exhaustion reports a blocked architecture only when
every considered combination has a known failure. Stable ordering determines
which demonstrably qualified proposal is returned first.

One fit owns equipment, conductors, connections, protective devices and
returns across the ordered case inventory. Each recommendation binds that
fit to its own Phase 5 owner and retains its operating-point calculations.
The physical digest excludes the case-specific owner IDs. The two directed
storage edges use one proposed cable position at each end. The mapping
supplies no current-sharing credit for general bidirectional networks.

The operating-case premise must identify a project-owned enforced inventory
before its peaks qualify as the design envelope. Continuous design current
uses the allowed drop to bound minimum receiving voltage. Nominal current
and calculated drop remain separately visible. Return lengths belong to their
actual paths and converter input reflects the selected losses. Explicit
combined fault authority is required to apply a common bound to reachable
feeds. Independent source coverage resolves an exposed zone only for its
exact wires. The bank protection predicate also requires its established,
complete source decision and an outgoing wire from that exact bank binding.

## Production call paths

| Capability                               | Production execution and design dependency                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DC voltage and isolated conversion       | `generateArchitectures` makes nominal domains, compatible groups of loads, supply paths and typed role requirements. The proposer supplies each explicit case and retains its load topology, including inactive routes at zero requested watts. Phase 5 selects exact product ports and power paths.                                                                                                                          |
| Fixed equipment and banks                | `evaluateProductSelection` applies independently evidenced gates and fixed role constraints. `bindProductSelection` retains their adverse or unresolved verdicts. The bounded design uses one battery unit per candidate. Existing Phase 5 can evaluate explicitly supported storage assemblies.                                                                                                                              |
| Power and storage adequacy               | The proposer uses the existing conversion equations and charging bus evaluator for each ordered point. `simulateEnergyTrajectory` integrates those bus points with explicit usable storage, reserve and losses. The installed evaluator independently checks the proposed paths and bank. The broader operational-plan entry additionally owns time-window inputs, verified load/control behavior, and transient integration. |
| Fed distributions and protection         | The proposer supplies directed branch placements, distribution and terminal anchors, exact rated wire pairs, and independent supply-side fault context to Phase 5. `evaluateInstalledCircuits` and `sizeInstalledCircuit` own limits, termination, voltage drop, inrush and clearing. `evaluateSourceProtectionCoverage` discovers alternate feeds from the exact graph and owns cut-set and source-side exposure.            |
| Physical return and fit                  | A generated return is a named conductor between named physical endpoints. The selected fitting still requires an applicable terminal rating, the design cable material/area/temperature basis and matching termination. Phase 3 owns the continuity and installation-witness checks.                                                                                                                                          |
| Recommendation and provenance            | Phase 6 retains exact Phase 5 handoff inputs. Its passport is independently reconstructed on load. The design codec additionally reconstructs the proposal and the ordered energy results from the original requirements.                                                                                                                                                                                                     |
| Standards, policy and field confirmation | Existing consumers evaluate separately selected standards profiles and owner-authorized policies. The project draft is inactive. Design premises and generated connections are available for field confirmation.                                                                                                                                                                                                              |

## Engineering-to-data requirements

| Quantity or relationship                                                                  | Owner and conditions                                                                                                                                                                 | Existing representation and consumer                                                                                                             | Required tests and real coverage                                                                                                                                                     |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Explicit DC nominal V, minimum permitted terminal V, isolation and direction              | Product owns interface and path. Project owns modeled voltage and whether isolation is required.                                                                                     | Canonical port, directed power path and Phase 4/5 role gates.                                                                                    | Same-voltage and converted loads, missing port, known incompatible voltage. E1 verified examples have selected paths.                                                                |
| Delivered load W, coincidence, operating hours, and limited source current A/W            | Project requirements and known source availability by ordered case. Current is derived at each electrical domain; W, Wh and A retain distinct meanings.                              | Architecture project endpoints, Phase 3 routes, and ordered energy model.                                                                        | Feasible concurrence changes feeder demand. Missing availability is unknown. Source and bank capacity failures remain adverse.                                                       |
| Loaded conversion efficiency and input voltage/current/power, independent output envelope | Product-owned range/mode and exact path. Project effective loss premise only within a supported explicit model.                                                                      | Verified single-path `efficiency_fraction` and port bounds; functional model for richer modes. Existing conversion and Phase 3 supply consumers. | Separate input/output duty and lacking evidence. The E1 DDR-120 has source conditions that must be interpreted at the selected point.                                                |
| Storage energy Wh, usable fraction, SOC, acceptance, discharge and BMS condition          | Source facts describe hardware limits and applicable cell measurement point. Project owns modeled operation and reserve.                                                             | Verified nominal bank, operating functional use, battery conditional publication, charging bus and energy trajectory.                            | Energy reserve failure, insufficient charge source, charge sharing and load changes. Current-corpus charging behaviors remain subject to the E1 holds.                               |
| Rated conductor plus/return, Ω/m, ampacity A, V, layout and maximum drop                  | Product or explicit qualified conductor schedule owns material, routing, corrected thermal and fault evidence. Length is project routing.                                            | Conductor-leg resistance and thermal premises, existing circuit and return evaluators.                                                           | Rated alternative wins; inadequate conductor blocks; unavailable rating holds. Real designs need installation-specific conductors and lengths.                                       |
| Terminal and distribution fit                                                             | Product owns exact groups, conductor material/area, temperature, voltage/current, connection geometry and torque. Proposed arrangement names specific points.                        | Physical connection model, terminal rating, fitted endpoint and exact return graph.                                                              | Unknown versus incompatible mating, wrong return and separate voltage boundaries. Blue Sea 6006 still needs its applicable installed basis.                                          |
| Discrete primary OCPD, voltage, direction, clearing time s and let-through A²s            | Product owns qualified application and rating at exact DC voltage and time constant. Project owns prospective fault at minimum and maximum, plus simultaneous feed set and exposure. | Canonical circuit protection, exact conductive pole, Phase 3 circuit protection and independent source coverage.                                 | Suitable and unsuitable ratings, missing evidence and an uncovered alternate feed. E1 DC devices need fitted application and clearing evidence for their target fault ranges.        |
| Change in charge acceptance and load removal                                              | Project owns the proposed control contract. Source hardware must support applicable source condition, charge control and BMS behavior.                                               | Shared charging control and independent bank branch balance.                                                                                     | Source delivery is load current plus the accepted battery branch current. Unsupported load-step remains unresolved. Samlex facts and proposals remain held for later reconciliation. |
| Normative applicability and project preferences                                           | Installation jurisdiction and standards authority have separate provenance from physical criteria.                                                                                   | Existing standards plan, registry, and explicit policy activation.                                                                               | Missing applicable authority stays visible. Design does not promote the draft protection policy.                                                                                     |

Synthetic canonical-shaped controls live under tests. Their fictional
specifications and verification records are isolated from canonical data and
runtime authority. Real evidence can be used where it supports the same generic
meaning. E1's Samlex and Newpowa proposals remain separate from the corpus.

The terminal and distribution requirement includes the count of distinct
rated field attachments by potential. One conductor can occupy each
position in this bounded producer. Where positions share an electrical node,
a reviewed conductive relationship must name their exact points and carry
published current and voltage limits. Each case's directional boundary
currents are combined for that rail, and each attachment is independently
checked against its applicable geometry, ambient, voltage, current and
fault rating. Internal-tie evidence can remain unavailable even when the
available terminals fit individually. Multi-conductor stacks and arbitrary
distribution networks remain outside this contract.

## Reference outcomes

The [requirements-only fictional witness](../packages/engineering-core/tests/dc-system-design.test.ts)
starts with a 48 W, 24 V ventilation load and a 24 W, 12 V light. At 80%
conversion efficiency the house feeder supplies 78 W or 3.25 A. Two amps of
charging at 24 V adds 48 W to the requested charger output, making 126 W
delivered and 157.5 W drawn on the source side. Separating the load schedules
reduces peak feeder load to 48 W. At a charge-only point the charger delivers
48 W. The 138 Wh house demand and 126 Wh charger output across the original
three hours leave 264.53 Wh in a 480 Wh bank from 60% initial SOC with 90%
charge and discharge efficiencies. Wire drop and the two voltage domains are
independently checked by the fitted passport. The mathematical trajectory
models conversion and storage losses with the stated efficiencies. The cable
loss calculations describe their own wire pairs.

The synthetic electrical and storage proposal qualifies under its exact
fault and installation premises. The exact recommendation retains open
normative decisions and field installation remains unconfirmed. The mixed
Epoch witness retains source and fit holds. Fully real system acceptance
remains the bounded historical E1 regression and a later reconciliation goal.

The strict proposal codec emits `dc-system-design-result.v2`.
`dc-system-design.v1` accepts optional search and envelope evidence. The
installed evaluator and rule advance to `1.7.1` and recommendation to `1.3.1`.
Older results retain their original versions.

## Historical coordinated DC source and storage proposals

The opt-in `dc-system-design.v2` input and `dc-system-design-result.v3`
artifact add separately constrained charging sources and a changing operating
inventory. The original input and result versions retain the E2 interpretation.
The v3 codec reconstructs the input, exact candidate and fit, dispatch windows,
and installed recommendations before accepting the artifact.

Each charger retains its own input boundary, converter path, input efficiency,
output port, voltage target, stage, and available source power. The designer
uses the lower input-voltage bound for current-limited power. It walks the
declared source ordering to propose dispatcher setpoints. A verified charge
controller interface and the project's feedback, reverse-blocking, and load
step/BMS response evidence determine whether that proposal can be credited.
Independent voltage regulation supplies no authority for the designer's
priority allocation.

The case list owns explicit changes in load, source availability, charge
acceptance request, and BMS enables. The existing trajectory solver adds exact
SOC-band, ceiling, and reserve boundaries. The design rebinds the same fit and
exact equipment at every resulting operating point. Each point retains source
input and output W, conversion loss W, and unused source capacity W. The
trajectory tracks storage efficiency, curtailed energy, and unmet demand. A
reserve-limited or disabled storage branch contributes zero current. Its
unserved load remains explicit alongside the physical demand to be designed.
Cable losses stay in the fitted circuit calculations. They are separate from
the trajectory's conversion and storage losses.

A v3 result lists each fitted physical route once and records its permitted
logical directions and the continuous current in each case. The shared bank
pair keeps both views on the same cable and allocated terminal points. The
design retains its exact positive and negative connections. Existing
protection consumers continue to evaluate each potential source independently,
including when its normal dispatch is zero. The design uses the named source
fault premise for separate domains and an explicit combined house premise for
reachable coincident feeds.

### Engineering-to-data additions

| Quantity or relationship                                                                  | Evidence and owner                                                                                                                            | Representation and consumer                                                                                                                                      | Coverage                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Independent source V range, sustained A, available W and efficiency                       | Project owns the boundary and availability. Verified equipment owns the exact input and output interfaces and path efficiency.                | `DcDesignSource`, canonical ports and paths, `qualifyDcSource`, Phase 4, Phase 5, and installed point proof.                                                     | Two independent source inputs, independent allocations, zero availability, different output fault premises, and exact replay.                                                      |
| Charging target V, stage, blocking, load-step and BMS response                            | Product interface and project-supported control model. Current delivery depends on actual demand and acceptance.                              | `DcDesignSource.regulation`, existing `ChargingControlPlan`, and `evaluateChargingBus`.                                                                          | 70 A, 50 A and 20 A after the SOC boundary and load removal. Each source's charged W and conversion loss remain separate.                                                          |
| Ordered change time in hours and SOC-dependent maximum charge A                           | Project owns operating scenarios and acceptance windows. Product authority still constrains individual duty and controls.                     | `DcDesignOperatingChange`, `proposeDcDispatch`, and `simulateEnergyTrajectory`.                                                                                  | Analytical SOC crossing within an interval, timed load removal, and source-off discharge.                                                                                          |
| Source and coincident fault range A, working V, clearing s, and time constant ms          | Project owns the bounded prospective loop and simultaneous feed premise. The separate applicable product rating owns interruption.            | `DcDesignFault`, existing branch circuit witness and per-source integral uses, `evaluateInstalledCircuits`, and `evaluateSourceProtectionCoverage`.              | Independent charger input, output and converted domain, distinct combined-house evidence, and explicit missing-evidence status.                                                    |
| Homogeneous string and unit counts, matching and maximum individual share                 | Verified storage publications own stack permissions. Project owns proposed matching, routing, and directional maximum-current-share premises. | `DcDesignStorageAssemblyRequirements`, `storageAlternatives`, Phase 5 assembly selection, exact proposed interconnects, and functional per-unit duty evaluation. | Series, parallel, unestablished combined permission, prohibited counts, unsupported sharing, and unavailable strings.                                                              |
| String connection points, interconnect length m, corrected ampacity A and feasible drop V | Project routing establishes lengths. Product and qualified cable data establish configuration and termination limits.                         | `fitDcStorageInterconnections` uses the common cable and attachment selectors.                                                                                   | The member graph retains the first negative return, series midpoints, and last positive lead with named physical units.                                                            |
| Independently rated conversion direction, isolation and fault state                       | Each selected exact path and installed device need applicable authority for the direction and condition.                                      | Existing installed power path, switching, and source protection contracts.                                                                                       | Reverse converter synthesis and compound-storage isolation remain open. The producer retains unresolved cases when an unavailable string has no independently qualified isolation. |

The v3 designer admits one primary and up to three additional charging
sources. The operating list and its declared changes share a budget of 24
windows before SOC splitting. The requested explicit assembly search admits
up to 16 units. These bounds limit portable proposal and proof expansion.
Reconsider them with measured replay cost or a larger supported physical
inventory. They supply no equipment rating or safety margin.

The earlier v3 result preserves the exact unit, string, and
interconnect proposal and its duty and attachment findings. Internal
member/string protective coverage, an independently verified bank terminal
application, and the isolation path remain open. A satisfied scenario
passport cannot settle those design-level decisions. The reference suite
contains a requirements-driven multi-source single-unit fit and separately
checks the synthetic compound-bank arrangement and dispatch arithmetic.
An installation remains `not_evaluated`.

## Installed compound storage and reversible DC

The continuation selects `dc-system-design.v3` and emits
`dc-system-design-result.v4`. Prior result versions reconstruct using their
original input semantics. Installed storage, directional conversion and the
explicit installed dispatch record select installed proof revision 1.8.0.
A reversible DC requirement additionally selects architecture generation
revision 2.2.0. These options retain independent canonical product authority
and leave installation safety `not_evaluated`.

The physical assembly owns its members, ordered series links, return
conductors, bank rail terminals and string protectors. A logical bank port
represents the common external boundary of its constituent strings. It adds
no battery or extra fault feed. Member terminal voltage is local to its
own positive/negative pair. A series midpoint connects adjacent opposite
terminals without turning either terminal into a separate bank bus. Parallel
current uses the declared upper bound on one energized string's share.
A physically supported open configuration removes that string's positive
feed. Its internal member-side fault and conductor duties are still assessed.
Availability and isolation are separate inputs.

The string proof requires an independently applicable bidirectional primary
breaker, exact open and closed switching configurations, member integral
source interruption, separate string and combined prospective loop
envelopes, and terminal and conductor withstand. Its overload evidence must
cover the declared overload interval. String settings can impose a
protective ampacity floor on a shared unsectioned conductor. Feasible
coincident operating power still determines normal feeder current. The
switching witness describes the established configurations, with live
switching sequences and operator procedures outside this bounded proof.

A reversible DC converter owns two independent directed product paths over
the same two logical ports and two physical cable pairs. The optional
canonical path rating binds separate voltage, current, power, mode and
efficiency limits to a retained publication. The source port's published
reverse-input blocking and the explicit project mode establish source-side
compatibility in either direction. Fault coverage retains potentially
connected outputs even when their normal dispatch is zero. The producer
supports one reversible DC boundary and mutually exclusive operating modes.
Full arbitrary switched-network or parallel-converter simulation is outside
this contract.

The final trajectory replays dispatched source power and explicit discharge
enablement through the shared energy solver. Requested load remains the
input to physical design. Delivered load and unserved Wh are retained
separately in the operating proof. An unavailable string removes access to
its storage. At a loss event the conservative remaining-energy bound deducts
up to that string's full modeled capacity. Reconnecting a string grants no
unobserved stored energy. The trace identifies excluded capacity/energy,
and a closed or unresolved isolation condition remains an engineering
finding. Wire losses stay in fitted circuit accounting.

| Requirement                                                                                  | Owner and units                                                                                                                                                         | Consumer and coverage                                                                                                |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Exact physical bank alias, member ports, series junctions, rail points and return conductors | Project fitted inventory, source-owned allowed counts and connection ratings                                                                                            | `InstalledStorageAssembly`, `evaluateInstalledStorageAssembly`, shared fitting and installed source coverage         |
| String maximum share and bank operating state                                                | Project A fraction per energized-string inventory, physical member voltage V, directional BMS state and temperature                                                     | Storage producer, individual functional uses and exact aggregate bus balance                                         |
| Member, string, bank and reverse-side fault duties                                           | Project independent prospective current A, voltage V, time constant ms and allowable clearing s. Protective product owns exact interrupting and overload qualification. | Terminal proof, string and source coverage, isolated-member and alternate-feed cases                                 |
| Independent DC conversion path rating and source reverse-input blocking                      | Canonical exact path/source port, source reference, voltage V, input/output A and W, efficiency fraction                                                                | Directional architecture requirements, selected physical paths, installed directional operating and protection proof |
| Requested, supplied and unserved energy                                                      | Project operating changes, requested and delivered W, discharge permission and conservative accessible capacity Wh                                                      | Installed DC dispatch and shared trajectory solver, disabled discharge and reserve cases                             |

## Requirements-driven photovoltaic design

The opt-in `dc-system-design.v4` input generates
`dc-system-design-result.v5`. The bounded PV and DC feeder uses architecture
revision 2.3.0, and installed arrays select proof revision 1.9.0.
Earlier design and installed contracts reconstruct with their existing semantics.

E4 generates a homogeneous module inventory for one controller with an explicit
non-PV charging source. It enumerates series and parallel counts from required
reference W and the project's mounting rectangle. Fixed module quantity, exact
module model and exact controller constrain the search. A two-orientation grid
checks the usable rectangle and explicit module-to-module gap. A usable rectangle
is a project premise for clearance and obstruction removal. Mixed-orientation
packing, detailed mounts and roof serviceability require separate confirmation.

A maximum of twelve modules bounds the size of the embedded physical inventory.
Up to eight source-supported input pairs keep tracker assignment within 256
subsets before the existing whole-design attempt budget applies. These limits are
replay bounds. A device outside the supported inventory withholds an assignment.
One independently rated pair serves each string. Separately published paths tie
the assigned inputs to one controller output, and the shared device limits apply
to all enabled trackers. Input labels alone give no tracker membership or
isolation credit.

The existing `evaluateEngineeringEnvelope` owns reference-condition electrical
values, signed coefficient application, cell-temperature domains, cold Voc, hot
Vmp and distinct startup and restart headroom. The fitted loop reduces available
voltage at each tracker terminal. Exact terminal groups, field conductor
termination ratings and project cable premises own the physical installation
proposal. The array input has its own two-pole network within the installed
topology. The source-domain route is a logical aggregate and contributes no extra
module, connector or length. Each series link and return has one wire identity.

An unprotected string requires an established continuously bounded reverse feed
and conductors and terminations rated for the applicable source-limited current.
The reverse feed includes the controller's published battery-side backfeed and
all contributing parallel strings. An independently established tracker
isolation boundary excludes the other trackers from that sum. Where a series
breaker is applicable, its exact installed poles, open and closed configurations,
direction, minimum and maximum prospective loop current, interruption and
clearing apply. A module series-fuse limit caps the protective device rating,
while separate reverse withstand evidence applies before clearing. The controller
output uses the same source-derived fault coverage as other DC sources. A dark
resource scenario changes output power. The physical fault premises remain in
force.

The operating model uses an explicit fraction of installed reference W for each
project resource window. That premise represents available array power before
clipping. It supplies no inferred relationship between irradiance and power.
Under the homogeneous bounded model, each tracker receives its proportional
reference share of the resource premise and applies its own ceiling before the
shared controller and battery-output ceilings. The proof retains available
resource W, clipping W, actual input/output W, unused available output and
conversion loss separately. Existing DC dispatch and storage trajectory checks
apply charge acceptance, reserve, other charging sources, served load and unserved
energy. Wire losses remain in fitted circuit accounting.

| Requirement | Engineering authority and units | Representation and consumer | Reference coverage |
| --- | --- | --- | --- |
| Exact module reference Voc/Vmp, Isc/Imp and rated power | Module publication owns V, A, W, cell °C, irradiance W/m² and spectrum | `EngineeringProfile.pv`, array synthesis and `evaluateEngineeringEnvelope` | Synthetic reference and Newpowa retained evidence. Missing applicability withholds a result. |
| Signed temperature coefficients and upper current premises | Publication owns percent/K, fraction/K or absolute units per K and valid domain. Project owns cell conditions and justified current upper bounds. | `PvInstallation` and the shared envelope evaluator | Cold Voc, hot Vmp, startup and restart. Missing temperature/evidence remains an open decision. |
| Permitted arrangement and module reverse exposure | Module publication owns series/parallel counts, maximum working V, reverse A and A²s, and series-fuse A | PV profile, installed PV array and circuit rating consumers | Synthetic series, parallel and bounded alternate feeds. Newpowa real-model gaps stay deferred. |
| Physical module and tracker input connections | Project owns mounted positions, length m and exact routes. Publication owns applicable ports, polarity, terminal fit and tracker grouping. | Installed PV array and common attachment, circuit and return calculations | Matched terminals, independent tracker inputs, and explicit unresolved unknown fit. |
| Independent tracker and controller-wide limits | Controller publication owns tracking and startup/headroom V, input A/W, clipping, independent output A/W and efficiency | `PvTracker`, `PvControllerLimits`, exact conversion paths, and shared PV envelope and dispatch | Synthetic electrical and resource bounds. Existing Victron evidence is subject to its retained applicability limits. |
| Fault, clearing and isolation | Project owns loop V/A/ms/s and required isolation. Product owns rated switching, reverse-feed and interruption limits. | Installed string topology and controller-output source-protection coverage | Feed preserved during zero production. Missing fault or switching evidence is visible. |
| Time-dependent resource and delivery | Project owns modeled resource fraction and h; electrical authority supplies supported efficiencies and capacity | DC operating cases, source dispatch and shared energy trajectory | Changing solar and non-solar availability and battery acceptance. Missing resource receives no energy credit. |

The [Newpowa retained review](REAL_PRODUCT_READINESS_WAVE2.md) identifies
reference-condition proposals and separate Voc/Isc/power coefficients.
Coefficient applicability and a voltage-at-maximum-power coefficient still
need evidence. The [Victron 75/15 review](reviews/smartsolar-scc075015060r-review.md)
establishes the approved battery classes and rated output current and retains
the PV maximum-voltage observation. E4 still requires the exact input and
tracker map, applicable operating limits, fitted connection evidence and
controller-wide limits. The qualifying E4 references use fictional products.

## Exact PV protection and connection proof

Design input `dc-system-design.v5` emits result v6 and an
`installed-pv-array.v2` proof with installed evaluator revision 1.10.0.
Architecture generation remains 2.3.0. Input v4, result v5, and the v1
array continue to reconstruct the intermediate E4 checkpoint. Its narrow
protector calculation applied interruption voltage and time constant to
interruption only, while clearing was checked under its current range.
The v2 calculation verifies each row independently before using its time
or energy. A rating conditional on an unsupported installation remains
unresolved. Appending a successful current point or interruption result
supplies no clearing authority.

The exact application index binds one published primary DC breaker row to
the selected physical device, protected external overcurrent relationship,
direction, polarity, pole count and switching states. The circuit must cover
the credible working voltage and prospective current range at the declared
DC time constant. Where reverse current can exceed the continuous module
limit, this proof requires the independently applicable interruption and
clearing interval to cover from that limit through the credible maximum.
An unrepresented interval between the continuous limit and the lower
prospective fault boundary stays open. The cable and point withstand check
uses energy from the qualified clearing row. Credibly source-limited circuits
may use the existing no-protector configuration if the module and circuit
give independent continuous coverage and the project does not require
string isolation.

For each fitted controller input, the existing tracker calculation supplies
absolute Voc and operating voltage and current envelopes. The port supplies
its independent absolute voltage and short-circuit limits and its applicable
operating ratings. The exact conversion path supplies the operating voltage,
current and power ratings. The fitted loop drop applies to the lower
operating and startup/restart bounds. Accepted power clipping is applied
inside those electrical constraints. One representative source route still
carries the bus delivery and independently checked battery-side limits.

The bounded connector model binds one preterminated single-conductor cable
assembly to two exact equipment points. Each end retains a published
interface identity and an explicit reciprocal mate list. Conductor function,
voltage, current, thermal conditions and applicable clearing energy are
checked separately for both sides of each joint. An assembly owns its two
distinct ends, length and conductor construction. The planner selects exact
length variants from the offered cable inventory. Missing identity, mating
or rating evidence retains the proposed conductor and unresolved connection.
Arbitrary adapter chains, mixed connector-to-field assemblies and external
combining remain outside this supported fitting model.

| Requirement | Ownership and units | Representation and consumer | Acceptance |
| --- | --- | --- | --- |
| Separate interruption and total clearing | Manufacturer owns each applicable A, V, ms, s and A²s range and the exact primary application conditions. Project owns the DC loop premises. | `InterruptingApplication`, `dcFaultQualification`, installed PV string proof | Independent voltage, time-constant and current mismatch, missing data and unsupported conditions |
| Sustained module reverse current | Module publication owns continuous A and time-limited A²s. Project owns the prospective bounds and the selected physical isolation circuit. | `PvReference`, fitted string protector and installed reverse-feed checks | Qualified reverse protection, a low-current coverage gap, and the source-limited exception |
| Exact physical controller input limits | Port publication owns absolute Voc and Isc. Logical port and exact directional path own operating V, A, W and efficiency. | `pv_input_limits`, selected tracker and `exactPvInputChecks` | Restrictive non-representative path and terminal, with independent shared limits and power clipping |
| Preterminated connector and cable identity | Publications own interface IDs, supported reciprocal mate IDs, conductor polarity, cable m and mm², V, A, A²s and °C. Project owns route selection and installed cable thermal premises. | `DcMatingInterface`, `PreterminatedDcCable`, `FittedDcCableAssembly` and installed PV proof | Generated keyed mating reference, incompatible mate, omitted compatibility/rating, and a lower current rating |

## Integrated single-phase AC design

At the E5 checkpoint, design input `dc-system-design.v7` uses portable result v8 and
installed AC system v2. The intermediate v6 input, result v7 and installed
AC system v1 remain available for exact historical replay. Current
qualification requires the corrected scoped proof. Architecture revision 2.5.0
selects the exact inversion, charging and, for combined devices, bypass paths.
Installed proof revision 1.12.0 evaluates their coupled physical system with
the same house battery, DC routing and corrected PV array v2. Earlier inputs
and portable artifacts retain their original versioned producers.

One physical inventory serves the accepted static states. The AC selector has
independent shore and generator connections. The separate arrangement adds an
external-input distribution point and a load-side transfer. A combined device
must publish the applicable bypass and static contact configurations. Both
arrangements keep distinct line, neutral and PE terminals. Neutral may be
switched only as established by the selected configuration. A separate
conductive relationship owns any source bond or bonding relay. The configured
project premise decides whether the usable neutral path needs one reachable
bond. PE is checked across active and inactive equipment.

The available external supply is the project premise for the selected source.
An actual inlet and the conversion device retain independent capacities.
Continuous AC demand adds the coincident real watts and, conservatively, the
individual VA magnitudes. The result retains each unit. Separate charge and
bypass functions share the applicable external W, VA and RMS A budgets. The
charger can use only the intersection of those budgets, its independently
qualified AC input and DC output limits, and the project settings. Where the
shared budget clips the charger rating, the installed proof needs evidence of
supported charge reduction. The AC service-event proof holds simultaneous
charger input constant and checks the applicable timed equipment, line and
neutral contacts, conductors, terminals and protection envelopes. The autonomous DC startup producer models
a battery-only pulse and leaves unsupported assistance open. The inverter's
source-owned timed efficiency and receiving voltage establish the input bound.
Each available string uses a separate project-owned transient sharing premise.
Member voltage, SOC, cell temperature, timed BMS capability and recovery apply
to the exact active member inventory. The fitted battery strings, rail, shared
DC distribution and inverter feeder use their own service current and separate
protection ride-through evidence.

The reserve check uses the lower stored energy at either end of the modeled
interval and bounds a full hypothetical pulse at the maximum loaded battery
voltage and the conservative current. The reference has no scheduled event
count. Its energy trace retains steady delivery and a separate service-event
withdrawal bound. A repeating demand supplies recovery spacing in seconds.

The DC trajectory receives inverter DC draw and available charger DC output
through the common dispatch. A fitted DC circuit retains the exact return
source approach from its sizing witness when the charger adds a second
approach to the house bus. Fault coverage still checks both approaches.
The AC charger is dispatched first under this bounded producer's explicit
priority. DC bus load and battery acceptance
determine how much output is actually used. Pass-through and conversion losses
are traced separately in the installed passport and design energy sums. In a
deficit, the diagnostic AC delivery allocation serves modeled ordinary DC
demand first. The physical result remains blocked for unserved required load.
As in E4, cable losses are bounded by the fitted circuit proof and remain
outside the common storage trajectory. This energy accounting is device-side.

The proposed one-way fitted segments use exact field terminals. Each line
contact is checked for source-side interruption and independent total clearing.
The source fault premise includes the installed return-loop basis, credible
bounds and maximum clearing time. PE continuity and contact reachability are
evaluated, while a general fault-loop calculation, dynamic transfer and
workmanship remain outside this scope. A separately declared short lead in
the source/protector mounting envelope preserves its source-side exposure.
Independently available and unknown sources retain protection obligations on
their energized incoming sections, including the run up to an open selector
contact. Static reachability rejects source-to-source connections anywhere on
the supported line graph. The bypass remains an extension of the selected
external source. The installed full-range check reaches exact ports and
line and neutral contacts. The load receiving range includes the fitted drop.
Residual protection requires a verified line and neutral sensing arrangement
with an upstream bond and continuous separate PE. The project owns waveform,
test-current range, trip-current and trip-time premises. The publication owns
the supported application. The proposed protection policy remains inactive.

| Requirement | Ownership and units | Representation and consumer | Coverage |
| --- | --- | --- | --- |
| Source and device envelope | Project owns actual external supply, phase, waveform, RMS V and Hz. Equipment data own applicable ports, tolerances and ambient °C. | `AcSupplyPremise`, `AcEquipmentProfile`, architecture interface constraints and installed AC proof | Separate fictional 120 V shore and generator ratings, incompatible frequencies, missing source premises |
| Continuous real and apparent demand | Project owns load W, PF and coincident use. A and VA follow from an explicitly single-phase model. | `AcLoadRequirement`, `acDemand`, existing circuit port arithmetic | Known overloads and unknown PF remain distinct |
| Timed duty and recovery | Load owns inrush W, VA, seconds and repetition. Equipment publications own compatible transient limits and recovery in A and seconds, including individual line and neutral contacts. | `AcServiceRating`, `ServiceTransientLimit`, AC operating plan and installed circuit service-event evaluation | Bounded startup, excessive duty, missing recovery and missing or insufficient neutral-contact service evidence |
| Inversion, charge and bypass | Publications own separate path identity, W, VA, A, V and fraction efficiency. Project owns input and charge settings. | Phase 5 directed path selection, `ac_feeder`, `planAcPoint`, generic installed DC circuits | Combined and separate variants, independently checked W and VA, exact circuit coupling |
| Shared source/device capacity | Source premise and product input/current control evidence own independent AC budgets. Project owns concurrent use. | `AcChargingRating.shared_input_response`, `AcOperatingFlow`, shared dispatch and energy trajectory | Shore and generator service, charge reduction, autonomous source loss and changing acceptance |
| Source switching and isolation | Record owns actual switched contacts and allowed static configurations. Project owns selection by operating interval. | `ComponentSwitching`, exact AC terminal graph | Shore, generator and inverter isolation, continuous PE, reverse feed and duplicate-source checks |
| Physical routing and return | Project owns lengths m, reserved bounding boxes mm, thermal routing, applicable impedance in Ω/m and drop budget V. Products own dimensions, compatible terminal carry limits and fastening conditions. | Fitted AC leads, existing physical mapping and circuit termination consumers | Complete L/N/PE, separate return and PE, field terminal allocation and occupancy, loaded drop |
| Active neutral-to-PE bond | Project owns its grounding premise. Source and device publications own exact physical relationships. | Bond contact and static switch graph | Source bonds, combined relay and missing or duplicate bonding |
| Overcurrent and fault clearance | Project owns source-specific prospective A, fault PF, V and s. Product data own interruption, independent clearing and A²s. | Existing interrupting application and circuit records, `acFaultQualification` and installed coverage | Independent source limits and interruption/clearing applicability, rated conductors and terminations |
| Residual-current operation | Project owns scope and required trip limit in mA. Product data own exact residual function and trip evidence. | `branch_residual_protection` and equipment residual profile | Independent branch requirement and missing evidence |
| Energy and source continuity | Project owns interval hours, battery limits and resource inventory. Product data own conversion efficiencies. | Existing energy trajectory, exact AC operating flow and DC coupling wires | Coordinated PV, other DC supply and charger output, battery discharge and unserved energy |

The synthetic register supplies the qualifying AC evidence. Retained Samlex
operating-mode, input-limit and bonding observations remain pending the
consolidated engineering-driven source review. They do not supply executable
authority for this reference.

### Continuation data requirements

| Requirement | Meaning, units and owner | Representation and consumer | Evidence outcomes |
| --- | --- | --- | --- |
| Timed inversion and DC supply | Project owns coincident real and apparent demand in W and VA, duration and recovery in s, and the battery-only sharing premise. Publication owns timed AC W, VA and A, DC receiving V, maximum input A and minimum efficiency. | `AcLoadRequirement.startup`, `AcInversionRating.timed_dc`, `evaluateInstalledAcStartup` | Elevated generated inversion, excessive timed output, unsupported assistance, and missing duration or recovery |
| Battery member service | Publication owns loaded member voltage in V, current in A, temperature in °C, SOC fraction, BMS response and timed limits. Project owns available strings, sharing and reserve. | `BatteryDischargeService`, installed battery assembly and shared trajectory | Per-member limits, BMS interruption and insufficient stored reserve |
| Fitted service-event circuit | Publication owns current, duration, recovery and protective-device non-operation. Project owns exact loop and conservative loaded receiving ranges. | `qualifyCircuitServiceEvent`, fitted DC runs, AC graph and path-specific current checks | Common feeder and branch duty, restrictive terminations and insufficient receiving voltage |
| Independent static AC feed | Project owns known availability and source fault premises. Verified contact relationships own electrical isolation. | `AcOperatingState.available_sources`, `evaluateInstalledAcSystem`, exact interruption and clearing applications | Live unselected source, prospective unknown feed, confirmed unavailable input, open transfer and upstream source tie |
| Residual sensing and operation | Project owns mA, trip seconds and waveform. Source owns monitored line and neutral terminals, protected and neutral relationships, V/Hz/A and tested mA/s. | `AcEquipmentProfile.residual.application` and installed residual proof | Paired line and neutral sensing, separate PE, unsuitable time and threshold-only evidence |
| Complete operating range | Source owns available V/Hz and converter output. Published contact, port, conversion, protector and load data own applicable ranges. Project owns routing and load envelope where applicable. | Exact fitted range propagation and independent fault working-voltage check | Restrictive contacts or protectors that pass nominal values, full fitted drop and known or missing load range |

## Mission adequacy and optional architecture

Current qualification uses input `dc-system-design.v9`, result
`dc-system-design-result.v10` and mission result `dc-design-mission.v2`.
The required mission is given in hours. Input v8 and result v9 retain their
original interpretation in portable artifact replay. The recorded operating cases cover a finite
inventory unless an explicit project premise declares that they may recur.
A repeated profile is replayed from its first case and preserves all declared
changes, simultaneous demands, generation and charge acceptance. The cycle
bound is a replay workload limit. When the supported inventory ends first,
the result exposes the modeled duration and retains unresolved coverage for
any longer required mission. The bound of sixteen cycles accommodates
multi-day comparisons while limiting expansion of the installed case proofs.

The proposed house node can contain storage and DC distribution alone, or
add independently selected vehicle, photovoltaic and AC charging. The
explicit AC conversion inventory owns whether to fit an inverter or charger.
Each declared shore or generator interface retains its own possible fault
feed and conductor graph. A one-source service can use the protected incoming
circuit directly. Two external sources use the exact selector. A separate
load transfer is required where external supply and inverter both reach the
service. The earlier mandatory inventory remains available to its historical
version. The current feeder contracts are central DC v3 and single-phase AC
v3. Their architecture generator is revision 2.6.0.

The existing analytic trajectory receives a continuous discharge cap from
the selected member's exact reviewed port, BMS state, temperature, loaded
voltage and SOC range. Where parallel strings exist, the project bounds
maximum member share for the available string count. The minimum loaded
bank voltage and the declared fitted drop allowance set the delivered power
bound. The installed proof separately checks the actual conductors, return,
terminations and fault protection. It reports requested and delivered duty
through installed DC dispatch v3 and proof revision 1.14.0. The trajectory
accounts for energy using the modeled receiving-side supply. Intervals with
unserved demand identify delivered energy as a diagnostic partial supply
bound. The battery rating limits the allocation. Actual part-load service
would require independent evidence of regulation and load response. Fitted
cable loss remains outside the storage trajectory.

Mission findings and the portable design recommendation report electrical
capability, required-duration adequacy, recurring sustainability and source
dependency separately. Negative recurring battery balance can produce a
nonblocking advisory on a suitable finite mission. A required sustainable
profile needs electrical qualification across the complete declared profile,
known availability, stable storage inventory, reserve throughout and equal
stored energy at successive cycle boundaries. The result describes a modeled
repeatable state under those premises. A known subsequent shortage blocks
required recurrence. Missing operating evidence can leave recurrence
unresolved while a shorter finite mission still qualifies.

Projections reuse exact products, port bindings, physical topology, conductor
pairs and protection. Every projected window re-evaluates the installed
Passport using its actual dispatch and operating premises. For the fitted DC
path envelope, every directed flow and shared rail sum must lie within one
coincident qualified required-mission witness with the same active storage
inventory. A newly exercised direction or a different simultaneous load can
remain unresolved even if the storage arithmetic balances. Projection results
bind to the physical fit digest and retain window boundaries, the installed
Passport digest, the covering case when one exists and unresolved findings.

Individual source comparisons, removal of all normal charging and removal
of all external supply use the same fitted hardware and elapsed schedule.
Removing charging preserves direct AC service. Removing a selected external
AC feed suppresses its normal output without commanding transfer to another
feed. Installed connections keep their fault obligations. Source
independence requires qualified remaining service. A known shortage even
under the declared supply bounds can establish dependency.

Reserve runtime and first-unserved runtime are reported independently, with
exact modeled events when established, a modeled lower bound for the
supported prefix, or unresolved coverage. Reserve uses the full configured
usable storage reference. Isolation can bring accessible energy below that
absolute floor, and reconnection grants no stored-energy credit. A reserve
violation is adverse even if all scheduled load is served.

| Added meaning                                  | Ownership and applicability                                                                                                                            | Representation and consumer                                                                            | Acceptance coverage                                                                                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Required chronological coverage and recurrence | Project owns elapsed h, explicit recurring resource basis and whether sustainability is required.                                                      | `DcDesignMission`, `proposeDcDispatch`, `assessProjectedDesignMission`                                 | Three-day and four-day trips, a longer unmet trip, a qualified modeled cycle and an equal-energy cycle with a held later source state.                    |
| Continuous delivered battery capability        | Source owns the exact member port, A, V, °C and SOC envelope, and BMS applicability. Project owns available members, sharing and route assumptions.    | `BatteryDischargeService`, `missionBatteryLimit`, installed dispatch v3 and `simulateEnergyTrajectory` | Concurrent solar changes battery duty. An insufficient bank caps the diagnostic allocation. Isolation can violate absolute reserve without unserved load. |
| Independent potential and dispatched energy    | Project owns scheduled resource availability. Product owns clipping, conversion and acceptance limits. Feasible dispatch owns actual W and derived Wh. | Operating source conditions, source dispatch metrics and mission trajectory                            | Early overnight failure and later curtailed PV despite an adequate daily potential.                                                                       |
| External source dependency                     | Project owns the usable source schedule and established available sources. Exact selected ports, protection and ratings own electrical applicability.  | AC operating state, installed AC v3, and mission source counterfactuals                                | Shore and generator service, a removal with unsupported battery direction, and individual redundancy with group dependency.                               |
| Runtime comparison                             | Same physical design, operating horizon and starting state. Remove normal charger dispatch and preserve fitted source connections.                     | Bounded mission replay and first-reserve and first-unserved trace fields                               | Explicit chronological runtime extension and a modeled lower bound when depletion is outside the supported horizon.                                       |

See the [E6A capability assessment](E6A_CAPABILITY_ASSESSMENT.md) and
[reproducible mission regressions](../packages/engineering-core/tests/dc-design-mission.test.ts).
The [projected-operation cases](../packages/engineering-core/tests/dc-design-projections.test.ts)
exercise the exact fitted evidence and its limits.

## E6B radial installations and fitted inventory

Design input `dc-system-design.v10` and result `dc-system-design-result.v11`
add the expanded physical proposal. Central DC feeder v4 uses architecture
generation 2.7.0. The installed portfolio, radial return and parallel-feeder
proofs use 1.15.0. The E6A mission v2, installed dispatch v3 and its exact
fitted projection rules continue to own chronological qualification.
Earlier design and installed proof revisions keep their replay scope.

Up to four PV groups and four secondary groups bound the additional
route, attachment and Passport workload within the existing per-voltage
attempt and operating-case limits. Revisit those admission bounds when
larger fitted portfolios have measured replay and search coverage.

An optional collection of independently identified PV groups replaces the
single solar requirement for a portfolio. Each group uses the existing E4
voltage, current, tracker, protection and mating consumers. Group projects
supply mounting, cell and resource premises. Exact module and controller
records supply their own published limits. Per-interval fractions are DC
resource premises before clipping. An omitted initial fraction is unknown.
Existing module geometry and controller retention are explicit. A fixed
model alone is a selection constraint. Each controller's distinct output
and possible fault feed survive a zero-normal-generation window.

Secondary distribution groups are a radial house-voltage topology. They
assign loads and can locate one separately selected DC/PV charging source
at each group. The feeder direction is calculated from coincident served
loads and dispatched source power, including conversion inputs where
applicable. The producer preserves both declared directions where a local
source can export. Each direction has its own electrical and source-feed
obligations even when it shares the same physical copper. Independent
upstream protection and return continuity remain part of the installed
proof. A single-pole branch has a positive pre-device lead and one physical
negative return to the nearest distribution panel. The exact fitted
pre-device fault witness references that branch return.

A feeder can offer single and parallel alternatives in explicit project
order. The bounded parallel arrangement allows two independently
identified legs per polarity, using the same qualified cable stock and
route for each group. Per-leg installation uses the established allocation
and termination checks, including distinct field positions and rated rail
ties. Each surviving leg must be able to carry the complete bounded current.
The supported common-protection case requires each independently verified
integral source application to cover each actual leg. Other protection
arrangements remain unestablished. The conductor-only parallel resistance
uses independently retained physical lengths and temperature basis. It
does not give the energy trajectory cable-loss credit or grant an increase
in permitted ampacity.

PV cables may use a factory keyed end and a separately documented
field-terminable tail. The keyed side uses exact published reciprocal
mating. The field side uses conductor geometry, applicable terminal ratings
and the declared polarity. The cable and its included conductor use one
physical purchasing identity. Unknown mating stays unresolved and known
incompatible polarity or interface evidence blocks.

The versioned fitted inventory identifies retained and new physical
instances, installed string membership, individual conductor lengths and
terminals, required accessories and known individual cost or weight
observations. A bidirectional logical pair supplies one physical positive
and one physical negative record. An installation-level identity links
inventory to all operating windows. Missing required physical data remains
visible as an open requirement.

| Engineering-to-data addition | Owner and applicability | Representation and consumer | Acceptance and real evidence |
| --- | --- | --- | --- |
| Array and controller ownership, environmental envelopes and W availability | Product owns module and controller ratings. Project owns resource fractions, °C conditions, mounting, fixed geometry and retained units. | `solar_groups`, `pv_arrays`, exact E4 PV proof and shared dispatch. | Synthetic separate controllers of the same model, mixed module models, fixed overvoltage and zero dispatch. Existing individual tracked PV evidence remains subject to its original holds. |
| Distribution attachment and directional feeder duty | Project assigns radial loads, local source, routing m and coincident cases. Product owns usable terminals, rail A/V ratings and fault applicability. | `distribution_groups`, central DC feeder v4, existing fitted terminal and source-protection consumers. | Synthetic independent branch loads and alternate feed, including known incompatible fixed panel. Earlier rail and source evidence retains original authority. |
| Independent parallel legs and shared protection | Project owns full-current loss-of-leg bound and routing. Product owns exact attachments, conductor ratings and integral fault coverage. | `parallel_feeders`, `parallel_feeder`, battery/source protection, conductor and termination checks. | Synthetic single and asymmetric parallel options, exact physical lengths and missing sharing premise. No new real-product permission is asserted. |
| Keyed lead and field tail | Product owns mating designation, polarity and cable construction. Project owns route, fitted terminals and ambient. | `preterminated_dc_cable.field_end`, PV mating and installed termination consumers. | Synthetic mixed and keyed controls. Real connector identity requires applicable source evidence. |
| Stable inventory and explicit acquisition | Fitted installation owns component/conductor identity and quantity; review owns weight evidence and commercial inputs own price. | `fitted_inventory` derived from the exact Passport and fitted circuit realization. | Synthetic distinct identical controllers, retained roof hardware, bidirectional paired cable and factory cable inclusion. Unknown values are retained. |

## E6B bounded shared-current equipment connections

Design input `dc-system-design.v11` and result `dc-system-design-result.v12`
add the shared-current interpretation. Installed proof 1.16.0 applies to
fitted resistance sharing or the current concurrent-feeds protection scope.
Inventory v2 also records the separate fitted fuse-holder obligation. The
E6B v10 input, v11 result, 1.15.0 proof and v1 inventory reconstruct the
intermediate interpretation. Central feeder v4, architecture generation
2.7.0, AC proof v3, and E6A mission v2 and dispatch v3 retain their contracts.

A project can request a conductor alternative for an exact inverter,
inverter-charger or storage power binding. Phase 5 still selects and binds
the product and port. Existing radial targets remain available. The fitter
chooses cable inventory and exact physical terminations. A manufacturer
permission identifies an exact port, polarity, pair of positions and
conductive relationship. The allocator reserves those positions together
and accounts for every conductor on the rail. The aggregate directed
current enters the rail calculation once. Each attachment separately
receives its own bounded current.

The two legs of one polarity use the supported common stock and route
profile. A project witness binds conductor material, area, insulation,
routing, bundle size, installed ambient, conductor temperature interval
and the resistance envelope of the two installed contacts on each leg. Each pole has its own contact
interval. For two legs the upper fraction of one leg is
`R_other,max / (R_self,min + R_other,max)`. The two fractions bound their
individual worst cases and need not add to one. Each pole's worst
equivalent resistance uses its upper bounds. The sum of the positive and
negative equivalents determines the maximum loop drop. The producer
sizes constant-power demand at the minimum voltage allowed by the
project drop budget. The installed proof rechecks routed current and the
selected sending and receiving voltage and current limits in each
coincident normal scenario.

After one leg opens, the surviving leg carries the full bounded current.
The loss case uses the surviving leg's resistance and the other pole's
normal equivalent. The independently published hardware response and
project commissioning premise establish the scope and interruption
time. Each conductor and terminal covers that current through the
response. The equipment latches unavailable with zero current until
manual reset. Ordinary aggregate overcurrent protection does not
establish this response. This envelope covers one opening event. The
project defines the applicable maintenance/reset boundary.

Each discovered source retains its independent interruption and return
qualification. A versioned simultaneous premise separately identifies
the connected contributors, coincident per-source prospective current
intervals, joint current at any one affected leg, working voltage,
DC time constant and the supported clearing window. The independent
source clearing statements must cover the concurrent source intervals.
The installed proof conservatively applies joint upper current squared
times maximum duration to every affected leg, terminal and exact
conductive relationship. It does not allocate fault current using the
normal sharing ratios. A connected controller with zero dispatch
remains in the feed inventory unless isolation is independently proved.
Selecting a single-conductor alternative preserves the joint fault
obligation on that circuit.

| Engineering-to-data addition                                                  | Owner and applicability                                                                                                                                                                                         | Representation and consumer                                                                                                   |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Parallel permission, independent attachment positions, rail A/V and withstand | Verified manufacturer publication identifies the exact ports, terminals, conductive relationship, and applicable service and fault limits.                                                                      | `physical_connection_model.parallel_dc_connections`, terminal ratings, common attachment allocator, installed parallel proof. |
| Independent per-pole sharing and voltage drop                                 | Project owns contact Ω, temperature °C, stock/routing and exact operating duty. Product owns attachment and port limits.                                                                                        | `parallel_feeders.shared_current`, fitted lengths and exact routed power, installed loss and receiving-voltage calculation.   |
| Availability after one open leg and per-leg transient duty                    | Manufacturer owns the port-specific latched shutdown, duration s and applicability A. Installation evidence owns fitted detection and reset. Conductor and terminal evidence support the bounded service pulse. | `parallel_dc_shutdown`, exact fitted commissioning premise and reused circuit service-event qualification.                    |
| Individual interruption and concurrent fault exposure                         | Product owns source-specific prospective A bounds, V, DC time constant ms and clearing s. The project owns the separate coincident contributors, physical loop and conservative joint range.                    | Integral-source protection, `simultaneous_fault`, installed coverage graph and exact conductor, terminal and rail withstand.  |
| Acquisition and fuse-holder obligations                                       | Physical fit owns distinct lengths, identities and aliases. The protective application owns the separate exact holder. Procurement owns commercially required accessories and observations.                     | Fitted inventory v2 links the holder decision, retains missing accessories, and preserves unknown price and weight.           |

The synthetic inverter reference delivers 1,057.5 W AC from 1,175 W DC.
At 24 V with a 0.5 V drop allowance the fitted duty is 50 A, above either
32 A conductor alone. With 0.5 m conductors the independent contact
bounds yield up to 29.47 A positive and 27.64 A negative per leg. The
normal loop drop is 0.0668 V and the worst open-leg drop through the
0.1 s response is 0.1027 V. The alternative uses a single suitably
rated cable per pole. A joint 150 A bound over 0.010 s yields 225 A²s
and fits. A separate 220 A joint exposure yields 484 A²s and blocks
against the 300 A²s fitted envelope, even when the three source-specific
applications pass. The source study is synthetic and the numerical
values are fixture conditions.

Mission v2 uses the same fitted arrangement and independently checks
each directional projection against a qualified coincident vector.
Chronological energy carries the existing fitted-loss limitation. General
unequal parallel networks, waveform simulation, automatic fault-loop
calculation, coordination curves, and coupled cable/contact loss or
timed-event energy remain beyond this scope.

## E6C1 fitted chronological operating accuracy

DC design input `dc-system-design.v12` and result
`dc-system-design-result.v13` select fitted energy operation. The
installed dispatch contract is v4, with fitted DC operating evidence v1
and an optional fitted AC operating proof v1 on the existing selected
AC layout. The installed Passport identifies proof 1.17.0. Earlier
result codecs independently reconstruct their original power and
energy boundaries.

A fitted wire is charged once per physical identity. Reciprocal logical
directions net before the DC radial calculation. An exact protective
refinement keeps its two conductor sections and a separately established
passive contact. A single-pole refinement retains the return in its
associated fitted section. AC line and neutral have separate physical
losses. Protective earth does not carry operating current. Auxiliary
PV series wires and battery-string interconnections are distinct
purchasing and operating identities. A fitted assembly's owned wire
appears once in the operating model.

The project owns measured connection and passive-path resistance, exact
loaded PV generator-side voltage, and the applicability of matched
storage terminal voltage. Fitted conductor resistance uses the existing
length, area, material and conductor temperature records. A field
connection measurement applies to its classified family and material
at the disclosed installation. Missing contact measurements withhold
qualification. A declared zero requires affirmative evidence. AC cable
real resistance is independent of impedance magnitude. A measured real
resistance above the applicable impedance magnitude blocks the active
route. Measured parallel contact or conductor temperature outside the
qualified sharing interval also blocks the active DC path. AC independently
aggregates apparent power on the active physical path and uses the
declared drop allowance to establish a conservative RMS current and
receiving-voltage bound. AC trace values marked as upper bounds allocate
worst supported real dissipation.

The bounded DC radial calculation starts at open-circuit voltage and
alternates downstream current aggregation with upstream-to-downstream
voltage propagation. Current at constant-power terminals uses their
receiving voltage. Constant-current terminals retain their declared
current and report their actual terminal watts. The higher voltage
operating solution is continuous with zero demand. A radial solve
stops after 96 sweeps or at a relative voltage residual of 1e-10.
The bounds constrain work near collapse and allow numerical replay.
A known absence of a high-voltage solution in a simple series circuit
blocks. Unestablished or nonconverging multi-section calculations stay
unresolved. Eight conversion sweeps bound the generated cross-domain
feedback, and 40 storage or dispatch iterations bound replay around
the charge setpoint and fitted bank voltage. These tolerances grant
no additional current, voltage, or protection allowance.

Resource-side power includes separately traced source wiring losses.
Controller terminal input and output retain their applicable conversion
efficiency. The house balance distinguishes demand, path loss, AC
conversion, storage-terminal net power and storage-internal efficiency.
The common trajectory re-evaluates the fitted balance at actual
charge-acceptance and reserve boundaries. The final energy ledger audits
resource energy through useful load, fitted losses, source, inverter and DC load
conversion, storage efficiency and change in stored energy. Unserved intervals
retain a partial-delivery diagnostic and withhold an actual useful
terminal-power balance.

An explicit occurrence inventory splits the chronological profile at
event start and end. The scheduled demand replaces the load's running
contribution during that span. Existing AC and DC timed service checks
retain their installed duty, recovery and protective-device boundaries.
For independently evidenced battery-only inverter service, connected
generators receive zero dispatch credit during the transient and
remain available to the separate fault inventory. The battery event debit
is present in the common trajectory before its reserve check. The prior
unscheduled service envelope carries no chronological occurrence.

| Engineering-to-data requirement | Evidence owner and units | Exact consumer | Qualification examples and boundaries |
| --- | --- | --- | --- |
| Conductor, field terminal and passive path | Physical installation owns length in m, area in mm², temperature in °C and contact resistance in Ω. Exact product port and geometry qualification still apply. | `fitted_operation`, existing fitted legs, DC radial calculation, installed operating replay | Complete measured DC loop, blocked applicable ampacity, unresolved absent contacts |
| Voltage-dependent demand and receiving limits | Project models independent constant-power W or constant-current A behavior and receiving V. Product ports establish their applicable operating ranges. | `fitted_operation.dc_loads`, condition-specific solved DC current and voltage | Higher current at a lower constant-power receiving voltage, blocked known undervoltage, unresolved iteration near collapse |
| Coincident positive and return-leg sharing | Measured resistance distributes physical current at each polarity. Existing installed E6B witnesses bound individual duty, concurrent fault behavior and unavailable legs. | Fitted path and E6B sharing proof, aggregate section and rail accounting | Installed split and reversing radial feeder, individual leg limit, unavailable resistance or shutdown evidence |
| Generator, charging converter and storage terminals | Project or installation owns loaded PV V and matched assembly conditions. Product data own actual conversion efficiency, current and BMS time limits. | Array resource limiting, converter and string balance, existing dispatch and mission storage | Compound PV and storage reference, voltage or applicable rating violation, unresolved loaded voltage or matching |
| Real AC loss and impedance | Applicable cable evidence supplies real Ω/m and the impedance magnitude remains a separate input. Explicit W and VA from the load determine conservative RMS A. | Active exact line and neutral paths, fitted AC loss proof, existing single-phase and shared input limits | Real R with applicable VA, adverse source or receiving limit, unresolved impedance-only evidence |
| Scheduled transient and recovery | Project supplies occurrence in hours. Product and operating evidence own transient W, VA, timed efficiency, seconds and recovery. | Scheduled window construction, AC service, timed battery limit, shared trajectory | Scheduled battery-only service, adverse overlap or recovery, unresolved response evidence |
| Projected reserve and dependency | Existing physical identity remains fixed across chronological projections. Independent checked current vectors, source availabilities and battery state own the result. | E6A projected mission, loss-inclusive current and source-removal qualification | Lower-loss fitted alternative, finite reserve crossing, unresolved projected states beyond the coincident witness |

Split-phase, power assist, general automatic fault loops, detailed
waveform simulation, and normative field authority are outside this
contract. The proposed protection policy is inactive. Installation
safety is `not_evaluated`.

### Independent installed qualification

Design input `dc-system-design.v13` produces result
`dc-system-design-result.v14`, installed proof 1.18.0, dispatch v5 and
fitted DC/AC operating evidence v2. Design input v12 and result v13
retain the intermediate interpretation for exact reconstruction.
Current design entry points require the new fitted-proof version for
loss-inclusive qualification.

The installed evaluator independently identifies active routes from
the coincident project demand and checked source dispatch. The
effective installed graph owns the ordered sections and conductive
relationships inside each refined wire. Reciprocal directional views
represent one physical path. The storage slack and its distribution
rails retain connectivity across zero crossings. An inactive source
still has its separate wiring, isolation and fault obligations.

The installed consumer checks each voltage reference, named terminal
duty and fitted conductor against the physically selected route and
measured basis. It reconciles the storage rail against the active
string set including the fitted string resistance and verifies
independent source resource and converter input powers. The PV string
network owns the input-side loss up to its controller terminal. The
house adjustment follows from independently established terminal
balance and ordered route demand. A supplied status cannot establish
admission.

The AC proof keeps the external source, configured service current,
combined input, pass-through, and charger input/output boundaries
distinct. At each physical boundary it reports useful real demand,
the applicable downstream loss bounds and the receiving voltage
range. The charger search retains the qualified side of a
24-division bracket using simultaneously dispatched pass-through
and charging demand. That count provides sub-milliwatt resolution
for the supported service and bounds computational work. The search
grants no engineering tolerance and reduction still requires the
source-owned response evidence. An upper loss or drop bound outside
a limit withholds qualification. An independently incompatible real
load, frequency or measured resistance is adverse.

A required full-service interval must reconcile both the fitted
resource-to-useful-load balance and the battery terminal energy to
the stored energy change. A fallback trajectory retains diagnostic
value and grants no fitted adequacy or runtime credit. Recurring
and source-removal evaluations run the same interval checks against
the same installation. A projection outside its fitted witness
retains the established lower bound separately from any finite mission
qualification.

An explicit occurrence retains its profile span and actual
start-to-start separation from the preceding shared service event.
The installed timed consumers apply that separation to published
inverter, active battery, feeder and protector evidence, including
the seam of a repeated profile. A service event spanning a declared
operating-state subdivision is unresolved within this bounded
contract. This includes a change of selected source or available
supply. Overlap is adverse. Energy is debited only for the actual
subintervals, and unscheduled envelopes have no event energy.

| Completion boundary | Owner and units | Independent check |
| --- | --- | --- |
| Effective radial network and terminal duty | Installed routing and project coincident operating point, node V and terminal W/A | Exact active sections, ordered physical contacts, applied load model, directional dispatch and storage slack |
| Source resource and conversion input | Project source limit and actual converter terminals, W/V/A | Per-source input-wire or PV-string loss and audited source availability |
| Active storage rail | Installed active string set, measured Ω and applicable member/feeder ratings | Rail V, aggregate A, independent terminal watts and charge/discharge balance |
| AC source, pass-through, shared input and charger | Source/qualified equipment ratings in W, VA, A, V and Hz | Physical boundary loss, conservative AC current/voltage bound, charger output and supported charge reduction |
| Required chronological reconciliation | Fitted loss and trajectory consumers, Wh and hours | Full-service interval and storage balances for finite, recurring and counterfactual service |
| Shared service recovery | Project occurrence start in hours and equipment recovery in seconds | Exact schedule gap, active shared service duty, and applicable timed evidence |

## Extension order

Integrated review can extend transfer configurations and interlocks, detailed
PV mismatch, combined losses and source controls, broader grounding authority
and additional fault-loop models. Split phase, three phase, power assist,
parallel sources, live transfer transients, harmonics, full CAD and field
certification remain outside the supported proof. The proposed protection
policy remains inactive and installation safety remains `not_evaluated`.

## Automatic DC fault loops (E6C2)

### Accepted intermediate contract

Design input `dc-system-design.v14` can carry the installation-specific
`automatic-dc-fault-basis.v1`. The result uses
`dc-system-design-result.v15`. The installed evaluator reconstructs the
study at `installed-system-proof/1.19.0` with an auditable
`automatic-dc-fault-receipt.v1`. Existing explicit project-study inputs
and earlier portable results retain their versioned interpretations.

The study evaluates declared bolted or resistive positive-to-negative
faults at the fitted DC connection sites. It uses the installed source
inventory and the physical routes at those sites. Typical sites include
a source terminal, the line and load sides of a branch breaker, a local
or remote rail and a load termination. Forward and reverse views of one
physical route share one impedance contribution. A verified open
relationship cuts continuity. Zero normal output retains the charging or
conversion output as a potential feed. Independently fitted PV input
strings continue to use the PV-specific mechanism. The controller's DC
output uses the automatic source scope when it is connected.

The solver adds resistance for exact outgoing and negative conductors,
field contacts, rail paths and fitted device contacts. A declared fault
temperature interval applies to the fitted material, cross-section and
length. For a single resistive source, minimum current is minimum voltage
divided by maximum total resistance. Maximum current uses maximum voltage
and minimum resistance. The source interval and installation interval must
apply concurrently. A broad interval conservatively encloses correlations
within that declared scope. A current-limited output contributes its
qualified interval only when the computed output voltage stays inside the
published or project-qualified compliance window.

The radial solver reduces a shared path with Norton equivalents and
reconstructs each source contribution and section duty. A source opening
can change the current remaining on every shared section. The bounded
open-only premise supports enumeration of every nonempty source subset.
The limit is four distinct supplying outputs or independently fed physical
strings in one connected study. This bounds evaluation to 15 states per
site and keeps protective scope reviewable. Beyond that scope, a combined
obligation stays unresolved. A parallel feeder uses all intact legs for
minimum equivalent resistance and the highest admissible surviving-leg
resistance for the upper bound. Each fitted leg and terminal must accept
full branch exposure under the declared redistribution premise. Normal
resistance sharing and load dispatch contribute no fault-protection credit.

The project premise must establish that current at each section is
bounded by the modeled envelopes through clearing, including the modeled
opening states. For this bounded waveform, a conservative applicable
energy upper bound is maximum section current squared times the declared
clearing deadline. The installed proof checks maximum duration separately.
The existing protective application checks its own interruption and total
clearing over the full current and voltage intervals and the applicable DC
time constant. Published device let-through remains a separate result.
Mixed sources can qualify individually while a shared terminal, relation
or cable exceeds the combined limit.

The existing bounded candidate search checks protection on each actual fit.
For v14 it tries protective-device alternatives early after an unqualified
attempt. Exact `fixed_protector_id` constraints on a load remain in force.
A failed fit, an evidence hold and an unevaluated option have separate
outcomes. An independently applicable explicit project study can use the
established explicit-evidence design version. When a v14 result contains
both types of premise and they disagree, the installed receipt records the
affected applications and leaves the discrepancy open.

### E6C2 intermediate engineering-to-data additions

| Requirement | Owner and applicability | Typed representation and consumer | Qualification boundaries |
| --- | --- | --- | --- |
| Fault source voltage, resistance, duration and state | Reviewed equipment facts or exact project qualification, V, Ω, s, SOC fraction and °C | `DcFaultSourcePremise`, source binding and fault solver | Exact verified port and applicable state are required. Reversed ranges, absent bounds and out-of-scope temperatures hold. |
| Battery, BMS, members and strings | Exact unit and fitted assembly, member V/Ω/A, string A, time in s and ms | Resistive member response, independent installed storage proof and the assembled source solver | Capacity and continuous ratings supply no fault current. Explicitly isolated strings are excluded. Member and string applications keep their independent qualification. |
| Electronic output response | Exact conversion output and a qualified short-circuit response in A, V and s | `current_limited_output`, compliance qualification for each source state | A zero-dispatch output stays in scope. Missing compliance or an unsupported shutdown holds. |
| Fitted loop and return | Installed cable stock, routing and physical attachments, m, mm², Ω and °C | `fitted-fault-geometry.ts`, exact fitted runs and DC negative continuity | The same physical route counts once. Chassis, protective earth and an incomplete or mismatched return do not qualify this bounded study. |
| Fault resistance and dynamics | Exact project fault class and time-domain applicability, Ω and ms | Bolted or resistive fault, declared time constant and bounded waveform premise | Device dynamics are checked independently. Unestablished return or time constant holds. |
| Prospective current and redistributions | Derived from installed graph and independently supported open-only states, A | Exact single-source series or interval radial solver | Both limits, contributing sources and affected physical sections remain visible. Missing simultaneous applicability holds. |
| Interruption and total clearing | Exact device, application, holder and line/load or polarity mapping, V, A, ms and s | Existing installed circuit and source-coverage checks | Low clearing current and excess interruption current have distinct failures. Missing clearing evidence holds. |
| Energy and equipment withstand | Derived applicable A²s and s compared with installation or source-qualified physical limits | Existing per-leg checks, connection-point ratings and exact passive-path evidence | Qualified independent sources can exceed shared duty. Qualified clearing supplies no implicit withstand to a weaker passive section. |

### Acceptance reference and remaining scope

The fictional generated 24 V installation includes 48 V vehicle supply,
a conversion boundary, main and remote distribution, a fitted branch
breaker and a connected charger at zero normal output. The combined
battery-terminal bound is 86.54–92.86 A. Its battery equation is
24 V divided by 0.39–0.37 Ω, plus the qualified 25–28 A contribution from
the charger. At the fitted remote load termination, enclosure over the
complete fitted path gives 77.79–85.24 A. The protective application
covers 2 ms and the resulting upper bound at that remote termination is
14.53 A²s. An independent calculation uses shared loop resistance
of 6.256–7.687 mΩ and battery-side resistance, including the internal
source, of 413.00–439.52 mΩ. With a compliant 25–28 A limiter, solving
Kirchhoff's current balance gives a tighter range of 78.24–84.83 A
inside the evaluator's conservative enclosure. The synthetic isolated
48 V input boundary independently produces 30.00–34.29 A at its
supplying terminals.

The generated reference takes 26 source-state solves across 10
sites. One local production design call took 8.46 seconds end to end,
including catalog admission, fitting, mission work and Passport
construction.

This proof covers fitted connection locations and the required affected
sections for those cases. Continuous interior fault-location sweeps,
chassis and arc faults, transient redistribution beyond an open-only
envelope and automatic coordination between several series devices remain
open. Storage subassembly protection and PV string protection keep their
existing independent study requirements. Field certification and
jurisdiction remain open. Installation safety is `not_evaluated`, and the
proposed protection policy remains inactive.

### Physical connection-site qualification

Current design input `dc-system-design.v15` uses
`automatic-dc-fault-basis.v2`, portable output `dc-system-design-result.v16`,
`automatic-dc-fault-receipt.v2`, and `installed-system-proof/1.20.0`.
The accepted v14 input and v15 result retain their original 1.19.0 replay.
A v2 result identifies the actual evaluated fault class and resistance.
A matched resistive case establishes only that case.

Each fault location records two independently established physical sides.
A paired site uses the exact approved product connection groups, with a
single used terminal or an explicitly supported common rail for each pole.
A single-pole breaker exposes only positive terminals. The design may
declare both exposed breaker terminals adjacent to an exact negative lug
on its upstream rail. The fitter binds the actual negative terminal already
assigned to the branch return. The installed proof independently verifies
that terminal, the branch return’s owner, the matching upstream rail, and
the protective cut. Current to the negative lug traverses the exact finite
rail-spoke resistance under the stated star-rail geometry. The downstream
negative cable remains part of the remote load loop. A missing or moved
lug, an unestablished rail layout, or a repeated physical element in the
paired reduction leaves the applicable site unresolved.

The shared-duty receipt assigns every fitted conductor, field contact,
rated rail spoke, and series relationship its own identity. It records
the sources that actually pass through that element under each analyzed
opening state. A section that carries both sources takes the concurrent
current from that state. An exclusive feeder carries only its actual
source's contribution. The part per-leg interval permits full current on
any survivor without asserting equal division. Published parallel terminal
permission and its separate aggregate fault limits remain applicable.
Input and output terminals at a source can experience current from other
sources through the exposed metal. The source's integral interruption
application evaluates its own contribution.

An explicit circuit study is compared with all represented physical
fault states before clearing-floor assessment, including a zero lower
bound. Its scope commitment covers the exact fitted fault sites, physical
loop, class, resistance, source response and opening states, protective
position, voltage, and dynamics. The commitment checks applicability and
supplies no engineering authority. A lower floor that remains uncertain
withholds clearing while the derived upper interruption and physical
withstand duties stay visible. A whole applicable state beyond a
published current interval establishes an adverse duty. Partial overlap
with a conservative interval withholds qualification. Missing published
clearing or unsupported explicit-study applicability likewise stays
unresolved. The earlier standalone explicit-study contracts remain
available for cases outside the bounded automatic model.

### Corrected fictional reference

| Fitted connection | Shared loop resistance (mΩ) | Automatic enclosure (A) | Independent current balance (A) | First external breaker |
| --- | ---: | ---: | ---: | --- |
| Line terminal to the upstream negative lug | 1.875–2.356 | 78.79–86.09 | 79.18–85.72 | None |
| Load terminal to the same lug | 1.975–2.556 | 78.75–86.07 | 79.14–85.70 | Branch breaker |
| Remote load to its fitted negative return | 6.256–7.687 | 77.79–85.24 | 78.24–84.83 | Branch breaker |

The exact lug is `bus.negative` on the selected remote distribution rail.
Its negative spoke contributes 0.100–0.200 mΩ at both breaker sides.
The battery-side loop includes source resistance and contributes
413.00–439.52 mΩ. The independent expression is
`I = (24 V + I_limiter × R_battery) / (R_battery + R_shared)`,
using the qualified 25–28 A limiter. The full remote return retains an
upper duty of 14.53 A²s over 2 ms. The independently owned negative lug
spoke reaches 14.82 A²s under simultaneous contribution. Lowering its
synthetic withstand limit to 9 A²s blocks the shared application while
each individual integral source application still qualifies.

### E6C2 engineering-to-data additions

| Requirement | Evidence owner and units | Consumer and acceptance boundary |
| --- | --- | --- |
| Positive and negative fault-site identity | Exact fitted product instance, port, terminal or qualified rail. A project premise establishes access to the negative lug on a single-pole installation. | `physicalFaultSites` admits matching polarities, ratings and route ownership. A positive lead with an unidentified or incorrectly placed negative fault terminal is unresolved. |
| Short single-pole return and separate branch return | Fitter maps the actual assigned negative connection and return owner. Rail spoke evidence supplies Ω, V, s and A²s for the partial loop. | A line-side fault precedes the protective cut. A load-side fault traverses it. Both use the applicable short return, while the remote termination uses its full fitted return. |
| Exact shared-path exposure | Documented rail layout and physical conductor, contact, pole and relationship identities. Derived state-specific A, V, s and A²s. | Unique physical owners receive only the contributions that traverse them. A common return can exceed its qualified duty even when integral source applications pass. Missing star layout or plausible duplicate ownership holds the reduction. |
| Independent study reconciliation | A scoped project study and its site, class, topology, source states and dynamics. Independent device ratings in A, V, ms and s. | Scope is reconstructed before comparison. An unresolved floor retains the upper duty. A proven adverse state blocks, and partial overlap of a conservative bound remains unresolved. |
| Parallel terminals and conductor redistribution | Exact equipment publication and declared redistribution envelope covering every supported physical leg. | Per-leg full current and the published aggregate terminal permission have separate checks. Normal sharing cannot establish fault duty. |

The bounded proof retains the four-source or physical-string limit and
open-only interruption assumptions. PV input strings and internal battery
protection continue to use independently established studies. Continuous
interior fault sweeps, branched returns that cannot be reduced to the
verified paired tree, chassis faults, arcs, arbitrary transients, and
advanced coordination remain outside this qualification.

## Broader AC architectures (E6C3)

### Intermediate portable checkpoint

Design input `dc-system-design.v16` selects one architecture for the installed
reference. It produces portable result `dc-system-design-result.v17`, AC feeder
`broader-ac-feeder.v1`, architecture generation 2.8.0, installed proof 1.21.0,
AC installation `installed-ac-system.v4` and fitted AC operating evidence
`fitted-ac-operating.v3`. The DC dispatch, measurement basis and mission consumers retain their prior
versioned contracts.

Split-phase assignments come from the load's explicit permissible connections.
The bounded search tries a permitted alternative before other equipment
changes. A fixed branch stays on the specified pair. Every branch uses
two operating conductors and PE. A shared feeder uses L1, L2, neutral and PE
with one owned wire per role. Generic `ac_line` terminal ratings apply to live
conductors with independently identified L1 and L2 connection points.

The calculation uses `W / V` and `VA / V` at the supported receiving-voltage
bounds. A line-to-line load occupies both lines, delivers useful watts once,
and contributes zero neutral current. Opposed sinusoidal in-phase currents
can cancel over the same measured real-resistive neutral section. The
signed interval difference includes the voltage and current uncertainty on both
lines. Other waveform or phase regimes retain an unsigned sum bound and hold
claims that need verified cancellation. Each occupied section owns one
`I²R` loss and a separate `I × |Z|` voltage bound. For each load the required
conductor route drops add conservatively, including neutral displacement for
line-to-neutral loads. On a single-line installation, only the independently
declared supplied line may serve loads.

The fictional 50 A split-phase premise requires 52 A on L1, 28 A on L2 and
24 A on neutral at nominal voltage. Its 9,600 W useful demand lies within the
aggregate 12,000 VA premise. Moving the explicitly movable 6 A branch yields
46 A, 34 A and 12 A respectively, with 9,600 W still delivered before loss.
The fitted operating trace distinguishes these nominal arithmetic values
from measured-route bounds. In the accepted synthetic fit, the relocated
branch yields RMS upper bounds of 46.871 A on L1, 34.616 A on L2 and
13.256 A on neutral. The 9,600 W point has 15.592 W of total bounded AC
route loss. The lowest line-to-neutral receiving bound is 119.705 V and
the line-to-line receiving range is 239.815–239.821 V.

The synchronous single-phase mode uses the exact combined equipment's
external input, independent bypass and independent output paths. The source,
input and transfer limits jointly bound useful external contribution after
fitted input and bypass losses. Charging uses any eligible remainder until
supplementation is needed. Supplementation uses the existing inverter DC
route, battery terminal, storage limit and dispatch consumers. For the
fictional idealized 120 V and 15 A case, 2,400 W of demand requires 600 W
of supplement after 1,800 W from shore. Conversion at 90 percent takes
666.667 W or 27.778 A at an ideal 24 V DC terminal. The fitted reference
adds route loss, enforces the actual battery envelope, and checks the energy
and storage balance across charging, supplementation, recovery and shore loss.
The five fitted intervals each last 0.25 h. Charging input is 720.000 W at
low load, reduces to 55.815 W, reaches zero during assistance, and returns
to 720.000 W at reduced demand. At the assist point, shore supplies
1,800.000 W at 15 A, of which 1,799.190 W reaches the combined output as
pass-through. The inverter adds 605.438 W at its AC output and takes
672.709 W at its DC terminals. Total fitted AC loss is 5.438 W, and the
battery supplies 169.005 Wh at its terminals during that interval.
The final steady autonomous interval serves 300 W after shore loss.
The 1.25 h mission serves 1,260 Wh of useful AC energy. Removing shore
from the same installation leaves the first scheduled shore interval unserved.

### E6C3 engineering-to-data additions

| Requirement | Owner, units and applicability | Representation and consumer | Acceptance boundary |
| --- | --- | --- | --- |
| Opposed phase and source voltage | Project and source, degrees, V RMS and Hz at each selected input | `AcSplitPhaseSupply`, `fittedSplitPhasePoint` | 120/240 V dual line, 120 V limited feed, incompatible phase or voltage, absent evidence |
| Branch assignment and waveform | Project, load connection, running W and VA, declared waveform and occurrences | `AcLoadRequirement`, `acSegmentConductors`, `fittedSplitPhasePoint` | Fixed and permitted assignments, line-to-line demand, unsupported cancellation or transient allocation |
| Current and source capacity | Source, product and fitted derivation, independent A RMS, W and VA by interval | `AcSplitPhaseFlow`, `AcContinuousRating`, `fittedSplitPhasePoint` | Nominal and fitted bounds, independent line and neutral overload, eligible rebalance |
| Terminal and contact relationships | Product and installation, exact ports, relationships and field terminals by mode | `AcSplitPhaseEquipment.terminals`, `fittedAcTermination`, installed AC proof | Separate L1 and L2, shared neutral, continuous PE, crossed poles and missing routes |
| Ordinary voltage across a fitted operating pair | Product, RMS V and Hz at an exact port or conducting contact | `AcPairOperatingApplication`, `AcSplitPhaseEquipment` port and contact applications, installed AC pair proof | Qualified two-line route, known 120 V line-to-neutral-only device, missing pair application, supported single-line service |
| Native split-phase inverter delivery | Product winding phase and limits, installation DC route and battery, project steady states and fault studies | `AcSplitPhaseSupply`, exact inversion path, per-line AC studies, fitted DC and chronological mission proof | One fitted system on shore and native inversion, line overload with aggregate capacity, BMS or reserve shortfall, missing phase or fault authority |
| Transfer, neutral and earth | Product and project, active contacts and applicable single-bond premise | Existing switching/configuration and installation basis, installed AC graph | Selected static configuration, source isolation, omitted or duplicated bond |
| Protective interruption and sensing | Product and project, A RMS, V, A²s, seconds, fault PF and residual mA by scope | Independent source fault studies, `common_trip`, `residual`, existing AC fault and residual checks | Exact LN, L2N and LL applications, unsupported interruption, wrong sensing and missing clearing evidence |
| Synchronous mode and grid eligibility | Product and project, exact combined mode, source inventory, V and Hz | `AcPowerAssistPublication`, `fittedPowerAssistPoint` | Independently supported operation, missing authority or export control, incompatible external supply |
| Input, bypass, charge and combined output | Product, project and derived dispatch, separate W, VA and A RMS boundaries | Existing charging and transfer profiles, `AcPowerAssistPublication`, `AcAssistFlow` | Current limit, independently binding VA or transfer limits, clipping, supplement and return to charging |
| Common assist output and steady demand | Product owns the exact injection, charger and bypass paths. Project owns the steady load law and voltage floor. Derived boundaries use V, A, W and Ω. | `AcPowerAssistPublication.injection`, `AcLoadRequirement.steady_power_model`, `solveAssistNetwork`, `AcAssistElectricalPoint` | Joint bypass, charging and supplementation, restrictive bypass or output voltage, missing injection or load authority |
| Synchronized input fault protection | Product and project, physical line and return contacts, prospective A, RMS V, Hz and clearing s under explicit studies | `AcPowerAssistPublication.input_fault_isolation`, installed AC feed and output protection proof | Exact fault blocking across the two bypass contacts, omitted input evidence or combined study, incorrect return contact |
| Fitted energy and battery | Installation, product and derivation, Ω, W, V, A and Wh with chronological storage | Shared measured AC graph, fitted DC operation, installed Passport and E6A mission replay | Battery charge/discharge and reserve, measured loss ownership, source removal on the same fit |
| Transient service and transitions | Product and project, independent timing, W, VA, V and A for the applicable mode | Existing scheduled event and recovery consumers, held broader-mode event | Battery-only authority retained where already established, split and assist transient sharing held without evidence |

The supported split-phase regime uses one independently established supply
relationship. Coordinated multi-unit output, split-phase charging or assist,
general harmonic calculations, and live transition timing require additional
engineering evidence and interpretation. The AC fault study is explicit for
each applicable source and conductor relationship. Installation safety remains
`not_evaluated` and the proposed policy remains inactive.

### Completion contract and qualified reference configurations

Design input `dc-system-design.v17` produces portable result
`dc-system-design-result.v18`, feeder `broader-ac-feeder.v2`, architecture
generation 2.9.0, installed proof 1.22.0, AC installation v5 and fitted AC
operating evidence v4. Input v16 and result v17 retain the intermediate
calculation and independent proof interpretation for exact historical replay.
Current engineering qualification uses v17 input.

The native reference uses one fictional 24 V inverter with independently
declared opposed outputs and an exact three-pole transfer that switches L1,
L2 and neutral. PE remains continuous and the neutral bond belongs to the
selected source. The schedule explicitly selects shore for 0.25 h and
inversion for 0.25 h with the same installed equipment and conductors.
The source-removal comparison keeps the original shore selection in the first
interval and records immediate unserved load there. This establishes steady
source selection. Automatic fallback and live transfer timing remain open.

The 960 W and 960 VA load uses one 360 W L1 branch, one 120 W L2 branch,
and one 480 W line-to-line branch. Nominal L1, L2 and neutral currents are
5, 3 and 2 A. The bounded fitted currents are 5.0849, 3.0423 and 2.0842 A.
The measured-path loss bound is 0.20464 W. The lowest line-to-neutral
receiving bound is 119.9605 V and the line-to-line lower bound is 239.9631 V.
Inverter terminal output is bounded at 960.20464 W and DC input at
1,066.89404 W. The fitted DC loop gives 1,075.27460 W at the battery
terminals. The autonomous interval consumes 268.81865 Wh there, with
17.15864 Wh of storage loss at the declared 94 percent discharge efficiency.
The mission ends with 564.02271 Wh above reserve.

The 110–130 V port and per-pole contact ratings in the fictional split-phase
devices refer to line-to-neutral voltage. Line-to-line qualification uses
separately published ordinary operating applications for each exact port
and both conducting relationships on every fitted line-to-line route.
The Passport reconstructs the voltage between the two fitted line terminals
from the selected source and each pole's route bound. Terminal working
voltage, wire insulation, protective-device interruption and clearing,
common interruption, and residual sensing retain independent application
checks. An expressly line-to-neutral-only component is adverse in a
line-to-line service path. Missing operating application evidence is open.

The current assist reference retains the five-interval mission and the
intermediate measured stock. It declares constant real steady demand,
sinusoidal in-phase current and exact current injection at the two output
terminals. For upstream resistance Rᵢ and bypass resistance Rᵦ, the model
uses Vᵢ = Vₛ − IₛRᵢ, Vₒ = Vᵢ − IᵦRᵦ, Iₛ = Iᵦ + I꜀, and
Iₒ = Iᵦ + Iᵢₙᵥ. Every branch on the shared output uses its own receiving
voltage to determine current. The bounded high-voltage solver checks
that constant-power voltage updates contract over the declared receiving
band. The common balance owns each section's I²R heat once.

At the 2,400 W point, source input is 15 A and 1,800 W. The input node is
119.949 V and the common output is 119.946 V. Bypass carries 15 A and the
inverter adds 5.04523 A at the same output voltage. Useful bypass power is
1,799.190 W, supplemental inverter output is 605.155 W, DC input is
672.395 W, and total AC loss is 5.155 W. Input and bypass heat are
0.765 W and 0.045 W respectively. The battery supplies 168.926 Wh at
its terminals during the peak interval and the finite mission serves
1,260 Wh of useful AC energy. Exact within the declared steady model,
these values replace the intermediate floor-current approximation for
current qualification. The intermediate portable digest remains reproducible.
Charger input is 720 W, about 56.025 W, zero, 720 W, and zero across the
five intervals. Standalone inversion serves 300 W in the last interval.

The exact assist publication separately covers fault current blocking at
the active line and neutral bypass contacts within both independently
declared fault-study envelopes. The installed proof applies that authority
alongside the external input and combined-output interruption, clearing,
grounding, return and component withstand obligations. Omitted blocking
evidence holds the electrical result even when the steady model reconciles.

Combined split-phase pass-through and split-phase charging remain on hold.
An independently assigned single-line charger would need its own unequal
leg and neutral duty, exact source-selection relationships and charging
fault and DC route applicability. The completed reference uses separate
steady shore and autonomous states. Coordinated multi-unit inversion,
split-phase power assist, harmonic simulation, detailed transitions and
automatic AC fault-loop calculation remain outside the E6C3 proof.
Installation safety is `not_evaluated` and the proposed policy is inactive.


## E6C4 automatic AC fault-loop qualification

Design input `dc-system-design.v18` establishes the versioned
`automatic-ac-fault-basis.v1`. A result uses `dc-system-design-result.v19`.
Architecture generation 2.10.0 uses the fitted AC feeder v3 for
single-phase, native or external split-phase, and bounded single-phase
synchronous assist. Installed AC v6 extends the fitted operating v4 contract
with independent fault proof 1.23.0. Historical result v18 and earlier retain
their original interpretation and replay.

For each operating state, the installed evaluator resolves the source,
availability and static transfer, then uses the checked fitted lead and active
contact graph. Each admitted fault joins two physical terminals or a physical
terminal and an independently described tap on an existing conductor. Source
connections, inlet, both sides of protection, transfer, distribution and load
terminations are distinct. The nine quantities used by the loop model are
source voltage and frequency, internal resistance and reactance, outgoing and
return resistance and reactance, and the fault resistance. The route sums the
fitted conductors, field contacts and active conductive relationships in each
leg. Protective-earth return additionally routes through the active applicable
bond to the source neutral. A second live conductor returns a line-to-line
fault to its separately established source winding. A return tap includes its
declared short length and near field termination. The unused far segment and
far termination contribute no series impedance.

For independent nonnegative R and X bounds, the series magnitude is
`hypot(R, X)`. The lower current uses the upper magnitude and lower voltage.
The upper current uses the lower magnitude and upper voltage. The power-factor
bounds evaluate R divided by magnitude at the opposing R and X endpoints.
Unknown reactance can preserve a conservative voltage-over-resistance upper
bound when the resistance floor is positive. Independent scoped evidence can
supply a missing lower bound or other applicability within its exact scope.
Applicable contradictory evidence is visible, and the enclosure keeps the
less favorable interruption and clearing ends. The current is prospective
symmetrical RMS. An applicable source and protection publication must
establish the bounded power-factor and dynamic test conditions before the
result can establish protection. Clearing time and let-through require
separate published scope. Fitted line and neutral ampacity also retain the
applicable upstream protective-current ceiling. The installed proof never uses prospective RMS
squared times duration as a generic energy estimate.

An electronic source uses its independently established current interval
only where the fitted impedance fits published voltage compliance. Source
availability bounds the allowed duration. Recovery and let-through remain
separately attributable. Tests retain the upper interruption and exposure
duties when the clearing floor is unestablished. Equipment remains fixed
during time and source projections. Design search may retry independently
available protector applications and preserves fixed selections and unevaluated
search alternatives.

In the assist reference the exact input and output boundary is the active
line and neutral bypass. Input faults use the derived single-source envelope
and the product's separately published blocking behavior. An explicit joint
study binds output sites, actual supplying and return paths, bypass contacts,
contributor identities and total-clearing conditions. The study provides a
combined let-through for shared paths and a separately established upper
let-through for each nonshared contributor path, including any applicable
interruption state. The evaluator uses those zones when checking withstand.
Arbitrary synchronized-source response, phase addition, redistribution and
restart have no automatic proof.

### Synthetic acceptance references

All values are independent fictional fixture conditions.

| Reference and physical fault | Series R (Ω) | Series X (Ω) | Prospective current (A RMS) | Fault PF |
| --- | --- | --- | --- | --- |
| A, 120 V shore source terminals, line to neutral | 0.1200–0.1600 | 0.09000–0.12000 | 600.00–800.00 | 0.7071–0.8716 |
| A, 120 V shore outlet, line to neutral | 0.1272–0.1705 | 0.09360–0.12536 | 567.04–759.85 | 0.7122–0.8766 |
| B, 240 V shore outlet, line to line | 0.2328–0.2687 | 0.24640–0.28960 | 607.51–708.00 | 0.6265–0.7370 |

A uses 4.4 m of fitted stock, 16 field contacts and six passive contacts in
the outlet loop. Its separate PE case returns through the shore source bond.
The first contact before which the fault occurs retains source-side coverage.
B uses 8.4 m of stock, 24 field contacts and ten passive contacts in its
line-to-line loop, plus the independently established winding impedance. Its
same-fit autonomous interval uses the inverter bond and reevaluates both line
and both PE cases. Both live poles and a matching common interruption are
checked for line-to-line faults. The existing residual sensing checks remain
applicable separately.

C's 80–105 A current limit fits the fictional compliance range and its 40 ms
available duration permits the 25 ms total-clearing application. The same
ordinary service can remain available while the 10–18 A fault response is
below the demonstrated clearing floor. A zero lower current leaves the upper
interruption duty and the separately established 72 A²s exposure visible.

D's automatically derived input faults and explicit 550–900 A joint output
study retain separate qualifications. Shared exposure is bounded at
140 A²s and each nonshared route at 90 A²s. A fictional shared contact with
100 A²s capability holds the joint result despite qualified individual
protection and satisfactory independent input-side applications.

### E6C4 engineering-to-data additions

| Generic requirement | Ownership, units and applicable conditions | Typed representation and exact consumer | Positive, adverse and unresolved examples |
| --- | --- | --- | --- |
| External AC source fault impedance and winding | Project study or manufacturer publication at the exact operating voltage, frequency, terminals and phase class. RMS V, Hz, Ω and s. | `AcFaultResponse.series_voltage_source`, AC phase and source port evidence, and `solveAcSeriesFault`. | Separate shore, inverter L1/L2 and LL rows. Incorrect phase invalidates the operating state. Absent internal impedance holds calculation. |
| Electronic fault response, compliance, duration and recovery | Independently demonstrated configuration, current RMS A, voltage RMS V, available s and supported recovery. | `AcFaultResponse.current_limited_output` and `available_s`, consumed in series-loop compliance and clearing. | Applicable current and timing, disjoint low clearing band, zero floor or unavailable compliance. Current limiting alone gives no protective interruption. |
| Fault coordinates, exact poles and return | Fitted installation evidence for line, second line, neutral, PE, terminal, return tap and case. Tap length in m. | `FittedAcLead`, active graph, `AcAutomaticFaultBasis.cases` and `return_taps`, consumed by `evaluateInstalledAcFaults`. | Source, breaker input/output and outlet sites. An altered terminal or short-return association cannot borrow a different path. |
| Conductors, field joints, devices, holders, transfer, rails and bonds | Fault-specific R/X in Ω or Ω/m within declared °C and Hz. Exact stock area in mm², material, mating and relationship owner. | `AcAutomaticFaultBasis.cables`, `field_contacts` and `passive_paths`. The installed graph owns route length and active contact order. | Physically fitted copper, PE and switch relationships. Changed impedance affects prospective current. Unsupported reactance withholds the clearing floor. |
| Earth loop and neutral transfer | Project bonding arrangement and source/equipment relationship evidence. Preserve exact PE continuity and mode-dependent neutral switching. | Existing installed bond, earth and transfer proofs plus the physical PE loop in `installed-ac-faults`. | Separate shore and autonomous bonds. Wrong or extra bond, absent return evidence or incompatible neutral transfer withholds qualification. |
| Prospective interval and dynamic scope | Derived RMS A, Ω, X/R and dimensionless PF. Independent project/source dynamics and published protection test applicability. | `AcProspectiveFault`, the fault receipt, and `FaultQualification.ac_fault_dynamics` on the exact interruption or clearing application. | Independent near and remote current ranges and PF. Disjoint applications can block. Missing waveform, PF or overlapping conservative limits remain unresolved. |
| Interruption, clearing, pole linkage and residual protection | Applicable published RMS A/V, Hz, PF, clearing s and A²s, contact ownership, common trip and separately tested residual mA and s. | `InterruptingApplication`, `AcSplitPhaseEquipment.common_trip`, the established residual evaluator, and `acFaultQualification`. | A matching two-pole application clears both lines. Wrong position, pole or common trip fails. Absent residual sensing or clearing receives no borrowed credit. |
| Physical withstand and shared duty | Installation and manufacturer conductor, connection, holder or passive relationship limits in A²s, V and s and independently scoped let-through. | Fitted lead thermal and terminal ratings, `passive_paths`, `field_contacts`, and the receipt's shared, contributor and independent exposure. | A 140 A²s shared duty can hold a 100 A²s contact when independent input duties pass. Exceeding a conservative upper bound does not assert actual damage. |
| Exact explicit study and assist isolation | Independent study within the exact physical and source scope. Manufacturer blocking publication for the two applicable contacts, voltage, frequency, current and time. | `AcFaultStudy`, `explicit_studies`, `assist_output_study` and `AcPowerAssistPublication.input_fault_isolation`. | Independently scoped total clearing, contradictory study, missing or changed scope, and absent blocking evidence. |

Normalized publication evidence can retain other manufacturer fault observations
pending an executable mapping. Existing standards and evidence authority remain
unchanged. The current scope leaves split-phase charging and pass-through,
multi-unit conversion, broader transients, live transfers, general waveform
and earth modeling, protective selectivity, time-current interpretation,
normative applicability, installation and real-product acceptance for
subsequent work. Installation safety remains `not_evaluated` and the proposed
policy remains inactive.


### E6C4 completion and current fault qualification

Design input `dc-system-design.v19` produces result `dc-system-design-result.v20`
with installed AC v7, installed proof 1.24.0, and automatic AC basis and receipt
v2. The existing 2.10.0 architecture generation, broader feeder v3 and fitted
AC operating evidence v4 continue to own the same topology and operating states.
The intermediate result v19 uses installed AC v6, proof 1.23.0 and fault basis
and receipt v1. Its portable replay reproduces the interpretation it recorded.

Every applicable source and physically fitted port has an explicit disposition.
The installed installation inventory owns expected poles before any terminal or
lead is resolved. A port can have an inapplicable conductor pair, an established
open-contact cut, or unresolved geometry. It can also have a qualified or adverse
fault application. The normal operating load list does not restrict this
inventory. An inactive load can still have an energized branch, and zero normal
source power does not establish an open circuit. A known unavailable source and
a physically isolated contact have different trace reasons. Each physically
applicable pair has an independent bolted obligation. A declared resistive case
is evaluated separately and cannot replace a missing bolted case.

An explicit study supplies its own current envelope, power factor, waveform and
duration under an independently attributable project premise. Its physical
commitment owns the fitted route, operating source, fault class and exact tap.
The electrical applicability declaration carries the frequency and temperature
bounds, required clearing duration, and commitments to the relevant source
response, path impedance and interruption assumptions. The evaluator compares
these separately from the physical scope. Its electrical commitments identify
both known and unavailable model inputs. A study can therefore establish an
envelope where a solver response is unavailable, provided the study independently
covers those conditions and the selected case permits fallback. Its scope
commitments are reproducible identities. The study and its attributable premise
supply the engineering authority. A changed source model, fault-specific contact
impedance, or operational condition requires demonstrated study applicability
under the changed conditions. Withstand and other unrelated ratings are checked
independently against the current equipment.

In bounded synchronous assist, the input-blocking publication receives every
applicable input duty, including reconciled and explicit envelopes, partial
upper bounds, and unresolved requirements. The actual line and neutral bypass
contacts remain tied to the publication. Frequency, voltage, current, fault
power factor, dynamics, and clearing duration are evaluated for the input and
joint output. In the completion regression the independent 650–950 A study
reconciles with the automatic 600–800 A source range to give 600–950 A. This
blocks a publication whose input limit is 850 A even when the automatic result,
ordinary service and independently applicable interruption all pass. A separate
regression keeps an upper duty when the lower bound remains unresolved.
Shared and exclusive conductor let-through and withstand remain separately
qualified.

| Engineering-to-data addition | Authority and representation | Installed consumer and evidence |
| --- | --- | --- |
| Required fault-site coverage and exact conductor ownership | Expected port roles and poles from the fitted installation, actual physical contacts and terminal witnesses, admitted fault classes and bolted or resistive case identity. The case resistance is in Ω. | `automatic-ac-fault-receipt.v2` retains a row for each required case or missing bolted obligation with a qualified, adverse, unresolved, isolated or inapplicable disposition. It covers inactive energized branches, split-phase poles, source and protection boundaries, PE, and exact return taps. |
| Physical and electrical scope of an independent study | Project-owned `AcFaultStudy` and `AcFaultStudyConditions`. Working voltage is in V RMS, prospective current in A RMS, frequency in Hz, temperature bounds in °C and clearing periods in seconds. The source response and loop R/X commitments distinguish missing calculator inputs from known changes. | The v2 passport checks physical and electrical applicability before reconciling a study. Same-route changes to winding response, field contact or bond impedance and source dynamics can hold qualification. A separate updated study and an exact independently measured fallback can qualify. |
| Synchronized input and joint output fault blocking | Published equipment relationship IDs, applicable RMS voltage/current domains, frequency, power-factor and dynamic test conditions, and duration in seconds. The joint study retains its separately attributable source and interruption assumptions. | The installed blocking decision checks every required input envelope or unresolved entry against the exact contact publication. Shared and nonshared let-through in A²s remain separate from prospective AC current. |

Installation safety remains `not_evaluated`. The proposed protection policy
remains inactive. The completion stays within the documented bounded AC
connection sites and deferred engineering scope.


## E6D practical AC architectures

Design input `dc-system-design.v20` selects portable result
`dc-system-design-result.v21`, installed AC v8 and installed proof 1.25.0.
The coordinated feeder has its own v4 architecture contract and generation
2.11.0 because the abstract graph now contains two distinct DC demand routes.
Other E6D fits retain the earlier feeder topology. Installed AC evidence still
uses fitted operating v4 and complete fault basis and receipt v2. Earlier
versions retain their original proof and result semantics.

### Fitted duty and physical ownership

An assigned charger belongs to L1–N, L2–N or L1–L2 for the entire physical fit.
The project declares allowed and fixed pairs. The reviewed equipment declares
the ordinary input application for its fitted terminals, independent of nominal
system voltage, and any authority to reduce charging. The fitted calculation
applies the charger at the same physical input while checking coincident load
current, the shared neutral, receiving voltage, conductor and contact losses,
and the existing battery dispatch. The search evaluates a different assignment
as a distinct physical fit. Its charge reduction search retains the qualified
side of a bounded bracket from zero. Zero-charge service has to qualify
independently. A system whose neutral limit relies on a minimum charging load
would need an independently established minimum-charge control.

Combined equipment owns input, bypass and output line and neutral limits
separately. A dual-line external source cannot establish a limited single-line
configuration on equipment whose mode publication only permits split phase.
A one-line feed provides only the supported line relationships. Combined
bypass omits the internal inverter source from external-mode fault contribution
only when the exact published switching configuration establishes physical
disconnection of that conversion path. The external source still owns the
energized output terminal, bypass contacts and downstream fault obligations.

The opposed coordinated pair uses two independently selected inverter
instances, their own DC routes, their own AC output protectors and the fitted
common connection. A line-to-line load carries no neutral current in the
downstream feeder. The two separate winding returns to the common point still
carry the winding current for that load. Per-unit real power at each
independently regulated terminal includes its contribution to fitted AC losses.
Each unit applies its own efficiency and DC current and voltage envelope before
the common storage trajectory accounts for the battery terminals. The declared
group envelope constrains the sum independently. The exact member combination,
phase, firmware, communication accessory and availability are checked before
group operation receives credit. A missing unit or link has no inferred
degraded service or physical isolation. A same-phase pair can model an exact
simultaneous normal current share when both units independently support the
same regulated common point and complementary fractions. The installed
same-phase result remains open without a qualified joint fault response.

The synchronous split-phase point is a bounded two-line extension of the
resistive assist solve. It requires exact opposed sending voltage, measured
real-resistive paths, and independently established sinusoidal in-phase
constant-power loads. The signed conductor duty is shared by all relevant
routes, including both neutral returns and charger duty at the input port.
Independent line caps limit bypass current before supplemental current is
allocated at the actual output terminals. Spare input on the opposite line
does not reduce the overloaded line's requested contribution. The two
corrections enter the same voltage iteration as the demand currents. A
conservative row gain below one half and the existing bounded binary64
iteration budget restrict the solve to its supported high-voltage branch.
A failed solve withholds the point. Fault protection remains separate from
normal output, export prevention and charger response. Installed assist fault
blocking applies to all required input duties through the exact live and
neutral contacts. Joint downstream scope retains both sources and their actual
return paths.

Scheduled native split-phase inversion uses explicit occurrence and predecessor
evidence, independent timed AC and DC authority and the fitted branch currents.
The event replaces its load's running demand for its explicit duration. The
unit and shared hardware retain timing and recovery limits. Unsupported
simultaneous events, events spanning a changed source or state, and modes
without timed authority remain open. A transfer-time capability compares a
published break-before-make bound for the exact two installed configurations
with each named load's independent tolerance. Optional timing findings do not
affect steady qualification. The chronology still uses the declared source
schedule. Transfer timing alone provides no implicit fallback in source-removal
or recurrence projections.

| Requirement | Evidence owner, units and conditions | Executable representation and consumer | Positive, adverse and open boundaries |
| --- | --- | --- | --- |
| Charger pair and line headroom | Project permitted and fixed L1–N, L2–N or L1–L2. Equipment publishes the exact input application, waveform, RMS A, W, VA, voltage and frequency. | `charger_connection`, `charger_assignment`, `AcChargingRating`, `fittedSplitPhasePoint`, installed AC and DC terminal proof. | Independent fitted choices, clipping and recovery, unsupported pair or reduced neutral rating, missing charge-control authority. |
| Combined external input and bypass | Product owns the mode, carrying limits and physical isolation. Project owns source availability and input setting. Fitted boundaries use A RMS, V, Hz, W and VA. | `AcSplitPhasePassThrough`, installed switching graph, measured AC routes and complete automatic AC fault inventory. | Service with concurrent charging and explicit autonomous inversion, incompatible one-line operation, unresolved internal source isolation. |
| Coordinated units and their required link | Product owns exact model, role, firmware, phase, synchronized mode and required physical accessory. The project owns actual availability. | `AcCoordinationRequirement`, `AcCoordinationPublication`, v4 coordinated feeder, `qualifyAcCoordination`, exact installed equipment and purchasing inventory. | Independently compatible two-unit assignment, fixed mismatch or unit loss, unestablished communication or degraded service. |
| Individual AC and DC duty | Derived simultaneous V, A, W and VA use exact output and return routes plus independent unit efficiency. Product owns group and individual ratings and applicable sharing conditions. | `AcCoordinatedInverterFlow`, split-phase and same-phase fitted operating consumers, independent installed DC terminal check and common storage dispatch. | Asymmetric opposed lines and explicit unequal same-phase shares, individual duty over aggregate-shared headroom, unknown sharing or fault behavior. |
| Coordinated fault response | Project and equipment jointly establish the actual class, supplying unit identities, available time and applicable response envelope. Normal sharing supplies no fault premise. | `AcFaultResponse.coordinated_peer`, complete installed fault inventory, exact neutral winding return. | Individual L–N and L–PE fault checks and explicitly established series-winding L–L response. Independent joint parallel fault protection stays open without applicable evidence. |
| Split synchronous assist | Reviewed exact model owns synchronization, bypass, injection, export and fault blocking. Source owns per-line input and project owns the receiving range and fitted impedance. | `AcPowerAssistPublication.split_phase`, `solveSplitAssistNetwork`, power-assist flow, installed three-contact protection and shared dispatch. | Independent per-line supplementation and charge reduction, current or storage restriction, unsupported reactive/waveform/dynamic conditions or unqualified joint fault scope. |
| Transient service and shared recovery | Timing and power from the exact equipment and load, explicit scheduled start and duration, S.I. seconds for service/recovery and Wh for resource and storage accounting. | `timed_inversion`, `verifyOccurrence`, installed AC startup proof and mission dispatch. | Native battery-only timed service, two loads sharing a recovery boundary, unqualified broader-mode transient or a source-boundary crossing. |
| Transfer timing | Project load tolerances and selected modes, product bound in ms for exact switching configurations, installed source selection and bonding. | `AcTransitionRequirement`, `AcTransitionPublication`, installed capability check. | Declared transfer within tolerance, insufficient tolerance, unestablished timing or fallback. |

Installation safety remains `not_evaluated`. The proposed protection policy
retains its inactive state.

### E6D completion qualification

Input `dc-system-design.v21` selects result `dc-system-design-result.v22`,
installed AC v9 and installed proof 1.26.0. Intermediate v20 input and v21
results retain installed AC v8 and proof 1.25.0, including the earlier
unresolved same-phase result. Feeder versions, fitted measurements and
automatic fault basis and receipt versions retain their established ownership.

For a supported same-phase pair, the fault consumer reconstructs two unique
outgoing and returning loops at every applicable bolted or declared resistive
site. It checks the installed model, communication endpoints and configuration,
including the exact common bond for PE faults. A source-side site can receive
backfeed through both ordinary output protectors. The fitted protectors must
authorize that direction. The scope and three electrical commitments identify
the studied installation and operating premises. The separate study supplies
prospective RMS current, working voltage, power factor, clearing time and
let-through. It retains independently declared contributor bounds through
redistribution and total clearing. Protection uses the rated interruption and
clearing for each applicable route. The shared portions consume the joint
exposure. Exclusive portions consume their applicable contributor exposure.
Both sources retain separate source-side protection and DC obligations.

An opposed timed configuration requires both members' exact timed group
publication, individual W, VA and RMS A, and timed DC voltage, efficiency and
current. A jointly supported rating can replace the ordinary output limit
during the occurrence. The receiving voltage and duty of each physical DC
terminal are independently reconstructed. Measured conductor and contact
limits, protective ride-through and battery reserve remain mandatory. The
same-phase timed mode holds until its own bounded operating proof is established.

Timed split-phase assist uses the exact source and affected load pair in the
equipment's timed publication. The bounded publication establishes unchanged
external line caps and a charger already disabled before the event. The
physical solve still derives synchronized injection, source and bypass duty,
neutral, receiving voltage and route loss together. It does not take credit for
instantaneous changes to a charger or a source envelope. Existing external
and shared output limits remain active unless their exact boundary has
applicable timed authority. Concurrent unsupported events and events spanning
changes in supply or battery topology remain held.

A finite automatic fallback may be requested from the same selected external
source on a declared available-to-unavailable transition. Both the project and
the exact switching record must authorize automatic response, readiness,
break-before-make opening, and explicit restoration. The off configuration
must physically separate the inverter output and deenergize the controlled
connections while leaving PE intact. The following inverter interval retains
its own live return and bond, source isolation, DC duty and fault proof.
The modeled interruption uses the entire authorized bound and records its
missed useful Wh and elapsed time. Load tolerance permits mission qualification
of that declared interruption. It does not represent electrical delivery during
the interruption. Authored mode changes and source-removal comparisons retain
their existing semantics. Automatic restoration, profile repetition with this
fallback, and live waveform behavior are outside this bounded authority.

| Requirement                                    | Owner and units                                                                                                                                                                                    | Executable consumer                                                                                                          | Boundaries                                                                                                                                       |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Same-phase common and exclusive fault exposure | Project's exact study supplies RMS A, V, frequency, power factor, seconds, A²s and interruption state under each fitted premise. Products own the reversible protection application and withstand. | `parallel_output_studies`, exact installed route qualification and required fault disposition inventory.                     | Two contributing instances, stale fit/electrical evidence, missing source-end protection, missing contributor and insufficient shared withstand. |
| Coordinated timed output                       | Each member publishes its group W, VA and affected pairs, individual W, VA, RMS A and DC voltage/current limits, duration and recovery in seconds.                                                 | `AcCoordinationPublication.timed`, fitted split-phase solve, exact terminal and timed storage proofs.                        | Above continuous output, independently limited member, unavailable peer, unsupported overlap and insufficient shared recovery.                   |
| Timed assist response                          | Equipment establishes unchanged source caps, disabled-charger precondition, affected pairs and seconds. Project establishes actual selected source state and occurrence.                           | `AcTimedSplitAssist`, signed assist solve, installed ride-through, battery and chronological proof.                          | Scheduled timed supplementation, existing charging reduction and recovery, missing authority, held source-boundary crossing.                     |
| Bounded automatic fallback                     | Project supplies readiness, interruption in ms, loads and exact availability chronology. Equipment supplies its break-before-make control and open configuration.                                  | Automatic occurrence windows, installed exact switch and transition proof, physical post-transfer service and Wh accounting. | Nonzero interrupted duty, tighter tolerance, missing authority or unavailable fallback.                                                          |

## E8 protection coordination engineering-to-data additions

| Requirement | Evidence and units | Production consumer |
| --- | --- | --- |
| Determine each applicable protection relationship | Exact fault site, sources and interruption state, direction, fitted protective contacts and common-trip ownership, prospective current in A, voltage in V, AC frequency in Hz or DC time constant in ms. | AC selectivity v2 and DC radial selectivity retain independent dispositions, including a genuinely inapplicable relationship, verified isolation, missing fault or timing evidence and an evaluated comparison. |
| Reconcile exact conflicting DC current studies | Fit-scoped digest, retained authored and reconstructed observations, source and contact inventory, clearing duration in seconds and independent applicability evidence. | Automatic DC fault basis and receipt v4 retain a credible upper interruption obligation from exact applicable evidence while withholding an unestablished clearing floor and physical contribution. |
| Establish the conductor duty under installed conditions | Scoped continuous publication factor, base A rating, material and area, construction and insulation temperature, installed routing, grouping and current-carrying count, ambient, conductor and terminal temperature limits. | The design sizes the proposed legs with their applicable corrected ampacity. The installed evaluator reconstructs the correction from the fitted leg and separately checks voltage drop, termination limits and timed withstand. |
| Evaluate usable storage reserve as a preference | Exact fitted usable inventory and maximum SOC, absolute mandatory reserve and project-supported storage-terminal mission energy, all stored energy quantities in Wh. | The requirements-driven design reports the fitted minimum capacity above reserve and the selected margin method. An unresolved mandatory electrical condition withholds the advisory calculation's capacity argument. |
| Retain rule and exception authority | Selected edition, controlling adoption, physical scope and exact authorized exception premises. | Electrical standards plan v2 distinguishes applied, inapplicable, unresolved, superseded and conflicting rules in the installed decision. The checked-in standards snapshot and default policy retain their existing authority. |
| Preserve curve ownership and portable interpretation | Exact source locator, contact application, thermal condition, independent earliest-operation and latest-clearing bounds and separately applicable uniform limit. | Curve evidence v2 selects portable design v24 and fitted proof 1.28.0. Contradiction or unsupported interpolation withholds the affected comparison. Historical interpretations remain reproducible. |

Protected DC feeder fitting, adopted feeder and single-phase AC sizing rules,
and tested DC combinations use the existing requirement-to-installed replay
boundary. Portable result v25 and installed proof 1.29.0 preserve the new
decisions. The protected feeder is radial and within a single voltage domain.
A converter may supply the boundary from a separate voltage domain. See the
[E8 scope and acceptance evidence](E8_PROTECTION_COORDINATION.md#integrated-e8-references).

## E9 practical installation engineering-to-data additions

The design can fit and independently evaluate exact physical installation
alternatives. It retains separate electrical, installation, procurement,
settings and commissioning outcomes. See the
[E9 engineering-to-data matrix](E9_PRACTICAL_INSTALLATION.md#engineering-to-data-requirements).
