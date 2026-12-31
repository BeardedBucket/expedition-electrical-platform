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
try {
  const document = await task.promise;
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
      pages: document.numPages,
      page: page.pageNumber,
      operations: operators.fnArray.length,
      items: text.items.length,
      annotations: annotations.length,
    }),
  );
} finally {
  await task.destroy();
}
