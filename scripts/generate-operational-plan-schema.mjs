import { readFileSync, writeFileSync } from 'node:fs';
import { format, resolveConfig } from 'prettier';
const text = { type: 'string', minLength: 1 },
  n = { type: 'number', minimum: 0 },
  pos = { type: 'number', exclusiveMinimum: 0 },
  f = { type: 'number', minimum: 0, maximum: 1 },
  ids = { type: 'array', items: text, uniqueItems: true };
const obj = (properties, required = []) => ({
    type: 'object',
    additionalProperties: false,
    properties,
    required,
  }),
  arr = (items) => ({ type: 'array', items });
const span = { start_h: n, end_h: pos };
const plan = obj(
  {
    version: { enum: ['operational-plan.v1', 'operational-plan.v2'] },
    id: text,
    horizon_hours: pos,
    assumption_ids: ids,
    context: obj({ timezone: text, season: text, resource_label: text }),
    charging_control: obj(
      {
        version: { const: 'shared-charging-control.v1' },
        bank_id: text,
        assumption_id: text,
        coordination: { enum: ['battery_current_feedback', 'independent_voltage', 'fixed_output'] },
        load_step_response: { enum: ['confirmed', 'unresolved', 'absent'] },
        bms_response: { enum: ['confirmed', 'unresolved', 'absent'] },
        sources: arr(
          obj(
            {
              source_id: text,
              voltage_target_v: pos,
              stage: { enum: ['bulk', 'absorption', 'float'] },
              reverse_current_blocking: { enum: ['confirmed', 'unresolved'] },
            },
            ['source_id', 'voltage_target_v', 'stage', 'reverse_current_blocking'],
          ),
        ),
        intervals: arr(
          obj({ ...span, battery_current_limit_a: n, charge_enabled: { type: 'boolean' } }, [
            'start_h',
            'end_h',
          ]),
        ),
      },
      [
        'version',
        'bank_id',
        'assumption_id',
        'coordination',
        'load_step_response',
        'bms_response',
        'sources',
        'intervals',
      ],
    ),
    loads: arr(
      obj(
        {
          load_id: text,
          modes: arr(
            obj(
              {
                id: text,
                power_w: n,
                apparent_power_va: n,
                power_factor: { ...pos, maximum: 1 },
                startup: obj(
                  {
                    power_w: n,
                    apparent_power_va: n,
                    duration_s: pos,
                    recovery_s: n,
                    recovery_fraction: f,
                  },
                  ['power_w', 'duration_s'],
                ),
              },
              ['id'],
            ),
          ),
          intervals: arr(obj({ ...span, mode_id: text }, ['start_h', 'end_h', 'mode_id'])),
          repeat_hours: pos,
          default_mode_id: text,
        },
        ['load_id', 'modes', 'intervals'],
      ),
    ),
    sources: arr(
      obj(
        {
          source_id: text,
          kind: { enum: ['solar', 'vehicle', 'shore', 'generator'] },
          outside_windows: { enum: ['unavailable', 'unknown'] },
          intervals: arr(obj({ ...span, input_power_w: n, stc_fraction: n }, ['start_h', 'end_h'])),
          repeat_hours: pos,
          array_id: text,
          derate_fraction: f,
        },
        ['source_id', 'kind', 'outside_windows', 'intervals'],
      ),
    ),
    device_baselines: arr(
      obj({ role_id: text, domain_id: text, power_w: n, assumption_id: text }, [
        'role_id',
        'assumption_id',
      ]),
    ),
    battery: obj(
      {
        bank_id: text,
        initial_soc: f,
        minimum_soc: f,
        maximum_soc: f,
        usable_fraction: f,
        charge_efficiency: { ...pos, maximum: 1 },
        discharge_efficiency: { ...pos, maximum: 1 },
        acceptance: arr(
          obj({ lower_soc: f, upper_soc: f, max_current_a: n }, [
            'lower_soc',
            'upper_soc',
            'max_current_a',
          ]),
        ),
      },
      ['bank_id'],
    ),
    exclusions: arr(
      obj(
        {
          id: text,
          load_ids: ids,
          maximum_active: { type: 'integer', minimum: 1 },
          assumption_id: text,
        },
        ['id', 'load_ids', 'maximum_active', 'assumption_id'],
      ),
    ),
    goals: arr(
      obj(
        {
          id: text,
          kind: { enum: ['service', 'no_charge_autonomy', 'energy_neutral', 'recharge'] },
          priority: { enum: ['mandatory', 'preferred'] },
          ...span,
          target_soc: f,
        },
        ['id', 'kind', 'priority', 'start_h', 'end_h'],
      ),
    ),
  },
  [
    'version',
    'id',
    'horizon_hours',
    'assumption_ids',
    'loads',
    'sources',
    'device_baselines',
    'goals',
  ],
);
plan.allOf = [
  {
    if: { properties: { version: { const: 'operational-plan.v1' } } },
    then: { not: { required: ['charging_control'] } },
  },
];
const cause = obj(
  {
    code: {
      enum: [
        'source_authority_pending',
        'manufacturer_fact_missing',
        'manufacturer_fact_conflict',
        'installed_context_missing',
        'user_requirement_missing',
        'scenario_missing',
        'topology_missing',
        'engineering_capability_missing',
        'mandatory_mismatch',
      ],
    },
    owner: { enum: ['manufacturer_review', 'installer', 'user', 'engineering'] },
    subject: text,
    input: text,
    explanation: text,
  },
  ['code', 'owner', 'subject', 'input', 'explanation'],
);
// Report internals are additionally reconstructed byte-for-byte by normal codecs;
// this schema validates its public version/scope/axis boundary, not a new source registry.
const report = {
  type: 'object',
  required: [
    'version',
    'plan_id',
    'scope',
    'evidence_authority',
    'mandatory',
    'mathematical_completeness',
    'causes',
    'slices',
    'trajectory',
    'goals',
    'remedies',
  ],
  properties: {
    version: { const: 'operational-adequacy.v1' },
    plan_id: text,
    scope: { const: 'bounded-time-resolved-electrical-and-energy-model' },
    evidence_authority: { enum: ['simulation_only', 'canonical_or_withheld'] },
    mandatory: { enum: ['satisfied', 'blocked', 'unresolved'] },
    mathematical_completeness: { enum: ['complete', 'incomplete'] },
    causes: arr(cause),
    slices: arr({ type: 'object' }),
    trajectory: arr({ type: 'object' }),
    goals: arr({ type: 'object' }),
    remedies: arr({ type: 'object' }),
  },
};
for (const [name, body] of [
  ['operational-plan', plan],
  ['operational-adequacy', report],
]) {
  const result = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $id: 'urn:expedition-electrical-platform:schema:' + name,
      ...body,
    },
    file = 'data/schemas/' + name + '.schema.json',
    bytes = await format(JSON.stringify(result), {
      ...(await resolveConfig(file)),
      parser: 'json',
    });
  if (process.argv.includes('--check')) {
    if (readFileSync(file, 'utf8') !== bytes) throw Error('Stale operational schema ' + name);
  } else writeFileSync(file, bytes);
}
