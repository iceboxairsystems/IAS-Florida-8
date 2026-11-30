import { useRef, useState } from 'react';
import { BadgeCheck, Check, Send, Snowflake, Wrench } from 'lucide-react';
import {
  Button,
  Card,
  CardFooter,
  CardHeader,
  Combobox,
  MoneyText,
  PageHeader,
  RadioCards,
  SignaturePad,
  StatusPill,
  useToast,
  type SignaturePadHandle,
} from '../../src';
import { priceList, type PriceItem } from '../data';
import { useL } from '../i18n';

function Features({ items }: { items: string[] }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {items.map((item) => (
        <li key={item} className="flex items-start gap-2 text-caption text-muted">
          <Check aria-hidden className="mt-0.5 size-3.5 shrink-0 text-primary" strokeWidth={3} />
          {item}
        </li>
      ))}
    </ul>
  );
}

export function EstimatePage() {
  const L = useL();
  const toast = useToast();
  const [option, setOption] = useState<'good' | 'better' | 'best'>('better');
  const [item, setItem] = useState<PriceItem | null>(priceList[0] ?? null);
  const [signature, setSignature] = useState<string | null>(null);
  const pad = useRef<SignaturePadHandle>(null);

  const lines: { label: string; detail?: string; cents: number }[] = [
    { label: L('Diagnostic', 'Diagnóstico'), cents: 10593 },
    { label: L('Run capacitor 45/5 µF', 'Capacitor de marcha 45/5 µF'), cents: 18900 },
    { label: L('Contactor 2-pole 30A', 'Contactor 2 polos 30A'), cents: 9600 },
    { label: L('Labor', 'Mano de obra'), detail: '1.5 h', cents: 22500 },
    { label: L('Deep Freeze member · 10%', 'Miembro Deep Freeze · 10%'), cents: -5100 },
    { label: L('Diagnostic waived (approved)', 'Diagnóstico sin cargo (aprobado)'), cents: -10593 },
  ];
  const subtotal = lines.reduce((sum, l) => sum + l.cents, 0);
  const tax = 1995;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        back={{ href: '#job', label: 'J-1042' }}
        eyebrow="E-1027"
        title={L('Estimate for Roberto Díaz', 'Presupuesto para Roberto Díaz')}
        meta={<StatusPill kind="estimate" status="viewed" />}
        subtitle={L('Choose one option. Prices include parts, labor and warranty.', 'Elige una opción. Los precios incluyen piezas, mano de obra y garantía.')}
        actions={
          <Button variant="outline" iconLeft={<Send aria-hidden />}>
            {L('Send by text', 'Enviar por SMS')}
          </Button>
        }
      />

      <RadioCards
        legend={L('Options', 'Opciones')}
        hideLegend
        value={option}
        onChange={setOption}
        options={[
          {
            value: 'good',
            title: L('Repair & recharge', 'Reparar y recargar'),
            description: L('Fix today, get cool air back.', 'Se arregla hoy y vuelve el aire frío.'),
            icon: Wrench,
            aside: <MoneyText cents={118000} size="lg" strong />,
            children: (
              <Features
                items={[
                  L('Replace capacitor + contactor', 'Cambio de capacitor y contactor'),
                  L('Leak check, recharge R-410A', 'Búsqueda de fugas y recarga R-410A'),
                  L('90-day labor warranty', '90 días de garantía'),
                ]}
              />
            ),
          },
          {
            value: 'better',
            title: L('Repair + new coil', 'Reparación + serpentín nuevo'),
            description: L('Stops the leak for good.', 'Elimina la fuga definitivamente.'),
            icon: Snowflake,
            featured: true,
            badge: L('Most popular', 'La más elegida'),
            aside: <MoneyText cents={264000} originalCents={289000} size="lg" strong />,
            children: (
              <Features
                items={[
                  L('Everything in Repair', 'Todo lo de Reparar'),
                  L('New 3-ton evaporator coil', 'Serpentín evaporador de 3 ton nuevo'),
                  L('5-year parts warranty', '5 años de garantía en piezas'),
                ]}
              />
            ),
          },
          {
            value: 'best',
            title: L('New high-efficiency system', 'Equipo nuevo de alta eficiencia'),
            description: L('Carrier 16 SEER2, quieter and cheaper to run.', 'Carrier 16 SEER2, más silencioso y económico.'),
            icon: BadgeCheck,
            aside: <MoneyText cents={895000} size="lg" strong />,
            children: (
              <Features
                items={[
                  L('3-ton condenser + air handler', 'Condensadora + manejadora de 3 ton'),
                  L('10-year parts & labor warranty', '10 años de garantía total'),
                  L('Financing available', 'Financiamiento disponible'),
                ]}
              />
            ),
          },
        ]}
      />

      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title={L('Invoice preview', 'Vista previa de factura')} description="INV-1088 · J-1042" />
          <Combobox
            label={L('Add from price list', 'Agregar de la lista de precios')}
            options={priceList}
            value={item}
            onChange={setItem}
            getOptionKey={(p) => p.id}
            getOptionLabel={(p) => p.name}
            renderOption={(p) => (
              <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{p.name}</span>
                  <span className="block text-caption text-muted">{p.category}</span>
                </span>
                <MoneyText cents={p.priceCents} size="sm" strong />
              </span>
            )}
          />
          <dl className="mt-5 flex flex-col divide-y divide-border">
            {lines.map((line) => (
              <div key={line.label} className="flex items-baseline justify-between gap-4 py-2.5">
                <dt className="text-sm text-fg">
                  {line.label}
                  {line.detail ? <span className="ml-1.5 text-subtle">{line.detail}</span> : null}
                </dt>
                <dd>
                  <MoneyText cents={line.cents} />
                </dd>
              </div>
            ))}
            <div className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="text-sm text-muted">{L('Subtotal', 'Subtotal')}</dt>
              <dd>
                <MoneyText cents={subtotal} tone="muted" />
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="text-sm text-muted">{L('Sales tax (materials)', 'Impuesto (materiales)')}</dt>
              <dd>
                <MoneyText cents={tax} tone="muted" />
              </dd>
            </div>
          </dl>
          <div className="mt-2 flex items-end justify-between gap-4 rounded-lg bg-surface-2 px-4 py-3.5">
            <div>
              <div className="eyebrow text-subtle">{L('Total due', 'Total a pagar')}</div>
              <div className="text-caption text-success">{L('You save $156.93 as a member', 'Ahorras $156.93 por ser miembro')}</div>
            </div>
            <MoneyText cents={subtotal + tax} size="display" />
          </div>
        </Card>

        <Card>
          <SignaturePad ref={pad} signerName="Roberto Díaz" onChange={setSignature} />
          <p className="mt-3 text-caption text-subtle">
            {L(
              'By signing you approve the selected option. A sealed copy is emailed to you.',
              'Al firmar apruebas la opción elegida. Te enviamos una copia sellada por correo.',
            )}
          </p>
          <CardFooter>
            <Button
              size="lg"
              fullWidth
              disabled={!signature}
              iconLeft={<Check aria-hidden />}
              onClick={() => toast.success(L('Estimate approved', 'Presupuesto aprobado'), L('Signed copy saved to the job.', 'Copia firmada guardada en el trabajo.'))}
            >
              {L('Approve & sign', 'Aprobar y firmar')}
            </Button>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
