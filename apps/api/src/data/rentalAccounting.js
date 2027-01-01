const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TIMEZONE = 'Asia/Jakarta';
const RENTAL_DAY_COUNT_MODES = new Set(['ROLLING_24H', 'DAILY_CUTOFF']);
const DEFAULT_RENTAL_DAY_POLICY = {
  mode: 'ROLLING_24H',
  cutoffHour: 8,
  cutoffMinute: 0,
};
const DATE_TIME_FORMATTER_CACHE = new Map();

function pickPolicyValue(settings, settingsKey, policyKey) {
  if (!settings) {
    return undefined;
  }

  if (Object.prototype.hasOwnProperty.call(settings, settingsKey)) {
    return settings[settingsKey];
  }

  return settings[policyKey];
}

function normalizeRentalDayCountMode(rawMode) {
  const mode = String(rawMode || DEFAULT_RENTAL_DAY_POLICY.mode)
    .trim()
    .toUpperCase();
  return RENTAL_DAY_COUNT_MODES.has(mode)
    ? mode
    : DEFAULT_RENTAL_DAY_POLICY.mode;
}

function normalizeCutoffHour(rawHour) {
  const parsed = Number(rawHour);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_RENTAL_DAY_POLICY.cutoffHour;
  }

  return Math.min(23, Math.max(0, Math.trunc(parsed)));
}

function normalizeCutoffMinute(rawMinute) {
  const parsed = Number(rawMinute);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_RENTAL_DAY_POLICY.cutoffMinute;
  }

  return Math.min(59, Math.max(0, Math.trunc(parsed)));
}

function normalizeAmount(value) {
  return Math.max(0, Math.trunc(Number(value) || 0));
}

function normalizeTimeZone(rawTimeZone) {
  const candidate = String(rawTimeZone || '').trim() || DEFAULT_TIMEZONE;
  if (DATE_TIME_FORMATTER_CACHE.has(candidate)) {
    return candidate;
  }

  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: candidate,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    DATE_TIME_FORMATTER_CACHE.set(candidate, formatter);
    return candidate;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

function getDateTimePartsInTimeZone(targetDate, timeZone) {
  const safeZone = normalizeTimeZone(timeZone);
  let formatter = DATE_TIME_FORMATTER_CACHE.get(safeZone);
  if (!formatter) {
    normalizeTimeZone(safeZone);
    formatter = DATE_TIME_FORMATTER_CACHE.get(safeZone);
  }
  const parts = formatter.formatToParts(targetDate);
  const readPart = (type) => Number(parts.find((part) => part.type === type)?.value);
  return {
    year: readPart('year'),
    month: readPart('month'),
    day: readPart('day'),
    hour: readPart('hour') % 24,
    minute: readPart('minute'),
  };
}

function toCutoffBucketIndex(targetDate, cutoffHour, cutoffMinute, timeZone = DEFAULT_TIMEZONE) {
  const { year, month, day, hour, minute } = getDateTimePartsInTimeZone(targetDate, timeZone);
  const isBeforeCutoff = hour < cutoffHour || (hour === cutoffHour && minute < cutoffMinute);
  const utcDayIndex = Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);
  return isBeforeCutoff ? utcDayIndex - 1 : utcDayIndex;
}

export function resolveRentalDayPolicy(settings) {
  const rawTimezone = pickPolicyValue(settings, 'timezone', 'timeZone');
  return {
    mode: normalizeRentalDayCountMode(pickPolicyValue(settings, 'rentalDayCountMode', 'mode')),
    cutoffHour: normalizeCutoffHour(pickPolicyValue(settings, 'rentalCutoffHour', 'cutoffHour')),
    cutoffMinute: normalizeCutoffMinute(pickPolicyValue(settings, 'rentalCutoffMinute', 'cutoffMinute')),
    ...(rawTimezone !== undefined ? { timezone: normalizeTimeZone(rawTimezone) } : {}),
  };
}

export function normalizeHalfDayDuration(rawDuration) {
  const value = typeof rawDuration === 'boolean'
    || rawDuration === null
    || (typeof rawDuration === 'string' && rawDuration.trim() === '')
    ? Number.NaN
    : Number(rawDuration);

  if (!Number.isFinite(value) || value < 0.5 || Math.abs((value * 2) - Math.round(value * 2)) >= 1e-9) {
    throw new Error('Durasi sewa harus minimal 0.5 hari dengan kelipatan 0.5.');
  }

  return Math.round(value * 2) / 2;
}

export function calculateRentalPricing({
  items = [],
  duration = 1,
  discountType = 'NOMINAL',
  discountValue = 0,
} = {}) {
  const normalizedDuration = normalizeHalfDayDuration(duration);
  const subtotal = Math.round(
    items.reduce((sum, item) => sum + (Number(item?.price || 0) * Number(item?.qty || 0)), 0)
    * normalizedDuration,
  );
  const normalizedType = String(discountType || 'NOMINAL').trim().toUpperCase() === 'PERCENT'
    ? 'PERCENT'
    : 'NOMINAL';
  const rawVal = typeof discountValue === 'boolean'
    ? Number.NaN
    : (discountValue == null || (typeof discountValue === 'string' && discountValue.trim() === '')
      ? 0
      : Number(discountValue));

  if (normalizedType === 'PERCENT') {
    if (!Number.isFinite(rawVal) || rawVal < 0 || rawVal > 100) {
      throw new Error('Persentase diskon harus antara 0 sampai 100.');
    }
    const discountAmount = Math.min(subtotal, Math.max(0, Math.round((subtotal * rawVal) / 100)));
    return {
      subtotal,
      discountType: normalizedType,
      discountValue: rawVal,
      discountAmount,
      total: Math.max(0, subtotal - discountAmount),
    };
  }

  if (!Number.isFinite(rawVal) || rawVal < 0) {
    throw new Error('Nominal diskon tidak boleh negatif.');
  }
  const rounded = Math.round(rawVal);
  if (rounded > subtotal) {
    throw new Error('Nominal diskon tidak boleh melebihi subtotal sewa.');
  }

  return {
    subtotal,
    discountType: normalizedType,
    discountValue: rounded,
    discountAmount: rounded,
    total: Math.max(0, subtotal - rounded),
  };
}

export function calculateRentalDurationFromRange(startDate, endDate, rentalPolicy) {
  if (!(startDate instanceof Date) || Number.isNaN(startDate.getTime())) {
    throw new Error('rentalStartAt is invalid');
  }

  if (!(endDate instanceof Date) || Number.isNaN(endDate.getTime())) {
    throw new Error('rentalEndAt is invalid');
  }

  const diffMs = endDate.getTime() - startDate.getTime();
  if (diffMs <= 0) {
    throw new Error('rentalEndAt must be after rentalStartAt');
  }

  if (rentalPolicy.mode === 'DAILY_CUTOFF') {
    const timeZone = normalizeTimeZone(rentalPolicy?.timezone || rentalPolicy?.timeZone);
    const startBucket = toCutoffBucketIndex(startDate, rentalPolicy.cutoffHour, rentalPolicy.cutoffMinute, timeZone);
    const endBucket = toCutoffBucketIndex(endDate, rentalPolicy.cutoffHour, rentalPolicy.cutoffMinute, timeZone);
    return Math.max(1, (endBucket - startBucket) + 1);
  }

  return Math.max(1, Math.ceil(diffMs / DAY_MS));
}

export function calculateBillableLateDays(plannedReturnDate, returnedAt, policyInput) {
  const due = new Date(plannedReturnDate);
  const returned = new Date(returnedAt);
  if (Number.isNaN(due.getTime()) || Number.isNaN(returned.getTime()) || returned <= due) {
    return 0;
  }

  return calculateRentalDurationFromRange(due, returned, resolveRentalDayPolicy(policyInput));
}

export function deriveRentalAccounting({ baseTotal = 0, charges = [], payments = [] } = {}) {
  const invoiceTotal = normalizeAmount(baseTotal)
    + charges.reduce((sum, row) => sum + normalizeAmount(row?.amount), 0);
  const paidAmount = payments.reduce((sum, row) => sum + normalizeAmount(row?.amount), 0);
  const remainingAmount = Math.max(0, invoiceTotal - paidAmount);
  const paymentStatus = remainingAmount === 0
    ? 'LUNAS'
    : paidAmount > 0 ? 'SEBAGIAN' : 'BELUM_BAYAR';
  const latestPayment = [...payments].sort((a, b) => new Date(b.paidAt) - new Date(a.paidAt))[0];

  return {
    invoiceTotal,
    paidAmount,
    remainingAmount,
    paymentStatus,
    latestPaymentMethod: latestPayment?.method || 'TUNAI',
  };
}
