import { describe, expect, it } from 'vitest';
import {
  calculateDiscountAndTotal,
  calculateRentalDurationDays,
  compareRentalsByClosestReturnDate,
  formatLateDuration,
  getDailyRate,
  getLateDurationMs,
  getPlannedReturnDate,
  isValidHalfDayDuration,
  normalizeHalfDayDuration,
  resolveRentalDayPolicy,
  toDate,
} from './rentalTime.js';

describe('rental time calculations', () => {
  it('returns null for invalid dates', () => {
    expect(toDate('not-a-date')).toBeNull();
    expect(toDate(new Date('invalid'))).toBeNull();
  });

  it('clamps the daily cutoff configuration', () => {
    expect(resolveRentalDayPolicy({
      rentalDayCountMode: 'daily_cutoff',
      rentalCutoffHour: 99,
      rentalCutoffMinute: -3,
    })).toEqual({ mode: 'DAILY_CUTOFF', cutoffHour: 23, cutoffMinute: 0 });
  });

  it('rounds rolling rental durations up to full days', () => {
    expect(calculateRentalDurationDays('2026-07-01T10:00:00', '2026-07-02T10:00:00')).toBe(1);
    expect(calculateRentalDurationDays('2026-07-01T10:00:00', '2026-07-02T11:00:00')).toBe(2);
    expect(calculateRentalDurationDays('2026-07-02', '2026-07-01')).toBe(0);
  });

  it('uses the configured daily cutoff boundary', () => {
    const policy = { rentalDayCountMode: 'DAILY_CUTOFF', rentalCutoffHour: 8, rentalCutoffMinute: 0 };
    expect(calculateRentalDurationDays('2026-07-01T09:00:00', '2026-07-02T07:00:00', policy)).toBe(1);
    expect(calculateRentalDurationDays('2026-07-01T09:00:00', '2026-07-02T09:00:00', policy)).toBe(2);
  });

  it('prefers explicit planned return dates', () => {
    const explicit = getPlannedReturnDate({
      date: '2026-07-01T10:00:00Z',
      duration: 5,
      plannedReturnDate: '2026-07-03T12:00:00Z',
    });
    expect(explicit.toISOString()).toBe('2026-07-03T12:00:00.000Z');
    expect(getPlannedReturnDate({ date: 'bad', duration: 2 })).toBeNull();
  });

  it('sorts rentals by the closest return timeline', () => {
    const now = new Date('2026-07-10T00:00:00Z');
    const rentals = [
      { id: 'far', plannedReturnDate: '2026-07-20T00:00:00Z' },
      { id: 'close', plannedReturnDate: '2026-07-11T00:00:00Z' },
    ];
    expect(rentals.sort((a, b) => compareRentalsByClosestReturnDate(a, b, now))[0].id).toBe('close');
  });

  it('calculates lateness and readable duration', () => {
    const rental = { plannedReturnDate: '2026-07-08T22:30:00Z' };
    const lateMs = getLateDurationMs(rental, new Date('2026-07-10T00:00:00Z'));
    expect(lateMs).toBe(25.5 * 60 * 60 * 1000);
    expect(formatLateDuration(lateMs)).toBe('1 hari 1 jam 30 menit');
    expect(formatLateDuration(-1)).toBe('0 menit');
  });

  it('derives a safe daily rate', () => {
    expect(getDailyRate({ duration: 3, total: 100_000 })).toBe(33_333);
    expect(getDailyRate({ duration: 0.5, total: 50_000 })).toBe(100_000);
    expect(getDailyRate({ duration: 1.5, total: 150_000 })).toBe(100_000);
    expect(getDailyRate({ duration: 0, total: 100_000 })).toBe(0);
  });

  it('supports half-day decimal durations when deriving planned return date', () => {
    const halfDay = getPlannedReturnDate({
      date: '2026-07-01T10:00:00Z',
      duration: 0.5,
    });
    const oneAndHalfDays = getPlannedReturnDate({
      date: '2026-07-01T10:00:00Z',
      duration: 1.5,
    });

    expect(halfDay.toISOString()).toBe('2026-07-01T22:00:00.000Z');
    expect(oneAndHalfDays.toISOString()).toBe('2026-07-02T22:00:00.000Z');
    expect(getPlannedReturnDate({ date: '2026-07-01T10:00:00Z', duration: 0 })).toBeNull();
  });

  it('normalizes and validates half-day durations', () => {
    expect(normalizeHalfDayDuration(1.5)).toBe(1.5);
    expect(normalizeHalfDayDuration('0.5')).toBe(0.5);
    expect(normalizeHalfDayDuration(0.2)).toBe(0.5);
    expect(normalizeHalfDayDuration(1.26)).toBe(1.5);
    expect(normalizeHalfDayDuration('', 2)).toBe(2);
    expect(normalizeHalfDayDuration(null, 1)).toBe(1);
    expect(normalizeHalfDayDuration(-1, 1)).toBe(1);

    expect(isValidHalfDayDuration(0.5)).toBe(true);
    expect(isValidHalfDayDuration('1.5')).toBe(true);
    expect(isValidHalfDayDuration(0)).toBe(false);
    expect(isValidHalfDayDuration(0.3)).toBe(false);
    expect(isValidHalfDayDuration('')).toBe(false);
  });

  it('calculates subtotal, discount, and total for nominal and percent modes', () => {
    const items = [
      { price: 55_000, qty: 1 },
      { price: 20_000, qty: 2 },
    ];

    expect(calculateDiscountAndTotal({
      items,
      duration: 1.5,
      discountType: 'NOMINAL',
      discountValue: 12_500,
    })).toEqual({
      subtotal: 142_500,
      discountType: 'NOMINAL',
      discountValue: 12_500,
      discountAmount: 12_500,
      total: 130_000,
      exceedsSubtotal: false,
      exceedsPercent: false,
    });

    expect(calculateDiscountAndTotal({
      items: [{ price: 50_000, qty: 1 }],
      duration: 1,
      discountType: 'NOMINAL',
      discountValue: 60_000,
    })).toEqual({
      subtotal: 50_000,
      discountType: 'NOMINAL',
      discountValue: 60_000,
      discountAmount: 60_000,
      total: 0,
      exceedsSubtotal: true,
      exceedsPercent: false,
    });

    expect(calculateDiscountAndTotal({
      items: [{ price: 55_000, qty: 2 }],
      duration: 1,
      discountType: 'PERCENT',
      discountValue: 15,
    })).toEqual({
      subtotal: 110_000,
      discountType: 'PERCENT',
      discountValue: 15,
      discountAmount: 16_500,
      total: 93_500,
      exceedsSubtotal: false,
      exceedsPercent: false,
    });

    expect(calculateDiscountAndTotal({
      items: [{ price: 50_000, qty: 1 }],
      duration: 1,
      discountType: 'PERCENT',
      discountValue: 120,
    })).toEqual({
      subtotal: 50_000,
      discountType: 'PERCENT',
      discountValue: 100,
      discountAmount: 50_000,
      total: 0,
      exceedsSubtotal: false,
      exceedsPercent: true,
    });
  });
});
