import {
  evaluateEngineeringEnvelopeWithPublishedBasis,
  type EngineeringEnvelopeInput,
} from './engineering-envelope.js';
import { verifiedPvOperatingVoltageBasis } from './pv-operating-voltage-evidence.js';

/** Installations and portable replay can check current local canonical
 * verification. The browser-safe diagnostic kernel receives no authority. */
export const evaluatePublishedEngineeringEnvelope = (
  input: EngineeringEnvelopeInput,
  exactPvInputs = false,
) =>
  evaluateEngineeringEnvelopeWithPublishedBasis(
    input,
    exactPvInputs,
    verifiedPvOperatingVoltageBasis,
  );
