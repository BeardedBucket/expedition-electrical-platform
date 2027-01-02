import type { PreparedConsumerGroup } from '@expedition/ingestion';
import type { SourceGroundedDraft } from '../packages/engineering-core/src/source-grounded-draft.js';
import { verifyTrace, type Traces } from './architecture-evidence.js';
// Independent fixture contracts. These are expected observations under
// named inputs, not an implementation of eligibility or calculation rules.
// A case is closed over the enumerated decisions, not every system output.
import assert from 'node:assert/strict';
export type Observation = {
  scenario: string;
  id: string;
  result: unknown;
  evidence: string[];
  review?: Pick<PreparedConsumerGroup, 'model' | 'role' | 'digest'> & {
    rating: PreparedConsumerGroup['ratings'][number];
  };
  draft?: SourceGroundedDraft;
  pv?: {
    facts: SourceGroundedDraft['facts'];
    check: import('../packages/engineering-core/src/engineering-functions.js').FunctionalEngineeringCheck;
  };
};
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
  'active',
  'passive',
  'needed',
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
  sole: {
    construction: true,
    'disconnect.marking.max_contact_voltage': Y,
    'disconnect.marking.contact_current': U,
  },
  redundant: {
    construction: true,
    'disconnect.marking.max_contact_voltage': Y,
    'disconnect.marking.contact_current': Y,
  },
  remaining: {
    construction: true,
    'disconnect.marking.max_contact_voltage': U,
    'disconnect.marking.contact_current': Y,
  },
  removed: {
    construction: false,
    'disconnect.marking.max_contact_voltage': 'ABSENT',
    'disconnect.marking.contact_current': 'ABSENT',
  },
};
const reference: Expectations = {};
for (const [scenario, limit, balance] of [
  ['boundary', Y, Y],
  ['above', Y, N],
  ['lost', U, U],
  ['series', U, U],
  ['class', U, Y],
  ['loss', Y, U],
  ['wrong', U, U],
  ['environment', U, U],
  ['voc', Y, Y],
  ['restored', Y, Y],
] as const)
  reference[scenario] = { 'array.power_budget': limit, 'array.regulated_power_balance': balance };
const pilot: Expectations = {
  'HX-34': {
    source_relationship: [
      'Possible scope',
      false,
      'Additional limits apply wherever endpoint D is supplied through the shared feed.',
    ],
    withdrawn: 0,
    restored: 1,
    unversioned: 0,
    foreign_model: 0,
    crossed_section: 0,
    competing_editions: 0,
    missing_operand: 0,
  },
};
const contract: Expectations = {
  'NOVA-704': {
    offered: [{ min: -18, max: 49 }, 'degC', 'operating', 'all'],
    automatic: 0,
    withdrawn: 0,
    restored: 1,
    sibling: 0,
    missing_owner: 0,
    wrong_reference: 0,
    wrong_edition: 0,
    duplicate: 0,
    conflicting: 0,
    restriction: 0,
    unsupported: ['declared_unsupported', false],
    mode: 0,
    location: 0,
    scope: 0,
  },
};
const accounting: Expectations = {
  rejected: {
    disposition: 'review_with_rejections',
    recognized: 2700,
    released: 301908,
    exposure: 0,
    authority: 0,
    billed: null,
    workers: 1,
    duplicate: 'duplicate',
    incremental: 0,
  },
};
const documents: Expectations = {
  published: {
    baseline: 'UNKNOWN',
    offered: 'YES',
    excess: 'NO',
    verified: 'YES',
    withdrawn: 'UNKNOWN',
    restored: 'YES',
    other: 'YES',
    class_missing: 'UNKNOWN',
  },
};
const visual: Expectations = {
  pixels: {
    unconfirmed: false,
    corrected: 960,
    at: 'YES',
    above: 'NO',
    missing: 'UNKNOWN',
    withdrawn: 'UNKNOWN',
    restored: 'YES',
    other: 'YES',
    independent: 'YES',
  },
};
const automatic: Expectations = {
  ordinary: {
    unmatched: 19,
    at: 'YES',
    above: 'NO',
    missing: 'UNKNOWN',
    withdrawn: 'UNKNOWN',
    restored: 'YES',
    other: 'YES',
    nonvisual: 'YES',
    approvals: 1,
    manual: 0,
    automatic: 'verified',
    independent: 'YES',
  },
};
const publication: Expectations = {
  reader: {
    mode: 'settled',
    attached: true,
    nomination: '945W',
    condition: 'nominal battery 48 V',
    disposition: 'unsupported_schema',
    retained: 2,
    unmatched: false,
  },
};
const assetgap: Expectations = {
  html: {
    known: 'settled',
    repeated: 'settled',
    unreported: 'incomplete',
    mixed: 'incomplete',
    similar: 'incomplete',
  },
};
const study: Expectations = {
  contexts: {
    proposedLimit: 1300000,
    reopenedGap: 552965,
    savedUsage: 14101,
    restored: 2,
    remote: 2,
    shortCap: 49152,
    manualCap: 98304,
    labelledCells: 'XA/XA-0',
    constructed: 1,
    novel: 'zorb',
    separateOwners: 2,
    isolated: 4,
    continuations: 2,
    mixed: false,
    missing: false,
    truncated: false,
    external: false,
    reserved: 582400,
  },
};
const research: Expectations = {
  research: { items: 4, ceiling: 25000000, covered: false, long: 4352076, maximum: 20651840 },
};
const counting: Expectations = {
  counting: {
    known: 4,
    input: 922000,
    full: 91274400,
    lower: 272000,
    upper: 272001,
    unpadded: 23181225,
    padded: 24780533,
    manual: 20651840,
    disclosure: false,
    overLimit: false,
  },
};
const incremental: Expectations = {
  funding: {
    maximum: 4978640,
    oneOver: 1,
    claims: 1,
    renewed: 0,
    warning: true,
    active: true,
    shortfall: 2000000,
    successor: 25000000,
  },
};
export const obligations = {
  dependencies: {
    forward: {
      shared: 'withheld',
      local: 'selected',
      separate: 'selected',
      withdrawn: 'withheld',
      restored: 'selected',
    },
    reverse: {
      shared: 'withheld',
      local: 'selected',
      separate: 'selected',
      withdrawn: 'withheld',
      restored: 'selected',
    },
  },
  intake: { reopened: { jobs: 2, exact: true, product: false, authorization: false } },
  witnesses: { windows: { locked: true, missing: false, restored: true } },
  contact: {
    missing: { 'binding:s1': 'satisfied', 'binding:s2': 'satisfied', 'edge:sw': 'unresolved' },
    exceeded: { 'binding:s1': 'satisfied', 'binding:s2': 'satisfied', 'edge:sw': 'blocked' },
    restored: { 'binding:s1': 'satisfied', 'binding:s2': 'satisfied', 'edge:sw': 'satisfied' },
  },
  pole: {
    primary: {
      domain: 'satisfied',
      voltage: 'unresolved',
      continuous: 'unresolved',
      interruption: 'unresolved',
    },
  },
  bus: {
    controller: {
      nominal: 'satisfied',
      adverse: 'blocked',
      absent: 'unresolved',
      withdrawn: 'unresolved',
      restored: 'satisfied',
      pending: 'unresolved',
      regulation: 'unresolved',
    },
  },
  transport: { installation: { input: 3200, eligible: 6600000, intercepted: true, live: false } },
  recovery: {
    journal: {
      dispute: 'disputed',
      net: 2118640,
      unknown: 'uncertain dispatch',
      reservation: 'reserved hold',
      unrelated: 'blocked',
    },
  },
  incremental,
  counting,
  research,
  study,
  applicability: {
    notice: {
      forward: '640',
      reverse: '640',
      scaled: '640',
      except: '640',
      range: 'held',
      ambiguous: 'held',
      roles: '640,945',
      combined: '640,945',
      sibling: '320,640,945',
      mixed: '640',
      clauses: '640',
    },
  },
  companion: {
    publication: { missing: '320,640', optional: '320,640,945', coverage: true, offer: false },
  },
  scopeproof: {
    module: { full: 5, noMass: 5, noSize: 5, bare: 5, ungrounded: 0 },
    class: {
      standard: '320,640',
      altitude: '320,640',
      alias: '320,640',
      unrestricted: '320,640,945',
    },
  },
  reconciliation: {
    current: { current12: 'unresolved', power12: 'satisfied', power24: 'satisfied' },
    power: { current12: 'satisfied', power12: 'unresolved', power24: 'satisfied' },
    repeated: { current12: 'satisfied', power12: 'unresolved', power24: 'satisfied' },
    initial: { current12: 'satisfied', power12: 'satisfied', power24: 'satisfied' },
    late: { current12: 'unresolved', power12: 'satisfied', power24: 'satisfied' },
    restart: { current12: 'unresolved', power12: 'satisfied', power24: 'satisfied' },
    history: { current12: 'satisfied', power12: 'satisfied', power24: 'satisfied' },
  },
  maintainer: {
    review: {
      goalMismatch: false,
      predictionMismatch: false,
      validPass: true,
      ordinaryBreak: true,
      materialPass: false,
      reasonMissing: false,
      revisedPass: false,
      changed: 'output',
      lost: false,
      unrelated: false,
      stale: false,
      reopened: 'reject',
      inferred: 'UNVERIFIED',
      leaked: false,
      linked: true,
      borrowed: false,
      late: false,
    },
  },
  assetgap,
  publication,
  automatic,
  visual,
  observations: {
    envelopes: {
      original: 'publication_observations_v3',
      challenge: 'publication_observations_v3',
      discovery: 'publication_inventory_v3',
      excerpt: 'source_nominations_v3',
      heading: ['25', '°C', ''],
      missing: ['25', '°C', 'missing unit heading'],
      prefix: ['43', 'mA', 'unit differs from literal'],
    },
  },
  'solar-path': {
    path: {
      reference: 'YES',
      whole: 'YES',
      unassigned: 'UNKNOWN',
      exceeded: 'NO',
      lost: 'UNKNOWN',
      condition: 'UNKNOWN',
      wrong: 'UNKNOWN',
      restored: 'YES',
      parallel: 'UNKNOWN',
      factor: 'UNKNOWN',
      powerUnaffected: 'YES',
      legacy: 'UNKNOWN',
    },
  },
  'battery-point': {
    battery: {
      discharge: 'satisfied',
      charge: 'satisfied',
      absent: 'unresolved',
      inactive: 'unresolved',
      disputed: 'unresolved',
      conflict: 'blocked',
      restored: 'satisfied',
      preserved: 'satisfied',
      historical: 'unresolved',
    },
  },
  benchmark: {
    intercepted: {
      selected: [25951, 259510, 519020, 2076080],
      strict: [287076, 2870760, 5347280, 21389120],
      strictAstra: 'budget',
      outstanding: 'ledger_unavailable',
      resumed: 'ok',
      disputed: 'conflict',
      authority: 0,
    },
  },
  language: {
    equivalence: {
      current_amps: [19, 19, 19],
      ambient: { min: -10, max: 45 },
      inside: 'SATISFIED',
      outside: 'BLOCKED',
      unsupported: false,
      unresolved: false,
    },
  },
  context: {
    account: {
      affirmed: 'supported',
      dispute: 'unresolved',
      withdrawn: 'unresolved',
      novel: 'unresolved',
      adjacent: 'supported',
      mixed: 'unresolved',
      tail: 'unresolved',
      implicit: 'unresolved',
      unrelated: 'supported',
      restored: 'supported',
    },
  },
  dependency: {
    linked: {
      exact: 'unresolved',
      shift: 'unresolved',
      other: 'unresolved',
      extra: 'unresolved',
      borrow: 'unresolved',
      mixed: 'unresolved',
      repeated: 'supported',
      overlap: 'supported',
      unrelated: 'unresolved',
      heading: 'supported',
      remote: 'unresolved',
      cropped: 'unresolved',
      omitted: 'unresolved',
      restored: 'supported',
      condition: 'unresolved',
    },
  },
  renderedsupport: {
    schedule: { plain: true, covered: false, clipped: false, invisible: false },
    raster: {
      error: 'unresolved',
      corrected: 'supported',
      class: 'unresolved',
      wrongUnit: 'unresolved',
      adjacent: 'unresolved',
      margin: 'empty',
      missingNotes: 'unresolved',
      unrelated: 'unresolved',
    },
  },
  'visual-premise-reconciliation': {
    visual: {
      forward: 'withheld',
      reverse: 'withheld',
      withdrawn: 'withheld',
      local: 'clear',
      independent: 'clear',
      restored: 'clear',
    },
    authored: { common: 'withheld', separate: 'selected' },
    ceiling: { applicable: 'withheld', sibling: 'uncontested', conflict: 'withheld' },
  },
  documents,
  accounting,
  contract,
  pilot,
  transfer,
  equality,
  lifecycle,
  restrictions,
  witness,
  reference,
};
export type Proof = keyof typeof obligations;
export function verifyObservations(key: Proof, rows: Observation[], origins?: Traces) {
  const required = obligations[key];
  const remaining = new Set(
    Object.entries(required).flatMap(([scenario, m]) => {
      assert(Object.keys(m).length, key + ' empty scenario ' + scenario);
      return Object.keys(m).map((id) => scenario + '#' + id);
    }),
  );
  assert(remaining.size && rows?.length, key + ' missing consumer execution');
  for (const row of rows) {
    const { scenario, id, result, evidence } = row;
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
  if (key === 'documents')
    for (const row of rows)
      assert.deepEqual(row.evidence, [
        'CONT-412 DC output rated charge power = 975 W; nominal battery 48 V',
      ]);
  if (key === 'accounting')
    for (const row of rows)
      assert.deepEqual(row.evidence, ['review_with_rejections', 'duplicate', 'usage']);
  if (key === 'contract') {
    const offered = rows.find((r) => r.id === 'offered')!;
    assert.deepEqual(offered.evidence, [
      'NOVA-704 Ambient air temperature window during operation: -18 degC to +49 degC',
      'NOVA-704',
    ]);
    assert(
      rows
        .find((r) => r.id === 'restriction')!
        .evidence.includes('Operating range restricted above 30 degC.'),
    );
    assert(
      rows
        .find((r) => r.id === 'unsupported')!
        .evidence.includes('NOVA-704 echo recovery index: 77 spu'),
    );
  }
  if (key === 'pilot') {
    const row = rows.find((r) => r.id === 'source_relationship')!;
    assert.deepEqual(row.evidence, [
      'Continuous output power at 24 VDC input: 60 W',
      'Additional limits apply wherever endpoint D is supplied through the shared feed.',
      'Model: HX-34',
      'Order code: ZZ-HX-34',
    ]);
    assert.deepEqual(rows.find((r) => r.id === 'restored')!.evidence, row.evidence);
  }
  if (key === 'reference')
    for (const row of rows) {
      const { facts, check } = row.pv!;
      assert.equal(check.subject, 'array');
      assert.equal(check.id, row.id);
      assert.equal(check.truth, row.result);
      assert.deepEqual(row.evidence, [check.cause, ...check.fact_ids]);
      const quantities = check.fact_ids.map((id) => {
        const found = facts.filter((f) => f.id === id);
        assert.equal(found.length, 1);
        const f = found[0]!;
        assert(f.source_id && f.locator && f.context_digest);
        if (f.quantity === 'nominal_pv_power')
          assert.deepEqual(f.conditions, [{ key: 'battery_voltage_v', value: 24, unit: 'V' }]);
        return f.quantity;
      });
      if (row.result !== U) {
        const required = [
          'supported_function',
          'pv_pmax',
          'pv_imp',
          'reference_irradiance',
          'reference_module_temperature',
          'reference_spectrum',
        ];
        if (row.id === 'array.power_budget') required.push('nominal_pv_power');
        assert.deepEqual(quantities.sort(), required.sort());
      }
    }
  if (key === 'transfer')
    for (const row of rows) {
      const source = row.review!;
      assert.equal(source.model, row.scenario.split('/')[0]);
      assert.match(source.digest, /^sha256:[a-f0-9]{64}$/);
      const r = source.rating;
      assert.equal(row.id, r.quantity);
      assert.deepEqual(row.result, [
        r.value,
        r.unit,
        r.basis,
        r.domain,
        r.direction,
        r.mode,
        r.use,
        r.conditions,
      ]);
      assert(r.evidence.length && r.evidence.every((e) => e.text.trim() && e.locator.trim()));
      assert.deepEqual(row.evidence, [
        source.digest,
        source.role,
        source.model,
        ...r.evidence.map((e) => e.locator),
      ]);
    }
  if (key === 'equality')
    for (const row of rows) {
      const draft = row.draft!;
      assert.equal(draft.facts.length, 2);
      assert.deepEqual(
        row.evidence,
        draft.facts.map((f) => f.id),
      );
      for (const f of draft.facts) {
        assert.equal(f.quantity, 'mode_source_voltage_range');
        assert.equal(f.direction, 'output');
        assert.equal(f.mode, 'supply');
        assert.deepEqual(f.normalized, { unit: 'V', value: { min: 10, max: 15 } });
        assert(
          f.locator &&
            draft.sources.some(
              (s) => s.id === f.source_id && s.content_digest === f.context_digest,
            ),
        );
      }
    }
  if (['lifecycle', 'witness', 'restrictions'].includes(key)) {
    assert(origins, 'missing execution origins ' + key);
    assert.deepEqual(Object.keys(origins).sort(), Object.keys(required).sort());
    for (const row of rows) verifyTrace(key, row, origins[row.scenario]!);
  }
}

export function recordProof(
  task: { meta: object },
  key: Proof,
  rows: Observation[],
  origins?: Traces,
) {
  verifyObservations(key, rows, origins);
  Object.assign(task.meta, { [key]: rows, ...(origins ? { [key + 'Origins']: origins } : {}) });
}
