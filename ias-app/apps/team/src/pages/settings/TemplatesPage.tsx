import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Braces, Eye, Mail, MessageSquareText, RotateCcw, Send, Smartphone } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  SegmentedControl,
  Skeleton,
  Switch,
  Textarea,
  cn,
  useI18n,
  useIsDesktop,
  useToast,
} from '@ias/ui';
import {
  NOTIFICATION_KEYS,
  NOTIFICATION_KEY_CHANNELS,
  NOTIFICATION_KEY_LABELS,
  type Language,
  type NotificationChannel,
  type NotificationKey,
  type NotificationTemplateDto,
  type NotificationTemplateListDto,
  type NotificationTemplatePreviewDto,
  type NotificationTestResultDto,
} from '@ias/shared';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { usePageTitle } from '../../lib/title';
import { useAppT, useLocalized } from '../../i18n';
import { SettingsNav } from './SettingsNav';

const STAFF_KEYS: readonly NotificationKey[] = ['staff_invite', 'staff_password_reset'];
const CHANNEL_ICON = { sms: MessageSquareText, email: Mail, push: Smartphone } as const;

function useTemplates() {
  return useQuery({
    queryKey: ['templates'],
    queryFn: () => api.get<NotificationTemplateListDto>('/team/notification-templates'),
  });
}

export function TemplatesPage() {
  const t = useAppT();
  const L = useLocalized();
  const desktop = useIsDesktop();
  usePageTitle(t('settings.tab.messages'));
  const templates = useTemplates();
  const [params, setParams] = useSearchParams();
  const selected = (NOTIFICATION_KEYS as readonly string[]).includes(params.get('key') ?? '') ? (params.get('key') as NotificationKey) : null;
  const active = selected ?? (desktop ? 'job_scheduled' : null);
  const qc = useQueryClient();
  const toast = useToast();
  const toggleKey = useMutation({
    mutationFn: ({ key, enabled }: { key: NotificationKey; enabled: boolean }) => api.put<NotificationTemplateListDto>(`/team/notification-templates/${key}`, { enabled }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['templates'] }),
  });

  const byKey = useMemo(() => {
    const map = new Map<NotificationKey, NotificationTemplateDto[]>();
    for (const item of templates.data?.items ?? []) map.set(item.key, [...(map.get(item.key) ?? []), item]);
    return map;
  }, [templates.data]);

  const groups = [
    { label: t('templates.forCustomers'), keys: NOTIFICATION_KEYS.filter((k) => !STAFF_KEYS.includes(k)) },
    { label: t('templates.forTeam'), keys: [...STAFF_KEYS] },
  ];

  const list = (
    <Card padding="none" className="overflow-hidden">
      {groups.map((group) => (
        <div key={group.label}>
          <div className="eyebrow border-b border-border bg-surface-2/50 px-4 py-2 text-subtle">{group.label}</div>
          <ul className="divide-y divide-border">
            {group.keys.map((key) => {
              const items = byKey.get(key) ?? [];
              const enabled = items.some((i) => i.enabled);
              const customized = items.some((i) => i.customized);
              return (
                <li key={key} className={cn('flex items-center gap-2 pr-3', active === key && 'bg-primary/8 shadow-[inset_3px_0_0_var(--ias-primary)]')}>
                  <button type="button" onClick={() => setParams({ key })} className="flex min-w-0 flex-1 flex-col items-start px-4 py-3 text-left">
                    <span className={cn('truncate font-semibold', !enabled && 'text-subtle')}>{L(NOTIFICATION_KEY_LABELS[key])}</span>
                    <span className="flex items-center gap-1.5 text-caption text-subtle">
                      {NOTIFICATION_KEY_CHANNELS[key].map((c) => {
                        const Icon = CHANNEL_ICON[c];
                        return <Icon key={c} aria-label={t(`channel.${c}`)} className="size-3.5" />;
                      })}
                      {customized ? <Badge size="sm" tone="violet">{t('templates.customized')}</Badge> : null}
                    </span>
                  </button>
                  {key !== 'login_code' && !STAFF_KEYS.includes(key) ? (
                    <Switch
                      size="sm"
                      aria-label={t('templates.enableKey', { name: L(NOTIFICATION_KEY_LABELS[key]) })}
                      checked={enabled}
                      onCheckedChange={(v) =>
                        toggleKey.mutate(
                          { key, enabled: v },
                          {
                            onSuccess: () => toast.success(v ? t('templates.turnedOn') : t('templates.turnedOff')),
                            onError: (err) => toast.error(errorMessage(err, t('common.errorRetry'))),
                          },
                        )
                      }
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </Card>
  );

  return (
    <>
      <PageHeader title={t('nav.settings')} subtitle={t('templates.subtitle')}>
        <SettingsNav />
      </PageHeader>
      {templates.isError && !templates.data ? (
        <ErrorState onRetry={() => void templates.refetch()} />
      ) : !templates.data ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[340px_minmax(0,1fr)]">
          <Skeleton className="h-[560px] rounded-xl" />
          <Skeleton className="h-[560px] rounded-xl" />
        </div>
      ) : desktop ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[340px_minmax(0,1fr)]">
          <div className="lg:sticky lg:top-24 lg:self-start">{list}</div>
          {active ? <TemplateEditor key={active} templateKey={active} items={byKey.get(active) ?? []} /> : null}
        </div>
      ) : selected ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Button variant="ghost" size="sm" className="-ml-3 justify-self-start" iconLeft={<ArrowLeft aria-hidden />} onClick={() => setParams({})}>
            {t('templates.allMessages')}
          </Button>
          <TemplateEditor key={selected} templateKey={selected} items={byKey.get(selected) ?? []} />
        </div>
      ) : (
        list
      )}
    </>
  );
}

function TemplateEditor({ templateKey, items }: { templateKey: NotificationKey; items: NotificationTemplateDto[] }) {
  const t = useAppT();
  const L = useLocalized();
  const toast = useToast();
  const qc = useQueryClient();
  const channels = NOTIFICATION_KEY_CHANNELS[templateKey];
  const [channel, setChannel] = useState<NotificationChannel>(channels[0]!);
  // Start with the texts in the language the owner is reading the app in.
  const { language: appLanguage } = useI18n();
  const [language, setLanguage] = useState<Language>(appLanguage);
  const template = items.find((i) => i.channel === channel && i.language === language);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [preview, setPreview] = useState<NotificationTemplatePreviewDto | null>(null);
  const [testTo, setTestTo] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const path = `/team/notification-templates/${templateKey}/${channel}/${language}`;

  useEffect(() => {
    if (!template) return;
    setSubject(template.subject ?? '');
    setBody(template.body);
    setEnabled(template.enabled);
    setPreview(null);
  }, [template]);

  const invalidate = () => void qc.invalidateQueries({ queryKey: ['templates'] });
  const save = useMutation({
    mutationFn: () => api.put<NotificationTemplateDto>(path, { subject: channel === 'sms' ? null : subject, body, enabled }),
    onSuccess: invalidate,
  });
  const reset = useMutation({ mutationFn: () => api.post<NotificationTemplateDto>(`${path}/reset`), onSuccess: invalidate });
  const runPreview = useMutation({
    mutationFn: () => api.post<NotificationTemplatePreviewDto>(`${path}/preview`, { ...(channel !== 'sms' ? { subject } : {}), body }),
  });
  const test = useMutation({
    mutationFn: () => api.post<NotificationTestResultDto>('/team/notification-templates/test', { key: templateKey, channel, language, ...(testTo.trim() ? { to: testTo.trim() } : {}) }),
  });

  // Live preview while typing (debounced).
  useEffect(() => {
    if (!template || !body.trim()) return;
    const timer = window.setTimeout(() => {
      runPreview.mutate(undefined, { onSuccess: setPreview });
    }, 450);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body, subject, channel, language, template?.key]);

  const insert = (name: string) => {
    const el = bodyRef.current;
    const token = `{{${name}}}`;
    if (!el) {
      setBody((b) => b + token);
      return;
    }
    const start = el.selectionStart ?? body.length;
    const end = el.selectionEnd ?? body.length;
    const next = body.slice(0, start) + token + body.slice(end);
    setBody(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const dirty = template ? body !== template.body || (subject || '') !== (template.subject ?? '') || enabled !== template.enabled : false;
  const limit = template?.limits.bodyMax ?? 5000;

  return (
    <Card padding="lg">
      <CardHeader
        title={L(NOTIFICATION_KEY_LABELS[templateKey])}
        description={t('templates.editorHint')}
        action={template?.customized ? <Badge tone="violet">{t('templates.customized')}</Badge> : <Badge>{t('templates.default')}</Badge>}
      />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        {/* Three channel labels with icons are wider than a phone: the control scrolls sideways instead of widening the page. */}
        <div className="scrollbar-none max-w-full overflow-x-auto">
          <SegmentedControl
            aria-label={t('templates.channel')}
            value={channel}
            onChange={setChannel}
            options={channels.map((c) => ({ value: c, label: t(`channel.${c}`), icon: CHANNEL_ICON[c] }))}
          />
        </div>
        <SegmentedControl
          aria-label={t('common.language')}
          value={language}
          onChange={setLanguage}
          options={[
            { value: 'es', label: 'ES' },
            { value: 'en', label: 'EN' },
          ]}
        />
      </div>
      {!template ? (
        <EmptyState size="sm" title={t('common.notFound')} />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 2xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-4">
            <Switch label={t('templates.enabled')} description={t('templates.enabledHint')} checked={enabled} onCheckedChange={setEnabled} />
            {channel !== 'sms' ? (
              <Input
                label={channel === 'email' ? t('templates.subject') : t('templates.pushTitle')}
                value={subject}
                maxLength={template.limits.subjectMax ?? 200}
                onChange={(e) => setSubject(e.target.value)}
                error={preview?.errors.subject?.[0]}
              />
            ) : null}
            <Textarea
              ref={bodyRef}
              label={t('templates.body')}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={channel === 'email' ? 9 : 5}
              autoGrow
              error={preview?.errors.body?.[0]}
              hint={
                preview?.sms
                  ? t('templates.smsInfo', { chars: preview.sms.characters, segments: preview.sms.segments, encoding: preview.sms.encoding, max: template.limits.maxSmsSegments ?? 2 })
                  : t('templates.chars', { count: body.length, max: limit })
              }
            />
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold">
                <Braces aria-hidden className="size-4 text-subtle" />
                {t('templates.placeholders')}
              </div>
              <p className="mb-2 text-caption text-subtle">{t('templates.placeholdersHint')}</p>
              <div className="flex flex-wrap gap-1.5">
                {template.variables.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => insert(v)}
                    className={cn(
                      'rounded-pill border px-2.5 py-1 font-mono text-caption transition-colors hover:bg-primary/12',
                      template.requiredVariables.includes(v) ? 'border-accent/50 text-accent' : 'border-border text-muted',
                    )}
                  >
                    {`{{${v}}}`}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap gap-2 border-t border-border pt-4">
              <Button
                loading={save.isPending}
                disabled={!dirty}
                onClick={() =>
                  save.mutate(undefined, {
                    onSuccess: () => toast.success(t('templates.saved')),
                    onError: (err) => toast.error(errorMessage(err, t('common.errorRetry'))),
                  })
                }
              >
                {t('common.saveChanges')}
              </Button>
              <Button variant="ghost" iconLeft={<RotateCcw aria-hidden />} disabled={!template.customized} onClick={() => setConfirmReset(true)}>
                {t('templates.reset')}
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-4">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Eye aria-hidden className="size-4 text-subtle" />
              {t('common.preview')}
            </div>
            {channel === 'email' && preview?.html ? (
              <iframe title={t('common.preview')} sandbox="" srcDoc={preview.html} className="h-[420px] w-full rounded-lg border border-border bg-white" />
            ) : channel === 'sms' ? (
              <div className="rounded-xl border border-border bg-surface-2/50 p-4">
                <div className="max-w-[85%] rounded-2xl rounded-bl-md bg-[#e9e9eb] px-3.5 py-2.5 text-[0.9375rem] whitespace-pre-line text-[#111]">
                  {preview?.body ?? body}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-surface-2/50 p-3">
                <div className="glass rounded-lg p-3">
                  <div className="text-caption font-semibold text-subtle">IAS Florida</div>
                  <div className="font-semibold">{preview?.subject ?? subject}</div>
                  <div className="text-sm text-muted">{preview?.body ?? body}</div>
                </div>
              </div>
            )}
            <div className="grid gap-2 rounded-lg border border-border p-3">
              <Input
                label={t('templates.testTo')}
                hint={channel === 'push' ? t('templates.testPushHint') : t('templates.testHint')}
                size="sm"
                value={testTo}
                disabled={channel === 'push'}
                onChange={(e) => setTestTo(e.target.value)}
                placeholder={channel === 'sms' ? '(305) 555-0100' : channel === 'email' ? 'you@example.com' : ''}
              />
              <Button
                size="sm"
                variant="secondary"
                iconLeft={<Send aria-hidden />}
                loading={test.isPending}
                onClick={() =>
                  test.mutate(undefined, {
                    onSuccess: (r) => toast.success(t('templates.testSent', { to: r.destination })),
                    onError: (err) => toast.error(errorMessage(err, t('common.errorRetry'))),
                  })
                }
              >
                {t('templates.sendTest')}
              </Button>
            </div>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        title={t('templates.resetTitle')}
        description={t('templates.resetBody')}
        confirmLabel={t('templates.reset')}
        onConfirm={async () => {
          await reset.mutateAsync();
          toast.success(t('templates.resetDone'));
        }}
      />
    </Card>
  );
}
