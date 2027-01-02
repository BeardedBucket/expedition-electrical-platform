// Deliberate meaning comparison. File hashes trigger inspection, never a
// sign-off. Private participant records stay outside the public repository.
type Contract = Record<
  'decision' | 'interaction' | 'consequence' | 'recovery' | 'authority',
  string
>;
type Registration = {
  id: string;
  contract: Contract;
  accepted: null | { contract: Contract; source: string };
  automation: string;
};
export function impact(entry: Registration, checked: boolean) {
  const dimensions = ['interaction', 'decision', 'consequence', 'recovery', 'authority'] as const;
  const material = dimensions.filter(
    (k) => !entry.contract[k]?.trim() || entry.accepted?.contract[k] !== entry.contract[k],
  );
  const needsPerson = !!material.length || !entry.accepted?.source.trim();
  return {
    id: entry.id,
    material,
    needsPerson,
    reusable: checked && !needsPerson,
    repeatAutomation: !checked,
  };
}

// Elapsed server time cannot establish human effort. Unknown contributions
// stay unknown when a participant reports only part of the time.
export function effort(seconds: Partial<Record<string, number>>) {
  return Object.fromEntries(
    [
      'activeReview',
      'setup',
      'waiting',
      'troubleshooting',
      'assistance',
      'development',
      'resourceIncident',
    ].map((k) => {
      const n = seconds[k];
      if (n !== undefined && (!Number.isFinite(n) || n < 0))
        throw Error('Invalid observed duration');
      return [k, n ?? null];
    }),
  );
}
