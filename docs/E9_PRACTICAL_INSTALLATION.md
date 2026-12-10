# E9 proposed installation and practical recommendations

The design entry point accepts project-owned `installation_alternatives`. Each alternative
uses `proposed-installation.v1` and names the applicable project assumption. The
ordinary design search evaluates the exact equipment and routes for each attempted
alternative. Portable design result `dc-system-design-result.v26` independently
reconstructs the selected fit, operating and protection evaluation, attempted
alternatives and practical recommendation. Earlier inputs without the new field
keep their existing portable meanings.

The fitted handoff carries one realized proposal in `proposed_installation`.
Installed proof `1.30.0` produces `practical-installation-receipt.v1`, keyed to the
actual component instances, connection points, fitted conductor runs and
voltage domains. The electrical status, physical design applicability,
thermal and connection findings, purchase completeness, configuration
readiness, commissioning tasks and field evidence retain independent statuses.
Installation safety remains `not_evaluated`.

## Placement and conditions

Locations and obstructions use axis-aligned rectangular boxes in millimetres.
Each volume provides a local coordinate frame and an identified mounting
surface kind. A reviewed equipment publication supplies the orientation-specific
body axis order and clearance on both faces of each axis. The fitter keeps
fixed equipment in place and checks the oriented body and each applicable
clearance independently against the volume, obstructions and other equipment
bodies. Operation, ventilation, entry, service and removal envelopes retain
their purposes. Advisory clearance failures remain visible.

Projects can submit exact placements or permit automatic placement for named
instances in explicit locations. The bounded placement generator starts at the
location origin and tests translations onto obstruction faces. It retains one
admissible anchor per allowed location and orientation. The existing design
attempt budget bounds actual fit evaluations. Remaining search paths stay
visible. Exhausting these candidates is not a general packing or structural
proof. Increased search scope would require a separate geometry and resource
contract.

A project's ambient interval, storage interval, airflow and enclosure type
are compared to reviewed equipment publications. Heat rejection is evaluated
within the same declared concurrent mode and compartment. The project must
provide independently supported cooling capacity for that mode. An equipment
output derating publication applies over the whole temperature interval and
needs exact evaluated output. No interpolation or airflow inference is made.

## Routing and connection authority

Proposed and measured one-way distances are entered against exact conductor
IDs. Unestablished routes retain provisional engineering design lengths and
separately expose the missing route. The route proposal may place each
conductor in a different path or environment. Route-conditioned stock is
carried into the existing DC and AC operating and fault consumers. E8's exact
conductor-ampacity correction ownership is unchanged. A bare base ampacity
does not become a publication applicable to newly declared routing,
temperature or grouping. Routing claims that conflict with the fitted geometry
stay open or adverse. A factory cable remains limited to its reviewed fitted
assembly geometry. No unsupported chassis or electrical return path is
inferred.

The installed receipt projects equipment, binding, conductor, exact terminal,
return, protective-earth and logical edge relationships from the installed
topology. Existing terminal or assembly authorities continue to govern
electrical duty. Supplemental construction, fastening, mating and cable-entry
requirements use an explicitly reviewed equipment publication. Missing
installation authority withholds the affected practical finding. A disallowed
termination does not gain credit from a nominal product rating.

For unestablished routes the proposed result reports advisory one-way
conductor relationships with stock area, material, temperature, evaluated
current and voltage when available. The slope is current times the applicable
per-metre resistance or AC impedance. A distance obtained by applying an
entire circuit voltage-drop budget is an upper bound before allowing for
other conductors or connections. It supplies no final conductor, fault or
parallel-sharing qualification.

## Inventory, settings and commissioning

The installed projection retains actual equipment and conductors, required
supplemental parts, used and unused kit constituents and exact buying
provenance. Recognized inclusion and retained equipment do not produce another
purchase. Package quantities use the established package size and project
cut allowance. The electrical evaluator retains the routed length. Known
subtotals and unknown contributions stay visible independently for installed,
retained and purchased mass and for each currency. Assembly mass basis controls
whether individual installed constituents add mass. The search compares
qualified practical alternatives using the existing preference tiers and
Pareto comparisons. Unknown or mixed-currency totals withhold cost
comparisons. An advisory exclusion remains visible.

A proposed setting is scoped to an exact equipment instance and an independently
reviewed publication. Configuration can constrain the existing evaluated AC
input current, coordination assignment or exact switch state. A binding to
an electrical premise must establish the very value the consumer used.
A DC charger voltage or current can bind the same supported setting used by
the installed functional charge controller.
Factory defaults remain observations. Generic settings may be described by
ranges or explicit choices with required companion settings. Only implemented
bindings carry executable electrical meaning.

Applicable inspection tasks use the exact installation and connection IDs.
Commissioning evidence records planned, reported, independently verified and
adverse states. A favorable inspection requires the exact proposal digest and
the project evidence premise. A project may attach a measured quantity with
explicit units and an accepted range to the exact inspection task. Evidence
for one proposal cannot verify changed
geometry or changed equipment. This workflow supplies installation and
commissioning prerequisites for human review.

## Engineering-to-data requirements

| Requirement                                                            | Units and applicability                                               | Source and production consumer                                                                                    | Coverage                                                       |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Body, orientation, mounting surface and clearances                     | mm in orientation-specific axes and location-local coordinates        | Verified `dimensions_mm` and `installation_requirements.mounting`, project location evidence, `evaluatePlacement` | Body fit, orientation, occupied clearance, missing authority   |
| Equipment obstruction, fixed placement and service access              | mm, equipment instance and purpose                                    | Project `proposed-installation.v1`, bounded placement search and Passport                                         | Fixed identity, candidate generation, incomplete search        |
| Independent lengths, conduit or bundle, routing and thermal conditions | m per conductor, count, °C, explicit route ownership                  | Project route evidence and existing E8 cable publications, DC and AC fitting and installed consumers              | L/N/PE, routed voltage drop, conflicting and missing evidence  |
| Heat rejection, cooling and derating                                   | W, °C, concurrent mode, exact ambient interval                        | Reviewed equipment thermal publication and project cooling capacity, `evaluatePlacement`                          | Applicable, adverse and missing temperature or capacity        |
| Mating, terminal and fastening applicability                           | Point ID, family, mm², A, V, °C, N·m, bend radius in mm               | Reviewed terminal and assembly records, equipment installation publication, fitted connection receipt             | Exact terminal ownership, mismatched and unresolved conditions |
| Hardware, kits, included leads and acquisition                         | Each or m, per physical or commercial quantity                        | Product constituents, exact fitted identities and project purchase basis, `installationPurchasing`                | Retained and new equipment, inclusion, incomplete inventory    |
| Price and mass                                                         | Currency per package, kg per installed unit or package                | Reviewed weight, project purchase evidence and comparative facts                                                  | Known subtotals and unknown contributions                      |
| Settings and existing electrical premise                               | Published unit or supported choice, instance binding and dependencies | Reviewed equipment setting and project proposal, `evaluateSettings` and installed evaluators                      | Compatible, mismatched and missing settings                    |
| Commissioning and field evidence                                       | Exact task, instance, point or conductor, proposal digest             | Project inspection evidence and installed receipt                                                                 | Planned, reported, independently verified and adverse          |
| Structured connections and recommendation                              | Stable IDs, project preference and identified scopes                  | Installed topology, real fitted inventory and Phase 6 comparisons                                                 | Portable replay, independently checked mutations               |

## Fictional production references

The [E9 acceptance suite](../packages/engineering-core/tests/e9-practical-installation.test.ts)
generates the electrical designs through the production entry point and
independently reconstructs the portable outputs.

- A and C share a 24 V house-system reference with separate converter and
  photovoltaic domains. The controls conductor is 4 mm² on the 0.85 m open
  route and 16 mm² on the 2 m qualified conduit route. The insulated conduit
  permits physical fitting and blocks electrical qualification on available
  ampacity. The exact designs retain factory cable assemblies, retained
  battery units, one installed and one unused kit clip, and one separately
  purchased three-piece pack for two required sleeves.
- B retains the same-phase coordinated AC fault study at its qualified 2 m
  line route. A fit with a 2.5 m line stays unresolved for fault qualification
  because the study covers the original route. The selected ventilated panel
  arrangement retains exact line, neutral and PE leads and supported
  coordination settings.
- D exercises the mounting envelope, service access, thermal derating,
  settings, retained quantities and commissioning scope. A compact 12 V
  distribution panel fits an allowed pocket with limited depth. A missing
  route retains provisional one-way sizing guidance and leaves physical
  installation applicability unresolved.
