import { DateTime } from 'luxon';

/**
 * Time handling (ADR-011, FR-L10N-02, A-23).
 *   - Instants are stored and exchanged in UTC.
 *   - Business dates (document date, "today", period boundaries) are calendar dates in the
 *     COMPANY timezone. Branch timezones are display-only and never decide a business date.
 *   - The current instant always comes from an injected Clock, never from `new Date()` in
 *     domain code, so tests can pin time.
 */

/** Indonesian zones supported for companies (FR-L10N-02): WIB, WITA, WIT. */
export const SUPPORTED_TIMEZONES = ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'] as const;
export type CompanyTimezone = (typeof SUPPORTED_TIMEZONES)[number];
export const DEFAULT_COMPANY_TIMEZONE: CompanyTimezone = 'Asia/Jakarta';

/** A calendar date `YYYY-MM-DD` with no time and no zone. */
export type LocalDate = string;

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** A clock pinned to one instant (tests, replays). */
export function fixedClock(instant: Date | string): Clock {
  const at = new Date(instant);
  if (Number.isNaN(at.getTime())) throw new ClockError('INVALID_INSTANT', String(instant));
  return { now: () => new Date(at) };
}

export class ClockError extends Error {
  constructor(
    readonly code: 'UNSUPPORTED_TIMEZONE' | 'INVALID_DATE' | 'INVALID_INSTANT',
    readonly value: string,
  ) {
    super(`${code}: ${value}`);
    this.name = 'ClockError';
  }
}

export function isSupportedTimezone(value: string): value is CompanyTimezone {
  return (SUPPORTED_TIMEZONES as readonly string[]).includes(value);
}

export function assertSupportedTimezone(value: string): CompanyTimezone {
  if (!isSupportedTimezone(value)) throw new ClockError('UNSUPPORTED_TIMEZONE', value);
  return value;
}

/** Parses a strict `YYYY-MM-DD` calendar date (rejects 2026-02-30, 2026-2-3, times). */
export function parseLocalDate(value: string): LocalDate {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ClockError('INVALID_DATE', value);
  const d = DateTime.fromISO(value, { zone: 'UTC' });
  if (!d.isValid || d.toISODate() !== value) throw new ClockError('INVALID_DATE', value);
  return value;
}

export interface DayBounds {
  /** First instant of the day (inclusive), UTC. */
  start: Date;
  /** First instant of the next day (exclusive), UTC. */
  end: Date;
}

/** Business-date arithmetic for one company. */
export class CompanyClock {
  readonly timezone: CompanyTimezone;

  constructor(
    private readonly clock: Clock,
    timezone: string,
  ) {
    this.timezone = assertSupportedTimezone(timezone);
  }

  /** The current instant (UTC). */
  now(): Date {
    return this.clock.now();
  }

  /** Today's business date in the company timezone. */
  today(): LocalDate {
    return this.localDateOf(this.clock.now());
  }

  /** The company business date on which a UTC instant falls. */
  localDateOf(instant: Date): LocalDate {
    const d = DateTime.fromJSDate(instant, { zone: this.timezone });
    if (!d.isValid) throw new ClockError('INVALID_INSTANT', String(instant));
    return d.toISODate();
  }

  /** The UTC interval [start, end) covering a company business date. */
  dayBounds(date: LocalDate): DayBounds {
    const start = DateTime.fromISO(parseLocalDate(date), { zone: this.timezone }).startOf('day');
    return { start: start.toUTC().toJSDate(), end: start.plus({ days: 1 }).toUTC().toJSDate() };
  }

  /** CV-05 / BR-INV-11: a business date later than company today. */
  isFutureDate(date: LocalDate): boolean {
    return parseLocalDate(date) > this.today();
  }

  /** Company date and wall-clock time of an instant, ISO 8601 with offset (for display/export). */
  toCompanyIso(instant: Date): string {
    return DateTime.fromJSDate(instant, { zone: this.timezone }).toISO({
      suppressMilliseconds: true,
    }) as string;
  }
}
