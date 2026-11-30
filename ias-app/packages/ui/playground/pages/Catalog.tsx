import { useState, type ReactNode } from 'react';
import {
  ArrowRight,
  CalendarSearch,
  Download,
  Mail,
  Pencil,
  Phone,
  Plus,
  Search,
  Settings,
  Trash2,
  TriangleAlert,
  Users,
} from 'lucide-react';
import {
  ESTIMATE_STATUSES,
  INVOICE_STATUSES,
  JOB_STATUSES,
  MEMBERSHIP_STATUSES,
  PAYMENT_STATUSES,
} from '@ias/shared';
import {
  Avatar,
  AvatarGroup,
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  Combobox,
  ConfirmDialog,
  DateInput,
  Dialog,
  EmptyState,
  ErrorState,
  IconButton,
  InfiniteList,
  Input,
  LanguageToggle,
  ListItem,
  Logo,
  LogoMark,
  MoneyText,
  PageHeader,
  SearchInput,
  SegmentedControl,
  Select,
  Sheet,
  Skeleton,
  SkeletonRow,
  SkeletonText,
  StatusPill,
  Switch,
  Textarea,
  ThemeToggle,
  TimeWindowPicker,
  Tooltip,
  TONES,
  useToast,
  type TimeWindow,
} from '../../src';
import { customers, searchCustomers, type DemoCustomer } from '../data';
import { useL } from '../i18n';

function Section({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  return (
    <section aria-labelledby={id} className="scroll-mt-24">
      <h2 id={id} className="mb-3 font-display text-heading font-normal">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function CatalogPage() {
  const L = useL();
  const toast = useToast();
  const [dialog, setDialog] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [customer, setCustomer] = useState<DemoCustomer | null>(null);
  const [date, setDate] = useState('2026-12-02');
  const [window_, setWindow] = useState<TimeWindow | null>({ start: '08:00', end: '10:00' });
  const [sms, setSms] = useState(true);
  const [items, setItems] = useState(customers.slice(0, 4));
  const [loading, setLoading] = useState(false);

  return (
    <>
      <PageHeader
        eyebrow="@ias/ui"
        title={L('Components', 'Componentes')}
        subtitle={L('Every building block of IAS Team and IAS Florida, in both themes and both languages.', 'Todas las piezas de IAS Team e IAS Florida, en ambos temas e idiomas.')}
        actions={
          <>
            <LanguageToggle size="md" />
            <ThemeToggle variant="segmented" />
          </>
        }
      />

      <div className="flex flex-col gap-10">
        <Section id="brand" title={L('Brand', 'Marca')}>
          <Card className="flex flex-wrap items-center gap-8">
            <Logo size="lg" />
            <Logo size="md" product="Team" />
            <Logo variant="wordmark" />
            <LogoMark size={64} title="IAS Florida" />
            <div className="flex gap-2">
              {['bg-ice', 'bg-sunset', 'bg-gold'].map((c) => (
                <span key={c} className={`size-12 rounded-md ${c}`} />
              ))}
              <span className="size-12 rounded-md border border-border bg-navy" />
              <span className="size-12 rounded-md border border-border bg-deep" />
            </div>
          </Card>
        </Section>

        <Section id="buttons" title={L('Buttons', 'Botones')}>
          <Card className="flex flex-col gap-5">
            <div className="flex flex-wrap items-center gap-3">
              <Button iconLeft={<Plus aria-hidden />}>{L('New job', 'Nuevo trabajo')}</Button>
              <Button variant="secondary">{L('Secondary', 'Secundario')}</Button>
              <Button variant="outline" iconRight={<ArrowRight aria-hidden />}>
                {L('Outline', 'Contorno')}
              </Button>
              <Button variant="ghost">{L('Ghost', 'Fantasma')}</Button>
              <Button variant="danger" iconLeft={<Trash2 aria-hidden />}>
                {L('Delete', 'Eliminar')}
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm">Small</Button>
              <Button size="md">Medium</Button>
              <Button size="lg">Large</Button>
              <Button loading>{L('Saving', 'Guardando')}</Button>
              <Button disabled variant="outline">
                {L('Disabled', 'Desactivado')}
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <IconButton label={L('Edit', 'Editar')} icon={Pencil} variant="outline" tooltip />
              <IconButton label={L('Call', 'Llamar')} icon={Phone} variant="secondary" tooltip />
              <IconButton label={L('Email', 'Correo')} icon={Mail} tooltip />
              <IconButton label={L('Download', 'Descargar')} icon={Download} variant="primary" tooltip />
              <IconButton label={L('Settings', 'Ajustes')} icon={Settings} badge={3} tooltip />
              <Tooltip content={L('Tooltips appear on hover and keyboard focus', 'Aparece al pasar el mouse o con el teclado')}>
                <Button variant="ghost" size="sm">
                  {L('Hover me', 'Pasa el mouse')}
                </Button>
              </Tooltip>
            </div>
            <Button fullWidth size="lg" className="sm:hidden">
              {L('Full width on phones', 'Ancho completo en teléfonos')}
            </Button>
          </Card>
        </Section>

        <Section id="status" title={L('Status pills', 'Estados')}>
          <Card className="flex flex-col gap-4">
            {(
              [
                ['job', JOB_STATUSES],
                ['estimate', ESTIMATE_STATUSES],
                ['invoice', INVOICE_STATUSES],
                ['payment', PAYMENT_STATUSES],
                ['membership', MEMBERSHIP_STATUSES],
              ] as const
            ).map(([kind, list]) => (
              <div key={kind} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <span className="eyebrow w-28 shrink-0 text-subtle">{kind}</span>
                <div className="flex flex-wrap gap-1.5">
                  {list.map((s) => (
                    <StatusPill key={s} kind={kind} status={s as never} />
                  ))}
                </div>
              </div>
            ))}
            <div className="flex flex-col gap-2 border-t border-border pt-4 sm:flex-row sm:items-center">
              <span className="eyebrow w-28 shrink-0 text-subtle">badge</span>
              <div className="flex flex-wrap gap-1.5">
                {TONES.map((tone) => (
                  <Badge key={tone} tone={tone}>
                    {tone}
                  </Badge>
                ))}
                <Badge tone="accent" variant="solid">
                  solid
                </Badge>
                <Badge tone="primary" variant="outline">
                  outline
                </Badge>
              </div>
            </div>
          </Card>
        </Section>

        <Section id="money" title={L('Money & people', 'Dinero y personas')}>
          <Card className="flex flex-wrap items-center gap-x-10 gap-y-5">
            <MoneyText cents={10593} size="lg" />
            <MoneyText cents={-5100} size="lg" />
            <MoneyText cents={264000} originalCents={289000} size="lg" strong />
            <MoneyText cents={4900} size="display" />
            <div className="flex items-center gap-2">
              <Avatar name="Carlos Ramírez" color="ice" status="online" />
              <Avatar name="Luis Herrera" color="mint" status="busy" />
              <Avatar name="Daniel Ortiz" color="violet" />
              <Avatar name="Ana Morales" size="lg" />
              <AvatarGroup
                people={[
                  { name: 'Carlos Ramírez', color: 'ice' },
                  { name: 'Luis Herrera', color: 'mint' },
                  { name: 'Daniel Ortiz', color: 'violet' },
                  { name: 'Ana Morales' },
                ]}
              />
            </div>
          </Card>
        </Section>

        <Section id="forms" title={L('Forms', 'Formularios')}>
          <div className="grid gap-5 lg:grid-cols-2">
            <Card className="flex flex-col gap-4">
              <Combobox
                label={L('Customer', 'Cliente')}
                value={customer}
                onChange={setCustomer}
                loadOptions={(q, { signal }) => searchCustomers(q, signal)}
                getOptionKey={(c) => c.id}
                getOptionLabel={(c) => c.name}
                getOptionDescription={(c) => c.address}
                placeholder={L('Name, phone or address', 'Nombre, teléfono o dirección')}
                onCreate={(q) => toast.info(L('New customer', 'Cliente nuevo'), q)}
                createLabel={(q) => L(`New customer “${q}”`, `Cliente nuevo “${q}”`)}
                renderOption={(c) => (
                  <span className="flex min-w-0 flex-1 items-center gap-3">
                    <Avatar name={c.name} size="sm" decorative />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{c.name}</span>
                      <span className="block truncate text-caption text-muted">{c.address}</span>
                    </span>
                    {c.member ? (
                      <Badge size="sm" tone="primary" className="ml-auto">
                        Deep Freeze
                      </Badge>
                    ) : null}
                  </span>
                )}
              />
              <Input label={L('Email', 'Correo')} type="email" placeholder="maria@mail.com" leading={<Mail aria-hidden />} />
              <Input
                label={L('Phone', 'Teléfono')}
                type="tel"
                defaultValue="(305) 55"
                error={L('Enter a 10-digit US number', 'Escribe un número de 10 dígitos')}
                leading={<Phone aria-hidden />}
              />
              <Select
                label={L('Job type', 'Tipo de trabajo')}
                placeholder={L('Choose…', 'Elige…')}
                options={[
                  { value: 'service_call', label: L('Service call', 'Visita de servicio') },
                  { value: 'maintenance', label: L('Maintenance', 'Mantenimiento') },
                  { value: 'installation', label: L('Installation', 'Instalación') },
                  { value: 'emergency', label: L('Emergency', 'Emergencia') },
                ]}
              />
              <Textarea label={L('Problem description', 'Descripción del problema')} optional hint={L('What the customer told us', 'Lo que nos dijo el cliente')} />
            </Card>
            <Card className="flex flex-col gap-4">
              <DateInput label={L('Visit date', 'Fecha de la visita')} value={date} onChange={setDate} shortcuts />
              <TimeWindowPicker value={window_} onChange={setWindow} />
              <div className="flex flex-col">
                <Switch
                  label={L('Text message updates', 'Avisos por SMS')}
                  description={L('Scheduled, on the way, completed', 'Agendado, en camino, terminado')}
                  checked={sms}
                  onCheckedChange={setSms}
                />
                <Checkbox label={L('After-hours visit', 'Visita fuera de horario')} description={L('Adds the after-hours fee', 'Agrega el cargo fuera de horario')} defaultChecked />
                <Checkbox label={L('Diagnostic waived', 'Diagnóstico sin cargo')} indeterminate />
              </div>
              <SegmentedControl
                aria-label={L('Customer type', 'Tipo de cliente')}
                fullWidth
                defaultValue="residential"
                options={[
                  { value: 'residential', label: L('Home', 'Hogar') },
                  { value: 'commercial', label: L('Business', 'Negocio') },
                ]}
              />
              <SearchInput onSearch={(q) => q && toast.info(L('Searching', 'Buscando'), q)} />
            </Card>
          </div>
        </Section>

        <Section id="overlays" title={L('Feedback & overlays', 'Avisos y ventanas')}>
          <Card className="flex flex-wrap gap-3">
            <Button variant="outline" onClick={() => toast.success(L('Job scheduled', 'Trabajo agendado'), L('María gets a text in Spanish.', 'María recibe un SMS en español.'))}>
              Toast · success
            </Button>
            <Button variant="outline" onClick={() => toast.error(L('Payment failed', 'Pago rechazado'), L('Card declined. Ask for another card.', 'Tarjeta rechazada. Pide otra tarjeta.'))}>
              Toast · error
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                toast.toast({ title: L('Invoice voided', 'Factura anulada'), tone: 'warning', action: { label: L('Undo', 'Deshacer'), onClick: () => {} } })
              }
            >
              Toast · action
            </Button>
            <Button variant="secondary" onClick={() => setDialog(true)}>
              Dialog
            </Button>
            <Button variant="secondary" onClick={() => setSheet(true)}>
              Sheet
            </Button>
            <Button variant="danger" onClick={() => setConfirm(true)}>
              {L('Cancel membership', 'Cancelar membresía')}
            </Button>
          </Card>
        </Section>

        <Section id="states" title={L('Loading, empty and error', 'Carga, vacío y error')}>
          <div className="grid gap-5 lg:grid-cols-3">
            <Card className="flex flex-col gap-4">
              <Skeleton className="h-36 w-full rounded-lg" />
              <SkeletonText lines={3} />
              <SkeletonRow />
            </Card>
            <Card padding="none">
              <EmptyState
                icon={CalendarSearch}
                title={L('No jobs today', 'Sin trabajos hoy')}
                description={L('Requests from customers will show up here.', 'Aquí aparecerán las solicitudes de los clientes.')}
                action={<Button iconLeft={<Plus aria-hidden />}>{L('New job', 'Nuevo trabajo')}</Button>}
              />
            </Card>
            <Card padding="none">
              <ErrorState onRetry={() => toast.info(L('Retrying…', 'Reintentando…'))} />
            </Card>
          </div>
        </Section>

        <Section id="list" title={L('Infinite list', 'Lista infinita')}>
          <Card padding="none">
            <InfiniteList
              items={items}
              getKey={(c) => c.id}
              total={customers.length}
              hasMore={items.length < customers.length}
              loading={loading}
              onLoadMore={() => {
                setLoading(true);
                window.setTimeout(() => {
                  setItems((list) => customers.slice(0, list.length + 3));
                  setLoading(false);
                }, 700);
              }}
              renderItem={(c) => (
                <ListItem
                  leading={<Avatar name={c.name} decorative />}
                  title={c.name}
                  subtitle={c.address}
                  meta={c.member ? <Badge size="sm" tone="primary">Deep Freeze</Badge> : <Badge size="sm">{c.type}</Badge>}
                  onClick={() => {}}
                  className="border-b border-border"
                />
              )}
              empty={<EmptyState icon={Users} title={L('No customers', 'Sin clientes')} />}
            />
          </Card>
        </Section>
      </div>

      <Dialog
        open={dialog}
        onClose={() => setDialog(false)}
        title={L('Reschedule visit', 'Reprogramar visita')}
        description={L('The customer gets a text with the new window.', 'El cliente recibe un SMS con la nueva ventana.')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialog(false)}>
              {L('Cancel', 'Cancelar')}
            </Button>
            <Button onClick={() => setDialog(false)}>{L('Save', 'Guardar')}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <DateInput label={L('Date', 'Fecha')} value={date} onChange={setDate} />
          <TimeWindowPicker value={window_} onChange={setWindow} />
        </div>
      </Dialog>

      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={async () => {
          await new Promise((r) => setTimeout(r, 800));
          setConfirm(false);
          toast.success(L('Membership canceled', 'Membresía cancelada'));
        }}
        danger
        icon={
          <span className="grid size-12 place-items-center rounded-2xl bg-danger/12 text-danger">
            <TriangleAlert aria-hidden className="size-6" />
          </span>
        }
        title={L('Cancel Deep Freeze?', '¿Cancelar Deep Freeze?')}
        description={L('María keeps her benefits until Dec 31. No fee.', 'María conserva sus beneficios hasta el 31 de dic. Sin penalización.')}
        confirmLabel={L('Cancel membership', 'Cancelar membresía')}
        cancelLabel={L('Keep it', 'Mantener')}
      />

      <Sheet
        open={sheet}
        onClose={() => setSheet(false)}
        title={L('Filter jobs', 'Filtrar trabajos')}
        description={L('Bottom sheet on phones, drawer on desktop.', 'Hoja inferior en teléfonos, panel lateral en escritorio.')}
        footer={<Button onClick={() => setSheet(false)}>{L('Show 12 jobs', 'Ver 12 trabajos')}</Button>}
      >
        <div className="flex flex-col gap-3 pb-2">
          {JOB_STATUSES.map((s) => (
            <Checkbox key={s} label={<StatusPill kind="job" status={s} />} defaultChecked={s !== 'canceled'} />
          ))}
          <Input label={L('Technician', 'Técnico')} leading={<Search aria-hidden />} placeholder="Carlos…" />
        </div>
      </Sheet>
    </>
  );
}
