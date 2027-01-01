// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ReceiptModal from '../components/ReceiptModal.jsx';
import {
  buildReceiptPrintHtml,
  buildReceiptWhatsAppText,
  getReceiptDueDate,
  getReceiptTotal,
  openReceiptWhatsApp,
  resolveReceiptProfile,
  setReceiptProfile,
} from './receipt.js';

const rental = {
  id: 'INV-1',
  date: '2026-07-01T10:00:00Z',
  duration: 2,
  total: 200_000,
  customer: { name: 'Fuad', phone: '0812-3456-7890' },
  items: [{ name: 'Tenda', qty: 2, price: 50_000 }],
  payment: { status: 'LUNAS', method: 'QRIS', paidAmount: 200_000 },
};

const rentalWithCharge = {
  ...rental,
  id: 'INV-CHARGE',
  duration: 1,
  total: 110_000,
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

beforeEach(() => setReceiptProfile(null));

describe('receipt generation', () => {
  it('merges runtime and per-call store profiles', () => {
    setReceiptProfile({ storeName: 'Cabang Runtime', phone: '081' });
    expect(resolveReceiptProfile({ storeName: 'Cabang Pilihan' })).toMatchObject({
      storeName: 'Cabang Pilihan',
      phone: '081',
    });
  });

  it('uses Sewantara as the default receipt brand', () => {
    expect(resolveReceiptProfile()).toMatchObject({
      storeName: 'Sewantara',
    });
  });

  it('uses final totals and derives due dates', () => {
    expect(getReceiptTotal({ total: 10, finalTotal: 12 })).toBe(12);
    expect(getReceiptDueDate(rental).toISOString()).toBe('2026-07-03T10:00:00.000Z');
  });

  it('creates a complete WhatsApp receipt', () => {
    const text = buildReceiptWhatsAppText(rental, { storeName: 'Sewa Test', cashierName: 'Admin' });
    expect(text).toContain('*Sewa Test - Receipt Sewa*');
    expect(text).toContain('Kasir: Admin');
    expect(text).toContain('Tenda x2');
    expect(text).toContain('*TOTAL: Rp 200.000*');
  });

  it('itemizes ledger charges in the WhatsApp receipt totals', () => {
    const text = buildReceiptWhatsAppText(rentalWithCharge);

    expect(text).toContain('Subtotal Sewa: Rp 110.000');
    expect(text).toContain('Keterlambatan 2 hari x Rp 55.000: Rp 110.000');
    expect(text).toContain('*TOTAL: Rp 220.000*');
    expect(text).toContain('Terbayar: Rp 50.000');
    expect(text).toContain('Sisa: Rp 170.000');
    expect(text).toContain('Catatan pengembalian: Tenda dikembalikan lengkap, ada sedikit tanah.');
    expect(text.indexOf('Subtotal Sewa')).toBeLessThan(text.indexOf('Keterlambatan 2 hari'));
    expect(text.indexOf('Keterlambatan 2 hari')).toBeLessThan(text.indexOf('*TOTAL'));
  });

  it('escapes user-controlled content in printable HTML', () => {
    const html = buildReceiptPrintHtml({
      ...rental,
      customer: { ...rental.customer, name: '<script>alert(1)</script>' },
      items: [{ ...rental.items[0], name: '<b>Tenda</b>' }],
      charges: [{ id: 'charge-escape', description: '<b>Biaya</b>', amount: 10_000 }],
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;b&gt;Tenda&lt;/b&gt;');
    expect(html).toContain('&lt;b&gt;Biaya&lt;/b&gt;');
  });

  it('itemizes ledger charges in printable receipt totals', () => {
    const html = buildReceiptPrintHtml(rentalWithCharge);

    expect(html).toContain('Subtotal Sewa');
    expect(html).toContain('Keterlambatan 2 hari x Rp 55.000');
    expect(html).toContain('TOTAL: Rp 220.000');
    expect(html).toContain('Terbayar: Rp 50.000');
    expect(html).toContain('Sisa: Rp 170.000');
    expect(html).toContain('Catatan pengembalian:');
    expect(html).toContain('Tenda dikembalikan lengkap, ada sedikit tanah.');
  });

  it('opens WhatsApp with an Indonesian international phone number', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue({});
    openReceiptWhatsApp(rental);
    expect(open.mock.calls[0][0]).toMatch(/^https:\/\/wa\.me\/6281234567890\?text=/);
  });

  it('derives due dates accurately for half-day decimal durations', () => {
    expect(getReceiptDueDate({ date: '2026-07-01T10:00:00Z', duration: 0.5 }).toISOString())
      .toBe('2026-07-01T22:00:00.000Z');
    expect(getReceiptDueDate({ date: '2026-07-01T10:00:00Z', duration: 1.5 }).toISOString())
      .toBe('2026-07-02T22:00:00.000Z');
    expect(getReceiptDueDate({ date: '2026-07-01T10:00:00Z', duration: 0 })).toBeNull();
  });

  it('renders discount breakdown in WhatsApp text, printable HTML, and ReceiptModal only when discount > 0', () => {
    const discountedRental = {
      ...rental,
      duration: 1.5,
      subtotal: 150_000,
      total: 135_000,
      discount: { type: 'PERCENT', value: 10, amount: 15_000 },
      items: [{ id: 'item-1', name: 'Tenda', qty: 2, price: 50_000 }],
      payment: { status: 'LUNAS', method: 'QRIS', paidAmount: 135_000 },
    };

    const plainWa = buildReceiptWhatsAppText(rental);
    expect(plainWa).not.toContain('Subtotal Item');
    expect(plainWa).not.toContain('Diskon');

    const waText = buildReceiptWhatsAppText(discountedRental);
    expect(waText).toContain('Durasi: 1.5 hari');
    expect(waText).toContain('Subtotal Item: Rp 150.000');
    expect(waText).toContain('Diskon (10%): -Rp 15.000');
    expect(waText).toContain('Subtotal Sewa: Rp 135.000');
    expect(waText.indexOf('Subtotal Item')).toBeLessThan(waText.indexOf('Diskon'));
    expect(waText.indexOf('Diskon')).toBeLessThan(waText.indexOf('Subtotal Sewa'));

    const plainHtml = buildReceiptPrintHtml(rental);
    expect(plainHtml).not.toContain('Subtotal Item');
    expect(plainHtml).not.toContain('Diskon');

    const html = buildReceiptPrintHtml(discountedRental);
    expect(html).toContain('Durasi: 1.5 hari');
    expect(html).toContain('Subtotal Item: Rp 150.000');
    expect(html).toContain('Diskon (10%): -Rp 15.000');
    expect(html).toContain('Subtotal Sewa: Rp 135.000');

    render(
      React.createElement(ReceiptModal, {
        isOpen: true,
        rental: discountedRental,
        onClose: vi.fn(),
        onPrint: vi.fn(),
        onShareWhatsApp: vi.fn(),
      }),
    );

    expect(screen.getByText('Durasi: 1.5 hari')).toBeInTheDocument();
    expect(screen.getByText('Subtotal Item')).toBeInTheDocument();
    expect(screen.getByText('Diskon (10%)')).toBeInTheDocument();
    expect(screen.getByText('-Rp 15.000')).toBeInTheDocument();
    expect(screen.getByText('Subtotal Sewa')).toBeInTheDocument();
  });
});
