import { correctedConductorAmpacity } from './conductor-ampacity.js';
import { projectWitness } from './circuit-demand-evidence.js';
import { publishedProtectionEnvironment } from './published-rating-applicability.js';
import {
  evaluatePvControllerCapacity,
  pvEnvelopeInputVersion,
  type PvInstallation,
} from './engineering-envelope.js';
import { evaluatePublishedEngineeringEnvelope } from './engineering-envelope-authority.js';
import type { PassportStatus } from './engineering-passport-contracts.js';
import {
  circuitLegResistance,
  dcFaultQualification,
  circuitTerminationChecks,
  type ConductorLeg,
  type Termination,
} from './installed-circuit.js';
import type { InstalledSystemContext } from './installed-system-context.js';
import { statusOf } from './nominal-domain-semantics.js';
import type { StorageFaultEnvelope } from './installed-storage-assembly.js';
import {
  availablePvInputW,
  exactPvInputChecks,
  pvControllerOperating,
} from './pv-controller-operating.js';
import { directionalDcRating } from './directional-dc-conversion.js';
import {
  matingPoint,
  pvCableAssemblyFit,
  pvCableEndFit,
  pvMatingDuty,
  applicablePvMatingDuty,
  type FittedDcCableAssembly,
} from './pv-mating-assembly.js';

export interface InstalledPvArray {
  readonly version: 'installed-pv-array.v1' | 'installed-pv-array.v2';
  readonly source_domain_id: string;
  readonly input_binding_id: string;
  readonly controller_instance_id: string;
  readonly installation: PvInstallation;
  readonly assumption_id: string;
  readonly cell_assumption_id?: string;
  readonly ambient_c: number;
  readonly maximum_string_drop_v: number;
  readonly fault?: StorageFaultEnvelope;
  readonly require_string_isolation?: boolean;
  readonly strings: readonly {
    readonly id: string;
    readonly module_port_id: string;
    readonly module_instance_ids: readonly string[];
    readonly protector?: {
      readonly instance_id: string;
      readonly relationship_id: string;
      readonly line_port_id: string;
      readonly application_index?: number;
      readonly load_port_id: string;
      readonly closed_configuration_id?: string;
      readonly open_configuration_id?: string;
    };
    readonly wires: readonly {
      readonly id: string;
      readonly cable_id: string;
      readonly connector_assembly?: FittedDcCableAssembly;
      readonly leg: ConductorLeg;
      readonly from: Termination;
      readonly to: Termination;
    }[];
  }[];
}

const verdict = (condition: boolean | undefined): PassportStatus =>
  condition === undefined ? 'unresolved' : condition ? 'satisfied' : 'blocked';
const within = (value: number, range: { min: number; max: number }) =>
  range.min <= value && value <= range.max;

export function evaluateInstalledPvArrays(context: InstalledSystemContext) {
  const { pv_array, pv_arrays } = context.topology;
  if (!pv_arrays) return pv_array ? [evaluateInstalledPvArray(context, pv_array)] : [];
  const arrays = pv_arrays;
  // Separate controllers and aggregate source domains cannot share a physical
  // module, input lead, switch or cable assembly under this contract.
  const identities = arrays.flatMap((array) => [
    array.controller_instance_id,
    array.source_domain_id,
    array.input_binding_id,
    ...array.strings.flatMap((string) => [
      ...string.module_instance_ids,
      ...(string.protector ? [string.protector.instance_id] : []),
      ...string.wires.flatMap((wire) => [
        wire.id,
        ...(wire.connector_assembly ? [wire.connector_assembly.instance_id] : []),
      ]),
    ]),
  ]);
  if (
    pv_array ||
    arrays.some((array) => array.version !== 'installed-pv-array.v2') ||
    new Set(identities).size !== identities.length
  )
    throw new TypeError(
      'Installed PV arrays require independent controller and physical identities.',
    );
  return arrays.map((array) => evaluateInstalledPvArray(context, array));
}

function evaluateInstalledPvArray(context: InstalledSystemContext, array: InstalledPvArray) {
  const exact = array.version === 'installed-pv-array.v2';
  const { bindings, decide, consume, componentFor } = context;
  const binding = bindings.get(array.input_binding_id);
  const { controller_instance_id: owner, installation: pv } = array;
  const controller = componentFor(owner);
  const memberIds = array.strings.flatMap((row) => row.module_instance_ids);
  const wireIds = array.strings.flatMap((row) => row.wires.map((wire) => wire.id));
  const protectors = array.strings.flatMap((row) =>
    row.protector ? [row.protector.instance_id] : [],
  );
  const cableInstances = exact
    ? array.strings.flatMap((row) =>
        row.wires.flatMap((wire) =>
          wire.connector_assembly ? [wire.connector_assembly.instance_id] : [],
        ),
      )
    : [];
  const physicalIds = [...memberIds, ...wireIds, ...protectors, ...cableInstances];
  const source = context.domains.get(array.source_domain_id);
  const logicalInput = [...context.edges.values()].filter(
    (edge) =>
      edge.kind === 'wire' &&
      edge.from === array.source_domain_id &&
      edge.to === array.input_binding_id,
  );
  const charge = [...context.edges.values()].filter(
    (edge) =>
      edge.kind === 'power_path' &&
      edge.from === array.input_binding_id &&
      edge.instance_id === owner,
  );
  if (
    !binding ||
    binding.instance_id !== owner ||
    binding.domain_id !== source?.id ||
    source.kind !== 'pv_dc' ||
    controller.id !== pv.controller_id ||
    charge.length !== 1 ||
    logicalInput.length !== 1 ||
    context.topology.fitted_conductors?.some((run) => run.wire_edge_id === logicalInput[0]?.id) ||
    !pv.strings.some((string) => string.terminal_id === binding.port_id) ||
    array.strings.length !== pv.strings.length ||
    new Set(pv.strings.map((row) => row.id)).size !== pv.strings.length ||
    new Set(physicalIds).size !== physicalIds.length ||
    physicalIds.includes(owner) ||
    [...bindings.values()].some((entry) => physicalIds.includes(entry.instance_id)) ||
    [...context.edges.keys()].some((id) => physicalIds.includes(id))
  ) {
    throw new TypeError(
      'PV modules, wires and protectors require distinct exact ownership and a selected solar path.',
    );
  }
  const productIds: string[] = [];
  const profile = consume(
    controller,
    'engineering_profile',
    controller.engineering_profile,
    productIds,
  );
  const limits = profile?.pv_controller_limits;
  const moduleProfiles = new Map<string, NonNullable<typeof profile>>();
  for (const id of memberIds) {
    const module = componentFor(id);
    const record = consume(module, 'engineering_profile', module.engineering_profile, productIds);
    if (record?.pv) moduleProfiles.set(record.component_id, record);
  }
  const cellAuthority =
    !!array.cell_assumption_id && projectWitness(context, array.cell_assumption_id);
  const electrical =
    profile && cellAuthority
      ? evaluatePublishedEngineeringEnvelope(
          {
            ...pvEnvelopeInputVersion(controller),
            profiles: [...moduleProfiles.values(), profile],
            pv,
          },
          exact,
        )
      : undefined;
  const selectedChecks =
    electrical?.checks.filter((row) => row.code !== 'installation_constraints') ?? [];
  const voltage = electrical?.calculations.filter((calc) => /\.(cold|hot)_voc$/.test(calc.id));
  const maximumV = voltage?.length ? Math.max(...voltage.map((calc) => calc.value)) : undefined;
  const tracking = electrical?.checks.filter((check) => check.code === 'conditional_pv_power');
  const referenceW =
    tracking?.length && tracking.every((check) => check.actual !== undefined)
      ? tracking.reduce((sum, check) => sum + check.actual!, 0)
      : undefined;
  const currents = pv.strings.map((string) => {
    const model = moduleProfiles.get(string.module_id)?.pv;
    return model?.isc_a && model.imp_a && pv.current_upper_factors
      ? {
          isc: model.isc_a.value * pv.current_upper_factors.isc,
          imp: model.imp_a.value * pv.current_upper_factors.imp,
        }
      : undefined;
  });
  const aggregate = currents.every((value) => value !== undefined)
    ? {
        isc: currents.reduce((sum, value) => sum + value!.isc, 0),
        imp: currents.reduce((sum, value) => sum + value!.imp, 0),
      }
    : undefined;
  const checks = [
    ...selectedChecks,
    ...evaluatePvControllerCapacity(owner, limits, {
      ...(aggregate ?? {}),
      ...(referenceW === undefined ? {} : { referenceW }),
    }),
  ];
  const envelopeState = statusOf(
    checks.map(({ status }) =>
      status === 'BLOCKED' ? 'blocked' : status === 'ELIGIBLE' ? 'satisfied' : 'unresolved',
    ),
  );
  decide(
    'installed-pv:' + owner + ':electrical',
    envelopeState,
    'installed_pv_envelope',
    'Apply exact model evidence to cell conditions and jointly loaded controller limits.',
    {
      checks,
      calculations: electrical?.calculations ?? [],
      aggregate: aggregate ?? null,
      reference_w: referenceW ?? null,
      limits: limits ?? null,
    },
    productIds,
    array.cell_assumption_id ? [array.cell_assumption_id] : [],
  );
  const rootSupply = context.request.requirements.supplies.filter(
    (row) => row.from === array.source_domain_id && row.edge_ids.includes(charge[0]!.id),
  );
  const projectResource = context.request.requirements.operating_point?.external_supplies.find(
    (row) => row.domain_id === array.source_domain_id,
  );
  const operating =
    pv.battery_nominal_v === undefined
      ? undefined
      : pvControllerOperating(controller, limits, pv, selectedChecks, pv.battery_nominal_v, exact);
  const rawW = projectResource?.power_limit_w;
  const ratedInput =
    rawW !== undefined &&
    operating?.input_limit_w !== undefined &&
    projectResource &&
    projectWitness(context, projectResource.assumption_id)
      ? availablePvInputW(rawW, operating.input_limit_w, operating.trackers)
      : undefined;
  const outputW = rootSupply.length === 1 ? rootSupply[0]!.required_power_w : undefined;
  const efficiency = operating?.efficiency;
  const dispatch = statusOf([
    operating?.status ?? 'unresolved',
    verdict(
      ratedInput !== undefined && outputW !== undefined && efficiency !== undefined
        ? outputW <= ratedInput * efficiency
        : undefined,
    ),
  ]);
  decide(
    'installed-pv:' + owner + ':dispatch',
    dispatch,
    'installed_pv_dispatch',
    'Reconcile the exact PV route output with the independently qualified tracker and shared input ceilings.',
    {
      raw_w: rawW ?? null,
      available_input_w: ratedInput ?? null,
      clipped_w: rawW !== undefined && ratedInput !== undefined ? rawW - ratedInput : null,
      delivered_output_w: outputW ?? null,
      delivered_input_w:
        outputW !== undefined && efficiency !== undefined ? outputW / efficiency : null,
      trackers: operating?.trackers ?? [],
    },
    productIds,
    projectResource ? [projectResource.assumption_id] : [],
  );
  const occupied = new Set<string>();
  const stringStates = array.strings.map((physical, ordinal) => {
    const string = pv.strings[ordinal];
    if (
      !string ||
      physical.id !== string.id ||
      physical.module_instance_ids.length !== string.series_count
    )
      throw new TypeError('The PV circuit must cover the exact array string inventory.');
    const member = moduleProfiles.get(string.module_id)?.pv;
    const facts = [...productIds];
    const terminalPort = consume(
      controller,
      'ports.' + string.terminal_id,
      controller.ports?.find((row) => row.id === string.terminal_id),
      facts,
    );
    const path = consume(controller, 'power_paths', controller.power_paths, facts)?.find(
      (row) =>
        row.from_port === string.terminal_id &&
        controller.capabilities?.some(
          (capability) =>
            capability.id === row.capability_id && capability.type === 'solar_energy_conversion',
        ),
    );
    const pathOwnsOutput =
      path &&
      [...context.edges.values()].some(
        (edge) =>
          edge.kind === 'power_path' &&
          edge.from === binding.id &&
          controller.power_paths?.some(
            (canonical) =>
              canonical.id === edge.power_path_id && canonical.to_port === path.to_port,
          ),
      );
    const members = physical.module_instance_ids.map((id) => {
      const record = componentFor(id);
      const port = consume(
        record,
        'ports.' + physical.module_port_id,
        record.ports?.find((row) => row.id === physical.module_port_id),
        facts,
      );
      return record.id === string.module_id && port?.domain === 'dc' && port.direction === 'output';
    });
    const permitted = statusOf([
      verdict(
        terminalPort && path
          ? terminalPort.domain === 'dc' && terminalPort.direction === 'input' && !!pathOwnsOutput
          : undefined,
      ),
      verdict(
        member?.maximum_series_modules
          ? member.maximum_series_modules.value >= string.series_count
          : undefined,
      ),
      verdict(
        member?.maximum_parallel_strings
          ? member.maximum_parallel_strings.value >=
              pv.strings.filter((row) => row.tracker_id === string.tracker_id).length
          : undefined,
      ),
      verdict(members.every(Boolean)),
    ]);
    const own = currents[ordinal];
    const others = currents.flatMap((current, index) =>
      index !== ordinal &&
      (!limits?.tracker_inputs_isolated?.value ||
        pv.strings[index]?.tracker_id === string.tracker_id)
        ? [current]
        : [],
    );
    const reverse =
      limits?.maximum_battery_backfeed_a && others.every((current) => current !== undefined)
        ? limits.maximum_battery_backfeed_a.value +
          others.reduce((sum, current) => sum + current!.isc, 0)
        : undefined;
    const reverseSafe =
      reverse !== undefined && member?.max_reverse_current_a
        ? reverse <= member.max_reverse_current_a.value
        : reverse === 0
          ? true
          : undefined;
    const exposure = own && reverse !== undefined ? Math.max(own.isc, reverse) : undefined;
    const fault = array.fault;
    const protector = physical.protector;
    const protectorRecord = protector ? componentFor(protector.instance_id) : undefined;
    const rating =
      protectorRecord &&
      consume(protectorRecord, 'circuit_protection', protectorRecord.circuit_protection, facts);
    type Application = import('./installed-circuit.js').InterruptingApplication;
    const matchesApplication = (row: Application) =>
      row.use === 'primary' &&
      row.domain === 'dc' &&
      row.breaker?.direction === 'bidirectional' &&
      row.breaker.poles_in_series === 1 &&
      row.breaker.line_port_id === protector?.line_port_id &&
      (row.breaker.polarity === undefined || row.breaker.polarity === 'positive');
    const environment = (row: Application) =>
      context.currentTerminalRatings || row.rating_environment_basis
        ? publishedProtectionEnvironment(
            row,
            projectWitness(context, array.assumption_id) ? array.ambient_c : undefined,
          )
        : undefined;
    const fitsApplication = (row: Application) =>
      matchesApplication(row) &&
      (environment(row)?.status ??
        (row.ambient_c && within(array.ambient_c, row.ambient_c)
          ? 'applicable'
          : 'outside_scope')) === 'applicable';
    const selectedApplication =
      rating?.kind === 'breaker' && protector?.application_index !== undefined
        ? rating.applications[protector.application_index]
        : undefined;
    const application =
      rating?.kind === 'breaker'
        ? exact
          ? selectedApplication && fitsApplication(selectedApplication)
            ? selectedApplication
            : undefined
          : rating.applications.find(fitsApplication)
        : undefined;
    const matchingApplication =
      exact && selectedApplication && matchesApplication(selectedApplication)
        ? selectedApplication
        : !exact && rating?.kind === 'breaker'
          ? rating.applications.find(matchesApplication)
          : undefined;
    const applicationEnvironment = matchingApplication && environment(matchingApplication);
    const applicationStatus = verdict(
      application
        ? !exact || !application.additional_conditions?.length
          ? true
          : undefined
        : applicationEnvironment || !rating
          ? undefined
          : false,
    );
    const interrupt = application?.interruption;
    const clearing = application?.total_clearing;
    const faultKnown =
      fault &&
      projectWitness(context, fault.assumption_id) &&
      maximumV !== undefined &&
      exposure !== undefined;
    const deviceMapped =
      protectorRecord &&
      protector &&
      rating?.kind === 'breaker' &&
      consume(protectorRecord, 'protection', protectorRecord.protection, facts)?.instances.some(
        (row) =>
          row.id === rating.protection_id &&
          (!exact || (row.function === 'overcurrent' && row.application === 'external_circuit')) &&
          row.target?.kind === 'conductive_relationship' &&
          row.target.id === protector.relationship_id,
      ) &&
      consume(
        protectorRecord,
        'conductive_relationships',
        protectorRecord.conductive_relationships,
        facts,
      )?.some(
        (row) =>
          row.id === protector.relationship_id &&
          (!exact || row.participants.length === 2) &&
          (!exact || protector.line_port_id !== protector.load_port_id) &&
          [protector.line_port_id, protector.load_port_id].every((id) =>
            row.participants.some((entry) => entry.kind === 'port' && entry.id === id),
          ),
      ) &&
      consume(protectorRecord, 'switching', protectorRecord.switching, facts)?.configurations.some(
        (row) =>
          row.id === protector.closed_configuration_id &&
          row.active_relationship_ids.includes(protector.relationship_id),
      ) &&
      protectorRecord.switching?.configurations.some(
        (row) =>
          row.id === protector.open_configuration_id &&
          !row.active_relationship_ids.includes(protector.relationship_id),
      );
    const applicableFault = faultKnown ? fault : undefined;
    const independentProtection =
      exact && protector
        ? {
            application: applicationStatus,
            relationship: verdict(deviceMapped),
            working_voltage_and_current: verdict(
              applicableFault && application && member?.max_series_fuse_a && own
                ? applicableFault.working_voltage_v.max >= maximumV! &&
                    application.working_voltage_v >= applicableFault.working_voltage_v.max &&
                    applicableFault.prospective_a.max >= exposure! &&
                    own.isc <= application.continuous_a &&
                    (application.nominal_a ?? application.continuous_a) <=
                      member.max_series_fuse_a.value
                : undefined,
            ),
            interruption: dcFaultQualification(interrupt, applicableFault),
            total_clearing: dcFaultQualification(clearing, applicableFault),
            time: verdict(
              applicableFault && clearing
                ? clearing.maximum_s <= applicableFault.maximum_clearing_s &&
                    clearing.maximum_a2s > 0 &&
                    clearing.prospective_a.min > (application?.continuous_a ?? 0)
                : undefined,
            ),
            reverse_continuity:
              reverseSafe === true
                ? ('satisfied' as const)
                : verdict(
                    reverse !== undefined &&
                      member?.max_reverse_current_a &&
                      applicableFault &&
                      applicableFault.prospective_a.min <= member.max_reverse_current_a.value
                      ? applicableFault.prospective_a.max >= reverse
                      : undefined,
                  ),
            reverse_withstand: verdict(
              reverseSafe === true
                ? true
                : clearing && member?.max_reverse_withstand_a2s
                  ? clearing.maximum_a2s <= member.max_reverse_withstand_a2s.value
                  : undefined,
            ),
          }
        : undefined;
    // A high-current fault clearing row cannot close an unrepresented band
    // between the continuously tolerated current and the minimum fault.
    const protectedState = independentProtection
      ? statusOf(Object.values(independentProtection))
      : protector
        ? statusOf([
            verdict(deviceMapped),
            applicationStatus,
            verdict(
              reverseSafe === true
                ? true
                : clearing && member?.max_reverse_withstand_a2s
                  ? clearing.maximum_a2s <= member.max_reverse_withstand_a2s.value
                  : undefined,
            ),
            verdict(
              faultKnown &&
                application &&
                interrupt?.dc_time_constant_ms &&
                clearing &&
                member?.max_series_fuse_a &&
                own
                ? fault.working_voltage_v.max >= maximumV! &&
                    application.working_voltage_v >= fault.working_voltage_v.max &&
                    fault.prospective_a.max >= exposure! &&
                    within(fault.working_voltage_v.min, interrupt.voltage_v) &&
                    within(fault.working_voltage_v.max, interrupt.voltage_v) &&
                    within(fault.prospective_a.min, interrupt.prospective_a) &&
                    within(fault.prospective_a.max, interrupt.prospective_a) &&
                    within(fault.prospective_a.min, clearing.prospective_a) &&
                    within(fault.prospective_a.max, clearing.prospective_a) &&
                    within(fault.dc_time_constant_ms, interrupt.dc_time_constant_ms) &&
                    clearing.maximum_s <= fault.maximum_clearing_s &&
                    own.isc <= application.continuous_a &&
                    (application.nominal_a ?? application.continuous_a) <=
                      member.max_series_fuse_a.value
                : undefined,
            ),
          ])
        : reverseSafe === false
          ? ('blocked' as const)
          : array.require_string_isolation
            ? ('unresolved' as const)
            : verdict(reverseSafe);
    const endpoint = (
      instance_id: string,
      port_id: string,
      conductor: 'positive' | 'negative',
    ) => ({ instance_id, port_id, conductor });
    const parts = physical.module_instance_ids;
    const expected = [
      [
        endpoint(owner, string.terminal_id, 'negative'),
        endpoint(parts[0]!, physical.module_port_id, 'negative'),
      ],
      ...parts
        .slice(1)
        .map((id, i) => [
          endpoint(parts[i]!, physical.module_port_id, 'positive'),
          endpoint(id, physical.module_port_id, 'negative'),
        ]),
      ...(protector
        ? [
            [
              endpoint(parts.at(-1)!, physical.module_port_id, 'positive'),
              endpoint(protector.instance_id, protector.line_port_id, 'positive'),
            ],
            [
              endpoint(protector.instance_id, protector.load_port_id, 'positive'),
              endpoint(owner, string.terminal_id, 'positive'),
            ],
          ]
        : [
            [
              endpoint(parts.at(-1)!, physical.module_port_id, 'positive'),
              endpoint(owner, string.terminal_id, 'positive'),
            ],
          ]),
    ];
    if (expected.length !== physical.wires.length)
      throw new TypeError(
        'The PV string must own a return, each series junction and the complete fitted outgoing path.',
      );
    // A source-side section cannot borrow its series breaker's clearing
    // ability. Rate the fitted legs and points for the maximum declared
    // current even where an installed fault could bypass that breaker.
    const normalA =
      exact && exposure !== undefined && applicableFault
        ? Math.max(exposure, applicableFault.prospective_a.max)
        : exposure;
    const workingV =
      maximumV === undefined
        ? undefined
        : Math.max(maximumV, protector && fault ? fault.working_voltage_v.max : maximumV);
    const qualifiedClearing =
      !exact ||
      (independentProtection?.application === 'satisfied' &&
        independentProtection.relationship === 'satisfied' &&
        independentProtection.working_voltage_and_current === 'satisfied' &&
        independentProtection.interruption === 'satisfied' &&
        independentProtection.total_clearing === 'satisfied' &&
        independentProtection.time === 'satisfied')
        ? clearing
        : undefined;
    const faultEnergy = protector ? qualifiedClearing?.maximum_a2s : undefined;
    const operatingAmbient = projectWitness(context, array.assumption_id)
      ? array.ambient_c
      : undefined;
    const matingChecks: {
      wire_index: number;
      instance_id: string | null;
      point_id: string | null;
      result: ReturnType<typeof applicablePvMatingDuty>;
    }[] = [];
    const conductorStates = physical.wires.map((wire, i) => {
      const thermal = wire.leg.thermal;
      const ampacity = correctedConductorAmpacity(
        wire.leg,
        (id) => projectWitness(context, id),
        array.ambient_c,
      );
      const fitted = exact ? wire.connector_assembly : undefined;
      const cable = fitted ? componentFor(fitted.instance_id) : undefined;
      const publishedCable =
        cable && consume(cable, 'preterminated_dc_cable', cable.preterminated_dc_cable, facts);
      const assemblyState = fitted
        ? publishedCable && cable
          ? pvCableAssemblyFit(cable, fitted, wire.leg)
          : ('unresolved' as const)
        : undefined;
      const us = [wire.from, wire.to].map((term, j) => {
        const assigned = expected[i]![j]!;
        if (term.endpoint_id !== assigned.instance_id || term.conductor !== assigned.conductor)
          throw new TypeError(
            'The fitted PV string bypasses or reverses a member, controller or protector terminal.',
          );
        const record = componentFor(assigned.instance_id);
        const model = consume(
          record,
          'physical_connection_model',
          record.physical_connection_model,
          facts,
        );
        const point = consume(
          record,
          'connection_points.' + term.point_id,
          record.connection_points?.find((row) => row.id === term.point_id),
          facts,
        );
        const physicalKey = JSON.stringify([assigned.instance_id, term.point_id]);
        const terminationRating = point?.termination_rating;
        const qualifiedRating =
          context.currentTerminalRatings && point
            ? context.qualifyTerminal(
                record,
                `connection_points.${point.id}.termination_rating`,
                terminationRating,
                operatingAmbient,
                facts,
              )?.rating
            : terminationRating?.additional_conditions?.length
              ? undefined
              : terminationRating;
        if (term.point_id && occupied.has(physicalKey)) return 'blocked' as const;
        if (term.point_id) occupied.add(physicalKey);
        const mapped =
          model && point
            ? !!model.groups.find(
                (row) => row.port_id === assigned.port_id && row.terminal_ids.includes(point.id),
              ) &&
              !!model.terminals.find(
                (row) => row.point_id === point.id && row.conductor === assigned.conductor,
              )
            : undefined;
        const cablePointId = j === 0 ? fitted?.from_point_id : fitted?.to_point_id;
        const fieldTail =
          context.topology.pv_arrays &&
          publishedCable?.field_end?.point_id === cablePointId &&
          publishedCable?.field_end;
        if (exact && !fieldTail && (fitted || point?.connection_kind === 'mating_connector')) {
          const cablePoint =
            cable && cablePointId
              ? consume(
                  cable,
                  'connection_points.' + cablePointId,
                  cable.connection_points?.find((row) => row.id === cablePointId),
                  facts,
                )
              : undefined;
          const equipmentInterface =
            point &&
            consume(
              record,
              'connection_points.' + point.id + '.dc_mating',
              matingPoint(record, point),
              facts,
            );
          const cableInterface =
            cable &&
            cablePoint &&
            consume(
              cable,
              'connection_points.' + cablePoint.id + '.dc_mating',
              matingPoint(cable, cablePoint),
              facts,
            );
          const duties = protector ? { energy_a2s: faultEnergy } : undefined;
          return statusOf([
            verdict(mapped),
            assemblyState ?? 'unresolved',
            cable
              ? pvCableEndFit(
                  cable,
                  cablePointId,
                  point,
                  equipmentInterface,
                  cableInterface,
                  assigned.conductor,
                  !!context.topology.pv_arrays,
                )
              : ('unresolved' as const),
            ...(context.currentTerminalRatings
              ? [
                  {
                    subject: equipmentInterface,
                    instance: assigned.instance_id,
                    point: term.point_id,
                  },
                  { subject: cableInterface, instance: fitted?.instance_id, point: cablePointId },
                ].map(({ subject, instance, point }) => {
                  const proof = applicablePvMatingDuty(
                    subject,
                    workingV,
                    normalA,
                    operatingAmbient,
                    wire.leg,
                    duties,
                  );
                  matingChecks.push({
                    wire_index: i,
                    instance_id: instance ?? null,
                    point_id: point ?? null,
                    result: proof,
                  });
                  for (const { attribute, scope } of proof.checks)
                    for (const warning of scope?.warnings ?? [])
                      context.warnings.push({
                        ...warning,
                        ...(instance ? { instance_id: instance } : {}),
                        message: 'PV connector ' + attribute + '. ' + warning.message,
                      });
                  return proof.status;
                })
              : [
                  pvMatingDuty(
                    equipmentInterface,
                    workingV,
                    normalA,
                    array.ambient_c,
                    wire.leg,
                    duties,
                  ),
                  pvMatingDuty(
                    cableInterface,
                    workingV,
                    normalA,
                    array.ambient_c,
                    wire.leg,
                    duties,
                  ),
                ]),
          ]);
        }
        const ratings =
          workingV === undefined
            ? undefined
            : circuitTerminationChecks(
                wire.leg,
                term,
                qualifiedRating,
                workingV,
                'dc',
                array.ambient_c,
                faultEnergy,
                normalA,
                context.currentTerminalRatings,
              );
        return statusOf([
          verdict(mapped),
          ...(fieldTail && cable
            ? [
                assemblyState ?? ('unresolved' as const),
                pvCableEndFit(
                  cable,
                  cablePointId,
                  point,
                  undefined,
                  undefined,
                  assigned.conductor,
                  true,
                ),
              ]
            : []),
          verdict(
            point
              ? point.connection_kind === 'field_conductor_terminal'
                ? true
                : undefined
              : undefined,
          ),
          ...Object.entries(ratings ?? {}).flatMap(([key, state]) =>
            key === 'fault_withstand' && !protector ? [] : [state],
          ),
        ]);
      });
      return statusOf([
        ...us,
        verdict(
          workingV !== undefined && wire.leg.insulation_voltage_v !== undefined
            ? wire.leg.insulation_voltage_v >= workingV
            : undefined,
        ),
        verdict(
          thermal &&
            projectWitness(context, thermal.assumption_id) &&
            thermal.ambient_c === array.ambient_c &&
            normalA !== undefined &&
            ampacity !== undefined
            ? ampacity < Math.max(normalA, application?.continuous_a ?? 0)
              ? false
              : exact && protector && (faultEnergy === undefined || !qualifiedClearing)
                ? undefined
                : !protector ||
                  (faultEnergy !== undefined &&
                    !!qualifiedClearing &&
                    thermal.withstand_a2s >= faultEnergy &&
                    thermal.maximum_clearing_s >= qualifiedClearing.maximum_s)
            : undefined,
        ),
      ]);
    });
    const resistances = physical.wires.map(({ leg }) =>
      circuitLegResistance(leg, (id) => Boolean(projectWitness(context, id))),
    );
    const drop =
      own && resistances.every((resistance) => resistance !== undefined)
        ? own.imp * resistances.reduce((sum, r) => sum + r!, 0)
        : undefined;
    const terminalWindow = selectedChecks.filter(
      (check) =>
        check.subject === string.tracker_id &&
        ['operating_lower_voltage', 'run_headroom', 'start_headroom', 'restart_headroom'].includes(
          check.code,
        ),
    );
    const pathRating = directionalDcRating(controller, path);
    const headroom =
      terminalWindow.length === 4 && drop !== undefined
        ? statusOf(
            terminalWindow.map((check) =>
              verdict(
                check.actual !== undefined && check.limit !== undefined
                  ? check.actual - drop >=
                      Math.max(check.limit, pathRating?.input_voltage_v.min ?? check.limit)
                  : undefined,
              ),
            ),
          )
        : 'unresolved';
    const inputChecks = exact
      ? exactPvInputChecks(
          controller,
          string,
          selectedChecks,
          electrical?.calculations ?? [],
          drop ?? 0,
        )
      : undefined;
    const state = statusOf([
      verdict(projectWitness(context, array.assumption_id) || undefined),
      ...(inputChecks?.map(({ status }) =>
        status === 'ELIGIBLE'
          ? ('satisfied' as const)
          : status === 'BLOCKED'
            ? ('blocked' as const)
            : ('unresolved' as const),
      ) ?? []),
      headroom,
      permitted,
      protectedState,
      ...conductorStates,
      verdict(drop === undefined ? undefined : drop <= array.maximum_string_drop_v),
    ]);
    decide(
      'installed-pv:' + owner + ':' + physical.id,
      state,
      'installed_pv_string',
      'Exact series links and returns, terminal occupancy, drop, source-limited operation and directional fault protection.',
      {
        string,
        maximum_v: maximumV ?? null,
        current: own ?? null,
        reverse_current_a: reverse ?? null,
        no_protector_required: reverseSafe ?? null,
        conductor_states: conductorStates,
        ...(matingChecks.length ? { mating_checks: matingChecks } : {}),
        drop_v: drop ?? null,
        terminal_headroom: headroom,
        ...(inputChecks ? { exact_input_checks: inputChecks } : {}),
        protection: protectedState,
        ...(applicationEnvironment ? { protection_environment: applicationEnvironment } : {}),
        ...(independentProtection ? { protection_checks: independentProtection } : {}),
        fault: array.fault ?? null,
        path: path?.id ?? null,
      },
      facts,
      [array.assumption_id, ...(fault ? [fault.assumption_id] : [])],
    );
    return state;
  });
  const sameInput = pv.strings.every((row) => row.terminal_id === binding.port_id);
  const completeVoltage =
    voltage?.length === 2 * new Set(pv.strings.map((row) => row.tracker_id)).size;
  return {
    status: statusOf([envelopeState, dispatch, ...stringStates]),
    path_edge_id: charge[0]!.id,
    ...(completeVoltage && maximumV !== undefined ? { maximum_calculated_voc_v: maximumV } : {}),
    ...(sameInput && aggregate ? { calculated_array_isc_a: aggregate.isc } : {}),
  };
}
