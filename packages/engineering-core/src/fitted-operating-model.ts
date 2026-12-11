import type { DcFittedOperationBasis } from './dc-system-design-contracts.js';
import type { InstalledPowerTopology } from './installed-power-topology.js';

type OperatingHandoff = Pick<InstalledPowerTopology, 'ac_system' | 'dc_dispatch'>;
type OperatingModel = DcFittedOperationBasis['operating_model'];

export const currentFittedOperatingModel = 'fitted-operating-model.v3' as const;

export const usesCorrectedFittedOperatingModel = (model: OperatingModel): boolean =>
  model === 'fitted-operating-model.v2' || model === currentFittedOperatingModel;

/** Only artifact reconstruction and its nested evaluators may use an exact
 * submitted snapshot. A normal request always enters through current admission. */
export const exactOperatingSnapshot = Symbol('exact operating snapshot');

export function installedFittedOperatingModel(handoff: OperatingHandoff): OperatingModel {
  const ac = handoff.ac_system?.fitted_operating;
  const dc = handoff.dc_dispatch?.fitted_operating;
  const acModel = ac?.basis.operating_model;
  const dcModel = dc?.basis?.operating_model;
  if (acModel === currentFittedOperatingModel || dcModel === currentFittedOperatingModel) {
    if ((ac && dc && acModel !== dcModel) || (ac && handoff.dc_dispatch && !dc?.basis))
      throw new TypeError('Current fitted AC and DC operating models must agree.');
    if (dc && handoff.dc_dispatch?.version !== 'installed-dc-dispatch.v5')
      throw new TypeError('Current fitted DC evaluation requires the exact dispatch contract v5.');
    if (
      handoff.ac_system?.version === 'installed-ac-system.v4' &&
      handoff.ac_system.requirements.power_assist
    )
      throw new TypeError('Current fitted assist requires the exact common-output AC contract.');
  }
  // v2 owned an additive historical selector. Preserve its exact interpretation
  // in artifact replay, including the legacy precedence for an optional basis.
  return acModel ?? dcModel;
}

/** Upgrade the interpretation without changing routes, measurements or the
 * submitted dispatch witness. An old witness still has to pass current checks. */
export function currentFittedHandoff<T extends OperatingHandoff>(handoff: T): T {
  const ac = handoff.ac_system?.fitted_operating;
  const dc = handoff.dc_dispatch?.fitted_operating;
  if (!ac && !dc) return handoff;
  const acModel = ac?.basis.operating_model;
  const dcModel = dc?.basis?.operating_model;
  if (
    [acModel, dcModel].some(
      (model) => model !== undefined && !usesCorrectedFittedOperatingModel(model),
    )
  )
    throw new TypeError('Unsupported fitted operating model.');
  if (ac && dc && acModel !== dcModel)
    throw new TypeError('Current fitted AC and DC operating models must agree.');
  if ((dc && !dc.basis) || (ac && handoff.dc_dispatch && !dc))
    throw new TypeError('Current fitted DC operating evidence requires its exact basis.');
  if (installedFittedOperatingModel(handoff) === currentFittedOperatingModel) return handoff;
  const operating_model = currentFittedOperatingModel;
  return {
    ...handoff,
    ...(ac
      ? {
          ac_system: {
            ...handoff.ac_system!,
            fitted_operating: { ...ac, basis: { ...ac.basis, operating_model } },
          },
        }
      : {}),
    ...(dc?.basis
      ? {
          dc_dispatch: {
            ...handoff.dc_dispatch!,
            fitted_operating: { ...dc, basis: { ...dc.basis, operating_model } },
          },
        }
      : {}),
  };
}
