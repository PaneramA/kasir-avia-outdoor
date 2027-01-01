import React, { useEffect, useState } from 'react'
import useSWR from 'swr'
import {
    createCustomerRecord,
    fetchCustomers,
    removeCustomerRecord,
    updateCustomerRecord,
} from '../lib/api'
import { APP_CACHE_KEYS } from '../lib/appCache'

const PAGE_SIZE = 50
const SORT_OPTIONS = [
    { value: 'recent', label: 'Terbaru Diubah' },
    { value: 'rentals_desc', label: 'Sewa Terbanyak' },
    { value: 'last_rental_desc', label: 'Terakhir Sewa' },
]

function formatLastRentalDate(value) {
    if (!value) {
        return '-'
    }
    const parsed = new Date(value)
    if (Number.isNaN(parsed.getTime())) {
        return '-'
    }
    return parsed.toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
    })
}

const initialForm = {
    name: '',
    phone: '',
    address: '',
    guarantee: 'KTP',
    guaranteeOther: '',
    idNumber: '',
}

const fieldClass = 'w-full rounded-md border border-border bg-sidebar-bg p-2.5 text-text-main outline-none transition-colors focus:border-accent'
const primaryButtonClass = 'min-h-11 rounded-md bg-accent px-5 py-2.5 font-semibold text-white transition hover:bg-accent-hover disabled:opacity-60'
const secondaryButtonClass = 'rounded-md border border-border bg-sidebar-bg px-3 py-1.5 text-xs text-text-main transition hover:border-accent'
const destructiveButtonClass = 'rounded-md border border-border bg-sidebar-bg px-3 py-1.5 text-xs text-[#c0392b] transition hover:border-[#c0392b]'

const Customers = ({ userId = '', tenantId = '', branchId = '' }) => {
    const [query, setQuery] = useState('')
    const [debouncedQuery, setDebouncedQuery] = useState('')
    const [sort, setSort] = useState('recent')
    const [page, setPage] = useState(1)
    const [isSubmitting, setIsSubmitting] = useState(false)
    const [message, setMessage] = useState('')
    const [messageError, setMessageError] = useState('')
    const [isModalOpen, setIsModalOpen] = useState(false)
    const [modalMode, setModalMode] = useState('create')
    const [editingCustomerId, setEditingCustomerId] = useState('')
    const [form, setForm] = useState(initialForm)
    useEffect(() => {
        setPage(1)
        const timeoutId = setTimeout(() => setDebouncedQuery(query.trim()), 300)
        return () => clearTimeout(timeoutId)
    }, [query])

    const customerQuery = useSWR(
        userId && tenantId && branchId
            ? APP_CACHE_KEYS.customers(userId, tenantId, branchId, debouncedQuery, page, PAGE_SIZE, sort)
            : null,
        ([, , , , searchValue, requestedPage, pageSize, sortOrder]) => fetchCustomers({
            query: searchValue,
            page: requestedPage,
            limit: pageSize,
            sort: sortOrder,
        }),
        { keepPreviousData: true },
    )

    const handleSortChange = (nextSort) => {
        setSort(nextSort)
        setPage(1)
    }
    const customers = customerQuery.data?.items || []
    const pagination = customerQuery.data?.pagination || {
        page,
        pageSize: PAGE_SIZE,
        totalItems: 0,
        totalPages: 0,
    }
    const isInitialLoading = customerQuery.isLoading && !customerQuery.data
    const isRevalidating = customerQuery.isValidating && Boolean(customerQuery.data)
    const queryErrorMessage = customerQuery.error instanceof Error ? customerQuery.error.message : ''

    const closeModal = () => {
        setIsModalOpen(false)
        setEditingCustomerId('')
        setForm(initialForm)
        setMessageError('')
    }

    const openCreateModal = () => {
        setMessage('')
        setMessageError('')
        setModalMode('create')
        setEditingCustomerId('')
        setForm(initialForm)
        setIsModalOpen(true)
    }

    const openEditModal = (customer) => {
        setMessage('')
        setMessageError('')
        setModalMode('edit')
        setEditingCustomerId(customer.id)
        setForm({
            name: customer.name || '',
            phone: customer.phone || '',
            address: customer.address || '',
            guarantee: customer.guarantee || 'KTP',
            guaranteeOther: customer.guaranteeOther || '',
            idNumber: customer.idNumber || '',
        })
        setIsModalOpen(true)
    }

    const handleSubmit = async (event) => {
        event.preventDefault()
        setMessage('')
        setMessageError('')

        if (!form.name.trim() || !form.phone.trim()) {
            setMessageError('Nama customer dan nomor HP wajib diisi.')
            return
        }

        if (form.guarantee === 'Lainnya' && !form.guaranteeOther.trim()) {
            setMessageError('Isi kolom jaminan lainnya.')
            return
        }

        const payload = {
            name: form.name.trim(),
            phone: form.phone.trim(),
            address: form.address.trim(),
            guarantee: form.guarantee,
            guaranteeOther: form.guarantee === 'Lainnya' ? form.guaranteeOther.trim() : '',
            idNumber: form.idNumber.trim(),
        }

        try {
            setIsSubmitting(true)

            if (modalMode === 'edit' && editingCustomerId) {
                const updated = await updateCustomerRecord(editingCustomerId, payload)
                await customerQuery.mutate((current) => current ? ({
                    ...current,
                    items: current.items.map((customer) => (
                        customer.id === editingCustomerId ? { ...customer, ...updated } : customer
                    )),
                }) : current, { revalidate: false })
                setMessage('Data customer berhasil diperbarui.')
            } else {
                await createCustomerRecord(payload)
                await customerQuery.mutate()
                setMessage('Data customer berhasil disimpan dan siap dipakai di halaman sewa.')
            }

            if (modalMode === 'edit' && editingCustomerId) {
                void customerQuery.mutate()
            }
            closeModal()
        } catch (error) {
            const messageText = error instanceof Error ? error.message : 'Gagal menyimpan data customer.'
            setMessageError(messageText)
        } finally {
            setIsSubmitting(false)
        }
    }

    const handleDelete = async (customer) => {
        if (!window.confirm(`Hapus customer ${customer.name} (${customer.phone})?`)) {
            return
        }

        setMessage('')
        setMessageError('')

        try {
            await removeCustomerRecord(customer.id)
            setMessage('Data customer berhasil dihapus.')
            await customerQuery.mutate((current) => current ? ({
                ...current,
                items: current.items.filter((item) => item.id !== customer.id),
                pagination: {
                    ...current.pagination,
                    totalItems: Math.max(0, current.pagination.totalItems - 1),
                },
            }) : current, { revalidate: false })
            if (customers.length === 1 && page > 1) {
                setPage((value) => value - 1)
            } else {
                void customerQuery.mutate()
            }
        } catch (error) {
            const messageText = error instanceof Error ? error.message : 'Gagal menghapus customer.'
            setMessageError(messageText)
        }
    }

    const totalCustomers = pagination.totalItems

    return (
        <div data-testid="customer-page-shell" className="flex min-h-0 flex-col gap-4 pb-4 lg:h-[calc(100%_-_2.5rem)] lg:overflow-hidden lg:pb-0">
            <section data-testid="customer-toolbar" className="flex flex-col gap-3 rounded-md border border-border bg-white p-3 lg:shrink-0 xl:flex-row xl:items-center xl:justify-between">
                <div className="relative w-full xl:max-w-[520px]">
                    <i className="fas fa-search absolute left-3 top-1/2 -translate-y-1/2 text-sm text-text-muted"></i>
                    <input
                        className="min-h-10 w-full rounded-md border border-border bg-white px-3 pl-9 text-sm text-text-main outline-none placeholder:text-text-muted focus:border-accent"
                        type="search"
                        placeholder="Cari nama, nomor HP, alamat, atau identitas"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                    />
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
                    <label className="flex min-h-10 items-center gap-2 rounded-md border border-border bg-white px-3 text-sm text-text-muted">
                        <span className="shrink-0">Urutkan:</span>
                        <select
                            aria-label="Urutkan customer"
                            className="cursor-pointer bg-transparent font-medium text-text-main outline-none"
                            value={sort}
                            onChange={(event) => handleSortChange(event.target.value)}
                        >
                            {SORT_OPTIONS.map((option) => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                            ))}
                        </select>
                    </label>
                    <div className="flex min-h-10 items-center justify-between gap-2 rounded-md border border-border bg-bg-main px-3 text-sm text-text-muted sm:min-w-[130px]">
                        <span>Total hasil:</span>
                        <span className="font-semibold text-text-main">{totalCustomers}</span>
                    </div>
                    <button
                        type="button"
                        onClick={openCreateModal}
                        className="min-h-10 rounded-md bg-accent px-4 py-2 text-sm font-semibold text-white transition hover:bg-accent-hover disabled:opacity-60"
                    >
                        <i className="fas fa-user-plus mr-2"></i>
                        Add Customer
                    </button>
                </div>
            </section>

            {message && (
                <div className="rounded-md border border-accent bg-sidebar-bg p-3 text-sm font-medium text-accent">{message}</div>
            )}

            {(messageError || queryErrorMessage) && (
                <div className="rounded-md border border-[#c0392b] bg-sidebar-bg p-3 text-sm font-medium text-[#c0392b]">
                    {messageError || queryErrorMessage}
                </div>
            )}

            <section data-testid="customer-table-panel" className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-border bg-sidebar-bg">
                {isRevalidating && (
                    <div data-testid="customer-revalidation-status" role="status" className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2 text-xs text-text-muted">
                        <i className="fas fa-rotate-right animate-spin" aria-hidden="true"></i>
                        Memperbarui data customer...
                    </div>
                )}
                {isInitialLoading ? (
                    <div className="flex min-h-[220px] flex-1 items-center justify-center text-text-muted">Memuat data customer...</div>
                ) : (
                    <>
                        {customers.length === 0 ? (
                            <div className="flex min-h-[220px] flex-1 items-center justify-center p-4 text-center text-text-muted">Belum ada data customer.</div>
                        ) : (
                            <>
                                <div className="custom-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto p-3 md:hidden">
                                    {customers.map((customer) => {
                                        const rentalCount = Number(customer.rentalCount || 0)
                                        const rentalBadgeClass = rentalCount > 0
                                            ? 'inline-flex shrink-0 items-center rounded-full border border-accent/30 bg-accent/10 px-2.5 py-0.5 text-xs font-semibold text-accent'
                                            : 'inline-flex shrink-0 items-center rounded-full border border-border bg-bg-main px-2.5 py-0.5 text-xs font-medium text-text-muted'
                                        return (
                                            <article key={customer.id} className="rounded-md border border-border bg-sidebar-bg p-4">
                                                <div className="flex items-start justify-between gap-2">
                                                    <p className="font-semibold text-text-main">{customer.name}</p>
                                                    <span className={rentalBadgeClass}>{rentalCount}x sewa</span>
                                                </div>
                                                <p className="mt-1 text-sm text-text-main">{customer.phone}</p>
                                                <p className="mt-1 text-xs text-text-muted">Terakhir Sewa: {formatLastRentalDate(customer.lastRentalDate)}</p>
                                                <p className="mt-1 text-xs text-text-muted">Alamat: {customer.address || '-'}</p>
                                                <p className="mt-1 text-xs text-text-muted">Jaminan: {customer.guarantee}</p>
                                                <p className="mt-1 text-xs text-text-muted">No Identitas: {customer.idNumber || '-'}</p>
                                                <p className="mt-2 text-xs text-text-muted">Update: {new Date(customer.updatedAt).toLocaleString('id-ID')}</p>
                                                <div className="mt-3 flex gap-2">
                                                    <button
                                                        className={secondaryButtonClass}
                                                        onClick={() => openEditModal(customer)}
                                                    >
                                                        Edit
                                                    </button>
                                                    <button
                                                        className={destructiveButtonClass}
                                                        onClick={() => handleDelete(customer)}
                                                    >
                                                        Hapus
                                                    </button>
                                                </div>
                                            </article>
                                        )
                                    })}
                                </div>

                                <div data-testid="customer-table-scroll" className="custom-scrollbar hidden min-h-0 flex-1 overflow-x-auto overflow-y-auto md:block">
                                    <table className="w-full min-w-[1060px] border-collapse">
                                        <thead data-testid="customer-table-head" className="sticky top-0 z-10 bg-sidebar-bg">
                                            <tr>
                                                <th className="border-b border-border p-3 text-left text-xs uppercase tracking-wider text-text-muted">Nama</th>
                                                <th className="border-b border-border p-3 text-left text-xs uppercase tracking-wider text-text-muted">No HP</th>
                                                <th className="border-b border-border p-3 text-left text-xs uppercase tracking-wider text-text-muted">Alamat</th>
                                                <th className="border-b border-border p-3 text-left text-xs uppercase tracking-wider text-text-muted">Jaminan</th>
                                                <th className="border-b border-border p-3 text-left text-xs uppercase tracking-wider text-text-muted">No Identitas</th>
                                                <th className="border-b border-border p-3 text-left text-xs uppercase tracking-wider text-text-muted">Total Sewa</th>
                                                <th className="border-b border-border p-3 text-left text-xs uppercase tracking-wider text-text-muted">Terakhir Sewa</th>
                                                <th className="border-b border-border p-3 text-left text-xs uppercase tracking-wider text-text-muted">Terakhir Update</th>
                                                <th className="border-b border-border p-3 text-right text-xs uppercase tracking-wider text-text-muted">Aksi</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {customers.map((customer) => {
                                                const rentalCount = Number(customer.rentalCount || 0)
                                                const rentalBadgeClass = rentalCount > 0
                                                    ? 'inline-flex items-center rounded-full border border-accent/30 bg-accent/10 px-2.5 py-0.5 text-xs font-semibold text-accent'
                                                    : 'inline-flex items-center rounded-full border border-border bg-bg-main px-2.5 py-0.5 text-xs font-medium text-text-muted'
                                                return (
                                                    <tr key={customer.id} className="hover:bg-surface-hover">
                                                        <td className="border-b border-border p-3 font-medium text-text-main">{customer.name}</td>
                                                        <td className="border-b border-border p-3 text-text-main">{customer.phone}</td>
                                                        <td className="border-b border-border p-3 text-text-muted">{customer.address || '-'}</td>
                                                        <td className="border-b border-border p-3 text-text-muted">{customer.guarantee}</td>
                                                        <td className="border-b border-border p-3 text-text-muted">{customer.idNumber || '-'}</td>
                                                        <td className="border-b border-border p-3">
                                                            <span className={rentalBadgeClass}>{rentalCount}x sewa</span>
                                                        </td>
                                                        <td className="border-b border-border p-3 text-sm text-text-muted">{formatLastRentalDate(customer.lastRentalDate)}</td>
                                                        <td className="border-b border-border p-3 text-sm text-text-muted">{new Date(customer.updatedAt).toLocaleString('id-ID')}</td>
                                                        <td className="border-b border-border p-3">
                                                            <div className="flex justify-end gap-2">
                                                                <button
                                                                    className={secondaryButtonClass}
                                                                    onClick={() => openEditModal(customer)}
                                                                >
                                                                    Edit
                                                                </button>
                                                                <button
                                                                    className={destructiveButtonClass}
                                                                    onClick={() => handleDelete(customer)}
                                                                >
                                                                    Hapus
                                                                </button>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                )
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            </>
                        )}
                    </>
                )}
                <footer data-testid="customer-pagination-footer" className="flex shrink-0 items-center justify-between gap-3 border-t border-border px-3 py-2.5 text-sm text-text-muted">
                    <button
                        type="button"
                        className={secondaryButtonClass}
                        onClick={() => setPage((value) => Math.max(1, value - 1))}
                        disabled={isInitialLoading || pagination.page <= 1}
                    >
                        Sebelumnya
                    </button>
                    <span className="text-center">Halaman {pagination.page} dari {pagination.totalPages}</span>
                    <button
                        type="button"
                        className={secondaryButtonClass}
                        onClick={() => setPage((value) => Math.min(pagination.totalPages, value + 1))}
                        disabled={isInitialLoading || pagination.page >= pagination.totalPages}
                    >
                        Berikutnya
                    </button>
                </footer>
            </section>

            {isModalOpen && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-3 sm:p-4">
                    <div className="max-h-[92vh] w-full max-w-[680px] overflow-hidden rounded-md border border-border bg-sidebar-bg animate-[modalIn_0.3s_ease-out]">
                        <div className="flex items-center justify-between border-b border-border px-4 py-4 sm:p-[20px_25px]">
                            <h3 className="text-[1.05rem] font-bold text-text-main sm:text-[1.2rem]">
                                {modalMode === 'edit' ? 'Edit Customer' : 'Tambah Customer'}
                            </h3>
                            <button
                                className="flex h-10 w-10 items-center justify-center rounded-md border border-transparent bg-transparent text-[1.5rem] text-text-muted transition hover:border-border hover:text-text-main"
                                onClick={closeModal}
                            >
                                &times;
                            </button>
                        </div>

                        <div className="max-h-[calc(92vh-72px)] overflow-y-auto p-4 sm:max-h-[calc(92vh-86px)] sm:p-[25px]">
                            {messageError && (
                                <div className="mb-4 rounded-md border border-[#c0392b] bg-sidebar-bg p-3 text-sm font-medium text-[#c0392b]">
                                    {messageError}
                                </div>
                            )}

                            <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                <div>
                                    <label className="mb-1.5 block text-[0.85rem] text-text-muted">Nama Customer</label>
                                    <input
                                        className={fieldClass}
                                        type="text"
                                        placeholder="Nama lengkap..."
                                        value={form.name}
                                        onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                                        required
                                    />
                                </div>
                                <div>
                                    <label className="mb-1.5 block text-[0.85rem] text-text-muted">Nomor HP</label>
                                    <input
                                        className={fieldClass}
                                        type="text"
                                        placeholder="0812..."
                                        value={form.phone}
                                        onChange={(event) => setForm((prev) => ({ ...prev, phone: event.target.value }))}
                                        required
                                    />
                                </div>
                                <div className="md:col-span-2">
                                    <label className="mb-1.5 block text-[0.85rem] text-text-muted">Alamat</label>
                                    <textarea
                                        className={`${fieldClass} min-h-[90px] resize-y`}
                                        placeholder="Alamat customer..."
                                        value={form.address}
                                        onChange={(event) => setForm((prev) => ({ ...prev, address: event.target.value }))}
                                    ></textarea>
                                </div>
                                <div>
                                    <label className="mb-1.5 block text-[0.85rem] text-text-muted">Jaminan</label>
                                    <select
                                        className={`${fieldClass} cursor-pointer`}
                                        value={form.guarantee}
                                        onChange={(event) => setForm((prev) => ({ ...prev, guarantee: event.target.value }))}
                                    >
                                        <option value="KTP">KTP</option>
                                        <option value="SIM">SIM</option>
                                        <option value="Paspor">Paspor</option>
                                        <option value="Lainnya">Lainnya</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="mb-1.5 block text-[0.85rem] text-text-muted">No Identitas</label>
                                    <input
                                        className={fieldClass}
                                        type="text"
                                        placeholder="Opsional"
                                        value={form.idNumber}
                                        onChange={(event) => setForm((prev) => ({ ...prev, idNumber: event.target.value }))}
                                    />
                                </div>

                                {form.guarantee === 'Lainnya' && (
                                    <div className="md:col-span-2">
                                        <label className="mb-1.5 block text-[0.85rem] text-text-muted">Sebutkan Jaminan Lainnya</label>
                                        <input
                                            className={fieldClass}
                                            type="text"
                                            placeholder="Contoh: STNK, Kartu Pelajar..."
                                            value={form.guaranteeOther}
                                            onChange={(event) => setForm((prev) => ({ ...prev, guaranteeOther: event.target.value }))}
                                            required
                                        />
                                    </div>
                                )}

                                <div className="mt-2 flex flex-col gap-2 md:col-span-2 sm:flex-row">
                                    <button
                                        type="submit"
                                        disabled={isSubmitting}
                                        className={primaryButtonClass}
                                    >
                                        {isSubmitting ? 'Menyimpan...' : modalMode === 'edit' ? 'Update Customer' : 'Simpan Customer'}
                                    </button>
                                    <button
                                        type="button"
                                        className="min-h-11 rounded-md border border-border bg-sidebar-bg px-5 py-2.5 font-semibold text-text-main transition hover:border-accent"
                                        onClick={closeModal}
                                    >
                                        Batal
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}

export default Customers
