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
// Interpret a small *complete* positive grammar. A positive prefix followed
// by unknown text is not a complete interpretation. '?' can also be a
// poorly recognized separator, so never split it and discard the suffix.
const aboutPower = '(?:NAMEP[LI]ATE|RAT[IL]NG|POWER)';
const aboutCurrent = '(?:CHARGE|CHARG[IL]NG)CURRENT';
function scope(owner: string, power: boolean, nominal: string | undefined) {
  const volts = nominal + 'V';
  const voltagePattern = volts.replace('.', '\\.');
  const about = power ? aboutPower : aboutCurrent;
  const retained = new RegExp(
    '^(?:RETA[IL]NS|KEEPS)(?:[IL]TS)?(?:PR[IL]NTED)?' +
      (power ? voltagePattern : '') +
      about +
      '(?:[.?]NOCONT[IL]NUOUS-DUTYC[LI]A[IL]M[IL]SMADE)?[.]?$',
  );
  const independent = power
    ? new RegExp(
        '^' +
          voltagePattern +
          '(?:RATED|NOM[IL]NA[IL])C[LI]ASS(?:[IL]S)?[IL]NDEPENDENTOFAMB[IL]ENT[.]?$',
      )
    : /^RATEDCHARG(?:E|[IL]NG)CURRENTAPP[IL][IL]ES[.]?$/;
  const valid = new RegExp('^' + about + '[IL]SVA[IL][IL]D[.]?$');
  function positive(line: string, head: boolean) {
    if (power && !nominal) return false;
    if (head && independent.test(line)) return true;
    if (line.startsWith(owner)) {
      const rest = line.slice(owner.length);
      if (retained.test(rest)) return true;
      if (!power || rest.startsWith(volts))
        return valid.test(power ? rest.slice(volts.length) : rest);
    }
    return (
      power && line.startsWith(volts + owner) && valid.test(line.slice(volts.length + owner.length))
    );
  }
  // A different printed identifier must have the same complete family
  // stem and a distinct numeric member. Unknown OCR marks and prefixes
  // never establish an exclusion. "A and B" cannot be isolated this way.
  const family = /^([A-Z][A-Z0-9.-]*?)(\d+)$/.exec(owner);
  function sibling(id: string) {
    if (!family || id === owner || id.length !== owner.length || !id.startsWith(family[1]!))
      return false;
    return /^\d+$/.test(id.slice(family[1]!.length));
  }
  function separate(line: string) {
    if (line.includes(owner)) return false;
    const part =
      /^(?:(?:\d+(?:\.\d+)?V)|(?:DONOTUSETHE\d+VEXAMP[LI]EFOR))?([A-Z][A-Z.-]*\d+)(?:[.]?$|RAT[IL]NG|NAMEP[IL]ATE|CHARG[IL]NGPOWER)/.exec(
        line,
      );
    if (!part || !sibling(part[1]!)) return false;
    return !line.slice(line.indexOf(part[1]!) + part[1]!.length).match(/[A-Z]-\d|[?]|[.].+/);
  }
  const quantity = power
    ? /POWER|NAMEP[IL]ATE|RAT[IL]NG|\d(?:[KM]?W)/
    : /CURRENT|RAT[IL]NG|\d[KM]?A(?![A-Z])/;
  function material(line: string, main: boolean) {
    const direct = line.includes(owner);
    const words = line.replaceAll(owner, '');
    if (line.split(owner).length > 2) return true;
    // Permit a table header or row only as a complete structural line.
    // A sentence beside a table still has to be accounted for.
    if (main) {
      if (/^[.?]?(?:OPERAT[IL]NGQUANT[IL]TY|NOM[IL]NA[IL]BATTERY)(?:[A-Z]+-?\d+)+[.?]?$/.test(line))
        return false;
      if (
        /^(?:(?:\d+V)?(?:RATEDPOWER(?:\/\d+V)?|EXAMP[IL]E[IL]OAD|RATEDCHARG(?:E|[IL]NG)CURRENT))[?]?(?:\d+(?:\.\d+)?[MK]?[WA][?]?)+$/.test(
          line,
        )
      )
        return false;
    }
    if (separate(line)) return false;
    // Ignore only independently scoped material. A second clause or
    // competing class reopens attribution instead of inheriting an exclusion.
    if (/^(?:S[IL]GNA[IL]W[IL]R[IL]NG)(?:J\d+(?:AND)?)+[.]?$/.test(words)) return false;
    if (power && nominal) {
      const classes = [...words.matchAll(/(\d+(?:\.\d+)?)V/g)];
      if (
        classes.length === 1 &&
        Number(classes[0]![1]) !== Number(nominal) &&
        /^(?:AT|FOR|NOM[IL]NA[IL]|BATTERY|TEMPORARY)?\d+(?:\.\d+)?V(?![0-9])[^.?]*[.]?$/.test(words)
      )
        return false;
    }
    const hasPower = /POWER|\d+[KM]?W/.test(words);
    const hasCurrent = /CURRENT|\d+[KM]?A(?![A-Z])/.test(words);
    if (
      (power ? hasCurrent && !hasPower : hasPower && !hasCurrent) &&
      !/[.?].+|NAMEP[IL]ATE|RAT[IL]NG/.test(words)
    )
      return false;
    return direct || quantity.test(words) || (power && !!nominal && unitAt(words, nominal));
  }
  return { positive, material };
}

const headingFor = (owner: string, line: string) =>
  line.startsWith(owner) &&
  /^(?:[IL./-]?F[IL]NA[IL]NOTES|[IL./-]?NOTES|$)[.]?$/.test(line.slice(owner.length));

export function restrictionFailure({ model, quantity, nominal, primary, pages, notes }: Study) {
  const power = quantity === 'charge_power_limit';
  if (!power && quantity !== 'rated_charge_current')
    return 'No supported comparison for this table quantity.';
  const owner = fold(model);
  if (!owner) return 'Missing model for applicability.';
  const account = scope(owner, power, nominal);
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
    const underHeading =
      headingFor(owner, page[0]!) && !(origin === key && page.some((l) => /COLUMN/.test(l)));
    const applies = lines.some((line) => account.positive(line, underHeading));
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
      if (
        siblingLimit &&
        siblingLimit === amount?.[1] &&
        !line.includes(owner) &&
        /^ABOVE\d+DEGCAMB[IL]ENT[?.,]?[IL]IMIT\d+VCHARG[IL]NGPOWERTO\d+(?:\.\d+)?W[.]?$/.test(line)
      ) {
        siblingLimit = '';
        continue;
      }
      siblingLimit = '';
      if (line === page[0] && headingFor(owner, line)) continue;
      if (
        !account.positive(line, headingFor(owner, page[0]!)) &&
        account.material(line, origin === key)
      ) {
        const subject = power ? nominal + ' V rated charging power' : 'rated charging current';
        return (
          'Page ' +
          origin.split('/').at(-1) +
          ', printed line ' +
          (page.indexOf(line) + 1) +
          '. Does this statement change ' +
          subject +
          ' for ' +
          model +
          '? Resolve the additional scope before use.'
        );
      }
    }
  }
}
