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
