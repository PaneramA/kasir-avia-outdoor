-- Backfill Customer.branchId where NULL using earliest matching Rental or earliest Branch in the tenant.
UPDATE "Customer" c
SET "branchId" = COALESCE(
  (
    SELECT r."branchId"
    FROM "Rental" r
    WHERE r."tenantId" = c."tenantId"
      AND (r."customerId" = c."id" OR r."customerPhone" = c."phone")
      AND r."branchId" IS NOT NULL
    ORDER BY CASE WHEN r."customerId" = c."id" THEN 0 ELSE 1 END, r."createdAt" ASC, r."id" ASC
    LIMIT 1
  ),
  (
    SELECT b."id"
    FROM "Branch" b
    WHERE b."tenantId" = c."tenantId"
    ORDER BY CASE WHEN b."status" = 'active' THEN 0 ELSE 1 END, b."createdAt" ASC, b."id" ASC
    LIMIT 1
  )
)
WHERE c."branchId" IS NULL;

-- Re-point rentals and remove any hypothetical duplicate (tenantId, branchId, phone) rows safely.
WITH ranked_customers AS (
  SELECT
    "id",
    FIRST_VALUE("id") OVER (
      PARTITION BY "tenantId", "branchId", "phone"
      ORDER BY "createdAt" ASC, "id" ASC
    ) AS "keepId",
    ROW_NUMBER() OVER (
      PARTITION BY "tenantId", "branchId", "phone"
      ORDER BY "createdAt" ASC, "id" ASC
    ) AS "rn"
  FROM "Customer"
  WHERE "branchId" IS NOT NULL
),
duplicates AS (
  SELECT "id", "keepId"
  FROM ranked_customers
  WHERE "rn" > 1
)
UPDATE "Rental" r
SET "customerId" = d."keepId"
FROM duplicates d
WHERE r."customerId" = d."id";

WITH ranked_customers AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "tenantId", "branchId", "phone"
      ORDER BY "createdAt" ASC, "id" ASC
    ) AS "rn"
  FROM "Customer"
  WHERE "branchId" IS NOT NULL
)
DELETE FROM "Customer" c
USING ranked_customers rc
WHERE c."id" = rc."id"
  AND rc."rn" > 1;

-- Rebuild Customer unique index scoped per branch.
DROP INDEX IF EXISTS "Customer_tenantId_phone_key";
CREATE UNIQUE INDEX "Customer_tenantId_branchId_phone_key" ON "Customer"("tenantId", "branchId", "phone");

-- Update Rental for half-day decimal duration and flexible rental discounts.
ALTER TABLE "Rental"
  ALTER COLUMN "duration" TYPE DOUBLE PRECISION USING "duration"::DOUBLE PRECISION,
  ADD COLUMN "subtotal" INTEGER,
  ADD COLUMN "discountType" TEXT NOT NULL DEFAULT 'NOMINAL',
  ADD COLUMN "discountValue" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN "discountAmount" INTEGER NOT NULL DEFAULT 0;
