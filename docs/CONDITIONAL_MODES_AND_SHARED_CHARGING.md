# Conditional conversion, shared returns and current distribution

The backend property definitions remain the engineering authority. New mode
references bind exact facts in the source specification; no product name, UI
catalog, firmware name inferred from prose, or bidirectional port grants a mode.
Both the normal and reverse path must be explicitly prepared. Each direction
owns its terminal operating ranges, current ceiling, installed enablement,
version predicates and required interlocks. Missing source bounds remain unknown.
The source and receiving currents differ: `Pin=Pout/eta`, `Iin=Pin/Vin`.
An explicit effective efficiency assumption remains an installation/model input.
Named device settings can also jointly cap receiving current through an explicit
source-owned minimum relationship. This does not equate receiving current with
actual source current or reinterpret a normal-mode setting's label automatically.

A timed current without its duration is not a continuous rating. Recovery binds
the previous mode and its published transition policy. A cancellation skips rest
only when its separately bound policy says rest follows completed runs. Unknown
firmware, previous state or required rest remains unknown. Source qualification
and current content-bound authority still pass through the normal functional
evaluator: provisional source incompatibilities do not become authoritative NOs.

The `dc-return-network.v1` input describes explicit installed conductors, bonds
and chassis segments. Negative labels create no edges. Two independently checked
return loops must reach the same source-backed common terminal; actual source
current and receiving current use their own design envelopes. Every link needs
integrity, continuous capacity, resistance, an assumption reference and fault
coordination. Endpoints belong to a physical product terminal or an explicitly
hypothetical external terminal. AC neutral and protective earth are not DC return.
Fault qualification reuses `CircuitRatingWitness`; a chassis or mechanical switch
cannot supply protective-device interruption. This bounded witness does not
establish full time-current clearing, conductor I²t coordination or certification.

`operational-plan.v2` opts into explicit shared-bus control. Existing v1 plans
retain their replay behavior and reject the new control field. The same production
energy trajectory includes control-window boundaries and caps accepted battery
current before applying charge efficiency. The actual dispatched intervals then
pass through the normal installed evaluation and a Kirchhoff balance:

`I_battery=(P_sources_dispatched-P_bus_loads)/V_bus`.

Available source power is capacity, not a command. Concurrent loads consume
current on their own branch. SOC taper, charge-disable and control ceilings may
curtail source delivery; that mathematical dispatch is permissible only with
explicit installed monitoring, charger cooperation, load-step and BMS response.
Different voltage targets/stages never imply cooperation. A lower regulator
target contributes zero only with the stated reverse-blocking premise; otherwise
the contribution is unresolved. Manufacturer current/thermal limits, supply
power budgets, conversion losses and fitted protection remain independent checks.
Admission retains unchanged, accepted configuration-range statements with their
conditions even when no guaranteed delivered-current rating is available. Such
settings and an installed AC acceptance window are not prerequisites for cataloging
an otherwise useful inverter/charger. Its charging operating point still requires
the normal complete current, voltage, thermal, source-power and protection checks;
a retained configuration span never substitutes for those missing permissions.
The scalar acceptance API likewise treats excess capacity as a control dependency
until an actual shared-bus operating point establishes delivery.

Headroom preferences are diagnostic recommendations attached to exact hard
predicates. Fractional headroom is `(limit-actual)/limit`; an absolute gap supports
temperature preferences without ratios to degrees Celsius. Missing duty authority
cannot be repaired by margin. A 300 A continuous rating at 285 A satisfies its hard
current predicate while missing a 20% preferred reserve. Recommendations never
change mandatory truth, engineering permission or a system safety classification.

Current-content legacy reconciliation is an opt-in private audit ledger, distinct
from original product approval, canonical creation, role acceptance and content
verification. `LegacyReviewService` reuses the existing provenance preview and
review contract. Its CAS covers an immutable event chain. An exclusive per-product
lock serializes writers; atomic rename publishes a complete updated ledger.
Retries/Windows replacement policy remain owned by `file-replacement.ts`. The
service never writes canonical content and never fabricates missing original
receipts. Current source editions and installed-revision restrictions belong in
the attributable review rationale and reviewed artifact hashes. A concurrent
canonical writer is outside this service's lock; a fresh preview is checked before
publication and every later consumer must independently check the content binding.
Set `INGESTION_LEGACY_REVIEW_ROOT` to opt in through the production local API;
without it the new route returns unavailable. The normal origin and request-size
boundaries apply. No UI workflow or automatic verification is added.
