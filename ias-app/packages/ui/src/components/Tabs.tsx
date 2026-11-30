import {
  createContext,
  useContext,
  useId,
  useRef,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { motion } from 'motion/react';
import { cn } from '../lib/cn';
import { useControllableState } from '../lib/hooks';

interface TabsContextValue {
  value: string;
  setValue: (value: string) => void;
  baseId: string;
  variant: 'underline' | 'pill';
}

const TabsContext = createContext<TabsContextValue | null>(null);

function useTabs(): TabsContextValue {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error('Tab components must be inside <Tabs>.');
  return ctx;
}

export interface TabsProps {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  variant?: 'underline' | 'pill';
  children: ReactNode;
  className?: string;
}

/**
 * Accessible tabs (WAI-ARIA): ←/→/Home/End move between tabs, automatic activation.
 *
 *   <Tabs defaultValue="details"><TabList aria-label="Job">…<Tab value="details">Details</Tab></TabList>
 *   <TabPanel value="details">…</TabPanel></Tabs>
 */
export function Tabs({ value, defaultValue = '', onValueChange, variant = 'underline', children, className }: TabsProps) {
  const [current, setCurrent] = useControllableState(value, defaultValue, onValueChange);
  const baseId = useId();
  return (
    <TabsContext.Provider value={{ value: current, setValue: setCurrent, baseId, variant }}>
      <div className={className}>{children}</div>
    </TabsContext.Provider>
  );
}

export interface TabListProps extends HTMLAttributes<HTMLDivElement> {
  'aria-label': string;
}

export function TabList({ className, children, ...props }: TabListProps) {
  const { variant } = useTabs();
  const ref = useRef<HTMLDivElement>(null);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const tabs = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([disabled])') ?? []);
    const index = tabs.findIndex((tab) => tab === document.activeElement);
    if (index < 0) return;
    let next = -1;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    event.preventDefault();
    tabs[next]?.focus();
    tabs[next]?.click();
  };

  return (
    <div
      ref={ref}
      role="tablist"
      onKeyDown={onKeyDown}
      className={cn(
        'scrollbar-none flex max-w-full overflow-x-auto',
        variant === 'underline' ? 'gap-1 border-b border-border' : 'inline-flex gap-1 rounded-pill border border-border bg-surface-2/80 p-1',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface TabProps {
  value: string;
  children: ReactNode;
  /** Count bubble (e.g. number of photos). */
  count?: number;
  icon?: ReactNode;
  disabled?: boolean;
  className?: string;
}

export function Tab({ value, children, count, icon, disabled, className }: TabProps) {
  const ctx = useTabs();
  const selected = ctx.value === value;
  const pill = ctx.variant === 'pill';
  return (
    <button
      type="button"
      role="tab"
      id={`${ctx.baseId}-tab-${value}`}
      aria-selected={selected}
      aria-controls={`${ctx.baseId}-panel-${value}`}
      tabIndex={selected ? 0 : -1}
      disabled={disabled}
      onClick={() => ctx.setValue(value)}
      className={cn(
        'relative inline-flex shrink-0 items-center gap-2 font-semibold whitespace-nowrap transition-colors duration-200 disabled:opacity-40 [&_svg]:size-4',
        pill ? 'h-9 rounded-pill px-4 text-sm pointer-coarse:h-10' : 'h-11 px-3 text-[0.9375rem]',
        selected ? (pill ? 'text-primary-fg' : 'text-fg') : 'text-muted hover:text-fg',
        className,
      )}
    >
      {selected ? (
        <motion.span
          layoutId={`tab-indicator-${ctx.baseId}`}
          transition={{ type: 'spring', stiffness: 500, damping: 40 }}
          className={cn(
            'absolute',
            pill
              ? 'inset-0 rounded-pill bg-primary'
              : 'inset-x-2 -bottom-px h-[2.5px] rounded-full bg-primary shadow-[0_0_12px_rgb(125_211_252/0.6)]',
          )}
        />
      ) : null}
      <span className="relative inline-flex items-center gap-2">
        {icon}
        {children}
        {count !== undefined ? (
          <span
            className={cn(
              'grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[0.6875rem] tabular-nums',
              selected ? (pill ? 'bg-primary-fg/15' : 'bg-primary/15 text-primary') : 'bg-fg/8',
            )}
          >
            {count}
          </span>
        ) : null}
      </span>
    </button>
  );
}

export interface TabPanelProps extends HTMLAttributes<HTMLDivElement> {
  value: string;
  /** Keep the panel mounted while hidden (preserves form state). */
  keepMounted?: boolean;
}

export function TabPanel({ value, keepMounted, className, children, ...props }: TabPanelProps) {
  const ctx = useTabs();
  const selected = ctx.value === value;
  if (!selected && !keepMounted) return null;
  return (
    <div
      role="tabpanel"
      id={`${ctx.baseId}-panel-${value}`}
      aria-labelledby={`${ctx.baseId}-tab-${value}`}
      hidden={!selected}
      tabIndex={0}
      className={cn('pt-5 outline-none focus-visible:rounded-md', className)}
      {...props}
    >
      {children}
    </div>
  );
}
