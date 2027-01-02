import { createHash } from 'node:crypto';
import type { CapturedSource } from '@expedition/ingestion';
import { controllerLayoutPdf } from '../../../packages/ingestion/tests/fixtures/controller-layout-pdf.js';

export type Competition = 'current' | 'power' | 'repeated' | 'late';

// Only bytes vary. No precomputed rating, mapping, interpretation or
// preferred document is supplied to the production acquisition pipeline.
export function controllerPublications(which: Competition, revealed: boolean | 'class' = false) {
  const home = 'https://projectfixture.test/';
  const primary = controllerLayoutPdf(
    'equal-outputs',
    which === 'repeated' ? { repeatedChargePower12: 290 } : {},
  );
  function html(page: string, body: string): CapturedSource {
    const url = new URL(page, home).href;
    const org = JSON.stringify({
      '@type': 'Organization',
      name: 'Project Fixture, Inc.',
      url: home,
    });
    const text =
      '<html><body><h1>CONT-412</h1>' +
      body +
      '<script type="application/ld+json">' +
      org +
      '</script></body></html>';
    const bytes = new TextEncoder().encode(text);
    return {
      ...primary,
      requested_uri: url,
      final_uri: url,
      media_type: 'text/html',
      body: { bytes, text },
      content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
    };
  }
  if (which === 'repeated') return [primary];
  const pages = [primary];
  let links = '<a href="' + primary.requested_uri + '">Datasheet</a>';
  if (which !== 'late' || revealed) {
    const manual =
      which === 'power'
        ? {
            ...controllerLayoutPdf('equal-outputs', { chargePower12: 290 }),
            requested_uri: home + 'manual.pdf',
            final_uri: home + 'manual.pdf',
          }
        : html(
            'manual.html',
            '<h2>Battery terminals</h2><p>CONT-412 rated DC charge output current: 20 A' +
              (revealed === 'class' ? '; nominal battery 12 V' : '') +
              '</p>',
          );
    links += '<a href="' + manual.requested_uri + '">Operating manual</a>';
    pages.push(manual);
  }
  return [html('product', links), ...pages];
}
