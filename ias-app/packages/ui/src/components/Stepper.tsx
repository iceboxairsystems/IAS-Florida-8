import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { cn } from '../lib/cn';
import { useT } from '../providers/I18nProvider';
import { VisuallyHidden } from './primitives';

export interface StepperStep {
  id: string;
  label: ReactNode;
  description?: ReactNode;
}

export interface StepperProps {
  steps: StepperStep[];
  /** Index of the current step (0-based). Steps before it are complete. Use steps.length when all done. */
  current: number;
  orientation?: 'horizontal' | 'vertical';
  /** Lets users jump back to completed steps. */
  onStepClick?: (index: number) => void;
  /** Accessible name. */
  'aria-label'?: string;
  className?: string;
}

/** Progress through a flow (estimate builder, job: scheduled → en route → working → done). */
export function Stepper({ steps, current, orientation = 'horizontal', onStepClick, className, ...props }: StepperProps) {
  const t = useT();
  const vertical = orientation === 'vertical';
  const progress = steps.length > 1 ? Math.min(1, Math.max(0, current / (steps.length - 1))) : 0;

  return (
    <nav aria-label={props['aria-label']} className={className}>
      <ol className={cn('relative flex', vertical ? 'flex-col gap-5' : 'items-start justify-between')}>
        {!vertical ? (
          <>
            <span
              aria-hidden
              className="absolute top-[17px] h-0.5 rounded-full bg-border"
              style={{ left: `calc(50% / ${steps.length})`, right: `calc(50% / ${steps.length})` }}
            />
            <span
              aria-hidden
              className="absolute top-[17px] h-0.5 rounded-full bg-[linear-gradient(90deg,var(--ias-primary),var(--ias-accent))] transition-[width] duration-500 ease-out-expo"
              style={{ left: `calc(50% / ${steps.length})`, width: `calc((100% - 100% / ${steps.length}) * ${progress})` }}
            />
          </>
        ) : null}
        {steps.map((step, index) => {
          const state = index < current ? 'complete' : index === current ? 'current' : 'upcoming';
          const clickable = onStepClick && state === 'complete';
          const dot = (
            <span
              className={cn(
                'relative z-[1] grid size-9 shrink-0 place-items-center rounded-full border-2 text-sm font-bold tabular-nums transition-all duration-300',
                state === 'complete' && 'border-primary bg-primary text-primary-fg',
                state === 'current' && 'border-accent bg-surface-1 text-accent shadow-[0_0_0_5px_rgb(251_146_60/0.18)]',
                state === 'upcoming' && 'border-border-strong bg-surface-1 text-subtle',
              )}
            >
              {state === 'complete' ? <Check aria-hidden className="size-4" strokeWidth={3} /> : index + 1}
            </span>
          );
          const text = (
            <span className={cn('flex min-w-0 flex-col', vertical ? 'pt-1.5' : 'mt-2 items-center px-1 text-center')}>
              <span
                className={cn(
                  'text-caption leading-tight font-semibold sm:text-sm',
                  state === 'upcoming' ? 'text-subtle' : 'text-fg',
                  !vertical && state !== 'current' && 'max-sm:visually-hidden',
                )}
              >
                {step.label}
              </span>
              {step.description ? (
                <span className={cn('text-caption text-muted', !vertical && 'hidden sm:block')}>{step.description}</span>
              ) : null}
            </span>
          );
          return (
            <li
              key={step.id}
              aria-current={state === 'current' ? 'step' : undefined}
              className={cn('relative flex', vertical ? 'gap-3' : 'flex-1 flex-col items-center')}
            >
              {vertical && index < steps.length - 1 ? (
                <span
                  aria-hidden
                  className={cn('absolute top-10 -bottom-4 left-[17px] w-0.5 rounded-full', index < current ? 'bg-primary' : 'bg-border')}
                />
              ) : null}
              {clickable ? (
                <button
                  type="button"
                  onClick={() => onStepClick(index)}
                  className={cn('flex rounded-md', vertical ? 'gap-3 text-left' : 'flex-col items-center')}
                >
                  {dot}
                  {text}
                </button>
              ) : (
                <>
                  {dot}
                  {text}
                </>
              )}
              {state === 'complete' ? <VisuallyHidden>{t('stepper.completed')}</VisuallyHidden> : null}
            </li>
          );
        })}
      </ol>
      <VisuallyHidden>{t('stepper.step', { current: Math.min(current + 1, steps.length), total: steps.length })}</VisuallyHidden>
    </nav>
  );
}
