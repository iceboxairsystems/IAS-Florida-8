import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  Bell,
  Building2,
  CreditCard,
  FileText,
  History,
  House,
  LogOut,
  Mail,
  MonitorSmartphone,
  Pencil,
  Phone,
  Shield,
  Snowflake,
  Trash2,
  UserCheck,
} from 'lucide-react';
import type { Language } from '@ias/shared';
import { Avatar, Badge, Button, Card, ConfirmDialog, Dialog, Input, SegmentedControl, Skeleton, Switch, ThemeToggle, useFormatters, useI18n, useToast } from '@ias/ui';
import { usePortalMe, useUpdateMe } from '../../api/portal';
import { IconTile } from '../../components/IconTile';
import { LinkRow, RowList } from '../../components/LinkRow';
import { Rise, Stagger } from '../../components/motion/Reveal';
import { Page, Section } from '../../components/Page';
import { LoadError, useErrorMessage } from '../../components/QueryState';
import { api } from '../../lib/api';
import { useSession } from '../../lib/auth';
import { COMPANY, LINKS, telHref } from '../../lib/config';
import { dictionaries, useAppT } from '../../i18n';
import { PushToggle } from '../../push/PushToggle';
import { unregisterPush } from '../../push/push';

export function AccountScreen() {
  const t = useAppT();
  const f = useFormatters();
  const navigate = useNavigate();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const session = useSession();
  const { language, setLanguage } = useI18n();
  const me = usePortalMe();
  const update = useUpdateMe();
  const [editing, setEditing] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [confirmEverywhere, setConfirmEverywhere] = useState(false);
  // "Aug 18, 2026 · 1:44 PM": a consent record needs the year.
  const stamp = (value: string) => `${f.date(value, 'medium')} · ${f.time(value)}`;

  if (me.isError) {
    return (
      <Page title={t('account.title')}>
        <LoadError error={me.error} onRetry={() => void me.refetch()} />
      </Page>
    );
  }

  const user = me.data?.user;
  const customer = me.data?.customer;

  const setSms = async (on: boolean) => {
    try {
      await update.mutateAsync({ smsConsent: on });
      toast.success(on ? t('account.smsOnDone') : t('account.smsOffDone'));
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const signOut = async () => {
    setSigningOut(true);
    await session.signOut();
    navigate('/welcome', { replace: true });
  };

  const signOutEverywhere = async () => {
    await unregisterPush();
    try {
      await api.post('/auth/logout-all');
    } catch {
      /* still sign out here */
    }
    toast.success(t('account.signedOutEverywhere'));
    await session.forget({ onPurpose: true });
    navigate('/welcome', { replace: true });
  };

  return (
    <Page title={t('account.title')} width="narrow">
      <Stagger stagger={0.08} className="flex flex-col gap-8">
        {/* Profile */}
        <Rise className="aura-ice">
        <Card variant="glass" padding="lg" className="surface-lift">
          {!user || !customer ? (
            // Same shape as the loaded card (name, contact details, role, hint) so nothing jumps when it arrives.
            <div className="flex flex-col gap-5" aria-busy="true">
              <div className="flex items-center gap-4">
                <Skeleton variant="circle" className="size-16" />
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton className="h-6 w-40" />
                  <Skeleton className="h-4 w-56 max-w-full" />
                </div>
              </div>
              <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Skeleton className="h-3 w-24" />
                  <Skeleton className="h-5 w-36" />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Skeleton className="h-3 w-28" />
                  <Skeleton className="h-5 w-48 max-w-full" />
                </div>
              </div>
              <Skeleton className="h-7 w-44 rounded-pill" />
              <Skeleton className="h-4 w-full" />
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              <div className="flex items-center gap-4">
                <Avatar name={user.name} size="xl" />
                <div className="min-w-0 flex-1">
                  <p className="font-display text-[1.375rem] leading-tight font-normal break-words text-fg sm:text-[1.5rem]">{user.name}</p>
                  <p className="mt-0.5 flex items-center gap-1.5 truncate text-sm text-muted">
                    {customer.type === 'commercial' ? <Building2 aria-hidden className="size-4" /> : <House aria-hidden className="size-4" />}
                    {customer.displayName !== user.name ? customer.displayName : t(`account.customer.${customer.type}`)}
                  </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setEditing(true)} iconLeft={<Pencil aria-hidden />} aria-label={t('account.editName')}>
                  <span className="hidden sm:inline">{t('common.edit')}</span>
                </Button>
              </div>
              <dl className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
                <div>
                  <dt className="text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">{t('account.phone')}</dt>
                  <dd className="mt-0.5 font-semibold text-fg tabular-nums">{user.phone ? f.phone(user.phone) : t('account.notSet')}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[0.6875rem] font-semibold tracking-wide text-subtle uppercase">{t('account.email')}</dt>
                  <dd className="mt-0.5 truncate font-semibold text-fg">{user.email ?? t('account.notSet')}</dd>
                </div>
              </dl>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={user.canApprove ? 'success' : 'neutral'} icon={UserCheck}>
                  {user.canApprove ? t('account.approver') : t('account.viewer')}
                </Badge>
              </div>
              <p className="text-caption text-subtle">{t('account.contactHelp')}</p>
            </div>
          )}
        </Card>
        </Rise>

        {/* Preferences */}
        <Rise>
        <Section title={t('account.preferences')} id="prefs">
          <Card className="surface-lift flex flex-col divide-y divide-border p-0" padding="none">
            <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-semibold text-fg">{t('account.language')}</p>
                <p className="text-caption text-muted">{t('account.languageHint')}</p>
              </div>
              <div className="w-full sm:w-64">
                <SegmentedControl<Language>
                  aria-label={t('account.language')}
                  fullWidth
                  value={language}
                  onChange={(next) => {
                    setLanguage(next);
                    // Confirm in the language just chosen (the translator in scope still speaks the old one).
                    toast.success(dictionaries[next]['account.languageSaved']);
                  }}
                  options={[
                    { value: 'en', label: 'English' },
                    { value: 'es', label: 'Español' },
                  ]}
                />
              </div>
            </div>
            <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-semibold text-fg">{t('account.theme')}</p>
                <p className="text-caption text-muted">{t('account.themeHint')}</p>
              </div>
              <div className="w-full sm:w-64 [&>div]:flex [&>div]:w-full [&_button]:h-10 [&_button]:flex-1">
                <ThemeToggle variant="segmented" />
              </div>
            </div>
            <div className="flex flex-col gap-2 p-4">
              <Switch
                label={<span className="font-semibold">{t('account.smsLabel')}</span>}
                description={
                  !user?.phone
                    ? t('account.smsNoPhone')
                    : user.smsConsent
                      ? user.smsConsentAt
                        ? t('account.smsOnSince', { date: stamp(user.smsConsentAt) })
                        : undefined
                      : user.smsConsentAt
                        ? t('account.smsOffSince', { date: stamp(user.smsConsentAt) })
                        : t('account.smsOff')
                }
                checked={Boolean(user?.smsConsent)}
                onCheckedChange={(on) => void setSms(on)}
                disabled={!user?.phone || update.isPending}
              />
              <p className="text-caption text-subtle">{t('account.smsFine')}</p>
            </div>
            <div className="flex gap-3 p-4">
              <Bell aria-hidden className="mt-0.5 size-5 shrink-0 text-subtle" />
              <div>
                <p className="font-semibold text-fg">{t('account.notifications')}</p>
                <p className="mt-0.5 text-sm text-muted">{t('account.notificationsBody')}</p>
              </div>
            </div>
            <PushToggle />
          </Card>
        </Section>
        </Rise>

        {/* Shortcuts */}
        <Rise>
        <Section title={t('account.shortcuts')} id="shortcuts">
          <RowList>
            <LinkRow to="/my-home" title={customer?.type === 'commercial' ? t('nav.myBuildings') : t('nav.myHome')} leading={<IconTile tone="mint" size="sm"><House aria-hidden /></IconTile>} />
            <LinkRow to="/membership" title={t('nav.membership')} leading={<IconTile tone="ice" size="sm"><Snowflake aria-hidden /></IconTile>} />
            <LinkRow to="/payment-methods" title={t('nav.paymentMethods')} leading={<IconTile tone="violet" size="sm"><CreditCard aria-hidden /></IconTile>} />
            <LinkRow to="/payments" title={t('nav.payments')} leading={<IconTile tone="slate" size="sm"><History aria-hidden /></IconTile>} />
          </RowList>
        </Section>
        </Rise>

        {/* Help & legal */}
        <Rise>
        <Section title={t('account.help')} id="help">
          <ul className="surface-lift flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface-1">
            <ExternalRow href={telHref()} icon={<Phone aria-hidden />} title={t('account.callUs')} meta={f.phone(COMPANY.phone)} />
            <ExternalRow href={`mailto:${COMPANY.email}`} icon={<Mail aria-hidden />} title={t('account.emailUs')} meta={COMPANY.email} />
            <ExternalRow href={LINKS.terms} icon={<FileText aria-hidden />} title={t('account.terms')} external />
            <ExternalRow href={LINKS.privacy} icon={<Shield aria-hidden />} title={t('account.privacy')} external />
          </ul>
        </Section>
        </Rise>

        <Rise className="flex flex-col gap-3">
          <Button variant="outline" size="lg" fullWidth onClick={signOut} loading={signingOut} iconLeft={<LogOut aria-hidden />}>
            {t('account.signOut')}
          </Button>
          <Button variant="ghost" fullWidth onClick={() => setConfirmEverywhere(true)} iconLeft={<MonitorSmartphone aria-hidden />}>
            {t('account.signOutEverywhere')}
          </Button>
          <Link to="/account/delete" className="mt-2 inline-flex min-h-11 items-center justify-center gap-2 text-sm font-semibold text-danger hover:underline">
            <Trash2 aria-hidden className="size-4" />
            {t('account.delete')}
          </Link>
        </Rise>
      </Stagger>
      {user ? <EditNameDialog open={editing} onClose={() => setEditing(false)} current={user.name} /> : null}
      {/* Wider than a plain sign-out (every device, and a new code to get back in): ask first. */}
      <ConfirmDialog
        open={confirmEverywhere}
        onClose={() => setConfirmEverywhere(false)}
        title={t('account.signOutEverywhere.title')}
        description={t('account.signOutEverywhere.body')}
        confirmLabel={t('account.signOutEverywhere')}
        icon={<MonitorSmartphone aria-hidden />}
        onConfirm={signOutEverywhere}
      />
    </Page>
  );
}

function ExternalRow({ href, icon, title, meta, external }: { href: string; icon: ReactNode; title: string; meta?: string; external?: boolean }) {
  return (
    <li>
      <a
        href={href}
        target={external ? '_blank' : undefined}
        rel={external ? 'noreferrer' : undefined}
        className="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors hover:bg-fg/4 active:bg-fg/7"
      >
        <span className="text-subtle [&_svg]:size-5">{icon}</span>
        <span className="flex-1 font-semibold text-fg">{title}</span>
        {meta ? <span className="text-sm text-primary tabular-nums">{meta}</span> : null}
      </a>
    </li>
  );
}

function EditNameDialog({ open, onClose, current }: { open: boolean; onClose: () => void; current: string }) {
  const t = useAppT();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const session = useSession();
  const update = useUpdateMe();
  const [name, setName] = useState(current);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) setName(current);
  }, [open, current]);

  const save = async () => {
    if (name.trim().length < 2) {
      setError(t('register.error.name'));
      return;
    }
    try {
      const me = await update.mutateAsync({ name: name.trim() });
      session.patchWho({ name: me.user.name });
      toast.success(t('account.nameSaved'));
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('account.editName')}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button onClick={save} loading={update.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Input
          label={t('account.name')}
          autoComplete="name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          error={error}
          maxLength={120}
        />
      </form>
    </Dialog>
  );
}
