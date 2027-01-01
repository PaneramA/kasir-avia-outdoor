// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest'
import React from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SWRConfig } from 'swr'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import FinancialRecap from './FinancialRecap.jsx'
import * as api from '../lib/api'
import { escapeCsvCell } from '../lib/financial'

const xlsxMock = vi.hoisted(() => ({
  aoaToSheet: vi.fn(() => ({})),
  bookAppendSheet: vi.fn(),
  bookNew: vi.fn(() => ({})),
  writeFile: vi.fn(),
}))

vi.mock('../lib/api', () => ({
  createExpense: vi.fn(),
  deleteExpense: vi.fn(),
  fetchExpensesPage: vi.fn(),
  fetchFinancialRecapPage: vi.fn(),
  updateExpense: vi.fn(),
}))

vi.mock('xlsx', () => ({
  utils: {
    aoa_to_sheet: xlsxMock.aoaToSheet,
    book_append_sheet: xlsxMock.bookAppendSheet,
    book_new: xlsxMock.bookNew,
  },
  writeFile: xlsxMock.writeFile,
}))

const summary = {
  startDate: '2026-07-01',
  endDate: '2026-07-31',
  totalRevenue: 200000,
  invoiceRevenue: 200000,
  cashReceived: 150000,
  receivables: 50000,
  totalExpenses: 25000,
  netProfit: 125000,
  profitMargin: 0.8333,
  totalTransactions: 2,
  averageTransaction: 100000,
  methods: [{ method: 'TUNAI', count: 2, revenue: 200000 }],
  paymentMethods: [{ method: 'TUNAI', count: 2, amount: 200000, revenue: 200000 }],
  topItems: [{ key: 'Tenda:Tenda Dome', name: 'Tenda Dome', qty: 2, estimatedRevenue: 110000 }],
  monthlyTrend: [{ monthKey: '2026-07', revenue: 200000, transactions: 2 }],
  availableMonths: ['2026-07'],
  expenseCategories: [{ category: 'Laundry', amount: 25000, count: 1 }],
}

function renderFinance({ canManageExpenses = true } = {}) {
  return render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <FinancialRecap
        userId="user-1"
        tenantId="tenant-1"
        branchId="branch-1"
        tenantSettings={{ financialClosingDay: 31 }}
        canExportData
        canManageExpenses={canManageExpenses}
      />
    </SWRConfig>,
  )
}

describe('FinancialRecap', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.fetchFinancialRecapPage.mockResolvedValue({
      summary,
      items: [{
        id: 'rental-1',
        date: '2026-07-30T04:00:00.000Z',
        customer: { name: 'Naufal' },
        payment: { method: 'TUNAI', status: 'DP', paidAmount: 50000, remainingAmount: 50000, totalDue: 100000 },
        total: 100000,
      }],
      nextCursor: null,
    })
    api.fetchExpensesPage.mockResolvedValue({
      summary: { totalExpenses: 25000, categories: [{ category: 'Laundry', amount: 25000, count: 1 }] },
      items: [{
        id: 'expense-1',
        date: '2026-07-30T00:00:00.000Z',
        category: 'Laundry',
        description: 'Cuci tenda',
        amount: 25000,
        paymentMethod: 'TUNAI',
        notes: '',
      }],
      nextCursor: null,
    })
  })

  it('shows cash-based finance KPIs and expense tab', async () => {
    renderFinance()

    expect(await screen.findByText('Nilai tagihan')).toBeInTheDocument()
    expect(screen.getByText('Kas diterima')).toBeInTheDocument()
    expect(screen.getByText('Piutang')).toBeInTheDocument()
    expect(screen.getAllByText('Pengeluaran').length).toBeGreaterThan(0)
    expect(screen.getByText('Laba kas bersih')).toBeInTheDocument()
    expect(screen.getByText('Rp 125.000')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /^Pengeluaran$/i }))

    expect(await screen.findByText('Cuci tenda')).toBeInTheDocument()
    expect(screen.getByText('Laundry')).toBeInTheDocument()
  })

  it('creates an expense and refreshes finance data', async () => {
    api.createExpense.mockResolvedValue({ id: 'expense-2' })
    const user = userEvent.setup()

    renderFinance()

    await user.click(await screen.findByRole('button', { name: /Tambah Pengeluaran/i }))
    const fetchCountBeforeSubmit = api.fetchExpensesPage.mock.calls.length
    await user.type(screen.getByLabelText(/Kategori/i), 'Repair')
    await user.type(screen.getByLabelText(/Deskripsi/i), 'Ganti frame tenda')
    await user.clear(screen.getByLabelText(/Jumlah/i))
    await user.type(screen.getByLabelText(/Jumlah/i), '60000')
    await user.click(screen.getByRole('button', { name: /^Simpan$/i }))

    await waitFor(() => expect(api.createExpense).toHaveBeenCalledWith(expect.objectContaining({
      category: 'Repair',
      description: 'Ganti frame tenda',
      amount: 60000,
    })))
    await waitFor(() => expect(api.fetchExpensesPage.mock.calls.length).toBeGreaterThan(fetchCountBeforeSubmit))
  })

  it('hides expense management actions when the user cannot manage expenses', async () => {
    const user = userEvent.setup()

    renderFinance({ canManageExpenses: false })

    expect(screen.queryByRole('button', { name: /Tambah Pengeluaran/i })).not.toBeInTheDocument()

    await user.click(await screen.findByRole('button', { name: /^Pengeluaran$/i }))

    expect(await screen.findByText('Cuci tenda')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Edit$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Hapus$/i })).not.toBeInTheDocument()
  })

  it('exports Excel as readable multi-sheet workbook', async () => {
    const user = userEvent.setup()

    renderFinance()

    expect(await screen.findByText('Nilai tagihan')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: /^Excel$/i }))

    await waitFor(() => expect(xlsxMock.writeFile).toHaveBeenCalled())
    expect(xlsxMock.bookAppendSheet.mock.calls.map((call) => call[2])).toEqual([
      'Ringkasan',
      'Transaksi',
      'Pengeluaran',
      'Kategori Pengeluaran',
      'Barang Terlaris',
      'Metode Bayar',
      'Catatan',
    ])
  })

  it('presents invoice, cash, receivables, and payment-date method totals separately', async () => {
    api.fetchFinancialRecapPage.mockResolvedValue({
      summary: {
        ...summary,
        invoiceRevenue: 100000,
        totalRevenue: 100000,
        cashReceived: 40000,
        receivables: 60000,
        netProfit: 15000,
        paymentMethods: [{ method: 'QRIS', count: 1, amount: 40000, revenue: 40000 }],
        methods: [{ method: 'QRIS', count: 1, amount: 40000, revenue: 40000 }],
      },
      items: [{
        id: 'august-rental',
        date: '2026-08-20T03:00:00.000Z',
        customer: { name: 'Naufal' },
        payment: {
          method: 'QRIS',
          status: 'SEBAGIAN',
          totalDue: 100000,
          paidAmount: 40000,
          remainingAmount: 60000,
          records: [{ id: 'payment-1', amount: 40000, method: 'QRIS', paidAt: '2026-09-02T03:00:00.000Z' }],
        },
        total: 100000,
      }],
      nextCursor: null,
    })

    renderFinance()

    expect(await screen.findByText('Nilai tagihan')).toBeInTheDocument()
    expect(screen.getByText('Kas diterima')).toBeInTheDocument()
    expect(screen.getByText('Piutang')).toBeInTheDocument()
    expect(screen.getByText('Laba kas bersih')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Transaksi$/i }))
    expect(await screen.findByText('Tanggal Pembayaran')).toBeInTheDocument()
    expect(screen.getByText('Rp 40.000')).toBeInTheDocument()
  })

  it('neutralizes CSV formula injection payloads during CSV export', async () => {
    expect(escapeCsvCell('=CMD|\' /C calc\'!A0')).toBe("'=CMD|' /C calc'!A0")
    expect(escapeCsvCell('+1')).toBe("'+1")
    expect(escapeCsvCell('-2')).toBe("'-2")
    expect(escapeCsvCell('@SUM(A1,B1)')).toBe('"\'@SUM(A1,B1)"')

    let capturedBlob = null
    const originalCreateObjectURL = URL.createObjectURL
    const originalRevokeObjectURL = URL.revokeObjectURL
    URL.createObjectURL = vi.fn((blob) => {
      capturedBlob = blob
      return 'blob:csv-test'
    })
    URL.revokeObjectURL = vi.fn()
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    try {
      api.fetchFinancialRecapPage.mockResolvedValue({
        summary,
        items: [
          {
            id: '=CMD|\'/C calc\'!A0',
            date: '2026-07-30T04:00:00.000Z',
            customer: { name: '+1, =HYPERLINK("https://evil.test")' },
            payment: { method: '@SUM', status: '-2', paidAmount: 50000, remainingAmount: 0, totalDue: 50000 },
            total: 50000,
          },
        ],
        nextCursor: null,
      })

      const user = userEvent.setup()
      renderFinance()

      await user.click(await screen.findByRole('button', { name: /^CSV$/i }))

      await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalledOnce())
      const csvText = await capturedBlob.text()
      const dataLine = csvText.split('\n')[1]
      expect(dataLine).toContain("'=CMD|'/C calc'!A0")
      expect(dataLine).toContain('"\'+1, =HYPERLINK(""https://evil.test"")"')
      expect(dataLine).toContain("'@SUM")
      expect(dataLine).toContain("'-2")
    } finally {
      anchorClickSpy.mockRestore()
      URL.createObjectURL = originalCreateObjectURL
      URL.revokeObjectURL = originalRevokeObjectURL
    }
  })
})
