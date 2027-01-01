// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Return from './Return.jsx';

const activeOverdueRental = {
  id: 'RTR-001',
  status: 'Active',
  date: '2026-07-20T03:00:00.000Z',
  plannedReturnDate: '2026-07-24T03:00:00.000Z',
  duration: 2,
  total: 200000,
  customer: {
    name: 'Ayu Pratiwi',
    phone: '08123456789',
    identityCardHeld: false,
  },
  items: [
    {
      id: 'item-1',
      name: 'Tenda Dome',
      qty: 1,
      price: 100000,
    },
  ],
  payment: {
    status: 'DP',
    paidAmount: 50000,
    totalDue: 200000,
    remainingAmount: 150000,
  },
};

const dueTodayRental = {
  id: 'RTR-002',
  status: 'Active',
  date: '2026-07-25T03:00:00.000Z',
  plannedReturnDate: '2026-07-26T03:00:00.000Z',
  duration: 1,
  total: 75000,
  customer: {
    name: 'Bima Santoso',
    phone: '089912345678',
  },
  items: [
    {
      id: 'item-2',
      name: 'Carrier 60L',
      qty: 1,
      price: 75000,
    },
  ],
  payment: {
    status: 'LUNAS',
    paidAmount: 75000,
    totalDue: 75000,
    remainingAmount: 0,
  },
};

const upcomingRental = {
  id: 'RTR-003',
  status: 'Active',
  date: '2026-07-25T04:00:00.000Z',
  plannedReturnDate: '2026-07-29T03:00:00.000Z',
  duration: 3,
  total: 165000,
  customer: {
    name: 'Citra Lestari',
    phone: '087700001111',
  },
  items: [
    {
      id: 'item-3',
      name: 'Trekking Pole',
      qty: 1,
      price: 55000,
    },
  ],
  payment: {
    status: 'LUNAS',
    paidAmount: 165000,
    totalDue: 165000,
    remainingAmount: 0,
  },
};

const missingItemsRental = {
  id: 'RTR-004',
  status: 'Active',
  date: '2026-07-25T05:00:00.000Z',
  plannedReturnDate: '2026-07-30T03:00:00.000Z',
  duration: 1,
  total: 20000,
  customer: {
    name: 'Dewi Anggraini',
    phone: '081100002222',
  },
  payment: {
    status: 'LUNAS',
    paidAmount: 20000,
    totalDue: 20000,
    remainingAmount: 0,
  },
};

function getClassNames(container) {
  return Array.from(container.querySelectorAll('[class]'))
    .map((element) => element.className)
    .join(' ');
}

describe('Return page theme', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-26T05:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('uses the solid white-green theme instead of the legacy orange return styling', () => {
    const { container } = render(
      <Return rentals={[activeOverdueRental]} onProcessReturn={vi.fn()} />,
    );

    fireEvent.click(screen.getAllByText('Ayu Pratiwi')[0]);

    const classNames = getClassNames(container);
    expect(classNames).not.toMatch(/#d97706|#ffedd5|#fff3e6|#fff1e5|#c76410|#8f4100|#2ecc71|#27ae60/);
    expect(classNames).not.toContain('shadow-[0_4px_15px');
    expect(classNames).not.toContain('rounded-lg');
    expect(classNames).not.toContain('backdrop-blur');
    expect(classNames).not.toContain('bg-accent/5');
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByLabelText(/filter status pengembalian/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Cari customer, nomor HP, ID, atau barang...')).toBeInTheDocument();

    const submitButton = screen.getByRole('button', { name: /selesaikan pengembalian/i });
    expect(submitButton.className).toContain('rounded-md');
    expect(submitButton.className).toContain('bg-accent');
    expect(submitButton.className).toContain('hover:bg-accent-hover');
  });

  it('searches active rentals by customer phone and item name', () => {
    render(
      <Return
        rentals={[activeOverdueRental, dueTodayRental, upcomingRental]}
        onProcessReturn={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('Cari customer, nomor HP, ID, atau barang...'), {
      target: { value: 'carrier' },
    });

    expect(screen.getAllByText('Bima Santoso').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('Ayu Pratiwi')).toHaveLength(0);
    expect(screen.queryAllByText('Citra Lestari')).toHaveLength(0);

    fireEvent.change(screen.getByPlaceholderText('Cari customer, nomor HP, ID, atau barang...'), {
      target: { value: '087700001111' },
    });

    expect(screen.getAllByText('Citra Lestari').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('Bima Santoso')).toHaveLength(0);
  });

  it('shows the identity card hold badge beside the customer name', () => {
    render(<Return rentals={[activeOverdueRental]} onProcessReturn={vi.fn()} />);

    fireEvent.click(screen.getAllByText('Ayu Pratiwi')[0]);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Ayu Pratiwi')).toBeInTheDocument();
    expect(within(dialog).getByText('Kartu tidak ditahan')).toBeInTheDocument();
  });

  it('filters active rentals by due status and unpaid payment state', () => {
    render(
      <Return
        rentals={[activeOverdueRental, dueTodayRental, upcomingRental]}
        onProcessReturn={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/filter status pengembalian/i), {
      target: { value: 'dueToday' },
    });

    expect(screen.getAllByText('Bima Santoso').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('Ayu Pratiwi')).toHaveLength(0);
    expect(screen.queryAllByText('Citra Lestari')).toHaveLength(0);

    fireEvent.change(screen.getByLabelText(/filter status pengembalian/i), {
      target: { value: 'unpaid' },
    });

    expect(screen.getAllByText('Ayu Pratiwi').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('Bima Santoso')).toHaveLength(0);
  });

  it('keeps the page fixed and assigns scrolling to the calendar region', () => {
    render(
      <Return
        rentals={[activeOverdueRental, dueTodayRental, upcomingRental]}
        onProcessReturn={vi.fn()}
      />,
    );

    expect(screen.getByTestId('return-page-shell').className).toContain('lg:h-[calc(100vh-8rem)]');
    expect(screen.getByTestId('return-calendar-shell').className).toContain('min-h-0');
    expect(document.querySelector('.return-calendar-scroll').className).not.toContain('overflow-auto');
    expect(document.querySelector('.return-calendar-scroll').className).toContain('overflow-visible');
  });

  it('keeps the return action area anchored inside the detail panel', () => {
    render(<Return rentals={[activeOverdueRental]} onProcessReturn={vi.fn()} />);

    fireEvent.click(screen.getAllByText('Ayu Pratiwi')[0]);

    const actionArea = screen.getByTestId('return-detail-actions');
    expect(actionArea.className).toContain('border-t');
    expect(actionArea.className).toContain('bg-white');
    expect(screen.getByRole('button', { name: /selesaikan pengembalian/i })).toBeInTheDocument();
  });

  it('mounts the return detail modal above the calendar layer', () => {
    render(<Return rentals={[activeOverdueRental]} onProcessReturn={vi.fn()} />);

    fireEvent.click(screen.getAllByText('Ayu Pratiwi')[0]);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveClass('return-detail-overlay');
    expect(dialog.parentElement).toBe(document.body);
  });

  it('shows an edit shortcut in the selected return detail panel', () => {
    render(
      <Return
        rentals={[activeOverdueRental]}
        inventory={[{ id: 'item-1', name: 'Tenda Dome', category: 'Tenda', stock: 3, price: 100000 }]}
        categories={['Tenda']}
        onProcessReturn={vi.fn()}
        onUpdateRental={vi.fn()}
      />,
    );

    fireEvent.click(screen.getAllByText('Ayu Pratiwi')[0]);

    expect(screen.getByRole('button', { name: /edit/i })).toBeInTheDocument();
  });

  it('renders all active rentals as calendar events', () => {
    render(
      <Return
        rentals={[upcomingRental, dueTodayRental, activeOverdueRental]}
        onProcessReturn={vi.fn()}
      />,
    );

    expect(screen.getAllByTestId('return-rental-heading-RTR-001').length).toBeGreaterThan(0);
    expect(screen.getAllByTestId('return-rental-heading-RTR-002').length).toBeGreaterThan(0);
    expect(screen.getAllByTestId('return-rental-heading-RTR-003').length).toBeGreaterThan(0);
  });

  it('does not crash when an active rental has no item list', () => {
    render(
      <Return
        rentals={[missingItemsRental]}
        onProcessReturn={vi.fn()}
      />,
    );

    expect(screen.getAllByText('Dewi Anggraini').length).toBeGreaterThan(0);
    fireEvent.change(screen.getByPlaceholderText('Cari customer, nomor HP, ID, atau barang...'), {
      target: { value: 'Dewi' },
    });
    expect(screen.getAllByText('Dewi Anggraini').length).toBeGreaterThan(0);
  });

  it('allows an unpaid rental to be returned without forcing settlement', async () => {
    const onProcessReturn = vi.fn();
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal('confirm', vi.fn(() => true));

    render(<Return rentals={[activeOverdueRental]} onProcessReturn={onProcessReturn} />);

    fireEvent.click(screen.getAllByText('Ayu Pratiwi')[0]);
    fireEvent.click(screen.getByRole('button', { name: /selesaikan pengembalian/i }));

    expect(onProcessReturn).toHaveBeenCalledWith({
      rentalId: 'RTR-001',
      applyLateFee: true,
      lateFeeAmount: 300000,
      returnNotes: '',
    });
  });

  it('shows the late-fee breakdown using late days multiplied by the daily rate', () => {
    render(<Return rentals={[activeOverdueRental]} onProcessReturn={vi.fn()} />);

    fireEvent.click(screen.getAllByText('Ayu Pratiwi')[0]);

    expect(screen.getByText(/3 hari x Rp 100\.000/i)).toBeInTheDocument();
  });

  it('supports PERCENT late fee mode and submits calculated percentage fee', () => {
    const onProcessReturn = vi.fn();
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal('confirm', vi.fn(() => true));

    render(<Return rentals={[activeOverdueRental]} onProcessReturn={onProcessReturn} />);

    fireEvent.click(screen.getAllByText('Ayu Pratiwi')[0]);
    const dialog = screen.getByRole('dialog');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Persen (%)' }));
    fireEvent.change(within(dialog).getByLabelText('Persentase denda (%)'), {
      target: { value: '15' },
    });

    expect(within(dialog).getByText(/Estimasi denda:/i)).toHaveTextContent('Rp 30.000');
    expect(within(dialog).getByTestId('return-detail-actions')).toHaveTextContent('Rp 230.000');

    fireEvent.click(within(dialog).getByRole('button', { name: /selesaikan pengembalian/i }));

    expect(onProcessReturn).toHaveBeenCalledWith({
      rentalId: 'RTR-001',
      applyLateFee: true,
      lateFeeMode: 'PERCENT',
      lateFeePercent: 15,
      lateFeeAmount: 30000,
      returnNotes: '',
    });
  });

  it('allows applying nominal or percent fees even when lateDays is 0', () => {
    const onProcessReturn = vi.fn();
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal('confirm', vi.fn(() => true));

    render(<Return rentals={[upcomingRental]} onProcessReturn={onProcessReturn} />);

    fireEvent.click(screen.getAllByText('Citra Lestari')[0]);
    const dialog = screen.getByRole('dialog');
    const checkbox = within(dialog).getByRole('checkbox');

    expect(checkbox).toBeEnabled();
    expect(checkbox).not.toBeChecked();

    fireEvent.change(within(dialog).getByLabelText('Nominal denda'), {
      target: { value: '35000' },
    });

    expect(checkbox).toBeChecked();
    expect(within(dialog).getByTestId('return-detail-actions')).toHaveTextContent('Rp 200.000');

    fireEvent.click(within(dialog).getByRole('button', { name: /selesaikan pengembalian/i }));

    expect(onProcessReturn).toHaveBeenCalledWith({
      rentalId: 'RTR-003',
      applyLateFee: true,
      lateFeeAmount: 35000,
      returnNotes: '',
    });
  });

  it('synchronizes Total akhir and unpaid balance when unchecking applyLateFee', () => {
    const onProcessReturn = vi.fn();
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal('confirm', vi.fn(() => true));

    render(<Return rentals={[activeOverdueRental]} onProcessReturn={onProcessReturn} />);

    fireEvent.click(screen.getAllByText('Ayu Pratiwi')[0]);
    const dialog = screen.getByRole('dialog');

    expect(within(dialog).getByTestId('return-detail-actions')).toHaveTextContent('Rp 500.000');
    expect(within(dialog).getByText(/Sisa pembayaran saat ini:/i)).toHaveTextContent('Rp 450.000');

    fireEvent.click(within(dialog).getByRole('checkbox'));

    expect(within(dialog).getByTestId('return-detail-actions')).toHaveTextContent('Rp 200.000');
    expect(within(dialog).getByText(/Sisa pembayaran saat ini:/i)).toHaveTextContent('Rp 150.000');

    fireEvent.click(within(dialog).getByRole('button', { name: /selesaikan pengembalian/i }));

    expect(onProcessReturn).toHaveBeenCalledWith({
      rentalId: 'RTR-001',
      applyLateFee: false,
      lateFeeAmount: 0,
      returnNotes: '',
    });
  });

  it('refreshes the open return detail modal state after recording a payment', async () => {
    const onRecordPayment = vi.fn().mockResolvedValue({
      payment: { id: 'pay-2', amount: 150000, method: 'TUNAI' },
      rental: {
        ...activeOverdueRental,
        payment: {
          status: 'LUNAS',
          method: 'TUNAI',
          paidAmount: 200000,
          totalDue: 200000,
          remainingAmount: 0,
        },
      },
    });

    render(
      <Return
        rentals={[activeOverdueRental]}
        onProcessReturn={vi.fn()}
        onRecordPayment={onRecordPayment}
      />,
    );

    fireEvent.click(screen.getAllByText('Ayu Pratiwi')[0]);
    const detailDialog = screen.getByRole('dialog', { name: 'Detail Pengembalian' });

    expect(within(detailDialog).getByText('DP')).toBeInTheDocument();
    fireEvent.click(within(detailDialog).getByRole('button', { name: 'Catat Pembayaran' }));

    const paymentDialog = screen.getByRole('dialog', { name: 'Catat Pembayaran' });
    fireEvent.click(within(paymentDialog).getByRole('button', { name: 'Simpan Pembayaran' }));

    await waitFor(() => {
      expect(onRecordPayment).toHaveBeenCalledWith(
        'RTR-001',
        expect.objectContaining({ amount: 150000, method: 'TUNAI' }),
      );
    });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Catat Pembayaran' })).not.toBeInTheDocument();
    });

    expect(within(detailDialog).getByText('LUNAS')).toBeInTheDocument();
    expect(within(detailDialog).queryByText(/Sisa pembayaran saat ini:/i)).not.toBeInTheDocument();
    expect(within(detailDialog).queryByRole('button', { name: 'Catat Pembayaran' })).not.toBeInTheDocument();
  });

  it('displays fractional duration and discount summary in the detail modal', () => {
    const discountedHalfDayRental = {
      ...upcomingRental,
      id: 'RTR-HALF',
      duration: 1.5,
      subtotal: 300000,
      discount: { type: 'PERCENT', value: 10, amount: 30000 },
      total: 270000,
      payment: {
        status: 'LUNAS',
        paidAmount: 270000,
        totalDue: 270000,
        remainingAmount: 0,
      },
    };

    render(
      <Return
        rentals={[discountedHalfDayRental]}
        tenantSettings={{ rentalDayCountMode: 'DAILY_CUTOFF', rentalCutoffHour: 9, rentalCutoffMinute: 0 }}
        onProcessReturn={vi.fn()}
        onUpdateRental={vi.fn()}
      />,
    );

    fireEvent.click(screen.getAllByText('Citra Lestari')[0]);
    const dialog = screen.getByRole('dialog');

    expect(within(dialog).getByText('1.5 hari')).toBeInTheDocument();
    expect(within(dialog).getByText(/^Subtotal sewa:/i)).toHaveTextContent('Rp 300.000');
    expect(within(dialog).getByText(/^Diskon \(10%\):/i)).toHaveTextContent('-Rp 30.000');
    expect(within(dialog).getByText(/^Total sewa:/i)).toHaveTextContent('Rp 270.000');
  });
});
