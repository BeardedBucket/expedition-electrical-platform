import '@testing-library/jest-dom/vitest';
import { createHash, webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VisualCase, VisualPage } from '@expedition/ingestion';
import { visualApi } from './api.js';
import { VisualEvidence } from './VisualEvidence.js';
import { AuthoredOriginal } from './AuthoredOriginal.js';
import type { OperatorJobDetail } from './api.js';

const capture = 'sha256:' + 'a'.repeat(64);
const digest = 'sha256:' + 'b'.repeat(64);
const stamp = 'sha256:' + 'c'.repeat(64);
// JSDOM does not decode images. Simulate the final load event on a bound
// page. The ordinary lifecycle test separately renders the actual PDF pixels.
const image = Buffer.from('simulated complete fictional page');
const page: VisualPage = {
  capture,
  content: digest,
  stamp,
  page: 1,
  pages: 1,
  rotation: 0,
  width: 100,
  height: 100,
  image: 'data:image/png;base64,' + image.toString('base64'),
  render: createHash('sha256').update(image).digest('hex'),
};
const item: VisualCase = {
  capture,
  digest,
  id: 'fixture',
  model: 'Unit 9',
  edition: 'Test release',
  pages: 1,
  history: [],
  finding: {
    subject: 'Unit 9',
    concept: 'charge_power_limit',
    literal: '900',
    unit: 'W',
    conditions: ['nominal battery 48 V'],
    kind: 'assertion',
    citations: [{ location: 'page:1', quote: 'Invented table' }],
    visual: {
      medium: 'table',
      nature: 'rating',
      basis: 'rated',
      mode: 'charging',
      direction: 'output',
      domain: 'dc',
      measurement: 'battery output',
      uncertainty: '',
      regions: [
        { capture, page: 1, box: [0.2, 0.1, 0.6, 0.1], role: 'value', figure: 'Table' },
        { capture, page: 1, box: [0.2, 0, 0.6, 0.1], role: 'variant', figure: 'Column' },
        { capture, page: 1, box: [0.2, 0.2, 0.6, 0.1], role: 'condition', figure: 'Qualification' },
      ],
    },
  },
};
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  vi.spyOn(visualApi, 'page').mockResolvedValue(page);
  vi.spyOn(visualApi, 'decide').mockRejectedValue(new Error('Connection interrupted'));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const decision = (value: string) =>
  fireEvent.change(screen.getByLabelText('Source decision'), { target: { value } });
const save = () => screen.getByRole('button', { name: 'Record source decision' });
async function open() {
  const img = await screen.findByRole('img');
  Object.defineProperties(img, { naturalWidth: { value: 100 }, naturalHeight: { value: 100 } });
  fireEvent.load(img);
}
it('keeps an authored reading unavailable when only a different page opens, then restores the exact visual region', async () => {
  const view = {
    draft: {
      product: { model: 'Unit 9' },
      sources: [{ id: 'manual', model: 'Unit 9', content_digest: digest }],
    },
    originals: [
      { source_id: 'manual', capture, content_digest: digest, media_type: 'application/pdf' },
    ],
    facts: [
      {
        fact: {
          id: 'reading',
          source_id: 'manual',
          context_digest: digest,
          locator: 'visual.v1/' + capture + '/page/2/region/0.1,0.2,0.5,0.4/event/' + stamp,
        },
      },
    ],
  } as unknown as NonNullable<OperatorJobDetail['authored_review']>;
  vi.mocked(visualApi.page)
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockResolvedValueOnce({ ...page, pages: 2 })
    .mockResolvedValueOnce({ ...page, page: 2, pages: 2 });
  const read = vi.fn();
  const { container } = render(
    <AuthoredOriginal view={view} row={view.facts[0]} job="test" onRead={read} />,
  );
  fireEvent.click(await screen.findByText('Open first page'));
  await open();
  expect(read).not.toHaveBeenCalledWith('reading', true);
  expect(container.querySelector('.visual-box')).toBeNull();
  fireEvent.click(screen.getByText('Cited page 2'));
  await open();
  expect(read).toHaveBeenLastCalledWith('reading', true);
  expect(container.querySelector('.visual-box')).toHaveStyle({
    left: '10%',
    top: '20%',
    width: '50%',
    height: '40%',
  });
});
it('blocks stale or substituted publication pages, recovers, previews the correction and never repeats an uncertain write', async () => {
  vi.mocked(visualApi.page)
    .mockResolvedValueOnce({ ...page, content: 'sha256:' + 'd'.repeat(64) })
    .mockResolvedValueOnce({ ...page, image: page.image + 'AB' });
  render(<VisualEvidence job="test" version="1" items={[item]} onSaved={vi.fn()} />);
  decision('correct');
  fireEvent.change(screen.getByLabelText('Value'), { target: { value: '960' } });
  expect(await screen.findByRole('alert')).toHaveTextContent(/missing or does not match/);
  expect(save()).toBeDisabled();
  fireEvent.click(screen.getByText('Open original again'));
  await waitFor(() => expect(visualApi.page).toHaveBeenCalledTimes(2));
  fireEvent.click(await screen.findByText('Open original again'));
  await open();
  expect(screen.getByText('960 W')).toBeVisible();
  expect(screen.getByText('nominal battery 48 V', { selector: 'p' })).toBeVisible();
  expect(screen.getByText(/unchanged/)).toBeVisible();
  fireEvent.click(screen.getByLabelText(/I inspected/));
  fireEvent.click(save());
  await screen.findByText(/Connection interrupted/);
  expect(save()).toBeDisabled();
  expect(visualApi.decide).toHaveBeenCalledTimes(1);
  expect(visualApi.decide).toHaveBeenCalledWith(
    'test',
    expect.objectContaining({
      action: 'correct',
      inspected: [stamp],
      rationale: '',
      correction: { literal: '960', unit: 'W', conditions: ['nominal battery 48 V'] },
    }),
  );
});
it('distinguishes a disputed interpretation from an uncertain reading and requires the original before rejection', async () => {
  vi.mocked(visualApi.page).mockRejectedValueOnce(new Error('Unavailable'));
  render(<VisualEvidence job="test" version="1" items={[item]} onSaved={vi.fn()} />);
  await screen.findByRole('alert');
  decision('reject');
  expect(save()).toBeDisabled();
  decision('hold');
  expect(save()).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/What is in doubt/), { target: { value: 'unavailable' } });
  expect(save()).toBeEnabled();
  fireEvent.click(save());
  await waitFor(() =>
    expect(visualApi.decide).toHaveBeenCalledWith(
      'test',
      expect.objectContaining({ action: 'hold', rationale: '', issue: 'unavailable' }),
    ),
  );
  expect(vi.mocked(visualApi.decide).mock.calls[0][1]).not.toHaveProperty('correction');
});
it('previews shared consequences and clears independent exceptions on a change to a local dispute', async () => {
  render(
    <VisualEvidence
      job="test"
      version="1"
      items={[
        {
          ...item,
          relatedByIssue: { column: ['automatic'] },
          relatedRatings: [
            {
              id: 'automatic',
              quantity: 'rated_charge_current',
              literal: '28 A',
              locator: '/pdf/page/1/text/22',
            },
          ],
        },
      ]}
      onSaved={vi.fn()}
    />,
  );
  await open();
  decision('hold');
  const reason = screen.getByLabelText(/What is in doubt/);
  fireEvent.change(reason, { target: { value: 'column' } });
  expect(screen.getByText(/28 A/)).toBeVisible();
  fireEvent.click(screen.getByText(/28 A/));
  fireEvent.change(screen.getByLabelText(/Independent passage/), {
    target: { value: 'Additional label on page 2' },
  });
  expect(visualApi.decide).not.toHaveBeenCalled();
  fireEvent.change(reason, { target: { value: 'measurement' } });
  expect(screen.queryByText(/28 A/)).toBeNull();
  fireEvent.click(save());
  await waitFor(() =>
    expect(visualApi.decide).toHaveBeenCalledWith(
      'test',
      expect.objectContaining({ action: 'hold', issue: 'measurement', independent: {} }),
    ),
  );
});

it('shows a held dependency before the first decision without preselecting or submitting it', async () => {
  const reason = 'Inspect the directed restriction on page 4 of the same publication.';
  const original = structuredClone(item);
  original.screening = {
    version: 'rendered.v2',
    state: 'unresolved',
    reason,
    binding: digest,
    observations: [],
  };
  render(<VisualEvidence job="test" version="1" items={[original]} onSaved={vi.fn()} />);
  await open();
  expect(screen.getByText(reason, { exact: false })).toBeVisible();
  expect(screen.getByLabelText('Source decision')).toHaveValue('');
  expect(save()).toBeDisabled();
  expect(visualApi.decide).not.toHaveBeenCalled();
});
