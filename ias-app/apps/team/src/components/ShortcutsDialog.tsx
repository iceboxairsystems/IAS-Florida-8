import { Dialog, Kbd } from '@ias/ui';
import { useWho } from '../auth/AuthProvider';
import { hasPermission } from '../auth/logic';
import { GO_TARGETS } from '../shell/shortcuts';
import { useAppT } from '../i18n';

/** The "?" overlay: every office keyboard shortcut on one card. */
export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useAppT();
  const who = useWho();
  const translate = t as (key: string) => string;
  const targets = GO_TARGETS.filter((g) => hasPermission(who, g.permission));
  const rowClass = 'flex items-center justify-between gap-4 py-2.5';
  return (
    <Dialog open={open} onClose={onClose} title={t('shortcuts.title')} description={t('shortcuts.hint')} size="sm">
      <dl className="divide-y divide-border text-sm">
        <div className={rowClass}>
          <dt className="text-muted">{t('shortcuts.search')}</dt>
          <dd>
            <Kbd>/</Kbd>
          </dd>
        </div>
        {hasPermission(who, 'jobs.schedule') ? (
          <div className={rowClass}>
            <dt className="text-muted">{t('shortcuts.newJob')}</dt>
            <dd>
              <Kbd>n</Kbd>
            </dd>
          </div>
        ) : null}
        {targets.map((target) => (
          <div key={target.key} className={rowClass}>
            <dt className="text-muted">
              {t('shortcuts.goto')} {translate(target.labelKey)}
            </dt>
            <dd className="flex items-center gap-1.5">
              <Kbd>g</Kbd>
              <span className="text-caption text-subtle">{t('shortcuts.then')}</span>
              <Kbd>{target.key}</Kbd>
            </dd>
          </div>
        ))}
        <div className={rowClass}>
          <dt className="text-muted">{t('shortcuts.close')}</dt>
          <dd>
            <Kbd>Esc</Kbd>
          </dd>
        </div>
        <div className={rowClass}>
          <dt className="text-muted">{t('shortcuts.help')}</dt>
          <dd>
            <Kbd>?</Kbd>
          </dd>
        </div>
      </dl>
    </Dialog>
  );
}
