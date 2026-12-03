# Installed circuit protection, conductors and terminations

Phase 4 describes the electrical architecture. Phase 5 binds the existing product roles and logical ports. A fitter adds exact devices, wire edges and branch evidence to the regular Phase 3 topology. The opt-in `installed_circuits` witness identifies one supply route and its exact internal conductive protection edge. It does not add a second product catalog or grant installation authority to the selector.

## Fitted wiring for selected architectures

`fitted_wiring` carries exact terminal equipment, conductor runs, return links and
source protection into Phase 3 from the selection and recommendation handoff.
The handoff retains the generated edges, domains, routes and selected product
bindings. Fitted equipment uses the usual exact catalog and verification checks.
Recommendation tradeoffs still describe the selected product roles. Separate fitted
equipment participates in engineering evaluation and remains outside those totals.

An integral protection application can use `source_protection.physical_endpoints`
to identify the actual terminal for a logical bus or demand. The mapping must
use a distinct, non-supplying binding in the same domain. It cannot reuse a port
already represented elsewhere in the conductive graph. The mapping identifies
a termination, while the wire and return evidence establish the connection.
The evaluator still requires the reviewed source envelope, a complete source
inventory, insulation and withstand, exact return continuity and a fitted
termination at both ends. Discrete fitted branches continue through `installed_circuits`.

## Device and assembly roles

A product can attach a source-owned `circuit_protection` specification to its existing external overcurrent instance and conductive relationship. A holder has its own record and no interrupting capacity. A fuse frame can have a documented form, and the holder publishes a qualified pairing for the exact fuse identity, including its assembly SCCR. Physical form agreement alone leaves the pairing unresolved. Mounting, occupied pole count, rated ambient, current, voltage and short-circuit test conditions apply independently.

Each fuse or breaker application specifies its own AC or DC domain. A breaker also carries its qualified series-pole arrangement, line terminal, direction and DC polarity when specified. AC frequency and phase count must fit the application. Known old contacts used as protection block when their product authority establishes that they cannot provide that function. Missing authoritative protection specifications remain unresolved. A supplemental fuse cannot be the sole primary protector.

Fault qualification requires a credible minimum and maximum prospective current on an explicit design basis, alongside DC loop time constant or AC fault power factor as applicable. BMS current and steady state load are not fault current. Interruption, overload clearing, short-circuit total clearing, and inrush ride-through have separate evidence. The application must cover the full relevant interval at the selected voltage and conditions. Optional pre-arcing and peak let-through data remain distinguishable and neither substitutes for total clearing. Measured or source-rated intervals are checked directly without curve interpolation. Operating outside the tested range leaves a hold unless an applicable hard boundary establishes failure.

Continuous current, clearing time, and total clearing energy each have their own gate. The preferred headroom output uses the existing recommendation contract and cannot change a hard current result. Phase 3 also checks each routed operating point against the fitted design-current assertion. That assertion is checked against two-ended sizing for the enabled configuration.

## Operating envelopes and sizing

`ports[].circuit_operating_envelopes` stores source-owned continuous capability or maximum load demand for one canonical port. The row can identify the exact directed power path and mode. A DC receiver may publish `maximum_acceptance_a` independently of demand. Each row cites the source references on its own component. The engine consumes the row and any referenced path through the existing engineering-authority checks. Conditions that the consumer cannot establish hold the row for engineering use. A mode-qualified conversion also needs the matching installed power edge and functional use.

`installed_circuits[].sizing` selects exact bound ports and envelopes for the protected route. The project coverage assumption identifies the allowed configurations and their exclusivity. Loads inside one case are concurrent. The sizing result sums those demands and uses the largest complete case across the declared operating configurations. It retains source capability and demand separately for each case. An insufficient source blocks the specified case without reducing its conductor requirement. The computation keeps timed current and duration separate from continuous current. Timed duty beyond the applicable continuous protected limit stays unresolved without a rated timed coordination method.

A configuration can decrease maximum demand or source delivery only with an applicable canonical `enforced_setting` and an installed assumption confirming its selected value and enforcement in that mode. A separately permitted or proposed future setting can be evaluated as another case. For one receiving DC port with an acceptance-only rating, an independently enforced source setting bounds the configured charging current. Exceeding the receiver's acceptance then blocks the case. The cap does not guarantee delivered current.

At a DC load, power-dependent current is P divided by its minimum terminal voltage. Single-phase AC needs an applicable minimum load power factor and uses P divided by the product of terminal voltage and power factor. An applicable DC converter or inverter input may derive its bound from the same directed path's continuous output power divided by the lower qualified efficiency. The output uses its own voltage and power. A source that supplies AC needs an independent continuous current rating. An applicable AC source real-power limit is checked separately against established load watts and a conservative loss-inclusive upper bound. That bound uses apparent power at the maximum source voltage, or known load watts plus I × drop for one load when that is a tighter bound. The case reports each port, qualification, resulting current and any setting evidence. Multiple sources, an unproved reverse route, unknown backfeed and uncertain timed coincidence remain open.

## Discrete protection selection

`calculateCircuitRequirements` reports the design-current lower bound separately from the known and complete protected ceilings. The trace lists each limit with its owner and evidence basis. Wires, terminals, holder assemblies and conductive equipment contribute their own applicable ratings. An unknown applicable ceiling holds the complete upper bound. An independently known incompatible bound can still block.

`evaluateDiscreteProtection` accepts explicit canonical product options for the installed protector and optionally for its holder. Each option runs the ordinary Phase 3 evaluator with the fitted bindings and assumptions, preserving voltage, temperature, direction, mounting, interruption, clearing and ride-through checks. The result ranks suitable options by qualified continuous rating and stable identity. A selection applies to the scoped downstream branch and carries an independent zone status. The fitter must supply compatible physical bindings for a product that uses different ports or contacts.

For a synthetic 68 A lower bound and 70 A established ceiling, the supplied 60 A and 80 A options both fail. The first is below operating demand and the second exceeds the weakest protected limit. An unresolved selection can be addressed with a proven demand restriction, a suitably rated branch component or another documented protector and assembly.

The package exposes sizing and discrete selection through `@expedition/engineering-core/circuit-sizing` and `@expedition/engineering-core/discrete-protection-selection`. Discrete selection uses the backend passport evaluator and its content hashing. The browser-facing root exports only the new contract types, keeping this evaluator behind the backend module entry point.

## Installed wires and connections

This version evaluates a single exclusive protected series segment. The fitted witness covers the wire edges downstream of the protector until another fitted protector or a conversion. Source-side edges are exposed relative to that device. Additional supply routes and passive downstream devices can leave the full zone unresolved even when the selected downstream wire checks pass. The product catalog and abstract port remain valid when a wire is absent or unfinished.

Each run supplies material, area in square millimetres, one-way length, insulation and an identified return leg. Ampacity and withstand inputs cite the installed basis, including ambient, routing, bundling and terminal-temperature basis. An upstream design tool can convert gauge to area from applicable data. The solver keeps area and qualified ampacity independent. Parallel runs with unproved sharing and attachment stay unresolved.

The trace uses R = L × rho_ref × (1 + alpha × (T - T_ref)) / A for each DC leg. The return counts at its own length and temperature and includes any qualified chassis or bond resistance. AC uses an explicit impedance magnitude per metre at least as large as the computed resistance. Both calculations use the fitted witness current to calculate a conservative drop across the connected loop. The engineering checks keep drop, ampacity and fault withstand independent.

Termination checks combine the existing logical port, exact physical point and source-established polarity or the confirmed installed mapping. A terminal rating can retain any subset of published attributes, with common source references and finer `attribute_source_ref_ids` when assertions have separate provenance. Installed checks report independent outcomes for material, size, insulation, torque, working voltage, current, conductor temperature, terminal rating basis, mating and fault withstand. Missing torque, connector family or I²t leaves only its dependent proof open. A known incompatible size or polarity still blocks. The exact fitted holder can supply the load-side lug rating.

## Installed return and provisional drop

`return_links` are ordered, explicitly verified joins between the fitted return bindings. Potential identifies DC negative or positive, AC neutral or protective earth. The topology follows exact endpoints and rejects disconnections, loops and use of PE for normal neutral current. A manufacturer common-negative terminal still needs a fitted route. The current return proof can join the fitted return conductor to a chassis or bond segment. Each non-conductor link needs its own installed continuity assumption, continuous current, resistance, fault energy and duration qualifications. Shared links remain unresolved pending aggregate and fault coverage evidence.

The optional project `provisional_drop` specifies absolute volts or percent, an explicit voltage basis and an assumption ID. The absolute estimate in volts is separate from the permitted design budget. Sizing subtracts it once from the declared minimum branch source voltage before applying the receiving port's rated voltage window and conversion. No estimate is inferred when the input is absent. The fitted loop calculation takes precedence when available. A provisional estimate guides sizing and leaves installed conductor proof unresolved. The result retains the voltage basis and the fitted calculation retains each length, area, thermal basis and impedance for future charting.

## Current scope

The scoped evaluator leaves full three-phase proof, automatic source-impedance inference, coordinated parallel or bidirectional routes, purely structural chassis returns without a modeled cable attachment, mains bonding design, and upstream/downstream selectivity for later engineering work. It uses qualified ranges directly without digitizing or interpolating protection curves. Historical topology without a fitted witness follows the existing Phase 3 evaluation. Authority comes from current canonical or explicitly scoped simulation evidence through the normal consumer.

All new product specifications in the regression suite are synthetic. Real reference circuits still require individually reviewed protection assemblies, wire and termination inputs, applicable fault/clearing/inrush evidence and the existing product authority prerequisites.
