import { Ajv2020 } from 'ajv/dist/2020.js';
import { observationKinds, observeScalar } from '@expedition/ingestion';

export const observationName = 'publication_observations_v1';
export const observationGuide = `
Return inspection in physical page order, absences and groups. For challenge return inspection, checks and findings. Each proposal is one group with exactly one observation, or null. The application constructs page lists, subject expansion, units of simple printed scalars, citations, claim objects and challenge binding.
Group consecutive observations only when shared notes and restrictions apply equally. s is null ONLY to explicitly assert the requested model, else the literal subject. c and r list exact condition and restriction excerpts, n contains common citations (including applicability and distant notes). Split groups for different notes or restrictions. In mixed columns use s="" and supply the exact subject as the eighth entry in EVERY tuple. Append any additional local conditions (literal excerpts) after the eighth entry. For single-subject groups never override the subject, use an empty eighth entry if adding local conditions. Each row has e (one or more local citations, primary first) and v (observations sharing exactly that evidence). Citations are [page,locator,visible passage,left,top,width,height]. No references or dictionary. For visual relationships describe what is visible including original labels. Cite exact supporting words for every qualifier. Preserve unresolved interpretations in uncertainty.
Each v item is [kind,concept,literal,scope] followed as needed by interpretation, printed unit and uncertainty in order. Omitted or empty interpretation means literal itself. For simple ratings use "+rated", "+maximum" etc ONLY to append an explicit printed basis to literal. Omit unit only for an unambiguous single number with printed unit or no unit. For other quantities specify unit explicitly. Preserve inequalities and unfamiliar properties. Never infer an endpoint, duty or condition. Do not generate IDs, digests, conversions or normalized numbers.`;

const str = { type: 'string' };
const array = (items: unknown) => ({ type: 'array', items });
const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const citations = array(array({ anyOf: [str, { type: 'number' }] }));
const group = object({
  s: { anyOf: [str, { type: 'null' }] },
  c: array(str),
  r: array(str),
  n: citations,
  rows: array(object({ e: citations, v: array(array(str)) })),
});
export function observationSchema(inspection: unknown, absences: unknown, checks: unknown) {
  return {
    original: object({ inspection, absences, groups: array(group) }),
    challenge: object({
      inspection,
      checks,
      findings: array(
        object({
          category: str,
          reason: str,
          targets: array(str),
          proposal: { anyOf: [group, { type: 'null' }] },
        }),
      ),
    }),
  };
}
type Citation = (string | number)[];
type Group = {
  s: string | null;
  c: string[];
  r: string[];
  n: Citation[];
  rows: { e: Citation[]; v: string[][] }[];
};
type Message = {
  inspection: { page: number }[];
  absences: unknown[];
  groups: Group[];
  checks: unknown;
  findings: { category: string; reason: string; targets: string[]; proposal: Group | null }[];
};
function valid(ok: unknown): asserts ok {
  if (!ok) throw Error('Invalid or ungrounded publication observation');
}
const present = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
function evidence(t: Citation, pages: number) {
  const [page, locator, passage, ...box] = t;
  valid(
    typeof page === 'number' &&
      Number.isSafeInteger(page) &&
      page >= 1 &&
      page <= pages &&
      present(locator) &&
      present(passage) &&
      box.length === 4 &&
      box.every((x) => typeof x === 'number' && x >= 0 && x <= 1),
  );
  const [x, y, w, h] = box as number[];
  valid(w > 0 && h > 0 && x + w <= 1 && y + h <= 1);
  return { page, locator, passage, box };
}
// Lexical containment avoids in-range dictionary substitutions. The application
// can verify internal literal anchors, never the truth of a pixel observation.
// Unknown visual readings remain evidence for independent assessment only.
const scalar = /^(?:[<>≤≥≈~]=?\s*)?[+−-]?\d+(?:[.,]\d+)?\s*([\p{L}°Ω%µ][\p{L}°Ω%µ²³/·]*)$/u;
function anchored(passage: string, q: string) {
  for (let at = passage.indexOf(q); at >= 0; at = passage.indexOf(q, at + 1)) {
    if (
      !/[\p{L}\d]$/u.test(passage.slice(0, at)) &&
      !(/^\d/u.test(q) && /(?:\d[.,]|[<>≤≥−+=-]\s*)$/u.test(passage.slice(0, at))) &&
      !/^([\p{L}\d²³°%]|[.,]\d|\/[\p{L}])/u.test(passage.slice(at + q.length))
    )
      return true;
  }
  return false;
}
// This index can contradict an explicit ownership claim. It never supplies
// a missing owner. Use exact complete labels, never prefixes or family names
// inferred from numbering. An unlabelled drawing still needs source review.
function declaredSubjects(target: string, groups: Group[]) {
  const labels = new Set([target]);
  for (const g of groups) {
    if (present(g.s)) labels.add(g.s);
    if (g.s === '')
      for (const row of g.rows)
        for (const tuple of row.v) if (present(tuple[7])) labels.add(tuple[7]);
  }
  return labels;
}
function expand(
  g: Group,
  target: string,
  pages: number,
  labels: ReadonlySet<string>,
  shared?: 'source-observations.v2' | 'source-observations.v3',
) {
  const subject = g.s === null ? target : g.s;
  valid(
    (present(subject) || g.s === '') && g.rows.length && g.c.every(present) && g.r.every(present),
  );
  const notes = g.n.map((t) => evidence(t, pages));
  return g.rows.flatMap(({ e, v }) => {
    valid(e.length && v.length);
    const local = e.map((t) => evidence(t, pages)),
      all = [...local, ...notes];
    // Sharing requires an exact anchor in each expanded evidence set. It
    // cannot prove which graphical column a reader actually inspected.
    for (const q of [...g.c, ...g.r]) valid(all.some((a) => anchored(a.passage, q)));
    return v.map((tuple) => {
      valid(tuple.length >= 4 && tuple.slice(0, 4).every(present));
      const [kind, concept, literal, scope, cue = '', printed, uncertainty = ''] = tuple;
      const owner = g.s === '' ? tuple[7] : subject;
      valid(present(owner) && (g.s === '' || !tuple[7]));
      const extra = tuple.slice(8);
      for (const condition of extra)
        valid(present(condition) && local.some((a) => anchored(a.passage, condition)));
      for (const a of all) {
        const printedOwner = /^model\s+([\p{L}\d._-]+)\s*[:|]/iu.exec(a.passage.trim());
        if (printedOwner) valid(printedOwner[1] === owner);
      }
      const suffix = kind === 'rating' ? scalar.exec(literal)?.[1] : undefined;
      const reading =
        shared && kind === 'rating'
          ? observeScalar(
              literal,
              concept,
              printed,
              all
                .filter((a) => /\b(?:header|heading|unit|axis|legend)\b/iu.test(a.locator))
                .map((a) => a.passage),
              local.map((a) => a.passage),
              shared,
            )
          : undefined;
      const issue = reading?.issue ?? '';
      const unit = issue ? (suffix ?? '') : (reading?.unit ?? printed ?? suffix ?? '');
      if (!reading) {
        if (suffix) valid(unit === suffix);
        if (unit) valid(suffix === unit || all.some((a) => anchored(a.passage, unit)));
      }
      if (kind === 'rating') {
        // Reject a different scalar embedded in the cited number (5 A in 45 A),
        // including a dropped comparison sign. Qualifiers cannot supply the value.
        valid(local.some((a) => anchored(a.passage, literal)));
        // In a row of explicitly labelled alternatives, do not transfer
        // the neighbour's value merely because the whole row is cited.
        // Unlabelled graphics and ambiguous headings remain inspection work.
        for (const a of local) {
          const cells = a.passage.split('|').map((x) => x.trim());
          // A single leading model cell governs its literal row even if
          // another group declared that model. A header naming multiple
          // variants cannot settle which column owns an observation.
          if (
            cells.length > 1 &&
            labels.has(cells[0]!) &&
            anchored(a.passage, literal) &&
            !cells.slice(1).some((cell) => labels.has(cell))
          )
            valid(cells[0] === owner);
          const subjects = cells.filter((x) => x.startsWith(owner + ' '));
          if (
            cells.length > 1 &&
            subjects.length &&
            cells.every((x) => /^\S+\s+[^|]+$/u.test(x)) &&
            cells.some((x) => anchored(x, literal))
          ) {
            valid(subjects.some((x) => anchored(x, literal)));
          }
        }
      }
      const append = /^\+(rated|maximum|minimum|nominal|continuous|peak)$/u.test(cue);
      if (append)
        valid(all.some((a) => a.passage.toLowerCase().split(/\W+/u).includes(cue.slice(1))));
      const meaning = append ? literal + ' ' + cue.slice(1) : cue || literal;
      if (kind === 'unavailable') valid(present(uncertainty));
      return {
        concept,
        subject: owner,
        literal,
        unit,
        meaning,
        scope,
        conditions: [...extra, ...g.c],
        restrictions: [...g.r],
        uncertainty: [
          uncertainty,
          issue,
          shared && !observationKinds.includes(kind) ? 'Unknown kind ' + kind : '',
        ]
          .filter(Boolean)
          .join('. '),
        ...(shared && !observationKinds.includes(kind) ? { kind: 'description' } : { kind }),
        evidence: all,
      };
    });
  });
}
export function observationCodec(
  forms: ReturnType<typeof observationSchema>,
  shared?: 'source-observations.v2' | 'source-observations.v3',
) {
  const ajv = new Ajv2020({ strict: true });
  const first = ajv.compile(forms.original),
    follow = ajv.compile(forms.challenge);
  return (message: unknown, target: string, pages: number, pair?: string) => {
    valid(present(target) && (pair === undefined ? first(message) : follow(message)));
    const { inspection, groups, absences, findings, checks } = message as Message;
    valid(inspection.length === pages && inspection.every((p, i) => p.page === i + 1));
    if (pair !== undefined) {
      valid(/^[a-f0-9]{64}$/u.test(pair));
      const labels = declaredSubjects(
        target,
        findings.flatMap((f) => (f.proposal ? [f.proposal] : [])),
      );
      return {
        inspection,
        answer: {
          sealed_pair: pair,
          checks,
          findings: findings.map((f) => {
            const proposed = f.proposal && expand(f.proposal, target, pages, labels, shared);
            valid(!proposed || proposed.length === 1);
            return { ...f, proposal: proposed?.[0] ?? null };
          }),
        },
      };
    }
    const labels = declaredSubjects(target, groups);
    return {
      inspection,
      answer: {
        rendered_pages: inspection.map((p) => p.page),
        claims: groups.flatMap((g) => expand(g, target, pages, labels, shared)),
        absences,
      },
    };
  };
}
