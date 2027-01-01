const toNumber = (value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
};

export function buildReceiptViewModel(rental = {}) {
    const rawDuration = toNumber(rental.duration || 1);
    const duration = rawDuration > 0 ? rawDuration : 1;
    const itemRows = (rental.items || []).map((item) => {
        const quantity = toNumber(item.qty);
        const unitAmount = toNumber(item.price);

        return {
            id: item.id || `${item.name}-${item.qty}`,
            label: item.name || '-',
            quantity,
            unitAmount,
            amount: Math.round(unitAmount * quantity * duration),
        };
    });
    const sourceCharges = Array.isArray(rental.charges) && rental.charges.length > 0
        ? rental.charges
        : toNumber(rental.additionalFee) > 0
            ? [{ id: 'legacy-additional-fee', description: 'Denda/biaya tambahan', amount: toNumber(rental.additionalFee) }]
            : [];
    const chargeRows = sourceCharges.map((charge) => ({
        id: charge.id,
        label: charge.description || 'Biaya tambahan',
        amount: toNumber(charge.amount),
    }));
    const discountAmount = Math.max(0, toNumber(rental.discount?.amount ?? rental.discountAmount));
    const discountType = String(rental.discount?.type || rental.discountType || 'NOMINAL').trim().toUpperCase() === 'PERCENT'
        ? 'PERCENT'
        : 'NOMINAL';
    const discountValue = Math.max(0, toNumber(rental.discount?.value ?? rental.discountValue));
    const discountLabel = discountAmount > 0
        ? (discountType === 'PERCENT' && discountValue > 0 ? `Diskon (${discountValue}%)` : 'Diskon')
        : '';
    const baseSubtotal = toNumber(rental.total);
    const itemsSubtotal = toNumber(rental.subtotal ?? (baseSubtotal + discountAmount));
    const invoiceTotal = baseSubtotal + chargeRows.reduce((sum, row) => sum + row.amount, 0);
    const paidAmount = toNumber(rental.payment?.paidAmount);
    const returnNotes = String(rental.returnNotes || rental.returnRecord?.returnNotes || '').trim();

    return {
        itemRows,
        itemsSubtotal,
        discountType,
        discountValue,
        discountAmount,
        discountLabel,
        baseSubtotal,
        chargeRows,
        invoiceTotal,
        paymentStatus: rental.payment?.status || (paidAmount > 0 ? 'SEBAGIAN' : 'BELUM_BAYAR'),
        paidAmount,
        remainingAmount: Math.max(0, invoiceTotal - paidAmount),
        paymentMethod: rental.payment?.method || 'TUNAI',
        returnNotes,
    };
}
