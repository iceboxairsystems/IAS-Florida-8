/**
 * Printable business documents (estimates and invoices) with pdfkit.
 *
 * - Black and white only (the office prints in black and white).
 * - English or Spanish labels, in the customer's language.
 * - The input types have no cost fields on purpose: costs and margins can
 *   never reach a PDF, whoever asks for it.
 * - Uses the built-in Helvetica (WinAnsi), which covers Spanish accents; any
 *   character outside it is replaced so the document always renders.
 */
import type { FastifyReply } from 'fastify';
import PDFDocument from 'pdfkit';
import { LOGO_GEOMETRY } from './brand-geometry';
import {
  APPLIED_RULE_LABELS,
  AUTOMATIC_LINE_LABELS,
  formatMoney,
  type AppliedRule,
  type AppliedRuleCode,
  type EstimateStatus,
  type InvoiceStatus,
  type Language,
  type LineKind,
} from '@ias/shared';

/** Company details as published on iasflorida.com (Terms of Service, section 17). */
export const COMPANY = {
  name: 'IAS Florida LLC',
  addressLines: ['7901 4th St N, #9110', 'St. Petersburg, FL 33702'],
  phone: '(786) 372-7744',
  email: 'jobs@iasflorida.com',
  web: 'iasflorida.com',
} as const;

export interface PdfCustomer {
  name: string;
  companyName?: string | null;
  phone?: string | null;
  email?: string | null;
}

export interface PdfLine {
  kind: LineKind;
  description: string;
  quantity: number;
  unitPriceCents: number;
  /** Negative for discounts. */
  amountCents: number;
  automatic: boolean;
}

export interface PdfTotals {
  itemsCents: number;
  feesCents: number;
  discountCents: number;
  taxCents: number;
  taxRateBps: number;
  totalCents: number;
}

export interface EstimatePdfOption {
  name: string;
  description: string | null;
  recommended: boolean;
  approved: boolean;
  lines: PdfLine[];
  totals: PdfTotals;
  appliedRules: AppliedRule[];
}

export interface EstimatePdfData {
  language: Language;
  timezone: string;
  /** "E-1001" */
  number: string;
  title: string;
  message: string | null;
  status: EstimateStatus;
  date: Date;
  validUntil: Date | null;
  customer: PdfCustomer;
  serviceAddress: string[];
  /** "J-1001" */
  jobNumber: string | null;
  options: EstimatePdfOption[];
  terms: string[];
  signature: {
    signerName: string;
    signedAt: Date;
    signedVia: 'technician_device' | 'client_app';
    png: Buffer | null;
    snapshotSha256: string;
  } | null;
}

export interface InvoicePdfData {
  language: Language;
  timezone: string;
  /** "INV-1001" */
  number: string;
  status: InvoiceStatus;
  issuedAt: Date | null;
  dueAt: Date | null;
  paidAt: Date | null;
  customer: PdfCustomer;
  serviceAddress: string[] | null;
  jobNumber: string | null;
  estimateNumber: string | null;
  lines: PdfLine[];
  totals: PdfTotals & { amountPaidCents: number; balanceCents: number };
  appliedRules: AppliedRule[];
  note: string | null;
  voidReason: string | null;
}

const LABELS = {
  en: {
    estimate: 'ESTIMATE',
    signedEstimate: 'SIGNED ESTIMATE',
    invoice: 'INVOICE',
    date: 'Date',
    validUntil: 'Valid until',
    issued: 'Issued',
    due: 'Due',
    paidOn: 'Paid on',
    customer: 'Customer',
    serviceAddress: 'Service address',
    job: 'Job',
    estimateRef: 'Estimate',
    option: 'Option',
    recommended: 'Recommended',
    approved: 'APPROVED',
    description: 'Description',
    qty: 'Qty',
    unitPrice: 'Unit price',
    amount: 'Amount',
    subtotal: 'Subtotal',
    fees: 'Fees',
    discounts: 'Discounts',
    tax: 'Sales tax',
    total: 'Total',
    paid: 'Paid',
    balance: 'Balance due',
    pricingNotes: 'Pricing notes',
    terms: 'Terms',
    signature: 'Customer approval',
    signedBy: 'Signed by',
    signedAt: 'Signed on',
    signedVia: 'Signed from',
    viaTechnician: "the technician's device",
    viaApp: 'the IAS Florida app',
    sealed: 'Sealed copy (SHA-256)',
    sealedNote: 'This is the sealed copy of the estimate as signed. It cannot be changed.',
    page: 'Page',
    of: 'of',
    paidStamp: 'PAID',
    voidStamp: 'VOID',
    draftStamp: 'DRAFT',
    voidReason: 'Reason',
    signHere: 'Signature',
    printName: 'Printed name',
    statusExpired: 'EXPIRED',
    statusDeclined: 'DECLINED',
    note: 'Note',
    noItems: 'No items',
    thankYou: 'Thank you for choosing IAS Florida.',
  },
  es: {
    estimate: 'PRESUPUESTO',
    signedEstimate: 'PRESUPUESTO FIRMADO',
    invoice: 'FACTURA',
    date: 'Fecha',
    validUntil: 'Válido hasta',
    issued: 'Emitida',
    due: 'Vence',
    paidOn: 'Pagada el',
    customer: 'Cliente',
    serviceAddress: 'Dirección del servicio',
    job: 'Trabajo',
    estimateRef: 'Presupuesto',
    option: 'Opción',
    recommended: 'Recomendada',
    approved: 'APROBADA',
    description: 'Descripción',
    qty: 'Cant.',
    unitPrice: 'Precio unit.',
    amount: 'Importe',
    subtotal: 'Subtotal',
    fees: 'Cargos',
    discounts: 'Descuentos',
    tax: 'Impuesto de ventas',
    total: 'Total',
    paid: 'Pagado',
    balance: 'Saldo pendiente',
    pricingNotes: 'Notas de precio',
    terms: 'Términos',
    signature: 'Aprobación del cliente',
    signedBy: 'Firmado por',
    signedAt: 'Fecha de firma',
    signedVia: 'Firmado en',
    viaTechnician: 'el dispositivo del técnico',
    viaApp: 'la app de IAS Florida',
    sealed: 'Copia sellada (SHA-256)',
    sealedNote:
      'Esta es la copia sellada del presupuesto tal como se firmó. No se puede modificar.',
    page: 'Página',
    of: 'de',
    paidStamp: 'PAGADA',
    voidStamp: 'ANULADA',
    draftStamp: 'BORRADOR',
    voidReason: 'Motivo',
    signHere: 'Firma',
    printName: 'Nombre',
    statusExpired: 'VENCIDO',
    statusDeclined: 'RECHAZADO',
    note: 'Nota',
    noItems: 'Sin artículos',
    thankYou: 'Gracias por elegir IAS Florida.',
  },
} as const satisfies Record<Language, Record<string, string>>;

type Labels = (typeof LABELS)[Language];

/** On an estimate the work isn't done yet, so the waiver reads as a condition. */
const ESTIMATE_RULE_LABELS: Partial<Record<AppliedRuleCode, Record<Language, string>>> = {
  diagnostic_fee_waived_work_completed: {
    en: 'Diagnostic fee waived when you approve this work',
    es: 'Sin cargo de diagnóstico al aprobar este trabajo',
  },
};

// Characters Helvetica (WinAnsi) can draw beyond Latin-1.
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');

/** Replaces characters the built-in fonts can't draw, keeping accents and ñ. */
export function pdfSafeText(input: string): string {
  let out = '';
  for (const ch of input.normalize('NFC')) {
    const code = ch.codePointAt(0)!;
    if (ch === '\n') out += ch;
    else if (code === 0x202f || code === 0x2007 || code === 0x2009 || code === 0x00a0) out += ' ';
    else if (code === 0x2212) out += '-';
    else if (code === 0x2022) out += '•';
    else if (
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa1 && code <= 0xff) ||
      WIN_ANSI_EXTRA.has(ch)
    )
      out += ch;
    else if (code === 0x09) out += ' ';
    else if (code >= 0x20) out += '?';
  }
  return out;
}

function money(cents: number, lang: Language): string {
  return formatMoney(cents, lang);
}

function formatQuantity(q: number): string {
  return Number.isInteger(q) ? String(q) : q.toFixed(2).replace(/0$/, '');
}

function formatDate(d: Date, lang: Language, timeZone: string): string {
  return pdfSafeText(
    new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', {
      timeZone,
      dateStyle: 'long',
    }).format(d),
  );
}

function formatDateTime(d: Date, lang: Language, timeZone: string): string {
  return pdfSafeText(
    new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', {
      timeZone,
      dateStyle: 'long',
      timeStyle: 'short',
    }).format(d),
  );
}

function taxPercent(bps: number): string {
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(2).replace(/0$/, '')}%`;
}

function lineDescription(line: PdfLine, lang: Language): string {
  if (line.automatic) return AUTOMATIC_LINE_LABELS[line.kind]?.[lang] ?? line.description;
  return line.description;
}

function ruleText(rule: AppliedRule, lang: Language, context: 'estimate' | 'invoice'): string {
  const label =
    (context === 'estimate' ? ESTIMATE_RULE_LABELS[rule.code]?.[lang] : undefined) ??
    APPLIED_RULE_LABELS[rule.code][lang];
  return rule.amountCents !== undefined && rule.amountCents > 0
    ? `${label} (${money(rule.amountCents, lang)})`
    : label;
}

const BLACK = '#000000';
const RULE_GRAY = '#555555';
const SHADE = '#E6E6E6';
const PAGE_MARGIN = 50;
const FOOTER_SPACE = 36;
/** Height of the logo in the header, in points (the lockup is ≈ 3.44 × as wide). */
const LOGO_HEIGHT = 30;

/**
 * Draws the official IAS Florida logo (mark, bar, "IAS / FLORIDA LLC") in one
 * color with vector paths, `height` points tall, top-left corner at (x, y).
 * The geometry is generated from the brand module (scripts/brand-assets.mjs).
 */
export function drawLogo(doc: PDFKit.PDFDocument, x: number, y: number, height: number, color = BLACK): number {
  const g = LOGO_GEOMETRY;
  const scale = height / g.lockup.height;
  doc.save().translate(x, y).scale(scale);
  doc.path(g.mark.path).fill(color);
  doc.rect(g.bar.x, g.bar.y, g.bar.width, g.bar.height).fill(color);
  doc.path(g.ias.path).lineWidth(g.ias.strokeWidth).lineJoin('round').fillAndStroke(color, color);
  doc.path(g.florida.path).lineWidth(g.florida.strokeWidth).lineJoin('round').fillAndStroke(color, color);
  doc.restore();
  doc.fillColor(BLACK).strokeColor(BLACK).lineWidth(1);
  return g.lockup.width * scale;
}

/** Small layout helper around pdfkit that tracks the cursor and breaks pages. */
class Writer {
  readonly doc: PDFKit.PDFDocument;
  readonly lang: Language;
  readonly t: Labels;
  readonly left = PAGE_MARGIN;
  readonly width: number;
  private readonly chunks: Buffer[] = [];
  private readonly done: Promise<Buffer>;

  constructor(lang: Language, title: string) {
    this.lang = lang;
    this.t = LABELS[lang];
    this.doc = new PDFDocument({
      size: 'LETTER',
      margins: { top: PAGE_MARGIN, bottom: PAGE_MARGIN, left: PAGE_MARGIN, right: PAGE_MARGIN },
      bufferPages: true,
      info: { Title: pdfSafeText(title), Author: COMPANY.name, Creator: COMPANY.name },
      lang: lang === 'es' ? 'es-US' : 'en-US',
    });
    this.width = this.doc.page.width - PAGE_MARGIN * 2;
    this.done = new Promise<Buffer>((resolve, reject) => {
      this.doc.on('data', (chunk: Buffer) => this.chunks.push(chunk));
      this.doc.on('end', () => resolve(Buffer.concat(this.chunks)));
      this.doc.on('error', reject);
    });
    this.doc.fillColor(BLACK).strokeColor(BLACK).font('Helvetica');
  }

  get y(): number {
    return this.doc.y;
  }

  set y(value: number) {
    this.doc.y = value;
  }

  get bottom(): number {
    return this.doc.page.height - PAGE_MARGIN - FOOTER_SPACE;
  }

  /** Starts a new page when `height` doesn't fit. Returns true when it did. */
  ensure(height: number): boolean {
    if (this.y + height > this.bottom) {
      this.doc.addPage();
      this.y = PAGE_MARGIN;
      return true;
    }
    return false;
  }

  text(
    value: string,
    options: {
      size?: number;
      bold?: boolean;
      x?: number;
      width?: number;
      align?: 'left' | 'right' | 'center';
      gap?: number;
      mono?: boolean;
    } = {},
  ): void {
    const size = options.size ?? 9.5;
    const font = options.mono ? 'Courier' : options.bold ? 'Helvetica-Bold' : 'Helvetica';
    const width = options.width ?? this.width;
    const safe = pdfSafeText(value);
    this.doc.font(font).fontSize(size);
    const height = this.doc.heightOfString(safe, { width });
    this.ensure(height);
    this.doc.text(safe, options.x ?? this.left, this.y, { width, align: options.align ?? 'left' });
    if (options.gap) this.y += options.gap;
  }

  heightOf(value: string, width: number, size: number, bold = false): number {
    this.doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
    return this.doc.heightOfString(pdfSafeText(value), { width });
  }

  hr(gapBefore = 6, gapAfter = 8, weight = 0.75): void {
    this.y += gapBefore;
    this.ensure(2);
    this.doc
      .moveTo(this.left, this.y)
      .lineTo(this.left + this.width, this.y)
      .lineWidth(weight)
      .strokeColor(RULE_GRAY)
      .stroke()
      .strokeColor(BLACK);
    this.y += gapAfter;
  }

  /** Logo and company block on the left, document title and key facts on the right. */
  header(title: string, facts: [string, string][], stamp: string | null): void {
    const top = PAGE_MARGIN;
    const doc = this.doc;
    drawLogo(doc, this.left, top, LOGO_HEIGHT);
    doc.font('Helvetica').fontSize(9);
    doc.text(COMPANY.name, this.left, top + LOGO_HEIGHT + 9, { width: 260 });
    for (const line of COMPANY.addressLines) doc.text(line, { width: 260 });
    doc.text(`${COMPANY.phone} · ${COMPANY.email}`, { width: 260 });
    doc.text(COMPANY.web, { width: 260 });
    const leftBottom = doc.y;

    const rightX = this.left + 270;
    const rightWidth = this.width - 270;
    doc
      .font('Helvetica-Bold')
      .fontSize(18)
      .text(pdfSafeText(title), rightX, top, { width: rightWidth, align: 'right' });
    doc.font('Helvetica').fontSize(9);
    for (const [label, value] of facts) {
      doc.text(pdfSafeText(`${label}: ${value}`), rightX, doc.y, {
        width: rightWidth,
        align: 'right',
      });
    }
    if (stamp) {
      doc.moveDown(0.3);
      const stampText = pdfSafeText(stamp);
      doc.font('Helvetica-Bold').fontSize(12);
      const w = doc.widthOfString(stampText) + 14;
      const x = rightX + rightWidth - w;
      const y = doc.y;
      doc.rect(x, y, w, 20).lineWidth(1.5).stroke();
      doc.text(stampText, x, y + 5, { width: w, align: 'center' });
      doc.y = y + 24;
    }
    this.y = Math.max(leftBottom, doc.y);
    this.hr(8, 10, 1);
  }

  /** Customer and service address side by side. */
  parties(customer: PdfCustomer, serviceAddress: string[] | null, extra: [string, string][]): void {
    const colWidth = (this.width - 20) / 2;
    const startY = this.y;
    const doc = this.doc;
    doc
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .text(this.t.customer.toUpperCase(), this.left, startY, { width: colWidth });
    doc.font('Helvetica').fontSize(9.5);
    const customerLines = [
      customer.name,
      customer.companyName && customer.companyName !== customer.name ? customer.companyName : null,
      customer.phone ?? null,
      customer.email ?? null,
    ].filter((v): v is string => Boolean(v));
    for (const line of customerLines)
      doc.text(pdfSafeText(line), this.left, doc.y, { width: colWidth });
    const leftBottom = doc.y;

    const rightX = this.left + colWidth + 20;
    doc
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .text(this.t.serviceAddress.toUpperCase(), rightX, startY, { width: colWidth });
    doc.font('Helvetica').fontSize(9.5);
    for (const line of serviceAddress ?? ['-'])
      doc.text(pdfSafeText(line), rightX, doc.y, { width: colWidth });
    for (const [label, value] of extra)
      doc.text(pdfSafeText(`${label}: ${value}`), rightX, doc.y, { width: colWidth });
    this.y = Math.max(leftBottom, doc.y);
    this.hr(8, 10);
  }

  private columns() {
    const amountW = 82;
    const unitW = 82;
    const qtyW = 44;
    const descW = this.width - amountW - unitW - qtyW - 12;
    const descX = this.left + 6;
    const qtyX = descX + descW;
    const unitX = qtyX + qtyW;
    const amountX = unitX + unitW;
    return { descX, descW, qtyX, qtyW, unitX, unitW, amountX, amountW: amountW - 6 };
  }

  private tableHeader(): void {
    const c = this.columns();
    const h = 18;
    this.ensure(h + 16);
    const y = this.y;
    this.doc.rect(this.left, y, this.width, h).fillColor(SHADE).fill().fillColor(BLACK);
    this.doc.font('Helvetica-Bold').fontSize(8.5);
    this.doc.text(this.t.description, c.descX, y + 5, { width: c.descW });
    this.doc.text(this.t.qty, c.qtyX, y + 5, { width: c.qtyW, align: 'right' });
    this.doc.text(this.t.unitPrice, c.unitX, y + 5, { width: c.unitW, align: 'right' });
    this.doc.text(this.t.amount, c.amountX, y + 5, { width: c.amountW, align: 'right' });
    this.y = y + h + 4;
  }

  table(lines: PdfLine[]): void {
    const c = this.columns();
    this.tableHeader();
    if (lines.length === 0) {
      this.text(this.t.noItems, { x: c.descX, width: c.descW, size: 9 });
      this.y += 4;
    }
    for (const line of lines) {
      const description = pdfSafeText(lineDescription(line, this.lang));
      this.doc.font('Helvetica').fontSize(9.5);
      const h = this.doc.heightOfString(description, { width: c.descW - 6 });
      if (this.ensure(h + 6)) this.tableHeader();
      const y = this.y;
      this.doc.font(line.automatic ? 'Helvetica-Oblique' : 'Helvetica').fontSize(9.5);
      this.doc.text(description, c.descX, y, { width: c.descW - 6 });
      this.doc.font('Helvetica').fontSize(9.5);
      this.doc.text(formatQuantity(line.quantity), c.qtyX, y, { width: c.qtyW, align: 'right' });
      const unit = line.amountCents < 0 ? -line.unitPriceCents : line.unitPriceCents;
      this.doc.text(money(unit, this.lang), c.unitX, y, { width: c.unitW, align: 'right' });
      this.doc.text(money(line.amountCents, this.lang), c.amountX, y, {
        width: c.amountW,
        align: 'right',
      });
      this.y = y + h + 3;
      this.doc
        .moveTo(this.left, this.y)
        .lineTo(this.left + this.width, this.y)
        .lineWidth(0.25)
        .strokeColor('#AAAAAA')
        .stroke()
        .strokeColor(BLACK);
      this.y += 4;
    }
  }

  totals(rows: { label: string; cents: number; bold?: boolean; negative?: boolean }[]): void {
    const labelW = 150;
    const valueW = 90;
    const x = this.left + this.width - labelW - valueW;
    this.ensure(rows.length * 15 + 6);
    this.y += 2;
    for (const row of rows) {
      const y = this.y;
      const size = row.bold ? 11 : 9.5;
      this.doc.font(row.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
      this.doc.text(pdfSafeText(row.label), x, y, { width: labelW, align: 'right' });
      this.doc.text(money(row.negative ? -row.cents : row.cents, this.lang), x + labelW, y, {
        width: valueW - 6,
        align: 'right',
      });
      this.y = y + size + 5;
    }
  }

  bullets(title: string, items: string[]): void {
    if (items.length === 0) return;
    this.y += 4;
    this.text(title, { bold: true, size: 9 });
    this.y += 2;
    for (const item of items)
      this.text(`• ${item}`, { size: 8.5, x: this.left + 6, width: this.width - 6 });
  }

  /** Adds "Page X of Y" and the company line to every page. */
  footers(): void {
    const range = this.doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      this.doc.switchToPage(i);
      const bottomMargin = this.doc.page.margins.bottom;
      // Writing inside the bottom margin would otherwise start a new page.
      this.doc.page.margins.bottom = 0;
      const y = this.doc.page.height - PAGE_MARGIN + 6;
      this.doc
        .moveTo(this.left, y - 6)
        .lineTo(this.left + this.width, y - 6)
        .lineWidth(0.5)
        .strokeColor(RULE_GRAY)
        .stroke()
        .strokeColor(BLACK);
      this.doc.font('Helvetica').fontSize(8).fillColor(BLACK);
      this.doc.text(`${COMPANY.name} · ${COMPANY.phone} · ${COMPANY.web}`, this.left, y, {
        width: this.width / 2,
        lineBreak: false,
      });
      this.doc.text(
        `${this.t.page} ${i - range.start + 1} ${this.t.of} ${range.count}`,
        this.left + this.width / 2,
        y,
        {
          width: this.width / 2,
          align: 'right',
          lineBreak: false,
        },
      );
      this.doc.page.margins.bottom = bottomMargin;
    }
  }

  finish(): Promise<Buffer> {
    this.footers();
    this.doc.end();
    return this.done;
  }
}

function totalsRows(
  totals: PdfTotals,
  t: Labels,
): { label: string; cents: number; bold?: boolean; negative?: boolean }[] {
  const rows: { label: string; cents: number; bold?: boolean; negative?: boolean }[] = [
    { label: t.subtotal, cents: totals.itemsCents },
  ];
  if (totals.feesCents > 0) rows.push({ label: t.fees, cents: totals.feesCents });
  if (totals.discountCents > 0)
    rows.push({ label: t.discounts, cents: totals.discountCents, negative: true });
  rows.push({ label: `${t.tax} (${taxPercent(totals.taxRateBps)})`, cents: totals.taxCents });
  rows.push({ label: t.total, cents: totals.totalCents, bold: true });
  return rows;
}

function estimateStamp(data: EstimatePdfData, t: Labels): string | null {
  switch (data.status) {
    case 'approved':
      return t.approved;
    case 'void':
      return t.voidStamp;
    case 'expired':
      return t.statusExpired;
    case 'declined':
      return t.statusDeclined;
    case 'draft':
      return t.draftStamp;
    default:
      return null;
  }
}

export async function renderEstimatePdf(data: EstimatePdfData): Promise<Buffer> {
  const w = new Writer(data.language, `${data.number} ${data.title}`);
  const { t, lang } = w;
  const facts: [string, string][] = [
    ['#', data.number],
    [t.date, formatDate(data.date, lang, data.timezone)],
  ];
  if (data.validUntil) facts.push([t.validUntil, formatDate(data.validUntil, lang, data.timezone)]);
  w.header(data.signature ? t.signedEstimate : t.estimate, facts, estimateStamp(data, t));
  w.parties(data.customer, data.serviceAddress, data.jobNumber ? [[t.job, data.jobNumber]] : []);

  w.text(data.title, { bold: true, size: 13, gap: 4 });
  if (data.message) w.text(data.message, { size: 9.5, gap: 6 });

  data.options.forEach((option, index) => {
    w.y += 8;
    w.ensure(70);
    const marks = [
      option.recommended ? `(${t.recommended})` : '',
      option.approved ? `- ${t.approved}` : '',
    ]
      .filter(Boolean)
      .join(' ');
    w.text(`${t.option} ${index + 1}: ${option.name}${marks ? `  ${marks}` : ''}`, {
      bold: true,
      size: 11.5,
      gap: 2,
    });
    if (option.description) w.text(option.description, { size: 9, gap: 4 });
    w.y += 2;
    w.table(option.lines);
    w.totals(totalsRows(option.totals, t));
    w.bullets(
      t.pricingNotes,
      option.appliedRules.map((r) => ruleText(r, lang, 'estimate')),
    );
    if (option.approved) w.hr(6, 4);
  });

  if (data.terms.length) {
    w.hr(10, 8);
    w.text(t.terms, { bold: true, size: 9, gap: 2 });
    for (const paragraph of data.terms) w.text(paragraph, { size: 8, gap: 3 });
  }

  w.hr(10, 8);
  w.ensure(110);
  w.text(t.signature, { bold: true, size: 10, gap: 4 });
  if (data.signature) {
    const sig = data.signature;
    if (sig.png) {
      try {
        w.ensure(70);
        const y = w.y;
        w.doc.image(sig.png, w.left, y, { fit: [220, 64] });
        w.y = y + 68;
      } catch {
        // A signature image that pdfkit can't decode never blocks the document; the hash still proves it.
        w.y += 4;
      }
    }
    w.doc
      .moveTo(w.left, w.y)
      .lineTo(w.left + 240, w.y)
      .lineWidth(0.75)
      .stroke();
    w.y += 4;
    w.text(`${t.signedBy}: ${sig.signerName}`, { size: 9.5 });
    w.text(`${t.signedAt}: ${formatDateTime(sig.signedAt, lang, data.timezone)}`, { size: 9.5 });
    w.text(`${t.signedVia}: ${sig.signedVia === 'client_app' ? t.viaApp : t.viaTechnician}`, {
      size: 9.5,
      gap: 6,
    });
    w.text(`${t.sealed}:`, { size: 8, bold: true });
    w.text(sig.snapshotSha256, { size: 7.5, mono: true, gap: 2 });
    w.text(t.sealedNote, { size: 8 });
  } else {
    w.y += 28;
    const y = w.y;
    w.doc
      .moveTo(w.left, y)
      .lineTo(w.left + 230, y)
      .lineWidth(0.75)
      .stroke();
    w.doc
      .moveTo(w.left + 260, y)
      .lineTo(w.left + w.width, y)
      .lineWidth(0.75)
      .stroke();
    w.doc.font('Helvetica').fontSize(8.5);
    w.doc.text(t.signHere, w.left, y + 3, { width: 230 });
    w.doc.text(`${t.printName} / ${t.date}`, w.left + 260, y + 3, { width: w.width - 260 });
    w.y = y + 16;
  }

  return w.finish();
}

export async function renderInvoicePdf(data: InvoicePdfData): Promise<Buffer> {
  const w = new Writer(data.language, data.number);
  const { t, lang } = w;
  const facts: [string, string][] = [['#', data.number]];
  if (data.issuedAt) facts.push([t.issued, formatDate(data.issuedAt, lang, data.timezone)]);
  if (data.dueAt) facts.push([t.due, formatDate(data.dueAt, lang, data.timezone)]);
  if (data.paidAt && data.status === 'paid')
    facts.push([t.paidOn, formatDate(data.paidAt, lang, data.timezone)]);
  const stamp =
    data.status === 'paid'
      ? t.paidStamp
      : data.status === 'void'
        ? t.voidStamp
        : data.status === 'draft'
          ? t.draftStamp
          : null;
  w.header(t.invoice, facts, stamp);

  const extra: [string, string][] = [];
  if (data.jobNumber) extra.push([t.job, data.jobNumber]);
  if (data.estimateNumber) extra.push([t.estimateRef, data.estimateNumber]);
  w.parties(data.customer, data.serviceAddress, extra);

  if (data.status === 'void' && data.voidReason)
    w.text(`${t.voidStamp} - ${t.voidReason}: ${data.voidReason}`, { bold: true, gap: 6 });

  w.table(data.lines);
  const rows = totalsRows(data.totals, t);
  if (data.totals.amountPaidCents > 0)
    rows.push({ label: t.paid, cents: data.totals.amountPaidCents, negative: true });
  if (data.status !== 'void')
    rows.push({ label: t.balance, cents: Math.max(0, data.totals.balanceCents), bold: true });
  w.totals(rows);
  w.bullets(
    t.pricingNotes,
    data.appliedRules.map((r) => ruleText(r, lang, 'invoice')),
  );
  if (data.note) {
    w.y += 6;
    w.text(`${t.note}: ${data.note}`, { size: 9 });
  }
  w.hr(12, 8);
  w.text(t.thankYou, { size: 9 });
  return w.finish();
}

/** Sends a generated PDF (private: never cached by browsers or proxies). */
export function sendPdf(reply: FastifyReply, pdf: Buffer, filename: string): FastifyReply {
  return reply
    .header('content-type', 'application/pdf')
    .header(
      'content-disposition',
      `inline; filename="${filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
    )
    .header('cache-control', 'private, no-store')
    .send(pdf);
}
