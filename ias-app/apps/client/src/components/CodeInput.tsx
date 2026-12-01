import { forwardRef, useId, useState, type ClipboardEvent } from 'react';
import { OTP_CODE_LENGTH } from '@ias/shared';
import { cn } from '@ias/ui';
import { extractCode, sanitizeCode } from '../lib/signin';

export interface CodeInputProps {
  value: string;
  onChange: (value: string) => void;
  /** Called once all 6 digits are typed or pasted. */
  onComplete?: (code: string) => void;
  label: string;
  error?: string | null;
  disabled?: boolean;
  autoFocus?: boolean;
}

/**
 * One real <input> (so SMS autofill, paste, screen readers and password
 * managers all work) drawn as six big boxes.
 */
export const CodeInput = forwardRef<HTMLInputElement, CodeInputProps>(function CodeInput(
  { value, onChange, onComplete, label, error, disabled, autoFocus },
  ref,
) {
  const id = useId();
  const [focused, setFocused] = useState(false);
  const digits = Array.from({ length: OTP_CODE_LENGTH }, (_, i) => value[i] ?? '');
  const activeIndex = Math.min(value.length, OTP_CODE_LENGTH - 1);

  const update = (next: string) => {
    const code = sanitizeCode(next);
    onChange(code);
    if (code.length === OTP_CODE_LENGTH && code !== value) onComplete?.(code);
  };

  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData('text');
    const code = extractCode(text);
    if (code) {
      event.preventDefault();
      update(code);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-sm font-semibold text-fg">
        {label}
      </label>
      <div className="relative">
        <input
          ref={ref}
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          enterKeyHint="go"
          pattern="[0-9]*"
          maxLength={OTP_CODE_LENGTH + 8}
          value={value}
          disabled={disabled}
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => update(e.target.value)}
          onPaste={onPaste}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className="absolute inset-0 z-[1] h-full w-full cursor-text rounded-lg bg-transparent text-transparent caret-transparent opacity-[0.01] outline-none selection:bg-transparent"
          data-testid="code-input"
        />
        <div aria-hidden className="grid grid-cols-6 gap-2 sm:gap-2.5">
          {digits.map((digit, index) => {
            const isActive = focused && index === activeIndex && value.length < OTP_CODE_LENGTH;
            const isFilledLast = focused && value.length === OTP_CODE_LENGTH && index === OTP_CODE_LENGTH - 1;
            return (
              <div
                key={index}
                className={cn(
                  'relative grid h-16 place-items-center rounded-lg border-2 bg-surface-1 font-display text-[2rem] font-normal text-fg tabular-nums transition-[border-color,box-shadow,background-color] duration-150 sm:h-[4.5rem]',
                  error ? 'border-danger/70' : digit ? 'border-primary/55' : 'border-border-strong',
                  (isActive || isFilledLast) && !error && 'border-primary shadow-[0_0_0_4px_rgb(125_211_252/0.18)]',
                  disabled && 'opacity-60',
                )}
              >
                {digit}
                {isActive && !digit ? <span className="code-input-caret absolute h-8 w-0.5 rounded-full bg-primary" /> : null}
              </div>
            );
          })}
        </div>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
});
