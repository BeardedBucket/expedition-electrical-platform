// Local structural cross-check for a visually empty page. Nothing here
// adjudicates a claim. Never resolve a publication URL or execute PDF scripts.
import { readFileSync } from 'node:fs';
import { getDocument, version, OPS, ImageKind } from 'pdfjs-dist/legacy/build/pdf.mjs';

const task = getDocument({
  data: new Uint8Array(readFileSync(0)),
  isEvalSupported: false,
  stopAtErrors: true,
  useSystemFonts: false,
  verbosity: 0,
});
// Anchor the independent omission audit to original page coordinates. Text
// can be hidden, clipped or incomplete. These sites can only flag a conflict
// or an unaccounted item. They can never prove what the operator can see.
async function survey(document, fontsOnly) {
  const pages = [];
  const fonts = new Set();
  for (let i = 1; i <= document.numPages; i++) {
    const page = await document.getPage(i);
    // Avoid decoding a complete scan just to inventory absent text. The
    // independent Poppler rendering remains required for every sheet.
    const items = fontsOnly ? [] : (await page.getTextContent()).items;
    if (!fontsOnly && !items.length) {
      pages.push({ spans: [], unlocated: 0 });
      page.cleanup();
      continue;
    }
    const operators = await page.getOperatorList();
    for (const [index, op] of operators.fnArray.entries()) {
      if (op !== OPS.setFont) continue;
      const [id] = operators.argsArray[index];
      const font = await new Promise((resolve) => page.commonObjs.get(id, resolve));
      fonts.add(font?.name || null);
    }
    if (fontsOnly) {
      page.cleanup();
      continue;
    }
    const viewport = page.getViewport({ scale: 1 });
    const spans = [];
    let unlocated = 0;
    for (const item of items) {
      if (!item.str?.trim()) continue;
      const [a, b, , , x, y] = item.transform;
      const scale = Math.hypot(a, b);
      const [left, baseline] = viewport.convertToViewportPoint(x, y);
      const [end, bottom] = viewport.convertToViewportPoint(
        x + (a * item.width) / scale,
        y + (b * item.width) / scale,
      );
      const box = [
        left / viewport.width,
        (baseline - item.height) / viewport.height,
        (end - left) / viewport.width,
        item.height / viewport.height,
      ];
      // An angled label, clipped box or degenerate transform stays outside
      // the horizontal text audit. It still belongs to the complete image.
      if (
        !box.every(Number.isFinite) ||
        box[0] < 0 ||
        box[1] < 0 ||
        box[2] <= 0 ||
        box[3] <= 0 ||
        box[0] + box[2] > 1 ||
        box[1] + box[3] > 1 ||
        Math.abs(bottom - baseline) > item.height / 2
      ) {
        unlocated++;
        continue;
      }
      spans.push({ text: item.str.trim(), box });
    }
    const onlyText =
      operators.fnArray.every((op) => textOperations.has(op)) &&
      operators.fnArray.filter((op) => op === OPS.showText).length === 1 &&
      (await page.getAnnotations({ intent: 'any' })).length === 0;
    pages.push({ spans, unlocated, onlyText });
    page.cleanup();
  }
  return { version, pages, fonts: [...fonts].sort() };
}

// Empty text setup paints nothing. A blank notice can additionally contain
// one printed line, with no other graphics, clipping or annotations.
const setup = new Set([
  OPS.save,
  OPS.restore,
  OPS.transform,
  OPS.dependency,
  OPS.beginText,
  OPS.endText,
  OPS.setFont,
  OPS.setLeading,
]);
const textOperations = new Set([
  ...setup,
  OPS.setTextMatrix,
  OPS.setFillRGBColor,
  OPS.nextLine,
  OPS.showText,
]);

async function blankCheck(document) {
  const page = await document.getPage(Number(process.argv[2]));
  const operators = await page.getOperatorList();
  const text = await page.getTextContent();
  const annotations = await page.getAnnotations({ intent: 'any' });
  // A scanned empty sheet still has drawing commands. Require exactly
  // one unmasked, page-sized image and check every decoded channel at
  // native resolution. Any other paint, transform or clip needs inspection.
  let emptyScan = false;
  const { fnArray: ops, argsArray: args } = operators;
  const [x, y, right, top] = page.view;
  if (
    JSON.stringify(ops) ===
      JSON.stringify([
        OPS.save,
        OPS.transform,
        OPS.dependency,
        OPS.paintImageXObject,
        OPS.restore,
      ]) &&
    JSON.stringify(args[1]) === JSON.stringify([right - x, 0, 0, top - y, x, y]) &&
    args[2].length === 1 &&
    args[2][0] === args[3][0]
  ) {
    const [id, w, h] = args[3];
    const objects = id.startsWith('g_') ? page.commonObjs : page.objs;
    const image = await new Promise((done) => objects.get(id, done));
    emptyScan =
      !!image &&
      image.kind === ImageKind.RGB_24BPP &&
      image.width === w &&
      image.height === h &&
      w > 0 &&
      h > 0 &&
      image.data?.length === 3 * w * h &&
      image.data.every((v) => v === 255);
  }
  process.stdout.write(
    JSON.stringify({
      version,
      emptyScan,
      setupOnly: ops.every((op) => setup.has(op)),
      pages: document.numPages,
      page: page.pageNumber,
      operations: operators.fnArray.length,
      items: text.items.length,
      annotations: annotations.length,
    }),
  );
}

try {
  const document = await task.promise;
  if (['--audit', '--fonts'].includes(process.argv[2])) {
    process.stdout.write(JSON.stringify(await survey(document, process.argv[2] === '--fonts')));
  } else await blankCheck(document);
} finally {
  await task.destroy();
}
