// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import RentalEditModal from './RentalEditModal.jsx';

vi.mock('./RentalDateRangePicker', () => ({
  default: ({ startAt, endAt, onChange, className, fieldKey }) => (
    <input
      type="text"
      data-testid={`mock-range-${fieldKey}`}
      data-start-at={startAt}
      data-end-at={endAt}
      className={className}
      onChange={(event) => {
        const [nextStart = '', nextEnd = ''] = event.target.value.split('|');
        onChange(nextStart, nextEnd);
      }}
    />
  ),
}));

const baseInventory = [
  { id: 'item-1', name: 'Tenda Dome 4p', category: 'Tenda', price: 50_000, stock: 3 },
  { id: 'item-2', name: 'Kompor Portable', category: 'Alat Masak', price: 20_000, stock: 4 },
];

const baseRental = {
  id: 'TX-EDIT-1',
  updatedAt: '2026-07-01T10:00:00.000Z',
  date: '2026-07-01T10:00:00.000Z',
  plannedReturnDate: '2026-07-03T10:00:00.000Z',
  duration: 2,
  subtotal: 100_000,
  total: 100_000,
  discount: { type: 'NOMINAL', value: 0, amount: 0 },
  customer: {
    name: 'Budi Santoso',
    phone: '081234567890',
    address: 'Jl. Dago No. 12',
    guarantee: 'Paspor',
    guaranteeOther: '',
    idNumber: 'A1234567',
    identityCardHeld: true,
  },
  items: [
    { id: 'item-1', name: 'Tenda Dome 4p', category: 'Tenda', price: 50_000, qty: 1, notes: 'Lengkap' },
  ],
  payment: {
    status: 'SEBAGIAN',
    method: 'QRIS',
    paidAmount: 40_000,
    remainingAmount: 60_000,
    totalDue: 100_000,
  },
};

describe('RentalEditModal', () => {
  it('populates customer address, Paspor guarantee, unknown guarantee, and read-only payment summary', () => {
    const { rerender } = render(
      <RentalEditModal
        rental={baseRental}
        inventory={baseInventory}
        categories={['Tenda', 'Alat Masak']}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByDisplayValue('Jl. Dago No. 12')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /jaminan/i })).toHaveValue('Paspor');

    const summary = screen.getByTestId('edit-payment-summary');
    expect(summary).toHaveTextContent('SEBAGIAN (QRIS)');
    expect(summary).toHaveTextContent('Rp 40.000');
    expect(summary).toHaveTextContent('Rp 60.000');
    expect(summary).toHaveTextContent('Perubahan pembayaran dilakukan lewat tombol Catat Pembayaran.');

    expect(screen.queryByLabelText(/status bayar/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/terbayar/i)).not.toBeInTheDocument();

    rerender(
      <RentalEditModal
        rental={{
          ...baseRental,
          id: 'TX-EDIT-CUSTOM-GUARANTEE',
          customer: { ...baseRental.customer, guarantee: 'KK' },
        }}
        inventory={baseInventory}
        categories={['Tenda']}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByRole('combobox', { name: /jaminan/i })).toHaveValue('KK');
  });

  it('preserves unsaved edits across inventory SWR refreshes while backfilling missing metadata', () => {
    const sparseRental = {
      ...baseRental,
      items: [{ id: 'item-1', name: 'Barang', category: 'Lainnya', price: 0, qty: 1, notes: '' }],
    };

    const { rerender } = render(
      <RentalEditModal
        rental={sparseRental}
        inventory={[]}
        categories={[]}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Nama Customer'), { target: { value: 'Budi Diedit' } });
    fireEvent.change(screen.getByLabelText('Durasi Sewa (Hari)'), { target: { value: '1.5' } });
    fireEvent.change(screen.getByLabelText('Nilai Diskon'), { target: { value: '10000' } });
    fireEvent.change(screen.getByLabelText('Alasan Edit'), { target: { value: 'Ubah durasi setengah hari' } });

    rerender(
      <RentalEditModal
        rental={{ ...sparseRental }}
        inventory={baseInventory}
        categories={['Tenda', 'Alat Masak']}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('Nama Customer')).toHaveValue('Budi Diedit');
    expect(screen.getByLabelText('Durasi Sewa (Hari)')).toHaveValue(1.5);
    expect(screen.getByLabelText('Nilai Diskon')).toHaveValue(10000);
    expect(screen.getByLabelText('Alasan Edit')).toHaveValue('Ubah durasi setengah hari');
    expect(screen.getAllByText(/Tenda Dome 4p/).length).toBeGreaterThan(0);
  });

  it('uses tenantSettings policy when recalculating duration from range changes', () => {
    render(
      <RentalEditModal
        rental={baseRental}
        inventory={baseInventory}
        categories={['Tenda']}
        tenantSettings={{ rentalDayCountMode: 'DAILY_CUTOFF', rentalCutoffHour: 8, rentalCutoffMinute: 0 }}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    const rangeInput = screen.getByTestId(`mock-range-edit-rental-range-${baseRental.id}`);
    fireEvent.change(rangeInput, { target: { value: '2026-07-01T09:00|2026-07-02T07:00' } });

    expect(screen.getByLabelText('Durasi Sewa (Hari)')).toHaveValue(1);
  });

  it('supports decimal duration, percent discount, and omits payment from submit payload', async () => {
    const onSubmit = vi.fn().mockResolvedValue({});
    const onClose = vi.fn();

    render(
      <RentalEditModal
        rental={baseRental}
        inventory={baseInventory}
        categories={['Tenda', 'Alat Masak']}
        onClose={onClose}
        onSubmit={onSubmit}
      />,
    );

    fireEvent.change(screen.getByLabelText('Durasi Sewa (Hari)'), { target: { value: '1.5' } });
    fireEvent.change(screen.getByLabelText('Jenis Diskon'), { target: { value: 'PERCENT' } });
    fireEvent.change(screen.getByLabelText('Nilai Diskon'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Alamat'), { target: { value: 'Jl. Riau No. 99' } });
    fireEvent.change(screen.getByLabelText('Alasan Edit'), { target: { value: 'Diskon 10% dan durasi 1.5 hari' } });

    // Subtotal = 50_000 * 1.5 = 75_000; Diskon 10% = 7_500; Total baru = 67_500; Paid = 40_000; Sisa = 27_500
    const pricingSummary = screen.getByTestId('edit-pricing-summary');
    expect(within(pricingSummary).getByText('Rp 75.000')).toBeInTheDocument();
    expect(within(pricingSummary).getByText('(-Rp 7.500)')).toBeInTheDocument();
    expect(within(pricingSummary).getByText('Rp 67.500')).toBeInTheDocument();
    expect(screen.getByTestId('edit-payment-summary')).toHaveTextContent('Rp 27.500');

    fireEvent.click(screen.getByRole('button', { name: 'Simpan Perubahan' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const [submittedId, submittedPayload] = onSubmit.mock.calls[0];
    expect(submittedId).toBe('TX-EDIT-1');
    expect(submittedPayload).toMatchObject({
      editReason: 'Diskon 10% dan durasi 1.5 hari',
      duration: 1.5,
      discountType: 'PERCENT',
      discountValue: 10,
      customer: {
        name: 'Budi Santoso',
        phone: '081234567890',
        address: 'Jl. Riau No. 99',
        guarantee: 'Paspor',
        idNumber: 'A1234567',
      },
      identityCardHeld: true,
    });
    expect(submittedPayload).not.toHaveProperty('payment');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('validates half-day duration and discount bounds before submitting', () => {
    const onSubmit = vi.fn();

    render(
      <RentalEditModal
        rental={baseRental}
        inventory={baseInventory}
        categories={['Tenda']}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );

    fireEvent.change(screen.getByLabelText('Alasan Edit'), { target: { value: 'Cek validasi' } });
    fireEvent.change(screen.getByLabelText('Durasi Sewa (Hari)'), { target: { value: '0.3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simpan Perubahan' }));
    expect(screen.getByText('Durasi sewa minimal 0,5 hari dengan kelipatan 0,5.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Durasi Sewa (Hari)'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Jenis Diskon'), { target: { value: 'PERCENT' } });
    fireEvent.change(screen.getByLabelText('Nilai Diskon'), { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simpan Perubahan' }));
    expect(screen.getByText('Diskon persen maksimal 100%.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Jenis Diskon'), { target: { value: 'NOMINAL' } });
    fireEvent.change(screen.getByLabelText('Nilai Diskon'), { target: { value: '150000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simpan Perubahan' }));
    expect(screen.getByText('Diskon nominal tidak boleh melebihi subtotal.')).toBeInTheDocument();

    expect(onSubmit).not.toHaveBeenCalled();
  });
});
