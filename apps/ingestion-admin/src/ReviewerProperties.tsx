import { useEffect, useRef, useState } from 'react';
import { engineeringConcepts, type EngineeringConcept } from './EngineeringPropertyCatalog.js';
import { ReviewHelp } from './ReviewHelp.js';
import type { SemanticTargetResponse } from './api.js';

import {
  reviewerProperties,
  canonicalEngineeringTargetDefinitions,
} from '@expedition/engineering-core';
export { reviewerProperties } from '@expedition/engineering-core';
export const REVIEWER_PROPERTY_CATALOG_VERSION = 'engineering-properties.v1';
export const propertyName = (path: string) =>
  reviewerProperties[path]?.label ??
  explorerConcepts.find((c) => c.path === path)?.label ??
  'Engineering property';
export function searchEligibleProperties(
  targets: SemanticTargetResponse['targets'],
  query: string,
) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return targets.filter((target) => {
    const presentation =
      reviewerProperties[target.canonical_field] ??
      explorerConcepts.find((c) => c.path === target.canonical_field);
    if (!presentation) return false;
    const text =
      `${presentation.label} ${presentation.description} ${presentation.terms} ${target.dimension} ${target.unit} ${target.canonical_field}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

// Units come from the backend definition; a field-name suffix is not a unit contract.
const namedContractUnit = (field: string) =>
  canonicalEngineeringTargetDefinitions[field]?.unit ?? 'Not documented / structured';
export const explorerConcepts = engineeringConcepts(reviewerProperties);
export function searchPropertyConcepts(query: string, targets: SemanticTargetResponse['targets']) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return explorerConcepts
    .filter((concept) =>
      words.every((word) =>
        (
          concept.label +
          ' ' +
          concept.description +
          ' ' +
          concept.terms +
          ' ' +
          concept.category +
          ' ' +
          namedContractUnit(concept.path) +
          ' ' +
          (targets.find((target) => target.canonical_field === concept.path)?.unit ?? '')
        )
          .toLowerCase()
          .includes(word),
      ),
    )
    .sort(
      (a, b) =>
        Number(isEligible(b, targets)) - Number(isEligible(a, targets)) ||
        a.label.localeCompare(b.label),
    );
}
const isEligible = (concept: EngineeringConcept, targets: SemanticTargetResponse['targets']) =>
  targets.some(
    (target) =>
      target.canonical_field === concept.path &&
      (target.human_adjudication === 'qualified_only'
        ? concept.representation === 'qualified'
        : concept.representation === 'direct'),
  );
const unavailable = (concept: EngineeringConcept) =>
  concept.representation === 'direct'
    ? 'This property was not returned as eligible for the selected evidence. Source role, units, scope or material conditions may prevent this mapping; discovery does not identify a specific reason.'
    : concept.representation === 'qualified'
      ? 'Known qualified representation. It is unavailable for the current source evidence, qualifier context or selected review route.'
      : 'Known canonical concept. A direct manual mapping contract is not available here.';
export function ReviewerPropertyPicker({
  targets,
  value,
  loading,
  discoveryState = 'ready',
  onChange,
}: {
  targets: SemanticTargetResponse['targets'];
  value: string;
  loading: boolean;
  discoveryState?: 'idle' | 'loading' | 'ready' | 'failed' | 'stale';
  onChange: (value: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [resultsOpen, setResultsOpen] = useState(!value);
  const [exploring, setExploring] = useState(false);
  const [category, setCategory] = useState('All categories');
  const [inspected, setInspected] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const usableTargets = !loading && discoveryState === 'ready' ? targets : [];
  const matches = searchEligibleProperties(usableTargets, query);
  const concepts = searchPropertyConcepts(query, usableTargets);
  const selected = usableTargets.find((target) => target.canonical_field === value);
  const presentation =
    selected &&
    (reviewerProperties[selected.canonical_field] ??
      explorerConcepts.find((c) => c.path === selected.canonical_field));
  const options =
    selected && presentation && !matches.includes(selected) ? [selected, ...matches] : matches;
  const close = () => {
    // Native modal inertness must end before returning focus to its outside trigger.
    // Focusing first works in jsdom but is ignored by real browsers.
    dialog.current?.close?.();
    setExploring(false);
    trigger.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!exploring) return;
    const panel = dialog.current;
    // Native modal focus/inert behavior in browsers; open fallback supports nonvisual DOM tests.
    if (panel?.showModal) panel.showModal();
    else panel?.setAttribute('open', '');
    search.current?.focus({ preventScroll: true });
    return () => {
      if (panel?.close) panel.close();
    };
  }, [exploring]);
  const choose = (concept: EngineeringConcept) => {
    // Both entry points intersect the same latest server response. Browsing grants no permission.
    if (!isEligible(concept, usableTargets)) return;
    onChange(concept.path);
    setResultsOpen(false);
    if (exploring) close();
  };
  const renderResult = (concept: EngineeringConcept, detailed = false) => {
    const eligible = isEligible(concept, usableTargets);
    const descriptor = usableTargets.find((entry) => entry.canonical_field === concept.path);
    return (
      <li key={concept.id} className={'property-result ' + (eligible ? 'eligible' : 'unavailable')}>
        <div className="property-result-heading">
          <strong>{concept.label}</strong>
          <span className="review-badge">
            {eligible
              ? 'Proposed mapping — requires review'
              : 'Not applicable / unsupported for this evidence'}
          </span>
        </div>
        <p>{concept.description}</p>
        <small>
          {concept.category} ·{' '}
          {descriptor
            ? descriptor.dimension + ' · ' + descriptor.unit
            : 'Named contract unit: ' +
              namedContractUnit(concept.path) +
              '; not an eligible target'}
        </small>
        {eligible ? (
          <button
            type="button"
            aria-pressed={value === concept.path}
            onClick={() => choose(concept)}
          >
            Select {concept.label}
          </button>
        ) : (
          <p className="availability-reason">{unavailable(concept)}</p>
        )}
        <details
          open={detailed || inspected === concept.id}
          onToggle={(event) => {
            if (event.currentTarget.open) setInspected(concept.id);
          }}
        >
          <summary>Meaning and contract details</summary>
          <p>{concept.distinction}</p>
          <code>{concept.path}</code>
          {!!concept.contractFields?.length && (
            <p>
              Defined {concept.representation === 'qualified' ? 'qualifier' : 'structure'} keys:{' '}
              {concept.contractFields.join(', ')}
            </p>
          )}
          <p>
            Representation:{' '}
            {concept.representation === 'qualified'
              ? 'qualified_values source rating'
              : concept.representation === 'direct'
                ? 'Direct-review target; eligibility remains server-owned'
                : 'Canonical structure / property'}
          </p>
        </details>
      </li>
    );
  };
  const feedback = (
    <div role="status" className="property-feedback">
      {loading || discoveryState === 'loading'
        ? 'Checking eligible engineering properties…'
        : discoveryState === 'failed'
          ? 'Target discovery failed. This is not an empty catalog; retry discovery or leave the decision unresolved.'
          : discoveryState === 'stale'
            ? 'Discovery is stale. Recheck the current evidence before selecting a property.'
            : discoveryState === 'idle'
              ? 'Select supporting evidence to check which properties are eligible.'
              : !usableTargets.length
                ? 'No eligible engineering property was returned for this evidence. Mapping is unavailable under the current contract. You may keep evidence, leave unresolved or report a possible missing property.'
                : usableTargets.length + ' eligible engineering properties for this evidence.'}
      {!concepts.length && (
        <p>
          No text match. Try other words or clear search. This does not prove a missing engineering
          concept.
        </p>
      )}
      {!!concepts.length && !concepts.some((concept) => isEligible(concept, usableTargets)) && (
        <p>Known concepts match, but none is selectable for this source binding.</p>
      )}
    </div>
  );
  return (
    <div className="property-finder" id="engineering-property">
      <div className="property-search-controls">
        <label>
          Search engineering properties
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setResultsOpen(true);
            }}
            placeholder="e.g. output amps, voltage, dimensions"
          />
        </label>
        <button type="button" ref={trigger} onClick={() => setExploring(true)}>
          Browse all engineering properties
        </button>
      </div>
      {feedback}
      <label>
        Engineering property
        <select
          value={value}
          disabled={!options.length || loading || discoveryState !== 'ready'}
          onChange={(event) => {
            if (options.some((entry) => entry.canonical_field === event.target.value)) {
              onChange(event.target.value);
              setResultsOpen(false);
            }
          }}
        >
          <option value="">Choose an engineering property</option>
          {options.map((entry) => (
            <option key={entry.canonical_field} value={entry.canonical_field}>
              {propertyName(entry.canonical_field)} · {entry.unit}
            </option>
          ))}
        </select>
      </label>
      <p className="muted">
        {concepts.length} catalog matches · eligible results first. A known property is not
        automatically eligible.
      </p>
      {/* Twelve compact results bound reading height, not vocabulary or eligibility. Explorer exposes every indexed result. */}
      {!value || resultsOpen ? (
        <ul className="property-quick-results" aria-label="Property search results">
          {concepts.slice(0, 12).map((entry) => renderResult(entry))}
        </ul>
      ) : (
        <button type="button" onClick={() => setResultsOpen(true)}>
          Change selected property
        </button>
      )}
      {(!value || resultsOpen) && concepts.length > 12 && (
        <p>
          Showing 12 of {concepts.length} matches. Browse all engineering properties for the
          complete indexed results.
        </p>
      )}
      {targets.some(
        (entry) =>
          !reviewerProperties[entry.canonical_field] &&
          !explorerConcepts.some((c) => c.path === entry.canonical_field),
      ) && (
        <p role="alert">
          A returned property lacks a reviewed description and is withheld from selection. Report
          this presentation catalog gap.
        </p>
      )}
      {selected && presentation && (
        <div className="property-description">
          <strong>{presentation.label}</strong>
          <p>{presentation.description}</p>
          <p>
            Quantity: {selected.dimension} · Normal units: {selected.unit}
          </p>
          <ReviewHelp topic="Similar engineering properties">{presentation.distinction}</ReviewHelp>
        </div>
      )}
      {exploring && (
        <dialog
          ref={dialog}
          aria-label="Engineering property explorer"
          aria-modal="true"
          className="property-explorer"
          onCancel={(event) => {
            event.preventDefault();
            close();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              close();
            }
            // Native dialog traps focus. The fallback also keeps keyboard focus inside the modal.
            if (event.key === 'Tab') {
              const nodes = Array.from(
                event.currentTarget.querySelectorAll<HTMLElement>(
                  'button:not(:disabled),input,select,summary,[tabindex="0"]',
                ),
              );
              const first = nodes[0],
                last = nodes.at(-1);
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last?.focus();
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first?.focus();
              }
            }
          }}
        >
          <div className="explorer-header">
            <div>
              <h2>Engineering property catalog</h2>
              <p>Existing component schema concepts · read-only browsing</p>
            </div>
            <button type="button" onClick={close}>
              Close explorer
            </button>
          </div>
          <label>
            Search full property catalog
            <input
              type="search"
              ref={search}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setResultsOpen(true);
              }}
              placeholder="Names, descriptions, units, common terms…"
            />
          </label>
          <div className="explorer-layout">
            <nav aria-label="Property categories">
              {['All categories', ...new Set(explorerConcepts.map((entry) => entry.category))].map(
                (entry) => (
                  <button
                    key={entry}
                    type="button"
                    aria-pressed={category === entry}
                    onClick={() => setCategory(entry)}
                  >
                    {entry}
                  </button>
                ),
              )}
            </nav>
            <div>
              {feedback}
              <p>
                {
                  concepts.filter(
                    (entry) => category === 'All categories' || entry.category === category,
                  ).length
                }{' '}
                matches in this category
              </p>
              <ul className="explorer-results">
                {concepts
                  .filter((entry) => category === 'All categories' || entry.category === category)
                  .map((entry) => renderResult(entry))}
              </ul>
            </div>
          </div>
          <p className="muted">
            This is a bounded index of component engineering sections and qualified-value targets,
            not an exhaustive platform vocabulary. Open-ended structures have no invented leaf
            properties. Incomplete schema descriptions remain explicitly undocumented. A possible
            missing concept requires human review.
          </p>
        </dialog>
      )}
    </div>
  );
}
