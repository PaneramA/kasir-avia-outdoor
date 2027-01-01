// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchCustomers } from '../lib/api';
import Rental from './Rental.jsx';

vi.mock('../lib/api', () => ({
  fetchCustomers: vi.fn().mockResolvedValue([]),
}));

vi.mock('../components/RentalDateRangePicker', () => ({
  default: ({ startAt, endAt, onChange, className, error, fieldKey }) => (
    <input
      type="text"
      data-testid={`mock-range-${fieldKey}`}
      data-rental-field={fieldKey}
      data-start-at={startAt}
      data-end-at={endAt}
      data-error={error ? 'true' : 'false'}
      className={className}
      placeholder="Pilih tanggal & jam mulai - selesai"
      onChange={(event) => {
        const [startValue = '', endValue = ''] = event.target.value.split('|');
        onChange(startValue, endValue);
      }}
    />
  ),
}));

const inventory = [
  {
    id: 'item-1',
    name: 'Tenda Dome 4p',
    category: 'Tenda',
    stock: 2,
    price: 55000,
    image: 'https://example.invalid/tenda.jpg',
  },
  {
    id: 'item-2',
    name: 'Kompor Portable',
    category: 'Alat Masak',
    stock: 0,
    price: 15000,
    image: 'https://example.invalid/kompor.jpg',
  },
];

function RentalHarness({ onCheckout = vi.fn().mockResolvedValue(null) } = {}) {
  const [cart, setCart] = useState([]);

  return (
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <Rental
        inventory={inventory}
        categories={['Tenda', 'Alat Masak']}
        cart={cart}
        setCart={setCart}
        onCheckout={onCheckout}
        currentUser={{ id: 'user-1', username: 'kasir', role: 'kasir' }}
        tenantId="tenant-1"
        branchId="branch-1"
        tenantSettings={null}
      />
    </SWRConfig>
  );
}

function renderRental(props = {}) {
  return render(<RentalHarness {...props} />);
}

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal('alert', vi.fn());
  fetchCustomers.mockReset();
  fetchCustomers.mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Rental page item picker', () => {
  it('renders inventory as text rows without item images', () => {
    renderRental();

    expect(screen.getByText('Tenda Dome 4p')).toBeInTheDocument();
    expect(screen.getAllByText('Alat Masak').length).toBeGreaterThan(0);
    expect(screen.getByText(/Rp 55.000/i)).toBeInTheDocument();
    expect(screen.queryByAltText('Tenda Dome 4p')).not.toBeInTheDocument();
    expect(document.querySelector('img[src="https://example.invalid/tenda.jpg"]')).toBeNull();
  });

  it('filters the text item list by search keyword', () => {
    renderRental();

    fireEvent.change(screen.getByPlaceholderText(/cari barang atau kategori/i), {
      target: { value: 'kompor' },
    });

    expect(screen.getByText('Kompor Portable')).toBeInTheDocument();
    expect(screen.queryByText('Tenda Dome 4p')).not.toBeInTheDocument();
  });

  it('adds and removes item quantities from the inventory row stepper', () => {
    renderRental();

    const row = screen.getByTestId('rental-inventory-row-item-1');
    fireEvent.click(within(row).getByRole('button', { name: /tambah tenda dome 4p/i }));
    expect(within(row).getByText('1')).toBeInTheDocument();
    expect(screen.getAllByText(/Tenda Dome 4p/i).length).toBeGreaterThan(0);

    fireEvent.click(within(row).getByRole('button', { name: /kurangi tenda dome 4p/i }));
    expect(within(row).getByText('0')).toBeInTheDocument();
  });

  it('places renter workspace and text item picker as the main desktop sections', () => {
    renderRental();

    expect(screen.getByRole('heading', { name: /detail penyewa/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /barang tersedia/i })).toBeInTheDocument();
    expect(screen.getByText('Tenda Dome 4p')).toBeInTheDocument();
  });

  it('uses solid controls for the rental item picker', () => {
    renderRental();

    const row = screen.getByTestId('rental-inventory-row-item-1');
    expect(row.className).toContain('bg-white');
    expect(row.className).not.toContain('backdrop-blur');
    expect(row.className).not.toContain('bg-accent/5');
  });

  it('uses green primary rental actions instead of the orange accent token', () => {
    renderRental();

    const reviewButtons = screen.getAllByRole('button', { name: /lanjut ke review/i });
    reviewButtons.forEach((button) => {
      expect(button.className).toContain('bg-[#146c43]');
      expect(button.className).not.toContain('bg-accent');
    });
  });

  it('uses a single rental range picker instead of native datetime fields', () => {
    renderRental();

    expect(screen.getAllByPlaceholderText('Pilih tanggal & jam mulai - selesai').length).toBeGreaterThan(0);
    expect(document.querySelector('input[type="datetime-local"]')).toBeNull();
  });

  it('submits whether the cashier keeps the customer identity card', async () => {
    const onCheckout = vi.fn().mockResolvedValue(null);
    renderRental({ onCheckout });

    fireEvent.change(screen.getAllByLabelText(/nama customer/i)[0], {
      target: { value: 'Naufal Ramadhani' },
    });
    fireEvent.change(screen.getAllByPlaceholderText('0812...')[0], {
      target: { value: '081234567890' },
    });

    const firstRow = screen.getByTestId('rental-inventory-row-item-1');
    fireEvent.click(within(firstRow).getByRole('button', { name: /tambah tenda dome 4p/i }));
    fireEvent.click(screen.getAllByRole('button', { name: /tidak tahan kartu identitas/i })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: /lanjut ke review/i })[0]);

    fireEvent.click(screen.getByRole('checkbox', { name: /saya sudah cek data penyewa/i }));
    fireEvent.click(screen.getByRole('button', { name: /lanjut ke pembayaran/i }));
    fireEvent.click(screen.getByRole('button', { name: /simpan pembayaran & buat sewa/i }));

    await waitFor(() => expect(onCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        identityCardHeld: false,
      }),
    ));
  });

  it('confirms an active rental with the selected initial payment details', async () => {
    const onCheckout = vi.fn().mockResolvedValue({
      id: 'RENTAL-001',
      status: 'Active',
      total: 55000,
      payment: { status: 'BELUM_BAYAR', paidAmount: 0, remainingAmount: 55000 },
      customer: { name: 'Naufal Ramadhani' },
    });
    renderRental({ onCheckout });

    fireEvent.change(screen.getAllByLabelText(/nama customer/i)[0], {
      target: { value: 'Naufal Ramadhani' },
    });
    fireEvent.change(screen.getAllByPlaceholderText('0812...')[0], {
      target: { value: '081234567890' },
    });
    fireEvent.click(within(screen.getByTestId('rental-inventory-row-item-1')).getByRole('button', { name: /tambah tenda dome 4p/i }));
    fireEvent.click(screen.getAllByRole('button', { name: /lanjut ke review/i })[0]);
    fireEvent.click(screen.getByRole('checkbox', { name: /saya sudah cek data penyewa/i }));
    fireEvent.click(screen.getByRole('button', { name: /lanjut ke pembayaran/i }));
    fireEvent.click(screen.getByRole('button', { name: /simpan pembayaran & buat sewa/i }));

    await waitFor(() => expect(onCheckout).toHaveBeenCalled());
    expect(onCheckout.mock.calls[0][0]).toMatchObject({
      identityCardHeld: true,
      initialPayment: {
        status: 'LUNAS',
        method: 'TUNAI',
        amount: 55000,
      },
    });
  });

  it('updates rental duration from the combined range picker', () => {
    renderRental();

    const rangeInput = screen.getByTestId('mock-range-desktop-rentalRange');
    fireEvent.change(rangeInput, {
      target: { value: '2026-07-26T10:00|2026-07-28T10:00' },
    });

    expect(screen.getAllByText(/Durasi terhitung: 2 hari/i).length).toBeGreaterThan(0);
  });

  it('keeps duration invalid when the combined range is incomplete', () => {
    renderRental();

    const rangeInput = screen.getByTestId('mock-range-desktop-rentalRange');
    fireEvent.change(rangeInput, {
      target: { value: '2026-07-26T10:00|' },
    });

    fireEvent.click(screen.getAllByRole('button', { name: /lanjut ke review/i })[0]);

    expect(screen.getAllByText('Tanggal mulai dan selesai wajib diisi.').length).toBeGreaterThan(0);
  });

  it('keeps the item list close to filters without the desktop shortcut helper text', () => {
    renderRental();

    expect(screen.queryByText(/shortcut desktop/i)).not.toBeInTheDocument();
  });

  it('uses Nama Customer as the only customer lookup field and autofills an existing customer', async () => {
    fetchCustomers.mockResolvedValue({
      items: [
        {
          id: 'customer-1',
          name: 'Ayu Pratiwi',
          phone: '08123456789',
          address: 'Jl. Merapi No. 7',
          guarantee: 'SIM',
          idNumber: '123456789',
          rentalCount: 14,
          lastRentalDate: '2026-08-01T00:00:00.000Z',
        },
        {
          id: 'customer-2',
          name: 'Ayu Baru',
          phone: '08129999000',
          address: '',
          guarantee: 'KTP',
          idNumber: '',
          rentalCount: 0,
          lastRentalDate: null,
        },
      ],
      pagination: { page: 1, pageSize: 20, totalItems: 2, totalPages: 1 },
    });

    renderRental();

    expect(screen.queryByLabelText(/cari customer lama/i)).not.toBeInTheDocument();

    const nameInputs = screen.getAllByLabelText(/nama customer/i);
    fireEvent.change(nameInputs[0], { target: { value: 'Ayu' } });

    await waitFor(() => expect(fetchCustomers).toHaveBeenCalledWith({
      query: 'ayu',
      page: 1,
      limit: 20,
    }));
    const matchingCustomers = await screen.findAllByRole('button', { name: /ayu pratiwi/i });
    expect(screen.getAllByText('14x sewa').length).toBeGreaterThan(0);
    expect(screen.queryByText('0x sewa')).not.toBeInTheDocument();
    fireEvent.click(matchingCustomers[0]);

    expect(nameInputs[0]).toHaveValue('Ayu Pratiwi');
    expect(screen.getAllByDisplayValue('08123456789').length).toBeGreaterThan(0);
    expect(screen.getAllByDisplayValue('Jl. Merapi No. 7').length).toBeGreaterThan(0);
    expect(screen.getAllByDisplayValue('123456789').length).toBeGreaterThan(0);
  });

  it('hides stale customer suggestions immediately when the customer name search is cleared', async () => {
    fetchCustomers.mockResolvedValue({
      items: [
        {
          id: 'customer-1',
          name: 'Ayu Pratiwi',
          phone: '08123456789',
          address: 'Jl. Merapi No. 7',
          guarantee: 'SIM',
          idNumber: '123456789',
        },
      ],
      pagination: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
    });

    renderRental();

    const nameInputs = screen.getAllByLabelText(/nama customer/i);
    fireEvent.change(nameInputs[0], { target: { value: 'Ayu' } });

    await waitFor(() => expect(fetchCustomers).toHaveBeenCalledWith({
      query: 'ayu',
      page: 1,
      limit: 20,
    }));
    expect(await screen.findAllByRole('button', { name: /ayu pratiwi/i })).toHaveLength(2);

    fireEvent.change(nameInputs[0], { target: { value: '' } });

    expect(screen.queryAllByRole('button', { name: /ayu pratiwi/i })).toHaveLength(0);
  });

  it('supports half-day decimal duration input and nominal/percent discount in checkout', async () => {
    const onCheckout = vi.fn().mockResolvedValue({
      id: 'RENTAL-HALF-DISC',
      status: 'Active',
      subtotal: 82500,
      total: 74250,
      discount: { type: 'PERCENT', value: 10, amount: 8250 },
      payment: { status: 'LUNAS', paidAmount: 74250, remainingAmount: 0 },
      customer: { name: 'Rina' },
    });
    renderRental({ onCheckout });

    fireEvent.change(screen.getAllByLabelText(/nama customer/i)[0], {
      target: { value: 'Rina' },
    });
    fireEvent.change(screen.getAllByPlaceholderText('0812...')[0], {
      target: { value: '081299998888' },
    });
    fireEvent.click(within(screen.getByTestId('rental-inventory-row-item-1')).getByRole('button', { name: /tambah tenda dome 4p/i }));

    fireEvent.change(screen.getAllByLabelText('Durasi Sewa (Hari)')[0], {
      target: { value: '1.5' },
    });
    expect(screen.getAllByText(/Durasi terhitung: 1\.5 hari/i).length).toBeGreaterThan(0);

    fireEvent.change(screen.getAllByLabelText('Jenis Diskon')[0], {
      target: { value: 'PERCENT' },
    });
    fireEvent.change(screen.getAllByLabelText('Nilai Diskon')[0], {
      target: { value: '10' },
    });

    // 55_000 * 1.5 = 82_500; 10% discount = 8_250; Total = 74_250
    expect(screen.getAllByText('Rp 82.500').length).toBeGreaterThan(0);
    expect(screen.getAllByText('(-Rp 8.250)').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Rp 74.250').length).toBeGreaterThan(0);

    fireEvent.click(screen.getAllByRole('button', { name: /lanjut ke review/i })[0]);
    expect(screen.getByRole('heading', { name: /konfirmasi & review sewa/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: /saya sudah cek data penyewa/i }));
    fireEvent.click(screen.getByRole('button', { name: /lanjut ke pembayaran/i }));
    fireEvent.click(screen.getByRole('button', { name: /simpan pembayaran & buat sewa/i }));

    await waitFor(() => expect(onCheckout).toHaveBeenCalledTimes(1));
    expect(onCheckout.mock.calls[0][0]).toMatchObject({
      duration: 1.5,
      discountType: 'PERCENT',
      discountValue: 10,
      initialPayment: {
        status: 'LUNAS',
        amount: 74250,
      },
    });
  });

  it('validates half-day duration step and discount limits before opening review', () => {
    renderRental();

    fireEvent.change(screen.getAllByLabelText(/nama customer/i)[0], {
      target: { value: 'Rina' },
    });
    fireEvent.change(screen.getAllByPlaceholderText('0812...')[0], {
      target: { value: '081299998888' },
    });
    fireEvent.click(within(screen.getByTestId('rental-inventory-row-item-1')).getByRole('button', { name: /tambah tenda dome 4p/i }));

    fireEvent.change(screen.getAllByLabelText('Durasi Sewa (Hari)')[0], {
      target: { value: '1.2' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: /lanjut ke review/i })[0]);
    expect(screen.getAllByText('Durasi sewa minimal 0,5 hari dengan kelipatan 0,5.').length).toBeGreaterThan(0);

    fireEvent.change(screen.getAllByLabelText('Durasi Sewa (Hari)')[0], {
      target: { value: '1' },
    });
    fireEvent.change(screen.getAllByLabelText('Jenis Diskon')[0], {
      target: { value: 'NOMINAL' },
    });
    fireEvent.change(screen.getAllByLabelText('Nilai Diskon')[0], {
      target: { value: '70000' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: /lanjut ke review/i })[0]);
    expect(screen.getAllByText('Diskon nominal tidak boleh melebihi subtotal.').length).toBeGreaterThan(0);
  });

  it('keeps initial payment modal open with inline error and same idempotencyKey when checkout fails (HIGH-09)', async () => {
    const onCheckout = vi.fn()
      .mockRejectedValueOnce(new Error('Stok berubah saat checkout'))
      .mockResolvedValueOnce({
        id: 'RENTAL-RETRY-OK',
        status: 'Active',
        total: 55000,
        payment: { status: 'LUNAS', paidAmount: 55000, remainingAmount: 0 },
        customer: { name: 'Budi' },
      });

    renderRental({ onCheckout });

    fireEvent.change(screen.getAllByLabelText(/nama customer/i)[0], {
      target: { value: 'Budi' },
    });
    fireEvent.change(screen.getAllByPlaceholderText('0812...')[0], {
      target: { value: '081234567890' },
    });
    fireEvent.click(within(screen.getByTestId('rental-inventory-row-item-1')).getByRole('button', { name: /tambah tenda dome 4p/i }));
    fireEvent.click(screen.getAllByRole('button', { name: /lanjut ke review/i })[0]);
    fireEvent.click(screen.getByRole('checkbox', { name: /saya sudah cek data penyewa/i }));
    fireEvent.click(screen.getByRole('button', { name: /lanjut ke pembayaran/i }));

    const submitPaymentButton = screen.getByRole('button', { name: /simpan pembayaran & buat sewa/i });
    fireEvent.click(submitPaymentButton);

    expect(await screen.findByRole('alert')).toHaveTextContent('Stok berubah saat checkout');
    expect(screen.getByRole('dialog', { name: /konfirmasi pembayaran/i })).toBeInTheDocument();
    expect(screen.getAllByLabelText(/nama customer/i)[0]).toHaveValue('Budi');

    fireEvent.click(submitPaymentButton);

    await waitFor(() => expect(onCheckout).toHaveBeenCalledTimes(2));
    expect(onCheckout.mock.calls[0][0].initialPayment.idempotencyKey)
      .toBe(onCheckout.mock.calls[1][0].initialPayment.idempotencyKey);
  });

  it('restores half-day duration and discount from draft storage', async () => {
    vi.stubGlobal('confirm', vi.fn().mockReturnValue(true));
    window.localStorage.setItem('avia_rental_draft_v1:user-1:tenant-1:branch-1', JSON.stringify({
      customer: { name: 'Draft Half Day', phone: '0812000111' },
      items: [{ id: 'item-1', qty: 1, notes: '' }],
      duration: 0.5,
      discountType: 'NOMINAL',
      discountValue: 5000,
    }));

    renderRental();

    expect(await screen.findAllByDisplayValue('Draft Half Day')).not.toHaveLength(0);
    expect(screen.getAllByLabelText('Durasi Sewa (Hari)')[0]).toHaveValue(0.5);
    expect(screen.getAllByLabelText('Nilai Diskon')[0]).toHaveValue(5000);
    expect(screen.getAllByText(/Durasi terhitung: 0\.5 hari/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Rp 22.500').length).toBeGreaterThan(0);
  });
});
