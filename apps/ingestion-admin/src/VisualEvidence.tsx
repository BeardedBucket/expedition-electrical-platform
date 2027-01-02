import { useEffect, useState } from 'react';
import type { VisualPage, VisualCase, VisualDecision } from '@expedition/ingestion';
import { OperatorApiError, visualApi, type OperatorJobDetail } from './api.js';
import { checkedPage, DecisionEffect, decisionName } from './SpecificationReview.js';
import { quantityName } from './ConsumerEvidence.js';
import reviewReasons from '../../../data/ingestion/review-reasons.json';
type Props = {
  job: string;
  items: VisualCase[];
  version?: string;
  onSaved?: (updated: OperatorJobDetail) => void;
  onInspection?: (stamps: string[]) => void;
};
const pageKey = (capture: string, page: number) => capture + '/' + page;

// Full pages remain the coordinate space at every magnification. Never use
// an isolated crop as the review surface or reuse a stamp across job versions.
export function VisualEvidence({ job, items, version, onSaved, onInspection }: Props) {
  if (!items.length)
    return <p role="alert">No findings were loaded. Reopen the publication before reviewing.</p>;
  // Reset inspection, local inputs and image ownership together on a new job.
  return (
    <VisualReview
      key={JSON.stringify([job, version, items.map((i) => [i.id, i.history.at(-1)?.digest])])}
      {...{ job, items, version, onSaved, onInspection }}
    />
  );
}
function VisualReview({ job, items, version, onSaved, onInspection }: Props) {
  const [index, setIndex] = useState(() =>
      Math.max(
        0,
        items.findIndex((r) => r.finding.visual.medium === 'table'),
      ),
    ),
    item = items[index]!,
    f = item.finding,
    v = f.visual;
  const regions = Array.isArray(v.regions)
    ? v.regions.filter((r) => r && Array.isArray(r.box) && r.box.length === 4)
    : [];
  const [target, setTarget] = useState({ capture: item.capture, page: regions[0]?.page ?? 1 });
  const [comparison, setComparison] = useState<VisualCase>();
  const [page, setPage] = useState<VisualPage>(),
    [error, setError] = useState('');
  const [zoom, setZoom] = useState(100),
    [clean, setClean] = useState(false);
  const [seen, setSeen] = useState<Record<string, string>>({});
  const [ack, setAck] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [action, setAction] = useState<VisualDecision['action'] | ''>('');
  const [issue, setIssue] = useState<keyof typeof reviewReasons | ''>('');
  const [exceptions, setExceptions] = useState<Record<string, string>>({});
  const [uncertain, setUncertain] = useState(false);
  const [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false);
  const original = item.history.at(-1)?.correction ?? f;
  const [literal, setLiteral] = useState(original.literal),
    [unit, setUnit] = useState(original.unit),
    [conditions, setConditions] = useState(original.conditions.join('\n'));
  const verify = !!onInspection;
  const screen = item.history.at(-1)?.support ?? item.screening;
  const disposed = screen?.state === 'empty' || screen?.state === 'unavailable';
  const editable = !verify && !!onSaved && !!version && !disposed;
  const required = [
    ...new Set(
      (verify ? items.flatMap((t) => t.finding.visual.regions ?? []).filter(Boolean) : regions).map(
        (r) => pageKey(r.capture, r.page),
      ),
    ),
  ];
  const all = required.length > 0 && required.every((k) => !!seen[k]);
  const inspecting = action === 'confirm' || action === 'correct';
  const negative = action === 'hold' || action === 'reject';
  const peers = negative && issue ? (item.relatedByIssue?.[issue] ?? []) : [];
  const independent = Object.fromEntries(
    peers.flatMap((id) => {
      const note = exceptions[id]?.trim();
      return note ? [[id, note]] : [];
    }),
  );
  const edited = {
    literal,
    unit,
    conditions: conditions
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
  };
  const unchanged =
    literal === f.literal &&
    unit === f.unit &&
    JSON.stringify(edited.conditions) === JSON.stringify(f.conditions);
  const otherReadings = items.filter(
    (other) => other.id !== item.id && other.finding.concept === f.concept,
  );
  const visible = page?.capture === target.capture && page.page === target.page ? page : undefined;
  const reset = () => {
    setAck(false);
    onInspection?.([]);
  };
  const go = (capture: string, n: number, peer?: VisualCase) => {
    if (busy || uncertain) return;
    setComparison(peer);
    setTarget({ capture, page: n });
    setPage(undefined);
    setLoaded(false);
    setSeen((old) => {
      const next = { ...old };
      delete next[pageKey(capture, n)];
      return next;
    });
    reset();
  };
  useEffect(() => {
    let active = true;
    setError('');
    void visualApi
      .page(job, target.capture, target.page, verify)
      .then((x) => checkedPage(x, target, target.capture === item.capture ? item : undefined))
      .then((x) => {
        if (active) setPage(x);
      })
      .catch(() => {
        if (active)
          setError(
            'The original page is missing or does not match this publication. Open it again or leave this reading unresolved.',
          );
      });
    return () => {
      active = false;
    };
  }, [target, job, verify, item.capture, item.digest, item.pages]);
  function choose(i: number) {
    const row = items[i]!;
    const a = row.finding;
    setIndex(i);
    setAction('');
    setIssue('');
    setExceptions({});
    setReason('');
    const prior = row.history.at(-1)?.correction ?? a;
    setLiteral(prior.literal);
    setUnit(prior.unit);
    setConditions(prior.conditions.join('\n'));
    setClean(false);
    setZoom(100);
    go(row.capture, a.visual.regions?.[0]?.page ?? 1);
  }
  async function submit() {
    if (!action || !version || !onSaved || busy) return;
    setBusy(true);
    try {
      onSaved(
        await visualApi.decide(job, {
          action,
          id: item.id,
          expected_job_version: version,
          rationale: reason.trim(),
          ...(negative && issue ? { issue, independent } : {}),
          ...(inspecting ? { inspected: required.map((k) => seen[k]!) } : {}),
          ...(action === 'correct'
            ? {
                correction: edited,
              }
            : {}),
        }),
      );
    } catch (e) {
      reset();
      const ambiguous = !(e instanceof OperatorApiError && e.status === 400);
      setUncertain(ambiguous);
      setError(
        (e instanceof Error ? e.message : 'The save could not be confirmed.') +
          (ambiguous
            ? ' Reopen this job and check the saved history before making another change.'
            : ' Review your edits and try again.'),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="visual-review" aria-label="Visual source review">
      <header>
        <div>
          <small>ORIGINAL PUBLICATION · {item.model}</small>
          <h3>{verify ? 'Verify visual evidence' : 'Review visual evidence'}</h3>
        </div>
        <label>
          Finding
          <select
            disabled={busy || uncertain}
            value={index}
            onChange={(e) => choose(Number(e.target.value))}
          >
            {items.map((row, i) => (
              <option key={row.id} value={i}>
                {quantityName(row.finding.concept)} · {row.finding.subject} · {row.finding.literal}{' '}
                {row.finding.unit} ·{' '}
                {row.history.length ? decisionName(row.history.at(-1)!.action) : 'open'}
              </option>
            ))}
          </select>
        </label>
      </header>
      <div className="visual-grid">
        <div className="visual-source">
          <div className="visual-tools">
            <button
              type="button"
              disabled={!visible || target.page <= 1}
              onClick={() => go(target.capture, target.page - 1)}
            >
              Previous page
            </button>
            <span aria-live="polite">
              Page {target.page} of {visible?.pages ?? '…'}
            </span>
            <button
              type="button"
              disabled={!visible || target.page >= visible.pages}
              onClick={() => go(target.capture, target.page + 1)}
            >
              Next page
            </button>
            <button
              type="button"
              aria-label="Zoom out"
              disabled={zoom <= 50}
              onClick={() => setZoom(zoom - 25)}
            >
              −
            </button>
            <output>{zoom}%</output>
            <button
              type="button"
              aria-label="Zoom in"
              disabled={zoom >= 300}
              onClick={() => setZoom(zoom + 25)}
            >
              +
            </button>
            <button type="button" onClick={() => setZoom(100)}>
              Fit width
            </button>
            <button type="button" aria-pressed={clean} onClick={() => setClean(!clean)}>
              {clean ? 'Show regions' : 'Hide regions'}
            </button>
          </div>
          <small>
            Focus the page and use Page Up or Page Down to navigate. Use + or − to zoom and 0 to
            fit.
          </small>
          <div
            className="visual-window"
            role="region"
            tabIndex={0}
            onKeyDown={(e) => {
              if (!visible || e.ctrlKey || e.altKey || e.metaKey) return;
              if (e.key === 'PageDown' && target.page < visible.pages)
                go(target.capture, target.page + 1);
              else if (e.key === 'PageUp' && target.page > 1) go(target.capture, target.page - 1);
              else if (e.key === '+' || e.key === '=') setZoom(Math.min(300, zoom + 25));
              else if (e.key === '-') setZoom(Math.max(50, zoom - 25));
              else if (e.key === '0') setZoom(100);
              else return;
              e.preventDefault();
            }}
            aria-label="Complete page, scroll to inspect"
          >
            {visible ? (
              <div className="visual-sheet" style={{ width: zoom + '%' }}>
                <img
                  key={visible.stamp}
                  src={visible.image}
                  alt={
                    'Original ' +
                    item.model +
                    ' publication, page ' +
                    visible.page +
                    '. Compare ' +
                    f.concept +
                    ' with the adjacent evidence descriptions.'
                  }
                  onLoad={(e) => {
                    if (
                      e.currentTarget.naturalWidth !== visible.width ||
                      e.currentTarget.naturalHeight !== visible.height
                    ) {
                      setPage(undefined);
                      reset();
                      setError(
                        'The image dimensions do not match this page. Open the original again.',
                      );
                      return;
                    }
                    setLoaded(true);
                    setSeen((prev) => ({
                      ...prev,
                      [pageKey(visible.capture, visible.page)]: visible.stamp,
                    }));
                  }}
                  onError={() => {
                    setLoaded(false);
                    setPage(undefined);
                    reset();
                    setError('Page image failed to load.');
                  }}
                />
                {loaded &&
                  !clean &&
                  (comparison?.finding.visual.regions ?? regions).map(
                    (r, i) =>
                      r.page === visible.page &&
                      r.capture === visible.capture && (
                        <span
                          key={i}
                          className={'visual-box ' + r.role}
                          aria-hidden="true"
                          style={{
                            left: r.box[0]! * 100 + '%',
                            top: r.box[1]! * 100 + '%',
                            width: r.box[2]! * 100 + '%',
                            height: r.box[3]! * 100 + '%',
                          }}
                        >
                          <b>{i + 1}</b>
                        </span>
                      ),
                  )}
              </div>
            ) : error ? (
              <button type="button" onClick={() => go(target.capture, target.page)}>
                Open original again
              </button>
            ) : (
              <p role="status">Rendering the original page…</p>
            )}
          </div>
          <nav aria-label="Related visual evidence">
            {comparison && (
              <p role="status">
                Highlighting {quantityName(comparison.finding.concept)} for comparison. Choose a
                citation below to return to the current reading.
              </p>
            )}
            {regions.map((r, i) => (
              <button type="button" key={i} onClick={() => go(r.capture, r.page)}>
                {i + 1}. {r.figure} · {r.role} · p{r.page}
                {seen[pageKey(r.capture, r.page)] ? ' ✓' : ''}
              </button>
            ))}
          </nav>
          <small>
            {target.capture === item.capture ? 'Original publication' : 'Companion publication'} ·{' '}
            {item.edition ?? 'Edition unresolved'}
          </small>
        </div>
        <aside>
          <small>
            {v.medium} · {v.nature} · {f.kind}
          </small>
          <h4>
            {f.subject} · {quantityName(f.concept)}
          </h4>
          <p>
            Proposed reading{' '}
            <strong>
              {f.literal} {f.unit}
            </strong>
          </p>
          <p>{f.conditions.join(' · ') || 'No conditions proposed'}</p>
          {otherReadings.length > 0 && (
            <div>
              <strong>Compare other readings before deciding</strong>
              {otherReadings.map(({ id, finding: x, history }) => {
                const current = history.at(-1);
                const value = current?.correction ?? x;
                return (
                  <p key={id}>
                    {x.subject} · {value.literal} {value.unit} · {x.visual.direction} ·{' '}
                    {x.visual.mode} · {value.conditions.join(' · ') || 'No conditions proposed'} ·{' '}
                    {current ? decisionName(current.action) : 'Open'}
                  </p>
                );
              })}
            </div>
          )}
          <p>
            {v.basis} · {v.mode} · {v.direction} · {v.domain} · {v.measurement}
          </p>
          <p>
            {v.medium === 'table'
              ? 'Check the row, column and units against each variant.'
              : v.medium === 'diagram'
                ? 'Trace both ends. Is there a junction or just a crossing?'
                : v.medium === 'graph'
                  ? 'Check curve, axis units and interpolation. Graph readings stay reference only.'
                  : 'Check scale, identification and applicable markings.'}
          </p>
          <p>
            {v.uncertainty ||
              'Check the complete source, model column, legends and later restrictions.'}
          </p>
          {item.problem && <p role="alert">{item.problem}</p>}
          {screen && (screen.state !== 'supported' || item.history.length > 0) && (
            <p role="status">
              {screen.state === 'unresolved' && <strong>Engineering use on hold. </strong>}
              {screen.reason}{' '}
              {disposed ? 'Recorded automatically for quality review. No decision required.' : ''}
            </p>
          )}
          {item.disputes?.map((d) => {
            const row = items.find((x) => x.id === d.id);
            return (
              <p key={d.id} role="status">
                Engineering use on hold · {reviewReasons[d.issue]} disputed for{' '}
                {row ? quantityName(row.finding.concept) : d.id}. This reading can be saved. Its use
                depends on resolving the shared evidence.
              </p>
            );
          })}
          {item.history.map((e, i) => (
            <p key={e.digest}>
              <strong>
                {i + 1}. {decisionName(e.action)}{' '}
                {e.correction &&
                  [e.correction.literal, e.correction.unit, ...e.correction.conditions].join(' ')}
              </strong>{' '}
              · {e.actor} · {e.time}
              <br />
              {e.rationale}
              {e.issue && <> · {reviewReasons[e.issue]}</>}
              {Object.entries(e.independent ?? {}).map(([id, note]) => (
                <span key={id}>
                  {' '}
                  · Separate support for {id} · {note}
                </span>
              ))}
            </p>
          ))}
          {item.meaning && (
            <p>
              {item.meaning.use === 'reference'
                ? 'Reference only'
                : 'Proposed use · ' +
                  item.meaning.quantity +
                  ' · ' +
                  String(item.meaning.value) +
                  ' ' +
                  item.meaning.unit}
            </p>
          )}
          {editable && (
            <>
              <label>
                Source decision
                <select
                  value={action}
                  disabled={busy}
                  onChange={(e) => {
                    setAction(e.target.value as typeof action);
                    setIssue('');
                    setExceptions({});
                    reset();
                  }}
                >
                  <option value="">Choose a decision</option>
                  <option value="confirm">Confirm</option>
                  <option value="correct">Correct</option>
                  <option value="reject">Reject</option>
                  <option value="hold">Unable to determine</option>
                </select>
              </label>
              {negative && (
                <label>
                  What is in doubt? (required)
                  <select
                    value={issue}
                    disabled={busy || uncertain}
                    onChange={(e) => {
                      setIssue(e.target.value as typeof issue);
                      setExceptions({});
                    }}
                  >
                    <option value="">Choose a reason</option>
                    {Object.entries(reviewReasons).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {peers.length > 0 && (
                <div>
                  <strong>These readings share the disputed evidence</strong>
                  <p>
                    Saving suspends their engineering use. Existing decisions remain saved. Identify
                    separate support only if a reading is independent.
                  </p>
                  {peers.map((id) => {
                    const visual = items.find((x) => x.id === id);
                    const rating = item.relatedRatings?.find((x) => x.id === id);
                    const prior = visual?.history.at(-1);
                    const value = prior?.correction ?? visual?.finding;
                    return (
                      <details key={id}>
                        <summary>
                          {quantityName(visual?.finding.concept ?? rating?.quantity ?? id)} ·{' '}
                          {value ? value.literal + ' ' + value.unit : rating?.literal} ·{' '}
                          {prior
                            ? decisionName(prior.action)
                            : rating
                              ? 'Automatic proposal'
                              : 'Open'}
                        </summary>
                        {value && <p>{value.conditions.join(' · ') || 'No conditions proposed'}</p>}
                        {rating && <p>{rating.locator}</p>}
                        {visual?.finding.visual.regions?.map((region, i) => (
                          <button
                            type="button"
                            key={i}
                            onClick={() => go(region.capture, region.page, visual)}
                          >
                            {region.figure} · {region.role} · p{region.page}
                          </button>
                        ))}
                        <label>
                          Independent passage and explanation, if applicable
                          <textarea
                            value={exceptions[id] ?? ''}
                            disabled={busy || uncertain}
                            onChange={(e) => setExceptions({ ...exceptions, [id]: e.target.value })}
                          />
                        </label>
                      </details>
                    );
                  })}
                </div>
              )}
              {action === 'correct' && (
                <fieldset onChange={reset}>
                  <legend>Corrected reading</legend>
                  <label>
                    Value
                    <input value={literal} onChange={(e) => setLiteral(e.target.value)} />
                  </label>
                  <label>
                    Unit
                    <input value={unit} onChange={(e) => setUnit(e.target.value)} />
                  </label>
                  <label>
                    Conditions, one per line
                    <textarea value={conditions} onChange={(e) => setConditions(e.target.value)} />
                  </label>
                </fieldset>
              )}
              {action && (
                <>
                  <DecisionEffect choice={action} quantity={f.concept} model={item.model} />
                  {action === 'correct' && (
                    <p>
                      Proposed change · {f.literal} {f.unit} →{' '}
                      <strong>
                        {literal} {unit}
                      </strong>{' '}
                      · {edited.conditions.join(' · ') || 'No conditions'}.{' '}
                      {unchanged && 'Change the reading or choose Confirm.'}
                    </p>
                  )}
                  <label>
                    Clarification (optional)
                    <textarea value={reason} onChange={(e) => setReason(e.target.value)} />
                  </label>
                </>
              )}
            </>
          )}
          {(verify || inspecting) && (
            <label>
              <input
                type="checkbox"
                disabled={!all || !visible || !loaded || !!item.problem || !!comparison}
                checked={ack}
                onChange={(e) => {
                  setAck(e.target.checked);
                  onInspection?.(e.target.checked ? required.map((k) => seen[k]!) : []);
                }}
              />{' '}
              I inspected the original pages, variants, conditions and restrictions and checked the
              stated meaning independently. ({required.filter((k) => seen[k]).length}/
              {required.length} pages opened)
            </label>
          )}
          {editable && (
            <button
              type="button"
              disabled={
                !version ||
                !action ||
                (negative && !issue) ||
                busy ||
                uncertain ||
                (action !== 'hold' && (!visible || !loaded || !all)) ||
                (action === 'correct' && (!literal.trim() || unchanged)) ||
                (inspecting && (!ack || !all || !!item.problem))
              }
              onClick={() => void submit()}
            >
              Record source decision
            </button>
          )}
          {error && <p role="alert">{error}</p>}
          {!disposed && (
            <>
              {' '}
              <p>
                When the indicated model, region or figure is wrong, reject or hold it for a new
                nomination. A correction changes the reading only.
              </p>
              <p>
                Save before switching findings. Reopen this job to review or revise saved readings.
                Product approval is a later, separate decision. The software checks the admitted
                content against that exact approval.
              </p>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}
