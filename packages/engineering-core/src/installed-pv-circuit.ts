import { evaluateCircuitRatingWitness } from './circuit-rating-witness.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { WholeSystemEvaluationInput } from './engineering-passport-contracts.js';
import type { InstalledPvScenario } from './installed-pv-bridge.js';
import {
  assertEvaluationContext,
  canUseEngineeringPath,
  type EngineeringEvaluationContext,
} from './evaluation-authority.js';
import {
  scopedFunctionalCheckStatus,
  evaluateFunctionalEngineering,
} from './functional-engineering-evaluation.js';
import { passportDigest, serializePassportValue } from './portable-json.js';

export interface PvPole {
  instance_id: string;
  port_id: string;
  polarity: 'positive' | 'negative';
}
export interface InstalledPvCircuit {
  version: 'installed-pv-circuit.v1';
  wires: readonly {
    id: string;
    string_id: string;
    from: PvPole;
    to: PvPole;
    /** Explicit hypothetical installation inputs, not manufacturer specifications
     * or an imported standards ampacity. Resistance is for this whole conductor. */
    ampacity_a?: number;
    voltage_rating_v?: number;
    resistance_ohm?: number;
    assumption_id?: string;
  }[];
  maximum_string_drop_v?: number;
  /** A real exact component/function witness is required. An ordinary contact,
   * carry-current rating or a project label cannot supply interrupting authority. */
  overcurrent_devices?: readonly {
    string_id: string;
    instance_id: string;
    relationship_id: string;
    protection_id: string;
    prospective_fault_a: number;
  }[];
}
/** New opt-in circuit proof reuses the authoritative functional array consumer.
 * It adds actual two-pole wiring/installation budgets, not a second PV model.
 * Legacy v2 bindings and their old envelope/replay semantics remain unchanged. */
export function evaluateInstalledPvCircuit(
  input: WholeSystemEvaluationInput,
  catalog: readonly ComponentLibraryRecord[],
  scenario: InstalledPvScenario,
  evaluationContext?: EngineeringEvaluationContext,
) {
  assertEvaluationContext(evaluationContext, catalog, input.evaluation_provenance);
  const circuit = scenario.circuit;
  if (!circuit || circuit.version !== 'installed-pv-circuit.v1')
    throw new TypeError('Explicit versioned PV circuit required');
  serializePassportValue(circuit);
  if (
    Object.keys(scenario).some(
      (k) =>
        !['version', 'controller_instance_id', 'module_instances', 'pv', 'circuit'].includes(k),
    )
  )
    throw new TypeError('Closed PV circuit scenario required');
  const context = input.requirements.functional_engineering;
  const instances = input.architecture.installation.component_instances ?? [];
  const controllerUse = context?.uses.find(
    (u) => u.instance_id === scenario.controller_instance_id,
  );
  const array = context?.arrays?.find((a) => a.controller_use_id === controllerUse?.id);
  if (!context || !controllerUse || !array)
    throw new TypeError('PV circuit requires the same installed functional array');
  if (
    scenario.pv.strings.length !== array.strings.length ||
    new Set(scenario.pv.strings.map((s) => s.id)).size !== scenario.pv.strings.length
  )
    throw new TypeError('Exact complete PV string inventory required');
  // v3 proves a single explicit cell operating point, never a year-round thermal
  // envelope. A duplicate legacy envelope must not claim colder/hotter coverage
  // than the actual functional consumer has evaluated.
  const cells = [
    scenario.pv.cell_min_c,
    scenario.pv.cell_max_c,
    scenario.pv.start_cell_c,
    scenario.pv.restart_cell_c,
  ];
  if (
    array.cell_temperature_c !== undefined &&
    cells.some((c) => c !== undefined && c !== array.cell_temperature_c)
  )
    throw new TypeError('PV circuit point differs from retained envelope temperature scope');
  if (
    scenario.pv.irradiance_w_m2 !== array.irradiance_w_m2 ||
    scenario.pv.spectrum !== array.spectrum ||
    scenario.pv.current_upper_factors?.isc !== array.current_upper_factors?.isc ||
    scenario.pv.current_upper_factors?.imp !== array.current_upper_factors?.imp
  )
    throw new TypeError('Conflicting PV functional/reference conditions');

  const closed = (v: object, keys: string[]) => {
    if (Object.keys(v).some((k) => !keys.includes(k)))
      throw new TypeError('Closed PV circuit fields required');
  };
  closed(circuit, ['version', 'wires', 'maximum_string_drop_v', 'overcurrent_devices']);
  const nonnegative = (v: number | undefined) => v === undefined || (Number.isFinite(v) && v >= 0);
  if (!nonnegative(circuit.maximum_string_drop_v)) throw new TypeError('Invalid PV drop budget');
  for (const w of circuit.wires) {
    closed(w, [
      'id',
      'string_id',
      'from',
      'to',
      'ampacity_a',
      'voltage_rating_v',
      'resistance_ohm',
      'assumption_id',
    ]);
    if (
      !w.id ||
      !w.string_id ||
      !nonnegative(w.resistance_ohm) ||
      !nonnegative(w.ampacity_a) ||
      !nonnegative(w.voltage_rating_v)
    )
      throw new TypeError('Invalid PV wire budget');
    for (const pole of [w.from, w.to]) {
      closed(pole, ['instance_id', 'port_id', 'polarity']);
      if (!pole.instance_id || !pole.port_id || !['positive', 'negative'].includes(pole.polarity))
        throw new TypeError('Explicit PV pole identity required');
    }
  }
  const devices = circuit.overcurrent_devices ?? [];
  if (new Set(devices.map((d) => d.string_id)).size !== devices.length)
    throw new TypeError('Duplicate PV protective witness');
  for (const d of devices) {
    closed(d, [
      'string_id',
      'instance_id',
      'relationship_id',
      'protection_id',
      'prospective_fault_a',
    ]);
    if (
      !array.strings.some((s) => s.id === d.string_id) ||
      !d.instance_id ||
      !d.relationship_id ||
      !d.protection_id ||
      !Number.isFinite(d.prospective_fault_a) ||
      d.prospective_fault_a <= 0
    )
      throw new TypeError('Invalid PV protective witness');
  }
  if (new Set(circuit.wires.map((w) => w.id)).size !== circuit.wires.length)
    throw new TypeError('Duplicate PV wire identity');
  if (Object.keys(scenario.module_instances).some((id) => !array.strings.some((s) => s.id === id)))
    throw new TypeError('Unrelated circuit inventory');
  if (circuit.wires.some((w) => !array.strings.some((s) => s.id === w.string_id)))
    throw new TypeError('Unrelated wire circuit');
  const seen = new Set<string>();
  for (const s of array.strings) {
    const nominal = scenario.pv.strings.find((n) => n.id === s.id),
      members = scenario.module_instances[s.id];
    if (
      !nominal ||
      !members ||
      members.length !== nominal.series_count ||
      members.length !== s.module_instance_ids.length ||
      members.some((m, i) => m.instance_id !== s.module_instance_ids[i]) ||
      nominal.tracker_id !== s.tracker_id ||
      nominal.terminal_id !== s.terminal_id
    )
      throw new TypeError('Circuit/functional/nominal physical inventory differs');
    for (const m of members) {
      if (seen.has(m.instance_id)) throw new TypeError('PV physical member reused');
      seen.add(m.instance_id);
      const r = catalog.find(
        (r) => r.id === instances.find((i) => i.id === m.instance_id)?.component_id,
      );
      if (
        !r ||
        r.id !== nominal.module_id ||
        !r.ports?.some((p) => p.id === m.port_id && p.domain === 'dc' && p.direction === 'output')
      )
        throw new TypeError('Exact PV product/model/output port required');
    }
  }
  const functional = evaluateFunctionalEngineering(context, instances, catalog, evaluationContext);
  if (
    catalog.find(
      (r) => r.id === instances.find((i) => i.id === scenario.controller_instance_id)?.component_id,
    )?.id !== scenario.pv.controller_id
  )
    throw new TypeError('Exact controller model binding required');
  const checks: {
    id: string;
    truth: 'YES' | 'NO' | 'UNKNOWN';
    status: 'satisfied' | 'blocked' | 'unresolved';
    reason: string;
    inputs: unknown;
  }[] = [];
  const add = (
    id: string,
    test: boolean | undefined,
    reason: string,
    inputs: unknown,
    authoritative = true,
  ) =>
    checks.push({
      id,
      truth: test === undefined ? 'UNKNOWN' : test ? 'YES' : 'NO',
      status: !authoritative || test === undefined ? 'unresolved' : test ? 'satisfied' : 'blocked',
      reason,
      inputs,
    });
  const pole = (
    instance_id: string,
    port_id: string,
    polarity: 'positive' | 'negative',
  ): PvPole => ({ instance_id, port_id, polarity });
  const pair = (a: PvPole, b: PvPole) =>
    serializePassportValue(
      [a, b].sort((x, y) => (serializePassportValue(x) < serializePassportValue(y) ? -1 : 1)),
    );
  const recordFor = (id: string) =>
    catalog.find((r) => r.id === instances.find((i) => i.id === id)?.component_id);
  const factsAuthorized = (ids: readonly string[]) =>
    ids.every((id) =>
      catalog.some(
        (r) =>
          r.engineering_profile?.source_specification?.facts.some((f) => f.id === id) &&
          canUseEngineeringPath(
            r,
            'engineering_profile.source_specification.facts.' + id,
            evaluationContext,
          ),
      ),
    );
  const physicalInventory = [];
  for (const s of array.strings) {
    if (!s.terminal_id || !s.tracker_id)
      throw Error('Installed circuit requires a specific controller terminal and tracker');
    const members = scenario.module_instances[s.id]!;
    const expected = [
      pair(
        pole(scenario.controller_instance_id, s.terminal_id, 'negative'),
        pole(members[0]!.instance_id, members[0]!.port_id, 'negative'),
      ),
    ];
    for (let i = 1; i < members.length; i++)
      expected.push(
        pair(
          pole(members[i - 1]!.instance_id, members[i - 1]!.port_id, 'positive'),
          pole(members[i]!.instance_id, members[i]!.port_id, 'negative'),
        ),
      );
    expected.push(
      pair(
        pole(members.at(-1)!.instance_id, members.at(-1)!.port_id, 'positive'),
        pole(scenario.controller_instance_id, s.terminal_id, 'positive'),
      ),
    );
    const wires = circuit.wires.filter((w) => w.string_id === s.id),
      actual = wires.map((w) => pair(w.from, w.to));
    const topology =
      actual.some((e) => !expected.includes(e)) || new Set(actual).size !== actual.length
        ? false
        : expected.every((e) => actual.includes(e))
          ? true
          : undefined;
    const portAuthority = [
      { instance_id: scenario.controller_instance_id, port_id: s.terminal_id },
      ...members,
    ].every((m) => {
      const r = recordFor(m.instance_id);
      return !!r && canUseEngineeringPath(r, 'ports.' + m.port_id, evaluationContext);
    });
    add(
      s.id + '.two_pole_topology',
      topology,
      'Compare explicit positive/negative series links and both parallel landing endpoints; membership alone is not wiring',
      { expected, actual },
      portAuthority,
    );
    const voc = functional.calculations.find((c) => c.id === array.id + '.' + s.id + '.voc');
    const electricalInput = voc?.inputs as { stringIsc?: number } | undefined;
    const current =
      electricalInput?.stringIsc !== undefined && array.current_upper_factors
        ? electricalInput.stringIsc * array.current_upper_factors.isc
        : undefined;
    const voltage = voc?.value,
      authorized = voc ? factsAuthorized(voc.fact_ids) : false;
    let resistance = 0,
      complete = true;
    for (const w of wires) {
      const assumption = input.assumptions.find((a) => a.id === w.assumption_id);
      if (!assumption || w.resistance_ohm === undefined) complete = false;
      else if (w.resistance_ohm < 0 || !Number.isFinite(w.resistance_ohm))
        throw new TypeError('Invalid explicit wire resistance');
      else resistance += w.resistance_ohm;
      if (!Number.isFinite(resistance)) throw new TypeError('Nonfinite PV loop resistance');
      add(
        w.id + '.ampacity',
        current === undefined || w.ampacity_a === undefined || !assumption
          ? undefined
          : current <= w.ampacity_a,
        'Apply exact scenario current envelope to the explicit installed conductor ampacity assumption',
        {
          current_a: current ?? null,
          ampacity_a: w.ampacity_a ?? null,
          assumption_id: w.assumption_id ?? null,
        },
        authorized,
      );
      add(
        w.id + '.voltage',
        voltage === undefined || w.voltage_rating_v === undefined || !assumption
          ? undefined
          : voltage <= w.voltage_rating_v,
        'Wire voltage rating must cover the qualified complete string Voc',
        { voc_v: voltage ?? null, wire_rating_v: w.voltage_rating_v ?? null },
        authorized,
      );
    }
    const drop =
      topology === true && complete && current !== undefined ? current * resistance : undefined;
    add(
      s.id + '.voltage_drop',
      drop === undefined || circuit.maximum_string_drop_v === undefined
        ? undefined
        : drop <= circuit.maximum_string_drop_v,
      'DeltaV_upper = explicit current envelope * sum(explicit loop conductor resistance); no copper resistivity or drop margin default',
      {
        current_a: current ?? null,
        resistance_ohm: complete ? resistance : null,
        drop_upper_v: drop ?? null,
        maximum_drop_v: circuit.maximum_string_drop_v ?? null,
      },
      authorized,
    );
    const ocpd = circuit.overcurrent_devices?.find((d) => d.string_id === s.id);
    const r = ocpd ? recordFor(ocpd.instance_id) : undefined;
    // Only construct a concrete protection budget when every wire rating is
    // present and usable. The per-wire checks retain any explicit zero or
    // undersized rating; omitted voltage is unknown, never a zero-volt rating.
    const usableRatings = (ratings: readonly (number | undefined)[]): ratings is number[] =>
      ratings.length > 0 && ratings.every((rating) => rating !== undefined && rating > 0);
    const ampacities = wires.map((w) => w.ampacity_a);
    const voltageRatings = wires.map((w) => w.voltage_rating_v);
    const witness =
      ocpd &&
      topology === true &&
      complete &&
      usableRatings(ampacities) &&
      usableRatings(voltageRatings) &&
      circuit.maximum_string_drop_v !== undefined
        ? {
            version: 'circuit-rating-witness.v1' as const,
            protective_instance_id: ocpd.instance_id,
            relationship_id: ocpd.relationship_id,
            protection_id: ocpd.protection_id,
            domain: 'dc' as const,
            prospective_fault_a: ocpd.prospective_fault_a,
            conductor_ampacity_a: Math.min(...ampacities),
            conductor_voltage_rating_v: Math.min(...voltageRatings),
            loop_resistance_ohm: resistance,
            maximum_drop_v: circuit.maximum_string_drop_v,
            assumption_id: wires[0]!.assumption_id!,
            rationale:
              'Explicit installed PV circuit conductor/fault context; no publisher cable rating or standards margin inferred',
          }
        : undefined;
    const protection = evaluateCircuitRatingWitness(witness, voltage, current, instances, catalog);
    const sourceAuthority =
      !!r &&
      canUseEngineeringPath(r, 'protection', evaluationContext) &&
      canUseEngineeringPath(
        r,
        'conductive_relationships.' + ocpd!.relationship_id,
        evaluationContext,
      );
    add(
      s.id + '.external_ocpd',
      protection.supported,
      protection.reason,
      protection.inputs,
      sourceAuthority && authorized,
    );
    for (const m of members) {
      const r = recordFor(m.instance_id)!;
      physicalInventory.push({
        string_id: s.id,
        ...m,
        component_id: r.id,
        manufacturer: r.manufacturer ?? null,
        model: r.model ?? null,
        manufacturer_revision: r.manufacturer_revision ?? null,
      });
    }
  }
  const relevant = functional.checks.filter(
    (c) => c.subject === array.id || c.subject === controllerUse.id,
  );
  const status =
    checks.some((c) => c.status === 'blocked') ||
    relevant.some(
      (c) => scopedFunctionalCheckStatus(c, functional.version, evaluationContext) === 'blocked',
    )
      ? 'BLOCKED'
      : checks.length &&
          checks.every((c) => c.status === 'satisfied') &&
          relevant.length &&
          relevant.every(
            (c) =>
              scopedFunctionalCheckStatus(c, functional.version, evaluationContext) === 'satisfied',
          )
        ? 'ELIGIBLE'
        : 'UNRESOLVED';
  const body = {
    ...(evaluationContext ? { evaluation_provenance: evaluationContext.provenance } : {}),
    version: 'installed-pv-binding.v3' as const,
    input,
    catalog,
    scenario,
    physical_inventory: physicalInventory,
    envelope_scope: 'inventory-bound-functional-circuit' as const,
    envelope: null,
    functional,
    circuit_checks: checks,
    status,
    reason_codes: [
      ...checks.filter((c) => c.status !== 'satisfied').map((c) => c.id + ':' + c.status),
      ...relevant
        .filter(
          (c) =>
            scopedFunctionalCheckStatus(c, functional.version, evaluationContext) !== 'satisfied',
        )
        .map(
          (c) => c.id + ':' + scopedFunctionalCheckStatus(c, functional.version, evaluationContext),
        ),
    ].sort(),
  };
  return JSON.parse(serializePassportValue(body)) as typeof body;
}

export function bindInstalledPvCircuit(
  input: WholeSystemEvaluationInput,
  catalog: readonly ComponentLibraryRecord[],
  scenario: InstalledPvScenario,
  evaluationContext?: EngineeringEvaluationContext,
) {
  const body = evaluateInstalledPvCircuit(input, catalog, scenario, evaluationContext);
  const status = body.status;
  const digest = passportDigest(body);
  if (input.requirements.mandatory_conditions?.some((c) => c.id === 'installed_pv'))
    throw new TypeError('PV gate already bound');
  const bound_input = JSON.parse(
    serializePassportValue({
      ...input,
      requirements: {
        ...input.requirements,
        pv_circuits: [...(input.requirements.pv_circuits ?? []), scenario],
        mandatory_conditions: [
          ...(input.requirements.mandatory_conditions ?? []),
          ...(status === 'ELIGIBLE'
            ? []
            : [
                {
                  id: 'installed_pv',
                  subject_id: scenario.controller_instance_id,
                  artifact_digest: digest,
                  status: status === 'BLOCKED' ? 'blocked' : 'unresolved',
                  reason_codes: body.reason_codes,
                },
              ]),
        ],
      },
    }),
  ) as WholeSystemEvaluationInput;
  return { ...(JSON.parse(serializePassportValue(body)) as typeof body), digest, bound_input };
}
