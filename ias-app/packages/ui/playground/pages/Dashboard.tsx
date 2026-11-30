import { CalendarPlus, CircleDollarSign, FileText, Inbox, Plus, Snowflake, UserCheck, Wrench } from 'lucide-react';
import {
  Avatar,
  AvatarGroup,
  Badge,
  Button,
  Card,
  CardHeader,
  DataTable,
  List,
  ListItem,
  MoneyText,
  PageHeader,
  StatCard,
  StatusPill,
  useFormatters,
  type DataTableColumn,
  type ScheduleJob,
} from '../../src';
import { DEMO_NOW, jobs, technicians } from '../data';
import { useAppT, useL } from '../i18n';

const amounts: Record<string, number> = {
  j1: 0,
  j2: 61500,
  j3: 28500,
  j4: 125000,
  j5: 0,
  j6: 895000,
  j7: 0,
  j8: 0,
  j9: 180000,
  j10: 14500,
  j11: 0,
  j12: 0,
};

export function DashboardPage() {
  const t = useAppT();
  const L = useL();
  const f = useFormatters();
  const today = jobs.filter((j) => j.id.startsWith('j'));
  const techById = new Map(technicians.map((x) => [x.id, x]));

  const columns: DataTableColumn<ScheduleJob>[] = [
    {
      id: 'job',
      header: L('Job', 'Trabajo'),
      mobile: 'title',
      sortValue: (j) => j.number ?? '',
      cell: (j) => (
        <span className="flex flex-col">
          <span className="font-semibold text-fg">{j.title}</span>
          <span className="text-caption font-normal text-subtle">{j.number}</span>
        </span>
      ),
    },
    { id: 'customer', header: L('Customer', 'Cliente'), mobile: 'subtitle', sortValue: (j) => j.customer ?? '', cell: (j) => j.customer },
    {
      id: 'window',
      header: L('Window', 'Ventana'),
      sortValue: (j) => new Date(j.start),
      cell: (j) => <span className="tabular-nums">{f.timeRange(j.start, j.end)}</span>,
    },
    {
      id: 'tech',
      header: L('Technician', 'Técnico'),
      cell: (j) =>
        j.technicianIds.length ? (
          <span className="flex items-center gap-2">
            <AvatarGroup
              size="xs"
              people={j.technicianIds.map((id) => ({ id, name: techById.get(id)?.name ?? '', color: techById.get(id)?.color }))}
            />
            <span className="truncate text-sm">{techById.get(j.technicianIds[0]!)?.name.split(' ')[0]}</span>
          </span>
        ) : (
          <Badge tone="warning" size="sm">
            {L('Unassigned', 'Sin asignar')}
          </Badge>
        ),
    },
    { id: 'status', header: L('Status', 'Estado'), mobile: 'meta', sortValue: (j) => j.status, cell: (j) => <StatusPill kind="job" status={j.status} size="sm" /> },
    {
      id: 'amount',
      header: L('Amount', 'Monto'),
      align: 'right',
      sortValue: (j) => amounts[j.id] ?? 0,
      cell: (j) => (amounts[j.id] ? <MoneyText cents={amounts[j.id]!} strong /> : <span className="text-subtle">—</span>),
    },
  ];

  return (
    <>
      <PageHeader
        eyebrow={f.date(DEMO_NOW, 'full').replace(/, \d{4}$/, '')}
        title={t('greeting', { name: 'Ana' })}
        subtitle={L('4 jobs in progress · 2 new requests · 6 invoices waiting for payment', '4 trabajos en curso · 2 solicitudes nuevas · 6 facturas por cobrar')}
        actions={
          <>
            <Button variant="outline" iconLeft={<CalendarPlus aria-hidden />}>
              {L('Schedule visit', 'Agendar visita')}
            </Button>
            <Button iconLeft={<Plus aria-hidden />}>{L('New job', 'Nuevo trabajo')}</Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <StatCard
          label={L("Today's jobs", 'Trabajos de hoy')}
          value="12"
          icon={Wrench}
          iconTone="ice"
          delta={{ value: 0.14, period: L('last Tue', 'mar. pasado') }}
          sparkline={[6, 8, 7, 9, 8, 11, 9, 10, 12]}
        />
        <StatCard
          label={L('Unpaid invoices', 'Facturas sin pagar')}
          value={f.money(482050)}
          icon={CircleDollarSign}
          iconTone="sunset"
          delta={{ value: -0.08, period: L('last week', 'semana pasada'), goodDirection: 'down' }}
          hint={L('6 open · 2 past due', '6 abiertas · 2 vencidas')}
        />
        <StatCard
          label={L('Pending estimates', 'Presupuestos pendientes')}
          value="5"
          icon={FileText}
          iconTone="violet"
          hint={f.money(1294000)}
          sparkline={[3, 4, 2, 5, 4, 6, 5]}
        />
        <StatCard
          label={L('Deep Freeze members', 'Miembros Deep Freeze')}
          value="128"
          icon={Snowflake}
          iconTone="mint"
          delta={{ value: 0.049, period: L('last month', 'mes pasado') }}
          sparkline={[98, 104, 109, 112, 118, 122, 128]}
        />
      </div>

      <div className="mt-6 grid gap-6 2xl:grid-cols-[minmax(0,1fr)_400px]">
        <section aria-labelledby="today-jobs" className="min-w-0">
          <div className="mb-3 flex items-end justify-between gap-3">
            <h2 id="today-jobs" className="font-display text-heading font-normal">
              {L("Today's jobs", 'Trabajos de hoy')}
            </h2>
            <a href="#schedule" className="text-sm font-semibold text-primary hover:underline">
              {L('Open schedule', 'Ver agenda')}
            </a>
          </div>
          <DataTable
            caption={L("Today's jobs", 'Trabajos de hoy')}
            columns={columns}
            rows={today}
            getRowKey={(j) => j.id}
            onRowClick={() => (window.location.hash = 'job')}
            defaultSort={{ columnId: 'window', direction: 'asc' }}
          />
        </section>

        <aside className="grid content-start gap-6 lg:grid-cols-2 2xl:grid-cols-1">
          <Card padding="none" variant="glass">
            <div className="p-4 pb-2 sm:p-5 sm:pb-2">
              <CardHeader
                className="mb-0"
                title={L('Customer requests', 'Solicitudes de clientes')}
                action={<Badge tone="accent" dot="pulse">{L('2 new', '2 nuevas')}</Badge>}
              />
            </div>
            <List variant="plain">
              <ListItem
                leading={
                  <span className="grid size-10 place-items-center rounded-[12px] bg-accent/15 text-accent">
                    <Inbox aria-hidden className="size-5" />
                  </span>
                }
                title={L('AC leaking water', 'El aire bota agua')}
                subtitle="Camila Reyes · Doral"
                meta={<StatusPill kind="serviceRequest" status="new" size="sm" />}
                onClick={() => {}}
              />
              <ListItem
                leading={
                  <span className="grid size-10 place-items-center rounded-[12px] bg-accent/15 text-accent">
                    <Inbox aria-hidden className="size-5" />
                  </span>
                }
                title={L('Yearly maintenance', 'Mantenimiento anual')}
                subtitle="Hotel Ocean Drive · Miami Beach"
                meta={<StatusPill kind="serviceRequest" status="new" size="sm" />}
                onClick={() => {}}
              />
              <ListItem
                leading={
                  <span className="grid size-10 place-items-center rounded-[12px] bg-primary/12 text-primary">
                    <Inbox aria-hidden className="size-5" />
                  </span>
                }
                title={L('Thermostat blank', 'Termostato apagado')}
                subtitle="Elena Vargas · Kendall"
                meta={<StatusPill kind="serviceRequest" status="scheduled" size="sm" />}
                onClick={() => {}}
              />
            </List>
          </Card>

          <Card padding="none">
            <div className="p-4 pb-2 sm:p-5 sm:pb-2">
              <CardHeader className="mb-0" title={L('New sign-ups to approve', 'Registros por aprobar')} />
            </div>
            <List variant="plain">
              {[
                ['Gabriela Soto', 'gabriela.soto@mail.com'],
                ['Hotel Ocean Drive', 'ops@oceandrive.example'],
              ].map(([name, email]) => (
                <ListItem
                  key={name}
                  leading={<Avatar name={name!} size="md" decorative />}
                  title={name}
                  subtitle={email}
                  trailing={
                    <Button size="sm" variant="secondary" iconLeft={<UserCheck aria-hidden />}>
                      {L('Approve', 'Aprobar')}
                    </Button>
                  }
                />
              ))}
            </List>
          </Card>
        </aside>
      </div>
    </>
  );
}
