// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const flatpickrOpen = vi.hoisted(() => vi.fn());
vi.mock('flatpickr', () => ({
  default: vi.fn(() => ({
    open: flatpickrOpen,
    destroy: vi.fn(),
    setDate: vi.fn(),
  })),
}));
vi.mock('flatpickr/dist/flatpickr.css', () => ({}));

import ReturnCalendar from './ReturnCalendar.jsx';

const rental = {
  id: 'rental-1',
  status: 'Active',
  plannedReturnDate: '2026-09-10T12:00:00.000Z',
  customer: { name: 'Bambang', identityCardHeld: false },
  items: [{ name: 'Tenda Dome', qty: 2 }],
  total: 200_000,
  payment: { status: 'BELUM_BAYAR', remainingAmount: 200_000 },
};

describe('ReturnCalendar', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-10T08:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders view controls and rental events', () => {
    render(<ReturnCalendar rentals={[rental]} onViewChange={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Bulan' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Minggu' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hari' })).toBeInTheDocument();
    expect(screen.getAllByText('Bambang').length).toBeGreaterThan(0);
    const eventHeading = screen.getByTestId('return-rental-heading-rental-1');
    expect(eventHeading).toHaveTextContent('Bambang');
    expect(eventHeading).not.toHaveTextContent('item');
    expect(eventHeading).not.toHaveTextContent('Kartu tidak ditahan');
    expect(eventHeading.closest('.fc-event')).toHaveClass('return-event--payment-unpaid');
  });

  it('removes the duplicated inner heading and exposes mobile date navigation', () => {
    render(<ReturnCalendar rentals={[rental]} onViewChange={vi.fn()} />);

    expect(screen.queryByRole('heading', { name: 'Jadwal Pengembalian' })).not.toBeInTheDocument();
    expect(screen.getByTestId('return-mobile-agenda')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /pilih tanggal pengembalian/i })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /hari ini/i }).length).toBeGreaterThan(0);
  });

  it('notifies the parent when a view is selected', () => {
    const onViewChange = vi.fn();
    render(<ReturnCalendar rentals={[]} onViewChange={onViewChange} />);

    fireEvent.click(screen.getByRole('button', { name: 'Minggu' }));
    expect(onViewChange).toHaveBeenCalledWith('timeGridWeek');
  });

  it('shows loading and error states without replacing the calendar shell', () => {
    render(<ReturnCalendar rentals={[]} isLoading error="Gagal memuat jadwal." />);

    expect(screen.getByTestId('return-calendar-shell')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Gagal memuat jadwal.');
    expect(screen.getAllByLabelText('Memuat kalender').length).toBeGreaterThan(0);
  });

  it('applies partial payment styling for SEBAGIAN and places events using Asia/Jakarta timezone', () => {
    const partialRental = {
      ...rental,
      id: 'rental-partial',
      plannedReturnDate: '2026-09-10T20:00:00.000Z',
      customer: { name: 'Rudi', identityCardHeld: true },
      payment: { status: 'SEBAGIAN', paidAmount: 50_000, totalDue: 200_000, remainingAmount: 150_000 },
    };
    const sameDayPartialRental = {
      ...rental,
      id: 'rental-partial-today',
      plannedReturnDate: '2026-09-10T10:00:00.000Z',
      customer: { name: 'Sari', identityCardHeld: true },
      payment: { status: 'SEBAGIAN', paidAmount: 50_000, totalDue: 200_000, remainingAmount: 150_000 },
    };

    const { container } = render(
      <ReturnCalendar rentals={[partialRental, sameDayPartialRental]} onViewChange={vi.fn()} />,
    );

    const partialEventHeading = screen.getByTestId('return-rental-heading-rental-partial');
    expect(partialEventHeading.closest('.fc-event')).toHaveClass('return-event--payment-partial');

    const jakartaNextDayCell = container.querySelector('[data-date="2026-09-11"]');
    expect(jakartaNextDayCell).not.toBeNull();
    expect(jakartaNextDayCell).toHaveTextContent('Rudi');

    const mobileEvent = screen.getByTestId('return-mobile-rental-rental-partial-today');
    expect(mobileEvent).toHaveClass('return-mobile-event--partial');
    expect(mobileEvent).toHaveTextContent(/sebagian/i);
  });

  it('spans multi-day rentals from start date to return date across calendar cells and mobile agenda', () => {
    const spanningRental = {
      id: 'rental-span',
      status: 'Active',
      date: '2026-09-08T03:00:00.000Z',
      plannedReturnDate: '2026-09-10T01:00:00.000Z',
      customer: { name: 'Bambang', identityCardHeld: true },
      items: [{ name: 'Tenda Dome', qty: 1 }],
      total: 200_000,
      payment: { status: 'LUNAS', paidAmount: 200_000, totalDue: 200_000, remainingAmount: 0 },
    };

    const { container } = render(
      <ReturnCalendar rentals={[spanningRental]} onViewChange={vi.fn()} />,
    );

    const startCell = container.querySelector('[data-date="2026-09-08"]');
    const middleCell = container.querySelector('[data-date="2026-09-09"]');
    const endCell = container.querySelector('[data-date="2026-09-10"]');
    expect(startCell).not.toBeNull();
    expect(startCell).toHaveTextContent('Bambang');
    expect(startCell).toHaveTextContent('8–10 Sep');
    const eventEl = startCell.querySelector('.fc-event');
    expect(eventEl).toHaveClass('fc-event-start', 'fc-event-end', 'return-event--payment-paid');
    const harness = startCell.querySelector('.fc-daygrid-event-harness');
    expect(harness).toHaveClass('fc-daygrid-event-harness-abs');
    expect(middleCell.querySelector('[data-testid="return-rental-heading-rental-span"]')).toBeNull();
    expect(endCell.querySelector('[data-testid="return-rental-heading-rental-span"]')).toBeNull();

    const mobileEvent = screen.getByTestId('return-mobile-rental-rental-span');
    expect(mobileEvent).toHaveTextContent('Bambang');
    expect(mobileEvent).toHaveTextContent('8–10 Sep');

    fireEvent.click(screen.getByRole('button', { name: 'Tanggal sebelumnya' }));
    expect(screen.getByTestId('return-mobile-rental-rental-span')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tanggal sebelumnya' }));
    expect(screen.getByTestId('return-mobile-rental-rental-span')).toBeInTheDocument();
  });

  it('adds half-end column classes on the return-date segment for 1.5-day rentals and preserves full width for integer days', () => {
    const halfDayRental = {
      id: 'rental-15',
      status: 'Active',
      date: '2026-09-08T03:00:00.000Z',
      plannedReturnDate: '2026-09-10T01:00:00.000Z',
      duration: 1.5,
      customer: { name: 'Tut Wuri', identityCardHeld: true },
      items: [{ name: 'Tenda Dome', qty: 1 }],
      total: 150_000,
      payment: { status: 'LUNAS', paidAmount: 150_000, totalDue: 150_000, remainingAmount: 0 },
    };
    const fullDayRental = {
      ...halfDayRental,
      id: 'rental-20',
      duration: 2,
      customer: { name: 'Bambang', identityCardHeld: true },
    };

    const { container } = render(
      <ReturnCalendar rentals={[halfDayRental, fullDayRental]} onViewChange={vi.fn()} />,
    );

    const halfEventEl = container.querySelector('[data-testid="return-rental-heading-rental-15"]')?.closest('.fc-event');
    const fullEventEl = container.querySelector('[data-testid="return-rental-heading-rental-20"]')?.closest('.fc-event');
    expect(halfEventEl).toHaveClass('return-event--half-end', 'return-event--half-cols-3');
    expect(fullEventEl).not.toHaveClass('return-event--half-end');
  });
});
