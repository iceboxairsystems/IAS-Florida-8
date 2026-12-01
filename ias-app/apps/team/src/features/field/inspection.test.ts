import { describe, expect, it } from 'vitest';
import type { EquipmentDto, FindingDto } from '@ias/shared';
import {
  DEFAULT_KEYS,
  checkedCount,
  emptyInspection,
  inspectionFromFinding,
  inspectionPayload,
  isInspectionEmpty,
  markRestOk,
  overallResult,
  readingsPayload,
} from './inspection';
import { summaryFromFindings } from './workSummary';

const finding = (over: Partial<FindingDto> = {}): FindingDto => ({
  id: 'f1',
  jobId: 'j1',
  equipmentId: 'e1',
  overall: 'repair',
  checklist: [
    { item: 'filter', result: 'attention', note: 'Dirty' },
    { item: 'capacitor', result: 'repair', note: '28 µF' },
    { item: 'Smart vent', result: 'ok' },
  ],
  readings: { suction_psi: 118, note: 'steady' },
  notes: 'Replace the capacitor.',
  visibleToCustomer: true,
  createdById: null,
  createdAt: '2026-12-01T15:00:00.000Z',
  updatedAt: '2026-12-01T15:00:00.000Z',
  ...over,
});

describe('inspection form', () => {
  it('starts empty and counts nothing', () => {
    const form = emptyInspection();
    expect(checkedCount(form)).toBe(0);
    expect(overallResult(form)).toBe('ok');
    expect(isInspectionEmpty(form)).toBe(true);
  });

  it('marks the rest OK without touching what was set', () => {
    const form = markRestOk({
      ...emptyInspection(),
      checklist: { capacitor: { result: 'repair' } },
    });
    expect(checkedCount(form)).toBe(DEFAULT_KEYS.length);
    expect(form.checklist.capacitor?.result).toBe('repair');
    expect(form.checklist.filter?.result).toBe('ok');
    expect(overallResult(form)).toBe('repair');
  });

  it('lets the technician override the automatic overall result', () => {
    const form = {
      ...emptyInspection(),
      checklist: { filter: { result: 'attention' as const } },
      overall: 'ok' as const,
    };
    expect(overallResult(form)).toBe('ok');
    expect(overallResult({ ...form, overall: 'auto' })).toBe('attention');
  });

  it('round-trips a saved finding, keeping custom items', () => {
    const form = inspectionFromFinding(finding());
    expect(form.extraItems).toEqual(['Smart vent']);
    expect(form.overall).toBe('auto');
    expect(form.readings).toEqual({ suction_psi: '118', note: 'steady' });
    const payload = inspectionPayload(form, 'e1');
    expect(payload.checklist).toEqual([
      { item: 'filter', result: 'attention', note: 'Dirty' },
      { item: 'capacitor', result: 'repair', note: '28 µF' },
      { item: 'Smart vent', result: 'ok', note: undefined },
    ]);
    expect(payload).toMatchObject({
      equipmentId: 'e1',
      overall: 'repair',
      notes: 'Replace the capacitor.',
      visibleToCustomer: true,
    });
  });

  it('keeps a manual overall that differs from the worst item', () => {
    expect(inspectionFromFinding(finding({ overall: 'attention' })).overall).toBe('attention');
  });

  it('sends numbers as numbers and skips blank readings', () => {
    expect(readingsPayload({ a: '118', b: ' 42,5 ', c: '', d: 'n/a', e: '-3' })).toEqual({
      a: 118,
      b: 42.5,
      d: 'n/a',
      e: -3,
    });
  });

  it('leaves unchecked items out of the payload', () => {
    const payload = inspectionPayload(
      { ...emptyInspection(), checklist: { filter: { note: 'just a note' } } },
      null,
    );
    expect(payload.checklist).toEqual([]);
    expect(payload.equipmentId).toBeNull();
    expect(payload.notes).toBeNull();
  });
});

describe('work summary from findings', () => {
  const unit = {
    id: 'e1',
    name: 'Outdoor unit',
    type: 'condenser',
    brand: 'Trane',
    model: 'XR16',
  } as EquipmentDto;

  it('writes it in the customer language', () => {
    const text = summaryFromFindings([finding()], [unit], 'es', () => 'Condensadora');
    expect(text).toContain('Revisado Outdoor unit.');
    expect(text).toContain('Necesita reparación: Capacitor (28 µF).');
    expect(text).toContain('Vigilar: Filtro de aire (Dirty).');
    expect(text).toContain('Replace the capacitor.');
  });

  it('says everything is fine when nothing needs work', () => {
    const ok = finding({
      checklist: [{ item: 'filter', result: 'ok' }],
      notes: null,
      equipmentId: null,
    });
    expect(summaryFromFindings([ok], [unit], 'en', () => '')).toBe(
      'Everything checked is working properly.',
    );
  });
});
