// Exact v1 rule values retained solely for historical replay. The v1 evaluator
// freezes this object and copies it per result; current rules remain data-owned.
const rule = {
  id: 'electrical.functional-engineering',
  version: '1.0.0',
  status: 'draft',
  kind: 'constraint',
  description:
    'Project-authored conditional functional diagnostics over exact source-owned UNREVIEWED component proposals and explicit installed scenario inputs. Domain/direction, qualified operating limits, physical PV inventory, regulated conversion budgets, bank arithmetic, measurement transfer and switching/protection distinctions do not grant source approval, canonical authority or installation certification.',
  inputs: [],
  expression: null,
  assumptions: [
    'Source facts retain original units, model/edition identity, conditions, provenance and material holds; derived calculations are not manufacturer assertions.',
    'A known negative dominates independent unknowns. Missing source/installation data and missing software handling are not physical negatives.',
    'Project efficiency/current-envelope assumptions are explicit inputs rather than standards or manufacturer defaults.',
    "A continuous capacity's rated-load reference does not require actual demand to equal the full device rating. Typical efficiency still requires its own complete operating context.",
    'Provisional diagnostics cannot supply verified-only Phase5 eligibility or installation safety. Historical inputs without functional-engineering.v1 preserve their original results.',
  ],
  source_refs: [
    {
      type: 'project-rationale',
      title: 'Wave 3 functional engineering ownership, qualification and phase integration',
      path: 'docs/WAVE3_ENGINEERING_CAPABILITY_CLOSURE.md',
    },
  ],
  tests: [],
};
export default rule;
