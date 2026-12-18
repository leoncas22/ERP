/**
 * Formatting by the active COMPANY locale, independent of the UI language (FR-L10N-02/03/05).
 * Until companies exist (organization management), the default company context applies:
 * Indonesian locale, Asia/Jakarta, IDR. No format strings are hard-coded: Intl does the work.
 */

export interface CompanyFormatContext {
  locale: string;
  timeZone: string;
  currency: string;
}

export const DEFAULT_COMPANY_CONTEXT: CompanyFormatContext = Object.freeze({
  locale: 'id-ID',
  timeZone: 'Asia/Jakarta',
  currency: 'IDR',
});

export function formatDateTime(instant: Date, ctx: CompanyFormatContext): string {
  return new Intl.DateTimeFormat(ctx.locale, {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone: ctx.timeZone,
  }).format(instant);
}

export function formatTime(instant: Date, ctx: CompanyFormatContext): string {
  return new Intl.DateTimeFormat(ctx.locale, {
    timeStyle: 'medium',
    timeZone: ctx.timeZone,
  }).format(instant);
}

export function formatNumber(value: number, ctx: CompanyFormatContext, fractionDigits = 0): string {
  return new Intl.NumberFormat(ctx.locale, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value);
}

/**
 * Display decimals per currency, set explicitly so output does not depend on the ICU/CLDR
 * version of the browser or Node runtime. IDR is shown without decimals (R-10, UX-TYP-03,
 * UX-L10N-03); other currencies fall back to the ISO 4217 minor unit Intl reports.
 */
export const CURRENCY_DISPLAY_DECIMALS: Readonly<Record<string, number>> = Object.freeze({
  IDR: 0,
});

export function formatMoney(value: number, ctx: CompanyFormatContext): string {
  const digits = CURRENCY_DISPLAY_DECIMALS[ctx.currency];
  return new Intl.NumberFormat(ctx.locale, {
    style: 'currency',
    currency: ctx.currency,
    ...(digits === undefined
      ? {}
      : { minimumFractionDigits: digits, maximumFractionDigits: digits }),
  }).format(value);
}
