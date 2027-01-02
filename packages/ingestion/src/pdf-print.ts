import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

// PDF Standard 14 faces are often unembedded. Without their metrics and
// outlines the three visibility passes can silently fall back to different
// host glyphs, covering adjacent cells or losing the label entirely. Only
// resolve assets shipped in the locked PDF.js package, never PDF-supplied URLs.
const local = createRequire(import.meta.url);
const directory = dirname(local.resolve('pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf'));
export const pdfPrintOptions = {
  standardFontDataUrl: directory.replaceAll('\\', '/') + '/',
  useSystemFonts: false,
  disableFontFace: true,
  useWorkerFetch: false,
  isEvalSupported: false,
} as const;

export const printFace = 'EepLiberation';
let ready = false;
export function registerPrintFace() {
  if (ready) return;
  const { GlobalFonts } = local('@napi-rs/canvas') as {
    GlobalFonts: { registerFromPath(path: string, alias: string): unknown };
  };
  // Match both weights on every host. Falling through to an arbitrary system
  // alias makes even the same raster produce different corroboration receipts.
  for (const weight of ['Regular', 'Bold'])
    if (
      !GlobalFonts.registerFromPath(join(directory, 'LiberationSans-' + weight + '.ttf'), printFace)
    )
      throw Error('Local PDF corroboration typeface unavailable');
  ready = true;
}
