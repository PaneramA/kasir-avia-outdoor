import { toJakartaDateKey, getCurrentJakartaDateKey } from './financial';
import { getPlannedReturnDate, toDate } from './rentalTime';

export const RETURN_DUE_STATUSES = Object.freeze({
  overdue: 'overdue',
  dueToday: 'dueToday',
  upcoming: 'upcoming',
  unknown: 'unknown',
});

function getPaymentInfo(rental) {
  const paidAmount = Number(rental?.payment?.paidAmount || 0) || 0;
  const totalDue = Number(rental?.payment?.totalDue ?? rental?.total ?? 0) || 0;
  const remainingAmount = Number(
    rental?.payment?.remainingAmount ?? Math.max(0, totalDue - paidAmount),
  ) || 0;

  return {
    status: String(rental?.payment?.status || 'LUNAS').toUpperCase(),
    paidAmount,
    totalDue,
    remainingAmount,
    isUnpaid: remainingAmount > 0,
  };
}

export function getReturnDueStatus(rental, now = new Date()) {
  const dueDate = getPlannedReturnDate(rental);
  const dueDateKey = toJakartaDateKey(dueDate);
  if (!dueDateKey) {
    return RETURN_DUE_STATUSES.unknown;
  }

  const todayDateKey = getCurrentJakartaDateKey(now);
  if (dueDateKey < todayDateKey) {
    return RETURN_DUE_STATUSES.overdue;
  }
  if (dueDateKey === todayDateKey) {
    return RETURN_DUE_STATUSES.dueToday;
  }
  return RETURN_DUE_STATUSES.upcoming;
}

export function filterReturnRentals(rentals = [], { search = '', status = 'all', now = new Date() } = {}) {
  const keyword = String(search || '').trim().toLowerCase();
  const normalizedStatus = String(status || 'all').trim();

  return (Array.isArray(rentals) ? rentals : []).filter((rental) => {
    if (String(rental?.status || '').toLowerCase() !== 'active') {
      return false;
    }

    const payment = getPaymentInfo(rental);
    const dueStatus = getReturnDueStatus(rental, now);
    const itemNames = (Array.isArray(rental?.items) ? rental.items : [])
      .map((item) => String(item?.name || '').toLowerCase())
      .join(' ');
    const searchableText = [
      rental?.customer?.name,
      rental?.customer?.phone,
      rental?.id,
      itemNames,
    ].map((value) => String(value || '').toLowerCase()).join(' ');

    return (!keyword || searchableText.includes(keyword))
      && (normalizedStatus === 'all'
        || (normalizedStatus === 'unpaid' && payment.isUnpaid)
        || dueStatus === normalizedStatus);
  });
}

export function addDaysToDateKey(dateKey, days = 1) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || '').trim());
  if (!match) {
    return '';
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day + Number(days || 0)));
  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return [
    String(date.getUTCFullYear()).padStart(4, '0'),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

export function hasHalfDayRemainder(duration) {
  const numeric = Number(duration);
  return Number.isFinite(numeric) && numeric > 0 && Math.round(numeric * 2) % 2 === 1;
}

export function diffDateKeys(endDateKey, startDateKey) {
  const endMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(endDateKey || '').trim());
  const startMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(startDateKey || '').trim());
  if (!endMatch || !startMatch) {
    return 0;
  }

  const endUtc = Date.UTC(Number(endMatch[1]), Number(endMatch[2]) - 1, Number(endMatch[3]));
  const startUtc = Date.UTC(Number(startMatch[1]), Number(startMatch[2]) - 1, Number(startMatch[3]));
  return Math.round((endUtc - startUtc) / (24 * 60 * 60 * 1000));
}

export function getHalfDayEndSegmentCols({
  startDateKey = '',
  dueDateKey = '',
  viewType = 'dayGridMonth',
  firstDay = 1,
} = {}) {
  if (!dueDateKey || viewType === 'timeGridDay') {
    return 1;
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dueDateKey).trim());
  if (!match) {
    return 1;
  }

  const utcDay = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay();
  const offsetFromWeekStart = (utcDay - firstDay + 7) % 7;
  const weekStartKey = addDaysToDateKey(dueDateKey, -offsetFromWeekStart);
  const segStartKey = startDateKey && startDateKey > weekStartKey ? startDateKey : weekStartKey;
  const span = diffDateKeys(dueDateKey, segStartKey) + 1;
  return Math.min(7, Math.max(1, span));
}

export function toReturnCalendarEvent(rental, now = new Date()) {
  const startDate = toDate(rental?.date);
  const dueDate = getPlannedReturnDate(rental);
  const dueStatus = getReturnDueStatus(rental, now);
  const payment = getPaymentInfo(rental);
  const items = Array.isArray(rental?.items) ? rental.items : [];

  if (!rental?.id || !toDate(dueDate)) {
    return null;
  }

  const startDateKey = startDate ? toJakartaDateKey(startDate) : '';
  const dueDateKey = toJakartaDateKey(dueDate);
  const hasDateSpan = Boolean(startDateKey && dueDateKey);
  const effectiveEndKey = hasDateSpan && dueDateKey >= startDateKey ? dueDateKey : startDateKey;
  const exclusiveEndKey = hasDateSpan ? addDaysToDateKey(effectiveEndKey, 1) : '';
  const rawDuration = Number(rental?.duration);
  const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0;
  const hasHalfDayEnd = hasDateSpan && hasHalfDayRemainder(duration);

  const paymentTone = payment.status === 'LUNAS' || payment.remainingAmount <= 0
    ? 'paid'
    : (payment.status === 'SEBAGIAN' || payment.status === 'DP')
      ? 'partial'
      : 'unpaid';

  return {
    id: String(rental.id),
    title: String(rental?.customer?.name || 'Customer tanpa nama'),
    start: hasDateSpan ? startDateKey : dueDate.toISOString(),
    ...(exclusiveEndKey ? { end: exclusiveEndKey } : {}),
    allDay: hasDateSpan,
    classNames: ['return-event--' + dueStatus, 'return-event--payment-' + paymentTone],
    extendedProps: {
      rental,
      rentalId: String(rental.id),
      customerName: String(rental?.customer?.name || 'Customer tanpa nama'),
      itemCount: items.reduce((total, item) => total + (Number(item?.qty) || 0), 0),
      paymentStatus: payment.status,
      remainingAmount: payment.remainingAmount,
      isUnpaid: payment.isUnpaid,
      identityCardHeld: rental?.customer?.identityCardHeld !== false,
      dueStatus,
      duration,
      hasHalfDayEnd,
      startDate,
      startDateKey,
      dueDate,
      dueDateKey,
    },
  };
}

export function toReturnCalendarEvents(rentals = [], options = {}) {
  return filterReturnRentals(rentals, options)
    .map((rental) => toReturnCalendarEvent(rental, options.now || new Date()))
    .filter(Boolean);
}
