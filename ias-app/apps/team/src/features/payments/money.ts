/**
 * Money typed by a person (cash or check amounts, custom estimate prices).
 * Always parsed into integer cents; never floats.
 */

/**
 * "105.93", "$1,050", "1050.5", "105.", ".5" → cents. Returns null when the
 * text isn't a valid amount (letters, three decimals, negative numbers…).
 */
export function parseMoneyInput(input: string): number | null {
  const cleaned = input.replace(/[$\s,]/g, '');
  if (!cleaned) return null;
  const match = /^(\d*)(?:\.(\d{0,2}))?$/.exec(cleaned);
  if (!match) return null;
  const [, whole = '', fraction = ''] = match;
  if (!whole && !fraction) return null;
  if (whole.length > 9) return null;
  return Number(whole || '0') * 100 + Number(fraction.padEnd(2, '0'));
}

/** Cents → plain editable text without symbols ("1050.50"). */
export function centsToInput(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export type AmountProblem = 'invalid' | 'zero' | 'over_balance';

/** Checks an offline (cash/check) amount: more than zero and at most the balance. */
export function checkOfflineAmount(
  input: string,
  balanceCents: number,
): { cents: number | null; problem: AmountProblem | null } {
  const cents = parseMoneyInput(input);
  if (cents === null) return { cents: null, problem: 'invalid' };
  if (cents <= 0) return { cents, problem: 'zero' };
  if (cents > balanceCents) return { cents, problem: 'over_balance' };
  return { cents, problem: null };
}
