import type { QualifiedFactArtifact } from './production-contracts.js';
import type { SourceRatingQualifiers } from './semantic-rules.js';
import { parseExactUnitValue } from './units.js';
import { tolerance } from './engineering-rating-meaning.js';
import { isDeclaredStc } from './pdf-note-ownership.js';
import { panelQuantity } from './pdf-module-schedule.js';
import { STRUCTURED_RATING, panelIscNote, voltageOwner } from './structured-rating.js';
import { canonicalEngineeringTargetDefinitions } from '@expedition/engineering-core';

type Meaning = {
  target: string;
  value: number | { min: number; max: number } | number[];
  scope: SourceRatingQualifiers;
  question?: string;
};

/** Interpret the quantity in the already qualified cell. Scope here is
 * publication scope only. None of these qualified records are unconditional
 * inputs to a port, a bank, a controller or a configured AC service. */
export function scheduleRating(fact: QualifiedFactArtifact): Meaning | undefined {
  const { metadata: m } = fact;
  if (
    fact.human_source ||
    !fact.document_extraction ||
    m.derivation ||
    m.derived_value !== undefined ||
    typeof m.raw_value !== 'string' ||
    !fact.evidence?.some(
      (e) =>
        e.role === 'value' &&
        e.locator?.path &&
        e.source_reference?.digest === fact.source_capture.digest,
    )
  )
    return;
  const label = m.source_label?.trim().replace(/:\s*$/, '').replace(/\s+/g, ' ') ?? '';
  const raw = [m.raw_value, m.source_unit].filter(Boolean).join(' ').trim();
  const qualifiers = fact.evidence.flatMap((e) =>
    e.role === 'qualifier' && e.text ? [e.text] : [],
  );
  const conditions = [label, ...qualifiers, ...(m.conditions ?? [])];
  const propose = (
    target: string,
    value: Meaning['value'],
    scope: SourceRatingQualifiers = {},
    question?: string,
  ): Meaning => ({
    target,
    value,
    scope: { ...scope, source_conditions: [...new Set(conditions)] },
    question,
  });
  const scalar = (
    target: string,
    scope: SourceRatingQualifiers = {},
    text = raw,
    question?: string,
  ) => {
    const n = parseExactUnitValue(text);
    if (!n || n.unit.dimension !== canonicalEngineeringTargetDefinitions[target]?.dimension) return;
    const value = n.unit.toCanonical(n.value);
    if (!Number.isFinite(value) || value <= 0) return;
    if (text !== raw) conditions.push(raw);
    return propose(target, value, scope, question);
  };
  const section = (re: RegExp) => qualifiers.some((q) => re.test(q));
  const electrical = section(/^electrical(?: specifications| parameters)?$/i);
  const output = section(/^output$/i);
  const input = section(/^input$/i);
  const rated = { rating_basis: 'rated' } as const;
  const maximum = { rating_basis: 'maximum' } as const;
  const dcInput = { electrical_domain: 'dc', direction: 'input' } as const;
  const acOutput = { electrical_domain: 'ac', direction: 'output' } as const;
  const ac = output && section(/^ac output connections$/i) && section(/\bVAC\b/i);
  // Interpret only structurally owned cells. These rules must not change a
  // historical schedule's meaning, or promote a short title into a model.
  if (fact.evidence.some((e) => e.role === 'context' && e.note === STRUCTURED_RATING)) {
    const measured = /^(\d+(?:\.\d+)?)\s*(A|V|VA|W|Hz)$/i.exec(raw);
    const rest = label.replace(/\s*\(\d+\)$/, '');
    const switchScope =
      m.applicability.kind === 'unresolved' &&
      section(/\bsystem (?:on\s*\/\s*off|disconnect) switch\b/i);
    if (switchScope && /^max(?:imum)?\.? continuous (?:load )?current\s*\*?$/i.test(label))
      return scalar(
        'switch.contact_current_a',
        { rating_basis: 'continuous' },
        raw,
        'Does the stated current apply in the selected direction at the proposed loading and temperature? Check the full footnote before use.',
      );
    const peak = /^peak current\s*\((?:during |for )?(\d+(?:\.\d+)?)\s*(?:s|seconds?)\)$/i.exec(
      label,
    );
    if (peak && switchScope && Number(peak[1]) > 0)
      return scalar(
        'switch.contact_current_a',
        { rating_basis: 'peak', duration: peak[1] + ' s' },
        raw,
        'Which loading direction and recovery interval apply to this timed peak?',
      );
    if (
      m.applicability.kind === 'unresolved' &&
      section(/^(?:product|product model|part number)$/i)
    ) {
      const limit = /^(≤|<=|<)?\s*(\d+(?:\.\d+)?)\s*(A|V)$/.exec(raw);
      if (!limit || !Number.isFinite(Number(limit[2])) || Number(limit[2]) <= 0) return;
      const n = Number(limit[2]);
      conditions.push(raw);
      const comparison = limit[1]
        ? {
            comparison: limit[1] === '<' ? ('less_than' as const) : ('less_than_or_equal' as const),
          }
        : {};
      const marking = qualifiers.find((t) => /^\d+(?:\.\d+)?\s*A\s+(?:\w+[- ]+)*fuse$/i.test(t));
      if (!marking) return;
      if (/^current rating$/i.test(label) && limit[3] === 'A' && Number.parseFloat(marking) === n)
        return propose(
          'protection.nominal_current',
          n,
          comparison,
          'Does the separate product marking establish nominal current? The table ceiling alone cannot do so.',
        );
      if (/^voltage rating$/i.test(label) && limit[3] === 'V')
        return propose(
          'protection.voltage_rating',
          n,
          comparison,
          'Confirm the electrical domain and reconcile every strict boundary before using this voltage rating.',
        );
      if (/^interrupt(?:ing)? capacity$/i.test(label) && limit[3] === 'A')
        return propose(
          'protection.breaking_capacity',
          n,
          comparison,
          'At which test voltage, electrical domain and fault conditions is the interrupt capacity stated?',
        );
      return;
    }
    if (/^max(?:imum)?\.? input current$/i.test(label) && section(/\bunlimited source\b/i))
      return scalar(
        'electrical.input_current_a',
        { direction: 'input', ...maximum },
        raw,
        'Is this the draw from an unlimited source? The note excludes using it as the PV input limit.',
      );
    if (/^max(?:imum)?\.? input short[- ]circuit current$/i.test(label) && panelIscNote(qualifiers))
      return scalar('electrical.input_current_a', { ...dcInput, ...maximum });
    if (/^max(?:imum)?\.? continuous current$/i.test(label) && section(/\bswitch$/i))
      return scalar('switch.contact_current_a', { rating_basis: 'continuous' });
    if (/^(?:one|\d+) minute rating$/i.test(label) && section(/\bswitch$/i))
      return scalar(
        'switch.contact_current_a',
        { duration: label.split(' ')[0].replace(/^one$/i, '1') + ' min' },
        raw,
        'Which recovery time and repetition limit apply to this timed contact rating?',
      );
    if (/^cranking rating$/i.test(label) && section(/\bswitch$/i))
      return scalar(
        'switch.contact_current_a',
        rated,
        raw,
        'What cranking duration and recovery does this contact rating permit?',
      );
    if (/^(?:current draw|current consumption|input current)\s*\(?(?:A|Amps?)\)?$/i.test(label)) {
      if (!/^\d+(?:\.\d+)?$/.test(raw)) return;
      return scalar('electrical.input_current_a', { direction: 'input' }, raw + ' A');
    }
    if (/^max(?:imum)?\.? rated charg(?:e|ing) current$/i.test(label)) {
      const inconsistent = qualifiers.some((q) => {
        const pair =
          /^([+-]?\d+(?:\.\d+)?)\s*°F\s+to\s+([+-]?\d+(?:\.\d+)?)\s*°F\s*\(([+-]?\d+(?:\.\d+)?)\s*°C\s+to\s+([+-]?\d+(?:\.\d+)?)\s*°C\)/i.exec(
            q,
          );
        return (
          pair &&
          (Number(pair[1]) !== (Number(pair[3]) * 9) / 5 + 32 ||
            Number(pair[2]) !== (Number(pair[4]) * 9) / 5 + 32)
        );
      });
      return scalar(
        'electrical.charge_current_a',
        { rating_basis: 'rated_maximum', direction: 'output' },
        raw,
        inconsistent
          ? 'The operating temperature endpoints disagree between °F and °C. Which full-load range and derating boundary apply to this maximum?'
          : undefined,
      );
    }
    const atCurrent = /^(\d+(?:\.\d+)?\s*W)\s*(?:@|at)\s*(\d+(?:\.\d+)?)\s*A$/i.exec(raw);
    if (/^max(?:imum)?\.? input power$/i.test(label) && atCurrent && Number(atCurrent[2]) > 0)
      return scalar(
        'electrical.rated_power_w',
        { direction: 'input', ...maximum },
        atCurrent[1],
        'Which current operating point governs this maximum input power? Do not use it as an output limit.',
      );
    const idle = /^<\s*(\d+(?:\.\d+)?\s*(?:mA|A))$/.exec(raw);
    if (/^no[- ]load current(?: consumption)?$/i.test(label) && idle)
      return scalar(
        'electrical.idle_current_a',
        { direction: 'input', comparison: 'less_than' },
        idle[1],
        'Which supply side and idle configuration own this strict no-load bound?',
      );
    const range = /^(\d+(?:\.\d+)?)\s*(V|Hz)?\s*(?:[-–]|to)\s*(\d+(?:\.\d+)?)\s*(V|Hz)$/i.exec(raw);
    const side = /^(?:(ac|dc) )?(input|output) (voltage|frequency) range$/i.exec(label);
    if (side && range) {
      if (
        (range[2] && range[2] !== range[4]) ||
        Number(range[1]) >= Number(range[3]) ||
        !Number.isFinite(Number(range[3])) ||
        /^voltage$/i.test(side[3]) !== /^V$/i.test(range[4])
      )
        return;
      const direction = /^input$/i.test(side[2]) ? 'input' : 'output';
      const owner = voltageOwner(qualifiers, m.raw_identifier);
      const dc =
        /^voltage$/i.test(side[3]) &&
        (owner === 'charger' || (owner === 'solar' && direction === 'input'));
      return propose(
        /^voltage$/i.test(side[3])
          ? 'electrical.' + direction + '_voltage_v'
          : 'electrical.frequency_hz',
        { min: Number(range[1]), max: Number(range[3]) },
        {
          direction,
          ...(side[1]
            ? { electrical_domain: /ac/i.test(side[1]) ? 'ac' : 'dc' }
            : dc
              ? { electrical_domain: 'dc' }
              : {}),
        },
      );
    }
    const temps =
      /^(?:cont\.?|continuous) output power at ([+-]?\d+(?:\.\d+)?)\s*°C(?: \(([+-]?\d+(?:\.\d+)?)\s*°F\))?$/i.exec(
        rest,
      );
    if (section(/^inverter$/i) && temps && measured) {
      const c = Number(temps[1]);
      if (!Number.isFinite(c) || c < -273.15 || (temps[2] && Number(temps[2]) !== (c * 9) / 5 + 32))
        return;
      return scalar(
        /^VA$/i.test(measured[2])
          ? 'electrical.apparent_power_va'
          : 'electrical.continuous_power_w',
        { ...acOutput, rating_basis: 'continuous', temperature_context: temps[1] + ' °C' },
      );
    }
    if (section(/^inverter$/i) && /^peak power$/i.test(label))
      return scalar(
        'electrical.peak_power_w',
        { ...acOutput, rating_basis: 'peak' },
        raw,
        'What is the allowed peak duration and recovery cycle?',
      );
    if (section(/^charger$/i) && /^charge current (?:house|starter) battery$/i.test(rest))
      return scalar('electrical.charge_current_a', { direction: 'output' });
    if (section(/^inverter$/i) && /^ac output (?:frequency|voltage)$/i.test(label)) {
      const volts = /voltage/i.test(label);
      const band = tolerance(volts ? raw.replace(/V\s*±/i, 'VAC ±') : raw, volts ? 'VAC' : 'Hz');
      if (!band) return;
      conditions.push(raw);
      return propose(
        volts ? 'electrical.output_voltage_v' : 'electrical.frequency_hz',
        band.value,
        acOutput,
      );
    }
  }
  if (section(/^specifications:?$/i)) {
    // Published positive-supply limits and typical rail values describe
    // different operating points. Neither proves a usable voltage interval.
    const positive = /^positive up to (\d+(?:\.\d+)?\s*V)DC$/i.exec(raw);
    if (/^supply voltage$/i.test(label) && positive)
      return scalar('electrical.input_voltage_v', { ...dcInput, ...maximum }, positive[1]);
    if (/^typical supply voltage$/i.test(label))
      return scalar(
        'electrical.input_voltage_v',
        { direction: 'input' },
        raw,
        'Is this typical supply point applicable to the selected source? It does not specify operating limits.',
      );
    if (/^weight$/i.test(label)) return scalar('weight_kg', {}, raw.replace(/\blb\.$/i, 'lb'));
    const outlet = /^(\d+(?:\.\d+)?\s*(?:A|amps?)) \(fuse protected\)$/i.exec(raw);
    if (/^maximum single individual outlet current$/i.test(label) && outlet)
      return scalar(
        'electrical.output_current_a',
        { ...maximum, direction: 'output' },
        outlet[1],
        'Which fuse-protected outlet and duty apply? The shared total remains an independent limit.',
      );
    if (/^maximum total current$/i.test(label))
      return scalar(
        'electrical.output_current_a',
        maximum,
        raw,
        'Which output group shares the total? Do not apply this aggregate limit to an individual outlet.',
      );
  }
  const operating =
    /^([-+–−]?\d+(?:\.\d+)?)\s*(?:°C)?\s*(?:to|–)\s*([+-]?\d+(?:\.\d+)?)\s*°C(?:\s*\(power automatically derated above ([+-]?\d+(?:\.\d+)?)\s*°C\))?$/i.exec(
      raw,
    );
  if (/^operating temperature(?: range)?$/i.test(label) && operating) {
    const min = Number(operating[1].replace(/[–−]/, '-')),
      max = Number(operating[2]);
    if (
      !Number.isFinite(max) ||
      min < -273.15 ||
      max < min ||
      (operating[3] && !(Number(operating[3]) >= min && Number(operating[3]) < max))
    )
      return;
    conditions.push(raw);
    return propose('thermal.operating_temperature_range_c', { min, max });
  }

  // A test-rate cell on a battery card is a nameplate capacity at that
  // rate, not usable capacity or a maximum discharge current.
  const rate = /^(\d+(?:\.\d+)?\s*Ah)\s*(?:@|at)\s*(\d+(?:\.\d+)?)\s*[- ]?(?:h|hrs?|hours?)$/i.exec(
    raw,
  );
  if (/^capacity$/i.test(label) && rate && Number(rate[2]) > 0 && section(/^battery$/i))
    return scalar('battery.nominal_capacity_ah', { ...rated, product_role: 'battery' }, rate[1]);
  if (section(/^battery models$/i)) {
    const battery = { ...rated, product_role: 'battery' } as const;
    if (/^energy$/i.test(label)) return scalar('battery.nominal_energy_wh', battery);
    if (/^capacity\s+[1-9]\d*\s*hrs?$/i.test(label))
      return scalar('battery.nominal_capacity_ah', battery);
  }
  const current =
    /^(max(?:imum)?|peak) (charge|discharge) current \(([1-9]\d* (?:seconds?|minutes?|hours?))\)$/i.exec(
      label,
    );
  if (current) {
    const rms = /\s+RMS$/i.test(raw);
    return scalar(
      'electrical.' + current[2].toLowerCase() + '_current_a',
      {
        rating_basis: /peak/i.test(current[1]) ? 'peak' : 'maximum',
        duration: current[3],
        ...(rms ? { measurement_basis: 'rms' } : {}),
      },
      raw.replace(/\s+RMS$/i, ''),
    );
  }

  const panel = panelQuantity(label);
  if (panel && section(/^electrical data\b/i)) {
    const unit = panel === 'pmax' ? 'W' : panel === 'voc' || panel === 'vmp' ? 'V' : 'A';
    const value =
      /^\d+(?:\.\d+)?$/.test(raw) && /\((?:Wp|V|A)\)$/i.test(label)
        ? raw + ' ' + unit
        : raw.replace(/Wp$/, 'W');
    const target =
      panel === 'pmax'
        ? 'electrical.rated_power_w'
        : panel === 'voc'
          ? 'electrical.pv_open_circuit_voltage_v'
          : panel === 'vmp'
            ? 'electrical.output_voltage_v'
            : 'electrical.output_current_a';
    // Isc has a separate consumer. Never offer it as a carrying current.
    return scalar(
      target,
      { direction: 'output', electrical_domain: 'dc' },
      value,
      panel === 'isc'
        ? 'Which generating terminals own this short-circuit test point? Keep it separate from operating current.'
        : !qualifiers.some(isDeclaredStc) && !m.alternative_interpretations?.length
          ? 'Which reference conditions own this PV row?'
          : undefined,
    );
  }
  if (/^rated (?:charg(?:e|ing)|discharg(?:e|ing)) current$/i.test(label) && electrical)
    return scalar(
      /^rated dis/i.test(label) ? 'electrical.discharge_current_a' : 'electrical.charge_current_a',
      rated,
    );
  const pvPower = /^(\d+(?:\.\d+)?\s*W)\s*\/\s*(\d+(?:\.\d+)?)\s*V$/i.exec(raw);
  if (electrical && /^pv rated charge power$/i.test(label) && pvPower && Number(pvPower[2]) > 0)
    return scalar(
      'electrical.rated_power_w',
      { ...rated, battery_voltage_v: Number(pvPower[2]) },
      pvPower[1],
    );
  if (/^max\.? pv open circuit voltage$/i.test(label))
    return scalar('electrical.input_voltage_v', { direction: 'input', ...maximum });
  if (/^rated battery \(output\) current$/i.test(label))
    return scalar('electrical.output_current_a', { direction: 'output', ...rated });
  if (/^max(?:imum)? input voltage$/i.test(label))
    return scalar('electrical.input_voltage_v', { direction: 'input', ...maximum });
  if (/^recommended max (?:panel )?voc at stc$/i.test(label))
    return scalar(
      'electrical.input_voltage_v',
      { direction: 'input' },
      raw,
      'Is this STC design recommendation applicable to the proposed panel? Do not substitute it for the absolute limit.',
    );
  if (/^min(?:imum)? battery voltage for operation$/i.test(label))
    return scalar(
      'electrical.connected_battery_voltage_range_v',
      {},
      raw,
      'Which upper limit completes this connected-battery operating range?',
    );
  if (/^max(?:imum)? input short circuit current$/i.test(label))
    return scalar(
      'electrical.input_current_a',
      { direction: 'input', ...maximum },
      raw,
      'Does the printed short-circuit limit constrain panel Isc? Keep unlimited-source draw separate.',
    );
  if (/^max(?:imum)? input current$/i.test(label))
    return scalar('electrical.input_current_a', { direction: 'input', ...maximum });
  if (/^rated charging current$/i.test(label)) return scalar('electrical.charge_current_a', rated);
  if (/^rated continuous dc input current$/i.test(label))
    return scalar('electrical.input_current_a', { ...dcInput, rating_basis: 'continuous' });
  if ((output && section(/^dc voltage$/i)) || (output && /^dc voltage$/i.test(label))) {
    const scope = { ...rated, direction: 'output', electrical_domain: 'dc' } as const;
    if (/^dc voltage$/i.test(label)) return scalar('electrical.output_voltage_v', scope);
    if (/^rated current$/i.test(label)) return scalar('electrical.output_current_a', scope);
    if (/^rated power$/i.test(label)) return scalar('electrical.output_power_w', scope);
  }
  if (
    /^(?:dc input voltage(?: range)?|input voltage range|controller working voltage range)$/i.test(
      label,
    ) ||
    (input && /^voltage range$/i.test(label))
  ) {
    const range =
      /^(?:[a-z]:\s*)?(\d+(?:\.\d+)?)\s*(?:V(?:DC)?)?\s*[–~−-]\s*(\d+(?:\.\d+)?)\s*V(DC)?$/i.exec(
        raw,
      );
    if (!range || !Number.isFinite(Number(range[2])) || Number(range[1]) >= Number(range[2]))
      return;
    const dc = range[3] || /^dc /i.test(label);
    return propose(
      'electrical.input_voltage_v',
      { min: Number(range[1]), max: Number(range[2]) },
      dc ? dcInput : /controller/i.test(label) ? {} : { direction: 'input' },
    );
  }
  const watts = /^(\d+(?:\.\d+)?\s*(?:W|Watts?))\s*@\s*([+-]?\d+(?:\.\d+)?)\s*°C$/i.exec(raw);
  const power = /^(continuous|peak) power rating(?: \(([1-9]\d* minutes?)\))?$/i.exec(label);
  if (electrical && power && watts && Number(watts[2]) >= -273.15) {
    const peak = /peak/i.test(power[1]);
    if (!peak && power[2]) return;
    return scalar(
      peak ? 'electrical.peak_power_w' : 'electrical.continuous_power_w',
      {
        rating_basis: peak ? 'peak' : 'continuous',
        ...(power[2] ? { duration: power[2] } : {}),
        temperature_context: watts[2] + ' °C',
      },
      watts[1],
    );
  }
  // Printed alternatives are neither a tolerance interval nor an installed
  // setting. Retain both ordered lists and the pairing note for review.
  if (electrical && m.alternative_interpretations?.length) {
    const pair =
      /^(\d+(?:\.\d+)?)\s*(V|Hz)?\s+or\s+(\d+(?:\.\d+)?)\s*(V|Hz)\s*(?:±|\+\/[–-])\s*(\d+(?:\.\d+)?)%$/i.exec(
        raw,
      );
    if (!pair || (pair[2] && pair[2] !== pair[4]) || Number(pair[5]) >= 100) return;
    const volts = /^ac output voltage \(rms\)\*$/i.test(label) && /^V$/i.test(pair[4]);
    if (!volts && !(/^ac output frequency\*$/i.test(label) && /^Hz$/i.test(pair[4]))) return;
    const values = [Number(pair[1]), Number(pair[3])];
    if (values[0] === values[1] || !values.every((v) => Number.isFinite(v) && v > 0)) return;
    conditions.push(raw);
    return propose(
      volts
        ? 'electrical.ac_output_voltage_options_v'
        : 'electrical.ac_output_frequency_options_hz',
      values,
      acOutput,
    );
  }
  if (
    output &&
    /^continuous output power(?: \(at power factor\s*=\s*\d+(?:\.\d+)?\))?$/i.test(label)
  )
    return scalar('electrical.output_power_w', {
      direction: 'output',
      rating_basis: 'continuous',
      ...(ac ? acOutput : {}),
    });
  if (output && /^maximum output current$/i.test(label))
    return scalar('electrical.output_current_a', {
      direction: 'output',
      ...maximum,
      ...(ac ? acOutput : {}),
    });
  if (output && /^surge output power$/i.test(label))
    return scalar('electrical.peak_power_w', {
      direction: 'output',
      rating_basis: 'surge',
      ...(ac ? acOutput : {}),
    });
  if (input && /^maximum dc input current$/i.test(label))
    return scalar('electrical.input_current_a', { ...maximum, ...dcInput });
  if (input && /^dc input current at no load$/i.test(label)) {
    const limit = /^<\s*(\d+(?:\.\d+)?\s*(?:mA|A))$/.exec(raw);
    // The published strict bound says nothing about the duration of idle
    // operation, nor measured consumption at a selected duty cycle.
    return limit
      ? scalar('electrical.idle_current_a', { ...dcInput, comparison: 'less_than' }, limit[1])
      : undefined;
  }
  if (input && /^nominal dc input voltage$/i.test(label))
    return scalar('electrical.input_voltage_v', { rating_basis: 'nominal', ...dcInput });
  if (output && /^(?:output voltage|output frequency)$/i.test(label)) {
    const volts = /voltage/i.test(label);
    const band = tolerance(raw, volts ? 'VAC' : 'Hz');
    if (!band) return;
    conditions.push(raw);
    return propose(
      volts ? 'electrical.output_voltage_v' : 'electrical.frequency_hz',
      band.value,
      volts || ac ? acOutput : { direction: 'output' },
    );
  }
}
