import { describe, expect, it } from 'vitest';
import {
  filterReturnRentals,
  getHalfDayEndSegmentCols,
  getReturnDueStatus,
  hasHalfDayRemainder,
  toReturnCalendarEvent,
  toReturnCalendarEvents,
} from './returnCalendar';

const now = new Date('2026-09-10T04:00:00.000Z');

function rental(overrides = {}) {
  return {
    id: 'rental-1',
    status: 'Active',
    plannedReturnDate: '2026-09-10T12:00:00.000Z',
    customer: { name: 'Bambang', phone: '0812' },
    items: [{ name: 'Tenda Dome', qty: 2 }],
    total: 200_000,
    payment: { status: 'BELUM_BAYAR', remainingAmount: 200_000 },
    ...overrides,
  };
}

describe('return calendar adapter', () => {
  it('classifies due dates using Jakarta date keys', () => {
    expect(getReturnDueStatus(rental({ plannedReturnDate: '2026-09-09T17:00:00.000Z' }), now)).toBe('dueToday');
    expect(getReturnDueStatus(rental({ plannedReturnDate: '2026-09-09T16:59:59.000Z' }), now)).toBe('overdue');
    expect(getReturnDueStatus(rental({ plannedReturnDate: '2026-09-10T17:00:00.000Z' }), now)).toBe('upcoming');
    expect(getReturnDueStatus(rental({ plannedReturnDate: '' }), now)).toBe('unknown');
  });

  it('maps a rental to an event with useful, lightweight metadata', () => {
    const event = toReturnCalendarEvent(rental(), now);
    expect(event).toMatchObject({
      id: 'rental-1',
      title: 'Bambang',
      start: '2026-09-10T12:00:00.000Z',
      allDay: false,
      extendedProps: {
        rentalId: 'rental-1',
        itemCount: 2,
        paymentStatus: 'BELUM_BAYAR',
        remainingAmount: 200_000,
        isUnpaid: true,
        identityCardHeld: true,
        dueStatus: 'dueToday',
      },
    });
    expect(toReturnCalendarEvent(rental({ plannedReturnDate: '' }), now)).toBeNull();
  });

  it('filters active rentals by search and due/payment status', () => {
    const rentals = [
      rental(),
      rental({ id: 'rental-2', customer: { name: 'Siti', phone: '0822' }, plannedReturnDate: '2026-09-15T04:00:00.000Z', payment: { status: 'LUNAS', remainingAmount: 0 } }),
      rental({ id: 'rental-3', status: 'Returned', customer: { name: 'Bambang Lama' } }),
    ];

    expect(filterReturnRentals(rentals, { search: 'siti', now })).toHaveLength(1);
    expect(filterReturnRentals(rentals, { status: 'unpaid', now })).toHaveLength(1);
    expect(filterReturnRentals(rentals, { status: 'upcoming', now })).toHaveLength(1);
    expect(toReturnCalendarEvents(rentals, { now })).toHaveLength(2);
  });

  it('classifies SEBAGIAN and DP payments as partial tone and filters them under unpaid', () => {
    const partialRental = rental({
      id: 'rental-partial',
      payment: { status: 'SEBAGIAN', paidAmount: 50_000, totalDue: 200_000, remainingAmount: 150_000 },
    });
    const dpRental = rental({
      id: 'rental-dp',
      payment: { status: 'DP', paidAmount: 50_000, totalDue: 200_000, remainingAmount: 150_000 },
    });
    const settledPartial = rental({
      id: 'rental-settled',
      payment: { status: 'SEBAGIAN', paidAmount: 200_000, totalDue: 200_000, remainingAmount: 0 },
    });

    const partialEvent = toReturnCalendarEvent(partialRental, now);
    const dpEvent = toReturnCalendarEvent(dpRental, now);
    const settledEvent = toReturnCalendarEvent(settledPartial, now);

    expect(partialEvent?.classNames).toContain('return-event--payment-partial');
    expect(dpEvent?.classNames).toContain('return-event--payment-partial');
    expect(settledEvent?.classNames).toContain('return-event--payment-paid');
    expect(filterReturnRentals([partialRental, settledPartial], { status: 'unpaid', now })).toHaveLength(1);
  });

  it('builds spanning all-day start and exclusive end keys when rental start date is present', () => {
    const spanningRental = rental({
      id: 'rental-span',
      date: '2027-01-01T03:00:00.000Z',
      plannedReturnDate: '2027-01-03T01:00:00.000Z',
      payment: { status: 'LUNAS', paidAmount: 200_000, totalDue: 200_000, remainingAmount: 0 },
    });

    const event = toReturnCalendarEvent(spanningRental, new Date('2027-01-01T04:00:00.000Z'));
    expect(event).toMatchObject({
      id: 'rental-span',
      start: '2027-01-01',
      end: '2027-01-04',
      allDay: true,
      extendedProps: {
        startDateKey: '2027-01-01',
        dueDateKey: '2027-01-03',
      },
    });
    expect(event?.classNames).toContain('return-event--payment-paid');
  });

  it('flags half-day durations (0.5 / 1.5 / 2.5) and computes Monday-first end segment columns', () => {
    expect(hasHalfDayRemainder(0.5)).toBe(true);
    expect(hasHalfDayRemainder(1.5)).toBe(true);
    expect(hasHalfDayRemainder(2)).toBe(false);

    const halfEvent = toReturnCalendarEvent(rental({
      id: 'rental-half',
      date: '2027-01-01T07:00:00.000Z',
      plannedReturnDate: '2027-01-03T01:00:00.000Z',
      duration: 1.5,
      payment: { status: 'LUNAS', paidAmount: 200_000, totalDue: 200_000, remainingAmount: 0 },
    }), new Date('2027-01-01T08:00:00.000Z'));

    expect(halfEvent?.extendedProps).toMatchObject({
      duration: 1.5,
      hasHalfDayEnd: true,
      startDateKey: '2027-01-01',
      dueDateKey: '2027-01-03',
    });

    // Fri 1 Jan -> Sun 3 Jan (same Monday-first week): 3 columns
    expect(getHalfDayEndSegmentCols({
      startDateKey: '2027-01-01',
      dueDateKey: '2027-01-03',
    })).toBe(3);

    // Sat 2 Jan -> Tue 5 Jan (wraps into next Monday-first week): end week slice Mon 4 -> Tue 5 = 2 columns
    expect(getHalfDayEndSegmentCols({
      startDateKey: '2027-01-02',
      dueDateKey: '2027-01-05',
    })).toBe(2);

    // Same-day 0.5 rental: 1 column
    expect(getHalfDayEndSegmentCols({
      startDateKey: '2027-01-01',
      dueDateKey: '2027-01-01',
    })).toBe(1);
  });
});
