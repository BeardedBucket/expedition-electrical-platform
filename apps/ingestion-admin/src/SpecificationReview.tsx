import type { AuthoredFactDecision, VisualDecision, VisualPage } from '@expedition/ingestion';
import { intendedUse, quantityName } from './ConsumerEvidence.js';
import './specification-review.css';

type Choice = AuthoredFactDecision['outcome'] | VisualDecision['action'];
export function decisionName(choice: Choice) {
  switch (choice) {
    case 'accept':
    case 'confirm':
      return 'Confirm';
    case 'reject':
      return 'Reject';
    case 'correct':
      return 'Correct';
    case 'hold':
    case 'defer':
      return 'Unable to determine';
  }
}

// Display decisions consistently while retaining the two durable contracts.
// Confirmation always refers to the proposal, never implicitly to a prior edit.
export function DecisionEffect({
  choice,
  model,
  quantity,
}: {
  choice: Choice;
  model: string;
  quantity: string;
}) {
  const withheld = choice === 'reject' || choice === 'hold' || choice === 'defer';
  return (
    <div className="review-effect">
      <strong>
        {decisionName(choice)} · {model} · {quantityName(quantity)}
      </strong>
      <p>
        {choice === 'reject'
          ? 'Remove this incorrect assertion from consideration for this part. The original publication and all other readings stay available.'
          : withheld
            ? 'Leave this reading unresolved. If previously included, it will no longer support a calculation. You can revisit it.'
            : choice === 'correct'
              ? 'Use the edited reading for the next review. The original evidence, other variants and previous decisions stay unchanged.'
              : 'Use the original proposal, replacing any previous correction. Check the subject, units and printed restrictions.'}
      </p>
      <p>
        {withheld
          ? 'This reading cannot contribute to this check.'
          : 'Potential use after qualification and product approval.'}{' '}
        {intendedUse(quantity)}
      </p>
    </div>
  );
}

export async function hexDigest(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Detect missing, mixed or stale render replies before enabling inspection.
// The service independently renders and matches stamps again on submission.
export async function checkedPage(
  page: VisualPage,
  target: { capture: string; page: number },
  expected?: { digest: string; pages?: number },
) {
  const prefix = 'data:image/png;base64,';
  if (
    !page ||
    page.capture !== target.capture ||
    page.page !== target.page ||
    !Number.isSafeInteger(page.pages) ||
    page.pages < page.page ||
    (expected &&
      (page.content !== expected.digest ||
        (expected.pages !== undefined && page.pages !== expected.pages))) ||
    !/^sha256:[a-f0-9]{64}$/.test(page.stamp) ||
    !/^sha256:[a-f0-9]{64}$/.test(page.content ?? '') ||
    !page.image?.startsWith(prefix) ||
    !page.width ||
    !page.height ||
    (await hexDigest(
      Uint8Array.from(atob(page.image.slice(prefix.length)), (c) => c.charCodeAt(0)).buffer,
    )) !== page.render
  )
    throw new Error('The page returned does not match this publication. Open the original again.');
  return page;
}
