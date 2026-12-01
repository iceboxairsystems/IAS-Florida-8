/**
 * Builds a first draft of the work summary from the inspection results, in
 * the customer's language (they read it on the invoice). The technician
 * edits it before completing the job.
 */
import { checklistItemLabel, type EquipmentDto, type FindingDto, type Language } from '@ias/shared';

const WORDS: Record<
  Language,
  { ok: string; attention: string; repair: string; inspected: string }
> = {
  en: {
    ok: 'Everything checked is working properly.',
    attention: 'Keep an eye on',
    repair: 'Needs repair',
    inspected: 'Inspected',
  },
  es: {
    ok: 'Todo lo revisado funciona correctamente.',
    attention: 'Vigilar',
    repair: 'Necesita reparación',
    inspected: 'Revisado',
  },
};

export function equipmentTitle(
  equipment: Pick<EquipmentDto, 'name' | 'brand' | 'model'> | undefined,
  fallback: string,
): string {
  if (!equipment) return fallback;
  return equipment.name || [equipment.brand, equipment.model].filter(Boolean).join(' ') || fallback;
}

export function summaryFromFindings(
  findings: readonly FindingDto[],
  equipment: readonly EquipmentDto[],
  language: Language,
  typeLabel: (type: EquipmentDto['type']) => string,
): string {
  const w = WORDS[language];
  const blocks = findings.map((finding) => {
    const unit = equipment.find((e) => e.id === finding.equipmentId);
    const lines: string[] = [];
    const repair = finding.checklist.filter((c) => c.result === 'repair');
    const attention = finding.checklist.filter((c) => c.result === 'attention');
    const describe = (c: FindingDto['checklist'][number]) =>
      `${checklistItemLabel(c.item, language)}${c.note ? ` (${c.note.trim().replace(/[.\s]+$/, '')})` : ''}`;
    if (repair.length) lines.push(`${w.repair}: ${repair.map(describe).join('; ')}.`);
    if (attention.length) lines.push(`${w.attention}: ${attention.map(describe).join('; ')}.`);
    if (!repair.length && !attention.length && finding.checklist.length) lines.push(w.ok);
    if (finding.notes) lines.push(finding.notes);
    const body = lines.join(' ');
    return unit
      ? `${w.inspected} ${equipmentTitle(unit, typeLabel(unit.type))}. ${body}`.trim()
      : body;
  });
  return blocks.filter(Boolean).join('\n');
}
