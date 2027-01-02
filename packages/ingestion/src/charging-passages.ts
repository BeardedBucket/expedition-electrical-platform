import type { DocumentBlock, QualifiedFactEvidence } from './production-contracts.js';
import { artifactDigest } from './production-contracts.js';
import type { ConsumerMeaning } from './consumer-rating-meaning.js';
import type { ProductInterfaceScope } from './product-interface-scope.js';

type Conditions = ConsumerMeaning['conditions'];
type Statement = {
  meaning: ConsumerMeaning;
  evidence: QualifiedFactEvidence[];
  literal: string;
  locator: string;
  conflict?: boolean;
};
const text = (key: string, value: string) => ({ key, value, unit: 'text' });
// Parse only complete source-owned clauses on one page. The caller has
// established the exact publication, commercial identity and function. Neither
// a cover family nor an adjacent table row proves an operating instruction.
export function chargingPassages(
  blocks: readonly DocumentBlock[],
  scope: Pick<ProductInterfaceScope, 'role' | 'identity_evidence' | 'evidence'>,
  model: string,
  part?: string,
) {
  const owned = scope.identity_evidence.some((e) =>
    [model, part].includes(e.text.trim().replace(/:$/, '')),
  );
  if (!owned) return [];
  const pages = new Map<string, DocumentBlock[]>();
  for (const b of blocks) {
    const m = /^(\/pdf\/page\/\d+)\/text\/\d+$/.exec(b.locator.path ?? '');
    if (!m || b.kind !== 'text_block' || !b.content) continue;
    const lines = pages.get(m[1]!) ?? [];
    lines.push(b);
    pages.set(m[1]!, lines);
  }
  const rows: Statement[] = [];
  const unscoped: Statement[] = [];
  const compact = (line: string) =>
    line.normalize('NFKC').replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
  const labels = [...pages.values()].flatMap((lines) =>
    lines.flatMap((l, i) =>
      /^model name\s*:?$/i.test(l.content!.trim()) ? [lines[i + 1]?.content?.trim()] : [],
    ),
  );
  for (const lines of pages.values()) {
    const segments = lines.map((l) => compact(l.content!));
    const body = segments.join(' ');
    // Keep every intersecting block, including line-wrapped units and notes.
    function add(begin: number, end: number, meaning: ConsumerMeaning) {
      let pos = 0;
      const located = lines.filter((_b, i) => {
        const start = pos;
        pos += segments[i]!.length + 1;
        return start < end && pos > begin;
      });
      const locator = located[0]?.locator.path;
      if (!locator) return;
      const evidence = located.map((b, i): QualifiedFactEvidence => ({
        role: i === 0 ? 'value' : 'qualifier',
        block_id: b.id,
        locator: b.locator,
        text: b.content!,
      }));
      rows.push({ meaning, evidence, literal: located.map((b) => b.content!).join('\n'), locator });
    }
    if (
      scope.role === 'battery' &&
      labels.length === 1 &&
      labels[0] === model &&
      /^charging\s+cycle applications?\s*:/i.test(body)
    ) {
      const m =
        /^charging\s+cycle applications?\s*:\s*apply constant voltage charge at\s+\d+(?:\.\d+)?\s*VPC\s*[-–—]\s*\d+(?:\.\d+)?\s*VPC\s*\((\d+(?:\.\d+)?)\s*(?:to|[-–])\s*(\d+(?:\.\d+)?)\s*volts?\s+for\s+(\d+(?:\.\d+)?)\s*V\s+monobloc\)\s+at\s+(-?\d+(?:\.\d+)?)\s*°C\./i.exec(
          body,
        );
      if (!m || !(Number(m[1]) > 0 && Number(m[2]) >= Number(m[1]) && Number(m[3]) > 0)) continue;
      const conditions = [
        { key: 'reference_temperature_c', value: Number(m[4]), unit: 'degC' },
        { key: 'monobloc_class_v', value: Number(m[3]), unit: 'V' },
      ];
      const base = {
        mode: 'charge',
        domain: 'dc',
        basis: 'recommended',
        direction: 'input',
        conditions,
      } as const;
      add(0, m[0].length, {
        ...base,
        target: 'battery.cycle_voltage_v',
        quantity: 'cycle_charge_voltage_window',
        unit: 'V',
        value: { min: Number(m[1]), max: Number(m[2]) },
        review: 'cycle_voltage',
      });
      const clause =
        /^ the initial charging current should be set (?:(?:at|to) )?(?:less than|below|<)\s*C\s*\/\s*(\d+(?:\.\d+)?)\s*(?:Amps?|A)\./i.exec(
          body.slice(m[0].length),
        );
      if (clause && Number(clause[1]) > 0 && body.match(/initial charging current/gi)?.length === 1)
        add(0, m[0].length + clause[0].length, {
          ...base,
          target: 'battery.initial_charge_lt_c_over_h',
          quantity: 'initial_charge_current_lt_c_over',
          unit: 'h',
          value: Number(clause[1]),
          review: 'cycle_divisor',
        });
    }
    if (scope.role === 'charger') {
      // A general starter-control section is distinct from a model-specific
      // maximum table. Explicitly qualified model sections need their own proof.
      if (
        !/\b(?:working logic|connect the battery charger to a starter battery)\b/i.test(body) ||
        /\b(?:models?|except|only for|variants?)\b/i.test(body)
      )
        continue;
      for (const m of body.matchAll(
        /\b(traditional|conventional|smart)\s+(?:DC\s+)?alternator\s*\(IGN connection (not )?required\):\s*the starter battery begins charging the auxiliary battery when its voltage reaches\s+(\d+(?:\.\d+)?)\s*V\s*(?:&|for)\s*(\d+(?:\.\d+)?)\s*s(?:econds?)? and stops charging when the voltage drops to\s+(\d+(?:\.\d+)?)\s*V\./gi,
      )) {
        const start = Number(m[3]),
          stop = Number(m[5]),
          delay = Number(m[4]);
        if (!(start > stop && stop > 0 && delay > 0)) continue;
        // Install chapters may repeat the same thresholds without identifying
        // a subject. Only an exact controller or a named family including the
        // reviewed model's output class can originate them.
        const family =
          /(\d+(?:A\s*\/\s*\d+)*)A\s+DC-DC battery charger begins to charge the auxiliary battery/i.exec(
            body,
          );
        const control = scope.evidence.find(
          (e) =>
            (!!part && e.text.endsWith('(' + part + ')')) || e.text.endsWith('(' + model + ')'),
        );
        const amperage = control && /^(\d+)A\s+DC-DC battery charger/i.exec(control.text)?.[1];
        const owner = family && amperage && family[1]!.split(/A\s*\/\s*/).includes(amperage);
        const direct = segments.some(
          (s) =>
            s === 'Working Logic for ' + model || (!!part && s === 'Working Logic for ' + part),
        );
        if (
          segments.some(
            (s) =>
              /^working logic for /i.test(s) &&
              ![model, part].includes(s.slice('Working Logic for '.length)),
          )
        )
          continue;
        if (family && !owner) continue;
        if (!owner && !direct && !/connect the battery charger to a starter battery/i.test(body))
          continue;
        const common: Conditions = [
          text('alternator_type', /^smart$/i.test(m[1]!) ? 'smart' : 'conventional'),
          { key: 'ign_required', unit: 'boolean', value: !m[2] },
        ];
        const begin = rows.length;
        for (const [quantity, value, conditions] of [
          [
            'charger_start_voltage',
            start,
            [...common, { key: 'minimum_duration_s', unit: 's', value: delay }],
          ],
          ['charger_stop_voltage', stop, common],
        ] as const)
          add(m.index, m.index + m[0].length, {
            quantity,
            target:
              quantity === 'charger_start_voltage'
                ? 'controller.charger_start_v'
                : 'controller.charger_stop_v',
            value,
            unit: 'V',
            mode: 'charging',
            direction: 'input',
            domain: 'dc',
            basis: 'operating',
            conditions: [...conditions],
            review: 'starter_logic',
          });
        if (!owner && !direct) unscoped.push(...rows.splice(begin));
        else if (owner)
          for (const row of rows.slice(begin)) {
            const section = lines.find((b) =>
              /DC-DC battery charger begins to charge/i.test(b.content!),
            );
            if (section)
              row.evidence.push({
                role: 'applicability',
                block_id: section.id,
                locator: section.locator,
                text: section.content!,
              });
          }
      }
    }
    if (scope.role === 'solar_charge_controller') {
      const start = body.indexOf('Your ' + model + ' controller');
      if (start < 0) continue;
      const section = body.slice(start);
      const end = /for sealed batteries, do not install the jumper\./i.exec(section);
      if (!end) continue;
      const statement = section.slice(0, end.index + end[0].length);
      const family = statement.match(/to change your ([\w-]+) controller/i)?.[1];
      if (
        !statement.startsWith(
          'Your ' + model + ' controller is supplied set to the "SEALED" charging profile',
        ) ||
        !/the "FLOODED" setting includes equalization charging\./i.test(statement) ||
        !/to change your [\w-]+ controller to the "FLOODED" setting, [^.]*\binstall the (?:supplied )?jumper\b/i.test(
          statement,
        ) ||
        !family ||
        !(model === family || (family.includes('-') && model.startsWith(family + '-'))) ||
        /\b(?:do not|never) install\b/i.test(
          statement.slice(0, statement.toLowerCase().lastIndexOf('for sealed batteries')),
        ) ||
        /\b(?:except|unless|instead|other models|only for)\b/i.test(statement)
      )
        continue;
      for (const installed of [true, false]) {
        const conditions: Conditions = [text('jumper_state', installed ? 'installed' : 'removed')];
        if (installed)
          conditions.push({ key: 'includes_equalization', value: true, unit: 'boolean' });
        add(start, start + statement.length, {
          quantity: 'charge_program_by_jumper',
          target: 'controller.charge_program',
          value: installed ? 'flooded' : 'sealed',
          unit: 'text',
          mode: 'charging',
          direction: 'output',
          domain: 'dc',
          basis: 'descriptive',
          conditions,
          review: 'program_alternative',
        });
      }
    }
  }
  // Duplicate paragraphs are corroboration inside one publication. Retain
  // every locator. A competing threshold or required signal is not a vote.
  for (const repeat of unscoped) {
    const primary = rows.filter(
      (s) =>
        s.meaning.quantity === repeat.meaning.quantity &&
        s.meaning.conditions[0]?.value === repeat.meaning.conditions[0]?.value,
    );
    if (primary.some((s) => artifactDigest(s.meaning) === artifactDigest(repeat.meaning)))
      rows.push(repeat);
    else
      for (const row of primary) {
        row.conflict = true;
        row.evidence.push(...repeat.evidence);
      }
  }
  const merged = new Map<string, Statement>();
  for (const row of rows) {
    const id = artifactDigest(row.meaning);
    const prior = merged.get(id);
    if (prior) prior.evidence.push(...row.evidence);
    else merged.set(id, row);
  }
  const result = [...merged.values()];
  for (const a of result)
    if (
      result.some(
        (b) =>
          a !== b &&
          a.meaning.quantity === b.meaning.quantity &&
          a.meaning.conditions[0]?.value === b.meaning.conditions[0]?.value,
      )
    )
      a.conflict = true;
  return result;
}
