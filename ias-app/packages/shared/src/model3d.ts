/**
 * Facts behind the client app's 3D model of a property (docs/model3d-kit/SPEC.md):
 * the kind of building, its floors and where each unit sits.
 *
 * Shape and floors are set by the office on the property (or picked by the
 * customer when adding an address); spot and floor are set on the equipment.
 * When they are empty, these helpers decide.
 */
import type { BuildingShape, CustomerType, EquipmentSpot, EquipmentType, FindingResult } from './enums';

export const MODEL3D_MIN_FLOORS = 1;
export const MODEL3D_MAX_FLOORS = 60;

/** A home is drawn as a house and a business as an office until someone picks a shape. */
export function defaultBuildingShape(customerType: CustomerType): BuildingShape {
  return customerType === 'commercial' ? 'office' : 'house';
}

const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Words in the free-text location (English and Spanish), checked in this order. */
const SPOT_WORDS: readonly [EquipmentSpot, RegExp][] = [
  ['attic', /\b(attic|atico)/],
  ['roof', /\b(roof|techo|azotea)/],
  ['outside', /\b(yard|patio|side|back|outside|exterior|jardin)/],
];

const OUTSIDE_TYPES: readonly EquipmentType[] = ['condenser', 'heat_pump', 'package_unit'];
const ROOF_TYPES: readonly EquipmentType[] = ['cooling_tower', 'chiller'];

/**
 * Where a unit sits when nobody said: from its location text ("Attic",
 * "Side yard", "Azotea"), else from its type (outdoor units outside, chillers
 * and cooling towers on the roof, everything else inside).
 */
export function inferEquipmentSpot(type: EquipmentType, location: string | null | undefined): EquipmentSpot {
  if (location) {
    const text = fold(location);
    for (const [spot, words] of SPOT_WORDS) if (words.test(text)) return spot;
  }
  if (OUTSIDE_TYPES.includes(type)) return 'outside';
  if (ROOF_TYPES.includes(type)) return 'roof';
  return 'inside';
}

/** Condition of a unit in the model, from the newest finding the customer can see. */
export type Model3dCondition = 'good' | 'watch' | 'repair' | '';

export function model3dCondition(result: FindingResult | null | undefined): Model3dCondition {
  switch (result) {
    case 'ok':
      return 'good';
    case 'attention':
      return 'watch';
    case 'repair':
      return 'repair';
    default:
      return '';
  }
}
