# Desain Deteksi Jumlah Sewa & Customer Ter-Loyal

**Tanggal**: 2027-01-01  
**Ukuran Pekerjaan**: Perubahan kecil / terfokus (*small change*)  
**Target Sistem**: `@avia/api` (Prisma PostgreSQL + HTTP API) & `@avia/web` (`Customers.jsx`, `Rental.jsx`, `appCache.js`)

---

## 1. Tujuan & Alasan (*Intent & Why*)
Menampilkan jumlah transaksi sewa yang pernah dilakukan setiap customer (`rentalCount`) beserta tanggal sewa terakhir (`lastRentalDate`) langsung di daftar customer, sekaligus menyediakan urutan sewa terbanyak agar pemilik/kasir dapat dengan cepat menemukan dan mengenali **customer paling loyal**.

### Goals
- Menampilkan jumlah kali sewa (mis. `12x sewa`) dan tanggal sewa terakhir di tabel desktop maupun kartu mobile halaman Customer (`Customers.jsx`).
- Menyediakan pilihan urutan di toolbar Customer agar daftar paginasi (50 data/halaman) dapat langsung menampilkan penyewa paling loyal (`Sewa Terbanyak`).
- Menampilkan badge ringkas jumlah sewa pada saran autocomplete nama customer di halaman `Sewa Barang` (`Rental.jsx`).
- Memastikan histori transaksi lama yang masih memiliki `customerId IS NULL` namun cocok nomor HP-nya di cabang yang sama ikut terhitung lewat backfill satu kali saat migrasi.

### Non-Goals & Anti-Goals
- **Non-Goal**: Menghitung total nominal omzet/belanja per customer (Opsi B tidak diambil pada iterasi ini), menggabungkan statistik lintas cabang, atau menambah halaman profil riwayat per customer terpisah.
- **Anti-Goal**: Tidak menghitung transaksi soft-delete (`deletedAt IS NOT NULL`), dan tidak menghitung atau mengurutkan histori sewa seluruh customer di sisi browser.

---

## 2. Batasan (*Constraints*)
- Cakupan data tetap terisolasi ketat per cabang aktif (`tenantId` + `branchId`).
- Endpoint `GET /api/customers` tetap terpaginasi maksimal 50 baris per halaman dengan pencarian `q` tetap bekerja pada `name`, `phone`, `idNumber`, dan `address`.
- Mutasi sewa (buat transaksi baru atau hapus transaksi oleh admin) harus otomatis merevalidasi cache daftar customer agar angka `rentalCount` tidak basi.

---

## 3. Pendekatan yang Dipertimbangkan (*Approaches*)
1. **Hitung di frontend dari endpoint `/api/rentals`** *(Ditolak)*  
   Tidak dapat merangking pelanggan terloyal di halaman 1 ketika data customer maupun transaksi terpaginasi dan berjumlah ratusan/ribuan.
2. **Simpan kolom counter `rentalCount` di tabel `Customer`** *(Ditolak)*  
   Rentan drift/selisih jika ada mutasi tambah, hapus, atau perubahan data transaksi yang terlewat memperbarui counter.
3. **Agregasi SQL terindeks pada query `GET /api/customers` *(Dipilih — Pendekatan 1)***  
   Menghitung `COUNT(r."id")` dan `MAX(r."date")` dari baris `Rental` yang `deletedAt IS NULL` langsung di PostgreSQL memakai relasi `customerId`. Menjamin angka 100% sinkron secara real-time, tetap akurat jika nomor HP customer diedit, dan memungkinkan sorting `ORDER BY` sewa terbanyak langsung pada query paginasi.

---

## 4. Rancangan Perilaku & Tampilan (*Behavior & UI*)

### Aturan Hitung & Keputusan Default
- **Transaksi yang dihitung**: seluruh `Rental` dengan `customerId = Customer.id`, `tenantId`, `branchId` yang sama, dan `deletedAt IS NULL` (mencakup status `Active` maupun `Returned`).
- **Parameter urutan API (`sort`)**:
  - `recent` *(default — panggilan usulan agar alur edit/tambah customer tidak berubah mendadak)*: urut `updatedAt DESC, id DESC`.
  - `rentals_desc`: urut `rentalCount DESC, lastRentalDate DESC NULLS LAST, updatedAt DESC, id DESC`.
  - `last_rental_desc`: urut `lastRentalDate DESC NULLS LAST, rentalCount DESC, updatedAt DESC, id DESC`.
- **Payload DTO Customer** (`GET /api/customers`, `POST /api/customers`, `PATCH /api/customers/:id`):
  Menyertakan `rentalCount` (`integer >= 0`) dan `lastRentalDate` (`ISO string | null`) agar edit/upsert customer di modal tidak menghapus angka counter di state UI.
- **Database & Migrasi**:
  - Tambah index `@@index([tenantId, branchId, deletedAt, customerId])` pada model `Rental` (`schema.prisma`).
  - Jalankan backfill satu kali pada migrasi SQL untuk mengisi `Rental.customerId` yang masih `NULL` jika cocok dengan `(tenantId, branchId, phone)` di tabel `Customer`.
- **Cache SWR (`appCache.js`)**:
  - Tambahkan parameter `sort` ke `APP_CACHE_KEYS.customers(...)`.
  - Masukkan namespace `'app/customers'` ke `RENTAL_MUTATION_NAMESPACES` agar checkout sewa baru dan penghapusan sewa oleh admin otomatis memicu revalidasi list customer.

### Sketsa Tampilan (*UI Sketch*)

**Halaman Customer (`Customers.jsx`) — Toolbar & Tabel Desktop:**
```text
[ Cari nama, nomor HP, alamat, atau identitas ]  [ Urutkan: Terbaru Diubah v ]  [ Total hasil: 120 ] [ + Add Customer ]
                                                            ├ Terbaru Diubah
                                                            ├ Sewa Terbanyak
                                                            └ Terakhir Sewa

| Nama          | No HP        | Jaminan | Total Sewa   | Terakhir Sewa   | Terakhir Update | Aksi        |
| Budi Santoso  | 08123456789  | KTP     | [ 14x sewa ] | 1 Jan 2027      | 1 Jan 2027 ...  | Edit  Hapus |
| Siti Aminah   | 08129998888  | SIM     | [  0x sewa ] | -               | 1 Jan 2027 ...  | Edit  Hapus |
```
*(Kolom Alamat dan No Identitas tetap dipertahankan seperti tabel sekarang; kartu mobile menampilkan badge `14x sewa` + baris ringkas `Terakhir Sewa`.)*

**Dropdown Saran Nama di Halaman Sewa Barang (`Rental.jsx`):**
```text
[ Budi                                      ]
+-------------------------------------------+
| Budi Santoso                   [14x sewa] |
| 08123456789 • 3301...                     |
+-------------------------------------------+
```
*(Badge hanya muncul jika `rentalCount > 0` agar customer baru tetap ringkas.)*

---

## 5. Cakupan Implementasi (*Builder Scope*)
- Prisma migration + `apps/api/prisma/schema.prisma`
- Backend query & endpoint `/api/customers` (`apps/api/src/data/db.js`, `apps/api/src/routes/api.js`, `apps/api/openapi.yaml`)
- Client API, cache & UI (`apps/web/src/lib/api.js`, `apps/web/src/lib/appCache.js`, `apps/web/src/pages/Customers.jsx`, `apps/web/src/pages/Rental.jsx`)
- Unit & integration tests (`api.integration.test.js`, `Customers.test.jsx`, `Rental.test.jsx`, `api.test.js`, `appCache.test.js`)
