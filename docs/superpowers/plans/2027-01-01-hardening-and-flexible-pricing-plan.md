# Rencana Implementasi Paralel: Hardening Audit P0-P2 & Harga/Durasi/Denda Fleksibel

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:dispatching-parallel-agents and superpowers:test-driven-development to implement this plan track-by-track without overlapping file edits.

**Goal:** Menutup seluruh temuan audit P0-P2, memisahkan customer per cabang, memperketat otorisasi `admin` vs `superuser`, serta mendukung durasi kelipatan `0.5` hari, diskon (`Rp`/`%`), dan denda fleksibel (`Rp`/`%`).

**Architecture:** Pekerjaan dipecah menjadi Wave 0 (upgrade dependensi terpusat), disusul 5 Track paralel dengan kepemilikan file yang saling terpisah (disjoint), dan ditutup oleh Wave Verifikasi terintegrasi (Prisma migrate, Vitest full suite terhadap PostgreSQL live, lint, production build, dan npm audit).

**Tech Stack:** Node.js, Prisma + PostgreSQL, Zod, React 19, Vite, SWR, FullCalendar 6 (`@fullcalendar/luxon3`), Vitest.

**Spec:** `docs/superpowers/specs/2027-01-01-hardening-and-flexible-pricing-design.md`

---

## Global Constraints
- Tidak ada dua worker paralel yang memodifikasi file yang sama.
- Perubahan database hanya melalui migrasi Prisma eksplisit + `prisma generate`.
- Pertahankan label & kontrak tes existing (`Nominal denda`, `Durasi terhitung: X hari`, payload default `processReturn` bila mode default `NOMINAL`) selama relevan, dan tambahkan tes baru untuk setiap perubahan perilaku/bug.

---

### Wave 0 (Terpusat): Upgrade Dependensi & Plugin Timezone FullCalendar
**Files:**
- Modify: `apps/web/package.json`, `apps/api/package.json`, `package-lock.json`
- [ ] Pasang `@fullcalendar/luxon3@6.1.21` (dan `luxon`) pada `@avia/web`.
- [ ] Upgrade paket rentan (`zod`, `sharp`, `react-router`, `semver` transitif) ke versi bebas kerentanan `npm audit --omit=dev`.
- [ ] Verifikasi `npm audit --omit=dev --json` = 0 kerentanan.

---

### Track A (Worker A): Prisma Migration, Validation, Accounting, DB Core & API Routes
**Owned Files:**
- `apps/api/prisma/schema.prisma`
- `apps/api/prisma/migrations/0013_customer_branch_scope_and_flexible_pricing/migration.sql`
- `apps/api/src/data/rentalAccounting.js` + `apps/api/src/data/rentalAccounting.test.js`
- `apps/api/src/validation/schemas.js` + `apps/api/src/validation/schemas.test.js`
- `apps/api/src/data/db.js`
- `apps/api/src/routes/api.js` + `apps/api/src/routes/routes.test.js` + `apps/api/src/routes/api.runtime-hardening.test.js` + `apps/api/src/routes/api.integration.test.js`
- `apps/api/scripts/tenant-access-smoke.mjs`

**Key Deliverables:**
- Schema & migration `0013`: backfill null `Customer.branchId`, `@@unique([tenantId, branchId, phone])`; `Rental.duration` `Float`; `Rental.subtotal`, `discountType`, `discountValue`, `discountAmount`.
- Include `payments` & `charges` di `listRentals`, `getDashboardSummary`, `getFinancialRecapPage`, `listRentalHistoryPage`, `deleteRentalByAdmin`.
- Filter `rental: { deletedAt: null }` di `getFinancialRecapSummary` + item revenue dikali `duration` (`>= 0.5`).
- Ketatkan `admin` vs `superuser` di `resolveTenantBranchContextForUser`, `ensureCanAdministerTenant`, `updateUserByAdmin`, `deleteUserByAdmin`, serta `context.tenantId` pada rute branch/membership/access/tenant-users.
- Lookup `Customer` scoped per `(tenantId, branchId, phone)`.
- `deleteRentalByAdmin` menggunakan `withSerializableTransaction` + row lock `FOR UPDATE`.
- `GET /api/schema` dijaga `ensurePlatformAdmin()`; `'Invalid password'` dipetakan ke `403`; tambahkan pesan validasi baru ke `isSafeClientErrorMessage`.
- Kalkulasi `duration` (`step 0.5`), `discount` (`NOMINAL`/`PERCENT`), `lateFee` (`NOMINAL`/`PERCENT`, aktif meski `lateDays === 0`), serta timezone IANA pada cutoff `rentalAccounting.js`.
- Tambahkan unit test & integration test untuk seluruh skenario baru & regresi.

---

### Track B (Worker B): Backend Operasional, Scripts, & OpenAPI
**Owned Files:**
- `apps/api/src/routes/health.js` (+ test unit baru `apps/api/src/routes/health.test.js`)
- `apps/api/src/middleware/logger.js` + `apps/api/src/middleware/logger.test.js`
- `apps/api/src/auth/verificationStore.js` + `apps/api/src/auth/verificationStore.test.js`
- `apps/api/src/images/itemImageBackfill.js` + `apps/api/src/images/itemImageBackfill.test.js`
- `apps/api/scripts/db-audit.mjs` (+ test bila relevan)
- `apps/api/openapi.yaml`

**Key Deliverables:**
- `/health` memeriksa pathname URL + koneksi PostgreSQL (`SELECT 1`) dengan fallback `503`.
- Request logger mencatat aborted requests (`close` sebelum `finish`) dan `content-length` fallback.
- `itemImageBackfill.js` menggunakan cursor berbasis `id > lastId` agar item gagal tidak mengulang batch yang sama.
- `db-audit.mjs` menerima role `superuser`.
- Lengkapi endpoint aktif & security schema pada `openapi.yaml`.

---

### Track C (Worker C): Frontend Session, Cache, Multi-Tenant Admin UI, History & Financial Export
**Owned Files:**
- `apps/web/src/lib/api.js` + `apps/web/src/lib/api.test.js`
- `apps/web/src/App.jsx` + `apps/web/src/App.test.jsx`
- `apps/web/src/pages/Branches.jsx`
- `apps/web/src/pages/TeamSettings.jsx`
- `apps/web/src/pages/History.jsx` + `apps/web/src/pages/History.test.jsx`
- `apps/web/src/lib/financial.js` + `apps/web/src/lib/financial.test.js`
- `apps/web/src/pages/FinancialRecap.jsx` + `apps/web/src/pages/FinancialRecap.test.jsx`

**Key Deliverables:**
- `api.js`: hindari auto-logout saat `'Invalid password'` (`401`/`403`) dan normalisasi field `subtotal` & `discount`.
- `App.jsx`: invalidasi `isRentalMutationKeyForScope` + `isInventoryMutationKeyForScope` pada checkout, pengembalian, & hapus admin; teruskan `activeTenantRole` & `tenantSettings`.
- `Branches.jsx` & `TeamSettings.jsx`: kirim `tenantId` eksplisit di payload mutasi.
- `History.jsx`: pakai `activeTenantRole` / `isPlatformAdmin` (bukan `currentUser?.role === 'admin'`); teruskan `tenantSettings` ke `RentalEditModal`.
- `financial.js`: kalikan estimasi item dengan `duration` (`Number(rental?.duration) > 0 ? Number(rental.duration) : 1`).
- `FinancialRecap.jsx`: mitigasi CSV formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`) di `escapeCsvCell`.
- `App.test.jsx`: freeze `vi.setSystemTime` untuk tes kalender pengembalian.

---

### Track D (Worker D): Frontend Checkout, Edit Modal, Receipt & RentalTime
**Owned Files:**
- `apps/web/src/lib/rentalTime.js` + `apps/web/src/lib/rentalTime.test.js`
- `apps/web/src/lib/receiptViewModel.js` + `apps/web/src/lib/receiptViewModel.test.js`
- `apps/web/src/lib/receipt.js` + `apps/web/src/lib/receipt.test.js`
- `apps/web/src/components/ReceiptModal.jsx`
- `apps/web/src/components/RentalInitialPaymentModal.jsx` + `apps/web/src/components/RentalInitialPaymentModal.test.jsx`
- `apps/web/src/components/RentalPaymentModal.jsx` + `apps/web/src/components/RentalPaymentModal.test.jsx`
- `apps/web/src/components/RentalEditModal.jsx` + `apps/web/src/components/RentalEditModal.test.jsx`
- `apps/web/src/pages/Rental.jsx` + `apps/web/src/pages/Rental.test.jsx`

**Key Deliverables:**
- `rentalTime.js`, `receiptViewModel.js`, `receipt.js`, `ReceiptModal.jsx`: dukung `duration` desimal (`0.5`), perbaiki `getReceiptDueDate`, dan tampilkan rincian `Subtotal`, `Diskon`, `Total Sewa`, dan `Denda`.
- `Rental.jsx`: lempar ulang error di `handleConfirmCheckout` agar modal & `idempotencyKey` tidak reset; tambahkan kontrol durasi `step 0.5` dan diskon (`NOMINAL`/`PERCENT`).
- `RentalInitialPaymentModal.jsx` & `RentalPaymentModal.jsx`: bereskan `exhaustive-deps` warnings ESLint.
- `RentalEditModal.jsx`: hentikan reset form saat `inventoryById` berubah; isi `address`; tambah `Paspor`; pakai `tenantSettings`; dukung durasi `step 0.5` dan diskon (`NOMINAL`/`PERCENT`); tampilkan ringkasan pembayaran read-only dan hapus payload `payment` yang diabaikan backend.

---

### Track E (Worker E): Frontend Return, Calendar Timezone & Denda Persen/Nominal
**Owned Files:**
- `apps/web/src/lib/returnCalendar.js` + `apps/web/src/lib/returnCalendar.test.js`
- `apps/web/src/components/ReturnCalendar.jsx` + `apps/web/src/components/ReturnCalendar.test.jsx`
- `apps/web/src/components/ReturnDetailModal.jsx`
- `apps/web/src/pages/Return.jsx` + `apps/web/src/pages/Return.test.jsx`

**Key Deliverables:**
- `ReturnCalendar.jsx` & `returnCalendar.js`: pakai `@fullcalendar/luxon3`, perbaiki pengecekan status `'SEBAGIAN'` vs `'DP'`, dan bekukan sistem waktu pada `ReturnCalendar.test.jsx`.
- `ReturnDetailModal.jsx`: aktifkan checkbox & input denda walau `lateDays === 0`, sediakan pemilihan metode `Nominal (Rp)` vs `Persen (%)` (dihitung dari `currentRental.total`), sinkronkan total UI dengan `!applyLateFee`, dan panggil `setCurrentRental` usai pencatatan pembayaran.
- `Return.jsx`: teruskan `tenantSettings` ke `ReturnDetailModal`.

---

### Wave Verifikasi Akhir (Setelah Semua Track Selesai)
- [ ] Jalankan `npx prisma migrate deploy` & `npx prisma generate` terhadap PostgreSQL lokal.
- [ ] Jalankan `npm run lint`, `npm run build`, `npx vitest run --maxWorkers=1`, `npm run --workspace @avia/api db:audit`, dan `npm audit --omit=dev --json`.
- [ ] Pastikan 0 error lint, build lulus, 0 gagal test, dan semua temuan di `audit_report.md` terverifikasi tertutup.
