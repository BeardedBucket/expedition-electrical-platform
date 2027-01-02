import { createHash } from 'node:crypto';
import type { CapturedSource } from '../../src/capture-types.js';

/** Project-authored open/painted technical tables; no third-party PDF material. */
export function layoutPdfSource(
  options: {
    testedCapacity?:
      'complete' | 'wrong_capacity' | 'missing_cutoff' | 'missing_note' | 'foreign_site';
    method?: 'aligned' | 'painted' | 'ruled';
    paintedShared?: boolean;
    blackBackground?: boolean;
    sibling?: boolean;
    familyRules?: boolean;
    duplicate?: boolean;
    missingIdentity?: boolean;
    crossing?: boolean;
    displaced?: boolean;
    note?: 'unknown' | 'general';
    fragments?: boolean;
    quantities?: boolean;
    dimensions?: 'explicit' | 'incomplete';
    wrapped?: boolean;
    secondPage?: boolean;
    segmentedSummary?: boolean;
    derating?: 'matched' | 'different-endpoint';
    pvReference?: 'matched' | 'separate-block';
    pvPowerCoefficient?: boolean;
    publisherFooter?: 'matching' | 'foreign_contact' | 'competing';
    /** Independent edition and issuer statements for publication review. */
    publicationLines?: readonly string[];
    corporateFooter?: 'matching' | 'no_phone' | 'foreign_site' | 'competing';
    copyrightFooter?: 'matching' | 'foreign_site' | 'competing';
    loadTitle?: string;
    horizontalSchedule?: 'matching' | 'wrong_model' | 'withdrawn';
    ratingMatrix?: 'complete' | 'unknown_note' | 'wrong_heading' | 'partial_row' | 'wrong_model';
    orderedCurrent?: 'matching' | 'wrong_model' | 'wrong_count' | 'other_schedule';
    splitMatrix?: 'complete' | 'other_cover' | 'withdraw_current' | 'shutdown';
    sharedController?: 'center' | 'split' | 'adjacent' | 'conflicting' | 'missing-note';
  } = {},
): CapturedSource {
  const text = (x: number, y: number, s: string, size = 8) =>
    `BT /F1 ${size} Tf 1 0 0 1 ${x} ${y} Tm (${s
      .replace(/[\\()]/g, '\\$&')
      .replaceAll('²', '\\262')
      .replaceAll('±', '\\261')
      .replaceAll('°', '\\260')}) Tj ET\n`;
  let stream = '0.5 w\n';
  const method = options.method ?? 'aligned';
  if (method === 'painted' && options.paintedShared) {
    stream += '40 700 190 25 re f\n240.5 700 149.5 25 re f\n400 700 140 25 re f\n';
    stream +=
      text(250, 710, options.missingIdentity ? 'EX-42 ORDER-43' : 'EX-42 ORDER-42 ORDER-43') +
      text(410, 710, 'EX-99 ORDER-99');
    for (const y of [670, 640, 610]) stream += `40 ${y} 190 25 re f\n240 ${y} 300 25 re f\n`;
    // A different table starts after the spanning heading.
    stream += '40 580 500 25 re f\n40 550 190 25 re f\n240 550 300 25 re f\n';
    stream +=
      text(50, 590, 'Accessories') + text(50, 560, 'Accessory voltage') + text(250, 560, '12 VDC');
  } else if (method === 'painted') {
    for (const y of [700, 670, 640, 610])
      for (const [x, w] of [
        [40, 190],
        [240, 150],
      ])
        stream += `${x} ${y} ${w} 25 re f\n`;
    stream += text(50, 710, 'Device') + text(250, 710, options.missingIdentity ? 'Other' : 'EX-42');
  } else if (method === 'ruled') {
    stream += text(40, 755, options.missingIdentity ? 'Other' : 'EX-42', 16);
    for (const y of [700, 670, 640, 610]) stream += `40 ${y} m 540 ${y} l S\n`;
  } else {
    if (options.segmentedSummary) {
      stream += text(40, 755, 'SPECIFICATION SUMMARY', 16);
      for (const y of [732, 700, 670, 640, 610]) {
        for (const [start, end] of [
          [38, 230],
          [235, 380],
          [385, 545],
        ]) {
          stream += `${start} ${y} m ${end} ${y} l S\n`;
        }
      }
    }
    if (options.familyRules)
      for (const y of [700, 670, 640, 610]) stream += `40 ${y} m 540 ${y} l S\n`;
    stream +=
      (options.segmentedSummary ? '' : text(40, 710, 'Model')) +
      text(240, 710, options.missingIdentity ? 'Other' : 'EX-42', options.familyRules ? 16 : 8) +
      text(
        options.familyRules ? 335 : 400,
        710,
        options.duplicate ? 'EX-42' : 'EX-99',
        options.familyRules ? 16 : 8,
      );
  }
  if (options.pvReference) stream += text(40, 750, 'ELECTRICAL CHARACTERISTICS', 16);
  const rows = options.derating
    ? [
        [0, 'DC VOLTAGE', '12 VDC', '24 VDC'],
        [1, 'VOLTAGE RANGE Note.4', '16.8 ~ 33.6Vdc', '32 ~ 60Vdc'],
        [2, 'RATED POWER', '120W', '240W'],
      ]
    : options.pvReference
      ? [
          [0, 'Voltage Open Circuit Voc(V)', '24.34V', '32V'],
          [1, 'Temperature Coefficient Of Voc', '-0.36%/K', '-0.5%/K'],
          [2, 'Power Output(W)', '200W', '240W'],
          [3, 'Short Circuit Current Isc(A)', '11.2A', '15A'],
          ...(options.pvPowerCoefficient
            ? [[4, 'Temperature Coefficient Of Power', '-0.38%/K', '-0.49%/K']]
            : []),
        ]
      : options.quantities
        ? [
            [0, 'INPUT BATTERY VOLTAGE RANGE', '9.1 - 17 VDC', '18.1 - 34 VDC'],
            [1, 'INVERTER EFFICIENCY (PEAK)', '90%', '91%'],
            [2, 'CONTINUOUS POWER OUTPUT AT 25 C', '2200 VA', '4000 VA'],
          ]
        : [
            [0, 'DC output voltage', options.sibling ? '48 VDC' : '24 VDC', '12 VDC'],
            [1, 'Continuous DC power', '400 W', '900 W'],
            [2, 'Weight', '2 kg', '5 kg'],
          ];
  for (const [n, label, value, other] of rows as [number, string, string, string][]) {
    const y = 680 - n * 30;
    if (options.segmentedSummary && n === 0)
      stream += text(50, y + 9, 'DC output') + text(60, y - 4, 'voltage');
    else if (options.wrapped && n === 0)
      stream += text(50, y + 5, 'DC output') + text(50, y - 5, 'voltage');
    else if (options.fragments && n === 0)
      stream += text(50, y, 'DC output') + text(95, y, 'voltage');
    else if (options.dimensions && n === 2) stream += text(50, y, 'DIMENSION');
    else if (options.paintedShared && n === 2) stream += text(50, y, 'Supply voltage');
    else stream += text(50, y, label);
    stream += text(
      options.crossing ? 100 : method === 'aligned' ? 240 : 250,
      options.segmentedSummary ? y + 3 : options.displaced && n === 0 ? y - 15 : y,
      options.dimensions && n === 2
        ? `32*125.2*102mm (${options.dimensions === 'explicit' ? 'W*H*D' : 'W*H'})`
        : options.paintedShared && n === 2
          ? '8 to 70 VDC'
          : value,
    );
    if (method === 'aligned')
      stream += text(options.familyRules ? 335 : 400, options.segmentedSummary ? y - 5 : y, other);
  }
  if (options.note)
    stream += text(
      40,
      590,
      options.note === 'general'
        ? 'Note: All ratings are specified at ambient temperature 25 C.'
        : 'Note: ratings depend on ambient temperature.',
    );
  if (options.pvReference) {
    stream += text(
      options.pvReference === 'matched' ? 40 : 285,
      680 - rows.length * 30,
      'STC: 1000W/m² Irradiance, 25°C module temperature, AM1.5g spectrum',
      10,
    );
  }
  if (options.derating)
    stream += text(
      40,
      590,
      '4. Derating may be needed under low input voltage. Please check the derating curve for more details.',
    );
  if (options.ratingMatrix) {
    const cells = (y: number, label: string, a: string, b: string, c: string) =>
      text(90, y, label) + text(299, y, a) + text(394, y, b) + text(489, y, c);
    stream =
      text(
        80,
        748,
        options.ratingMatrix === 'wrong_heading' ? 'DC-DC Converter' : 'DC-AC Inverter',
        12,
      ) +
      cells(
        715,
        'MODEL NO.',
        'EX-21',
        options.ratingMatrix === 'wrong_model' ? 'EX-43' : 'EX-42',
        'EX-63',
      ) +
      text(36, 646, 'OUTPUT') +
      text(90, 690, 'OUTPUT VOLTAGE') +
      text(381, 690, '138 VAC ± 2%') +
      text(90, 665, 'MAXIMUM OUTPUT CURRENT') +
      text(399, 665, '8.4 A') +
      text(90, 640, 'OUTPUT FREQUENCY') +
      text(388, 640, '55 Hz ± 1%') +
      text(90, 615, 'CONTINUOUS OUTPUT POWER (At Power Factor = 1)') +
      text(387, 615, '920 Watts') +
      text(36, 509, 'INPUT') +
      cells(567, 'NOMINAL DC INPUT VOLTAGE', '18 V', '27 V', '54 V') +
      cells(542, 'DC INPUT VOLTAGE RANGE', '16 - 20 VDC', '23 - 31 VDC', '44 - 59 VDC') +
      cells(
        517,
        'MAXIMUM INPUT CURRENT',
        '83 A',
        '51 A',
        options.ratingMatrix === 'partial_row' ? '' : '32 A',
      ) +
      cells(492, 'DC INPUT CURRENT AT NO LOAD', '<0.7 A', '<0.5 A', '<0.2 A') +
      text(30, 440, 'NOTES:') +
      text(68, 440, '1. All power ratings are specified for resistive load at power factor = 1.') +
      text(
        68,
        420,
        '2. All specifications given above are at ambient temperature of 30 °C / 86 °F.',
      ) +
      text(
        68,
        400,
        options.ratingMatrix === 'unknown_note'
          ? '3. Values apply with an optional external fan.'
          : '3. Specifications are subject to change without notice.',
      );
  }
  if (options.publisherFooter) {
    stream +=
      text(40, 70, 'EXAMPLE reserves the right to revise this document.') +
      text(40, 60, 'www.example.test') +
      text(
        40,
        50,
        options.publisherFooter === 'foreign_contact' ? 'office@other.test' : 'office@example.test',
      );
    if (options.publisherFooter === 'competing')
      stream += text(40, 40, 'OTHER reserves the right to revise this document.');
  }
  if (options.corporateFooter) {
    stream += text(40, 79, 'Example Devices, Inc.') + text(40, 70, '1 Technical Lane');
    if (options.corporateFooter !== 'no_phone') stream += text(40, 62, 'p 234.555.0101');
    stream += text(
      40,
      50,
      options.corporateFooter === 'foreign_site' ? 'another.test' : 'exampledevices.test',
    );
    if (options.corporateFooter === 'competing') stream += text(40, 40, 'Other Devices, Inc.');
  }
  if (options.copyrightFooter) {
    stream += text(40, 154, 'See our website. Copyright 2026. Example-');
    stream += text(40, 145, 'Devices, Inc. All rights reserved.');
    stream += text(
      40,
      134,
      options.copyrightFooter === 'foreign_site' ? 'www.another.test' : 'www.example.test',
    );
    if (options.copyrightFooter === 'competing') {
      stream += text(40, 122, 'See our website. Copyright 2026. Other');
      stream += text(40, 113, 'Devices, Inc. All rights reserved.');
    }
  }
  if (options.horizontalSchedule) {
    if (options.loadTitle)
      stream += text(40, 165, 'MODEL ' + options.loadTitle) + text(40, 145, 'WALL FAN');
    stream += text(40, 92, 'MODEL') + text(80, 92, 'VOLTS') + text(119, 92, 'AMPS');
    stream += text(265, 92, 'An unrelated paragraph on the same baseline.');
    if (options.horizontalSchedule !== 'withdrawn') {
      stream += text(43, 79, options.horizontalSchedule === 'wrong_model' ? 'EX-99' : 'EX-42');
      stream += text(85, 79, '120') + text(123, 79, '0.9');
    }
  }
  if (options.orderedCurrent) {
    stream =
      text(40, 730, 'Specifications', 12) +
      text(40, 710, 'Model') +
      text(
        260,
        710,
        options.orderedCurrent === 'wrong_model' ? 'ORDER-43 / ORDER-99' : 'ORDER-42 / ORDER-99',
      ) +
      text(40, 690, 'Number of Poles') +
      text(260, 690, '2P') +
      text(40, options.orderedCurrent === 'other_schedule' ? 625 : 670, 'Rated Current') +
      text(
        260,
        options.orderedCurrent === 'other_schedule' ? 625 : 670,
        options.orderedCurrent === 'wrong_count' ? '30/40/50A' : '30/40A',
      ) +
      text(40, 590, 'Breaking Capacity') +
      text(260, 590, '4000A');
  }
  if (options.sharedController) {
    stream =
      text(20, 735, 'Specifications:', 12) +
      text(200, 735, 'EX-42') +
      text(465, 735, 'EX-99') +
      text(20, 710, 'Rated Battery (Output) Current:') +
      text(335, 710, '9.5 A') +
      text(20, 690, 'Max Input Voltage:') +
      text(335, 690, '42 V') +
      text(20, 670, 'Input Voltage Range:') +
      text(325, 670, '0 - 42 V') +
      text(20, 650, 'Maximum Input Current:') +
      text(115, 653, '1', 5) +
      text(335, 650, '22 A') +
      text(20, 630, 'Recommended Max Voc at STC:') +
      text(335, 630, '31 V');
    if (options.sharedController !== 'missing-note')
      stream += text(20, 580, '(1)') + text(40, 580, 'Unlimited source. Excludes solar operation.');
    if (options.sharedController === 'split') stream += '315 640 m 315 720 l S\n';
    if (options.sharedController === 'adjacent') stream += text(440, 710, '18 A');
    if (options.sharedController === 'conflicting')
      stream += text(20, 620, 'Max Input Voltage:') + text(335, 620, '56 V');
  }
  let matrix = '';
  if (options.testedCapacity) {
    // The card, performance table and footnote are independent pieces of the
    // same fictional publication. No reviewer-authored answer enters the PDF.
    stream =
      text(30, 450, 'Product Z4', 14) +
      text(39, 410, 'Model') +
      text(75, 410, 'ZX-42') +
      text(35, 395, 'Battery') +
      text(75, 395, 'Gel') +
      text(35, 380, 'Voltage') +
      text(75, 380, '9') +
      text(30, 365, 'Capacity') +
      text(75, 365, '80 Ah at 12 hours') +
      text(30, 335, 'Discharge profile', 14) +
      text(35, 315, '2 Hr') +
      text(75, 315, '68 Ah') +
      text(10, 255, 'Capacity') +
      text(48, 257, 'D', 4) +
      text(54, 255, 'Minutes') +
      text(100, 255, 'Capacity') +
      text(138, 257, 'E', 4) +
      text(146, 255, 'AMP-HOURS') +
      text(225, 255, '(Ah)') +
      text(158, 240, '6-Hr') +
      text(210, 240, '12-Hr') +
      text(265, 240, '24-Hr') +
      text(162, 225, '75') +
      text(214, 225, options.testedCapacity === 'wrong_capacity' ? '81' : '80') +
      text(269, 225, '86');
    const cutoff =
      options.testedCapacity === 'missing_cutoff' ? '' : ' and maintain a voltage above 1.6 V/cell';
    const site = options.testedCapacity === 'foreign_site' ? 'other.test' : 'summitcells.test';
    matrix =
      text(30, 720, '(c) 2024 Summit Cells Company, LLC. All rights reserved.') +
      text(
        30,
        705,
        'Terms apply. Summit Cells Company reserves the right to make adjustments to this publication.',
      ) +
      text(30, 690, '555.123.4567 / ' + site) +
      text(30, 600, 'D.') +
      text(30, 585, 'Reserve minutes.') +
      (options.testedCapacity === 'missing_note'
        ? ''
        : text(30, 570, 'E.') +
          text(
            30,
            555,
            'The amount of amp-hours (Ah) a battery can deliver when discharged at a constant rate at 68°F (20°C)' +
              cutoff +
              '.',
          ) +
          text(30, 540, 'Capacities are based on peak performance.')) +
      text(30, 525, 'F.');
  }
  if (options.splitMatrix) {
    stream =
      text(40, 720, 'DC-AC Power') +
      text(40, 695, 'Inverter') +
      text(40, 670, 'EX-42') +
      text(40, 645, options.splitMatrix === 'other_cover' ? 'EX-98' : 'EX-99');
    // Courier advances 0.6 em per glyph. Align the printed right edge
    // independently from each of the two column starts.
    const row = (y: number, title: string, a?: string, b?: string) =>
      text(220 - 0.6 * 8 * title.length, y, title) +
      (a ? text(248, y, a) : '') +
      (b ? text(406, y, b) : '');
    matrix =
      text(30, 745, 'Technical Specifications') +
      row(710, 'Model No.', 'EX-42', 'EX-99') +
      row(690, 'Output') +
      row(670, 'Output Voltage', '110 VAC ± 2%', '225 VAC ± 1%') +
      row(650, 'AC Output Connections', 'Slot A', 'Slot B') +
      row(630, 'Maximum Output Current', '3A', '7A') +
      row(610, 'Output Frequency', '62 Hz ± 1%', '52 Hz ± 1%') +
      row(590, 'Continuous Output Power', '290 Watts', '790 Watts') +
      row(570, 'Input') +
      row(550, 'DC Input Voltage Range', '11 - 15 VDC', '21 - 29 VDC') +
      (options.splitMatrix === 'withdraw_current'
        ? ''
        : row(530, 'Maximum DC Input Current', '33A', '49A')) +
      (options.splitMatrix === 'shutdown'
        ? row(510, 'Protections') +
          row(
            490,
            'High DC Input Voltage Shutdown',
            '15V ; Auto-reset: < 15V',
            '30V ; Auto-reset: < 30V',
          )
        : '') +
      text(30, 440, 'Notes:') +
      text(
        30,
        420,
        '1. All power ratings are specified for a resistive load at Power Factor = 1.',
      ) +
      text(30, 400, '2. All specifications above are at an ambient temperature of 18 °C.');
  }
  // The test page reserves the lower half for this optional imprint.
  // Draw in reading order so wrapping remains visible to the PDF extractor.
  for (const [index, line] of (options.publicationLines ?? []).entries())
    stream += text(40, 336 - index * 16, line);
  // The original fixture used the default black fill behind black
  // glyphs. Retain those exact bytes as the no-contrast counterexample.
  if (method === 'painted' && !options.blackBackground)
    stream = stream.replace(/^([\d. ]+ re f)$/gm, '0.9 g\n$1\n0 g');
  const hasSecondPage =
    options.secondPage || options.derating || options.splitMatrix || options.testedCapacity;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    hasSecondPage
      ? '<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>'
      : '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
    options.splitMatrix
      ? '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>'
      : '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  if (hasSecondPage) {
    const continuation = options.derating
      ? text(105, 600, 'Output derating VS input voltage') +
        text(208, 440, 'INPUT VOLTAGE') +
        'BT /F1 8 Tf 0 1 -1 0 120 500 Tm (LOAD \\(%\\)) Tj ET\n' +
        text(100, 465, 'B Type:') +
        text(155, 465, '16.8') +
        text(218, 465, '21.6') +
        text(285, 465, options.derating === 'matched' ? '33.6' : '34')
      : matrix || stream + text(40, 590, 'Note: All ratings require forced ventilation.');
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 7 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      `<< /Length ${continuation.length} >>\nstream\n${continuation}endstream`,
    );
  }
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((o, n) => {
    offsets.push(pdf.length);
    pdf += `${n + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf +=
    `xref\n0 ${offsets.length}\n0000000000 65535 f \n` +
    offsets
      .slice(1)
      .map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)
      .join('') +
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new TextEncoder().encode(pdf);
  return {
    requested_uri: 'https://example.test/layout.pdf',
    final_uri: 'https://example.test/layout.pdf',
    media_type: 'application/pdf',
    response_status: 200,
    retrieved_at: '2026-10-07T00:00:00.000Z',
    body: { bytes },
    content_hash: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
  };
}
