# Wave 3 functional engineering continuation

This remains the product-population milestone. The engineering code-review gate
precedes final manufacturer-source review. No component is admitted, source event
invented, or previous preparation migrated by this implementation.

## Ownership and opt-in version

`engineering-core` owns new `functional-engineering.v2` preparations and explicit historical v1 replay. The optional profile
`functional_model` describes source-owned logical functions and their interfaces;
existing conditional `property_bindings` and the backend property definitions
still own quantity, domain, direction, units and rating meanings. The UI has no
property catalog or manufacturer adapter. Source assertions remain in their
original units with exact capture identity, model, edition, locus, conditions and
holds. An interface is not a connector mate, physical pinout, protocol or approval.
An explicitly retained terminal grouping has a separate native ID; normalization
of its logical ID does not rename the publisher's terminal.

`projectAuthoredFunctionalComponent` is the explicit production ingestion projection
entry for this opt-in revision. It invokes backend `prepareFunctionalProduct` over
the canonical-shaped record and retained draft. Historical `projectAuthoredComponent`
exports and live imports keep their original reconstruction and digests.
`prepareFunctionalProduct` creates a new UNREVIEWED proposal over the retained
draft. It never mutates its argument or an admitted record. Supported-function
assertions, rather than category/brand/model names, identify the provisional
functions. Distinct source-input modes receive distinct logical interfaces and
directed paths. One inverter/charger retains one physical function with separate
AC input, AC output and battery interfaces. Measurement creates no supply path.
Original live imports, captures and histories are untouched; the private review
packet links each proposed revision to its prior proposal digest and recovered
source receipts.

Phase 4 accepts optional versioned `functional_requirements` for supporting
monitoring, disconnect and distribution roles. These add no supply power, route,
protection or product selection. They share the existing load-slot admission
budget intentionally: each adds a bounded required-role frontier like a load.
The generator rejects overflow instead of truncating. Missing exact supporting
wiring is an explicit architecture unresolved predicate.

Phase 5's optional `functional_engineering` carries explicit physical inventory
and contextual diagnostics. `role_id` binds diagnostic constraints to the exact
role and product. An authoritative negative weakens every affected candidate witness and
survives the normal exact handoff as an inherited mandatory failure. A NO based
only on provisional manufacturer assertions remains visible but contributes
UNRESOLVED authority, including for fixed equipment. A positive
diagnostic never supplies verified-only eligibility, ranks candidates, supplies
an absent product or removes an existing unknown. Concrete choices still use
`bindProductSelection`; no product is automatically chosen.

Phase 3's optional requirements member invokes the same evaluator through
`evaluateInstalledSystem`. Checks join the normal mandatory decision aggregation;
Only an admitted-source or explicitly independent-rule NO dominates unrelated UNKNOWNs. Calculations enter the existing passport trace
with formulas, units, source fact IDs and explicit project assumptions. The new
source-native evidence variant retains original units/wording, source digest,
locator and conditions. Unreviewed evidence remains withheld from authoritative
engineering use even when used in a clearly identified provisional diagnostic.
Installation safety remains `not_evaluated`.

Absence of these versioned members preserves previous results and replay. No v1
artifact acquires a new functional context. Schema generation owns the closed
profile/selection/passport codecs; complete evaluator reconstruction still rejects
forged results and rehashed traces. New fields are not a migration of human events.

## Functional boundaries

- PV arrays own explicit physical members and string membership. Series voltage
  sums; parallel current sums. Equal-current series and equal-voltage parallel
  reference cases are modeled without inventing mixed I/V equivalence. Whole-input
  current is totaled across tracker labels. Reused modules or split controller
  budgets are rejected. STC/reference environment is explicit. Cold Voc requires
  a published coefficient validity domain; neither beta-Vmp nor a zero uncertainty
  is invented. Absolute ceilings, operating windows, headroom, clipping and terminal
  grouping remain separate predicates. A panel is not a regulated battery charger.
- Directional DC conversion checks source input/output domains, qualified current
  and power, startup/shutdown thresholds, optional isolation and forbidden ties.
  Input budgets use `Pin=Pout/efficiency` and `Iin=Pin/Vin` with a named project
  efficiency assumption; peak/typical efficiency is not a guaranteed budget.
- Batteries distinguish nominal energy/bank arithmetic from permission, matching,
  BMS enable state, thermal location, heater readiness and installed protection.
  Charge acceptance compares actual settings with exact source voltage/current
  meanings. Recommended current is not a continuous maximum or BMS trip threshold.
- Inverter/charger W, VA and power factor remain distinct. Simultaneous charger
  and bypass current share the explicit input/source budget. Existing
  `evaluateEngineeringEnvelope` remains the owner of AC leg/phase/neutral and
  shared-capacity checks. Its reuse is a late call: the profile/function/envelope
  module cycle must not gain eager cross-module calls. Mode-specific neutral
  bonding, protective earth and DC fault return are separate concepts.
- Monitoring calculates the installed A/mV transfer without converting it to
  supply capacity or a different shunt's measurement ceiling. Accuracy needs its
  source denominator, measurement domain, range, temperature and reference shunt.
  Configuration flags are not a metrological calibration proof. Matching protocol
  labels alone do not establish the existing installed-communication relationship.
- Switch state, continuous/peak contact duty, live switching and fault interruption
  are distinct. A disconnect is not an OCPD. A branch count or recommended upstream
  fuse is not a fitted branch rating. Actual conductors, standards basis, routing,
  fault domain, protection and bonds remain necessary installation inputs.

Comparisons are exact/inclusive where the contract states a range, with no epsilon
or invented margin. SI conversions (for example 1000mA=1A) are mathematical unit
definitions. Scenario current multipliers and efficiency values are explicitly
project-authored inputs, never manufacturer facts or standards tables. Strict
consumption bounds retain `less_than`; they are not exact idle power or zero.

## Qualification and material exceptions

The legacy qualifier remains the default. The explicitly versioned functional
policy recognizes an authoritative property's explicit ambient/cell meaning and
rejects a contradictory temperature location. It also recognizes two exact
historical author annotations as narrower non-equivalence guards: nominal shunt
transfer is not a measurement/current limit, and nominal clipping power is not an
absolute array-power prohibition. These notes survive in the original source
facts. No other model, edition, duration, source or installation hold is removed.
Tests prove that an additional sibling-model hold still withholds the value.

Source quantity plus exact unit is the closed binding discriminator where a
publisher supplies self-consumption as current or power. Ambiguous unitless
discovery abstains. The registry's uniqueness regression now protects that pair
and separately tests rejection of missing/unsupported units; it does not allow a
current value to populate a power field without an explicit supply-voltage
calculation. A continuous capacity's `load=rated` test reference is not a
requirement that the user's demand equal the full rating. This narrow reference
interpretation is backend-owned; efficiency and other load-conditioned values
retain their complete applicability predicates.

The complete cohort uses the same contracts across Newpowa/RICH SOLAR panels,
Victron/Morningstar controllers, MEAN WELL converter siblings, Epoch/Battle Born
batteries, Samlex/Victron inverter/chargers and the monitoring/switching comparators.
Existing richer PV, AC, shared-capacity, battery and instrumentation contracts are
reused. Descriptive facts and engineering observations outside a selected supported
function remain source-only with a per-quantity explanation in the review matrix;
their storage is never counted as a working handler.

The task-only manual-row recovery reuses a hash-verified existing private capture.
Exact model headings, adjacent simple input/output rows, voltage cross-checks and
the printed series temperature statement bind any new proposed facts. Original
jobs and publisher bytes are never changed or copied to the public packet. A
different manual/datasheet edition remains a product-level exception; this is no
claim of improved automatic extraction or a new benchmark result.

## Later source review

The existing fact-review command already saves an attributable, snapshot-bound
array of exact fact decisions atomically. The UI's explicit product-group selection
only selects currently unreviewed, non-exception source assertions. It excludes
role interpretations, material holds and prior decisions. It does not select an
outcome, accept anything, save on selection, approve a product or write canonical
data. Actor, outcome, applicability, rationale, evidence acknowledgement, CAS and
history remain mandatory. The engineering packet supplies prepared mappings and
product-level exceptions; the maintainer is not asked to design engineering fields.

Validation uses portable synthetic regressions plus separately invoked exact
private cohort/source gates. The full safe-workspace result does not establish
global primary-catalog or index cleanliness. Protected locations remain unexamined.

## Conditional duty and control semantics

New `peak-duty.v2` relationships are explicit typed authoring inputs at
`prepareFunctionalProduct` / `projectAuthoredFunctionalComponent`. They bind the
source/model/digest, exact fact IDs, peak duration and continuous fraction,
continuous reference facts, preceding-load alternatives, rated reference
conditions, electrical validity and unresolved source scope. Original source
text and holds stay unchanged. A producer's structured hold resolution binds the
exact fact and complete hold snapshot; new or changed holds reject that contract.
This is provisional interpretation, never source/product adjudication. Ambiguous
rating scope cannot become operative; an unresolved contract remains retained
with UNKNOWN duty permission. The evaluator never parses note prose or selects
permissions by note wording. Reference conditions can only name backend-declared
rated reference meanings, not remove thermal or voltage applicability.

The archived v1 evaluator, codec and rule metadata retain historical numeric and
authority behavior only for explicit v1 inputs. New preparations are v2; a v2
context cannot silently reuse a v1 model. Existing live imports keep their old
projection and digests. Re-preparation is a proposed revision, not migration.

`functional-engineering-evaluation.ts` owns backend content-bound admission
checks, shared by Phase 5 and Phase 3. Portable profile validation and provisional
numeric diagnostics do not import the Node snapshot verifier. Every new check
carries `functional-authority.v2`: provisional source, admitted source, or an
explicit independent rule. Absence is unresolved for v2. Admission conservatively
requires current verification of the entire participating instance inventory,
including transitive module/battery dependencies. It cannot be supplied by a UI
flag, fixed-equipment intent, a status label or a successful qualification.
Rule metadata 2.0.1 distinguishes a physical principle from the authority of its
concrete premises. Interface domains and ordinary-contact identity come from
source-owned functions: their adverse diagnostics remain provisional until the
participating records have current content-bound admission. The only explicitly
independent predicate here compares project-declared voltages on a direct wire;
conflicting declared boundaries block even amid source unknowns. An empty fact
list or a NO cause label never grants authority. Passport decisions retain
diagnostic truth, premise origin, source IDs, authority and evidence separately.

Both cited peak and continuous modes must cover the typed duty contract and the
actual requested mode. Missing or mismatched modes cannot authorize peak use.
The existing generic `dc_conversion_peak` source mode means conversion only when
the fact also has peak basis; normal conversion/charge/discharge aliases remain
explicit. No prose or manufacturer name supplies mode scope. A mismatched
contract can be retained with an explicit unresolved hold, but cannot operate.

PV reference metadata must also equal its exact source-owned temperature, irradiance and spectrum facts. The backend registry explicitly owns the module-temperature meaning; unknown extra reference conditions or missing/forged references withhold the string. Those facts are included in aggregate provenance.

PV aggregate traces retain member, string and group completeness plus exact
physical inventory. A whole-input YES requires every declared string, compatible
parallel voltage, supported tracker/terminal sharing, qualified source reference
and explicit current envelope. The same completeness gates nominal power and
regulated power balance. Partial current/power subtotals establish neither YES
nor NO: mixed I/V behavior has no proven bound in this model. Qualified individual
string Voc checks remain independent, so a real voltage NO survives incomplete
parallel groups. Nominal/clipping power still does not become an absolute power
prohibition. No voltage coefficient, current multiplier or physical piece is
invented to close a gap.

Internal battery sensor temperature is separate from cell and ambient. BMS
thresholds belong to the battery control function rather than a supply port;
source domain `none` for these thresholds means no independent port assignment,
not an AC/DC conversion. The conditional low-voltage restore check requires the
correct previous trip and a measured voltage strictly above the source reconnect
threshold. Other reset sequences, delays, hysteresis and independent protection
remain unresolved if not established. Heater readiness and activity must both be
explicit for an after-heating condition. No BMS state machine is inferred from a
list of protection features.

Automatic contact control uses generic source-bound voltage triggers, minimum
sustained time, explicit control voltage/mode and observed contact state. Minimum
trigger time differs from maximum allowed peak duration. With no proven trigger,
the previous latched state remains unknown. Control-coil nominal voltage is not
the contact's voltage rating or permission to operate anywhere in a malformed
printed operating range. Isolation input wiring and protective installation
remain distinct prerequisites.

Rule metadata lives in `data/rules/functional-engineering.json`; functional
decisions and derived calculations both identify that rule and version. These
project-authored rules do not embed standards tables. Public declaration types
expose structural metadata without importing JSON into NodeNext consumers.

A scalar measurement-current maximum limits magnitude in both directions. A
published signed measurement interval instead compares the signed sensed value
against both endpoints. Combining these meanings would let a large reverse
current pass a positive maximum; a regression covers that negative boundary.

DC-input budgets use real output power for regulated converters, charge
controllers and DC-to-AC inversion. Apparent AC power is never substituted for
real power. The explicit project efficiency is effective at the selected
operating point; it does not imply unsupported idle consumption is zero. AC
charging input current remains separately supplied/qualified for the shared
source budget, rather than being derived with an assumed unity input PF.

The array operating voltage and controller-use input voltage describe the same
selected boundary. Either explicit location can supply it; competing values are
rejected. Start/run mode is still required for headroom. Cohort scenarios declare
their controlled reference/Vmp operating point explicitly, so a low-voltage
string cannot evade a known headroom failure through an omitted duplicate field.

A nominal control-coil class is not a permitted operating-voltage range. Class
mismatch remains unknown unless an independent source-supported operating range
proves a negative; malformed source text cannot fill that range.

The typed recovery contract deliberately models preceding load at or below the
continuous reference (fractions from zero through one, inclusive). Positive
seconds and a peak fraction at least one describe a nonempty peak/recovery
interval relative to that continuous basis, not empirical safety margins.
Patterns requiring preceding overload above the continuous reference are outside
this contract and must remain held rather than be clipped to one. These bounds
are intentionally identical in the closed codec and backend validation. No
publisher-specific duration or fraction is a schema default.

## Explicit provisional simulation continuation (2026-10-19)

The backend may receive a process-local `EngineeringEvaluationContext` created
explicitly from `provisional-engineering-catalog.v1`. Its immutable declaration
binds exact component digests, source/model/hash-owned fact IDs, exact projected
path/value digests and nominated functional predicate/fact sets. This is a
simulation-use capability, not an approval, canonical verification event or
persistent catalog. Ordinary evaluation never creates it from a status label,
filename, environment variable, serialized marker, identity or confidence score.
The normal backend's calculations, qualifiers and mandatory outcome aggregation
serve both contexts. Browser/portable functional status helpers withhold
`simulation_source`; only the backend with the original registered context may
consume it. JSON copying, altered catalog bytes and a mismatched scope lose this
authority. Passport and selection codecs reconstruct results with the same
explicit context and reject scoped artifacts at the ordinary boundary. Removing
scope labels and rehashing does not bypass reconstruction.

The read-only catalog reader takes a host-owned isolated absolute directory and
an exact simple JSON file allowlist. It performs no directory discovery, fetch,
job mutation, approval or canonical import. It rejects aliases/reparse points,
hardlinks, traversal and protected/catalog/store roots before reading payloads.
The host must exclusively own the directory during use: path checks are not an
atomic defense against a malicious concurrent directory owner. The sandbox
constructor intentionally authorizes developer simulation input; it must not be
wired to an untrusted product-upload or official-review HTTP endpoint. There is
no shared persistent simulation cache or write service in this API.

`engineering-operating-point.v1` is an opt-in instantaneous scope. It requires
all project demand IDs to be declared coincident and every demand to have an
explicit power. It rejects schedules, autonomy and time-horizon claims. No idle
or standby quantity becomes zero: energy is explicitly outside this scope and
remains unresolved rather than being reported as an energy pass. Default
scheduled evaluation and historical v1 functional normalization remain intact.
A sandbox positive proves connectivity and functional power at the declared
point, never conductor installation, trip selectivity, annual PV yield, energy
autonomy, product admission or certification. Required modeled protection and
source/mode prerequisites are still mandatory. The testbench source boundary
owns its explicitly hypothetical available voltage/current/power, not a
manufacturer vehicle or battery rating.

Functional port requirements call the existing qualified functional consumer,
including mode, thermal/duty conditions, source holds and units. They do not
create another scalar property registry. Output current supported by a qualified
continuous power promise is derived as P/V and traced as such; it is not a new
absolute published current ceiling. Any retained input-ceiling assertion,
including an unqualified one, prevents the narrower no-input-ceiling proof.
Loaded efficiency is an explicit project assumption at the evaluated point,
not typical efficiency relabeled as guaranteed efficiency or zero idle loss.
An altitude/ambient relationship is usable only with exact source/model/hash,
onset, ceiling, rate, continuous-rating fact IDs and reference-condition
snapshots. The 1000 divisor converts metres to kilometres; it is not a safety
margin. Every other source condition remains conjunctive. A one-binary64-unit
relative allowance in P=V*I and bus balance addresses arithmetic encoding only;
it does not widen a rating, duration or operating voltage.

Native single-unit storage energy uses the unit's actual nominal V and Ah (or
explicit Wh) without fabricating series/parallel permission. The existing
`battery.nominal_domain_class_v` property remains the sole system-class meaning:
24 V design class must not replace 25.6 V in stored-energy arithmetic. Multi-unit
banks still require explicit source permissions. Shared paths aggregate exact
coincident route powers and loaded conversion inputs at each physical converter;
partial budgets never establish a positive complete total. AC transfer is a
separate passive AC/AC capability. It uses explicit load PF and source current
budgets rather than DC conversion efficiency or a different operating mode's
inversion rating. An intermediate DC feed creates another physical role; one
12 V DC port cannot silently serve a 24 V combined charger/inverter bank.

The new installed-PV v3 circuit is opt-in; v2 envelope/replay is preserved. It
binds exact physical members, two-pole series links, controller landing terminals,
reference cell point, explicit conductor ampacity/voltage/resistance assumptions
and a drop budget. It rejects contradictory duplicate thermal/reference inputs
and extra/duplicate inventory. A series-member domain association is not a
parallel wire. Incomplete topology remains unknown; complete wrong topology is
adverse only with appropriate port-premise authority. Source-qualified current
and Voc are calculated by the existing functional array consumer. No beta-Vmp,
tracker grouping, connector ampacity, wire material table or safety factor is
inferred. This point proof cannot claim a broader cold/hot envelope.

`circuit-rating-witness.v1` provides the same bounded electrical coordination
consumer for PV, battery external protection, contacts and distribution branches.
An exact selected component must offer an external overcurrent function targeting
the nominated conductive relationship, a continuous current rating and a
fault-current-interrupting rating in the actual AC/DC domain. Those source
ratings must coordinate with explicit installed fault current, conductor
ampacity/voltage and loop-drop budgets. An ordinary carry-current contact is not
an OCPD. Unknown fitted devices remain unknown. Distribution requires all
declared branch witnesses, not an upstream-fuse suggestion. This consumer does
not establish time-current selectivity, let-through withstand or certification;
such requirements need their own evidence/consumers when asserted. BMS permission,
source limits, battery temperature location, heater/recovery and actual external
protection remain separate predicates. Installation assumptions do not become
manufacturer source facts.

The continuation's functional rule snapshot is 2.1.0. New optional versioned
scope/contracts select the additive behavior. Archived v1 evaluation dispatch
and existing default scheduled contracts remain available; the review packet
records exact reconstruction of the historical 67 passports and 31 selections,
not a retrospective rewrite of their meanings. The restricted safe validation
copy contains only seven allowed comparators and no protected corpus/archive;
its lint/data/build/test results are not a global-clean-checkout assertion.

The production Node `engineering-passport` entry exports the explicit sandbox
constructor, immutable context types and read-only isolated catalog reader. They
are deliberately absent from the browser engineering index. Functional
connections now consume exact source terminal groups and an explicit installed
circuit-rating witness; missing groups/protection remain unknown, while a
source-authorized fitted-rating contradiction remains adverse. Charging
acceptance composes the receiving battery's actual prerequisite checks instead
of an unconditional placeholder. These are group/point proofs, not pin-level
polarity or installation certification.

Single-phase AC-to-DC charging uses Pinput=Poutput/eta and
Irms=Pinput/(Vrms*explicit input PF). The charger-input current qualifier and
simultaneous source budget consume the same result. A DC equation, inversion
rating or different mode's assumed PF cannot supply missing charger input
context. Missing PF, leg relationship, source rating or programmed window
withholds the proof. Pass-through source routes begin at the declared shore
boundary; a supply-only shore input creates no fictitious battery charging role.

Official scalar consumers now require current content-bound verification rather
than a status label. Legacy project-authored numerical tests explicitly use the
existing test-only synthetic verifier after their test edits; that helper refuses
production IDs, preserves supplied stale/invalid events and creates no real
source decision or canonical write. Production parsers and evaluators remain the
same APIs under test. Verified labels with missing/stale content authority may
therefore be examined but withheld; the portable evidence schema permits that
necessary distinction. The historical replay receipt separately verifies the
unchanged archived unreviewed cohort results. No archived result is re-signed.

Continuous thermal guarantees now use source-bound, ordered fraction anchors
and an explicit source-owned linear-segment relationship. No interpolation or
extrapolation is inferred from a pair of numbers. Ambient limits, full-power
conditions and altitude shifts remain separate: outside a guaranteed reference
region means unknown unless a separate absolute bound establishes prohibition.
The same continuous-power consumer supplies output-current derivation and port
budgets. Original source assertions and unresolved peak qualifications remain.

Opt-in instantaneous contexts require one actual battery terminal voltage,
charger output within explicit programmed ceilings, and a shunt reading linked
to the same path current with explicit sense polarity. These project inputs do
not replace product ratings, energy nominal voltage or absorption setpoints.
Missing polarity or settings remain unknown. The checks use source-dependent
functional identities and retain provisional authority in official operation.

The regulated charger output port consumes the source-qualified charge-current
budget at the actual output voltage (P=VI). This derived budget does not replace
absolute input Voc/Isc, MPPT operating windows, tracker completeness or array
power/clipping rules. A point scenario must explicitly request charging output
power to include it in the simultaneous bus balance; an unspecified charging
route cannot stand for zero power or a complete positive balance.

Point-scoped Phase 5 handoff also retains explicitly requested charging output
power, even though it has no end-use demand endpoint. Phase 3 compares each
supplied functional output point with the complete coincident route total,
including downstream conversion losses; reserving a larger capacity is not an
actual dispatch. The same one-relative-binary64-unit encoding allowance used by
bus balance applies to that equation only. It grants no product/source rating.
