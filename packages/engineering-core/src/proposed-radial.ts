import type { SourceGroundedFact } from './source-grounded-draft.js';
import type { FunctionalEngineeringCheck } from './engineering-functions.js';
import { conversionInputPower, directPowerToCurrent } from './calculations.js';
import type { ComponentLibraryRecord } from './component-library.js';
import type { InstalledCircuitWitness } from './installed-circuit.js';
import {
  passiveRelationshipMatches,
  type FittedRouteRefinement,
} from './fitted-route-refinement.js';
import type { InstalledPowerBinding } from './installed-power-topology.js';
import type { FittedWiringHandoff } from './product-selection-handoff.js';
import type { ProductSelectionResult } from './product-selection-contracts.js';
import type { ProposedDesignRequest, RequestedOperation } from './proposed-design.js';
import { canUseEngineeringPath } from './evaluation-authority.js';
import { proposedProtection } from './authored-protection.js';
import { sameEngineeringValue } from './engineering-value.js';
import { qualifyEngineeringProperty } from './qualified-engineering-properties.js';

function tentative(record: ComponentLibraryRecord) {
  const d = record.engineering_profile?.source_specification;
  if (record.verification_status !== 'unverified' || !d || record.circuit_protection) return;
  const inferred = proposedProtection(d);
  const shape = inferred?.topology;
  return inferred?.role === record.product_role &&
    shape &&
    sameEngineeringValue(record.ports, shape.ports) &&
    sameEngineeringValue(record.conductive_relationships, shape.conductive_relationships) &&
    sameEngineeringValue(record.protection ?? null, shape.protection ?? null)
    ? inferred
    : undefined;
}

// A protection requirement names a function on an electrical boundary.
// The project cannot nominate a component, binding, relationship or route.
// Design limits and proposed cable sections are independent of a demand.
type Circuit = {
  device: 'fuse' | 'breaker';
  budget_a?: number;
  working_voltage_v?: InstalledCircuitWitness['working_voltage_v'];
  maximum_drop_v?: number;
  fault?: Omit<NonNullable<InstalledCircuitWitness['fault']>, 'feed_endpoints' | 'basis_id'>;
  source_lead?: Pick<InstalledCircuitWitness['runs'][number], 'outgoing' | 'return_leg'>;
  runs?: readonly Pick<InstalledCircuitWitness['runs'][number], 'outgoing' | 'return_leg'>[];
  poles_in_series?: number;
  holder_mounting?: string;
};
export interface RadialService {
  assumption_id: string;
  input?: Circuit;
  output?: Circuit;
  isolation?: 'open' | 'closed';
  operating_voltage_v?: number;
  duration_h?: number;
}
type Decision = {
  covered_by?: { id: string; truth: 'YES' | 'NO' };
  id: string;
  truth: 'YES' | 'NO' | 'UNKNOWN';
  reason: string;
  evidence: string[];
};
type Equipment = ProposedDesignRequest['equipment'];
type Segment = FittedRouteRefinement['segments'][number];

export function radialDemand(request: ProposedDesignRequest, house: number | undefined) {
  const service = request.radial_service!;
  const { loads, charging_sources, storage } = request.design.requirements;
  if (
    loads.length !== 1 ||
    !storage?.required ||
    charging_sources.length ||
    request.solar ||
    request.supply?.length ||
    !request.design.assumptions.some((a) => a.id === service.assumption_id && a.statement.trim())
  )
    throw Error(
      'Radial service requires one storage-fed conversion demand and an explicit project assumption',
    );
  const load = loads[0]!;
  const ac = load.domain.kind === 'ac';
  const role = ac ? 'inverter' : 'dc_conversion';
  const op = request.role_operations?.[role];
  const inputV = service.operating_voltage_v ?? house;
  const outputV = load.domain.nominal_voltage_v;
  const power = load.required_power_w;
  const eta = op?.efficiency_assumption;
  if (request.equipment.some((p) => request.operations?.[p.id]))
    throw Error('Use role operations for a generated radial service');
  if (service.isolation && !['open', 'closed'].includes(service.isolation))
    throw Error('Unknown isolation state');
  for (const spec of [service.input, service.output]) {
    if (spec && !['fuse', 'breaker'].includes(spec.device))
      throw Error('Unknown protective device requirement');
    if (
      spec?.working_voltage_v &&
      !(spec.working_voltage_v.min > 0 && spec.working_voltage_v.max >= spec.working_voltage_v.min)
    )
      throw Error('Invalid circuit voltage range');
  }
  for (const value of [
    service.duration_h,
    service.operating_voltage_v,
    service.input?.budget_a,
    service.output?.budget_a,
  ])
    if (value !== undefined && (!Number.isFinite(value) || value <= 0))
      throw Error('Expected a positive finite operating point');
  // No fallback from a typical or unloaded figure. Feed the same demand to the
  // ordinary port evaluator and to the project budget, even if one is unknown.
  const supply =
    eta?.rationale.trim() && power !== undefined
      ? conversionInputPower(power, eta.fraction)
      : undefined;
  if (supply && !supply.ok) throw Error('Invalid conversion assumption');
  const inputPower = supply?.value;
  const draw =
    inputPower !== undefined && inputV !== undefined
      ? directPowerToCurrent({ powerW: inputPower, voltageV: inputV })
      : undefined;
  if (draw && !draw.ok) throw Error('Invalid conversion assumption');
  const input = draw?.ok ? draw.value : undefined;
  const apparent =
    power !== undefined &&
    op?.power_factor !== undefined &&
    op.power_factor > 0 &&
    op.power_factor <= 1
      ? power / op.power_factor
      : undefined;
  const magnitude = ac ? apparent : power;
  const output =
    outputV !== undefined && magnitude !== undefined
      ? directPowerToCurrent({ powerW: magnitude, voltageV: outputV })
      : undefined;
  const current = output?.ok ? output.value.currentA : undefined;
  const decisions: Decision[] = [];
  const budget = (side: string, amps?: number, max?: number) => {
    if (max === undefined) return;
    decisions.push({
      id: side + '.budget',
      truth: amps === undefined ? 'UNKNOWN' : amps > max ? 'NO' : 'YES',
      reason:
        amps === undefined
          ? 'Missing load, voltage, power factor or modeled efficiency'
          : String(amps) + ' A against project limit ' + max + ' A',
      evidence: [load.id, service.assumption_id],
    });
  };
  budget('input', input?.currentA, service.input?.budget_a);
  budget('output', current, service.output?.budget_a);
  if (service.duration_h !== undefined)
    decisions.push({
      id: 'mission.endurance',
      truth: 'UNKNOWN',
      reason:
        'Require usable energy, initial state, loss and reserve model, operating trajectory and applicable cutoffs. Nominal storage alone cannot prove duration.',
      evidence: [load.id, service.assumption_id],
    });
  const condition = (kind: string, given?: RequestedOperation): RequestedOperation | undefined => {
    if (kind !== role && kind !== 'storage') return given;
    const storageUse = kind === 'storage';
    const derived: Partial<RequestedOperation> = storageUse
      ? {
          mode: 'discharge',
          direction: 'forward',
          current_a: input?.currentA,
          output_voltage_v: inputV,
        }
      : {
          mode: ac ? 'inversion' : 'conversion',
          direction: 'forward',
          input_voltage_v: inputV,
          output_voltage_v: outputV,
          output_power_w: power,
          current_a: current,
          ...(ac ? { apparent_power_va: apparent, frequency_hz: load.domain.frequency_hz } : {}),
        };
    const result = { conditions: [], ...given };
    for (const [k, v] of Object.entries(derived)) {
      const declared = given?.[k as keyof RequestedOperation];
      if (declared !== undefined && v !== declared)
        throw Error('Conflicting or ungrounded radial declaration ' + k);
      if (v !== undefined) Object.assign(result, { [k]: v });
    }

    return result;
  };
  return {
    condition,
    decisions,
    point: {
      load_id: load.id,
      house_class_v: house,
      input_voltage_v: inputV,
      output_voltage_v: outputV,
      output_power_w: power,
      output_current_a: current,
      modeled_efficiency: eta,
      input_power_w: inputPower,
      input_current_a: input?.currentA,
      duration_h: service.duration_h,
      modeled_conversion_input_wh:
        service.duration_h && inputPower !== undefined
          ? service.duration_h * inputPower
          : undefined,
    },
  };
}

// A passive holder has two separate contact paths. It accompanies a fuse,
// never a conducting shortcut across it. Physical seating and listing are
// left to the installed circuit evaluator.
function witness(
  record: ComponentLibraryRecord,
  domain: string,
  kind: string,
  state?: RadialService['isolation'],
) {
  if (record.product_role !== kind) return;
  const ports = record.ports?.filter((p) => p.domain === domain) ?? [];
  const rels = record.conductive_relationships ?? [];
  const proposal = tentative(record);
  const declaration =
    record.engineering_profile?.source_specification?.product.role_proposal?.protection ?? proposal;
  if (
    record.power_paths?.length ||
    record.integral_source_protection?.length ||
    record.capabilities?.some((c) => c.type === 'generation' || c.type === 'energy_storage')
  )
    return;
  if (kind === 'fuse_holder') {
    if (
      declaration?.use !== 'passive' ||
      !declaration.domains.some((d) => d === domain) ||
      declaration.poles !== 1 ||
      record.protection?.instances.length ||
      rels.length !== 2
    )
      return;
    const pairs = rels.map((r) =>
      ports.filter((p) => r.participants.some((k) => k.kind === 'port' && k.id === p.id)),
    );
    if (ports.length !== 4 || pairs.some((p) => p.length !== 2) || new Set(pairs.flat()).size !== 4)
      return;
    return { ports: [], relationships: rels.map((r) => r.id) };
  }
  const rel = rels[0];
  if (
    !rel ||
    rels.length !== 1 ||
    ports.length !== 2 ||
    ports.some((p) => p.direction !== 'bidirectional')
  )
    return;
  if (!passiveRelationshipMatches(record, ports[0]!.id, ports[1]!.id, rel.id)) return;
  const ends = ports.map((p) => p.id).sort();
  if (kind === 'disconnect') {
    const sw = record.switching;
    if (!state || !sw?.controlled_relationship_ids.includes(rel.id)) return;
    const configs = sw.configurations.filter(
      (c) => c.active_relationship_ids.includes(rel.id) === (state === 'closed'),
    );
    if (
      configs.length !== 1 ||
      !sw.configurations.some(
        (c) => c.active_relationship_ids.includes(rel.id) !== (state === 'closed'),
      )
    )
      return;
    return { ports: ends, relationships: [rel.id], configuration: configs[0]!.id };
  }
  if (
    record.switching ||
    declaration?.use === 'supplemental' ||
    (declaration && (!declaration.domains.some((d) => d === domain) || declaration.poles !== 1)) ||
    !(
      declaration?.use === 'primary' ||
      declaration?.use === 'proposed' ||
      record.circuit_protection?.kind === kind
    ) ||
    !record.protection?.instances.some(
      (p) =>
        p.application === 'external_circuit' &&
        p.function === 'overcurrent' &&
        p.target?.kind === 'conductive_relationship' &&
        p.target.id === rel.id,
    )
  )
    return;
  return { ports: ends, relationships: [rel.id] };
}

// Establish permission to compare the face marking only. Earlier, unspecified
// exclusions and competing restrictions are never reinterpreted as permission.
function referenceMarking(f: SourceGroundedFact) {
  return (
    f.disposition === 'retained_source_fact' &&
    f.engineering_use === 'source_support_only' &&
    f.scope?.restrictions.length === 1 &&
    f.scope.restrictions[0]?.reason === 'marking_only'
  );
}
// Compare a requested point with the literal DC markings independently.
// A numeric relation to a printed range or rating is not evidence that a
// setting exists, that the converter regulates under load or that this
// installation can deliver the marked output continuously.
function compareConverterMarkings(
  record: ComponentLibraryRecord,
  point: ReturnType<typeof radialDemand>['point'],
  assumption: string,
  checks: readonly FunctionalEngineeringCheck[],
): Decision[] {
  const spec = record.engineering_profile?.source_specification;
  if (!spec) return [];
  return (
    [
      ['input_voltage_range', 'input', point.input_voltage_v, 'V', 'operating', 'input_voltage'],
      [
        'output_voltage_range',
        'output',
        point.output_voltage_v,
        'V',
        'operating',
        'output_voltage',
      ],
      ['output_current', 'output', point.output_current_a, 'A', 'rated', 'current'],
      ['output_power', 'output', point.output_power_w, 'W', 'rated', 'real_power'],
    ] as const
  ).map(([quantity, direction, request, unit, basis, predicate]) => {
    const rows = spec.facts.filter(
      (f) =>
        f.quantity === quantity &&
        f.direction === direction &&
        f.mode === 'dc_conversion' &&
        f.electrical_domain === 'dc',
    );
    const f = rows.length === 1 ? rows[0] : undefined;
    const value = f?.normalized.value;
    const evidence = [
      record.id,
      assumption,
      ...rows.flatMap((x) => [x.id, x.source_id, x.locator]),
    ];
    const id = 'conversion.marking.' + quantity;

    // A plate is an independent diagnostic when it exists. It is not a
    // second mandatory source for a point already tested using stronger
    // admitted evidence. Leave the literal plate result unknown, link the
    // actual comparison (including adverse outcomes), and never synthesize
    // markings from conditioned operation. A named plate still stands on
    // its own even if the two comparisons disagree.
    const operating = spec.facts.filter(
      (x) =>
        x.quantity === quantity &&
        x.direction === direction &&
        x.electrical_domain === 'dc' &&
        (x.mode === 'all' || x.mode === 'dc_conversion'),
    );
    const candidate = operating.length === 1 ? operating[0] : undefined;
    if (
      request !== undefined &&
      candidate &&
      candidate.basis === (basis === 'rated' ? 'continuous' : 'operating') &&
      candidate.normalized.unit === unit &&
      !candidate.unresolved_conditions.length &&
      candidate.engineering_use !== 'source_support_only'
    ) {
      const witness = checks.filter(
        (c) => c.subject === 'dc_conversion' && c.id === 'dc_conversion.' + predicate,
      );
      const actual = witness.length === 1 ? witness[0] : undefined;
      if (!rows.length) evidence.push(candidate.id, candidate.source_id, candidate.locator);
      const applicable = actual?.rating_applicability;
      const source = applicable?.ratings.find((x) => x.fact_id === candidate.id);
      if (
        actual &&
        actual.authority?.kind === 'admitted_source' &&
        actual.authority.component_ids.includes(record.id) &&
        actual.authority.source_fact_ids.includes(candidate.id) &&
        actual.inputs &&
        typeof actual.inputs === 'object' &&
        'actual' in actual.inputs &&
        actual.inputs.actual === request &&
        applicable?.selected_fact_ids.length === 1 &&
        applicable.selected_fact_ids[0] === candidate.id &&
        source?.state === 'applied' &&
        source.basis === candidate.basis &&
        sameEngineeringValue(source.publication, candidate.normalized) &&
        actual.truth !== 'UNKNOWN'
      ) {
        return {
          id,
          truth: 'UNKNOWN',
          covered_by: { id: actual.id, truth: actual.truth },
          evidence: [record.id, assumption, candidate.id, candidate.source_id, candidate.locator],
          reason:
            'No independent ' +
            quantity +
            ' marking asserted. Requested ' +
            request +
            ' ' +
            unit +
            ' already evaluated by ' +
            actual.id +
            ' (' +
            actual.truth +
            ') under its own conditions. No separate marking required.',
        };
      }
    }

    if (
      !f ||
      f.basis !== basis ||
      f.normalized.unit !== unit ||
      f.conditions.length ||
      f.unresolved_conditions.length ||
      !referenceMarking(f) ||
      request === undefined
    )
      return {
        id,
        evidence,
        truth: 'UNKNOWN',
        reason:
          request === undefined
            ? 'Missing requested ' + direction + ' point in ' + unit
            : rows.length > 1
              ? 'Resolve competing ' + quantity + ' markings'
              : 'No independent ' +
                direction +
                ' ' +
                quantity +
                ' marking in ' +
                unit +
                '. Check dc_conversion.' +
                predicate +
                ' for applicable operating evidence and authority. Do not infer a setting or loaded duty.',
      };
    const range =
      typeof value === 'object' &&
      value !== null &&
      'min' in value &&
      'max' in value &&
      typeof value.min === 'number' &&
      typeof value.max === 'number' &&
      value.min > 0 &&
      value.min <= value.max
        ? value
        : undefined;
    const relation =
      basis === 'rated'
        ? typeof value === 'number' && value > 0
          ? request <= value
          : undefined
        : range
          ? request >= range.min && request <= range.max
          : undefined;
    const label = range ? range.min + ' to ' + range.max : String(value);
    return {
      id,
      evidence,
      truth: relation === undefined ? 'UNKNOWN' : relation ? 'YES' : 'NO',
      reason:
        relation === undefined
          ? 'Missing scalar or interval for ' + quantity
          : request +
            ' ' +
            unit +
            ' compared with ' +
            label +
            ' ' +
            unit +
            ' ' +
            (quantity === 'output_voltage_range'
              ? 'adjustment range'
              : quantity === 'input_voltage_range'
                ? 'input range'
                : 'rating') +
            ' only. Setting, orientation, elevation, temperature, derating and loaded duty remain independent.',
    };
  });
}

export function planRadialService(
  request: ProposedDesignRequest,
  selection: ProductSelectionResult,
  demand: ReturnType<typeof radialDemand>,
  converter?: ComponentLibraryRecord,
) {
  const service = request.radial_service!;
  const architecture = selection.input.generation.candidates.find(
    (a) => a.id === selection.input.candidate_id,
  )!;
  const { edges, bindings: anchors, domains } = architecture.topology;
  const paths = edges.filter((e) => e.kind === 'required_power_path');
  const path = paths.length === 1 ? paths[0] : undefined;
  const decisions = [
    ...demand.decisions,
    ...(converter && path
      ? compareConverterMarkings(
          converter,
          demand.point,
          service.assumption_id,
          selection.functional_engineering?.checks ?? [],
        )
      : []),
  ];
  const components: ComponentLibraryRecord[] = [],
    instances: { id: string; component_id: string; status: 'selected' }[] = [];
  const bindings: InstalledPowerBinding[] = [],
    segments: Segment[] = [],
    circuits: InstalledCircuitWitness[] = [];
  const used = new Set<string>();
  const selected: {
    id: string;
    key: string;
    component_id: string;
    domain: string;
    ports: string[];
    relationships: string[];
    configuration?: string;
    authority: boolean;
  }[] = [];
  const blockers: string[] = [];
  const leads: Array<NonNullable<FittedWiringHandoff['fitted_conductors']>[number]> = [];
  let complete = true;
  const reject = (id: string, reason: string, evidence: string[] = [], blocked = false) => {
    complete = false;
    blockers.push(id);
    decisions.push({ id, reason, truth: blocked ? 'NO' : 'UNKNOWN', evidence });
  };
  function choose(id: string, kind: string, domain: string) {
    const pool: Equipment = request.equipment.filter((t) => t.record?.product_role === kind);
    const choices = pool.flatMap((t) => {
      const found = witness(t.record!, domain, kind, service.isolation);
      return found ? [{ item: t, found }] : [];
    });
    if (choices.length !== 1 || used.has(choices[0]!.item.id)) {
      const incompatible =
        pool.length > 0 &&
        pool.every(
          (t) => t.record?.ports?.length && !t.record.ports.some((p) => p.domain === domain),
        );
      const supplemental =
        pool.length > 0 &&
        pool.every(
          (t) =>
            t.record?.engineering_profile?.source_specification?.product.role_proposal?.protection
              ?.use === 'supplemental',
        );
      const candidate =
        pool.length === 1 ? pool[0]?.record?.engineering_profile?.source_specification : undefined;
      const gaps = candidate && proposedProtection(candidate)?.missing;
      reject(
        id,
        incompatible
          ? 'Published interfaces exclude ' + domain
          : supplemental
            ? 'Supplemental protection cannot supply the primary circuit position'
            : gaps?.length
              ? 'Missing or unresolved contact evidence: ' + gaps.join(', ')
              : !pool.length
                ? 'Missing required ' + kind
                : choices.length
                  ? 'Ambiguous or already allocated ' + kind
                  : 'Require a domain-owned ' + kind + ' relationship and applicable use',
        pool.map((t) => t.id),
        incompatible || supplemental,
      );
      return;
    }
    const { item, found } = choices[0]!,
      record = item.record!;
    used.add(item.id);
    components.push(record);
    instances.push({ id, component_id: record.id, status: 'selected' });
    selected.push({
      id,
      key: item.id,
      component_id: record.id,
      domain,
      ...found,
      authority: canUseEngineeringPath(record, ''),
    });
    decisions.push({
      id,
      truth: 'YES',
      reason: 'Unique logical ' + kind + ' witness on ' + domain,
      evidence: [record.id, ...found.relationships],
    });
    if (kind === 'disconnect' && record.verification_status === 'unverified') {
      // A project can deliberately open the proposed route even before
      // the device and its installed switch state have authority.
      decisions.push({
        id: 'disconnect.requested_continuity',
        truth: service.isolation === 'open' ? 'NO' : 'YES',
        reason:
          'Requested ' +
          service.isolation +
          ' configuration of the proposed path only. Fitted switch state remains independent.',
        evidence: [record.id, found.configuration!, service.assumption_id],
      });
    }
    // A verified switch still has a circuit envelope. Marking comparison is
    // independent of fitted state and survives a change in authority.
    const contact =
      kind === 'disconnect' &&
      (record.verification_status === 'unverified' ||
        !!record.engineering_profile?.source_specification);
    if (contact || tentative(record)) {
      const side = contact || id.startsWith('input-') ? service.input : service.output;
      const facts = record.engineering_profile?.source_specification?.facts ?? [];
      // Compare the proposed input isolator to the input circuit, never the
      // converted output. These relations to published markings do not
      // prove protective operation or sizing. Keep them stable on withdrawal.
      for (const [q, requested, unit] of contact
        ? ([
            ['max_contact_voltage', side?.working_voltage_v?.max, 'V'],
            ['contact_current', side?.budget_a, 'A'],
          ] as const)
        : ([
            ['nominal_current', side?.budget_a, 'A'],
            ['voltage_rating', side?.working_voltage_v?.max, 'V'],
          ] as const)) {
        const rows = facts.filter(
          (f) =>
            f.quantity === q &&
            (f.electrical_domain === domain || (!contact && f.electrical_domain === 'none')),
        );
        const f = rows.length === 1 ? rows[0] : undefined;
        const ceiling = f?.normalized.value;
        const compare =
          typeof ceiling === 'number' &&
          requested !== undefined &&
          !!f &&
          f.normalized.unit === unit &&
          (!contact ||
            (f.direction === 'bidirectional' &&
              f.mode === 'all' &&
              f.basis === (q === 'contact_current' ? 'continuous' : 'absolute'))) &&
          !f.conditions.length &&
          !f.unresolved_conditions.length &&
          (q === 'contact_current'
            ? domain === 'dc' && referenceMarking(f)
            : qualifyEngineeringProperty(f, 'functional-v1').typed);
        decisions.push({
          id: id + '.marking.' + q,
          truth: compare ? (requested <= ceiling ? 'YES' : 'NO') : 'UNKNOWN',
          reason: compare
            ? requested +
              ' ' +
              unit +
              ' project envelope compared to ' +
              ceiling +
              ' ' +
              unit +
              ' marking only. No duty or protection credit.' +
              (q === 'contact_current'
                ? ' Confirm cable basis, contact configuration and thermal conditions separately.'
                : '')
            : 'Require one applicable ' + q + ' marking and the project circuit envelope.',
          evidence: [record.id, ...rows.map((row) => row.id), service.assumption_id],
        });
      }
      if (!contact)
        decisions.push({
          id: id + '.application',
          truth: 'UNKNOWN',
          reason:
            kind === 'fuse_holder'
              ? 'Confirm passive application, combination rating and actual seating separately.'
              : 'Require reviewed application, polarity and interruption or clearing evidence. A proposed contact has no protective performance authority.',
          evidence: [record.id],
        });
    }
    return found;
  }
  if (!path) reject('conversion.path', 'A single generated conversion path is required');
  for (const side of ['input', 'output'] as const) {
    const spec = service[side],
      isolate = side === 'input' && service.isolation;
    if (!spec && !isolate) continue;
    const anchor = side === 'input' ? path?.from : path?.to;
    const domain_id = anchors.find((b) => b.id === anchor)?.domain_id;
    const domain = domains.find((d) => d.id === domain_id)?.kind;
    const adjacent = edges.filter(
      (e) => e.kind === 'wire' && (side === 'input' ? e.to === anchor : e.from === anchor),
    );
    const wire = adjacent[0];
    if (!domain_id || !wire || adjacent.length !== 1 || !domain || domain === 'pv_dc') {
      reject(side + '.segment', 'No unique converter-side wire and electrical domain');
      continue;
    }
    const chain: Segment['edges'][number][] = [];
    let cursor = wire.from;
    const through = (id: string, kind: string) => {
      const w = choose(id, kind, domain);
      if (!w) return;
      const from = id + '.line',
        to = id + '.load';
      bindings.push(
        { id: from, instance_id: id, domain_id, port_id: w.ports[0]! },
        { id: to, instance_id: id, domain_id, port_id: w.ports[1]! },
      );
      chain.push(
        { kind: 'wire', id: id + '.lead', from: cursor, to: from },
        {
          kind: 'conductive',
          id,
          instance_id: id,
          from,
          to,
          relationship_id: w.relationships[0]!,
          ...(w.configuration ? { switching_configuration_id: w.configuration } : {}),
          ...(kind === 'disconnect' && spec?.working_voltage_v && spec.budget_a
            ? {
                contact_operating_point: {
                  maximum_voltage_v: spec.working_voltage_v.max,
                  maximum_continuous_current_a: spec.budget_a,
                  assumption_id: service.assumption_id,
                  continuous_rating_applicability: 'unresolved' as const,
                },
              }
            : {}),
        },
      );
      cursor = to;
    };
    const protective = side + '-protection';
    if (spec) {
      through(protective, spec.device);
      if (spec.device === 'fuse') {
        choose(side + '-holder', 'fuse_holder', domain);
        const proposed = (position: string) => {
          const selectedId = selected.find((s) => s.id === position)?.component_id;
          const r = components.find((c) => c.id === selectedId);
          return r && tentative(r);
        };
        const fuse = proposed(protective),
          holder = proposed(side + '-holder');
        if (fuse || holder) {
          const id = side + '.holder_association';
          const evidence = selected
            .filter((s) => s.id === protective || s.id === side + '-holder')
            .map((s) => s.component_id);
          const normalize = (s: unknown) => (typeof s === 'string' ? s.toUpperCase() : undefined);
          const series = normalize(fuse?.series);
          if (fuse?.klass && holder?.klass && normalize(fuse.klass) !== normalize(holder.klass))
            reject(id, 'Published fuse and holder classes disagree', evidence, true);
          else {
            const named = series && normalize(holder?.recommended)?.split(/,\s*/).includes(series);
            decisions.push({
              id,
              evidence,
              truth: named ? 'YES' : 'UNKNOWN',
              reason: named
                ? 'Matching proposed class and expressly recommended family only. No fitted or listing credit.'
                : 'Confirm the combination. Absence from a recommended list does not establish incompatibility.',
            });
          }
        }
      }
    }
    if (isolate) through('disconnect', 'disconnect');
    chain.push({ kind: 'wire', id: side + '.feed', from: cursor, to: wire.to });
    segments.push({ wire_edge_id: wire.id, from: wire.from, to: wire.to, domain_id, edges: chain });
    if (!spec) continue;
    if (!spec.working_voltage_v || !spec.budget_a || spec.maximum_drop_v === undefined) {
      decisions.push({
        id: side + '.circuit',
        truth: 'UNKNOWN',
        reason: 'Specify voltage range, design current and allowed drop for circuit evaluation',
        evidence: [service.assumption_id],
      });
      continue;
    }
    // Assign the proposed source tail to the new upstream wire only. Return
    // length is independent data and never inferred from the positive leg.
    if (spec.source_lead && complete)
      leads.push({
        ...spec.source_lead,
        wire_edge_id: chain[0]!.id,
        ...(spec.source_lead.return_leg ? { return_basis_id: service.assumption_id } : {}),
      });
    const owner = architecture.topology.routes.find((s) => s.edge_ids.includes(wire.id));
    if (!owner) throw Error('Missing generated load supply');
    // The final logical domain-to-load edge can have its own witness.
    // Missing sections remain missing. Never copy one lead to a second edge.
    if (!path) continue;
    const tail = owner.edge_ids.slice(owner.edge_ids.indexOf(wire.id) + 1);
    const leadIds = [
      ...chain
        .slice(2)
        .filter((e) => e.kind === 'wire')
        .map((e) => e.id),
      ...tail.slice(0, tail.includes(path.id) ? tail.indexOf(path.id) : tail.length),
    ];
    if (complete && spec.runs && spec.runs.length > leadIds.length)
      throw Error('Extra conductor sections outside protected circuit');
    const feeds =
      side === 'input'
        ? architecture.topology.routes
            .filter(
              (r) =>
                r.to === wire.from &&
                anchors.some(
                  (b) =>
                    b.id === r.from &&
                    architecture.required_roles.some(
                      (k) => k.id === b.role_id && k.function === 'storage',
                    ),
                ),
            )
            .map((r) => r.from)
        : [wire.from];
    // The circuit consumer compares at the minimum required voltage.
    // Include an explicitly requested sensitivity point without losing the
    // original design envelope or changing the battery's nominal class.
    const requested =
      side === 'input' ? demand.point.input_voltage_v : demand.point.output_voltage_v;
    const working = spec.working_voltage_v;
    const envelope =
      requested === undefined
        ? working
        : { min: Math.min(working.min, requested), max: Math.max(working.max, requested) };
    if (requested !== undefined)
      decisions.push({
        id: side + '.envelope',
        truth: requested >= working.min && requested <= working.max ? 'YES' : 'NO',
        reason: 'Requested point compared to the original circuit design envelope',
        evidence: [service.assumption_id],
      });
    const ambient =
      request.role_operations?.dc_conversion?.temperature_point === 'ambient'
        ? request.role_operations.dc_conversion.temperature_c
        : undefined;
    circuits.push({
      supply_id: owner.id,
      protective_edge_id: protective,
      assumption_id: service.assumption_id,
      continuous_load_a: spec.budget_a,
      working_voltage_v: envelope,
      maximum_drop_v: spec.maximum_drop_v,
      ...(ambient !== undefined ? { ambient_c: ambient } : {}),
      ...(spec.fault
        ? {
            fault: {
              ...spec.fault,
              ...(feeds.length === 1 ? { feed_endpoints: feeds } : {}),
              basis_id: service.assumption_id,
            },
          }
        : {}),
      ...(spec.device === 'fuse' && spec.holder_mounting
        ? {
            holder: {
              instance_id: side + '-holder',
              occupied_poles: 1,
              mounting: spec.holder_mounting,
            },
          }
        : {}),
      ...(spec.device === 'breaker' && spec.poles_in_series
        ? { breaker: { poles_in_series: spec.poles_in_series } }
        : {}),
      runs: (complete ? (spec.runs ?? []) : []).map((run, j) => ({
        ...run,
        wire_edge_id: leadIds[j]!,
        ...(run.return_leg ? { return_basis_id: service.assumption_id } : {}),
      })),
    });
  }
  const wiring: FittedWiringHandoff =
    complete && segments.length
      ? {
          ...(leads.length ? { fitted_conductors: leads } : {}),
          source_protection: { inventory: 'partial', assumption_id: service.assumption_id },
          component_records: components,
          component_instances: instances,
          bindings,
          installed_circuits: circuits,
          route_refinement: {
            version: 'fitted-route-refinement.v1',
            candidate_id: architecture.id,
            selection_digest: selection.result_digest,
            segments,
          },
        }
      : {};
  return {
    used,
    wiring,
    blockers,
    preview: {
      basis: 'proposed-radial.v1',
      point: demand.point,
      selected,
      decisions,
      intermediaries_resolved: complete,
    },
  };
}
