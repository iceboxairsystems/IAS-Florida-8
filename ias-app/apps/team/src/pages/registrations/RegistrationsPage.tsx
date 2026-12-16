import { useState } from 'react';
import { BadgeCheck, Building2, Globe2, Mail, MessageSquareText, MessageSquareOff, Phone, ShieldAlert, Sparkles, UserCheck, UserPlus, UserX } from 'lucide-react';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Combobox,
  Dialog,
  EmptyState,
  ErrorState,
  Input,
  LoadMore,
  PageHeader,
  RadioCards,
  SegmentedControl,
  Skeleton,
  Switch,
  Textarea,
  useFormatters,
  useToast,
} from '@ias/ui';
import type { CustomerListItemDto, CustomerType, RegistrationDto, RegistrationMatchDto } from '@ias/shared';
import { searchCustomers, useRegistrationActions, useRegistrations } from '../../api/customers';
import { errorMessage } from '../../lib/errors';
import { usePageTitle } from '../../lib/title';
import { useAppT } from '../../i18n';

export function RegistrationsPage() {
  const t = useAppT();
  usePageTitle(t('registrations.title'));
  const list = useRegistrations();
  return (
    <>
      <PageHeader title={t('registrations.title')} subtitle={t('registrations.subtitle')} />
      {list.isError && !list.data ? (
        <ErrorState onRetry={() => void list.refetch()} />
      ) : list.isLoading ? (
        <div className="grid gap-4">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-64 w-full rounded-xl" />
          ))}
        </div>
      ) : list.items.length ? (
        <div className="grid gap-5">
          {list.items.map((r) => (
            <RegistrationCard key={r.id} registration={r} />
          ))}
          <LoadMore hasMore={Boolean(list.hasNextPage)} loading={list.isFetchingNextPage} onLoadMore={() => void list.fetchNextPage()} />
        </div>
      ) : (
        <Card>
          <EmptyState icon={UserCheck} title={t('registrations.empty')} description={t('registrations.emptyBody')} />
        </Card>
      )}
    </>
  );
}

type Choice = { kind: 'match'; customerId: string } | { kind: 'other'; customer: CustomerListItemDto | null } | { kind: 'new' };

/**
 * Which suggested customers the office may see. A match on the contact the person proved they
 * own (`verified`) is a real match. A match by name alone is a hint to check by hand. A match
 * on a phone or email nobody verified is never shown: it would point the office at someone
 * else's account on the word of a stranger.
 */
export function presentableMatches(matches: readonly RegistrationMatchDto[]): { verified: RegistrationMatchDto[]; byName: RegistrationMatchDto[] } {
  return {
    verified: matches.filter((m) => m.verified),
    byName: matches.filter((m) => !m.verified && m.matchedOn.length === 1 && m.matchedOn[0] === 'name'),
  };
}

function splitName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return { firstName: parts[0] ?? '', lastName: '' };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] ?? '' };
}

function RegistrationCard({ registration: r }: { registration: RegistrationDto }) {
  const t = useAppT();
  const f = useFormatters();
  const toast = useToast();
  const { approve, reject } = useRegistrationActions();
  const matches = presentableMatches(r.suggestedMatches);
  const shown = [...matches.verified, ...matches.byName];
  // Only a verified match is a safe default; a name-only hint waits for the office to decide.
  const firstMatch = matches.verified[0];
  const [choice, setChoice] = useState<Choice>(firstMatch ? { kind: 'match', customerId: firstMatch.customerId } : { kind: 'new' });
  const [canApprove, setCanApprove] = useState(true);
  const [type, setType] = useState<CustomerType>('residential');
  const [names, setNames] = useState(() => ({ ...splitName(r.name), companyName: '' }));
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const radioValue = choice.kind === 'match' ? choice.customerId : choice.kind;
  const options = [
    ...shown.map((m) => ({
      value: m.customerId,
      icon: m.type === 'commercial' ? Building2 : UserCheck,
      title: m.displayName,
      description: [m.primaryAddress, m.phone ? f.phone(m.phone) : null, m.email].filter(Boolean).join(' · '),
      badge: m.verified
        ? t('registrations.matchedVerified', { fields: m.matchedOn.map((x) => t(`registrations.match.${x}`)).join(', ') })
        : t('registrations.matchedNameOnly'),
    })),
    // With suggested matches above it reads "Or find another customer"; alone it is simply "Find an existing customer".
    { value: 'other', icon: Globe2, title: t(shown.length ? 'registrations.searchOther' : 'registrations.searchExisting') },
    { value: 'new', icon: UserPlus, title: t('registrations.createNew'), description: t('registrations.newCustomerTitle', { name: r.name }) },
  ];

  const submit = async () => {
    setError(null);
    try {
      if (choice.kind === 'new') {
        await approve.mutateAsync({
          id: r.id,
          input: {
            canApprove,
            createCustomer:
              type === 'commercial'
                ? { type, companyName: names.companyName || r.name, firstName: names.firstName || null, lastName: names.lastName || null, language: r.language }
                : { type, firstName: names.firstName || null, lastName: names.lastName || null, language: r.language },
          },
        });
      } else {
        const customerId = choice.kind === 'match' ? choice.customerId : choice.customer?.id;
        if (!customerId) return;
        await approve.mutateAsync({ id: r.id, input: { customerId, canApprove } });
      }
      toast.success(t('registrations.approved', { name: r.name }));
    } catch (err) {
      setError(errorMessage(err, t('common.errorRetry')));
    }
  };

  return (
    <Card padding="lg" variant="glass">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <Avatar name={r.name} size="lg" decorative />
            <div className="min-w-0">
              <h2 className="truncate font-display text-heading">{r.name}</h2>
              <p className="text-caption text-subtle">{t('registrations.signedUp', { time: f.relative(r.createdAt) })}</p>
            </div>
          </div>
          <ul className="mt-4 grid gap-2 text-sm">
            {r.phone ? (
              <li className="flex items-center gap-2">
                <Phone aria-hidden className="size-4 text-subtle" />
                {f.phone(r.phone)}
              </li>
            ) : null}
            {r.email ? (
              <li className="flex min-w-0 items-center gap-2">
                <Mail aria-hidden className="size-4 shrink-0 text-subtle" />
                <span className="truncate">{r.email}</span>
              </li>
            ) : null}
          </ul>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {/* The contact a code was confirmed on is the only one worth trusting; the rest is what the person typed. */}
            {r.verifiedChannel ? (
              <Badge tone="success" icon={BadgeCheck}>
                {t(r.verifiedChannel === 'phone' ? 'registrations.verifiedPhone' : 'registrations.verifiedEmail')}
              </Badge>
            ) : (
              <Badge tone="warning" icon={ShieldAlert}>
                {t('registrations.notVerified')}
              </Badge>
            )}
            <Badge>{r.language === 'es' ? t('common.speaksSpanish') : t('common.speaksEnglish')}</Badge>
            {r.smsConsent ? (
              <Badge tone="success" icon={MessageSquareText}>
                {t('registrations.smsYes')}
              </Badge>
            ) : (
              <Badge icon={MessageSquareOff}>{t('registrations.smsNo')}</Badge>
            )}
          </div>
          {r.signupDetails ? (
            <div className="mt-4 rounded-md border border-border bg-surface-2/50 p-3">
              <div className="eyebrow mb-1 text-subtle">{t('registrations.typed')}</div>
              <p className="text-sm whitespace-pre-line">{r.signupDetails}</p>
            </div>
          ) : null}
        </div>

        <div className="min-w-0">
          {/* With matches the heading is "Suggested matches" and the radio group's legend stays for screen readers;
              without them the legend itself is the visible heading, so "Choose how to approve" appears once. */}
          {shown.length ? (
            <div className="mb-2 flex items-center gap-2">
              <Sparkles aria-hidden className="size-4 text-accent" />
              <h3 className="font-semibold">{t(matches.verified.length ? 'registrations.matches' : 'registrations.matchesNameOnly')}</h3>
            </div>
          ) : (
            <p className="mb-3 text-sm text-muted">{t('registrations.noMatches')}</p>
          )}
          <RadioCards
            legend={t('registrations.choose')}
            hideLegend={shown.length > 0}
            columns={1}
            value={radioValue}
            onChange={(v) => setChoice(v === 'new' ? { kind: 'new' } : v === 'other' ? { kind: 'other', customer: null } : { kind: 'match', customerId: v })}
            options={options}
          />
          {choice.kind === 'other' ? (
            <div className="mt-3">
              <Combobox<CustomerListItemDto>
                label={t('registrations.searchExisting')}
                hideLabel
                placeholder={t('jobForm.customerPlaceholder')}
                value={choice.customer}
                onChange={(c) => setChoice({ kind: 'other', customer: c })}
                loadOptions={(q) => searchCustomers(q)}
                getOptionKey={(c) => c.id}
                getOptionLabel={(c) => c.displayName}
                getOptionDescription={(c) => [c.primaryAddress?.line1, c.phone ? f.phone(c.phone) : null].filter(Boolean).join(' · ')}
                minChars={2}
              />
            </div>
          ) : null}
          {choice.kind === 'new' ? (
            <div className="mt-3 grid gap-3 rounded-lg border border-border p-4">
              <SegmentedControl
                aria-label={t('common.type')}
                size="sm"
                value={type}
                onChange={setType}
                options={[
                  { value: 'residential', label: t('common.residential') },
                  { value: 'commercial', label: t('common.commercial') },
                ]}
              />
              {type === 'commercial' ? (
                <Input label={t('customers.companyName')} value={names.companyName} onChange={(e) => setNames((n) => ({ ...n, companyName: e.target.value }))} />
              ) : null}
              <div className="grid gap-3 sm:grid-cols-2">
                <Input label={t('customers.firstName')} value={names.firstName} onChange={(e) => setNames((n) => ({ ...n, firstName: e.target.value }))} />
                <Input label={t('customers.lastName')} value={names.lastName} onChange={(e) => setNames((n) => ({ ...n, lastName: e.target.value }))} />
              </div>
            </div>
          ) : null}
          <div className="mt-4">
            <Switch label={t('registrations.canApprove')} checked={canApprove} onCheckedChange={setCanApprove} />
          </div>
          {error ? (
            <p role="alert" className="mt-3 rounded-md border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-sm text-danger">
              {error}
            </p>
          ) : null}
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" iconLeft={<UserX aria-hidden />} onClick={() => setRejectOpen(true)}>
              {t('registrations.reject')}
            </Button>
            <Button
              iconLeft={<UserCheck aria-hidden />}
              loading={approve.isPending}
              disabled={choice.kind === 'other' && !choice.customer}
              onClick={submit}
            >
              {t('registrations.approve')}
            </Button>
          </div>
        </div>
      </div>

      <Dialog
        open={rejectOpen}
        onClose={() => setRejectOpen(false)}
        role="alertdialog"
        title={t('registrations.rejectTitle', { name: r.name })}
        description={t('registrations.rejectBody')}
        footer={
          <>
            <Button variant="outline" onClick={() => setRejectOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              disabled={!reason.trim()}
              loading={reject.isPending}
              onClick={async () => {
                try {
                  await reject.mutateAsync({ id: r.id, reason: reason.trim() });
                  toast.success(t('registrations.rejected'));
                  setRejectOpen(false);
                } catch (err) {
                  toast.error(errorMessage(err, t('common.errorRetry')));
                }
              }}
            >
              {t('registrations.reject')}
            </Button>
          </>
        }
      >
        <Textarea label={t('common.reason')} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required />
      </Dialog>
    </Card>
  );
}
