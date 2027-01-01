# Desain Hardening, Perbaikan Audit P0-P2, dan Harga/Durasi/Denda Fleksibel

**Tanggal**: 2027-01-01  
**Target Sistem**: Monorepo `kasir-aviaoutdoor` (`@avia/api`, `@avia/web`, Prisma PostgreSQL)  
**Basis Temuan**: `audit_report.md` (16 temuan audit P0-P2 + live `db:audit`) + konfirmasi aturan bisnis pengguna.

---

## 1. Ringkasan Tujuan & Batasan
Mengatasi seluruh temuan keamanan, integritas ledger, multi-tenancy, koncurrency, UI/cache, dan test yang rapuh waktu, sekaligus menambahkan dukungan:
1. **Isolasi Pelanggan per Cabang**: Data `Customer` dipisah per `(tenantId, branchId, phone)`, sehingga nomor HP yang sama dapat terdaftar secara independen di cabang berbeda dalam satu tenant.
2. **Pemisahan Ketat `admin` vs `superuser`**: Akses lintas-tenant dan bypass status langganan hanya dimiliki `superuser`; role `admin` dibatasi oleh keanggotaan `TenantMembership` aktif pada tenant tersebut; akun `superuser` dilindungi simetris pada operasi user admin dan `db-audit.mjs`.
3. **Durasi Sewa Fleksibel (Kelipatan `0,5` Hari)**: Mendukung input desimal step `0.5` (misalnya `1`, `1.5`, `2` hari) saat checkout maupun edit sewa; tanggal jatuh tempo dapat mengikuti otomatis atau diatur manual.
4. **Diskon Harga Sewa Fleksibel**: Mendukung potongan `NOMINAL` (`Rp`) atau `PERCENT` (`%`) saat checkout dan edit sewa, ditampilkan terpisah pada review & struk (`Subtotal Item - Diskon = Total Sewa`).
5. **Denda Fleksibel (`Nominal` vs `Persen`)**: Mendukung metode `NOMINAL` (`Rp`) dan `PERCENT` (`%` dari `rental.total`), serta dapat diisi bebas oleh kasir bahkan saat `lateDays === 0`.

---

## 2. Desain Perubahan Database & Skema Prisma
Migrasi `0013_customer_branch_scope_and_flexible_pricing`:
- **`Customer`**:
  - Backfill baris `Customer` yang `branchId IS NULL` memakai `Rental.branchId` paling awal atau cabang pertama tenant.
  - Hapus unique index `Customer_tenantId_phone_key`, buat unique index `Customer_tenantId_branchId_phone_key` (`@@unique([tenantId, branchId, phone])`).
- **`Rental`**:
  - Ubah tipe kolom `duration` dari `INTEGER` menjadi `DOUBLE PRECISION` (`Float` di Prisma).
  - Tambah kolom:
    - `subtotal INTEGER` (opsional/nullable untuk backward compatibility baris lama)
    - `discountType TEXT NOT NULL DEFAULT 'NOMINAL'`
    - `discountValue DOUBLE PRECISION NOT NULL DEFAULT 0`
    - `discountAmount INTEGER NOT NULL DEFAULT 0`
  - `Rental.total` tetap merepresentasikan **total sewa bersih setelah diskon** (`Math.max(0, subtotal - discountAmount)`), menjaga konsistensi seluruh relasi `RentalPayment`, `RentalCharge`, `remainingAmount`, `finalTotal`, dan rekap kas.

---

## 3. Kontrak API & Keamanan Backend

### 3.1 Ledger, Query, & Multi-Tenancy
- Tambahkan `include: { items: true, payments: { orderBy: { paidAt: 'asc' } }, charges: { orderBy: { chargedAt: 'asc' } } }` pada `listRentals`, `getDashboardSummary`, `getFinancialRecapPage`, `listRentalHistoryPage`, dan `deleteRentalByAdmin`.
- Tambahkan `rental: { deletedAt: null }` pada `paymentPeriodWhere` di `getFinancialRecapSummary`.
- Pada `getFinancialRecapSummary`, kalikan estimasi item dengan `Math.max(0.5, Number(item.rental?.duration || 1))`.
- Kunci `GET /api/schema` dengan `ensurePlatformAdmin()`.
- Petakan error `'Invalid password'` pada aksi konfirmasi terautentikasi (`DELETE /api/tenants/:id`, `POST /api/rentals/:id/delete-verify`) ke HTTP `403`, bukan `401`.
- Tambahkan pesan validasi kalender, durasi desimal, diskon, dan `initialPayment` ke `isSafeClientErrorMessage` (`HTTP 400`).
- Pada `deleteRentalByAdmin`, bungkus mutasi dengan `withSerializableTransaction` dan kunci baris rental (`SELECT "id" FROM "Rental" WHERE "id" = ... FOR UPDATE`) sebelum membaca `rental.items` dan mengklaim penghapusan.
- Pada rute manager tenant (`/api/branches`, `/api/tenant-memberships`, `/api/branch-access`, `/api/users/tenant`), pakai `context.tenantId` hasil `ensureTenantManagerContext`, bukan fallback `'current'`.
- Pada `resolveTenantBranchContextForUser` dan `ensureCanAdministerTenant`, hentikan pemberian privilege `isAdminLike` / bypass subscription untuk global `admin`; hanya `superuser` yang melewati pengecekan membership dan subscription.

### 3.2 Payload & Kalkulasi Harga / Durasi / Denda
- **Durasi (`createRentalSchema`, `updateRentalSchema`)**:
  - `duration`: bilangan `>= 0.5` kelipatan `0.5`. Jika eksplisit dikirim, server menggunakan `payload.duration`; `plannedReturnDate` menggunakan `rentalEndAt` jika ada, atau `rentalStartAt + duration * 24 jam`.
  - Perhitungan bucket `DAILY_CUTOFF` di `rentalAccounting.js` menggunakan bagian tanggal IANA `timezone` (`Asia/Jakarta` sebagai default) agar deterministik lintas timezone host OS.
- **Diskon (`createRentalSchema`, `updateRentalSchema`)**:
  - `discountType`: `'NOMINAL' | 'PERCENT'` (default `'NOMINAL'`).
  - `discountValue`: angka `>= 0` (maksimal `100` jika `'PERCENT'`; nominal diskon tidak boleh melebihi `subtotal`).
  - Respons DTO (`toRentalDto`) menyertakan `subtotal`, `discount: { type, value, amount }`, dan `total`.
- **Denda (`processReturnSchema`, `processReturn`)**:
  - Opsional `lateFeeMode: 'NOMINAL' | 'PERCENT'` (default `'NOMINAL'`) dan `lateFeePercent: number >= 0`.
  - Bila `lateFeeMode === 'PERCENT'`, hitung `Math.round((rental.total * lateFeePercent) / 100)`.
  - Bila `applyLateFee === true` dan nominal denda terhitung `> 0`, catat `RentalCharge` (`type: 'LATE_FEE'`) meskipun `lateDays === 0`.

---

## 4. Kontrak Frontend & Stabilitas Test
- **`apps/web/src/lib/api.js` & `App.jsx`**: Tidak memicu logout otomatis pada `401` ketika pesan adalah `'Invalid password'`; invalidasi `isInventoryMutationKeyForScope` + `isRentalMutationKeyForScope` pada checkout, pengembalian, dan hapus admin; teruskan `activeTenantRole` ke `History` serta `tenantSettings` ke `History` dan `Return`.
- **`Rental.jsx`, `RentalInitialPaymentModal.jsx`, `RentalEditModal.jsx`, `ReceiptModal.jsx`, `receiptViewModel.js`, `receipt.js`**:
  - `handleConfirmCheckout` melempar ulang error agar modal pembayaran awal tidak menutup/mengubah `idempotencyKey`.
  - Input durasi desimal step `0.5` dan diskon (`Rp` / `%`) dengan ringkasan `Subtotal - Diskon = Total` hingga ke struk WhatsApp & cetak.
  - Perbaiki reset state `RentalEditModal` akibat revalidasi `inventoryById`, isi `address`, tambahkan opsi `Paspor`, hormati `tenantSettings`, dan ganti input pembayaran semu di edit modal dengan ringkasan pembayaran read-only.
- **`ReturnCalendar.jsx`, `returnCalendar.js`, `ReturnDetailModal.jsx`**:
  - Pasang `@fullcalendar/luxon3` agar `timeZone="Asia/Jakarta"` akurat; perbaiki tone/label `'SEBAGIAN'` vs `'DP'`.
  - Aktifkan toggle metode denda `Nominal (Rp)` vs `Persen (%)` dan checkbox penerapan denda meski `lateDays === 0`; sinkronkan preview total dan `setCurrentRental` pasca pembayaran.
- **`Branches.jsx`, `TeamSettings.jsx`, `History.jsx`, `financial.js`, `FinancialRecap.jsx`**:
  - Sertakan `tenantId` pada mutasi cabang/tim/akses; gunakan `activeTenantRole` di `History`; kalikan estimasi item dengan `duration` di `financial.js`; tambahkan mitigasi CSV Formula Injection pada `escapeCsvCell`.
- **Reliabilitas Test**: Bekukan jam sistem (`vi.setSystemTime`) pada test berbasis tanggal di `App.test.jsx` dan `ReturnCalendar.test.jsx`.
