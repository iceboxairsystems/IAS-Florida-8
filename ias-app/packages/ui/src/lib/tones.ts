/** Semantic color families used by Badge, StatusPill, StatCard, Timeline, ScheduleGrid… */
export type Tone = 'neutral' | 'primary' | 'accent' | 'success' | 'warning' | 'danger' | 'info' | 'violet';

export const TONES: readonly Tone[] = ['neutral', 'primary', 'accent', 'success', 'warning', 'danger', 'info', 'violet'];

/* Full class strings (Tailwind only generates classes it can see literally). */

export const toneText: Record<Tone, string> = {
  neutral: 'text-neutral',
  primary: 'text-primary',
  accent: 'text-accent',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  info: 'text-info',
  violet: 'text-violet',
};

export const toneSoft: Record<Tone, string> = {
  neutral: 'bg-neutral/10 text-neutral border-neutral/20',
  primary: 'bg-primary/12 text-primary border-primary/25',
  accent: 'bg-accent/12 text-accent border-accent/25',
  success: 'bg-success/12 text-success border-success/25',
  warning: 'bg-warning/12 text-warning border-warning/25',
  danger: 'bg-danger/12 text-danger border-danger/25',
  info: 'bg-info/12 text-info border-info/25',
  violet: 'bg-violet/12 text-violet border-violet/25',
};

export const toneSolid: Record<Tone, string> = {
  neutral: 'bg-neutral text-bg border-transparent',
  primary: 'bg-primary text-primary-fg border-transparent',
  accent: 'bg-accent text-accent-fg border-transparent',
  success: 'bg-success text-bg border-transparent',
  warning: 'bg-warning text-bg border-transparent',
  danger: 'bg-danger-solid text-white border-transparent',
  info: 'bg-info text-bg border-transparent',
  violet: 'bg-violet text-bg border-transparent',
};

export const toneOutline: Record<Tone, string> = {
  neutral: 'bg-transparent text-neutral border-neutral/45',
  primary: 'bg-transparent text-primary border-primary/50',
  accent: 'bg-transparent text-accent border-accent/50',
  success: 'bg-transparent text-success border-success/50',
  warning: 'bg-transparent text-warning border-warning/50',
  danger: 'bg-transparent text-danger border-danger/50',
  info: 'bg-transparent text-info border-info/50',
  violet: 'bg-transparent text-violet border-violet/50',
};

export const toneDot: Record<Tone, string> = {
  neutral: 'bg-neutral',
  primary: 'bg-primary',
  accent: 'bg-accent',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
  violet: 'bg-violet',
};

/** Left accent bar + tinted fill for schedule blocks and timeline nodes. */
export const toneBlock: Record<Tone, string> = {
  neutral: 'bg-neutral/10 border-l-neutral/70 hover:bg-neutral/16',
  primary: 'bg-primary/12 border-l-primary hover:bg-primary/18',
  accent: 'bg-accent/14 border-l-accent hover:bg-accent/20',
  success: 'bg-success/12 border-l-success hover:bg-success/18',
  warning: 'bg-warning/12 border-l-warning hover:bg-warning/18',
  danger: 'bg-danger/12 border-l-danger hover:bg-danger/18',
  info: 'bg-info/12 border-l-info hover:bg-info/18',
  violet: 'bg-violet/14 border-l-violet hover:bg-violet/20',
};

/** Gradient icon tiles (website `.tile`). Text color is fixed: tiles look the same in both themes. */
export type TileTone = 'ice' | 'sunset' | 'mint' | 'violet' | 'gold' | 'rose' | 'indigo' | 'slate';

export const tileClass: Record<TileTone, string> = {
  ice: 'bg-[linear-gradient(135deg,#7dd3fc,#0ea5e9)] text-[#03121f] shadow-[0_8px_24px_-6px_rgb(14_165_233/0.45)]',
  sunset: 'bg-[linear-gradient(135deg,#fdba74,#f97316)] text-[#1c0900] shadow-[0_8px_24px_-6px_rgb(249_115_22/0.45)]',
  mint: 'bg-[linear-gradient(135deg,#6ee7b7,#10b981)] text-[#022c22] shadow-[0_8px_24px_-6px_rgb(16_185_129/0.4)]',
  violet: 'bg-[linear-gradient(135deg,#c4b5fd,#7c3aed)] text-white shadow-[0_8px_24px_-6px_rgb(124_58_237/0.45)]',
  gold: 'bg-[linear-gradient(135deg,#fde68a,#f59e0b)] text-[#3b2500] shadow-[0_8px_24px_-6px_rgb(251_191_36/0.4)]',
  rose: 'bg-[linear-gradient(135deg,#fda4af,#e11d48)] text-white shadow-[0_8px_24px_-6px_rgb(225_29_72/0.45)]',
  indigo: 'bg-[linear-gradient(135deg,#a5b4fc,#4f46e5)] text-white shadow-[0_8px_24px_-6px_rgb(79_70_229/0.45)]',
  slate: 'bg-[linear-gradient(135deg,#cbd5e1,#64748b)] text-[#0b1220] shadow-[0_8px_24px_-6px_rgb(100_116_139/0.4)]',
};
