# Customer Rental Count & Loyal Customer Ranking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show accurate per-branch non-deleted rental counts and latest rental dates on the Customers list (with `Sewa Terbanyak` sorting) and show repeat-customer badges in the Rental customer autocomplete.

**Architecture:** Extend `GET /api/customers` in `@avia/api` to compute `rentalCount` and `lastRentalDate` live in PostgreSQL via a tenant/branch-scoped SQL join on `Rental` (`deletedAt IS NULL`) backed by a composite index and one-time legacy `customerId` backfill migration. Update `POST`/`PATCH /api/customers` to return the same counter fields, extend `@avia/web` SWR cache keys/invalidation and `fetchCustomers`, and display badges plus a `Urutkan` control in `Customers.jsx` and `Rental.jsx`.

**Tech Stack:** Node.js HTTP API, Prisma (`PostgreSQL`), Zod/OpenAPI, React, SWR, Tailwind CSS, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2027-01-01-customer-rental-count-design.md`

## Global Constraints

- Cakupan data tetap terisolasi ketat per cabang aktif (`tenantId` + `branchId`).
- Endpoint `GET /api/customers` tetap terpaginasi maksimal 50 baris per halaman dengan pencarian `q` tetap bekerja pada `name`, `phone`, `idNumber`, dan `address`.
- Transaksi `Rental` yang sudah dihapus (`deletedAt IS NOT NULL`) tidak boleh masuk hitungan `rentalCount`, `lastRentalDate`, maupun urutan `rentals_desc`.
- Kedua status transaksi sah (`Active` dan `Returned`) ikut dihitung.
- Customer yang sengaja pernah dihapus tidak boleh dihidupkan kembali oleh migrasi backfill.
- Mutasi checkout sewa baru maupun hapus sewa oleh admin harus otomatis merevalidasi cache `app/customers` pada scope cabang aktif.

## Review Focus

1. **Soft-deleted & mixed-status rentals:** Deleted rentals (`deletedAt != null`) must not inflate `rentalCount`, change `lastRentalDate`, or affect `rentals_desc` ranking, while both `Active` and `Returned` count. (Pinned in Task 2)
2. **Legacy `customerId IS NULL` backfill & phone edit durability:** Pre-`0002` rentals with `customerId = null` matching `(tenantId, branchId, customerPhone)` are backfilled without recreating deleted customers, and editing a customer's phone via `PATCH /api/customers/:id` preserves their historical `rentalCount`. (Pinned in Task 1 & Task 2)
3. **Counter preservation across `POST`/`PATCH /api/customers` & optimistic edit UI:** Updating an existing frequent customer returns live `rentalCount`/`lastRentalDate` from API and does not reset the UI badge to `0x sewa` / `-`. (Pinned in Task 2 & Task 3)
4. **Pagination stability, tie-breakers, invalid `sort`, and literal `%`/`_` search:** `sort=rentals_desc` paginates cleanly with deterministic tie-breakers (`lastRentalDate DESC`, `updatedAt DESC`, `id DESC`), unknown `sort` values fall back to `recent`, and `%`/`_` in `q` match literally instead of as SQL wildcards. (Pinned in Task 2)
5. **Cross-branch isolation & SWR cache invalidation scope:** Branch B rentals never count toward Branch A customers with the same phone; `APP_CACHE_KEYS.customers` isolates `sort` and `isRentalMutationKeyForScope` matches `app/customers` only for the active `(userId, tenantId, branchId)`. (Pinned in Task 2 & Task 3)

---

### Task 1: Prisma Schema Index & Legacy Backfill Migration (`0014_customer_rental_count_index`)

**Files:**
- Modify: `apps/api/prisma/schema.prisma` (`Rental` model indexes around lines 229-235)
- Create: `apps/api/prisma/migrations/0014_customer_rental_count_index/migration.sql`
- Test: `apps/api/src/data/customerRentalCountMigration.test.js`

**Interfaces:**
- Produces: PostgreSQL composite index `"Rental_tenantId_branchId_deletedAt_customerId_idx"` on `"public"."Rental"("tenantId", "branchId", "deletedAt", "customerId")` and backfilled `Rental.customerId` rows matching existing branch customers by `(tenantId, branchId, phone)`.

- [ ] **Step 1: Write the failing migration verification test**

Create `apps/api/src/data/customerRentalCountMigration.test.js` asserting that `../../prisma/migrations/0014_customer_rental_count_index/migration.sql` contains:
- `CREATE INDEX IF NOT EXISTS "Rental_tenantId_branchId_deletedAt_customerId_idx"` on `"public"."Rental"("tenantId", "branchId", "deletedAt", "customerId")`
- `UPDATE "public"."Rental" r` setting `"customerId" = c."id"` from `"public"."Customer" c` where `r."customerId" IS NULL`, `r."branchId" IS NOT NULL`, `c."tenantId" = r."tenantId"`, `c."branchId" = r."branchId"`, and `c."phone" = r."customerPhone"`
- Zero destructive statements (`DELETE`, `DROP`, `TRUNCATE`, `INSERT INTO "public"."Customer"`, `INSERT INTO "Customer"`)

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run apps/api/src/data/customerRentalCountMigration.test.js`
Expected: FAIL because `migration.sql` does not exist yet.

- [ ] **Step 3: Add index to `schema.prisma` and create `0014_customer_rental_count_index/migration.sql`**

- In `apps/api/prisma/schema.prisma`, add `@@index([tenantId, branchId, deletedAt, customerId])` inside `model Rental`.
- Create `apps/api/prisma/migrations/0014_customer_rental_count_index/migration.sql` with the additive `CREATE INDEX IF NOT EXISTS` and deterministic `(tenantId, branchId, phone)` `UPDATE` backfill.

- [ ] **Step 4: Apply migration, regenerate Prisma client, and run tests**

Run:
`npm run prisma:migrate:deploy --workspace @avia/api -- --schema prisma/schema.prisma && npm run prisma:generate --workspace @avia/api && npx vitest run apps/api/src/data/customerRentalCountMigration.test.js apps/api/src/config/releaseFiles.test.js`
Expected: Migration applies cleanly to local Postgres and both test files pass.

- [ ] **Step 5: Commit**

```bash
git add apps/api/prisma/schema.prisma apps/api/prisma/migrations/0014_customer_rental_count_index/migration.sql apps/api/src/data/customerRentalCountMigration.test.js
git commit -m "feat(db): index rental customerId scope and backfill legacy null links"
```

---

### Task 2: Customer Rental Metrics Aggregation, Sorting & API Integration

**Files:**
- Modify: `apps/api/src/data/db.js` (`toCustomerDto`, `listCustomers`, `upsertCustomer`, `updateCustomerById`, `deleteCustomerById` if needed)
- Modify: `apps/api/src/routes/api.js` (`GET /api/customers` handler)
- Modify: `apps/api/openapi.yaml` (`/api/customers` `get` parameters & schema notes)
- Test: `apps/api/src/routes/api.integration.test.js`

**Interfaces:**
- Consumes: Task 1 `Rental.customerId` index & backfilled links.
- Produces:
  - `toCustomerDto(customer)` returns `{ id, name, phone, address, guarantee, guaranteeOther, idNumber, rentalCount, lastRentalDate, createdAt, updatedAt }` where `rentalCount` is non-negative integer and `lastRentalDate` is `ISO string | null`.
  - `listCustomers({ query = '', page = 1, limit = 50, sort = 'recent' } = {}, context)` returns `{ items, pagination }` supporting `sort` in `'recent' | 'rentals_desc' | 'last_rental_desc'` (any unknown value falls back to `'recent'`).
  - `GET /api/customers?q=...&page=...&limit=...&sort=...` passes `sort` cleanly.
  - `POST /api/customers` (`upsertCustomer`) and `PATCH /api/customers/:id` (`updateCustomerById`) attach live `{ rentalCount, lastRentalDate }` for that customer in the active `(tenantId, branchId)`.

- [ ] **Step 1: Write failing integration tests in `apps/api/src/routes/api.integration.test.js`**

Add a test suite / test cases verifying:
- `GET /api/customers?sort=rentals_desc` orders frequent renters highest-first across multiple pages (`limit=50` / multi-page boundary) with tie-breakers (`lastRentalDate DESC`, `updatedAt DESC`, `id DESC`).
- Both `Active` and `Returned` rentals increase `rentalCount` and update `lastRentalDate`, while soft-deleted rentals (`deletedAt != null`) are excluded from `rentalCount`, `lastRentalDate`, and `rentals_desc` rank.
- Cross-branch rentals with the same phone in Branch B do not count toward Branch A customer `rentalCount`.
- Pre-existing/legacy `Rental` with `customerId = null` (after matching backfill pattern or verified via `prisma.$executeRaw` / branch lookup — specifically testing that updating a customer's phone via `PATCH /api/customers/:id` preserves `rentalCount` and `lastRentalDate` in the `PATCH` response and subsequent `GET /api/customers`, and `POST /api/customers` upsert preserves `rentalCount`).
- Unknown `sort=unknown` safely falls back to `recent` ordering; searching `q` containing `%` or `_` matches literally (`ILIKE ... ESCAPE '\'`) instead of matching unrelated customers as SQL wildcards.

- [ ] **Step 2: Run integration tests to verify failure**

Run: `npx vitest run apps/api/src/routes/api.integration.test.js -t "customer"`
Expected: FAIL (`rentalCount` / `lastRentalDate` missing and `sort=rentals_desc` ignored).

- [ ] **Step 3: Implement SQL aggregation, sorting, and DTO metrics in `apps/api/src/data/db.js`, `apps/api/src/routes/api.js`, and `apps/api/openapi.yaml`**

- Add `normalizeCustomerSort(rawSort)` returning `'recent' | 'rentals_desc' | 'last_rental_desc'`.
- Update `toCustomerDto(customer)` to include `rentalCount: Number(customer.rentalCount || 0)` and `lastRentalDate` (`Date` -> `.toISOString()`, else `null`).
- Update `listCustomers({ query = '', page = 1, limit = 50, sort = 'recent' } = {}, context)` to:
  - Build a parameterized `Prisma.sql` query joining `"Customer" c` with `LEFT JOIN "Rental" r ON r."customerId" = c."id" AND r."tenantId" = c."tenantId" AND r."branchId" = c."branchId" AND r."deletedAt" IS NULL`, scoped cleanly to `context` (matching `withTenantBranchScope` semantics with `includeBranchNull: false`) and literal-escaped `ILIKE` search (`keyword.replace(/[\\%_]/g, '\\$&')` with `ESCAPE '\'`) across `name`, `phone`, `idNumber`, `address`.
  - Aggregate `COUNT(r."id")::int AS "rentalCount"` and `MAX(r."date") AS "lastRentalDate"`, group by `c."id"`, order by normalized `sort` (`ORDER BY` mapped via explicit whitelist `Prisma.sql` clause, never string-interpolated user input), and paginate via `LIMIT` / `OFFSET` alongside `prisma.customer.count({ where })`.
- Add helper `getCustomerRentalMetrics(client, { customerId, tenantId, branchId })` and use it in `upsertCustomer` and `updateCustomerById` so `POST`/`PATCH /api/customers` return accurate `rentalCount` and `lastRentalDate`.
- Forward `sort` from `searchParams.get('sort')` in `apps/api/src/routes/api.js` (`GET /api/customers`) and document `sort` query parameter in `apps/api/openapi.yaml`.

- [ ] **Step 4: Run API tests to verify pass (including UTC)**

Run: `$env:TZ='UTC'; npx vitest run apps/api/src/routes/api.integration.test.js apps/api/src/routes/api.runtime-hardening.test.js apps/api/src/validation/schemas.test.js`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/data/db.js apps/api/src/routes/api.js apps/api/openapi.yaml apps/api/src/routes/api.integration.test.js
git commit -m "feat(api): expose customer rental count, last rental date, and loyalty sorting"
```

---

### Task 3: Frontend Cache, API Client & Loyal Customer UI (`Customers.jsx`, `Rental.jsx`)

**Files:**
- Modify: `apps/web/src/lib/appCache.js` (`APP_CACHE_KEYS.customers`, `RENTAL_MUTATION_NAMESPACES`)
- Modify: `apps/web/src/lib/api.js` (`fetchCustomers`)
- Modify: `apps/web/src/pages/Customers.jsx`
- Modify: `apps/web/src/pages/Rental.jsx`
- Test: `apps/web/src/lib/appCache.test.js`, `apps/web/src/lib/api.test.js`, `apps/web/src/pages/Customers.test.jsx`, `apps/web/src/pages/Rental.test.jsx`

**Interfaces:**
- Consumes: Task 2 `/api/customers` response `{ items: [{ ..., rentalCount, lastRentalDate }], pagination }` and `?sort=recent|rentals_desc|last_rental_desc`.
- Produces:
  - `APP_CACHE_KEYS.customers(userId, tenantId, branchId, query = '', page = 1, pageSize = 50, sort = 'recent')` (preserves backward compatibility when `sort` omitted).
  - `'app/customers'` included in `RENTAL_MUTATION_NAMESPACES`.
  - `fetchCustomers({ query = '', page = 1, limit = 50, sort = 'recent' } = {})` sends `sort` query param (`recent` by default, omitting or sending explicitly consistently).
  - `Customers.jsx` renders `Urutkan` `<select>` (`Terbaru Diubah`, `Sewa Terbanyak`, `Terakhir Sewa`), resets `page` to `1` on sort change, displays `Total Sewa` (`{count}x sewa` pill) & `Terakhir Sewa` column/card info, and merges `{ ...customer, ...updated }` in edit mutation fallback.
  - `Rental.jsx` customer suggestion buttons render `{count}x sewa` badge when `Number(suggestion.rentalCount) > 0`.

- [ ] **Step 1: Write failing frontend unit tests**

- In `apps/web/src/lib/appCache.test.js`: update existing `APP_CACHE_KEYS.customers` tuple checks to include the 8th `sort` element (`'recent'`), verify `APP_CACHE_KEYS.customers` isolates different `sort` values, and verify `isRentalMutationKeyForScope` matches `APP_CACHE_KEYS.customers('user-a', 'tenant-a', 'branch-a', 'budi', 1, 50, 'rentals_desc')` while rejecting other users/tenants/branches.
- In `apps/web/src/lib/api.test.js`: verify `fetchCustomers({ query: 'Fuad', page: 3, limit: 50, sort: 'rentals_desc' })` requests `/api/customers?q=Fuad&page=3&limit=50&sort=rentals_desc` and preserves `rentalCount` / `lastRentalDate` fields.
- In `apps/web/src/pages/Customers.test.jsx`: update existing SWR tuple expectations to include `'recent'` as the 8th key item; verify sort `<select aria-label="Urutkan customer">` defaults to `recent`, changing to `rentals_desc` resets `page` to `1` and requests updated SWR key; desktop & mobile views display `{n}x sewa` and formatted `Terakhir Sewa` (`-` when null); updating a customer via modal keeps `rentalCount` and `lastRentalDate` intact.
- In `apps/web/src/pages/Rental.test.jsx`: verify autocomplete renders `14x sewa` badge for repeat customer (`rentalCount: 14`) and does not render `0x sewa` badge when `rentalCount: 0`.

- [ ] **Step 2: Run frontend unit tests to verify failures**

Run: `npx vitest run apps/web/src/lib/appCache.test.js apps/web/src/lib/api.test.js apps/web/src/pages/Customers.test.jsx apps/web/src/pages/Rental.test.jsx`
Expected: FAIL on new assertions.

- [ ] **Step 3: Implement cache, API client, `Customers.jsx`, and `Rental.jsx` updates**

- Update `apps/web/src/lib/appCache.js` (`APP_CACHE_KEYS.customers` with normalized `sort = 'recent'`, `'app/customers'` added to `RENTAL_MUTATION_NAMESPACES`).
- Update `apps/web/src/lib/api.js` (`fetchCustomers` accepts `sort = 'recent'`, appends `params.set('sort', normalizedSort)` when `sort` provided or always sets explicit `sort`, check existing `api.test.js` URL expectation so default `fetchCustomers({ query: 'Fuad', page: 3, limit: 50 })` remains clean — only append `sort` to URL when `sort && sort !== 'recent'` or update existing `api.test.js` expectation cleanly if always sent; appending `if (normalizedSort && normalizedSort !== 'recent') params.set('sort', normalizedSort)` preserves existing URL contracts 100% cleanly!).
- Update `apps/web/src/pages/Customers.jsx`: add `sort` state (`'recent'`), pass `sort` in SWR key and `fetchCustomers`, add `Urutkan` `<select aria-label="Urutkan customer">` (`Terbaru Diubah`, `Sewa Terbanyak`, `Terakhir Sewa`) in `customer-toolbar` resetting `page` to `1`, add `Total Sewa` (`{count}x sewa` badge) and `Terakhir Sewa` (`date` or `-`) in desktop table + mobile card, and preserve `{ ...customer, ...updated }` in edit modal cache update.
- Update `apps/web/src/pages/Rental.jsx`: show compact `{Number(suggestion.rentalCount)}x sewa` badge on autocomplete buttons when `Number(suggestion.rentalCount) > 0` (and pass `fetchCustomers({ query: keyword, page, limit })` unchanged, plus in `Rental.jsx` `APP_CACHE_KEYS.customers` pass default `recent` or omit).

- [ ] **Step 4: Run frontend tests to verify pass**

Run: `npx vitest run apps/web/src/lib/appCache.test.js apps/web/src/lib/api.test.js apps/web/src/pages/Customers.test.jsx apps/web/src/pages/Rental.test.jsx apps/web/src/App.test.jsx`
Expected: PASS (0 failures).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/appCache.js apps/web/src/lib/api.js apps/web/src/pages/Customers.jsx apps/web/src/pages/Rental.jsx apps/web/src/lib/appCache.test.js apps/web/src/lib/api.test.js apps/web/src/pages/Customers.test.jsx apps/web/src/pages/Rental.test.jsx
git commit -m "feat(web): display customer rental counts, loyalty sorting, and autocomplete badges"
```

---

### Task 4: Full Verification Across Test Suite, Lint & Build

**Files:**
- Verify only (no planned code edits unless a check reveals an issue)

- [ ] **Step 1: Run complete workspace test suite in UTC timezone**

Run: `$env:TZ='UTC'; npx vitest run --maxWorkers=1`
Expected: All test files and tests pass (`0` failed).

- [ ] **Step 2: Run workspace lint and production build**

Run: `npm run lint && npm run build`
Expected: `@avia/web` ESLint (`0` errors), `@avia/api` syntax check passed, and `vite build` succeeds with exit code `0`.
