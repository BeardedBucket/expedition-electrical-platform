import type { ComponentLibraryRecord } from '@expedition/engineering-core';
import { deterministicSerialize, type QualifiedFactArtifact } from './production-contracts.js';

type Setting = NonNullable<
  NonNullable<ComponentLibraryRecord['installation_requirements']>['settings']
>[number];
type Supported = Setting['setting'];
type Binding = NonNullable<Setting['electrical_binding']>;
type Dependency = NonNullable<Setting['dependencies']>[number];
const identifier = '[a-z0-9][a-z0-9._-]*';
const label = new RegExp(
  `^installation setting (${identifier}): (range|factory default|electrical binding|dependency ${identifier})$`,
  'i',
);
const id = new RegExp(`^${identifier}$`, 'i');
const modes = new Set(['shore', 'generator', 'inverter', 'off']);

export const isAdvancedInstallationSetting = (fact: QualifiedFactArtifact) =>
  label.test(fact.metadata.source_label?.trim() ?? '');

export function composeInstallationSettings(
  basic: readonly Setting[],
  facts: readonly QualifiedFactArtifact[],
  owned: (fact: QualifiedFactArtifact) => boolean,
): NonNullable<ComponentLibraryRecord['installation_requirements']>['settings'] {
  const settings = new Map(basic.map((item) => [item.id, { ...item }]));
  const groups = new Map<string, Map<string, QualifiedFactArtifact>>();
  for (const fact of facts) {
    const match = label.exec(fact.metadata.source_label?.trim() ?? '');
    if (!match || !owned(fact)) return undefined;
    const setting = match[1].toLowerCase();
    const member = match[2].toLowerCase();
    const group = groups.get(setting) ?? new Map<string, QualifiedFactArtifact>();
    const previous = group.get(member);
    if (
      previous &&
      deterministicSerialize(previous.metadata) !== deterministicSerialize(fact.metadata)
    )
      return undefined;
    group.set(member, fact);
    groups.set(setting, group);
  }
  for (const [settingId, members] of groups) {
    const range = members.get('range');
    if (!range) continue;
    const matched =
      /^(-?\d+(?:\.\d+)?)\s*(?:to|–)\s*(-?\d+(?:\.\d+)?)\s*(A|VDC|VAC|V|W|Hz|ms|s|°C|%)$/i.exec(
        String(range.metadata.raw_value).trim(),
      );
    const min = Number(matched?.[1]);
    const max = Number(matched?.[2]);
    const unit = matched?.[3];
    if (
      settings.has(settingId) ||
      !unit ||
      !Number.isFinite(min) ||
      !Number.isFinite(max) ||
      min > max ||
      (range.metadata.source_unit &&
        range.metadata.source_unit.toLowerCase() !== unit.toLowerCase())
    )
      return undefined;
    settings.set(settingId, {
      id: settingId,
      setting: { kind: 'range', unit, range: { min, max } },
    });
    members.delete('range');
  }
  for (const [settingId, members] of groups) {
    const setting = settings.get(settingId);
    if (!setting) return undefined;
    let compiled = setting;
    const dependencies: Dependency[] = [];
    for (const [member, fact] of members) {
      const value = String(fact.metadata.raw_value).trim();
      const unit = fact.metadata.source_unit?.toLowerCase();
      if (member === 'factory default') {
        const option = supportedValue(setting.setting, value);
        if (option === undefined || (unit && !value.toLowerCase().endsWith(unit))) return undefined;
        compiled = { ...compiled, factory_default: option };
      } else if (member === 'electrical binding') {
        const binding = publishedBinding(setting.setting, value.toLowerCase());
        if (!binding || unit) return undefined;
        compiled = { ...compiled, electrical_binding: binding };
      } else {
        const requirement = parseDependency(setting, settings, value);
        if (!requirement || unit) return undefined;
        dependencies.push(requirement);
      }
    }
    settings.set(settingId, {
      ...compiled,
      ...(dependencies.length
        ? {
            dependencies: [
              ...new Map(dependencies.map((item) => [deterministicSerialize(item), item])).values(),
            ].sort((a, b) => deterministicSerialize(a).localeCompare(deterministicSerialize(b))),
          }
        : {}),
    });
  }
  return [...settings.values()].sort((a, b) => a.id.localeCompare(b.id));
}

function supportedValue(setting: Supported, literal: string) {
  if (setting.kind === 'choice') return setting.values.find((item) => String(item) === literal);
  const parts = /^(-?\d+(?:\.\d+)?)\s*(\S+)$/.exec(literal);
  const value = Number(parts?.[1]);
  return parts?.[2].toLowerCase() === setting.unit.toLowerCase() &&
    value >= setting.range.min &&
    value <= setting.range.max
    ? value
    : undefined;
}

function publishedBinding(setting: Supported, value: string): Binding | undefined {
  if (value.startsWith('switch configuration for ')) {
    const contact = value.slice('switch configuration for '.length);
    if (id.test(contact) && setting.kind === 'choice')
      return { kind: 'switch_configuration', relationship_id: contact };
  }
  if (setting.kind === 'range') {
    const unit = setting.unit.toLowerCase();
    if (unit === 'a' && value === 'ac input current limit')
      return { kind: 'ac_input_current_limit' };
    if (unit === 'a' && value === 'dc charger current limit') return { kind: 'dc_charger_current' };
    if (['v', 'vdc'].includes(unit) && value === 'dc charger voltage limit')
      return { kind: 'dc_charger_voltage' };
  } else if (
    value === 'ac coordination role' &&
    setting.values.every((item) => item === 'primary' || item === 'secondary')
  ) {
    return { kind: 'ac_coordination_role' };
  }
}

function parseDependency(
  setting: Setting,
  settings: ReadonlyMap<string, Setting>,
  wording: string,
): Dependency | undefined {
  const matched = new RegExp(
    `^requires (${identifier}) = ([^;]+)(?:; when selected = ([^;]+))?(?:; source modes = ([^;]+))?$`,
    'i',
  ).exec(wording);
  if (!matched) return undefined;
  const [, referred, literal, condition, sourceModes] = matched;
  const target = settings.get(referred.toLowerCase());
  if (!target || target.id === setting.id) return undefined;
  const value = supportedValue(target.setting, literal.trim());
  const proposed =
    condition === undefined ? undefined : supportedValue(setting.setting, condition.trim());
  const source = sourceModes
    ?.toLowerCase()
    .split(',')
    .map((mode) => mode.trim());
  if (
    value === undefined ||
    (condition !== undefined && proposed === undefined) ||
    (source && (new Set(source).size !== source.length || source.some((mode) => !modes.has(mode))))
  )
    return undefined;
  return {
    setting_id: target.id,
    value,
    ...(proposed !== undefined || source
      ? {
          when: {
            ...(proposed !== undefined ? { proposed_value: proposed } : {}),
            ...(source
              ? { source_modes: source.sort() as NonNullable<Dependency['when']>['source_modes'] }
              : {}),
          },
        }
      : {}),
  };
}
