import { describe, expect, it } from 'vitest';
import { buildReceiptViewModel } from './receiptViewModel.js';

const rentalWithCharge = {
  id: 'INV-CHARGE',
  date: '2026-07-01T10:00:00Z',
  duration: 1,
  total: 110_000,
  additionalFee: 999_000,
  customer: { name: 'Fuad', phone: '0812-3456-7890' },
  items: [{ id: 'item-1', name: 'Tenda', qty: 1, price: 110_000 }],
  charges: [
    {
      id: 'charge-1',
      description: 'Keterlambatan 2 hari x Rp 55.000',
      amount: 110_000,
    },
  ],
  returnNotes: 'Tenda dikembalikan lengkap, ada sedikit tanah.',
  payment: {
    status: 'SEBAGIAN',
    method: 'QRIS',
    paidAmount: 50_000,
    remainingAmount: 170_000,
    totalDue: 220_000,
  },
};

describe('buildReceiptViewModel', () => {
  it('prefers ledger charges and derives invoice payment amounts', () => {
    const model = buildReceiptViewModel(rentalWithCharge);

    expect(model).toMatchObject({
      baseSubtotal: 110_000,
      invoiceTotal: 220_000,
      paidAmount: 50_000,
      remainingAmount: 170_000,
      paymentStatus: 'SEBAGIAN',
      paymentMethod: 'QRIS',
    });
    expect(model.chargeRows).toHaveLength(1);
    expect(model.chargeRows[0]).toMatchObject({
      id: 'charge-1',
      label: 'Keterlambatan 2 hari x Rp 55.000',
      amount: 110_000,
    });
    expect(model.returnNotes).toBe('Tenda dikembalikan lengkap, ada sedikit tanah.');
  });

  it('falls back to the legacy additional fee when no ledger charges exist', () => {
    const model = buildReceiptViewModel({
      ...rentalWithCharge,
      total: 100_000,
      additionalFee: 25_000,
      charges: [],
      payment: { status: 'LUNAS', method: 'TUNAI', paidAmount: 125_000 },
    });

    expect(model).toMatchObject({
      baseSubtotal: 100_000,
      invoiceTotal: 125_000,
      paidAmount: 125_000,
      remainingAmount: 0,
    });
    expect(model.chargeRows[0]).toMatchObject({
      id: 'legacy-additional-fee',
      label: 'Denda/biaya tambahan',
      amount: 25_000,
    });
  });

  it('supports half-day decimal durations and discount breakdown', () => {
    const model = buildReceiptViewModel({
      id: 'INV-DISC',
      date: '2026-07-01T10:00:00Z',
      duration: 1.5,
      subtotal: 165_000,
      total: 148_500,
      discount: {
        type: 'PERCENT',
        value: 10,
        amount: 16_500,
      },
      items: [{ id: 'item-1', name: 'Tenda', qty: 2, price: 55_000 }],
      payment: { status: 'LUNAS', method: 'TUNAI', paidAmount: 148_500 },
    });

    expect(model.itemRows[0]).toMatchObject({
      quantity: 2,
      unitAmount: 55_000,
      amount: 165_000,
    });
    expect(model).toMatchObject({
      itemsSubtotal: 165_000,
      discountType: 'PERCENT',
      discountValue: 10,
      discountAmount: 16_500,
      baseSubtotal: 148_500,
      invoiceTotal: 148_500,
    });
  });

  it('supports flat discount fields and derives itemsSubtotal when subtotal is omitted', () => {
    const model = buildReceiptViewModel({
      id: 'INV-FLAT-DISC',
      duration: 0.5,
      total: 35_000,
      discountType: 'NOMINAL',
      discountValue: 15_000,
      discountAmount: 15_000,
      items: [{ id: 'item-1', name: 'Kompor', qty: 1, price: 100_000 }],
      payment: { status: 'BELUM_BAYAR', method: 'TUNAI', paidAmount: 0 },
    });

    expect(model.itemRows[0].amount).toBe(50_000);
    expect(model).toMatchObject({
      itemsSubtotal: 50_000,
      discountType: 'NOMINAL',
      discountValue: 15_000,
      discountAmount: 15_000,
      baseSubtotal: 35_000,
      invoiceTotal: 35_000,
    });
  });
});
