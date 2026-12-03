# Operational adequacy contract and authority

`operational-plan.v1` adds declared mode/window/source requirements to the same
Phase 4/5/3 pipeline. Phase4 emits delivered-load lower bounds, coincidence and
goals. They are not nominal battery requirements: selected path losses, SOC,
resource timing and acceptance are applied after exact product binding.
Minimum-output sizing gates remain visible but are design goals for this opt-in
contract; mandatory installed rating checks still evaluate each actual mode.
Existing input contracts and historical outputs retain their meanings.

The scheduler clones the installed input per exact event interval, propagates
power through the ordinary installed power consumer, derives actual converter
outputs and battery current internally, then calls the ordinary Phase3 evaluator.
No caller-supplied previous-run battery current establishes energy adequacy.
Intervals include exact starts/stops, startup duration, repeats and goal windows;
SOC/taper boundaries are solved analytically. 512 event boundaries is a bounded
CPU/trace budget for daily/weekly reference plans, not an electrical time step.
The algorithm rejects excess events rather than truncating a time horizon.
The squared event bound caps SOC subdivisions; revisit these resource limits
from measured workloads rather than manufacturer identity.

At the bus, generation offsets demand once. A deficit withdraws deficit/eta_dis
from storage; surplus accepts min(surplus, SOC-band current*voltage) and stores
accepted*eta_charge. Reserve and ceiling stop withdrawal/charge respectively.
Generation = delivered + curtailment + storage loss + internal battery change.
Demand = delivered + unmet service. Path conversion losses are separately traced
by the existing installed power equations. IEEE binary64 conservation tolerance
scales with energy and the documented event budget, never equipment capacity.

Electrical outcomes, model/objective attainment and evidence authority are
separate. A preferred energy shortfall does not discard a compatible candidate;
a mandatory operational goal failure rejects that precise requested operation.
A known electrical violation still blocks its mode. A computed sizing/remedy
number is not a verified hardware alternative. Alternatives must run the same
bound Phase4/5/3 evaluation before any claim of supported improvement.

Unknown baseline/idle, efficiency, SOC, reserve, source schedule or acceptance
never silently becomes zero, unity or full SOC. Scenario assumptions are named;
they do not become manufacturer ratings or source-review events. Solar resource
profiles are hypothetical/time-located inputs, never weather forecasts or uniform
24-hour nameplate production. Exact source identities and the existing immutable
sandbox authorization apply to all time evaluations and serializers.

Time evaluation reuses exact source-content checks only for evaluation-owned,
deeply immutable snapshots. The core clones before freezing; mutable caller
records and caller-frozen outer shells are never memoized. Checked identities
are scoped to the process-local context, not a global cache or approval flag.
Mutating nested input or changing catalog context still fails exact content
matching. This removes repeated whole-record encoding within one immutable
evaluation while preserving source-model binding and historical values.

Phase4 replaces legacy per-load sizing numbers with the maximum declared mode
power and derives each shared domain's maximum feasible scheduled coincidence.
It emits delivered-energy lower bounds and preserves each user's goal; these
bounds cannot establish a selected battery's usable energy. Missing schedule
power remains unknown. A source-owned minimum output rating is still enforced
by Phase3 on the actual dispatched operating point, even when the Phase5 sizing
constraint is a negotiable target.

The report separates available charging envelopes from actual SOC-limited
commands. Every mathematical dispatch interval, including full/tapered/zero
charging, runs the ordinary Phase3 evaluator. The aggregate electrical outcome
uses those actual commands; maximum-available envelope diagnostics remain in
`slices`. Preferred energy deficits retain the equipment. Mandatory goal failure
blocks that plan only. `model_attainment` is mathematical and conditional;
`attainment` additionally requires all applicable electrical predicates.
`decisions` includes the aggregate plan outcome alongside first-point details;
all remaining predicate proofs are in the report, with exact input snapshots.

Storage reserve dispatch is an ideal service cutoff used to quantify unmet
energy. It does not assert an installed controller, automatic load shedding or
BMS reserve setting. Users must intervene before the reported reserve time.
Each baseline identifies its actual source domain and explicit assumption; it
is added once to normal topology propagation. A zero hypothetical baseline is
never a source-qualified guarantee. At zero converter output the ordinary
functional consumer still requires a qualified idle bound and sufficient
allocated input. Typical-only observations do not establish a guaranteed bound.

Startup power propagates through every actual upstream path. Contiguous startup
occupancy on a shared device retains its earliest start; another appliance does
not reset duty. Recovery comes from complete earlier modeled device loading or
explicit pre-horizon duration **and** load fraction on an exclusively owned
path. Missing history stays unknown. Two simultaneous physical AC paths require
distinct canonical path IDs, one exact mode, complete source-owned shared
capacity inventory and loss-inclusive input currents. They never create a
second device's capacity.

The fitted-protector conductive-edge consumer is deliberately restricted to one
unconditional continuous-current constraint and a unique actual terminal route
owned by the witness consumer. A witness on an unrelated function or additional
unaccounted branch cannot establish that edge's current. Unsupported conditional
constraints retain UNKNOWN. The existing circuit-rating consumer remains the
owner of interruption, conductor/drop and protective-device semantics.

`evaluateInstalledOperationalAlternatives` evaluates declared alternative plans
against the identical bound catalog using the production evaluator. Hardware
changes require a new Phase5 binding; computed additional Wh/PV/hours alone are
requirements, not approved remedies. PV minimum STC is an unclipped aggregate
energy lower bound under the exact declared profile; timing, storage losses,
acceptance and all controller predicates can increase or withhold an installed
minimum. More storage extends finite duration without curing negative generation
balance. No source resource, engine availability or external weather is defaulted.

The normal typed input-current bridge now consumes qualified DC input-current
limits for converters and controlled chargers, as it already did for AC input.
The diagnostic must reproduce the requested input current at the same actual
voltage/output/efficiency point within one binary64 encoding unit; a check from a
different point cannot qualify it. Zero output requires an explicit baseline and
separate source-qualified idle proof. Missing point power is representable as
UNKNOWN and is removed from scheduler-owned point clones; stale template current
cannot become an overload finding for an unspecified load. Legacy complete
instantaneous inputs and historical outputs are unchanged. Real source baselines
must still identify the supplying domain; a current draw's supply/voltage meaning
cannot be inferred from a model family or from the system voltage class.

The event resource budget also bounds repetition expansion; empty profiles need
no expansion, and floating-point collapsed events cannot evade the CPU bound.
Results own their copied plan/assumption data, so later caller edits cannot
rewrite a completed explanation. Available source real power is bounded by the
explicit installed source W/A/voltage budget before charger allocation; AC RMS
current requires the exact input PF. Resource abundance is not itself an unsafe
charge command. Regulated output and subsequent SOC curtailment are separate
limits, and every actual command still passes normal mandatory checks.

Exact functional `power_path_id` opt-in also gates added per-path AC current traces
and disambiguation. The scheduler authors these typed IDs from the bound canonical
paths and active mode; no identifier text selects engineering behavior. Legacy
single-use point inputs keep their complete prior trace reconstruction while
retaining their ordinary mandatory mode checks. This preserves sealed non-plan
passports in addition to the frozen historical v1 replay.
