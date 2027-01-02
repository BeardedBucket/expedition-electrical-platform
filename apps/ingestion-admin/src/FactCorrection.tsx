import type { AuthoredFactDecision } from '@expedition/ingestion';
import draftSchema from '../../../data/schemas/source-grounded-draft.schema.json';
import { Amount, quantityName, words } from './ConsumerEvidence.js';

type Fact = NonNullable<AuthoredFactDecision['corrected_fact']>;
type Role = NonNullable<AuthoredFactDecision['corrected_role']>;
type Value = Fact['normalized']['value'];
export type Edits = Record<string, string>;
type Field = { id: string; label: string; value: string; options?: string[] };

function valueFields(label: string, id: string, value: Value): Field[] {
  if (typeof value === 'object')
    return Object.entries(value).map(([name, v]) => ({
      id: id + '.' + name,
      label: label + ' ' + name,
      value: String(v),
    }));
  return [
    {
      id,
      label,
      value: String(value),
      options: typeof value === 'boolean' ? ['true', 'false'] : undefined,
    },
  ];
}

function revise(edits: Edits, id: string, value: Value): Value {
  if (typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [key, revise(edits, id + '.' + key, v)]),
    ) as Value;
  const raw = edits[id];
  if (raw === undefined) return value;
  if (!raw.trim())
    throw Error('A value is missing. Enter the printed value or leave this reading unresolved.');
  if (typeof value === 'number') {
    const result = Number(raw);
    if (!Number.isFinite(result)) throw Error('Enter a number for each measured value.');
    return result;
  }
  return typeof value === 'boolean' ? raw === 'true' : raw.trim();
}

export function correction(fact: Fact, role: Role | undefined, edits: Edits) {
  if (role)
    return {
      corrected_role: {
        ...role,
        category: edits.category?.trim() ?? role.category,
        product_role: (edits.role ?? role.product_role) as Role['product_role'],
      },
    };
  const normalized = {
    value: revise(edits, 'value', fact.normalized.value),
    unit: edits.unit?.trim() ?? fact.normalized.unit,
  };
  if (!normalized.unit) throw Error('Check the unit shown in the publication.');
  const original = { ...fact.original };
  // For identity readings only, rebuild the human interpretation in source units.
  // Keep source_literal immutable. Never manufacture the inverse of a conversion.
  if (
    fact.normalization === 'identity' &&
    (normalized.unit !== fact.normalized.unit ||
      JSON.stringify(normalized.value) !== JSON.stringify(fact.normalized.value))
  ) {
    original.unit = normalized.unit;
    original.value =
      original.presentation === 'source_value_reconstruction' ||
      typeof normalized.value === 'object'
        ? JSON.stringify(normalized.value)
        : String(normalized.value);
  }
  const conditions = fact.conditions.map((c, i) => ({
    ...c,
    value: revise(edits, 'condition' + i, c.value),
    unit: edits['conditionUnit' + i]?.trim() ?? c.unit,
  }));
  const unresolved = edits.additional?.trim();
  const corrected_fact: Fact = {
    ...fact,
    normalized,
    original,
    conditions,
    basis: (edits.basis ?? fact.basis) as Fact['basis'],
    direction: (edits.direction ?? fact.direction) as Fact['direction'],
    electrical_domain: (edits.domain ?? fact.electrical_domain) as Fact['electrical_domain'],
    mode: edits.mode?.trim() ?? fact.mode,
    unresolved_conditions: unresolved
      ? [...fact.unresolved_conditions, unresolved]
      : fact.unresolved_conditions,
  };
  return { corrected_fact };
}

export function FactSummary({ fact }: { fact: Fact }) {
  return (
    <div>
      <strong>
        {quantityName(fact.quantity)} · <Amount value={fact.normalized.value} />{' '}
        {fact.normalized.unit === 'text' ? '' : fact.normalized.unit}
      </strong>
      <p>
        {words(fact.basis)} · {words(fact.mode)} · {fact.electrical_domain.toUpperCase()} ·{' '}
        {words(fact.direction)}
      </p>
      {fact.conditions.map((c, i) => (
        <p key={i}>
          {c.key === 'battery_voltage_v' ? 'Nominal battery class' : words(c.key)} ·{' '}
          <Amount value={c.value} /> {c.unit === 'text' ? '' : c.unit}
        </p>
      ))}
      {fact.scope?.explanations?.map((x, i) => (
        <p key={i}>{x}</p>
      ))}
      {fact.scope?.restrictions?.map(({ reason, detail }, i) => (
        <p key={i}>
          Restriction · {words(reason)} · {detail}
        </p>
      ))}
      {fact.unresolved_conditions.map((x, i) => (
        <p key={i}>Unresolved · {x}</p>
      ))}
    </div>
  );
}
export function FactCorrection({
  fact,
  role,
  edits,
  onChange,
}: {
  fact: Fact;
  role?: Role;
  edits: Edits;
  onChange: (edits: Edits) => void;
}) {
  const schema = draftSchema.properties.facts.items.properties;
  const fields: Field[] = role
    ? [
        {
          id: 'role',
          label: 'Product function',
          value: role.product_role,
          options:
            draftSchema.properties.product.properties.role_proposal.properties.product_role.enum,
        },
        { id: 'category', label: 'Category', value: role.category },
      ]
    : [
        ...(fact.normalization === 'identity'
          ? [
              ...valueFields('Corrected value', 'value', fact.normalized.value),
              { id: 'unit', label: 'Corrected unit', value: fact.normalized.unit },
            ]
          : []),
        { id: 'basis', label: 'Rating basis', value: fact.basis, options: schema.basis.enum },
        {
          id: 'direction',
          label: 'Direction',
          value: fact.direction,
          options: schema.direction.enum,
        },
        {
          id: 'domain',
          label: 'Electrical domain',
          value: fact.electrical_domain,
          options: schema.electrical_domain.enum,
        },
        { id: 'mode', label: 'Operating mode', value: fact.mode },
        ...fact.conditions.flatMap((c, i) => [
          ...valueFields('Condition · ' + words(c.key), 'condition' + i, c.value),
          { id: 'conditionUnit' + i, label: 'Unit · ' + words(c.key), value: c.unit },
        ]),
        { id: 'additional', label: 'Add an unresolved condition to this meaning', value: '' },
      ];
  return (
    <fieldset>
      <legend>Correct the reading for this part</legend>
      <p>
        The printed passage, model, source location and restrictions stay fixed. Reject an incorrect
        assignment or leave it unresolved.
      </p>
      {!role && fact.normalization !== 'identity' && (
        <p>
          Converted readings require a new source conversion to change the value or unit. You can
          still correct the conditions.
        </p>
      )}
      {fields.map(({ id, label, value, options }) => (
        <label key={id}>
          {label}
          {options ? (
            <select
              value={edits[id] ?? value}
              onChange={(e) => onChange({ ...edits, [id]: e.target.value })}
            >
              {options.map((v) => (
                <option key={v} value={v}>
                  {words(v)}
                </option>
              ))}
            </select>
          ) : (
            <input
              value={edits[id] ?? value}
              onChange={(e) => onChange({ ...edits, [id]: e.target.value })}
            />
          )}
        </label>
      ))}
    </fieldset>
  );
}
