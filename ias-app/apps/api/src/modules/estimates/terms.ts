/**
 * Terms printed on every estimate and frozen, word for word, into the sealed
 * copy when the customer signs. Wording follows the website's Terms of Service
 * (iasflorida.com/terms, sections 3, 5 and 6). Amounts come from Settings so
 * the text always matches what the pricing engine charges.
 *
 * Change ESTIMATE_TERMS_VERSION whenever the wording changes.
 */
import { formatMoney, type BusinessSettings, type Language } from '@ias/shared';

export const ESTIMATE_TERMS_VERSION = '2026-11-30';

type TermsSettings = Pick<
  BusinessSettings,
  | 'estimateValidityDays'
  | 'diagnosticFeeCents'
  | 'afterHoursFeeCents'
  | 'memberRepairDiscountBps'
  | 'memberAfterHoursWaiverAfterDays'
>;

function percent(bps: number): string {
  const value = bps / 100;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

export function estimateTermsText(settings: TermsSettings, language: Language): string[] {
  const days = settings.estimateValidityDays;
  const diagnostic = formatMoney(settings.diagnosticFeeCents, language);
  const afterHours = formatMoney(settings.afterHoursFeeCents, language);
  const discount = percent(settings.memberRepairDiscountBps);
  const waiverDays = settings.memberAfterHoursWaiverAfterDays;
  if (language === 'es') {
    return [
      `Este presupuesto es válido por ${days} días desde la fecha en que se envió.`,
      'Cubre el trabajo descrito. Si al abrir o probar el equipo encontramos condiciones que no se podían ver antes, nos detenemos y le pedimos su aprobación antes de hacer trabajo adicional o agregar costos.',
      `La visita de diagnóstico en hogares cuesta ${diagnostic} más impuesto. Si aprueba el trabajo y lo completamos, no se cobra. Los miembros activos de Deep Freeze no pagan este cargo.`,
      `El servicio fuera del horario regular tiene un cargo de ${afterHours}. Los miembros de Deep Freeze no lo pagan en emergencias a partir de ${waiverDays} días después del inicio de su membresía. Los miembros reciben ${discount}% de descuento en reparaciones.`,
      'Los clientes comerciales (Glacier) se rigen por su contrato escrito. El impuesto de ventas se aplica a los artículos que lo pagan.',
      'El pago se hace al completar el trabajo. Las instalaciones y proyectos grandes pueden requerir un depósito, indicado por escrito en el presupuesto.',
      'Al firmar, usted aprueba la opción marcada como aprobada y autoriza a IAS Florida LLC a realizar el trabajo. Se aplican nuestros Términos del Servicio (iasflorida.com/terms); si hay diferencias, este presupuesto firmado rige para este trabajo.',
    ];
  }
  return [
    `This estimate is valid for ${days} days from the date it was sent.`,
    'It covers the work described. If, after opening or testing equipment, we find conditions that were not reasonably visible beforehand, we stop and get your approval before doing additional work or adding cost.',
    `Residential diagnostic visits are ${diagnostic} plus tax. If you approve the work and we complete it, the diagnostic fee is waived. Active Deep Freeze members are not charged this fee.`,
    `Service outside regular business hours carries an after-hours fee of ${afterHours}. Deep Freeze members are not charged this fee for emergencies beginning ${waiverDays} days after their membership start date. Members get ${discount}% off repairs.`,
    'Commercial (Glacier) accounts follow their written agreement. Sales tax applies to taxable items.',
    'Payment is due when the work is completed. Installations and larger projects may require a deposit, stated in writing on the estimate.',
    'By signing, you approve the option marked as approved and authorize IAS Florida LLC to perform the work. Our Terms of Service (iasflorida.com/terms) apply; if they conflict, this signed estimate controls for this job.',
  ];
}

export function estimateTerms(settings: TermsSettings): {
  version: string;
  en: string[];
  es: string[];
} {
  return {
    version: ESTIMATE_TERMS_VERSION,
    en: estimateTermsText(settings, 'en'),
    es: estimateTermsText(settings, 'es'),
  };
}
