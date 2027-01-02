// Wire-only compression. Every reference resolves inside one response. Keep
// inspection, absence, challenge and ordered reasoning contracts independent.
// Only literal string equality can share storage. Never coalesce two claims.
import { Ajv2020 } from 'ajv/dist/2020.js';
export const compactName = 'publication_inventory_compact_v1';
export const compactGuide =
  '\nReturn minified JSON. Cover the entire original as instructed. Use d for repeated exact strings, e for citations. Use a zero-based integer into d in place of a string or write a literal string (including numbers with their original spelling). Use every entry. Each e entry has p physical page, l locator, t exact passage, b original box. Encode each claim or challenge proposal as k kind, q concept, s subject, v literal, u unit, m meaning, a scope, c conditions, r restrictions, x uncertainty, e ordered zero-based citation indices into e. Retain each variant, cross-page dependency, exception and uncertainty explicitly. No inferred defaults, merging or omitted fields. Use an empty d or e when unused. A challenge uses fresh tables.';

const integer = { type: 'integer' };
const atom = { anyOf: [{ type: 'string' }, integer] };
const list = (items: unknown) => ({ type: 'array', items });
const record = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const row = record({
  k: atom,
  q: atom,
  s: atom,
  v: atom,
  u: atom,
  m: atom,
  a: atom,
  c: list(atom),
  r: list(atom),
  x: atom,
  e: list(integer),
});
const citation = record({ p: integer, l: atom, t: atom, b: list({ type: 'number' }) });
export function compactSchema(inspection: unknown, absences: unknown, checks: unknown) {
  const base = { inspection, d: list({ type: 'string' }), e: list(citation) };
  const str = { type: 'string' };
  return {
    original: record({
      ...base,
      answer: record({ rendered_pages: list(integer), claims: list(row), absences }),
    }),
    challenge: record({
      ...base,
      answer: record({
        sealed_pair: str,
        checks,
        findings: list(
          record({
            category: str,
            reason: str,
            targets: list(str),
            proposal: { anyOf: [row, { type: 'null' }] },
          }),
        ),
      }),
    }),
  };
}
type Atom = string | number;
type Citation = { page: number; locator: string; passage: string; box: number[] };
type Claim = {
  kind: string;
  concept: string;
  subject: string;
  literal: string;
  unit: string;
  meaning: string;
  scope: string;
  conditions: string[];
  restrictions: string[];
  uncertainty: string;
  evidence: Citation[];
};
type Row = {
  k: Atom;
  q: Atom;
  s: Atom;
  v: Atom;
  u: Atom;
  m: Atom;
  a: Atom;
  c: Atom[];
  r: Atom[];
  x: Atom;
  e: number[];
};
type Body<T> = { claims: T[] } | { findings: { proposal: T | null }[] };
function transform<T, U>(body: Body<T>, map: (claim: T) => U) {
  return 'claims' in body
    ? { ...body, claims: body.claims.map(map) }
    : {
        ...body,
        findings: body.findings.map((f) => ({
          ...f,
          proposal: f.proposal === null ? null : map(f.proposal),
        })),
      };
}
export function compactCodec(schema: ReturnType<typeof compactSchema>) {
  const compiler = new Ajv2020({ strict: true });
  const check = {
    original: compiler.compile(schema.original),
    challenge: compiler.compile(schema.challenge),
  };
  return (value: unknown, side: keyof typeof check) => {
    if (!check[side](value)) throw Error('Invalid compact inventory');
    const { inspection, d, e, answer } = value as {
      inspection: unknown;
      d: string[];
      e: { p: number; l: Atom; t: Atom; b: number[] }[];
      answer: Body<Row>;
    };
    const strings = new Set<number>(),
      citations = new Set<number>();
    function at<T>(items: T[], n: number, used: Set<number>) {
      if (!Number.isSafeInteger(n) || n < 0 || n >= items.length)
        throw Error('Unbound compact reference');
      used.add(n);
      return items[n]!;
    }
    const expand = (v: Atom) => (typeof v === 'string' ? v : at(d, v, strings));
    const result = transform(answer, (v): Claim => ({
      concept: expand(v.q),
      subject: expand(v.s),
      literal: expand(v.v),
      unit: expand(v.u),
      meaning: expand(v.m),
      scope: expand(v.a),
      conditions: v.c.map(expand),
      restrictions: v.r.map(expand),
      uncertainty: expand(v.x),
      kind: expand(v.k),
      evidence: v.e.map((i) => {
        const c = at(e, i, citations);
        return { page: c.p, locator: expand(c.l), passage: expand(c.t), box: c.b };
      }),
    }));
    if (strings.size !== d.length || citations.size !== e.length)
      throw Error('Unused compact evidence');
    return { inspection, answer: result };
  };
}
// Offline fixture encoder. Validate the input against the canonical contract
// before encoding. The provider response itself is always kept byte-for-byte.
export function packInventory(inspection: unknown, answer: Body<Claim>) {
  const counts = new Map<string, number>(),
    codes = new Map<string, number>(),
    refs = new Map<string, number>();
  const d: string[] = [],
    e: { p: number; l: Atom; t: Atom; b: number[] }[] = [];
  let collecting = true;
  function atom(s: string) {
    if (collecting) counts.set(s, (counts.get(s) ?? 0) + 1);
    if (collecting || !s || counts.get(s) === 1) return s;
    if (!codes.has(s)) {
      codes.set(s, d.length);
      d.push(s);
    }
    return codes.get(s)!;
  }
  function encode(c: Claim): Row {
    return {
      k: atom(c.kind),
      q: atom(c.concept),
      s: atom(c.subject),
      v: atom(c.literal),
      u: atom(c.unit),
      m: atom(c.meaning),
      a: atom(c.scope),
      c: c.conditions.map(atom),
      r: c.restrictions.map(atom),
      x: atom(c.uncertainty),
      e: c.evidence.map((z) => {
        const key = JSON.stringify([z.page, z.locator, z.passage, z.box]);
        if (!refs.has(key)) {
          refs.set(key, e.length);
          e.push({ p: z.page, l: atom(z.locator), t: atom(z.passage), b: z.box });
        }
        return refs.get(key)!;
      }),
    };
  }
  transform(answer, encode);
  collecting = false;
  refs.clear();
  e.length = 0;
  return { inspection, d, e, answer: transform(answer, encode) };
}
