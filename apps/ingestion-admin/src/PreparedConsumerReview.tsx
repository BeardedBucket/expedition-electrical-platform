import { VisualEvidence } from './VisualEvidence.js';
import { useEffect, useRef, useState } from 'react';
import { OperatorApiError, type OperatorApi, type OperatorJobDetail } from './api.js';
import {
  Amount,
  Audit,
  Passages,
  PublicationSummary,
  RatingRow,
  words,
} from './ConsumerEvidence.js';

type Props = {
  job: OperatorJobDetail;
  client: OperatorApi;
  onUpdated: (job: OperatorJobDetail) => void;
  inspect?: boolean;
};
type Review = NonNullable<OperatorJobDetail['prepared_consumer_review']>;
const agendaLabel = {
  function: 'Logical function and contact evidence',
  electrical: 'Electrical assertions',
  association: 'Proposed device association',
  conditional: 'Conditional assertions and interfaces',
  installation: 'Installation details',
  reference: 'Reference and application limits',
};
const toggle = (ids: string[], id: string) =>
  ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];

function PublicationQuestion({
  publication,
  review,
  job,
  client,
  onUpdated,
  inspect,
}: Props & { publication: Review['publications'][number]; review: Review }) {
  const [choice, setChoice] = useState('');
  const [reason, setReason] = useState('');
  const [confirmed, confirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const q = publication.review;
  if (!q) return <PublicationSummary publication={publication} />;
  const validChoice =
    choice === 'seek_proof' ||
    choice === 'exclude' ||
    (choice === 'withdraw' && q.current) ||
    (choice === 'compare_capture_only' && q.can_compare_capture) ||
    (choice === 'retain_for_comparison' && q.can_retain);
  const canSave = validChoice && confirmed && reason.trim() && !inspect && !pending;
  async function save() {
    if (!q || !canSave) return;
    setPending(true);
    confirm(false);
    try {
      const updated = await client.reviewPublication(job.summary.id, {
        scope: q.scope,
        expected_job_version: review.job_version,
        decision: choice as Parameters<OperatorApi['reviewPublication']>[1]['decision'],
        rationale: reason.trim(),
      });
      if (active.current) onUpdated(updated);
    } catch (e) {
      if (!active.current) return;
      setError(e instanceof Error ? e.message : 'Could not record the publication decision.');
      if (!(e instanceof OperatorApiError && e.status === 409)) setPending(false);
    }
  }
  return (
    <section className="scope-actions" aria-label="Publication review">
      <PublicationSummary publication={publication} />
      <h3>
        How should this {publication.edition ? 'edition' : 'capture'} be used for{' '}
        {publication.model}?
      </h3>
      {q.can_compare_capture && (
        <p>
          No printed edition established. Comparison applies only to these captured bytes.{' '}
          <code>{publication.content_digest}</code>
        </p>
      )}
      <p>{q.reason}</p>
      <p>
        One source decision covers {q.fact_ids.length} exact statements. It cannot establish an
        issuer, prove distribution, approve a product or verify any rating.
      </p>
      {q.current && <p>Current disposition · {words(q.current)}</p>}
      <details>
        <summary>Scope and decision history</summary>
        <p>{q.scope}</p>
        {q.fact_ids.map((f) => (
          <p key={f}>{f}</p>
        ))}
        {q.history.map((h, i) => (
          <p key={i}>
            {h.recorded_at} · {h.actor_label} · {words(h.decision)} · {h.rationale}
          </p>
        ))}
      </details>
      {!inspect && (
        <fieldset disabled={pending}>
          <label>
            Publication disposition
            <select
              value={choice}
              onChange={(e) => {
                setChoice(e.target.value);
                confirm(false);
              }}
            >
              <option value="">Choose a disposition</option>
              {q.can_compare_capture && (
                <option value="compare_capture_only">
                  Compare these bytes only, edition unknown
                </option>
              )}
              {q.can_retain && (
                <option value="retain_for_comparison">Keep for source comparison only</option>
              )}
              <option value="seek_proof">Request issuer or distribution evidence</option>
              <option value="exclude">Exclude this edition from consideration</option>
              {q.current && <option value="withdraw">Withdraw this disposition</option>}
            </select>
          </label>
          <label>
            Reason or specific question
            <textarea
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                confirm(false);
              }}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={confirmed}
              disabled={!validChoice || !reason.trim()}
              onChange={(e) => confirm(e.target.checked)}
            />
            I reviewed this edition and its cited evidence for this scope only.
          </label>
          <button type="button" disabled={!canSave} onClick={() => void save()}>
            Record publication decision
          </button>
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
function PendingMeanings({ review, ...props }: Props & { review: Review }) {
  const pending = review.pending_meanings;
  if (!pending?.length) return null;
  return (
    <section className="consumer-scope" aria-label="Held interpretations">
      <h2>Source evidence awaiting a binding</h2>
      <p>
        These proposals cannot enter an engineering draft yet. Check the publication and conditions
        before assigning a use.
      </p>
      {[...new Set(pending.map((p) => p.capture))].map((capture) => {
        const items = pending.filter((p) => p.capture === capture);
        const publications = review.publications.filter((p) => p.capture_digest === capture);
        const index = new Map(
          items.flatMap((p) =>
            p.evidence.map((e) => [JSON.stringify([e.text, e.locator]), e] as const),
          ),
        );
        return (
          <div key={capture}>
            {publications.map((p) => (
              <PublicationQuestion
                {...props}
                publication={p}
                review={review}
                key={JSON.stringify([review.job_version, p])}
              />
            ))}
            {items.map((p) => (
              <article className="scope-rating" key={p.id + p.fact}>
                <div>
                  <small>
                    {p.model} · {p.projected ? 'Projected only' : 'Outside candidate'}
                  </small>
                  <h3>{p.label}</h3>
                  <strong>
                    <Amount value={p.value} /> {p.unit}
                  </strong>
                  <p>{words(p.target)}</p>
                  {p.literal !== p.value && typeof p.literal === 'string' && (
                    <p>As printed · {p.literal}</p>
                  )}
                  <p>
                    {[
                      p.qualifiers.direction,
                      p.qualifiers.electrical_domain,
                      p.qualifiers.rating_basis,
                      p.qualifiers.duration,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <div className="scope-source">
                  <small>Printed evidence</small>
                  <Passages
                    entries={p.evidence.filter(
                      (e) => e.role === 'label' || e.role === 'value' || e.role === 'subject',
                    )}
                  />
                  <details>
                    <summary>All conditions and source links</summary>
                    <p>{p.qualifiers.source_conditions?.join(' · ')}</p>
                    <p>
                      {p.rule} · {p.id} · {p.fact}
                    </p>
                    <Passages entries={p.evidence.filter((e) => e.role === 'qualifier')} />
                  </details>
                </div>
                <div>
                  <small>Decision needed</small>
                  <p>
                    {p.question ?? (
                      <>
                        Does {p.label} apply to {p.model} for this use and all stated conditions?
                      </>
                    )}
                  </p>
                  <p className="scope-alert">
                    {publications.find(
                      (pub) => pub.review?.current && pub.review.fact_ids.includes(p.fact),
                    )?.review?.current
                      ? (publications.some((p) => p.edition)
                          ? 'Edition disposition · '
                          : 'Capture disposition · ') +
                        words(
                          publications.find(
                            (pub) => pub.review?.current && pub.review.fact_ids.includes(p.fact),
                          )!.review!.current!,
                        ) +
                        '. Engineering use remains withheld.'
                      : publications.some((pub) => pub.issue === p.reason)
                        ? 'Resolve the publication question above first.'
                        : p.reason}
                  </p>
                </div>
              </article>
            ))}
            <details className="scope-audit">
              <summary>Full audit trail · {index.size} distinct passages and proofs</summary>
              <p>{capture}</p>
              <Passages entries={[...index.values()]} />
            </details>
          </div>
        );
      })}
    </section>
  );
}
// The same observation index drives held explanations and editable groups.
// Expanding it does not select, acknowledge or release any source content.
function ScopeInventory({ review }: { review: Review }) {
  const evidence = review.product_evidence;
  if (!evidence) return null;
  const { interfaces, observations } = evidence;
  const held = observations.filter((o) => !o.interpretations.some((i) => i.prepared_group));
  return (
    <details className="scope-audit" data-evidence-version={evidence.version}>
      <summary>
        Product evidence · {interfaces.length} proposed functions · {observations.length} source
        observations · {held.length} outside draft groups
      </summary>
      <p>
        Provisional evidence only. A logical connection describes a function. Terminal identity,
        mating, installed condition and approval require separate evidence.
      </p>
      {interfaces.map((s) => (
        <section key={s.capture_digest + s.role + s.token}>
          <h4>
            {words(s.role)} · {s.token}
          </h4>
          <Passages entries={s.evidence} />
          {s.publication_context?.length ? (
            <details>
              <summary>Other publication text</summary>
              <Passages entries={s.publication_context} />
            </details>
          ) : null}
          <p>
            Logical interfaces ·{' '}
            {s.logical.map((l) => l.label + ' (' + l.domain + ' ' + l.direction + ')').join(', ') ||
              'unconfirmed'}
          </p>
          <p>Physical groups · {s.ports.map((p) => p.label).join(', ') || 'unconfirmed'}</p>
          {[...s.logical, ...s.ports].map((endpoint, i) => (
            <details key={endpoint.id + '-' + i}>
              <summary>
                {i < s.logical.length ? 'Logical' : 'Terminal'} · {endpoint.id} · {endpoint.domain}{' '}
                {endpoint.direction}
              </summary>
              <Passages entries={endpoint.evidence} />
            </details>
          ))}
          {s.holds.map((h, i) => (
            <div key={i}>
              <p>{h.reason}</p>
              <Passages entries={h.evidence} />
            </div>
          ))}
          <details>
            <summary>Identity and source</summary>
            <Passages entries={s.identity_evidence} />
            <small>
              {s.uri} · {s.digest}
            </small>
          </details>
        </section>
      ))}
      {!observations.length && <p>No qualified observations. Review remains open.</p>}
      {observations.map((o) => (
        <details key={o.digest}>
          <summary>
            {o.source.source_label} ·{' '}
            {typeof o.source.raw_value === 'string'
              ? o.source.raw_value
              : JSON.stringify(o.source.raw_value)}{' '}
            · {o.interpretations.some((i) => i.prepared_group) ? 'available to review' : 'withheld'}
          </summary>
          <p>
            {o.identity.kind} · {String(o.identity.value ?? '')} ·{' '}
            {o.edition ?? 'No printed edition established'}
          </p>
          <Passages entries={o.evidence} />
          {!o.interpretations.length && <p>No interpretation linked to this observation.</p>}
          {o.interpretations.map((i) => (
            <section key={i.proposal_id}>
              <strong>
                {i.property ?? i.target} · {i.disposition}
              </strong>
              {i.normalized && (
                <p>
                  {JSON.stringify(i.normalized.value)} {i.normalized.unit} · {i.normalized.rule}
                </p>
              )}
              {i.question && <p>{i.question}</p>}
              {i.holds.map((h, n) => (
                <p key={n}>
                  {words(h.stage)} · {h.reason}
                </p>
              ))}
              <details>
                <summary>Rule, conditions and alternatives</summary>
                <pre>{JSON.stringify(i, null, 2)}</pre>
              </details>
            </section>
          ))}
          <small>
            {o.fact_id} · {o.content_digest} · {o.digest}
          </small>
        </details>
      ))}
    </details>
  );
}

export function PreparedConsumerReview(props: Props) {
  const raw = props.job.prepared_consumer_review;
  if (!raw) return null;
  // One capture can feed separate extractions. Collapse identical display
  // rows only. Changed text, edition, locator or capture stays visible.
  const review = {
    ...raw,
    publications: [
      ...new Map((raw.publications ?? []).map((p) => [JSON.stringify(p), p])).values(),
    ],
  };
  const publications = review.publications
    ?.filter((p) => !review.pending_meanings?.some((m) => m.capture === p.capture_digest))
    .map((p) => (
      <PublicationQuestion
        {...props}
        publication={p}
        review={review}
        key={JSON.stringify([review.job_version, p])}
      />
    ));
  const visuals = review.visuals?.length ? (
    <VisualEvidence
      key={review.job_version}
      job={props.job.summary.id}
      items={review.visuals}
      version={props.inspect || review.extension ? undefined : review.job_version}
      onSaved={props.onUpdated}
    />
  ) : null;
  const evidence = review.evidence_reconciliation;
  const conflicts = evidence?.decisions
    .filter((row) => row.disposition === 'withheld')
    .map((row) => {
      const voltage = row.members[0]?.nominal_v;
      return (
        <section className="scope-audit" key={row.id} aria-label="Withheld rating">
          <h3>
            {evidence.product.model} · {words(row.quantity)}
            {voltage !== undefined ? ' at ' + voltage + ' V nominal' : ''} withheld
          </h3>
          <p>
            {row.reasons.map(words).join(' · ')}. Check the original publications and their
            applicability. Choosing a preferred value cannot release this rating. Other supported
            ratings remain available.
          </p>
          {[...row.members, ...row.issues].map((item, i) => {
            const publication = evidence.publications.find((p) => p.capture === item.capture);
            const dependency =
              'dependency' in item &&
              evidence.publications.find((p) => p.capture === item.dependency);
            return (
              <div key={i}>
                {'value' in item && (
                  <strong>
                    {item.value} {item.unit} · {words(item.basis)} · {words(item.mode)}
                  </strong>
                )}
                <blockquote>{item.quote}</blockquote>
                <small>
                  {publication?.url} · {publication?.edition ?? 'Edition unknown'} · {item.locator}
                </small>
                {dependency && <p>Check the referenced publication · {dependency.url}</p>}
              </div>
            );
          })}
        </section>
      );
    });
  const trace =
    review.passage_audit?.length || review.document_coverage?.length ? (
      <details className="scope-audit">
        <summary>Interpretation evidence and local checks</summary>
        <p>These suggestions carry no approval or verification.</p>
        {review.document_coverage?.map((packet) => (
          <p key={packet.id}>
            <strong>{packet.status}</strong> · {packet.capture.slice(7, 19)}{' '}
            {packet.start > 0 && '· pages ' + packet.start + '–' + packet.end} ·{' '}
            {packet.superseded.length} superseded {packet.omissions.join(' · ')}
          </p>
        ))}
        {review.passage_audit?.map((row) => (
          <section key={row.index}>
            <strong>
              {words(row.decision)} · {words(row.reason)}
            </strong>
            {'reading' in row && typeof row.reading === 'string' && (
              <p lang="en-US" className="scope-alert">
                {row.reading} Check the original below. Leave this open if the language or scope
                requires specialist review.
              </p>
            )}
            {row.binding && <p>{row.binding}</p>}
            {row.changes.length > 0 && <p>{row.changes.map(words).join(' · ')}</p>}
            {(['provider', 'local'] as const).map(
              (origin) =>
                row[origin].length > 0 && (
                  <div key={origin}>
                    <h4>
                      {origin === 'provider'
                        ? 'Cited by the interpreter'
                        : 'Independently located in the publication'}
                    </h4>
                    {row[origin].map((line, i) => (
                      <p key={i}>
                        <small>{line.locator}</small>{' '}
                        <bdi dir="auto" translate="no">
                          {line.text}
                        </bdi>
                      </p>
                    ))}
                  </div>
                ),
            )}
          </section>
        ))}
      </details>
    ) : null;
  if (!review.groups.length)
    return (
      <>
        {conflicts}
        {visuals}
        {publications}
        {trace}
        <ScopeInventory review={review} />
        {review.edition_questions?.map((q, index) => (
          <section className="scope-audit" key={index}>
            <h3>{q.model} · Model or edition evidence needed</h3>
            <p>{q.question}</p>
            <p>For comparison only. No product rating assigned.</p>
            {q.passages.map((entry, i) => (
              <div key={i}>
                <Passages entries={[entry]} />
                <small>{entry.content_digest}</small>
              </div>
            ))}
          </section>
        ))}
        <PendingMeanings {...props} review={review} />
        <p className="empty">
          No supported role and rating group is available. Source review remains open.
        </p>
      </>
    );
  return (
    <>
      {conflicts}
      {visuals}
      <DraftScope
        key={JSON.stringify([props.job.summary.id, review.job_version, evidence?.digest])}
        {...props}
        review={review}
      />
      <PendingMeanings {...props} review={review} />
      {trace}
      <ScopeInventory review={review} />
    </>
  );
}

function DraftScope({ job, client, onUpdated, review, inspect }: Props & { review: Review }) {
  const [groupId, setGroupId] = useState('');
  const [ratingIds, setRatingIds] = useState<string[]>([]);
  const [portIds, setPortIds] = useState<string[]>([]);
  const [rationale, setRationale] = useState('');
  const [scope, setScope] = useState(false);
  const [rereview, setRereview] = useState(false);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'stale'>('idle');
  const [error, setError] = useState('');
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  // Showing the sole publication is not selecting a role, terminal or rating.
  const group =
    review.groups.length === 1 ? review.groups[0] : review.groups.find((g) => g.id === groupId);
  // Display in printed order. Dedupe evidence, never merge alternative claims.
  const display = group
    ? {
        ...group,
        ratings: [...group.ratings].sort((a, b) => {
          const valuePath = (id: string) =>
            review.contexts?.[group.id]?.ratings
              .find((t) => t.id === id)
              ?.evidence.find((e) => e.role === 'value')?.locator ?? '';
          return valuePath(a.id).localeCompare(valuePath(b.id), 'en', { numeric: true });
        }),
      }
    : undefined;
  const sections = display?.agenda?.length
    ? display.agenda
    : [
        {
          kind: 'electrical' as const,
          domain: 'none',
          ids: display?.ratings.map((r) => r.id) ?? [],
        },
      ];
  const context = group ? review.contexts?.[group.id] : undefined;
  const prior = review.extension;
  const selected = group?.ratings.filter((r) => ratingIds.includes(r.id)) ?? [];
  const withoutPort = selected.filter(
    (r) =>
      r.requires_port &&
      !portIds.includes(r.requires_port) &&
      !prior?.port_ids.includes(r.requires_port),
  );
  const missingPort = withoutPort.length > 0;
  const functionOnly =
    !!group?.function_only ||
    (!!group?.independent_function && !selected.length && !portIds.length);
  const canSave =
    !inspect &&
    state === 'idle' &&
    !group?.retention_hold &&
    scope &&
    (!prior?.requires_rereview || rereview) &&
    (functionOnly ||
      selected.length > 0 ||
      ((!!prior || !!group?.independent_interfaces) && portIds.length > 0)) &&
    (!missingPort || !!group?.allow_unbound_source);
  function selectGroup(id: string) {
    setGroupId(id);
    setRatingIds([]);
    setPortIds([]);
    setScope(false);
    setRereview(false);
    setRationale('');
    setError('');
  }
  function choose(ids: string[], set: (v: string[]) => void, id: string) {
    set(toggle(ids, id));
    setScope(false);
    setRereview(false);
  }
  const reason = group
    ? functionOnly
      ? 'Prepare only the declared ' +
        words(group.role) +
        ' function for ' +
        group.model +
        (group.logical?.length
          ? '. Only the stated logical interfaces apply. Ratings and physical connections remain unresolved.'
          : '. Ratings and connections remain unresolved.')
      : 'Prepare the selected ' +
        words(group.role) +
        ' evidence for ' +
        group.model +
        ' for source review.'
    : '';
  const pending = 'Leave all unselected evidence pending outside this draft.';
  async function prepare() {
    if (!canSave || !group) return;
    setState('saving');
    setError('');
    try {
      const updated = await client.prepareConsumerDraft(job.summary.id, {
        expected_job_version: review.job_version,
        group_id: group.id,
        ...(functionOnly ? { confirm_function_only: true as const } : {}),
        rating_ids: selected.map((r) => r.id),
        ...(missingPort ? { retain_unbound_ids: withoutPort.map((r) => r.id) } : {}),
        port_ids: group.ports.filter((p) => portIds.includes(p.id)).map((p) => p.id),
        rationale: [reason, rationale.trim()].filter(Boolean).join(' '),
        withheld_reason: pending,
        ...(prior?.requires_rereview && rereview ? { acknowledge_rereview: true as const } : {}),
      });
      if (!active.current) return;
      setState('saved');
      onUpdated(updated);
    } catch (e) {
      if (!active.current) return;
      setError(e instanceof Error ? e.message : 'Could not prepare this draft.');
      setState(e instanceof OperatorApiError && e.status === 409 ? 'stale' : 'idle');
    }
  }
  return (
    <section className="consumer-scope" aria-label="Prepared engineering scope">
      <div className="scope-heading">
        <div>
          <small>
            {inspect ? 'Read-only inspection' : 'Draft preparation'} · Human review required
          </small>
          <h2>
            {group?.model ?? 'Choose a publication'}
            {group && <span> · {words(group.role)}</span>}
          </h2>
        </div>
        {group && (
          <span>
            {group.function_only ? (
              group.logical?.length ? (
                'Function and logical interfaces only · No ratings or terminals'
              ) : (
                'Function only · No electrical path established'
              )
            ) : (
              <>
                {group.ratings.length} proposals · {group.ports.length} physical groups
              </>
            )}
          </span>
        )}
      </div>
      <p>
        {inspect
          ? 'Explore the scope locally. Saving is disabled.'
          : 'Choose what to prepare for source review.'}{' '}
        No selection approves or verifies a fact.
      </p>
      <fieldset disabled={state !== 'idle'}>
        {review.groups.length > 1 && (
          <label>
            Product role and publication
            <select value={groupId} onChange={(e) => selectGroup(e.target.value)}>
              <option value="">Choose a scope</option>
              {review.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.model} · {words(g.role)} · {g.publisher} · {g.edition ?? 'edition unknown'} ·{' '}
                  {g.id}
                </option>
              ))}
            </select>
          </label>
        )}
        {group && (
          <>
            {group.publication_pending && (
              <p role="status">
                One attribution question covers {group.ratings.length} proposals for {group.model}.
                No selection can settle publication authority.
              </p>
            )}
            <div className="scope-intro">
              <div>
                <b>
                  Does this publication establish the {words(group.role)} role for {group.model}?
                </b>
                <Passages entries={group.role_evidence} />
              </div>
              <div>
                {review.publications?.some((p) =>
                  (context?.capture ?? group.function_only?.capture)
                    ? p.capture_digest === (context?.capture ?? group.function_only?.capture)
                    : p.content_digest === group.digest,
                ) ? (
                  review.publications
                    .filter((p) =>
                      (context?.capture ?? group.function_only?.capture)
                        ? p.capture_digest === (context?.capture ?? group.function_only?.capture)
                        : p.content_digest === group.digest,
                    )
                    .map((p) => <PublicationSummary key={JSON.stringify(p)} publication={p} />)
                ) : (
                  <p>
                    {group.publisher} · {group.edition ?? 'Edition unknown'}
                  </p>
                )}
              </div>
            </div>
            {group.source_only && (
              <p className="scope-alert">
                {group.contact_preview && (
                  <>Proposed logical contacts for review · {group.contact_preview}. </>
                )}
                This prepares a source-only record. Review each selected premise before deciding the
                role. A holder has two separate contact paths per pole. Direction, polarity,
                protective duty, interruption, coordination and fitted connections remain
                independent.
              </p>
            )}
            {group.retention_hold && (
              <p className="scope-alert" role="status">
                Evidence only. {group.retention_hold}
                {!group.publication_pending && (
                  <> Configure a private INGESTION_SNAPSHOT_ROOT and prepare a fresh capture.</>
                )}
              </p>
            )}
            <fieldset disabled={!!group.retention_hold}>
              <h3>Which interfaces belong to this model?</h3>
              {!!group.logical?.length && (
                <p>
                  Proposed electrical interfaces ·{' '}
                  {group.logical
                    .map((i) => i.label + ' (' + i.domain + ' ' + i.direction + ')')
                    .join(', ')}
                  . Confirm only the selected functions and ratings. No simultaneous use or wiring
                  is established.
                </p>
              )}
              {!group.ports.length && (
                <p>
                  No physical interface is proposed. Electrical roles may support a logical design.
                  Installation remains open.
                </p>
              )}
              <div className="scope-ports">
                {group.ports.map((port) => (
                  <div key={port.id}>
                    <label>
                      {prior?.port_ids.includes(port.id) ? (
                        'Retained · '
                      ) : (
                        <input
                          type="checkbox"
                          checked={portIds.includes(port.id)}
                          onChange={() => choose(portIds, setPortIds, port.id)}
                        />
                      )}
                      <span>
                        {port.label} · {port.domain.toUpperCase()} {port.direction}
                      </span>
                    </label>
                    <Passages entries={port.evidence} />
                  </div>
                ))}
              </div>
              <h3>Which proposals should enter source review?</h3>
              {sections.map((section) => {
                const rows = display?.ratings.filter((r) => section.ids.includes(r.id)) ?? [];
                const selectable = rows.filter(
                  (r) =>
                    !prior?.rating_ids.includes(r.id) &&
                    (!r.requires_port || group.ports.some((p) => p.id === r.requires_port)),
                );
                const label =
                  agendaLabel[section.kind] +
                  (['ac', 'dc'].includes(section.domain)
                    ? ' · ' + section.domain.toUpperCase()
                    : '');
                const included = selectable.every((r) => ratingIds.includes(r.id));
                const content = (
                  <>
                    {rows.map((rating) => {
                      const i = display!.ratings.indexOf(rating);
                      return (
                        <RatingRow
                          key={rating.id}
                          group={group}
                          index={i}
                          rating={rating}
                          context={context}
                          choice={
                            prior?.rating_ids.includes(rating.id) ? (
                              <b>Retained in draft</b>
                            ) : (
                              <label>
                                <input
                                  type="checkbox"
                                  checked={ratingIds.includes(rating.id)}
                                  disabled={
                                    !!rating.requires_port &&
                                    !group.ports.some((p) => p.id === rating.requires_port)
                                  }
                                  onChange={() => choose(ratingIds, setRatingIds, rating.id)}
                                />
                                Include R{i + 1} in draft
                              </label>
                            )
                          }
                        />
                      );
                    })}
                    {!inspect &&
                      !!display?.agenda &&
                      selectable.length > 1 &&
                      section.kind !== 'conditional' &&
                      section.kind !== 'reference' &&
                      section.kind !== 'installation' && (
                        <button
                          type="button"
                          onClick={() => {
                            const ids = selectable.map((r) => r.id);
                            setRatingIds(
                              included
                                ? ratingIds.filter((id) => !ids.includes(id))
                                : [...new Set([...ratingIds, ...ids])],
                            );
                            setScope(false);
                            setRereview(false);
                          }}
                        >
                          {included ? 'Remove' : 'Include'} {selectable.length} shown{' '}
                          {label.toLowerCase()} {included ? 'from' : 'in'} draft only
                        </button>
                      )}
                  </>
                );
                const key = section.kind + section.domain;
                return section.kind === 'reference' || section.kind === 'installation' ? (
                  <details key={key} className="scope-audit">
                    <summary>
                      {label} · {rows.length} ·{' '}
                      {rows.filter((r) => ratingIds.includes(r.id)).length} selected
                    </summary>
                    <p>
                      Keep visible for applicability and restrictions. Include only relevant
                      evidence. Omitting a statement cannot lift a restriction.
                    </p>
                    {content}
                  </details>
                ) : (
                  <section key={key}>
                    <h4>{label}</h4>
                    {content}
                  </section>
                );
              })}
              {!!context?.notes.length && (
                <div className="scope-notes">
                  <h3>Check these notes before deciding</h3>
                  <p>
                    Compare the wording across pages. These passages do not establish another rating
                    or resolve a conflict.
                  </p>
                  {context.notes.map((note) => (
                    <details key={note.title} open={note.title.startsWith('Load cutoff')}>
                      <summary>
                        {note.title} ·{' '}
                        {new Set(note.passages.map((p) => p.locator.split('/text/')[0])).size}{' '}
                        page(s)
                      </summary>
                      <Passages entries={note.passages} />
                    </details>
                  ))}
                </div>
              )}
              {display && <Audit group={display} context={context} />}
              <div className="scope-actions">
                <strong aria-live="polite">
                  {selected.length} {selected.length === 1 ? 'rating' : 'ratings'} and{' '}
                  {portIds.length} {portIds.length === 1 ? 'interface' : 'interfaces'} selected for
                  the draft.
                </strong>
                {missingPort && (
                  <p className="scope-alert">
                    {group.allow_unbound_source
                      ? 'Source evidence only until separately bound and reviewed. Withheld from engineering · ' +
                        withoutPort
                          .map((r) => words(r.quantity) + ' (' + r.requires_port + ')')
                          .join(', ')
                      : 'Select the required interface separately or withhold its rating.'}
                  </p>
                )}
                {inspect ? (
                  <p>Inspection only. Nothing is saved.</p>
                ) : (
                  <>
                    <label>
                      <input
                        type="checkbox"
                        checked={scope}
                        onChange={(e) => setScope(e.target.checked)}
                      />
                      <span>
                        {reason}{' '}
                        {missingPort &&
                          group.allow_unbound_source &&
                          'Retain the listed unbound statements as source evidence only.'}{' '}
                        {pending}
                      </span>
                    </label>
                    {prior?.requires_rereview && (
                      <label>
                        <input
                          type="checkbox"
                          checked={rereview}
                          onChange={(e) => setRereview(e.target.checked)}
                        />
                        I understand this extended draft requires fresh review of all its facts.
                        Earlier decisions stay with the previous draft.
                      </label>
                    )}
                    <details>
                      <summary>Add a scope note (optional)</summary>
                      <label>
                        Scope note
                        <textarea
                          value={rationale}
                          onChange={(e) => {
                            setRationale(e.target.value);
                            setScope(false);
                            setRereview(false);
                          }}
                        />
                      </label>
                    </details>
                    <button type="button" disabled={!canSave} onClick={prepare}>
                      {state === 'saving' ? 'Preparing…' : 'Prepare unreviewed draft'}
                    </button>
                  </>
                )}
              </div>
            </fieldset>
          </>
        )}
      </fieldset>
      {error && (
        <p role="alert">
          {error} {state === 'stale' && 'Reload the latest job before selecting again.'}
        </p>
      )}
      {state === 'saved' && <p role="status">Draft prepared. Source decisions remain open.</p>}
    </section>
  );
}
