/**
 * From the API's `model3d` object of a property to the data the drawing reads
 * (docs/model3d-kit/SPEC.md "Data"): adds each unit's label in the customer's
 * language and its link. Nothing else is added.
 */
import type { EquipmentType, PortalModel3dDto, PortalPropertyDto } from '@ias/shared';
import type { Model3dConditionKey, Model3dData } from './model3d';

export type ConditionLabels = Record<Model3dConditionKey, string>;

export const unitUrl = (id: string): string => `/equipment/${id}`;

/** Anchor of a property's drawing on the "My home" page. */
export const homeModelAnchor = (propertyId: string): string => `home-${propertyId}`;

export function buildModel3dData(
  model: PortalModel3dDto,
  labels: ConditionLabels,
  /** Name for units without one: their type in the customer's language. */
  unnamed: (id: string) => string,
): Model3dData {
  return {
    shape: model.shape,
    floors: model.floors,
    units: model.units.map((u) => ({
      id: u.id,
      name: u.name ?? unnamed(u.id),
      where: u.where,
      spot: u.spot,
      floor: u.floor,
      condition: u.condition,
      label: labels[u.condition],
      url: unitUrl(u.id),
    })),
  };
}

/** Type of each unit of a property, to name the ones without a name. */
export function typeById(property: Pick<PortalPropertyDto, 'equipment'>): Map<string, EquipmentType> {
  return new Map(property.equipment.map((e) => [e.id, e.type]));
}
