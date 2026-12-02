import { describe, expect, it } from 'vitest';
import { defaultBuildingShape, inferEquipmentSpot, model3dCondition } from './model3d';

describe('3D model facts', () => {
  it('draws homes as houses and businesses as offices by default', () => {
    expect(defaultBuildingShape('residential')).toBe('house');
    expect(defaultBuildingShape('commercial')).toBe('office');
  });

  it('reads the spot from the location text, in English and Spanish', () => {
    expect(inferEquipmentSpot('air_handler', 'Attic')).toBe('attic');
    expect(inferEquipmentSpot('air_handler', 'En el ático')).toBe('attic');
    expect(inferEquipmentSpot('air_handler', 'ATICO')).toBe('attic');
    expect(inferEquipmentSpot('condenser', 'Roof')).toBe('roof');
    expect(inferEquipmentSpot('package_unit', 'Techo del garaje')).toBe('roof');
    expect(inferEquipmentSpot('mini_split', 'Azotea')).toBe('roof');
    expect(inferEquipmentSpot('air_handler', 'Side yard')).toBe('outside');
    expect(inferEquipmentSpot('air_handler', 'Backyard')).toBe('outside');
    expect(inferEquipmentSpot('air_handler', 'Back patio')).toBe('outside');
    expect(inferEquipmentSpot('thermostat', 'Outside wall')).toBe('outside');
    expect(inferEquipmentSpot('air_handler', 'Exterior')).toBe('outside');
    expect(inferEquipmentSpot('air_handler', 'Jardín')).toBe('outside');
    // "inside" contains "side" but is not outside.
    expect(inferEquipmentSpot('air_handler', 'Inside the closet')).toBe('inside');
    // Attic wins over the other words.
    expect(inferEquipmentSpot('air_handler', 'Attic, above the back porch')).toBe('attic');
  });

  it('falls back to the type when the location says nothing', () => {
    for (const type of ['condenser', 'heat_pump', 'package_unit'] as const) {
      expect(inferEquipmentSpot(type, null)).toBe('outside');
      expect(inferEquipmentSpot(type, 'Garage')).toBe('outside');
    }
    expect(inferEquipmentSpot('chiller', undefined)).toBe('roof');
    expect(inferEquipmentSpot('cooling_tower', '')).toBe('roof');
    for (const type of ['split_system', 'air_handler', 'furnace', 'fan_coil', 'ahu', 'mini_split', 'thermostat', 'air_quality', 'other'] as const) {
      expect(inferEquipmentSpot(type, 'Hall closet')).toBe('inside');
    }
  });

  it('maps finding results to the colors of the model', () => {
    expect(model3dCondition('ok')).toBe('good');
    expect(model3dCondition('attention')).toBe('watch');
    expect(model3dCondition('repair')).toBe('repair');
    expect(model3dCondition(null)).toBe('');
    expect(model3dCondition(undefined)).toBe('');
  });
});
