import { Check } from 'lucide-react';
import { Avatar, Skeleton, cn } from '@ias/ui';
import type { StaffMemberBasic } from '@ias/shared';
import { techColor } from '../lib/colors';
import { useAppT } from '../i18n';

/**
 * Multi-select of technicians as large tappable chips. Order matters: the first
 * one picked leads the job (shown with a "Lead" tag).
 */
export function TechnicianPicker({
  technicians,
  value,
  onChange,
  loading,
  label,
  hint,
  error,
}: {
  technicians: StaffMemberBasic[];
  value: string[];
  onChange: (ids: string[]) => void;
  loading?: boolean;
  label?: string;
  hint?: string;
  error?: string | undefined;
}) {
  const t = useAppT();
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-sm font-semibold text-fg">{label ?? t('jobForm.technicians')}</legend>
      {hint ? <p className="-mt-0.5 mb-2 text-caption text-subtle">{hint}</p> : null}
      {loading ? (
        <div className="flex flex-wrap gap-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-11 w-36 rounded-pill" />
          ))}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {technicians.map((tech) => {
            const index = value.indexOf(tech.id);
            const selected = index >= 0;
            return (
              <button
                key={tech.id}
                type="button"
                aria-pressed={selected}
                onClick={() => toggle(tech.id)}
                className={cn(
                  'inline-flex h-11 items-center gap-2 rounded-pill border pr-3.5 pl-1.5 text-sm font-semibold transition-all duration-150',
                  selected
                    ? 'border-primary/50 bg-primary/12 text-fg shadow-glow-ice'
                    : 'border-border-strong/70 bg-surface text-muted hover:border-border-strong hover:text-fg',
                )}
              >
                <span className="relative">
                  <Avatar name={tech.name} size="sm" color={techColor(tech.color)} decorative />
                  {selected ? (
                    <span className="absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-primary text-primary-fg ring-2 ring-surface">
                      <Check aria-hidden className="size-3" strokeWidth={3} />
                    </span>
                  ) : null}
                </span>
                <span>{tech.name}</span>
                {index === 0 ? (
                  <span className="rounded-pill bg-accent/15 px-1.5 py-0.5 text-micro font-bold text-accent uppercase">{t('jobForm.lead')}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      )}
      {error ? <p className="mt-1.5 text-caption font-medium text-danger">{error}</p> : null}
    </fieldset>
  );
}
