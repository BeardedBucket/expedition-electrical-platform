import { canonicalEngineeringTargetDefinitions } from './engineering-property-definitions.js';

/** Conservative suggestion/save guard, not a publisher or product approval.
 * Uses the selected assertion, never brand/model guesses or neighboring facts.
 * Unit conversion proves dimensional compatibility only; role/domain/direction
 * must be asserted by this statement. Unknown meaning withholds a suggestion. */
export function assertEngineeringTargetMeaning(
  target: string,
  value: unknown,
  sourceDimension: string | undefined,
  label: string,
  wording: string,
) {
  const targetDimension = canonicalEngineeringTargetDefinitions[target]?.dimension;
  if (!targetDimension) throw Error('Unknown authoritative engineering target');
  if (
    sourceDimension &&
    targetDimension !== 'structured' &&
    !['string', 'chemistry', 'mounting'].includes(targetDimension) &&
    sourceDimension !== targetDimension
  )
    throw Error('Source physical quantity is incompatible with this target');
  const text = `${label} ${wording}`;
  if (
    /ac_output_voltage/.test(target) &&
    (!/\bAC\b|\bVAC\b/i.test(text + ' ' + String(value)) ||
      !/\boutput\b/i.test(text) ||
      /\bDC\b|\bVDC\b|system voltage|temperature/i.test(text + ' ' + String(value)))
  )
    throw Error(
      'An AC output target requires explicit AC output meaning, not thermal/DC/system voltage',
    );
  if (
    /dimensions_mm/.test(target) &&
    (!sourceDimension ||
      sourceDimension !== 'length' ||
      !/\b(?:body|outer|physical|width|height|depth|dimension)\b/i.test(text))
  )
    throw Error('Body length requires length units and explicit physical meaning');
  if (
    /energy_wh/.test(target) &&
    (!sourceDimension ||
      sourceDimension !== 'energy' ||
      !/\b(?:energy|storage|capacity)\b/i.test(text))
  )
    throw Error('Stored energy needs explicit energy meaning and units');
  if (
    /current/.test(target) &&
    /accuracy|precision|resolution|shunt.*(?:included|rating)|\bA\s*\/\s*\d.*mV/i.test(
      text + ' ' + String(value),
    )
  )
    throw Error('Measurement accuracy or shunt transfer is not a current maximum');
  for (const direction of ['input', 'output', 'charge', 'discharge'])
    if (
      new RegExp(`\\b${direction}\\b`).test(target.replace(/[_.]/g, ' ')) &&
      !new RegExp(
        direction === 'charge'
          ? '\\b(?:charge|charging)\\b'
          : direction === 'input'
            ? '\\b(?:input|supply)\\b'
            : direction === 'discharge'
              ? '\\bdischarg(?:e|ing)\\b'
              : `\\b${direction}\\b`,
        'i',
      ).test(text)
    )
      throw Error('Selected statement does not establish the target direction/function');
  if (/continuous/.test(target) && !/\bcontinuous(?:ly)?\b/i.test(text))
    throw Error('Continuous basis is unproven');
  if (/peak/.test(target) && !/\b(?:peak|surge)\b/i.test(text))
    throw Error('Peak basis is unproven');
  if (/nominal/.test(target) && !/\bnominal\b/i.test(text))
    throw Error('Nominal basis is unproven');
}
