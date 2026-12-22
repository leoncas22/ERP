import type { CompanyLocale, SupportedTimezone } from '../db/schema.js';

/**
 * Company settings vocabulary (FR-ORG-03, FR-L10N-02/04, SD-04).
 */

/** D-04: Asia/Jakarta default; Asia/Makassar and Asia/Jayapura also supported. */
export const SUPPORTED_TIMEZONES: readonly SupportedTimezone[] = [
  'Asia/Jakarta',
  'Asia/Makassar',
  'Asia/Jayapura',
];

/** Company formatting locales. `id-ID` is the default (L10N-02). */
export const COMPANY_LOCALES: readonly CompanyLocale[] = ['id-ID', 'en-US'];

/** ISO 4217 codes known to the runtime (FR-ORG-03 "currency ISO code"). */
export function isSupportedCurrency(code: string): boolean {
  return /^[A-Z]{3}$/.test(code) && Intl.supportedValuesOf('currency').includes(code);
}

/**
 * Document types and their default prefixes (SD-04). The defaults are working values, not
 * statutory requirements (03 S-03-7).
 */
export const DOCUMENT_TYPES = [
  ['PURCHASE_REQUEST', 'PR'],
  ['PURCHASE_ORDER', 'PO'],
  ['GOODS_RECEIPT', 'GR'],
  ['SUPPLIER_INVOICE', 'SI-AP'],
  ['SUPPLIER_PAYMENT', 'PAY-AP'],
  ['SALES_ORDER', 'SO'],
  ['PICK_LIST', 'PK'],
  ['SHIPMENT', 'SHP'],
  ['SALES_INVOICE', 'INV'],
  ['CUSTOMER_PAYMENT', 'PAY-AR'],
  ['CREDIT_NOTE', 'CN'],
  ['DEBIT_NOTE', 'DN'],
  ['REFUND', 'RF'],
  ['TRANSFER', 'TR'],
  ['STOCK_ISSUE', 'IS'],
  ['STOCK_ADJUSTMENT', 'ADJ'],
  ['STOCK_OPNAME', 'OPN'],
  ['BIN_MOVE', 'BM'],
  ['SALES_RETURN', 'RTS'],
  ['PURCHASE_RETURN', 'RTP'],
  ['OPENING_STOCK', 'OS'],
  ['WRITE_OFF', 'WO'],
] as const;

export type DocumentType = (typeof DOCUMENT_TYPES)[number][0];
export const DOCUMENT_TYPE_CODES: readonly DocumentType[] = DOCUMENT_TYPES.map(([t]) => t);
export const PREFIX_FORMAT = /^[A-Z][A-Z0-9-]{0,9}$/;

/**
 * FR-L10N-04: the calendar date "today" in a timezone. Business-date logic (period lock,
 * aging, report periods) uses the company timezone, never a branch override (b-5).
 */
export function dateIn(timeZone: SupportedTimezone, at: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** The timezone a branch displays local time in: its override, else the company's. */
export function effectiveTimezone(
  companyTz: SupportedTimezone,
  override: SupportedTimezone | null,
): SupportedTimezone {
  return override ?? companyTz;
}
