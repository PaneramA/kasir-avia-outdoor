import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

describe('customer rental count migration', () => {
  it('adds composite rental index and safely backfills legacy null customerId links', async () => {
    const sql = await readFile(
      new URL('../../prisma/migrations/0014_customer_rental_count_index/migration.sql', import.meta.url),
      'utf8',
    );

    expect(sql).toContain('CREATE INDEX IF NOT EXISTS "Rental_tenantId_branchId_deletedAt_customerId_idx"');
    expect(sql).toContain('ON "public"."Rental"("tenantId", "branchId", "deletedAt", "customerId")');
    expect(sql).toContain('UPDATE "public"."Rental" r');
    expect(sql).toContain('SET "customerId" = c."id"');
    expect(sql).toContain('FROM "public"."Customer" c');
    expect(sql).toContain('r."customerId" IS NULL');
    expect(sql).toContain('r."branchId" IS NOT NULL');
    expect(sql).toContain('c."tenantId" = r."tenantId"');
    expect(sql).toContain('c."branchId" = r."branchId"');
    expect(sql).toContain('c."phone" = r."customerPhone"');
    expect(sql).not.toMatch(/\b(DELETE|DROP|TRUNCATE)\b/i);
    expect(sql).not.toMatch(/INSERT\s+INTO\s+("public"\.)?"Customer"/i);
  });
});
