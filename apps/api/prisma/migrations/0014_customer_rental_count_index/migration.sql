-- Speed up live per-branch customer rental counts & latest rental date lookups.
CREATE INDEX IF NOT EXISTS "Rental_tenantId_branchId_deletedAt_customerId_idx"
ON "public"."Rental"("tenantId", "branchId", "deletedAt", "customerId");

-- Backfill legacy rentals missing customerId when an active-branch customer shares the same phone.
UPDATE "public"."Rental" r
SET "customerId" = c."id"
FROM "public"."Customer" c
WHERE r."customerId" IS NULL
  AND r."branchId" IS NOT NULL
  AND c."tenantId" = r."tenantId"
  AND c."branchId" = r."branchId"
  AND c."phone" = r."customerPhone";
