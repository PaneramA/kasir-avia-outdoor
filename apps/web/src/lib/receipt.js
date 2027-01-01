import { APP_BRAND, resolveAppBrandName } from './brand';
import { buildReceiptViewModel } from './receiptViewModel';
import { getPlannedReturnDate } from './rentalTime';

const DEFAULT_STORE_NAME = APP_BRAND.name;

export const DEFAULT_RECEIPT_PROFILE = {
    storeName: DEFAULT_STORE_NAME,
    addressLines: [
        'Jl. Contoh Alamat No. 123',
        'Bandung, Jawa Barat',
    ],
    phone: '0812-0000-0000',
    legalFooterLines: [
        'Barang yang sudah disewa menjadi tanggung jawab penyewa.',
        'Keterlambatan pengembalian dapat dikenakan biaya tambahan.',
    ],
};

let runtimeReceiptProfile = {};

const toNumber = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
};

const toLines = (value) => {
    if (Array.isArray(value)) {
        return value
            .map((line) => String(line || '').trim())
            .filter(Boolean);
    }

    const singleLine = String(value || '').trim();
    return singleLine ? [singleLine] : [];
};

const escapeHtml = (value) => String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

export const formatCurrency = (value) => `Rp ${toNumber(value).toLocaleString('id-ID')}`;

export const formatDate = (value) => new Date(value).toLocaleDateString('id-ID', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
});

export const formatDateTime = (value) => new Date(value).toLocaleString('id-ID', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
});

export const getReceiptTotal = (rental) => toNumber(rental?.finalTotal ?? rental?.total);

export const getReceiptDueDate = (rental) => getPlannedReturnDate(rental);

export function resolveReceiptProfile(options = {}) {
    const merged = {
        ...DEFAULT_RECEIPT_PROFILE,
        ...(runtimeReceiptProfile && typeof runtimeReceiptProfile === 'object' ? runtimeReceiptProfile : {}),
        ...options,
    };

    return {
        storeName: resolveAppBrandName(merged.storeName || DEFAULT_STORE_NAME),
        addressLines: toLines(merged.addressLines),
        phone: String(merged.phone || '').trim(),
        legalFooterLines: toLines(merged.legalFooterLines),
    };
}

export function setReceiptProfile(profile) {
    runtimeReceiptProfile = profile && typeof profile === 'object' ? profile : {};
}

const toWhatsAppPhone = (rawPhone) => {
    const digits = String(rawPhone || '').replace(/\D/g, '');
    if (!digits) {
        return '';
    }

    if (digits.startsWith('62')) {
        return digits;
    }

    if (digits.startsWith('0')) {
        return `62${digits.slice(1)}`;
    }

    return `62${digits}`;
};

export function buildReceiptWhatsAppText(rental, options = {}) {
    const profile = resolveReceiptProfile(options);
    const storeName = profile.storeName;
    const cashierName = String(options.cashierName || '').trim();
    const receiptModel = buildReceiptViewModel(rental || {});
    const duration = toNumber(rental?.duration);
    const dueDate = getReceiptDueDate(rental);
    const paymentStatus = String(receiptModel.paymentStatus).toUpperCase();
    const paymentMethod = String(receiptModel.paymentMethod).toUpperCase();

    const itemLines = receiptModel.itemRows.map((item) => (
        `- ${item.label} x${item.quantity} @${item.unitAmount.toLocaleString('id-ID')}/hari = ${item.amount.toLocaleString('id-ID')}`
    ));
    const chargeLines = receiptModel.chargeRows.map((charge) => (
        `${charge.label}: ${formatCurrency(charge.amount)}`
    ));

    const discountLines = receiptModel.discountAmount > 0
        ? [
            `Subtotal Item: ${formatCurrency(receiptModel.itemsSubtotal)}`,
            `${receiptModel.discountLabel}: -${formatCurrency(receiptModel.discountAmount)}`,
        ]
        : [];

    return [
        `*${storeName} - Receipt Sewa*`,
        ...profile.addressLines,
        ...(profile.phone ? [`Telp: ${profile.phone}`] : []),
        `No: ${rental?.id || '-'}`,
        `Tgl: ${formatDateTime(rental?.date || new Date())}`,
        ...(cashierName ? [`Kasir: ${cashierName}`] : []),
        '',
        `Penyewa: ${rental?.customer?.name || '-'}`,
        `HP: ${rental?.customer?.phone || '-'}`,
        `Durasi: ${duration} hari`,
        `Jatuh tempo: ${dueDate ? formatDate(dueDate) : '-'}`,
        '',
        'Item:',
        ...itemLines,
        '',
        ...discountLines,
        `Subtotal Sewa: ${formatCurrency(receiptModel.baseSubtotal)}`,
        ...chargeLines,
        `*TOTAL: ${formatCurrency(receiptModel.invoiceTotal)}*`,
        `Pembayaran: ${paymentStatus} (${paymentMethod})`,
        `Terbayar: ${formatCurrency(receiptModel.paidAmount)}`,
        `Sisa: ${formatCurrency(receiptModel.remainingAmount)}`,
        ...(receiptModel.returnNotes ? ['', `Catatan pengembalian: ${receiptModel.returnNotes}`] : []),
        ...profile.legalFooterLines,
        'Terima kasih.',
    ].join('\n');
}

export function openReceiptWhatsApp(rental, options = {}) {
    const text = buildReceiptWhatsAppText(rental, options);
    const targetPhone = toWhatsAppPhone(rental?.customer?.phone);
    const baseUrl = targetPhone ? `https://wa.me/${targetPhone}` : 'https://wa.me/';
    const url = `${baseUrl}?text=${encodeURIComponent(text)}`;
    const popup = window.open(url, '_blank', 'noopener,noreferrer');

    if (!popup) {
        throw new Error('Popup WhatsApp diblokir browser. Izinkan popup lalu coba lagi.');
    }
}

export function buildReceiptPrintHtml(rental, options = {}) {
    const profile = resolveReceiptProfile(options);
    const storeName = profile.storeName;
    const cashierName = String(options.cashierName || '').trim();
    const paperWidthMm = Number(options.paperWidthMm) === 58 ? 58 : 80;
    const bodyWidthMm = paperWidthMm - 6;
    const receiptModel = buildReceiptViewModel(rental || {});
    const dueDate = getReceiptDueDate(rental);
    const duration = toNumber(rental?.duration);
    const paymentStatus = String(receiptModel.paymentStatus).toUpperCase();
    const paymentMethod = String(receiptModel.paymentMethod).toUpperCase();

    const rows = receiptModel.itemRows.map((item) => `
            <tr>
                <td>${escapeHtml(item.label || '-')}</td>
                <td style="text-align:center;">${item.quantity}</td>
                <td style="text-align:right;">${escapeHtml(formatCurrency(item.unitAmount))}</td>
                <td style="text-align:right;">${escapeHtml(formatCurrency(item.amount))}</td>
            </tr>
        `).join('');
    const chargeRows = receiptModel.chargeRows.map((charge) => (
        `<p class="summary-line">${escapeHtml(charge.label)}: ${escapeHtml(formatCurrency(charge.amount))}</p>`
    )).join('');

    return `
<!doctype html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Receipt ${escapeHtml(rental?.id || '')}</title>
  <style>
    @page { size: ${paperWidthMm}mm auto; margin: 3mm; }
    * { box-sizing: border-box; }
    body {
      font-family: "Courier New", monospace;
      color: #111;
      margin: 0;
      width: ${bodyWidthMm}mm;
      font-size: 11px;
      line-height: 1.35;
    }
    h1 {
      font-size: 13px;
      margin: 0 0 4px;
      text-align: center;
      letter-spacing: 0.3px;
    }
    .muted {
      color: #333;
      font-size: 10px;
      margin: 0;
      word-break: break-word;
    }
    .center { text-align: center; }
    .divider {
      margin: 6px 0;
      border-top: 1px dashed #666;
      height: 0;
    }
    .section { margin-top: 8px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border-bottom: 1px dashed #bbb; padding: 3px 2px; font-size: 10px; vertical-align: top; }
    th { text-align: left; font-size: 9px; color: #444; }
    .summary { margin-top: 8px; font-size: 11px; }
    .summary-line { margin: 2px 0; word-break: break-word; }
    .summary-total { font-size: 13px; margin-top: 4px; }
    .footer { margin-top: 10px; font-size: 10px; text-align: center; }
  </style>
</head>
<body>
  <h1>${escapeHtml(storeName)}</h1>
  ${profile.addressLines.map((line) => `<p class="muted center">${escapeHtml(line)}</p>`).join('')}
  ${profile.phone ? `<p class="muted center">Telp: ${escapeHtml(profile.phone)}</p>` : ''}
  <p class="muted center">Receipt Transaksi Sewa</p>
  <div class="divider"></div>
  <p class="muted">No: ${escapeHtml(rental?.id || '-')}</p>
  <p class="muted">Tanggal: ${escapeHtml(formatDateTime(rental?.date || new Date()))}</p>
  ${cashierName ? `<p class="muted">Kasir: ${escapeHtml(cashierName)}</p>` : ''}
  <p class="muted">Penyewa: ${escapeHtml(rental?.customer?.name || '-')} (${escapeHtml(rental?.customer?.phone || '-')})</p>
  <p class="muted">Durasi: ${duration} hari | Jatuh tempo: ${escapeHtml(dueDate ? formatDate(dueDate) : '-')}</p>
  <div class="divider"></div>

  <div class="section">
    <table>
      <thead>
        <tr>
          <th>Item</th>
          <th style="text-align:center;">Qty</th>
          <th style="text-align:right;">Harga/Hari</th>
          <th style="text-align:right;">Subtotal</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  </div>

  <div class="summary">
    ${receiptModel.discountAmount > 0 ? `<p class="summary-line">Subtotal Item: ${escapeHtml(formatCurrency(receiptModel.itemsSubtotal))}</p>
    <p class="summary-line">${escapeHtml(receiptModel.discountLabel)}: -${escapeHtml(formatCurrency(receiptModel.discountAmount))}</p>` : ''}
    <p class="summary-line">Subtotal Sewa: ${escapeHtml(formatCurrency(receiptModel.baseSubtotal))}</p>
    ${chargeRows}
    <p class="summary-line summary-total"><strong>TOTAL: ${escapeHtml(formatCurrency(receiptModel.invoiceTotal))}</strong></p>
  </div>
  <p class="muted">Pembayaran: ${escapeHtml(paymentStatus)} (${escapeHtml(paymentMethod)})</p>
  <p class="muted">Terbayar: ${escapeHtml(formatCurrency(receiptModel.paidAmount))}</p>
  <p class="muted">Sisa: ${escapeHtml(formatCurrency(receiptModel.remainingAmount))}</p>
  ${receiptModel.returnNotes ? `<p class="muted">Catatan pengembalian: ${escapeHtml(receiptModel.returnNotes)}</p>` : ''}
  <div class="divider"></div>
  ${profile.legalFooterLines.map((line) => `<p class="footer">${escapeHtml(line)}</p>`).join('')}
  <p class="footer">Terima kasih sudah sewa di ${escapeHtml(storeName)}</p>
</body>
</html>
    `;
}

export function printReceipt(rental, options = {}) {
    const html = buildReceiptPrintHtml(rental, options);
    const paperWidthMm = Number(options.paperWidthMm) === 58 ? 58 : 80;

    // Use an off-screen iframe (still renderable) to keep print stable on desktop/mobile.
    if (typeof document !== 'undefined') {
        const iframe = document.createElement('iframe');
        iframe.setAttribute('aria-hidden', 'true');
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = `${paperWidthMm}mm`;
        iframe.style.height = '180mm';
        iframe.style.border = '0';
        iframe.style.opacity = '0';
        iframe.style.pointerEvents = 'none';
        iframe.style.zIndex = '-1';

        let hasPrinted = false;
        const cleanup = () => {
            window.setTimeout(() => {
                iframe.remove();
            }, 1500);
        };

        const printFrame = () => {
            if (hasPrinted) {
                return;
            }

            const frameWindow = iframe.contentWindow;
            if (!frameWindow) {
                cleanup();
                return;
            }

            hasPrinted = true;
            frameWindow.focus();
            frameWindow.print();
            cleanup();
        };

        iframe.onload = () => {
            window.setTimeout(printFrame, 160);
        };

        document.body.appendChild(iframe);

        const frameDocument = iframe.contentDocument || iframe.contentWindow?.document;
        if (!frameDocument) {
            iframe.remove();
            throw new Error('Gagal menyiapkan dokumen cetak.');
        }

        frameDocument.open();
        frameDocument.write(html);
        frameDocument.close();

        // Wait a tick so layout/fonts are committed before triggering print.
        if (frameDocument.fonts && typeof frameDocument.fonts.ready?.then === 'function') {
            frameDocument.fonts.ready.finally(() => {
                window.setTimeout(printFrame, 180);
            });
        } else {
            window.setTimeout(printFrame, 180);
        }

        return;
    }

    const printWindow = window.open('', '_blank', 'width=420,height=760');
    if (!printWindow) {
        throw new Error('Gagal membuka jendela cetak. Coba izinkan popup browser.');
    }

    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
}
