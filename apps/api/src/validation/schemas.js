import { z } from 'zod';

const customerSchema = z.object({
  name: z.string().trim().min(1),
  phone: z.string().trim().min(1),
  address: z.string().trim().optional().default(''),
  guarantee: z.string().trim().min(1).default('KTP'),
  guaranteeOther: z.string().trim().optional().default(''),
  idNumber: z.string().trim().optional().default(''),
});

const rentalItemSchema = z.object({
  id: z.string().trim().min(1),
  qty: z.coerce.number().int().min(1),
  notes: z.string().trim().optional().default(''),
});

const rentalPaymentSchema = z.object({
  status: z.enum(['DP', 'LUNAS']).default('LUNAS'),
  method: z.enum(['QRIS', 'BANK', 'TUNAI']).default('TUNAI'),
  paidAmount: z.coerce.number().int().min(0).optional(),
});

const initialRentalPaymentSchema = z.object({
  status: z.enum(['BELUM_BAYAR', 'DP', 'LUNAS']).default('BELUM_BAYAR'),
  method: z.enum(['QRIS', 'BANK', 'TUNAI']).default('TUNAI'),
  amount: z.coerce.number().int().min(0).default(0),
  paidAt: z.string().datetime().optional(),
  note: z.string().trim().max(300).optional().default(''),
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
}).superRefine((value, context) => {
  if (value.status === 'BELUM_BAYAR' && value.amount > 0) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['amount'],
      message: 'Pembayaran nanti tidak boleh memiliki nominal pembayaran.',
    });
  }

  if (value.status === 'DP' && value.amount <= 0) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['amount'],
      message: 'Nominal pembayaran wajib lebih dari nol.',
    });
  }

  if (value.status !== 'BELUM_BAYAR' && !value.idempotencyKey) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['idempotencyKey'],
      message: 'Idempotency key pembayaran wajib diisi.',
    });
  }
});

const expensePaymentMethodSchema = z.enum(['QRIS', 'BANK', 'TUNAI', 'LAINNYA']);

export const loginSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
});

export const createCategorySchema = z.object({
  name: z.string().trim().min(1),
});

export const createItemSchema = z.object({
  name: z.string().trim().min(1),
  category: z.string().trim().min(1),
  stock: z.coerce.number().int().min(0),
  price: z.coerce.number().int().min(0),
  image: z.string().optional().default(''),
  id: z.string().trim().min(1).optional(),
});

export const updateItemSchema = z.object({
  name: z.string().trim().min(1),
  category: z.string().trim().min(1),
  stock: z.coerce.number().int().min(0),
  price: z.coerce.number().int().min(0),
  image: z.string().optional().default(''),
  expectedUpdatedAt: z.string().datetime(),
});

export const updateTenantSettingsSchema = z.object({
  storeName: z.string().trim().min(1).max(120).optional(),
  dashboardName: z.string().trim().max(11).optional(),
  addressLines: z.array(z.string().trim().min(1).max(160)).max(6).optional(),
  phone: z.string().trim().max(40).optional(),
  legalFooterLines: z.array(z.string().trim().min(1).max(160)).max(8).optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  currency: z.string().trim().min(1).max(8).optional(),
  rentalDayCountMode: z.enum(['ROLLING_24H', 'DAILY_CUTOFF']).optional(),
  rentalCutoffHour: z.coerce.number().int().min(0).max(23).optional(),
  rentalCutoffMinute: z.coerce.number().int().min(0).max(59).optional(),
  financialClosingDay: z.coerce.number().int().min(1).max(31).optional(),
});

export const updateTenantSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  slug: z.string().trim().min(2).max(80).optional(),
  status: z.enum(['active', 'suspended']).optional(),
});

export const expenseSchema = z.object({
  date: z.string().trim().min(1),
  category: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(160),
  amount: z.coerce.number().int().min(0),
  paymentMethod: expensePaymentMethodSchema.default('TUNAI'),
  notes: z.string().trim().max(500).optional().default(''),
});

export const updateExpenseSchema = expenseSchema;

export const onboardTenantSchema = z.object({
  storeName: z.string().trim().min(2).max(120),
  storeSlug: z.string().trim().min(2).max(80).optional(),
  tenantStatus: z.enum(['active', 'suspended']).default('active'),
  ownerUsername: z.string().trim().min(3).max(50),
  ownerPassword: z.string().min(8).max(128),
  initialBranchCode: z.string().trim().min(2).max(40).default('pusat'),
  initialBranchName: z.string().trim().min(2).max(120).default('Toko Pusat'),
  planId: z.string().trim().min(1),
  subscriptionStatus: z.enum(['trial', 'active', 'suspended', 'expired']).default('active'),
  startsAt: z.string().datetime().optional(),
  endsAt: z.union([z.string().datetime(), z.null()]).optional(),
  graceEndsAt: z.union([z.string().datetime(), z.null()]).optional(),
  billingNotes: z.string().trim().max(300).optional().default(''),
}).superRefine((payload, context) => {
  if (
    payload.tenantStatus === 'active'
    && payload.subscriptionStatus !== 'active'
    && payload.subscriptionStatus !== 'trial'
  ) {
    context.addIssue({
      code: 'custom',
      path: ['subscriptionStatus'],
      message: 'Toko aktif harus menggunakan subscription aktif atau trial',
    });
  }

  const startsAt = payload.startsAt ? new Date(payload.startsAt) : null;
  const endsAt = payload.endsAt ? new Date(payload.endsAt) : null;
  const graceEndsAt = payload.graceEndsAt ? new Date(payload.graceEndsAt) : null;
  if (startsAt && endsAt && endsAt < startsAt) {
    context.addIssue({
      code: 'custom',
      path: ['endsAt'],
      message: 'Tanggal berakhir tidak boleh sebelum tanggal mulai',
    });
  }
  if (endsAt && graceEndsAt && graceEndsAt < endsAt) {
    context.addIssue({
      code: 'custom',
      path: ['graceEndsAt'],
      message: 'Grace period tidak boleh sebelum tanggal berakhir',
    });
  }
});

export const deleteTenantSchema = z.object({
  password: z.string().min(1).max(128),
  confirmationText: z.string().trim().min(1).max(120),
});

const planFeatureSchema = z.object({
  key: z.string().trim().min(1).max(80),
  valueType: z.enum(['boolean', 'integer', 'string', 'json']).default('integer'),
  value: z.unknown(),
});

export const createPlanSchema = z.object({
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(300).optional(),
  priceAmount: z.coerce.number().int().min(0).default(0),
  pricePeriod: z.enum(['monthly', 'yearly', 'custom']).default('monthly'),
  status: z.enum(['active', 'inactive']).default('active'),
  features: z.array(planFeatureSchema).max(50).optional().default([]),
});

export const updatePlanSchema = z.object({
  code: z.string().trim().min(2).max(40).optional(),
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(300).optional(),
  priceAmount: z.coerce.number().int().min(0).optional(),
  pricePeriod: z.enum(['monthly', 'yearly', 'custom']).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  features: z.array(planFeatureSchema).max(50).optional(),
}).refine((payload) => (
  typeof payload.code === 'string'
  || typeof payload.name === 'string'
  || typeof payload.description === 'string'
  || typeof payload.priceAmount === 'number'
  || typeof payload.pricePeriod === 'string'
  || typeof payload.status === 'string'
  || Array.isArray(payload.features)
), {
  message: 'At least one field is required',
});

export const updateTenantSubscriptionSchema = z.object({
  planId: z.string().trim().min(1).optional(),
  status: z.enum(['trial', 'active', 'suspended', 'expired']).optional(),
  startsAt: z.string().datetime().optional(),
  endsAt: z.union([z.string().datetime(), z.null()]).optional(),
  graceEndsAt: z.union([z.string().datetime(), z.null()]).optional(),
  billingNotes: z.string().trim().max(300).optional(),
}).refine((payload) => (
  typeof payload.planId === 'string'
  || typeof payload.status === 'string'
  || typeof payload.startsAt === 'string'
  || Object.prototype.hasOwnProperty.call(payload, 'endsAt')
  || Object.prototype.hasOwnProperty.call(payload, 'graceEndsAt')
  || typeof payload.billingNotes === 'string'
), {
  message: 'At least one field is required',
});

export const createBranchSchema = z.object({
  tenantId: z.string().trim().min(1).optional(),
  code: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(120),
  status: z.enum(['active', 'inactive']).optional().default('active'),
});

export const updateBranchSchema = z.object({
  code: z.string().trim().min(2).max(40).optional(),
  name: z.string().trim().min(2).max(120).optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

export const updateBranchSettingsSchema = z.object({
  storeName: z.string().trim().max(120).optional(),
  addressLines: z.array(z.string().trim().min(1).max(160)).max(6).optional(),
  phone: z.string().trim().max(40).optional(),
  legalFooterLines: z.array(z.string().trim().min(1).max(160)).max(8).optional(),
});

const membershipRoleSchema = z.enum(['owner', 'admin', 'kasir']);
const membershipStatusSchema = z.enum(['active', 'inactive']);

export const upsertTenantMembershipSchema = z.object({
  tenantId: z.string().trim().min(1).optional(),
  userId: z.string().trim().min(1),
  role: membershipRoleSchema.default('kasir'),
  status: membershipStatusSchema.default('active'),
});

export const updateTenantMembershipSchema = z.object({
  role: membershipRoleSchema.optional(),
  status: membershipStatusSchema.optional(),
}).refine((payload) => (
  typeof payload.role === 'string' || typeof payload.status === 'string'
), {
  message: 'At least one field is required',
});

export const upsertBranchAccessSchema = z.object({
  tenantId: z.string().trim().min(1).optional(),
  userId: z.string().trim().min(1),
  branchId: z.string().trim().min(1),
  role: z.enum(['admin', 'kasir']).default('kasir'),
});

const rentalDurationSchema = z.coerce
  .number()
  .finite()
  .min(0.5)
  .refine((v) => Math.abs((v * 2) - Math.round(v * 2)) < 1e-9, {
    message: 'Durasi sewa harus kelipatan 0.5 hari.',
  });

const rentalPricingFields = {
  duration: rentalDurationSchema.optional(),
  discountType: z.enum(['NOMINAL', 'PERCENT']).optional().default('NOMINAL'),
  discountValue: z.coerce.number().finite().min(0).optional().default(0),
};

function validateDiscountFields(value, context) {
  if (value.discountType === 'PERCENT' && value.discountValue > 100) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['discountValue'],
      message: 'Persentase diskon maksimal 100%.',
    });
  }
}

export const createRentalSchema = z.object({
  customer: customerSchema,
  identityCardHeld: z.boolean().optional().default(true),
  items: z.array(rentalItemSchema).min(1),
  ...rentalPricingFields,
  rentalStartAt: z.string().datetime().optional(),
  rentalEndAt: z.string().datetime().optional(),
  id: z.string().trim().min(1).optional(),
  initialPayment: initialRentalPaymentSchema.optional(),
}).superRefine(validateDiscountFields);

export const updateRentalSchema = z.object({
  editReason: z.string().trim().min(3).max(300),
  customer: customerSchema,
  identityCardHeld: z.boolean().optional().default(true),
  items: z.array(rentalItemSchema).min(1),
  ...rentalPricingFields,
  rentalStartAt: z.string().datetime().optional(),
  rentalEndAt: z.string().datetime().optional(),
}).superRefine(validateDiscountFields);

export const createRentalPaymentSchema = z.object({
  amount: z.coerce.number().int().positive(),
  method: z.enum(['TUNAI', 'QRIS', 'BANK']),
  paidAt: z.string().datetime().optional(),
  note: z.string().trim().max(300).optional().default(''),
  idempotencyKey: z.string().trim().min(8).max(120),
});
export const createCustomerSchema = customerSchema;
export const updateCustomerSchema = customerSchema;

export const processReturnSchema = z.object({
  rentalId: z.string().trim().min(1),
  applyLateFee: z.boolean().optional().default(false),
  lateFeeMode: z.enum(['NOMINAL', 'PERCENT']).optional().default('NOMINAL'),
  lateFeeAmount: z.coerce.number().int().min(0).optional(),
  lateFeePercent: z.coerce.number().finite().min(0).max(10000).optional(),
  additionalFee: z.coerce.number().int().min(0).optional(),
  returnNotes: z.string().trim().max(500).optional().default(''),
}).superRefine((value, ctx) => {
  if (value.additionalFee !== undefined
    && value.lateFeeAmount !== undefined
    && value.additionalFee !== value.lateFeeAmount) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['lateFeeAmount'],
      message: 'lateFeeAmount dan additionalFee harus sama jika keduanya dikirim.',
    });
  }
  if (value.applyLateFee && value.lateFeeMode === 'PERCENT' && value.lateFeePercent === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['lateFeePercent'],
      message: 'Persentase denda wajib diisi saat metode persen dipilih.',
    });
  }
}).transform(({ additionalFee, ...value }) => ({
  ...value,
  ...(additionalFee !== undefined && value.lateFeeAmount === undefined
    ? { lateFeeAmount: additionalFee }
    : {}),
  ...(additionalFee !== undefined ? { applyLateFee: true } : {}),
}));

export const verifyRentalDeleteSchema = z.object({
  password: z.string().min(1).max(128),
});

export const deleteRentalByAdminSchema = z.object({
  reason: z.string().trim().min(3).max(300),
  confirmationText: z.string().trim().min(1).max(200),
});

const userRoleSchema = z.enum(['admin', 'superuser', 'kasir']);

export const createUserSchema = z.object({
  username: z.string().trim().min(3).max(50),
  password: z.string().min(8).max(128),
  role: userRoleSchema.default('kasir'),
});

export const updateUserSchema = z.object({
  username: z.string().trim().min(3).max(50),
  role: userRoleSchema,
});

export const createTenantUserSchema = z.object({
  username: z.string().trim().min(3).max(50),
  password: z.string().min(8).max(128),
  tenantRole: z.enum(['admin', 'kasir']).default('kasir'),
  tenantId: z.string().trim().min(1).optional(),
});

export const adminChangePasswordSchema = z.object({
  newPassword: z.string().min(8).max(128),
});

export const selfChangePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
});
