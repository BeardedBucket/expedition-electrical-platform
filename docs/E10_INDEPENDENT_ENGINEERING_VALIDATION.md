# E10 independent engineering validation

The baseline is merge commit `2f861356ee7ac22b7561e0548158513586956608`.
Installation safety is `not_evaluated`. The proposed production protection
policy remains inactive. All new electrical premises in this record are
fictional, with exact equipment and route evidence supplied by the test fixtures.

## Method and requirement coverage

`designDcSystems` is the entry point for requirements-driven scenarios.
`evaluateInstalledSystem` receives the exact fitted architecture, quantities,
authority and operating evidence and reconstructs applicable decisions.
`parseDcDesign` and `parseEngineeringPassport` repeat the calculation from
embedded inputs. A digest detects changed content. The calculation, source
authority and physical scope establish the engineering result.

The matrix identifies existing production regression coverage reviewed during
E10 and the production consumers it exercises. The independent calculations
below use stated electrical premises and compare the result with observed
production or installed output. The findings record newly reproduced
counterexamples and regression tests. These checks cover the stated
conditions and sampled configurations.

| Requirement and applicable premise | Production and installed consumers | Validation and remaining evidence |
| --- | --- | --- |
| DC input and output domains, receiving voltage, duty and losses, ordinary fixed source and steady constant-power load | `fittedDcOperation` and `solveFittedDcRadial` with `verifyInstalledFittedOperation` and `checkFittedOperatingInventory` | E10 checks the isolated input loop and both fitted domains in a requirements-driven converter scenario. E6C1 checks fitted current and voltage limits, missing resistance and physical identity mutations. Exact port ranges, efficiency, measured path and load behavior are needed. |
| Connected versus feasible demand, branch independence and corrected ampacity, enforceable only at exact fitted interlock | Feeder sizing during `designDcSystems` with installed circuit sizing and `evaluateStandardsSizing` | E8 three-load coincident and captive-key references and absent/interfering authority mutations in `e6c2-dc-faults.test.ts`. Corrected conductor duty and published rail, holder, conductor and termination limits remain separate. The project's strict protector-to-conductor premise applies to the explicitly bound circuits. |
| Regulated source dispatch, battery acceptance, source removal and individual string duty | `proposeDcDispatch`, installed storage and operating dispatch, `evaluateOperationalInstalledSystem` | `dc-system-design-coordinated.test.ts` tests coincident sources, reduced acceptance, load removal, disabled discharge, unsafe member duty and isolated strings. Exact BMS limits, balancing and applicable availability remain required. |
| Cold PV Voc, hot Vmp, tracker duty and clipping in an exact series/parallel installation | `evaluateSolarArray`, fitted source dispatch, `evaluateInstalledPvArrays` and `checkFittedOperatingInventory` | E4 production PV reference checks two-series success and cold rejection of the longer series option. Tracker, dark operation, clipping, reverse exposure, connector and missing-coefficient cases are in `dc-system-design-pv.test.ts`. Module coefficients, temperature, current, controller and assembly evidence are still needed. |
| Chronological mission adequacy, absolute reserve, loss and storage energy balance on one fit | `proposeDcDispatch` and fitted interval balance in `dc-system-design.ts`, with installed operating and exact topology evidence | `dc-design-mission.test.ts`, `e6c1-fitted-operations.test.ts` and E10 complete assist interval. Battery-only service, overnight shortage, peak battery restriction, external dependence and recurring projections exercise distinct outcomes. Exact later resource and load conditions are needed for exact runtime. |
| Independent AC line limits, neutral and PE, linear opposed split phase | `fittedSplitPhasePoint` with `evaluateInstalledAcSystem` and its exact conductor inventory | The 52 A / 28 A / 24 A adverse nominal case and the permitted 46 A / 34 A / 12 A assignment run through `e6c3-ac-architectures.test.ts`. Reported fitted currents and terminal voltage bands remain distinct. Nonlinear loads or unestablished phase relationships withhold neutral cancellation. |
| Native split phase, separate or combined charging, coordinated and same-phase sources, limited one-line service | AC design fitting, operating and inverter coordination with `evaluateInstalledAcSystem` | `e6c3-broader-ac-completion.test.ts`, `e6d-practical-ac.test.ts`, `e6d-completion.test.ts`. Exact unit identity, individual sharing, DC input paths, line ratings, synchronization and neutral/PE relationships govern the supported cases. |
| Synchronous assist, physical bypass, charger reduction and recovery, independent fault blocking | `fittedPowerAssistPoint`, `solveAssistNetwork`, `solveSplitAssistNetwork`, installed flow reconciliation and `qualifyAcAssistBlocking` | E10 capped-bypass proof and replay, plus existing single- and split-phase charge/assist and fault-blocking references. Individually supported source, injection, mode, current and fault-isolation publications remain required. |
| Timed starts, charging interruption, recovery and bounded fallback | Fitted AC operating and `installed-ac-startup.ts` with installed transition and energy decisions | E6D native, coordinated and assist event cases exercise substitution, duration, recovery, exact source limits and transition interruption. General overlapping starts and unrestricted transfer and restoration remain outside the verified scope. |
| DC physical fault-loop current, source states and both sides of protection | `solveDcFaultNetwork`, `evaluateAutomaticDcFaults`, fitted source protection and exposure receipts | `e6c2-dc-faults.test.ts` compares near/remote current, shared return, simultaneous contribution, reverse feed and one-source-open cases. Missing geometry or source response holds unresolved. The 950 A conflicting-study duty remains independently visible when clearing and part exposure are unresolved. |
| AC fault loops on L–N, L–L and L–PE and independently applicable source response | `evaluateInstalledAcFaults` using exact AC fitting, transfer and bond | `e6c4-ac-fault-loops.test.ts` independently checks the near and remote R/X envelopes, contribution and missing returns/bonds, full bolted obligation, electronic response and fault isolation. Prospective RMS, peak and actual let-through are distinct quantities. |
| Interruption, clearing, withstand, selectivity and tested backup combination | Installed DC circuit and selectivity, AC `seriesProtectionCoordination`, fitted protection receipts | E8 protects the continuous conductor envelope and exact contact path, with reverse/multisource scope and exact tested backup cases in `e6c2-dc-faults.test.ts`. E6C4 AC tests exercise explicit-study reconciliation. Exact application, curve conditions, duration and independently attributable part withstand govern clearance and interrupting credit. |
| Authority, adopted edition, jurisdiction, exception and optional margin | `suggestStandards`, `evaluateStandardsSizing` and scoped installed applications | `standards-policy.test.ts` and the E8 fitted registry cases. Test rules use fictional authority where declared. Real adoption and clause-level evidence remain necessary. An advisory never establishes or relaxes a mandatory requirement. |
| Placement, orientation, route, access, heat rejection and cooling | `evaluatePracticalInstallation`, placement and fitted route consumers | `e9-practical-installation.test.ts` and preserved E9 references exercise body/clearance, route-induced conductor changes, adverse insulation and altered operating evidence. Exact measured routes, source mounting requirements, temperature, ventilation and concurrent thermal evidence remain necessary. |
| Exact purchase scope, mass, known price, unknown items and honest recommendation eligibility | `installationPurchasing`, `installationPreferenceFacts`, `practicalRecommendation` | E9 kit-use, unavailable offer, fixed-versus-retained and unresolved required part references. The published cost subtotal stays visible while the total, mass or availability is unresolved. Engineering eligibility precedes commercial preferences. |
| Configuration dependency and commissioning scope | `evaluateSettings`, `stableInspectionTopology` and independently reconstructed inspection decisions | E9 source-owned companion setting, changed publication, omitted dependency, mismatched units, stale bond and out-of-range measurement cases. A project assertion binds content and inspection scope. Authentic inspector identity and actual performance require field evidence. |
| Connection-specific advisory | `conductorSizingAdvisories` over a reconstructed fitted installation | E9 120 V branch, 240 V branch and ambiguous mixed shared feeder, with independently related return conductors. All conductors and contacts consume the same circuit drop budget. Missing terminal or route evidence remains unresolved. |
| Fixed choices, bounded search, adverse/unevaluated alternatives and current/historical separation | `designDcSystems`, product selection and strict portable readers | E4 cold rejected vs search-incomplete, E6A deferred compatible alternative, E6C3 allowed phase reassignment, E8 bounded protector choice and E9 fixed physical placement. This audit does not establish completeness beyond the declared search. |
| Installed and portable integrity, finite values, cache isolation and determinism | `evaluateInstalledSystem`, `parseEngineeringPassport`, `parseDcDesign`, portable JSON and canonical verification | E10 resubmits false bypass duty with a recomputed digest. The installed flow decision and portable reconstruction reject it. E7 verification tests cover evidence changes, independently owned copies, mutable inputs and replay. Numerical convergence holds unresolved when the bounded solve cannot establish its branch. |

## Independent calculations

- A 120 W device at 12 V draws 10 A. An 80% converter takes 150 W and
  dissipates 30 W. Nominal 24 V input current is 6.25 A. With 78.125 mΩ
  round-trip input resistance, the high-voltage root of
  `V² − 24 V + 150 × 0.078125 = 0` is about 23.50 V. The fitted current
  exceeds 6.3 A, and the production radial solver blocks the exact 6.3 A
  terminal and a separate 23.75 V receiving floor. Reversing the modeled edge
  changes the direction of its reported current. Sending power and losses are
  invariant. Removing the return withholds the solution. [Electrical energy and power](https://openstax.org/books/university-physics-volume-2/pages/9-5-electrical-energy-and-power)
- The historical 120 W converter calculation has 28.5 mΩ on the 24 V side
  and 24.25 mΩ on the 12 V side in the submitted radial model. Separate
  branch quadratics reproduce 23.817 V / 6.431 A at the converter input
  and 11.752 V / 10.211 A at the load. This model gives 154.339 W
  battery-terminal demand, 30.632 W of converter heat and 3.707 W of
  circuit losses. These quantities establish the power balance of that
  model. The physical return disposition below governs qualification.
- Coincident nominal demand is `40 + 30 + 10 = 80 A`. The captive-key
  arrangement makes it `max(40, 30) + 10 = 50 A`. At the independently
  declared 23.5 V sizing floor the fitted feeder obligations are
  `1920 / 23.5 A` and `1200 / 23.5 A`. The production proof selects 90 A
  and 60 A protectors and establishes 105 A and 70 A corrected conductor
  ratings, respectively. The interlock evidence mutation holds diversity
  unresolved while branch protection remains evaluated.
- The fictional PV premises give cold Voc `64 × 1.105 = 70.72 V` and hot
  Vmp `50 × 0.86 = 43 V` for the two-series arrangement. These coefficients
  belong to the test fixture. [PV model temperature relationships](https://www.nrel.gov/docs/fy18osti/67399.pdf#page=56)
- Unity-PF opposed L–N currents of 42 A and 18 A plus a 10 A L–L current
  put 52 A on L1, 28 A on L2 and 24 A on neutral. Useful apparent power
  is 9,600 VA, below 12,000 VA combined but beyond the 50 A L1 limit.
  Moving the allowed 6 A load gives 46 A / 34 A / 12 A and preserves the
  same useful service. PE continuity is a separate fitted path.
- For 120 V RMS, the synthetic 0.15–0.20 Ω fault impedance gives 600–800 A
  symmetrical prospective RMS. The remote AC reference adds the physical
  loop's outgoing and return impedance before applying `I = V / |Z|`.
  Its power-factor bounds depend separately on R and X. [AC impedance and RMS power](https://openstax.org/books/university-physics-volume-2/pages/15-key-equations)
- A 480 W load interrupted for 18 ms loses `480 × 0.018 / 3600 = 0.0024 Wh`.
  The E6D fallback proof retains this shortfall even when the installation's
  modeled service permits the interruption.
- The coordinated AC installation's primary inverter supplies 60% of 480 W
  at 90% efficiency. Its conversion heat is at least 32 W before AC wiring
  losses. The installed evaluator reconstructed 32.008 W. Replacing only
  that mode's heat publication with 31 W blocked thermal qualification
  while leaving fitted placement and AC dispatch satisfied. Removing the
  cooling-capacity evidence from the original fit held thermal qualification
  unresolved. The original cooling and publication supported both.

## E10-01 · False unresolved fit in single-phase assist

**Impact.** A supported steady-state, exact common-output installation can
lose requested service or be excluded from candidate eligibility. This is
a false negative. It grants no excess source, bypass, converter or fault
qualification.

**Reproduction.** Run `npm.cmd test -- --run packages/engineering-core/tests/e10-independent-validation.test.ts`.
The case uses the E6C3 physical synchronized-assist fixture with 100 mΩ
at each of the two measured bypass contacts. The fixed 120 V source
supplies 15 A through a 3.4 mΩ input loop, giving a 119.949 V input.
The bypass drops 3.000 V, leaving 116.949 V at the common output.
Independent branch quadratics and Kirchhoff's current law for the common
5.4 mΩ output path yield about 20.561 A of service current and a minimum
receiving voltage of 116.695 V. The inverter supplements about 5.561 A
or 650.337 W, draws about 722.596 W DC from its input at 90% efficiency,
and takes about 181.605 Wh from the battery terminal across a quarter hour.
Both mandatory energy balances close on the tested interval.

**Observed and corrected.** The historical calculation first drove all
service current through the bypass. The equivalent unassisted point would
put the lowest branch at about 115.539 V, below the declared 116 V floor.
The solver stopped before testing the operating point with the available
inverter. The revised calculation can establish supplemental service at
the capped bypass voltage when the passive trial cannot establish a point.
It grants no charging headroom from that fallback. The separate below-floor
test withholds support and charging during supplementation is rejected.
The new operating point still goes through the full installed current,
voltage, loss, authority and protection checks.

The intermediate E10 interpretation was selected by
`fitted_operation.operating_model` set to `fitted-operating-model.v2`.
It retains result v28, installed proof 1.32.0 and Passport schema 2.0.0
for exact reconstruction. The current interpretation below retains the
assist correction. Split-phase assist, restoration and arbitrary source
paralleling use their existing scope.

## E10-02 · Favorable installed discharge above a battery port ceiling

**Impact.** An installed Passport accepted a battery duty above an independently
limiting logical port. The requirements-driven fitter still held the candidate
on its attachment check. This was incorrect favorable installed qualification.

**Reproduction.** The E10 assist interval's independent fitted current was
30.268 A at the 24 V battery terminal, about 726.421 W. A verified fictional
battery combined a 60 A member discharge publication and a 30 A absolute
logical-port limit, so the applicable port boundary was 720 W at 24 V.
The prior installed consumer treated the discharge publication alone as the
current ceiling. E10 replays otherwise identical fitted input with the 30 A
publication and requires the installed discharge decision to block. The
separate positive reference uses a 40 A port with the same 60 A service.

**Correction.** The corrected fitted interpretation uses the lower of the exact
published service and the applicable absolute logical port limit in both dispatch
and installed verification. The per-member limit applies before taking the
independently supported highest string share. In the analytical case each
series member carries its string current. Two strings with a 60% maximum
share and a 30 A member port can establish a 50 A bank limit, or 2,400 W
at the stated 48 V. A timed publication still requires its exact duration
and recovery evidence, and cannot override an absolute port ceiling.

## Current assessment and historical reconstruction

`designDcSystems` selects `fitted-operating-model.v3` for a fitted request
with an omitted selector or the intermediate selector. Its portable result
is `dc-system-design-result.v29`. Ordinary installed evaluation and new
recommendation handoffs also select v3. When AC and DC fitted bases both
apply, either both arrive without an explicit selector or their selectors
must agree. An incomplete applicable fitted DC basis cannot qualify by
borrowing an AC revision. An absent subsystem has no selector requirement.
The installed proof records `installed-system-proof/1.33.0` under Passport
schema 2.0.0. Current fitted DC evaluation requires dispatch v5 and current
fitted assist requires the exact common-output contract. Older fitted
contracts remain available through artifact reconstruction.

The portable codecs rebuild an artifact from its embedded, versioned input
and compare the reconstructed result. Earlier artifacts keep the original
interpretation, including v28 and proof 1.32.0. Recomputing an altered
artifact hash cannot turn a current result into a historical one. To
reevaluate an old installation, pass its fitted input and the applicable
catalog to current installed evaluation. This retains the physical graph
and checks the submitted operating witness under the current model.
Submitting an earlier design's requirements to the public designer
instead requests a new current design and may change the fit. Milestone
regressions that pin an earlier contract retain their historical evaluation
and existing assertions. The E10 cases exercise the default current public
entries.

## E10-03 · Converter return ownership

The historical design uses input v13 and result v14. The 12 V converter's
`out.negative.2` and `out.negative.1` terminate distinct 0.5 m returns
owned by `e5` and `branch-protector.controls.in`. Both land on separate
negative terminals of the distribution anchor. The 1.5 m
`branch-protector.controls.out` return runs from the load directly to
`out.negative` at the converter. The three conductors consume three
physical terminations. They do not represent three independent loads.

The allocated 10.435 A on each follows the same 120 W load at the 11.5 V
sizing floor. Adding the three rows yields 31.304 A against the converter's
30 A logical port. That sum does not establish physical overcurrent. In
the recorded return graph the first two conductors share endpoints, and the
load uses a third path without the distribution return acting in series.
The radial operating solver cannot establish individual duty for this fit
from the authored return inventory. An exact radial return or supported
sharing evidence must establish the actual current allocation before
granting attachment and operating qualification.

The current design retains the three attachments and reports the negative
aggregate as unresolved. The fitted operating proof also withholds
qualification. The historical trace retains its blocked attachment and
the original arithmetic. The separately pinned result v13 remains subject
to exact replay.

## Evidence required for later reconciliation

Map the selected product's exact revision to each terminal, functional
path and operating mode. Retain applicable temperature and installation
ranges, DC and AC service limits, converter efficiency and control,
source and BMS behavior, interruption and clearing evidence with
applicability, exact joint-fault or combination authority, installation
hardware and required settings. Commissioning adds measured installed
conditions and inspections in their governed units and scope. Until the
relevant evidence is established, the corresponding qualification stays
unresolved. These requirements are applied to fictional fixtures in E10.

The remaining scope limits include general three-phase synthesis, arbitrary
source paralleling, general harmonic or continuous interior fault studies,
unrestricted redistribution after a protection action, generic system
restoration, and CFD or general installation design. The electrical and
thermal scopes are conditional on the declared physical installation. The
validation supports review of the bounded engineering requirements for later
manufacturer evidence reconciliation. Activation of real-product authority
still needs the applicable reviewed publications and installed evidence.

## Preservation

Replay uses the recorded compressed-byte SHA-256 and result digest for the
67 historical portable artifacts and three intermediate E10 references.
It reproduces the other 11 commitments
from their named historical fixtures and accepted interpretations. The sealed
check independently compares 18 canonical raw-byte identities, 14 current
verification histories, 23 Phase 4 and Phase 5 digest pairs and 30 installed
outcomes and associated protection traces. The E10 assist design and installed
Passport use the same strict reconstruction entry points as prior artifacts.
