import type { OperatorJobDetail } from './api.js';
import { ReviewValue } from './ReviewValue.js';

type Review = NonNullable<OperatorJobDetail['prepared_consumer_review']>;
type Group = Review['groups'][number];
type Rating = Group['ratings'][number];
type Context = NonNullable<Review['contexts'][string]>;
type Passage = { text: string; locator: string };

export const words = (s: string) => s.replaceAll('_', ' ');
const descriptions: Record<string, [string, string]> = {
  cycle_charge_voltage_window: [
    'Cycle charging voltage',
    'Check constant voltage for the printed monobloc class at the stated temperature.',
  ],
  initial_charge_current_lt_c_over: [
    'Initial current strictly below C divided by hours',
    'Only the manufacturer’s charge-specific capacity can supply C.',
  ],
  charger_start_voltage: [
    'Starter voltage to initiate charging',
    'Compare the sustained voltage and required ignition state.',
  ],
  charger_stop_voltage: [
    'Starter voltage to stop charging',
    'Compare the release threshold independently of start time.',
  ],
  charge_program_by_jumper: [
    'Published jumper alternative',
    'Compare only the proposed state. Confirm battery chemistry and equalization separately.',
  ],
  capacity: [
    'Nominal capacity',
    'Retain the stated Ah and its printed test conditions for comparison only.',
  ],
  input_voltage_nameplate_max: [
    'Maximum input voltage',
    'Preserve this maximum separately from a cold Voc limit or an operating range.',
  ],
  max_input_voc: [
    'Maximum PV open-circuit voltage',
    'Compare open-circuit input only at the stated ambient condition. This is separate from the tracking range.',
  ],
  maximum_total_current: [
    'Maximum simultaneous output current',
    'Compare all concurrent branch loads against one shared ceiling. Check each outlet and protective device separately.',
  ],
  max_input_isc: [
    'Maximum panel short-circuit current',
    'Compare the declared panel short-circuit current separately from the unlimited-source and normal operating limits.',
  ],
  nominal_current: [
    'Nominal protection marking',
    'Compare the printed option only. Contacts, continuous carry, interruption and fitted application need separate evidence.',
  ],
  charge_power_limit: [
    'Rated charging power',
    'Check charging demand at the stated nominal battery class. This sets no PV array size or clipping permission.',
  ],
  rated_charge_current: [
    'Rated charging current',
    'Compare charging current at the battery output.',
  ],
  rated_discharge_current: [
    'Rated discharge current',
    'Compare demand at the load output. Overload protection is separate.',
  ],
  tested_capacity: [
    'Tested capacity',
    'Compare capacity only at the printed discharge test point.',
  ],
  discharge_current: ['Discharge current', 'Check battery discharge demand for the stated duty.'],
  charge_current: ['Charge current', 'Check battery charge demand for the stated duty.'],
  pv_pmax: ['Maximum power', 'Compare module power at the printed reference conditions.'],
  pv_voc: [
    'Open-circuit voltage',
    'Check reference voltage before string and cold-weather calculations.',
  ],
  pv_vmp: [
    'Voltage at maximum power',
    'Check the module operating point under the stated test conditions.',
  ],
  pv_imp: [
    'Current at maximum power',
    'Check the module operating point under the stated test conditions.',
  ],
  mass: ['Body mass', 'Account for device weight in physical design.'],
  supply_voltage_ceiling: ['Supply voltage ceiling', 'Check the upper supply limit only.'],
  contact_current: [
    'Contact current',
    'Check current carried by the contact. Switching and interruption are separate.',
  ],
  ambient_temperature_range: [
    'Ambient temperature range',
    'Check ambient at the component at the stated load.',
  ],
  output_power: ['Output power', 'Compare delivered power at this duty and load.'],
  output_current_max: [
    'Maximum output current',
    'Check output demand under the stated conditions.',
  ],
  input_current_max: ['Maximum input current', 'Check the upper input current limit.'],
  continuous_dc_draw: ['Continuous DC draw', 'Check the continuous supply demand.'],
  output_frequency_range: ['Output frequency', 'Check frequency compatibility.'],
  input_voltage_range: ['Input voltage range', 'Check the applied input voltage.'],
  output_voltage_tolerance_range: [
    'Output voltage tolerance',
    'Check voltage compatibility across the tolerance interval.',
  ],
  input_voltage_nominal: ['Nominal input voltage', 'Compare nominal input class only.'],
  output_voltage_nominal: ['Nominal output voltage', 'Compare nominal output class only.'],
  peak_efficiency_greater_than: ['Peak efficiency', 'Retain the strict lower bound for reference.'],
  no_load_current_less_than: ['No-load current', 'Retain the strict upper bound at no load.'],
};
export function quantityName(quantity: string) {
  return descriptions[quantity]?.[0] ?? words(quantity);
}
export function intendedUse(quantity: string) {
  return (
    descriptions[quantity]?.[1] ??
    'Check the proposed ' + words(quantity) + ' within its stated scope.'
  );
}
export function Amount({ value }: { value: unknown }) {
  if (value && typeof value === 'object' && 'min' in value && 'max' in value)
    return (
      <>
        {String(value.min)} to {String(value.max)}
      </>
    );
  return typeof value === 'object' ? <ReviewValue value={value} /> : <>{String(value)}</>;
}

export function Passages({ entries }: { entries: readonly Passage[] }) {
  return (
    <div className="scope-passages">
      {[...new Map(entries.map((e) => [JSON.stringify([e.locator, e.text]), e])).values()].map(
        (e, i) => (
          <span key={i}>
            <q>{e.text}</q> <small>{e.locator}</small>
          </span>
        ),
      )}
    </div>
  );
}

export function PublicationSummary({
  publication: p,
}: {
  publication: Review['publications'][number];
}) {
  return (
    <details className="scope-publication" open={!!p.issue}>
      <summary>
        {p.publisher ?? 'Publisher unresolved'} · {p.edition ?? 'Edition unresolved'} ·{' '}
        {p.distribution === 'submitted_source' ? 'Distribution unverified' : words(p.distribution)}
      </summary>
      {p.publication_authority && (
        <>
          <p>
            Publication basis · {words(p.publication_authority.basis)} · Editorial issuer{' '}
            {p.publication_authority.editorial} · Edition {p.publication_authority.edition}
          </p>
          {!!p.publication_authority.technical_restrictions.length && (
            <details>
              <summary>Technical restrictions in this publication</summary>
              <Passages entries={[...p.publication_authority.technical_restrictions]} />
            </details>
          )}
        </>
      )}
      {p.issue && <p className="scope-alert">{p.issue}</p>}
      <p>
        {p.model} · Issuer · {p.issuer ?? 'Unconfirmed'} · {words(p.basis)} · Distributor ·{' '}
        {p.distributor ?? 'Unconfirmed'}
      </p>
      <p>
        {p.uri}
        <br />
        {p.content_digest}
      </p>
      {p.issue &&
        p.distribution === 'submitted_source' &&
        p.publication_authority?.basis === 'unresolved' && (
          <p>
            Can an independent reviewer establish the issuer for these bytes, or document
            manufacturer control of the acquisition and each redirect? Record domain proof in the
            reviewed acquisition profile, then prepare again. A comparison disposition cannot grant
            distribution or technical authority.
          </p>
        )}
      {p.acquisition && (
        <details>
          <summary>
            Acquisition evidence · {p.acquisition.manufacturer} · {p.acquisition.order ?? p.model} ·{' '}
            {p.acquisition.retained ? 'snapshot retained' : 'retention missing'}
          </summary>
          <p>Requested {p.acquisition.requested}</p>
          {p.acquisition.redirects.map((r, i) => (
            <p key={i}>
              {r.status} · {r.from} → {r.to}
            </p>
          ))}
          <p>
            Received {p.uri} · {p.capture_digest}
          </p>
          {p.acquisition.profile && (
            <p>
              Reviewed profile {p.acquisition.profile} · {words(p.acquisition.scope ?? '')} ·
              Configuration {p.acquisition.configuration} · Provenance {p.acquisition.provenance} ·
              Original domain witness {p.acquisition.review_source}
            </p>
          )}
          {p.acquisition.component && (
            <p>
              Publisher reference only · {p.acquisition.component} · {p.acquisition.verification}
            </p>
          )}
        </details>
      )}
      <details>
        <summary>Publication evidence · {p.evidence.length} witnesses</summary>
        {p.evidence.map((entry, i) => (
          <div key={i}>
            <small>{words(entry.role)}</small>
            <Passages entries={[entry]} />
          </div>
        ))}
      </details>
    </details>
  );
}

function evidenceIndex(g: Group, c?: Context) {
  // One copy per literal and locus. Duplicate roles stay attributable to each
  // proposal even when several rows use the same header or issuer evidence.
  const index = new Map<string, { passage: Passage; uses: Set<string> }>();
  function add(passage: Passage, use: string) {
    const key = JSON.stringify([passage.locator, passage.text]);
    const item = index.get(key) ?? { passage, uses: new Set<string>() };
    item.uses.add(use);
    index.set(key, item);
  }
  g.role_evidence.forEach((e) => add(e, 'role'));
  g.ports.forEach((p) => p.evidence.forEach((e) => add(e, p.id)));
  g.ratings.forEach((r, i) => {
    const key = 'R' + (i + 1);
    const items = c?.ratings.find((item) => item.id === r.id)?.evidence;
    items?.forEach((e) => add(e, key + ' ' + e.role));
    r.evidence
      .filter((e) => !items?.some((j) => j.text === e.text && j.locator === e.locator))
      .forEach((e) => add(e, key));
  });
  return [...index.values()];
}
export function Audit({ group, context }: { group: Group; context?: Context }) {
  const index = evidenceIndex(group, context);
  return (
    <details className="scope-audit">
      <summary>Full audit trail · {index.length} distinct passages and proofs</summary>
      <p>
        Source {group.id} · {group.digest}
        <br />
        Capture {context?.capture} · document {context?.document} · {context?.revision}
      </p>
      {index.map(({ passage, uses }, i) => (
        <div key={i}>
          <strong>{[...uses].join(' · ')}</strong>
          <Passages entries={[passage]} />
        </div>
      ))}
      {group.ratings.map(({ evidence: _, ...r }, i) => {
        const trace = context?.ratings.find((e) => e.id === r.id);
        return (
          <details key={r.id}>
            <summary>
              R{i + 1} · {r.id}
            </summary>
            <pre>
              {JSON.stringify(
                {
                  ...r,
                  trace: {
                    ...trace,
                    evidence: trace?.evidence.map(({ locator, role, note }) => ({
                      locator,
                      role,
                      note,
                    })),
                  },
                },
                null,
                2,
              )}
            </pre>
          </details>
        );
      })}
    </details>
  );
}

export function RatingRow({
  rating: r,
  context,
  group,
  index,
  choice,
}: {
  rating: Rating;
  context?: Context;
  group: Group;
  index: number;
  choice: React.ReactNode;
}) {
  const trace = context?.ratings.find((t) => t.id === r.id);
  const direct = trace?.evidence.filter((e) => ['label', 'value'].includes(e.role)) ?? [];
  const supporting = trace
    ? r.evidence.filter(
        (e) => !trace.evidence.some((t) => t.locator === e.locator && t.text === e.text),
      )
    : [];
  const qualifiers = trace?.evidence.filter((e) => e.role === 'qualifier') ?? [];
  const terminal = group.ports.find((p) => p.id === r.requires_port);
  const otherDeclarations = trace?.related_conflicts.flatMap((c) =>
    c.comparisons.flatMap((t) =>
      t.members.filter((m) => m.qualified_fact_id !== r.id).map((m) => m.raw_value),
    ),
  );
  const op = r.quantity.endsWith('_less_than')
    ? '< '
    : r.quantity.endsWith('_greater_than')
      ? '> '
      : '';
  const title = quantityName(r.quantity);
  const use =
    r.use === 'reference'
      ? 'Reference only. No operating limit is established.'
      : intendedUse(r.quantity);
  return (
    <article aria-label={r.id} className="scope-rating">
      <div>
        <small>
          R{index + 1} · {group.model} · {terminal?.label ?? words(r.mode)}
        </small>
        <h3>
          {title}{' '}
          <strong>
            {op}
            {r.quantity === 'initial_charge_current_lt_c_over' ? 'I < C / ' : ''}
            <Amount value={r.value} /> {r.unit === 'text' ? '' : r.unit}
          </strong>
        </h3>
        <div>
          {words(r.basis)} · {words(r.mode)} · {r.domain.toUpperCase()} {words(r.direction)}
        </div>
        {r.conditions.map((c) => (
          <div className="scope-condition" key={c.key}>
            {c.key === 'battery_voltage_v'
              ? 'Nominal battery class'
              : c.key === 'capacity_test_voltage_above_v_per_cell'
                ? 'Test voltage per cell >'
                : words(c.key)}{' '}
            <b>
              <Amount value={c.value} /> {c.unit === 'text' ? '' : c.unit}
            </b>
          </div>
        ))}
        <p>{use}</p>
        {r.electrical_interface && (
          <p>
            Confirm the electrical role · {r.electrical_interface}. Physical attachment and fitted
            state remain separate.
          </p>
        )}
        {r.requires_port && !terminal && (
          <p className="scope-alert">Missing terminal evidence for {r.requires_port}.</p>
        )}
      </div>
      <div className="scope-source">
        <small>Printed evidence</small>
        <Passages entries={direct.length ? direct : r.evidence} />
        {!!supporting.length && (
          <>
            <small>Independent supporting evidence</small>
            <Passages entries={supporting} />
          </>
        )}
        {!!qualifiers.length && (
          <details>
            <summary>Printed qualifiers</summary>
            <Passages entries={qualifiers} />
          </details>
        )}
        {!!trace?.adjacent.length && (
          <div className="scope-near">
            Adjacent columns only{' '}
            {trace.adjacent.map((c) => (
              <span key={c.model}>
                {c.model} · {c.value} <small>{c.locator}</small>
              </span>
            ))}
          </div>
        )}
        {!!trace?.alternatives?.length && (
          <p className="scope-alert">{trace.alternatives.join(' · ')}</p>
        )}
        {!!otherDeclarations?.length && (
          <p className="scope-alert">
            {trace?.related_conflicts.some((c) => c.outcome === 'conflict')
              ? 'Conflicting evidence'
              : 'Compare scope'}{' '}
            · {otherDeclarations.join(' · ')}.{' '}
            {r.conditions.some((c) => c.key === 'battery_voltage_v')
              ? 'Keep each nominal battery class separate.'
              : 'Check the applicable conditions before interpreting these values.'}
          </p>
        )}
      </div>
      <div className="scope-decision">
        <small>Decision needed</small>
        <p>
          {r.question ??
            'Does this ' +
              words(r.basis) +
              ' ' +
              title.toLowerCase() +
              ' apply to ' +
              group.model +
              ' with every printed condition retained?'}
        </p>
        {choice}
      </div>
    </article>
  );
}
