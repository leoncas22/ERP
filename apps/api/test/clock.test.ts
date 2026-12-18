import { describe, expect, it } from 'vitest';
import {
  ClockError,
  CompanyClock,
  DEFAULT_COMPANY_TIMEZONE,
  fixedClock,
  parseLocalDate,
  SUPPORTED_TIMEZONES,
} from '../src/kernel/clock.js';

/** Company-timezone business dates (ADR-011, FR-L10N-02, CV-05, A-23). */
describe('company clock', () => {
  // 2026-12-31 17:30 UTC = 2027-01-01 00:30 WIB / 01:30 WITA / 02:30 WIT
  const NEW_YEAR_EVE_UTC = '2026-12-31T17:30:00Z';

  it('defaults to Asia/Jakarta and supports exactly WIB, WITA and WIT', () => {
    expect(DEFAULT_COMPANY_TIMEZONE).toBe('Asia/Jakarta');
    expect([...SUPPORTED_TIMEZONES]).toEqual(['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura']);
  });

  it('today is the company date, not the UTC or server date', () => {
    const clock = fixedClock(NEW_YEAR_EVE_UTC);
    expect(new CompanyClock(clock, 'Asia/Jakarta').today()).toBe('2027-01-01');
    expect(new CompanyClock(clock, 'Asia/Makassar').today()).toBe('2027-01-01');
    expect(new CompanyClock(clock, 'Asia/Jayapura').today()).toBe('2027-01-01');
    expect(new Date(NEW_YEAR_EVE_UTC).toISOString().slice(0, 10)).toBe('2026-12-31');
  });

  it('the date boundary differs by zone: 16:30 UTC is still 2026-12-31 in Jakarta only', () => {
    const clock = fixedClock('2026-12-31T16:30:00Z');
    expect(new CompanyClock(clock, 'Asia/Jakarta').today()).toBe('2026-12-31'); // 23:30 WIB
    expect(new CompanyClock(clock, 'Asia/Makassar').today()).toBe('2027-01-01'); // 00:30 WITA
    expect(new CompanyClock(clock, 'Asia/Jayapura').today()).toBe('2027-01-01'); // 01:30 WIT
  });

  it('day bounds are [00:00, next 00:00) in the company zone, expressed in UTC', () => {
    const c = new CompanyClock(fixedClock(NEW_YEAR_EVE_UTC), 'Asia/Jakarta');
    const b = c.dayBounds('2027-01-01');
    expect(b.start.toISOString()).toBe('2026-12-31T17:00:00.000Z');
    expect(b.end.toISOString()).toBe('2027-01-01T17:00:00.000Z');
    const w = new CompanyClock(fixedClock(NEW_YEAR_EVE_UTC), 'Asia/Jayapura').dayBounds(
      '2027-01-01',
    );
    expect(w.start.toISOString()).toBe('2026-12-31T15:00:00.000Z');
  });

  it('an instant maps to the business date of the company zone', () => {
    const c = new CompanyClock(fixedClock(NEW_YEAR_EVE_UTC), 'Asia/Makassar');
    expect(c.localDateOf(new Date('2027-01-01T15:59:59Z'))).toBe('2027-01-01');
    expect(c.localDateOf(new Date('2027-01-01T16:00:00Z'))).toBe('2027-01-02');
    expect(c.toCompanyIso(new Date('2027-01-01T16:00:00Z'))).toBe('2027-01-02T00:00:00+08:00');
  });

  it('future-dated check (CV-05) uses company today', () => {
    const c = new CompanyClock(fixedClock('2026-12-31T16:30:00Z'), 'Asia/Jakarta');
    expect(c.isFutureDate('2026-12-31')).toBe(false);
    expect(c.isFutureDate('2027-01-01')).toBe(true);
    const east = new CompanyClock(fixedClock('2026-12-31T16:30:00Z'), 'Asia/Jayapura');
    expect(east.isFutureDate('2027-01-01')).toBe(false);
  });

  it('handles leap days and month ends', () => {
    const c = new CompanyClock(fixedClock('2028-02-28T17:00:00Z'), 'Asia/Jakarta');
    expect(c.today()).toBe('2028-02-29');
    expect(parseLocalDate('2028-02-29')).toBe('2028-02-29');
    expect(() => parseLocalDate('2027-02-29')).toThrow(ClockError);
  });

  it('rejects unsupported or invalid timezones and malformed dates', () => {
    const clock = fixedClock(NEW_YEAR_EVE_UTC);
    expect(() => new CompanyClock(clock, 'Asia/Singapore')).toThrow(/UNSUPPORTED_TIMEZONE/);
    expect(() => new CompanyClock(clock, 'Mars/Base')).toThrow(/UNSUPPORTED_TIMEZONE/);
    expect(() => new CompanyClock(clock, 'UTC')).toThrow(/UNSUPPORTED_TIMEZONE/);
    for (const bad of ['2026-02-30', '2026-2-3', '2026-12-31T00:00', '', '31/12/2026']) {
      expect(() => parseLocalDate(bad), bad).toThrow(/INVALID_DATE/);
    }
    expect(() => fixedClock('not a date')).toThrow(/INVALID_INSTANT/);
  });

  it('does not depend on the host timezone', () => {
    const before = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      const c = new CompanyClock(fixedClock(NEW_YEAR_EVE_UTC), 'Asia/Jakarta');
      expect(c.today()).toBe('2027-01-01');
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });
});
