# Contributing

## General workflow

1. Open an issue describing the data, rule, advisory, code, or CAD change.
2. Work on a branch.
3. Add or update tests where the change affects engineering behavior.
4. Include provenance for factual product data.
5. Do not add third-party CAD/drawings unless redistribution permission is documented.
6. Submit a pull request and identify which files contain human-verified engineering changes.

## Local pre-PR validation

Run the complete validation sequence before opening a pull request. In Windows PowerShell:

```powershell
npm.cmd run lint
npm.cmd run format:check
npm.cmd run validate:data
python -B -m unittest discover -s scripts -p test_owner_review.py
npm.cmd run build
npm.cmd run build:embed
npm.cmd test -- --run
```

On macOS or Linux, use `npm` and `python3` in the equivalent commands.
Build commands generate local output under ignored `dist/` directories; do not commit that output.

Integrated milestone acceptance also requires the evidence defined by the
[engineering-first development directive](docs/ENGINEERING_INPUT_DEVELOPMENT.md).
Use the original requirements and actual production entry points to validate
the requested functionality. When available, trace retained real evidence
through current preparation and into executed decisions. Continue through
correctable in-scope findings. Sign authorized checkpoints for development.
The [integrated roadmap](docs/ENGINEERING_MILESTONE_ROADMAP.md) governs the
single owner review after the milestone meets its completion requirements.
Every owner handoff also follows the private package and independent readback
instructions in the [handoff guide](docs/OWNER_HANDOFF.md).

Before the owner supplies blind products or scenarios, finish the independent
contributor checks and freeze the exact signed head, source and builds using
the [blind qualification protocol](docs/ENGINEERING_INPUT_DEVELOPMENT.md#blind-product-qualification).
Run the frozen ordinary workflow with unchanged implementation. Seal the
first-pass outputs before comparing against the owner's expected answers.
Preserve the exposed cases as regressions. Any generic correction needs a
new freeze and fresh unseen coverage for its blind proof.

## Engineering-rule changes

A rule PR should include:
- purpose
- assumptions
- units
- source or project rationale
- boundary cases
- at least one positive and negative test
- reviewer sign-off

## Product advisories

Use `data/templates/advisory.yaml`. Do not elevate a product concern based on a single unsourced forum post.
