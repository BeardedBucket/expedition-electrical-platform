// Narrow local corroboration for printed table cells. Compare independently
// segmented marks with a small alphabet rendered by the same canvas stack.
// No expected rating or model is used during recognition. Unreadable glyphs,
// joined letters and unsupported scripts remain unknown. This is a veto on
// technical use, never an extractor or approval signal.
type Raster = Pick<ImageData, 'width' | 'height' | 'data'>;
type Shape = { mask: number[]; ratio: number };
type Slice = { lo: number; hi: number };
function spans(n: number, active: (i: number) => boolean) {
  const out: Slice[] = [];
  for (let i = 0; i < n; i++)
    if (active(i)) {
      const lo = i;
      while (i < n && active(i)) i++;
      out.push({ lo, hi: i });
    }
  return out;
}
function shape(
  ink: Uint8Array,
  w: number,
  start: number,
  end: number,
  x: number,
  right: number,
): Shape | undefined {
  let lo = end,
    hi = start,
    left = right,
    r = x;
  for (let j = start; j < end; j++)
    for (let i = x; i < right; i++)
      if (ink[j * w + i]) {
        left = Math.min(i, left);
        r = Math.max(i + 1, r);
        lo = Math.min(j, lo);
        hi = Math.max(j + 1, hi);
      }
  if (lo >= hi || left >= r) return;
  // Area sampling limits sensitivity to antialiasing and integer PDF scales.
  const mask: number[] = Array(16 * 16).fill(0);
  for (let j = lo; j < hi; j++)
    for (let i = left; i < r; i++)
      if (ink[j * w + i]) {
        const u = ((i - left) * 16) / (r - left),
          v = ((j - lo) * 16) / (hi - lo),
          a = u + 16 / (r - left),
          b = v + 16 / (hi - lo);
        for (let y = Math.floor(v); y < Math.min(16, b); y++)
          for (let k = Math.floor(u); k < Math.min(16, a); k++)
            mask[y * 16 + k]! +=
              (Math.min(k + 1, a) - Math.max(k, u)) * (Math.min(y + 1, b) - Math.max(y, v));
      }
  return { mask, ratio: (r - left) / (hi - lo) };
}
type Glyph = { letter: string; pattern: Shape; font: string };
let cache: Glyph[] | undefined;
function alphabet(g: CanvasRenderingContext2D) {
  if (cache) return cache;
  const glyphs: Glyph[] = [];
  for (const face of ['Arial', 'sans-serif', 'Liberation Sans'])
    for (const weight of ['bold', 'normal']) {
      g.font = weight + ' 42px ' + face;
      for (const letter of [
        ...'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-./=',
        'at',
      ]) {
        g.fillStyle = 'white';
        g.fillRect(0, 0, 72, 72);
        g.fillStyle = 'black';
        g.fillText(letter, 6, 52);
        const { data } = g.getImageData(0, 0, 72, 72);
        const pattern = shape(
          Uint8Array.from({ length: 72 * 72 }, (_, i) => Number(data[i * 4]! < 148)),
          72,
          0,
          72,
          0,
          72,
        );
        if (pattern) glyphs.push({ letter, pattern, font: weight + face });
      }
    }
  cache = glyphs;
  return cache;
}
function closest(sample: Shape, templates: Glyph[], alphabet?: RegExp) {
  let best = 99,
    letter = '?';
  for (const t of templates) {
    if (alphabet && (t.letter.length !== 1 || !alphabet.test(t.letter))) continue;
    let cost = Math.min(1, Math.abs(Math.log(t.pattern.ratio / sample.ratio))) * 132;
    for (let i = 0; i < 256 && cost < best; i++)
      cost += Math.abs(t.pattern.mask[i]! - sample.mask[i]!);
    if (cost < best) {
      letter = t.letter;
      best = cost;
    }
  }
  // More than about a quarter of the normalized glyph area differing
  // indicates a joined, clipped or unknown character. Do not guess it.
  return { letter: best <= 66 ? letter : '?', cost: best };
}
export function printedLines(r: Raster, scratch: CanvasRenderingContext2D, role?: string) {
  const w = r.width,
    h = r.height;
  const ink = new Uint8Array(w * h);
  const count = new Uint32Array(w),
    height = new Uint32Array(h);
  let contrast = 0;
  let uniformWhite = true;
  for (let y = 0; y < h; y++) {
    const row = new Uint16Array(16);
    const bright = (i: number) =>
      (r.data[i * 4]! + 2 * r.data[i * 4 + 1]! + r.data[i * 4 + 2]!) / 4;
    for (let i = y * w; i < y * w + w; i++) row[bright(i) >> 4]!++;
    const background = row.indexOf(Math.max(...row)) * 16 + 8;
    for (let x = 0; x < w; x++) {
      if (bright(y * w + x) !== 255) uniformWhite = false;
      const d = Math.abs(bright(y * w + x) - background);
      contrast = Math.max(contrast, d);
      if (d < 64) continue;
      ink[y * w + x] = 1;
      count[x]!++;
    }
  }
  // Suppress rules on the perimeter. Lines through the centre are retained
  // as ambiguity. Ignore neither decimals nor gaps within the reading.
  for (let x = 0; x < w; x++)
    for (let y = 0; y < h; y++) {
      if (count[x]! >= h * 0.68 && (x < w * 0.1 || x >= w * 0.9)) ink[y * w + x] = 0;
      if (ink[y * w + x]) height[y]!++;
    }
  const rows = spans(h, (j) => height[j]! > 0 && height[j]! < w * 0.8);
  const lines: string[] = [];
  const templates = alphabet(scratch);
  let remaining = 768; // bounded comparison work per crop, longer text stays held
  for (const { lo, hi } of rows) {
    if (hi - lo < 7) continue;
    const columns = spans(w, (x) => {
      for (let j = lo; j < hi; j++) if (ink[j * w + x]) return true;
      return false;
    });
    const marks: Shape[] = [];
    for (const { lo: x, hi: right } of columns) {
      if (--remaining < 0) return { lines: ['?'], contrast, uniformWhite: false };
      const sample = shape(ink, w, lo, hi, x, right);
      if (sample) marks.push(sample);
    }
    const type = role === 'value' ? /[0-9.A-Z-]/ : role === 'variant' ? /[0-9A-Z./-]/ : undefined;
    // A uniform printed identifier uses one face. Selecting a different
    // width for each digit can silently interchange O and zero.
    const fonts = type ? [...new Set(templates.map((t) => t.font))] : [''];
    const ranked = fonts
      .map((font) => {
        const set = font ? templates.filter((t) => t.font === font) : templates;
        const matches = marks.map((sample) => closest(sample, set, type));
        return {
          line: matches.map((m) => m.letter).join(''),
          cost: matches.reduce((c, m) => c + m.cost, 0),
        };
      })
      .sort((a, b) => a.cost - b.cost);
    if (ranked[0]?.line) lines.push(ranked[0].line);
  }
  return { lines, contrast, uniformWhite };
}
