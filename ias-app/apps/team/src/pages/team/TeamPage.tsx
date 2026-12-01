import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, KeyRound, Lock, MailPlus, Send, ShieldAlert, ShieldCheck, UserPlus } from 'lucide-react';
import {
  Avatar,
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Sheet,
  Switch,
  cn,
  useFormatters,
  useToast,
  type DataTableColumn,
} from '@ias/ui';
import { STAFF_ROLES, createStaffSchema, type Language, type StaffMember, type StaffMemberBasic, type StaffRole } from '@ias/shared';
import { useStaff } from '../../api/jobs';
import { useWho } from '../../auth/AuthProvider';
import { api } from '../../lib/api';
import { STAFF_COLORS, techColor } from '../../lib/colors';
import { apiFieldErrors, errorMessage, zodFieldErrors, type FieldErrors } from '../../lib/errors';
import { usePageTitle } from '../../lib/title';
import { useAppT } from '../../i18n';

const isFull = (s: StaffMember | StaffMemberBasic): s is StaffMember => 'email' in s;

function useStaffMutations() {
  const qc = useQueryClient();
  const onSuccess = () => void qc.invalidateQueries({ queryKey: ['staff'] });
  return {
    create: useMutation({ mutationFn: (body: unknown) => api.post<StaffMember>('/team/staff', body), onSuccess }),
    update: useMutation({ mutationFn: ({ id, body }: { id: string; body: unknown }) => api.patch<StaffMember>(`/team/staff/${id}`, body), onSuccess }),
    resetMfa: useMutation({ mutationFn: (id: string) => api.post<StaffMember>(`/team/staff/${id}/reset-mfa`), onSuccess }),
    resend: useMutation({ mutationFn: (id: string) => api.post<StaffMember>(`/team/staff/${id}/resend-invite`), onSuccess }),
  };
}

export function TeamPage() {
  const t = useAppT();
  const f = useFormatters();
  usePageTitle(t('nav.team'));
  const staff = useStaff();
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [inviting, setInviting] = useState(false);
  const rows = (staff.data?.items ?? []).filter(isFull).sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));

  const columns: DataTableColumn<StaffMember>[] = [
    {
      id: 'name',
      header: t('common.name'),
      mobile: 'title',
      sortValue: (s) => s.name,
      cell: (s) => (
        <span className="flex min-w-0 items-center gap-3">
          <Avatar name={s.name} size="sm" color={techColor(s.color)} decorative />
          <span className="flex min-w-0 flex-col">
            <span className={cn('truncate font-semibold', s.active ? 'text-fg' : 'text-subtle line-through')}>{s.name}</span>
            <span className="truncate text-caption text-subtle">{s.email}</span>
          </span>
        </span>
      ),
    },
    { id: 'role', header: t('team.role'), mobile: 'subtitle', sortValue: (s) => s.role, cell: (s) => t(`role.${s.role}`) },
    {
      id: 'status',
      header: t('common.status'),
      mobile: 'meta',
      cell: (s) => (
        <span className="flex flex-wrap gap-1">
          {!s.active ? <Badge size="sm">{t('team.inactive')}</Badge> : s.invitePending ? <Badge size="sm" tone="warning" icon={MailPlus}>{t('team.invitePending')}</Badge> : <Badge size="sm" tone="success" dot>{t('team.active')}</Badge>}
          {s.lockedUntil && new Date(s.lockedUntil) > new Date() ? <Badge size="sm" tone="danger" icon={Lock}>{t('team.locked')}</Badge> : null}
        </span>
      ),
    },
    {
      id: 'mfa',
      header: t('team.twoStep'),
      cell: (s) =>
        s.mfaEnabled ? (
          <Badge size="sm" tone="success" icon={ShieldCheck}>
            {t('team.mfaOn')}
          </Badge>
        ) : s.mfaRequired ? (
          <Badge size="sm" tone="warning" icon={ShieldAlert}>
            {t('team.mfaPending')}
          </Badge>
        ) : (
          <span className="text-caption text-subtle">{t('team.mfaOptional')}</span>
        ),
    },
    {
      id: 'last',
      header: t('team.lastLogin'),
      align: 'right',
      sortValue: (s) => (s.lastLoginAt ? new Date(s.lastLoginAt) : null),
      cell: (s) => <span className="text-muted tabular-nums">{s.lastLoginAt ? f.relative(s.lastLoginAt) : t('common.never')}</span>,
    },
  ];

  return (
    <>
      <PageHeader
        title={t('nav.team')}
        subtitle={t('team.subtitle')}
        actions={
          <Button iconLeft={<UserPlus aria-hidden />} onClick={() => setInviting(true)}>
            {t('team.invite')}
          </Button>
        }
      />
      {staff.isError && !staff.data ? (
        <ErrorState onRetry={() => void staff.refetch()} />
      ) : (
        <DataTable
          caption={t('nav.team')}
          columns={columns}
          rows={rows}
          getRowKey={(s) => s.id}
          onRowClick={setEditing}
          loading={staff.isLoading}
          empty={<EmptyState icon={UserPlus} title={t('team.empty')} />}
        />
      )}
      {editing ? <EditSheet member={editing} onClose={() => setEditing(null)} /> : null}
      {inviting ? <InviteDialog onClose={() => setInviting(false)} /> : null}
    </>
  );
}

function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  const t = useAppT();
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-semibold">{t('team.color')}</legend>
      <div className="flex flex-wrap gap-2">
        {STAFF_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={color}
            aria-pressed={value.toUpperCase() === color}
            onClick={() => onChange(color)}
            className={cn(
              'grid size-11 place-items-center rounded-full ring-offset-2 ring-offset-surface transition-shadow',
              value.toUpperCase() === color ? 'ring-2 ring-fg' : 'hover:ring-2 hover:ring-border-strong',
            )}
            style={{ backgroundColor: color }}
          >
            {value.toUpperCase() === color ? <Check aria-hidden className="size-5 text-white drop-shadow" /> : null}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function EditSheet({ member, onClose }: { member: StaffMember; onClose: () => void }) {
  const t = useAppT();
  const f = useFormatters();
  const toast = useToast();
  const who = useWho();
  const m = useStaffMutations();
  const self = who.id === member.id;
  const [form, setForm] = useState({
    name: member.name,
    phone: member.phone ?? '',
    role: member.role,
    color: member.color,
    language: member.language,
    active: member.active,
  });
  const [confirm, setConfirm] = useState<'mfa' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((s) => ({ ...s, [key]: value }));

  return (
    <Sheet
      open
      onClose={onClose}
      width="md"
      title={member.name}
      description={`${member.email} · ${t(`role.${member.role}`)}`}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            loading={m.update.isPending}
            onClick={async () => {
              try {
                await m.update.mutateAsync({
                  id: member.id,
                  body: { ...form, phone: form.phone || null, ...(self ? { role: undefined, active: undefined } : {}) },
                });
                toast.success(t('common.saved'));
                onClose();
              } catch (err) {
                setError(errorMessage(err, t('common.errorRetry')));
              }
            }}
          >
            {t('common.saveChanges')}
          </Button>
        </div>
      }
    >
      <div className="grid gap-5">
        <Input label={t('common.name')} value={form.name} onChange={(e) => set('name', e.target.value)} />
        <Input label={t('common.phone')} type="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} optional />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label={t('team.role')}
            value={form.role}
            disabled={self}
            hint={self ? t('team.selfRole') : undefined}
            onChange={(e) => set('role', e.target.value as StaffRole)}
            options={STAFF_ROLES.map((r) => ({ value: r, label: t(`role.${r}`) }))}
          />
          <Select
            label={t('common.language')}
            value={form.language}
            onChange={(e) => set('language', e.target.value as Language)}
            options={[
              { value: 'en', label: t('common.lang.en') },
              { value: 'es', label: t('common.lang.es') },
            ]}
          />
        </div>
        <ColorPicker value={form.color} onChange={(c) => set('color', c)} />
        {!self ? <Switch label={t('team.activeLabel')} description={t('team.activeHint')} checked={form.active} onCheckedChange={(v) => set('active', v)} /> : null}

        <div className="grid gap-3 rounded-lg border border-border p-4">
          <div className="text-sm font-semibold">{t('team.access')}</div>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <dt className="text-subtle">{t('team.lastLogin')}</dt>
            <dd className="text-right">{member.lastLoginAt ? f.dateTime(member.lastLoginAt) : t('common.never')}</dd>
            <dt className="text-subtle">{t('team.twoStep')}</dt>
            <dd className="text-right">{member.mfaEnabled ? t('team.mfaOn') : member.mfaRequired ? t('team.mfaPending') : t('team.mfaOptional')}</dd>
            {member.invitedAt ? (
              <>
                <dt className="text-subtle">{t('team.invited')}</dt>
                <dd className="text-right">{f.dateTime(member.invitedAt)}</dd>
              </>
            ) : null}
          </dl>
          <div className="flex flex-wrap gap-2">
            {member.invitePending ? (
              <Button
                size="sm"
                variant="secondary"
                iconLeft={<Send aria-hidden />}
                loading={m.resend.isPending}
                onClick={() =>
                  m.resend.mutate(member.id, {
                    onSuccess: () => toast.success(t('team.inviteResent', { email: member.email })),
                    onError: (err) => toast.error(errorMessage(err, t('common.errorRetry'))),
                  })
                }
              >
                {t('team.resendInvite')}
              </Button>
            ) : null}
            {member.mfaEnabled && !self ? (
              <Button size="sm" variant="secondary" iconLeft={<KeyRound aria-hidden />} onClick={() => setConfirm('mfa')}>
                {t('team.resetMfa')}
              </Button>
            ) : null}
          </div>
        </div>
        {error ? (
          <p role="alert" className="rounded-md border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirm === 'mfa'}
        onClose={() => setConfirm(null)}
        danger
        title={t('team.resetMfaTitle', { name: member.name })}
        description={t('team.resetMfaBody')}
        confirmLabel={t('team.resetMfa')}
        onConfirm={async () => {
          await m.resetMfa.mutateAsync(member.id);
          toast.success(t('team.mfaReset'));
        }}
      />
    </Sheet>
  );
}

function InviteDialog({ onClose }: { onClose: () => void }) {
  const t = useAppT();
  const toast = useToast();
  const m = useStaffMutations();
  const [form, setForm] = useState({ name: '', email: '', role: 'technician' as StaffRole, phone: '', color: STAFF_COLORS[0] as string, language: 'es' as Language });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((s) => ({ ...s, [key]: value }));
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={t('team.invite')}
      description={t('team.inviteBody')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            loading={m.create.isPending}
            iconLeft={<Send aria-hidden />}
            onClick={async () => {
              const parsed = createStaffSchema.safeParse({ ...form, phone: form.phone || undefined });
              if (!parsed.success) {
                setErrors(zodFieldErrors(parsed.error));
                return;
              }
              try {
                await m.create.mutateAsync(parsed.data);
                toast.success(t('team.invited.toast', { email: parsed.data.email }));
                onClose();
              } catch (err) {
                setErrors(apiFieldErrors(err));
                setError(errorMessage(err, t('common.errorRetry')));
              }
            }}
          >
            {t('team.sendInvite')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label={t('common.name')} value={form.name} onChange={(e) => set('name', e.target.value)} error={errors.name} required />
          <Input label={t('common.email')} type="email" value={form.email} onChange={(e) => set('email', e.target.value)} error={errors.email} required />
          <Select label={t('team.role')} value={form.role} onChange={(e) => set('role', e.target.value as StaffRole)} options={STAFF_ROLES.map((r) => ({ value: r, label: t(`role.${r}`) }))} />
          <Input label={t('common.phone')} type="tel" value={form.phone} onChange={(e) => set('phone', e.target.value)} error={errors.phone} optional />
          <Select
            label={t('common.language')}
            value={form.language}
            onChange={(e) => set('language', e.target.value as Language)}
            options={[
              { value: 'en', label: t('common.lang.en') },
              { value: 'es', label: t('common.lang.es') },
            ]}
          />
        </div>
        <ColorPicker value={form.color} onChange={(c) => set('color', c)} />
        <p className="rounded-md bg-surface-2/60 px-3.5 py-2.5 text-caption text-muted">{t(`team.roleHint.${form.role}`)}</p>
        {error ? (
          <p role="alert" className="rounded-md border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
