# Manufacturer ingestion and engineering evidence

The accepted baseline is `346397b51a67ea79e57a19c7c65247f9811dde74`.
The production path runs through
[`prepareProductionIngestReview`](../packages/ingestion/src/production-ingest-workflow.ts).
It acquires official sources, retains PDF and HTML extractions, qualifies
exact-source observations, reconciles comparable assertions, interprets proposals,
and assembles the candidate and review package. Native tables, publisher
structured data, and reviewed profile recovery already enter that path.

| Capability | Disposition and evidence |
| --- | --- |
| Acquisition, explicit source resolution, profile-based discovery and capture bounds | Reuse existing source acquisition and reviewed profiles. Treat a correct publisher, a successful capture, and ownership by the requested order code as three separate observations. |
| Native HTML specification tables | Extend the existing native grid reader for an explicit model and order code listed in a column header. Add a separate extractor version for the new source shape. Readers preserve source-authored spans and numeric footnotes, and retain the full table for review. |
| Qualification, reconciliation, semantic and human decisions | Reuse the current production interpreter and review-package snapshots. Native observations with unresolved context remain provisional. Correction uses the ordinary source-record editor. Conflicts, unsupported targets and schema gaps stay visible. |
| Edition comparison and omissions | Add an independent, exact-URI and content-digest coverage audit of a persisted preparation. A different digest at the same location is a changed snapshot. Only explicit source evidence can establish supersession and its model, hardware, firmware and serial-number applicability. |
| Batch creation | Correct the creation order. Reserve the ordered child IDs and exact intakes before the first child write. A retry finishes the same batch and only changes creation state. |
| Product binding, fitted design, Passport and recommendation | Reuse the engineering consumers and explicit provisional evaluation. A candidate field requires an applicable engineering consumer and its own review, promotion and verification decisions. |

## Whole-product reconciliation

Whole-product reconciliation retains and assesses manufacturer evidence for
the selected category. The [engineering-first development directive](ENGINEERING_INPUT_DEVELOPMENT.md)
governs sequencing and supersedes earlier manufacturer-driven acceptance
criteria. Reconcile the intended engineering decisions against their production
consumers and prove the generic contracts through the ordinary lifecycle
before using real publications to measure coverage. Use the
[engineering product contract audit](ENGINEERING_PRODUCT_CONTRACT_AUDIT.md)
as the starting inventory.

Use a focused product category and start with the actual proposed use, the
existing canonical records and all reasonably discoverable relevant official
publications. Inspect the text, tables, drawings, footnotes and linked
restrictions. Record access and extraction limits, mismatched models, source
editions and conditions, and the evidence for any claimed supersession. Keep the
publication bytes and private receipts in the consolidated storage.

Independently inventory the material information before measuring production
coverage. Record the raw assertion, unit, locator, applicability and
relationships for every claim. Reuse exact-scope mapping and composition.
When the contract already fits and automation leaves a gap, use the guarded
authored preview and import. Preserve descriptive and advisory observations,
different editions, contradictory statements and unknowns as source evidence.
Use consumer semantics and applicability to define generic representations.
A missing connection to an existing consumer calls for a contract or lifecycle
correction. A genuinely unimplemented engineering behavior stays visible with
its dependent use unresolved when required.

During an authorized whole-product reconciliation, replay the affected product
after related changes and compare the actual
proposal with the bound canonical snapshot. The operator comparison shows
canonical members without a corresponding candidate member or comparison so
the reviewer can preserve richer evidence and decide each amendment
explicitly. This coverage view does not supply values to promotion, change the
review snapshot or grant authority. Measure claim coverage, actual consumer
execution and remaining decisions independently of extraction or candidate
counts. Require attributable human evidence and semantic decisions, exact
product approval, separate guarded canonical write confirmation, then
content-bound engineering verification. See [human product review](HUMAN_PRODUCT_REVIEW.md).

## Engineering requirements and authority

The production consumers below establish how each proposed fact can be used.
The independent engineering validation describes the current fitted calculations,
limits and replay cases in more depth. [E10 validation](E10_INDEPENDENT_ENGINEERING_VALIDATION.md)

| Engineering scope and equipment role | Required evidence and representation | Owner, applicability and consequence |
| --- | --- | --- |
| E1–E3 physical topology and product binding. Source, converter, transfer equipment, passive switch, distribution and load | Canonical ports and terminal labels, polarity or L/N/PE, domain and direction, compatible range in V, evidence-bound internal paths, isolation, conductive relationships and installed route endpoints. The Phase 5 binder, `fittedDcOperation`, `validateInstalledReturn` and Passport use these independently. | Publisher owns offered terminals and internal paths. Project owns exact installed endpoints, supply, return and bonds. A positively contradicted path blocks the fit. Missing terminal torque, connector family or withstand holds its dependent qualification and can leave topology admissible. |
| E2–E3 and E6 battery assembly, BMS and regulated sources | Member counts and allowed combinations, nominal/operating V, continuous and time-bounded A, Wh where published, temperature, state or BMS mode, charging limits and per-member duty. `proposeDcDispatch`, installed storage assemblies and operating dispatch consume exact conditions. | Publisher owns rated behavior by exact assembly and firmware. Project owns chosen members, balancing evidence, exposure, duty and source availability. Unknown acceptance or an unestablished return holds the dependent charge or discharge. |
| E4 PV module, tracker and controller | STC Voc/Vmp (V), Isc/Imp (A), Pmax (W), temperature coefficients with quantity/sign and reference conditions, tracker/domain limits, parallel or reverse exposure, lead and connector evidence. `evaluateSolarArray` and `evaluateInstalledPvArrays` use the selected tracker and independent ambient/module temperature premises. | Module and tracker publishers own their respective ratings. Project owns series/parallel assignment, temperature case, irradiance, actual connectors and cable. A cold-voltage exceedance blocks the evaluated arrangement. Missing hot-Vmp coefficient holds the hot operating check independently. |
| E5–E6 AC inverter, charger, transfer, assist and synchronization | Separate AC inputs and outputs, DC battery pair, V RMS, Hz, W/VA, power factor, A per line and shared limits, surge duration, transfer/assist direction, bonding or switching state, selected settings and companion equipment. `evaluateInstalledAcSystem`, `fittedPowerAssistPoint` and the AC coordination and startup checks use those conditions. | Publisher owns capabilities and mode-specific values. Project owns wiring, utility and generator assumptions, startup demand and commissioning. A programming range establishes setting choices. A topology proof needs operating acceptance, simultaneous duty and bond evidence. |
| E6–E7 operating duty, heat and mission | Directional conversion efficiency or losses, idle/active W, operating V and A, continuous and transient envelopes, time and temperature basis. `solveFittedDcRadial`, installed operating bridge, mission storage and Passport keep nominal and fitted values separate. | Manufacturer owns published envelopes. Project owns scheduled load, relay state, timing, resource availability and route resistance. A missing mode, load, or loss condition can withhold energy, thermal or headroom results. |
| E8 sources, protective devices, switches, holders and conductor combinations | Prospective fault source/return topology and resistance, independent source contribution, DC A or symmetrical AC RMS A with governing V, clearing time or curve, applicable withstand and combination test. `evaluateAutomaticDcFaults`, `evaluateInstalledAcFaults`, source-protection and selectivity consumers use exact protective-device conditions and exposure. | Publishers or attributable tests own interrupting, clearing, let-through and part withstand evidence. Project or independently scoped study owns fault exposure. Normative authority owns adopted rules and jurisdiction. Switching duty and continuous current provide no interrupting credit for the fitted combination. |
| E9 installation, terminals and commissioning | Dimensions (mm), orientation, clearances and access, material and conductor/terminal limits, installation derating, torque (N·m), mounting environment, setting dependencies, applicable prescribed inspections. `evaluatePracticalInstallation`, `evaluateSettings` and installed route/inspection consumers preserve separate prerequisites. | Publisher owns installation restrictions. Project owns routing, service access, measured values, chosen settings and inspection evidence. Missing evidence holds the specific fit, thermal, termination or inspection claim. |
| E9–E10 kits, procurement and recommendation | Exact constituent order codes, quantities, supplied leads/accessories, compatible alternatives and conditions. `installationPurchasing`, `installationPreferenceFacts` and `practicalRecommendation` retain both known and unresolved rows. | Publisher owns pack composition and required accessories. Vendor owns offers. Project owns selected and already-installed parts. Preferences and advisories are distinct from engineering eligibility. |
| E1, E6 and E10 monitoring, sensing and control | Power supply ports, W by mode, separate data/control endpoints, connector/cable/pinout, protocol profile and version, supported exact peers, firmware, settings, data direction and quantities, required versus optional links and unavailable-link behavior. Installed interaction evaluation, communication interpretation and communication requirements consume exact supported relationships. | Each publisher owns its interfaces, accessory requirements and stated failure behavior. Project owns installed links, peers and required functions. Shared connector or protocol names provide no interoperability or fallback credit. Useful source observations remain reviewable where any executable relation is unsupported. |
| E10 replay and authority | Content-bound product identity, source revisions, units, complete conditions and exact assumptions. `parseDcDesign`, `parseEngineeringPassport` and current content-bound verification reconstruct installed conclusions. | Verification belongs to a separate explicit authority. Omitted facts stay unknown and a provisional comparison carries its source and installation holds. |

### Production contract alignment

Fresh `engineering-ingestion-contract.v2` preparation uses the ordinary
source acquisition, qualification, reconciliation and review package. The
replayed proposal provenance selects the composition rules. Explicit
`engineering-ingestion-contract.v1` and earlier preparations retain their published replay
identities. Each composed field has its own supporting product facts. The
candidate builder and promotion validation reconstruct the field from those
qualified source observations. The existing human approval names the complete
field, the canonical writer performs its separate explicit action, and future
installed qualification still depends on independently verified content and
the applicable installed premises.

The composition rules accept precisely named source ports, paths, contact
relationships, PV trackers and other members from existing qualification
producers. The accepted identifiers and relationships come from the publication,
including their domain and direction. A path cannot join the outlet of one
publication to the input of another. Publication comparisons that share a model
but lack common edition scope stay reviewable. A concise structural label or
proof of capture alone does not establish an executable condition. Missing
terminal ratings and physical constraints hold their dependent decisions while
independent port identities remain reviewable.

The comparison in the existing product review reads the current canonical
catalog and binds its display to a content digest. It compares ordinary fields
and qualified meanings without relying on proposal IDs. For battery discharge,
a richer retained continuous or timed rating covers an otherwise comparable
assertion only where the exact supporting publication and the modeled basis
and duration agree. PV comparison uses exact supporting editions and the
explicit reference temperature, irradiance and spectrum. Unknown or additional conditions remain visible. The
comparison never changes approval, source interpretation, or canonical content.

Same-publication source presentation normalization applies to model-owned body
axes, mass, maximum charging voltage and charge current. A typed body heading
can establish scope across different heading spellings. The proposal keeps all
original facts and locators. Charge duration uses the exact row wording and
seconds. Different durations, rating bases and editions retain separate
meaning. Conflicting comparable values remain visible for review.

A fresh capture with no publisher label may reuse publisher metadata from the
trusted local catalog. The exact manufacturer, model and order code must match
a single component with current content-bound verification. Its source-stated
evidence must cite the capture's final URI and exact SHA-256, and the matching
evidence must name one publisher. The capture records the verification snapshot,
evidence IDs and edition. This is attribution for an already-authoritative
capture. Fact ownership, all source conditions and human admission remain
independent. Previous preparation revisions retain their original attribution.
The operator reads the configured local canonical catalog once for each new
preparation. A catalog that has not been created yet provides no attribution.
The preparation records a read error for an unreadable catalog instead of
silently treating the failed read as an empty catalog.

| Requirement | Product-owned scope and units | Canonical target and consumer | Ingestion and review | Coverage and evidence |
| --- | --- | --- | --- | --- |
| Battery chemistry, nominal voltage, capacity and energy | Battery model and exact variant. V, Ah, Wh and stated chemistry | `electrical.nominal_voltage_v` and `battery` fields, battery-bank and mission inventory | Existing direct or qualified mappings. Conditional capacity is retained separately from an installed usable energy claim. | Connected for supported ordinary source grammar. Manufacturer-stated chemistry outside the reviewed vocabulary remains a mapping gap. |
| Continuous and timed battery discharge | Per port. A, s, VDC, cell °C, SOC fraction and BMS permissive state. Repeat duty has its own minimum interval. | `battery_discharge_service`, `missionBatteryLimit`, installed AC start and installed power evaluation | Exact same-publication members compose under ordinary field approval. The service cannot be admitted without its DC port. A missing optional timed member leaves complete continuous service visible. | Synthetic publisher data, guarded admission and positive/adverse mission receipts. Epoch reviewed `conditional_engineering` remains richer than repeated current assertions. |
| Battery charging, thermal behavior, series and parallel | Battery-cell versus ambient °C, recommendation versus limit A, heater/BMS prerequisite and separately owned assembly count | `battery.charge_current`, `engineering_profile.battery_operating`, `conditional_engineering.battery_bank`, installed operating and storage assembly | Exact temperature range, explicit heater prerequisite and separate bank counts compose. Combined operation requires an explicit statement. | Isolated source admission and separate verification exercise the bank permission, charge recommendation and temperature limits. The operating consumer holds BMS recovery and hard current acceptance without their independent premises. |
| Directed DC and AC ports and power paths | Exact port, explicit electrical domain and direction. VDC or VAC and isolation only when stated. | `ports`, `capabilities`, `power_paths`, Phase 5 selection and fitted DC/AC paths | Evidence-bound source rows compose the existing structures. Named endpoints and domains must agree. | Synthetic conversion and adverse mismatched-domain cases. Supply range already executes through the provisional installed adapter for applicable real equipment. |
| DC operating loss, reverse behavior and availability | Path and terminal A, V, W, efficiency basis, explicit direction, source interaction and control state | `power_paths.dc_conversion`, port operating envelopes, reverse blocking, installed DC operation and fitted loss evaluator | Complete path-owned input and output bounds, mode and fixed efficiency may compose together. Peak or typical efficiency stays separate from the path's fixed model. | MEAN WELL input-voltage derating needs source-owned curve points and a converter input-voltage applicability axis. Existing ambient thermal curves cannot execute that axis. Reverse-state and source interaction mapping remain incomplete. |
| PV module STC reference | Module-model Voc/Vmp V, Isc/Imp A and maximum W. Published cell °C, irradiance W/m² and spectrum belong to the same source reference. | `engineering_profile.pv`, `evaluateEngineeringEnvelope`, fitted PV array and mission sizing | Same-publication reference values compose individually. A literal STC abbreviation does not supply numerical conditions. A material unknown note holds its member. | Synthetic HTML structured data and independently laid-out PDF. The exact Newpowa PDF composes all five reference quantities and the typed reference basis using reviewed publication attribution. The resulting candidate supplies the provisional short-circuit current check against a separately ingested fictional tracker. |
| PV coefficients, uncertainty and terminal rating | Quantity-specific coefficient basis, cell temperature interval, tolerance, PV connector and fuse restrictions | `engineering_profile.pv.coefficients`, `uncertainty_fraction`, `preterminated_dc_cable`, installed PV operating and fault consumers | Exact same-edition coefficients with a cell temperature validity clause and quantity-specific measurement uncertainty compose against the matching reference quantity. | Varied synthetic publications exercise cold Voc and hot Vmp. An unpublished validity interval withholds Newpowa's executable coefficient. Separate validity tables, tolerance binding, and cable mating remain composition gaps. |
| PV trackers and controller | Independently named trackers and terminal membership. Absolute Voc, Isc, operating voltage and battery-relative headroom have independent evidence. | `engineering_profile.trackers`, controller capacity and installed PV proof | Exact terminal ownership and explicitly named vocabulary bind tracker measurements to the captured edition. | V3 evaluates verified source-stated operating-basis intervals. Old synthetic evaluations replay under V2. ProStar grouping and controller-wide duty remain unresolved. |
| AC installation and operating envelopes | Path-specific real W, apparent VA, RMS A/V, Hz, independent line and shared limits, timing and source applicability | `ac_equipment`, fitted AC operation and assist | Source-owned pass-through, inversion, charging and shared-input boundaries compose by exact path. Assist separately requires synchronization, export prevention and charging response. | Isolated verification exercises pass-through profile qualification. Fitted assist still requires physical terminals, measured routes, loads, source isolation and bond evidence. |
| Switching and conductive contact configuration | Exact ports/points, conductive relationships, controlled contacts and source-stated active sets | `conductive_relationships`, `switching`, installed continuity and contact path consumers | Source-stated contact and switch configuration composition uses existing topology. Explicit open position permits an empty active set. | Structured source topology support. Switching state does not supply current, interruption, clearing or withstand values. |
| Protection and coordinated fault duty | Per protective element, port and fault domain. Continuous A, prospective and interrupting A, V, s, I²t, thermal/test conditions and combinations | `circuit_protection`, `integral_source_protection`, `tested_dc_protection_combinations`, installed DC/AC fault and selectivity | A complete integral protective envelope composes only at an exact supplying port. DC requires the published maximum time constant in ms. Existing authored protection handles reviewed inputs. | Synthetic missing time constant holds the protection field. Ordinary source-to-typed clearing curves and exact tested combinations remain composition gaps. Blue Sea carry and torque evidence grants no fault credit. |
| Connections, conductors, cables and mating | Exact physical point/port, construction, material, allowable area mm², torque N·m, pin/mate and installation basis | `connection_points.termination_rating`, `physical_connection_model`, `preterminated_dc_cable`, installed circuit and route consumers | Named point and explicit torque range can be composed at that point without unrelated material or geometry defaults. Mating, cable arrangement and multi-conductor permissions need separate composition. | Partial, point/torque support. Missing conductor or mate constraints hold only related engineering checks. |
| Monitoring and exact control relationships | Supply V/A/W by mode. Logical communication/control/sensing endpoints. Peer, physical mating, protocol/version, firmware, dependency and failure policy separately scoped. | Qualified supply and `interaction_endpoints`, installed source-draft and functional interaction checks | Supply and explicit present endpoint can project independently. Endpoint presence does not grant data/control interoperability. | Real supply receipts where supported. Pairing, settings, failure behavior and required versus optional dependency remain incomplete. |
| Installation, settings, kit and procurement | Body mm/kg, orientation, clearance and heat; independently selected settings; required versus included part IDs and counts | `dimensions_mm`, `weight_kg`, `installation_requirements`, E9 placement, settings, inspection and purchasing consumers | Existing dimensions/mass mapping. Explicit required parts and choice settings compose without treating them as selected, installed, or included. | Partial composition. Complete orientation/clearance, steady and timed thermal conditions, included kit mass/contents, and settings relations need additional source mapping. |
| Installation and normative inputs | Site wiring, fault exposure, project schedules, configured modes, environment and commissioning; adopted rules and authority | Project inputs and policy artifacts, all installed qualification paths | Owner supplies independent premises. Product ingestion preserves published applicable restrictions. | Outside manufacturer scope. Installed safety remains `not_evaluated`; no change to policy activation. |

### Member-level reconciliation

Rows identify a decision that can be reviewed independently. A source-backed
candidate still requires field approval, write confirmation, and separate
content verification before it can participate in verified installed checks.
The earlier coverage column preserves the checkpoint account. The V4 column
identifies the validated step or the specific layer still holding each member.
The [current architectural closure](ENGINEERING_PRODUCT_CONTRACT_AUDIT.md#current-architectural-closure)
cross-references each historical row to the production members, authority and
execution evidence that control its present disposition.

| Requirement | Product-owned scope and units | Canonical target and consumer | Ingestion and review | Pre-V4 coverage and evidence | V4 disposition |
| --- | --- | --- | --- | --- | --- |
| Battery chemistry | Exact battery model and variant | `battery.chemistry`, storage role selection | Reviewed chemistry aliases | Ordinary mapping. Extend vocabulary only for a demonstrated source meaning. | Connected for reviewed battery vocabulary. Mapping for later exact chemistry synonyms requires agreement between the literal formula and expanded name. |
| Battery nominal voltage | Battery V under its stated reference | `electrical.nominal_voltage_v`, battery-bank binding | Requires an independently owned battery quantity | Connected. Connected-battery compatibility carries separate meaning. | Independently owned nominal voltage can project from combined nominal and system-class wording. The qualified entry retains both stated meanings and gives no fitted voltage permission. |
| Battery charge and energy capacity | Ah and Wh at source basis | `battery.nominal_capacity_ah`, `battery.nominal_energy_wh`, mission inventory | Qualified conditional capacity retains its source meaning | Connected. Usable energy still needs installed premises. | Connected for exact nominal capacity with independent battery ownership. Scope review holds any separately conditioned capacity or energy. |
| Continuous discharge rating | Supplying DC port A, voltage, temperature, SOC and BMS state | `battery_discharge_service`, `missionBatteryLimit` | Complete applicable continuous service composes independently | Demonstrated from fictional publication through verified mission check. | Connected and independently executed in the verified mission consumer. |
| Timed discharge and repeat duty | Supplying port A, elapsed and minimum interval s | Timed battery discharge service, mission and installed start | Explicit duration and repeat interval required | Demonstrated. Missing repeat evidence withholds that timed member. | Connected and independently executed for published repeat duty. Publication evidence holds missing repeat intervals. |
| Battery charge target and float | Battery V, setpoint or range and charge stage | `battery.charging_voltage_range_v` and float range, charging workflow | Qualified source ratings preserve basis and stage separately | Mapping present. Automatic installed charge-target selection remains unresolved. | Mapping and admission remain for explicitly scoped bulk, absorption and float properties, including an explicit disabled setting. |
| Recommended charge current | Battery A with retained applicability | `battery.charge_current.recommended_a` and the conditional bank rule | Recognizes the ordinary recommendation wording independently of continuous or protection limits | Isolated admission and verification exercise `evaluateCanonicalBatteryChargeAcceptance` for an independently defined 35 A scenario against a 40 A recommendation. Hard acceptance remains unresolved without its own limits and fitted state. | The retained numeric recommendation and charge-rate basis project as one descriptive qualified assertion. Direct battery acceptance needs an independently applicable reviewed hard-current rating and fitted operating inputs. |
| Charge current limit and protection | Battery A and duration for any timed member | `battery.charge_current`, `canonical-battery-charge` | Repeated supported current/duration statements aggregate; recommended, continuous and protection meanings remain distinct | Nominal proposal and review demonstrated. Automatic executable charge acceptance remains open. | Closed for a battery-owned maximum continuous current and routed charge using separately verified content. Mapping remains for separately scoped BMS protection claims. |
| Cell and ambient charging temperature | Explicit source measurement point, °C and heater prerequisite | `engineering_profile.battery_operating.charge_range`, installed operating bridge V3 | Same-edition evidence binds the sensor, limits, operation and heater qualifier. Current verification and exact profile lineage are required. | Isolated canonical admission and separate verification exercise the inclusive endpoint, an exceedance, wrong sensor location, unknown heater state and absent authority. | Connected and executed for explicit measurement point and heater premise. Mapping remains for paired Celsius and Fahrenheit intervals in the same independently scoped row. |
| BMS trip and recovery, heater | Operation, sensor basis, °C, low-temperature trip, recovery and heater prerequisite | `engineering_profile.battery_operating.bms_cutoffs` and installed operating diagnostics | An explicit trip and later recovery at the same sensor compose independently of the allowed operating temperature. | Trip and recovery evidence is admitted in isolation. The existing consumer cannot establish state transitions, delays, heater activation or recovery from these static values. | Engineering gap for executable recovery, heater activation, hysteresis and timing. Static thresholds remain separately reviewable. |
| Series and parallel assembly permissions | Exact same-model branch and member counts with express combined-operation permission or prohibition | `conditional_engineering.battery_bank`, installed storage assembly and charge | Separate source rows compose with exact publication and part identity. An omitted combined-operation claim remains unknown. | Verified fixtures execute matched parallel permission, an explicit combined prohibition and an unresolved installation without member evidence. | Connected and executed for separate and combined permissions, with independent fitted bank member evidence. |
| DC conversion input and output | Exact directional ports, V, A and W per side | `power_paths.dc_conversion`, fitted DC operation | Complete same-edition fixed conversion binds independently owned sides and retains ordinary current-limit and power-limit language. | An isolated verified source exercises source qualification and input-voltage rejection. Independent port and fitted charge-regulation premises still govern dispatch. | Connected for declared path and bounded DC operating ranges. Reading-specific notes continue to hold executable use of the retained MEAN WELL range. |
| DC conversion efficiency and mode | Direction, mode and fixed-basis efficiency fraction | Conversion-path model and radial loss | Requires explicit applicability across the published operating range for fixed efficiency. Typical and peak retain their distinct roles. | An isolated verified source feeds the existing directional DC consumer. Variable efficiency curves remain unavailable in this production mapping. | Connected for complete fixed-rating paths. A typical or peak measurement remains a qualified observation pending evidence applicable to duty. |
| DC conversion input voltage derating | Available output W as a function of input V across published region | Fitted DC operating path and radial solver | Exact retained MEAN WELL note and axis are kept as evidence | Engineering representation gap. Existing ambient-temperature curves have a different independent variable. | Engineering gap. Add an input-voltage-indexed available output envelope and explicit interaction with thermal conditions in a separate milestone. |
| Reverse and off-state conduction | Exact supplying port, state and bounded reverse voltage | `ports[].reverse_input_blocking`, installed reverse isolation | An explicit all-state non-sinking voltage bound composes on the exact DC supply port. An off-state-only claim stays unresolved because this member has no state selector. | Isolated source composition and condition rejection demonstrated. Installed consumer receipt and state-selective source interaction remain open. | Composition and fitted execution remain for source-stated mode-specific availability. Constant reverse blocking and directed power paths have bounded composition. |
| PV open-circuit voltage and MPP voltage | Model Voc and Vmp at explicit reference temperature, irradiance and spectrum | PV reference and `evaluateEngineeringEnvelope` | Exact reference quantities are independently composed | Newpowa and fictional sources demonstrated. | Connected through exact module reference composition, cold/hot PV evaluation and provisional real Newpowa reference use. |
| PV short-circuit and MPP current | Model Isc and Imp A at the same declared reference | PV reference, current envelope and installed PV | Source retains separate current quantities | Newpowa Isc contributes to positive and adverse provisional checks. | Connected through STC composition and the provisional fitted short-circuit check. Installed source configuration remains independent. |
| PV rated power and reference basis | Pmax W, cell °C, W/m² and AM1.5G | PV reference and mission inventory | A literal STC label alone supplies no reference numbers | Five PV metrics and full basis compose from the exact Newpowa PDF. | Connected for complete source-owned reference tuples. Exact numeric reference conditions require an applicable publication. |
| PV voltage coefficient and uncertainty | Quantity, signed coefficient per K, cell domain and fractional uncertainty | `pv.coefficients` and `pv.uncertainty_fraction`, voltage endpoints | Compose same-edition values per named reference quantity | Varied fictional formulations and isolated verification exercise voltage endpoints. Separate-domain tables and missing publisher validity intervals still withhold the affected coefficient. | Composition remains for validity or uncertainty tables separate from the coefficient row. Newpowa publication evidence does not establish a valid interval. |
| PV current and power coefficients | Isc, Imp or Pmax-specific signed coefficient and validity | PV engineering profile, installed sensitivity | Quantity-compatible typed composition | Source evidence can compose. Consumer execution coverage and installed premises for these quantities remain open. | Publication evidence holds Newpowa operating use. Existing typed composition requires a matching coefficient quantity and complete validity interval. |
| PV tracker input assignment | Named tracker and exact terminal membership | `engineering_profile.trackers[].terminal_ids`, installed input grouping | Exact map composes, repeated contradictory membership holds | Demonstrated for fictional tracker. ProStar grouping remains unresolved. | Publication evidence holds unnamed tracker grouping. A controller-wide rating carries no terminal assignment. |
| PV tracker maximum absolute and short-circuit limits | Named tracker independent V and A limits | Tracker absolute and current checks | Separate absolute and operating limits retain independent evidence | Provisional cold voltage and Isc checks demonstrated. | Connected when the manufacturer names each tracker and its limits. Distinct ProStar controller-wide and manual limits remain descriptive. |
| PV operating range and startup | Tracker V interval with named Voc or Vmp basis, start, run and restart V above battery | Engineering envelope V3 and installed PV consumers | Exact captured row, model or SKU, tracker and both interval endpoints must replay under a current canonical verification event. | Isolated positive and adverse operating-maximum proofs, missing coefficient domain and stale or mismatched authority are exercised. V2 historical envelope evidence is replayed separately. | Connected and separately verified in the source-backed PV envelope. Missing reference basis still holds exact receipt eligibility. |
| PV reverse limits, fuse and module system voltage | Exact module V, reverse A or A²s, series-fuse A and installation count limits | PV profile and installed array/protection | Exact same-publication PV ownership gates physical module limits. Each member retains its own evidence. | Isolated admission and verification exercise positive and adverse module system-voltage checks. Other limits still need independently complete fault and installation receipts. | Composition and full fitted execution remain for separately published physical, fuse and fault limits. |
| AC V RMS, Hz, W, VA and RMS A | Each named input or output and scoped phase arrangement | `ac_equipment`, installed AC system | Complete single-phase continuous output supports separate expressed quantities | Structured positive projection. Per-line and shared evidence remain open. | Mapping preserves local Samlex VA and current observations. Partial extraction holds complete AC scope and cross-page terms. |
| AC timed and startup service | W, VA or A, time s and repeat or recovery conditions | Installed AC startup, load continuity and AC operating proof | Nominal or peak-only observation grants no startup credit | Automatic timed and conditional composition remains open. | Composition and fitted transient execution remain for independently published time, repeat, loads and receiving limits. |
| AC transfer and permitted sources | Exact input/output relationship, pass-through RMS A, VA and W, acceptable VAC and Hz | `power_paths`, `ac_equipment.passthrough`, fitted AC transfer | Exact same-edition path and operating ratings compose independently of inverter and charger capacities. | Isolated source-to-verification exercise reaches production profile qualification. A different path leaves the pass-through member unresolved. | Fitted steady transfer runs through the named bypass with separately wired line and neutral. Direction-specific transition timing and alternate source isolation still need their own demonstration. |
| AC charging, assistance and synchronization | Exact DC/AC paths, shared service, named source state and mode, synchronized injection and operating response | `ac_equipment.charging`, `power_assist`, charger load budget and fitted assist | Compose exact in-phase injection, export prevention and charging response when published. Require matching inversion, charging, bypass and shared bounds. | Fitted assist requires additional installed terminals, measured routes, load and source premises. Actual publisher claims with unresolved synchronization or control scope remain held. | Verified fictional publications exercise fitted bypass and charging, synchronized assistance with charge curtailed, recovery with charge restored and a missing-neutral hold. The receipt uses independently authored equipment, wiring and measurement inputs. |
| AC neutral, PE and bonding | Physical terminal, bond or relay state by installed mode | Return topology, AC source coordination, bonding eligibility | No switch or pass-through assumption from a generic transfer label | Source-state relation composition remains open. | V4 composes exact line, neutral and independent PE declarations and states. The fitted AC power receipt exercises the neutral return. Full PE continuity and neutral-to-PE bond proof across modes remain open. |
| Contact and selector operation | Named terminals and explicit state-specific active sets | `conductive_relationships` and `switching`, continuity checks | Explicit open and closed states compose | Structured projection demonstrated. Connection resistance and carry current require their own evidence. | Closed for fitted continuity in named service and isolation states. Composition remains for independently specified carry applicability. Blue Sea candidate carry is descriptive. |
| Protective continuous, interruption and time constant | Named supplying port, domain, A, V and applicable DC ms | `integral_source_protection`, fault duty | Complete port-owned envelope supported | Missing DC time constant holds projection. Other device types need additional composition. | Connected for an exact integral supplying port. AC and other protective device admission remain separate ordinary composition tasks. |
| Protection clearing and let-through | Prospective A versus s or I²t, voltage and dynamics, thermal and interpolation scope | `circuit_protection`, fitted fault and selectivity | Explicit DC fuse curves compose against the exact external protection and independent interruption envelope. Invalid or missing curve premises preserve the complete base application. | Fictional publication exercises the existing time-current bounds with guarded admission. AC and breaker curves, I²t and peak let-through remain open. | Verified ordinary fuse publications exercise the scope-bound curve comparison. The installed DC selectivity consumer currently requires the exact breaker pole, direction and application witness. A fitted fuse curve needs an explicitly applicable fuse arrangement contract. Composition remains for breaker and AC source formats and independent let-through quantities. |
| Tested device, holder and conductor combinations | Exact constituents, contacts and holders with bounded test exposure, plus independently fitted circuit arrangement | `tested_dc_protection_combinations`, coordinated fault qualification | A V2 publication supplies constituent identity, its own arrangement and tested electrical ranges. The project supplies a reviewed association bound to both independently reconstructed studies and the exact V2 publication. | V1 required the fitted digest on the combination and keeps that historical interpretation. | The isolated Quarry publication admits and verifies the V2 combination. The installed DC test separately exercises a satisfied association, absent project evidence, an incomplete condition review and a conflicting commitment. The entire independently authored combination-to-fitted lifecycle remains open. |
| Physical connection identity and torque | Product connection point and range in N·m | `connection_points`, practical termination checks | Exact point and torque range can compose | Structured projection present. Fitted consumer demonstration remains open. | Verified termination construction and torque exercise a measured fitted route, an incompatible terminal and over-torque, and withheld torque where the project value is missing. Commissioning remains separately owned. |
| Conductor material, gauges and allowed multiplicity | Connection point, material, area mm² and wire count | `connection_points[].termination_rating`, physical connection model and installed termination checks | Exact permitted material, insulation and metric area can compose independently of torque | Synthetic source-to-canonical projection exercised. Gauge and paired-conductor permissions remain open. | Connected for explicit material and metric area. Composition remains for assembly-specific conductor multiplicity and terminal construction. |
| Mating and preterminated cable | Exact connector interface and mate, polarity, part and lead length, area, material and insulation | `connection_points[].dc_mating`, `preterminated_dc_cable`, PV cable fit | Same-publication matching connector and physical-point claims compose, including a field end only when declared | Fictional source admission exercises reciprocal mating, incompatible polarity, unknown mate and changed installed cable area in the production consumer. Voltage, current and temperature duty remain separate. | Connected for explicit mating and lead geometry. Publication and independent fitted premises hold unresolved operating and fault applicability. |
| Monitor supply and consumption | Supply V by domain and W or A per exact operating mode | Qualified input assertion, installed source-draft and operational load footprint | Exact RM-1 table row maps the 8 V floor with a one-sided comparison. Other supplies can independently project both bounded endpoints where source-owned. | RM-1 gives no electrical domain, upper endpoint or installed power-feed proof in this row. Ekrano and Cerbo range receipts retain separate operating evidence. | Connected and executed for real supply. Ekrano display-conditioned values already project. Installed energy requires a separate whole-device state, explicit domain and exact schedule. |
| Communications and control endpoints | Product-local identity, data/control/sensing and role | `interaction_endpoints`, installed functional interaction | Independently known endpoint can compose | Structured projection present. Cross-device compatibility requires more evidence. | Connected for explicitly named endpoints. Mapping remains for exact document rows specifying socket inventory separately from logical capability. |
| Communications peers, protocol and firmware | Named accessory model, manufacturer, part number, hardware revision and protocol where stated | `engineering_profile.assembly` and the operating-envelope dependency checks | Same-publication exact peer, count and operating mode compose. Protocol and revision are preserved separately. | Isolated workflow exercises exact, wrong-model, wrong-protocol and absent accessory behavior. Firmware negotiation and installed information/control applicability require the separate relationship inputs. | Exact fictional endpoints and separately reviewed publisher statements exercise an installed information requirement in connected and disconnected states. Firmware negotiation and multi-peer control still need independent execution evidence. |
| Control dependency and failure behavior | Exact supported function, named mode, required or optional accessory, absent or failed link state | Assembly dependency check and installed functional and communication requirements | Required and optional modes compose from explicit publisher wording. Endpoint or protocol presence grants no fallback. | Missing mandatory accessory is unresolved. A failed-link transition and the resulting control availability still require an owned mode and state relationship. | Engineering gap for executable failed-link transitions. Static required/optional dependency is exercised. |
| Installation body dimensions and mass | Product body frame mm and kg with explicit scope | `dimensions_mm` and `weight_kg`, practical installation | Repeated assertions aggregate and known mass matches ordinary canonical meaning | Epoch body axes and mass reconcile at claim level. A partial pair provides no full installed volume. | Connected for published body geometry and mass. Samlex dual-unit partial mass and MEAN WELL body/mounting basis still need explicit reconciliation. |
| Installation orientation, clearance and access | Equipment frame, permitted surface and clearance by face in mm | `installation_requirements.mounting`, practical placement and commissioning | Exact body-axis order, allowed surface and clearance faces compose. An empty list requires an explicit no-clearance clause. | Isolated review and verification exercise composition and withholding for incomplete or conflicting scope. Real fitted placement and access retain project-owned premises. | Closed for bounded fitted orientation and clearance examples. Project access and mounting evidence remain separately owned. |
| Installation cooling and thermal behavior | Operating and storage ambient °C, allowed airflow and enclosure, maximum loss W per mode | `installation_requirements.thermal`, practical installation and fitted mission | A complete published environment composes. Incomplete allowances leave independent required parts reviewable | Positive and incomplete source composition demonstrated. Timed thermal and ambient output-limit composition and an installed thermal receipt remain open. | Connected for publication of a complete ambient and cooling envelope. Fitted thermal execution and timed composition remain. |
| Required accessories and settings | Exact product identity, count, selected mode and setting range | `installation_requirements`, settings and purchasing | Published dependencies and choices can compose in bounded cases | Structured projection present. Cross-setting conditions remain open. | Closed for exact required-part identity and fitted inclusion. Composition remains for executable cross-setting requirements. |
| Included kit contents | Exact part code and positive count, included versus optional, included mass semantics | `installation_requirements.kit`, purchasing and recommendation | Exact included count and published assembly-mass accounting compose. A catalog component link requires exact manufacturer, model and order code. | Isolated source admission and verification exercise kit composition. Conflicting constituent quantities preserve independently supported mounting restrictions. | Closed for qualified kit contents and fitted used/unused allocation in the purchasing consumer. |
| Project and jurisdictional premises | Wiring, chosen states, thermal exposure, actual inspection and adopted code | All installed engineering evaluations | Owned by project or governing authority | Outside manufacturer ingestion. | External ownership. Project supplies actual premises and governing authority supplies any policy activation. |

The portable inspection script reads the retained PR #85 replay manifest and
the accepted PR #86 V2 envelope receipts. It uses the existing capture adapter
with exact retained bytes and writes three inspection files to a new run
directory under the consolidated project's `review-archive/runs` sibling.
Fictional admission and verification run in dedicated temporary directories
inside that run. The script removes those directories after recording the
approval, verification event and executed checks. The durable jobs, retained
captures and canonical catalog are read only.

In V3 the PV operating basis and battery temperature range retain an explicit
evidence marker. Their consumers require a current verification event and
reconstruct the exact publication source, locator, model or SKU, conditions and
quantity before using that member. V2 PV envelope receipts and prior installed
operating receipts keep their original interpretation. The installed and
portable proof paths perform canonical verification. Browser diagnostics hold
this source-dependent decision. A published BMS
threshold stays separate from the chemistry, allowed operating range, heater
state and recovery behavior. Installation safety remains `not_evaluated`.

The MEAN WELL output table identifies DC voltage, rated current and rated
power within its exact model column. The verified canonical model and exact
publication bytes support publisher attribution even though the old catalog
record has no separate part number. The new preparation preserves the
reference measurement conditions and distinguishes ripple, tolerance and peak
notes. The retained low-input derating note and chart axes describe a separate
available-power question. Curve coordinates and their applicable thermal
and input-voltage conditions require independent evidence and a representation
that the existing ambient-temperature consumer cannot supply.

### Production consumer authority audit

| Scope | Entry points inspected | Authority and remaining restriction |
| --- | --- | --- |
| E1–E2 provisional and installed source evidence | `installed-source-draft-bridge.ts`, `installed-system-context.ts`, `evaluation-authority.ts` | Source draft execution stays provisional. The fitted Passport binds exact component snapshots and checks canonical verification. Independent project assumptions still own paths and selections. |
| E3–E5 topology, storage and conversion | `installed-power-evaluation.ts`, `installed-storage-assembly.ts`, `canonical-battery-charge.ts`, `directional-dc-conversion.ts` | Contacts require the selected state and actual relationship. Conditional charging also requires applicable units, sharing, voltage and operating evidence. Independent values are useful before a complete conversion or storage envelope is available. |
| E6–E7 PV, operating and AC | `engineering-envelope.ts`, `engineering-envelope-v1.ts`, `installed-pv-circuit.ts`, `installed-operating-bridge.ts`, `ac-design-fitting.ts`, `ac-fitted-operation.ts`, `installed-ac-system.ts` | Historical V2 PV preserves its synthetic witness interpretation. V3 checks a current reviewed publication. The older installed-operating helper recognizes reviewed human interpretation alongside historical synthetic evidence for temperature, separate count checks and instrumentation. The native range checks reconstruct qualified source evidence directly. AC eligibility requires a current record with referenced source lineage plus actual conductor and source premises. Neutral, PE and bond states are evaluated against exact installed modes. |
| E8 faults, protection and coordination | `installed-circuit.ts`, `installed-ac-faults.ts`, `tested-dc-protection-combination.ts` | Fitted exposure, selected protective contact and a valid published interruption domain are separate gates. V2 verifies the independently reviewed project association to the exact source publication. V1 preserves the historical digest comparison. |
| E9 installation and purchasing | `practical-installation.ts`, `installation-placement.ts`, `installation-connections.ts`, `installation-purchasing.ts` | Dimensions and product constraints are read through current authority. Geometry, measured terminals, allocations and commissioning stay project owned. V4 can compose an exact required part from an explicit manufacturer, model and order code, separately from kit contents. |
| E10 functional and replay | `installed-interaction-evaluation.ts`, `installed-communication-requirements.ts`, `engineering-passport.ts` | A physical or logical endpoint is only one input. Exact reviewed relationships, selected endpoints and project topology still own installed interoperability. Portable replay independently recomputes a receipt and checks the referenced catalog contents. |

The tested DC combination path computes a digest from two satisfied coordination
studies and checks the contacts, exact devices and holders, arrangement, fault
envelope, thermal window, clearing and let-through. A V2 publisher test identifies
the tested conditions and the electrical envelope it owns. The installed design
supplies a separately recorded project evaluation of each condition and a
commitment to that assessment, the verified publication and the reconstructed
studies. The historical V1 schema and digest comparison remain available.

### V4 retained publication decisions

| Retained product | Independent meaning and remaining hold |
| --- | --- |
| Blue Sea 6006 | Current reviewed lineage names the publisher of the exact pinned manual for the exact order code. The 300 A continuous, 500 A for five minutes and 900 A for thirty seconds entries carry the printed cable size and reduction note. The terminal detail and torque remain linked source evidence pending named-contact association. The local ratings carry no interruption, withstand or smaller-cable curve. |
| Samlex EVO-2212 | The 2,200 VA, 18 A output, 15 A AC input, 266 A DC input, 90% peak efficiency and 40 A relay capacity can project with the partial-PDF hold exposed. The source prints 27 kg and 59 lb at compatible precisions. Direction-specific timing and charger settings remain separate retained facts. Local grid rows carry unassigned page text and the unresolved cross-page scope. These entries supply no fitted transfer or inverter rating. |
| MEAN WELL DDR-120B-12 | The 16.8–33.6 VDC input range, 9–14 V adjustment range and 89% typical efficiency are local qualified observations. The source-note hold remains. The lockout poles, dimensional body scope, and peak duty need independent interpretation. Input-voltage derating still requires an engineering contract. |
| Epoch B24100A-C | The explicit battery-cell 0–55 °C range after heating can compose when the printed Fahrenheit interval agrees. The broader charge-temperature row retains its unresolved measurement point. The 50 A guidance and 150 A timed observation convey separate meanings, with no real continuous hard ceiling inferred. |
| Newpowa NPA200S-12J | Five STC quantities continue to compose. Coefficient identities are retained separately. The retained rows do not establish the validity interval or authorize a Vmp coefficient, a connector mate or the fitted PV fault envelope. |
| Morningstar ProStar MPPT | The product and retained manual claims distinguish controller-wide PV limits and battery-side current. Ownership of per-tracker inputs and applicability of the manual summary remain unresolved. A battery class or chemistry claim on the controller applies to connected storage. |
| Morningstar RM-1 | The owned 8 V floor remains separately qualified. The 6–15 mA row lacks an applicable supply point and operating-state scope. An actual remote link and its control behavior require separate evidence. |
| Victron Ekrano GX | Supply and all six exact voltage/display consumption points are independent proposals. A display state leaves the device operating state and executable schedule unresolved. Port presence and isolation syntax leave protocol, mate and peer behavior as separate claims. |
| Victron Cerbo GX MK2 | Exact MK2 supply still executes provisionally. Merged model-axis layout and section transitions hold other rows. The earlier retained edition provides zero exact qualified observations in this replay. |
| BLUETTI RV5 | The retained HTML does not qualify an exact independent hub claim. The US manual transport limit left no comparable hub PDF capture. No replacement publication or kit inference changes that denominator. |

## Representative source reconciliation

- **Samlex EVO-2212.** The retained source-grounded specification binds the
  November 2021 specification and the `11025-EVO-2212-3012-2224-4024-0326`
  manual for firmware Rev0.82, with separate content digests and a separate
  product-page capture. Retain the distinct grid, generator, load and battery
  interfaces, inverter rating conditions, charging settings and transfer
  observations. A charger setting range and a transfer rating do not establish
  an installed charging/transfer plan. [Publisher product page](https://samlexamerica.com/products/2200-watt-pure-sine-inverter-charger-evo-2212/)
- **Newpowa NPA200S-12J.** The retained exact product page and datasheet have
  separate content identities and unknown numbered editions. Five STC
  observations are tied to module temperature, irradiance and spectrum.
  The current exact product page publishes a Voc coefficient. Preserve that
  observation with its publication and review applicability before using it.
  A Pmax coefficient supplies no Vmp coefficient. The retained drawing shows
  two outgoing leads while their polarity and connector family remain
  unresolved in that drawing. The bifacial `NPA200S-12J-Bi` page is a different
  variant even where figures coincide.
  [Exact model](https://www.newpowa.com/new-200w-12v-monocrystalline-solar-panel/) ·
  [Bifacial variant](https://www.newpowa.com/new-200w-12v-mono-bifacial-solar-panel/)
- **System C.** The retained MEAN WELL `DDR-120B-12` has a printed
  2026-09-10 specification edition and a separate 2026.01.12 installation
  manual. TB1 and TB2 are separate input/output domains with separate returns.
  Published current and power depend on input and environment. The project
  still needs exact battery-to-TB1 and TB2-to-load wiring, fault source
  contributions on both sides, and protection evidence for the relevant duty.
  Epoch `B24100A-C` has its own exact evidence. `B24100B` is retained as context
  with different model ownership. Blue Sea 6006 has exact terminal and switch
  duties. The 6006 cannot furnish a clearing or interruption result for a
  proposed protection combination on the basis of its switch ratings.
  [MEAN WELL DDR manual](https://www.meanwell.com/Upload/PDF/DDR-120%2C240%2C480_EN.pdf) ·
  [6006 evidence](reviews/blue-sea-m-series-6006-evidence.md)
- **Victron GX.** Historical Ekrano jobs were read in place. The current Ekrano
  manual has distinct power, display-mode consumption, VE.Bus, isolated and
  non-isolated VE.Can, sensing and relay observations. Separate powered,
  firmware-compatible links and unavailable-link behavior require independent
  evidence. The Cerbo MK2 audit pins `BPP900450110` and keeps `BPP900450100`
  and MK3 `BPP900451130` distinct. In the current MK2/MK3 table, the
  manufacturer uses merged header columns. A later VE.Direct row has a data
  span that crosses part of a named header. Full-width headings also introduce
  accessory sections. The new reader stops at the first such heading, keeps
  the original rows available and yields supply and mounting observations for
  human review. It grants no communication or installed eligibility.
  [Ekrano specification](https://www.victronenergy.com/media/pg/Ekrano_GX/en/technical-specifications.html) ·
  [Cerbo specification](https://www.victronenergy.com/media/pg/Cerbo_GX/en/technical-specifications.html)
- **BLUETTI RV5.** The US Power Hub manual is v1.0. It distinguishes the hub
  from the B4810 battery, Epad controller, Epanel distribution equipment and
  optional accessories. Kit composition, PV and DC topology, per-input modes,
  combination limits, control prerequisites and behavior without a linked
  device need distinct evidence. The local PDF attempt reached the existing
  32,000,000-byte transport cap. The extracted product page represents the
  system and kit context and produced no owned hub facts. Publication revision
  and selected configuration remain explicit prerequisites for a new draft.
  [US manual](https://s4.bluettipower.com/bluetti/purchasePageBiz/2025/09/RV5%C2%A0User%20Manual%20US%20EN-1759160161231-e9c8.pdf) ·
  [Official system page](https://www.bluettipower.com/products/rvsolar-rv-solar-system)

The two pending E1 drafts were checked against their archived byte commitments.
The EVO-2212 draft retains seven observations for output frequency, neutral
bonding, AC input and charger duty, bypass duty, and the factory current
setting. The Newpowa draft retains the exact model's −0.36 %/K Voc coefficient
from the pinned datasheet. Both projected through the existing unverified
authoring adapter. The v1 source-draft consumer held the requested AC passthrough
and PV coefficient comparisons unresolved. Applicability must be carried into the
supported fitted AC or PV consumer before either draft can support an installed
claim. The independent E1 drafts and the earlier corpus publications retain
separate identities.

| Selected captured publication | SHA-256 |
| --- | --- |
| Samlex Rev0.82 manual referenced by the E1 draft | `23df0d2727e9f35278efcb9ffbc0e9f60e6d2169c3698a2bfe3fab08d15bd95d` |
| Newpowa exact-model datasheet referenced by the E1 draft | `8b864f2734eaf346ed4bf337f5994d1ef63aa51313ba8804a98992c72d3e04b7` |
| MEAN WELL 2026-09-10 specification referenced by the converter draft | `0d9b59264c0c5cbae8101d60b858e9169814921c71c067b450c312b670180327` |
| Epoch exact B24100A-C page and B24100B context manual | `6d1a190082916816ca92c6e748711a34c2242a950883c5b3fb0a2c83cb7bc9f3` and `f0957f0daaf41d319c7ffb3e4f34dc92a841a9a7429c08022a509d6c0755dc3d` |
| Blue Sea 6006 instruction PDF | `1618923f816efde20d21492fc4b756e113831098cbcb18abea7329b3e71b1f83` |
| Ekrano current English specification HTML | `0c92150571262fb8d5c2580f3ce4b930483cacd101f682c7af3296c84872fa2f` |
| Cerbo MK2/MK3 current English specification HTML | `9d7cf6748765ba8a994d80db9ea86e74b5a9df432d79decd62d1da35898f2942` |
| RV5 US system product HTML | `7ad2f9579bdb2fa8ffe0e915419223962352e496fa707bcbba38032563354161` |

## Measured pilot

Elapsed times include one local job creation and preparation. They describe the
pilot HTTP conditions and should not be extrapolated to a catalog-wide rate.
The targeted replays reuse publisher bytes from the saved seed, with linked
candidate captures disabled. Extraction counts include supplemental native
artifacts. Proposal counts count interpretations, which can exceed fact counts.

| Sample | Acquisition | Extraction | Ownership and mapping |
| --- | --- | --- | --- |
| Ekrano current manual | 18 captures in 5.93 s | 18 extracted artifacts | 36 qualified observations. Seven mapped and projected proposals, 32 unsupported and one unresolved. |
| Ekrano exact specification replay | One seed, 0.24 s | One extracted artifact | 30 qualified observations. Seven projected proposals. The audit examples for DC supply and VE.Bus were extracted and exact-owned. The supply proposal remained unresolved and the VE.Bus observation was unsupported. |
| Cerbo MK2 initial manual | 18 captures in 4.87 s | 18 extracted artifacts | Zero exact-owned observations. This baseline demonstrated the model-axis gap. |
| Cerbo MK2 exact specification replay | One seed, 0.11 s | Ordinary extraction plus one native review artifact | Two exact order-code observations and two unresolved proposals. VE.Bus text was extracted and ownership remained unresolved. |
| RV5 US manual | One failed request in 0.26 s | Zero | Transport byte limit. |
| RV5 system HTML | One authoritative capture in 3.27 s, insufficient associated sources | One extracted artifact, 75 retained blocks | Zero qualified observations and zero candidate projections. |
| Retained Blue Sea 6006 instruction replay | One authoritative seed, 0.53 s | One extracted PDF artifact, 139 blocks, untagged-table diagnostic | Six exact 6006 observations and zero projections. |
| Retained Epoch B24100A-C HTML replay | One authoritative seed | Two extracted artifacts, 131 and 60 blocks | 61 qualified observations and 17 projections. The aggregate acquisition separately records blocked candidate discovery under the bounded replay. |
| Retained B24100B PDF tested against B24100A-C | One authoritative seed, 0.42 s | One extracted PDF artifact, 831 blocks, untagged-table diagnostic | Zero qualified observations and zero projections for B24100A-C. |

Provisional exact-source projection of the retained Samlex, Newpowa and
MEAN WELL specifications used the existing installed source-draft consumer.
The EVO-2212 inverter input check returned `ELIGIBLE` at the declared 12 V
and `BLOCKED` at 24 V. Its transfer capacity and charging setting remained
observable without an executable comparison in that bridge. For the
DDR-120B-12, the 120 W claim compared `ELIGIBLE` at 25.6 V input, 25 °C,
vertical mounting and 1,000 m. Removing ambient evidence held it
`UNRESOLVED`, and requiring a 24 V output returned `BLOCKED`. The Newpowa
single-quantity cold-Voc diagnostic remained unresolved. Array qualification
requires the PV-array consumer with an exact proposed tracker and environmental
premises. Every provisional Passport replay reproduced its digest. A generator
start requirement without an exact reviewed control relationship returned
`unknown` with `no_matching_control_availability`. The complete reference
systems still require installed topology and exact product authority.

## Operator audit and batch recovery

Author an independent expected-fact inventory from the publisher edition.
Pin the capture URI and SHA-256. For each observation include its source label,
printed value, exact model or order code, an assertion excerpt, optional source
coordinates and independently inspected material context. Attach a named
consumer and its schema target where supported. Use the read-only command on
one explicitly selected job.

```powershell
node scripts/audit-production-ingest-coverage.mjs <absolute-job-root> <job-id> <absolute-inventory-json>
```

The inventory shape is
[`ExpectedProductionFact`](../packages/ingestion/src/production-coverage.ts).
Report counts at capture, extraction, qualification, applicability,
interpretation and projection. A zero denominator needs an explicit scope
description. A changed source digest, extracted passage with no qualified
fact, wrong variant, and a fact lacking a material qualifier each produce
distinct evidence. The report pins the review snapshot and records possible
candidate targets. Obtain an actual engineering-consumer result separately
using its supported, explicitly provisional entry point. Grouped review can
route omissions to the same human queue while each decision stays bound to its
own product and evidence.

The batch store retains a checksummed, immutable creation plan before writing
children. A completed batch publishes the existing batch envelope and ordered
membership. The plan remains as a receipt and is excluded from pending lists
after publication. Both the plan and new batch-owned records use a flushed
same-directory temporary file and atomic no-replace publication. The batch
filesystem must support hard links. This prevents readers seeing partial
checksums and prevents concurrent retries replacing an established job record.
Each child binds the exact reservation and original intake, even if a later
source resolution changes its URL. Existing batches continue using their
existing envelopes. Pending batches appear in GET requests without running
work. An explicit **Finish creating jobs** action resumes the stored plan.
Preparation is a separate action, and the existing child CAS and individual
review/finalization controls remain responsible for later writes.

To scale this pilot, add rights-safe fixtures for independently checked source
structures, then audit targeted cohorts by model and publication against the
matrix. Publish capture, extraction, context, projection and evaluated-consumer
denominators beside time, unresolved outcomes and human review workload.
Prioritize owner review of exact reference-system evidence and compact applicable
manufacturer publications for capture holds. Keep variant collisions and
unproven protection or control dependencies visible through qualification.

## Completion cohort

The [independent fact inventory](manufacturer-coverage-inventory.json) covers
selected electrical ratings, conditions, product ownership and installation
dependencies required by the matrix. Source URLs and digests pin the editions.
The inventory was selected from the publications and retained E1 source
evidence before measuring extractor results. Its scope is deliberately a
sample of inspectable claims and graphical observations from eight product
groups. Coverage denominators describe those rows only.

The audit counts required publication availability separately from pinned
publication identity. An observation can appear in the extraction without
belonging to the selected product. A restriction can appear in the same
document without qualifying the value. Claim-level coverage requires an
explicit label/value binding for inline context or a precisely located
qualifier whose evidence references the same claim's capture or extraction.
Whole-table or surrounding context stays available for review. A matched
normalized claim additionally compares the target, value and exact typed
qualifiers. Projected proposals with missing context or differing
normalization remain visible as audit findings. A mismatch warrants review
of the source locus and editorial context before calling it a false assertion.

The audit can replay the existing portable engineering envelope and installed
source-draft evaluation. Execution credit requires a specific replayed check
with the exact model, publisher URL, bytes and fact reference. A source
adjudication, candidate field or manually authored expected target alone earns
no execution credit. Missing schema representation is an explicit review
disposition. An unsupported semantic mapping, a projected value with
unresolved applicability, a source-only observation and an unavailable
publication have different review consequences. The operator audit preserves
and exposes those states.

```powershell
node scripts/audit-production-ingest-coverage.mjs <absolute-job-root> <job-id> <absolute-inventory-json> <group> [absolute-replay-artifact]
```

### Acquisition and extraction

Five new local draft jobs exercised exact primary publications, with zero
linked candidate captures on each request. Acquisition and processing took
19.17 seconds in total across the five serial runs. The observed times include
creation, acquisition, extraction, preparation and durable persistence for each
job.

| Publication | Exact capture and processing | Production extraction and qualification |
| --- | --- | --- |
| Samlex Rev0.82 EVO manual | Same archived digest, 9,105,019 bytes in 4.08 s | Partial, 10,905 blocks across 132 pages, zero qualified observations. |
| Newpowa exact datasheet | Same archived digest, 2,846,213 bytes in 2.93 s | 127 blocks across two pages, zero automatically qualified observations. |
| MEAN WELL DDR-120 specification | Same archived digest, 1,604,234 bytes in 3.00 s | 1,367 blocks across nine pages, 54 qualified observations and zero projections. The scoped inventory flagged a DC-voltage observation that joined sibling-column values under the selected model. |
| Cerbo GX MK2/MK3 datasheet | `93bcadcebc7c0344dc6da012dd801f1196b9d3a64e7d0b0d00aa4913688d2eee`, 508,785 bytes in 0.76 s | 229 blocks across two pages, zero qualified observations. The alternate independently republishes exact MK2/MK3 order codes. |
| BLUETTI Quick Start Guide v1.0 | `5b70b407d6b0da60924d97be7ce437f5a3cb72f5b4b35c320eaae066683bcb0c`, 18,508,776 bytes in 8.40 s | 463 blocks across two pages, zero qualified observations. Both pages were independently rendered and inspected. |

The smaller RV5 publication captures at the existing transport and parser
limits. Page 1 separates the RV5 hub, B4810 battery, Epanel, Epad and PV100 FX
kit sections. The wiring diagram and page 2 distinguish the hub's AC/DC power
paths from the battery and panel communication links. The mounting diagrams
include a mobile-use warning adjacent to the wall-mount instructions. Its
scope needs direct manufacturer clarification before extending it to other
mounting arrangements. Asterisks identify optional purchases in the kit list.
The diagram separately identifies the connections used in the illustrated
configuration. Its parts list does not establish operating prerequisites
across all supported configurations. The drawing leaves package
variants, mandatory relationships in other configurations, protocol versions and
loss-of-link behavior unresolved. The manual's original failed byte-limit
attempt remains in its original draft. Neither parser nor transport limits
were increased. [Quick Start Guide](https://s4.bluettipower.com/bluetti/purchasePageBiz/2025/09/RV5%20Quick%20Start%20Guide-1759160142458-4541.pdf)

The Cerbo HTML still stops at the first full-width divider. The later
VE.Direct span crosses a partial variant header, and full-width accessory
headings reuse labels from the device section. The alternate PDF corroborates
the source layout but retained no automatically qualified facts. On the exact
HTML seed, the bounded native reader reproduces two owned rows where the
original durable preparation yielded zero. Ambiguous communication rows remain
visible as source observations. [Cerbo datasheet](https://www.victronenergy.com/upload/documents/Datasheet-Cerbo-GX-GX-Touch-EN-.pdf)

The controlled two-edition test exposed a candidate assembly failure when two
otherwise mapped propositions normalize to conflicting values for the same
field. The existing product reconciler now withholds both before any derived
target can use them. The source facts and both proposals remain in the review
package. The audit also retains a cited, explicitly scoped supersession
statement in the controlled test. Same-URL changed bytes and different revision
labels alone establish no applicable supersession in the manufacturer cohort.

### Measured coverage against the independent inventory

Across the cohort, nine of ten requested publications were acquired.
All nine editions with pinned digests matched. Cerbo's alternative PDF was
acquired in a separate job. It supplies no extractable claims in the Cerbo
HTML preparation and earns no credit there. The unavailable tenth publication
was the RV5 full manual, for which no content digest was established.

| Primary audited publication | Extracted observations | Exact ownership | Bound material context | Interpretation present | Expected target projected | Exact consumer check replayed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Samlex manual | 5/6 | 0/6 | — | 0/6 | — | 0/6 |
| Newpowa datasheet | 4/5 | 0/5 | — | 0/4 | — | 2/4 |
| MEAN WELL specification | 5/5 | 2/5 | 0/1 | 2/5 | — | 3/5 |
| Epoch B24100A-C page | 5/5 | 4/5 | 1/1 | 3/3 | — | 0/3 |
| Blue Sea 6006 instructions | 4/4 | 0/4 | — | 0/2 | — | 0/2 |
| Ekrano specifications | 5/5 | 5/5 | 2/2 | 4/4 | 1/2 | 1/4 |
| Cerbo specifications, saved preparation | 5/5 | 0/5 | 0/1 | 0/4 | 0/1 | 1/4 |
| RV5 Quick Start Guide | 6/6 | 0/6 | 0/1 | 0/2 | — | 0/2 |
| Total, saved preparations plus the Epoch and Blue Sea source replays | **39/41** | **11/41** | **3/6** | **9/30** | **1/3** | **7/30** |

The isolated Cerbo replay changes the scoped ownership count to 2/5 and
interpretation presence to 1/4. Its two automatic proposals remain unresolved.
The two independently specified qualified supply normalizations for Ekrano and
Cerbo matched 0/2 in production interpretation. Ekrano's projected display
consumption is a separate observation and earned no installed-consumer credit.
The MEAN WELL output-voltage audit retained one correctly owned 12 V claim
and flagged a second fact whose value incorrectly joined six sibling cells.
One correct citation fragment cannot satisfy the audit for that mixed value.
The conditional 120 W observation lacked a bound operating restriction.

The seven replayed consumer checks come from independent provisional source
drafts and the portable PV envelope. Direct AC, System C and communication
comparisons are reported below. They carry no automatic replay credit in this
audit until a supported replay artifact binds the exact claim to its output.

### Production consumer comparisons

| Evidence | Actual consumer and observed outcome | Governing hold |
| --- | --- | --- |
| EVO-2212 Rev0.82 branch and shared input ratings | `planAcPoint` used the retained 18 A pass-through branch, 15 A charger branch and 33 A combined boundaries. A fictional 120 V, 12 A load compared satisfied, a 19 A load exceeded the branch, and removing the branch rating held unresolved. Hypothetical selected-source settings of 26 A and 32 A yielded charger input budgets of 1,680 W and 1,800 W at the same 12 A load. The production AC range comparison accepted 60 Hz under the selected 60 Hz output publication and rejected 50 Hz under that same setting. | The AC profile is a provisional comparison. Its load, source, power factor, loss and environment are declared project test values. The factory current default supplies no installed setting. The published enabled neutral relay still needs the installed mode, quick-disconnect, protective-earth and return-path witnesses. The exact E1 draft retains that claim for review. |
| NPA200S-12J Voc coefficient and exact controller limit | The current engineering envelope used the archived −0.36 %/K coefficient and 24.34 V reference Voc against the exact SmartSolar SCC075015060R 75 V absolute limit. Two series calculated 54.814 V and compared eligible for that limit. Three series calculated 82.221 V and blocked. | The −10 °C to +25 °C coefficient validity range and zero uncertainty were explicitly fictional sensitivity premises. Removing the assumed domain held cold Voc unresolved. Hot Vmp, current/connector fit and installation remain open. The datasheet Pmax coefficient has no Vmp authority. |
| DDR-120B-12 with Epoch B24100A-C and Blue Sea 6006 | The fitted radial solver accepted the 24 V input and 12 V output test circuits, blocked the same input fed at 12 V and held an omitted return unresolved. The return evaluator accepted the declared isolated conductor and blocked substitution of protective earth. Epoch source duty accepted 60 A and blocked 130 A in the continuous comparison; missing operating applicability held it. Blue Sea's closed 300 A contact result required the explicitly matched terminal witness; a changed conductor withheld the rating. | Projected radial input/load values and conductor/contact resistances belong to the project scenarios. The contact result conveys no interrupting or clearing authority. Replaying all seven exact System C requests through the current Passport held both sides unresolved with separate device candidates and blocked the output with missing protection, an inapplicable AC device, a passive holder or a supplemental-only fuse. |
| Ekrano and Cerbo MK2 supply | A manually checked, unverified source draft for each exact publication fed `evaluateInstalledSourceDrafts`. The exact input-range check compared eligible at 12 V and blocked at 72 V. Both source proof artifacts replayed from exact snapshots. | The production mapper still withholds a projected executable supply field for the tested publications. Display-conditioned consumption uses an existing evidence representation; the current installed consumer does not infer a baseline load from it. VE.Bus, VE.Can and relay claims need exact peers, settings and topology. The unsupported generator-start requirement returned `unknown`. Loss-of-link behavior remains unestablished. |
| RV5 hub and kit | The compact official publication now supplies exact draft evidence for review of kit scope and physically distinct power and communication interfaces. | No executable hub or mandatory control dependency was established. The drawing requires claim-level graphic ownership, and verified consumer criteria for the exact peers remain to be supplied. |

Manual intervention consisted of selecting independent source loci, checking
the E1 fact/edition bindings, inspecting both RV5 pages, reconstructing the GX
supply values in unverified sidecars, and authoring the project diagnostic
premises. The standalone source-evidence and envelope proofs exercised existing
consumers directly. A complete fitted AC assessment still needs a supported,
applicable profile including exact terminal and bond evidence. A fully
authoritative PV evaluation still needs the real coefficient domain, Vmp
evidence and exact fitted connection conditions. No new engineering decision
semantics are introduced.

The existing [real-product E1 regression](../packages/engineering-core/tests/e1-real-product-acceptance.test.ts)
also runs these canonical models through the fitted handoff and Passport.
Its inverter case evaluates the exact Samlex connection roles and blocks a
neutral assignment to protective earth. Its PV case applies exact controller
operating limits and holds unresolved cold-array and tracker evidence. Its
System C cases distinguish an exact DC protection candidate from the AC
device on the converter output. Those regression premises remain separate from
the provisional source-proof comparisons above.

For the next run, take a bounded cohort of exact model families with one
manufacturer table/PDF edition pair and one control accessory publication per
family. Define independent expected loci and qualifiers before capture.
Prioritize source extraction where the audit shows values from neighboring
variants and where an attached restriction changes the applicable consumer
result. Review the disagreement queue before adding another source family.
