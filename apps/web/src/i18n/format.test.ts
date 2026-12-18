import { describe, expect, it } from 'vitest';
import {
  type CompanyFormatContext,
  DEFAULT_COMPANY_CONTEXT,
  formatDateTime,
  formatMoney,
  formatNumber,
  formatTime,
} from './format';

/** FR-L10N-02/03: company locale and timezone decide formats, not the UI language or the host. */
describe('company formatting', () => {
  const instant = new Date('2026-12-31T17:30:05Z'); // 2027-01-01 00:30:05 WIB

  it('defaults to id-ID, Asia/Jakarta, IDR', () => {
    expect(DEFAULT_COMPANY_CONTEXT).toEqual({
      locale: 'id-ID',
      timeZone: 'Asia/Jakarta',
      currency: 'IDR',
    });
  });

  it('formats date and time in the company timezone', () => {
    const s = formatDateTime(instant, DEFAULT_COMPANY_CONTEXT);
    expect(s).toMatch(/2027/);
    expect(s).toMatch(/00[.:]30[.:]05/);
    expect(formatTime(instant, DEFAULT_COMPANY_CONTEXT)).toMatch(/^00[.:]30[.:]05$/);
    const papua: CompanyFormatContext = { ...DEFAULT_COMPANY_CONTEXT, timeZone: 'Asia/Jayapura' };
    expect(formatTime(instant, papua)).toMatch(/^02[.:]30[.:]05$/);
  });

  it('uses Indonesian separators for numbers and money', () => {
    expect(formatNumber(1234567.891, DEFAULT_COMPANY_CONTEXT, 2)).toBe('1.234.567,89');
    // IDR is displayed with 0 decimals (R-10, UX-TYP-03), whatever the runtime's ICU data says.
    const money = (v: number) => formatMoney(v, DEFAULT_COMPANY_CONTEXT).replace(/\s/g, ' ');
    expect(money(1500000)).toBe('Rp 1.500.000');
    expect(money(1234567.5)).toBe('Rp 1.234.568');
    expect(money(-2500)).toMatch(/^[-\u2212]Rp 2\.500$/);
  });

  it('follows another company locale when configured', () => {
    const en: CompanyFormatContext = { locale: 'en-US', timeZone: 'Asia/Jakarta', currency: 'IDR' };
    expect(formatNumber(1234567.891, en, 2)).toBe('1,234,567.89');
  });
});
