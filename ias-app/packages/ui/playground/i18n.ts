import { useI18n, defineDictionaries, useT } from '../src';

/** Typed app dictionary (shows how apps use defineDictionaries + useT<AppKey>). */
export const dictionaries = defineDictionaries({
  en: {
    'nav.today': 'Today',
    'nav.schedule': 'Schedule',
    'nav.job': 'Job',
    'nav.estimates': 'Estimates',
    'nav.customers': 'Customers',
    'nav.components': 'Components',
    'nav.office': 'Office',
    'nav.sales': 'Sales',
    'nav.system': 'Design system',
    'greeting': 'Good morning, {name}',
    'search.global': 'Search customers, jobs, invoices…',
  },
  es: {
    'nav.today': 'Hoy',
    'nav.schedule': 'Agenda',
    'nav.job': 'Trabajo',
    'nav.estimates': 'Presupuestos',
    'nav.customers': 'Clientes',
    'nav.components': 'Componentes',
    'nav.office': 'Oficina',
    'nav.sales': 'Ventas',
    'nav.system': 'Sistema de diseño',
    'greeting': 'Buenos días, {name}',
    'search.global': 'Buscar clientes, trabajos, facturas…',
  },
});

export type AppKey = keyof typeof dictionaries.en;

export const useAppT = () => useT<AppKey>();

/** Inline bilingual text for demo content: L('Hello', 'Hola'). */
export function useL() {
  const { language } = useI18n();
  return (en: string, es: string) => (language === 'es' ? es : en);
}
