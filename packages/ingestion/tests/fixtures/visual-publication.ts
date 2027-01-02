import { registerPrintFace, printFace } from '../../src/pdf-print.js';
import { createCanvas } from '@napi-rs/canvas';
import { deflateSync } from 'node:zlib';
import { controllerLayoutPdf } from './controller-layout-pdf.js';
import type { DiscoveryFinding, VisualRegion, VisualProposal } from '../../src/index.js';

// Independent artwork. Only the compressed RGB samples enter the PDF.
// No text layer, image metadata, file name, legend alt text or hidden OCR.
export function artwork(
  page: number,
  options: { direct: boolean; cap: boolean; extra?: string } = { direct: false, cap: false },
) {
  registerPrintFace();
  const canvas = createCanvas(1200, 900),
    g = canvas.getContext('2d');
  g.fillStyle = 'white';
  g.fillRect(0, 0, 1200, 900);
  const box = (x: number, y: number, w: number, h: number, c: string) => {
    g.fillStyle = c;
    g.fillRect(x, y, w, h);
  };
  const label = (x: number, y: number, s: string, color = '#172c40', size = 34) => {
    g.font = 'bold ' + size + 'px ' + printFace;
    g.fillStyle = color;
    g.fillText(s, x, y);
  };
  const line = (x: number, y: number, u: number, v: number, color = '#42576c', width = 4) => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(u, v);
    g.stroke();
  };
  box(0, 0, 1200, 130, '#163a51');
  if (page === 2) {
    label(54, 80, 'Table A    |    DC charging output', 'white', 44);
    box(50, 202, 1100, 124, '#dae5ec');
    for (const y of [202, 326, 505, 669]) line(50, y, 1150, y);
    for (const x of [50, 530, 835, 1150]) line(x, 202, x, 669);
    label(75, 280, 'Nominal battery');
    label(598, 280, 'CONT-412');
    label(903, 280, 'CONT-413');
    label(75, 426, '48 V    rated power');
    label(615, 426, '960 W');
    label(914, 426, '1190 W');
    label(75, 594, '48 V    example load');
    label(615, 594, '810 W');
    label(914, 594, '920 W');
    label(
      55,
      765,
      options.direct
        ? 'Apply restrictions on page 4.'
        : 'Use Table A with the temperature limits in Fig C.',
    );
    label(55, 821, 'Only marked model columns apply. See final notes.', '#395973', 30);
  } else if (page === 3) {
    label(48, 80, 'CONT-412    |    Fig B and Fig C', 'white', 44);
    label(50, 193, 'B   Signal wiring');
    label(92, 285, 'J2');
    label(92, 466, 'J4');
    label(371, 285, 'Sense');
    label(371, 466, 'Return');
    line(152, 272, 357, 455, '#036579', 8);
    line(152, 455, 357, 272, '#9d4820', 8);
    label(45, 572, 'Crossing without dot', '#273d51', 30);
    label(45, 621, 'has no junction.', '#273d51', 30);
    label(45, 703, '60 V option available', '#273d51', 30);
    label(570, 193, 'C    Output ceiling (W)');
    for (const y of [308, 475, 639]) line(677, y, 1110, y, '#acb5bf', 2);
    line(677, 253, 677, 641);
    line(677, 641, 1110, 641);
    label(597, 320, '960');
    label(597, 486, '615');
    label(639, 649, '0');
    line(680, 308, 842, 308, '#02615c', 8);
    line(842, 308, 996, 475, '#02615c', 8);
    line(996, 475, 1108, 639, '#02615c', 8);
    line(680, 268, 996, 325, '#973c28', 7);
    line(996, 325, 1110, 498, '#973c28', 7);
    line(996, 475, 996, 642, '#02615c', 3);
    label(811, 688, '25');
    label(977, 688, '45');
    label(710, 734, 'Ambient (deg C)', '#1b4059', 29);
    label(620, 801, 'CONT-412   48 V', '#02615c');
    label(620, 855, 'CONT-413   48 V', '#973c28');
    label(48, 795, 'F1   15 A fuse', '#1b4059');
    label(48, 848, 'Illustrated example only', '#1b4059', 28);
  } else {
    label(48, 80, 'CONT-412    |    Final notes', 'white', 44);
    label(56, 240, '48 V rated class is independent of ambient.');
    label(56, 322, 'Check Fig C separately for thermal operation.');
    label(
      56,
      435,
      options.cap
        ? 'CONT-412 48 V charging power limit 700 W'
        : 'Do not use the 48 V example for CONT-413.',
    );
    label(56, 562, 'Temporary 60 V option withdrawn for this edition.');
    if (options.extra) label(56, 814, options.extra, 'black', 34);
    label(56, 682, 'A connection illustration is not an as-fitted record.', '#214566', 32);
  }
  const rgba = g.getImageData(0, 0, 1200, 900).data;
  const rgb = Buffer.alloc(1200 * 900 * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4) {
    rgb[j++] = rgba[i]!;
    rgb[j++] = rgba[i + 1]!;
    rgb[j++] = rgba[i + 2]!;
  }
  const hex = deflateSync(rgb).toString('hex');
  return (
    'q 800 0 0 600 0 0 cm BI /W 1200 /H 900 /CS /RGB /BPC 8 /F [/AHx /Fl] ID\n' + hex + '>\nEI Q\n'
  );
}
export function visualManual(rotate = 0) {
  return controllerLayoutPdf('equal-outputs', {
    raster: [2, 3, 4].map((i) => ({ stream: artwork(i), rotate })),
  });
}
// Manually specified test nominations are separate from the drawing routine.
// The proposed table number is deliberately wrong.
export function visualNominations(capture: string): DiscoveryFinding[] {
  const ref = (
    page: number,
    figure: string,
    role: VisualRegion['role'],
    box: number[],
  ): VisualRegion => ({ capture, page, figure, role, box });
  const heading = ref(2, 'A', 'variant', [0.44, 0.22, 0.255, 0.14]);
  const condition = ref(2, 'A', 'condition', [0.04, 0.36, 0.4, 0.2]);
  const note = ref(4, 'Final notes', 'restriction', [0.02, 0.17, 0.96, 0.25]);
  const top = ref(3, 'B and C', 'heading', [0, 0, 1, 0.15]);
  const finding = (
    medium: VisualProposal['medium'],
    nature: VisualProposal['nature'],
    concept: string,
    literal: string,
    unit: string,
    conditions: string[],
    regions: VisualRegion[],
    uncertainty: string,
  ): DiscoveryFinding => ({
    subject: 'CONT-412',
    concept,
    literal,
    unit,
    conditions,
    kind: 'assertion',
    citations: [
      {
        location: 'page:' + regions[0]!.page,
        quote: concept + ' (visual proposal)',
        region: regions[0]!.box.join(','),
      },
    ],
    visual: {
      medium,
      nature,
      basis: medium === 'table' ? 'rated' : 'descriptive',
      direction: 'output',
      domain: 'dc',
      mode: 'charging',
      measurement: medium === 'diagram' ? 'signal wiring' : 'battery output',
      uncertainty,
      regions,
    },
  });
  return [
    finding(
      'table',
      'rating',
      'charge_power_limit',
      '1190',
      'W',
      ['nominal battery 48 V'],
      [
        ref(2, 'A', 'value', [0.445, 0.37, 0.246, 0.18]),
        heading,
        condition,
        ref(3, 'C', 'context', [0.47, 0.16, 0.51, 0.82]),
        note,
      ],
      '',
    ),
    finding(
      'diagram',
      'example',
      'signal relationship',
      'J2 to sense',
      '',
      [],
      [ref(3, 'B', 'value', [0.035, 0.23, 0.396, 0.47]), top],
      'Check crossing and absence of a dot',
    ),
    finding(
      'graph',
      'approximate',
      'thermal ceiling',
      '615',
      'W',
      ['ambient 45 deg C', 'nominal battery 48 V'],
      [
        ref(3, 'C', 'value', [0.49, 0.26, 0.46, 0.5]),
        top,
        ref(3, 'C legend', 'condition', [0.49, 0.77, 0.46, 0.2]),
        note,
      ],
      'Read curve and axes. No guarantee between printed points',
    ),
    finding(
      'diagram',
      'example',
      'fuse example',
      '15',
      'A',
      [],
      [ref(3, 'B example', 'value', [0, 0.8, 0.45, 0.18]), top],
      'Illustration only',
    ),
  ];
}
