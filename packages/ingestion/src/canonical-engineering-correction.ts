import { createHash } from 'node:crypto';
import { parse } from 'yaml';
import {
  canonicalEngineeringDigest,
  canonicalLineageDigest,
} from '@expedition/engineering-core/canonical-verification';
import { deterministicSerialize } from './production-contracts.js';
import type { JsonObject, JsonValue } from './contracts.js';

export interface VersionedEngineeringCorrection {
  readonly version:
    | 'canonical-engineering-correction.v1'
    | 'canonical-pv-rated-output-correction.v1'
    | 'canonical-display-label-correction.v1';
  readonly component_id: string;
  readonly base_file_digest: string;
  readonly base_engineering_digest: string;
  readonly base_lineage_digest: string;
  readonly rationale: string;
  readonly conditional_engineering?: JsonObject;
  readonly prior_conditional_engineering?: JsonObject;
  readonly supersede_pv_rated_output_a?: number;
  readonly display_label?: {
    readonly manufacturer: string;
    readonly part_number: string;
    readonly prior: string;
    readonly replacement: string;
    readonly source_ref_id: string;
    readonly source_digest: string;
    readonly title_blocks: readonly { id: string; digest: string }[];
    readonly part_number_block: { id: string; digest: string };
  };
  /** Stable identity plus complete existing object, even for a nested constraint. */
  readonly supersede_constraints?: readonly {
    readonly owner: 'contact' | 'port';
    readonly owner_id: string;
    readonly id: string;
    readonly prior: JsonObject;
  }[];
  /** Only named battery rating interpretations may move out of legacy scalars. */
  readonly supersede_battery?: Readonly<Record<string, JsonValue>>;
  readonly pv_terminal_projection?: {
    readonly source_ref_id: string;
    readonly source_fact_id: string;
    readonly termination_torque_nm?: number;
    readonly physical_only_groups?: readonly {
      readonly group_id: string;
      readonly positive_label: string;
      readonly negative_label: string;
    }[];
    readonly groups: readonly {
      readonly port_id: string;
      readonly positive_label: string;
      readonly negative_label: string;
    }[];
  };
  readonly new_source_refs?: readonly JsonObject[];
  readonly source_bindings?: readonly JsonObject[];
  readonly reviewed_source_digests: readonly string[];
}

const batteryFields = new Map([
  ['electrical.continuous_discharge_current_a', 'continuous_discharge_a'],
  ['electrical.peak_discharge_current_a', 'peak_discharge_a'],
  ['electrical.peak_discharge_duration_s', 'peak_duration_s'],
  ['battery.charge_current.recommended_a', 'recommended_charge_a'],
  ['battery.allowed_series_count', 'max_series'],
  ['battery.allowed_parallel_count', 'max_parallel'],
]);
const digest = /^sha256:[a-f0-9]{64}$/;
const plain = (v: unknown): v is JsonObject => !!v && typeof v === 'object' && !Array.isArray(v);
const equal = (a: unknown, b: unknown) => deterministicSerialize(a) === deterministicSerialize(b);
const requireBinding = (value: unknown, issue: string): asserts value => {
  if (!value) throw new TypeError(issue);
};
const exact: (value: unknown, issue: string) => asserts value = requireBinding;
const objects = (v: JsonValue | undefined): JsonObject[] =>
  Array.isArray(v) && v.every(plain) ? v : [];

export const correctionFileDigest = (raw: string) =>
  'sha256:' + createHash('sha256').update(raw, 'utf8').digest('hex');

export function applyEngineeringCorrection(
  current: JsonObject,
  raw: string | undefined,
  request: VersionedEngineeringCorrection,
): JsonObject {
  exact(
    typeof raw === 'string' &&
      correctionFileDigest(raw) === request.base_file_digest &&
      equal(parse(raw), current) &&
      current.id === request.component_id &&
      canonicalEngineeringDigest(current) === request.base_engineering_digest &&
      canonicalLineageDigest(current) === request.base_lineage_digest,
    'Exact artifact, component identity, current engineering or lineage binding changed.',
  );
  exact(
    request.rationale?.trim() &&
      Array.isArray(request.reviewed_source_digests) &&
      request.reviewed_source_digests.length &&
      request.reviewed_source_digests.every((d) => digest.test(d)),
    'An explicit rationale and exact reviewed manufacturer source digests are required.',
  );
  const baseKeys = new Set([
    'version',
    'component_id',
    'base_file_digest',
    'base_engineering_digest',
    'base_lineage_digest',
    'rationale',
    'reviewed_source_digests',
  ]);
  const only = (...fields: string[]) =>
    Object.keys(request).every((k) => baseKeys.has(k) || fields.includes(k));
  if (request.version === 'canonical-display-label-correction.v1') {
    const label = request.display_label;
    const source = objects(current.source_refs).find((r) => r.id === label?.source_ref_id);
    exact(
      only('display_label') &&
        label &&
        typeof label.manufacturer === 'string' &&
        label.manufacturer.trim() &&
        label.manufacturer === current.manufacturer &&
        typeof label.part_number === 'string' &&
        label.part_number.trim() &&
        label.part_number === current.part_number &&
        label.prior === current.model &&
        typeof label.replacement === 'string' &&
        label.replacement.trim() &&
        label.prior !== label.replacement &&
        source &&
        source.content_hash === label.source_digest &&
        source.publisher === current.manufacturer &&
        typeof source.type === 'string' &&
        source.type.startsWith('manufacturer_') &&
        typeof (source.uri ?? source.url) === 'string' &&
        request.reviewed_source_digests.length === 1 &&
        request.reviewed_source_digests[0] === label.source_digest &&
        Array.isArray(label.title_blocks) &&
        label.title_blocks.length &&
        [...label.title_blocks, label.part_number_block].every(
          (b) => b?.id?.trim() && digest.test(b.digest),
        ),
      'Display-label correction requires exact unchanged model applicability and reviewed manufacturer title evidence.',
    );
    return { ...current, model: label.replacement };
  }
  if (request.version === 'canonical-pv-rated-output-correction.v1') {
    const prior = current.conditional_engineering;
    const rule = request.conditional_engineering;
    const electrical = current.electrical;
    const source = objects(current.source_refs).find((r) => r.id === rule?.source_ref_id);
    exact(
      only(
        'prior_conditional_engineering',
        'conditional_engineering',
        'supersede_pv_rated_output_a',
      ) &&
        plain(prior) &&
        prior.kind === 'pv_voltage' &&
        plain(rule) &&
        equal(request.prior_conditional_engineering, prior) &&
        !prior.rated_output_conditions &&
        plain(rule.rated_output_conditions) &&
        equal(rule, { ...prior, rated_output_conditions: rule.rated_output_conditions }) &&
        plain(electrical) &&
        typeof request.supersede_pv_rated_output_a === 'number' &&
        electrical.continuous_charge_current_a === request.supersede_pv_rated_output_a &&
        request.supersede_pv_rated_output_a === prior.rated_output_a &&
        typeof source?.content_hash === 'string' &&
        request.reviewed_source_digests.includes(source.content_hash),
      'PV rated-output correction must preserve the exact prior interpretation, published ceiling and reviewed source.',
    );
    const nextElectrical = { ...electrical };
    delete nextElectrical.continuous_charge_current_a;
    return { ...current, electrical: nextElectrical, conditional_engineering: rule };
  }
  exact(
    request.version === 'canonical-engineering-correction.v1' &&
      request.display_label === undefined &&
      request.prior_conditional_engineering === undefined &&
      request.supersede_pv_rated_output_a === undefined &&
      plain(request.conditional_engineering),
    'Unsupported correction version or shape.',
  );
  exact(
    current.conditional_engineering === undefined,
    'A prior conditional interpretation requires its own versioned replacement contract.',
  );
  const next = structuredClone(current) as Record<string, JsonValue>;
  const rule = request.conditional_engineering;
  const old = new Set<string>();
  for (const change of request.supersede_constraints ?? []) {
    const contact =
      change.owner === 'contact' &&
      rule.kind === 'contact_carry' &&
      change.owner_id === rule.relationship_id &&
      change.prior.kind === 'continuous_rating' &&
      change.prior.quantity === 'current' &&
      change.prior.unit === 'A' &&
      change.prior.value === rule.continuous_a;
    const pv =
      change.owner === 'port' &&
      rule.kind === 'pv_voltage' &&
      change.owner_id === rule.input_port_id &&
      ['nominal_design', 'recovery_hysteresis'].includes(String(change.prior.kind));
    exact(contact || pv, 'Only a condition-migrated engineering constraint may be superseded.');
    const owner = objects(next[contact ? 'conductive_relationships' : 'ports']).find(
      (x) => x.id === change.owner_id,
    ) as Record<string, JsonValue> | undefined;
    const rows = objects(owner?.constraints);
    const found = rows.find((r) => r.id === change.id);
    const key = change.owner + ':' + change.owner_id + ':' + change.id;
    exact(
      owner && found && equal(found, change.prior) && !old.has(key),
      'Superseded stable constraint or exact prior value differs.',
    );
    old.add(key);
    owner.constraints = rows.filter((row) => row !== found);
  }
  for (const [field, prior] of Object.entries(request.supersede_battery ?? {})) {
    const newField = batteryFields.get(field);
    const value = newField ? rule[newField] : undefined;
    const publishedValue = plain(prior) && 'max' in prior && prior.min === 1 ? prior.max : prior;
    exact(
      rule.kind === 'battery_bank' &&
        newField &&
        value !== undefined &&
        equal(publishedValue, value),
      'Only preserved battery rating values may leave the legacy scalar slots.',
    );
    const parts = field.split('.');
    const parent = parts
      .slice(0, -1)
      .reduce<unknown>((node, key) => (plain(node) ? node[key] : undefined), next) as
      Record<string, JsonValue> | undefined;
    const key = parts.at(-1)!;
    exact(
      parent && parent[key] !== undefined && equal(parent[key], prior),
      'Superseded battery value no longer matches.',
    );
    delete parent[key];
    if (parts.length === 3 && !Object.keys(parent).length) {
      const section = next[parts[0]!] as Record<string, JsonValue>;
      delete section[parts[1]!];
    }
  }
  const refs = objects(next.source_refs);
  const newRefs = request.new_source_refs ?? [];
  for (const ref of newRefs) {
    exact(
      typeof ref.id === 'string' &&
        ref.id.trim() &&
        !refs.some((r) => r.id === ref.id) &&
        typeof ref.content_hash === 'string' &&
        digest.test(ref.content_hash) &&
        request.reviewed_source_digests.includes(ref.content_hash) &&
        typeof ref.uri === 'string' &&
        new URL(ref.uri).protocol === 'https:' &&
        typeof ref.type === 'string' &&
        ref.type.startsWith('manufacturer_') &&
        ref.publisher === current.manufacturer,
      'A new source version requires a new identity, exact reviewed digest and manufacturer reference.',
    );
    refs.push(structuredClone(ref));
  }
  const ruleRef = refs.find((r) => r.id === rule.source_ref_id);
  exact(
    ruleRef &&
      typeof ruleRef.content_hash === 'string' &&
      request.reviewed_source_digests.includes(ruleRef.content_hash),
    'Conditional interpretation must bind its own reviewed source digest.',
  );
  const projection = request.pv_terminal_projection;
  if (projection) {
    const ref = refs.find((row) => row.id === projection.source_ref_id);
    exact(
      rule.kind === 'pv_voltage' &&
        !current.physical_connection_model &&
        current.connection_points === undefined &&
        ref &&
        typeof ref.content_hash === 'string' &&
        request.reviewed_source_digests.includes(ref.content_hash) &&
        Array.isArray(ref.fact_ids) &&
        ref.fact_ids.includes(projection.source_fact_id) &&
        projection.groups.length === 2 &&
        new Set(projection.groups.map((g) => g.port_id)).size === 2 &&
        projection.groups.every(
          (g) =>
            [rule.input_port_id, rule.battery_port_id].includes(g.port_id) &&
            g.positive_label?.trim() &&
            g.negative_label?.trim() &&
            g.positive_label !== g.negative_label,
        ),
      'Physical terminal projection requires two exact source-backed PV and battery groups.',
    );
    const physicalOnly = projection.physical_only_groups ?? [];
    const groupIds = [
      ...projection.groups.map((g) => g.port_id),
      ...physicalOnly.map((g) => g.group_id),
    ];
    exact(
      new Set(groupIds).size === groupIds.length &&
        physicalOnly.every(
          (g) =>
            /^[a-z0-9][a-z0-9._-]+$/.test(g.group_id) &&
            g.positive_label?.trim() &&
            g.negative_label?.trim() &&
            g.positive_label !== g.negative_label,
        ) &&
        (projection.termination_torque_nm === undefined ||
          (Number.isFinite(projection.termination_torque_nm) &&
            projection.termination_torque_nm > 0)),
      'Physical-only groups and published terminal torque must use an exact supported representation.',
    );
    const groups = [
      ...projection.groups.map((g) => ({ ...g, key: g.port_id })),
      ...physicalOnly.map((g) => ({ ...g, key: g.group_id, port_id: undefined })),
    ];
    const terminals = groups.flatMap((g) => [
      {
        point_id: g.key + '.positive',
        label: g.positive_label,
        conductor: 'positive',
        source_fact_ids: [projection.source_fact_id],
      },
      {
        point_id: g.key + '.negative',
        label: g.negative_label,
        conductor: 'negative',
        source_fact_ids: [projection.source_fact_id],
      },
    ]);
    next.connection_points = terminals.map(({ point_id }) => ({
      id: point_id,
      ...(projection.termination_torque_nm === undefined
        ? {}
        : {
            termination_rating: {
              domain: 'dc',
              source_ref_ids: [projection.source_ref_id],
              torque_nm: {
                min: projection.termination_torque_nm,
                max: projection.termination_torque_nm,
              },
            },
          }),
    }));
    next.physical_connection_model = {
      version: 'physical-connection-model.v1',
      terminals,
      groups: groups.map((g) => ({
        id: g.key + '.pair',
        domain: 'dc',
        ...(g.port_id ? { port_id: g.port_id } : {}),
        terminal_ids: [g.key + '.positive', g.key + '.negative'],
        source_fact_ids: [projection.source_fact_id],
      })),
    };
  }
  next.source_refs = refs;
  next.conditional_engineering = structuredClone(rule);
  if (request.source_bindings?.length) {
    const bindings = [...objects(next.current_source_bindings)];
    for (const binding of request.source_bindings) {
      const historical = objects(current.source_refs).find(
        (r) => r.id === binding.historical_ref_id,
      );
      const currentRef = newRefs.find((r) => r.id === binding.current_ref_id);
      const paths = binding.paths;
      exact(
        historical &&
          historical.content_hash === binding.historical_digest &&
          currentRef &&
          currentRef.content_hash === binding.current_digest &&
          historical.content_hash !== currentRef.content_hash &&
          Array.isArray(paths) &&
          paths.length &&
          typeof binding.reason === 'string' &&
          binding.reason.trim() &&
          !bindings.some((b) => b.historical_ref_id === historical.id) &&
          paths.every(
            (path) =>
              typeof path === 'string' &&
              /^\/(?:conditional_engineering|battery|electrical|ports|capabilities|power_paths|part_number|weight_kg|id|manufacturer|model|product_family|product_role|category)(?:\/[a-zA-Z0-9_.-]+)*$/.test(
                path,
              ) &&
              path
                .slice(1)
                .split('/')
                .reduce<unknown>(
                  (node, key) =>
                    node && typeof node === 'object' && Object.hasOwn(node, key)
                      ? (node as Record<string, unknown>)[key]
                      : undefined,
                  next,
                ) !== undefined,
          ),
        'A rebind must preserve the historical identity and cover exact extant canonical claims.',
      );
      bindings.push(structuredClone(binding));
    }
    next.current_source_bindings = bindings;
  }
  return next;
}
