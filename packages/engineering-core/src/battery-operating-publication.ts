export const BATTERY_OPERATING_SOURCE_EVIDENCE = 'battery-operating-publication.v1';
const temperature = '(\\-?\\d+(?:\\.\\d+)?)';
const celsius = '(?:°\\s*C|degC)';
const scope =
  /^(?:(charging|discharging|charge|discharge) (cell|ambient) temperature range|permitted (cell|ambient) temperature while (charging|discharging))$/i;
const cutoff =
  /^(charging|discharging|charge|discharge) bms low[- ]temperature cutoff at (cell|ambient)$/i;
const interval = new RegExp(
  `^${temperature}\\s*(?:${celsius})?\\s*(?:to|[–-])\\s*${temperature}\\s*${celsius}(?:\\s*;\\s*(after (?:pre)?heating|no preheat required|without heating))?$`,
  'i',
);
const trip = new RegExp(
  `^trip at ${temperature}\\s*${celsius}(?:; resume at ${temperature}\\s*${celsius})?$`,
  'i',
);

export const batteryOperatingHeading = (value: unknown) =>
  typeof value === 'string' &&
  /^(?:battery )?(?:operating temperatures?|temperature limits|bms specifications|charge and discharge conditions)$/i.test(
    value,
  );

export function batteryOperatingMeaning(label: string) {
  const range = scope.exec(label.trim());
  const threshold = cutoff.exec(label.trim());
  if (!range && !threshold) return;
  const mode = (range?.[1] ?? range?.[4] ?? threshold?.[1])?.toLowerCase();
  const sensor = (range?.[2] ?? range?.[3] ?? threshold?.[2])?.toLowerCase();
  return {
    operation: mode?.startsWith('discharg') ? ('discharge' as const) : ('charge' as const),
    measurement_point: sensor === 'cell' ? ('battery_cell' as const) : ('ambient' as const),
    member: range ? ('range' as const) : ('cutoff' as const),
  };
}

export function readPublishedBatteryOperating(label: string, raw: unknown, sourceUnit?: string) {
  const meaning = batteryOperatingMeaning(label);
  if (
    !meaning ||
    typeof raw !== 'string' ||
    (sourceUnit && !new RegExp(`^${celsius}$`, 'i').test(sourceUnit))
  )
    return;
  const text = raw.trim().replaceAll('−', '-');
  if (meaning.member === 'range') {
    const match = interval.exec(text);
    const min_c = Number(match?.[1]);
    const max_c = Number(match?.[2]);
    if (!Number.isFinite(min_c) || !Number.isFinite(max_c) || min_c >= max_c) return;
    const heating = match?.[3];
    const prerequisite = heating
      ? /^after /i.test(heating)
        ? ('after_heating' as const)
        : ('none' as const)
      : ('unknown' as const);
    return { ...meaning, member: 'range' as const, min_c, max_c, prerequisite };
  }
  const match = trip.exec(text);
  const threshold_c = Number(match?.[1]);
  const recovery_c = match?.[2] === undefined ? undefined : Number(match[2]);
  if (
    !Number.isFinite(threshold_c) ||
    (recovery_c !== undefined && (!Number.isFinite(recovery_c) || recovery_c <= threshold_c))
  )
    return;
  return {
    ...meaning,
    member: 'cutoff' as const,
    threshold_c,
    ...(recovery_c === undefined ? {} : { recovery_c }),
  };
}
