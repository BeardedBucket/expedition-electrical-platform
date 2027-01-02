import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OperatorApiError, type OperatorApi, type OperatorJobDetail } from './api.js';
import { PreparedConsumerReview } from './PreparedConsumerReview.js';
import { ProductReview } from './ProductReview.js';

afterEach(cleanup);
function fixture(version = 'synthetic-version') {
  const terminal = { text: 'TX-8 battery terminals supply DC loads.', locator: '/p1/row/3' };
  const rating = {
    id: 'rating.one',
    quantity: 'discharge_current',
    basis: 'continuous',
    mode: 'discharge',
    direction: 'output',
    domain: 'dc',
    value: 8,
    unit: 'A',
    conditions: [{ key: 'ambient_max_c', value: 21, unit: 'degC' }],
    question: 'Does the current apply at the marked battery terminals?',
    requires_port: 'dc.load',
    evidence: [{ text: 'At 21 °C or below, continuous discharge is 8 A.', locator: '/p2/row/6' }],
  };
  const group = {
    id: 'battery',
    model: 'TX-8',
    role: 'battery',
    publisher: 'Fictional cells',
    edition: 'Test edition',
    digest: 'sha256:fixture',
    role_evidence: [{ text: 'TX-8 sealed battery', locator: '/p1/header' }],
    ports: [
      {
        id: 'dc.load',
        label: 'Terminals',
        domain: 'dc',
        direction: 'bidirectional',
        evidence: [terminal],
      },
    ],
    ratings: [
      rating,
      {
        ...rating,
        id: 'rating.two',
        quantity: 'tested_capacity',
        value: 40,
        unit: 'Ah',
        basis: 'measurement',
        requires_port: undefined,
        question: undefined,
        conditions: [],
        evidence: [{ text: 'A separate capacity test measured 40 Ah.', locator: '/p3/row/4' }],
      },
    ],
  };
  const job = {
    summary: { id: 'fixture.job', state: 'review_ready' },
    candidate: { present: false, non_projected: [] },
    prepared_consumer_review: {
      job_version: version,
      groups: [
        group,
        { ...group, id: 'other', edition: 'Another edition', digest: 'sha256:second' },
      ],
    },
  } as unknown as OperatorJobDetail;
  const next = { ...job, prepared_consumer_review: undefined };
  const prepareConsumerDraft = vi.fn().mockResolvedValue(next);
  const client = { prepareConsumerDraft } as unknown as OperatorApi;
  const onUpdated = vi.fn();
  return { job, client, onUpdated, prepareConsumerDraft, next };
}
it('places the competing publication and exact operating point before selection', () => {
  const f = fixture();
  Object.assign(f.job.prepared_consumer_review!, {
    evidence_reconciliation: {
      product: { model: 'TK-3' },
      publications: [
        { capture: 'a', url: 'sheet.pdf', edition: 'R1' },
        { capture: 'b', url: 'manual.pdf', edition: 'R2' },
      ],
      decisions: [
        {
          id: 'x',
          quantity: 'charge_power_limit',
          disposition: 'withheld',
          reasons: ['contradictory_values'],
          issues: [],
          members: ['a', 'b'].map((capture, i) => ({
            capture,
            locator: 'p3/r8',
            basis: 'rated',
            mode: 'charging',
            nominal_v: 12,
            value: i ? 290 : 390,
            unit: 'W',
            quote: i ? '12 V · 290 W' : '12 V · 390 W',
          })),
        },
      ],
    },
  });
  render(<PreparedConsumerReview {...f} />);
  const panel = screen.getByLabelText('Withheld rating');
  for (const text of [
    'TK-3',
    '12 V nominal',
    'sheet.pdf',
    'manual.pdf',
    'p3/r8',
    '290 W',
    '390 W',
    'R1',
    'R2',
  ])
    expect(panel).toHaveTextContent(text);
  expect(
    panel.compareDocumentPosition(screen.getByRole('combobox')) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(f.prepareConsumerDraft).not.toHaveBeenCalled();
});
const choose = (id: string) =>
  fireEvent.change(screen.getByRole('combobox'), { target: { value: id } });
const write = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const confirmScope = () =>
  fireEvent.click(screen.getByRole('checkbox', { name: /Prepare the selected/ }));
const save = () => screen.getByRole('button', { name: 'Prepare unreviewed draft' });

it('exposes draft preparation on the ordinary review page, never in historical or read-only inspection', () => {
  const f = fixture();
  const page = (job: OperatorJobDetail) => (
    <ProductReview job={job} client={f.client} onUpdate={f.onUpdated} />
  );
  const { rerender } = render(page(f.job));
  const panel = () => screen.queryByRole('region', { name: 'Prepared engineering scope' });
  expect(panel()).toBeVisible();
  rerender(
    page({ ...f.job, replay_inspection: { revision: 'fixture', preparation_digest: 'fixture' } }),
  );
  expect(panel()).toBeNull();
  rerender(page({ ...f.job, historical_review: 'missing_current_interpretation' }));
  expect(panel()).toBeNull();
  expect(f.prepareConsumerDraft).not.toHaveBeenCalled();
});

it('shows the exact edition, conditions, interface and source beside an unselected interpretation', async () => {
  const f = fixture();
  render(<PreparedConsumerReview job={f.job} client={f.client} onUpdated={f.onUpdated} />);
  expect(screen.getByRole('combobox')).toHaveValue('');
  expect(screen.queryByRole('checkbox')).toBeNull();
  choose('battery');
  for (const box of screen.getAllByRole('checkbox')) expect(box).not.toBeChecked();
  expect(save()).toBeDisabled();
  expect(screen.getAllByText('TX-8 sealed battery')[0]).toBeVisible();
  expect(screen.getByText(/establish the battery role for TX-8/)).toBeVisible();
  expect(screen.getByRole('checkbox', { name: /Terminals · DC/ })).toHaveAccessibleName(
    /DC bidirectional/,
  );
  expect(screen.getByText(/sha256:fixture/)).toBeInTheDocument();
  expect(screen.getAllByText('TX-8 battery terminals supply DC loads.')[0]).toBeVisible();
  const cell = screen.getByRole('article', { name: 'rating.one' });
  expect(cell).toHaveTextContent('8 Acontinuous · discharge · DC output');
  expect(cell).toHaveTextContent('ambient max c 21 degC');
  expect(cell).toHaveTextContent('At 21 °C or below, continuous discharge is 8 A.');
  expect(cell).toHaveTextContent('/p2/row/6');
  expect(cell).toHaveTextContent('Does the current apply at the marked battery terminals?');
  fireEvent.click(within(cell).getByRole('checkbox'));
  expect(screen.getByText(/Tested capacity/)).toBeVisible();
  write(/Scope note/, 'The marked terminals are the published output.');
  confirmScope();
  expect(save()).toBeDisabled();
  expect(screen.getByText(/Select the required interface/)).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /Terminals · DC/ }));
  expect(f.prepareConsumerDraft).not.toHaveBeenCalled();
  expect(save()).toBeDisabled();
  confirmScope();
  fireEvent.click(save());
  await waitFor(() => expect(f.onUpdated).toHaveBeenCalledWith(f.next));
  expect(f.prepareConsumerDraft).toHaveBeenCalledTimes(1);
  expect(f.prepareConsumerDraft).toHaveBeenCalledWith('fixture.job', {
    expected_job_version: 'synthetic-version',
    group_id: 'battery',
    rating_ids: ['rating.one'],
    port_ids: ['dc.load'],
    rationale:
      'Prepare the selected battery evidence for TX-8 for source review. The marked terminals are the published output.',
    withheld_reason: 'Leave all unselected evidence pending outside this draft.',
  });
  expect(save()).toBeDisabled();
});

it('presents tentative logical contacts beside evidence with no save for unresolved publication identity', () => {
  const f = fixture();
  Object.assign(f.job.prepared_consumer_review!.groups[0]!, {
    source_only: true,
    contact_preview: 'breaker · dc · 1 pole(s)',
    retention_hold: 'Resolve the exact issuer.',
  });
  render(<PreparedConsumerReview job={f.job} client={f.client} onUpdated={f.onUpdated} />);
  choose('battery');
  expect(screen.getByText(/Proposed logical contacts/)).toHaveTextContent('breaker · dc');
  expect(screen.getByRole('status')).toHaveTextContent('Resolve the exact issuer.');
  expect(save()).toBeDisabled();
  expect(f.prepareConsumerDraft).not.toHaveBeenCalled();
});
it('keeps the supporting passages visible when a capture lacks its retained snapshot', () => {
  const f = fixture();
  f.job.prepared_consumer_review!.groups[0]!.retention_hold = 'Original snapshot unavailable.';
  render(<PreparedConsumerReview job={f.job} client={f.client} onUpdated={f.onUpdated} />);
  choose('battery');
  expect(screen.getByRole('status')).toHaveTextContent('Original snapshot unavailable.');
  expect(screen.getAllByText('TX-8 sealed battery')[0]).toBeVisible();
  expect(screen.getAllByText('A separate capacity test measured 40 Ah.')[0]).toBeVisible();
  for (const box of screen.getAllByRole('checkbox')) expect(box).toBeDisabled();
  expect(save()).toBeDisabled();
  expect(f.prepareConsumerDraft).not.toHaveBeenCalled();
});

it('clears scope across editions and stale snapshots, keeping independent measurements selectable', async () => {
  const f = fixture();
  f.prepareConsumerDraft.mockRejectedValue(new OperatorApiError(409, 'Snapshot changed.'));
  const { rerender } = render(
    <PreparedConsumerReview job={f.job} client={f.client} onUpdated={f.onUpdated} />,
  );
  choose('battery');
  fireEvent.click(screen.getByRole('checkbox', { name: /Include R2/ }));
  write(/Scope note/, 'Specified capacity test.');
  expect(save()).toBeDisabled();
  confirmScope();
  expect(save()).toBeEnabled();
  choose('other');
  expect(save()).toBeDisabled();
  expect(screen.getByLabelText(/Scope note/)).toHaveValue('');
  expect(screen.getByText(/sha256:second/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: /Include R2/ }));
  confirmScope();
  fireEvent.click(save());
  expect(await screen.findByRole('alert')).toHaveTextContent(/Reload the latest job/);
  expect(save()).toBeDisabled();
  expect(f.onUpdated).not.toHaveBeenCalled();
  expect(f.prepareConsumerDraft.mock.calls[0][1]).toMatchObject({
    group_id: 'other',
    rating_ids: ['rating.two'],
    port_ids: [],
  });
  rerender(
    <PreparedConsumerReview
      job={fixture('updated').job}
      client={f.client}
      onUpdated={f.onUpdated}
    />,
  );
  expect(screen.getByRole('combobox')).toHaveValue('');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('shows the sole publication with no choices made, a grouped audit and no save in inspection', () => {
  const f = fixture();
  const review = f.job.prepared_consumer_review!;
  review.groups.pop();
  review.groups[0]!.ratings[1]!.evidence.push(review.groups[0]!.ratings[0]!.evidence[0]!);
  render(<PreparedConsumerReview {...f} inspect />);
  expect(screen.getAllByText(/TX-8 sealed battery/)[0]).toBeVisible();
  expect(screen.getByText(/4 distinct passages and proofs/)).toBeVisible();
  for (const box of screen.getAllByRole('checkbox')) expect(box).not.toBeChecked();
  fireEvent.click(screen.getByRole('checkbox', { name: /Include R2/ }));
  expect(screen.queryByRole('button', { name: /draft/ })).toBeNull();
  expect(f.prepareConsumerDraft).not.toHaveBeenCalled();
});

it('groups draft intent without selecting physical connections or carrying forward scope consent', () => {
  const f = fixture();
  const review = f.job.prepared_consumer_review!;
  review.groups.pop();
  const group = review.groups[0]!;
  group.agenda = [{ kind: 'electrical', domain: 'dc', ids: group.ratings.map((r) => r.id) }];
  render(<PreparedConsumerReview {...f} />);
  const boxes = screen.getAllByRole('checkbox');
  boxes.forEach((box) => expect(box).not.toBeChecked());
  fireEvent.click(screen.getByRole('button', { name: /Include 2 shown electrical/ }));
  for (const num of [1, 2])
    expect(screen.getByRole('checkbox', { name: new RegExp('Include R' + num) })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: /Terminals/ })).not.toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: /Remove 2 shown electrical/ }));
  boxes.forEach((box) => expect(box).not.toBeChecked());
  expect(f.prepareConsumerDraft).not.toHaveBeenCalled();
});

it('retains already proposed terminals, submits only added ratings and requires fresh review after an earlier decision', async () => {
  const f = fixture();
  const review = f.job.prepared_consumer_review!;
  review.groups.pop();
  review.extension = {
    group_id: 'battery',
    port_ids: ['dc.load'],
    rating_ids: ['rating.two'],
    requires_rereview: true,
  };
  render(<PreparedConsumerReview {...f} />);
  expect(screen.getByText('Retained in draft')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /Include R1/ }));
  confirmScope();
  expect(save()).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /requires fresh review/ }));
  fireEvent.click(save());
  await waitFor(() =>
    expect(f.prepareConsumerDraft).toHaveBeenCalledWith(
      'fixture.job',
      expect.objectContaining({
        rating_ids: ['rating.one'],
        port_ids: [],
        acknowledge_rereview: true,
      }),
    ),
  );
});

it('keeps interpreter evidence distinct from independent context even before a selection', () => {
  const f = fixture();
  const view = f.job.prepared_consumer_review!;
  view.passage_audit = [
    {
      index: 0,
      decision: 'offered',
      reason: 'source_supported_proposal',
      changes: ['source_bound_catalogue_property'],
      provider: [{ text: 'At 21 °C or below, continuous discharge is 8 A.', locator: '/p2/row/6' }],
      local: [{ text: 'TX-8 version label', locator: '/p2/row/1' }],
    },
  ];
  render(<PreparedConsumerReview {...f} inspect />);
  fireEvent.click(screen.getByText('Interpretation evidence and local checks'));
  expect(screen.getByText('Cited by the interpreter')).toBeVisible();
  expect(screen.getByText('Independently located in the publication')).toBeVisible();
  expect(screen.getByText(/TX-8 version label/)).toBeVisible();
  expect(f.prepareConsumerDraft).not.toHaveBeenCalled();
});

it('shows the unmodified source with its proposed meaning and unresolved question', () => {
  const f = fixture();
  f.job.prepared_consumer_review!.passage_audit = [
    {
      index: 0,
      decision: 'held',
      reason: 'interpretation_requires_clarification',
      reading:
        'Source language ja. Proposed interpretation (en-US) — Operating current. Which duty applies?',
      changes: [],
      provider: [{ text: '連続出力電流 19 A', locator: 'p2, r4' }],
      local: [],
    },
  ];
  render(<PreparedConsumerReview {...f} inspect />);
  fireEvent.click(screen.getByText('Interpretation evidence and local checks'));
  expect(screen.getByText('連続出力電流 19 A')).toHaveAttribute('translate', 'no');
  expect(screen.getByText(/Which duty applies/)).toHaveAttribute('lang', 'en-US');
  expect(f.prepareConsumerDraft).not.toHaveBeenCalled();
});

it('keeps a publisher hold inspectable and outside selectable proposals', () => {
  const f = fixture();
  const review = f.job.prepared_consumer_review!;
  review.groups = [];
  const capture = 'sha256:fictional';
  review.publications = [
    {
      review: undefined,
      distributor: undefined,
      capture_digest: capture,
      model: 'TX-8',
      content_digest: 'sha256:dummy',
      issue: 'Confirm the issuer for edition C.',
      edition: 'C',
      issuer: undefined,
      publisher: undefined,
      uri: undefined,
      basis: 'submitted_source',
      distribution: 'submitted_source',
      evidence: [],
    },
  ];
  const original = review.publications[0]!;
  review.publications = [
    original,
    { ...original },
    { ...original, edition: 'D', issue: 'Check separate edition D.', capture_digest: 'sha256:new' },
  ];
  review.pending_meanings = [
    {
      id: 'missing',
      fact: 'test',
      capture,
      projected: false,
      target: 'electrical.charge_current_a',
      label: 'Charge current',
      model: 'TX-8',
      value: 18,
      unit: 'A',
      literal: '18 A',
      qualifiers: { rating_basis: 'continuous' },
      rule: 'fixture',
      reason: 'Confirm the issuer for edition C.',
      evidence: [{ locator: '/pdf/page/3/text/1', role: 'value', text: '18 A continuous' }],
    },
  ];
  render(<PreparedConsumerReview {...f} />);
  expect(screen.getByText('Confirm the issuer for edition C.')).toBeVisible();
  expect(screen.getByText('Check separate edition D.')).toBeVisible();
  expect(screen.getAllByText('18 A continuous')[0]).toBeVisible();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(f.prepareConsumerDraft).not.toHaveBeenCalled();
});

it('binds one explicit edition decision to the exact evidence, resetting consent on edits', async () => {
  const f = fixture();
  const review = f.job.prepared_consumer_review!;
  review.groups = [];
  const pub = {
    capture_digest: 'held',
    content_digest: 'sha256:fixture',
    model: 'TX-8',
    issue: 'Issuer needs review',
    edition: 'C',
    issuer: undefined,
    publisher: undefined,
    uri: undefined,
    basis: 'submitted_source',
    distribution: 'submitted_source' as const,
    distributor: undefined,
    evidence: [{ locator: '/pdf/page/1/text/2', role: 'printed_model', text: 'TX-8' }],
    review: {
      scope: 'held-fixture-scope',
      fact_ids: ['rowA', 'rowB'],
      proposal_ids: ['aa', 'bb'],
      can_retain: true,
      current: undefined,
      history: [],
      reason: 'Bind exact distributor proof.',
    },
  };
  review.publications = [pub, { ...pub }];
  const save = vi.fn().mockResolvedValue(f.next);
  const client = { ...f.client, reviewPublication: save };
  render(<PreparedConsumerReview {...f} client={client} />);
  expect(screen.getAllByRole('region', { name: 'Publication review' })).toHaveLength(1);
  const choice = screen.getByLabelText('Publication disposition');
  expect(choice).toHaveValue('');
  fireEvent.change(choice, { target: { value: 'retain_for_comparison' } });
  const reason = screen.getByLabelText('Reason or specific question');
  fireEvent.change(reason, { target: { value: 'Check distribution first.' } });
  const confirm = screen.getByRole('checkbox');
  fireEvent.click(confirm);
  fireEvent.change(reason, { target: { value: 'Check distribution for C.' } });
  expect(confirm).not.toBeChecked();
  fireEvent.click(confirm);
  fireEvent.change(choice, { target: { value: 'seek_proof' } });
  expect(confirm).not.toBeChecked();
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  fireEvent.click(screen.getByText('Record publication decision'));
  await waitFor(() => expect(f.onUpdated).toHaveBeenCalledWith(f.next));
  expect(save).toHaveBeenCalledWith(f.job.summary.id, {
    expected_job_version: review.job_version,
    scope: 'held-fixture-scope',
    decision: 'seek_proof',
    rationale: 'Check distribution for C.',
  });
  expect(f.prepareConsumerDraft).not.toHaveBeenCalled();
});

it('requires an explicit model-function selection even when there are no ratings', async () => {
  const f = fixture();
  const [group] = f.job.prepared_consumer_review!.groups;
  Object.assign(group!, {
    ratings: [],
    ports: [],
    function_only: { capture: 'capture', document: 'document' },
  });
  render(<PreparedConsumerReview job={f.job} client={f.client} onUpdated={f.onUpdated} />);
  choose('battery');
  expect(save()).toBeDisabled();
  const scope = screen.getByRole('checkbox', { name: /Prepare only the declared/ });
  expect(scope).not.toBeChecked();
  fireEvent.click(scope);
  fireEvent.click(save());
  await waitFor(() =>
    expect(f.prepareConsumerDraft).toHaveBeenCalledWith(
      'fixture.job',
      expect.objectContaining({ rating_ids: [], port_ids: [], confirm_function_only: true }),
    ),
  );
});
