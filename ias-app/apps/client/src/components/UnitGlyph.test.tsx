import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { EQUIPMENT_TYPES } from '@ias/shared';
import { LAMP } from '../model3d/model3d';
import { UnitGlyph, glyphKindFor } from './UnitGlyph';

describe('UnitGlyph', () => {
  it('gives every equipment type a silhouette a customer recognizes', () => {
    for (const type of EQUIPMENT_TYPES) expect(glyphKindFor(type)).toBeTruthy();
    expect(glyphKindFor('condenser')).toBe('outdoor');
    expect(glyphKindFor('heat_pump')).toBe('outdoor');
    expect(glyphKindFor('air_handler')).toBe('handler');
    expect(glyphKindFor('furnace')).toBe('handler');
    expect(glyphKindFor('mini_split')).toBe('minisplit');
    expect(glyphKindFor('thermostat')).toBe('thermostat');
    expect(glyphKindFor('package_unit')).toBe('rooftop');
    expect(glyphKindFor('air_quality')).toBe('air');
  });

  it('is colored like the unit in the 3D model and hidden from screen readers unless titled', () => {
    const { container, rerender } = render(<UnitGlyph type="condenser" condition="repair" />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('style')).toContain(LAMP.repair!);
    rerender(<UnitGlyph type="thermostat" condition="" title="Thermostat" />);
    const titled = container.querySelector('svg')!;
    expect(titled.getAttribute('role')).toBe('img');
    expect(titled.getAttribute('aria-label')).toBe('Thermostat');
    expect(titled.getAttribute('style')).toContain(LAMP['']!);
  });
});
