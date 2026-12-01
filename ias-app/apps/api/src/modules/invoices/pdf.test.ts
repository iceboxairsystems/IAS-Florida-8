import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  COMPANY,
  pdfSafeText,
  renderEstimatePdf,
  renderInvoicePdf,
  type EstimatePdfData,
  type InvoicePdfData,
  type PdfLine,
} from '../../lib/pdf';
import { SIGNATURE_PNG } from '../estimates/testing';

const winAnsi = new TextDecoder('windows-1252');

/** Text drawn on the pages (pdfkit writes hex strings inside compressed content streams). */
function pdfText(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  let text = '';
  const streams = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  for (let match = streams.exec(raw); match; match = streams.exec(raw)) {
    let content: string;
    try {
      content = inflateSync(Buffer.from(match[1]!, 'latin1')).toString('latin1');
    } catch {
      continue;
    }
    for (const array of content.matchAll(/\[(.*?)\]\s*TJ/g)) {
      for (const hex of array[1]!.matchAll(/<([0-9a-fA-F]*)>/g))
        text += winAnsi.decode(Buffer.from(hex[1]!, 'hex'));
      text += '\n';
    }
  }
  return text;
}

function pageCount(pdf: Buffer): number {
  return (pdf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length;
}

const line = (n: number): PdfLine => ({
  kind: 'material',
  description: `Replacement part number ${n} with a fairly long description that wraps onto a second line in the table`,
  quantity: n % 3 === 0 ? 1.5 : 1,
  unitPriceCents: 10_000 + n,
  amountCents: 10_000 + n,
  automatic: false,
});

const estimate = (language: 'en' | 'es', signed: boolean, lines = 3): EstimatePdfData => ({
  language,
  timezone: 'America/New_York',
  number: 'E-1001',
  title: language === 'es' ? 'Reparación del aire acondicionado' : 'AC repair',
  message: 'Gracias — ñandú “quotes” 漢字',
  status: signed ? 'approved' : 'sent',
  date: new Date('2026-12-01T15:00:00Z'),
  validUntil: new Date('2026-12-31T15:00:00Z'),
  customer: { name: 'María López', phone: '(305) 555-1234', email: 'maria@example.com' },
  serviceAddress: ['1200 Ocean Dr', 'Miami Beach, FL 33139'],
  jobNumber: 'J-1001',
  options: [
    {
      name: 'Repair',
      description: null,
      recommended: false,
      approved: false,
      lines: Array.from({ length: lines }, (_, i) => line(i + 1)),
      totals: {
        itemsCents: 30_006,
        feesCents: 0,
        discountCents: 0,
        taxCents: 2100,
        taxRateBps: 700,
        totalCents: 32_106,
      },
      appliedRules: [{ code: 'diagnostic_fee_waived_work_completed', amountCents: 9900 }],
    },
    {
      name: 'Repair + UV light',
      description: 'Best air quality',
      recommended: true,
      approved: signed,
      lines: [
        line(1),
        {
          kind: 'member_discount',
          description: 'Deep Freeze member discount',
          quantity: 1,
          unitPriceCents: 1000,
          amountCents: -1000,
          automatic: true,
        },
      ],
      totals: {
        itemsCents: 10_001,
        feesCents: 0,
        discountCents: 1000,
        taxCents: 630,
        taxRateBps: 700,
        totalCents: 9631,
      },
      appliedRules: [
        { code: 'diagnostic_fee_waived_member', amountCents: 9900 },
        { code: 'member_discount_applied', amountCents: 1000 },
      ],
    },
  ],
  terms: ['This estimate is valid for 30 days.', 'Payment is due when the work is completed.'],
  signature: signed
    ? {
        signerName: 'María López',
        signedAt: new Date('2026-12-02T16:00:00Z'),
        signedVia: 'client_app',
        png: Buffer.from(SIGNATURE_PNG.split(',')[1]!, 'base64'),
        snapshotSha256: 'a'.repeat(64),
      }
    : null,
});

const invoice = (
  language: 'en' | 'es',
  status: InvoicePdfData['status'] = 'open',
): InvoicePdfData => ({
  language,
  timezone: 'America/New_York',
  number: 'INV-1001',
  status,
  issuedAt: new Date('2026-12-01T17:00:00Z'),
  dueAt: new Date('2026-12-01T17:00:00Z'),
  paidAt: status === 'paid' ? new Date('2026-12-02T17:00:00Z') : null,
  customer: { name: 'Brickell Tower LLC', companyName: 'Brickell Tower LLC' },
  serviceAddress: ['801 Brickell Ave', 'Miami, FL 33131'],
  jobNumber: 'J-1001',
  estimateNumber: 'E-1001',
  lines: [
    {
      kind: 'diagnostic_fee',
      description: 'Diagnostic visit',
      quantity: 1,
      unitPriceCents: 9900,
      amountCents: 9900,
      automatic: true,
    },
    {
      kind: 'after_hours_fee',
      description: 'After-hours service',
      quantity: 1,
      unitPriceCents: 17500,
      amountCents: 17500,
      automatic: true,
    },
  ],
  totals: {
    itemsCents: 0,
    feesCents: 27_400,
    discountCents: 0,
    taxCents: 693,
    taxRateBps: 700,
    totalCents: 28_093,
    amountPaidCents: 5000,
    balanceCents: 23_093,
  },
  appliedRules: [
    { code: 'diagnostic_fee_charged', amountCents: 9900 },
    { code: 'after_hours_fee_charged', amountCents: 17500 },
  ],
  note: null,
  voidReason: status === 'void' ? 'Duplicate' : null,
});

describe('estimate PDF', () => {
  it('renders an English estimate with company header, options, rules and a signature line', async () => {
    const pdf = await renderEstimatePdf(estimate('en', false));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const text = pdfText(pdf);
    for (const expected of [
      COMPANY.name,
      '7901 4th St N, #9110',
      'St. Petersburg, FL 33702',
      '(786) 372-7744',
      'ESTIMATE',
      'Option 2: Repair + UV light',
      'Recommended',
      'Diagnostic fee waived when you approve this work ($99.00)',
      'Deep Freeze member discount',
      '$321.06',
      'Page 1 of ',
    ]) {
      expect(text).toContain(expected);
    }
    expect(text).not.toMatch(/cost/i);
  });

  it('renders the signed copy in Spanish with the signature, signer, date and seal', async () => {
    const pdf = await renderEstimatePdf(estimate('es', true));
    const text = pdfText(pdf);
    for (const expected of [
      'PRESUPUESTO FIRMADO',
      'APROBADA',
      'Opción 1: Repair',
      'Firmado por: María López',
      'la app de IAS Florida',
      'Copia sellada (SHA-256)',
      'a'.repeat(64),
      'Página 1 de ',
      'Descuento de miembro Deep Freeze',
    ]) {
      expect(text).toContain(expected);
    }
    // Characters Helvetica can't draw are replaced instead of breaking the document.
    expect(text).toContain('ñandú “quotes” ??');
    expect(pdf.toString('latin1')).toContain('/Subtype /Image');
  });

  it('breaks long estimates across pages and numbers every page', async () => {
    const pdf = await renderEstimatePdf(estimate('en', false, 40));
    const pages = pageCount(pdf);
    expect(pages).toBeGreaterThan(1);
    const text = pdfText(pdf);
    for (let i = 1; i <= pages; i++) expect(text).toContain(`Page ${i} of ${pages}`);
  });

  it('still renders when the stored signature image cannot be decoded', async () => {
    const data = estimate('en', true);
    data.signature!.png = Buffer.from('not an image');
    const pdf = await renderEstimatePdf(data);
    expect(pdfText(pdf)).toContain('Signed by: María López');
  });
});

describe('invoice PDF', () => {
  it('renders in English and Spanish with totals, payments and balance', async () => {
    const en = pdfText(await renderInvoicePdf(invoice('en')));
    for (const expected of [
      'INVOICE',
      'Diagnostic visit',
      'After-hours service',
      'Sales tax (7%)',
      '$280.93',
      'Balance due',
      '$230.93',
      'Page 1 of 1',
    ]) {
      expect(en).toContain(expected);
    }
    const es = pdfText(await renderInvoicePdf(invoice('es')));
    for (const expected of [
      'FACTURA',
      'Visita de diagnóstico',
      'Servicio fuera de horario',
      'Impuesto de ventas (7%)',
      'Saldo pendiente',
      'Cargo de diagnóstico ($99.00)',
    ]) {
      expect(es).toContain(expected);
    }
  });

  it('stamps paid and void invoices', async () => {
    expect(pdfText(await renderInvoicePdf(invoice('en', 'paid')))).toContain('PAID');
    const voided = pdfText(await renderInvoicePdf(invoice('es', 'void')));
    expect(voided).toContain('ANULADA');
    expect(voided).toContain('Motivo: Duplicate');
    expect(voided).not.toContain('Saldo pendiente');
  });
});

describe('pdfSafeText', () => {
  it('keeps Spanish characters and replaces what the font cannot draw', () => {
    expect(pdfSafeText('¿Cómo está? Ñ ü € — “x”')).toBe('¿Cómo está? Ñ ü € — “x”');
    expect(pdfSafeText('10:30\u202fAM 😀 漢')).toBe('10:30 AM ? ?');
    expect(pdfSafeText('a\tb\u0007c')).toBe('a bc');
  });
});
