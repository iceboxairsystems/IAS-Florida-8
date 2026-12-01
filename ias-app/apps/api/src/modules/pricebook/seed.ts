/**
 * Price book seed. Owner: money agent.
 * Cross-module contract: called by src/db/seed.ts. Idempotent by code.
 *
 * Seeds the plans and services the business already defined, plus a small
 * starter set of common HVAC repairs and materials so estimates can be built
 * on day one. Costs are left empty: the real list (about 288 items, with
 * costs) is imported from the owner's spreadsheet (Price book > Import).
 *
 * Items that already exist are left exactly as they are, so running the seed
 * again never overwrites prices or names the owner changed in the app.
 */
import { DEFAULT_SETTINGS, type PriceBookCategory } from '@ias/shared';
import type { DbOrTx } from '../../db/client';
import { priceBookItems } from '../../db/schema';

interface SeedItem {
  code: string;
  name: string;
  nameEs: string;
  description?: string;
  descriptionEs?: string;
  category: PriceBookCategory;
  unit: string;
  unitPriceCents: number;
  taxable: boolean;
  memberDiscountEligible: boolean;
  sortOrder: number;
}

/** Plans and services defined in the client's specification and website terms. */
export const BUSINESS_ITEMS: SeedItem[] = [
  {
    code: 'DIAG-RES',
    name: 'Residential diagnostic visit',
    nameEs: 'Visita de diagnóstico residencial',
    description:
      'Waived when you approve the work and we complete it. Active Deep Freeze members are not charged. Added automatically to the invoice when it applies.',
    descriptionEs:
      'Sin cargo si aprueba el trabajo y lo completamos. Los miembros activos de Deep Freeze no lo pagan. Se agrega solo a la factura cuando corresponde.',
    category: 'diagnostic',
    unit: 'visit',
    unitPriceCents: DEFAULT_SETTINGS.diagnosticFeeCents,
    taxable: DEFAULT_SETTINGS.diagnosticFeeTaxable,
    memberDiscountEligible: false,
    sortOrder: 10,
  },
  {
    code: 'COLD-SNAP',
    name: 'Cold Snap deep cleaning',
    nameEs: 'Cold Snap: lavado profundo del equipo',
    description: 'One-time deep cleaning of the system.',
    descriptionEs: 'Lavado profundo del equipo, una sola vez.',
    category: 'maintenance',
    unit: 'each',
    unitPriceCents: 50_000,
    taxable: false,
    memberDiscountEligible: false,
    sortOrder: 10,
  },
  {
    code: 'DEEP-FREEZE',
    name: 'Deep Freeze membership (monthly)',
    nameEs: 'Membresía Deep Freeze (mensual)',
    description:
      'Two maintenance visits a year, 10% off repairs, no diagnostic fee. Covers one system.',
    descriptionEs:
      'Dos mantenimientos al año, 10% en reparaciones, sin cargo de diagnóstico. Cubre un equipo.',
    category: 'plan',
    unit: 'month',
    unitPriceCents: DEFAULT_SETTINGS.deepFreezeMonthlyCents,
    taxable: false,
    memberDiscountEligible: false,
    sortOrder: 10,
  },
  {
    code: 'DEEP-FREEZE-ADD',
    name: 'Deep Freeze additional system (monthly)',
    nameEs: 'Deep Freeze, equipo adicional (mensual)',
    description: 'Each additional AC or heat pump at the same property.',
    descriptionEs:
      'Cada equipo adicional (aire acondicionado o bomba de calor) en la misma propiedad.',
    category: 'plan',
    unit: 'month',
    unitPriceCents: 2_500,
    taxable: false,
    memberDiscountEligible: false,
    sortOrder: 20,
  },
  {
    code: 'GLACIER',
    name: 'Glacier commercial maintenance (quarterly)',
    nameEs: 'Glacier: mantenimiento comercial trimestral',
    description:
      'Fan coils, air handlers, chillers and towers. Price, visits and response times are set in the written agreement (quote).',
    descriptionEs:
      'Fan coils, manejadoras, chillers y torres. El precio, las visitas y los tiempos de respuesta van según el contrato escrito (cotización).',
    category: 'commercial',
    unit: 'agreement',
    unitPriceCents: 0,
    taxable: false,
    memberDiscountEligible: false,
    sortOrder: 10,
  },
];

/** Common repairs and materials, to be replaced by the owner's full list. */
export const STARTER_ITEMS: SeedItem[] = [
  {
    code: 'CAP-DUAL',
    name: 'Dual run capacitor replacement (up to 45/5 µF)',
    nameEs: 'Cambio de capacitor doble (hasta 45/5 µF)',
    category: 'repair',
    unit: 'each',
    unitPriceCents: 28_500,
    taxable: true,
    memberDiscountEligible: true,
    sortOrder: 10,
  },
  {
    code: 'CONTACTOR',
    name: 'Contactor replacement (single or double pole, 30 A)',
    nameEs: 'Cambio de contactor (uno o dos polos, 30 A)',
    category: 'repair',
    unit: 'each',
    unitPriceCents: 24_500,
    taxable: true,
    memberDiscountEligible: true,
    sortOrder: 20,
  },
  {
    code: 'BLOWER-MOTOR',
    name: 'Blower motor replacement (PSC, up to 1/2 HP)',
    nameEs: 'Cambio de motor del ventilador (PSC, hasta 1/2 HP)',
    category: 'repair',
    unit: 'each',
    unitPriceCents: 65_000,
    taxable: true,
    memberDiscountEligible: true,
    sortOrder: 30,
  },
  {
    code: 'LABOR-HR',
    name: 'Labor (per hour)',
    nameEs: 'Mano de obra (por hora)',
    category: 'repair',
    unit: 'hour',
    unitPriceCents: 12_500,
    taxable: false,
    memberDiscountEligible: true,
    sortOrder: 90,
  },
  {
    code: 'DRAIN-FLUSH',
    name: 'Condensate drain line flush and treatment',
    nameEs: 'Limpieza y tratamiento de la línea de drenaje',
    category: 'drainage',
    unit: 'each',
    unitPriceCents: 14_900,
    taxable: false,
    memberDiscountEligible: true,
    sortOrder: 10,
  },
  {
    code: 'COND-PUMP',
    name: 'Condensate pump replacement',
    nameEs: 'Cambio de bomba de condensado',
    category: 'drainage',
    unit: 'each',
    unitPriceCents: 32_500,
    taxable: true,
    memberDiscountEligible: true,
    sortOrder: 20,
  },
  {
    code: 'R410A-LB',
    name: 'Refrigerant R-410A (per lb)',
    nameEs: 'Refrigerante R-410A (por libra)',
    category: 'material',
    unit: 'lb',
    unitPriceCents: 9_500,
    taxable: true,
    memberDiscountEligible: true,
    sortOrder: 10,
  },
  {
    code: 'FILTER-1IN',
    name: 'Air filter, 1 inch (standard size)',
    nameEs: 'Filtro de aire de 1 pulgada (medida estándar)',
    category: 'material',
    unit: 'each',
    unitPriceCents: 2_500,
    taxable: true,
    memberDiscountEligible: true,
    sortOrder: 20,
  },
  {
    code: 'TSTAT-PROG',
    name: 'Programmable thermostat, installed',
    nameEs: 'Termostato programable, instalado',
    category: 'thermostat',
    unit: 'each',
    unitPriceCents: 32_500,
    taxable: true,
    memberDiscountEligible: true,
    sortOrder: 10,
  },
  {
    code: 'UV-LIGHT',
    name: 'UV germicidal light, installed',
    nameEs: 'Lámpara germicida UV, instalada',
    category: 'air_quality',
    unit: 'each',
    unitPriceCents: 49_500,
    taxable: true,
    memberDiscountEligible: true,
    sortOrder: 10,
  },
];

export async function seedPriceBook(db: DbOrTx): Promise<void> {
  const rows = [...BUSINESS_ITEMS, ...STARTER_ITEMS].map((item) => ({
    code: item.code,
    name: item.name,
    nameEs: item.nameEs,
    description: item.description ?? null,
    descriptionEs: item.descriptionEs ?? null,
    category: item.category,
    unit: item.unit,
    unitPriceCents: item.unitPriceCents,
    unitCostCents: null,
    taxable: item.taxable,
    memberDiscountEligible: item.memberDiscountEligible,
    active: true,
    sortOrder: item.sortOrder,
  }));
  await db.insert(priceBookItems).values(rows).onConflictDoNothing({ target: priceBookItems.code });
}
