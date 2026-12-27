import assert from 'node:assert/strict';
import type { PreparedConsumerGroup } from '@expedition/ingestion';
import type {
  ProposedDesignRequest,
  proposeElectricalDesign,
} from '../packages/engineering-core/src/proposed-design.js';
import type { Observation } from './architecture-proof.js';

type Design = ReturnType<typeof proposeElectricalDesign>['alternatives'][number];
const only = <T>(items: readonly T[], what: string) => {
  assert.equal(items.length, 1, 'missing or competing ' + what);
  return items[0]!;
};

// Keep the production output separate from the test's claimed citations.
// Restrict the receipt to the participant under test. Never bring catalog
// state, operator secrets or full installation passports into runner metadata.
export function traceDesign(
  request: ProposedDesignRequest,
  result: Design,
  group: PreparedConsumerGroup,
) {
  const records = request.equipment.flatMap((x) => (x.record ? [x.record] : []));
  const subject = records.filter((r) => r.product_role === group.role);
  assert(subject.length <= 1);
  const record = subject[0];
  const radial = result.radial!;
  const fn = result.functional_engineering;
  return {
    group,
    components: records.map((x) => x.id),
    record: record && {
      id: record.id,
      model: record.model,
      role: record.product_role,
      spec: record.engineering_profile?.source_specification,
    },
    constructed: !!result.assembled,
    assumption: request.radial_service?.assumption_id,
    point: radial.point,
    decisions: radial.decisions.filter((d) => /^(?:conversion\.marking\.|disconnect)/.test(d.id)),
    checks: result.checks?.filter((c) => c.subject === 'dc_conversion') ?? [],
    uses: fn?.context.uses.filter((u) => u.id === 'dc_conversion') ?? [],
    instances: fn?.instances ?? [],
  };
}
type Trace = ReturnType<typeof traceDesign>;
export type Traces = Record<string, Trace>;
type Property = {
  quantity: string;
  direction: string;
  unit: string;
  operand: 'input_voltage_v' | 'output_voltage_v' | 'current_a' | 'output_power_w';
};
// Source quantities, not generated fact IDs. Resolve the same property on
// either side of a marking link. The production consumer owns all arithmetic.
const properties: Record<string, Property> = {
  'dc_conversion.input_voltage': {
    quantity: 'input_voltage_range',
    direction: 'input',
    unit: 'V',
    operand: 'input_voltage_v',
  },
  'dc_conversion.output_voltage': {
    quantity: 'output_voltage_range',
    direction: 'output',
    unit: 'V',
    operand: 'output_voltage_v',
  },
  'dc_conversion.current': {
    quantity: 'output_current',
    direction: 'output',
    unit: 'A',
    operand: 'current_a',
  },
  'dc_conversion.real_power': {
    quantity: 'output_power',
    direction: 'output',
    unit: 'W',
    operand: 'output_power_w',
  },
};

export function verifyTrace(key: string, row: Observation, t: Trace) {
  const { id, result, evidence, scenario } = row;
  assert(t, 'missing evidence trace ' + scenario);
  const { group, record } = t;
  const device = key === 'witness';
  assert.equal(group.role, device ? 'disconnect' : 'dc_dc_converter');
  const disconnect = t.decisions.find((d) => d.id === 'disconnect');
  if (id === 'construction') {
    assert.equal(t.constructed, result);
    assert.deepEqual(
      evidence,
      device
        ? [disconnect!.id, group.digest]
        : key === 'restrictions'
          ? [record!.id]
          : t.components,
    );
    return;
  }
  if (result === 'ABSENT') {
    assert(device && !t.constructed && !record && disconnect?.truth === 'UNKNOWN');
    assert(!t.decisions.some((d) => d.id === id));
    assert.deepEqual(evidence, [disconnect.id, group.digest]);
    return;
  }
  assert(record?.spec);
  const { spec } = record;
  assert.equal(record.role, group.role);
  assert.equal(spec.product.id, record.id);
  assert.equal(record.model, group.model);
  const source = only(
    spec.sources.filter((s) => s.id === group.id),
    'reviewed source',
  );
  assert.equal(source.model, group.model);
  assert.equal(source.content_digest, group.digest);
  assert.equal(source.publisher, group.publisher);
  const resolve = (quantity: string) => {
    const fact = only(
      spec.facts.filter((f) => f.quantity === quantity),
      quantity,
    );
    assert.equal(fact.source_id, source.id);
    assert.equal(fact.context_digest, group.digest);
    assert(fact.locator.trim());
    if (quantity !== 'supported_function') {
      const rating = only(
        group.ratings.filter((r) => r.quantity === quantity),
        'publication ' + quantity,
      );
      assert.deepEqual(
        [
          fact.normalized.value,
          fact.normalized.unit,
          fact.basis,
          fact.direction,
          fact.electrical_domain,
          fact.mode,
          fact.conditions,
        ],
        [
          rating.value,
          rating.unit,
          rating.basis,
          rating.direction,
          rating.domain,
          rating.mode,
          rating.conditions,
        ],
      );
      assert(
        rating.evidence.some(
          (e) => e.locator === fact.locator && e.text === fact.original.source_literal,
        ),
        'unresolved passage ' + quantity,
      );
    }
    return fact;
  };
  if (device) {
    const mark = only(
      t.decisions.filter((q) => q.id === id),
      id,
    );
    assert.equal(mark.truth, result);
    assert.deepEqual(evidence, mark.evidence);
    const quantity = id.slice('disconnect.marking.'.length);
    if (quantity === 'contact_current' && mark.truth !== 'UNKNOWN') {
      const f = resolve(quantity);
      assert.equal(f.basis, 'continuous');
      assert.equal(f.normalized.unit, 'A');
      assert.equal(f.engineering_use, 'source_support_only');
      assert.deepEqual(
        f.scope?.restrictions.map((x) => x.reason),
        ['marking_only'],
      );
    }
    assert.deepEqual(
      evidence,
      mark.truth === 'UNKNOWN'
        ? [record.id, t.assumption]
        : [record.id, resolve(quantity).id, t.assumption],
    );
    return;
  }
  const use = only(t.uses, 'operating point');
  assert.equal(
    only(
      t.instances.filter((x) => x.id === use.instance_id),
      'functional instance',
    ).component_id,
    record.id,
  );
  assert.equal(use.mode, 'conversion');
  assert.equal(use.direction, 'forward');
  assert.equal(use.rating_basis, 'continuous');
  if (id.startsWith('conversion.marking.')) {
    const mark = only(
      t.decisions.filter((d) => d.id === id),
      id,
    );
    assert.deepEqual(mark.evidence, evidence);
    const quantity = id.slice('conversion.marking.'.length);
    const refs = [record.id, t.assumption];
    if (spec.facts.some((f) => f.quantity === quantity)) {
      const f = resolve(quantity);
      refs.push(f.id, source.id, f.locator);
    }
    assert.deepEqual(evidence, refs);
    if (mark.covered_by) {
      const link = only(
        t.checks.filter((x) => x.id === mark.covered_by!.id),
        'covering check',
      );
      assert.equal(properties[link.id]?.quantity, quantity);
      assert.equal(link.truth, mark.covered_by.truth);
      assert.deepEqual(link.fact_ids, [resolve(quantity).id]);
    }
    assert.deepEqual(
      result,
      key === 'restrictions' ? mark.truth : [mark.truth, mark.covered_by ?? null],
    );
    return;
  }
  const q = only(
    t.checks.filter((x) => x.id === id),
    id,
  );
  assert.equal(q.subject, use.id);
  assert.equal(q.truth, result);
  assert(q.authority && q.authority.component_ids.includes(record.id));
  assert.deepEqual(q.fact_ids, q.authority.source_fact_ids);
  assert.deepEqual(evidence, [q.cause, ...q.fact_ids], 'consumer citations ' + id);
  const prop = properties[id];
  if (!prop) {
    // Interface/verification and terminal checks may legitimately cite
    // the same declaration. A shared number is never a source link.
    const fn = resolve('supported_function');
    assert.deepEqual(q.fact_ids, ['product-source:' + JSON.stringify([record.id, fn.id])]);
    return;
  }
  const trace = q.rating_applicability!;
  assert(q.inputs && typeof q.inputs === 'object' && 'actual' in q.inputs && 'source' in q.inputs);
  assert.equal(q.inputs.actual, use[prop.operand]);
  if (!q.fact_ids.length) {
    assert.equal(result, 'UNKNOWN');
    assert.equal(q.cause, 'SOURCE_NOT_ESTABLISHED');
    assert.deepEqual(trace.ratings, []);
    assert.deepEqual(trace.selected_fact_ids, []);
    assert(
      !spec.facts.some((f) => f.quantity === prop.quantity && f.disposition === 'typed_consumer'),
    );
    return;
  }
  const f = resolve(prop.quantity);
  assert.equal(f.disposition, 'typed_consumer');
  assert.equal(f.mode, 'dc_conversion');
  assert.equal(f.direction, prop.direction);
  assert.equal(f.electrical_domain, 'dc');
  assert.equal(f.normalized.unit, prop.unit);
  assert.deepEqual(q.fact_ids, [f.id]);
  const rating = only(trace.ratings, 'applicability');
  assert.equal(rating.fact_id, f.id);
  assert.deepEqual(rating.publication, f.normalized);
  assert.equal(rating.basis, f.basis);
  assert.equal(f.basis, prop.unit === 'V' ? 'operating' : 'continuous');
  assert.deepEqual(
    rating.conditions.map(({ key, value, unit }) => ({ key, value, unit })),
    f.conditions,
  );
  if (prop.unit !== 'V') {
    const input = only(rating.conditions, 'condition');
    assert.equal(input.key, 'input_voltage_v');
    assert.equal(input.operating, use.input_voltage_v);
    assert.equal(input.operating, t.point.input_voltage_v);
  }
  if (q.truth === 'UNKNOWN') {
    assert.equal(q.cause, 'QUALIFICATION_OR_NORMALIZATION_FAILURE');
    assert.equal(rating.state, 'outside_scope');
    assert.deepEqual(trace.selected_fact_ids, []);
  } else {
    assert.equal(rating.state, 'applied');
    assert.deepEqual(trace.selected_fact_ids, [f.id]);
    assert.deepEqual(q.inputs.source, f.normalized.value);
  }
}
