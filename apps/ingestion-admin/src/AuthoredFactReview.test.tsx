import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { createHash, webcrypto } from 'node:crypto';
import { ReviewedScope } from './ReviewedScope.js';
import { AuthoredFactReview } from './AuthoredFactReview.js';
import { OperatorApiError, type OperatorApi, type OperatorJobDetail } from './api.js';
const originalPublication =
  '<h1>Invented manual</h1><table><tr><th>Invented</th><th>Other variant</th></tr><tr><td>20 V</td><td>30 V</td></tr></table><p>At the printed test point only</p><script>Never activate</script>';
const digest = 'sha256:' + createHash('sha256').update(originalPublication).digest('hex');
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(originalPublication)),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('previews exact authored holds, never preselects consent and discards stale scope', async () => {
  const { job } = fixture(),
    onUpdate = vi.fn();
  const view = {
    assignment: { reviewer_id: 'Fictional operator', id: 'approval.review' },
    target: 'fixture.yaml',
    checks: ['Missing terminals'],
    rows: [
      {
        quantity: 'voltage',
        fact_id: 'invented.fact',
        locator: 'Table A',
        engineering_use: 'selected',
      },
    ],
    fields: ['engineering_profile'],
    pending: [],
    issues: [],
    category: 'solar',
    role: 'module',
  };
  const client = {
    preview: vi
      .fn()
      .mockResolvedValueOnce(view)
      .mockResolvedValueOnce({
        ...view,
        checks: [],
        digest: 'approved-preview',
        proposal: { id: 'fixture' },
      }),
    approve: vi.fn().mockRejectedValue(new Error('Job changed')),
  };
  render(<ReviewedScope job={job} client={client} onUpdate={onUpdate} />);
  expect(client.preview).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Preview reviewed product'));
  const held = await screen.findByText('Preview with stated holds');
  expect(held).toBeDisabled();
  expect(screen.queryByText('Approve this reviewed scope')).toBeNull();
  fireEvent.change(screen.getByLabelText(/Reason to keep unresolved/), {
    target: { value: 'No reviewed contact assignment.' },
  });
  fireEvent.click(held);
  const approve = await screen.findByText('Approve this reviewed scope');
  expect(approve).toBeDisabled();
  expect(client.approve).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(approve);
  await screen.findByText(/Job changed/);
  expect(screen.queryByText('Approve this reviewed scope')).toBeNull();
  expect(client.approve).toHaveBeenCalledTimes(1);
  expect(client.approve).toHaveBeenCalledWith(
    job.summary.id,
    expect.objectContaining({
      expected_job_version: 'version',
      engineering_scope: {
        version: 'reviewed-engineering-scope.v1',
        exclusions: [],
        held_checks: [{ check: 'Missing terminals', rationale: 'No reviewed contact assignment.' }],
      },
    }),
    expect.objectContaining({ reviewer_id: 'Fictional operator', decision: 'approved' }),
  );
  expect(onUpdate).not.toHaveBeenCalled();
});
function fixture() {
  // Project-authored statement and hashes, never a real product/source or actor.
  const fact = {
    id: 'invented.fact',
    quantity: 'pv_voc',
    source_id: 'source',
    locator: 'Invented table',
    context_digest: digest,
    original: { value: '20', unit: 'V', presentation: 'source_literal' },
    normalized: { value: 20, unit: 'V' },
    normalization: 'identity',
    basis: 'nominal',
    electrical_domain: 'dc',
    direction: 'output',
    mode: 'pv_reference',
    conditions: [],
    unresolved_conditions: [],
  };
  const draft = {
    product: { model: 'Invented' },
    sources: [
      {
        id: 'source',
        model: 'Invented',
        content_digest: digest,
        url: 'https://example.test/source',
        document_revision: null,
      },
    ],
    holds: ['Source and installation holds retained'],
  };
  const representation = {
    kind: 'source_assertion',
    target: 'engineering_profile.source_specification.facts[invented.fact]',
    declared_consumer: 'sourceDraftPvChecks conditional contract',
    applicability: 'human review required',
    qualification_gaps: [],
    schema_classification: 'existing canonical engineering concept',
  };
  const job = {
    summary: { id: 'synthetic.job' },
    authored_review: {
      editable: true,
      snapshot: 'sha256:snapshot',
      proposal_digest: 'sha256:proposal',
      job_version: 'version',
      automatic_fact_count: 0,
      source_assertion_count: 1,
      role_interpretation_count: 0,
      history: [],
      draft,
      originals: [
        {
          source_id: 'source',
          content_digest: digest,
          media_type: 'text/html',
          capture: 'fictional',
        },
      ],
      facts: [
        {
          fact,
          effective_fact: fact,
          representation,
          review: null,
          automatic_outcome: 'No qualified automatic facts; source retained',
        },
      ],
    },
  } as unknown as OperatorJobDetail;
  const client = {
    authoredFactReview: vi.fn().mockResolvedValue(job),
    get: vi.fn().mockResolvedValue(job),
  } as unknown as OperatorApi;
  return { job, client };
}
it('shows zero automatic and actual authored counts, no automatic approval, then sends only explicit snapshot-bound human intent', async () => {
  const f = fixture(),
    updated = vi.fn();
  render(<AuthoredFactReview {...f} onUpdate={updated} />);
  expect(screen.getByText(/0 automatic observations/)).toHaveTextContent(
    '1 authored source assertions',
  );
  const save = screen.getByRole('button', { name: 'Save selected source decisions' });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Select Open-circuit voltage · Invented table'));
  await screen.findByText(/Invented manual/);
  expect(screen.queryByLabelText('Actual reviewer label')).toBeNull();
  fireEvent.change(screen.getByLabelText('Source-meaning decision'), {
    target: { value: 'accept' },
  });
  fireEvent.change(screen.getByLabelText('Applicability decision'), {
    target: { value: 'conditional' },
  });
  fireEvent.change(screen.getByLabelText('Clarification (optional)'), {
    target: { value: 'Inspected invented source context' },
  });
  fireEvent.click(screen.getByLabelText(/I inspected the selected source meanings/));
  fireEvent.click(save);
  await waitFor(() => expect(f.client.authoredFactReview).toHaveBeenCalledTimes(1));
  expect(vi.mocked(f.client.authoredFactReview).mock.calls[0][1]).toMatchObject({
    expected_job_version: 'version',
    proposal_digest: 'sha256:proposal',
    decisions: [{ fact_id: 'invented.fact', outcome: 'accept' }],
  });
  expect(vi.mocked(f.client.authoredFactReview).mock.calls[0][1]).not.toHaveProperty('actor_label');
  await waitFor(() => expect(updated).toHaveBeenCalledWith(f.job));
});
it('shows a stale save failure, retains non-decisions and requires reloading current evidence', async () => {
  const f = fixture();
  vi.mocked(f.client.authoredFactReview).mockRejectedValue(
    new OperatorApiError(409, 'Changed source review snapshot'),
  );
  render(<AuthoredFactReview {...f} onUpdate={vi.fn()} />);
  fireEvent.click(screen.getByLabelText('Select Open-circuit voltage · Invented table'));
  fireEvent.change(screen.getByLabelText('Clarification (optional)'), {
    target: { value: 'Explicit defer' },
  });
  expect(screen.getByLabelText('Source-meaning decision')).toHaveValue('');
  expect(screen.getByLabelText('Applicability decision')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('Source-meaning decision'), {
    target: { value: 'defer' },
  });
  fireEvent.change(screen.getByLabelText('What is in doubt? (required)'), {
    target: { value: 'condition' },
  });
  fireEvent.change(screen.getByLabelText('Applicability decision'), {
    target: { value: 'ambiguous' },
  });
  fireEvent.click(screen.getByLabelText(/I want to leave the selected/));
  fireEvent.click(screen.getByRole('button', { name: 'Save selected source decisions' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Changed source review snapshot');
  expect(screen.getByRole('button', { name: 'Save selected source decisions' })).toBeDisabled();
  expect(
    screen.getByRole('button', { name: 'Reload current authored review' }),
  ).toBeInTheDocument();
});
it('explicit product grouping excludes material exceptions, roles and prior decisions and never saves by selection', () => {
  const f = fixture();
  const original = f.job.authored_review!.facts[0]!;
  f.job.authored_review!.facts.push({
    ...original,
    fact: { ...original.fact, id: 'held', quantity: 'pv_pmax' },
    effective_fact: {
      ...original.effective_fact,
      id: 'held',
      unresolved_conditions: ['Different source edition'],
    },
  });
  f.job.authored_review!.facts.push({
    ...original,
    fact: { ...original.fact, id: 'role', quantity: 'function' },
    effective_fact: { ...original.effective_fact, id: 'role' },
    representation: { ...original.representation, kind: 'role_interpretation' },
  });
  render(<AuthoredFactReview {...f} onUpdate={vi.fn()} />);
  fireEvent.click(
    screen.getByRole('button', { name: 'Select prepared non-exception source facts (1)' }),
  );
  expect(screen.getByLabelText('Select Open-circuit voltage · Invented table')).toBeChecked();
  expect(screen.getByLabelText('Select Maximum power · Invented table')).not.toBeChecked();
  expect(screen.getByLabelText('Select function · Invented table')).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Save selected source decisions' })).toBeDisabled();
  expect(f.client.authoredFactReview).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Clear source-fact selection' }));
  expect(screen.getByLabelText('Select Open-circuit voltage · Invented table')).not.toBeChecked();
});

it('narrows a fictional assertion without retyping a literal and forces a fresh acknowledgement on change', async () => {
  const f = fixture();
  render(<AuthoredFactReview {...f} onUpdate={vi.fn()} />);
  fireEvent.click(screen.getByLabelText('Select Open-circuit voltage · Invented table'));
  await screen.findByText(/Invented manual/);
  const set = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  set('Source-meaning decision', 'correct');
  set('Applicability decision', 'conditional');
  set('Clarification (optional)', 'Further conditions needed');
  const confirm = screen.getByLabelText(/I inspected/);
  fireEvent.click(confirm);
  set('Add an unresolved condition to this meaning', 'Confirm module temperature');
  expect(confirm).not.toBeChecked();
  fireEvent.click(confirm);
  fireEvent.click(screen.getByRole('button', { name: 'Save selected source decisions' }));
  await waitFor(() => expect(f.client.authoredFactReview).toHaveBeenCalledTimes(1));
  expect(vi.mocked(f.client.authoredFactReview).mock.calls[0][1]).toMatchObject({
    decisions: [
      {
        corrected_fact: {
          ...f.job.authored_review!.facts[0].fact,
          unresolved_conditions: ['Confirm module temperature'],
        },
      },
    ],
  });
});

it('checks the original, previews a correction in ordinary fields, and never treats a blank note as approval', async () => {
  const f = fixture();
  f.job.authored_review!.facts[0].fact.normalized.value = 30;
  f.job.authored_review!.facts[0].fact.original.value = '30';
  render(<AuthoredFactReview {...f} onUpdate={vi.fn()} />);
  const text = await screen.findByText(/Invented manual/);
  expect(text.parentElement).toHaveTextContent(/Other variant.*20 V.*30 V.*printed test point/);
  expect(screen.queryByText(/Never activate/)).toBeNull();
  expect(screen.queryByText(/JSON|Export saved/)).toBeNull();
  fireEvent.click(screen.getByLabelText('Select Open-circuit voltage · Invented table'));
  const set = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  set('Source-meaning decision', 'correct');
  set('Applicability decision', 'exact_model');
  set('Corrected value', '20');
  expect(screen.getByText('After correction')).toBeVisible();
  expect(screen.getByText(/next review/)).toBeVisible();
  const save = screen.getByRole('button', { name: 'Save selected source decisions' });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/I inspected/));
  fireEvent.click(save);
  await waitFor(() => expect(f.client.authoredFactReview).toHaveBeenCalledTimes(1));
  expect(vi.mocked(f.client.authoredFactReview).mock.calls[0][1]).toMatchObject({
    decisions: [
      {
        outcome: 'correct',
        rationale: '',
        corrected_fact: {
          locator: 'Invented table',
          context_digest: digest,
          normalized: { value: 20, unit: 'V' },
        },
      },
    ],
  });
  expect(f.job.authored_review!.facts[0].fact.normalized.value).toBe(30);
});
it('withholds decisions on substituted bytes then reopens the exact original without losing edits', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response('other model'));
  const f = fixture();
  render(<AuthoredFactReview {...f} onUpdate={vi.fn()} />);
  await screen.findByText(/retained original is missing/);
  fireEvent.click(screen.getByLabelText('Select Open-circuit voltage · Invented table'));
  const set = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  set('Source-meaning decision', 'reject');
  set('What is in doubt? (required)', 'measurement');
  set('Applicability decision', 'not_applicable');
  fireEvent.click(screen.getByLabelText(/I inspected/));
  const save = screen.getByRole('button', { name: 'Save selected source decisions' });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByText('Open original again'));
  await screen.findByText(/Invented manual/);
  expect(screen.getByLabelText('Applicability decision')).toHaveValue('not_applicable');
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/I inspected/));
  fireEvent.click(save);
  await waitFor(() => expect(f.client.authoredFactReview).toHaveBeenCalledTimes(1));
  expect(vi.mocked(f.client.authoredFactReview).mock.calls[0][1]).toMatchObject({
    decisions: [{ outcome: 'reject', rationale: '', fact_id: 'invented.fact' }],
  });
});
it('keeps rated and regulated charge separate with explicit, reversible gap acknowledgments', async () => {
  const { job } = fixture();
  const view = {
    assignment: { reviewer_id: 'Fictional', id: 'approval.review' },
    target: 'fixture.yaml',
    checks: ['battery charging current', 'max_input_voc'],
    rows: [],
    fields: [],
    pending: [],
    issues: [],
    category: 'other',
    role: 'solar_charge_controller',
  };
  const client = {
    preview: vi
      .fn()
      .mockResolvedValueOnce(view)
      .mockResolvedValueOnce({
        ...view,
        checks: [],
        digest: 'preview',
        proposal: { id: 'fixture' },
      }),
    approve: vi.fn(),
  };
  render(<ReviewedScope job={job} client={client} onUpdate={vi.fn()} />);
  fireEvent.click(screen.getByText('Preview reviewed product'));
  const hold = await screen.findByText('Preview with stated holds');
  const current = screen.getByLabelText(/Keep unresolved as explained · battery/);
  expect(screen.getByText(/rated current checks the published nameplate/)).toBeVisible();
  expect(current).not.toBeChecked();
  fireEvent.click(current);
  expect(hold).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/Keep unresolved as explained · max/));
  expect(hold).toBeEnabled();
  fireEvent.click(current);
  expect(hold).toBeDisabled();
  fireEvent.click(current);
  fireEvent.click(hold);
  expect(await screen.findByText('Approve this reviewed scope')).toBeDisabled();
  expect(client.preview.mock.calls[1]![1].engineering_scope.held_checks[0].rationale).toContain(
    'regulated delivery',
  );
  expect(client.approve).not.toHaveBeenCalled();
});
