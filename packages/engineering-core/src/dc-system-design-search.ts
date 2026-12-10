/** A path fixes only the named departures from the usual engineering-screened
 * choice. Replaying a path recomputes all later choices under that prefix. */
export type DesignChoices = Readonly<Record<string, string>>;
export type ChooseDesignOption = <T>(
  key: string,
  options: readonly T[],
  id: (option: T) => string,
) => T | undefined;

type RemainingChoice = { key: string; options: string[] };
type Attempt = { choices: DesignChoices; remaining: RemainingChoice[] };

export function searchDcDesign<
  T extends { status: 'satisfied' | 'unresolved' | 'blocked'; issue?: string },
>(
  limit: number,
  evaluate: (choose: ChooseDesignOption) => T,
  reportPriority?: (result: T) => number,
  retryPriority?: (choice: string) => number,
  compareInstallations = false,
) {
  const pending: Attempt[] = [{ choices: {}, remaining: [] }];
  const tried: {
    choices: DesignChoices;
    status: T['status'];
    issue?: string;
    practical?: unknown;
  }[] = [];
  const encountered = new Set<string>();
  let best: T | undefined;
  let winningChoices: DesignChoices = {};
  while (pending.length && tried.length < limit) {
    const path = pending.shift()!.choices;
    const selected: Record<string, string> = {};
    let open = Object.keys(path);
    const children: Attempt[] = [];
    const choose: ChooseDesignOption = (key, options, id) => {
      const pick = path[key];
      if (Object.hasOwn(selected, key)) throw new Error('Duplicate DC design decision: ' + key);
      if (!pick && !open.length && options.length > 1) {
        const alternatives = options.slice(1).map(id);
        for (const alternative of alternatives) {
          const choices = { ...selected, [key]: alternative };
          const digest = JSON.stringify(choices);
          if (encountered.has(digest)) continue;
          encountered.add(digest);
          children.push({ choices, remaining: [{ key, options: [alternative] }] });
        }
      }
      const option = pick === undefined ? options[0] : options.find((entry) => id(entry) === pick);
      if (option !== undefined) selected[key] = id(option);
      open = open.filter((name) => name !== key);
      return option;
    };
    const result = evaluate(choose);
    // Keep the complete bounded inventory and try the closest protective
    // alternatives first when the caller owns a fitted fault study.
    if (retryPriority)
      children.sort(
        (a, b) => retryPriority(b.remaining[0]!.key) - retryPriority(a.remaining[0]!.key),
      );
    pending.push(...children);
    if (compareInstallations)
      pending.sort(
        (a, b) =>
          (retryPriority?.(b.remaining[0]!.key) ?? 0) - (retryPriority?.(a.remaining[0]!.key) ?? 0),
      );
    tried.push({
      choices: selected,
      status: result.status,
      ...(result.issue ? { issue: result.issue } : {}),
      ...('practical' in result && result.practical ? { practical: result.practical } : {}),
    });
    if (
      !best ||
      (result.status === 'satisfied' && best.status !== 'satisfied') ||
      (reportPriority?.(result) ?? 0) > (reportPriority?.(best) ?? 0) ||
      ((reportPriority?.(result) ?? 0) === (reportPriority?.(best) ?? 0) &&
        best.status === 'blocked' &&
        result.status === 'unresolved')
    ) {
      best = result;
      winningChoices = selected;
    }
    if (result.status === 'satisfied' && !compareInstallations) break;
  }
  if (!best) throw new Error('DC design search did not evaluate a candidate.');
  const state =
    best.status === 'satisfied' ? 'qualified' : pending.length ? 'incomplete' : 'exhausted';
  return {
    ...best,
    status:
      state === 'incomplete' ||
      (reportPriority &&
        best.status === 'blocked' &&
        tried.some((attempt) => attempt.status === 'unresolved'))
        ? ('unresolved' as const)
        : best.status,
    search: {
      state,
      limit,
      attempts: tried,
      selected: winningChoices,
      pending: pending.map(({ choices, remaining }) => ({ prefix: choices, remaining })),
      ...(compareInstallations ? { coverage: pending.length ? 'incomplete' : 'exhausted' } : {}),
    },
  };
}
