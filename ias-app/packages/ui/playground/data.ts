/* Realistic demo data for the playground. Times are America/New_York (EST = UTC−5 in December). */
import type { ScheduleJob, ScheduleTechnician, TimelineItem } from '../src';

/** Tue Dec 1 2026, h:m in Miami. */
export function ny(h: number, m = 0, dayOffset = 0): Date {
  return new Date(Date.UTC(2026, 11, 1 + dayOffset, h + 5, m));
}

export const DEMO_NOW = ny(11, 20);

export const technicians: ScheduleTechnician[] = [
  { id: 't1', name: 'Carlos Ramírez', color: 'ice', subtitle: 'Lead' },
  { id: 't2', name: 'Luis Herrera', color: 'mint' },
  { id: 't3', name: 'Daniel Ortiz', color: 'violet' },
];

export const jobs: ScheduleJob[] = [
  { id: 'j1', number: 'J-1038', title: 'Deep Freeze tune-up', customer: 'María López', location: 'Coral Gables', start: ny(8), end: ny(9, 30), technicianIds: ['t1'], status: 'completed', type: 'maintenance' },
  { id: 'j2', number: 'J-1042', title: 'AC not cooling', customer: 'Roberto Díaz', location: 'Kendall', start: ny(10), end: ny(12), technicianIds: ['t1'], status: 'in_progress', type: 'service_call' },
  { id: 'j3', number: 'J-1045', title: 'Capacitor + contactor', customer: 'Sofía Méndez', location: 'Westchester', start: ny(13), end: ny(14, 30), technicianIds: ['t1'], status: 'scheduled', type: 'service_call' },
  { id: 'j4', number: 'J-1047', title: 'Chiller inspection', customer: 'Brickell Bay Tower', location: 'Brickell', start: ny(15), end: ny(16, 30), technicianIds: ['t1', 't3'], status: 'scheduled', type: 'commercial_maintenance' },
  { id: 'j5', number: 'J-1049', title: 'No cooling, baby at home', customer: 'Valeria Ruiz', location: 'Hialeah', start: ny(18), end: ny(19, 30), technicianIds: ['t1'], status: 'scheduled', type: 'emergency' },
  { id: 'j6', number: 'J-1039', title: 'Install 3-ton Carrier split', customer: 'The Garcías', location: 'Pinecrest', start: ny(8), end: ny(14), technicianIds: ['t2'], status: 'in_progress', type: 'installation' },
  { id: 'j7', number: 'J-1044', title: 'Warranty check', customer: 'Pedro Alonso', location: 'Pinecrest', start: ny(11), end: ny(12), technicianIds: ['t2'], status: 'scheduled', type: 'service_call' },
  { id: 'j8', number: 'J-1046', title: 'Duct inspection', customer: 'Lucía Fernández', location: 'Miami Lakes', start: ny(15, 30), end: ny(17), technicianIds: ['t2'], status: 'scheduled', type: 'estimate_visit' },
  { id: 'j9', number: 'J-1036', title: 'Glacier quarterly service', customer: 'Brickell Bay Tower', location: 'Brickell', start: ny(8, 30), end: ny(10, 30), technicianIds: ['t3'], status: 'completed', type: 'commercial_maintenance' },
  { id: 'j10', number: 'J-1043', title: 'Drain line clog', customer: 'Ana Torres', location: 'Doral', start: ny(11), end: ny(12, 30), technicianIds: ['t3'], status: 'en_route', type: 'service_call' },
  { id: 'j11', number: 'J-1048', title: 'Fan coil noise', customer: 'Aventura Suites', location: 'Aventura', start: ny(13), end: ny(14), technicianIds: ['t3'], status: 'scheduled', type: 'commercial_maintenance' },
  { id: 'j12', number: 'J-1050', title: 'Estimate: new system', customer: 'Jorge Castillo', location: 'Miami Shores', start: ny(13), end: ny(14), technicianIds: [], status: 'scheduled', type: 'estimate_visit' },
  /* Other days of the week */
  { id: 'w1', title: 'Thermostat swap', customer: 'Elena Vargas', start: ny(9, 0, -1), end: ny(10, 0, -1), technicianIds: ['t2'], status: 'completed' },
  { id: 'w2', title: 'Deep Freeze tune-up', customer: 'Marco Silva', start: ny(14, 0, -1), end: ny(15, 0, -1), technicianIds: ['t1'], status: 'completed', type: 'maintenance' },
  { id: 'w3', title: 'Compressor won’t start', customer: 'Isabel Romero', start: ny(8, 0, 1), end: ny(10, 0, 1), technicianIds: ['t1'], status: 'scheduled' },
  { id: 'w4', title: 'Mini split install', customer: 'Tomás Gil', start: ny(10, 0, 1), end: ny(15, 0, 1), technicianIds: ['t2', 't3'], status: 'scheduled', type: 'installation' },
  { id: 'w5', title: 'Glacier quarterly service', customer: 'Aventura Suites', start: ny(9, 0, 2), end: ny(12, 0, 2), technicianIds: ['t3'], status: 'scheduled', type: 'commercial_maintenance' },
  { id: 'w6', title: 'Leak search', customer: 'Camila Reyes', start: ny(13, 0, 2), end: ny(15, 0, 2), technicianIds: ['t1'], status: 'scheduled' },
  { id: 'w7', title: 'Water on the floor', customer: 'Diego Navarro', start: ny(19, 0, 3), end: ny(20, 0, 3), technicianIds: ['t2'], status: 'scheduled', type: 'emergency' },
  { id: 'w8', title: 'Air quality check', customer: 'Paula Medina', start: ny(10, 0, 3), end: ny(11, 0, 3), technicianIds: ['t3'], status: 'canceled' },
  { id: 'w9', title: 'Deep Freeze tune-up', customer: 'Raúl Ponce', start: ny(9, 0, 4), end: ny(10, 30, 4), technicianIds: ['t1'], status: 'scheduled', type: 'maintenance' },
];

export interface DemoCustomer {
  id: string;
  name: string;
  phone: string;
  address: string;
  type: 'residential' | 'commercial';
  member?: boolean;
}

export const customers: DemoCustomer[] = [
  { id: 'c1', name: 'María López', phone: '+13055550142', address: '1420 Alhambra Cir, Coral Gables', type: 'residential', member: true },
  { id: 'c2', name: 'Roberto Díaz', phone: '+13055550198', address: '11820 SW 104th St, Kendall', type: 'residential', member: true },
  { id: 'c3', name: 'Brickell Bay Tower', phone: '+13055550111', address: '1001 Brickell Bay Dr, Miami', type: 'commercial' },
  { id: 'c4', name: 'Sofía Méndez', phone: '+13055550177', address: '8740 SW 40th St, Westchester', type: 'residential' },
  { id: 'c5', name: 'Aventura Suites', phone: '+13055550160', address: '19501 Biscayne Blvd, Aventura', type: 'commercial' },
  { id: 'c6', name: 'Ana Torres', phone: '+13055550133', address: '10400 NW 41st St, Doral', type: 'residential' },
  { id: 'c7', name: 'Lucía Fernández', phone: '+13055550189', address: '6200 Main St, Miami Lakes', type: 'residential', member: true },
  { id: 'c8', name: 'Valeria Ruiz', phone: '+13055550155', address: '890 W 49th St, Hialeah', type: 'residential' },
  { id: 'c9', name: 'Jorge Castillo', phone: '+13055550121', address: '9900 NE 2nd Ave, Miami Shores', type: 'residential' },
  { id: 'c10', name: 'The Garcías', phone: '+13055550104', address: '12345 SW 67th Ave, Pinecrest', type: 'residential', member: true },
];

/** Fake async search with latency, like the API. */
export function searchCustomers(query: string, signal: AbortSignal): Promise<DemoCustomer[]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const q = query
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase();
      resolve(
        customers.filter((c) =>
          `${c.name} ${c.address} ${c.phone}`
            .normalize('NFD')
            .replace(/[̀-ͯ]/g, '')
            .toLowerCase()
            .includes(q),
        ),
      );
    }, 350);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new DOMException('aborted', 'AbortError'));
    });
  });
}

export interface PriceItem {
  id: string;
  name: string;
  category: string;
  priceCents: number;
}

export const priceList: PriceItem[] = [
  { id: 'p1', name: 'Run capacitor 45/5 µF', category: 'Repair', priceCents: 18900 },
  { id: 'p2', name: 'Contactor 2-pole 30A', category: 'Repair', priceCents: 9600 },
  { id: 'p3', name: 'Drain line flush + tablets', category: 'Drainage', priceCents: 14500 },
  { id: 'p4', name: 'R-410A refrigerant (per lb)', category: 'Material', priceCents: 9500 },
  { id: 'p5', name: 'Smart thermostat (installed)', category: 'Thermostat', priceCents: 34900 },
  { id: 'p6', name: 'Evaporator coil 3-ton', category: 'Repair', priceCents: 164000 },
  { id: 'p7', name: 'UV air purifier', category: 'Air quality', priceCents: 62500 },
  { id: 'p8', name: 'Cold Snap deep wash', category: 'Plan', priceCents: 50000 },
];

export function jobTimeline(es: boolean): TimelineItem[] {
  return [
    {
      id: 'e6',
      type: 'note',
      time: ny(10, 24),
      actor: 'Carlos Ramírez',
      description: es
        ? 'El capacitor marca 28 µF (nominal 45). Contactor con picaduras. Bobina limpia.'
        : 'Capacitor reads 28 µF (rated 45). Contactor pitted. Coil is clean.',
    },
    { id: 'e5', type: 'started', time: ny(10, 6), actor: 'Carlos Ramírez' },
    {
      id: 'e4',
      type: 'en_route',
      time: ny(9, 41),
      actor: 'Carlos Ramírez',
      description: es ? 'Aviso de “en camino” enviado por SMS al cliente.' : '“On the way” text sent to the customer.',
    },
    { id: 'e3', type: 'assigned', time: ny(15, 14, -1), actor: 'Ana · Office', description: 'Carlos Ramírez' },
    { id: 'e2', type: 'scheduled', time: ny(15, 13, -1), actor: 'Ana · Office', description: es ? 'Mar 1 dic · 10–12' : 'Tue, Dec 1 · 10–12' },
    { id: 'e1', type: 'created', time: ny(15, 12, -1), actor: es ? 'Solicitud desde la app' : 'Request from the customer app' },
  ];
}

/** Placeholder "photos" (inline SVG) so the playground works offline. */
function photo(hueA: string, hueB: string, kind: 'unit' | 'plate' | 'coil' | 'panel'): string {
  const shapes: Record<typeof kind, string> = {
    unit: `<rect x="70" y="60" width="260" height="190" rx="10" fill="#cbd5e1" opacity=".9"/><circle cx="200" cy="155" r="70" fill="#334155"/><circle cx="200" cy="155" r="62" fill="none" stroke="#94a3b8" stroke-width="3" stroke-dasharray="4 6"/><circle cx="200" cy="155" r="10" fill="#94a3b8"/>`,
    plate: `<rect x="90" y="80" width="220" height="140" rx="6" fill="#e2e8f0"/><rect x="108" y="100" width="120" height="10" fill="#475569"/><rect x="108" y="122" width="180" height="7" fill="#64748b"/><rect x="108" y="140" width="160" height="7" fill="#64748b"/><rect x="108" y="158" width="170" height="7" fill="#64748b"/><rect x="108" y="176" width="110" height="7" fill="#64748b"/>`,
    coil: Array.from({ length: 16 }, (_, i) => `<rect x="${60 + i * 18}" y="50" width="8" height="200" fill="#94a3b8" opacity="${0.5 + (i % 3) * 0.15}"/>`).join(''),
    panel: `<rect x="110" y="50" width="180" height="200" rx="8" fill="#1e293b"/><rect x="135" y="80" width="40" height="60" rx="4" fill="#f59e0b"/><rect x="190" y="80" width="70" height="26" rx="4" fill="#64748b"/><rect x="190" y="114" width="70" height="26" rx="4" fill="#64748b"/><circle cx="160" cy="190" r="18" fill="#38bdf8"/>`,
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${hueA}"/><stop offset="1" stop-color="${hueB}"/></linearGradient></defs><rect width="400" height="300" fill="url(#g)"/>${shapes[kind]}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const demoPhotos = [
  { id: 'ph1', url: photo('#0f766e', '#134e4a', 'unit'), name: 'Condenser', status: 'done' as const },
  { id: 'ph2', url: photo('#475569', '#1e293b', 'plate'), name: 'Nameplate', status: 'done' as const },
  { id: 'ph3', url: photo('#0369a1', '#0c4a6e', 'coil'), name: 'Evaporator coil', status: 'uploading' as const, progress: 0.64 },
  { id: 'ph4', url: photo('#7c2d12', '#431407', 'panel'), name: 'Electrical panel', status: 'error' as const, error: 'No signal' },
];
