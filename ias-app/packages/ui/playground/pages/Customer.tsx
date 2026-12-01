import { CalendarPlus, Mail, MessageSquareText, Plus } from 'lucide-react';
import {
  AddressLink,
  Avatar,
  Badge,
  Button,
  Card,
  DataTable,
  EquipmentCard,
  MembershipCard,
  MoneyText,
  PhoneLink,
  StatusPill,
  useFormatters,
  type DataTableColumn,
} from '../../src';
import type { InvoiceStatus } from '@ias/shared';
import { useL } from '../i18n';

interface InvoiceRow {
  id: string;
  number: string;
  date: string;
  job: string;
  status: InvoiceStatus;
  total: number;
  balance: number;
}

const invoices: InvoiceRow[] = [
  { id: 'i1', number: 'INV-1088', date: '2026-12-01', job: 'AC not cooling', status: 'open', total: 42795, balance: 42795 },
  { id: 'i2', number: 'INV-1061', date: '2026-10-14', job: 'Drain line flush', status: 'partially_paid', total: 14500, balance: 4500 },
  { id: 'i3', number: 'INV-1032', date: '2026-06-02', job: 'Deep Freeze tune-up', status: 'paid', total: 0, balance: 0 },
  { id: 'i4', number: 'INV-0987', date: '2026-02-20', job: 'Smart thermostat', status: 'paid', total: 34900, balance: 0 },
  { id: 'i5', number: 'INV-0951', date: '2025-12-09', job: 'Duplicate invoice', status: 'void', total: 18900, balance: 0 },
];

export function CustomerPage() {
  const L = useL();
  const f = useFormatters();

  const columns: DataTableColumn<InvoiceRow>[] = [
    { id: 'number', header: L('Invoice', 'Factura'), mobile: 'title', sortValue: (r) => r.number, cell: (r) => r.number },
    { id: 'job', header: L('Job', 'Trabajo'), mobile: 'subtitle', cell: (r) => r.job },
    { id: 'date', header: L('Date', 'Fecha'), sortValue: (r) => r.date, cell: (r) => f.date(`${r.date}T17:00:00Z`, 'medium') },
    { id: 'status', header: L('Status', 'Estado'), mobile: 'meta', cell: (r) => <StatusPill kind="invoice" status={r.status} size="sm" /> },
    { id: 'total', header: L('Total', 'Total'), align: 'right', sortValue: (r) => r.total, cell: (r) => <MoneyText cents={r.total} /> },
    {
      id: 'balance',
      header: L('Balance', 'Saldo'),
      align: 'right',
      sortValue: (r) => r.balance,
      cell: (r) => <MoneyText cents={r.balance} strong tone={r.balance > 0 ? 'accent' : 'muted'} />,
    },
  ];

  return (
    <>
      <Card variant="glass" padding="lg" className="mb-6 overflow-hidden">
        <div aria-hidden className="pointer-events-none absolute -top-24 -right-24 size-72 rounded-full bg-accent/14 blur-3xl" />
        <div className="relative flex flex-col gap-5 md:flex-row md:items-center">
          <Avatar name="María López" size="xl" color="ice" />
          <div className="min-w-0 flex-1">
            <div className="eyebrow mb-1.5 text-accent">{L('Customer since 2024', 'Cliente desde 2024')}</div>
            <h1 className="font-display text-title font-normal">María López</h1>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge tone="primary" dot>
                {L('Residential', 'Residencial')}
              </Badge>
              <Badge>{L('Speaks Spanish', 'Habla español')}</Badge>
              <Badge tone="success" icon={MessageSquareText}>
                {L('Texts OK', 'Acepta SMS')}
              </Badge>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
              <PhoneLink phone="+13055550142" />
              <a href="mailto:maria.lopez@mail.com" className="inline-flex items-center gap-1.5 font-semibold text-primary hover:underline">
                <Mail aria-hidden className="size-4" /> maria.lopez@mail.com
              </a>
              <AddressLink address={{ line1: '1420 Alhambra Cir', city: 'Coral Gables', state: 'FL', zip: '33134' }} />
            </div>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Button variant="outline" iconLeft={<Plus aria-hidden />}>
              {L('Estimate', 'Presupuesto')}
            </Button>
            <Button iconLeft={<CalendarPlus aria-hidden />}>{L('Book visit', 'Agendar visita')}</Button>
          </div>
        </div>
      </Card>

      <div className="grid gap-6 2xl:grid-cols-[400px_minmax(0,1fr)]">
        <section aria-label={L('Memberships', 'Membresías')} className="grid content-start gap-6 md:grid-cols-2 2xl:grid-cols-1">
          <MembershipCard
            plan="deep_freeze"
            status="active"
            memberName="María López"
            memberSince="2025-03-12T15:00:00Z"
            priceCents={4900}
            nextVisit="2026-12-08T15:00:00Z"
            visits={{ used: 1, total: 2 }}
            showPerks
          />
          <MembershipCard
            plan="glacier"
            status="past_due"
            memberName="Brickell Bay Tower"
            propertyName="42 fan coils · 2 chillers"
            memberSince="2026-01-05T15:00:00Z"
            priceCents={285000}
          />
        </section>

        <div className="flex min-w-0 flex-col gap-6">
          <section aria-labelledby="equipment">
            <h2 id="equipment" className="mb-3 font-display text-heading font-normal">
              {L('Equipment', 'Equipos')}
            </h2>
            <div className="grid gap-4 md:grid-cols-2">
              <EquipmentCard
                type="split_system"
                name={L('Main house AC', 'Aire principal')}
                brand="Carrier"
                model="24ACC636A003"
                tonnage={3}
                refrigerant="R-410A"
                filterSize="20×25×1"
                installedOn="2019-05-14"
                location={L('Side yard', 'Patio lateral')}
                onClick={() => {}}
              />
              <EquipmentCard
                type="mini_split"
                name={L('Primary bedroom', 'Habitación principal')}
                brand="Mitsubishi"
                model="MSZ-GL12NA"
                tonnage={1}
                refrigerant="R-410A"
                installedOn="2023-08-02"
                location={L('2nd floor', '2.º piso')}
                onClick={() => {}}
              />
              <EquipmentCard
                type="condenser"
                name={L('Guest house', 'Casa de huéspedes')}
                brand="Goodman"
                model="GSC130241"
                tonnage={2}
                refrigerant="R-22"
                installedOn="2008-04-20"
                location={L('Back yard', 'Patio trasero')}
                actions={
                  <Button size="sm" variant="secondary">
                    {L('Quote a replacement', 'Cotizar reemplazo')}
                  </Button>
                }
              />
              <EquipmentCard type="thermostat" brand="Ecobee" model="Premium" installedOn="2026-02-20" status="retired" />
            </div>
          </section>

          <section aria-labelledby="invoices">
            <h2 id="invoices" className="mb-3 font-display text-heading font-normal">
              {L('Invoices', 'Facturas')}
            </h2>
            <DataTable
              caption={L('Invoices', 'Facturas')}
              columns={columns}
              rows={invoices}
              getRowKey={(r) => r.id}
              onRowClick={() => {}}
              defaultSort={{ columnId: 'date', direction: 'desc' }}
            />
          </section>
        </div>
      </div>
    </>
  );
}
