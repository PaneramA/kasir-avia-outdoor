import { describe, expect, it } from 'vitest';
import {
  calculateBillableLateDays,
  calculateRentalDurationFromRange,
  calculateRentalPricing,
  deriveRentalAccounting,
  normalizeHalfDayDuration,
  resolveRentalDayPolicy,
} from './rentalAccounting.js';

describe('deriveRentalAccounting', () => {
  it('derives unpaid, partial, and paid states from immutable rows', () => {
    expect(deriveRentalAccounting({ baseTotal: 100_000, charges: [], payments: [] }))
      .toMatchObject({
        invoiceTotal: 100_000,
        paidAmount: 0,
        remainingAmount: 100_000,
        paymentStatus: 'BELUM_BAYAR',
        latestPaymentMethod: 'TUNAI',
      });

    expect(deriveRentalAccounting({
      baseTotal: 100_000,
      charges: [{ amount: 20_000 }],
      payments: [{ amount: 50_000, method: 'QRIS', paidAt: new Date('2026-09-02') }],
    })).toMatchObject({
      invoiceTotal: 120_000,
      paidAmount: 50_000,
      remainingAmount: 70_000,
      paymentStatus: 'SEBAGIAN',
      latestPaymentMethod: 'QRIS',
    });

    expect(deriveRentalAccounting({
      baseTotal: 100_000,
      charges: [],
      payments: [{ amount: 100_000, method: 'BANK', paidAt: new Date('2026-09-02') }],
    })).toMatchObject({
      remainingAmount: 0,
      paymentStatus: 'LUNAS',
      latestPaymentMethod: 'BANK',
    });
  });

  it('normalizes integer totals and uses the latest payment method by paid date', () => {
    expect(deriveRentalAccounting({
      baseTotal: 100_000.9,
      charges: [
        { amount: 20_000.9 },
        { amount: -10_000 },
        { amount: '15_000' },
      ],
      payments: [
        { amount: 25_000.9, method: 'TUNAI', paidAt: new Date('2026-09-01T03:00:00.000Z') },
        { amount: 50_000.1, method: 'QRIS', paidAt: new Date('2026-09-02T03:00:00.000Z') },
        { amount: 55_000.8, method: 'BANK', paidAt: new Date('2026-09-03T03:00:00.000Z') },
        { amount: -20_000, method: 'TUNAI', paidAt: new Date('2026-09-01T01:00:00.000Z') },
      ],
    })).toMatchObject({
      invoiceTotal: 120_000,
      paidAmount: 130_000,
      remainingAmount: 0,
      paymentStatus: 'LUNAS',
      latestPaymentMethod: 'BANK',
    });
  });
});

describe('resolveRentalDayPolicy', () => {
  it('normalizes stored settings and resolved policy input', () => {
    expect(resolveRentalDayPolicy({
      rentalDayCountMode: ' daily_cutoff ',
      rentalCutoffHour: 25.9,
      rentalCutoffMinute: -4,
    })).toEqual({
      mode: 'DAILY_CUTOFF',
      cutoffHour: 23,
      cutoffMinute: 0,
    });

    expect(resolveRentalDayPolicy({
      rentalDayCountMode: 'weekly',
      rentalCutoffHour: 'bad',
      rentalCutoffMinute: Number.NaN,
    })).toEqual({
      mode: 'ROLLING_24H',
      cutoffHour: 8,
      cutoffMinute: 0,
    });

    expect(resolveRentalDayPolicy({
      mode: 'DAILY_CUTOFF',
      cutoffHour: 7.9,
      cutoffMinute: 15.9,
    })).toEqual({
      mode: 'DAILY_CUTOFF',
      cutoffHour: 7,
      cutoffMinute: 15,
    });
  });
});

describe('calculateRentalDurationFromRange', () => {
  it('calculates rolling and daily-cutoff rental days', () => {
    expect(calculateRentalDurationFromRange(
      new Date('2026-09-01T01:00:00.000Z'),
      new Date('2026-09-02T01:00:00.000Z'),
      { mode: 'ROLLING_24H', cutoffHour: 8, cutoffMinute: 0 },
    )).toBe(1);

    expect(calculateRentalDurationFromRange(
      new Date('2026-09-01T01:00:00.000Z'),
      new Date('2026-09-02T01:00:00.001Z'),
      { mode: 'ROLLING_24H', cutoffHour: 8, cutoffMinute: 0 },
    )).toBe(2);

    expect(calculateRentalDurationFromRange(
      new Date('2026-09-01T09:00:00.000+07:00'),
      new Date('2026-09-02T07:59:59.999+07:00'),
      { mode: 'DAILY_CUTOFF', cutoffHour: 8, cutoffMinute: 0 },
    )).toBe(1);

    expect(calculateRentalDurationFromRange(
      new Date('2026-09-01T09:00:00.000+07:00'),
      new Date('2026-09-02T08:00:00.000+07:00'),
      { mode: 'DAILY_CUTOFF', cutoffHour: 8, cutoffMinute: 0 },
    )).toBe(2);
  });

  it('rejects invalid or reversed rental ranges', () => {
    expect(() => calculateRentalDurationFromRange(
      new Date('invalid'),
      new Date('2026-09-02T01:00:00.000Z'),
      { mode: 'ROLLING_24H', cutoffHour: 8, cutoffMinute: 0 },
    )).toThrow('rentalStartAt is invalid');

    expect(() => calculateRentalDurationFromRange(
      new Date('2026-09-01T01:00:00.000Z'),
      new Date('invalid'),
      { mode: 'ROLLING_24H', cutoffHour: 8, cutoffMinute: 0 },
    )).toThrow('rentalEndAt is invalid');

    expect(() => calculateRentalDurationFromRange(
      new Date('2026-09-02T01:00:00.000Z'),
      new Date('2026-09-01T01:00:00.000Z'),
      { mode: 'ROLLING_24H', cutoffHour: 8, cutoffMinute: 0 },
    )).toThrow('rentalEndAt must be after rentalStartAt');
  });
});

describe('calculateBillableLateDays', () => {
  it('charges two rolling days after more than 24 hours late', () => {
    expect(calculateBillableLateDays(
      new Date('2026-09-01T01:00:00.000Z'),
      new Date('2026-09-02T02:00:00.000Z'),
      { mode: 'ROLLING_24H', cutoffHour: 8, cutoffMinute: 0 },
    )).toBe(2);
  });

  it('does not charge when return is on time or dates are invalid', () => {
    expect(calculateBillableLateDays(
      new Date('2026-09-01T01:00:00.000Z'),
      new Date('2026-09-01T01:00:00.000Z'),
      { mode: 'ROLLING_24H', cutoffHour: 8, cutoffMinute: 0 },
    )).toBe(0);

    expect(calculateBillableLateDays(
      new Date('invalid'),
      new Date('2026-09-02T02:00:00.000Z'),
      { mode: 'ROLLING_24H', cutoffHour: 8, cutoffMinute: 0 },
    )).toBe(0);

    expect(calculateBillableLateDays(
      new Date('2026-09-01T01:00:00.000Z'),
      new Date('invalid'),
      { mode: 'ROLLING_24H', cutoffHour: 8, cutoffMinute: 0 },
    )).toBe(0);
  });
});

describe('timezone-aware DAILY_CUTOFF boundaries', () => {
  it('supports optional timezone on resolveRentalDayPolicy without changing default shape', () => {
    expect(resolveRentalDayPolicy({
      rentalDayCountMode: 'DAILY_CUTOFF',
      rentalCutoffHour: 8,
      rentalCutoffMinute: 0,
      timezone: 'Asia/Makassar',
    })).toEqual({
      mode: 'DAILY_CUTOFF',
      cutoffHour: 8,
      cutoffMinute: 0,
      timezone: 'Asia/Makassar',
    });

    expect(resolveRentalDayPolicy({
      rentalDayCountMode: 'DAILY_CUTOFF',
      rentalCutoffHour: 8,
      rentalCutoffMinute: 0,
      timezone: 'Invalid/Timezone',
    })).toEqual({
      mode: 'DAILY_CUTOFF',
      cutoffHour: 8,
      cutoffMinute: 0,
      timezone: 'Asia/Jakarta',
    });
  });

  it('uses explicit IANA timezone instead of host local timezone for DAILY_CUTOFF', () => {
    expect(calculateRentalDurationFromRange(
      new Date('2026-09-01T02:00:00.000Z'), // 09:00 Asia/Jakarta
      new Date('2026-09-02T00:59:59.999Z'), // 07:59:59.999 Asia/Jakarta
      { mode: 'DAILY_CUTOFF', cutoffHour: 8, cutoffMinute: 0, timezone: 'Asia/Jakarta' },
    )).toBe(1);

    expect(calculateRentalDurationFromRange(
      new Date('2026-09-01T02:00:00.000Z'), // 09:00 Asia/Jakarta
      new Date('2026-09-02T01:00:00.000Z'), // 08:00:00.000 Asia/Jakarta
      { mode: 'DAILY_CUTOFF', cutoffHour: 8, cutoffMinute: 0, timezone: 'Asia/Jakarta' },
    )).toBe(2);

    expect(calculateRentalDurationFromRange(
      new Date('2026-09-01T01:00:00.000Z'), // 09:00 Asia/Makassar (UTC+8)
      new Date('2026-09-01T23:59:59.999Z'), // 07:59:59.999 Asia/Makassar
      { mode: 'DAILY_CUTOFF', cutoffHour: 8, cutoffMinute: 0, timezone: 'Asia/Makassar' },
    )).toBe(1);

    expect(calculateRentalDurationFromRange(
      new Date('2026-09-01T01:00:00.000Z'), // 09:00 Asia/Makassar (UTC+8)
      new Date('2026-09-02T00:00:00.000Z'), // 08:00:00.000 Asia/Makassar
      { mode: 'DAILY_CUTOFF', cutoffHour: 8, cutoffMinute: 0, timezone: 'Asia/Makassar' },
    )).toBe(2);

    // 2026-09-01 01:00 WIB (still 2026-08-31 bucket) -> 2026-09-01 08:00 WIB (2026-09-01 bucket)
    expect(calculateRentalDurationFromRange(
      new Date('2026-08-31T18:00:00.000Z'),
      new Date('2026-09-01T01:00:00.000Z'),
      { mode: 'DAILY_CUTOFF', cutoffHour: 8, cutoffMinute: 0, timezone: 'Asia/Jakarta' },
    )).toBe(2);
  });
});

describe('normalizeHalfDayDuration', () => {
  it('accepts multiples of 0.5 >= 0.5', () => {
    expect(normalizeHalfDayDuration(0.5)).toBe(0.5);
    expect(normalizeHalfDayDuration('1.5')).toBe(1.5);
    expect(normalizeHalfDayDuration(3)).toBe(3);
  });

  it.each([0, 0.25, 1.3, -0.5, Number.NaN, Infinity, '', null, undefined, true])(
    'rejects invalid duration %p',
    (invalidValue) => {
      expect(() => normalizeHalfDayDuration(invalidValue))
        .toThrow('Durasi sewa harus minimal 0.5 hari dengan kelipatan 0.5.');
    },
  );
});

describe('calculateRentalPricing', () => {
  it('computes subtotal for decimal durations and applies nominal or percent discounts', () => {
    expect(calculateRentalPricing({
      items: [
        { price: 50_000, qty: 1 },
        { price: 10_000, qty: 2 },
      ],
      duration: 1.5,
    })).toEqual({
      subtotal: 105_000,
      discountType: 'NOMINAL',
      discountValue: 0,
      discountAmount: 0,
      total: 105_000,
    });

    expect(calculateRentalPricing({
      items: [{ price: 50_000, qty: 2 }],
      duration: 1.5,
      discountType: 'NOMINAL',
      discountValue: 25_000,
    })).toEqual({
      subtotal: 150_000,
      discountType: 'NOMINAL',
      discountValue: 25_000,
      discountAmount: 25_000,
      total: 125_000,
    });

    expect(calculateRentalPricing({
      items: [{ price: 10_001, qty: 1 }],
      duration: 1,
      discountType: 'PERCENT',
      discountValue: 10,
    })).toEqual({
      subtotal: 10_001,
      discountType: 'PERCENT',
      discountValue: 10,
      discountAmount: 1_000,
      total: 9_001,
    });

    expect(calculateRentalPricing({
      items: [{ price: 50_000, qty: 1 }],
      duration: 1,
      discountType: 'PERCENT',
      discountValue: 100,
    })).toEqual({
      subtotal: 50_000,
      discountType: 'PERCENT',
      discountValue: 100,
      discountAmount: 50_000,
      total: 0,
    });
  });

  it('rejects out-of-range discounts', () => {
    expect(() => calculateRentalPricing({
      items: [{ price: 50_000, qty: 1 }],
      duration: 1,
      discountType: 'NOMINAL',
      discountValue: -100,
    })).toThrow('Nominal diskon tidak boleh negatif.');

    expect(() => calculateRentalPricing({
      items: [{ price: 50_000, qty: 1 }],
      duration: 1,
      discountType: 'NOMINAL',
      discountValue: 60_000,
    })).toThrow('Nominal diskon tidak boleh melebihi subtotal sewa.');

    expect(() => calculateRentalPricing({
      items: [{ price: 50_000, qty: 1 }],
      duration: 1,
      discountType: 'PERCENT',
      discountValue: 120,
    })).toThrow('Persentase diskon harus antara 0 sampai 100.');

    expect(() => calculateRentalPricing({
      items: [{ price: 50_000, qty: 1 }],
      duration: 1,
      discountType: 'PERCENT',
      discountValue: -5,
    })).toThrow('Persentase diskon harus antara 0 sampai 100.');
  });
});
