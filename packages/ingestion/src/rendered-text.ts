import { OPS, type PDFPageProxy, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PositionedPdfItem } from './pdf-positioned-specifications.js';

type Surface = { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D };

// TextContent describes the encoded glyphs, including text subsequently
// clipped or erased. Compare their isolated ink with their contribution to
// the finished display. The nontext render keeps obscuring images and fills,
// so an unrelated dark mark in the same box cannot stand in for the glyph.
export async function hiddenRuns(
  rendering: () => Promise<{ pdf: PDFDocumentProxy; page: PDFPageProxy }>,
  ops: readonly number[],
  items: PositionedPdfItem[],
) {
  const unproven = new Set<PositionedPdfItem>();
  if (!items.length) return unproven;
  // Resolve the optional graphics contract only for a positioned page.
  const names = new Map(Object.entries(OPS).map(([name, op]) => [op, name]));
  const graphics = new Set<number>(),
    ink = new Set<number>();
  let check = false;
  ops.forEach((code, i) => {
    const name = names.get(code) ?? '';
    const text = /^(show|nextLineShow).*Text$/.test(name);
    const paint = /^(paint|constructPath|shadingFill)/.test(name);
    const mask = /^(clip|eoClip|setTextRenderingMode|setGState|beginMarkedContentProps)/.test(name);
    if (mask || paint || name === 'setFillRGBColor') check = true;

    if (!text) graphics.add(i);
    if (!mask && !paint && !/^set(Fill|Stroke)/.test(name)) ink.add(i);
  });
  if (!check) return unproven;
  try {
    const { pdf, page } = await rendering();
    // A standard-font outline can introduce its own dependencies. Filters
    // must use exactly the operations being painted, never a shifted index.
    const actual = (await page.getOperatorList()).fnArray;
    if (actual.length !== ops.length || actual.some((code, i) => ops[i] !== code))
      return new Set(items);
    // About 120 dpi for a letter sheet. Bound the three temporary passes
    // independently of extraction budgets. Never retain bitmaps in a job.
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({
      scale: Math.min(
        2,
        Math.sqrt(1572864 / (base.width * base.height)),
        4096 / Math.max(base.width, base.height),
      ),
    });
    const w = Math.ceil(viewport.width),
      h = Math.ceil(viewport.height);
    const factory = pdf.canvasFactory as {
      create(w: number, h: number): Surface;
      destroy(s: Surface): void;
    };
    const render = async (filter?: Set<number>) => {
      const s = factory.create(w, h);
      try {
        await page.render({
          canvas: s.canvas,
          canvasContext: s.context,
          viewport,
          filteredOperationIndexes: filter,
        }).promise;
        return s.context.getImageData(0, 0, w, h).data;
      } finally {
        factory.destroy(s);
      }
    };
    const expected = await render(ink),
      final = await render(),
      under = await render(graphics);
    // A substantial difference in even one glyph-sized strip matters (e.g.
    // clipping the leading digit). Ignore subpixel edge antialiasing. These
    // are conservative legibility checks, never a source of corrected text.
    let budget = w * h * 8;
    for (const item of items) {
      if (!item.upright || item.height <= 0) {
        unproven.add(item);
        continue;
      }
      const [a, b, c, d] = viewport.convertToViewportRectangle([
        item.x,
        item.y - item.height * 0.18,
        item.x + item.width,
        item.y + item.height * 0.9,
      ]) as [number, number, number, number];
      const x = Math.max(0, Math.floor(Math.min(a, c))),
        y = Math.max(0, Math.floor(Math.min(b, d))),
        right = Math.min(w, Math.ceil(Math.max(a, c))),
        bottom = Math.min(h, Math.ceil(Math.max(b, d)));
      budget -= (right - x) * (bottom - y);
      if (budget < 0 || right <= x || bottom <= y) {
        unproven.add(item);
        continue;
      }
      let count = 0;
      const step = Math.max(3, Math.ceil(item.height * viewport.scale * 0.48));
      for (let left = x; left < right; left += step) {
        let total = 0,
          missing = 0;
        for (let j = y; j < bottom; j++)
          for (let i = left; i < Math.min(right, left + step); i++) {
            const at = (w * j + i) * 4;
            if (expected[at]! > 164) continue;
            total++;
            if (Math.max(...[0, 1, 2].map((k) => Math.abs(final[at + k]! - under[at + k]!))) < 24)
              missing++;
          }
        count += total;
        if (missing >= 3 && missing > total * 0.22) unproven.add(item);
      }
      if (!count) unproven.add(item);
    }
    return unproven;
  } catch {
    return new Set(items);
  }
}
