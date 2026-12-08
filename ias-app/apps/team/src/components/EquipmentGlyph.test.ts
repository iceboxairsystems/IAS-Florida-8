import { describe, expect, it } from 'vitest';
import { EQUIPMENT_TYPES } from '@ias/shared';
import { equipmentGlyphSvg, equipmentGlyphUrl } from './EquipmentGlyph';

describe('equipment glyphs', () => {
  it('draws every equipment type as a self-contained SVG inside the 64px tile', () => {
    for (const type of EQUIPMENT_TYPES) {
      const svg = equipmentGlyphSvg(type);
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).toContain('<polygon');
      // Every coordinate stays inside the tile (no clipped drawings).
      const numbers = [...svg.matchAll(/points="([^"]+)"/g)].flatMap((m) => m[1]!.split(/[ ,]/).map(Number));
      expect(numbers.length).toBeGreaterThan(0);
      for (const n of numbers) {
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThanOrEqual(64);
      }
    }
  });

  it('memoizes data URIs per type and tile', () => {
    const a = equipmentGlyphUrl('condenser');
    expect(a.startsWith('data:image/svg+xml')).toBe(true);
    expect(equipmentGlyphUrl('condenser')).toBe(a);
    expect(equipmentGlyphUrl('condenser', 'slate')).not.toBe(a);
    expect(equipmentGlyphUrl('thermostat')).not.toBe(a);
  });
});
