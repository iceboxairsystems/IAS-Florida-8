import { passwordProblems, PASSWORD_MIN_LENGTH } from '@ias/shared';
import { useAppT } from '../i18n';
import { PasswordInput } from './PasswordInput';

/** Strength from the shared policy: 0 empty, 1 too short/common, 2 ok, 3 long and fine. */
export function passwordStrength(password: string, context: { email?: string | null; name?: string | null }): 0 | 1 | 2 | 3 {
  if (!password) return 0;
  if (passwordProblems(password, context).length > 0) return 1;
  return [...password].length >= PASSWORD_MIN_LENGTH + 6 ? 3 : 2;
}

/** New password + repeat, with a live strength meter that follows the API's rules. */
export function NewPasswordFields({
  password,
  confirm,
  onPassword,
  onConfirm,
  errors,
  context = {},
  label,
}: {
  password: string;
  confirm: string;
  onPassword: (value: string) => void;
  onConfirm: (value: string) => void;
  errors: { password?: string | undefined; confirm?: string | undefined };
  context?: { email?: string | null; name?: string | null };
  label?: string;
}) {
  const t = useAppT();
  const strength = passwordStrength(password, context);
  const problems = password ? passwordProblems(password, context) : [];
  const hint =
    strength === 0
      ? t('auth.pwTooShort')
      : problems.includes('too_short')
        ? t('auth.pwTooShort')
        : problems.includes('too_common') || problems.includes('personal_info')
          ? t('auth.pwCommon')
          : t('auth.pwStrong');
  const barTone = strength >= 2 ? 'bg-success' : strength === 1 ? 'bg-warning' : 'bg-surface-3';
  return (
    <div className="grid gap-4">
      <div>
        <PasswordInput
          label={label ?? t('auth.newPassword')}
          autoComplete="new-password"
          value={password}
          onChange={(e) => onPassword(e.target.value)}
          error={errors.password}
          required
        />
        <div className="mt-2 flex items-center gap-3" aria-live="polite">
          <div className="flex flex-1 gap-1" role="meter" aria-label={t('auth.strength')} aria-valuemin={0} aria-valuemax={3} aria-valuenow={strength}>
            {[1, 2, 3].map((n) => (
              <span key={n} className={`h-1.5 flex-1 rounded-full transition-colors ${strength >= n ? barTone : 'bg-surface-3'}`} />
            ))}
          </div>
          <span className={`text-caption ${strength >= 2 ? 'text-success' : 'text-subtle'}`}>{hint}</span>
        </div>
      </div>
      <PasswordInput
        label={t('auth.confirmPassword')}
        autoComplete="new-password"
        value={confirm}
        onChange={(e) => onConfirm(e.target.value)}
        error={errors.confirm}
        required
      />
    </div>
  );
}
