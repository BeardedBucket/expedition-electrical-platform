// Independent fixture contracts. These are expected observations under
// named inputs, not an implementation of eligibility or calculation rules.
// A case is closed over the enumerated decisions, not every system output.
import assert from 'node:assert/strict';
export type Observation = { scenario: string; id: string; result: unknown; evidence: string[] };
type Expectations = Record<string, Record<string, unknown>>;

// [value, unit, basis, domain, direction, mode, use, conditions]
const marking = (v: unknown, u: string, basis = 'descriptive', domain = 'none') => [
  v,
  u,
  basis,
  domain,
  'none',
  'all',
  'reference',
  [],
];
const source: Expectations = {
  'AQ-71': {
    discharge_current: [
      140,
      'A',
      'continuous',
      'dc',
      'output',
      'discharge',
      'rating',
      [{ key: 'duty', value: 'continuous', unit: 'text' }],
    ],
    capacity: [110, 'Ah', 'nominal', 'dc', 'none', 'all', 'rating', []],
    operating_voltage_range: [
      { min: 19, max: 30 },
      'V',
      'operating',
      'dc',
      'bidirectional',
      'all',
      'rating',
      [],
    ],
    nominal_voltage: [25.6, 'V', 'nominal', 'dc', 'bidirectional', 'all', 'rating', []],
  },
  'RX-90': {
    max_contact_voltage: [50, 'V', 'absolute', 'dc', 'bidirectional', 'all', 'rating', []],
  },
  'PL-23': {
    output_power: [60, 'W', 'rated', 'dc', 'output', 'dc_conversion', 'reference', []],
    input_voltage_range: [
      { min: 18, max: 35 },
      'V',
      'operating',
      'dc',
      'input',
      'dc_conversion',
      'reference',
      [],
    ],
    output_voltage_range: [
      { min: 10, max: 13 },
      'V',
      'operating',
      'dc',
      'output',
      'dc_conversion',
      'reference',
      [],
    ],
    output_current: [5, 'A', 'rated', 'dc', 'output', 'dc_conversion', 'reference', []],
    output_voltage_nominal: [12, 'V', 'nominal', 'dc', 'output', 'dc_conversion', 'rating', []],
  },
  'FL-45': {
    device_function: marking('fuse', 'text'),
    fuse_series: marking('KTZ', 'text'),
    nominal_current: marking(15, 'A', 'nominal'),
    voltage_rating: marking(150, 'V', 'nominal', 'dc'),
    fuse_class: marking('Class CC', 'text'),
  },
  'CO-65': {
    device_function: marking('fuse_holder', 'text'),
    recommended_fuse_series: marking('KTZ', 'text'),
    holder_geometry: marking('Class CC', 'text'),
    occupied_poles: marking(1, 'count'),
    voltage_rating: marking(200, 'V', 'nominal', 'dc'),
    nominal_current: marking(25, 'A', 'nominal'),
  },
  'GP-51': {
    device_function: marking('breaker', 'text'),
    voltage_rating: marking(100, 'V', 'nominal', 'dc'),
    nominal_current: marking(6, 'A', 'nominal'),
    protected_poles: marking(1, 'count', 'descriptive', 'dc'),
  },
};
const layouts = ['prose', 'table', 'nested', 'cosmetic', 'warranty', 'pdf', 'sibling'];
const transfer: Expectations = {};
for (const model of Object.keys(source))
  for (const layout of layouts) transfer[model + '/' + layout] = source[model]!;
const voltage = 'mode.source_voltage_range_v';
const equality: Expectations = {};
for (const order of ['forward', 'reversed']) {
  equality[order + '/12'] = { [voltage]: ['SATISFIED', 'UNRESOLVED'] };
  equality[order + '/16'] = { [voltage]: ['BLOCKED', 'BLOCKED'] };
}
const Y = 'YES',
  N = 'NO',
  U = 'UNKNOWN';
// Literal marking, independent operating result and reference to that
// result must agree separately. In particular NO is a valid comparison.
const lifecycle: Expectations = {};
const ports = ['input_voltage', 'output_voltage', 'current', 'real_power'];
const marks = ['input_voltage_range', 'output_voltage_range', 'output_current', 'output_power'];
function connected(
  key: string,
  operating: string[],
  printed: string[],
  covers: string[],
  constructed = true,
  authority = Y,
) {
  const expected: Record<string, unknown> = {
    construction: constructed,
    'dc_conversion.authority': authority,
    'dc_conversion.terminals': U,
  };
  for (const [i, side] of ports.entries()) {
    const id = 'dc_conversion.' + side;
    expected[id] = operating[i];
    expected['conversion.marking.' + marks[i]] = [
      printed[i],
      covers[i] === U ? null : { id, truth: covers[i] },
    ];
  }
  lifecycle[key] = expected;
}
const all = [Y, Y, Y, Y],
  none = [U, U, U, U],
  below = [Y, Y, U, U],
  exceeded = [Y, Y, N, N],
  partial = [Y, Y, Y, U];
connected('nominal', all, none, all);
connected('low', below, none, below);
connected('over', exceeded, none, exceeded);
connected('removed', partial, none, partial);
connected('back', all, none, all);
connected('wrong-bank', all, none, all, false);
connected('provisional', all, none, none, true, U);
connected('plate', none, all, none);
connected('plate-over', none, exceeded, none);
connected('plate-removed', none, partial, none);
connected('plate-back', none, all, none);
const restrictions: Expectations = {};
for (const context of [
  'spaced',
  'joined',
  'temperature',
  'temperature-joined',
  'inverted',
  'scaled',
]) {
  restrictions[context] = {
    'dc_conversion.real_power': U,
    'dc_conversion.current': Y,
    'dc_conversion.authority': U,
    'conversion.marking.output_power': U,
    construction: true,
  };
}
const witness: Expectations = {
  sole: { construction: true, 'disconnect.marking.max_contact_voltage': Y },
  redundant: { construction: true, 'disconnect.marking.max_contact_voltage': Y },
  remaining: { construction: true, 'disconnect.marking.max_contact_voltage': U },
  removed: { construction: false, 'disconnect.marking.max_contact_voltage': 'ABSENT' },
};
export const obligations = { transfer, equality, lifecycle, restrictions, witness };
export type Proof = keyof typeof obligations;
export function verifyObservations(key: Proof, rows: Observation[]) {
  const required = obligations[key];
  const remaining = new Set(
    Object.entries(required).flatMap(([scenario, m]) => {
      assert(Object.keys(m).length, key + ' empty scenario ' + scenario);
      return Object.keys(m).map((id) => scenario + '#' + id);
    }),
  );
  assert(remaining.size && rows?.length, key + ' missing consumer execution');
  for (const { scenario, id, result, evidence } of rows) {
    const path = scenario + '#' + id;
    assert(remaining.delete(path), key + ' unexpected or duplicate ' + path);
    assert(
      Array.isArray(evidence) &&
        evidence.length &&
        evidence.every((v) => typeof v === 'string' && v.trim()),
      key + ' empty evidence ' + path,
    );
    assert.deepEqual(result, required[scenario]![id], key + ' wrong result ' + path);
  }
  assert.equal(remaining.size, 0, key + ' missing ' + [...remaining].slice(0, 3).join(', '));
}

export function recordProof(task: { meta: object }, key: Proof, rows: Observation[]) {
  verifyObservations(key, rows);
  Object.assign(task.meta, { [key]: rows });
}
