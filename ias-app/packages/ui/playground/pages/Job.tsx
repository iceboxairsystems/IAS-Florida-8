import { useState } from 'react';
import { CircleCheckBig, ClipboardList, KeyRound, Navigation, Receipt } from 'lucide-react';
import {
  AddressLink,
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  EquipmentCard,
  PageHeader,
  PhoneLink,
  PhotoPicker,
  SegmentedControl,
  StatusPill,
  Stepper,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Textarea,
  Timeline,
  useFormatters,
  usePhotoItems,
  useToast,
} from '../../src';
import { demoPhotos, jobTimeline, ny } from '../data';
import { useL } from '../i18n';

export function JobPage() {
  const L = useL();
  const f = useFormatters();
  const toast = useToast();
  const { photos, addFiles, remove, update } = usePhotoItems(demoPhotos);
  const [finding, setFinding] = useState<'ok' | 'attention' | 'repair'>('repair');

  const fakeUpload = (ids: string[]) => {
    ids.forEach((id) => {
      let p = 0;
      const timer = window.setInterval(() => {
        p += 0.2;
        if (p >= 1) {
          window.clearInterval(timer);
          update(id, { status: 'done', progress: 1 });
        } else update(id, { status: 'uploading', progress: p });
      }, 400);
    });
  };

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        back={{ href: '#today', label: L('Today', 'Hoy') }}
        eyebrow={`J-1042 · ${L('Service call', 'Visita de servicio')}`}
        title={L('AC not cooling', 'El aire no enfría')}
        meta={<StatusPill kind="job" status="in_progress" />}
        subtitle={`${f.window(ny(10), ny(12))} · Carlos Ramírez`}
        actions={
          <>
            <Button variant="outline" iconLeft={<Receipt aria-hidden />}>
              {L('Build estimate', 'Armar presupuesto')}
            </Button>
            <Button
              iconLeft={<CircleCheckBig aria-hidden />}
              onClick={() => toast.success(L('Job completed', 'Trabajo terminado'), L('Invoice INV-1088 created with the member discount.', 'Factura INV-1088 creada con el descuento de miembro.'))}
            >
              {L('Complete job', 'Terminar trabajo')}
            </Button>
          </>
        }
      >
        <Card padding="sm" className="px-2 py-4 sm:px-6">
          <Stepper
            aria-label={L('Job progress', 'Avance del trabajo')}
            current={2}
            steps={[
              { id: 's', label: L('Scheduled', 'Agendado'), description: L('Mon 3:13 PM', 'Lun 3:13 p. m.') },
              { id: 'r', label: L('On the way', 'En camino'), description: '9:41 AM' },
              { id: 'w', label: L('Working', 'Trabajando'), description: L('Since 10:06 AM', 'Desde 10:06 a. m.') },
              { id: 'd', label: L('Done', 'Terminado') },
            ]}
          />
        </Card>
      </PageHeader>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          <Tabs defaultValue="details">
            <TabList aria-label={L('Job sections', 'Secciones del trabajo')}>
              <Tab value="details" icon={<ClipboardList aria-hidden />}>
                {L('Findings', 'Hallazgos')}
              </Tab>
              <Tab value="photos" count={photos.length}>
                {L('Photos', 'Fotos')}
              </Tab>
              <Tab value="history">{L('Activity', 'Actividad')}</Tab>
            </TabList>
            <TabPanel value="details" className="flex flex-col gap-5">
              <EquipmentCard
                type="split_system"
                name={L('Main house AC', 'Aire principal')}
                brand="Carrier"
                model="24ACC636A003"
                serial="2719E21544"
                tonnage={3}
                refrigerant="R-410A"
                filterSize="20×25×1"
                installedOn="2019-05-14"
                location={L('Condenser: side yard · Air handler: garage', 'Condensadora: patio lateral · Manejadora: garaje')}
                lastServiceOn="2026-06-02"
              />
              <Card>
                <CardHeader
                  title={L('Capacitor', 'Capacitor')}
                  description={L('Run capacitor 45/5 µF', 'Capacitor de marcha 45/5 µF')}
                  action={<StatusPill kind="finding" status={finding} />}
                />
                <SegmentedControl
                  aria-label={L('Result', 'Resultado')}
                  fullWidth
                  value={finding}
                  onChange={setFinding}
                  options={[
                    { value: 'ok', label: L('OK', 'Bien') },
                    { value: 'attention', label: L('Watch', 'Atención') },
                    { value: 'repair', label: L('Repair', 'Reparar') },
                  ]}
                />
                <Textarea
                  wrapperClassName="mt-4"
                  label={L('Notes for the customer', 'Notas para el cliente')}
                  defaultValue={L(
                    'Capacitor reads 28 µF (rated 45). Replacing it today restores full cooling.',
                    'El capacitor marca 28 µF (nominal 45). Al cambiarlo hoy el equipo vuelve a enfriar bien.',
                  )}
                  autoGrow
                  rows={3}
                />
              </Card>
            </TabPanel>
            <TabPanel value="photos">
              <PhotoPicker
                photos={photos}
                max={12}
                hint={L('Unit, nameplate, and anything broken', 'Equipo, placa y cualquier daño')}
                onAdd={(files) => fakeUpload(addFiles(files).map((p) => p.id))}
                onRemove={remove}
                onRetry={(id) => fakeUpload([id])}
              />
            </TabPanel>
            <TabPanel value="history">
              <Timeline items={jobTimeline(L('en', 'es') === 'es')} />
            </TabPanel>
          </Tabs>
        </div>

        <aside className="flex flex-col gap-4">
          <Card variant="glass">
            <div className="flex items-center gap-3">
              <Avatar name="Roberto Díaz" size="lg" />
              <div className="min-w-0">
                <div className="truncate font-semibold">Roberto Díaz</div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <Badge size="sm" tone="primary">
                    Deep Freeze
                  </Badge>
                  <Badge size="sm">ES</Badge>
                </div>
              </div>
            </div>
            <div className="mt-4 flex flex-col gap-3 border-t border-border pt-4 text-sm">
              <PhoneLink phone="+13055550198" />
              <AddressLink address={{ line1: '11820 SW 104th St', city: 'Kendall', state: 'FL', zip: '33186' }} multiline />
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <PhoneLink phone="+13055550198" variant="button" buttonVariant="outline">
                {L('Call', 'Llamar')}
              </PhoneLink>
              <AddressLink
                address={{ line1: '11820 SW 104th St', city: 'Kendall', state: 'FL', zip: '33186' }}
                directions
                variant="button"
                buttonVariant="secondary"
              >
                {L('Directions', 'Cómo llegar')}
              </AddressLink>
            </div>
          </Card>
          <Card padding="sm" className="flex gap-3 border-warning/30 bg-warning/8">
            <KeyRound aria-hidden className="mt-0.5 size-5 shrink-0 text-warning" />
            <div className="text-sm">
              <div className="font-semibold text-fg">{L('Access notes', 'Notas de acceso')}</div>
              <p className="text-muted">
                {L('Gate code 4471. Friendly dog in the back yard.', 'Código del portón 4471. Perro amigable en el patio.')}
              </p>
            </div>
          </Card>
          <Button variant="secondary" fullWidth size="lg" iconLeft={<Navigation aria-hidden />} className="lg:hidden">
            {L('Next job · 1:00 PM', 'Siguiente · 1:00 p. m.')}
          </Button>
        </aside>
      </div>
    </div>
  );
}
