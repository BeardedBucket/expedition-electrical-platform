import type { VisualRegion } from './visual-evidence.js';

// A locator selects pixels. It is never a proof that the pixels support the
// requested premise. Re-evaluate both the selections and their page context,
// including instructions outside the selected boxes. This is a narrow
// recognizer for the printed rating profiles supported by visual-evidence.
// Unknown instructions, ownership and additional limits stay in review.
type Region = Pick<VisualRegion, 'capture' | 'page' | 'role'>;
export const sheetKey = (r: Region) => r.capture + '/' + r.page;
type Study = {
  model: string;
  quantity: string;
  nominal: string | undefined;
  primary: Region;
  pages: Map<string, string[]>;
  notes: { location: Region; lines: string[] }[];
};
const fold = (s: string) => s.replace(/\s/gu, '').toUpperCase();
const unitAt = (line: string, nominal: string) =>
  new RegExp('(?:^|[^.0-9])' + nominal.replace('.', '\\.') + 'V(?![0-9])').test(line);
const linked = (line: string) =>
  /EXCEPTION|RESTRICT|NOTE|APPL[Y?]|BEFORESELECTION|SEE|REFER|SUBJECTTO|[IL]IMIT/.test(line);
const target = (line: string) => /P[A?]GE(\d+)/g.exec(line)?.[1];
const powerCeiling = (line: string) =>
  /(?:CAP|[LI]IMIT|EXCEED|REDUC|DERAT|MAXIMUM|ONLY|ONIY|PROHIBIT|WITHDRAW|MUSTNOT|NOTAPPL|EXCEPT)/.test(
    line,
  );

export function restrictionFailure({ model, quantity, nominal, primary, pages, notes }: Study) {
  const power = quantity === 'charge_power_limit';
  if (!power && quantity !== 'rated_charge_current')
    return 'No supported comparison for this table quantity.';
  const owner = fold(model);
  const key = sheetKey(primary);
  const references = new Set<string>();
  const primaryLines = (pages.get(key) ?? []).map(fold);
  if (!primaryLines.length || primaryLines.includes('?'))
    return 'Table context could not be reconstructed.';
  for (const line of primaryLines) {
    if (!linked(line)) continue;
    // Only an explicitly independent quantity can escape a general referral.
    if ((power && /CURRENTONLY/.test(line)) || (!power && /POWERONLY/.test(line))) continue;
    if (/P[A?]GE/.test(line) && !target(line)) return 'The referenced page cannot be read.';
    for (const m of line.matchAll(/P[A?]GE(\d+)/g)) references.add(primary.capture + '/' + m[1]);
  }
  const cited = new Set(notes.map((n) => sheetKey(n.location)));
  for (const ref of references)
    if (!cited.has(ref))
      return (
        'Inspect the directed restriction on page ' +
        ref.split('/').at(-1) +
        ' of the same publication.'
      );
  if (!notes.length) return 'No independently supported restriction or applicability statement.';
  for (const note of notes) {
    const origin = sheetKey(note.location);
    const page = (pages.get(origin) ?? []).map(fold);
    if (!page.length || page.includes('?'))
      return 'The cited restriction page cannot be reconstructed.';
    const lines = note.lines.map(fold);
    // A class note must *say something about applicability*. A rated
    // row, a number or a heading says nothing about exceptions. True
    // shared notes may be cited repeatedly or overlap another region.
    const applies = lines.some((line) => {
      if (power && !nominal) return false;
      const about = power ? '(?:NAMEP[LI]ATE|RAT[IL]NG|POWER)' : '(?:CHARGE|CHARG[IL]NG)CURRENT';
      if (
        line.startsWith(owner) &&
        new RegExp(
          '^(?:RETA[IL]NS|KEEPS)(?:[IL]TS)?(?:PR[IL]NTED)?' +
            (power ? nominal!.replace('.', '\\.') + 'V' : '') +
            about +
            '(?:[.?]|$)',
        ).test(line.slice(owner.length))
      )
        return true;
      const underHeading =
        page[0]!.startsWith(owner) &&
        /^(?:[IL./-]?F[IL]NA[IL]NOTES|[IL./-]?NOTES|$)/.test(page[0]!.slice(owner.length));
      if (!underHeading || (origin === key && page.some((l) => /COLUMN/.test(l)))) return false;
      return power
        ? new RegExp(
            '^' +
              nominal!.replace('.', '\\.') +
              'V(?:RATED|NOM[IL]NA[IL])C[LI]ASS(?:[IL]S)?[IL]NDEPENDENTOFAMB[IL]ENT[.]?$',
          ).test(line)
        : /^RATEDCHARG(?:E|[IL]NG)CURRENTAPP[IL][IL]ES[.]?$/.test(line);
    });
    if (!applies)
      return 'The selected note does not establish model and operating scope for this rating.';
  }
  // A positive extract cannot hide a concurrent cap by cropping it out.
  // A sibling-only note must name a distinct printed model and its limit.
  // Do not infer that a retained rating cancels a competing applicable cap.
  for (const origin of new Set([key, ...cited])) {
    const page = pages.get(origin)!.map(fold);
    let siblingLimit = '';
    for (const line of page) {
      if (linked(line) && target(line) && origin !== key) {
        for (const m of line.matchAll(/P[A?]GE(\d+)/g))
          if (!cited.has(origin.split('/')[0] + '/' + m[1]))
            return 'A further referenced restriction is missing.';
      }
      const amount = power
        ? /(\d+(?:\.\d+)?)(?:[MK]?W)/.exec(line)
        : /(\d+(?:\.\d+)?)[MK]?A(?![A-Z])/.exec(line);
      const other = /^([A-Z0-9.-]*\d+)ON[LI]Y(\d+(?:\.\d+)?)(W|A)$/.exec(line);
      if (
        other &&
        amount &&
        other[1] !== owner &&
        other[1]!.length === owner.length &&
        primaryLines.some((l) => l.includes(other[1]!))
      ) {
        siblingLimit = other[2]!;
        continue;
      }
      // Adjacent printed model and class digits can touch in a line
      // (e.g. the final model digit immediately before the voltage).
      // Exclude only a positively isolated, different operating class.
      const words = line.startsWith(owner) ? line.slice(owner.length) : line;
      const separate = /^(?:AT|FOR|NOM[IL]NA[IL]|BATTERY)?(\d+(?:\.\d+)?)V/.exec(words);
      const scoped = !power || !nominal || !separate || unitAt(words, nominal);
      if (scoped && amount && (powerCeiling(line) || origin !== key)) {
        if (
          siblingLimit === amount[1] &&
          !line.includes(owner) &&
          /^ABOVE\d+DEGCAMB[IL]ENT/.test(line)
        ) {
          siblingLimit = '';
          continue;
        }
        return (
          'Competing limit or uncertain ownership on page ' +
          origin.split('/').at(-1) +
          '. Establish applicability before use.'
        );
      }
      siblingLimit = '';
      if (
        scoped &&
        (line.includes(owner) || (power && nominal && unitAt(line, nominal))) &&
        /(?:NOTAPP[IL]|PROHIBIT|WITHDRAW|EXC[IL]UDE|MUSTNOT|DERAT|REDUC|EXCEED|CAPFOR|[LI]IMIT)/.test(
          line,
        )
      )
        return 'Unresolved operating restriction on page ' + origin.split('/').at(-1) + '.';
    }
  }
}
