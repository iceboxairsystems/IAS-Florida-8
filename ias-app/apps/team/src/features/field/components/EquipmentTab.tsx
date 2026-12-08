import { useState } from 'react';
import { Link } from 'react-router';
import { ClipboardCheck, ClipboardList, EyeOff, Pencil, Plus, QrCode } from 'lucide-react';
import type { EquipmentDto, FindingDto, JobDetailDto, Refrigerant } from '@ias/shared';
import { Button, Card, EmptyState, EquipmentCard, StatusPill, buttonClasses, cn } from '@ias/ui';
import { useFieldT } from '../i18n';
import { isFieldEditable } from '../jobState';
import { equipmentGlyphUrl } from '../../../components/EquipmentGlyph';
import { stickersHref } from '../../../lib/stickers';
import { EquipmentSheet } from './EquipmentSheet';

/** Latest finding per equipment id ("general" for findings without equipment). */
export function latestFindings(findings: readonly FindingDto[]): Map<string, FindingDto> {
  const map = new Map<string, FindingDto>();
  [...findings]
    .sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt))
    .forEach((f) => map.set(f.equipmentId ?? 'general', f));
  return map;
}

export function inspectHref(jobId: string, equipmentId: string | null): string {
  return `/field/jobs/${jobId}/inspect${equipmentId ? `?equipment=${equipmentId}` : ''}`;
}

function FindingLine({ finding }: { finding: FindingDto }) {
  const t = useFieldT();
  const repair = finding.checklist.filter((c) => c.result === 'repair').length;
  const attention = finding.checklist.filter((c) => c.result === 'attention').length;
  const ok = finding.checklist.filter((c) => c.result === 'ok').length;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill kind="finding" status={finding.overall} />
        <span className="text-sm text-muted tabular-nums">
          {[
            repair ? t('field.findings.countRepair', { count: repair }) : null,
            attention ? t('field.findings.countAttention', { count: attention }) : null,
            ok ? t('field.findings.countOk', { count: ok }) : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        {!finding.visibleToCustomer ? (
          <span className="inline-flex items-center gap-1 text-caption text-subtle">
            <EyeOff aria-hidden className="size-3.5" />
            {t('field.findings.internal')}
          </span>
        ) : null}
      </div>
      {finding.notes ? <p className="line-clamp-2 text-sm text-muted">{finding.notes}</p> : null}
    </div>
  );
}

/** Equipment at the address with its inspection result; add or edit equipment on site. */
export function EquipmentTab({ job }: { job: JobDetailDto }) {
  const t = useFieldT();
  const editable = isFieldEditable(job);
  const findings = latestFindings(job.findings);
  const [sheet, setSheet] = useState<{ open: boolean; equipment: EquipmentDto | null }>({
    open: false,
    equipment: null,
  });
  const general = findings.get('general');
  const active = job.equipment.filter((e) => e.status === 'active');

  const inspectLink = (equipmentId: string | null, finding: FindingDto | undefined) =>
    editable ? (
      <Link
        to={inspectHref(job.id, equipmentId)}
        className={buttonClasses({
          variant: finding ? 'outline' : 'secondary',
          className: 'h-12 flex-1',
        })}
      >
        {finding ? <Pencil aria-hidden /> : <ClipboardCheck aria-hidden />}
        {finding ? t('field.findings.edit') : t('field.findings.inspect')}
      </Link>
    ) : null;

  return (
    <div className="flex flex-col gap-4">
      {active.length === 0 ? (
        <EmptyState
          size="sm"
          icon={<ClipboardList aria-hidden />}
          title={t('field.equipment.none')}
          description={editable ? t('field.equipment.noneHint') : undefined}
        />
      ) : null}

      {active.map((unit) => {
        const finding = findings.get(unit.id);
        return (
          <div key={unit.id} className="flex flex-col gap-0">
            <EquipmentCard
              type={unit.type}
              name={unit.name ?? undefined}
              brand={unit.brand}
              model={unit.model}
              serial={unit.serial}
              tonnage={unit.tonnage}
              refrigerant={unit.refrigerant as Refrigerant | null}
              filterSize={unit.filterSize}
              installedOn={unit.installDate}
              location={unit.location}
              status={unit.status}
              photoUrl={equipmentGlyphUrl(unit.type, unit.status === 'retired' ? 'slate' : 'ice')}
              actions={
                <div className="flex w-full flex-col gap-3">
                  {finding ? (
                    <div className={cn('rounded-lg border border-border bg-surface-2/60 p-3')}>
                      <FindingLine finding={finding} />
                    </div>
                  ) : null}
                  {editable ? (
                    <div className="flex w-full gap-2">
                      {inspectLink(unit.id, finding)}
                      <Button
                        variant="ghost"
                        className="h-12 shrink-0"
                        iconLeft={<Pencil aria-hidden />}
                        onClick={() => setSheet({ open: true, equipment: unit })}
                        aria-label={t('field.equipment.editAria', {
                          name: unit.name || t(`equipment.type.${unit.type}`),
                        })}
                      >
                        {t('field.equipment.details')}
                      </Button>
                    </div>
                  ) : null}
                  <Link
                    to={stickersHref({ equipmentId: unit.id }, `/field/jobs/${job.id}`)}
                    className={buttonClasses({ variant: 'outline', className: 'h-12 w-full' })}
                    aria-label={t('field.equipment.qrAria', { name: unit.name || t(`equipment.type.${unit.type}`) })}
                  >
                    <QrCode aria-hidden />
                    {t('field.equipment.qr')}
                  </Link>
                </div>
              }
            />
          </div>
        );
      })}

      <Card padding="md" className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-info/12 text-info">
            <ClipboardList aria-hidden className="size-5.5" />
          </span>
          <div className="min-w-0">
            <h3 className="font-display text-heading leading-tight">
              {t('field.findings.generalTitle')}
            </h3>
            <p className="text-sm text-muted">{t('field.findings.generalHint')}</p>
          </div>
        </div>
        {general ? <FindingLine finding={general} /> : null}
        {editable ? <div className="flex">{inspectLink(null, general)}</div> : null}
      </Card>

      {editable ? (
        <Button
          variant="outline"
          size="lg"
          fullWidth
          iconLeft={<Plus aria-hidden />}
          onClick={() => setSheet({ open: true, equipment: null })}
        >
          {t('field.equipment.add')}
        </Button>
      ) : null}

      {active.length > 1 ? (
        <Link
          to={stickersHref({ propertyId: job.property.id }, `/field/jobs/${job.id}`)}
          className={buttonClasses({ variant: 'ghost', size: 'lg', fullWidth: true })}
        >
          <QrCode aria-hidden />
          {t('field.equipment.printAll')}
        </Link>
      ) : null}

      <EquipmentSheet
        jobId={job.id}
        open={sheet.open}
        equipment={sheet.equipment}
        onClose={() => setSheet((s) => ({ ...s, open: false }))}
      />
    </div>
  );
}
