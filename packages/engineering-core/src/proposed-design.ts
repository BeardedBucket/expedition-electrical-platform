import { batteryDirectionForMode, nativeBatteryInterface } from './engineering-functions.js';
import { generateArchitectures } from './architecture-generation.js';
import type {
  ArchitectureGenerationInput,
  RequiredProductRole,
} from './architecture-generation-contracts.js';
import type { ComponentLibraryRecord } from './component-library.js';
import { evaluateProductSelection, bindProductSelection } from './product-selection.js';
import { selectedBankCounts } from './product-selection-handoff.js';
import { constructLogicalChoices, singleStorageInterface } from './system-option-construction.js';
import { planRadialService, radialDemand, type RadialService } from './proposed-radial.js';
export type { RadialService } from './proposed-radial.js';
import type { RecommendationPolicy } from './recommendation-contracts.js';
import { evaluateInstalledSystem } from './whole-system-evaluator.js';
import type {
  EngineeringFunction,
  FunctionalEngineeringContext,
  FunctionalEngineeringCheck,
  FunctionalEngineeringUse,
  FunctionalPvArray,
} from './engineering-functions.js';
import { currentFunctionalRatingContext } from './functional-engineering-evaluation.js';
import defaultPolicy from '../../../data/rules/recommendation.json' with { type: 'json' };

type Role = RequiredProductRole['function'];
export type RequestedOperation = Omit<
  FunctionalEngineeringUse,
  'id' | 'instance_id' | 'function_id' | 'power_path_id'
>;
export interface ProposedDesignRequest {
  radial_service?: RadialService;
  inventory_mode?: 'competing';
  design: ArchitectureGenerationInput;
  // The inventory is an allow-list of individual project positions. An
  // absent publication is retained as a missing position, never substituted.
  equipment: { id: string; record?: ComponentLibraryRecord; hold?: string }[];
  fixed: Partial<Record<Role, string>>;
  supply?: string[];
  role_operations?: Partial<Record<Role, RequestedOperation>>;
  operations?: Record<string, RequestedOperation>;
  solar?: {
    module: string;
    strings: number[];
    without_power?: number[];
    reference?: Pick<
      FunctionalPvArray,
      'cell_temperature_c' | 'irradiance_w_m2' | 'spectrum' | 'current_upper_factors'
    >;
  };
}
type Position = {
  key: string;
  record: ComponentLibraryRecord;
  fn: EngineeringFunction;
  use: FunctionalEngineeringUse;
};
type Hold = { id: string; reason: string; depends_on: string[] };

// Compose existing checks only for a directed adjacent pair. These conclusions
// belong to the proposed design, outside the versioned installed passport.
// In particular, an agreement between two requests proves neither delivery
// nor an installed path. Keep each check ID and the strict receiver assessment.
function chargingComparisons(
  edge: NonNullable<FunctionalEngineeringContext['connections']>[number],
  from: FunctionalEngineeringUse,
  to: FunctionalEngineeringUse,
  checks: readonly FunctionalEngineeringCheck[],
) {
  type Truth = FunctionalEngineeringCheck['truth'];
  const row = (id: string) => {
    const c = checks.find((c) => c.id === id);
    return {
      id,
      truth: c?.truth ?? ('UNKNOWN' as const),
      reason: c?.reason ?? 'Required comparison unavailable',
    };
  };
  const compose = (name: string, scope: string, premises: ReturnType<typeof row>[]) => ({
    id: edge.id + '.' + name,
    scope,
    truth: (premises.some((p) => p.truth === 'NO')
      ? 'NO'
      : premises.every((p) => p.truth === 'YES')
        ? 'YES'
        : 'UNKNOWN') as Truth,
    premises,
  });
  const reference = ({ id, truth, scope }: ReturnType<typeof compose>) => ({
    id,
    truth,
    reason: scope,
  });
  const logical = compose(
    'logical_charge',
    'Directed regulated output to a receiving battery in charge mode',
    [
      row(from.id + '.interface'),
      row(to.id + '.interface'),
      row(from.id + '.active_path_mode'),
      row(edge.id + '.domain'),
      row(edge.id + '.direction'),
      row(edge.id + '.regulated_charge'),
      {
        id: to.id + '.receive_charge',
        truth: !to.direction ? 'UNKNOWN' : to.direction === 'reverse' ? 'YES' : 'NO',
        reason:
          'Resolve the receiving operation as charge. A bidirectional port alone cannot select charge over discharge.',
      },
    ],
  );
  const voltage = compose(
    'charge_boundary',
    'Logical charging pair with agreeing project voltages',
    [
      reference(logical),
      row(edge.id + '.voltage'),
      ...(to.output_voltage_v === undefined
        ? []
        : [
            {
              id: to.id + '.common_voltage',
              truth: (to.input_voltage_v === undefined
                ? 'UNKNOWN'
                : to.output_voltage_v === to.input_voltage_v
                  ? 'YES'
                  : 'NO') as Truth,
              reason: 'Two declared voltages on one bidirectional battery port must agree.',
            },
          ]),
    ],
  );
  // Compare the declared currents on the two sides of this adjacency only.
  // Do not propagate a value through an unknown branch, bank or upstream fuse.
  const requested = compose('charge_request', 'Same requested voltage and current at both ends', [
    reference(voltage),
    {
      id: edge.id + '.declared_currents',
      truth:
        from.current_a === undefined || to.current_a === undefined
          ? 'UNKNOWN'
          : from.current_a === to.current_a
            ? 'YES'
            : 'NO',
      reason:
        'Both product uses must independently declare the same requested current at this boundary.',
    },
  ]);
  const limits = compose(
    'receiver_limits',
    'Receiving battery voltage and current limits only at that request',
    [
      reference(requested),
      row(to.id + '.voltage'),
      row(to.id + '.current'),
      ...['charge_current_ceiling', 'terminal_point', 'peak_duration'].flatMap((name) => {
        const id = to.id + '.' + name;
        return checks.some((c) => c.id === id) ? [row(id)] : [];
      }),
    ],
  );
  const rated = from.required_rating_checks?.includes('rated_charging_current')
    ? [
        compose(
          'rated_charge_request',
          'Agreed request against the charger rated current only, without continuous-duty credit',
          [reference(requested), row(from.id + '.rated_charging_current')],
        ),
      ]
    : [];
  return {
    version: 'proposed-charging.v1' as const,
    edge_id: edge.id,
    authority: 'diagnostic_only' as const,
    requested_current_a: { from: from.current_a ?? null, to: to.current_a ?? null },
    decisions: [logical, voltage, requested, ...rated, limits],
    strict_receiver: row(edge.id + '.acceptance'),
    installation: row(edge.id + '.installation'),
  };
}

// This entry owns only composition. Selection is rebuilt from the request,
// directed paths from the selector, functional comparisons from the ordinary
// engine. No route here certifies a wire, switch state or installation.
// A mandatory equipment list keeps its original semantics. In an explicit
// competing pool only singleton service functions can vary. Run the same
// selection, construction and installed consumers for *every* permutation,
// including held and incompatible records. Never rank, truncate or carry
// an ambiguous allocation of the same device across two circuit positions.
export function proposeElectricalDesign(request: ProposedDesignRequest) {
  if (request.inventory_mode === undefined) return proposePositions(request);
  const { equipment, radial_service: service } = request;
  if (request.inventory_mode !== 'competing' || !service)
    throw Error('Competing inventory requires radial service');
  if (new Set(equipment.map((e) => e.id)).size !== equipment.length || equipment.some((e) => !e.id))
    throw Error('Duplicate or missing inventory identity');
  const ids = equipment.flatMap((e) => (e.record ? [e.record.id] : []));
  if (new Set(ids).size !== ids.length)
    throw Error('Alternative publications require separate proposals');
  const slots: string[] = [
    'battery',
    request.design.requirements.loads[0]?.domain.kind === 'ac' ? 'inverter' : 'dc_dc_converter',
  ];
  if (service.isolation) slots.push('disconnect');
  for (const spec of [service.input, service.output]) {
    if (!spec) continue;
    slots.push(spec.device);
    if (spec.device === 'fuse') slots.push('fuse_holder');
  }
  if (new Set(slots).size !== slots.length)
    throw Error('Competing inventory requires one position per service function');
  const fixed = new Set(Object.values(request.fixed));
  const ordered = [...equipment].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const bySlot = new Map<string, typeof equipment>();
  const required: typeof equipment = [];
  for (const e of ordered) {
    const slot =
      e.record?.product_role === 'inverter_charger' ? 'inverter' : e.record?.product_role;
    if (!slot || !slots.includes(slot)) {
      required.push(e);
      continue;
    }
    if (!bySlot.has(slot)) bySlot.set(slot, []);
    bySlot.get(slot)!.push(e);
  }
  const groups = Array.from(bySlot.values(), (pool) => {
    const pinned = pool.filter((e) => fixed.has(e.id));
    if (pinned.length > 1) throw Error('Conflicting fixed positions');
    return pinned.length ? pinned : pool;
  });
  // Charge each architecture against the same work ceiling as option
  // construction before allocating any Cartesian product.
  let count = Math.max(1, generateArchitectures(request.design).candidates.length);
  for (const group of groups) {
    count *= group.length;
    if (count > defaultPolicy.bounds.max_options)
      throw Error('Competing inventory exceeds construction budget. Narrow the declared pool.');
  }
  const excluded_by_fixed = ordered
    .filter((e) => !required.includes(e) && !groups.some((g) => g.includes(e)))
    .map((e) => e.id);
  let sets = [required];
  for (const pool of groups) sets = sets.flatMap((set) => pool.map((item) => [...set, item]));
  const alternatives = sets.flatMap((items) =>
    proposePositions({ ...request, equipment: items }).alternatives.map((a) => ({
      ...a,
      inventory_keys: items.map((i) => i.id),
    })),
  );
  return {
    basis: 'proposed_design' as const,
    authority: 'diagnostic_only' as const,
    excluded_by_fixed,
    alternatives,
  };
}

function proposePositions(request: ProposedDesignRequest) {
  const { design, equipment, fixed, supply = [], solar } = request;
  // One analytical expansion cannot exceed the existing selection work
  // budget. Check the declared count before allocating member instances.
  if (
    solar &&
    (!solar.strings.length || !solar.strings.every((n) => Number.isSafeInteger(n) && n > 0))
  )
    throw Error('Invalid series inventory');
  if (solar && solar.strings.reduce((n, c) => n + c, 0) > defaultPolicy.bounds.max_options)
    throw Error('PV proposal exceeds construction budget. No strings were truncated.');
  for (const operation of Object.values(request.operations ?? {}).concat(
    Object.values(request.role_operations ?? {}),
  )) {
    if (
      ['id', 'instance_id', 'function_id', 'power_path_id'].some((key) =>
        Object.hasOwn(operation, key),
      )
    )
      throw Error('Project operations cannot supply selection witnesses');
  }
  const generation = generateArchitectures(design);
  const inventory = new Map(equipment.map((e) => [e.id, e]));
  const corpus = equipment.flatMap((e) => (e.record ? [e.record] : []));
  if (
    inventory.size !== equipment.length ||
    equipment.some((e) => !e.id) ||
    Object.values(fixed).some((id) => !inventory.has(id)) ||
    (solar && !inventory.has(solar.module))
  )
    throw Error('Invalid, duplicate or unlisted design position');
  if (new Set(corpus.map((c) => c.id)).size !== corpus.length)
    throw Error('Alternative publications require separate proposals');
  const alternatives = generation.candidates.map((architecture) => {
    const demand = request.radial_service
      ? radialDemand(request, architecture.choices.house_voltage_v)
      : undefined;
    const structural = new Set<string>();
    const holds: Hold[] = [];
    const hold = (id: string, reason: string, ...depends_on: string[]) => {
      holds.push({ id, reason, depends_on });
    };
    for (const item of equipment) {
      if (!item.record)
        hold('equipment.' + item.id, item.hold ?? 'No supported publication projection');
      for (const source of item.record?.engineering_profile?.source_specification?.sources ?? [])
        if (source.publication_pending)
          hold(
            'equipment.' + item.id + '.publication',
            'Resolve issuer or establish exact distribution before admission. Capture-only comparison.',
            source.content_digest,
          );
    }
    // A reviewed publication can answer the project’s model-function question
    // before it can bind a directed path. Preserve the fixed position and its
    // missing witness. Never create a candidate, duplicate an instance or
    // select an alternative on the strength of this descriptive fact.
    const declarations = equipment.flatMap(({ id, record }) => {
      const draft = record?.engineering_profile?.source_specification;
      const role = draft?.product.role_proposal;
      if (
        !record ||
        !draft ||
        !role ||
        role.product_role !== record.product_role ||
        record.engineering_profile?.functional_model
      )
        return [];
      const facts = draft.facts.filter(
        (f) =>
          role.source_fact_ids.includes(f.id) &&
          f.quantity === 'supported_function' &&
          f.basis === 'descriptive' &&
          f.engineering_use === 'source_support_only',
      );
      if (!facts.length) return [];
      hold(
        'equipment.' + id,
        'Declared function only. Establish exact directed interfaces and paths for the requested operation.',
        ...facts.map((f) => id + '.' + f.id),
      );
      return [
        {
          key: id,
          component_id: record.id,
          model: draft.product.model,
          declared: role.product_role,
          requested: architecture.required_roles
            .filter((r) => fixed[r.function] === id)
            .map((r) => r.function),
          source_facts: facts.map((f) => ({
            id: f.id,
            source_id: f.source_id,
            locator: f.locator,
            digest: f.context_digest,
          })),
          authority: 'diagnostic_only' as const,
        },
      ];
    });
    const fixed_existing = architecture.required_roles.flatMap((role) => {
      const position = fixed[role.function];
      return position
        ? [
            {
              role_id: role.id,
              component_id: inventory.get(position)?.record?.id ?? 'missing.' + position,
            },
          ]
        : [];
    });
    if (
      fixed_existing.some(
        (row) =>
          !inventory.get(
            fixed[architecture.required_roles.find((r) => r.id === row.role_id)!.function]!,
          )?.record && corpus.some((r) => r.id === row.component_id),
      )
    )
      throw Error('Missing slot collides with a permitted record');
    const input = {
      schema_version: '1.0.0' as const,
      generation,
      candidate_id: architecture.id,
      corpus,
      fixed_existing,
      assemblies: [],
    };
    const provisional = evaluateProductSelection(input);
    const construction = constructLogicalChoices(
      provisional,
      defaultPolicy as RecommendationPolicy,
    );
    const positions = new Map<string, Position>();
    const roles = construction.roles.map((row) => {
      const role = architecture.required_roles.find((r) => r.id === row.role_id)!;
      const intent = fixed[role.function];
      const bindings = row.bindings.map((binding) => {
        const witness = provisional.roles
          .find((r) => r.role.id === role.id)!
          .candidates.flatMap((c) => c.bindings)
          .find((b) => b.id === binding.binding_id)!;
        const item = equipment.find((e) => e.record?.id === binding.component_id)!;
        return {
          key: item.id,
          binding,
          witness: witness.witness,
          status: witness.status,
          gates: witness.gates.map((g) => ({
            id: g.constraint.id,
            truth: g.truth,
            reason: g.reason,
            requirement: g.constraint.kind,
          })),
        };
      });
      const id = 'role.' + role.id;
      if (bindings.length !== 1)
        hold(
          id,
          bindings.length
            ? 'More than one applicable logical witness. Keep alternatives separate.'
            : 'No complete capability, direction and path witness',
          ...(intent ? ['equipment.' + intent] : []),
        );
      return {
        role: role.id,
        kind: role.function,
        owner: intent ? 'project' : 'selection',
        requested: intent,
        bindings,
      };
    });
    for (const row of roles) {
      if (row.bindings.length !== 1) continue;
      const { key, witness } = row.bindings[0]!;
      if (
        roles.some(
          (other) => other !== row && other.bindings.length === 1 && other.bindings[0]!.key === key,
        )
      ) {
        hold(
          'role.' + row.role,
          'A single requested instance cannot be duplicated across roles without a shared-function contract',
          key,
        );
        continue;
      }
      const record = inventory.get(key)!.record!;
      const model = record.engineering_profile?.functional_model;
      if (!model && row.kind === 'storage' && singleStorageInterface(record)) {
        structural.add(key);
        hold(
          'storage.function',
          'Single declared bank interface only. No directed functional rating model.',
          key,
        );
        continue;
      }
      const candidates =
        model?.version === 'functional-engineering.v2'
          ? model.functions.filter((f) =>
              Object.values(witness.interfaces).every((port) =>
                f.interfaces.some((i) => i.port_id === port),
              ),
            )
          : [];
      const paths = Object.values(witness.paths);
      if (candidates.length !== 1 || paths.length > 1) {
        hold('use.' + row.role, 'One exact function and applicable operating path required', key);
        continue;
      }
      const fn = candidates[0]!;
      const given = request.operations?.[key] ?? request.role_operations?.[row.kind];
      const op = demand ? demand.condition(row.kind, given) : given;
      // The chosen role supplies its own conversion mode, never duty, power,
      // simultaneous operation or fitted state. Preserve explicit project modes.
      const mode =
        row.kind === 'inverter'
          ? 'inversion'
          : row.kind === 'solar_charge_control' || row.kind === 'charger'
            ? 'charging'
            : undefined;
      const use: FunctionalEngineeringUse = {
        conditions: [],
        ...(mode ? { mode } : {}),
        ...op,
        id: roles.filter((r) => r.kind === row.kind).length === 1 ? row.kind : row.role,
        instance_id: row.role,
        function_id: fn.id,
        ...(paths.length ? { power_path_id: paths[0]! } : {}),
      };
      if (fn.kind === 'battery') {
        if (demand && row.kind === 'storage') {
          const counts = selectedBankCounts(row.bindings[0]!.binding.assembly);
          for (const axis of ['series_count', 'parallel_count'] as const) {
            if (use[axis] !== undefined && use[axis] !== counts[axis])
              throw Error('Conflicting radial bank declaration ' + axis);
            use[axis] = counts[axis];
          }
          // A radial discharge point on a single bidirectional DC interface
          // is one instantaneous modeled potential. Preserve any contrary
          // declaration for the terminal check. Never project a charger
          // setting, separate port or bank-wide voltage onto a cell.
          const port = nativeBatteryInterface(fn, use);
          if (
            port &&
            Object.values(witness.interfaces).includes(port.port_id) &&
            use.output_voltage_v !== undefined &&
            use.input_voltage_v === undefined
          )
            use.input_voltage_v = use.output_voltage_v;
        }
        const direction = batteryDirectionForMode(use.mode);
        if (
          (direction && use.direction && direction !== use.direction) ||
          (!direction && (!use.direction || use.mode !== undefined))
        ) {
          hold(
            use.id + '.direction',
            'Identify the requested charge or discharge operation and reconcile any contrary direction.',
            key,
          );
          use.mode = 'unknown';
          delete use.direction;
        } else if (direction) use.direction = direction;
        else use.mode = use.direction === 'reverse' ? 'charge' : 'discharge';
      }
      positions.set(key, { key, record, fn, use });
    }
    // Support a standalone measurement, load or switch without silently
    // replacing a different project-fixed role. A conversion needs a selected path.
    for (const item of equipment) {
      const record = item.record;
      if (
        !record ||
        positions.has(item.id) ||
        Object.values(fixed).includes(item.id) ||
        !request.operations?.[item.id]
      )
        continue;
      const model = record.engineering_profile?.functional_model;
      const fn =
        model?.version === 'functional-engineering.v2' && model.functions.length === 1
          ? model.functions[0]
          : undefined;
      if (fn && ['disconnect', 'distribution', 'monitor', 'load'].includes(fn.kind)) {
        const id = 'auxiliary.' + item.id;
        positions.set(item.id, {
          key: item.id,
          record,
          fn,
          use: { ...request.operations[item.id]!, id, instance_id: id, function_id: fn.id },
        });
      }
    }
    const instances = Array.from(positions.values(), (p) => ({
      id: p.use.instance_id,
      component_id: p.record.id,
      ...(roles.some((r) => r.role === p.use.instance_id) ? { role_id: p.use.instance_id } : {}),
    }));
    const context: FunctionalEngineeringContext = {
      version: 'functional-engineering.v2',
      uses: Array.from(positions.values(), (p) => p.use),
    };
    const connections: NonNullable<FunctionalEngineeringContext['connections']> = [];
    const links = supply.slice(1).map((to, i) => {
      const from = supply[i]!,
        id = 'feed.' + from + '.' + to;
      const left = positions.get(from),
        right = positions.get(to);
      const edge = { from, to, id };
      if (solar && from === solar.module) return { ...edge, kind: 'requested_series_membership' };
      if (!left || !right) {
        const missing = [...(!left ? [from] : []), ...(!right ? [to] : [])];
        const cause = missing.map(
          (k) =>
            inventory.get(k)?.hold ??
            (inventory.has(k)
              ? 'No exact functional witness for ' + k
              : 'External project boundary ' + k),
        );
        hold(id, cause.join(' / '), ...missing);
        return { ...edge, kind: 'unbound', cause };
      }
      // A generic distribution output is not an identified branch. Two
      // reversible contacts do not establish a specific line/load orientation.
      const endpoints = (p: Position, side: 'input' | 'output') =>
        p.fn.interfaces.filter((port) => {
          const path = p.record.power_paths?.find((path) => path.id === p.use.power_path_id);
          return (
            (port.direction === side || port.direction === 'bidirectional') &&
            port.role !== 'branches' &&
            (!path || port.port_id === (side === 'input' ? path.from_port : path.to_port))
          );
        });
      const a = endpoints(left, 'output'),
        b = endpoints(right, 'input');
      if (a.length !== 1 || b.length !== 1) {
        hold(
          id,
          'A unique directed interface is required. A branch family or reversible contacts alone cannot identify the requested side.',
          from,
          to,
        );
        return { ...edge, kind: 'unbound' };
      }
      const connection = {
        id,
        from_use_id: left.use.id,
        to_use_id: right.use.id,
        kind:
          left.fn.kind === 'charge_controller' && right.fn.kind === 'battery'
            ? ('charging' as const)
            : ('power' as const),
        from_port_id: a[0]!.port_id,
        to_port_id: b[0]!.port_id,
      };
      connections.push(connection);
      return { ...edge, ...connection };
    });
    if (connections.length) context.connections = connections;
    const members: {
      instance_id: string;
      record: ComponentLibraryRecord;
      port_id: string;
      source_endpoint_id: string;
    }[] = [];
    if (solar) {
      const module = inventory.get(solar.module)?.record;
      const pv = module?.engineering_profile?.functional_model;
      const outputs =
        pv?.version === 'functional-engineering.v2'
          ? pv.functions
              .filter((f) => f.kind === 'pv_source')
              .flatMap((f) =>
                f.interfaces.filter(
                  (i) => i.role === 'output' && i.domain === 'dc' && i.direction === 'output',
                ),
              )
          : [];
      const controllers = roles.filter(
        (r) => r.kind === 'solar_charge_control' && r.bindings.length === 1,
      );
      const role = controllers.length === 1 ? controllers[0] : undefined;
      const driver = role && positions.get(role.bindings[0]!.key);
      const inlet = driver?.fn.interfaces.filter(
        (i) => i.role === 'input' && i.port_id === role?.bindings[0]?.witness.interfaces.input,
      );
      const domain = architecture.topology.bindings.find(
        (b) => b.role_id === role?.role && b.interface_id === 'input',
      )?.domain_id;
      const target = supply.includes(solar.module)
        ? supply[supply.indexOf(solar.module) + 1]
        : undefined;
      const owned =
        driver &&
        inlet?.length === 1 &&
        domain &&
        (!supply.includes(solar.module) || target === driver.key);
      if (!module || outputs.length !== 1 || !owned) {
        hold(
          'array.members',
          'Exact PV source, output and selected solar input in this project are required',
          solar.module,
          ...(target ? [target] : []),
        );
      }
      if (module && outputs.length === 1) {
        const output = outputs[0]!;

        const strings = solar.strings.map((count, index) => {
          const id = index === 0 ? 'str' : 'str' + (index + 1);
          const module_instance_ids = Array.from({ length: count }, (_, i) => {
            const instance_id = index === 0 && i === 0 ? 'module' : id + '.module' + (i + 1);
            instances.push({ id: instance_id, component_id: module.id });
            if (owned && domain)
              members.push({
                instance_id,
                record: module,
                port_id: output.port_id,
                source_endpoint_id: domain,
              });
            return instance_id;
          });
          return {
            id,
            module_instance_ids,
            terminal_id: owned ? inlet![0]!.port_id : null,
            tracker_id: null,
          };
        });
        const omitted = solar.without_power?.flatMap((i) => {
          if (!strings[i]) throw Error('Unknown PV string for withdrawal');
          return strings[i]!.module_instance_ids;
        });
        context.arrays = [
          {
            ...solar.reference,
            id: 'array',
            controller_use_id: owned ? driver!.use.id : null,
            strings,
            ...(omitted?.length ? { unavailable_pmax_members: omitted } : {}),
          },
        ];
      }
    }
    // Carry the same evidence selectors into the returned proposal as the
    // selection and installed checks. A saved context must be able to reproduce
    // an explicitly bound solar path even without repeating candidate search.
    const functional_engineering = {
      context: currentFunctionalRatingContext(
        context,
        true,
        design.requirements.operating_point ? true : undefined,
        corpus,
      ),
      instances,
    };
    const selected =
      context.uses.length || context.arrays?.length
        ? evaluateProductSelection({ ...input, functional_engineering })
        : provisional;
    const checks = selected.functional_engineering?.checks ?? [];
    const charging_scopes = connections.flatMap((edge) => {
      if (edge.kind !== 'charging') return [];
      const from = context.uses.find((u) => u.id === edge.from_use_id)!;
      const to = context.uses.find((u) => u.id === edge.to_use_id)!;
      return [chargingComparisons(edge, from, to, checks)];
    });
    // Report unresolved predicates even when no complete architecture can
    // be materialized. A source number can be determinate while its authority
    // and the broader product decision remain unresolved.
    const pending = checks
      .filter((c) => c.truth === 'UNKNOWN')
      .map((c) => {
        const scope = c.rating_applicability;
        const actual =
          c.inputs && typeof c.inputs === 'object' && 'actual' in c.inputs
            ? c.inputs.actual
            : undefined;
        const missing =
          scope?.ratings.flatMap((r) =>
            r.conditions
              .filter((k) => k.status !== 'covered')
              .map((k) => ({
                id: r.fact_id,
                key: k.key,
                status: k.status,
                expected: k.value,
                unit: k.unit,
                operating: k.operating,
              })),
          ) ?? [];
        const reason =
          scope && !scope.ratings.length
            ? 'No source rating for the requested quantity, direction and function.'
            : actual === null
              ? 'The project operating point for this comparison is missing.'
              : missing.length
                ? 'No applicable rating at all required conditions.'
                : c.reason;
        return { id: c.id, cause: c.cause, reason, conditions: missing, facts: c.fact_ids };
      });
    const comparisons = checks.filter((c) => c.truth !== 'UNKNOWN' && !c.id.endsWith('.authority'));
    const conflicts = comparisons.filter((c) => c.truth === 'NO');
    const projected = constructLogicalChoices(selected, defaultPolicy as RecommendationPolicy);
    // Unknown physical layout is not an instruction to omit installation
    // obligations. Do not call the fitted circuit evaluator on invented wiring.
    for (const array of context.arrays ?? []) {
      const controller = positions.get(
        roles.find((r) => r.kind === 'solar_charge_control')?.bindings[0]?.key ?? '',
      );
      if (controller)
        for (const str of array.strings)
          if (str.tracker_id === null) {
            for (const [gate, reason] of [
              [
                'two_pole_topology',
                'Provide tracker ownership and the actual module and controller pole assignments.',
              ],
              [
                'voltage_drop',
                'Provide the connected string circuit, conductor data and operating current.',
              ],
              [
                'external_ocpd',
                'Establish applicability and protective devices for the actual string and available fault sources.',
              ],
            ] as const)
              hold(
                'pv-circuit:' + controller.use.instance_id + ':' + str.id + '.' + gate,
                reason,
                array.id,
                str.id,
              );
          }
    }

    // A full selection is insufficient to replace equipment omitted from the
    // abstract graph (a series fuse, switch, return shunt or external source).
    // A marking belongs to the unique selected conversion path, not the
    // first converter in inventory or another role of the same product.
    const conversion = roles.filter((r) => r.kind === 'dc_conversion');
    const binding =
      conversion.length === 1 && conversion[0]!.bindings.length === 1
        ? conversion[0]!.bindings[0]
        : undefined;
    const radial = demand
      ? planRadialService(
          request,
          selected,
          demand,
          binding ? positions.get(binding.key)?.record : undefined,
        )
      : undefined;
    for (const decision of radial?.preview.decisions ?? [])
      if (decision.truth !== 'YES' && !decision.covered_by)
        hold(decision.id, decision.reason, ...decision.evidence);
    const missing = equipment.filter(
      (e) =>
        !positions.has(e.id) &&
        !structural.has(e.id) &&
        !radial?.used.has(e.id) &&
        !(e.id === solar?.module && members.length),
    );
    const boundaries = new Set([
      ...design.requirements.loads.map((l) => l.id),
      ...design.requirements.charging_sources.map((s) => s.id),
    ]);
    const disconnected = links.some(
      (l) => l.kind === 'unbound' && !boundaries.has(l.from) && !boundaries.has(l.to),
    );
    // An operating failure is an outcome of the generated logical option.
    // Keep its structural witnesses for diagnostic evaluation only, with all
    // Phase 5 conditions re-bound against the final (possibly blocked) result.
    const choice =
      projected.choices.length === 1
        ? projected.choices[0]
        : radial && construction.choices.length === 1
          ? construction.choices[0]
          : undefined;
    const materialize = () => {
      if (
        !choice ||
        (radial && !radial.preview.intermediaries_resolved) ||
        missing.length ||
        disconnected ||
        holds.some((h) => h.id.startsWith('role.') || h.id.startsWith('use.')) ||
        Array.from(positions.values()).some((p) => !roles.some((r) => r.role === p.use.instance_id))
      ) {
        hold(
          'construction',
          !choice
            ? 'A unique complete set of exact role witnesses is required'
            : 'Do not bypass an unbound intermediary or duplicate a project instance',
          ...missing.map((i) => i.id),
          ...holds
            .filter(
              (h) =>
                !radial ||
                h.id.startsWith('role.') ||
                h.id.startsWith('use.') ||
                radial.blockers.includes(h.id),
            )
            .map((h) => h.id),
        );
        return;
      }
      const binding = bindProductSelection(selected, choice.bindings, {
        functional_engineering: selected.input.functional_engineering?.context,
        ...(members.length ? { pv_modules: members } : {}),
        fitted_wiring: {
          connection_requirement_basis: 'bound-component-ports.v1',
          ...radial?.wiring,
        },
      });
      const evaluated = evaluateInstalledSystem(binding.input, binding.catalog);
      return {
        input: binding.input,
        ...(radial
          ? {
              calculations: evaluated.calculations,
              safety: evaluated.result.installation_safety,
              evidence: evaluated.examined_evidence,
            }
          : {}),
        status: evaluated.result.status,
        decisions: evaluated.decisions,
        checks: evaluated.functional_engineering?.checks,
      };
    };
    const assembled = materialize();
    return {
      architecture_id: architecture.id,
      ...(radial
        ? { radial: { ...radial.preview, constructed: !!assembled }, eligibility: selected.roles }
        : {}),
      abstract: architecture.topology,
      selection_digest: selected.result_digest,
      requirements: architecture.required_roles,
      roles,
      ...(declarations.length ? { declarations } : {}),
      logical_bindings: architecture.topology.bindings.flatMap((b) => {
        const role = roles.find((r) => r.role === b.role_id);
        return role?.bindings.length === 1 &&
          (positions.has(role.bindings[0]!.key) || structural.has(role.bindings[0]!.key))
          ? [
              {
                ...b,
                key: role.bindings[0]!.key,
                port_id: role.bindings[0]!.witness.interfaces[b.interface_id],
              },
            ]
          : [];
      }),
      choices: projected.choices,
      construction: projected.construction,
      rejected: projected.rejected,
      links,
      ...(charging_scopes.length ? { charging_scopes } : {}),
      members: members.map((m) => ({
        instance_id: m.instance_id,
        component_id: m.record.id,
        port_id: m.port_id,
        source_endpoint_id: m.source_endpoint_id,
      })),
      functional_engineering,
      checks,
      pending,
      calculations: selected.functional_engineering?.calculations,
      conflicts,
      holds,
      assembled,
    };
  });
  return { basis: 'proposed_design' as const, authority: 'diagnostic_only' as const, alternatives };
}
