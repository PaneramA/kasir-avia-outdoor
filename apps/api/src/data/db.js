import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { assertTenantManager } from '../auth/authorization.js';
import {
  isActiveStatus,
} from './accessPolicy.js';
import {
  calculateBillableLateDays,
  calculateRentalDurationFromRange,
  deriveRentalAccounting,
  calculateRentalPricing,
  normalizeHalfDayDuration,
  resolveRentalDayPolicy,
} from './rentalAccounting.js';

const RENTAL_RELATIONS_INCLUDE = {
  customer: { select: { address: true } },
  items: true,
  payments: { orderBy: { paidAt: 'asc' } },
  charges: { orderBy: { chargedAt: 'asc' } },
};

const DEFAULT_CATEGORIES = ['Tenda', 'Carrier', 'Alat Masak', 'Lainnya'];
const USER_ROLES = new Set(['admin', 'superuser', 'kasir']);
const TENANT_MEMBERSHIP_ROLES = new Set(['owner', 'admin', 'kasir']);
const TENANT_MEMBERSHIP_STATUSES = new Set(['active', 'inactive']);
const BRANCH_ACCESS_ROLES = new Set(['admin', 'kasir']);
const TENANT_STATUSES = new Set(['active', 'suspended']);
const PLAN_STATUSES = new Set(['active', 'inactive']);
const PLAN_PRICE_PERIODS = new Set(['monthly', 'yearly', 'custom']);
const PLAN_FEATURE_VALUE_TYPES = new Set(['boolean', 'integer', 'string', 'json']);
const SUBSCRIPTION_STATUSES = new Set(['trial', 'active', 'suspended', 'expired']);
const PAYMENT_STATUSES = new Set(['DP', 'LUNAS']);
const PAYMENT_METHODS = new Set(['QRIS', 'BANK', 'TUNAI']);
const EXPENSE_PAYMENT_METHODS = new Set(['QRIS', 'BANK', 'TUNAI', 'LAINNYA']);
const CUSTOMER_SORT_OPTIONS = new Set(['recent', 'rentals_desc', 'last_rental_desc']);
const RENTAL_DAY_COUNT_MODES = new Set(['ROLLING_24H', 'DAILY_CUTOFF']);
const RETURNED_RENTAL_STATUSES = new Set(['returned', 'selesai', 'completed', 'done']);
const DEFAULT_TENANT_SLUG = 'default-avia';
const DEFAULT_TENANT_NAME = 'Sewantara';
const DEFAULT_BRANCH_CODE = 'pusat';
const DEFAULT_BRANCH_NAME = 'Toko Pusat';
const DEFAULT_TENANT_SETTINGS = {
  storeName: 'Sewantara',
  dashboardName: 'Sewantara',
  addressLines: ['Jl. Contoh Alamat No. 123', 'Bandung, Jawa Barat'],
  phone: '0812-0000-0000',
  legalFooterLines: [
    'Barang yang sudah disewa menjadi tanggung jawab penyewa.',
    'Keterlambatan pengembalian dapat dikenakan biaya tambahan.',
  ],
  timezone: 'Asia/Jakarta',
  currency: 'IDR',
  rentalDayCountMode: 'ROLLING_24H',
  rentalCutoffHour: 8,
  rentalCutoffMinute: 0,
  financialClosingDay: 31,
};
const DEFAULT_PLAN_CATALOG = [
  {
    code: 'basic',
    name: 'Basic',
    description: 'Paket awal untuk satu toko kecil.',
    priceAmount: 0,
    pricePeriod: 'monthly',
    status: 'active',
    features: [
      { key: 'maxBranches', valueType: 'integer', value: 1 },
      { key: 'maxItems', valueType: 'integer', value: 150 },
      { key: 'maxMonthlyTransactions', valueType: 'integer', value: 300 },
      { key: 'maxTenantUsers', valueType: 'integer', value: 3 },
      { key: 'canManageBranches', valueType: 'boolean', value: true },
      { key: 'canManageStaff', valueType: 'boolean', value: true },
      { key: 'canUseFinancialRecap', valueType: 'boolean', value: false },
      { key: 'canUseMultiBranch', valueType: 'boolean', value: false },
      { key: 'canExportData', valueType: 'boolean', value: false },
    ],
  },
  {
    code: 'growth',
    name: 'Growth',
    description: 'Paket menengah untuk tenant dengan beberapa cabang.',
    priceAmount: 250000,
    pricePeriod: 'monthly',
    status: 'active',
    features: [
      { key: 'maxBranches', valueType: 'integer', value: 3 },
      { key: 'maxItems', valueType: 'integer', value: 1000 },
      { key: 'maxMonthlyTransactions', valueType: 'integer', value: 2500 },
      { key: 'maxTenantUsers', valueType: 'integer', value: 10 },
      { key: 'canManageBranches', valueType: 'boolean', value: true },
      { key: 'canManageStaff', valueType: 'boolean', value: true },
      { key: 'canUseFinancialRecap', valueType: 'boolean', value: true },
      { key: 'canUseMultiBranch', valueType: 'boolean', value: true },
      { key: 'canExportData', valueType: 'boolean', value: true },
    ],
  },
  {
    code: 'enterprise',
    name: 'Enterprise',
    description: 'Paket fleksibel untuk tenant besar.',
    priceAmount: 0,
    pricePeriod: 'custom',
    status: 'active',
    features: [
      { key: 'maxBranches', valueType: 'integer', value: 9999 },
      { key: 'maxItems', valueType: 'integer', value: 999999 },
      { key: 'maxMonthlyTransactions', valueType: 'integer', value: 999999 },
      { key: 'maxTenantUsers', valueType: 'integer', value: 9999 },
      { key: 'canManageBranches', valueType: 'boolean', value: true },
      { key: 'canManageStaff', valueType: 'boolean', value: true },
      { key: 'canUseFinancialRecap', valueType: 'boolean', value: true },
      { key: 'canUseMultiBranch', valueType: 'boolean', value: true },
      { key: 'canExportData', valueType: 'boolean', value: true },
    ],
  },
];

function createId(prefix) {
  return `${prefix}-${Date.now()}-${randomUUID().slice(0, 12)}`;
}

function normalizeRole(rawRole) {
  return String(rawRole || '').trim().toLowerCase();
}

function slugifyTenant(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function normalizePlanCode(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function isSuperuserRole(rawRole) {
  return normalizeRole(rawRole) === 'superuser';
}

function isPlatformAdminRole(rawRole) {
  return isSuperuserRole(rawRole);
}

function normalizeRentalStatus(rawStatus) {
  return String(rawStatus || '').trim().toLowerCase();
}

function isReturnedRentalStatus(rawStatus) {
  return RETURNED_RENTAL_STATUSES.has(normalizeRentalStatus(rawStatus));
}

function isActiveRentalStatus(rawStatus) {
  const status = normalizeRentalStatus(rawStatus);
  if (!status) {
    return true;
  }

  return !isReturnedRentalStatus(status);
}

function toItemDto(item) {
  return {
    id: item.id,
    name: item.name,
    category: item.category?.name || item.categoryName || '',
    stock: item.stock,
    price: item.price,
    image: item.image || '',
    archivedAt: item.archivedAt ? item.archivedAt.toISOString() : null,
    updatedAt: item.updatedAt.toISOString(),
  };
}

function toRentalPaymentDto(payment) {
  return {
    id: payment.id,
    amount: payment.amount,
    method: payment.method,
    paidAt: payment.paidAt.toISOString(),
    note: payment.note || '',
    idempotencyKey: payment.idempotencyKey,
    createdAt: payment.createdAt.toISOString(),
  };
}

function toRentalChargeDto(charge) {
  return {
    id: charge.id,
    type: charge.type,
    description: charge.description,
    quantity: charge.quantity,
    unitAmount: charge.unitAmount,
    amount: charge.amount,
    chargedAt: charge.chargedAt.toISOString(),
    createdAt: charge.createdAt.toISOString(),
  };
}

function getRentalPaymentRows(rental) {
  const payments = Array.isArray(rental.payments) ? rental.payments : [];
  if (payments.length > 0) return payments;

  const paymentStatus = String(rental.paymentStatus || '').toUpperCase();
  if (paymentStatus === 'BELUM_BAYAR') return [];
  const invoiceTotal = Math.max(0, Number(rental.finalTotal ?? rental.total ?? 0) || 0);
  const paidAmount = paymentStatus === 'LUNAS'
    ? invoiceTotal
    : Math.min(invoiceTotal, Math.max(0, Number(rental.paidAmount || 0) || 0));
  if (paidAmount <= 0) return [];

  const legacyDate = rental.date || rental.createdAt || new Date();
  return [{
    id: `legacy-payment-${rental.id}`,
    amount: paidAmount,
    method: rental.paymentMethod || 'TUNAI',
    paidAt: legacyDate,
    note: '',
    idempotencyKey: `legacy:${rental.id}`,
    createdAt: legacyDate,
  }];
}

function getRentalAccountingState(rental) {
  const charges = Array.isArray(rental.charges) ? rental.charges : [];
  const storedPayments = Array.isArray(rental.payments) ? rental.payments : [];
  const payments = getRentalPaymentRows(rental);
  const normalizedStatus = String(rental.paymentStatus || '').toUpperCase();
  const hasLegacyInvoiceTotal = storedPayments.length === 0
    && charges.length > 0
    && rental.finalTotal != null;
  const baseTotal = storedPayments.length > 0 || normalizedStatus === 'BELUM_BAYAR' || hasLegacyInvoiceTotal
    ? rental.total
    : (rental.finalTotal ?? rental.total);
  return {
    payments,
    charges,
    accounting: deriveRentalAccounting({ baseTotal, charges, payments }),
  };
}

function toRentalDto(rental) {
  const { payments, charges, accounting } = getRentalAccountingState(rental);
  const subtotal = rental.subtotal ?? (rental.total + (Number(rental.discountAmount) || 0));
  const discount = {
    type: rental.discountType || 'NOMINAL',
    value: Number(rental.discountValue || 0),
    amount: Number(rental.discountAmount || 0),
  };

  return {
    id: rental.id,
    customerId: rental.customerId || undefined,
    customer: {
      name: rental.customerName,
      phone: rental.customerPhone,
      address: rental.customer?.address || '',
      guarantee: rental.guarantee,
      guaranteeOther: rental.guaranteeOther || '',
      idNumber: rental.idNumber || '',
      identityCardHeld: rental.identityCardHeld !== false,
    },
    items: rental.items.map((item) => ({
      id: item.itemId,
      name: item.itemName,
      category: item.categoryName,
      price: item.price,
      qty: item.qty,
      notes: item.notes || '',
    })),
    duration: Number(rental.duration),
    subtotal,
    discount,
    total: rental.total,
    payment: {
      status: accounting.paymentStatus,
      method: accounting.latestPaymentMethod,
      paidAmount: accounting.paidAmount,
      remainingAmount: accounting.remainingAmount,
      totalDue: accounting.invoiceTotal,
      records: payments.map(toRentalPaymentDto),
    },
    charges: charges.map(toRentalChargeDto),
    status: rental.status,
    date: rental.date.toISOString(),
    plannedReturnDate: rental.plannedReturnDate ? rental.plannedReturnDate.toISOString() : undefined,
    returnDate: rental.returnDate ? rental.returnDate.toISOString() : undefined,
    returnNotes: rental.returnNotes || '',
    additionalFee: rental.additionalFee,
    finalTotal: rental.finalTotal ?? undefined,
  };
}

function toReturnDto(returnRecord) {
  return {
    id: returnRecord.id,
    rentalId: returnRecord.rentalId,
    customer: {
      name: returnRecord.customerName,
      phone: returnRecord.customerPhone,
    },
    items: Array.isArray(returnRecord.itemsJson) ? returnRecord.itemsJson : [],
    returnDate: returnRecord.returnDate.toISOString(),
    returnNotes: returnRecord.returnNotes || '',
    additionalFee: returnRecord.additionalFee,
    finalTotal: returnRecord.finalTotal,
  };
}

function toIsoOrNull(value) {
  if (!value) {
    return null;
  }

  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function toCustomerDto(customer) {
  return {
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    address: customer.address || '',
    guarantee: customer.guarantee,
    guaranteeOther: customer.guaranteeOther || '',
    idNumber: customer.idNumber || '',
    rentalCount: Number(customer.rentalCount || 0),
    lastRentalDate: toIsoOrNull(customer.lastRentalDate),
    createdAt: customer.createdAt.toISOString(),
    updatedAt: customer.updatedAt.toISOString(),
  };
}

function toExpenseDto(expense) {
  return {
    id: expense.id,
    tenantId: expense.tenantId,
    branchId: expense.branchId,
    date: expense.date.toISOString(),
    category: expense.category,
    description: expense.description,
    amount: Number(expense.amount || 0),
    paymentMethod: expense.paymentMethod || 'TUNAI',
    notes: expense.notes || '',
    createdAt: expense.createdAt.toISOString(),
    updatedAt: expense.updatedAt.toISOString(),
  };
}

function normalizeLines(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((line) => String(line || '').trim())
    .filter(Boolean);
}

function toTenantSettingsDto(settings) {
  const rentalDayCountMode = String(settings.rentalDayCountMode || DEFAULT_TENANT_SETTINGS.rentalDayCountMode)
    .trim()
    .toUpperCase();
  const normalizedMode = RENTAL_DAY_COUNT_MODES.has(rentalDayCountMode)
    ? rentalDayCountMode
    : DEFAULT_TENANT_SETTINGS.rentalDayCountMode;
  const rentalCutoffHour = Number.isInteger(settings.rentalCutoffHour)
    ? Math.min(23, Math.max(0, settings.rentalCutoffHour))
    : DEFAULT_TENANT_SETTINGS.rentalCutoffHour;
  const rentalCutoffMinute = Number.isInteger(settings.rentalCutoffMinute)
    ? Math.min(59, Math.max(0, settings.rentalCutoffMinute))
    : DEFAULT_TENANT_SETTINGS.rentalCutoffMinute;
  const financialClosingDay = Number.isInteger(settings.financialClosingDay)
    ? Math.min(31, Math.max(1, settings.financialClosingDay))
    : DEFAULT_TENANT_SETTINGS.financialClosingDay;

  return {
    tenantId: settings.tenantId,
    storeName: settings.storeName,
    dashboardName: settings.dashboardName || DEFAULT_TENANT_SETTINGS.dashboardName,
    addressLines: normalizeLines(settings.addressLines),
    phone: settings.phone || '',
    legalFooterLines: normalizeLines(settings.legalFooterLines),
    timezone: settings.timezone || DEFAULT_TENANT_SETTINGS.timezone,
    currency: settings.currency || DEFAULT_TENANT_SETTINGS.currency,
    rentalDayCountMode: normalizedMode,
    rentalCutoffHour,
    rentalCutoffMinute,
    financialClosingDay,
    createdAt: settings.createdAt.toISOString(),
    updatedAt: settings.updatedAt.toISOString(),
  };
}

function parseIsoDate(value, fieldName) {
  const raw = String(value || '').trim();
  if (!raw) {
    return null;
  }

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`${fieldName} is invalid`);
  }

  return parsed;
}

function parseOptionalIsoDate(value, fieldName) {
  if (value == null) {
    return null;
  }

  return parseIsoDate(value, fieldName);
}

function normalizePlanPricePeriod(rawPeriod) {
  const normalized = String(rawPeriod || 'monthly').trim().toLowerCase();
  if (!PLAN_PRICE_PERIODS.has(normalized)) {
    throw new Error('Plan price period is invalid');
  }

  return normalized;
}

function normalizePlanStatus(rawStatus) {
  const normalized = String(rawStatus || 'active').trim().toLowerCase();
  if (!PLAN_STATUSES.has(normalized)) {
    throw new Error('Plan status is invalid');
  }

  return normalized;
}

function normalizeSubscriptionStatus(rawStatus) {
  const normalized = String(rawStatus || 'trial').trim().toLowerCase();
  if (!SUBSCRIPTION_STATUSES.has(normalized)) {
    throw new Error('Subscription status is invalid');
  }

  return normalized;
}

function normalizePlanFeatureValueType(rawValueType) {
  const normalized = String(rawValueType || 'integer').trim().toLowerCase();
  if (!PLAN_FEATURE_VALUE_TYPES.has(normalized)) {
    throw new Error('Plan feature value type is invalid');
  }

  return normalized;
}

function normalizePlanFeaturesInput(features) {
  const safeFeatures = Array.isArray(features) ? features : [];
  const seenKeys = new Set();

  return safeFeatures.map((feature, index) => {
    const key = String(feature?.key || '').trim();
    if (!key) {
      throw new Error(`Plan feature key is required at index ${index}`);
    }

    if (seenKeys.has(key)) {
      throw new Error(`Plan feature key must be unique: ${key}`);
    }
    seenKeys.add(key);

    const valueType = normalizePlanFeatureValueType(feature?.valueType);
    const rawValue = feature?.value;
    let valueJson;

    if (valueType === 'boolean') {
      if (typeof rawValue !== 'boolean') {
        throw new Error(`Plan feature ${key} must be boolean`);
      }
      valueJson = rawValue;
    } else if (valueType === 'integer') {
      const parsed = Number(rawValue);
      if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
        throw new Error(`Plan feature ${key} must be integer`);
      }
      valueJson = parsed;
    } else if (valueType === 'string') {
      valueJson = String(rawValue ?? '').trim();
    } else {
      valueJson = rawValue ?? null;
    }

    return {
      key,
      valueType,
      valueJson,
    };
  });
}

function normalizeRentalDayCountMode(rawMode) {
  const mode = String(rawMode || DEFAULT_TENANT_SETTINGS.rentalDayCountMode)
    .trim()
    .toUpperCase();
  return RENTAL_DAY_COUNT_MODES.has(mode)
    ? mode
    : DEFAULT_TENANT_SETTINGS.rentalDayCountMode;
}

function normalizeCutoffHour(rawHour) {
  const parsed = Number(rawHour);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_TENANT_SETTINGS.rentalCutoffHour;
  }

  return Math.min(23, Math.max(0, Math.trunc(parsed)));
}

function normalizeCutoffMinute(rawMinute) {
  const parsed = Number(rawMinute);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_TENANT_SETTINGS.rentalCutoffMinute;
  }

  return Math.min(59, Math.max(0, Math.trunc(parsed)));
}

function normalizeFinancialClosingDay(rawDay) {
  const parsed = Number(rawDay);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_TENANT_SETTINGS.financialClosingDay;
  }

  return Math.min(31, Math.max(1, Math.trunc(parsed)));
}

function toBranchSettingsDto(settings) {
  return {
    branchId: settings.branchId,
    storeName: settings.storeName || '',
    addressLines: normalizeLines(settings.addressLines),
    phone: settings.phone || '',
    legalFooterLines: normalizeLines(settings.legalFooterLines),
    createdAt: settings.createdAt.toISOString(),
    updatedAt: settings.updatedAt.toISOString(),
  };
}

function toBranchDto(branch) {
  return {
    id: branch.id,
    tenantId: branch.tenantId,
    code: branch.code,
    name: branch.name,
    status: branch.status,
    createdAt: branch.createdAt.toISOString(),
    updatedAt: branch.updatedAt.toISOString(),
  };
}

function toTenantMembershipDto(membership) {
  return {
    id: membership.id,
    userId: membership.userId,
    tenantId: membership.tenantId,
    username: membership.user?.username || '',
    role: membership.role,
    status: membership.status,
    createdAt: membership.createdAt.toISOString(),
    updatedAt: membership.updatedAt.toISOString(),
  };
}

function toTenantDto(tenant, { membership } = {}) {
  const ownerUsernames = Array.isArray(tenant.memberships)
    ? tenant.memberships
      .filter((membership) => String(membership?.role || '').trim().toLowerCase() === 'owner')
      .map((membership) => String(membership?.user?.username || '').trim())
      .filter(Boolean)
    : [];

  return {
    id: tenant.id,
    slug: tenant.slug,
    name: tenant.name,
    status: tenant.status,
    ownerUsernames,
    membershipRole: membership?.role || null,
    membershipStatus: membership?.status || null,
    branchCount: typeof tenant?._count?.branches === 'number' ? tenant._count.branches : undefined,
    membershipCount: typeof tenant?._count?.memberships === 'number' ? tenant._count.memberships : undefined,
    subscription: tenant.subscription ? toTenantSubscriptionDto(tenant.subscription) : null,
    createdAt: tenant.createdAt.toISOString(),
    updatedAt: tenant.updatedAt.toISOString(),
  };
}

function toBranchAccessDto(access) {
  return {
    id: access.id,
    userId: access.userId,
    username: access.user?.username || '',
    branchId: access.branchId,
    branchCode: access.branch?.code || '',
    branchName: access.branch?.name || '',
    role: access.role,
    createdAt: access.createdAt.toISOString(),
  };
}

function toPlanFeatureDto(feature) {
  return {
    id: feature.id,
    key: feature.key,
    valueType: feature.valueType,
    value: feature.valueJson,
    createdAt: feature.createdAt.toISOString(),
    updatedAt: feature.updatedAt.toISOString(),
  };
}

function toPlanDto(plan) {
  return {
    id: plan.id,
    code: plan.code,
    name: plan.name,
    description: plan.description || '',
    priceAmount: plan.priceAmount,
    pricePeriod: plan.pricePeriod,
    status: plan.status,
    features: Array.isArray(plan.features)
      ? [...plan.features]
        .sort((left, right) => left.key.localeCompare(right.key))
        .map(toPlanFeatureDto)
      : [],
    tenantCount: typeof plan?._count?.subscriptions === 'number' ? plan._count.subscriptions : undefined,
    createdAt: plan.createdAt.toISOString(),
    updatedAt: plan.updatedAt.toISOString(),
  };
}

function toTenantSubscriptionDto(subscription) {
  return {
    id: subscription.id,
    tenantId: subscription.tenantId,
    planId: subscription.planId,
    status: subscription.status,
    startsAt: subscription.startsAt.toISOString(),
    endsAt: subscription.endsAt ? subscription.endsAt.toISOString() : null,
    graceEndsAt: subscription.graceEndsAt ? subscription.graceEndsAt.toISOString() : null,
    billingNotes: subscription.billingNotes || '',
    plan: subscription.plan ? toPlanDto(subscription.plan) : null,
    createdAt: subscription.createdAt.toISOString(),
    updatedAt: subscription.updatedAt.toISOString(),
  };
}

function toTenantSubscriptionSummaryDto(tenant) {
  return {
    tenantId: tenant.id,
    tenantSlug: tenant.slug,
    tenantName: tenant.name,
    tenantStatus: tenant.status,
    tenantCreatedAt: tenant.createdAt.toISOString(),
    tenantUpdatedAt: tenant.updatedAt.toISOString(),
    subscription: tenant.subscription ? toTenantSubscriptionDto(tenant.subscription) : null,
  };
}

function toQuotaSummary(used, limit) {
  const normalizedUsed = Number.isFinite(Number(used)) ? Math.max(0, Number(used)) : 0;
  const normalizedLimit = Number.isFinite(Number(limit)) ? Number(limit) : 0;
  const isLimited = normalizedLimit > 0;

  return {
    used: normalizedUsed,
    limit: isLimited ? normalizedLimit : null,
    remaining: isLimited ? Math.max(0, normalizedLimit - normalizedUsed) : null,
    isUnlimited: !isLimited,
  };
}

async function ensureDefaultPlanCatalog(tx) {
  for (const planDefinition of DEFAULT_PLAN_CATALOG) {
    const plan = await tx.plan.upsert({
      where: { code: planDefinition.code },
      update: {},
      create: {
        code: planDefinition.code,
        name: planDefinition.name,
        description: planDefinition.description,
        priceAmount: planDefinition.priceAmount,
        pricePeriod: planDefinition.pricePeriod,
        status: planDefinition.status,
      },
    });

    const features = normalizePlanFeaturesInput(planDefinition.features);
    for (const feature of features) {
      await tx.planFeature.upsert({
        where: {
          planId_key: {
            planId: plan.id,
            key: feature.key,
          },
        },
        update: {},
        create: {
          planId: plan.id,
          key: feature.key,
          valueType: feature.valueType,
          valueJson: feature.valueJson,
        },
      });
    }
  }
}

async function getPlanByCode(tx, planCode) {
  const normalizedCode = normalizePlanCode(planCode);
  if (!normalizedCode) {
    throw new Error('Plan code is required');
  }

  await ensureDefaultPlanCatalog(tx);
  const plan = await tx.plan.findUnique({
    where: { code: normalizedCode },
  });

  if (!plan) {
    throw new Error('Plan not found');
  }

  return plan;
}

async function ensureTenantSubscriptionForTenant(tx, tenantId, options = {}) {
  const targetTenantId = String(tenantId || '').trim();
  if (!targetTenantId) {
    throw new Error('Tenant id is required');
  }

  const plan = options.planId
    ? await tx.plan.findUnique({ where: { id: options.planId } })
    : await getPlanByCode(tx, options.planCode || 'basic');

  if (!plan) {
    throw new Error('Plan not found');
  }

  const subscriptionStatus = normalizeSubscriptionStatus(
    options.status || 'trial',
  );

  return tx.tenantSubscription.upsert({
    where: { tenantId: targetTenantId },
    update: {
      ...(options.forcePlanUpdate ? { planId: plan.id } : {}),
      ...(options.forceStatusUpdate ? { status: subscriptionStatus } : {}),
      ...(options.startsAt instanceof Date ? { startsAt: options.startsAt } : {}),
      ...(Object.prototype.hasOwnProperty.call(options, 'endsAt') ? { endsAt: options.endsAt } : {}),
      ...(Object.prototype.hasOwnProperty.call(options, 'graceEndsAt') ? { graceEndsAt: options.graceEndsAt } : {}),
      ...(Object.prototype.hasOwnProperty.call(options, 'billingNotes') ? { billingNotes: options.billingNotes } : {}),
    },
    create: {
      tenantId: targetTenantId,
      planId: plan.id,
      status: subscriptionStatus,
      startsAt: options.startsAt instanceof Date ? options.startsAt : new Date(),
      ...(options.endsAt instanceof Date ? { endsAt: options.endsAt } : {}),
      ...(options.graceEndsAt instanceof Date ? { graceEndsAt: options.graceEndsAt } : {}),
      ...(typeof options.billingNotes === 'string' ? { billingNotes: options.billingNotes } : {}),
    },
  });
}

async function ensureDefaultTenantAndBranch(tx) {
  const tenant = await tx.tenant.upsert({
    where: { slug: DEFAULT_TENANT_SLUG },
    update: {},
    create: {
      slug: DEFAULT_TENANT_SLUG,
      name: DEFAULT_TENANT_NAME,
      status: 'active',
    },
  });

  await tx.branch.upsert({
    where: {
      tenantId_code: {
        tenantId: tenant.id,
        code: DEFAULT_BRANCH_CODE,
      },
    },
    update: {},
    create: {
      tenantId: tenant.id,
      code: DEFAULT_BRANCH_CODE,
      name: DEFAULT_BRANCH_NAME,
      status: 'active',
    },
  });

  await tx.tenantSettings.upsert({
    where: { tenantId: tenant.id },
    update: {},
    create: {
      tenantId: tenant.id,
      storeName: DEFAULT_TENANT_SETTINGS.storeName,
      dashboardName: DEFAULT_TENANT_SETTINGS.dashboardName,
      addressLines: DEFAULT_TENANT_SETTINGS.addressLines,
      phone: DEFAULT_TENANT_SETTINGS.phone,
      legalFooterLines: DEFAULT_TENANT_SETTINGS.legalFooterLines,
      timezone: DEFAULT_TENANT_SETTINGS.timezone,
      currency: DEFAULT_TENANT_SETTINGS.currency,
      rentalDayCountMode: DEFAULT_TENANT_SETTINGS.rentalDayCountMode,
      rentalCutoffHour: DEFAULT_TENANT_SETTINGS.rentalCutoffHour,
      rentalCutoffMinute: DEFAULT_TENANT_SETTINGS.rentalCutoffMinute,
    },
  });

  return tenant;
}

export async function initDatabase(env) {
  await prisma.$connect();
  const adminPasswordHash = await hashPassword(env.adminPassword, env.passwordPepper);

  await prisma.$transaction(async (tx) => {
    const defaultTenant = await ensureDefaultTenantAndBranch(tx);
    await ensureDefaultPlanCatalog(tx);

    const adminUser = await tx.user.upsert({
      where: { username: env.adminUsername },
      update: {
        role: 'superuser',
      },
      create: {
        username: env.adminUsername,
        passwordHash: adminPasswordHash,
        role: 'superuser',
      },
    });

    await tx.userMembership.upsert({
      where: {
        userId_tenantId: {
          userId: adminUser.id,
          tenantId: defaultTenant.id,
        },
      },
      update: {
        role: 'owner',
        status: 'active',
      },
      create: {
        userId: adminUser.id,
        tenantId: defaultTenant.id,
        role: 'owner',
        status: 'active',
      },
    });

    await ensureTenantSubscriptionForTenant(tx, defaultTenant.id, {
      planCode: 'basic',
      status: 'active',
    });

    for (const categoryName of DEFAULT_CATEGORIES) {
      await tx.category.upsert({
        where: {
          tenantId_name: {
            tenantId: defaultTenant.id,
            name: categoryName,
          },
        },
        update: {},
        create: {
          name: categoryName,
          tenantId: defaultTenant.id,
        },
      });
    }
  });
}

export async function listCategories(context) {
  const categories = await prisma.category.findMany({
    where: withTenantScope({}, context),
    orderBy: { name: 'asc' },
  });

  return categories.map((category) => category.name);
}

export async function createCategory(name, context) {
  const tenantId = requireTenantId(context);
  const normalized = String(name || '').trim();
  if (!normalized) {
    throw new Error('Category name is required');
  }

  const exists = await prisma.category.findFirst({
    where: withTenantScope({
      name: {
        equals: normalized,
        mode: 'insensitive',
      },
    }, context),
  });

  if (exists) {
    throw new Error('Category already exists');
  }

  const created = await prisma.category.create({
    data: {
      name: normalized,
      tenantId,
    },
  });

  return created.name;
}

export async function deleteCategory(name, context) {
  const normalized = String(name || '').trim();

  const existing = await prisma.category.findFirst({
    where: withTenantScope({
      name: {
        equals: normalized,
        mode: 'insensitive',
      },
    }, context),
  });

  if (!existing) {
    throw new Error('Category not found');
  }

  const itemCount = await prisma.item.count({
    where: withTenantBranchScope({ categoryId: existing.id }, context),
  });

  if (itemCount > 0) {
    throw new Error('Category is used by existing items');
  }

  await prisma.category.delete({
    where: { id: existing.id },
  });

  return existing.name;
}

export async function listItems(context) {
  const items = await prisma.item.findMany({
    where: withTenantBranchScope({ archivedAt: null }, context),
    include: { category: true },
    orderBy: { createdAt: 'asc' },
  });

  return items.map(toItemDto);
}

function itemArchiveWhere(rawStatus = 'active') {
  const status = String(rawStatus || 'active').trim().toLowerCase();
  if (status === 'active') return { archivedAt: null };
  if (status === 'archived') return { archivedAt: { not: null } };
  if (status === 'all') return {};
  throw new Error('Item status is invalid');
}

export async function listItemsPage({ query, cursor, limit = 50, status = 'active' } = {}, context) {
  const keyword = String(query || '').trim();
  const pageSize = Math.min(100, Math.max(1, Math.trunc(Number(limit) || 50)));
  const where = withTenantBranchScope({
    ...itemArchiveWhere(status),
    ...(keyword ? {
      OR: [
        { name: { contains: keyword, mode: 'insensitive' } },
        { category: { name: { contains: keyword, mode: 'insensitive' } } },
      ],
    } : {}),
  }, context);
  const items = await prisma.item.findMany({
    where,
    ...(cursor ? { cursor: { id: String(cursor) }, skip: 1 } : {}),
    take: pageSize + 1,
    include: { category: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const hasNextPage = items.length > pageSize;
  const pageItems = hasNextPage ? items.slice(0, pageSize) : items;

  return {
    items: pageItems.map(toItemDto),
    nextCursor: hasNextPage ? pageItems.at(-1)?.id || null : null,
  };
}

export async function createItem(payload, context) {
  const tenantId = requireTenantId(context);
  const branchId = String(context?.branchId || '').trim() || null;
  const name = String(payload?.name || '').trim();
  const categoryName = String(payload?.category || '').trim();
  const stock = Number(payload?.stock);
  const price = Number(payload?.price);

  if (!name) {
    throw new Error('Item name is required');
  }

  if (!categoryName) {
    throw new Error('Item category is required');
  }

  if (!Number.isFinite(stock) || stock < 0) {
    throw new Error('Stock must be a number >= 0');
  }

  if (!Number.isFinite(price) || price < 0) {
    throw new Error('Price must be a number >= 0');
  }

  await assertTenantCanCreateItem(tenantId);

  const category = await prisma.category.findFirst({
    where: withTenantScope({
      name: {
        equals: categoryName,
        mode: 'insensitive',
      },
    }, context),
  });

  if (!category) {
    throw new Error('Category does not exist');
  }

  const item = await prisma.item.create({
    data: {
      ...(payload?.id ? { id: String(payload.id) } : {}),
      name,
      categoryId: category.id,
      tenantId,
      branchId,
      stock,
      price,
      image: payload?.image || '',
    },
    include: { category: true },
  });

  return toItemDto(item);
}

export async function updateItem(id, payload, context) {
  const tenantId = requireTenantId(context);
  const branchId = String(context?.branchId || '').trim() || null;
  const targetId = String(id);

  const existing = await prisma.item.findUnique({
    where: { id: targetId },
  });

  if (!existing) {
    throw new Error('Item not found');
  }

  if (context?.tenantId && existing.tenantId && existing.tenantId !== context.tenantId) {
    throw new Error('Forbidden');
  }

  if (context?.branchId && existing.branchId && existing.branchId !== context.branchId) {
    throw new Error('Forbidden');
  }

  const name = String(payload?.name || '').trim();
  const categoryName = String(payload?.category || '').trim();
  const stock = Number(payload?.stock);
  const price = Number(payload?.price);
  const expectedUpdatedAt = new Date(payload?.expectedUpdatedAt);

  if (!name) {
    throw new Error('Item name is required');
  }

  if (!categoryName) {
    throw new Error('Item category is required');
  }

  if (!Number.isFinite(stock) || stock < 0) {
    throw new Error('Stock must be a number >= 0');
  }

  if (!Number.isFinite(price) || price < 0) {
    throw new Error('Price must be a number >= 0');
  }

  const category = await prisma.category.findFirst({
    where: withTenantScope({
      name: {
        equals: categoryName,
        mode: 'insensitive',
      },
    }, context),
  });

  if (!category) {
    throw new Error('Category does not exist');
  }

  const updateResult = await prisma.item.updateMany({
    where: withTenantBranchScope({
      id: targetId,
      archivedAt: null,
      updatedAt: expectedUpdatedAt,
    }, context),
    data: {
      name,
      categoryId: category.id,
      tenantId,
      branchId,
      stock,
      price,
      image: payload?.image || '',
    },
  });

  if (updateResult.count !== 1) {
    throw new Error('Item changed after it was loaded. Refresh and try again');
  }

  const updated = await prisma.item.findUnique({
    where: { id: targetId },
    include: { category: true },
  });

  if (!updated) {
    throw new Error('Item not found');
  }

  return toItemDto(updated);
}

async function findScopedItem(id, context) {
  const targetId = String(id);

  const existing = await prisma.item.findUnique({
    where: { id: targetId },
    include: { category: true },
  });

  if (!existing) {
    throw new Error('Item not found');
  }

  if (context?.tenantId && existing.tenantId && existing.tenantId !== context.tenantId) {
    throw new Error('Forbidden');
  }

  if (context?.branchId && existing.branchId && existing.branchId !== context.branchId) {
    throw new Error('Forbidden');
  }

  return existing;
}

export async function archiveItem(id, context) {
  const existing = await findScopedItem(id, context);
  const actorUserId = String(context?.actorUserId || '').trim();
  if (!actorUserId) {
    throw new Error('Actor user id is required');
  }

  if (existing.archivedAt) {
    return toItemDto(existing);
  }

  return prisma.$transaction(async (tx) => {
    const archivedAt = new Date();
    const claimed = await tx.item.updateMany({
      where: { id: existing.id, archivedAt: null },
      data: { archivedAt },
    });

    if (claimed.count === 1) {
      await tx.auditLog.create({
        data: {
          actorUserId,
          tenantId: context.tenantId,
          branchId: context.branchId,
          action: 'item.archive',
          targetType: 'item',
          targetId: existing.id,
          snapshotBefore: toItemDto(existing),
        },
      });
    }

    const archived = await tx.item.findUnique({
      where: { id: existing.id },
      include: { category: true },
    });

    return toItemDto(archived);
  });
}

export async function restoreItem(id, context) {
  const existing = await findScopedItem(id, context);
  const actorUserId = String(context?.actorUserId || '').trim();
  if (!actorUserId) {
    throw new Error('Actor user id is required');
  }

  if (!existing.archivedAt) {
    return toItemDto(existing);
  }

  return prisma.$transaction(async (tx) => {
    const claimed = await tx.item.updateMany({
      where: { id: existing.id, archivedAt: { not: null } },
      data: { archivedAt: null },
    });

    if (claimed.count === 1) {
      await tx.auditLog.create({
        data: {
          actorUserId,
          tenantId: context.tenantId,
          branchId: context.branchId,
          action: 'item.restore',
          targetType: 'item',
          targetId: existing.id,
          snapshotBefore: toItemDto(existing),
        },
      });
    }

    const restored = await tx.item.findUnique({
      where: { id: existing.id },
      include: { category: true },
    });

    return toItemDto(restored);
  });
}

export async function listRentals({ status } = {}, context) {
  const where = withTenantBranchScope({
    deletedAt: null,
    ...(status ? { status } : {}),
  }, context, { includeBranchNull: false });

  const rentals = await prisma.rental.findMany({
    where,
    include: RENTAL_RELATIONS_INCLUDE,
    orderBy: { date: 'asc' },
  });

  return rentals.map(toRentalDto);
}

export async function listRentalCalendar({ startDate, endDate, search, status } = {}, context) {
  const startAt = parseJakartaDateBoundary(startDate, 'start');
  const endAt = parseJakartaDateBoundary(endDate, 'end');

  if (!startAt || !endAt) {
    throw new Error('Calendar range requires startDate and endDate');
  }
  if (startAt > endAt) {
    throw new Error('Calendar range is invalid');
  }

  const normalizedSearch = String(search || '').trim();
  const normalizedStatus = String(status || '').trim().toLowerCase();
  const searchFilter = normalizedSearch
    ? {
        OR: [
          { id: { contains: normalizedSearch, mode: 'insensitive' } },
          { customerName: { contains: normalizedSearch, mode: 'insensitive' } },
          { customerPhone: { contains: normalizedSearch, mode: 'insensitive' } },
          { items: { some: { itemName: { contains: normalizedSearch, mode: 'insensitive' } } } },
        ],
      }
    : {};
  const paymentFilter = normalizedStatus === 'unpaid'
    ? { paymentStatus: { in: ['BELUM_BAYAR', 'SEBAGIAN'] } }
    : {};
  const rangeConditions = [
    { date: { lte: endAt } },
    {
      OR: [
        { plannedReturnDate: { gte: startAt } },
        { plannedReturnDate: null, date: { gte: startAt } },
      ],
    },
  ];
  const where = withTenantBranchScope({
    deletedAt: null,
    status: 'Active',
    AND: [
      ...rangeConditions,
      ...(normalizedSearch ? [searchFilter] : []),
    ],
    ...paymentFilter,
  }, context, { includeBranchNull: false });

  const rentals = await prisma.rental.findMany({
    where,
    include: RENTAL_RELATIONS_INCLUDE,
    orderBy: [{ plannedReturnDate: 'asc' }, { id: 'desc' }],
  });

  return rentals.map(toRentalDto);
}

function parseJakartaDateBoundary(value, boundary) {
  const dateKey = String(value || '').trim();
  if (!dateKey) {
    return null;
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw new Error('Date filter must use YYYY-MM-DD');
  }

  const suffix = boundary === 'end' ? 'T23:59:59.999+07:00' : 'T00:00:00.000+07:00';
  const parsed = new Date(`${dateKey}${suffix}`);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Date filter is invalid');
  }

  return parsed;
}

function getJakartaDateParts(dateValue = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(dateValue);
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  const month = Number(parts.find((part) => part.type === 'month')?.value);
  const day = Number(parts.find((part) => part.type === 'day')?.value);
  return { year, month, day };
}

function toDateKey(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getDaysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

function getCurrentFinancialPeriod(financialClosingDay, now = new Date()) {
  const { year, month, day } = getJakartaDateParts(now);
  const closingDay = Math.min(31, Math.max(1, Number(financialClosingDay) || 31));
  const periodMonth = day <= Math.min(closingDay, getDaysInMonth(year, month)) ? month : month + 1;
  const periodYear = periodMonth === 13 ? year + 1 : year;
  const normalizedPeriodMonth = periodMonth === 13 ? 1 : periodMonth;
  const previousMonth = normalizedPeriodMonth === 1 ? 12 : normalizedPeriodMonth - 1;
  const previousYear = normalizedPeriodMonth === 1 ? periodYear - 1 : periodYear;
  const previousClosingDay = Math.min(closingDay, getDaysInMonth(previousYear, previousMonth));
  const currentClosingDay = Math.min(closingDay, getDaysInMonth(periodYear, normalizedPeriodMonth));
  const startDateValue = new Date(previousYear, previousMonth - 1, previousClosingDay);
  startDateValue.setDate(startDateValue.getDate() + 1);

  return {
    monthKey: `${periodYear}-${String(normalizedPeriodMonth).padStart(2, '0')}`,
    startDate: toDateKey(startDateValue.getFullYear(), startDateValue.getMonth() + 1, startDateValue.getDate()),
    endDate: toDateKey(periodYear, normalizedPeriodMonth, currentClosingDay),
  };
}

export async function getDashboardSummary({ recentStatus } = {}, context) {
  const tenantId = requireTenantId(context);
  const tenantSettings = await prisma.tenantSettings.findUnique({
    where: { tenantId },
    select: { financialClosingDay: true },
  });
  const financialPeriod = getCurrentFinancialPeriod(tenantSettings?.financialClosingDay);
  const activeRentalWhere = withTenantBranchScope({
    deletedAt: null,
    status: { notIn: ['Returned', 'returned', 'selesai', 'completed', 'done'] },
  }, context, { includeBranchNull: false });
  const monthlyRentalWhere = withTenantBranchScope({
    deletedAt: null,
    date: {
      gte: parseJakartaDateBoundary(financialPeriod.startDate, 'start'),
      lte: parseJakartaDateBoundary(financialPeriod.endDate, 'end'),
    },
  }, context, { includeBranchNull: false });
  const normalizedRecentStatus = String(recentStatus || '').trim().toLowerCase();
  const recentWhere = normalizedRecentStatus === 'active'
    ? activeRentalWhere
    : normalizedRecentStatus === 'returned'
      ? withTenantBranchScope({
          deletedAt: null,
          status: { in: ['Returned', 'returned', 'selesai', 'completed', 'done'] },
        }, context, { includeBranchNull: false })
      : withTenantBranchScope({ deletedAt: null }, context, { includeBranchNull: false });

  const [stock, activeRentals, itemsOut, finalTotal, originalTotal, recentRentals] = await Promise.all([
    prisma.item.aggregate({
      where: withTenantBranchScope({ archivedAt: null }, context),
      _sum: { stock: true },
    }),
    prisma.rental.count({ where: activeRentalWhere }),
    prisma.rentalItem.aggregate({
      where: { rental: activeRentalWhere },
      _sum: { qty: true },
    }),
    prisma.rental.aggregate({
      where: { ...monthlyRentalWhere, finalTotal: { not: null } },
      _sum: { finalTotal: true },
    }),
    prisma.rental.aggregate({
      where: { ...monthlyRentalWhere, finalTotal: null },
      _sum: { total: true },
    }),
    prisma.rental.findMany({
      where: recentWhere,
      include: RENTAL_RELATIONS_INCLUDE,
      take: 5,
      orderBy: normalizedRecentStatus === 'active'
        ? [{ plannedReturnDate: 'asc' }, { id: 'desc' }]
        : [{ date: 'desc' }, { id: 'desc' }],
    }),
  ]);

  return {
    period: financialPeriod,
    stats: {
      availableStock: Number(stock._sum.stock || 0),
      activeRentals,
      itemsOut: Number(itemsOut._sum.qty || 0),
      revenue: Number(finalTotal._sum.finalTotal || 0) + Number(originalTotal._sum.total || 0),
    },
    recentRentals: recentRentals.map(toRentalDto),
  };
}

function getRentalInvoiceAmount(rental) {
  return Math.max(0, Number(rental?.finalTotal ?? rental?.total ?? 0) || 0);
}

async function getFinancialRecapSummary({ startDate, endDate } = {}, context) {
  const startAt = parseJakartaDateBoundary(startDate, 'start');
  const endAt = parseJakartaDateBoundary(endDate, 'end');
  const date = {
    ...(startAt ? { gte: startAt } : {}),
    ...(endAt ? { lte: endAt } : {}),
  };
  const where = withTenantBranchScope({
    deletedAt: null,
    ...(Object.keys(date).length > 0 ? { date } : {}),
  }, context, { includeBranchNull: false });
  const expenseWhere = withTenantBranchScope({
    deletedAt: null,
    ...(Object.keys(date).length > 0 ? { date } : {}),
  }, context, { includeBranchNull: false });
  const tenantRentalWhere = withTenantBranchScope({ deletedAt: null }, context, { includeBranchNull: false });
  const paymentPeriodWhere = withTenantBranchScope({
    rental: { deletedAt: null },
    ...(Object.keys(date).length > 0 ? { paidAt: date } : {}),
  }, context, { includeBranchNull: false });
  const rentalPaymentsWhere = withTenantBranchScope({ rental: where }, context, { includeBranchNull: false });
  const [rentals, rentalItems, expenses, tenantRentalDates, periodPayments, rentalPayments] = await Promise.all([
    prisma.rental.findMany({
      where,
      select: {
        id: true,
        date: true,
        total: true,
        finalTotal: true,
        paymentStatus: true,
        paidAmount: true,
        paymentMethod: true,
      },
    }),
    prisma.rentalItem.findMany({
      where: { rental: where },
      select: {
        itemName: true,
        categoryName: true,
        price: true,
        qty: true,
        rental: { select: { duration: true } },
      },
    }),
    prisma.expense.findMany({
      where: expenseWhere,
      select: {
        category: true,
        amount: true,
      },
    }),
    prisma.rental.findMany({
      where: tenantRentalWhere,
      select: { date: true },
    }),
    prisma.rentalPayment.findMany({
      where: paymentPeriodWhere,
      select: { rentalId: true, amount: true, method: true, paidAt: true },
    }),
    prisma.rentalPayment.findMany({
      where: rentalPaymentsWhere,
      select: { rentalId: true, amount: true, method: true, paidAt: true },
    }),
  ]);

  const methodBuckets = new Map();
  const monthBuckets = new Map();
  const paymentsByRental = new Map();
  for (const payment of rentalPayments) {
    const rows = paymentsByRental.get(payment.rentalId) || [];
    rows.push(payment);
    paymentsByRental.set(payment.rentalId, rows);
  }
  let invoiceRevenue = 0;
  let cashReceived = 0;
  let receivables = 0;

  for (const rental of rentals) {
    const amount = getRentalInvoiceAmount(rental);
    invoiceRevenue += amount;
    const rows = paymentsByRental.get(rental.id);
    const effectiveRows = rows?.length > 0 ? rows : getRentalPaymentRows(rental);
    const paidAmount = effectiveRows.reduce((sum, payment) => sum + Math.max(0, Number(payment.amount || 0)), 0);
    receivables += Math.max(0, amount - Math.min(amount, paidAmount));

    const { year, month } = getJakartaDateParts(rental.date);
    const monthKey = `${year}-${String(month).padStart(2, '0')}`;
    const monthBucket = monthBuckets.get(monthKey) || { monthKey, revenue: 0, transactions: 0 };
    monthBucket.revenue += amount;
    monthBucket.transactions += 1;
    monthBuckets.set(monthKey, monthBucket);
  }

  for (const payment of periodPayments) {
    const amount = Math.max(0, Number(payment.amount || 0));
    cashReceived += amount;
    const method = String(payment.method || 'TUNAI').toUpperCase();
    const methodBucket = methodBuckets.get(method) || { method, count: 0, revenue: 0 };
    methodBucket.count += 1;
    methodBucket.revenue += amount;
    methodBuckets.set(method, methodBucket);
  }

  // Old rentals predate RentalPayment. Treat their denormalized payment fields as
  // a single legacy payment only when no ledger row exists for that rental.
  for (const rental of rentals) {
    if (paymentsByRental.has(rental.id)) continue;
    const legacyPayment = getRentalPaymentRows(rental)[0];
    if (!legacyPayment) continue;
    const amount = Math.max(0, Number(legacyPayment.amount || 0));
    cashReceived += amount;
    const method = String(legacyPayment.method || 'TUNAI').toUpperCase();
    const methodBucket = methodBuckets.get(method) || { method, count: 0, revenue: 0 };
    methodBucket.count += 1;
    methodBucket.revenue += amount;
    methodBuckets.set(method, methodBucket);
  }

  const expenseCategoryBuckets = new Map();
  let totalExpenses = 0;
  for (const expense of expenses) {
    const amount = Math.max(0, Number(expense.amount || 0));
    totalExpenses += amount;
    const category = String(expense.category || 'Lainnya').trim() || 'Lainnya';
    const bucket = expenseCategoryBuckets.get(category) || { category, amount: 0, count: 0 };
    bucket.amount += amount;
    bucket.count += 1;
    expenseCategoryBuckets.set(category, bucket);
  }

  const itemBuckets = new Map();
  for (const item of rentalItems) {
    const key = `${item.categoryName || ''}:${item.itemName || ''}`;
    const bucket = itemBuckets.get(key) || {
      key,
      name: item.itemName || '-',
      category: item.categoryName || '',
      qty: 0,
      estimatedRevenue: 0,
    };
    const qty = Math.max(0, Number(item.qty || 0));
    bucket.qty += qty;
    const durationMultiplier = Math.max(0.5, Number(item.rental?.duration || 1));
    bucket.estimatedRevenue += Math.round(Math.max(0, Number(item.price || 0)) * qty * durationMultiplier);
    itemBuckets.set(key, bucket);
  }

  const availableMonths = [...new Set(tenantRentalDates.map((rental) => {
    const { year, month } = getJakartaDateParts(rental.date);
    return `${year}-${String(month).padStart(2, '0')}`;
  }))].sort((a, b) => b.localeCompare(a));

  return {
    startDate: String(startDate || ''),
    endDate: String(endDate || ''),
    totalRevenue: invoiceRevenue,
    invoiceRevenue,
    cashReceived,
    receivables,
    totalExpenses,
    netProfit: cashReceived - totalExpenses,
    profitMargin: cashReceived > 0 ? (cashReceived - totalExpenses) / cashReceived : 0,
    totalTransactions: rentals.length,
    averageTransaction: rentals.length > 0 ? invoiceRevenue / rentals.length : 0,
    methods: [...methodBuckets.values()].sort((a, b) => b.revenue - a.revenue),
    topItems: [...itemBuckets.values()].sort((a, b) => b.estimatedRevenue - a.estimatedRevenue),
    monthlyTrend: [...monthBuckets.values()].sort((a, b) => a.monthKey.localeCompare(b.monthKey)),
    expenseCategories: [...expenseCategoryBuckets.values()].sort((a, b) => b.amount - a.amount),
    availableMonths,
  };
}

export async function getFinancialRecapPage({ startDate, endDate, cursor, limit = 50 } = {}, context) {
  const startAt = parseJakartaDateBoundary(startDate, 'start');
  const endAt = parseJakartaDateBoundary(endDate, 'end');
  const date = {
    ...(startAt ? { gte: startAt } : {}),
    ...(endAt ? { lte: endAt } : {}),
  };
  const where = withTenantBranchScope({
    deletedAt: null,
    ...(Object.keys(date).length > 0 ? { date } : {}),
  }, context, { includeBranchNull: false });
  const pageSize = Math.min(100, Math.max(1, Math.trunc(Number(limit) || 50)));
  const [rentals, summary] = await Promise.all([
    prisma.rental.findMany({
      where,
      ...(cursor ? { cursor: { id: String(cursor) }, skip: 1 } : {}),
      take: pageSize + 1,
      include: RENTAL_RELATIONS_INCLUDE,
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
    }),
    cursor ? Promise.resolve(null) : getFinancialRecapSummary({ startDate, endDate }, context),
  ]);
  const hasNextPage = rentals.length > pageSize;
  const pageRentals = hasNextPage ? rentals.slice(0, pageSize) : rentals;

  return {
    summary,
    items: pageRentals.map(toRentalDto),
    nextCursor: hasNextPage ? pageRentals.at(-1)?.id || null : null,
  };
}

function parseExpenseDate(value) {
  const rawValue = String(value || '').trim();
  if (!rawValue) {
    throw new Error('Expense date is required');
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(rawValue)) {
    return parseJakartaDateBoundary(rawValue, 'start');
  }

  const parsed = new Date(rawValue);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Expense date is invalid');
  }

  return parsed;
}

function normalizeExpensePayload(payload) {
  const paymentMethod = String(payload?.paymentMethod || 'TUNAI').trim().toUpperCase();
  if (!EXPENSE_PAYMENT_METHODS.has(paymentMethod)) {
    throw new Error('Expense payment method is invalid');
  }

  return {
    date: parseExpenseDate(payload?.date),
    category: String(payload?.category || '').trim(),
    description: String(payload?.description || '').trim(),
    amount: Math.max(0, Number(payload?.amount || 0)),
    paymentMethod,
    notes: String(payload?.notes || '').trim(),
  };
}

function buildExpenseWhere({ startDate, endDate, query } = {}, context) {
  const startAt = parseJakartaDateBoundary(startDate, 'start');
  const endAt = parseJakartaDateBoundary(endDate, 'end');
  const date = {
    ...(startAt ? { gte: startAt } : {}),
    ...(endAt ? { lte: endAt } : {}),
  };
  const keyword = String(query || '').trim();

  return withTenantBranchScope({
    deletedAt: null,
    ...(Object.keys(date).length > 0 ? { date } : {}),
    ...(keyword ? {
      OR: [
        { category: { contains: keyword, mode: 'insensitive' } },
        { description: { contains: keyword, mode: 'insensitive' } },
        { notes: { contains: keyword, mode: 'insensitive' } },
      ],
    } : {}),
  }, context, { includeBranchNull: false });
}

async function getExpenseSummary(where) {
  const expenses = await prisma.expense.findMany({
    where,
    select: {
      category: true,
      amount: true,
    },
  });
  const categoryBuckets = new Map();
  let totalExpenses = 0;

  for (const expense of expenses) {
    const amount = Math.max(0, Number(expense.amount || 0));
    totalExpenses += amount;
    const category = String(expense.category || 'Lainnya').trim() || 'Lainnya';
    const bucket = categoryBuckets.get(category) || { category, amount: 0, count: 0 };
    bucket.amount += amount;
    bucket.count += 1;
    categoryBuckets.set(category, bucket);
  }

  return {
    totalExpenses,
    categories: [...categoryBuckets.values()].sort((a, b) => b.amount - a.amount),
  };
}

export async function listExpensesPage({ startDate, endDate, query, cursor, limit = 50 } = {}, context) {
  requireTenantId(context);
  requireBranchId(context);

  const where = buildExpenseWhere({ startDate, endDate, query }, context);
  const summaryWhere = buildExpenseWhere({ startDate, endDate }, context);
  const pageSize = Math.min(100, Math.max(1, Math.trunc(Number(limit) || 50)));
  const [expenses, summary] = await Promise.all([
    prisma.expense.findMany({
      where,
      ...(cursor ? { cursor: { id: String(cursor) }, skip: 1 } : {}),
      take: pageSize + 1,
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
    }),
    cursor ? Promise.resolve(null) : getExpenseSummary(summaryWhere),
  ]);
  const hasNextPage = expenses.length > pageSize;
  const pageExpenses = hasNextPage ? expenses.slice(0, pageSize) : expenses;

  return {
    summary,
    items: pageExpenses.map(toExpenseDto),
    nextCursor: hasNextPage ? pageExpenses.at(-1)?.id || null : null,
  };
}

export async function createExpense(payload, context, userId) {
  const tenantId = requireTenantId(context);
  const branchId = requireBranchId(context);
  const normalizedPayload = normalizeExpensePayload(payload);
  const created = await prisma.expense.create({
    data: {
      ...normalizedPayload,
      tenantId,
      branchId,
      createdByUserId: userId || null,
    },
  });

  return toExpenseDto(created);
}

export async function updateExpense(id, payload, context) {
  const expenseId = String(id || '').trim();
  if (!expenseId) {
    throw new Error('Expense not found');
  }

  const normalizedPayload = normalizeExpensePayload(payload);
  const updated = await prisma.expense.updateMany({
    where: withTenantBranchScope({
      id: expenseId,
      deletedAt: null,
    }, context, { includeBranchNull: false }),
    data: normalizedPayload,
  });

  if (updated.count !== 1) {
    throw new Error('Expense not found');
  }

  const expense = await prisma.expense.findUnique({ where: { id: expenseId } });
  return toExpenseDto(expense);
}

export async function deleteExpense(id, context) {
  const expenseId = String(id || '').trim();
  if (!expenseId) {
    throw new Error('Expense not found');
  }

  const deleted = await prisma.expense.updateMany({
    where: withTenantBranchScope({
      id: expenseId,
      deletedAt: null,
    }, context, { includeBranchNull: false }),
    data: { deletedAt: new Date() },
  });

  if (deleted.count !== 1) {
    throw new Error('Expense not found');
  }

  return { id: expenseId, deleted: true };
}

export async function listRentalHistoryPage({
  status,
  query,
  startDate,
  endDate,
  cursor,
  limit = 50,
} = {}, context) {
  const normalizedStatus = String(status || '').trim();
  const keyword = String(query || '').trim();
  const pageSize = Math.min(100, Math.max(1, Math.trunc(Number(limit) || 50)));
  const startAt = parseJakartaDateBoundary(startDate, 'start');
  const endAt = parseJakartaDateBoundary(endDate, 'end');
  const date = {
    ...(startAt ? { gte: startAt } : {}),
    ...(endAt ? { lte: endAt } : {}),
  };
  const where = withTenantBranchScope({
    deletedAt: null,
    ...(normalizedStatus ? { status: normalizedStatus } : {}),
    ...(Object.keys(date).length > 0 ? { date } : {}),
    ...(keyword ? {
      OR: [
        { id: { contains: keyword, mode: 'insensitive' } },
        { customerName: { contains: keyword, mode: 'insensitive' } },
        { customerPhone: { contains: keyword, mode: 'insensitive' } },
      ],
    } : {}),
  }, context, { includeBranchNull: false });

  const rentals = await prisma.rental.findMany({
    where,
    ...(cursor ? { cursor: { id: String(cursor) }, skip: 1 } : {}),
    take: pageSize + 1,
    include: RENTAL_RELATIONS_INCLUDE,
    orderBy: [{ date: 'desc' }, { id: 'desc' }],
  });

  const hasNextPage = rentals.length > pageSize;
  const pageRentals = hasNextPage ? rentals.slice(0, pageSize) : rentals;
  let summary = null;
  if (!cursor) {
    const [statusCounts, finalTotal, originalTotal] = await Promise.all([
      prisma.rental.groupBy({
        by: ['status'],
        where,
        _count: { id: true },
      }),
      prisma.rental.aggregate({
        where: { ...where, finalTotal: { not: null } },
        _sum: { finalTotal: true },
      }),
      prisma.rental.aggregate({
        where: { ...where, finalTotal: null },
        _sum: { total: true },
      }),
    ]);
    const countByStatus = new Map(statusCounts.map((entry) => [normalizeRentalStatus(entry.status), entry._count.id]));
    summary = {
      totalTransactions: statusCounts.reduce((sum, entry) => sum + entry._count.id, 0),
      activeTransactions: countByStatus.get('active') || 0,
      returnedTransactions: [...countByStatus.entries()]
        .filter(([entryStatus]) => isReturnedRentalStatus(entryStatus))
        .reduce((sum, [, count]) => sum + count, 0),
      totalRevenue: Number(finalTotal._sum.finalTotal || 0) + Number(originalTotal._sum.total || 0),
    };
  }

  return {
    items: pageRentals.map(toRentalDto),
    nextCursor: hasNextPage ? pageRentals.at(-1)?.id || null : null,
    summary,
  };
}

function parseCustomerInput(customerInput, { requireGuaranteeOther = false } = {}) {
  const customer = customerInput || {};
  const customerName = String(customer.name || '').trim();
  const customerPhone = String(customer.phone || '').trim();
  const customerAddress = String(customer.address || '').trim();
  const guarantee = String(customer.guarantee || 'KTP').trim() || 'KTP';
  const guaranteeOther = guarantee === 'Lainnya' ? String(customer.guaranteeOther || '').trim() : '';
  const rawIdNumber = String(customer.idNumber || '').trim();
  const hasExplicitIdNumber = rawIdNumber !== '' && rawIdNumber !== '0';
  const customerIdNumber = hasExplicitIdNumber ? rawIdNumber : null;
  const rentalIdNumber = hasExplicitIdNumber ? rawIdNumber : `RNDM-${Math.floor(100000 + Math.random() * 900000)}`;

  if (!customerName) {
    throw new Error('Customer name is required');
  }

  if (!customerPhone) {
    throw new Error('Customer phone is required');
  }

  if (requireGuaranteeOther && guarantee === 'Lainnya' && !guaranteeOther) {
    throw new Error('guaranteeOther is required when guarantee is Lainnya');
  }

  return {
    customerName,
    customerPhone,
    customerAddress,
    guarantee,
    guaranteeOther,
    customerIdNumber,
    rentalIdNumber,
  };
}

async function upsertBranchCustomer(client, {
  tenantId,
  branchId,
  parsedCustomer,
  clearEmptyIdNumber = false,
}) {
  const scopedWhere = withTenantBranchScope(
    { phone: parsedCustomer.customerPhone },
    { tenantId, branchId },
    { includeBranchNull: false },
  );
  const existingCustomer = await client.customer.findFirst({
    where: scopedWhere,
    orderBy: { createdAt: 'asc' },
  });

  const idNumberUpdate = clearEmptyIdNumber
    ? { idNumber: parsedCustomer.customerIdNumber }
    : (parsedCustomer.customerIdNumber ? { idNumber: parsedCustomer.customerIdNumber } : {});

  if (existingCustomer) {
    return client.customer.update({
      where: { id: existingCustomer.id },
      data: {
        name: parsedCustomer.customerName,
        ...(parsedCustomer.customerAddress ? { address: parsedCustomer.customerAddress } : {}),
        guarantee: parsedCustomer.guarantee,
        guaranteeOther: parsedCustomer.guaranteeOther,
        ...idNumberUpdate,
        tenantId,
        branchId,
      },
    });
  }

  return client.customer.create({
    data: {
      name: parsedCustomer.customerName,
      phone: parsedCustomer.customerPhone,
      ...(clearEmptyIdNumber
        ? { address: parsedCustomer.customerAddress }
        : (parsedCustomer.customerAddress ? { address: parsedCustomer.customerAddress } : {})),
      guarantee: parsedCustomer.guarantee,
      guaranteeOther: parsedCustomer.guaranteeOther,
      ...(parsedCustomer.customerIdNumber ? { idNumber: parsedCustomer.customerIdNumber } : {}),
      tenantId,
      branchId,
    },
  });
}

async function ensureTenantSettings(tx, tenantId) {
  return tx.tenantSettings.upsert({
    where: { tenantId },
    update: {},
    create: {
      tenantId,
      storeName: DEFAULT_TENANT_SETTINGS.storeName,
      dashboardName: DEFAULT_TENANT_SETTINGS.dashboardName,
      addressLines: DEFAULT_TENANT_SETTINGS.addressLines,
      phone: DEFAULT_TENANT_SETTINGS.phone,
      legalFooterLines: DEFAULT_TENANT_SETTINGS.legalFooterLines,
      timezone: DEFAULT_TENANT_SETTINGS.timezone,
      currency: DEFAULT_TENANT_SETTINGS.currency,
      rentalDayCountMode: DEFAULT_TENANT_SETTINGS.rentalDayCountMode,
      rentalCutoffHour: DEFAULT_TENANT_SETTINGS.rentalCutoffHour,
      rentalCutoffMinute: DEFAULT_TENANT_SETTINGS.rentalCutoffMinute,
      financialClosingDay: DEFAULT_TENANT_SETTINGS.financialClosingDay,
    },
  });
}

function resolveRentalSchedule(payload, rentalDayPolicy, defaultStartAt) {
  const startAtInput = parseIsoDate(payload?.rentalStartAt, 'rentalStartAt');
  const endAtInput = parseIsoDate(payload?.rentalEndAt, 'rentalEndAt');
  const rentalStartAt = startAtInput || defaultStartAt;
  const rentalEndAt = endAtInput || null;

  if (rentalEndAt && rentalEndAt <= rentalStartAt) {
    throw new Error('rentalEndAt must be after rentalStartAt');
  }

  let duration;
  if (payload?.duration != null) {
    duration = normalizeHalfDayDuration(payload.duration);
  } else if (rentalEndAt) {
    duration = calculateRentalDurationFromRange(rentalStartAt, rentalEndAt, rentalDayPolicy);
  } else {
    throw new Error('Rental duration or rental end time is required');
  }

  const plannedReturnDate = rentalEndAt || new Date(rentalStartAt.getTime() + (duration * 24 * 60 * 60 * 1000));
  return { rentalStartAt, duration, plannedReturnDate };
}

async function reserveRentalItems(tx, items, { tenantId, branchId }) {
  const normalizedItems = [];
  const itemRequests = new Map();

  for (const inputItem of items) {
    const itemId = String(inputItem.id || '').trim();
    const qty = Number(inputItem.qty);

    if (!itemId) {
      throw new Error('Item id is required');
    }

    if (!Number.isFinite(qty) || qty < 1) {
      throw new Error(`Invalid qty for item ${itemId}`);
    }

    const normalizedQty = Math.trunc(qty);
    const existing = itemRequests.get(itemId);
    if (existing) {
      existing.qty += normalizedQty;
    } else {
      itemRequests.set(itemId, { qty: normalizedQty, notes: inputItem.notes || '' });
    }
  }

  const requestedItemIds = [...itemRequests.keys()];
  const storedItems = await tx.item.findMany({
    where: { id: { in: requestedItemIds } },
    include: { category: true },
  });
  const itemsById = new Map(storedItems.map((item) => [item.id, item]));

  for (const [itemId, request] of itemRequests.entries()) {
    const item = itemsById.get(itemId);
    if (!item) {
      throw new Error(`Item ${itemId} not found`);
    }
    if (item.tenantId && item.tenantId !== tenantId) {
      throw new Error(`Item ${itemId} not available in current tenant`);
    }
    if (item.branchId && item.branchId !== branchId) {
      throw new Error(`Item ${itemId} not available in current branch`);
    }
    if (item.archivedAt) {
      throw new Error(`Item ${item.name} is archived`);
    }

    const decrementResult = await tx.item.updateMany({
      where: withTenantBranchScope({
        id: item.id,
        archivedAt: null,
        stock: { gte: request.qty },
      }, { tenantId, branchId }),
      data: {
        stock: { decrement: request.qty },
      },
    });

    if (decrementResult.count === 0) {
      const latestItem = await tx.item.findUnique({
        where: { id: item.id },
        select: { archivedAt: true },
      });
      if (latestItem?.archivedAt) {
        throw new Error(`Item ${item.name} is archived`);
      }
      throw new Error(`Insufficient stock for ${item.name}`);
    }

    normalizedItems.push({
      itemId: item.id,
      itemName: item.name,
      categoryName: item.category.name,
      price: item.price,
      qty: request.qty,
      notes: request.notes,
    });
  }

  return normalizedItems;
}

export async function createRental(payload, context) {
  const tenantId = requireTenantId(context);
  const branchId = requireBranchId(context);
  const actorUserId = String(context?.actorUserId || '').trim() || null;
  const parsedCustomer = parseCustomerInput(payload?.customer);
  const identityCardHeld = payload?.identityCardHeld !== false;
  const items = Array.isArray(payload?.items) ? payload.items : [];

  if (items.length === 0) {
    throw new Error('Rental items are required');
  }

  await assertTenantCanCreateRental(tenantId);

  const rental = await prisma.$transaction(async (tx) => {
    const tenantSettings = await ensureTenantSettings(tx, tenantId);
    const rentalDayPolicy = resolveRentalDayPolicy(tenantSettings);
    const { rentalStartAt, duration, plannedReturnDate } = resolveRentalSchedule(payload, rentalDayPolicy, new Date());
    const customerRecord = await upsertBranchCustomer(tx, { tenantId, branchId, parsedCustomer });
    const normalizedItems = await reserveRentalItems(tx, items, { tenantId, branchId });
    const pricing = calculateRentalPricing({
      items: normalizedItems,
      duration,
      discountType: payload?.discountType,
      discountValue: payload?.discountValue,
    });
    const total = pricing.total;

    const initialPayment = payload?.initialPayment || {
      status: 'BELUM_BAYAR',
      method: 'TUNAI',
      amount: 0,
      note: '',
    };
    const initialPaymentStatus = String(initialPayment.status || 'BELUM_BAYAR').trim().toUpperCase();
    const initialPaymentMethod = String(initialPayment.method || 'TUNAI').trim().toUpperCase();
    const initialPaymentAmount = Math.max(0, Math.trunc(Number(initialPayment.amount || 0)));
    const hasInitialPayment = initialPaymentStatus !== 'BELUM_BAYAR';

    if (!hasInitialPayment && initialPaymentAmount > 0) {
      throw new Error('Pembayaran nanti tidak boleh memiliki nominal pembayaran.');
    }

    if (hasInitialPayment && initialPaymentAmount <= 0 && (initialPaymentStatus === 'DP' || total > 0)) {
      throw new Error('Nominal pembayaran wajib lebih dari nol.');
    }

    if (hasInitialPayment && initialPaymentAmount > total) {
      throw new Error('Nominal pembayaran melebihi total sewa.');
    }

    if (initialPaymentStatus === 'DP' && initialPaymentAmount >= total) {
      throw new Error('Nominal DP harus lebih kecil dari total sewa.');
    }

    if (initialPaymentStatus === 'LUNAS' && initialPaymentAmount !== total) {
      throw new Error('Nominal pembayaran lunas harus sama dengan total sewa.');
    }

    const initialPaymentAt = initialPayment.paidAt ? new Date(initialPayment.paidAt) : new Date();
    if (hasInitialPayment && Number.isNaN(initialPaymentAt.getTime())) {
      throw new Error('Tanggal pembayaran awal tidak valid.');
    }

    const createdRental = await tx.rental.create({
      data: {
        id: payload?.id || createId('TX'),
        customerId: customerRecord.id,
        tenantId,
        branchId,
        customerName: parsedCustomer.customerName,
        customerPhone: parsedCustomer.customerPhone,
        guarantee: parsedCustomer.guarantee,
        guaranteeOther: parsedCustomer.guaranteeOther,
        idNumber: parsedCustomer.rentalIdNumber,
        identityCardHeld,
        duration,
        subtotal: pricing.subtotal,
        discountType: pricing.discountType,
        discountValue: pricing.discountValue,
        discountAmount: pricing.discountAmount,
        total,
        paymentStatus: total === 0 ? 'LUNAS' : (hasInitialPayment ? (initialPaymentStatus === 'LUNAS' ? 'LUNAS' : 'SEBAGIAN') : 'BELUM_BAYAR'),
        paymentMethod: initialPaymentMethod,
        paidAmount: initialPaymentAmount,
        status: 'Active',
        date: rentalStartAt,
        plannedReturnDate,
        items: {
          create: normalizedItems,
        },
      },
      include: {
        items: true,
      },
    });

    if (hasInitialPayment && initialPaymentAmount > 0) {
      const payment = await tx.rentalPayment.create({
        data: {
          rentalId: createdRental.id,
          tenantId,
          branchId,
          amount: initialPaymentAmount,
          method: initialPaymentMethod,
          paidAt: initialPaymentAt,
          note: String(initialPayment.note || '').trim(),
          idempotencyKey: initialPayment.idempotencyKey,
          createdByUserId: actorUserId,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId,
          tenantId,
          branchId,
          action: 'RENTAL_PAYMENT_CREATED',
          targetType: 'rental',
          targetId: createdRental.id,
          snapshotBefore: {
            before: { paymentStatus: 'BELUM_BAYAR', paidAmount: 0, remainingAmount: total },
            after: {
              paymentStatus: createdRental.paymentStatus,
              paidAmount: initialPaymentAmount,
              remainingAmount: total - initialPaymentAmount,
              createdPayment: { id: payment.id, amount: payment.amount, method: payment.method },
            },
          },
        },
      });
    }

    const rentalWithRelations = await tx.rental.findUnique({
      where: { id: createdRental.id },
      include: RENTAL_RELATIONS_INCLUDE,
    });
    if (actorUserId) {
      await tx.auditLog.create({
        data: {
          actorUserId,
          tenantId,
          branchId,
          action: 'RENTAL_CREATED',
          targetType: 'rental',
          targetId: createdRental.id,
          snapshotBefore: { after: toAuditRentalSnapshot(rentalWithRelations) },
        },
      });
    }
    return rentalWithRelations;
  });

  return toRentalDto(rental);
}

function createHttpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function isSerializationRetryError(error) {
  return error?.code === 'P2034'
    || (error?.code === 'P2010' && String(error?.meta?.code || '') === '40001');
}

async function withSerializableTransaction(operation) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await prisma.$transaction(operation, { isolationLevel: 'Serializable' });
    } catch (error) {
      lastError = error;
      if (!isSerializationRetryError(error) || attempt === 2) throw error;
    }
  }
  throw lastError;
}

async function loadPaymentResult(tx, rentalId, paymentId) {
  const rental = await tx.rental.findUnique({
    where: { id: rentalId },
    include: {
      customer: { select: { address: true } },
      items: { orderBy: { createdAt: 'asc' } },
      payments: { orderBy: { paidAt: 'asc' } },
      charges: { orderBy: { chargedAt: 'asc' } },
    },
  });
  const payment = rental?.payments.find((entry) => entry.id === paymentId);
  if (!rental || !payment) throw createHttpError(404, 'Transaksi sewa tidak ditemukan.');
  return { rental: toRentalDto(rental), payment: toRentalPaymentDto(payment) };
}

export async function recordRentalPayment(rentalId, payload, context) {
  const tenantId = requireTenantId(context);
  const branchId = requireBranchId(context);
  const actorUserId = String(context?.actorUserId || '').trim() || null;
  const targetRentalId = String(rentalId || '').trim();
  const paidAt = payload.paidAt ? new Date(payload.paidAt) : new Date();

  const execute = async () => withSerializableTransaction(async (tx) => {
    const duplicate = await tx.rentalPayment.findFirst({
      where: { tenantId, idempotencyKey: payload.idempotencyKey },
    });
    if (duplicate) {
      if (duplicate.rentalId !== targetRentalId || duplicate.branchId !== branchId) {
        throw createHttpError(409, 'Idempotency key already used.');
      }
      const duplicateRental = await tx.rental.findFirst({
        where: { id: targetRentalId, tenantId, branchId, deletedAt: null },
        select: { id: true },
      });
      if (!duplicateRental) throw createHttpError(404, 'Transaksi sewa tidak ditemukan.');
      return { created: false, ...(await loadPaymentResult(tx, duplicate.rentalId, duplicate.id)) };
    }

    const rental = await tx.rental.findFirst({
      where: { id: targetRentalId, tenantId, branchId, deletedAt: null },
      include: { items: true, payments: true, charges: true, returnRecord: true },
    });
    if (!rental) throw createHttpError(404, 'Transaksi sewa tidak ditemukan.');

    const beforeState = getRentalAccountingState(rental);
    if (payload.amount > beforeState.accounting.remainingAmount) {
      throw createHttpError(409, 'Nominal pembayaran melebihi sisa tagihan.');
    }

    const payment = await tx.rentalPayment.create({
      data: {
        rentalId: rental.id,
        tenantId,
        branchId,
        amount: payload.amount,
        method: payload.method,
        paidAt,
        note: payload.note,
        idempotencyKey: payload.idempotencyKey,
        createdByUserId: actorUserId,
      },
    });
    const nextAccounting = deriveRentalAccounting({
      baseTotal: rental.total,
      charges: beforeState.charges,
      payments: [...beforeState.payments, payment],
    });
    await tx.rental.update({
      where: { id: rental.id },
      data: {
        paymentStatus: nextAccounting.paymentStatus,
        paymentMethod: nextAccounting.latestPaymentMethod,
        paidAmount: nextAccounting.paidAmount,
      },
    });
    await tx.auditLog.create({
      data: {
        actorUserId,
        tenantId,
        branchId,
        action: 'RENTAL_PAYMENT_CREATED',
        targetType: 'rental',
        targetId: rental.id,
        snapshotBefore: {
          before: { payment: beforeState.accounting },
          after: {
            payment: nextAccounting,
            createdPayment: { id: payment.id, amount: payment.amount, method: payment.method, paidAt: payment.paidAt.toISOString() },
          },
        },
      },
    });
    return { created: true, ...(await loadPaymentResult(tx, rental.id, payment.id)) };
  });

  try {
    return await execute();
  } catch (error) {
    if (error?.code !== 'P2002') throw error;
    const authorizedRental = await prisma.rental.findFirst({
      where: { id: targetRentalId, tenantId, branchId, deletedAt: null },
    });
    if (!authorizedRental) throw createHttpError(404, 'Transaksi sewa tidak ditemukan.');
    const duplicate = await prisma.rentalPayment.findFirst({
      where: { tenantId, idempotencyKey: payload.idempotencyKey },
    });
    if (!duplicate || duplicate.rentalId !== targetRentalId || duplicate.branchId !== branchId) {
      throw createHttpError(409, 'Idempotency key already used.');
    }
    return { created: false, ...(await loadPaymentResult(prisma, duplicate.rentalId, duplicate.id)) };
  }
}
export async function updateRental(rentalId, payload, context) {
  const tenantId = requireTenantId(context);
  const branchId = requireBranchId(context);
  const actorUserId = String(context?.actorUserId || '').trim();
  const targetRentalId = String(rentalId || '').trim();
  const editReason = String(payload?.editReason || '').trim();
  const parsedCustomer = parseCustomerInput(payload?.customer);
  const identityCardHeld = payload?.identityCardHeld !== false;
  const items = Array.isArray(payload?.items) ? payload.items : [];

  if (!targetRentalId) {
    throw new Error('Rental not found');
  }

  if (!actorUserId) {
    throw new Error('Actor user id is required');
  }

  if (!editReason) {
    throw new Error('Edit reason is required');
  }

  if (items.length === 0) {
    throw new Error('Rental items are required');
  }

  const result = await withSerializableTransaction(async (tx) => {
    const rental = await tx.rental.findUnique({
      where: { id: targetRentalId },
      include: {
        items: {
          orderBy: { createdAt: 'asc' },
        },
        returnRecord: true,
        payments: { orderBy: { paidAt: 'asc' } },
        charges: { orderBy: { chargedAt: 'asc' } },
      },
    });

    if (!rental) {
      throw new Error('Rental not found');
    }

    if (rental.tenantId !== tenantId || rental.branchId !== branchId) {
      throw new Error('Forbidden');
    }

    if (rental.deletedAt) {
      throw new Error('Rental already deleted');
    }

    if (isReturnedRentalStatus(rental.status) || rental.returnRecord) {
      throw new Error('Rental already returned');
    }

    const activeClaim = await tx.rental.updateMany({
      where: {
        id: rental.id,
        tenantId,
        branchId,
        deletedAt: null,
        returnRecord: { is: null },
        NOT: [...RETURNED_RENTAL_STATUSES].map((status) => ({
          status: {
            equals: status,
            mode: 'insensitive',
          },
        })),
      },
      data: {
        updatedAt: new Date(),
      },
    });

    if (activeClaim.count !== 1) {
      throw new Error('Rental already returned');
    }

    const tenantSettings = await ensureTenantSettings(tx, tenantId);
    const rentalDayPolicy = resolveRentalDayPolicy(tenantSettings);
    const { rentalStartAt, duration, plannedReturnDate } = resolveRentalSchedule(
      payload,
      rentalDayPolicy,
      rental.date || new Date(),
    );
    const beforeSnapshot = toAuditRentalSnapshot(rental);

    for (const rentalItem of rental.items) {
      await tx.item.updateMany({
        where: { id: rentalItem.itemId },
        data: {
          stock: {
            increment: rentalItem.qty,
          },
        },
      });
    }

    const normalizedItems = await reserveRentalItems(tx, items, { tenantId, branchId });
    const customerRecord = await upsertBranchCustomer(tx, {
      tenantId,
      branchId,
      parsedCustomer,
      clearEmptyIdNumber: true,
    });
    const pricing = calculateRentalPricing({
      items: normalizedItems,
      duration,
      discountType: payload?.discountType,
      discountValue: payload?.discountValue,
    });
    const total = pricing.total;
    const paidAmount = rental.payments.reduce((sum, row) => sum + row.amount, 0);
    const chargeAmount = rental.charges.reduce((sum, row) => sum + row.amount, 0);
    const nextInvoiceTotal = total + chargeAmount;
    if (nextInvoiceTotal < paidAmount) {
      throw createHttpError(409, 'Total sewa tidak boleh lebih kecil dari pembayaran yang sudah diterima.');
    }
    const existingAccounting = deriveRentalAccounting({
      baseTotal: total,
      charges: rental.charges,
      payments: rental.payments,
    });
    await tx.rentalItem.deleteMany({
      where: { rentalId: rental.id },
    });

    const updatedRental = await tx.rental.update({
      where: { id: rental.id },
      data: {
        customerId: customerRecord.id,
        customerName: parsedCustomer.customerName,
        customerPhone: parsedCustomer.customerPhone,
        guarantee: parsedCustomer.guarantee,
        guaranteeOther: parsedCustomer.guaranteeOther,
        idNumber: parsedCustomer.rentalIdNumber,
        identityCardHeld,
        duration,
        subtotal: pricing.subtotal,
        discountType: pricing.discountType,
        discountValue: pricing.discountValue,
        discountAmount: pricing.discountAmount,
        total,
        paymentStatus: existingAccounting.paymentStatus,
        paymentMethod: existingAccounting.latestPaymentMethod,
        paidAmount: existingAccounting.paidAmount,
        status: 'Active',
        date: rentalStartAt,
        plannedReturnDate,
        returnDate: null,
        returnNotes: null,
        additionalFee: chargeAmount,
        finalTotal: existingAccounting.invoiceTotal,
        items: {
          create: normalizedItems,
        },
      },
      include: {
        customer: { select: { address: true } },
        items: {
          orderBy: { createdAt: 'asc' },
        },
        payments: { orderBy: { paidAt: 'asc' } },
        charges: { orderBy: { chargedAt: 'asc' } },
      },
    });

    const afterSnapshot = toAuditRentalSnapshot(updatedRental);

    await tx.auditLog.create({
      data: {
        actorUserId,
        tenantId,
        branchId,
        action: 'rental.edit',
        targetType: 'rental',
        targetId: rental.id,
        snapshotBefore: {
          reason: editReason,
          before: beforeSnapshot,
          after: afterSnapshot,
        },
      },
    });

    return updatedRental;
  });

  return toRentalDto(result);
}

export async function listReturns(context) {
  const records = await prisma.returnRecord.findMany({
    where: withTenantBranchScope({}, context, { includeBranchNull: false }),
    orderBy: { createdAt: 'asc' },
  });

  return records.map(toReturnDto);
}

export async function getSchemaSummary() {
  const [categoriesCount, itemsCount, rentalsCount, returnsCount, customersCount] = await prisma.$transaction([
    prisma.category.count(),
    prisma.item.count(),
    prisma.rental.count(),
    prisma.returnRecord.count(),
    prisma.customer.count(),
  ]);

  return {
    tables: {
      categories: {
        type: 'Category',
        count: categoriesCount,
      },
      items: {
        type: 'Item',
        count: itemsCount,
        requiredFields: ['id', 'name', 'categoryId', 'stock', 'price'],
      },
      rentals: {
        type: 'Rental',
        count: rentalsCount,
        requiredFields: ['id', 'customerName', 'customerPhone', 'duration', 'total', 'status', 'date'],
      },
      returns: {
        type: 'ReturnRecord',
        count: returnsCount,
        requiredFields: ['id', 'rentalId', 'itemsJson', 'returnDate', 'additionalFee', 'finalTotal'],
      },
      customers: {
        type: 'Customer',
        count: customersCount,
        requiredFields: ['id', 'name', 'phone'],
      },
      users: {
        type: 'User',
      },
    },
    relations: [
      'items.categoryId -> categories.id',
      'rental_items.rentalId -> rentals.id',
      'rental_items.itemId -> items.id',
      'return_records.rentalId -> rentals.id',
      'rentals.customerId -> customers.id',
    ],
  };
}

async function ensureDefaultTenant() {
  return prisma.$transaction(async (tx) => ensureDefaultTenantAndBranch(tx));
}

function withTenantScope(where = {}, context) {
  if (!context?.tenantId) {
    return where;
  }

  return {
    AND: [
      where,
      { tenantId: context.tenantId },
    ],
  };
}

function requireTenantId(context) {
  const tenantId = String(context?.tenantId || '').trim();
  if (!tenantId) {
    throw new Error('Tenant context is required');
  }

  return tenantId;
}

function requireBranchId(context) {
  const branchId = String(context?.branchId || '').trim();
  if (!branchId) {
    throw new Error('Branch context is required');
  }

  return branchId;
}

function withTenantBranchScope(where = {}, context, options = {}) {
  const includeBranchNull = options.includeBranchNull !== false;

  if (!context?.tenantId) {
    return where;
  }

  if (!context?.branchId) {
    return withTenantScope(where, context);
  }

  const branchScope = includeBranchNull
    ? {
        OR: [
          { branchId: context.branchId },
          { branchId: null },
        ],
      }
    : { branchId: context.branchId };

  return {
    AND: [
      where,
      { tenantId: context.tenantId },
      branchScope,
    ],
  };
}

async function resolveTenantForUser({ userId, role, requestedTenantId }) {
  const normalizedTenantId = String(requestedTenantId || '').trim();
  const isSuperuser = isSuperuserRole(role);

  if (normalizedTenantId && normalizedTenantId !== 'current') {
    const tenant = await prisma.tenant.findUnique({
      where: { id: normalizedTenantId },
    });

    if (!tenant) {
      throw new Error('Tenant not found');
    }

    if (isSuperuser) {
      return tenant;
    }

    const membership = await prisma.userMembership.findUnique({
      where: {
        userId_tenantId: {
          userId,
          tenantId: tenant.id,
        },
      },
    });

    if (!membership) {
      throw new Error('Tenant membership is required');
    }

    if (!isActiveStatus(membership.status)) {
      throw new Error('Tenant membership is inactive');
    }

    if (!isActiveStatus(tenant.status)) {
      throw new Error('Tenant is not active');
    }

    return tenant;
  }

  const membership = await prisma.userMembership.findFirst({
    where: {
      userId,
      status: 'active',
      tenant: {
        status: 'active',
      },
    },
    include: {
      tenant: true,
    },
    orderBy: { createdAt: 'asc' },
  });

  if (membership?.tenant) {
    return membership.tenant;
  }

  if (isSuperuser) {
    return ensureDefaultTenant();
  }

  const hasActiveButSuspendedMembership = await prisma.userMembership.findFirst({
    where: {
      userId,
      status: 'active',
      tenant: {
        status: 'suspended',
      },
    },
    select: { id: true },
  });

  if (hasActiveButSuspendedMembership) {
    throw new Error('Tenant is not active');
  }

  const hasAnyMembership = await prisma.userMembership.findFirst({
    where: { userId },
    select: { id: true },
  });

  if (hasAnyMembership) {
    throw new Error('Tenant membership is inactive');
  }

  throw new Error('Tenant membership is required');
}

async function lockTenantMembershipMutations(client, tenantId) {
  const rows = await client.$queryRaw`
    SELECT "id"
    FROM "Tenant"
    WHERE "id" = ${tenantId}
    FOR UPDATE
  `;
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('Tenant not found');
  }
}

async function ensureCanManageOwnerMembership({
  actorUserId,
  actorRole,
  tenantId,
  client = prisma,
}) {
  if (isSuperuserRole(actorRole)) {
    return true;
  }

  const actorMembership = await client.userMembership.findUnique({
    where: {
      userId_tenantId: {
        userId: actorUserId,
        tenantId,
      },
    },
  });

  if (actorMembership?.status !== 'active' || actorMembership.role !== 'owner') {
    const error = new Error('Only tenant owner or superuser can manage owner membership');
    error.statusCode = 403;
    throw error;
  }

  return true;
}

async function assertOwnerMembershipTransitionKeepsActiveOwner({
  tenantId,
  existingMembership,
  nextRole,
  nextStatus,
  client = prisma,
}) {
  if (
    existingMembership?.role !== 'owner'
    || existingMembership?.status !== 'active'
    || (nextRole === 'owner' && nextStatus === 'active')
  ) {
    return;
  }

  const otherActiveOwners = await client.userMembership.count({
    where: {
      tenantId,
      role: 'owner',
      status: 'active',
      id: { not: existingMembership.id },
    },
  });
  if (otherActiveOwners === 0) {
    const error = new Error('At least one active tenant owner is required');
    error.statusCode = 409;
    throw error;
  }
}

async function ensureCanAdministerTenant({
  actorUserId,
  actorRole,
  tenantId,
  client = prisma,
}) {
  if (isSuperuserRole(actorRole)) {
    return true;
  }

  const actorMembership = await client.userMembership.findUnique({
    where: {
      userId_tenantId: {
        userId: actorUserId,
        tenantId,
      },
    },
  });

  if (!actorMembership || actorMembership.status !== 'active') {
    const error = new Error('Forbidden');
    error.statusCode = 403;
    throw error;
  }

  assertTenantManager(actorMembership.role);
  return true;
}

export async function listTenantsForUser({ userId, role }) {
  const isPlatformAdmin = isPlatformAdminRole(role);
  const tenantInclude = {
    memberships: {
      where: {
        role: 'owner',
      },
      include: {
        user: true,
      },
      orderBy: { createdAt: 'asc' },
    },
    subscription: {
      include: {
        plan: {
          include: {
            features: true,
            _count: {
              select: {
                subscriptions: true,
              },
            },
          },
        },
      },
    },
    _count: {
      select: {
        branches: true,
        memberships: true,
      },
    },
  };

  if (isPlatformAdmin) {
    const tenants = await prisma.tenant.findMany({
      include: tenantInclude,
      orderBy: { createdAt: 'asc' },
    });

    return tenants.map((tenant) => toTenantDto(tenant));
  }

  const memberships = await prisma.userMembership.findMany({
    where: {
      userId,
      status: 'active',
      tenant: {
        status: 'active',
      },
    },
    include: {
      tenant: {
        include: tenantInclude,
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  if (memberships.length === 0) {
    const hasAnyMembership = await prisma.userMembership.findFirst({
      where: { userId },
      select: { id: true },
    });

    if (hasAnyMembership) {
      return [];
    }

    throw new Error('Tenant membership is required');
  }

  return memberships.map((membership) => toTenantDto(membership.tenant, { membership }));
}

export async function listPublicActiveTenants() {
  const tenants = await prisma.tenant.findMany({
    where: { status: 'active' },
    orderBy: { createdAt: 'asc' },
  });

  return tenants.map((tenant) => ({
    id: tenant.id,
    slug: tenant.slug,
    name: tenant.name,
  }));
}

export async function listPlansForPlatformAdmin() {
  await ensureDefaultPlanCatalog(prisma);

  const plans = await prisma.plan.findMany({
    include: {
      features: true,
      _count: {
        select: {
          subscriptions: true,
        },
      },
    },
    orderBy: [
      { priceAmount: 'asc' },
      { createdAt: 'asc' },
    ],
  });

  return plans.map(toPlanDto);
}

export async function createPlanForPlatformAdmin(payload) {
  const code = normalizePlanCode(payload?.code);
  const name = String(payload?.name || '').trim();
  const description = typeof payload?.description === 'string' ? payload.description.trim() : '';
  const priceAmount = Number(payload?.priceAmount ?? 0);
  const pricePeriod = normalizePlanPricePeriod(payload?.pricePeriod);
  const status = normalizePlanStatus(payload?.status);
  const features = normalizePlanFeaturesInput(payload?.features);

  if (!code) {
    throw new Error('Plan code is required');
  }

  if (!name) {
    throw new Error('Plan name is required');
  }

  if (!Number.isFinite(priceAmount) || !Number.isInteger(priceAmount) || priceAmount < 0) {
    throw new Error('Plan price amount is invalid');
  }

  const existing = await prisma.plan.findUnique({
    where: { code },
  });
  if (existing) {
    throw new Error('Plan code already exists');
  }

  const created = await prisma.$transaction(async (tx) => {
    const plan = await tx.plan.create({
      data: {
        code,
        name,
        description: description || null,
        priceAmount,
        pricePeriod,
        status,
      },
    });

    if (features.length > 0) {
      await tx.planFeature.createMany({
        data: features.map((feature) => ({
          planId: plan.id,
          key: feature.key,
          valueType: feature.valueType,
          valueJson: feature.valueJson,
        })),
      });
    }

    return tx.plan.findUnique({
      where: { id: plan.id },
      include: {
        features: true,
        _count: {
          select: {
            subscriptions: true,
          },
        },
      },
    });
  });

  if (!created) {
    throw new Error('Failed to create plan');
  }

  return toPlanDto(created);
}

export async function updatePlanForPlatformAdmin(planId, payload) {
  const targetPlanId = String(planId || '').trim();
  if (!targetPlanId) {
    throw new Error('Plan id is required');
  }

  const existing = await prisma.plan.findUnique({
    where: { id: targetPlanId },
  });
  if (!existing) {
    throw new Error('Plan not found');
  }

  const nextCodeRaw = typeof payload?.code === 'string' ? normalizePlanCode(payload.code) : undefined;
  const nextName = typeof payload?.name === 'string' ? payload.name.trim() : undefined;
  const nextDescription = typeof payload?.description === 'string' ? payload.description.trim() : undefined;
  const nextPriceAmount = payload?.priceAmount == null ? undefined : Number(payload.priceAmount);
  const nextPricePeriod = typeof payload?.pricePeriod === 'string'
    ? normalizePlanPricePeriod(payload.pricePeriod)
    : undefined;
  const nextStatus = typeof payload?.status === 'string'
    ? normalizePlanStatus(payload.status)
    : undefined;
  const nextFeatures = Array.isArray(payload?.features)
    ? normalizePlanFeaturesInput(payload.features)
    : undefined;

  if (nextCodeRaw === '') {
    throw new Error('Plan code is required');
  }

  if (nextName === '') {
    throw new Error('Plan name is required');
  }

  if (
    typeof nextPriceAmount === 'number'
    && (!Number.isFinite(nextPriceAmount) || !Number.isInteger(nextPriceAmount) || nextPriceAmount < 0)
  ) {
    throw new Error('Plan price amount is invalid');
  }

  if (nextCodeRaw && nextCodeRaw !== existing.code) {
    const duplicate = await prisma.plan.findUnique({
      where: { code: nextCodeRaw },
    });
    if (duplicate) {
      throw new Error('Plan code already exists');
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.plan.update({
      where: { id: existing.id },
      data: {
        ...(typeof nextCodeRaw === 'string' ? { code: nextCodeRaw } : {}),
        ...(typeof nextName === 'string' ? { name: nextName } : {}),
        ...(typeof nextDescription === 'string' ? { description: nextDescription || null } : {}),
        ...(typeof nextPriceAmount === 'number' ? { priceAmount: nextPriceAmount } : {}),
        ...(typeof nextPricePeriod === 'string' ? { pricePeriod: nextPricePeriod } : {}),
        ...(typeof nextStatus === 'string' ? { status: nextStatus } : {}),
      },
    });

    if (Array.isArray(nextFeatures)) {
      await tx.planFeature.deleteMany({
        where: { planId: existing.id },
      });

      if (nextFeatures.length > 0) {
        await tx.planFeature.createMany({
          data: nextFeatures.map((feature) => ({
            planId: existing.id,
            key: feature.key,
            valueType: feature.valueType,
            valueJson: feature.valueJson,
          })),
        });
      }
    }

    return tx.plan.findUnique({
      where: { id: existing.id },
      include: {
        features: true,
        _count: {
          select: {
            subscriptions: true,
          },
        },
      },
    });
  });

  if (!updated) {
    throw new Error('Failed to update plan');
  }

  return toPlanDto(updated);
}

export async function listTenantSubscriptionsForPlatformAdmin() {
  await ensureDefaultPlanCatalog(prisma);

  const tenants = await prisma.tenant.findMany({
    include: {
      subscription: {
        include: {
          plan: {
            include: {
              features: true,
            },
          },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  return tenants.map(toTenantSubscriptionSummaryDto);
}

export async function updateTenantSubscriptionForPlatformAdmin(tenantId, payload) {
  const targetTenantId = String(tenantId || '').trim();
  if (!targetTenantId) {
    throw new Error('Tenant id is required');
  }

  const tenant = await prisma.tenant.findUnique({
    where: { id: targetTenantId },
    include: {
      subscription: true,
    },
  });
  if (!tenant) {
    throw new Error('Tenant not found');
  }

  const nextStartsAt = typeof payload?.startsAt === 'string'
    ? parseIsoDate(payload.startsAt, 'startsAt')
    : undefined;
  const nextEndsAt = Object.prototype.hasOwnProperty.call(payload || {}, 'endsAt')
    ? parseOptionalIsoDate(payload.endsAt, 'endsAt')
    : undefined;
  const nextGraceEndsAt = Object.prototype.hasOwnProperty.call(payload || {}, 'graceEndsAt')
    ? parseOptionalIsoDate(payload.graceEndsAt, 'graceEndsAt')
    : undefined;
  const nextBillingNotes = typeof payload?.billingNotes === 'string'
    ? payload.billingNotes.trim()
    : undefined;
  const nextStatus = typeof payload?.status === 'string'
    ? normalizeSubscriptionStatus(payload.status)
    : undefined;

  const updated = await prisma.$transaction(async (tx) => {
    await ensureDefaultPlanCatalog(tx);

    const existingSubscription = await tx.tenantSubscription.findUnique({
      where: { tenantId: tenant.id },
    });

    let planId = existingSubscription?.planId || '';
    if (typeof payload?.planId === 'string') {
      const targetPlan = await tx.plan.findUnique({
        where: { id: payload.planId.trim() },
      });
      if (!targetPlan) {
        throw new Error('Plan not found');
      }
      planId = targetPlan.id;
    }

    if (!planId) {
      const fallbackPlan = await getPlanByCode(tx, 'basic');
      planId = fallbackPlan.id;
    }

    await ensureTenantSubscriptionForTenant(tx, tenant.id, {
      planId,
      status: nextStatus || existingSubscription?.status || (tenant.status === 'active' ? 'active' : 'trial'),
      startsAt: nextStartsAt || existingSubscription?.startsAt || new Date(),
      endsAt: nextEndsAt === undefined ? existingSubscription?.endsAt : nextEndsAt,
      graceEndsAt: nextGraceEndsAt === undefined ? existingSubscription?.graceEndsAt : nextGraceEndsAt,
      billingNotes: nextBillingNotes === undefined ? existingSubscription?.billingNotes : nextBillingNotes,
      forcePlanUpdate: true,
      forceStatusUpdate: true,
    });

    const updatedSubscription = await tx.tenantSubscription.findUnique({
      where: { tenantId: tenant.id },
      include: {
        plan: {
          include: {
            features: true,
          },
        },
      },
    });

    return {
      ...tenant,
      subscription: updatedSubscription,
    };
  });

  return toTenantSubscriptionSummaryDto(updated);
}

async function resolveTenantSubscriptionForTenant(tenantId, client = prisma) {
  const targetTenantId = String(tenantId || '').trim();
  if (!targetTenantId) {
    throw new Error('Tenant id is required');
  }

  const tenant = await client.tenant.findUnique({
    where: { id: targetTenantId },
    include: {
      subscription: {
        include: {
          plan: {
            include: {
              features: true,
            },
          },
        },
      },
    },
  });

  if (!tenant) {
    throw new Error('Tenant not found');
  }

  if (tenant.subscription?.plan) {
    return tenant.subscription;
  }

  // The catalog is seeded at startup. Repair it only for a legacy tenant
  // without a subscription instead of doing catalog upserts on every request.
  await ensureDefaultPlanCatalog(client);
  await ensureTenantSubscriptionForTenant(client, tenant.id, {
    planCode: 'basic',
    status: tenant.status === 'active' ? 'active' : 'trial',
    forceStatusUpdate: true,
  });

  const subscription = await client.tenantSubscription.findUnique({
    where: { tenantId: tenant.id },
    include: {
      plan: {
        include: {
          features: true,
        },
      },
    },
  });

  if (!subscription) {
    throw new Error('Tenant subscription not found');
  }

  return subscription;
}

async function assertTenantSubscriptionUsable(tenantId) {
  const subscription = await resolveTenantSubscriptionForTenant(tenantId);
  const status = String(subscription.status || '').trim().toLowerCase();
  if (status !== 'active' && status !== 'trial') {
    throw new Error('Tenant subscription is not active');
  }

  const now = new Date();
  if (subscription.startsAt instanceof Date && subscription.startsAt > now) {
    throw new Error('Tenant subscription has not started');
  }

  if (subscription.endsAt instanceof Date && subscription.endsAt < now) {
    const isWithinGracePeriod = subscription.graceEndsAt instanceof Date
      && subscription.graceEndsAt >= now;
    if (!isWithinGracePeriod) {
      throw new Error('Tenant subscription has expired');
    }
  }

  return subscription;
}

function getEntitlementValue(subscription, key, fallback = null) {
  const features = Array.isArray(subscription?.plan?.features) ? subscription.plan.features : [];
  const feature = features.find((item) => item.key === key);
  return feature ? feature.valueJson : fallback;
}

function getBooleanEntitlement(subscription, key, fallback = false) {
  const value = getEntitlementValue(subscription, key, fallback);
  return typeof value === 'boolean' ? value : fallback;
}

function getIntegerEntitlement(subscription, key, fallback = 0) {
  const value = Number(getEntitlementValue(subscription, key, fallback));
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    return fallback;
  }

  return value;
}

function createFeatureDisabledError(featureLabel) {
  const error = new Error(`Feature not available in current plan: ${featureLabel}`);
  error.statusCode = 403;
  return error;
}

function createPlanLimitExceededError(limitLabel, limitValue) {
  const error = new Error(`Plan limit exceeded: ${limitLabel} maksimal ${limitValue}`);
  error.statusCode = 409;
  return error;
}

async function assertTenantCanCreateBranch(tenantId) {
  const subscription = await resolveTenantSubscriptionForTenant(tenantId);
  if (!getBooleanEntitlement(subscription, 'canManageBranches', true)) {
    throw createFeatureDisabledError('branch management');
  }

  const maxBranches = getIntegerEntitlement(subscription, 'maxBranches', 0);
  const currentCount = await prisma.branch.count({
    where: { tenantId },
  });

  if (!getBooleanEntitlement(subscription, 'canUseMultiBranch', false) && currentCount >= 1) {
    throw createFeatureDisabledError('multi branch');
  }

  if (maxBranches > 0) {
    if (currentCount >= maxBranches) {
      throw createPlanLimitExceededError('cabang', maxBranches);
    }
  }
}

async function assertTenantCanCreateItem(tenantId) {
  const subscription = await resolveTenantSubscriptionForTenant(tenantId);
  const maxItems = getIntegerEntitlement(subscription, 'maxItems', 0);
  if (maxItems > 0) {
    const currentCount = await prisma.item.count({
      where: { tenantId },
    });

    if (currentCount >= maxItems) {
      throw createPlanLimitExceededError('item inventaris', maxItems);
    }
  }
}

async function assertTenantCanCreateRental(tenantId) {
  const subscription = await resolveTenantSubscriptionForTenant(tenantId);
  const maxMonthlyTransactions = getIntegerEntitlement(subscription, 'maxMonthlyTransactions', 0);
  if (maxMonthlyTransactions > 0) {
    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const periodEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const currentCount = await prisma.rental.count({
      where: {
        tenantId,
        deletedAt: null,
        date: {
          gte: periodStart,
          lt: periodEnd,
        },
      },
    });

    if (currentCount >= maxMonthlyTransactions) {
      throw createPlanLimitExceededError('transaksi bulanan', maxMonthlyTransactions);
    }
  }
}

async function assertTenantCanManageStaff(
  tenantId,
  { addsActiveMembership = false, client = prisma } = {},
) {
  const subscription = await resolveTenantSubscriptionForTenant(tenantId, client);
  if (!getBooleanEntitlement(subscription, 'canManageStaff', true)) {
    throw createFeatureDisabledError('staff management');
  }

  if (!addsActiveMembership) {
    return;
  }

  const maxTenantUsers = getIntegerEntitlement(subscription, 'maxTenantUsers', 0);
  if (maxTenantUsers > 0) {
    const currentCount = await client.userMembership.count({
      where: {
        tenantId,
        status: 'active',
      },
    });

    if (currentCount >= maxTenantUsers) {
      throw createPlanLimitExceededError('user toko aktif', maxTenantUsers);
    }
  }
}

export async function getTenantSubscriptionSummaryForUser({
  userId,
  role,
  requestedTenantId,
}) {
  const tenant = await resolveTenantForUser({
    userId,
    role,
    requestedTenantId: requestedTenantId || 'current',
  });

  const subscription = await resolveTenantSubscriptionForTenant(tenant.id);
  const maxBranches = getIntegerEntitlement(subscription, 'maxBranches', 0);
  const maxItems = getIntegerEntitlement(subscription, 'maxItems', 0);
  const maxMonthlyTransactions = getIntegerEntitlement(subscription, 'maxMonthlyTransactions', 0);
  const maxTenantUsers = getIntegerEntitlement(subscription, 'maxTenantUsers', 0);

  const now = new Date();
  const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const periodEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);

  const [branchCount, itemCount, monthlyTransactionCount, activeUserCount] = await Promise.all([
    prisma.branch.count({
      where: { tenantId: tenant.id },
    }),
    prisma.item.count({
      where: { tenantId: tenant.id },
    }),
    prisma.rental.count({
      where: {
        tenantId: tenant.id,
        deletedAt: null,
        date: {
          gte: periodStart,
          lt: periodEnd,
        },
      },
    }),
    prisma.userMembership.count({
      where: {
        tenantId: tenant.id,
        status: 'active',
      },
    }),
  ]);

  return {
    tenantId: tenant.id,
    tenantName: tenant.name,
    tenantSlug: tenant.slug,
    tenantStatus: tenant.status,
    subscription: toTenantSubscriptionDto(subscription),
    usage: {
      periodKey: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
      branches: toQuotaSummary(branchCount, maxBranches),
      items: toQuotaSummary(itemCount, maxItems),
      monthlyTransactions: toQuotaSummary(monthlyTransactionCount, maxMonthlyTransactions),
      activeUsers: toQuotaSummary(activeUserCount, maxTenantUsers),
    },
    features: {
      canManageBranches: getBooleanEntitlement(subscription, 'canManageBranches', true),
      canManageStaff: getBooleanEntitlement(subscription, 'canManageStaff', true),
      canUseFinancialRecap: getBooleanEntitlement(subscription, 'canUseFinancialRecap', false),
      canUseMultiBranch: getBooleanEntitlement(subscription, 'canUseMultiBranch', false),
      canExportData: getBooleanEntitlement(subscription, 'canExportData', false),
    },
  };
}

export async function updateTenantForSuperuser(tenantId, payload) {
  const targetTenantId = String(tenantId || '').trim();
  if (!targetTenantId) {
    throw new Error('Tenant id is required');
  }

  const existing = await prisma.tenant.findUnique({
    where: { id: targetTenantId },
  });

  if (!existing) {
    throw new Error('Tenant not found');
  }

  const nextName = typeof payload?.name === 'string' ? payload.name.trim() : undefined;
  const nextStatus = typeof payload?.status === 'string' ? payload.status.trim().toLowerCase() : undefined;
  const nextSlugRaw = typeof payload?.slug === 'string' ? payload.slug.trim().toLowerCase() : undefined;
  const nextSlug = typeof nextSlugRaw === 'string' ? slugifyTenant(nextSlugRaw) : undefined;

  if (nextName === '') {
    throw new Error('Tenant name is required');
  }

  if (typeof nextStatus === 'string' && !TENANT_STATUSES.has(nextStatus)) {
    throw new Error('Tenant status is invalid');
  }

  if (typeof nextSlug === 'string' && !nextSlug) {
    throw new Error('Tenant slug is invalid');
  }

  if (nextSlug && nextSlug !== existing.slug) {
    const slugOwner = await prisma.tenant.findUnique({
      where: { slug: nextSlug },
    });
    if (slugOwner) {
      throw new Error('Tenant slug already exists');
    }
  }

  const updated = await prisma.tenant.update({
    where: { id: existing.id },
    data: {
      ...(typeof nextName === 'string' ? { name: nextName } : {}),
      ...(typeof nextStatus === 'string' ? { status: nextStatus } : {}),
      ...(typeof nextSlug === 'string' ? { slug: nextSlug } : {}),
    },
  });

  return toTenantDto(updated);
}

export async function deleteTenantForPlatformAdmin(tenantId, expectedName = '') {
  const targetTenantId = String(tenantId || '').trim();
  if (!targetTenantId) {
    throw new Error('Tenant id is required');
  }

  const existing = await prisma.tenant.findUnique({
    where: { id: targetTenantId },
    include: {
      memberships: {
        select: { userId: true },
      },
      _count: {
        select: {
          branches: true,
          memberships: true,
        },
      },
    },
  });

  if (!existing) {
    throw new Error('Tenant not found');
  }

  if (String(expectedName || '').trim() !== existing.name.trim()) {
    throw new Error(`Confirmation text must be exactly: ${existing.name}`);
  }

  const memberUserIds = [...new Set(existing.memberships.map((membership) => membership.userId))];

  const deleted = await prisma.$transaction(async (tx) => {
    const [auditLogs, returns, rentals, customers, items, categories] = await Promise.all([
      tx.auditLog.count({ where: { tenantId: existing.id } }),
      tx.returnRecord.count({ where: { tenantId: existing.id } }),
      tx.rental.count({ where: { tenantId: existing.id } }),
      tx.customer.count({ where: { tenantId: existing.id } }),
      tx.item.count({ where: { tenantId: existing.id } }),
      tx.category.count({ where: { tenantId: existing.id } }),
    ]);

    await tx.auditLog.deleteMany({ where: { tenantId: existing.id } });
    await tx.returnRecord.deleteMany({ where: { tenantId: existing.id } });
    await tx.rental.deleteMany({ where: { tenantId: existing.id } });
    await tx.customer.deleteMany({ where: { tenantId: existing.id } });
    await tx.item.deleteMany({ where: { tenantId: existing.id } });
    await tx.category.deleteMany({ where: { tenantId: existing.id } });
    await tx.tenant.delete({ where: { id: existing.id } });

    let orphanUsers = 0;
    if (memberUserIds.length > 0) {
      const removedUsers = await tx.user.deleteMany({
        where: {
          id: { in: memberUserIds },
          role: 'kasir',
          memberships: { none: {} },
          branchAccesses: { none: {} },
          deletedRentals: { none: {} },
          auditLogs: { none: {} },
        },
      });
      orphanUsers = removedUsers.count;
    }

    return {
      auditLogs,
      returns,
      rentals,
      customers,
      items,
      categories,
      branches: existing._count.branches,
      memberships: existing._count.memberships,
      orphanUsers,
    };
  });

  return {
    id: existing.id,
    name: existing.name,
    slug: existing.slug,
    deleted,
  };
}

export async function listBranchesForUser({ userId, role, tenantId }) {
  const tenant = await resolveTenantForUser({
    userId,
    role,
    requestedTenantId: tenantId || 'current',
  });

  const membership = isSuperuserRole(role)
    ? null
    : await prisma.userMembership.findUnique({
        where: {
          userId_tenantId: {
            userId,
            tenantId: tenant.id,
          },
        },
      });
  const canAccessAll = isSuperuserRole(role) || ['owner', 'admin'].includes(normalizeRole(membership?.role));

  if (!canAccessAll) {
    const accessRows = await prisma.userBranchAccess.findMany({
      where: {
        userId,
        branch: {
          tenantId: tenant.id,
          status: 'active',
        },
      },
      include: {
        branch: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    if (accessRows.length === 0) {
      throw new Error('Branch access is required');
    }

    return accessRows.map(({ branch }) => toBranchDto(branch));
  }

  const branches = await prisma.branch.findMany({
    where: {
      tenantId: tenant.id,
      status: 'active',
    },
    orderBy: { createdAt: 'asc' },
  });

  return branches.map((branch) => toBranchDto(branch));
}

export async function createBranchForUser({
  userId,
  role,
  tenantId,
  payload,
}) {
  const tenant = await resolveTenantForUser({
    userId,
    role,
    requestedTenantId: tenantId || 'current',
  });

  await ensureCanAdministerTenant({
    actorUserId: userId,
    actorRole: role,
    tenantId: tenant.id,
  });

  const code = String(payload?.code || '').trim().toLowerCase();
  const name = String(payload?.name || '').trim();
  const status = String(payload?.status || 'active').trim().toLowerCase();

  if (!code) {
    throw new Error('Branch code is required');
  }

  if (!name) {
    throw new Error('Branch name is required');
  }

  if (status !== 'active' && status !== 'inactive') {
    throw new Error('Branch status is invalid');
  }

  await assertTenantCanCreateBranch(tenant.id);

  const duplicate = await prisma.branch.findFirst({
    where: {
      tenantId: tenant.id,
      code: {
        equals: code,
        mode: 'insensitive',
      },
    },
  });

  if (duplicate) {
    throw new Error('Branch code already exists');
  }

  const created = await prisma.branch.create({
    data: {
      tenantId: tenant.id,
      code,
      name,
      status,
    },
  });

  return toBranchDto(created);
}

export async function updateBranchForUser({
  userId,
  role,
  branchId,
  payload,
}) {
  const targetBranchId = String(branchId || '').trim();
  if (!targetBranchId) {
    throw new Error('Branch id is required');
  }

  const existing = await prisma.branch.findUnique({
    where: { id: targetBranchId },
  });

  if (!existing) {
    throw new Error('Branch not found');
  }

  await resolveTenantForUser({
    userId,
    role,
    requestedTenantId: existing.tenantId,
  });

  await ensureCanAdministerTenant({
    actorUserId: userId,
    actorRole: role,
    tenantId: existing.tenantId,
  });

  const nextCode = typeof payload?.code === 'string'
    ? payload.code.trim().toLowerCase()
    : undefined;
  const nextName = typeof payload?.name === 'string'
    ? payload.name.trim()
    : undefined;
  const nextStatus = typeof payload?.status === 'string'
    ? payload.status.trim().toLowerCase()
    : undefined;

  if (nextCode === '') {
    throw new Error('Branch code is required');
  }

  if (nextName === '') {
    throw new Error('Branch name is required');
  }

  if (typeof nextStatus === 'string' && nextStatus !== 'active' && nextStatus !== 'inactive') {
    throw new Error('Branch status is invalid');
  }

  if (nextCode && nextCode !== existing.code.toLowerCase()) {
    const duplicate = await prisma.branch.findFirst({
      where: {
        tenantId: existing.tenantId,
        code: {
          equals: nextCode,
          mode: 'insensitive',
        },
        id: {
          not: existing.id,
        },
      },
    });

    if (duplicate) {
      throw new Error('Branch code already exists');
    }
  }

  const updated = await prisma.branch.update({
    where: { id: existing.id },
    data: {
      ...(typeof nextCode === 'string' ? { code: nextCode } : {}),
      ...(typeof nextName === 'string' ? { name: nextName } : {}),
      ...(typeof nextStatus === 'string' ? { status: nextStatus } : {}),
    },
  });

  return toBranchDto(updated);
}

export async function listTenantMembershipsForUser({
  userId,
  role,
  tenantId,
}) {
  const tenant = await resolveTenantForUser({
    userId,
    role,
    requestedTenantId: tenantId || 'current',
  });

  await ensureCanAdministerTenant({
    actorUserId: userId,
    actorRole: role,
    tenantId: tenant.id,
  });

  const memberships = await prisma.userMembership.findMany({
    where: {
      tenantId: tenant.id,
    },
    include: {
      user: true,
    },
    orderBy: { createdAt: 'asc' },
  });

  return memberships.map((membership) => toTenantMembershipDto(membership));
}

export async function upsertTenantMembershipForUser({
  actorUserId,
  actorRole,
  tenantId,
  payload,
}) {
  const tenant = await resolveTenantForUser({
    userId: actorUserId,
    role: actorRole,
    requestedTenantId: tenantId || 'current',
  });

  const targetUserId = String(payload?.userId || '').trim();
  const membershipRole = String(payload?.role || 'kasir').trim().toLowerCase();
  const membershipStatus = String(payload?.status || 'active').trim().toLowerCase();

  if (!targetUserId) {
    throw new Error('User id is required');
  }

  if (!TENANT_MEMBERSHIP_ROLES.has(membershipRole)) {
    throw new Error('Membership role is invalid');
  }

  if (!TENANT_MEMBERSHIP_STATUSES.has(membershipStatus)) {
    throw new Error('Membership status is invalid');
  }

  const membership = await prisma.$transaction(async (tx) => {
    await lockTenantMembershipMutations(tx, tenant.id);
    await ensureCanAdministerTenant({
      actorUserId,
      actorRole,
      tenantId: tenant.id,
      client: tx,
    });

    const [user, existingMembership] = await Promise.all([
      tx.user.findUnique({ where: { id: targetUserId } }),
      tx.userMembership.findUnique({
        where: {
          userId_tenantId: {
            userId: targetUserId,
            tenantId: tenant.id,
          },
        },
      }),
    ]);
    if (!user) {
      throw new Error('User not found');
    }

    await assertTenantCanManageStaff(tenant.id, {
      addsActiveMembership: membershipStatus === 'active'
        && existingMembership?.status !== 'active',
      client: tx,
    });
    if (existingMembership?.role === 'owner' || membershipRole === 'owner') {
      await ensureCanManageOwnerMembership({
        actorUserId,
        actorRole,
        tenantId: tenant.id,
        client: tx,
      });
    }
    await assertOwnerMembershipTransitionKeepsActiveOwner({
      tenantId: tenant.id,
      existingMembership,
      nextRole: membershipRole,
      nextStatus: membershipStatus,
      client: tx,
    });

    return tx.userMembership.upsert({
      where: {
        userId_tenantId: {
          userId: targetUserId,
          tenantId: tenant.id,
        },
      },
      update: { role: membershipRole, status: membershipStatus },
      create: {
        userId: targetUserId,
        tenantId: tenant.id,
        role: membershipRole,
        status: membershipStatus,
      },
      include: { user: true },
    });
  });

  return toTenantMembershipDto(membership);
}

export async function updateTenantMembershipForUser({
  actorUserId,
  actorRole,
  membershipId,
  payload,
}) {
  const targetMembershipId = String(membershipId || '').trim();
  if (!targetMembershipId) {
    throw new Error('Membership id is required');
  }

  const existing = await prisma.userMembership.findUnique({
    where: { id: targetMembershipId },
    include: {
      user: true,
    },
  });

  if (!existing) {
    throw new Error('Membership not found');
  }

  await resolveTenantForUser({
    userId: actorUserId,
    role: actorRole,
    requestedTenantId: existing.tenantId,
  });

  const membershipRole = typeof payload?.role === 'string'
    ? payload.role.trim().toLowerCase()
    : undefined;
  const membershipStatus = typeof payload?.status === 'string'
    ? payload.status.trim().toLowerCase()
    : undefined;

  if (typeof membershipRole === 'string' && !TENANT_MEMBERSHIP_ROLES.has(membershipRole)) {
    throw new Error('Membership role is invalid');
  }

  if (typeof membershipStatus === 'string' && !TENANT_MEMBERSHIP_STATUSES.has(membershipStatus)) {
    throw new Error('Membership status is invalid');
  }

  const updated = await prisma.$transaction(async (tx) => {
    await lockTenantMembershipMutations(tx, existing.tenantId);
    const current = await tx.userMembership.findUnique({
      where: { id: existing.id },
      include: { user: true },
    });
    if (!current) {
      throw new Error('Membership not found');
    }

    await ensureCanAdministerTenant({
      actorUserId,
      actorRole,
      tenantId: current.tenantId,
      client: tx,
    });
    if (current.role === 'owner' || membershipRole === 'owner') {
      await ensureCanManageOwnerMembership({
        actorUserId,
        actorRole,
        tenantId: current.tenantId,
        client: tx,
      });
    }
    await assertTenantCanManageStaff(current.tenantId, {
      addsActiveMembership: current.status !== 'active' && membershipStatus === 'active',
      client: tx,
    });
    await assertOwnerMembershipTransitionKeepsActiveOwner({
      tenantId: current.tenantId,
      existingMembership: current,
      nextRole: membershipRole ?? current.role,
      nextStatus: membershipStatus ?? current.status,
      client: tx,
    });

    return tx.userMembership.update({
      where: { id: current.id },
      data: {
        ...(typeof membershipRole === 'string' ? { role: membershipRole } : {}),
        ...(typeof membershipStatus === 'string' ? { status: membershipStatus } : {}),
      },
      include: { user: true },
    });
  });

  return toTenantMembershipDto(updated);
}

export async function listBranchAccessForUser({
  userId,
  role,
  tenantId,
}) {
  const tenant = await resolveTenantForUser({
    userId,
    role,
    requestedTenantId: tenantId || 'current',
  });

  await ensureCanAdministerTenant({
    actorUserId: userId,
    actorRole: role,
    tenantId: tenant.id,
  });

  const accesses = await prisma.userBranchAccess.findMany({
    where: {
      branch: {
        tenantId: tenant.id,
      },
    },
    include: {
      user: true,
      branch: true,
    },
    orderBy: { createdAt: 'asc' },
  });

  return accesses.map((access) => toBranchAccessDto(access));
}

export async function upsertBranchAccessForUser({
  actorUserId,
  actorRole,
  tenantId,
  payload,
}) {
  const tenant = await resolveTenantForUser({
    userId: actorUserId,
    role: actorRole,
    requestedTenantId: tenantId || 'current',
  });

  const targetUserId = String(payload?.userId || '').trim();
  const targetBranchId = String(payload?.branchId || '').trim();
  const accessRole = String(payload?.role || 'kasir').trim().toLowerCase();

  if (!targetUserId) {
    throw new Error('User id is required');
  }

  if (!targetBranchId) {
    throw new Error('Branch id is required');
  }

  if (!BRANCH_ACCESS_ROLES.has(accessRole)) {
    throw new Error('Branch access role is invalid');
  }

  const access = await prisma.$transaction(async (tx) => {
    await lockTenantMembershipMutations(tx, tenant.id);
    await ensureCanAdministerTenant({
      actorUserId,
      actorRole,
      tenantId: tenant.id,
      client: tx,
    });

    const [user, branch] = await Promise.all([
      tx.user.findUnique({ where: { id: targetUserId } }),
      tx.branch.findFirst({ where: { id: targetBranchId, tenantId: tenant.id } }),
    ]);
    if (!user) {
      throw new Error('User not found');
    }
    if (!branch) {
      throw new Error('Branch not found');
    }

    const existingMembership = await tx.userMembership.findUnique({
      where: {
        userId_tenantId: {
          userId: user.id,
          tenantId: tenant.id,
        },
      },
    });
    if (existingMembership?.role === 'owner' && existingMembership.status !== 'active') {
      const error = new Error('Owner membership must be reactivated through tenant membership management');
      error.statusCode = 403;
      throw error;
    }
    await assertTenantCanManageStaff(tenant.id, {
      addsActiveMembership: existingMembership?.status !== 'active',
      client: tx,
    });

    if (!existingMembership) {
      await tx.userMembership.create({
        data: {
          userId: user.id,
          tenantId: tenant.id,
          role: 'kasir',
          status: 'active',
        },
      });
    } else if (existingMembership.status !== 'active') {
      await tx.userMembership.update({
        where: { id: existingMembership.id },
        data: { status: 'active' },
      });
    }

    return tx.userBranchAccess.upsert({
      where: {
        userId_branchId: {
          userId: user.id,
          branchId: branch.id,
        },
      },
      update: { role: accessRole },
      create: { userId: user.id, branchId: branch.id, role: accessRole },
      include: { user: true, branch: true },
    });
  });

  return toBranchAccessDto(access);
}

export async function removeBranchAccessForUser({
  actorUserId,
  actorRole,
  accessId,
}) {
  const targetAccessId = String(accessId || '').trim();
  if (!targetAccessId) {
    throw new Error('Access id is required');
  }

  const existing = await prisma.userBranchAccess.findUnique({
    where: { id: targetAccessId },
    include: {
      branch: true,
      user: true,
    },
  });

  if (!existing) {
    throw new Error('Branch access not found');
  }

  await resolveTenantForUser({
    userId: actorUserId,
    role: actorRole,
    requestedTenantId: existing.branch.tenantId,
  });

  await ensureCanAdministerTenant({
    actorUserId,
    actorRole,
    tenantId: existing.branch.tenantId,
  });

  const removed = await prisma.userBranchAccess.delete({
    where: { id: existing.id },
    include: {
      user: true,
      branch: true,
    },
  });

  return toBranchAccessDto(removed);
}

export async function resolveTenantBranchContextForUser({
  userId,
  role,
  requestedTenantId,
  requestedBranchId,
  requireBranch = true,
}) {
  const branchId = String(requestedBranchId || '').trim();
  let targetTenantId = String(requestedTenantId || '').trim();
  if (!targetTenantId && branchId) {
    const requestedBranch = await prisma.branch.findUnique({
      where: { id: branchId },
      select: { tenantId: true },
    });
    if (!requestedBranch) {
      throw new Error('Branch not found');
    }
    targetTenantId = requestedBranch.tenantId;
  }

  const tenant = await resolveTenantForUser({
    userId,
    role,
    requestedTenantId: targetTenantId,
  });
  if (!isActiveStatus(tenant.status)) {
    throw new Error('Tenant is not active');
  }

  const normalizedRole = normalizeRole(role);
  const isSuperuser = normalizedRole === 'superuser';
  const subscription = isSuperuser
    ? await resolveTenantSubscriptionForTenant(tenant.id)
    : await assertTenantSubscriptionUsable(tenant.id);

  const membership = isSuperuser
    ? null
    : await prisma.userMembership.findUnique({
        where: {
          userId_tenantId: {
            userId,
            tenantId: tenant.id,
          },
        },
      });
  if (!isSuperuser && !membership) {
    throw new Error('Tenant membership is required');
  }
  if (!isSuperuser && !isActiveStatus(membership.status)) {
    throw new Error('Tenant membership is inactive');
  }
  const canAccessAll = isSuperuser || ['owner', 'admin'].includes(normalizeRole(membership?.role));
  const effectiveMembershipRole = isSuperuser ? 'admin' : membership.role;

  const baseBranchWhere = {
    tenantId: tenant.id,
    status: 'active',
    ...(branchId ? { id: branchId } : {}),
  };

  if (!canAccessAll) {
    const accessBranch = await prisma.userBranchAccess.findFirst({
      where: {
        userId,
        branch: baseBranchWhere,
      },
      include: {
        branch: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    if (!accessBranch?.branch) {
      throw new Error('Branch access is required');
    }

    return {
      tenantId: tenant.id,
      branchId: accessBranch.branch.id,
      membershipRole: effectiveMembershipRole,
      subscription: {
        features: Object.fromEntries(
          subscription.plan.features.map((feature) => [feature.key, feature.valueJson]),
        ),
      },
    };
  }

  const branch = await prisma.branch.findFirst({
    where: baseBranchWhere,
    orderBy: { createdAt: 'asc' },
  });

  if (!branch && (requireBranch || Boolean(branchId))) {
    throw new Error('Branch not found');
  }

  return {
    tenantId: tenant.id,
    branchId: branch?.id || '',
    membershipRole: effectiveMembershipRole,
    subscription: {
      features: Object.fromEntries(
        subscription.plan.features.map((feature) => [feature.key, feature.valueJson]),
      ),
    },
  };
}

export async function getTenantSettingsForUser({ userId, role, requestedTenantId }) {
  const tenant = await resolveTenantForUser({
    userId,
    role,
    requestedTenantId,
  });

  const settings = await prisma.tenantSettings.upsert({
    where: {
      tenantId: tenant.id,
    },
    update: {},
    create: {
      tenantId: tenant.id,
      storeName: tenant.name || DEFAULT_TENANT_SETTINGS.storeName,
      dashboardName: DEFAULT_TENANT_SETTINGS.dashboardName,
      addressLines: DEFAULT_TENANT_SETTINGS.addressLines,
      phone: DEFAULT_TENANT_SETTINGS.phone,
      legalFooterLines: DEFAULT_TENANT_SETTINGS.legalFooterLines,
      timezone: DEFAULT_TENANT_SETTINGS.timezone,
      currency: DEFAULT_TENANT_SETTINGS.currency,
      rentalDayCountMode: DEFAULT_TENANT_SETTINGS.rentalDayCountMode,
      rentalCutoffHour: DEFAULT_TENANT_SETTINGS.rentalCutoffHour,
      rentalCutoffMinute: DEFAULT_TENANT_SETTINGS.rentalCutoffMinute,
    },
  });

  return toTenantSettingsDto(settings);
}

export async function getBranchSettingsForUser({
  userId,
  role,
  requestedTenantId,
  requestedBranchId,
}) {
  const context = await resolveTenantBranchContextForUser({
    userId,
    role,
    requestedTenantId: requestedTenantId || 'current',
    requestedBranchId,
  });

  const settings = await prisma.branchSettings.upsert({
    where: {
      branchId: context.branchId,
    },
    update: {},
    create: {
      branchId: context.branchId,
      storeName: null,
      addressLines: [],
      phone: null,
      legalFooterLines: [],
    },
  });

  return toBranchSettingsDto(settings);
}

export async function updateBranchSettingsByIdForUser({
  actorUserId,
  actorRole,
  branchId,
  payload,
}) {
  const targetBranchId = String(branchId || '').trim();
  if (!targetBranchId) {
    throw new Error('Branch id is required');
  }

  const branch = await prisma.branch.findUnique({
    where: { id: targetBranchId },
  });

  if (!branch) {
    throw new Error('Branch not found');
  }

  await resolveTenantForUser({
    userId: actorUserId,
    role: actorRole,
    requestedTenantId: branch.tenantId,
  });

  await ensureCanAdministerTenant({
    actorUserId,
    actorRole,
    tenantId: branch.tenantId,
  });

  const nextStoreName = typeof payload?.storeName === 'string'
    ? payload.storeName.trim()
    : undefined;
  const nextAddressLines = Array.isArray(payload?.addressLines)
    ? normalizeLines(payload.addressLines)
    : undefined;
  const nextLegalFooterLines = Array.isArray(payload?.legalFooterLines)
    ? normalizeLines(payload.legalFooterLines)
    : undefined;
  const nextPhone = typeof payload?.phone === 'string'
    ? payload.phone.trim()
    : undefined;

  const updated = await prisma.branchSettings.upsert({
    where: {
      branchId: branch.id,
    },
    update: {
      ...(typeof nextStoreName === 'string' ? { storeName: nextStoreName || null } : {}),
      ...(typeof nextAddressLines !== 'undefined' ? { addressLines: nextAddressLines } : {}),
      ...(typeof nextLegalFooterLines !== 'undefined' ? { legalFooterLines: nextLegalFooterLines } : {}),
      ...(typeof nextPhone === 'string' ? { phone: nextPhone || null } : {}),
    },
    create: {
      branchId: branch.id,
      storeName: nextStoreName || null,
      addressLines: nextAddressLines || [],
      phone: typeof nextPhone === 'string' ? (nextPhone || null) : null,
      legalFooterLines: nextLegalFooterLines || [],
    },
  });

  return toBranchSettingsDto(updated);
}

export async function updateTenantSettingsByTenantId(tenantId, payload, actor = {}) {
  const targetTenantId = String(tenantId || '').trim();
  if (!targetTenantId) {
    throw new Error('Tenant id is required');
  }

  const tenant = await prisma.tenant.findUnique({
    where: { id: targetTenantId },
  });

  if (!tenant) {
    throw new Error('Tenant not found');
  }

  if (actor?.userId) {
    await ensureCanAdministerTenant({
      actorUserId: actor.userId,
      actorRole: actor.role,
      tenantId: tenant.id,
    });
  }

  const nextStoreName = typeof payload?.storeName === 'string'
    ? payload.storeName.trim()
    : undefined;
  const nextDashboardName = typeof payload?.dashboardName === 'string'
    ? payload.dashboardName.trim()
    : undefined;
  const nextAddressLines = Array.isArray(payload?.addressLines)
    ? normalizeLines(payload.addressLines)
    : undefined;
  const nextLegalFooterLines = Array.isArray(payload?.legalFooterLines)
    ? normalizeLines(payload.legalFooterLines)
    : undefined;
  const nextPhone = typeof payload?.phone === 'string'
    ? payload.phone.trim()
    : undefined;
  const nextTimezone = typeof payload?.timezone === 'string'
    ? payload.timezone.trim()
    : undefined;
  const nextCurrency = typeof payload?.currency === 'string'
    ? payload.currency.trim().toUpperCase()
    : undefined;
  const nextRentalDayCountMode = typeof payload?.rentalDayCountMode === 'string'
    ? normalizeRentalDayCountMode(payload.rentalDayCountMode)
    : undefined;
  const nextRentalCutoffHour = typeof payload?.rentalCutoffHour !== 'undefined'
    ? normalizeCutoffHour(payload.rentalCutoffHour)
    : undefined;
  const nextRentalCutoffMinute = typeof payload?.rentalCutoffMinute !== 'undefined'
    ? normalizeCutoffMinute(payload.rentalCutoffMinute)
    : undefined;
  const nextFinancialClosingDay = typeof payload?.financialClosingDay !== 'undefined'
    ? normalizeFinancialClosingDay(payload.financialClosingDay)
    : undefined;

  const updated = await prisma.tenantSettings.upsert({
    where: { tenantId: tenant.id },
    update: {
      ...(typeof nextStoreName === 'string' ? { storeName: nextStoreName || tenant.name } : {}),
      ...(typeof nextDashboardName === 'string' ? { dashboardName: nextDashboardName || null } : {}),
      ...(typeof nextAddressLines !== 'undefined' ? { addressLines: nextAddressLines } : {}),
      ...(typeof nextLegalFooterLines !== 'undefined' ? { legalFooterLines: nextLegalFooterLines } : {}),
      ...(typeof nextPhone === 'string' ? { phone: nextPhone || null } : {}),
      ...(typeof nextTimezone === 'string' ? { timezone: nextTimezone || DEFAULT_TENANT_SETTINGS.timezone } : {}),
      ...(typeof nextCurrency === 'string' ? { currency: nextCurrency || DEFAULT_TENANT_SETTINGS.currency } : {}),
      ...(typeof nextRentalDayCountMode === 'string' ? { rentalDayCountMode: nextRentalDayCountMode } : {}),
      ...(typeof nextRentalCutoffHour === 'number' ? { rentalCutoffHour: nextRentalCutoffHour } : {}),
      ...(typeof nextRentalCutoffMinute === 'number' ? { rentalCutoffMinute: nextRentalCutoffMinute } : {}),
      ...(typeof nextFinancialClosingDay === 'number' ? { financialClosingDay: nextFinancialClosingDay } : {}),
    },
    create: {
      tenantId: tenant.id,
      storeName: nextStoreName || tenant.name || DEFAULT_TENANT_SETTINGS.storeName,
      dashboardName: typeof nextDashboardName === 'string'
        ? (nextDashboardName || null)
        : DEFAULT_TENANT_SETTINGS.dashboardName,
      addressLines: nextAddressLines || DEFAULT_TENANT_SETTINGS.addressLines,
      phone: typeof nextPhone === 'string' ? (nextPhone || null) : DEFAULT_TENANT_SETTINGS.phone,
      legalFooterLines: nextLegalFooterLines || DEFAULT_TENANT_SETTINGS.legalFooterLines,
      timezone: nextTimezone || DEFAULT_TENANT_SETTINGS.timezone,
      currency: nextCurrency || DEFAULT_TENANT_SETTINGS.currency,
      rentalDayCountMode: nextRentalDayCountMode || DEFAULT_TENANT_SETTINGS.rentalDayCountMode,
      rentalCutoffHour: typeof nextRentalCutoffHour === 'number'
        ? nextRentalCutoffHour
        : DEFAULT_TENANT_SETTINGS.rentalCutoffHour,
      rentalCutoffMinute: typeof nextRentalCutoffMinute === 'number'
        ? nextRentalCutoffMinute
        : DEFAULT_TENANT_SETTINGS.rentalCutoffMinute,
      financialClosingDay: typeof nextFinancialClosingDay === 'number'
        ? nextFinancialClosingDay
        : DEFAULT_TENANT_SETTINGS.financialClosingDay,
    },
  });

  if (nextStoreName && nextStoreName !== tenant.name) {
    await prisma.tenant.update({
      where: { id: tenant.id },
      data: { name: nextStoreName },
    });
  }

  return toTenantSettingsDto(updated);
}

function normalizeCustomerSort(rawSort) {
  const candidate = String(rawSort || 'recent').trim().toLowerCase();
  return CUSTOMER_SORT_OPTIONS.has(candidate) ? candidate : 'recent';
}

async function getCustomerRentalMetrics(client, { customerId, tenantId, branchId }) {
  const aggregate = await client.rental.aggregate({
    where: {
      customerId,
      tenantId,
      branchId,
      deletedAt: null,
    },
    _count: { id: true },
    _max: { date: true },
  });

  return {
    rentalCount: Number(aggregate?._count?.id || 0),
    lastRentalDate: aggregate?._max?.date || null,
  };
}

export async function listCustomers({
  query = '',
  page = 1,
  limit = 50,
  sort = 'recent',
} = {}, context) {
  const keyword = String(query || '').trim();
  const normalizedPage = Math.max(1, Math.trunc(Number(page) || 1));
  const pageSize = Math.min(50, Math.max(1, Math.trunc(Number(limit) || 50)));
  const normalizedSort = normalizeCustomerSort(sort);
  const where = withTenantBranchScope(keyword
    ? {
        AND: [
          {
            OR: [
              { name: { contains: keyword, mode: 'insensitive' } },
              { phone: { contains: keyword, mode: 'insensitive' } },
              { idNumber: { contains: keyword, mode: 'insensitive' } },
              { address: { contains: keyword, mode: 'insensitive' } },
            ],
          },
        ],
      }
    : {}, context, { includeBranchNull: false });

  const sqlConditions = [];
  if (context?.tenantId) {
    sqlConditions.push(Prisma.sql`c."tenantId" = ${context.tenantId}`);
    if (context?.branchId) {
      sqlConditions.push(Prisma.sql`c."branchId" = ${context.branchId}`);
    }
  }
  if (keyword) {
    const escapedPattern = `%${keyword.replace(/[!%_]/g, '!$&')}%`;
    sqlConditions.push(Prisma.sql`(
      c."name" ILIKE ${escapedPattern} ESCAPE '!'
      OR c."phone" ILIKE ${escapedPattern} ESCAPE '!'
      OR COALESCE(c."idNumber", '') ILIKE ${escapedPattern} ESCAPE '!'
      OR COALESCE(c."address", '') ILIKE ${escapedPattern} ESCAPE '!'
    )`);
  }

  const whereSql = sqlConditions.length > 0
    ? Prisma.sql`WHERE ${Prisma.join(sqlConditions, ' AND ')}`
    : Prisma.empty;

  const orderClause = normalizedSort === 'rentals_desc'
    ? Prisma.sql`ORDER BY COUNT(r."id") DESC, MAX(r."date") DESC NULLS LAST, c."updatedAt" DESC, c."id" DESC`
    : normalizedSort === 'last_rental_desc'
      ? Prisma.sql`ORDER BY MAX(r."date") DESC NULLS LAST, COUNT(r."id") DESC, c."updatedAt" DESC, c."id" DESC`
      : Prisma.sql`ORDER BY c."updatedAt" DESC, c."id" DESC`;

  const offset = (normalizedPage - 1) * pageSize;

  const [customers, totalItems] = await prisma.$transaction([
    prisma.$queryRaw`
      SELECT
        c."id",
        c."name",
        c."phone",
        c."address",
        c."guarantee",
        c."guaranteeOther",
        c."idNumber",
        c."createdAt",
        c."updatedAt",
        COUNT(r."id")::int AS "rentalCount",
        MAX(r."date") AS "lastRentalDate"
      FROM "Customer" c
      LEFT JOIN "Rental" r
        ON r."customerId" = c."id"
       AND r."tenantId" = c."tenantId"
       AND (c."branchId" IS NULL OR r."branchId" = c."branchId")
       AND r."deletedAt" IS NULL
      ${whereSql}
      GROUP BY c."id"
      ${orderClause}
      LIMIT ${pageSize} OFFSET ${offset}
    `,
    prisma.customer.count({ where }),
  ]);

  return {
    items: customers.map(toCustomerDto),
    pagination: {
      page: normalizedPage,
      pageSize,
      totalItems,
      totalPages: Math.ceil(totalItems / pageSize),
    },
  };
}

export async function upsertCustomer(payload, context) {
  const tenantId = requireTenantId(context);
  const branchId = requireBranchId(context);
  const parsedCustomer = parseCustomerInput(payload, { requireGuaranteeOther: true });

  let savedCustomer;
  try {
    savedCustomer = await upsertBranchCustomer(prisma, { tenantId, branchId, parsedCustomer });
  } catch (error) {
    if (error?.code !== 'P2002') throw error;
    savedCustomer = await upsertBranchCustomer(prisma, { tenantId, branchId, parsedCustomer });
  }

  const metrics = await getCustomerRentalMetrics(prisma, {
    customerId: savedCustomer.id,
    tenantId,
    branchId,
  });
  return toCustomerDto({ ...savedCustomer, ...metrics });
}

export async function updateCustomerById(customerId, payload, context) {
  const tenantId = requireTenantId(context);
  const branchId = requireBranchId(context);
  const targetId = String(customerId || '').trim();
  if (!targetId) {
    throw new Error('Customer id is required');
  }

  const existing = await prisma.customer.findUnique({
    where: { id: targetId },
  });

  if (!existing) {
    throw new Error('Customer not found');
  }

  if (existing.tenantId !== tenantId || existing.branchId !== branchId) {
    throw new Error('Forbidden');
  }

  const parsedCustomer = parseCustomerInput(payload, { requireGuaranteeOther: true });

  if (parsedCustomer.customerPhone !== existing.phone) {
    const phoneOwner = await prisma.customer.findFirst({
      where: {
        tenantId,
        branchId,
        phone: parsedCustomer.customerPhone,
        id: { not: targetId },
      },
    });

    if (phoneOwner) {
      throw createHttpError(409, 'Customer phone already exists');
    }
  }

  const [updatedCustomer, metrics] = await Promise.all([
    prisma.customer.update({
      where: { id: targetId },
      data: {
        name: parsedCustomer.customerName,
        phone: parsedCustomer.customerPhone,
        address: parsedCustomer.customerAddress || null,
        guarantee: parsedCustomer.guarantee,
        guaranteeOther: parsedCustomer.guaranteeOther,
        idNumber: parsedCustomer.customerIdNumber,
        tenantId,
        branchId,
      },
    }),
    getCustomerRentalMetrics(prisma, { customerId: targetId, tenantId, branchId }),
  ]);

  return toCustomerDto({ ...updatedCustomer, ...metrics });
}

export async function deleteCustomerById(customerId, context) {
  const targetId = String(customerId || '').trim();
  if (!targetId) {
    throw new Error('Customer id is required');
  }

  const existing = await prisma.customer.findUnique({
    where: { id: targetId },
  });

  if (!existing) {
    throw new Error('Customer not found');
  }

  if (context?.tenantId && existing.tenantId && existing.tenantId !== context.tenantId) {
    throw new Error('Forbidden');
  }

  if (context?.branchId && existing.branchId !== context.branchId) {
    throw new Error('Forbidden');
  }

  await prisma.customer.delete({
    where: { id: targetId },
  });

  return toCustomerDto(existing);
}

export async function processReturn(payload, context) {
  const tenantId = requireTenantId(context);
  const branchId = requireBranchId(context);
  const actorUserId = String(context?.actorUserId || '').trim() || null;
  const rentalId = String(payload?.rentalId || '').trim();
  const applyLateFee = Boolean(payload?.applyLateFee);

  if (!rentalId) {
    throw new Error('rentalId is required');
  }

  return withSerializableTransaction(async (tx) => {
    const includeRental = {
      customer: { select: { address: true } },
      items: { orderBy: { createdAt: 'asc' } },
      payments: { orderBy: { paidAt: 'asc' } },
      charges: { orderBy: { chargedAt: 'asc' } },
      returnRecord: true,
    };

    const recoverExistingReturn = async (existingRental) => {
      const { accounting } = getRentalAccountingState(existingRental);
      const chargeAmount = existingRental.charges.reduce((sum, charge) => sum + charge.amount, 0);
      const returnDate = existingRental.returnRecord?.returnDate
        || existingRental.returnDate
        || existingRental.updatedAt
        || new Date();
      const returnNotes = existingRental.returnRecord?.returnNotes
        || existingRental.returnNotes
        || '';
      const additionalFee = chargeAmount || existingRental.returnRecord?.additionalFee || 0;
      const alignedRental = await tx.rental.update({
        where: { id: existingRental.id },
        data: {
          status: 'Returned',
          returnDate,
          returnNotes,
          additionalFee,
          finalTotal: accounting.invoiceTotal,
          paymentStatus: accounting.paymentStatus,
          paymentMethod: accounting.latestPaymentMethod,
          paidAmount: accounting.paidAmount,
        },
        include: includeRental,
      });

      if (alignedRental.returnRecord) {
        return {
          rental: toRentalDto(alignedRental),
          returnRecord: toReturnDto(alignedRental.returnRecord),
          charge: null,
        };
      }

      const returnRecord = await tx.returnRecord.create({
        data: {
          id: createId('RT'),
          rentalId: alignedRental.id,
          customerName: alignedRental.customerName,
          customerPhone: alignedRental.customerPhone,
          tenantId,
          branchId,
          itemsJson: alignedRental.items,
          returnDate,
          returnNotes,
          additionalFee,
          finalTotal: accounting.invoiceTotal,
        },
      });
      return {
        rental: toRentalDto(alignedRental),
        returnRecord: toReturnDto(returnRecord),
        charge: null,
      };
    };

    const initialRental = await tx.rental.findUnique({
      where: { id: rentalId },
      include: includeRental,
    });
    if (!initialRental) throw new Error('Rental not found');
    if (initialRental.tenantId !== tenantId || initialRental.branchId !== branchId) throw new Error('Forbidden');
    if (initialRental.deletedAt) throw new Error('Rental already deleted');
    if (isReturnedRentalStatus(initialRental.status) || initialRental.returnRecord) {
      return recoverExistingReturn(initialRental);
    }

    const returnedAt = new Date();
    const claimed = await tx.rental.updateMany({
      where: {
        id: rentalId,
        tenantId,
        branchId,
        deletedAt: null,
        returnRecord: { is: null },
        NOT: [...RETURNED_RENTAL_STATUSES].map((status) => ({
          status: { equals: status, mode: 'insensitive' },
        })),
      },
      data: { updatedAt: returnedAt },
    });
    if (claimed.count === 0) {
      const latestRental = await tx.rental.findUnique({ where: { id: rentalId }, include: includeRental });
      if (latestRental && latestRental.tenantId === tenantId && latestRental.branchId === branchId && !latestRental.deletedAt
        && (isReturnedRentalStatus(latestRental.status) || latestRental.returnRecord)) {
        return recoverExistingReturn(latestRental);
      }
      throw new Error('Rental already returned');
    }

    // The claim serializes this return against rental edits. Reload every mutable
    // relation after the claim so stock and charges use the winning snapshot.
    const rental = await tx.rental.findUnique({
      where: { id: rentalId },
      include: includeRental,
    });
    if (!rental) throw new Error('Rental not found');

    const tenantSettings = await tx.tenantSettings.findUnique({
      where: { tenantId },
      select: { timezone: true, rentalDayCountMode: true, rentalCutoffHour: true, rentalCutoffMinute: true },
    });
    const lateDays = calculateBillableLateDays(rental.plannedReturnDate, returnedAt, tenantSettings);
    const dailyRate = rental.duration > 0 ? Math.round(rental.total / rental.duration) : 0;
    const calculatedAmount = lateDays * dailyRate;
    const lateFeeMode = String(payload?.lateFeeMode || 'NOMINAL').trim().toUpperCase() === 'PERCENT'
      ? 'PERCENT'
      : 'NOMINAL';
    let lateFeeAmount = 0;
    let lateFeePercent = null;
    if (!applyLateFee) {
      lateFeeAmount = 0;
    } else if (lateFeeMode === 'PERCENT') {
      lateFeePercent = Number(payload?.lateFeePercent);
      if (!Number.isFinite(lateFeePercent) || lateFeePercent < 0 || lateFeePercent > 10000) {
        throw new Error('lateFeePercent must be a number >= 0');
      }
      lateFeeAmount = Math.round((rental.total * lateFeePercent) / 100);
    } else {
      const rawLateFee = payload?.lateFeeAmount == null ? calculatedAmount : Number(payload.lateFeeAmount);
      if (!Number.isFinite(rawLateFee) || rawLateFee < 0) {
        throw new Error('lateFeeAmount must be a number >= 0');
      }
      lateFeeAmount = Math.round(rawLateFee);
    }

    let charge = null;
    const charges = [...rental.charges];
    if (applyLateFee && lateFeeAmount > 0) {
      let description;
      if (lateFeeMode === 'PERCENT') {
        description = `Denda ${lateFeePercent}% dari total sewa`;
      } else if (lateDays > 0 && lateFeeAmount === calculatedAmount) {
        description = `Keterlambatan ${lateDays} hari x Rp ${dailyRate.toLocaleString('id-ID')}`;
      } else if (lateDays > 0) {
        description = `Keterlambatan ${lateDays} hari (nominal disesuaikan kasir)`;
      } else {
        description = 'Denda / biaya tambahan (penyesuaian kasir)';
      }

      const useDailyBreakdown = lateFeeMode !== 'PERCENT' && lateDays > 0;
      charge = await tx.rentalCharge.create({
        data: {
          rentalId: rental.id,
          tenantId,
          branchId,
          type: 'LATE_FEE',
          description,
          quantity: useDailyBreakdown ? lateDays : 1,
          unitAmount: useDailyBreakdown ? dailyRate : lateFeeAmount,
          amount: lateFeeAmount,
          chargedAt: returnedAt,
          createdByUserId: actorUserId,
        },
      });
      charges.push(charge);
    }

    const accounting = deriveRentalAccounting({
      baseTotal: rental.total,
      charges,
      payments: rental.payments,
    });
    const additionalFee = charges.reduce((sum, row) => sum + row.amount, 0);
    const updatedRental = await tx.rental.update({
      where: { id: rental.id },
      data: {
        status: 'Returned',
        returnDate: returnedAt,
        returnNotes: payload?.returnNotes || '',
        additionalFee,
        finalTotal: accounting.invoiceTotal,
        paymentStatus: accounting.paymentStatus,
        paymentMethod: accounting.latestPaymentMethod,
        paidAmount: accounting.paidAmount,
      },
      include: includeRental,
    });

    for (const rentalItem of rental.items) {
      await tx.item.updateMany({
        where: {
          id: rentalItem.itemId,
          tenantId,
          OR: [{ branchId }, { branchId: null }],
        },
        data: { stock: { increment: rentalItem.qty } },
      });
    }

    const returnRecord = await tx.returnRecord.create({
      data: {
        id: createId('RT'),
        rentalId: rental.id,
        customerName: rental.customerName,
        customerPhone: rental.customerPhone,
        tenantId,
        branchId,
        itemsJson: rental.items,
        returnDate: returnedAt,
        returnNotes: payload?.returnNotes || '',
        additionalFee,
        finalTotal: accounting.invoiceTotal,
      },
    });
    return {
      rental: toRentalDto(updatedRental),
      returnRecord: toReturnDto(returnRecord),
      charge: charge ? toRentalChargeDto(charge) : null,
    };
  });
}
export async function verifyUserPasswordById(userId, plainPassword, passwordPepper) {
  const targetId = String(userId || '').trim();
  if (!targetId) {
    throw new Error('User id is required');
  }

  const user = await prisma.user.findUnique({
    where: { id: targetId },
  });

  if (!user) {
    throw new Error('User not found');
  }

  return verifyPassword(plainPassword, user.passwordHash, passwordPepper);
}

export async function assertRentalInContext(rentalId, context) {
  const tenantId = requireTenantId(context);
  const branchId = requireBranchId(context);
  const targetRentalId = String(rentalId || '').trim();
  const rental = await prisma.rental.findFirst({
    where: {
      id: targetRentalId,
      tenantId,
      branchId,
      deletedAt: null,
    },
    select: { id: true },
  });

  if (!rental) {
    const error = new Error('Forbidden');
    error.statusCode = 403;
    throw error;
  }
}

function toAuditRentalSnapshot(rental) {
  const totalDue = Number(
    rental.finalTotal == null ? rental.total : rental.finalTotal,
  );
  const paymentStatus = String(rental.paymentStatus || 'LUNAS').toUpperCase();
  const rawPaidAmount = Math.max(0, Number(rental.paidAmount || 0));
  const normalizedPaidAmount = paymentStatus === 'LUNAS'
    ? (rawPaidAmount > 0 ? Math.min(rawPaidAmount, totalDue) : totalDue)
    : Math.min(rawPaidAmount, totalDue);

  return {
    id: rental.id,
    customerId: rental.customerId || null,
    customerName: rental.customerName,
    customerPhone: rental.customerPhone,
    guarantee: rental.guarantee,
    guaranteeOther: rental.guaranteeOther || null,
    idNumber: rental.idNumber || null,
    identityCardHeld: rental.identityCardHeld !== false,
    duration: Number(rental.duration),
    subtotal: rental.subtotal ?? (rental.total + (Number(rental.discountAmount) || 0)),
    discount: {
      type: rental.discountType || 'NOMINAL',
      value: Number(rental.discountValue || 0),
      amount: Number(rental.discountAmount || 0),
    },
    total: rental.total,
    paymentStatus,
    paymentMethod: rental.paymentMethod || 'TUNAI',
    paidAmount: normalizedPaidAmount,
    remainingAmount: Math.max(0, totalDue - normalizedPaidAmount),
    status: rental.status,
    date: rental.date.toISOString(),
    plannedReturnDate: rental.plannedReturnDate ? rental.plannedReturnDate.toISOString() : null,
    returnDate: rental.returnDate ? rental.returnDate.toISOString() : null,
    returnNotes: rental.returnNotes || null,
    additionalFee: rental.additionalFee,
    finalTotal: rental.finalTotal ?? null,
    items: rental.items.map((item) => ({
      id: item.id,
      itemId: item.itemId,
      itemName: item.itemName,
      categoryName: item.categoryName,
      price: item.price,
      qty: item.qty,
      notes: item.notes || '',
    })),
  };
}

export async function deleteRentalByAdmin({ actorUserId, rentalId, reason, context }) {
  const tenantId = requireTenantId(context);
  const branchId = requireBranchId(context);
  const actorId = String(actorUserId || '').trim();
  const targetRentalId = String(rentalId || '').trim();
  const deleteReason = String(reason || '').trim();

  if (!actorId) {
    throw new Error('Actor user id is required');
  }

  if (!targetRentalId) {
    throw new Error('Rental id is required');
  }

  if (!deleteReason) {
    throw new Error('Delete reason is required');
  }

  const result = await withSerializableTransaction(async (tx) => {
    await tx.$queryRaw`
      SELECT "id"
      FROM "Rental"
      WHERE "id" = ${targetRentalId}
      FOR UPDATE
    `;

    const rental = await tx.rental.findUnique({
      where: { id: targetRentalId },
      include: {
        ...RENTAL_RELATIONS_INCLUDE,
        returnRecord: true,
      },
    });

    if (!rental) {
      throw new Error('Rental not found');
    }

    if (context?.tenantId && rental.tenantId && rental.tenantId !== context.tenantId) {
      throw new Error('Forbidden');
    }

    if (context?.branchId && rental.branchId && rental.branchId !== context.branchId) {
      throw new Error('Forbidden');
    }

    if (rental.deletedAt) {
      throw new Error('Rental already deleted');
    }

    const activeClaim = await tx.rental.updateMany({
      where: {
        id: rental.id,
        tenantId,
        branchId,
        deletedAt: null,
        returnRecord: { is: null },
        NOT: [...RETURNED_RENTAL_STATUSES].map((status) => ({
          status: {
            equals: status,
            mode: 'insensitive',
          },
        })),
      },
      data: {
        deletedAt: new Date(),
        deletedByUserId: actorId,
        deleteReason,
      },
    });

    if (activeClaim.count === 0) {
      const inactiveClaim = await tx.rental.updateMany({
        where: {
          id: rental.id,
          tenantId,
          branchId,
          deletedAt: null,
        },
        data: {
          deletedAt: new Date(),
          deletedByUserId: actorId,
          deleteReason,
        },
      });

      if (inactiveClaim.count !== 1) {
        throw new Error('Rental already deleted');
      }
    }

    if (activeClaim.count === 1) {
      for (const rentalItem of rental.items) {
        await tx.item.updateMany({
          where: { id: rentalItem.itemId },
          data: {
            stock: {
              increment: rentalItem.qty,
            },
          },
        });
      }
    }

    const updated = await tx.rental.findUnique({
      where: { id: rental.id },
      include: {
        ...RENTAL_RELATIONS_INCLUDE,
        returnRecord: true,
      },
    });

    if (!updated) {
      throw new Error('Rental not found');
    }

    await tx.auditLog.create({
      data: {
        actorUserId: actorId,
        tenantId,
        branchId,
        action: 'rental.delete',
        targetType: 'rental',
        targetId: rental.id,
        snapshotBefore: toAuditRentalSnapshot(updated),
      },
    });

    return toRentalDto(updated);
  });

  return result;
}

export async function findUserByUsername(username) {
  return prisma.user.findUnique({
    where: { username },
  });
}

export async function getUserTenantMembershipSummary(userId) {
  const actorId = String(userId || '').trim();
  if (!actorId) {
    return { total: 0, active: 0, activeOnActiveTenant: 0 };
  }

  const [total, active, activeOnActiveTenant] = await prisma.$transaction([
    prisma.userMembership.count({
      where: { userId: actorId },
    }),
    prisma.userMembership.count({
      where: {
        userId: actorId,
        status: 'active',
      },
    }),
    prisma.userMembership.count({
      where: {
        userId: actorId,
        status: 'active',
        tenant: {
          status: 'active',
        },
      },
    }),
  ]);

  return { total, active, activeOnActiveTenant };
}

export async function findUserById(id) {
  return prisma.user.findUnique({
    where: { id },
  });
}

export async function rehashUserPassword(
  userId,
  plainPassword,
  passwordPepper,
  originalPasswordHash,
) {
  const targetId = String(userId || '').trim();
  if (!targetId) {
    throw new Error('User id is required');
  }
  if (!originalPasswordHash) {
    throw new Error('Original password hash is required');
  }

  const passwordHash = await hashPassword(plainPassword, passwordPepper);
  const updated = await prisma.user.updateMany({
    where: {
      id: targetId,
      passwordHash: originalPasswordHash,
    },
    data: {
      passwordHash,
    },
  });
  return updated.count === 1;
}

function toUserDto(user) {
  return {
    id: user.id,
    username: user.username,
    role: normalizeRole(user.role),
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

export async function listUsers() {
  const users = await prisma.user.findMany({
    orderBy: { createdAt: 'asc' },
  });

  return users.map(toUserDto);
}

export async function listTenantUsersForUser({
  userId,
  role,
  tenantId,
}) {
  const tenant = await resolveTenantForUser({
    userId,
    role,
    requestedTenantId: tenantId || 'current',
  });

  await ensureCanAdministerTenant({
    actorUserId: userId,
    actorRole: role,
    tenantId: tenant.id,
  });

  const memberships = await prisma.userMembership.findMany({
    where: {
      tenantId: tenant.id,
    },
    include: {
      user: true,
    },
    orderBy: { createdAt: 'asc' },
  });

  return memberships.map((membership) => ({
    ...toUserDto(membership.user),
    tenantMembershipId: membership.id,
    tenantRole: membership.role,
    tenantStatus: membership.status,
  }));
}

export async function createUser(payload, passwordPepper) {
  const normalizedUsername = String(payload.username || '').trim().toLowerCase();
  const role = normalizeRole(payload.role || 'kasir');
  const password = String(payload.password || '');

  if (!normalizedUsername) {
    throw new Error('Username is required');
  }

  if (!password) {
    throw new Error('Password is required');
  }

  if (!USER_ROLES.has(role)) {
    throw new Error('Role is invalid');
  }

  const existing = await prisma.user.findUnique({
    where: { username: normalizedUsername },
  });

  if (existing) {
    throw new Error('Username already exists');
  }

  const passwordHash = await hashPassword(password, passwordPepper);
  const created = await prisma.user.create({
    data: {
      username: normalizedUsername,
      passwordHash,
      role,
    },
  });

  return toUserDto(created);
}

export async function createTenantUserForUser({
  actorUserId,
  actorRole,
  tenantId,
  payload,
  passwordPepper,
}) {
  const tenant = await resolveTenantForUser({
    userId: actorUserId,
    role: actorRole,
    requestedTenantId: tenantId || 'current',
  });

  const normalizedUsername = String(payload?.username || '').trim().toLowerCase();
  const password = String(payload?.password || '');
  const membershipRole = String(payload?.tenantRole || 'kasir').trim().toLowerCase();

  if (!normalizedUsername) {
    throw new Error('Username is required');
  }

  if (!password) {
    throw new Error('Password is required');
  }

  if (password.length < 8) {
    throw new Error('Password must be at least 8 characters');
  }

  if (membershipRole !== 'admin' && membershipRole !== 'kasir') {
    throw new Error('Tenant role is invalid');
  }

  const passwordHash = await hashPassword(password, passwordPepper);
  const created = await prisma.$transaction(async (tx) => {
    await lockTenantMembershipMutations(tx, tenant.id);
    await ensureCanAdministerTenant({
      actorUserId,
      actorRole,
      tenantId: tenant.id,
      client: tx,
    });
    await assertTenantCanManageStaff(tenant.id, {
      addsActiveMembership: true,
      client: tx,
    });

    const existingUser = await tx.user.findUnique({
      where: { username: normalizedUsername },
    });
    if (existingUser) {
      throw new Error('Username already exists');
    }

    const newUser = await tx.user.create({
      data: {
        username: normalizedUsername,
        passwordHash,
        role: 'kasir',
      },
    });

    const membership = await tx.userMembership.create({
      data: {
        userId: newUser.id,
        tenantId: tenant.id,
        role: membershipRole,
        status: 'active',
      },
    });

    return {
      user: newUser,
      membership,
    };
  });

  return {
    ...toUserDto(created.user),
    tenantMembershipId: created.membership.id,
    tenantRole: created.membership.role,
    tenantStatus: created.membership.status,
  };
}

export async function onboardTenantForPlatformAdmin(payload, passwordPepper) {
  const normalizedUsername = String(payload?.ownerUsername || '').trim().toLowerCase();
  const password = String(payload?.ownerPassword || '');
  const storeName = String(payload?.storeName || '').trim();
  const storeSlugInput = String(payload?.storeSlug || '').trim().toLowerCase();
  const tenantStatus = String(payload?.tenantStatus || 'active').trim().toLowerCase();
  const initialBranchCode = String(payload?.initialBranchCode || DEFAULT_BRANCH_CODE).trim().toLowerCase();
  const initialBranchName = String(payload?.initialBranchName || DEFAULT_BRANCH_NAME).trim();
  const planId = String(payload?.planId || '').trim();
  const subscriptionStatus = String(payload?.subscriptionStatus || 'active').trim().toLowerCase();
  const startsAt = payload?.startsAt ? parseIsoDate(payload.startsAt, 'startsAt') : new Date();
  const endsAt = Object.prototype.hasOwnProperty.call(payload || {}, 'endsAt')
    ? parseOptionalIsoDate(payload.endsAt, 'endsAt')
    : null;
  const graceEndsAt = Object.prototype.hasOwnProperty.call(payload || {}, 'graceEndsAt')
    ? parseOptionalIsoDate(payload.graceEndsAt, 'graceEndsAt')
    : null;
  const billingNotes = String(payload?.billingNotes || '').trim();
  const tenantSlug = slugifyTenant(storeSlugInput || storeName);

  if (!normalizedUsername) {
    throw new Error('Username is required');
  }

  if (!password) {
    throw new Error('Password is required');
  }

  if (password.length < 8) {
    throw new Error('Password must be at least 8 characters');
  }

  if (!storeName) {
    throw new Error('Store name is required');
  }

  if (!tenantSlug) {
    throw new Error('Store slug is invalid');
  }

  if (!initialBranchCode) {
    throw new Error('Initial branch code is required');
  }

  if (!initialBranchName) {
    throw new Error('Initial branch name is required');
  }

  if (!TENANT_STATUSES.has(tenantStatus)) {
    throw new Error('Tenant status is invalid');
  }

  if (!SUBSCRIPTION_STATUSES.has(subscriptionStatus)) {
    throw new Error('Subscription status is invalid');
  }

  if (!planId) {
    throw new Error('Plan id is required');
  }

  const existingUser = await prisma.user.findUnique({
    where: { username: normalizedUsername },
  });

  if (existingUser) {
    throw new Error('Username already exists');
  }

  const existingTenant = await prisma.tenant.findUnique({
    where: { slug: tenantSlug },
  });

  if (existingTenant) {
    throw new Error('Store slug already exists');
  }

  const passwordHash = await hashPassword(password, passwordPepper);
  const created = await prisma.$transaction(async (tx) => {
    const selectedPlan = await tx.plan.findUnique({
      where: { id: planId },
    });
    if (!selectedPlan) {
      throw new Error('Plan not found');
    }

    const tenant = await tx.tenant.create({
      data: {
        slug: tenantSlug,
        name: storeName,
        status: tenantStatus,
      },
    });

    const branch = await tx.branch.create({
      data: {
        tenantId: tenant.id,
        code: initialBranchCode,
        name: initialBranchName,
        status: 'active',
      },
    });

    await tx.tenantSettings.create({
      data: {
        tenantId: tenant.id,
        storeName,
        dashboardName: DEFAULT_TENANT_SETTINGS.dashboardName,
        addressLines: DEFAULT_TENANT_SETTINGS.addressLines,
        phone: DEFAULT_TENANT_SETTINGS.phone,
        legalFooterLines: DEFAULT_TENANT_SETTINGS.legalFooterLines,
        timezone: DEFAULT_TENANT_SETTINGS.timezone,
        currency: DEFAULT_TENANT_SETTINGS.currency,
        rentalDayCountMode: DEFAULT_TENANT_SETTINGS.rentalDayCountMode,
        rentalCutoffHour: DEFAULT_TENANT_SETTINGS.rentalCutoffHour,
        rentalCutoffMinute: DEFAULT_TENANT_SETTINGS.rentalCutoffMinute,
      },
    });

    await tx.category.createMany({
      data: DEFAULT_CATEGORIES.map((name) => ({
        tenantId: tenant.id,
        name,
      })),
    });

    await ensureTenantSubscriptionForTenant(tx, tenant.id, {
      planId: selectedPlan.id,
      status: subscriptionStatus,
      startsAt,
      endsAt,
      graceEndsAt,
      billingNotes,
      forcePlanUpdate: true,
      forceStatusUpdate: true,
    });

    const user = await tx.user.create({
      data: {
        username: normalizedUsername,
        passwordHash,
        role: 'kasir',
      },
    });

    const membership = await tx.userMembership.create({
      data: {
        userId: user.id,
        tenantId: tenant.id,
        role: 'owner',
        status: 'active',
      },
    });

    await tx.userBranchAccess.create({
      data: {
        userId: user.id,
        branchId: branch.id,
        role: 'admin',
      },
    });

    const subscription = await tx.tenantSubscription.findUnique({
      where: { tenantId: tenant.id },
      include: {
        plan: {
          include: { features: true },
        },
      },
    });

    return { user, membership, tenant, branch, subscription };
  });

  return {
    tenant: {
      ...toTenantDto(created.tenant),
      ownerUsernames: [created.user.username],
      branchCount: 1,
      membershipCount: 1,
      subscription: created.subscription ? toTenantSubscriptionDto(created.subscription) : null,
    },
    owner: {
      ...toUserDto(created.user),
      tenantMembershipId: created.membership.id,
      tenantRole: created.membership.role,
      membershipStatus: created.membership.status,
    },
    initialBranch: toBranchDto(created.branch),
  };
}

export async function updateUserByAdmin(userId, payload) {
  const targetId = String(userId || '').trim();
  if (!targetId) {
    throw new Error('User id is required');
  }

  const existing = await prisma.user.findUnique({
    where: { id: targetId },
  });

  if (!existing) {
    throw new Error('User not found');
  }

  const normalizedUsername = String(payload?.username || '').trim().toLowerCase();
  const role = normalizeRole(payload?.role);

  if (!normalizedUsername) {
    throw new Error('Username is required');
  }

  if (!role) {
    throw new Error('Role is required');
  }

  if (!USER_ROLES.has(role)) {
    throw new Error('Role is invalid');
  }

  if (normalizedUsername !== existing.username) {
    const usernameOwner = await prisma.user.findUnique({
      where: { username: normalizedUsername },
    });

    if (usernameOwner) {
      throw new Error('Username already exists');
    }
  }

  await assertNotLastPrivilegedUser(existing.role, role);

  const updated = await prisma.user.update({
    where: { id: targetId },
    data: {
      username: normalizedUsername,
      role,
    },
  });

  return toUserDto(updated);
}

export async function changeUserPasswordByAdmin(userId, newPassword, passwordPepper) {
  const targetId = String(userId || '').trim();
  if (!targetId) {
    throw new Error('User id is required');
  }

  const existing = await prisma.user.findUnique({
    where: { id: targetId },
  });

  if (!existing) {
    throw new Error('User not found');
  }

  const passwordHash = await hashPassword(newPassword, passwordPepper);
  await prisma.user.update({
    where: { id: targetId },
    data: {
      passwordHash,
    },
  });

  return { updated: true };
}

export async function changeOwnPassword(userId, currentPassword, newPassword, passwordPepper) {
  const targetId = String(userId || '').trim();
  if (!targetId) {
    throw new Error('User id is required');
  }

  const existing = await prisma.user.findUnique({
    where: { id: targetId },
  });

  if (!existing) {
    throw new Error('User not found');
  }

  const validCurrentPassword = await verifyPassword(
    currentPassword,
    existing.passwordHash,
    passwordPepper,
  );
  if (!validCurrentPassword) {
    throw new Error('Current password is incorrect');
  }

  const passwordHash = await hashPassword(newPassword, passwordPepper);
  await prisma.user.update({
    where: { id: targetId },
    data: {
      passwordHash,
    },
  });

  return { updated: true };
}

async function assertNotLastPrivilegedUser(existingRole, nextRole = null) {
  const normalizedExisting = normalizeRole(existingRole);
  if (normalizedExisting !== 'admin' && normalizedExisting !== 'superuser') {
    return;
  }
  if (nextRole && normalizeRole(nextRole) === normalizedExisting) {
    return;
  }
  const remainingCount = await prisma.user.count({
    where: { role: normalizedExisting },
  });
  if (remainingCount <= 1) {
    throw new Error(`At least one ${normalizedExisting} account is required`);
  }
}

export async function deleteUserByAdmin(actorUserId, targetUserId) {
  const actorId = String(actorUserId || '').trim();
  const userId = String(targetUserId || '').trim();

  if (!actorId) {
    throw new Error('Actor user id is required');
  }

  if (!userId) {
    throw new Error('User id is required');
  }

  if (actorId === userId) {
    throw new Error('You cannot delete your own account');
  }

  const existing = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!existing) {
    throw new Error('User not found');
  }

  await assertNotLastPrivilegedUser(existing.role);

  await prisma.user.delete({
    where: { id: userId },
  });

  return toUserDto(existing);
}
