import { readFile, writeFile } from 'node:fs/promises';
import { format, resolveConfig } from 'prettier';

// Closed authoring contract. These are proposed source meanings, never a human
// decision or canonical component. Strings preserve unsupported facts rather
// than forcing them into a numeric rating with a different electrical meaning.
const text = { type: 'string', minLength: 1 };
const obj = (properties, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const range = obj({ min: { type: 'number' }, max: { type: 'number' } });
const value = {
  anyOf: [
    { type: 'number' },
    text,
    { type: 'boolean' },
    range,
    obj({ x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } }),
  ],
};
const strings = { type: 'array', items: text };
const hash = { type: 'string', pattern: '^sha256:[a-f0-9]{64}$' };
const nullable = { type: ['string', 'null'] };
const schema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'urn:expedition:source-grounded-draft:v2',
  ...obj(
    {
      version: { enum: ['source-grounded-draft.v1', 'source-grounded-draft.v2'] },
      assertion_basis: { const: 'reviewed-source-assertions.v1' },
      authority: { const: 'codex_prepared_unreviewed' },
      product: obj(
        {
          id: text,
          manufacturer: text,
          model: text,
          manufacturer_part_number: nullable,
          hardware_revision: nullable,
          role_proposal: obj(
            {
              product_role: {
                enum: [
                  'battery',
                  'inverter_charger',
                  'inverter',
                  'charger',
                  'dc_dc_converter',
                  'solar_charge_controller',
                  'fuse',
                  'breaker',
                  'fuse_holder',
                  'disconnect',
                  'distribution_panel',
                  'monitor',
                  'load',
                  'other',
                ],
              },
              category: text,
              source_fact_ids: { type: 'array', minItems: 1, items: text },
              protection: obj(
                {
                  version: { const: 'authored-protection.v1' },
                  base_proposal_digest: hash,
                  source_review_snapshot: hash,
                  use: { enum: ['primary', 'supplemental', 'passive'] },
                  domains: {
                    type: 'array',
                    minItems: 1,
                    uniqueItems: true,
                    items: { enum: ['ac', 'dc'] },
                  },
                  // This contact-only projection covers up to 3 phase poles plus
                  // neutral. Larger assemblies need explicit pole identities and
                  // a reviewed grouping contract before projecting contacts.
                  poles: { type: 'integer', minimum: 1, maximum: 4 },
                  evidence_fact_ids: { ...strings, minItems: 1, uniqueItems: true },
                  property_fact_ids: { ...strings, minItems: 1, uniqueItems: true },
                  interruption_bases: {
                    type: 'array',
                    items: obj({
                      fact_id: text,
                      basis: { enum: ['ultimate', 'ac_symmetrical_rms'] },
                    }),
                  },
                },
                [
                  'version',
                  'base_proposal_digest',
                  'source_review_snapshot',
                  'use',
                  'domains',
                  'poles',
                  'evidence_fact_ids',
                  'property_fact_ids',
                ],
              ),
            },
            ['product_role', 'category', 'source_fact_ids'],
          ),
        },
        ['id', 'manufacturer', 'model', 'manufacturer_part_number', 'hardware_revision'],
      ),
      intended_use: text,
      sources: {
        type: 'array',
        minItems: 1,
        items: obj(
          {
            id: text,
            url: text,
            publisher: text,
            publication_pending: { const: true },
            distribution_binding: obj({
              manufacturer: text,
              distributor: text,
              acquisition_digest: hash,
              publication_digest: hash,
            }),
            issuer_binding: obj({ manufacturer: text, fact_digest: hash, publisher_locator: text }),
            site_label_binding: obj({
              manufacturer: text,
              fact_digest: hash,
              publisher_locator: text,
              brand_locator: text,
              sku_locator: text,
            }),
            retrieved_at: text,
            content_digest: hash,
            document_revision: nullable,
            model: text,
            identity_locator: text,
            rights: { const: 'metadata_and_limited_facts_only' },
            redistribution_grant: { const: 'not_established' },
          },
          [
            'id',
            'url',
            'publisher',
            'retrieved_at',
            'content_digest',
            'document_revision',
            'model',
            'identity_locator',
            'rights',
            'redistribution_grant',
          ],
        ),
      },
      facts: {
        type: 'array',
        minItems: 1,
        items: obj(
          {
            id: text,
            quantity: text,
            basis: {
              enum: [
                'nominal',
                'rated',
                'absolute',
                'operating',
                'continuous',
                'peak',
                'typical',
                'recommended',
                'measurement',
                'body',
                'installation',
                'descriptive',
                'protection',
              ],
            },
            mode: text,
            direction: { enum: ['input', 'output', 'bidirectional', 'none', 'unknown'] },
            electrical_domain: { enum: ['dc', 'ac', 'none', 'unknown'] },
            original: obj(
              {
                value: text,
                unit: text,
                source_literal: text,
                presentation: {
                  enum: ['source_literal', 'source_value_reconstruction', 'authored_summary'],
                },
              },
              ['value', 'unit', 'presentation'],
            ),
            normalized: obj({ value, unit: text }),
            normalization: {
              enum: [
                'identity',
                'symmetric_range',
                'cm_to_mm',
                'kvdc_to_vdc',
                'in_to_mm',
                'lb_to_kg',
                'kwh_to_wh',
                'ma_to_a',
                'a_to_ma',
                'percent_to_fraction',
                'minutes_to_seconds',
                'fahrenheit_to_celsius',
                'percent_per_celsius_to_percent_per_kelvin',
              ],
            },
            source_id: text,
            locator: text,
            context_digest: hash,
            conditions: { type: 'array', items: obj({ key: text, value, unit: text }) },
            unresolved_conditions: strings,
            scope: obj(
              {
                version: { const: 'source-scope.v1' },
                use: { enum: ['declared', 'nominal_reference', 'nominal_clipping_power'] },
                electrical_interface: {
                  enum: [
                    'charge_controller.input',
                    'charge_controller.battery',
                    'distribution.input',
                    'inverter.input',
                  ],
                },
                explanations: strings,
                restrictions: {
                  type: 'array',
                  items: obj({
                    reason: {
                      enum: [
                        'model_conflict',
                        'source_conflict',
                        'missing_condition',
                        'unresolved_duty',
                        'marking_only',
                        'unsupported_use',
                        'ambiguous_scope',
                      ],
                    },
                    detail: text,
                  }),
                },
              },
              ['version', 'use', 'explanations', 'restrictions'],
            ),
            disposition: { enum: ['typed_consumer', 'retained_source_fact', 'evidence_ambiguity'] },
            engineering_use: { const: 'source_support_only' },
          },
          [
            'id',
            'quantity',
            'basis',
            'mode',
            'direction',
            'electrical_domain',
            'original',
            'normalized',
            'normalization',
            'source_id',
            'locator',
            'context_digest',
            'conditions',
            'unresolved_conditions',
            'disposition',
          ],
        ),
      },
      holds: strings,
      ports: {
        type: 'array',
        minItems: 1,
        // Physical grouping and electrical rating are independent evidence.
        // v2 may preserve a known group while its unconditional voltage remains
        // unknown. The parser still validates every supplied voltage premise.
        items: obj(
          {
            id: text,
            label: text,
            domain: { enum: ['dc', 'ac'] },
            direction: { enum: ['input', 'output', 'bidirectional'] },
            voltage_v: { anyOf: [{ type: 'number' }, range] },
            source_fact_ids: strings,
          },
          ['id', 'label', 'domain', 'direction', 'source_fact_ids'],
        ),
      },
      power_paths: {
        type: 'array',
        minItems: 1,
        items: obj({ id: text, from_port: text, to_port: text, source_fact_ids: strings }),
      },
    },
    ['version', 'authority', 'product', 'intended_use', 'sources', 'facts', 'holds'],
  ),
};
// v2 keeps the publisher's lexical range/phase text separate from the value
// reconstruction consumed by the codec. It also carries an explicitly proposed
// role, backed by facts, without introducing human approval. Historical v1 is
// closed to these additions and retains its normalization semantics.
schema.allOf = [
  {
    if: { properties: { version: { const: 'source-grounded-draft.v1' } } },
    then: {
      properties: {
        product: { not: { required: ['role_proposal'] } },
        sources: {
          items: {
            not: {
              anyOf: [
                { required: ['distribution_binding'] },
                { required: ['publication_pending'] },
              ],
            },
          },
        },
        ports: { items: { required: ['voltage_v'] } },
        facts: {
          items: {
            not: { required: ['scope'] },
            properties: {
              basis: { not: { const: 'rated' } },
              original: { not: { required: ['source_literal'] } },
              normalization: {
                not: {
                  enum: ['fahrenheit_to_celsius', 'percent_per_celsius_to_percent_per_kelvin'],
                },
              },
            },
          },
        },
      },
    },
  },
];
const pvArray = obj(
  {
    controller_instance_id: text,
    strings: {
      type: 'array',
      minItems: 1,
      items: obj({
        series_count: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
        module_instance_ids: { anyOf: [{ type: 'null' }, { type: 'array', items: text }] },
      }),
    },
    module_temperature_c: { type: ['number', 'null'] },
    irradiance_w_m2: { type: ['number', 'null'] },
    spectrum: { type: ['string', 'null'] },
    tracker_id: { type: ['string', 'null'] },
    battery_voltage_v: { type: ['number', 'null'], exclusiveMinimum: 0 },
    controller_state: { enum: ['startup', 'running', null] },
  },
  [
    'controller_instance_id',
    'strings',
    'module_temperature_c',
    'irradiance_w_m2',
    'spectrum',
    'tracker_id',
  ],
);
const scenario = {
  $schema: schema.$schema,
  $id: 'urn:expedition:installed-source-draft-scenario:v1',
  ...obj(
    {
      version: { const: 'installed-source-draft-scenario.v1' },
      uses: {
        type: 'array',
        items: obj({
          instance_id: text,
          requirements: {
            type: 'array',
            minItems: 1,
            items: obj({
              quantity: text,
              mode: text,
              direction: { enum: ['input', 'output', 'bidirectional', 'none', 'unknown'] },
              electrical_domain: { enum: ['dc', 'ac', 'none', 'unknown'] },
              unit: text,
              value: { anyOf: [{ type: 'number' }, text] },
              predicate: { enum: ['within_range', 'at_most', 'at_least', 'equals'] },
              conditions: {
                type: 'array',
                items: obj({
                  key: text,
                  value: { anyOf: [{ type: 'number' }, text, { type: 'boolean' }] },
                  unit: text,
                }),
              },
            }),
          },
        }),
      },
      pv_arrays: { type: 'array', minItems: 1, items: pvArray },
    },
    ['version', 'uses'],
  ),
};
// v2 adds an explicit opt-in rather than expanding historical v1 replay
// meaning. Reuse the owned source-fact basis and scenario predicate codecs;
// property IDs and their engineering semantics are validated by core.
scenario.$id = 'urn:expedition:installed-source-draft-scenario:v2';
scenario.properties.version = {
  enum: ['installed-source-draft-scenario.v1', 'installed-source-draft-scenario.v2'],
};
const propertyRequirement = {
  ...scenario.properties.uses.items.properties.requirements.items.properties,
};
delete propertyRequirement.quantity;
propertyRequirement.property_id = text;
propertyRequirement.basis = schema.properties.facts.items.properties.basis;
scenario.properties.property_uses = {
  type: 'array',
  minItems: 1,
  items: obj({
    instance_id: text,
    requirements: { type: 'array', minItems: 1, items: obj(propertyRequirement) },
  }),
};
scenario.allOf = [
  {
    if: { properties: { version: { const: 'installed-source-draft-scenario.v1' } } },
    then: { not: { required: ['property_uses'] } },
  },
];
for (const [path, definition] of [
  ['data/schemas/source-grounded-draft.schema.json', schema],
  ['data/schemas/installed-source-draft-scenario.schema.json', scenario],
]) {
  const bytes = await format(JSON.stringify(definition), {
    ...(await resolveConfig(path)),
    parser: 'json',
  });
  if (process.argv.includes('--check')) {
    if ((await readFile(path, 'utf8')).replaceAll('\r\n', '\n') !== bytes)
      throw Error('Source draft schema drift: ' + path);
  } else await writeFile(path, bytes);
}
