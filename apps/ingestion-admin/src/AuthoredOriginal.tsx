import { useEffect, useRef, useState } from 'react';
import type { VisualPage } from '@expedition/ingestion';
import { visualApi, type OperatorJobDetail } from './api.js';
import { checkedPage, hexDigest } from './SpecificationReview.js';

type Review = NonNullable<OperatorJobDetail['authored_review']>;
type Row = Review['facts'][number];

export const originalPath = (job: string, proposal: string, source: string) =>
  '/api/ingestion/jobs/' +
  encodeURIComponent(job) +
  '/authored-source/' +
  encodeURIComponent(proposal) +
  '/' +
  encodeURIComponent(source);

// Parse in an inert template. Its descendants are NEVER inserted, activated,
// made clickable or used for network requests. Return plain text only.
// Preserve table rows and heading boundaries so adjacent variants stay visible.
export function sourceText(html: string) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const lines: string[] = [];
  function read(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) {
      lines.push(node.textContent ?? '');
      return;
    }
    if (['SCRIPT', 'STYLE', 'IFRAME', 'NOSCRIPT', 'TEMPLATE', 'OBJECT'].includes(node.nodeName))
      return;
    if (node.nodeName === 'IMG') lines.push(' [Illustration omitted] ');
    const boundary = /^(?:H[1-6]|TR|BR|P|LI|DIV|SECTION|ARTICLE|CAPTION|TITLE|FOOTER)$/.test(
      node.nodeName,
    );
    if (boundary) lines.push('\n');
    node.childNodes.forEach(read);
    if (boundary) lines.push('\n');
    if (['TD', 'TH'].includes(node.nodeName)) lines.push('\t');
  }
  read(template.content);
  return lines
    .join('')
    .replace(/\n\s*\n/g, '\n')
    .trim();
}

function MarkedText({ text, literal }: { text: string; literal: string }) {
  const parts = literal ? text.split(literal) : [text];
  return (
    <>
      {parts.length === 1 && (
        <p>
          There is no exact continuous text match. Compare the reading with the entire publication.
          Leave it unresolved if the model or context is unclear.
        </p>
      )}
      <div tabIndex={0} className="original-text">
        {parts.map((part, i) => (
          <span key={i}>
            {i > 0 && <mark>{literal}</mark>}
            {part}
          </span>
        ))}
      </div>
    </>
  );
}
export type ReadState = (id: string, ready: boolean) => void;

export function AuthoredOriginal({
  job,
  view,
  row,
  onRead,
}: {
  job: string;
  view: Review;
  row: Row;
  onRead: ReadState;
}) {
  const fact = row.fact;
  const source = view.draft.sources.find((s) => s.id === fact.source_id);
  const original = view.originals?.find((s) => s.source_id === fact.source_id);
  // A visual decision already owns a normalized region. Never invent a box
  // for a prose locator or transfer one to another edition, page or capture.
  const visual =
    /^visual\.v1\/([^/]+)\/page\/([1-9]\d*)\/region\/([^/]+)\/event\/sha256:[a-f0-9]{64}$/.exec(
      fact.locator,
    );
  const box = visual?.[3]?.split(',').map(Number);
  const validRegion =
    visual &&
    visual[1] === original?.capture &&
    box &&
    box.length === 4 &&
    box.every((n) => Number.isFinite(n) && n >= 0 && n <= 1) &&
    box[2] > 0 &&
    box[3] > 0 &&
    box[0] + box[2] <= 1 &&
    box[1] + box[3] <= 1;
  const valid =
    source &&
    original &&
    source.content_digest === original.content_digest &&
    source.content_digest === fact.context_digest &&
    (!fact.locator?.startsWith('visual.v1/') || !!validRegion) &&
    !!fact.locator?.trim() &&
    !!source.model?.trim() &&
    source.model === view.draft.product.model;
  const path = originalPath(job, view.proposal_digest, fact.source_id);
  const [attempt, retry] = useState(0);
  const cited = [
    ...new Set(
      Array.from(
        fact.locator.matchAll(/(?:\bpage\s*[:./-]?\s*|\bp(?:\.\s*|\s+))([1-9]\d*)\b/gi),
        (match) => Number(match[1]),
      ),
    ),
  ];
  const seen = useRef(new Set<number>());
  const [page, setPage] = useState(cited[0] ?? 1);
  const [sheet, setSheet] = useState<VisualPage>();
  const [zoom, setZoom] = useState(100);
  const [text, setText] = useState('');
  const [failed, setFailed] = useState(false);
  const pdf = original?.media_type === 'application/pdf';
  const failMessage =
    'The retained original is missing, changed or unreadable. Reopen this job to check the publication. Your saved decisions remain available. Only an unresolved decision is possible here.';
  useEffect(() => {
    let active = true;
    seen.current.delete(page);
    onRead(fact.id, false);
    setFailed(false);
    setSheet(undefined);
    setText('');
    if (!valid) return;
    const load = async () => {
      if (pdf) {
        const target = { capture: original.capture, page };
        const rendered = await checkedPage(
          await visualApi.page(job, target.capture, page, false),
          target,
          { digest: original.content_digest },
        );
        if (active) setSheet(rendered);
      } else {
        const result = await fetch(path, { cache: 'no-store', redirect: 'error' });
        if (!result.ok) throw Error('Retained original unavailable');
        const bytes = await result.arrayBuffer();
        if ('sha256:' + (await hexDigest(bytes)) !== original.content_digest)
          throw Error('Original changed');
        const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        const body = original.media_type === 'text/html' ? sourceText(decoded) : decoded.trim();
        if (!body) throw Error('No visible text');
        if (active) {
          setText(body);
          onRead(fact.id, true);
        }
      }
    };
    void load().catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [attempt, job, path, page, pdf, valid, original, fact.id, onRead]);
  const read = (n: number) => {
    onRead(fact.id, false);
    setPage(n);
  };
  if (!valid) return <p role="alert">{failMessage}</p>;
  return (
    <div className="visual-source">
      <strong>
        {source.publisher} · {source.model} · {source.document_revision ?? 'Edition unknown'}
      </strong>
      <p>{fact.locator}</p>
      {failed ? (
        <div role="alert">
          {failMessage}{' '}
          <button type="button" onClick={() => retry((n) => n + 1)}>
            Open original again
          </button>
          {page !== 1 && (
            <button type="button" onClick={() => read(1)}>
              Open first page
            </button>
          )}
        </div>
      ) : sheet ? (
        <>
          <div className="visual-tools">
            <button type="button" disabled={page === 1} onClick={() => read(page - 1)}>
              Previous page
            </button>
            <span>
              Page {page} of {sheet.pages}
            </span>
            {cited
              .filter((n) => n !== page)
              .map((n) => (
                <button type="button" key={n} onClick={() => read(n)}>
                  Cited page {n}
                </button>
              ))}
            <button type="button" disabled={page === sheet.pages} onClick={() => read(page + 1)}>
              Next page
            </button>
            <button type="button" disabled={zoom === 100} onClick={() => setZoom(zoom - 25)}>
              Zoom out
            </button>
            <button type="button" disabled={zoom === 300} onClick={() => setZoom(zoom + 25)}>
              Zoom in
            </button>
          </div>
          <div
            className="visual-window"
            tabIndex={0}
            role="region"
            aria-label="Complete original page"
          >
            <div className="visual-sheet" style={{ width: zoom + '%' }}>
              <img
                key={sheet.stamp}
                alt={source.model + ' page ' + sheet.page}
                src={sheet.image}
                onLoad={(e) => {
                  if (
                    e.currentTarget.naturalWidth !== sheet.width ||
                    e.currentTarget.naturalHeight !== sheet.height
                  ) {
                    setFailed(true);
                    return;
                  }
                  seen.current.add(sheet.page);
                  onRead(
                    fact.id,
                    cited.every((n) => seen.current.has(n)),
                  );
                }}
                onError={() => {
                  onRead(fact.id, false);
                  setFailed(true);
                }}
              />
              {validRegion && box && page === Number(visual?.[2]) && (
                <span
                  className="visual-box value"
                  aria-hidden="true"
                  style={{
                    left: box[0] * 100 + '%',
                    top: box[1] * 100 + '%',
                    width: box[2] * 100 + '%',
                    height: box[3] * 100 + '%',
                  }}
                />
              )}
            </div>
          </div>
          <p>
            Compare the printed heading, model column and notes with this reading.
            {cited.length > 0 && ' Open every cited page before deciding.'}
          </p>
        </>
      ) : text ? (
        <>
          <p>
            Retained text in document order. Check the headings, neighbouring models and notes.
            Images and layout are omitted.
          </p>
          <MarkedText
            text={text}
            literal={
              fact.original.source_literal ??
              (fact.original.presentation === 'source_literal' ? fact.original.value : '')
            }
          />
        </>
      ) : (
        <p role="status">Opening the complete original…</p>
      )}
      <a href={path}>Download complete retained original</a>
    </div>
  );
}
