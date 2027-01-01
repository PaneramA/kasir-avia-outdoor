import { describe, expect, it } from 'vitest';
import {
  createPlanSchema,
  createRentalSchema,
  createRentalPaymentSchema,
  onboardTenantSchema,
  processReturnSchema,
  updateItemSchema,
  updateRentalSchema,
  updateTenantSettingsSchema,
  updatePlanSchema,
  updateTenantSubscriptionSchema,
} from './schemas.js';

const validOnboarding = {
  storeName: 'Toko Uji',
  ownerUsername: 'owneruji',
  ownerPassword: 'password-kuat',
  planId: 'plan-1',
};

describe('API validation schemas', () => {
  it('applies safe onboarding defaults', () => {
    const parsed = onboardTenantSchema.parse(validOnboarding);
    expect(parsed).toMatchObject({
      tenantStatus: 'active',
      subscriptionStatus: 'active',
      initialBranchCode: 'pusat',
      initialBranchName: 'Toko Pusat',
    });
  });

  it('rejects an active tenant with an unusable subscription', () => {
    const result = onboardTenantSchema.safeParse({
      ...validOnboarding,
      subscriptionStatus: 'suspended',
    });
    expect(result.success).toBe(false);
    expect(result.error.issues[0].path).toEqual(['subscriptionStatus']);
  });

  it('rejects invalid subscription date ordering', () => {
    const result = onboardTenantSchema.safeParse({
      ...validOnboarding,
      startsAt: '2026-08-10T00:00:00.000Z',
      endsAt: '2026-08-01T00:00:00.000Z',
      graceEndsAt: '2026-07-31T00:00:00.000Z',
    });
    expect(result.success).toBe(false);
    expect(result.error.issues.map((issue) => issue.path[0])).toEqual(['endsAt', 'graceEndsAt']);
  });

  it('coerces rental numbers without accepting CRUD payment fields', () => {
    const parsed = createRentalSchema.parse({
      customer: { name: 'Fuad', phone: '0812' },
      items: [{ id: 'item-1', qty: '2' }],
      duration: '3',
      payment: { status: 'LUNAS', method: 'TUNAI' },
    });
    expect(parsed.items[0]).toMatchObject({ qty: 2, notes: '' });
    expect(parsed.duration).toBe(3);
    expect(parsed.payment).toBeUndefined();
  });

  it('accepts an explicit initial rental payment or pay-later choice', () => {
    const baseRental = {
      customer: { name: 'Fuad', phone: '0812' },
      items: [{ id: 'item-1', qty: 1 }],
      duration: 1,
    };

    expect(createRentalSchema.parse({
      ...baseRental,
      initialPayment: {
        status: 'DP',
        method: 'QRIS',
        amount: '50000',
        idempotencyKey: 'initial-payment-1',
      },
    }).initialPayment).toMatchObject({
      status: 'DP',
      method: 'QRIS',
      amount: 50_000,
      idempotencyKey: 'initial-payment-1',
    });

    expect(createRentalSchema.parse({
      ...baseRental,
      initialPayment: { status: 'BELUM_BAYAR' },
    }).initialPayment).toMatchObject({ status: 'BELUM_BAYAR', method: 'TUNAI' });

    expect(createRentalSchema.parse({
      ...baseRental,
      discountType: 'PERCENT',
      discountValue: 100,
      initialPayment: {
        status: 'LUNAS',
        method: 'TUNAI',
        amount: 0,
        idempotencyKey: 'initial-payment-free-1',
      },
    }).initialPayment).toMatchObject({ status: 'LUNAS', amount: 0 });
  });

  it('validates independent rental payment payloads', () => {
    expect(createRentalPaymentSchema.parse({
      amount: '40000',
      method: 'QRIS',
      idempotencyKey: 'payment-key-1',
    })).toMatchObject({ amount: 40_000, method: 'QRIS', note: '' });
    expect(createRentalPaymentSchema.safeParse({
      amount: 0,
      method: 'KARTU',
      idempotencyKey: 'short',
    }).success).toBe(false);
  });

  it('accepts explicit late-fee return payloads without settlement fields', () => {
    expect(processReturnSchema.parse({
      rentalId: 'rental-1',
      applyLateFee: true,
      lateFeeAmount: '110000',
      returnNotes: 'Dikembalikan lengkap',
      settleRemainingPayment: true,
    })).toEqual({
      rentalId: 'rental-1',
      applyLateFee: true,
      lateFeeMode: 'NOMINAL',
      lateFeeAmount: 110_000,
      returnNotes: 'Dikembalikan lengkap',
    });
  });

  it('maps the legacy additionalFee alias explicitly to lateFeeAmount', () => {
    expect(processReturnSchema.parse({
      rentalId: 'rental-legacy',
      additionalFee: '75000',
    })).toEqual({
      rentalId: 'rental-legacy',
      applyLateFee: true,
      lateFeeMode: 'NOMINAL',
      lateFeeAmount: 75_000,
      returnNotes: '',
    });
  });

  it('validates percent late fee options on processReturnSchema', () => {
    expect(processReturnSchema.parse({
      rentalId: 'rental-percent',
      applyLateFee: true,
      lateFeeMode: 'PERCENT',
      lateFeePercent: '25',
    })).toEqual({
      rentalId: 'rental-percent',
      applyLateFee: true,
      lateFeeMode: 'PERCENT',
      lateFeePercent: 25,
      returnNotes: '',
    });

    expect(processReturnSchema.safeParse({
      rentalId: 'rental-percent',
      applyLateFee: true,
      lateFeeMode: 'PERCENT',
    }).success).toBe(false);

    expect(processReturnSchema.safeParse({
      rentalId: 'rental-percent',
      applyLateFee: true,
      lateFeeMode: 'PERCENT',
      lateFeePercent: 10001,
    }).success).toBe(false);
  });

  it('supports half-day durations and nominal/percent discounts on createRentalSchema and updateRentalSchema', () => {
    const baseRental = {
      customer: { name: 'Fuad', phone: '0812' },
      items: [{ id: 'item-1', qty: 1 }],
    };

    expect(createRentalSchema.parse({
      ...baseRental,
      duration: '1.5',
      discountType: 'PERCENT',
      discountValue: '15.5',
    })).toMatchObject({
      duration: 1.5,
      discountType: 'PERCENT',
      discountValue: 15.5,
    });

    expect(updateRentalSchema.parse({
      editReason: 'Ubah durasi setengah hari',
      ...baseRental,
      duration: 0.5,
      discountType: 'NOMINAL',
      discountValue: 10_000,
    })).toMatchObject({
      duration: 0.5,
      discountType: 'NOMINAL',
      discountValue: 10_000,
    });

    for (const invalidDuration of [0, 0.25, 1.3, -0.5]) {
      expect(createRentalSchema.safeParse({ ...baseRental, duration: invalidDuration }).success).toBe(false);
      expect(updateRentalSchema.safeParse({ editReason: 'Valid reason', ...baseRental, duration: invalidDuration }).success).toBe(false);
    }

    const tooHighPercent = createRentalSchema.safeParse({
      ...baseRental,
      duration: 1,
      discountType: 'PERCENT',
      discountValue: 101,
    });
    expect(tooHighPercent.success).toBe(false);
    expect(tooHighPercent.error.issues[0].message).toBe('Persentase diskon maksimal 100%.');

    expect(updateRentalSchema.safeParse({
      editReason: 'Valid reason',
      ...baseRental,
      duration: 1,
      discountType: 'PERCENT',
      discountValue: 105,
    }).success).toBe(false);

    expect(createRentalSchema.safeParse({
      ...baseRental,
      duration: 1,
      discountType: 'NOMINAL',
      discountValue: -1,
    }).success).toBe(false);
  });

  it('rejects conflicting legacy and current late-fee fields', () => {
    expect(processReturnSchema.safeParse({
      rentalId: 'rental-legacy',
      additionalFee: 75_000,
      lateFeeAmount: 80_000,
    }).success).toBe(false);
  });
  it('defaults new rentals to holding an identity card but accepts not holding it', () => {
    const baseRental = {
      customer: { name: 'Fuad', phone: '0812' },
      items: [{ id: 'item-1', qty: 1 }],
      duration: 1,
    };

    expect(createRentalSchema.parse(baseRental).identityCardHeld).toBe(true);
    expect(createRentalSchema.parse({
      ...baseRental,
      identityCardHeld: false,
    }).identityCardHeld).toBe(false);
  });

  it('rejects empty partial updates', () => {
    expect(updatePlanSchema.safeParse({}).success).toBe(false);
    expect(updateTenantSubscriptionSchema.safeParse({}).success).toBe(false);
  });

  it('requires the last observed item version when updating inventory', () => {
    const item = {
      name: 'Tenda Dome',
      category: 'Tenda',
      stock: 4,
      price: 50_000,
      image: '',
    };

    expect(updateItemSchema.safeParse(item).success).toBe(false);
    expect(updateItemSchema.parse({
      ...item,
      expectedUpdatedAt: '2026-07-22T04:30:00.000Z',
    }).expectedUpdatedAt).toBe('2026-07-22T04:30:00.000Z');
  });

  it('accepts a short custom dashboard name for tenant settings', () => {
    const parsed = updateTenantSettingsSchema.parse({
      dashboardName: 'AVO-2026!',
    });

    expect(parsed.dashboardName).toBe('AVO-2026!');
  });

  it('rejects dashboard names longer than 11 characters', () => {
    const result = updateTenantSettingsSchema.safeParse({
      dashboardName: 'AVIAOUTDOOR12',
    });

    expect(result.success).toBe(false);
  });

  it('accepts feature values without losing their JSON type', () => {
    const parsed = createPlanSchema.parse({
      code: 'growth',
      name: 'Growth',
      features: [
        { key: 'canExportData', valueType: 'boolean', value: true },
        { key: 'limits', valueType: 'json', value: { branches: 3 } },
      ],
    });
    expect(parsed.features[0].value).toBe(true);
    expect(parsed.features[1].value).toEqual({ branches: 3 });
  });
});
