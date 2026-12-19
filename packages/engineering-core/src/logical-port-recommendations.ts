import type { ComponentLibraryRecord, ComponentLogicalPort } from './component-library.js';
import type { WholeSystemEvaluationInput } from './engineering-passport-contracts.js';

export const portRecommendationInterpretation = 'logical-port-recommendations.v1';

export const hasPortRecommendations = (port: ComponentLogicalPort) =>
  port.constraints?.some(({ kind }) => kind === 'recommended_range') ?? false;

/** An operating recommendation can inform design without establishing or
 * disqualifying independent mandatory port ratings. Other contextual limits
 * retain their respective applicability holds. */
export const hasContextualPortLimits = (
  port: ComponentLogicalPort | undefined,
  separateRecommendations: boolean,
) =>
  port?.constraints?.some(({ kind }) => !separateRecommendations || kind !== 'recommended_range') ??
  false;

/** Stamp only an installed request that actually uses the new interpretation.
 * Reconstruction applies the version retained in the original request. */
export function currentPortRecommendationInput(
  input: WholeSystemEvaluationInput,
  catalog: readonly ComponentLibraryRecord[],
): WholeSystemEvaluationInput {
  const { installation, power_topology: topology } = input.architecture;
  if (topology.port_constraint_interpretation) return input;
  const components = new Map(catalog.map((record) => [record.id, record]));
  const instances = new Map(
    installation.component_instances?.map(({ id, component_id }) => [id, component_id]),
  );
  const applicable = topology.bindings.some(({ instance_id, port_id }) =>
    components
      .get(instances.get(instance_id) ?? '')
      ?.ports?.some((port) => port.id === port_id && hasPortRecommendations(port)),
  );
  return applicable
    ? {
        ...input,
        architecture: {
          ...input.architecture,
          power_topology: {
            ...topology,
            port_constraint_interpretation: portRecommendationInterpretation,
          },
        },
      }
    : input;
}
