import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import RentalEditModal from './RentalEditModal';
import RentalPaymentModal from './RentalPaymentModal';
import { formatJakartaDateLabel } from '../lib/financial';
import { formatLateDuration, getDailyRate, getLateDurationMs, getPlannedReturnDate } from '../lib/rentalTime';

const formatCurrency = (value) => 'Rp ' + Number(value || 0).toLocaleString('id-ID');

function getPaymentInfo(rental) {
  const status = String(rental?.payment?.status || 'LUNAS').toUpperCase();
  const paidAmount = Number(rental?.payment?.paidAmount ?? rental?.total ?? 0) || 0;
  const totalDue = Number(rental?.payment?.totalDue ?? rental?.total ?? 0) || 0;
  const remainingAmount = Number(rental?.payment?.remainingAmount ?? Math.max(0, totalDue - paidAmount)) || 0;
  return { status, paidAmount, totalDue, remainingAmount, isUnpaid: remainingAmount > 0 };
}

const LATE_FEE_MODES = [
  { value: 'NOMINAL', label: 'Nominal (Rp)' },
  { value: 'PERCENT', label: 'Persen (%)' },
];

function formatDurationLabel(value) {
  const numeric = Number(value || 0);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return '0';
  }

  return Number.isInteger(numeric) ? String(numeric) : String(numeric);
}

function getDiscountInfo(rental) {
  const discountAmount = Math.max(0, Math.round(Number(rental?.discount?.amount ?? rental?.discountAmount ?? 0) || 0));
  const discountType = String(rental?.discount?.type ?? rental?.discountType ?? 'NOMINAL').toUpperCase();
  const discountValue = Math.max(0, Number(rental?.discount?.value ?? rental?.discountValue ?? 0) || 0);
  const total = Math.max(0, Math.round(Number(rental?.total || 0) || 0));
  const rawSubtotal = Number(rental?.subtotal);
  const subtotal = Number.isFinite(rawSubtotal) && rawSubtotal >= 0
    ? Math.round(rawSubtotal)
    : total + discountAmount;

  return {
    subtotal,
    discountAmount,
    discountType,
    discountValue,
    total,
    hasDiscount: discountAmount > 0,
  };
}

function IdentityBadge({ rental }) {
  const held = rental?.customer?.identityCardHeld !== false;
  return (
    <span className="inline-flex items-center rounded-md border border-[#f59e0b] bg-[#fef3c7] px-2 py-0.5 text-xs font-semibold text-[#92400e]">
      {held ? 'Kartu ditahan' : 'Kartu tidak ditahan'}
    </span>
  );
}

export default function ReturnDetailModal({
  rental,
  inventory = [],
  categories = [],
  tenantSettings = null,
  onClose,
  onProcessReturn,
  onUpdateRental,
  onRecordRentalPayment,
  onRecordPayment,
}) {
  const [currentRental, setCurrentRental] = useState(rental);
  const [returnNotes, setReturnNotes] = useState('');
  const [lateFeeMode, setLateFeeMode] = useState('NOMINAL');
  const [additionalFeeInput, setAdditionalFeeInput] = useState('0');
  const [lateFeePercentInput, setLateFeePercentInput] = useState('0');
  const [applyLateFee, setApplyLateFee] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [paymentRental, setPaymentRental] = useState(null);
  const [editingRental, setEditingRental] = useState(null);
  const recordPayment = onRecordRentalPayment || onRecordPayment;

  useEffect(() => {
    setCurrentRental(rental);
    setReturnNotes('');
    const lateMs = getLateDurationMs(rental);
    const lateDays = lateMs > 0 ? Math.max(1, Math.ceil(lateMs / (24 * 60 * 60 * 1000))) : 0;
    setApplyLateFee(lateMs > 0);
    setLateFeeMode('NOMINAL');
    setAdditionalFeeInput(String(lateDays * getDailyRate(rental)));
    setLateFeePercentInput('0');
  }, [rental]);

  const payment = useMemo(() => getPaymentInfo(currentRental), [currentRental]);
  const discountInfo = useMemo(() => getDiscountInfo(currentRental), [currentRental]);
  const items = Array.isArray(currentRental?.items) ? currentRental.items : [];
  const lateMs = getLateDurationMs(currentRental);
  const isLate = lateMs > 0;
  const lateDays = isLate ? Math.max(1, Math.ceil(lateMs / (24 * 60 * 60 * 1000))) : 0;
  const dailyRate = getDailyRate(currentRental);
  const defaultLateFee = lateDays * dailyRate;
  const baseTotal = Math.max(0, Math.round(Number(currentRental?.total || 0)));
  const parsedNominalFee = additionalFeeInput !== '' && Number.isFinite(Number(additionalFeeInput))
    ? Math.max(0, Math.round(Number(additionalFeeInput)))
    : 0;
  const parsedPercent = lateFeePercentInput !== '' && Number.isFinite(Number(lateFeePercentInput))
    ? Math.max(0, Number(lateFeePercentInput))
    : 0;
  const computedFee = lateFeeMode === 'PERCENT'
    ? Math.round((baseTotal * parsedPercent) / 100)
    : parsedNominalFee;
  const effectiveFee = applyLateFee ? computedFee : 0;

  const handleToggleApplyLateFee = (event) => {
    const checked = event.target.checked;
    setApplyLateFee(checked);
    if (!checked) {
      if (lateFeeMode === 'NOMINAL') {
        setAdditionalFeeInput('0');
      } else {
        setLateFeePercentInput('0');
      }
    } else if (lateFeeMode === 'NOMINAL' && parsedNominalFee === 0 && defaultLateFee > 0) {
      setAdditionalFeeInput(String(defaultLateFee));
    }
  };

  const handleNominalFeeChange = (event) => {
    const nextValue = event.target.value;
    setAdditionalFeeInput(nextValue);
    if (Number(nextValue) > 0 && !applyLateFee) {
      setApplyLateFee(true);
    }
  };

  const handlePercentFeeChange = (event) => {
    const nextValue = event.target.value;
    setLateFeePercentInput(nextValue);
    if (Number(nextValue) > 0 && !applyLateFee) {
      setApplyLateFee(true);
    }
  };

  const processReturn = async () => {
    if (!currentRental || !window.confirm('Proses pengembalian untuk transaksi ' + currentRental.id + '?')) {
      return;
    }

    try {
      setIsSubmitting(true);
      const payload = lateFeeMode === 'PERCENT'
        ? {
          rentalId: currentRental.id,
          applyLateFee,
          lateFeeMode: 'PERCENT',
          lateFeePercent: applyLateFee ? parsedPercent : 0,
          lateFeeAmount: effectiveFee,
          returnNotes,
        }
        : {
          rentalId: currentRental.id,
          applyLateFee,
          lateFeeAmount: effectiveFee,
          returnNotes,
        };
      await onProcessReturn(payload);
      window.alert('Pengembalian berhasil diproses! Stok barang telah kembali.');
      onClose();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Gagal memproses pengembalian.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const updateRental = async (rentalId, payload) => {
    const updatedRental = await onUpdateRental(rentalId, payload);
    if (updatedRental) {
      setCurrentRental(updatedRental);
    }
    return updatedRental;
  };

  if (!currentRental) {
    return null;
  }

  const modal = (
    <div role="dialog" aria-modal="true" aria-labelledby="return-detail-title" className="return-detail-overlay fixed inset-0 z-[10000] flex items-center justify-center bg-black/45 p-3 sm:p-6">
      <div className="flex max-h-[calc(100vh-1.5rem)] w-full max-w-4xl flex-col overflow-hidden rounded-md border border-border bg-card-bg sm:max-h-[calc(100vh-3rem)]">
        <div className="flex items-start justify-between gap-4 border-b border-border px-4 py-4 sm:px-6">
          <div>
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <h2 id="return-detail-title" className="text-lg font-bold text-text-main">Detail Pengembalian</h2>
              <IdentityBadge rental={currentRental} />
            </div>
            <p className="text-sm text-text-muted">{currentRental.customer?.name || '-'} • {currentRental.id}</p>
          </div>
          <button type="button" className="rounded-md border border-border px-3 py-1.5 text-sm font-semibold text-text-muted hover:bg-surface-hover" onClick={onClose}>
            Tutup
          </button>
        </div>

        <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          {payment.isUnpaid && (
            <div className="mb-4 border border-accent bg-surface-hover p-3 text-sm text-text-main">
              Sisa pembayaran saat ini: <strong>{formatCurrency(payment.remainingAmount + effectiveFee)}</strong>
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <section className="border border-border bg-bg-main p-4">
              <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-text-muted">Penyewa</h3>
              <p className="font-semibold text-text-main">{currentRental.customer?.name || '-'}</p>
              <p className="text-sm text-text-muted">{currentRental.customer?.phone || '-'}</p>
              <p className="mt-3 text-sm text-text-muted">{currentRental.customer?.guarantee || '-'} • {currentRental.customer?.idNumber || 'Tanpa nomor identitas'}</p>
            </section>
            <section className="border border-border bg-bg-main p-4">
              <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-text-muted">Jadwal Sewa</h3>
              <p className="text-sm text-text-main">Jatuh tempo: <strong>{getPlannedReturnDate(currentRental) ? formatJakartaDateLabel(getPlannedReturnDate(currentRental), true) : '-'}</strong></p>
              <p className="text-sm text-text-main">Durasi: <strong>{formatDurationLabel(currentRental.duration)} hari</strong></p>
              <p className="text-sm text-text-main">Pembayaran: <strong>{payment.status}</strong></p>
              {discountInfo.hasDiscount ? (
                <>
                  <p className="text-sm text-text-main">Subtotal sewa: <strong>{formatCurrency(discountInfo.subtotal)}</strong></p>
                  <p className="text-sm text-text-main">
                    Diskon{discountInfo.discountType === 'PERCENT' && discountInfo.discountValue > 0 ? ` (${discountInfo.discountValue}%)` : ''}: <strong>-{formatCurrency(discountInfo.discountAmount)}</strong>
                  </p>
                  <p className="text-sm text-text-main">Total sewa: <strong>{formatCurrency(discountInfo.total)}</strong></p>
                </>
              ) : (
                <p className="text-sm text-text-main">Total sewa: <strong>{formatCurrency(discountInfo.total)}</strong></p>
              )}
            </section>
          </div>

          <section className="mt-4 border border-border">
            <div className="grid grid-cols-[minmax(0,1fr)_80px] border-b border-border bg-bg-main px-3 py-2 text-xs font-bold uppercase tracking-wide text-text-muted">
              <span>Barang</span><span className="text-right">Qty</span>
            </div>
            {items.length > 0 ? items.map((item, index) => (
              <div key={item.id || index} className="grid grid-cols-[minmax(0,1fr)_80px] border-b border-border px-3 py-3 text-sm last:border-b-0">
                <span className="text-text-main">{item.name || '-'}</span>
                <span className="text-right font-semibold text-text-main">{item.qty || 0}</span>
              </div>
            )) : (
              <div className="px-3 py-4 text-sm text-text-muted">Tidak ada rincian barang.</div>
            )}
          </section>

          <section className="mt-4 border-t border-border pt-4">
            {isLate && (
              <div className="mb-3 border border-[#f59e0b] bg-[#fef3c7] p-3 text-sm text-[#92400e]">
                Terlambat <strong>{formatLateDuration(lateMs)}</strong>. Perhitungan denda: <strong>{lateDays} hari x {formatCurrency(dailyRate)} = {formatCurrency(defaultLateFee)}</strong>
              </div>
            )}
            <label className="mb-3 flex items-start gap-2 text-sm text-text-muted">
              <input
                type="checkbox"
                className="mt-0.5 accent-accent"
                checked={applyLateFee}
                onChange={handleToggleApplyLateFee}
              />
              Terapkan denda / biaya tambahan
            </label>
            <div className="mb-3">
              <span className="mb-1 block text-sm text-text-muted">Metode denda</span>
              <div role="group" aria-label="Metode denda" className="inline-flex rounded-md border border-border bg-bg-main p-0.5">
                {LATE_FEE_MODES.map((mode) => {
                  const active = lateFeeMode === mode.value;
                  return (
                    <button
                      key={mode.value}
                      type="button"
                      aria-pressed={active}
                      className={active
                        ? 'rounded bg-accent px-3 py-1.5 text-xs font-semibold text-white'
                        : 'rounded px-3 py-1.5 text-xs font-semibold text-text-muted hover:text-text-main'}
                      onClick={() => setLateFeeMode(mode.value)}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {lateFeeMode === 'PERCENT' ? (
                <div>
                  <label className="block text-sm text-text-muted">
                    Persentase denda (%)
                    <input
                      type="number"
                      min="0"
                      step="any"
                      className="mt-1 w-full rounded-md border border-border bg-white p-2.5 text-text-main outline-none focus:border-accent"
                      value={lateFeePercentInput}
                      onChange={handlePercentFeeChange}
                    />
                  </label>
                  <p className="mt-1 text-xs text-text-muted">
                    Estimasi denda: <strong className="text-text-main">{formatCurrency(effectiveFee)}</strong> ({parsedPercent}% dari {formatCurrency(baseTotal)})
                  </p>
                </div>
              ) : (
                <label className="text-sm text-text-muted">
                  Nominal denda
                  <input
                    type="number"
                    min="0"
                    className="mt-1 w-full rounded-md border border-border bg-white p-2.5 text-text-main outline-none focus:border-accent"
                    value={additionalFeeInput}
                    onChange={handleNominalFeeChange}
                  />
                </label>
              )}
              <label className="text-sm text-text-muted">
                Catatan pengembalian
                <textarea className="mt-1 min-h-[46px] w-full resize-y rounded-md border border-border bg-white p-2.5 text-text-main outline-none focus:border-accent" value={returnNotes} onChange={(event) => setReturnNotes(event.target.value)} placeholder="Kondisi barang, kerusakan, atau catatan lain..." />
              </label>
            </div>
          </section>
        </div>

        <div data-testid="return-detail-actions" className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-white px-4 py-4 sm:px-6">
          <div>
            <p className="text-xs text-text-muted">Total akhir</p>
            <p className="text-xl font-bold text-accent">{formatCurrency(baseTotal + effectiveFee)}</p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {onUpdateRental && <button type="button" className="rounded-md border border-border px-3 py-2 text-sm font-semibold text-text-muted hover:bg-surface-hover" onClick={() => setEditingRental(currentRental)}>Edit Sewa</button>}
            {recordPayment && payment.isUnpaid && <button type="button" className="rounded-md border border-accent px-3 py-2 text-sm font-semibold text-accent hover:bg-surface-hover" onClick={() => setPaymentRental(currentRental)}>Catat Pembayaran</button>}
            <button type="button" disabled={isSubmitting} className="rounded-md bg-accent px-4 py-2 text-sm font-bold text-white hover:bg-accent-hover disabled:opacity-60" onClick={processReturn}>
              {isSubmitting ? 'Memproses...' : 'Selesaikan Pengembalian'}
            </button>
          </div>
        </div>
      </div>

      {editingRental && (
        <RentalEditModal
          rental={editingRental}
          inventory={inventory}
          categories={categories}
          tenantSettings={tenantSettings}
          onClose={() => setEditingRental(null)}
          onSubmit={updateRental}
        />
      )}
      <RentalPaymentModal
        isOpen={Boolean(paymentRental)}
        rental={paymentRental}
        onClose={() => setPaymentRental(null)}
        onSubmit={async (payload) => {
          if (!paymentRental || typeof recordPayment !== 'function') throw new Error('Aksi pembayaran belum tersedia.');
          const result = await recordPayment(paymentRental.id, payload);
          if (result?.rental) {
            setCurrentRental((prev) => ({ ...prev, ...result.rental }));
          }
          setPaymentRental(null);
        }}
      />
    </div>
  );

  return typeof document === 'undefined' ? modal : createPortal(modal, document.body);
}
