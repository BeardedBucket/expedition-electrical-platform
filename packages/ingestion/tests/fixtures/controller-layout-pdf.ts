import { createHash } from 'node:crypto';
import type { CapturedSource } from '../../src/capture-types.js';

/** Fictional single-page publication. Each variant has its own printed
 * currents and a pair of labelled system-voltage alternatives. */
export function controllerLayoutPdf(
  change?:
    | 'charger-sides'
    | 'starter-list'
    | 'equal-outputs'
    | 'missing-pv'
    | 'sibling-figure'
    | 'missing-load'
    | 'duplicate-model'
    | 'wrong-units'
    | 'foreign-publisher'
    | 'reversed',
  labels: {
    heading?: string;
    pv?: string;
    battery?: string;
    load?: string;
    extra?: string;
    footer?: string[];
    additionalPages?: string[];
    chargePower12?: number;
    display?: '' | 'clip' | 'hide' | 'q 1 g 275 516 50 17 re f Q';
    chargeCurrent?: number;
    repeatedChargePower12?: number;
    raster?: { stream: string; rotate: number }[];
    withoutImprint?: boolean;
    publication?: { issuer: string; host: string; models: [string, string] };
  } = {},
): CapturedSource {
  const text = (x: number, y: number, value: string) =>
    'BT /F1 10 Tf 1 0 0 1 ' + x + ' ' + y + ' Tm (' + value + ') Tj ET\n';
  const stream = [
    text(40, 770, labels.heading ?? 'MPPT Solar Charge Controller'),
    change === 'sibling-figure' ? text(40, 758, 'Only for CONT-413') : '',
    change === 'missing-pv' ? '' : text(40, 748, labels.pv ?? 'PV Terminals'),
    text(40, 730, labels.battery ?? 'Battery terminals'),
    change === 'missing-load' ? '' : text(40, 712, labels.load ?? 'Load terminals'),
    labels.extra ? text(40, 700, labels.extra) : '',
    '0.9 g\n40 665 190 30 re f\n230 665 140 30 re f\n370 665 140 30 re f\n',
    '40 635 470 25 re f\n40 450 470 25 re f\n0 g\n',
    text(50, 675, 'Parameter'),
    text(50, 645, 'Electrical Parameters'),
    text(50, 612, 'System voltage'),
    text(50, 580, 'Rated charging current'),
    text(50, 550, 'Rated discharge current'),
    text(50, 520, 'PV rated charge'),
    text(50, 505, 'power'),
    text(50, 483, 'Other characteristics'),
    text(50, 460, 'Mechanical Parameters'),
  ];
  const columns = [
    change === 'equal-outputs'
      ? ['CONT-412', '30A', '30A', (labels.chargePower12 ?? 390) + 'W/12V', '780W/24V']
      : [
          'CONT-412',
          change === 'wrong-units' ? '25Ah' : (labels.chargeCurrent ?? 25) + 'A',
          '16A',
          '320W/12V',
          '640W/24V',
        ],
    [change === 'duplicate-model' ? 'CONT-412' : 'CONT-413', '35A', '20A', '460W/12V', '920W/24V'],
  ];
  if (change === 'reversed') columns.reverse();
  columns.forEach((column, index) => {
    // Courier advances 0.6 em per glyph at the printed 10 pt size.
    const center = (y: number, literal: string) =>
      text(300 + 140 * index - 3 * literal.length, y, literal);
    [675, 580, 550, 520, 505].forEach((y, row) => stream.push(center(y, column[row]!)));
  });
  // The synthetic dispute concerns ride-through only. Neither conflicting
  // timing can authorize a higher steady current or an overload duration.
  if (change === 'equal-outputs') {
    stream.push(
      text(40, 405, 'CONT-412 load overload at 125%: disconnect after 60 s.'),
      text(40, 385, 'CONT-412 load overload at 125%: disconnect after 10 s.'),
    );
  }
  if (change === 'charger-sides' || change === 'starter-list') {
    // A different function and layout. A shared output row belongs to both
    // parts. Only the selected input column can supply its own voltage.
    const grid = [670, 640, 610].flatMap((y, i) =>
      (i === 2
        ? [
            [40, 190],
            [230, 280],
          ]
        : [
            [40, 190],
            [230, 140],
            [370, 140],
          ]
      ).map(([x, w]) => x + ' ' + y + ' ' + w + ' 30 re S\n'),
    );
    stream.splice(
      0,
      stream.length,
      text(40, 770, 'DC-DC Battery Charger'),
      text(40, 750, '12A DC-DC Battery Charger \\(DD-130\\)'),
      text(40, 730, '16A DC-DC Battery Charger \\(DD-170\\)'),
      ...grid,
      text(50, 680, 'Parameter Name'),
      text(260, 680, 'DD-130'),
      text(410, 680, 'DD-170'),
      text(50, 650, 'DC input voltage range'),
      text(260, 650, '10V-15V'),
      text(410, 650, '20V-30V'),
      text(50, 620, 'Output voltage range'),
      text(345, 620, '11V-16V'),
      text(40, 580, 'Input side'),
      text(40, 560, 'Positive input terminal'),
      text(40, 540, 'Negative input terminal'),
      text(40, 520, 'Output side'),
      text(40, 500, 'Positive output terminal'),
      text(40, 480, 'Negative output terminal'),
      ...(change === 'starter-list'
        ? [
            text(40, 430, 'Supported Battery Type'),
            text(40, 410, 'Starter battery: AGM'),
            text(40, 390, 'Auxiliary battery: Gel'),
            text(40, 370, 'MK-13 Rev 2'),
          ]
        : []),
    );
  }
  if (labels.display === 'clip' || labels.display === 'hide') {
    const n = stream.findIndex((x) => x.includes('(390W/12V)'));
    stream[n] =
      'q ' + (labels.display === 'clip' ? '295 516 35 17 re W n ' : '3 Tr ') + stream[n] + ' Q\n';
  } else if (labels.display) stream.push(labels.display + '\n');
  const table = stream.join('');
  if (!labels.withoutImprint)
    stream.push(
      text(
        40,
        92,
        change === 'foreign-publisher' ? 'Another Company, Inc.' : 'Project Fixture, Inc.',
      ),
      text(40, 76, '1 Fictional Way'),
      text(40, 60, 'p 234.555.0101'),
      text(40, 44, 'projectfixture.test'),
    );
  labels.footer?.forEach((part, i) => stream.push(text(40 + i * 70, 24, part)));
  const pub = labels.publication;
  const content = pub
    ? stream
        .join('')
        .replaceAll('Project Fixture, Inc.', pub.issuer)
        .replaceAll('projectfixture.test', pub.host)
        .replaceAll('CONT-412', pub.models[0])
        .replaceAll('CONT-413', pub.models[1])
    : stream.join('');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '<< /Length ' + content.length + ' >>\nstream\n' + content + 'endstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>',
  ];
  const pages = labels.additionalPages?.map((passage) => text(40, 700, passage)) ?? [];
  if (labels.repeatedChargePower12 !== undefined) {
    // A conflicting schedule must remain a real table on a separately
    // located page. Do not rely on a prose annotation or a synthetic claim.
    const row = (labels.chargePower12 ?? 390) + 'W/12V';
    if (pub || !table.includes(row)) throw Error('Expected a charge table');
    pages.push(table.replace(row, labels.repeatedChargePower12 + 'W/12V'));
  }
  for (const [i, data] of pages.entries()) {
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ' +
        (7 + i * 2) +
        ' 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      '<< /Length ' + data.length + ' >>\nstream\n' + data + 'endstream',
    );
  }
  if (pages.length)
    objects[1] =
      '<< /Type /Pages /Kids [3 0 R ' +
      pages.map((_, i) => 6 + i * 2 + ' 0 R').join(' ') +
      '] /Count ' +
      (pages.length + 1) +
      ' >>';
  if (labels.raster) {
    if (pages.length) throw Error('Mixed fixture page sequences');
    const children = ['3 0 R'];
    for (const { stream: data, rotate } of labels.raster) {
      const index = objects.length + 1;
      children.push(index + ' 0 R');
      objects.push(
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 600] /Rotate ' +
          rotate +
          ' /Contents ' +
          (index + 1) +
          ' 0 R /Resources << >> >>',
        '<< /Length ' + data.length + ' >>\nstream\n' + data + 'endstream',
      );
    }
    objects[1] =
      '<< /Type /Pages /Kids [' + children.join(' ') + '] /Count ' + children.length + ' >>';
  }
  let pdf = '%PDF-1.4\n';
  const offsets = ['0000000000 65535 f \n'];
  objects.forEach((object, index) => {
    offsets.push(String(pdf.length).padStart(10, '0') + ' 00000 n \n');
    pdf += index + 1 + ' 0 obj\n' + object + '\nendobj\n';
  });
  const xref = pdf.length;
  pdf +=
    'xref\n0 ' +
    offsets.length +
    '\n' +
    offsets.join('') +
    'trailer\n<< /Size ' +
    offsets.length +
    ' /Root 1 0 R >>\nstartxref\n' +
    xref +
    '\n%%EOF\n';
  const bytes = new TextEncoder().encode(pdf);
  return {
    requested_uri: 'https://' + (pub?.host ?? 'projectfixture.test') + '/controller.pdf',
    final_uri: 'https://' + (pub?.host ?? 'projectfixture.test') + '/controller.pdf',
    media_type: 'application/pdf',
    response_status: 200,
    retrieved_at: '2026-10-11T00:00:00.000Z',
    body: { bytes },
    content_hash: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
  };
}
