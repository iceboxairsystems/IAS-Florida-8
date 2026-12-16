/**
 * The inspection form (one piece of equipment, or general findings) and its
 * conversion to and from the API's finding.
 */
import {
  DEFAULT_GENERAL_CHECKLIST,
  DEFAULT_MAINTENANCE_CHECKLIST,
  DEFAULT_READINGS,
  worstFindingResult,
  type CreateFindingInput,
  type FindingDto,
  type FindingResult,
} from '@ias/shared';

export interface ChecklistEntry {
  result?: FindingResult;
  note?: string;
}

/** One piece of equipment, or the visit's general findings (ducts, drains, thermostat…). */
export type InspectionScope = 'unit' | 'general';

export interface InspectionForm {
  /** Which default checklist applies. Drafts saved before this field existed are unit inspections. */
  scope?: InspectionScope;
  /** Item key (default checklist key or free text) → result and note. */
  checklist: Record<string, ChecklistEntry>;
  /** Items typed by the technician, in the order they were added. */
  extraItems: string[];
  /** Reading key → text as typed ("118", "42.5"). */
  readings: Record<string, string>;
  /** "auto" = the worst checklist result. */
  overall: FindingResult | 'auto';
  notes: string;
  visibleToCustomer: boolean;
}

export const DEFAULT_KEYS = DEFAULT_MAINTENANCE_CHECKLIST.map((c) => c.key);
export const GENERAL_KEYS = DEFAULT_GENERAL_CHECKLIST.map((c) => c.key);

/** The default checklist keys for a form's scope. */
export function defaultKeys(form: Pick<InspectionForm, 'scope'>): readonly string[] {
  return form.scope === 'general' ? GENERAL_KEYS : DEFAULT_KEYS;
}

export function emptyInspection(scope: InspectionScope = 'unit'): InspectionForm {
  return {
    scope,
    checklist: {},
    extraItems: [],
    readings: {},
    overall: 'auto',
    notes: '',
    visibleToCustomer: true,
  };
}

/** Form for a saved finding (its scope follows the finding), or an empty one for the given scope. */
export function inspectionFromFinding(
  finding: FindingDto | undefined,
  scope: InspectionScope = finding ? (finding.equipmentId ? 'unit' : 'general') : 'unit',
): InspectionForm {
  if (!finding) return emptyInspection(scope);
  const defaults = defaultKeys({ scope });
  const checklist: Record<string, ChecklistEntry> = {};
  const extraItems: string[] = [];
  for (const c of finding.checklist) {
    checklist[c.item] = { result: c.result, ...(c.note ? { note: c.note } : {}) };
    if (!defaults.includes(c.item)) extraItems.push(c.item);
  }
  const readings: Record<string, string> = {};
  for (const [key, value] of Object.entries(finding.readings)) readings[key] = String(value);
  const results = finding.checklist.map((c) => c.result);
  const auto = results.length ? worstFindingResult(results) : 'ok';
  return {
    scope,
    checklist,
    extraItems,
    readings,
    overall: finding.overall === auto ? 'auto' : finding.overall,
    notes: finding.notes ?? '',
    visibleToCustomer: finding.visibleToCustomer,
  };
}

/** Every item in display order: the scope's default list, then the technician's own. */
export function itemOrder(form: InspectionForm): string[] {
  const defaults = defaultKeys(form);
  return [...defaults, ...form.extraItems.filter((i) => !defaults.includes(i))];
}

export function checkedCount(form: InspectionForm): number {
  return itemOrder(form).filter((key) => form.checklist[key]?.result).length;
}

/** The result shown as "overall": the technician's choice, else the worst item (ok when nothing is marked). */
export function overallResult(form: InspectionForm): FindingResult {
  if (form.overall !== 'auto') return form.overall;
  const results = itemOrder(form)
    .map((key) => form.checklist[key]?.result)
    .filter((r): r is FindingResult => Boolean(r));
  return worstFindingResult(results);
}

/** Marks every item that has no result yet as OK (the usual case on a maintenance visit). */
export function markRestOk(form: InspectionForm): InspectionForm {
  const checklist = { ...form.checklist };
  for (const key of itemOrder(form)) {
    if (!checklist[key]?.result) checklist[key] = { ...checklist[key], result: 'ok' };
  }
  return { ...form, checklist };
}

/** Readings as the API wants them: numbers when they look like numbers, blanks left out. */
export function readingsPayload(readings: Record<string, string>): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [key, raw] of Object.entries(readings)) {
    const value = raw.trim();
    if (!value) continue;
    const normalized = value.replace(',', '.');
    out[key] = /^-?\d+(\.\d+)?$/.test(normalized) ? Number(normalized) : value.slice(0, 100);
  }
  return out;
}

export function inspectionPayload(
  form: InspectionForm,
  equipmentId: string | null,
): CreateFindingInput {
  const checklist = itemOrder(form)
    .map((item) => ({ item, entry: form.checklist[item] }))
    .filter((x): x is { item: string; entry: ChecklistEntry & { result: FindingResult } } =>
      Boolean(x.entry?.result),
    )
    .map(({ item, entry }) => ({
      item,
      result: entry.result,
      note: entry.note?.trim() || undefined,
    }));
  return {
    equipmentId,
    checklist,
    readings: readingsPayload(form.readings),
    overall: overallResult(form),
    notes: form.notes.trim() || null,
    visibleToCustomer: form.visibleToCustomer,
  };
}

/** True when nothing was entered (no draft worth keeping). */
export function isInspectionEmpty(form: InspectionForm): boolean {
  return (
    checkedCount(form) === 0 &&
    !form.notes.trim() &&
    Object.values(form.readings).every((v) => !v.trim()) &&
    form.overall === 'auto' &&
    form.extraItems.length === 0
  );
}

export { DEFAULT_READINGS };
