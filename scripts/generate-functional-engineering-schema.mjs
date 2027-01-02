import { readFileSync, writeFileSync } from 'node:fs';
import { format, resolveConfig } from 'prettier';
// One closed codec owns profile, selection and installed boundaries. Conditions
// reuse the source-fact shape; ratings are not duplicated into this schema.
const source = JSON.parse(readFileSync('data/schemas/source-grounded-draft.schema.json', 'utf8'));
const text = { type: 'string', minLength: 1 };
const positive = { type: 'number', exclusiveMinimum: 0 };
const nonnegative = { type: 'number', minimum: 0 };
const count = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const boolean = { type: 'boolean' };
const obj = (properties, required = []) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required,
});
const array = (items) => ({ type: 'array', items });
const ids = { ...array(text), minItems: 1, uniqueItems: true };
const kinds = [
  'pv_source',
  'charge_controller',
  'dc_converter',
  'battery',
  'inverter',
  'inverter_charger',
  'monitor',
  'load',
  'disconnect',
  'distribution',
];
const legacyModel = JSON.parse(
  readFileSync('data/schemas/functional-engineering-v1.schema.json', 'utf8'),
).$defs.model;
const conditions = source.properties.facts.items.properties.conditions;
const conditionalMode = obj(
  {
    version: { const: 'conditional-operating-mode.v1' },
    id: text,
    path_id: text,
    direction: { enum: ['forward', 'reverse'] },
    from_port_id: text,
    to_port_id: text,
    source_fact_ids: ids,
    ...Object.fromEntries(
      [
        'maximum_current_fact_id',
        'maximum_input_current_fact_id',
        'source_floor_fact_id',
        'receiver_ceiling_fact_id',
        'source_voltage_range_fact_id',
        'receiver_voltage_range_fact_id',
        'maximum_duration_fact_id',
        'recovery_duration_fact_id',
        'firmware_min_fact_id',
        'software_min_fact_id',
        'hardware_revision_fact_id',
      ].map((k) => [k, text]),
    ),
    recovery_policy: obj({ fact_id: text, after: { enum: ['completed', 'all_exits'] } }, [
      'fact_id',
      'after',
    ]),
    interlocks: array(obj({ fact_id: text, any_of: ids }, ['fact_id', 'any_of'])),
    requires_return_path: boolean,
    receiving_current_settings: obj(
      { fact_id: text, operation: { const: 'minimum' }, setting_ids: ids },
      ['fact_id', 'operation', 'setting_ids'],
    ),
  },
  [
    'version',
    'id',
    'path_id',
    'direction',
    'from_port_id',
    'to_port_id',
    'source_fact_ids',
    'interlocks',
    'requires_return_path',
  ],
);
const modelV2 = obj(
  {
    version: { const: 'functional-engineering.v2' },
    functions: array(
      obj(
        {
          id: text,
          kind: { enum: kinds },
          source_fact_ids: ids,
          operating_modes: { ...array(conditionalMode), minItems: 1 },
          thermal_curve: obj(
            {
              version: { const: 'continuous-power-thermal-curve.v1' },
              function_kind: { enum: ['dc_converter', 'charge_controller', 'inverter_charger'] },
              source_id: text,
              context_digest: { type: 'string', pattern: '^sha256:[a-f0-9]{64}$' },
              model: text,
              base_rating_fact_id: text,
              fraction_fact_ids: { ...ids, minItems: 2 },
              interpolation_fact_id: text,
              altitude_correction: { const: 'source_ambient_shift' },
            },
            [
              'version',
              'function_kind',
              'source_id',
              'context_digest',
              'model',
              'base_rating_fact_id',
              'fraction_fact_ids',
              'interpolation_fact_id',
            ],
          ),
          altitude_thermal: obj(
            {
              version: { const: 'altitude-thermal.v1' },
              source_id: text,
              context_digest: { type: 'string', pattern: '^sha256:[a-f0-9]{64}$' },
              model: text,
              rating_fact_ids: ids,
              onset_fact_id: text,
              ceiling_fact_id: text,
              rate_fact_id: text,
              reference_conditions: conditions,
            },
            [
              'version',
              'source_id',
              'context_digest',
              'model',
              'rating_fact_ids',
              'onset_fact_id',
              'ceiling_fact_id',
              'rate_fact_id',
              'reference_conditions',
            ],
          ),
          peak_duty: obj(
            {
              version: { const: 'peak-duty.v2' },
              source_id: text,
              context_digest: { type: 'string', pattern: '^sha256:[a-f0-9]{64}$' },
              model: text,
              source_fact_ids: ids,
              rating_fact_ids: ids,
              continuous_rating_fact_ids: ids,
              peak_duration_s: positive,
              peak_fraction_of_continuous: { type: 'number', minimum: 1 },
              recovery_alternatives: {
                ...array(
                  obj(
                    {
                      minimum_duration_s: positive,
                      maximum_load_fraction: { ...nonnegative, maximum: 1 },
                    },
                    ['minimum_duration_s', 'maximum_load_fraction'],
                  ),
                ),
                minItems: 1,
              },
              reference_conditions: conditions,
              validity: obj(
                {
                  mode: text,
                  domain: { enum: ['dc', 'ac'] },
                  direction: { enum: ['input', 'output'] },
                  conditions,
                },
                ['mode', 'domain', 'direction', 'conditions'],
              ),
              unresolved_conditions: array(text),
              hold_resolutions: array(
                obj(
                  {
                    fact_id: text,
                    source_conditions: array(text),
                    resolution: { const: 'duty_and_reference_contract' },
                  },
                  ['fact_id', 'source_conditions', 'resolution'],
                ),
              ),
            },
            [
              'version',
              'source_id',
              'context_digest',
              'model',
              'source_fact_ids',
              'rating_fact_ids',
              'continuous_rating_fact_ids',
              'peak_duration_s',
              'peak_fraction_of_continuous',
              'recovery_alternatives',
              'reference_conditions',
              'validity',
              'unresolved_conditions',
              'hold_resolutions',
            ],
          ),
          interfaces: array(
            obj(
              {
                role: {
                  enum: [
                    'input',
                    'output',
                    'battery',
                    'ac_input',
                    'ac_output',
                    'sense',
                    'supply',
                    'contact_a',
                    'contact_b',
                    'branches',
                    'load',
                  ],
                },
                port_id: text,
                domain: { enum: ['dc', 'ac'] },
                direction: { enum: ['input', 'output', 'bidirectional'] },
                source_fact_ids: ids,
                source_mode: text,
                mode_fact_ids: ids,
                physical_terminal_group_id: text,
                physical_terminal_status: { enum: ['source_grouped', 'unknown'] },
              },
              [
                'role',
                'port_id',
                'domain',
                'direction',
                'source_fact_ids',
                'physical_terminal_status',
              ],
            ),
          ),
        },
        ['id', 'kind', 'source_fact_ids', 'interfaces'],
      ),
    ),
  },
  ['version', 'functions'],
);
const model = { oneOf: [legacyModel, modelV2] };
const factSchema = source.properties.facts.items;
const use = obj(
  {
    id: text,
    instance_id: text,
    function_id: text,
    power_path_id: text,
    mode_state: obj({
      settings_a: { type: 'object', additionalProperties: nonnegative, propertyNames: text },
      enabled: boolean,
      firmware_version: text,
      software_version: text,
      hardware_revision: text,
      interlocks: { type: 'object', additionalProperties: boolean },
      entry: { enum: ['initial', 'after_mode'] },
      previous: obj({ mode_id: text, completed: boolean, resting_s: nonnegative }, [
        'mode_id',
        'completed',
      ]),
      input_current_limit_a: nonnegative,
      output_current_limit_a: nonnegative,
    }),
    return_paths: obj(
      { source_circuit_id: text, receiver_circuit_id: text, common_terminal_node_id: text },
      ['source_circuit_id', 'receiver_circuit_id', 'common_terminal_node_id'],
    ),
    baseline_input_power_w: nonnegative,
    mode: text,
    ac_acceptance_window_v: obj({ min: positive, max: positive }, ['min', 'max']),
    charge_profile_mode: text,
    ...Object.fromEntries(
      [
        'input_voltage_v',
        'output_voltage_v',
        'battery_nominal_voltage_v',
        'output_power_w',
        'frequency_hz',
        'apparent_power_va',
        'current_a',
        'duration_s',
        'prospective_fault_a',
        'required_accuracy_percent',
        'source_limit_a',
        'bypass_load_a',
        'charger_input_a',
        'neutral_current_a',
      ].map((k) => [k, nonnegative]),
    ),
    power_factor: { ...positive, maximum: 1 },
    input_power_factor: { ...positive, maximum: 1 },
    required_rating_checks: {
      ...array({
        enum: [
          'ambient',
          'maximum_ac_output_current',
          'rated_charging_power',
          'rated_charging_current',
          'charge_operating_envelope',
          'rated_discharge_current',
          'continuous_dc_draw',
          'supply_ceiling',
          'no_load_bound',
          'maximum_dc_input_current',
          'battery_terminal_voltage',
          'ac_output_voltage_tolerance',
          'ac_frequency',
        ],
      }),
      minItems: 1,
      uniqueItems: true,
    },
    rating_basis: { enum: ['continuous', 'peak'] },
    duty_history: obj({ duration_s: nonnegative, fraction_of_continuous: nonnegative }, [
      'duration_s',
      'fraction_of_continuous',
    ]),
    direction: { enum: ['forward', 'reverse'] },
    temperature_c: { type: 'number' },
    temperature_point: { enum: ['ambient', 'battery_cell', 'battery_internal', 'case', 'module'] },
    operating_state: { enum: ['starting', 'running', 'off'] },
    requires_isolation: boolean,
    primary_secondary_tied: boolean,
    optimizer_present: boolean,
    neutral_bond_state: { enum: ['open', 'closed'] },
    source_neutral_bonded: boolean,
    bms_state: obj(
      {
        charge_enabled: boolean,
        discharge_enabled: boolean,
        heater_ready: boolean,
        recovery_requested: boolean,
        previous_trip: { enum: ['low_voltage', 'high_voltage', 'temperature', 'short_circuit'] },
        recovery_voltage_v: nonnegative,
      },
      ['charge_enabled', 'discharge_enabled'],
    ),
    altitude_m: nonnegative,
    relative_humidity_percent: { ...nonnegative, maximum: 100 },
    mounting_support_mass_kg: nonnegative,
    orientation: text,
    ac_loads: array(
      obj(
        {
          connection: { enum: ['line_neutral', 'line_line'] },
          voltage_v: positive,
          relationship: { enum: ['single_phase', 'split_phase', 'same_phase_legs'] },
          leg: { enum: ['L1', 'L2'] },
          current_a: nonnegative,
        },
        ['connection', 'voltage_v', 'relationship', 'current_a'],
      ),
    ),
    source_relationship: { enum: ['single_phase', 'split_phase', 'same_phase_legs'] },
    source_line_neutral_v: positive,
    source_line_line_v: positive,
    profile_ac_mode: text,
    envelope_demands: array(
      obj({ path_id: text, value: nonnegative, unit: { enum: ['W', 'VA', 'A'] } }, [
        'path_id',
        'value',
        'unit',
      ]),
    ),
    required_capacity_group_ids: { ...array(text), uniqueItems: true },
    series_count: count,
    parallel_count: count,
    matched_bank: boolean,
    heater_active: boolean,
    switch_closed: boolean,
    automatic_switch: obj(
      {
        control_voltage_v: positive,
        sensed_voltage_v: nonnegative,
        steady_duration_s: nonnegative,
        control_mode: { enum: ['automatic', 'manual_open', 'manual_closed'] },
      },
      ['control_voltage_v', 'sensed_voltage_v', 'steady_duration_s', 'control_mode'],
    ),
    switching_under_load: boolean,
    battery_source_protection_binding_id: text,
    circuit_protection: obj(
      {
        version: { const: 'circuit-rating-witness.v1' },
        protective_instance_id: text,
        relationship_id: text,
        protection_id: text,
        domain: { enum: ['dc', 'ac'] },
        prospective_fault_a: positive,
        conductor_ampacity_a: positive,
        conductor_voltage_rating_v: positive,
        loop_resistance_ohm: nonnegative,
        maximum_drop_v: nonnegative,
        assumption_id: text,
        rationale: text,
      },
      [
        'version',
        'protective_instance_id',
        'relationship_id',
        'protection_id',
        'domain',
        'prospective_fault_a',
        'conductor_ampacity_a',
        'conductor_voltage_rating_v',
        'loop_resistance_ohm',
        'maximum_drop_v',
        'assumption_id',
        'rationale',
      ],
    ),
    concurrent_branch_currents_a: { ...array(nonnegative), minItems: 1 },
    array_open_circuit_v: nonnegative,
    branch_count: count,
    branch_circuits: array(
      obj(
        {
          id: text,
          voltage_v: positive,
          current_a: nonnegative,
          protection: obj(
            {
              version: { const: 'circuit-rating-witness.v1' },
              protective_instance_id: text,
              relationship_id: text,
              protection_id: text,
              domain: { enum: ['dc', 'ac'] },
              prospective_fault_a: positive,
              conductor_ampacity_a: positive,
              conductor_voltage_rating_v: positive,
              loop_resistance_ohm: nonnegative,
              maximum_drop_v: nonnegative,
              assumption_id: text,
              rationale: text,
            },
            [
              'version',
              'protective_instance_id',
              'relationship_id',
              'protection_id',
              'domain',
              'prospective_fault_a',
              'conductor_ampacity_a',
              'conductor_voltage_rating_v',
              'loop_resistance_ohm',
              'maximum_drop_v',
              'assumption_id',
              'rationale',
            ],
          ),
        },
        ['id', 'voltage_v', 'current_a', 'protection'],
      ),
    ),
    installed_shunt: obj(
      { current_a: positive, drop_mv: positive, configured: boolean, zero_calibrated: boolean },
      ['current_a', 'drop_mv', 'configured', 'zero_calibrated'],
    ),
    measured_current_a: { type: 'number' },
    measured_drop_mv: { type: 'number' },
    accuracy_basis: { enum: ['reading', 'full_scale'] },
    ...Object.fromEntries(
      ['protocol', 'peer_protocol', 'electrical_interface', 'peer_electrical_interface'].map(
        (k) => [k, text],
      ),
    ),
    charger_settings: obj(
      {
        chemistry: text,
        max_voltage_v: positive,
        max_current_a: nonnegative,
        equalization: boolean,
        temperature_compensation: boolean,
      },
      ['chemistry', 'max_voltage_v', 'max_current_a', 'equalization', 'temperature_compensation'],
    ),
    efficiency_assumption: obj({ fraction: { ...positive, maximum: 1 }, rationale: text }, [
      'fraction',
      'rationale',
    ]),
    source_present: boolean,
    ac_relationship: { enum: ['single_phase', 'split_phase', 'same_phase_legs'] },
    leg: { enum: ['L1', 'L2'] },
    neutral_bond_configured: boolean,
    clearances_mm: obj(
      Object.fromEntries(['above', 'below', 'left', 'right'].map((k) => [k, nonnegative])),
    ),
    conditions,
  },
  ['id', 'instance_id', 'function_id', 'conditions'],
);
const dcReturns = obj(
  {
    version: { const: 'dc-return-network.v1' },
    nodes: array(
      obj(
        {
          id: text,
          kind: { enum: ['terminal', 'external_terminal', 'junction', 'chassis'] },
          potential: { enum: ['dc_negative', 'ac_neutral', 'protective_earth', 'unknown'] },
          instance_id: text,
          terminal_id: text,
          assumption_id: text,
        },
        ['id', 'kind', 'potential'],
      ),
    ),
    links: array(
      obj(
        {
          id: text,
          from: text,
          to: text,
          kind: { enum: ['conductor', 'chassis_segment', 'bond'] },
          integrity: { enum: ['confirmed', 'unresolved'] },
          continuous_current_a: nonnegative,
          resistance_ohm: nonnegative,
          assumption_id: text,
          fault_coordination: { enum: ['confirmed', 'unresolved'] },
        },
        ['id', 'from', 'to', 'kind', 'integrity', 'assumption_id', 'fault_coordination'],
      ),
    ),
    circuits: array(
      obj(
        {
          id: text,
          from: text,
          to: text,
          link_ids: ids,
          current_a: nonnegative,
          voltage_v: positive,
          maximum_drop_v: nonnegative,
          protection: use.properties.circuit_protection,
        },
        ['id', 'from', 'to', 'link_ids'],
      ),
    ),
  },
  ['version', 'nodes', 'links', 'circuits'],
);
const context = obj(
  {
    version: { enum: ['functional-engineering.v1', 'functional-engineering.v2'] },
    rating_applicability: {
      enum: ['functional-rating-applicability.v1', 'functional-rating-applicability.v2'],
    },
    operating_point: { const: 'electrical-operating-point.v1' },
    battery_interface_basis: { const: 'battery-interface-voltage.v1' },
    battery_point_basis: { const: 'active-battery-point.v1' },
    solar_path_basis: { const: 'reviewed-solar-path.v1' },
    duty_binding: { enum: ['functional-rating-duty.v1', 'functional-rating-duty.v2'] },
    decision_basis: {
      enum: [
        'functional-decision-obligations.v1',
        'functional-decision-obligations.v2',
        'functional-decision-obligations.v3',
      ],
    },
    nameplate_binding: { const: 'battery-nameplate-reference.v1' },
    dc_returns: dcReturns,
    headroom_preferences: array(
      obj(
        {
          check_id: text,
          minimum_fraction: { ...nonnegative, maximum: 1 },
          minimum_gap: nonnegative,
        },
        ['check_id'],
      ),
    ),
    uses: array(use),
    arrays: array(
      obj(
        {
          id: text,
          controller_use_id: { anyOf: [text, { type: 'null' }] },
          unavailable_pmax_members: ids,
          strings: array(
            obj(
              {
                id: text,
                module_instance_ids: ids,
                tracker_id: { anyOf: [text, { type: 'null' }] },
                terminal_id: { anyOf: [text, { type: 'null' }] },
              },
              ['id', 'module_instance_ids', 'tracker_id', 'terminal_id'],
            ),
          ),
          cell_temperature_c: { type: 'number' },
          cell_temperature_rationale: text,
          irradiance_w_m2: nonnegative,
          spectrum: text,
          operating_input_voltage_v: nonnegative,
          operating_mode: { enum: ['start', 'run'] },
          current_upper_factors: obj({ isc: positive, imp: positive, rationale: text }, [
            'isc',
            'imp',
            'rationale',
          ]),
        },
        ['id', 'controller_use_id', 'strings'],
      ),
    ),
    connections: array(
      obj(
        {
          id: text,
          from_use_id: text,
          to_use_id: text,
          kind: { enum: ['charging', 'power', 'measurement'] },
          measurement_polarity: { enum: ['positive_forward', 'negative_forward'] },
          from_port_id: text,
          to_port_id: text,
          installation: obj(
            {
              version: { const: 'functional-connection-installation.v1' },
              from_terminal_group_id: text,
              to_terminal_group_id: text,
              voltage_v: positive,
              current_a: nonnegative,
              protection: obj(
                {
                  version: { const: 'circuit-rating-witness.v1' },
                  protective_instance_id: text,
                  relationship_id: text,
                  protection_id: text,
                  domain: { enum: ['dc', 'ac'] },
                  prospective_fault_a: positive,
                  conductor_ampacity_a: positive,
                  conductor_voltage_rating_v: positive,
                  loop_resistance_ohm: nonnegative,
                  maximum_drop_v: nonnegative,
                  assumption_id: text,
                  rationale: text,
                },
                [
                  'version',
                  'protective_instance_id',
                  'relationship_id',
                  'protection_id',
                  'domain',
                  'prospective_fault_a',
                  'conductor_ampacity_a',
                  'conductor_voltage_rating_v',
                  'loop_resistance_ohm',
                  'maximum_drop_v',
                  'assumption_id',
                  'rationale',
                ],
              ),
            },
            [
              'version',
              'from_terminal_group_id',
              'to_terminal_group_id',
              'voltage_v',
              'current_a',
              'protection',
            ],
          ),
        },
        ['id', 'from_use_id', 'to_use_id', 'kind', 'from_port_id', 'to_port_id'],
      ),
    ),
  },
  ['version', 'uses'],
);
// Historical functional contracts required explicit tracker labels.
const nullValue = { type: 'null' };
const stringShape = (properties) => ({ properties: { strings: { items: { properties } } } });
const arrayShape = context.properties.arrays.items;
arrayShape.allOf = [
  {
    if: { properties: { controller_use_id: nullValue } },
    then: stringShape({ tracker_id: nullValue, terminal_id: nullValue }),
    else: stringShape({ terminal_id: text }),
  },
];
const proposedArray = {
  anyOf: [
    { required: ['unavailable_pmax_members'] },
    { properties: { controller_use_id: nullValue } },
    {
      properties: {
        strings: { contains: { properties: { tracker_id: nullValue }, required: ['tracker_id'] } },
      },
    },
  ],
};
context.allOf = [
  {
    if: { properties: { arrays: { contains: proposedArray } }, required: ['arrays'] },
    then: {
      properties: { version: { const: 'functional-engineering.v2' } },
      required: ['decision_basis'],
    },
  },
];
const output = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'urn:expedition:functional-engineering:v2',
  ...context,
  $defs: { model, context },
};
const writes = new Map([['data/schemas/functional-engineering.schema.json', output]]);
const architectureInput = JSON.parse(
  readFileSync('data/schemas/architecture-generation-input.schema.json', 'utf8'),
);
architectureInput.properties.requirements.properties.functional_requirements = obj(
  {
    version: { const: 'functional-engineering.v1' },
    roles: array(
      obj({ id: text, kind: { enum: ['monitoring', 'disconnect', 'distribution'] } }, [
        'id',
        'kind',
      ]),
    ),
  },
  ['version', 'roles'],
);
writes.set('data/schemas/architecture-generation-input.schema.json', architectureInput);
const generation = JSON.parse(
  readFileSync('data/schemas/architecture-generation.schema.json', 'utf8'),
);
const roleSchema = generation.properties.candidates.items.properties.required_roles.items;
roleSchema.properties.function.enum = [
  ...new Set([...roleSchema.properties.function.enum, 'monitoring', 'disconnect', 'distribution']),
];
const alternatives = roleSchema.properties.constraints.items.oneOf;
if (!alternatives.some((s) => s.properties.kind.const === 'functional_relationship')) {
  const base = alternatives.find((s) => s.properties.kind.const === 'capability');
  alternatives.push(
    obj(
      {
        id: base.properties.id,
        kind: { const: 'functional_relationship' },
        function_kind: { enum: ['monitor', 'disconnect', 'distribution'] },
        provenance: base.properties.provenance,
      },
      ['id', 'kind', 'function_kind', 'provenance'],
    ),
  );
}
writes.set('data/schemas/architecture-generation.schema.json', generation);
const passport = JSON.parse(readFileSync('data/schemas/whole-system-input.schema.json', 'utf8'));
passport.properties.requirements.properties.functional_engineering = context;
writes.set('data/schemas/whole-system-input.schema.json', passport);
const selection = JSON.parse(
  readFileSync('data/schemas/product-selection-input.schema.json', 'utf8'),
);
selection.properties.functional_engineering = obj(
  {
    context,
    instances: array(obj({ id: text, component_id: text, role_id: text }, ['id', 'component_id'])),
  },
  ['context', 'instances'],
);
writes.set('data/schemas/product-selection-input.schema.json', selection);
for (const path of [
  'data/schemas/engineering-passport.schema.json',
  'data/schemas/product-selection.schema.json',
]) {
  const s = JSON.parse(readFileSync(path, 'utf8'));
  s.properties.functional_engineering = {
    type: 'object',
    description:
      'Exact conditional functional diagnostic reconstructed by the exported evaluator; no source/product/installation approval.',
  };
  if (path.endsWith('/engineering-passport.schema.json')) {
    const evidence = s.$defs.evidence.properties;
    const historical = evidence.source_native.oneOf?.[0] ?? evidence.source_native;
    evidence.source_native = {
      oneOf: [
        historical,
        obj(
          {
            state: { const: 'retained_source_fact' },
            source_id: text,
            content_digest: { type: 'string', pattern: '^sha256:[a-f0-9]{64}$' },
            locator: text,
            original: factSchema.properties.original,
            conditions,
            unresolved_conditions: array(text),
          },
          [
            'state',
            'source_id',
            'content_digest',
            'locator',
            'original',
            'conditions',
            'unresolved_conditions',
          ],
        ),
      ],
    };
  }
  writes.set(path, s);
}
for (const [path, data] of writes) {
  const bytes = await format(JSON.stringify(data), {
    ...(await resolveConfig(path)),
    parser: 'json',
  });
  if (process.argv.includes('--check')) {
    if (readFileSync(path, 'utf8').replaceAll('\r\n', '\n') !== bytes)
      throw Error('Functional schema drift: ' + path);
  } else writeFileSync(path, bytes);
}
