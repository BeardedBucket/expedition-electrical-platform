import operationalPlan from '../../../data/schemas/operational-plan.schema.json' with { type: 'json' };
import standardsPlan from '../../../data/schemas/electrical-standards-plan.schema.json' with { type: 'json' };
import operationalReport from '../../../data/schemas/operational-adequacy.schema.json' with { type: 'json' };
import { validateOperationalPlan } from './operational-plan.js';
import operatingPointSchema from '../../../data/schemas/engineering-operating-point.schema.json' with { type: 'json' };
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import inputSchema from '../../../data/schemas/architecture-generation-input.schema.json' with { type: 'json' };
import policySchema from '../../../data/schemas/architecture-generation-policy.schema.json' with { type: 'json' };
import resultSchema from '../../../data/schemas/architecture-generation.schema.json' with { type: 'json' };
import { assertPortableValue, serializePassportValue } from './portable-json.js';
import type {
  ArchitectureGenerationInput,
  ArchitectureGenerationPolicy,
} from './architecture-generation-contracts.js';

type Validator = ((value: unknown) => boolean) & {
  errors?: readonly { instancePath?: string; message?: string }[];
};
const AjvCtor = Ajv2020 as unknown as new (options: Record<string, unknown>) => {
  addSchema(schema: unknown): void;
  compile(schema: unknown): Validator;
};
const ajv = new AjvCtor({ allErrors: true, strict: false, strictNumbers: true });
(addFormats as unknown as (instance: unknown) => void)(ajv);
ajv.addSchema(operationalPlan);
ajv.addSchema(standardsPlan);
ajv.addSchema(operationalReport);
ajv.addSchema(operatingPointSchema);
ajv.addSchema(inputSchema);
ajv.addSchema(policySchema);
const validators = {
  input: ajv.compile(inputSchema),
  policy: ajv.compile(policySchema),
  result: ajv.compile(resultSchema),
};

export const assertArchitectureSchema = (value: unknown, kind: keyof typeof validators): void => {
  assertPortableValue(value);
  const validate = validators[kind];
  if (!validate(value))
    throw new TypeError(
      `${kind} schema rejected: ${(validate.errors ?? []).map((error) => `${error.instancePath}: ${error.message}`).join('; ')}`,
    );
};

export const assertUniqueIds = <T extends { readonly id: string }>(
  values: readonly T[],
  label: string,
): void => {
  if (new Set(values.map((value) => value.id)).size !== values.length)
    throw new TypeError(`Duplicate ${label} identity.`);
};

export const validateGenerationBoundary = (
  input: ArchitectureGenerationInput,
  policy: ArchitectureGenerationPolicy,
): void => {
  assertArchitectureSchema(input, 'input');
  assertArchitectureSchema(policy, 'policy');
  const requirements = input.requirements;
  const groups = requirements.central_dc_feeder?.groups ?? [];
  const assignedLoads = groups.flatMap(({ load_ids }) => [...load_ids]);
  assertUniqueIds(groups, 'distribution group');
  const assignedSources = groups.flatMap(({ charging_source_id }) =>
    charging_source_id ? [charging_source_id] : [],
  );
  if (
    new Set(assignedSources).size !== assignedSources.length ||
    assignedSources.some(
      (id) =>
        !requirements.charging_sources.some(
          (source) =>
            source.id === id &&
            (source.kind === 'solar' || source.kind === 'vehicle') &&
            !source.reverse_load_id,
        ),
    ) ||
    new Set(assignedLoads).size !== assignedLoads.length ||
    assignedLoads.some((id) => !requirements.loads.some((load) => load.id === id)) ||
    requirements.charging_sources.some(
      (source) => source.reverse_load_id && assignedLoads.includes(source.reverse_load_id),
    )
  )
    throw new TypeError('Each radial distribution load must have one valid feeder assignment.');

  if (
    requirements.ac_feeder &&
    ((!requirements.central_dc_feeder &&
      requirements.ac_feeder.version !== 'single-phase-ac-feeder.v3' &&
      requirements.ac_feeder.version !== 'broader-ac-feeder.v1' &&
      requirements.ac_feeder.version !== 'broader-ac-feeder.v2' &&
      requirements.ac_feeder.version !== 'broader-ac-feeder.v3' &&
      requirements.ac_feeder.version !== 'broader-ac-feeder.v4') ||
      (requirements.ac_feeder.version === 'broader-ac-feeder.v1' ||
        requirements.ac_feeder.version === 'broader-ac-feeder.v2' ||
        requirements.ac_feeder.version === 'broader-ac-feeder.v3' ||
        requirements.ac_feeder.version === 'broader-ac-feeder.v4') !==
        Boolean(requirements.ac_feeder.mode) ||
      (requirements.ac_feeder.mode === 'single_phase' &&
        requirements.ac_feeder.version !== 'broader-ac-feeder.v3' &&
        requirements.ac_feeder.version !== 'broader-ac-feeder.v4') ||
      (requirements.ac_feeder.version === 'broader-ac-feeder.v4') !==
        Boolean(requirements.ac_feeder.coordinated_input_w) ||
      (requirements.ac_feeder.coordinated_input_w !== undefined &&
        (requirements.ac_feeder.version !== 'broader-ac-feeder.v4' ||
          requirements.ac_feeder.arrangement !== 'separate' ||
          requirements.ac_feeder.conversion?.inverter !== true ||
          requirements.ac_feeder.coordinated_input_w[0] +
            requirements.ac_feeder.coordinated_input_w[1] !==
            requirements.ac_feeder.inverter_input_w)) ||
      !requirements.operating_point ||
      requirements.operational_plan ||
      requirements.loads.some((load) => load.domain.kind !== 'dc'))
  ) {
    throw new TypeError(
      'Single-phase AC coupling requires the explicit central DC operating feeder.',
    );
  }
  if (requirements.operational_plan) {
    validateOperationalPlan(requirements.operational_plan);
    const ids = requirements.operational_plan.loads.map((l) => l.load_id).sort();
    if (
      serializePassportValue(ids) !==
      serializePassportValue(requirements.loads.map((l) => l.id).sort())
    )
      throw Error('Operational loads must match all architecture demands');
  }
  if (requirements.operating_point) {
    const point = requirements.operating_point;
    if (
      serializePassportValue([...point.coincident_load_ids].sort()) !==
        serializePassportValue(requirements.loads.map((l) => l.id).sort()) ||
      requirements.loads.some(
        (l) =>
          (!requirements.operational_plan && l.required_power_w === undefined) ||
          l.schedule !== undefined,
      ) ||
      (requirements.storage?.desired_autonomy_hours !== undefined && !requirements.operational_plan)
    )
      throw new TypeError(
        'Operating point requires every explicit simultaneous load power and no temporal/autonomy claim',
      );
    assertUniqueIds(
      point.external_supplies.map((s) => ({ id: s.domain_id })),
      'external supply',
    );
    if (
      point.external_supplies.some((s) => !input.assumptions.some((a) => a.id === s.assumption_id))
    )
      throw new TypeError('External operating supply requires explicit project assumption');
  }
  for (const load of requirements.loads)
    if (
      load.dc_supply &&
      (load.domain.kind !== 'ac' ||
        !input.assumptions.some((a) => a.id === load.dc_supply!.assumption_id))
    )
      throw new TypeError(
        'Intermediate DC feed requires an AC boundary and explicit project assumption',
      );
  assertUniqueIds(requirements.loads, 'load');
  assertUniqueIds(requirements.charging_sources, 'charging source');
  assertUniqueIds(input.assumptions, 'assumption');
  assertUniqueIds(requirements.unsupported_requirements ?? [], 'unsupported requirement');
  assertUniqueIds(requirements.functional_requirements?.roles ?? [], 'supporting role');
  if (
    requirements.loads.length + (requirements.functional_requirements?.roles.length ?? 0) >
      policy.bounds.max_loads ||
    requirements.charging_sources.length > policy.bounds.max_charging_sources
  )
    throw new TypeError(
      'Requirements exceed generation policy admission bounds; nothing was truncated.',
    );
  // Contradictory input declarations are retained and evaluated as blocked;
  // malformed/nonportable input is rejected before generation. Absence is legal.
};
