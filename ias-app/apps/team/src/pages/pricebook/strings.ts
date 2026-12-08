/**
 * Strings of the price book screen that are not in the office dictionaries
 * yet (src/i18n/money.ts is owned by another area). Same shape and lookup as
 * the app dictionaries; move them there when convenient.
 */
import { useI18n } from '@ias/ui';

export const PRICE_BOOK_STRINGS = {
  en: {
    searchPlaceholder: 'Search by name, code or part number',
    subcategory: 'Subcategory',
    allSubcategories: 'All subcategories',
    noSubcategory: 'Other',
    partNumber: 'Part number',
    partNumberShort: 'P/N',
    internalNotes: 'Internal notes',
    internalNotesHint: 'Supplier links and part sources. Never shown to customers.',
    hasNotes: 'Has internal notes',
    margin: 'Margin',
    costShort: 'Cost',
    quoteOnSite: 'Quote on site',
    items: '{count} items',
    item: '1 item',
    showing: 'Showing {shown} of {total} items',
    collapseAll: 'Collapse all',
    expandAll: 'Expand all',
    collapse: 'Collapse {name}',
    expand: 'Expand {name}',
    perUnit: 'per {unit}',
    noMatches: 'No items match your search',
    noMatchesHint: 'Try another word, the code (S-0077, M-0012) or a part number.',
    clearSearch: 'Show all items',
    inactiveBadge: 'Inactive',
    openItem: 'Open {name}',
  },
  es: {
    searchPlaceholder: 'Busca por nombre, código o número de parte',
    subcategory: 'Subcategoría',
    allSubcategories: 'Todas las subcategorías',
    noSubcategory: 'Otros',
    partNumber: 'Número de parte',
    partNumberShort: 'N/P',
    internalNotes: 'Notas internas',
    internalNotesHint: 'Enlaces de proveedores y dónde conseguir la pieza. Nunca se muestran al cliente.',
    hasNotes: 'Tiene notas internas',
    margin: 'Margen',
    costShort: 'Costo',
    quoteOnSite: 'Cotizar en sitio',
    items: '{count} artículos',
    item: '1 artículo',
    showing: 'Mostrando {shown} de {total} artículos',
    collapseAll: 'Contraer todo',
    expandAll: 'Expandir todo',
    collapse: 'Contraer {name}',
    expand: 'Expandir {name}',
    perUnit: 'por {unit}',
    noMatches: 'Ningún artículo coincide con tu búsqueda',
    noMatchesHint: 'Prueba con otra palabra, el código (S-0077, M-0012) o un número de parte.',
    clearSearch: 'Mostrar todos los artículos',
    inactiveBadge: 'Inactivo',
    openItem: 'Abrir {name}',
  },
} as const satisfies { en: Record<string, string>; es: Record<string, string> };

export type PriceBookStringKey = keyof typeof PRICE_BOOK_STRINGS.en;
type Vars = Record<string, string | number>;

/** "{count} items" with { count: 3 } → "3 items". */
export function fillString(template: string, vars: Vars = {}): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

/** Translator for the price book screen, following the app language. */
export function usePriceBookStrings(): (key: PriceBookStringKey, vars?: Vars) => string {
  const { language } = useI18n();
  const table: Record<PriceBookStringKey, string> = language === 'es' ? PRICE_BOOK_STRINGS.es : PRICE_BOOK_STRINGS.en;
  return (key, vars) => fillString(table[key], vars);
}
